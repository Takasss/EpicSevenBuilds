"""Núcleo compilado da busca do otimizador (numba), com fila justa entre buscas.

O motor do Fribbels percorre o produto inteiro das seis listas de peças na GPU
e só testa o filtro na folha. Aqui não há GPU, e o servidor é um Xeon de 4
núcleos atendendo várias pessoas, então a busca tem de **deduzir** antes de
enumerar: a cada peça escolhida ela calcula o melhor que o resto ainda pode
alcançar e abandona o ramo quando não chega lá. Os cortes, todos exatos (nunca
descartam build que passaria nem uma que entraria no top-K):

* teto e piso de cada atributo: soma parcial + melhor (pior) peça de cada slot
  restante + o maior (menor) bônus de conjunto que as peças que faltam ainda
  conseguem completar;
* **teto de somas ponderadas**. Cortar atributo por atributo deixa passar
  ramos em que o teto do ataque usa a melhor peça de ataque e o da velocidade
  usa outra peça do mesmo slot. Uma soma ponderada `w·x` só pode atingir
  `w·mínimo` se a melhor peça *para aquela soma* em cada slot atingir, e isso
  pega exatamente o caso de quatro mínimos apertados ao mesmo tempo, que antes
  rodava 10 minutos sem achar nada;
* conjuntos exigidos que já não cabem nas peças que sobram;
* o K-ésimo melhor resultado já achado, compartilhado entre as threads.

A busca roda em fatias curtas: cada fatia continua de onde a anterior parou e
volta para a fila. Duas pessoas buscando ao mesmo tempo dividem os núcleos em
vez de uma esperar a outra terminar, e a fatia libera o GIL (o site segue
respondendo enquanto calcula).
"""
from __future__ import annotations

import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import numpy as np

try:
    import numba
    from numba import njit
except Exception:  # sem numba o motor NumPy antigo atende sozinho
    numba = None

EPS = 1e-8
INF = math.inf
NIVEIS = 6
CAP_R = 13          # capacidade das tabelas de bônus de conjunto (peças)
FATIA_NOS = 400_000  # nós por fatia (~20-60 ms): granularidade da fila justa

# Quantas threads de CPU o otimizador usa no total, somando todas as buscas.
# Um núcleo fica livre para o site e o bot.
THREADS = max(1, min(int(os.environ.get("EPIC7_OTIM_THREADS") or 0) or (os.cpu_count() or 2) - 1, 8))

_pronto = threading.Event()
_falhou = False
_executor = None
_lock_exec = threading.Lock()


def disponivel() -> bool:
    return _pronto.is_set()


