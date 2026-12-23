"""
Busca e resume dados de build reais de jogadores a partir da API que alimenta
o site https://fribbels.github.io/e7/hero-library.html.

Fluxo:
- artifactdata.json: catálogo de artefatos, usado só para traduzir o código do
  artefato (ex: "efw37") no nome dele (cache longo).
- POST .../getBuilds com o nome do herói: lista de builds enviadas por jogadores
  (cache mais curto, por herói).

A partir da lista de builds calculamos: médias de stats, o combo de sets mais
usado e o artefato mais usado — a mesma lógica que o próprio site usa no
heroBuilds.js, só que em Python.
"""

import asyncio
import json
import re
import secrets
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import TYPE_CHECKING

import aiohttp

# discord.py custa ~0,28s de import e aqui só aparece na anotação de
# apply_summary_to_embed — nenhuma função deste módulo chama a biblioteca. Quem
# monta embed já importa discord por conta própria; para o painel Flask, que
# importa e7_api só pelas builds, era 0,28s de espera no arranque sem uso
# nenhum. Sob TYPE_CHECKING a anotação continua valendo para o editor.
if TYPE_CHECKING:
    import discord

HERO_CACHE_URL = "https://e7-optimizer-game-data.s3-accelerate.amazonaws.com/herodata.json"
ARTIFACT_CACHE_URL = "https://e7-optimizer-game-data.s3-accelerate.amazonaws.com/artifactdata.json"
GET_BUILDS_URL = "https://krivpfvxi0.execute-api.us-west-2.amazonaws.com/dev/getBuilds"
ARTIFACT_ICON_TEMPLATE = (
    "https://static.smilegatemegaport.com/event/live/epic7/guide/"
    "wearingStatus/images/artifact/{code}_ico.png"
)
HERO_BANNER_TEMPLATE = (
    "https://raw.githubusercontent.com/fribbels/Fribbels-Epic-7-Optimizer/"
    "main/data/cachedimages/{code}_su.png"
)

CATALOG_TTL_SECONDS = 24 * 3600
# 24h, igual aos catálogos. São milhares de builds de jogadores por herói, então
# a média de stats e o ranking de sets mal se mexem em um dia — enquanto cada
# revalidação de herói popular custa ~3s (1,2 MB baixados do fribbels mais a
# pausa de INTERVALO_MINIMO). Com 6h quase todo herói vencia entre uma visita e
# a seguinte, e quem abria a ficha ficava olhando o esqueleto; são 391 heróis,
# ninguém revisita todos dentro da janela.
BUILDS_TTL_SECONDS = 24 * 3600
# Resposta sem builds (herói recém-lançado, que o fribbels ainda não recebeu)
# vale bem menos: em 02-03/12/2026 a Cecília Coelhinha Maid ficou com a ficha
# vazia até a tarde do dia seguinte, com o fribbels já tendo builds dela desde
# a manhã. Uma ida por hora a um herói sem dados é pouco para o fribbels.
BUILDS_TTL_VAZIO_SECONDS = 3600
REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=15)
MIN_SAMPLE_SIZE = 5

# Incrementar sempre que o formato salvo em disco por _get_rows_and_summary()
# mudar, pra invalidar automaticamente o cache de versões antigas.
SUMMARY_SCHEMA_VERSION = 6

CACHE_DIR = Path(__file__).resolve().parent.parent / "cache"
CACHE_DIR.mkdir(exist_ok=True)
HERO_CACHE_FILE = CACHE_DIR / "herodata.json"
ARTIFACT_CACHE_FILE = CACHE_DIR / "artifactdata.json"
BUILDS_CACHE_DIR = CACHE_DIR / "builds"
BUILDS_CACHE_DIR.mkdir(exist_ok=True)

# Sets que só "ativam" com 4 peças (não têm bônus de 2 peças no jogo). As
# chaves são as que a API do fribbels devolve (set_opener, set_weak), não os
# nomes internos do otimizador (set_warfare, set_weakening); tests garantem que
# as duas tabelas concordam. Faltando uma chave aqui, o set de 4 peças sai como
# "Opener Set (2)" sem bônus algum.
FOUR_PIECE_SETS_INGAME = {
    "set_att", "set_counter", "set_cri_dmg", "set_rage", "set_revenge",
    "set_scar", "set_speed", "set_vampire", "set_shield", "set_revenant",
    "set_riposte", "set_opener", "set_weak",
}

SET_DISPLAY_NAMES = {
    "set_acc": "Hit Set",
    "set_att": "Attack Set",
    "set_coop": "Unity Set",
    "set_counter": "Counter Set",
    "set_cri_dmg": "Destruction Set",
    "set_cri": "Critical Set",
    "set_def": "Defense Set",
    "set_immune": "Immunity Set",
    "set_max_hp": "Health Set",
    "set_penetrate": "Penetration Set",
    "set_rage": "Rage Set",
    "set_res": "Resist Set",
    "set_revenge": "Revenge Set",
    "set_scar": "Injury Set",
    "set_speed": "Speed Set",
    "set_vampire": "Lifesteal Set",
    "set_shield": "Protection Set",
    "set_torrent": "Torrent Set",
    "set_revenant": "Reversal Set",
    "set_riposte": "Riposte Set",
}

