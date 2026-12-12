"""Busca pública nos catálogos oficiais; cache compartilhado por servidor."""
import asyncio
import json
import time
import heapq
from collections import OrderedDict

from e7 import e7_gg
from e7.e7_atomico import gravar_json

_cache = {}
_locks = {}
TTL = 86400
# Depois de uma falha de rede o mundo só volta a ser pedido passado este tempo
# (instante monotônico em `_falhou_em`). Sem isso, com o Stove fora, CADA busca
# refazia o download.
ESPERA_APOS_FALHA = 300
ESPERA_APOS_FALHA_SEM_CACHE = 60
_falhou_em = {}
_indices = {}
_resultados = OrderedDict()
# Download em andamento, um por mundo. O catálogo de um mundo tem de 4 a 16 MB;
# baixar e indexar dentro da requisição segurava a thread do waitress (só há 8)
# por até 30 s a cada 24 h por mundo, e quem pedisse junto esperava na trava.
_tarefas = {}


def _montar_indice(usuarios):
    linhas = [(u['nome'].casefold(), u) for u in usuarios]
    return (usuarios, linhas, dict(linhas))


def indexar(mundo, usuarios):
    indice = _indices.get(mundo)
    if indice is None or indice[0] is not usuarios:
        indice = _montar_indice(usuarios)
        _indices[mundo] = indice
    return indice


# As três abaixo são puras (não tocam o estado do módulo) e rodam fora do laço:
# o JSON de um mundo grande chega a 23 MB, e parse, índice e gravação somavam
# 0,3–0,5 s com o laço parado — todas as rotas que passam por ele esperavam.
def _ler_salvo(arquivo):
    mtime = arquivo.stat().st_mtime
    usuarios = json.loads(arquivo.read_text(encoding="utf-8"))
    return mtime, usuarios, _montar_indice(usuarios)


def _converter(bruto, mundo):
    dados = json.loads(bruto)
    if not isinstance(dados.get("users"), list):
        raise ValueError("Catálogo inválido")
    usuarios = [{"nome": u["nick_nm"], "nick_no": str(u["nick_no"]),
                 "world_code": mundo, "servidor": e7_gg.MUNDOS[mundo]}
                for u in dados["users"] if u.get("nick_nm") and u.get("nick_no")]
    return usuarios, _montar_indice(usuarios)


def _arquivo(mundo):
    return e7_gg.e7_api.CACHE_DIR / f"busca_{mundo}.json"


async def _baixar(session, mundo):
    """Baixa, converte e indexa o catálogo; os caches só mudam aqui, no laço."""
    try:
        async with session.get(f"{e7_gg.STATIC_BASE}/epic7_user_{mundo}.json",
                               timeout=e7_gg.REQUEST_TIMEOUT) as r:
            r.raise_for_status()
            bruto = await r.read()
        usuarios, indice = await asyncio.to_thread(_converter, bruto, mundo)
    except Exception:
        _falhou_em[mundo] = time.monotonic()
        raise
    _cache[mundo] = (time.time(), usuarios)
    _indices[mundo] = indice
    _falhou_em.pop(mundo, None)
    try:
        await asyncio.to_thread(gravar_json, _arquivo(mundo), usuarios)
    except OSError:
        pass  # O cache em memória ainda atende se o disco estiver indisponível.
    return usuarios


def _terminou(mundo, tarefa):
    if _tarefas.get(mundo) is tarefa:
        del _tarefas[mundo]
    # lê o erro: sem isto o asyncio registra "Task exception was never retrieved"
    if not tarefa.cancelled():
        tarefa.exception()


def _download(session, mundo):
    """A tarefa de download do mundo, criando uma só se não houver outra."""
    tarefa = _tarefas.get(mundo)
    if tarefa is None or tarefa.done():
        tarefa = asyncio.ensure_future(_baixar(session, mundo))
        _tarefas[mundo] = tarefa
        tarefa.add_done_callback(lambda t, m=mundo: _terminou(m, t))
    return tarefa


