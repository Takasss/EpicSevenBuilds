"""Busca pública nos catálogos oficiais; cache compartilhado por servidor."""
import asyncio
import json
import time
import heapq
from array import array
from bisect import bisect_right
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor

from e7 import e7_gg
from e7.e7_atomico import gravar_bytes

_cache = {}
_locks = {}
TTL = 86400
# Depois de uma falha de rede o mundo só volta a ser pedido passado este tempo
# (instante monotônico em `_falhou_em`). Sem isso, com o Stove fora, CADA busca
# refazia o download.
ESPERA_APOS_FALHA = 300
ESPERA_APOS_FALHA_SEM_CACHE = 60
_falhou_em = {}
_resultados = OrderedDict()
# Download em andamento, um por mundo. O catálogo de um mundo tem de 4 a 16 MB;
# baixar e indexar dentro da requisição segurava a thread do waitress (só há 8)
# por até 30 s a cada 24 h por mundo, e quem pedisse junto esperava na trava.
_tarefas = {}


class _Textos:
    """Muitos textos curtos num bloco só de bytes, com o ponto em que cada um
    começa. Um texto Python por conta custava mais que o próprio texto.

    O bloco começa com uma quebra de linha e cada texto termina com outra; quem
    diz onde um texto acaba é `inicio`, não a quebra (nome de jogador é texto
    livre e pode ter uma no meio)."""
    __slots__ = ("bloco", "inicio")

    def __init__(self):
        self.bloco = bytearray(b"\n")
        self.inicio = array("I", [1])

    def acrescentar(self, texto):
        self.bloco += texto.encode("utf-8", "surrogatepass")
        self.bloco += b"\n"
        self.inicio.append(len(self.bloco))

    def fechar(self):
        self.bloco = bytes(self.bloco)
        return self

    def bruto(self, linha):
        return self.bloco[self.inicio[linha]:self.inicio[linha + 1] - 1]

    def texto(self, linha):
        return self.bruto(linha).decode("utf-8", "surrogatepass")


class Catalogo:
    """As contas de um servidor. Por fora é uma lista de
    {nome, nick_no, world_code, servidor}; por dentro são três blocos de texto,
    e o dicionário só nasce para a conta que alguém pediu.

    São 544 mil contas nos cinco servidores: em dicionários, com o índice,
    ocupavam 330 MB, que o Windows tirava da memória quando ninguém buscava e
    a busca seguinte relia do disco. Não muda depois de montado, então as
    threads leem sem trava."""
    __slots__ = ("mundo", "_dobrados", "_nomes", "_numeros")

    def __init__(self, mundo, pares):
        self.mundo = mundo
        self._dobrados, self._nomes, self._numeros = _Textos(), _Textos(), _Textos()
        for nome, nick_no in pares:
            self._dobrados.acrescentar(nome.casefold())
            self._nomes.acrescentar(nome)
            self._numeros.acrescentar(nick_no)
        for bloco in (self._dobrados, self._nomes, self._numeros):
            bloco.fechar()

    def __len__(self):
        return len(self._nomes.inicio) - 1

    def __getitem__(self, linha):
        if not 0 <= linha < len(self):
            raise IndexError(linha)
        return {"nome": self._nomes.texto(linha), "nick_no": self._numeros.texto(linha),
                "world_code": self.mundo, "servidor": e7_gg.MUNDOS[self.mundo]}

    def dobrado(self, linha):
        """O nome em minúsculas, em bytes UTF-8 (a ordem é a mesma do texto)."""
        return self._dobrados.bruto(linha)

    def contendo(self, chave):
        """(linhas que começam com `chave`, linhas que a têm mais adiante),
        cada linha uma vez só e na ordem do catálogo."""
        alvo = chave.encode("utf-8", "surrogatepass")
        achar, inicio, tamanho = self._dobrados.bloco.find, self._dobrados.inicio, len(alvo)
        no_comeco, no_meio = [], []
        pos, linha, fim = 1, 0, len(self._dobrados.bloco)
        while pos < fim:
            pos = achar(alvo, pos)
            if pos < 0:
                break
            linha = bisect_right(inicio, pos, linha) - 1
            proxima = inicio[linha + 1]
            if pos + tamanho >= proxima:
                pos += 1        # o achado atravessa a quebra entre dois nomes
                continue
            (no_comeco if pos == inicio[linha] else no_meio).append(linha)
            linha += 1
            pos = proxima
        return no_comeco, no_meio

    def por_nome(self, nome):
        """A conta com esse nome, sem diferenciar maiúsculas; None se não há.
        Com nomes repetidos vale a última."""
        alvo = b"\n" + nome.casefold().encode("utf-8", "surrogatepass") + b"\n"
        bloco, inicio = self._dobrados.bloco, self._dobrados.inicio
        pos = bloco.rfind(alvo)
        while pos >= 0:
            linha = bisect_right(inicio, pos + 1) - 1
            if linha < len(self) and inicio[linha] == pos + 1 and inicio[linha + 1] == pos + len(alvo):
                return self[linha]
            pos = bloco.rfind(alvo, 0, pos + len(alvo) - 1)
        return None