# Títulos exibidos no Discord que não batem com o nome oficial no fribbels
# depois de remover o emoji de elemento (diferenças de grafia/pontuação).
TITLE_NAME_OVERRIDES = {
    "Angelica of light angel": "Angel of Light Angelica",
    "Baal e Sezan": "Baal & Sezan",
    "Sage Baal e Sezan": "Sage Baal & Sezan",
    "Sulthan": "Suthan",
    "Ae-Giselle": "ae-GISELLE",
    "Ae-Karina": "ae-KARINA",
    "Ae-Ningning": "ae-NINGNING",
    "Ae-Winter": "ae-WINTER",
}
_EMOJI_RE = re.compile(r"[\U0001F300-\U0001FAFF☀-➿]")


def hero_name_from_title(title: str) -> str:
    """Extrai o nome do herói usado pela API do fribbels a partir do título
    exibido no Discord (ex: "Guard Captain Krau 🔥" -> "Guard Captain Krau")."""
    name = _EMOJI_RE.sub("", title).strip()
    return TITLE_NAME_OVERRIDES.get(name, name)


class FalhaAoBuscar(Exception):
    """A API do fribbels não respondeu e não havia nada em cache para mostrar.
    Serve para o bot não dizer "não há builds" quando o problema foi de rede."""


# A API bloqueia (HTTP 403) quem manda muitas requisições em sequência, então
# espaçamos os pedidos e só deixamos um rodar por vez.
INTERVALO_MINIMO = 1.0
_rate_lock = asyncio.Lock()
_ultimo_pedido = 0.0

# Uma falha isolada aqui (timeout, 429, 503) deixava o herói com a tela de
# "sem builds", porque não havia nova tentativa nenhuma — bastava um tropeço no
# primeiro acesso a um herói (cache frio) pra quem estava vendo o site levar a
# impressão de que o personagem não tem dados. Com várias pessoas navegando ao
# mesmo tempo (uma live, por exemplo) isso fica bem mais provável.
# O tempo total precisa caber no prazo da ficha do herói no painel (12 s em
# BUILDS_PRAZO_PAINEL do admin, 15 s no rodar()): no pior caso são 1 (fila de
# 1 pedido/s) + 6 + 0,7 + 6 ≈ 13,7 s. Eram 3 tentativas de 10 s (≈ 32 s, num
# limite de 40 s): no pico do patch 8.7 cada herói de cache frio prendia uma
# thread do waitress por meio minuto, e 6 s ainda é o dobro do que o fribbels
# leva para responder num herói popular (~3 s).
BUILDS_TENTATIVAS = 2
BUILDS_TIMEOUT = aiohttp.ClientTimeout(total=6)
BUILDS_BACKOFF = 0.7

# Com o fribbels fora do ar, cada herói de cache frio segurava o _rate_lock por
# até ~14 s (2 tentativas), e os pedidos seguintes esperavam na fila para
# repetir o mesmo fracasso — estourando o prazo do painel. Depois de um pedido
# esgotar as tentativas por falha de rede, ou de o fribbels recusar com 403
# (bloqueio) ou com 429 até a última tentativa, os demais falham na hora por
# este tempo (e caem na cópia velha ou em FalhaAoBuscar, como já caíam).
BUILDS_DISJUNTOR_SEGUNDOS = 45.0
_falha_de_rede_ate = 0.0

# Herói que o fribbels recusou (403, 429 esgotado, ou outro 4xx: herói que ele
# não conhece) -> até quando não adianta pedir de novo. Sem isto o herói sem
# cópia em disco (Rose e Baiken em 30/10/2026: 403) voltava ao fribbels em
# TODA visita, cada uma na fila de 1 pedido/s, e cada 403 a mais é mais um
# motivo para a API seguir bloqueando. Vale BUILDS_ESPERA_APOS_FALHA, o mesmo
# tempo que a cópia velha ganha depois de uma falha.
_builds_recusado_ate = {}


class _FribbelsForaDoAr(Exception):
    """Disjuntor aberto: falhou há pouco, nem tenta de novo."""

# Erros que não melhoram tentando de novo (pedido inválido/herói inexistente).
# O 429 fica de fora de propósito: esse é justamente o que passa com uma pausa.
def _nao_adianta_repetir(e: Exception) -> bool:
    return (
        isinstance(e, aiohttp.ClientResponseError)
        and 400 <= e.status < 500
        and e.status != 429
    )


def _e_bloqueio(e: Exception) -> bool:
    """403 é como a API diz "pare de pedir" (ver INTERVALO_MINIMO); o 429 só
    chega aqui depois da última tentativa, quando a pausa não adiantou."""
    return isinstance(e, aiohttp.ClientResponseError) and e.status in (403, 429)


