"""
Sugestão de counter de GvG derivada do acervo de RTA.

**Por que existe.** Não há fonte de dado de Guerra de Guildas: a Smilegate não
publica registro de GvG (só World Arena), o tracker do Fribbels morreu e o do
Ark congelou em out/2025. O que sobra de real é o acervo próprio — 200 mil e
tantas partidas de RTA que o `e7_corpus` já arquiva. Este módulo transforma
aquilo num palpite de "contra essa defesa, ataque com isso".

**É palpite, e a tela tem que dizer isso.** RTA e GvG não são o mesmo jogo:

* RTA é 4v4 depois dos bans; GvG é 3v3.
* Em RTA os dois lados são gente; em GvG a defesa é **IA**, que erra alvo e
  não guarda habilidade. Herói que depende do oponente errar sobe em GvG e não
  aparece aqui.
* Em RTA existe draft (quem escolhe por último responde ao outro); em GvG a
  defesa está posta antes de você escolher — o que na verdade *favorece* o
  atacante, e este número não captura.

Então o que sai daqui vale como ponto de partida enquanto ninguém reportou
GvG de verdade. Relato real de GvG (`e7_gvg.py`) sempre ganha do palpite.

**A conta.** Para cada par de heróis o acervo diz quantas vezes se cruzaram em
lados opostos e quantas o primeiro venceu. Winrate cru não serve: herói forte
ganha de todo mundo, e isso não é counter. O que interessa é a **vantagem** —
quanto o herói vai melhor contra aquele alvo do que vai em geral:

    vantagem(a, d) = wr(a contra d) - wr_geral(a)

Com pouca amostra esse número é ruído (3 partidas dão 0%, 33%, 67% ou 100%),
então cada taxa é encolhida na direção da média do próprio herói, no estilo
empírico-bayesiano:

    wr_ajustado = (vitórias + PESO_PRIOR * wr_geral) / (partidas + PESO_PRIOR)

Com PESO_PRIOR partidas de "prior", um par com 5 encontros mal sai do lugar e
um com 500 fica praticamente no valor medido. É o mesmo cuidado do
MINIMO_PARA_LISTAR do explorador, só que contínuo em vez de corte seco.

Analisa a temporada corrente, ou outra temporada se vier como argumento.
"""

from __future__ import annotations

import itertools
import json
import sys
import time
import zlib
from collections import defaultdict
from pathlib import Path

from e7 import e7_api
from e7 import e7_corpus
from e7.e7_atomico import gravar_json

ARQUIVO = e7_api.CACHE_DIR / "gvg" / "matriz_rta.json"

# Partidas de "prior" no encolhimento. 40 foi escolhido olhando a distribuição
# do acervo: a mediana de encontros por par de heróis fica na casa das dezenas,
# então 40 segura o par raro sem apagar o par comum.
PESO_PRIOR = 40

# Abaixo disto o par nem entra no arquivo. Não é o corte de confiança (quem faz
# isso é o encolhimento) — é só para o arquivo não guardar 150 mil pares de uma
# partida cada.
MINIMO_ENCONTROS = 8
MINIMO_JUNTOS = 8

# Quantos heróis entram na busca de trio. Avaliar os ~390 dá 9,6 milhões de
# combinações por consulta; com os 40 melhores contra aquela defesa são 9.880,
# que sai em milissegundos e não perde nada — trio bom com três heróis ruins
# contra a defesa não existe.
CANDIDATOS = 40
TETO_TRIOS = 6

# Peso da sinergia (heróis irem bem juntos) contra o de counter (irem bem
# contra a defesa). O counter é o que se está perguntando; a sinergia é
# desempate, senão o resultado vira três counters que não jogam juntos.
PESO_SINERGIA = 0.5

# Prontidão de Combate inicial, em baldes de 5%. A API devolve a PC de cada um
# dos oito heróis no começo da luta, e ela sai direto da velocidade com que a
# pessoa montou aquele herói — quem tem a maior começa em 100 e o resto entra
# proporcional. Guardar o histograma (e não só a média) permite tirar a mediana,
# que é o que vale: o mesmo herói é montado rápido por uns e lento por outros,
# e a média no meio dos dois não descreve ninguém.
BALDE_PC = 5
BALDES = 100 // BALDE_PC + 1