if numba is not None:
    @njit(cache=True, nogil=True)
    def _metricas(v, dano, pen, penmult, out):
        atk = v[0]; hp = v[1]; dfs = v[2]
        spd = math.floor(v[3] + EPS); cr = v[4]; cd = math.floor(v[5] + EPS)
        eff = math.floor(v[6] + EPS); res = math.floor(v[7] + EPS)
        cr = min(cr, 100.0) / 100.0
        cd = min(cd, 350.0) / 100.0
        m = (penmult if pen else 1.0) * (1.0 + dano)
        ehp = math.floor(hp * (dfs / 300.0 + 1.0))
        dmg = math.floor((cr * atk * cd + (1.0 - cr) * atk) * m)
        mcd = math.floor(atk * cd * m)
        sk = spd / 1000.0
        cp = ((atk * 1.6 + atk * 1.6 * cr * cd) * (1.0 + (spd - 45.0) * 0.02)
              + hp + dfs * 9.3) * (1.0 + (res / 100.0 + eff / 100.0) / 4.0)
        out[0] = math.floor(cp); out[1] = ehp; out[2] = math.floor(hp * sk)
        out[3] = math.floor(ehp * sk); out[4] = dmg; out[5] = math.floor(dmg * sk)
        out[6] = mcd; out[7] = math.floor(mcd * sk)
        out[8] = math.floor(cd * hp / 10.0 * m); out[9] = math.floor(cd * dfs * m)

    @njit(cache=True, nogil=True)
    def _fatia(A, S, n, basev, mult, setb, setn, setd, penidx, penmult,
               lo_raw, hi_raw, lo_f, hi_f, mlo, mhi, tem_metr_filtro, req,
               obj, sufmax, sufmin, ubstat, lbstat, ubdmg,
               W, sufw, ubw, ativos_w,
               inicio, passo, K, thr, eu,
               st_pos, st_j, st_sums, st_comp, st_dano, st_cnt, st_p,
               hs, hseq, hc, hn, cont, parar, nos_max, qrest):
        """Continua a varredura da fatia a partir do estado salvo.

        Devolve 1 se a fatia acabou a sua parte da árvore, 0 se parou por
        orçamento de nós ou pedido de parada."""
        NS = setn.shape[0]
        nW = W.shape[0]
        met = np.zeros(10)
        v = np.zeros(8)
        ub = np.zeros(8)
        lb = np.zeros(8)
        lo_dyn = lo_raw.copy()
        j = st_j[0]
        nos = 0
        while True:
            # avança a posição do nível j
            if j == 0:
                if st_pos[0] < 0:
                    st_pos[0] = inicio
                else:
                    st_pos[0] += passo
            else:
                st_pos[j] += 1
            if st_pos[j] >= n[j]:
                if j == 0:
                    st_j[0] = 0
                    return 1
                j -= 1
                # tira a peça do nível j (que acabou de ter a subárvore varrida)
                s = S[j, st_pos[j]]
                if s >= 0:
                    antes = st_cnt[s] % setn[s]
                    st_cnt[s] -= 1
                    st_p[0] += st_cnt[s] % setn[s] - antes
                continue
            i = st_pos[j]
            s = S[j, i]
            # coloca a peça
            for t in range(8):
                st_sums[j + 1, t] = st_sums[j, t] + A[j, i, t]
                st_comp[j + 1, t] = st_comp[j, t]
            st_dano[j + 1] = st_dano[j]
            if s >= 0:
                antes = st_cnt[s] % setn[s]
                st_cnt[s] += 1
                depois = st_cnt[s] % setn[s]
                st_p[0] += depois - antes
                if depois == 0:
                    for t in range(8):
                        st_comp[j + 1, t] += setb[s, t]
                    st_dano[j + 1] += setd[s]
            nos += 1
            prof = j + 1
            podar = False
            if prof == NIVEIS:
                # ---- folha: a build inteira
                cont[0] += 1
                ok = True
                for x in range(NS):
                    if st_cnt[x] < req[x]:
                        ok = False
                        break
                if ok:
                    for t in range(8):
                        v[t] = (basev[t] + st_sums[prof, t] + st_comp[prof, t]) * mult[t]
                        e = math.floor(v[t] + EPS)
                        if e < lo_f[t] or e > hi_f[t]:
                            ok = False
                            break
                if ok:
                    pen = penidx >= 0 and st_cnt[penidx] >= setn[penidx]
                    if tem_metr_filtro or obj >= 8:
                        _metricas(v, st_dano[prof], pen, penmult, met)
                        for m in range(10):
                            if met[m] < mlo[m] or met[m] > mhi[m]:
                                ok = False
                                break
                if ok:
                    cont[1] += 1
                    if obj < 8:
                        sc = math.floor(v[obj] + EPS)
                    else:
                        sc = met[obj - 8]
                    cheio = hn[0] >= K
                    if not cheio or sc > hs[0]:
                        # hs[0] guarda o menor do top-K (lista pequena, K <= 100)
                        if not cheio:
                            pos = hn[0]
                            hn[0] += 1
                        else:
                            pos = 0
                        hs[pos] = sc
                        hseq[pos] = cont[0]
                        for q in range(NIVEIS):
                            hc[pos, q] = st_pos[q]
                        # menor para a posição 0
                        menor = 0
                        for q in range(1, hn[0]):
                            if hs[q] < hs[menor] or (hs[q] == hs[menor] and hseq[q] > hseq[menor]):
                                menor = q
                        if menor != 0:
                            tmp = hs[0]; hs[0] = hs[menor]; hs[menor] = tmp
                            tq = hseq[0]; hseq[0] = hseq[menor]; hseq[menor] = tq
                            for q in range(NIVEIS):
                                tc = hc[0, q]; hc[0, q] = hc[menor, q]; hc[menor, q] = tc
                        if hn[0] >= K:
                            thr[eu] = hs[0]
                podar = True   # folha sempre volta
            else:
                # ---- limites do ramo
                r = NIVEIS - prof
                R = r + st_p[0]
                if R >= CAP_R:
                    R = CAP_R - 1
                falta = 0
                for x in range(NS):
                    if req[x] > st_cnt[x]:
                        falta += req[x] - st_cnt[x]
                if falta > r:
                    podar = True
                if not podar:
                    lim = -INF
                    for q in range(thr.shape[0]):
                        if thr[q] > lim:
                            lim = thr[q]
                    if obj < 8:
                        lo_dyn[obj] = lo_raw[obj]
                        if lim > -INF:
                            alvo = (lim + 1.0) / mult[obj]
                            if alvo > lo_dyn[obj]:
                                lo_dyn[obj] = alvo
                    for t in range(8):
                        parcial = basev[t] + st_sums[prof, t] + st_comp[prof, t]
                        ub[t] = parcial + sufmax[prof, t] + ubstat[t, R]
                        lb[t] = parcial + sufmin[prof, t] + lbstat[t, R]
                        if ub[t] < lo_dyn[t] - EPS or lb[t] >= hi_raw[t] + EPS:
                            podar = True
                            break
                if not podar:
                    for w in range(nW):
                        if not ativos_w[w]:
                            continue
                        val = sufw[prof, w] + ubw[w, R]
                        rhs = 0.0
                        for t in range(8):
                            if W[w, t] != 0.0:
                                val += W[w, t] * (basev[t] + st_sums[prof, t] + st_comp[prof, t])
                                rhs += W[w, t] * lo_dyn[t]
                        if val < rhs - 1e-7 * (1.0 + abs(rhs)):
                            podar = True
                            break
                if not podar and (obj >= 8 or tem_metr_filtro):
                    # métricas crescem com cada atributo enquanto nada é
                    # negativo, a velocidade passa de 45 e o CD de 100%
                    mono = lb[3] * mult[3] >= 45.0 and lb[5] * mult[5] >= 100.0
                    if mono:
                        for t in range(8):
                            if lb[t] * mult[t] < 0.0:
                                mono = False
                    if mono:
                        for t in range(8):
                            v[t] = ub[t] * mult[t]
                        penpos = penidx >= 0 and (st_cnt[penidx] >= setn[penidx] or R >= setn[penidx])
                        _metricas(v, st_dano[prof] + ubdmg[R], penpos, penmult, met)
                        if obj >= 8:
                            lim = -INF
                            for q in range(thr.shape[0]):
                                if thr[q] > lim:
                                    lim = thr[q]
                            if lim > -INF and met[obj - 8] + 1.0 < lim + EPS:
                                podar = True
                        if not podar:
                            for m in range(10):
                                if met[m] + 1.0 < mlo[m]:
                                    podar = True
                                    break
                if podar:
                    cont[2] += qrest[prof]
                else:
                    j = prof
                    st_pos[j] = -1
                    if nos >= nos_max or parar[0] != 0:
                        st_j[0] = j
                        return 0
                    continue
            # tira a peça recém-colocada (folha ou ramo podado)
            if s >= 0:
                antes = st_cnt[s] % setn[s]
                st_cnt[s] -= 1
                st_p[0] += st_cnt[s] % setn[s] - antes
            if nos >= nos_max or parar[0] != 0:
                st_j[0] = j
                return 0