def _recusar_heroi(hero_name: str) -> None:
    agora = time.time()
    for nome in [n for n, ate in _builds_recusado_ate.items() if ate <= agora]:
        del _builds_recusado_ate[nome]
    _builds_recusado_ate[hero_name] = agora + BUILDS_ESPERA_APOS_FALHA

_hero_catalog = {"data": None, "ts": 0.0}
_artifact_catalog = {"data": None, "ts": 0.0}
_artifacts_by_code = None
# Catálogo de onde o mapa acima saiu. O catálogo se renova a cada 24 h (objeto
# novo em _artifact_catalog["data"]); o mapa acompanha essa troca em vez de
# ficar congelado até o processo reiniciar.
_artifacts_by_code_de = None
_builds_memory_cache = {}
# Cada herói guarda milhares de linhas cruas (~3,4 MB): com os 282 na memória
# o processo passava de 950 MB, e no bot bastava alguém pedir herói por herói.
# Ficam os usados por último; o resto volta do disco quando for pedido.
BUILDS_MEMORIA_MAX = 64
# O painel lê a memória na própria thread do pedido (`builds_em_dia`), e quem
# grava é o laço: trocar um herói de lugar na fila são duas operações.
_builds_trava = threading.Lock()


def _lembrar_builds(hero_name: str, ts: float, data) -> None:
    """Guarda na memória como o mais recente e solta os mais antigos."""
    with _builds_trava:
        _builds_memory_cache.pop(hero_name, None)
        _builds_memory_cache[hero_name] = (ts, data)
        while len(_builds_memory_cache) > BUILDS_MEMORIA_MAX:
            _builds_memory_cache.pop(next(iter(_builds_memory_cache)), None)


# heróis com a cópia sendo aberta do disco, e os que estão sendo buscados no
# fribbels (um por vez por herói, nos dois casos)
_builds_abrindo = {}
_builds_renovando = {}


# Disco e conta pesada saem do laço. O painel tem um laço só para todas as
# rotas: um arquivo de builds (até 1,3 MB) lido nele com o disco lento parava
# junto a ficha de outros heróis, a prévia de artefato e a live. O grupo de
# threads é próprio porque o do `asyncio.to_thread` tem poucas vagas e é da
# busca de jogador: um disco travado ocuparia todas.
_oficina = ThreadPoolExecutor(max_workers=4, thread_name_prefix="e7-disco")


async def _fora_do_laco(funcao, *args):
    return await asyncio.get_running_loop().run_in_executor(_oficina, funcao, *args)


def _tarefa_unica(em_curso: dict, chave, fabrica):
    """A tarefa em andamento para `chave`, criando uma só se não houver.

    Quem espera usa `asyncio.shield`: desistir pelo prazo do painel não pode
    cancelar a tarefa que os outros também estão esperando."""
    tarefa = em_curso.get(chave)
    if tarefa is None or tarefa.done():
        tarefa = asyncio.create_task(fabrica())
        em_curso[chave] = tarefa

        def _fim(t):
            if em_curso.get(chave) is t:
                del em_curso[chave]
            if not t.cancelled():
                t.exception()   # quem esperava já a recebeu; só não vira aviso de "never retrieved"
        tarefa.add_done_callback(_fim)
    return tarefa
# Depois de uma falha, a cópia velha vale por mais este tempo: sem isso ela ia
# para a memória com a data antiga, continuava vencida, e cada visita seguinte
# voltava ao fribbels (que já estava recusando) pela fila de 1 s.
BUILDS_ESPERA_APOS_FALHA = 30 * 60


def _load_disk_json(path: Path):
    if not path.exists():
        return None, 0.0
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):       # JSON quebrado ou bytes que não são UTF-8
        return None, 0.0
    # Arquivo com JSON válido mas de outro formato (lista solta, `null`, `ts`
    # que não é número) conta como arquivo ausente: o `.get` numa lista subia
    # como AttributeError e a rota respondia 500 em vez de buscar de novo.
    if not isinstance(payload, dict):
        return None, 0.0
    ts = payload.get("ts", 0.0)
    if isinstance(ts, bool) or not isinstance(ts, (int, float)):
        ts = 0.0
    return payload.get("data"), ts


def _save_disk_json(path: Path, data, ts: float):
    # Grava atômico, como o resto do projeto: um arquivo de builds passa de
    # 1 MB, e o painel é morto e reerguido pelo supervisor a qualquer momento.
    # Escrevendo direto no destino, uma queda no meio deixava JSON truncado —
    # que _load_disk_json descarta, devolvendo o herói para a rede justamente
    # no acesso seguinte ao restart. O nome temporário é único porque bot,
    # painel e explorador podem estar salvando o mesmo herói ao mesmo tempo.
    temporario = path.with_suffix("." + secrets.token_hex(8) + ".tmp")
    try:
        temporario.write_text(json.dumps({"data": data, "ts": ts}), encoding="utf-8")
        temporario.replace(path)
    except OSError:
        pass
    finally:
        temporario.unlink(missing_ok=True)