async def catalogo(session, mundo):
    """(usuários, antigo). `antigo` marca o mundo como indisponível na busca:
    é o caso de servir uma cópia vencida porque a renovação acabou de falhar.

    Cópia vencida sem falha recente sai na hora, e a renovação corre por trás,
    uma por mundo. Só o mundo sem cópia nenhuma (primeira vez, disco limpo)
    espera o download — e quem pede junto espera o mesmo download."""
    if mundo not in e7_gg.MUNDOS:
        raise ValueError("Servidor inválido")
    salvo = _cache.get(mundo)
    if salvo is None:
        arquivo = _arquivo(mundo)
        if arquivo.exists():
            async with _locks.setdefault(mundo, asyncio.Lock()):
                salvo = _cache.get(mundo)
                if salvo is None:
                    try:
                        mtime, usuarios, indice = await asyncio.to_thread(_ler_salvo, arquivo)
                        salvo = _cache[mundo] = (mtime, usuarios)
                        _indices[mundo] = indice
                    except (OSError, ValueError):
                        salvo = None
    if salvo and time.time() - salvo[0] < TTL:
        return salvo[1], False
    falhou = _falhou_em.get(mundo)
    espera = ESPERA_APOS_FALHA if salvo else ESPERA_APOS_FALHA_SEM_CACHE
    em_espera = falhou is not None and time.monotonic() - falhou < espera
    if salvo:
        if not em_espera:
            _download(session, mundo)
        return salvo[1], em_espera
    if em_espera:
        raise e7_gg.FalhaAoBuscar(f"catálogo de {mundo} indisponível agora")
    return await asyncio.shield(_download(session, mundo)), False


def _varrer(chave, listas):
    """(os 30 melhores, total de achados) entre os nomes que contêm `chave`.
    Pura: só lê as listas de (nome em minúsculas, usuário), na ordem dada."""
    encontrados = []
    for linhas in listas:
        encontrados.extend((n, u) for n, u in linhas if chave in n)
    melhores = heapq.nsmallest(30, encontrados, key=lambda item: (
        item[0] != chave, not item[0].startswith(chave), item[0], item[1]['world_code']))
    return [u for _, u in melhores], len(encontrados)


async def buscar(session, nome, mundo=""):
    mundos = [mundo] if mundo else list(e7_gg.MUNDOS)
    respostas = await asyncio.gather(*(catalogo(session, m) for m in mundos), return_exceptions=True)
    chave = nome.casefold()
    versao = tuple((m, _cache.get(m, (None,))[0]) for m in mundos)
    chave_cache = (chave, tuple(mundos), versao)
    salvo = _resultados.get(chave_cache)
    if salvo and time.monotonic() - salvo[0] < 60:
        _resultados.move_to_end(chave_cache)
        return salvo[1]
    listas, indisponiveis = [], []
    for m, resposta in zip(mundos, respostas):
        if isinstance(resposta, Exception):
            indisponiveis.append(m)
            continue
        usuarios, antigo = resposta
        if antigo:
            indisponiveis.append(m)
        listas.append(indexar(m, usuarios)[1])
    # A varredura passa por ~540 mil nomes: fora do laço, como o download e o
    # índice lá em cima. As listas não mudam depois de montadas (catálogo novo
    # troca a lista inteira), então a thread pode lê-las sem trava.
    jogadores, total = await asyncio.to_thread(_varrer, chave, listas)
    resultado = {"jogadores": jogadores, "total": total,
                 "servidores_indisponiveis": indisponiveis}
    if not indisponiveis:
        _resultados[chave_cache] = (time.monotonic(), resultado)
        while len(_resultados) > 128:
            _resultados.popitem(last=False)
    return resultado


async def resolver(session, nome, mundo):
    usuarios, _ = await catalogo(session, mundo)
    usuario = indexar(mundo, usuarios)[2].get(nome.casefold())
    if usuario:
        return usuario
    raise e7_gg.JogadorNaoEncontrado(nome)
