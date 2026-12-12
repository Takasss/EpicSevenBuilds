"""Busca top-K com limites conservadores, lotes NumPy e cancelamento cooperativo.

Não elimina peças por pontuação heurística. Um ramo sai apenas se não puder
atender aos filtros ou superar o K-ésimo resultado já encontrado.
"""
from __future__ import annotations

import heapq
import math
import time
from collections import Counter

import numpy as np

from e7 import e7_optimizer as core
from e7 import e7_optimizer_kernel as nucleo

EPS = 1e-8
BLOCO = 16384
MAX_PARES = 500_000
MIN_COMBINACOES_SEMENTE = 1_000_000
# Abaixo disto a busca completa do núcleo é rápida demais para valer o aquecimento.
AQUECER_ACIMA = 50_000_000


def metricas(v, dano, pen):
    """Mesma ordem de operações e truncamentos do cálculo escalar."""
    atk, hp, dfs, spd, cr, cd, eff, res = (v[:, core._IDX[s]] for s in core.ORDEM_STATS)
    spd, cd, eff, res = (np.floor(x + EPS) for x in (spd, cd, eff, res))
    cr = np.minimum(cr, 100) / 100
    cd = np.minimum(cd, 350) / 100
    mult = np.where(pen, core.multiplicador_penetracao(), 1.0) * (1 + dano)
    ehp = np.floor(hp * (dfs / 300 + 1))
    dmg = np.floor((cr * atk * cd + (1 - cr) * atk) * mult)
    mcd = np.floor(atk * cd * mult)
    sk = spd / 1000
    cp = ((atk * 1.6 + atk * 1.6 * cr * cd) * (1 + (spd - 45) * .02)
          + hp + dfs * 9.3) * (1 + (res / 100 + eff / 100) / 4)
    return dict(cp=np.floor(cp), ehp=ehp, hpps=np.floor(hp * sk), ehpps=np.floor(ehp * sk),
                dmg=dmg, dmgps=np.floor(dmg * sk), mcdmg=mcd, mcdmgps=np.floor(mcd * sk),
                dmgh=np.floor(cd * hp / 10 * mult), dmgd=np.floor(cd * dfs * mult))


def bonus_conjuntos(base, cnt):
    bonus = np.zeros((len(cnt),8),dtype=np.float64)
    dano = np.zeros(len(cnt)); pen = np.zeros(len(cnt),bool)
    for si,chave,_,n,pct,flat,d in core.CONJUNTOS:
        if not (pct or flat or d or chave=='set_penetrate'):
            continue
        vezes = cnt[:,si] // n
        for stat,val in pct.items():
            bonus[:,core._IDX[stat]] += base[stat]*val*vezes
        for stat,val in flat.items():
            bonus[:,core._IDX[stat]] += val*vezes
        if d: dano += d*vezes
        if chave=='set_penetrate': pen=vezes>0
    return bonus,dano,pen


def _pode_ser_da_build_atual(item, ids_atuais, nome_do_heroi) -> bool:
    """A peça (já normalizada, ainda com o id que veio no arquivo) passa no
    critério com que o `core.build_equipada` escolhe as peças da build atual?

    É só uma triagem: quem decide continua sendo o `build_equipada`, que recebe
    as aprovadas e confere de novo. Se o critério de lá mudar, este precisa
    continuar aceitando tudo o que ele aceita."""
    if item.get("slot") not in core.NOMES_SLOT:
        return False
    if ids_atuais:
        return str(item.get("id")) in ids_atuais
    dono = str(item.get("equipadoPor") or item.get("equippedByName") or "").strip().lower()
    return bool(dono) and dono == nome_do_heroi