def _builds_cache_path(hero_name: str) -> Path:
    safe_name = "".join(c if c.isalnum() else "_" for c in hero_name)
    return BUILDS_CACHE_DIR / f"{safe_name}.json"


# Catálogo (endereço) -> leitura do disco e renovação em andamento.
_catalogos_lendo = {}
_catalogos_renovando = {}
# Catálogo que não baixou -> até quando nem quem espera a renovação tenta de
# novo. A rotina pede o mesmo catálogo três vezes seguidas, e com o S3 fora
# cada uma gastaria os 15 s do prazo.
_catalogos_pausa_ate = {}


async def _get_catalog(session: aiohttp.ClientSession, url: str, memory: dict, disk_path: Path,
                       esperar: bool = False, validade: float = CATALOG_TTL_SECONDS):
    """O catálogo, da memória, do disco ou do S3 do fribbels.

    Cópia vencida sai na hora e a renovação corre por trás, uma por catálogo:
    vencidas as 24 h, todo pedido esperava o S3 (até 15 s) e cada um baixava o
    arquivo de novo. Sem cópia nenhuma, quem pede junto espera o mesmo download.

    `esperar=True` é para quem precisa da lista nova agora e não fica no ar
    para vê-la chegar: a rotina diária (que ao terminar cancelaria a renovação)
    e a lista de heróis do bot. `validade` diz a partir de que idade renovar."""
    veio_do_disco = memory["data"] is None
    if veio_do_disco:
        await asyncio.shield(_tarefa_unica(
            _catalogos_lendo, url, lambda: _copiar_catalogo_do_disco(memory, disk_path)))

    agora = time.time()
    em_dia = memory["data"] is not None and agora - memory["ts"] < validade
    if memory["data"] is not None:
        em_curso = _catalogos_renovando.get(url)
        renovando = em_curso is not None and not em_curso.done()
        if not esperar and (em_dia or renovando):
            return memory["data"]
        if esperar and not renovando and (em_dia or agora < _catalogos_pausa_ate.get(url, 0.0)):
            return memory["data"]

    tarefa = _tarefa_unica(_catalogos_renovando, url, lambda: _renovar_catalogo(
        session, url, memory, disk_path, validade, reler=not veio_do_disco))
    if memory["data"] is not None and not esperar:
        # A cópia velha vale mais meia hora desde já: se a renovação falhar ou
        # for cancelada, a próxima visita não volta ao S3 na hora.
        memory["ts"] = max(memory["ts"], agora - CATALOG_TTL_SECONDS + BUILDS_ESPERA_APOS_FALHA)
        return memory["data"]
    return await asyncio.shield(tarefa)


async def _copiar_catalogo_do_disco(memory: dict, disk_path: Path) -> None:
    data, ts = await _fora_do_laco(_load_disk_json, disk_path)
    if data is not None and memory["data"] is None:
        memory["data"] = data
        memory["ts"] = ts


async def _renovar_catalogo(session: aiohttp.ClientSession, url: str, memory: dict, disk_path: Path,
                            validade: float, reler: bool):
    if reler:
        # A rotina diária roda em outro processo e já pode ter trocado o arquivo.
        disk_data, disk_ts = await _fora_do_laco(_load_disk_json, disk_path)
        if disk_data is not None:
            memory["data"] = disk_data
            if time.time() - disk_ts < validade:
                memory["ts"] = disk_ts
                return disk_data

    try:
        async with session.get(url, timeout=REQUEST_TIMEOUT) as resp:
            resp.raise_for_status()
            data = await _fora_do_laco(json.loads, await resp.read())
    except (aiohttp.ClientError, ValueError, asyncio.TimeoutError, TimeoutError):
        # Catálogo de ontem serve: sem isto, vencidas as 24 h, uma queda do S3
        # do fribbels virava 500 em Artefatos e na ficha de todo herói, com o
        # arquivo bom parado no disco. Vale por mais meia hora e tenta de novo.
        agora = time.time()
        _catalogos_pausa_ate[url] = agora + BUILDS_ESPERA_APOS_FALHA
        if memory["data"] is None:
            raise
        memory["ts"] = max(memory["ts"], agora - CATALOG_TTL_SECONDS + BUILDS_ESPERA_APOS_FALHA)
        return memory["data"]

    agora = time.time()
    memory["data"] = data
    memory["ts"] = agora
    _catalogos_pausa_ate.pop(url, None)
    await _fora_do_laco(_save_disk_json, disk_path, data, agora)
    return data


async def get_artifact_catalog(session: aiohttp.ClientSession, esperar: bool = False,
                               validade: float = CATALOG_TTL_SECONDS):
    return await _get_catalog(session, ARTIFACT_CACHE_URL, _artifact_catalog, ARTIFACT_CACHE_FILE,
                              esperar, validade)


