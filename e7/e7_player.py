"""
Acompanhamento de um jogador na Arena em Tempo Real (RTA).

Os dados vêm da API pública do E7 Analyzer — o mesmo backend que alimenta a
página https://e7-analyzer-slendymang.vercel.app/player-analyzer. De lá vem
tudo em código ("c1176", "efk01", "immune"); aqui traduzimos para nome, ícone e
elemento usando os catálogos que o bot já baixa do fribbels, para o painel não
precisar de nenhuma tabela própria.

O resultado é guardado em cache por alguns minutos: a API é de graça e mantida
por uma pessoa só, então não faz sentido bater nela a cada F5 do painel.
"""

import hashlib
import json
import time
from pathlib import Path

import aiohttp

from e7 import e7_api
from e7 import e7_image
from e7 import e7_index

API_BASE = "https://e7analyzerslendymang-production.up.railway.app/api"
PLAYER_URL = f"{API_BASE}/player-analyzer"

# O painel recarrega sozinho de 5 em 5 minutos; o cache tem a mesma janela para
# que o recarregamento automático não gere uma chamada nova toda vez.
TTL_SEGUNDOS = 300
REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=30)

CACHE_DIR = e7_api.CACHE_DIR / "jogadores"
CACHE_DIR.mkdir(exist_ok=True)

# Ícone dos heróis que ainda não existem no catálogo do fribbels (herói recém
# lançado costuma aparecer na API do analyzer antes de entrar no herodata).
ICONE_ANALYZER = "https://e7-analyzer-slendymang.vercel.app/assets/heroes/{code}.png"

# Artefato lançado há pouco responde 403 no CDN oficial da Smilegate (efw41,
# efk25 e efr32, por exemplo). O analyzer espelha todos, então fica de reserva.
ICONE_ARTEFATO_ALT = "https://e7-analyzer-slendymang.vercel.app/assets/artifacts/{code}.png"

# O fribbels só tem ícone dos sets antigos; os novos (opener, chase) não existem
# por lá. O analyzer tem os dois e os demais, com o mesmo código que a API manda.
ICONE_SET_ALT = "https://e7-analyzer-slendymang.vercel.app/assets/gear_sets/{code}.png"

_memoria = {}


class JogadorNaoEncontrado(Exception):
    """A API respondeu 404: ou o nome não existe, ou não há partida no filtro."""


class FalhaAoBuscar(Exception):
    """A API não respondeu e não havia nada em cache para mostrar."""


def _chave(nome: str, filtros: dict) -> str:
    bruto = json.dumps([nome.lower(), sorted(filtros.items())], ensure_ascii=False)
    return hashlib.sha1(bruto.encode("utf-8")).hexdigest()[:16]


async def _buscar_api(session: aiohttp.ClientSession, nome: str, filtros: dict) -> dict:
    params = {"playerName": nome, **filtros}
    async with session.get(PLAYER_URL, params=params, timeout=REQUEST_TIMEOUT) as r:
        if r.status == 404:
            raise JogadorNaoEncontrado(nome)
        if r.status != 200:
            raise FalhaAoBuscar(f"HTTP {r.status}")
        return await r.json(content_type=None)


async def _com_cache(session, nome: str, filtros: dict, forcar: bool) -> tuple:
    """Devolve (dados, idade_em_segundos). Quando a API falha mas existe algo em
    cache, entregamos o cache velho em vez de quebrar a tela."""
    chave = _chave(nome, filtros)
    agora = time.time()

    guardado = _memoria.get(chave)
    if guardado is None:
        arquivo = CACHE_DIR / f"{chave}.json"
        if arquivo.exists():
            try:
                with open(arquivo, "r", encoding="utf-8") as f:
                    guardado = json.load(f)
                _memoria[chave] = guardado
            except (OSError, json.JSONDecodeError):
                guardado = None

    if guardado and not forcar and agora - guardado["ts"] < TTL_SEGUNDOS:
        return guardado["dados"], agora - guardado["ts"]

    try:
        dados = await _buscar_api(session, nome, filtros)
    except JogadorNaoEncontrado:
        raise
    except Exception as e:
        if guardado:
            return guardado["dados"], agora - guardado["ts"]
        raise FalhaAoBuscar(str(e)) from e

    guardado = {"ts": agora, "dados": dados}
    _memoria[chave] = guardado
    try:
        with open(CACHE_DIR / f"{chave}.json", "w", encoding="utf-8") as f:
            json.dump(guardado, f, ensure_ascii=False)
    except OSError:
        pass
    return dados, 0.0


# ---------------- tradução de códigos ----------------
def _codigos_de_herois(dados: dict) -> set:
    """Todo código de herói citado na resposta. O hero_name_map já traz quase
    todos, mas heróis que só aparecem numa partida antiga ficam de fora dele."""
    codigos = set(dados.get("hero_name_map") or {})
    codigos.update(dados.get("hero_stats") or {})
    codigos.update(dados.get("my_prebans") or {})
    codigos.update(dados.get("enemy_prebans") or {})
    for lado in ("my_bans", "enemy_bans"):
        codigos.update((dados.get("post_draft_bans") or {}).get(lado) or {})

    for partida in dados.get("match_history") or []:
        for campo in ("myPrebans", "enemyPrebans", "myPicks", "enemyPicks"):
            codigos.update(partida.get(campo) or [])
        for campo in ("myBan", "enemyBan"):
            if partida.get(campo):
                codigos.add(partida[campo])
        for campo in ("myGear", "enemyGear"):
            codigos.update(partida.get(campo) or {})
        for linha in partida.get("combat_readiness") or []:
            if linha.get("hero"):
                codigos.add(linha["hero"])

    return {c for c in codigos if c}