# Abaixo disto não dá para dizer quem age primeiro sem chutar.
MINIMO_PC = 30


def _wr(v: int, n: int) -> float:
    return v / n * 100 if n else 0.0


def _lados(partida: dict):
    """As duas perspectivas de uma partida, já sem quem foi banido.

    O `e7_explorer._lados` faz o mesmo para os painéis dele, mas lá o que
    importa é o *pick*; aqui importa quem de fato lutou. O herói banido nunca
    entrou em campo — contá-lo como se tivesse enfrentado o outro time é
    inventar encontro que não houve."""
    meus = [h for h in (partida.get("myPicks") or []) if h != partida.get("enemyBan")]
    deles = [h for h in (partida.get("enemyPicks") or []) if h != partida.get("myBan")]
    if not meus or not deles:
        return
    venceu = partida.get("result") == "win"
    yield meus, deles, venceu
    yield deles, meus, not venceu


def construir(temporada: str = "", progresso=print) -> dict:
    """Uma passada no acervo, três tabelas na saída."""
    con = e7_corpus.abrir()
    if not temporada:
        temporada = e7_corpus.temporada_atual(con)

    base = defaultdict(lambda: [0, 0])       # herói -> [partidas, vitórias]
    contra = defaultdict(lambda: [0, 0])     # (a, inimigo) -> [n, v]
    junto = defaultdict(lambda: [0, 0])      # (a, b) ordenado -> [n, v]
    pc = defaultdict(lambda: [0] * BALDES)   # herói -> histograma de PC inicial

    inicio = time.time()
    lidas = falhas = 0
    cur = con.execute("SELECT dados FROM partidas WHERE season = ?", (temporada,))
    for (blob,) in cur:
        # linha corrompida acontece; `except Exception` mudo não, que foi o que
        # escondeu um erro de digitação no nome da função e devolveu matriz
        # vazia como se o acervo estivesse vazio
        try:
            partida = e7_corpus.desempacotar(blob)
        except (ValueError, TypeError, zlib.error, UnicodeDecodeError):
            falhas += 1
            continue
        lidas += 1
        for meus, deles, venceu in _lados(partida):
            g = 1 if venceu else 0
            for h in meus:
                linha = base[h]
                linha[0] += 1
                linha[1] += g
                for inimigo in deles:
                    par = contra[(h, inimigo)]
                    par[0] += 1
                    par[1] += g
            for a, b in itertools.combinations(sorted(set(meus)), 2):
                par = junto[(a, b)]
                par[0] += 1
                par[1] += g
        # a PC não tem lado: vale para os oito heróis da partida, e contar duas
        # vezes (uma por perspectiva) só dobraria o mesmo dado
        for entrada in partida.get("combat_readiness") or []:
            heroi = entrada.get("hero")
            valor = entrada.get("cr")
            if heroi and isinstance(valor, (int, float)) and 0 <= valor <= 100:
                pc[heroi][int(valor) // BALDE_PC] += 1
        if progresso and lidas % 40000 == 0:
            progresso(f"  {lidas} partidas em {int(time.time() - inicio)}s")
    con.close()
    if not lidas:
        raise RuntimeError(
            f"nenhuma partida legível em {temporada!r} ({falhas} falhas de leitura) "
            "— matriz não foi escrita")

    dados = {
        "temporada": temporada,
        "gerado_em": time.time(),
        "partidas": lidas,
        "peso_prior": PESO_PRIOR,
        "base": {h: v for h, v in base.items()},
        "contra": {f"{a}|{b}": v for (a, b), v in contra.items() if v[0] >= MINIMO_ENCONTROS},
        "junto": {f"{a}|{b}": v for (a, b), v in junto.items() if v[0] >= MINIMO_JUNTOS},
        "pc": {h: hist for h, hist in pc.items() if sum(hist) >= MINIMO_PC},
    }
    # tmp de nome único + troca com re-tentativa: o painel lê este arquivo
    # enquanto a rotina roda, e no Windows a troca falha com o destino aberto.
    # `ensure_ascii=True` mantém o arquivo igual ao que o `json.dump` gravava.
    gravar_json(ARQUIVO, dados, ensure_ascii=True)
    if progresso:
        progresso(f"✅ {lidas} partidas de {temporada} | {len(dados['contra'])} pares "
                  f"de confronto | {len(dados['junto'])} duplas | "
                  f"{len(dados['pc'])} heróis com PC | {int(time.time() - inicio)}s")
    return dados


# --------------------------------------------------------------- consulta
_memoria = None
_carimbo = 0.0


def _carregar() -> dict | None:
    """Lê a matriz do disco, relendo quando o arquivo muda.

    Mesma postura do índice de heróis: o job noturno reescreve o arquivo e o
    painel percebe pelo mtime, sem precisar reiniciar."""
    global _memoria, _carimbo
    try:
        carimbo = ARQUIVO.stat().st_mtime
    except OSError:
        return None
    if _memoria is not None and carimbo == _carimbo:
        return _memoria
    try:
        with open(ARQUIVO, "r", encoding="utf-8") as f:
            _memoria = json.load(f)
        _carimbo = carimbo
    except (OSError, json.JSONDecodeError):
        return None
    return _memoria


def disponivel() -> bool:
    return _carregar() is not None


def _ajustado(v: int, n: int, prior: float, peso: int) -> float:
    """Winrate encolhido na direção do prior. Ver o cabeçalho do módulo."""
    return (v + peso * prior / 100.0) / (n + peso) * 100.0


def vantagem_contra(dados: dict, atacante: str, alvo: str) -> tuple:
    """(vantagem em pontos percentuais, encontros) de `atacante` contra `alvo`."""
    n_base, v_base = dados["base"].get(atacante, [0, 0])
    if n_base < PESO_PRIOR:
        return 0.0, 0
    geral = _wr(v_base, n_base)
    n, v = dados["contra"].get(f"{atacante}|{alvo}", [0, 0])
    if not n:
        return 0.0, 0
    return _ajustado(v, n, geral, dados.get("peso_prior", PESO_PRIOR)) - geral, n


def _sinergia(dados: dict, a: str, b: str) -> float:
    """Quanto a dupla vai acima do que os dois vão sozinhos."""
    chave = f"{min(a, b)}|{max(a, b)}"
    n, v = dados["junto"].get(chave, [0, 0])
    if not n:
        return 0.0
    na, va = dados["base"].get(a, [0, 0])
    nb, vb = dados["base"].get(b, [0, 0])
    if not na or not nb:
        return 0.0
    esperado = (_wr(va, na) + _wr(vb, nb)) / 2
    return _ajustado(v, n, esperado, dados.get("peso_prior", PESO_PRIOR)) - esperado


def _mediana_pc(hist: list) -> float:
    """Mediana do histograma de PC inicial, em porcentagem."""
    total = sum(hist)
    if not total:
        return 0.0
    meio = total / 2
    acumulado = 0
    for i, n in enumerate(hist):
        acumulado += n
        if acumulado >= meio:
            # o último balde guarda só o 100 cravado, então o ponto médio dele
            # é 100 e não 102,5 — PC acima de 100 não existe
            if i >= BALDES - 1:
                return 100.0
            return i * BALDE_PC + BALDE_PC / 2
    return 100.0


def ordem_de_turno(herois: list) -> list:
    """Quem age primeiro, pela Prontidão de Combate observada no acervo.

    Não é estimativa de velocidade a partir do status base: é a PC com que
    aquele herói **de fato** começou as partidas de RTA, que já embute como as
    pessoas montam ele. Herói sem amostra suficiente entra no fim, marcado —
    melhor dizer "não sei" do que ordenar no chute.

    Ressalva que a tela tem que carregar: isto é a velocidade de RTA. No GvG a
    defesa é montada com outro objetivo, então a ordem serve de referência, não
    de garantia."""
    dados = _carregar()
    if not dados:
        return []
    pcs = dados.get("pc") or {}
    saida = []
    for heroi in herois:
        hist = pcs.get(heroi)
        n = sum(hist) if hist else 0
        saida.append({
            "heroi": heroi,
            "pc": round(_mediana_pc(hist), 1) if n else None,
            "amostra": n,
        })
    # sem amostra vai para o fim, não para a frente com pc=0
    saida.sort(key=lambda x: (x["pc"] is None, -(x["pc"] or 0)))
    for i, item in enumerate(saida, 1):
        item["ordem"] = i
    return saida


def sugerir(defesa: list, elegiveis=None, teto: int = TETO_TRIOS) -> dict:
    """Trios de ataque para uma defesa de 3 heróis, tudo em código de herói.

    `elegiveis` restringe o resultado (o roster de quem está perguntando, por
    exemplo). Sem ele, considera o catálogo inteiro."""
    dados = _carregar()
    if not dados or len(set(defesa)) != 3:
        return {"ok": False, "trios": []}

    permitidos = set(elegiveis) if elegiveis else None
    notas = []
    for heroi, (n_base, _) in dados["base"].items():
        if n_base < PESO_PRIOR or heroi in defesa:
            continue
        if permitidos is not None and heroi not in permitidos:
            continue
        partes = [vantagem_contra(dados, heroi, d) for d in defesa]
        if not any(n for _, n in partes):
            continue
        # divide por 3, não pelos que apareceram: alvo que o herói nunca
        # enfrentou entra como zero de vantagem, e não como se não existisse.
        # Senão um herói com um único confronto sortudo passa na frente de
        # quem tem vantagem medida contra os três.
        nota = sum(p for p, _ in partes) / 3
        notas.append((nota, heroi, sum(n for _, n in partes), partes))

    notas.sort(reverse=True)
    candidatos = notas[:CANDIDATOS]

    # Each pair appears in many triples. Calculate its synergy once rather
    # than repeating the same lookup and shrinkage for all 9,880 triples.
    sinergias = {(a[1], b[1]): _sinergia(dados, a[1], b[1])
                 for a, b in itertools.combinations(candidatos, 2)}
    trios = []
    for a, b, c in itertools.combinations(candidatos, 3):
        counter = a[0] + b[0] + c[0]
        sinergia = (sinergias[a[1], b[1]] + sinergias[a[1], c[1]]
                    + sinergias[b[1], c[1]]) / 3
        trios.append((round(counter + PESO_SINERGIA * sinergia, 2), counter, sinergia, a, b, c))
    trios.sort(key=lambda t: -t[0])

    # Sem isto os seis primeiros trios são o mesmo trio trocando um herói: o
    # topo da lista de candidatos aparece em quase toda combinação. Exigir que
    # cada sugestão tenha pelo menos dois heróis diferentes das anteriores
    # devolve alternativas de verdade, não variações.
    escolhidos = []
    for t in trios:
        atual = {candidate[1] for candidate in t[3:]}
        if all(len(atual & {candidate[1] for candidate in j[3:]}) <= 1 for j in escolhidos):
            escolhidos.append(t)
        if len(escolhidos) >= teto:
            break
    trios = escolhidos or trios[:teto]

    # Materialize the public response only for the selected alternatives.
    trios = [{
        "herois": [a[1], b[1], c[1]], "nota": score,
        "counter": round(counter, 2), "sinergia": round(sinergia, 2),
        "encontros": a[2] + b[2] + c[2],
        "detalhe": [
            {"heroi": h, "vantagem": round(nota, 1), "encontros": enc,
             "contra": [{"alvo": d, "vantagem": round(pp, 1), "encontros": n}
                        for d, (pp, n) in zip(defesa, partes)]}
            for nota, h, enc, partes in (a, b, c)
        ],
    } for score, counter, sinergia, a, b, c in trios]

    return {
        "ok": True,
        "origem": "rta",
        "temporada": dados.get("temporada", ""),
        "partidas": dados.get("partidas", 0),
        "gerado_em": dados.get("gerado_em", 0),
        "trios": trios,
    }


if __name__ == "__main__":
    construir(sys.argv[1] if len(sys.argv) > 1 else "")