async def _get_artifacts_by_code(session: aiohttp.ClientSession):
    global _artifacts_by_code, _artifacts_by_code_de
    # Espera a lista nova: o nome do artefato vai gravado no arquivo do herói,
    # e com a cópia velha o recém-lançado ficava "Desconhecido" por 24 h.
    catalog = await get_artifact_catalog(session, esperar=True)
    # Um artefato lançado depois de o processo subir aparecia como
    # "Desconhecido" no bot e no painel até o restart: o mapa era feito uma
    # única vez. Agora ele é refeito sempre que o catálogo for outro.
    if _artifacts_by_code is None or _artifacts_by_code_de is not catalog:
        _artifacts_by_code = {
            info["code"]: name for name, info in catalog.items()
            if isinstance(info, dict) and info.get("code")
        }
        _artifacts_by_code_de = catalog
    return _artifacts_by_code


async def get_hero_catalog(session: aiohttp.ClientSession, esperar: bool = False,
                           validade: float = CATALOG_TTL_SECONDS):
    return await _get_catalog(session, HERO_CACHE_URL, _hero_catalog, HERO_CACHE_FILE,
                              esperar, validade)


async def get_hero_portrait_url(session: aiohttp.ClientSession, hero_name: str):
    """URL da arte oficial do herói, hospedada no GitHub do fribbels — estável,
    ao contrário de links de anexo do Discord, que expiram.

    Prefere o banner "_su" (a arte larga, com fundo transparente, que o próprio
    site usa no topo da página do herói); cai para a thumbnail se não existir.
    """
    return _retrato(await get_hero_catalog(session), hero_name)


def retrato_em_dia(hero_name: str):
    """(True, URL da arte) quando o catálogo em memória está em dia, sem
    passar pelo laço; (False, None) quando é preciso ir pelo caminho normal."""
    catalogo = _hero_catalog["data"]
    if catalogo is None or time.time() - _hero_catalog["ts"] >= CATALOG_TTL_SECONDS:
        return False, None
    return True, _retrato(catalogo, hero_name)


def _retrato(catalog: dict, hero_name: str):
    hero = catalog.get(hero_name)
    if not hero:
        return None

    code = hero.get("code")
    if code:
        return HERO_BANNER_TEMPLATE.format(code=code)

    assets = hero.get("assets", {})
    url = assets.get("thumbnail") or assets.get("icon")
    if url and "question_circle" in url:
        url = assets.get("icon")
    return url


# Sets que apareceram nos dados sem estar no mapa acima (lançamentos novos do
# jogo). Guardamos para o painel poder oferecê-los e avisar que ficam sem ícone.
SETS_DESCONHECIDOS = {}


def nome_do_set(chave: str) -> str:
    """Nome amigável de um set. Quando o jogo lança um set novo, ele aparece
    aqui antes de existir no mapa acima (e o próprio site do fribbels também
    ainda não o traduz) — nesse caso montamos o nome a partir da chave, para o
    card não exibir algo como "set_chase (2)"."""
    if chave in SET_DISPLAY_NAMES:
        return SET_DISPLAY_NAMES[chave]
    limpo = chave[4:] if chave.startswith("set_") else chave
    nome = limpo.replace("_", " ").title() + " Set"
    SETS_DESCONHECIDOS[chave] = nome
    return nome


def codigo_do_set(nome: str) -> str:
    """Caminho inverso de nome_do_set: do nome exibido ("Opener Set") para a
    chave curta do jogo ("opener"). Serve para montar a URL de fontes que
    indexam o ícone pela chave em vez do nome.

    Os sets antigos não têm reversão óbvia ("Destruction Set" vem de
    "set_cri_dmg"), por isso a busca acontece no mapa; a dedução pelo texto só
    entra para set novo, onde o nome foi montado a partir da própria chave."""
    for chave, exibido in list(SET_DISPLAY_NAMES.items()) + list(SETS_DESCONHECIDOS.items()):
        if exibido == nome:
            return chave[4:] if chave.startswith("set_") else chave

    limpo = nome[:-4] if nome.endswith(" Set") else nome
    return limpo.strip().lower().replace(" ", "_")


def _convert_to_full_sets(sets: dict) -> dict:
    result = {}
    for key, raw_value in sets.items():
        value = int(raw_value)
        if key in FOUR_PIECE_SETS_INGAME:
            if value > 3:
                result[key] = 4
        elif value == 6:
            result[key] = 6
        elif value >= 4:
            result[key] = 4
        elif value >= 2:
            result[key] = 2
    return result


def _format_set_combo(full_sets: dict) -> str:
    parts = []
    for key, pieces in full_sets.items():
        name = nome_do_set(key)
        parts.append(f"{name} ({pieces})")
    return " + ".join(parts) if parts else "Sem set fixo"


# O próprio site lista até 9 combos de set e 9 artefatos.
TOP_N = 9