def search(hero_name, inventario, *, filtros=None, ordenar_por="cp", conjuntos_exigidos=None,
           conjuntos_excluidos=None, mains_por_slot=None, itens_excluidos=None,
           incluir_travados=False, apenas_nivel_maximo=False, heroi_bonus=None,
           pecas_atuais=None, max_results=25, incluir_equipados=True,
           manter_atuais=False, herois_excluidos=None, cancelar=None, progresso=None,
           segundos=None):
    inicio = time.monotonic()
    prazo = inicio + (core.SEGUNDOS_MAXIMOS_DE_BUSCA if segundos is None else max(0, segundos))
    limite = core._normalizar_filtros(filtros)
    base = core.get_hero_base_stats(hero_name)
    if not base:
        return {"erro": f"Herói '{hero_name}' não encontrado no catálogo."}
    for s, (lo, hi) in limite.items():
        # Mínimo +inf ("1e999", "inf") ou máximo -inf não admitem build nenhuma e
        # saíam como `Infinity` (JSON inválido) no eco dos filtros.
        if math.isnan(lo) or math.isnan(hi) or lo == math.inf or hi == -math.inf or lo > hi:
            return {"erro": f"Limites inválidos para {s}: o mínimo deve ser menor ou igual ao máximo."}
    ordenar_por = ordenar_por if ordenar_por in core.CAMPOS_ORDENAVEIS else "cp"
    k = max(1, min(int(max_results), 100))
    exigencia = core.exigencia_de_conjuntos(conjuntos_exigidos)
    if sum(exigencia.values()) > 6:
        return {"erro": f"Os conjuntos exigem {sum(exigencia.values())} peças; a build tem apenas 6 peças."}
    bonus, mult = (np.array(v, dtype=np.float64) for v in core.vetores_bonus(base, heroi_bonus))
    if not np.isfinite(bonus).all() or not np.isfinite(mult).all() or (mult <= 0).any():
        return {"erro": "Bônus inválidos: multiplicadores finais precisam ser maiores que -100%."}
    basev = np.array([base[s] for s in core.ORDEM_STATS], dtype=np.float64) + bonus
    donos_banidos = {str(s).strip().casefold() for s in (herois_excluidos or [])}
    ids_atuais = {str(i) for i in (pecas_atuais or [])}
    nome = str(base["name"]).casefold()
    nome_atual = str(base.get("name") or "").strip().lower()
    elegiveis, equipados, ids = [], {}, set()
    # As peças cruas que podem compor a build atual. O `core.build_equipada`
    # normalizava o inventário inteiro de novo só para achar seis; este laço
    # já normaliza cada peça, então separa aqui as candidatas e entrega só
    # elas (na ordem do inventário, que é a que decide em caso de repetição).
    candidatas_atual = []
    descartes_dono = 0
    invalidos = 0
    for i, raw in enumerate(inventario):
        try:
            it = core.normalize_gear_item(raw)
        except ValueError:
            invalidos += 1     # valor nulo/NaN em atributo: a peça sai, a busca segue
            continue
        if _pode_ser_da_build_atual(it, ids_atuais, nome_atual):
            candidatas_atual.append(raw)
        ident = str(it.get("id") if it.get("id") is not None else f"item-{i}")
        if ident in ids:
            return {"erro": "O inventário contém IDs de equipamento repetidos. Importe o arquivo completo novamente."}
        ids.add(ident); it["id"] = ident
        dono = str(it.get("equipadoPor") or "").strip().casefold()
        proprio = ident in ids_atuais if ids_atuais else dono == nome
        if proprio:
            if it["slot"] in equipados:
                return {"erro": "Há mais de uma cópia equipada desse herói. Selecione a cópia para otimizar."}
            equipados[it["slot"]] = ident
        ocupado = bool(dono or str(it.get("equippedById") or "") not in ("", "0"))
        if dono in donos_banidos or (ocupado and not proprio and not incluir_equipados):
            descartes_dono += 1
            continue
        elegiveis.append(it)
    atual = core.build_equipada(base, candidatas_atual, pecas_atuais, heroi_bonus)
    if manter_atuais:
        elegiveis = [it for it in elegiveis if it["slot"] not in equipados or it["id"] == equipados[it["slot"]]]
    pools, descartes = core._preparar_pools(base, elegiveis, conjuntos_exigidos=conjuntos_exigidos,
        conjuntos_excluidos=conjuntos_excluidos, mains_por_slot=mains_por_slot,
        itens_excluidos=itens_excluidos, incluir_travados=incluir_travados,
        apenas_nivel_maximo=apenas_nivel_maximo)
    descartes["equipado_protegido"] = descartes_dono
    descartes["invalido"] += invalidos
    antes = {s: len(pools[s]) for s in core.SLOTS}
    vazios = [core.NOMES_SLOT[s] for s in core.SLOTS if not pools[s]]
    if vazios:
        return {"erro": "Nenhuma peça elegível para: " + ", ".join(vazios) + ". Revise os filtros de equipamento."}
    total = math.prod(antes.values())
    heap, seq, escolhas_heap = [], 0, set()
    avaliadas = aprovadas = podadas = 0
    podou_ranking = False
    motivo = None
    ultima = 0

    def guardar(score, escolha):
        nonlocal seq
        if escolha in escolhas_heap or (len(heap)==k and score<=heap[0][0]):
            return
        seq += 1
        entry=(float(score),seq,escolha)
        if len(heap)<k:
            heapq.heappush(heap,entry)
        else:
            removido=heapq.heapreplace(heap,entry)
            escolhas_heap.discard(removido[2])
        escolhas_heap.add(escolha)

    def checkpoint(fase="buscando"):
        nonlocal motivo, ultima
        agora = time.monotonic()
        if cancelar is not None and cancelar.is_set():
            motivo = "cancelada"
        elif agora >= prazo:
            motivo = "tempo"
        if progresso and agora - ultima >= .15:
            ultima = agora
            progresso({"fase": fase, "avaliadas": avaliadas, "aprovadas": aprovadas,
                       "podadas": podadas, "combinacoes": total, "segundos": round(agora-inicio, 2)})
        return motivo is not None

    # Para podar com segurança usa o valor REAL anterior à truncagem. Um máximo
    # de 250 permite 250,9; mínimo 250,5 exige pelo menos 251 na tabela.
    limites_reais = {}
    for s, (lo, hi) in limite.items():
        if s in core._IDX:
            j = core._IDX[s]
            limites_reais[j] = ((math.ceil(lo) / mult[j] if math.isfinite(lo) else lo),
                                ((math.floor(hi) + 1) / mult[j] if math.isfinite(hi) else hi))
    maior_set, menor_set = core._bonus_extremos_de_conjunto(base)
    # O vetor de cada peça, calculado uma vez só. Antes era refeito a cada
    # volta da poda e mais uma vez na montagem das matrizes; agora a poda
    # filtra estas matrizes junto com as listas, e a busca recebe o que sobrou.
    accs = {s: np.array([core.acumular_peca(base, it) for it in pools[s]],
                        dtype=np.float64).reshape(-1, 8) for s in core.SLOTS}
    # Poda iterativa de peças impossíveis, já incluindo bônus e multiplicadores.
    for volta in range(6):
        if checkpoint("preparando"):
            break
        if any(len(a) == 0 for a in accs.values()):
            break
        teto = {s: a.max(axis=0) for s, a in accs.items()}
        piso = {s: a.min(axis=0) for s, a in accs.items()}
        soma_max, soma_min = sum(teto.values()), sum(piso.values())
        removeu = False
        for s in core.SLOTS:
            ok = np.ones(len(pools[s]), bool)
            for j, (lo, hi) in limites_reais.items():
                ok &= basev[j] + accs[s][:,j] + soma_max[j] - teto[s][j] + maior_set[j] >= lo - EPS
                ok &= basev[j] + accs[s][:,j] + soma_min[j] - piso[s][j] + menor_set[j] < hi + EPS
            if not ok.all():
                removeu = True
                pools[s] = [it for it, keep in zip(pools[s], ok) if keep]
                # os outros slots desta volta usam os tetos e pisos tirados
                # no começo dela, não esta matriz: filtrar já não muda a conta
                accs[s] = accs[s][ok]
        if not removeu:
            break

    tamanhos = {s: len(pools[s]) for s in core.SLOTS}
    descartes["fora_dos_limites"] = sum(antes[s] - tamanhos[s] for s in core.SLOTS)
    # Prazo ou cancelamento já vencidos na preparação também passam por aqui:
    # o núcleo para na hora e a build atual, se servir, ainda entra.
    if all(tamanhos.values()) and nucleo.disponivel():
        return _com_nucleo(base, pools, tamanhos, antes, descartes, basev, mult, limite, exigencia,
                           ordenar_por, k, prazo, cancelar, progresso, inicio, atual, equipados,
                           heroi_bonus, accs)
    ordem = sorted(core.SLOTS, key=lambda s: tamanhos[s])
    # Dois menores na cauda limitam memória mesmo em inventários desequilibrados.
    ordem = ordem[2:] + ordem[:2]
    matrizes, indices_set = [], []
    guia = core._IDX.get(ordenar_por)
    if guia is None:
        candidatos = [(lo, j) for j, (lo, hi) in limites_reais.items() if math.isfinite(lo)]
        guia = max(candidatos, default=(0, core._IDX["spd"]))[1]
    for s in ordem:
        a = accs[s]
        if ordenar_por in core._IDX:
            pontuar = a[:,core._IDX[ordenar_por]]
        else:
            pontuar = metricas((a+basev)*mult, np.zeros(len(a)), np.zeros(len(a),bool))[ordenar_por]
        ordens = np.argsort(-pontuar, kind="stable")
        pools[s] = [pools[s][i] for i in ordens]
        matrizes.append(a[ordens])
        indices_set.append(np.array([core.SET_INDICE.get(it["set"],-1) for it in pools[s]], dtype=np.int16))
    tem_pools = all(tamanhos.values())
    if tem_pools and tamanhos[ordem[-1]] * tamanhos[ordem[-2]] > MAX_PARES:
        motivo = "memoria"
    pares_acc = pares_cnt = pares_ids = None
    if tem_pools and not checkpoint("preparando") and motivo is None:
        n1, n2 = len(matrizes[4]), len(matrizes[5])
        ia = np.repeat(np.arange(n1), n2); ib = np.tile(np.arange(n2), n1)
        pares_acc = matrizes[4][ia] + matrizes[5][ib]
        pares_cnt = np.zeros((len(ia),len(core.CONJUNTOS)), dtype=np.int8)
        for slot, escolha in ((4,ia),(5,ib)):
            sets = indices_set[slot][escolha]; validos = sets >= 0
            pares_cnt[np.flatnonzero(validos), sets[validos]] += 1
        idx = np.argsort(pares_acc[:,guia], kind="stable")
        pares_acc = pares_acc[idx]; pares_cnt = pares_cnt[idx]
        pares_ids = np.column_stack((ia[idx],ib[idx]))

    if pares_acc is not None:
        max_rest = np.zeros((7,8)); min_rest = np.zeros((7,8))
        sets_rest = np.zeros((7,len(core.CONJUNTOS)), dtype=np.int8)
        quantidade_rest = [1] * 7
        for j in range(5,-1,-1):
            max_rest[j] = max_rest[j+1] + matrizes[j].max(axis=0)
            min_rest[j] = min_rest[j+1] + matrizes[j].min(axis=0)
            sets_rest[j] = sets_rest[j+1]
            sets_rest[j,np.unique(indices_set[j][indices_set[j]>=0])] += 1
            quantidade_rest[j] = quantidade_rest[j+1] * len(matrizes[j])
        campos_metricas = {s for s in limite if s in core.METRICAS}
        if ordenar_por in core.METRICAS:
            campos_metricas.add(ordenar_por)

        def limite_score(v):
            if ordenar_por in core._IDX:
                return math.floor(v[core._IDX[ordenar_por]] + EPS)
            # Dano máximo: Fúria + até 3 Torrentes + Penetração. A combinação
            # pode ser impossível; ser generoso torna a poda conservadora.
            return float(metricas(v.reshape(1,8), np.array([.6]), np.array([True]))[ordenar_por][0]) + 1

        def folha(soma, contagem, escolhas):
            nonlocal avaliadas, aprovadas, seq, podou_ranking
            lo = limites_reais.get(guia, (-math.inf,math.inf))[0]
            if len(heap) == k and core._IDX.get(ordenar_por) == guia:
                lo = max(lo, (heap[0][0] + 1) / mult[guia])
                podou_ranking = True
            inicio_par = int(np.searchsorted(pares_acc[:,guia], lo - basev[guia] - soma[guia] - maior_set[guia] - EPS))
            for start in range(inicio_par,len(pares_acc),BLOCO):
                if checkpoint():
                    return
                end = min(start+BLOCO,len(pares_acc))
                cnt = pares_cnt[start:end] + contagem
                ok = np.ones(end-start,bool)
                for s, n in exigencia.items():
                    ok &= cnt[:,s] >= n
                # A maioria dos pares não alcança as metas combinadas. Testar
                # limites baratos ANTES de calcular conjuntos e dez métricas.
                for stat,(lo,hi) in limites_reais.items():
                    raw = pares_acc[start:end,stat]+soma[stat]+basev[stat]
                    ok &= raw+maior_set[stat]>=lo-EPS
                    ok &= raw+menor_set[stat]<hi+EPS
                rows = np.flatnonzero(ok)
                if not len(rows):
                    continue
                cnt = cnt[rows]
                bset,dano,pen = bonus_conjuntos(base,cnt)
                v = (pares_acc[start:end][rows] + soma + basev + bset) * mult
                exibidos = np.floor(v + EPS)
                avaliadas += len(rows)
                ok = np.ones(len(rows),bool)
                for s,(lo,hi) in limite.items():
                    if s in core._IDX:
                        x = exibidos[:,core._IDX[s]]; ok &= (x>=lo)&(x<=hi)
                if not ok.any():
                    continue
                rows = rows[ok]; v=v[ok]; exibidos=exibidos[ok]
                met = metricas(v,dano[ok],pen[ok]) if campos_metricas else {}
                ok = np.ones(len(rows),bool)
                for s in campos_metricas:
                    if s in limite:
                        lo,hi = limite[s]; ok &= (met[s]>=lo)&(met[s]<=hi)
                aprovadas += int(ok.sum())
                scores = exibidos[:,core._IDX[ordenar_por]] if ordenar_por in core._IDX else met[ordenar_por]
                if len(heap)==k:
                    ok &= scores > heap[0][0]
                candidatos = np.flatnonzero(ok)
                if len(candidatos)>k:
                    candidatos = candidatos[np.argpartition(-scores[candidatos],k-1)[:k]]
                for pos in candidatos:
                    guardar(scores[pos],escolhas+tuple(int(i) for i in pares_ids[start+rows[pos]]))

        def visitar(j,soma,cnt,escolhas):
            nonlocal podadas,podou_ranking
            if checkpoint():
                return
            upper = basev+soma+max_rest[j]+maior_set
            lower = basev+soma+min_rest[j]+menor_set
            for s,n in exigencia.items():
                if cnt[s]+sets_rest[j,s]<n:
                    podadas += quantidade_rest[j]; return
            for stat,(lo,hi) in limites_reais.items():
                if upper[stat]<lo-EPS or lower[stat]>=hi+EPS:
                    podadas += quantidade_rest[j]; return
            monotono = (lower*mult>=0).all() and lower[core._IDX['spd']]*mult[core._IDX['spd']]>=45 and lower[core._IDX['chd']]*mult[core._IDX['chd']]>=100
            if len(heap)==k and (ordenar_por in core._IDX or monotono) and limite_score(upper*mult)<heap[0][0]+EPS:
                podadas += quantidade_rest[j]; podou_ranking=True; return
            if j==4:
                folha(soma,cnt,escolhas); return
            for i,a in enumerate(matrizes[j]):
                novo=cnt.copy(); si=indices_set[j][i]
                if si>=0: novo[si]+=1
                visitar(j+1,soma+a,novo,escolhas+(i,))
                if motivo: return

        # Uma busca curta produz incumbentes viáveis para apertar o limite do
        # top-K. É só um ponto de partida: a prova percorre depois TODOS os
        # ramos ainda capazes de superar esses resultados, sem cortar pools.
        if total>MIN_COMBINACOES_SEMENTE and len(limites_reais)>1:
            acc=np.zeros((1,8)); cnt=np.zeros((1,len(core.CONJUNTOS)),dtype=np.int8)
            escolhas=np.zeros((1,0),dtype=np.int32)
            medianas=np.zeros((7,8))
            for j in range(5,-1,-1):
                medianas[j]=medianas[j+1]+np.quantile(matrizes[j],.7,axis=0)
            for j in range(6):
                if checkpoint("candidatos_iniciais"): break
                n=len(matrizes[j]); pais=np.repeat(np.arange(len(acc)),n); filhos=np.tile(np.arange(n),len(acc))
                acc=acc[pais]+matrizes[j][filhos]; cnt=cnt[pais].copy()
                si=indices_set[j][filhos];validos=si>=0
                cnt[np.flatnonzero(validos),si[validos]]+=1
                escolhas=np.column_stack((escolhas[pais],filhos))
                ok=np.ones(len(acc),bool)
                for s,num in exigencia.items(): ok &= cnt[:,s]+sets_rest[j+1,s]>=num
                for s,(lo,hi) in limites_reais.items():
                    ok &= basev[s]+acc[:,s]+max_rest[j+1,s]+maior_set[s]>=lo-EPS
                    ok &= basev[s]+acc[:,s]+min_rest[j+1,s]+menor_set[s]<hi+EPS
                acc=acc[ok];cnt=cnt[ok];escolhas=escolhas[ok]
                if not len(acc): break
                if j==5:
                    bs,dano,pen=bonus_conjuntos(base,cnt);v=(basev+acc+bs)*mult
                    ex=np.floor(v+EPS);met=metricas(v,dano,pen);ok=np.ones(len(acc),bool)
                    for s,(lo,hi) in limite.items():
                        x=ex[:,core._IDX[s]] if s in core._IDX else met[s]
                        ok &= (x>=lo)&(x<=hi)
                    score=ex[:,core._IDX[ordenar_por]] if ordenar_por in core._IDX else met[ordenar_por]
                    for pos in np.flatnonzero(ok): guardar(score[pos],tuple(int(i) for i in escolhas[pos]))
                    break
                proj=(basev+acc+medianas[j+1]+maior_set)*mult
                prioridade=np.zeros(len(acc))
                for s,(lo,hi) in limite.items():
                    if s not in core._IDX: continue
                    x=proj[:,core._IDX[s]]
                    if math.isfinite(lo): prioridade-=np.maximum(0,lo-x)/max(1,abs(lo))*100
                    if math.isfinite(hi): prioridade-=np.maximum(0,x-hi)/max(1,abs(hi))*100
                objetivo=proj[:,core._IDX[ordenar_por]] if ordenar_por in core._IDX else metricas(proj,np.zeros(len(acc)),np.zeros(len(acc),bool))[ordenar_por]
                prioridade+=objetivo/max(1,float(np.max(objetivo)))*.1
                if len(acc)>256:
                    keep=np.argpartition(-prioridade,255)[:256]
                    acc=acc[keep];cnt=cnt[keep];escolhas=escolhas[keep]
            if heap: podou_ranking=True
        visitar(0,np.zeros(8),np.zeros(len(core.CONJUNTOS),dtype=np.int8),())

    builds=[]
    for rank,(score,_,escolha) in enumerate(sorted(heap,key=lambda e:(-e[0],e[1])),1):
        por_slot={s:pools[s][i] for s,i in zip(ordem,escolha)}
        pecas=[por_slot[s] for s in core.SLOTS]
        stats=core.calculate_build_stats(base,pecas,heroi_bonus)
        builds.append(dict(rank=rank,ordenado_por=ordenar_por,valor_ordenacao=stats[ordenar_por],
                           stats=stats,items=[core._peca_para_saida(it) for it in pecas]))
    return dict(heroi=base['name'],base_stats=base,heroi_bonus=heroi_bonus or None,build_atual=atual,
        ordenar_por=ordenar_por,filtros=core._filtros_para_saida(limite),builds=builds,
        busca=dict(combinacoes=total,avaliadas=avaliadas,aprovadas=max(aprovadas,len(builds)),podadas=podadas,
            aprovadas_exatas=not podou_ranking and motivo is None,
            exaustiva=motivo is None,incompleta=motivo is not None,cancelada=motivo=='cancelada',
            motivo_interrupcao=motivo,segundos=round(time.monotonic()-inicio,4),
            metodo='limites_e_blocos',por_slot={core.NOMES_SLOT[s]:tamanhos[s] for s in core.SLOTS},
            antes_da_poda={core.NOMES_SLOT[s]:antes[s] for s in core.SLOTS},descartes=descartes))