def _knapsack(valores, custos, maximizar=True):
    """Melhor (ou pior) soma de valores com até R peças, R = 0..CAP_R-1.

    Cada conjunto pode ser completado várias vezes, e cada vez custa as suas
    peças. Começar do zero com capacidade R = peças restantes + peças já
    paradas em conjuntos incompletos cobre o que as peças restantes conseguem
    completar (é um teto, nunca menor que o real)."""
    tab = np.zeros(CAP_R)
    for R in range(1, CAP_R):
        melhor = tab[R - 1]
        for v, c in zip(valores, custos):
            if c <= R and ((v > 0) if maximizar else (v < 0)):
                cand = tab[R - c] + v
                melhor = max(melhor, cand) if maximizar else min(melhor, cand)
        tab[R] = melhor
    return tab


def _pesos(basev, mult, lo_raw, obj, sufmax_total, sufmin_total, ubset_total):
    """Somas ponderadas para o corte conjunto.

    Pesos normalizados pela folga de cada mínimo (quanto o inventário passa do
    pedido): o mínimo mais apertado pesa mais. Saem a soma de todos, cada par e
    a de folga."""
    restritos = [t for t in range(8) if math.isfinite(lo_raw[t])]
    if obj < 8 and obj not in restritos:
        restritos.append(obj)
    if len(restritos) < 2:
        return np.zeros((1, 8))
    escala = {}
    for t in restritos:
        alcance = sufmax_total[t] - sufmin_total[t] + ubset_total[t]
        escala[t] = 1.0 / max(alcance, 1e-6)
    pesos = []
    w = np.zeros(8)
    for t in restritos:
        w[t] = escala[t]
    pesos.append(w)
    for a in range(len(restritos)):
        for b in range(a + 1, len(restritos)):
            w = np.zeros(8)
            w[restritos[a]] = escala[restritos[a]]
            w[restritos[b]] = escala[restritos[b]]
            pesos.append(w)
    # folga: (teto do inventário - mínimo) pequeno => peso grande
    w = np.zeros(8)
    for t in restritos:
        teto = basev[t] + sufmax_total[t] + ubset_total[t]
        alvo = lo_raw[t] if math.isfinite(lo_raw[t]) else basev[t] + sufmin_total[t]
        folga = max(teto - alvo, 1e-3)
        w[t] = escala[t] / folga * (sufmax_total[t] - sufmin_total[t] + 1e-6)
    pesos.append(w)
    return np.array(pesos)