def _row_for_frontend(row: dict, artifacts_by_code: dict) -> dict:
    """Uma build individual, no formato que o painel usa para filtrar por
    set/artefato no navegador (o mesmo princípio do heroBuilds.js do site,
    só que a agregação por padrão já vem pronta do backend)."""
    full_sets = _convert_to_full_sets(row.get("sets", {}))
    artifact_code = row.get("artifactCode")
    artifact = None
    if artifact_code:
        artifact = {
            "code": artifact_code,
            "name": artifacts_by_code.get(artifact_code, "Desconhecido"),
            "icon": ARTIFACT_ICON_TEMPLATE.format(code=artifact_code),
        }
    return {
        "atk": row.get("atk", 0),
        "def": row.get("def", 0),
        "hp": row.get("hp", 0),
        "spd": row.get("spd", 0),
        "chc": row.get("chc", 0),
        "chd": row.get("chd", 0),
        "eff": row.get("eff", 0),
        "efr": row.get("efr", 0),
        "sets": [
            {"key": key, "name": nome_do_set(key), "pieces": pieces}
            for key, pieces in full_sets.items()
        ],
        "artifact": artifact,
    }


def _aggregate(rows: list, artifacts_by_code: dict) -> dict:
    n = len(rows)
    totals = {"atk": 0, "def": 0, "hp": 0, "spd": 0, "chc": 0, "chd": 0, "eff": 0, "efr": 0}
    set_combo_counts = {}
    artifact_counts = {}

    for row in rows:
        for key in totals:
            totals[key] += row.get(key, 0)

        full_sets = _convert_to_full_sets(row.get("sets", {}))
        combo_key = tuple(sorted(full_sets.items()))
        set_combo_counts[combo_key] = set_combo_counts.get(combo_key, 0) + 1

        artifact_code = row.get("artifactCode")
        if artifact_code:
            artifact_counts[artifact_code] = artifact_counts.get(artifact_code, 0) + 1

    averages = {key: (total / n if n else 0) for key, total in totals.items()}

    ranked_sets = sorted(set_combo_counts.items(), key=lambda item: item[1], reverse=True)[:TOP_N]
    set_combos = [
        {
            "text": _format_set_combo(dict(combo_key)),
            "pct": round(count / n * 100, 1),
            "set_names": [nome_do_set(key) for key, _pieces in combo_key],
            # nome+peças de cada set do combo, pro painel casar com precisão
            # uma build individual (de /builds) contra este combo ao filtrar.
            "pieces_by_set": [
                {"name": nome_do_set(key), "pieces": pieces} for key, pieces in combo_key
            ],
        }
        for combo_key, count in ranked_sets
    ]

    ranked_artifacts = sorted(artifact_counts.items(), key=lambda item: item[1], reverse=True)[:TOP_N]
    artifacts = [
        {
            "code": code,
            "name": artifacts_by_code.get(code, "Desconhecido"),
            "pct": round(count / n * 100, 1),
            "icon": ARTIFACT_ICON_TEMPLATE.format(code=code),
        }
        for code, count in ranked_artifacts
    ]

    return {
        "sample_size": n,
        "avg_atk": round(averages["atk"]),
        "avg_def": round(averages["def"]),
        "avg_hp": round(averages["hp"]),
        "avg_spd": round(averages["spd"]),
        "avg_crit_rate": round(min(averages["chc"], 100)),
        "avg_crit_dmg": round(min(averages["chd"], 350)),
        "avg_eff": round(averages["eff"]),
        "avg_res": round(averages["efr"]),
        "set_combos": set_combos,
        "artifacts": artifacts,
    }


def _is_current_schema(data) -> bool:
    # data é None só quando o cache em disco não existe/está corrompido; isso
    # não depende do esquema, então continua válido mesmo após uma mudança de
    # formato (só descartamos o que tiver "schema_version" antiga).
    # Cópia que não é dicionário (arquivo de builds com uma lista em "data")
    # não é de esquema nenhum: fica de fora e o herói é buscado de novo.
    return data is None or (isinstance(data, dict) and data.get("schema_version") == SUMMARY_SCHEMA_VERSION)


def _validade(data) -> float:
    """Quanto tempo uma cópia de builds vale: 24 h com builds, 1 h sem."""
    return BUILDS_TTL_SECONDS if data and data.get("rows") else BUILDS_TTL_VAZIO_SECONDS


def builds_em_dia(hero_name: str):
    """As builds do herói na memória, se ainda valem; senão None.

    Não passa pelo laço nem pelo disco: o painel chama isto na thread do
    pedido, e herói já aberto responde mesmo com o laço ocupado."""
    with _builds_trava:
        cached = _builds_memory_cache.get(hero_name)
        if (not cached or not _is_current_schema(cached[1])
                or time.time() - cached[0] >= _validade(cached[1])):
            return None
        # usado agora: vai para o fim da fila
        _builds_memory_cache.pop(hero_name)
        _builds_memory_cache[hero_name] = cached
        return cached[1]


def builds_na_memoria(hero_name: str):
    """As builds em memória, de qualquer idade: é o que resta entregar quando
    a busca falhou ou o prazo estourou. None se não há, ou se a cópia é a de um
    herói sem builds: vencida, ela não diz se ele continua sem."""
    with _builds_trava:
        cached = _builds_memory_cache.get(hero_name)
    if not cached or not _is_current_schema(cached[1]) or not cached[1].get("rows"):
        return None
    return cached[1]