def _passa(stats, limite, exigencia):
    """A build (status já calculados) atende a todos os filtros e conjuntos?"""
    for campo, (lo, hi) in limite.items():
        if not lo <= stats[campo] <= hi:
            return False
    contagem = stats.get("set_counts") or {}
    for si, num in exigencia.items():
        if contagem.get(core.CONJUNTO_POR_INDICE[si], 0) < num:
            return False
    return True


def _com_nucleo(base, pools, tamanhos, antes, descartes, basev, mult, limite, exigencia,
                ordenar_por, k, prazo, cancelar, progresso, inicio, atual, equipados, heroi_bonus,
                accs):
    """Varredura pelo núcleo compilado (e7_optimizer_kernel).

    `accs` traz, por slot, a matriz com o vetor de cada peça de `pools`, na
    mesma ordem (o `search` já a calculou para a poda).

    A ordem importa só para a velocidade, nunca para o resultado: os slots que
    mais variam nos atributos pedidos vão primeiro (decidir cedo aperta os
    limites dos ramos), e dentro de cada slot a peça mais promissora vem antes,
    para o top-K encher cedo e a poda por ranking morder desde o começo."""
    restritos = [core._IDX[s] for s, (lo, hi) in limite.items() if s in core._IDX and math.isfinite(lo)]
    guia = core._IDX.get(ordenar_por)
    prio_por_slot, espalho = {}, {}
    matr = {}
    for s in core.SLOTS:
        a = accs[s]
        matr[s] = a
        if guia is not None:
            alvo = a[:, guia]
        else:
            alvo = metricas((a + basev) * mult, np.zeros(len(a)), np.zeros(len(a), bool))[ordenar_por]
        def norm(x):
            amp = float(x.max() - x.min()) if len(x) else 0.0
            return (x - x.min()) / amp if amp > 0 else np.zeros(len(x))
        prio = norm(alvo)
        for t in restritos:
            prio = prio + norm(a[:, t])
        prio_por_slot[s] = prio
        espalho[s] = float(np.ptp(a[:, restritos], axis=0).sum()) if restritos else float(np.ptp(alvo))
    ordem = sorted(core.SLOTS, key=lambda s: -espalho[s])
    matrizes, indices_set = [], []
    for s in ordem:
        ordens = np.argsort(-prio_por_slot[s], kind="stable")
        pools[s] = [pools[s][i] for i in ordens]
        matrizes.append(matr[s][ordens])
        indices_set.append(np.array([core.SET_INDICE.get(it["set"], -1) for it in pools[s]], dtype=np.int64))

    # Rodada de aquecimento: a mesma busca, exata, só entre as N peças mais
    # promissoras de cada slot (o filtro de prioridade do Fribbels, mas aqui
    # ele só arranja o ponto de partida). Termina em frações de segundo, e o
    # K-ésimo que ela acha vira o piso da busca completa, que então nem abre
    # o que não o supera. Como a lista reduzida é o começo da lista inteira,
    # os índices valem nas duas. O resultado final não depende disto.
    sementes = []
    avaliadas_aquecimento = 0
    total = math.prod(len(m) for m in matrizes)
    orcamento = max(0.0, prazo - time.monotonic())
    for topo in (12, 24, 48):
        if total <= AQUECER_ACIMA or orcamento <= 0:
            break
        if all(len(m) <= topo for m in matrizes):
            break
        # no máximo 3 s por rodada: na busca completa o prazo é infinito
        fim_aq = min(prazo, time.monotonic() + min(orcamento * 0.15, 3.0))
        h, c, _ = nucleo.buscar(base, [m[:topo] for m in matrizes], [s[:topo] for s in indices_set],
                                basev, mult, limite, exigencia, ordenar_por, k, fim_aq, cancelar, None,
                                sementes=sementes)
        avaliadas_aquecimento += c["avaliadas"]
        sementes = [(e[0], e[2]) for e in h]
        if time.monotonic() >= fim_aq or (cancelar is not None and cancelar.is_set()):
            break
    heap, cont, motivo = nucleo.buscar(base, matrizes, indices_set, basev, mult, limite, exigencia,
                                       ordenar_por, k, prazo, cancelar, progresso, sementes=sementes)
    cont["avaliadas"] += avaliadas_aquecimento
    # A build que o herói já usa entra se passar nos filtros: a tela nunca diz
    # "nada encontrado" quando a combinação atual serve, mesmo com a busca
    # interrompida pelo prazo antes de chegar nela.
    vistos = {e[2] for e in heap}
    if equipados and len(equipados) == len(core.SLOTS) and atual:
        pos = {s: {str(it["id"]): i for i, it in enumerate(pools[s])} for s in ordem}
        escolha = tuple(pos[s].get(str(equipados[s]), -1) for s in ordem)
        if -1 not in escolha and escolha not in vistos:
            stats = core.calculate_build_stats(base, [pools[s][i] for s, i in zip(ordem, escolha)], heroi_bonus)
            if _passa(stats, limite, exigencia):
                heap.append((float(stats[ordenar_por]), -1, escolha))
    heap.sort(key=lambda e: (-e[0], e[1] if e[1] >= 0 else math.inf))
    unicos, vistos = [], set()
    for e in heap:
        if e[2] not in vistos:
            vistos.add(e[2]); unicos.append(e)
    heap = unicos[:k]

    builds = []
    for rank, (score, _, escolha) in enumerate(heap, 1):
        por_slot = {s: pools[s][i] for s, i in zip(ordem, escolha)}
        pecas = [por_slot[s] for s in core.SLOTS]
        stats = core.calculate_build_stats(base, pecas, heroi_bonus)
        builds.append(dict(rank=rank, ordenado_por=ordenar_por, valor_ordenacao=stats[ordenar_por],
                           stats=stats, items=[core._peca_para_saida(it) for it in pecas]))
    total = math.prod(antes.values())
    return dict(heroi=base['name'], base_stats=base, heroi_bonus=heroi_bonus or None, build_atual=atual,
        ordenar_por=ordenar_por, filtros=core._filtros_para_saida(limite), builds=builds,
        busca=dict(combinacoes=total, avaliadas=cont["avaliadas"], aprovadas=max(cont["aprovadas"], len(builds)),
            podadas=cont["podadas"],
            aprovadas_exatas=not cont["podou_ranking"] and motivo is None,
            exaustiva=motivo is None, incompleta=motivo is not None, cancelada=motivo == 'cancelada',
            motivo_interrupcao=motivo, segundos=round(time.monotonic() - inicio, 4),
            metodo='nucleo_compilado', por_slot={core.NOMES_SLOT[s]: tamanhos[s] for s in core.SLOTS},
            antes_da_poda={core.NOMES_SLOT[s]: antes[s] for s in core.SLOTS}, descartes=descartes))