def _prioridade_baixa():
    """A thread de cálculo cede a CPU para o resto do servidor.

    Com prioridade "mais baixa" o Windows só entrega núcleo ao otimizador
    quando ninguém de prioridade normal está pedindo: ocioso, a busca usa tudo;
    com outro processo pesado rodando, ela anda mais devagar em vez de
    disputar a CPU com ele. As threads do site (waitress) ficam na prioridade
    normal."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes
            # Sem os tipos declarados o ctypes passa o pseudo-handle da thread
            # como int de 32 bits; no Windows de 64 bits a chamada falha calada
            # e a busca seguia em prioridade normal (medido no servidor).
            k32 = ctypes.WinDLL("kernel32", use_last_error=True)
            k32.GetCurrentThread.restype = wintypes.HANDLE
            k32.SetThreadPriority.argtypes = (wintypes.HANDLE, ctypes.c_int)
            k32.SetThreadPriority.restype = wintypes.BOOL
            k32.SetThreadPriority(k32.GetCurrentThread(), PRIORIDADE_WINDOWS)
        except Exception:
            pass
    else:
        try:
            os.nice(10)
        except Exception:
            pass


# THREAD_PRIORITY_LOWEST (-2). Abaixo disto só o IDLE (-15), que pararia de vez
# a busca com qualquer atividade de fundo do Windows.
PRIORIDADE_WINDOWS = -2


def _exec():
    global _executor
    with _lock_exec:
        if _executor is None:
            _executor = ThreadPoolExecutor(max_workers=THREADS, thread_name_prefix="otim-cpu",
                                           initializer=_prioridade_baixa)
        return _executor


def preparar(sincrono=False):
    """Compila (ou carrega do cache em disco) o núcleo uma vez por processo."""
    global _falhou
    if numba is None or _pronto.is_set():
        return _pronto.is_set()

    def compilar():
        global _falhou
        try:
            from e7 import e7_optimizer as core
            itens = []
            for k, slot in enumerate(core.SLOTS):
                itens.append(dict(id=f"w{k}", slot=slot, set="set_speed", level=90, enhance=15,
                                  main_stat=dict(type="att", value=100), substats=[dict(type="speed", value=3)]))
            base = core.get_hero_base_stats("Ran") or dict(atk=1000, hp=5000, spd=100, chc=15, chd=150, eff=0, efr=0, **{"def": 500})
            mats = [np.array([core.acumular_peca(base, it)]) for it in itens]
            sets = [np.array([core.SET_INDICE["set_speed"]], dtype=np.int64) for _ in itens]
            basev = np.array([base[s] for s in core.ORDEM_STATS], dtype=np.float64)
            buscar(base, mats, sets, basev, np.ones(8), {"spd": (100.0, INF)}, {}, "dmg", 3,
                   time.monotonic() + 600, None, None, _compilando=True)
            _pronto.set()
        except Exception:
            import logging
            _falhou = True
            logging.getLogger(__name__).exception("núcleo compilado do otimizador indisponível")

    if sincrono:
        compilar()
    else:
        threading.Thread(target=compilar, daemon=True, name="otim-compilar").start()
    return _pronto.is_set()


def buscar(base, matrizes, indices_set, basev, mult, limite, exigencia, ordenar_por, k,
           prazo, cancelar, progresso, sementes=(), _compilando=False):
    """Top-K exato (ou o melhor até o prazo) sobre as listas já ordenadas.

    `matrizes[j]`: contribuições (n_j x 8) do nível j da árvore; `indices_set[j]`
    o conjunto de cada peça. Devolve (heap, contadores, motivo): heap é uma
    lista [(score, seq, escolha)], escolha = índice da peça em cada nível.

    `sementes` são builds já conhecidas [(score, escolha)] que passam nos
    filtros. Com K delas, o K-ésimo vira o piso do ranking desde o primeiro
    nó (um ramo que não o supera nem é aberto) e elas entram no resultado."""
    from e7 import e7_optimizer as core
    inicio = time.monotonic()
    NS = len(core.CONJUNTOS)
    setb = np.zeros((NS, 8)); setn = np.ones(NS, dtype=np.int64); setd = np.zeros(NS)
    penidx = -1
    for si, chave, _, pecas, pct, flat, d in core.CONJUNTOS:
        setn[si] = pecas
        for stat, val in pct.items():
            setb[si, core._IDX[stat]] += base[stat] * val
        for stat, val in flat.items():
            setb[si, core._IDX[stat]] += val
        setd[si] = d
        if chave == "set_penetrate":
            penidx = si
    penmult = core.multiplicador_penetracao()

    nmax = max(len(m) for m in matrizes)
    A = np.zeros((NIVEIS, nmax, 8))
    S = np.full((NIVEIS, nmax), -1, dtype=np.int64)
    n = np.zeros(NIVEIS, dtype=np.int64)
    for j, (m, si) in enumerate(zip(matrizes, indices_set)):
        A[j, :len(m)] = m
        S[j, :len(m)] = si
        n[j] = len(m)

    lo_raw = np.full(8, -INF); hi_raw = np.full(8, INF)
    lo_f = np.full(8, -INF); hi_f = np.full(8, INF)
    mlo = np.full(10, -INF); mhi = np.full(10, INF)
    tem_metr = False
    for campo, (lo, hi) in limite.items():
        if campo in core._IDX:
            t = core._IDX[campo]
            lo_f[t], hi_f[t] = lo, hi
            lo_raw[t] = math.ceil(lo) / mult[t] if math.isfinite(lo) else lo
            hi_raw[t] = (math.floor(hi) + 1) / mult[t] if math.isfinite(hi) else hi
        elif campo in core.METRICAS:
            m = core.METRICAS.index(campo)
            mlo[m], mhi[m] = lo, hi
            tem_metr = True
    req = np.zeros(NS, dtype=np.int64)
    for si, num in exigencia.items():
        req[si] = num
    obj = core._IDX[ordenar_por] if ordenar_por in core._IDX else 8 + core.METRICAS.index(ordenar_por)

    sufmax = np.zeros((NIVEIS + 1, 8)); sufmin = np.zeros((NIVEIS + 1, 8))
    qrest = np.ones(NIVEIS + 1)
    for j in range(NIVEIS - 1, -1, -1):
        sufmax[j] = sufmax[j + 1] + A[j, :n[j]].max(axis=0)
        sufmin[j] = sufmin[j + 1] + A[j, :n[j]].min(axis=0)
        qrest[j] = qrest[j + 1] * n[j]
    # quantas combinações um ramo podado na profundidade p descarta
    qpoda = np.array([qrest[p] for p in range(NIVEIS + 1)])
    custos = list(setn)
    ubstat = np.array([_knapsack(setb[:, t], custos, True) for t in range(8)])
    lbstat = np.array([_knapsack(setb[:, t], custos, False) for t in range(8)])
    ubdmg = _knapsack(setd, custos, True)

    W = _pesos(basev, mult, lo_raw, obj, sufmax[0], sufmin[0], ubstat[:, CAP_R - 1])
    nW = len(W)
    sufw = np.zeros((NIVEIS + 1, nW))
    for j in range(NIVEIS - 1, -1, -1):
        sufw[j] = sufw[j + 1] + (A[j, :n[j]] @ W.T).max(axis=0)
    ubw = np.array([_knapsack(setb @ W[w], custos, True) for w in range(nW)])
    ativos_w = np.array([bool(W[w].any()) for w in range(nW)])

    fatias = 1 if _compilando else max(1, min(THREADS * 4, int(n[0])))
    thr = np.full(fatias + 1, -INF)
    sementes = sorted(((float(s), tuple(int(x) for x in e)) for s, e in sementes), reverse=True)
    if len(sementes) >= k:
        thr[fatias] = sementes[k - 1][0]
    parar = np.zeros(1, dtype=np.int64)
    estados = []
    for c in range(fatias):
        estados.append(dict(
            pos=np.full(NIVEIS, -1, dtype=np.int64), j=np.zeros(1, dtype=np.int64),
            sums=np.zeros((NIVEIS + 1, 8)), comp=np.zeros((NIVEIS + 1, 8)), dano=np.zeros(NIVEIS + 1),
            cnt=np.zeros(NS, dtype=np.int64), p=np.zeros(1, dtype=np.int64),
            hs=np.full(k, -INF), hseq=np.zeros(k, dtype=np.int64), hc=np.zeros((k, NIVEIS), dtype=np.int64),
            hn=np.zeros(1, dtype=np.int64), cont=np.zeros(3), feito=False))
    def rodar(c):
        e = estados[c]
        acabou = _fatia(A, S, n, basev, mult, setb, setn, setd, penidx, penmult,
                        lo_raw, hi_raw, lo_f, hi_f, mlo, mhi, tem_metr, req,
                        obj, sufmax, sufmin, ubstat, lbstat, ubdmg,
                        W, sufw, ubw, ativos_w,
                        c, fatias, k, thr, c,
                        e["pos"], e["j"], e["sums"], e["comp"], e["dano"], e["cnt"], e["p"],
                        e["hs"], e["hseq"], e["hc"], e["hn"], e["cont"], parar,
                        FATIA_NOS, qpoda)
        e["feito"] = bool(acabou)
        return c

    motivo = None
    pendentes = {}
    ex = _exec() if not _compilando else None
    if _compilando:
        rodar(0)
        while not estados[0]["feito"]:
            rodar(0)
    else:
        for c in range(fatias):
            pendentes[ex.submit(rodar, c)] = c
        ultima = 0.0
        while pendentes:
            feitos = [f for f in list(pendentes) if f.done()]
            for f in feitos:
                c = pendentes.pop(f)
                f.result()
                if not estados[c]["feito"] and motivo is None:
                    # volta para o fim da fila: as outras buscas também andam
                    pendentes[ex.submit(rodar, c)] = c
            agora = time.monotonic()
            if motivo is None:
                if cancelar is not None and cancelar.is_set():
                    motivo = "cancelada"
                elif agora >= prazo:
                    motivo = "tempo"
                if motivo:
                    parar[0] = 1
            if progresso and agora - ultima >= .15:
                ultima = agora
                tot = sum(e["cont"] for e in estados)
                progresso({"fase": "buscando", "avaliadas": int(tot[0]), "aprovadas": int(tot[1]),
                           "podadas": int(tot[2]), "combinacoes": int(qrest[0]),
                           "segundos": round(agora - inicio, 2)})
            if pendentes and not feitos:
                time.sleep(0.003)

    heap = [(s, -1, e) for s, e in sementes]
    for e in estados:
        for q in range(int(e["hn"][0])):
            heap.append((float(e["hs"][q]), int(e["hseq"][q]), tuple(int(x) for x in e["hc"][q])))
    tot = sum(e["cont"] for e in estados)
    podou_ranking = bool(np.isfinite(thr).any())
    heap.sort(key=lambda e: (-e[0], e[1] if e[1] >= 0 else math.inf))
    vistos, unicos = set(), []
    for e in heap:
        if e[2] not in vistos:
            vistos.add(e[2]); unicos.append(e)
    heap = unicos[:k]
    return heap, dict(avaliadas=int(tot[0]), aprovadas=int(tot[1]), podadas=int(tot[2]),
                      podou_ranking=podou_ranking), motivo