async def _get_rows_and_summary(session: aiohttp.ClientSession, hero_name: str) -> dict:
    """Busca (ou usa cache de) as builds cruas de um herói junto com o resumo
    agregado delas. Guardar as duas coisas juntas evita bater duas vezes na
    API do fribbels: o bot só quer o resumo (get_build_summary), o painel
    também quer as linhas cruas para o filtro clicável (get_build_rows)."""
    pronto = builds_em_dia(hero_name)
    if pronto is not None:
        return pronto
    if hero_name in _builds_renovando:
        # a cópia vencida já está na memória e a nova já foi pedida: não há
        # por que reler o arquivo a cada visita enquanto ela não chega
        copia = builds_na_memoria(hero_name)
        if copia:
            return copia
    # Quem chega enquanto outro pedido já abre o mesmo herói espera aquele, em
    # vez de ler o mesmo arquivo de 1 MB outra vez.
    return await asyncio.shield(_tarefa_unica(
        _builds_abrindo, hero_name, lambda: _abrir_builds(session, hero_name)))


async def _abrir_builds(session: aiohttp.ClientSession, hero_name: str) -> dict:
    """As builds de um herói que não está na memória: do disco ou do fribbels."""
    disk_data, disk_ts = await _fora_do_laco(_load_disk_json, _builds_cache_path(hero_name))
    # A busca nova pode ter terminado durante a leitura do arquivo velho.
    pronto = builds_em_dia(hero_name)
    if pronto is not None:
        return pronto
    if disk_data is not None and _is_current_schema(disk_data):
        if time.time() - disk_ts < _validade(disk_data):
            _lembrar_builds(hero_name, disk_ts, disk_data)
            return disk_data

    def renovar():
        return _tarefa_unica(_builds_renovando, hero_name,
                             lambda: _buscar_builds(session, hero_name, disk_data, disk_ts))

    # Vencida: entrega a de ontem na hora e renova por trás. A média de
    # milhares de builds mal se mexe num dia, e a ficha deixava a primeira
    # visita do dia a cada herói esperando 2–3 s pelo fribbels.
    # Cópia vencida SEM builds não tem o que entregar: entregá-la fazia a
    # primeira visita depois da validade ver a ficha vazia de novo. Ela segue
    # para a busca de baixo e espera a resposta nova (que, se falhar, devolve
    # a mesma cópia vazia).
    if disk_data is not None and _is_current_schema(disk_data) and disk_data.get("rows"):
        # com a data antiga: continua vencida, só não precisa ser relida
        _lembrar_builds(hero_name, disk_ts, disk_data)
        renovar()
        return disk_data

    # Sem cópia nenhuma: quem chega enquanto outro pedido já busca o mesmo
    # herói espera aquela busca em vez de entrar na fila de 1 pedido/s para
    # repetir a mesma ida ao fribbels. O shield deixa a busca terminar (e
    # gravar o cache) mesmo se quem esperava desistir pelo prazo do painel.
    return await asyncio.shield(renovar())