# Ler e converter saem do laço, um servidor por vez: o JSON de um mundo grande
# chega a 23 MB e, aberto, passa de 100 MB até virar `Catalogo`. A primeira
# busca pede os cinco juntos.
_conversao = ThreadPoolExecutor(max_workers=1, thread_name_prefix="busca-catalogo")
# Gravar tem a sua: os cinco servidores vencem quase juntos, e num disco lento
# as gravações deles segurariam a conversão ou as threads das builds de herói.
_gravacao = ThreadPoolExecutor(max_workers=1, thread_name_prefix="busca-grava")


def _converter_fora(funcao, *args):
    return asyncio.get_running_loop().run_in_executor(_conversao, funcao, *args)


# As três abaixo são puras (não tocam o estado do módulo) e rodam fora do laço.
def _ler_salvo(arquivo, mundo):
    mtime = arquivo.stat().st_mtime
    usuarios = json.loads(arquivo.read_text(encoding="utf-8"))
    return mtime, Catalogo(mundo, ((u["nome"], u["nick_no"]) for u in usuarios))


def _converter(bruto, mundo):
    dados = json.loads(bruto)
    if not isinstance(dados.get("users"), list):
        raise ValueError("Catálogo inválido")
    return Catalogo(mundo, ((u["nick_nm"], str(u["nick_no"]))
                            for u in dados["users"] if u.get("nick_nm") and u.get("nick_no")))


def _salvar(arquivo, usuarios):
    """A mesma lista de dicionários de sempre, montada aos pedaços para não
    voltar a ter o servidor inteiro em dicionários na memória."""
    pedacos = []
    for i in range(0, len(usuarios), 5000):
        lote = [usuarios[n] for n in range(i, min(i + 5000, len(usuarios)))]
        pedacos.append(json.dumps(lote, ensure_ascii=False)[1:-1].encode("utf-8", "replace"))
    gravar_bytes(arquivo, b"[" + b", ".join(pedacos) + b"]")


def _arquivo(mundo):
    return e7_gg.e7_api.CACHE_DIR / f"busca_{mundo}.json"


async def _baixar(session, mundo):
    """Baixa e converte o catálogo; os caches só mudam aqui, no laço."""
    try:
        async with session.get(f"{e7_gg.STATIC_BASE}/epic7_user_{mundo}.json",
                               timeout=e7_gg.REQUEST_TIMEOUT) as r:
            r.raise_for_status()
            bruto = await r.read()
        usuarios = await _converter_fora(_converter, bruto, mundo)
    except Exception:
        _falhou_em[mundo] = time.monotonic()
        raise
    _cache[mundo] = (time.time(), usuarios)
    _falhou_em.pop(mundo, None)
    try:
        await asyncio.get_running_loop().run_in_executor(_gravacao, _salvar, _arquivo(mundo), usuarios)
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
    """(`Catalogo`, antigo). `antigo` marca o mundo como indisponível na busca:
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
                        salvo = _cache[mundo] = await _converter_fora(_ler_salvo, arquivo, mundo)
                    except (OSError, ValueError, KeyError, TypeError, AttributeError):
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


MELHORES = 30


def _varrer(chave, catalogos):
    """(os 30 melhores, total de achados) entre os nomes que contêm `chave`
    (já em minúsculas). Pura: só lê os catálogos, na ordem dada.

    Vem primeiro o nome igual, depois os que começam com a busca, depois o
    resto; em cada grupo, por nome e servidor. O nome igual é o menor dos que
    começam com ela, então ordenar os dois juntos já o põe na frente."""
    no_comeco, no_meio, total = [], [], 0
    for ordem, catalogo_ in enumerate(catalogos):
        comeco, meio = catalogo_.contendo(chave)
        total += len(comeco) + len(meio)
        no_comeco.append((ordem, catalogo_, comeco))
        no_meio.append((ordem, catalogo_, meio))

    melhores = []
    for grupo in (no_comeco, no_meio):
        if len(melhores) < MELHORES:
            melhores += heapq.nsmallest(MELHORES - len(melhores), (
                (c.dobrado(linha), c.mundo, ordem, linha) for ordem, c, linhas in grupo for linha in linhas))
    return [catalogos[ordem][linha] for _, _, ordem, linha in melhores], total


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
    catalogos, indisponiveis = [], []
    for m, resposta in zip(mundos, respostas):
        if isinstance(resposta, Exception):
            indisponiveis.append(m)
            continue
        usuarios, antigo = resposta
        if antigo:
            indisponiveis.append(m)
        catalogos.append(usuarios)
    # A varredura passa por ~540 mil nomes: fora do laço, como o download e a
    # conversão lá em cima.
    jogadores, total = await asyncio.to_thread(_varrer, chave, catalogos)
    resultado = {"jogadores": jogadores, "total": total,
                 "servidores_indisponiveis": indisponiveis}
    if not indisponiveis:
        _resultados[chave_cache] = (time.monotonic(), resultado)
        while len(_resultados) > 128:
            _resultados.popitem(last=False)
    return resultado


async def resolver(session, nome, mundo):
    usuarios, _ = await catalogo(session, mundo)
    usuario = usuarios.por_nome(nome)
    if usuario:
        return usuario
    raise e7_gg.JogadorNaoEncontrado(nome)