def _codigos_de_artefatos(dados: dict) -> set:
    codigos = set()
    for partida in dados.get("match_history") or []:
        for campo in ("myGear", "enemyGear"):
            for equipamento in (partida.get(campo) or {}).values():
                if equipamento.get("artifact"):
                    codigos.add(equipamento["artifact"])
    return codigos


def _chaves_de_sets(dados: dict) -> set:
    chaves = set()
    for partida in dados.get("match_history") or []:
        for campo in ("myGear", "enemyGear"):
            for equipamento in (partida.get(campo) or {}).values():
                chaves.update(equipamento.get("gearSets") or [])
    return chaves


def _catalogo(dados: dict, herois_por_codigo: dict, artefatos_por_codigo: dict,
              nomes_extra: dict = None) -> dict:
    nomes_api = dados.get("hero_name_map") or {}
    nomes_extra = nomes_extra or {}

    herois = {}
    for codigo in _codigos_de_herois(dados):
        info = herois_por_codigo.get(codigo)
        atributo = (info or {}).get("attribute", "")
        emoji, _cor = e7_index.ELEMENTOS.get(atributo, e7_index.ELEMENTO_PADRAO)
        herois[codigo] = {
            # último recurso é o código cru: herói recém-lançado ainda não está
            # no herodata do fribbels, e aí o nome vem da análise oficial
            # (`nomes_extra`) — sem isso a aba mostrava "c2186" no lugar de
            # "Lisette".
            "nome": ((info or {}).get("name") or nomes_api.get(codigo)
                     or nomes_extra.get(codigo) or codigo),
            # a mesma cópia local em WebP que o catálogo de Personagens usa
            # (warm_cache.py já baixa todo o roster); herói de mais de um
            # ano fora do herodata (Lisette, c2186) ainda cai no remoto.
            "icone": (e7_image.local_icon_url(f"rosto_{codigo}.webp")
                      or ((info or {}).get("assets") or {}).get("icon")
                      or ICONE_ANALYZER.format(code=codigo)),
            "elemento": atributo,
            "emoji": emoji,
        }

    artefatos = {
        codigo: {
            "nome": artefatos_por_codigo.get(codigo, codigo),
            "icone": e7_api.ARTIFACT_ICON_TEMPLATE.format(code=codigo),
            "icone_alt": ICONE_ARTEFATO_ALT.format(code=codigo),
        }
        for codigo in _codigos_de_artefatos(dados)
    }

    sets = {}
    for chave in _chaves_de_sets(dados):
        nome = e7_api.nome_do_set(chave if chave.startswith("set_") else f"set_{chave}")
        arquivo = e7_image.SET_ICON_FILES.get(nome)
        codigo = chave[4:] if chave.startswith("set_") else chave
        reserva = ICONE_SET_ALT.format(code=codigo)
        sets[chave] = {
            "nome": nome,
            "icone": (e7_image.ASSET_BASE + arquivo) if arquivo else reserva,
            "icone_alt": reserva,
        }

    return {"herois": herois, "artefatos": artefatos, "sets": sets}


async def analisar(session: aiohttp.ClientSession, nome: str,
                   rank: str = "", de: str = "", ate: str = "",
                   forcar: bool = False) -> dict:
    """Análise de um jogador, com os códigos já traduzidos.

    `rank` filtra pelo rank do adversário (champion, warlord, emperor, legend) e
    `de`/`ate` recortam um período (YYYY-MM-DD). Sem filtro, a API devolve a
    temporada corrente inteira."""
    filtros = {}
    if rank:
        filtros["rankTier"] = rank
    if de:
        filtros["dateFrom"] = de
    if ate:
        filtros["dateTo"] = ate

    dados, idade = await _com_cache(session, nome, filtros, forcar)

    resultado = dict(dados)
    resultado["catalogo"] = await montar_catalogo(session, dados)
    resultado["cache_idade"] = int(idade)
    return resultado


async def montar_catalogo(session: aiohttp.ClientSession, dados: dict,
                          nomes_extra: dict = None) -> dict:
    """Nome, ícone e elemento de todo código citado numa análise.

    Fica separado de `analisar` porque o `e7_gg` monta a mesma análise a partir
    da API oficial da Smilegate e precisa exatamente desta tradução.

    `nomes_extra` é um código → nome de reserva, para herói que ainda não entrou
    no catálogo do fribbels. Vem por parâmetro (e não por import do `e7_gg`)
    porque quem importa quem aqui é o contrário."""
    herois_por_codigo = {}
    artefatos_por_codigo = {}
    try:
        catalogo_herois = await e7_api.get_hero_catalog(session)
        herois_por_codigo = {info["code"]: info for info in catalogo_herois.values()}
        catalogo_artefatos = await e7_api.get_artifact_catalog(session)
        artefatos_por_codigo = {info["code"]: nome_art
                                for nome_art, info in catalogo_artefatos.items()}
    except Exception:
        # Sem catálogo o painel ainda funciona: os nomes vêm do hero_name_map da
        # própria API e os ícones caem no host do analyzer.
        pass

    return _catalogo(dados, herois_por_codigo, artefatos_por_codigo, nomes_extra)