async def _buscar_builds(session: aiohttp.ClientSession, hero_name: str,
                         disk_data, disk_ts) -> dict:
    global _ultimo_pedido, _falha_de_rede_ate
    disk_path = _builds_cache_path(hero_name)
    try:
        artifacts_by_code = await _get_artifacts_by_code(session)
        if time.time() < _falha_de_rede_ate or time.time() < _builds_recusado_ate.get(hero_name, 0.0):
            raise _FribbelsForaDoAr()
        async with _rate_lock:
            # Quem esperava na fila enquanto outro pedido esgotava as tentativas
            # não deve repetir os 30 s de fracasso.
            if time.time() < _falha_de_rede_ate:
                raise _FribbelsForaDoAr()
            for tentativa in range(BUILDS_TENTATIVAS):
                espera = INTERVALO_MINIMO - (time.time() - _ultimo_pedido)
                if espera > 0:
                    await asyncio.sleep(espera)
                _ultimo_pedido = time.time()

                try:
                    async with session.post(
                        GET_BUILDS_URL,
                        data=hero_name.encode("utf-8"),
                        headers={"Content-Type": "text/plain"},
                        timeout=BUILDS_TIMEOUT,
                    ) as resp:
                        resp.raise_for_status()
                        text = await resp.text()
                        payload = await _fora_do_laco(json.loads, text)
                    break
                except (aiohttp.ClientError, json.JSONDecodeError,
                        asyncio.TimeoutError, TimeoutError) as e:
                    if _nao_adianta_repetir(e) or tentativa == BUILDS_TENTATIVAS - 1:
                        if _e_bloqueio(e) or _nao_adianta_repetir(e):
                            _recusar_heroi(hero_name)
                        if _e_bloqueio(e) or not _nao_adianta_repetir(e):
                            # bloqueio ou rede esgotada: ninguém tenta por um
                            # tempo; o 404 de um herói só diz respeito a ele
                            _falha_de_rede_ate = time.time() + BUILDS_DISJUNTOR_SEGUNDOS
                        raise
                    await asyncio.sleep(BUILDS_BACKOFF * (2 ** tentativa))
    except (aiohttp.ClientError, json.JSONDecodeError, asyncio.TimeoutError, TimeoutError,
            _FribbelsForaDoAr) as e:
        # Um cache vencido é muito melhor que uma mensagem de erro: os dados de
        # build mudam devagar, então mostrar algo de horas atrás é aceitável.
        if disk_data is not None and _is_current_schema(disk_data):
            espera = time.time() - _validade(disk_data) + BUILDS_ESPERA_APOS_FALHA
            _lembrar_builds(hero_name, max(disk_ts, espera), disk_data)
            return disk_data
        raise FalhaAoBuscar(f"não consegui buscar as builds de {hero_name}") from e

    now = time.time()
    # A resposta boa é {"data": [ {build}, ... ]}. `{"data": null}`, uma lista
    # solta ou qualquer outro formato contam como "veio sem builds" e seguem o
    # caminho da lista vazia logo abaixo, em vez de estourar no `.get`/`len`.
    rows = payload.get("data") if isinstance(payload, dict) else None
    rows = [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []
    if len(rows) < MIN_SAMPLE_SIZE:
        # Erro de rede já vira FalhaAoBuscar lá em cima, mas sobra um jeito de
        # envenenar o cache: a API responder 200 com lista vazia. Para um herói
        # que já tinha milhares de builds isso é tropeço dela, não herói sem
        # dados — e gravar por cima apagaria o cache bom e deixaria a ficha
        # anunciando "sem builds" pelas horas seguintes. Preservamos o que já
        # havia; herói novo de verdade cai no caso de baixo, porque não existe
        # nada em disco para preservar.
        if disk_data is not None and _is_current_schema(disk_data) and disk_data.get("rows"):
            _lembrar_builds(hero_name, now, disk_data)
            await _fora_do_laco(_save_disk_json, disk_path, disk_data, now)
            return disk_data
        data = {"schema_version": SUMMARY_SCHEMA_VERSION, "rows": None, "summary": None}
    else:
        data = await _fora_do_laco(_montar_builds, rows, artifacts_by_code)

    _lembrar_builds(hero_name, now, data)
    await _fora_do_laco(_save_disk_json, disk_path, data, now)
    return data


def _montar_builds(rows: list, artifacts_by_code: dict) -> dict:
    return {
        "schema_version": SUMMARY_SCHEMA_VERSION,
        "rows": [_row_for_frontend(row, artifacts_by_code) for row in rows],
        "summary": _aggregate(rows, artifacts_by_code),
    }


async def get_build_summary(session: aiohttp.ClientSession, hero_name: str):
    """Retorna um resumo de build para o herói, ou None se não houver dados/erro."""
    data = await _get_rows_and_summary(session, hero_name)
    return data["summary"]


async def get_build_rows(session: aiohttp.ClientSession, hero_name: str):
    """Builds individuais já normalizadas, para o painel filtrar por
    set/artefato no navegador. None nas mesmas condições que get_build_summary
    (menos que MIN_SAMPLE_SIZE builds)."""
    data = await _get_rows_and_summary(session, hero_name)
    return data["rows"]


def apply_summary_to_embed(embed: "discord.Embed", summary: dict, footer_icon_url: str = None) -> None:
    """Adiciona campos de stats/set/artefato ao embed e ajusta o rodapé."""
    embed.add_field(
        name="📊 Stats médias dos jogadores",
        value=(
            f"⚔️ ATK: **{summary['avg_atk']}**\n"
            f"🛡️ DEF: **{summary['avg_def']}**\n"
            f"❤️ HP: **{summary['avg_hp']}**\n"
            f"💨 SPD: **{summary['avg_spd']}**\n"
            f"🎯 Crit: **{summary['avg_crit_rate']}%**\n"
            f"💥 Crit Dmg: **{summary['avg_crit_dmg']}%**\n"
            f"✨ Efetividade: **{summary['avg_eff']}%**\n"
            f"🔰 Resistência: **{summary['avg_res']}%**"
        ),
        inline=True,
    )
    if summary["set_combos"]:
        embed.add_field(
            name="🧩 Sets mais usados",
            value="\n".join(f"**{c['pct']}%** — {c['text']}" for c in summary["set_combos"]),
            inline=True,
        )
    if summary["artifacts"]:
        embed.add_field(
            name="💠 Artefatos mais usados",
            value="\n".join(f"**{a['pct']}%** — {a['name']}" for a in summary["artifacts"]),
            inline=True,
        )
        embed.set_thumbnail(url=summary["artifacts"][0]["icon"])

    embed.set_footer(
        text=(
            f"Baseado em {summary['sample_size']} builds de jogadores • "
            "fribbels.github.io/e7/hero-library.html"
        ),
        icon_url=footer_icon_url,
    )
