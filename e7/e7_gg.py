"""
Histórico de RTA vindo da API oficial da Smilegate (e7.gg).

O site oficial de registros (https://epic7.onstove.com/en/gg) roda sobre uma API
JSON pública, sem login, em `https://e7api.onstove.com/gameApi/`. É a mesma
fonte que o E7 Analyzer reempacota — só que crua, mais completa e sem
intermediário.

Duas coisas mudam em relação ao `e7_player`:

* **A janela é curta.** A Smilegate guarda só as **100 últimas partidas**
  (10 páginas de 10; a página 11 volta vazia). Por isso tudo que chega é
  arquivado em `cache/partidas/`, por temporada, e as estatísticas saem do
  arquivo — que só cresce.
* **Não vem nada mastigado.** O analyzer entregava winrate, sinergia e afins
  prontos; aqui as agregações são calculadas neste módulo.

A saída tem exatamente o mesmo formato do `e7_player.analisar`, para o painel
não precisar saber de qual das duas fontes veio, mais os campos que só a API
oficial tem (dano, cura, MVP, abates, pontos de RTA partida a partida).
"""

import asyncio
import datetime
import functools
import json
import os
import re
import threading
import time
from collections import defaultdict
from pathlib import Path

import aiohttp

from e7 import e7_api
from e7 import e7_player
from e7.e7_atomico import gravar_json
from e7.e7_player import FalhaAoBuscar, JogadorNaoEncontrado

API_BASE = "https://e7api.onstove.com/gameApi"
STATIC_BASE = "https://static-pubcomm.onstove.com/gameRecord/epic7"

# A API responde a POST com os parâmetros na query string; sem o Origin do site
# oficial ela às vezes recusa.
CABECALHOS = {
    "Content-Type": "application/json;charset=UTF-8",
    "Origin": "https://epic7.onstove.com",
    "Referer": "https://epic7.onstove.com/",
    "User-Agent": "Mozilla/5.0",
}

REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=30)

# Deslogado, a Smilegate recalcula o registro uma vez por dia (09:00 UTC).
# Quem está logado pode atualizar o próprio registro de 15 em 15 minutos — o
# aviso "Data Update Info" do site diz isso. Para aproveitar, cole aqui o
# cookie de sessão da sua conta Stove (F12 > Application > Cookies em
# epic7.onstove.com, a linha inteira "nome=valor; nome=valor"). Sem isso tudo
# funciona igual, só com a atualização diária.
COOKIE_STOVE = os.environ.get("EPIC7_STOVE_COOKIE", "").strip()


def _cabecalhos() -> dict:
    return dict(CABECALHOS, Cookie=COOKIE_STOVE) if COOKIE_STOVE else CABECALHOS

# Sobe quando `_normalizar` ganha um campo. Enquanto a versão gravada for
# antiga, a sincronização varre a janela inteira em vez de parar na primeira
# página conhecida, para que o arquivo alcance o formato novo.
ESQUEMA = 5

# Páginas de 10 partidas. Além da décima a API devolve lista vazia.
PAGINAS_MAXIMAS = 10
POR_PAGINA = 10

# Janela em que consideramos o arquivo já atualizado. O registro oficial não é
# tempo real (a partida leva horas até entrar), então atualizamos a cada 6 horas.
TTL_SEGUNDOS = 6 * 3600

# Mundos na ordem em que procuramos um apelido novo. Cada índice tem alguns
# megabytes, então paramos no primeiro que tiver o nome.
MUNDOS = {
    "world_global": "Global",
    "world_asia": "Asia",
    "world_eu": "Europe",
    "world_kor": "Korea",
    "world_jpn": "Japan",
}

PARTIDAS_DIR = e7_api.CACHE_DIR / "partidas"
PARTIDAS_DIR.mkdir(exist_ok=True)
NICKS_FILE = e7_api.CACHE_DIR / "gg_nicks.json"

_memoria_sync = {}   # chave do jogador -> instante da última sincronização
_lock = asyncio.Lock()
_locks_jogadores = {}
_limite_sync = asyncio.Semaphore(3)
_trava_nicks = threading.Lock()   # read-modify-write do gg_nicks.json

# Os dicionários em memória abaixo ganham uma entrada por jogador consultado, e
# a rota é pública: enumerar nomes os fazia crescer sem limite. Passado o teto,
# saem os mais antigos (ordem de inserção/uso) — nunca o jogador fixo do painel.
MAX_JOGADORES_EM_MEMORIA = 64
MAX_TEMPORADAS_EM_MEMORIA = 128      # jogador × temporada
MAX_PERFIS_EM_MEMORIA = 128          # jogador × temporada

# Stale-while-revalidate da rota pública. Antes, a rota esperava a API oficial
# dentro da requisição (até 10 páginas de 30 s cada), e oito jogadores vencidos
# com a Smilegate lenta prendiam as oito threads do servidor: o site inteiro
# parava. Agora quem já tem arquivo recebe o arquivo na hora e a sincronização
# (e o perfil) seguem em segundo plano, numa tarefa só por chave — ("sync",
# jogador) ou ("perfil", mundo, nick, temporada). Como o resto do módulo, isto
# só é tocado no laço asyncio, sem trava.
_tarefas_em_fundo = {}
MAX_TAREFAS_EM_FUNDO = 32
# Jogador sem arquivo nenhum não tem o que mostrar sem a API, então é a única
# visita que espera a sincronização na requisição. Este teto é quantas dessas
# esperas (cada uma é uma thread do servidor) podem existir ao mesmo tempo.
MAX_ESPERAS_DE_SYNC = 3
_esperas_de_sync = 0
# Quanto a requisição aguarda o perfil quando não há nem cópia velha dele (o
# cache de perfil é só em memória: some a cada reinício do painel).
PERFIL_ESPERA_SEGUNDOS = 4.0


def _chave_fixa() -> str:
    """'mundo_nickno' do jogador principal do painel (EPIC7_JOGADOR), que a
    poda dos caches em memória nunca tira. Vazio se ainda não foi resolvido."""
    no = os.environ.get("EPIC7_JOGADOR_NICKNO")
    mundo = os.environ.get("EPIC7_JOGADOR_WORLD")
    if no and mundo:
        return f"{mundo}_{no}"
    salvo = _nicks_salvos().get(os.environ.get("EPIC7_JOGADOR", "Samuhrado").lower())
    if isinstance(salvo, dict) and salvo.get("nick_no") and salvo.get("world_code"):
        return f"{salvo['world_code']}_{salvo['nick_no']}"
    return ""


def _podar(cache: dict, maximo: int, jogador_da_chave) -> None:
    """Tira as entradas mais antigas até `cache` caber em `maximo`, pulando as
    do jogador fixo e as que `jogador_da_chave` devolver None (não removíveis)."""
    if len(cache) <= maximo:
        return
    fixa = _chave_fixa()
    for k in list(cache):
        if len(cache) <= maximo:
            break
        dono = jogador_da_chave(k)
        if dono is None or (fixa and dono == fixa):
            continue
        cache.pop(k, None)


# ---------------------------------------------------------------- API oficial
async def _chamar(session: aiohttp.ClientSession, metodo: str, params: dict):
    url = f"{API_BASE}/{metodo}"
    async with session.post(url, params=params, headers=_cabecalhos(),
                            timeout=REQUEST_TIMEOUT) as r:
        if r.status != 200:
            raise FalhaAoBuscar(f"{metodo}: HTTP {r.status}")
        corpo = await r.json(content_type=None)
    if corpo.get("code") != 0:
        raise FalhaAoBuscar(f"{metodo}: {corpo.get('message')}")
    return (corpo.get("value") or {}).get("result_body")


def _nicks_salvos() -> dict:
    try:
        with open(NICKS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return {}


def _guardar_nick(nome: str, ident: dict):
    # Trava + releitura dentro dela: duas resoluções simultâneas não apagam mais
    # o nome uma da outra. Gravação atômica: quem lê ao mesmo tempo (o
    # `resolver` de outra requisição) nunca vê o arquivo pela metade.
    with _trava_nicks:
        salvos = _nicks_salvos()
        salvos[nome.lower()] = ident
        try:
            gravar_json(NICKS_FILE, salvos, indent=1)
        except OSError:
            pass


class ResolucaoOcupada(FalhaAoBuscar):
    """Já há resoluções demais baixando índices; melhor recusar que enfileirar."""


class SincronizacaoOcupada(FalhaAoBuscar):
    """A primeira sincronização de um jogador teria de esperar vaga no
    `_limite_sync` (ou já há esperas demais segurando threads do servidor):
    melhor recusar na hora (503) que prender a thread na fila."""


# Nome desconhecido custa baixar os índices de todos os mundos (de 4 a 16 MB
# cada) e a rota é pública: sem isto, repetir um nome que não existe refazia o
# download inteiro a cada pedido, cada um segurando uma das 8 threads do
# servidor por até 3 minutos. Tudo isto roda no laço asyncio único, sem trava.
_NAO_ENCONTRADOS = {}          # nome em minúsculas -> instante da última busca
NAO_ENCONTRADO_TTL = 600
_NAO_ENCONTRADOS_MAX = 2000
MAX_RESOLUCOES_SIMULTANEAS = 2
_resolucoes_ativas = 0


async def resolver(session: aiohttp.ClientSession, nome: str) -> dict:
    """Apelido -> {nick_no, world_code, nome}.

    A API só trabalha com o par (nick_no, world_code). A tradução sai de um
    índice estático por mundo — de 4 a 16 MB cada — então o resultado é gravado
    em disco e o índice só é baixado quando aparece um nome desconhecido. Para
    o jogador fixo dá para pular tudo com EPIC7_JOGADOR_NICKNO/_WORLD."""
    fixo_no = os.environ.get("EPIC7_JOGADOR_NICKNO")
    fixo_mundo = os.environ.get("EPIC7_JOGADOR_WORLD")
    if fixo_no and fixo_mundo and nome.lower() == os.environ.get("EPIC7_JOGADOR", "").lower():
        return {"nick_no": str(fixo_no), "world_code": fixo_mundo, "nome": nome}

    salvo = _nicks_salvos().get(nome.lower())
    if salvo:
        return salvo

    global _resolucoes_ativas
    alvo = nome.lower()
    agora = time.time()
    visto = _NAO_ENCONTRADOS.get(alvo)
    if visto is not None and agora - visto < NAO_ENCONTRADO_TTL:
        raise JogadorNaoEncontrado(nome)
    if _resolucoes_ativas >= MAX_RESOLUCOES_SIMULTANEAS:
        raise ResolucaoOcupada("muitas buscas de jogador em andamento")

    # Os índices por mundo (2 a 23 MB cada) vêm do catálogo da busca de
    # jogador: cache em disco e memória, renovado uma vez por dia por mundo,
    # parse fora do laço. Baixar os cinco aqui a cada nome desconhecido deixava
    # qualquer visitante puxar ~52 MB por nome inventado, com o laço parado no
    # parse. Importado aqui: o e7_player_search importa este módulo.
    from e7 import e7_player_search

    _resolucoes_ativas += 1
    completo = True          # só vale lembrar "não existe" se todos os mundos responderam
    try:
        for mundo in MUNDOS:
            try:
                usuarios, antigo = await e7_player_search.catalogo(session, mundo)
            except Exception:
                completo = False
                continue
            if antigo:
                completo = False
            usuario = e7_player_search.indexar(mundo, usuarios)[2].get(nome.casefold())
            if usuario:
                ident = {"nick_no": usuario["nick_no"], "world_code": mundo, "nome": usuario["nome"]}
                _guardar_nick(nome, ident)
                return ident
    finally:
        _resolucoes_ativas -= 1

    if completo:
        if len(_NAO_ENCONTRADOS) >= _NAO_ENCONTRADOS_MAX:
            _NAO_ENCONTRADOS.clear()
        _NAO_ENCONTRADOS[alvo] = agora
    raise JogadorNaoEncontrado(nome)


# ------------------------------------------------------------- arquivo local
def _pasta(ident: dict) -> Path:
    pasta = PARTIDAS_DIR / f"{ident['world_code']}_{ident['nick_no']}"
    pasta.mkdir(parents=True, exist_ok=True)
    return pasta


# caminho -> (mtime_ns, dados). O mtime fica no valor, não na chave: cada
# sincronização regrava o arquivo, e com ele na chave a cópia velha ficava na
# memória para sempre ao lado da nova.
_temporadas_cache = {}


def _nome_de_temporada_valido(temporada: str) -> bool:
    # vem do `?temporada=` do endereço: "../../gg_nicks" lia qualquer JSON do
    # cache (e o prendia na memória) em vez de só as temporadas arquivadas
    return bool(re.fullmatch(r"[A-Za-z0-9_]{1,40}", temporada or ""))


def _ler_temporada(ident: dict, temporada: str, estrito: bool = False) -> dict:
    """Partidas guardadas de uma temporada.

    `estrito` é para quem vai gravar em seguida (a sincronização): arquivo que
    existe mas não deu para ler vira erro em vez de dicionário vazio. Tratado
    como "não existe", ele era regravado só com as 100 partidas da janela da
    API, e o histórico acima disso, que não volta, sumia sem aviso."""
    if not _nome_de_temporada_valido(temporada):
        return {}
    arquivo = _pasta(ident) / f"{temporada}.json"
    try:
        st = arquivo.stat()
        cached = _temporadas_cache.pop(str(arquivo), None)
        if cached is not None and cached[0] == st.st_mtime_ns:
            _temporadas_cache[str(arquivo)] = cached     # volta para o fim (LRU)
            return cached[1]
        with open(arquivo, "r", encoding="utf-8") as f:
            dados = json.load(f)
        _guardar_temporada_em_memoria(str(arquivo), st.st_mtime_ns, dados)
        return dados
    except FileNotFoundError:
        return {}
    except (OSError, json.JSONDecodeError) as erro:
        if estrito:
            raise FalhaAoBuscar(f"não consegui ler as partidas guardadas: {erro}") from erro
        return {}


def _guardar_temporada_em_memoria(caminho: str, mtime_ns: int, dados: dict) -> None:
    _temporadas_cache[caminho] = (mtime_ns, dados)
    _podar(_temporadas_cache, MAX_TEMPORADAS_EM_MEMORIA, lambda k: Path(k).parent.name)


def _gravar_temporada(ident: dict, temporada: str, partidas: dict):
    """Grava atômico (tmp único + replace com re-tentativa no Windows).

    LEVANTA OSError se não conseguiu: engolir o erro aqui deixava o
    `sincronizar` marcar como sincronizado partidas que nunca chegaram ao
    disco. Só depois de gravado o dicionário entra no cache em memória."""
    if not _nome_de_temporada_valido(temporada):
        raise ValueError(f"temporada inválida: {temporada!r}")
    arquivo = _pasta(ident) / f"{temporada}.json"
    gravar_json(arquivo, partidas)
    try:
        _guardar_temporada_em_memoria(str(arquivo), arquivo.stat().st_mtime_ns, partidas)
    except OSError:
        pass


def _ler_meta(ident: dict) -> dict:
    try:
        with open(_pasta(ident) / "_meta.json", "r", encoding="utf-8") as f:
            conteudo = json.load(f)
        return conteudo if isinstance(conteudo, dict) else {}
    except (OSError, ValueError, json.JSONDecodeError):
        return {}


def _esquema_gravado(ident: dict) -> int:
    try:
        return int(_ler_meta(ident).get("esquema") or 0)
    except (TypeError, ValueError):
        return 0


def _gravar_meta(ident: dict, quando: float):
    try:
        gravar_json(_pasta(ident) / "_meta.json",
                    {"esquema": ESQUEMA, "sincronizado_em": quando})
    except OSError:
        pass


def _lembrar_sync(chave: str, quando: float) -> None:
    _memoria_sync[chave] = quando
    _podar(_memoria_sync, MAX_JOGADORES_EM_MEMORIA * 4, lambda k: k)


def _ultima_sync(chave: str, ident: dict) -> float:
    """Quando este jogador foi sincronizado pela última vez.

    A janela de `TTL_SEGUNDOS` só vivia em `_memoria_sync`, então o supervisor
    reerguer o painel zerava a conta: o primeiro visitante a abrir a aba de RTA
    pagava ~1,5 s de ida à API oficial para descobrir que o arquivo local já
    estava em dia. A marca agora acompanha o `_meta.json` do próprio jogador, e
    a memória serve de atalho para não reler o arquivo a cada requisição.
    """
    lembrado = _memoria_sync.get(chave)
    if lembrado is not None:
        return lembrado
    try:
        gravado = float(_ler_meta(ident).get("sincronizado_em") or 0)
    except (TypeError, ValueError):
        gravado = 0.0
    _lembrar_sync(chave, gravado)
    return gravado


def _ordem_da_temporada(codigo: str):
    """`pvp_rta_ss9` tem que vir antes de `pvp_rta_ss21`, então ordenamos pelo
    número; o sufixo (`ss20f`, o pós-temporada) desempata depois."""
    achado = re.search(r"ss(\d+)(\w*)$", codigo)
    return (int(achado.group(1)), achado.group(2)) if achado else (-1, codigo)


def temporadas_arquivadas(ident: dict) -> list:
    return sorted((a.stem for a in _pasta(ident).glob("*.json")
                   if not a.stem.startswith("_")),
                  key=_ordem_da_temporada, reverse=True)


# O registro oficial manda o horário da partida em UTC. O painel mostra a hora
# de São Paulo (UTC-3, sem horário de verão desde 2019), então o *dia* que
# agrupa o histórico tem que ser o de lá também: uma partida às 21h27 de
# 26/09 em São Paulo é 00h27 de 27/09 em UTC e aparecia no dia errado.
FUSO_SP = datetime.timezone(datetime.timedelta(hours=-3))


def dia_sao_paulo(quando, padrao: str = "") -> str:
    """'2026-09-27 00:27:00.0' (UTC) -> '2026-09-26'. Sem horário legível,
    devolve `padrao` (o dia que já vinha no registro)."""
    texto = str(quando or "").strip()
    if len(texto) < 19:
        return padrao
    try:
        instante = datetime.datetime.fromisoformat(
            texto[:19].replace("T", " ")).replace(tzinfo=datetime.timezone.utc)
    except ValueError:
        return padrao
    return instante.astimezone(FUSO_SP).strftime("%Y-%m-%d")


def _carregar(ident: dict, temporadas) -> list:
    partidas = []
    for temporada in temporadas:
        for p in _ler_temporada(ident, temporada).values():
            # partidas arquivadas guardam o `date` em UTC: recalcula a partir
            # do horário, numa cópia (o dicionário do cache não é tocado nem
            # reescrito em disco)
            dia = dia_sao_paulo(p.get("datetime"), p.get("date") or "")
            partidas.append(p if p.get("date") == dia else dict(p, date=dia))
    partidas.sort(key=lambda p: int(p["battle_seq"]), reverse=True)
    return partidas


# ------------------------------------------------------------- normalização
def _json_solto(texto, chave):
    """Vários campos vêm como JSON sem as chaves externas ('"my_team":[...]')."""
    if not texto:
        return []
    try:
        return json.loads("{" + texto + "}").get(chave) or []
    except (json.JSONDecodeError, TypeError):
        return []


def _mmss(segundos) -> str:
    segundos = int(segundos or 0)
    return f"{segundos // 60:02d}:{segundos % 60:02d}"


def _normalizar(bruto: dict) -> dict:
    """Uma partida crua da API vira o formato que o painel já sabe desenhar,
    com os campos extras que só a API oficial tem."""
    venceu = bruto.get("iswin") == 1
    meu_time = _json_solto(bruto.get("teamBettleInfo"), "my_team")
    time_inimigo = _json_solto(bruto.get("teamBettleInfoenemy"), "my_team")

    meu_deck = (bruto.get("my_deck") or {}).get("hero_list") or []
    deck_inimigo = (bruto.get("enemy_deck") or {}).get("hero_list") or []

    # `ban` marca quem o adversário tirou do meu time depois do draft (e
    # vice-versa) — é assim que o site oficial monta a tela de detalhe.
    banido_em_mim = next((h["hero_code"] for h in meu_deck if h.get("ban")), None)
    banido_neles = next((h["hero_code"] for h in deck_inimigo if h.get("ban")), None)

    def detalhes(entradas: list) -> dict:
        saida = {}
        for h in entradas:
            codigo = h.get("hero_code")
            if not codigo:
                continue
            sets = [s[4:] if s.startswith("set_") else s for s in (h.get("equip") or [])]
            saida[codigo] = {
                "artifact": h.get("artifact") or "",
                "gearSets": sets,
                # daqui pra baixo é o que o analyzer não entregava
                "damage": round(h.get("attack_damage") or 0),
                "damageTaken": round(h.get("receive_damage") or 0),
                "healing": round(h.get("recovery") or 0),
                "kills": h.get("kill_count") or 0,
                "score": round(h.get("mvp_point") or 0),
                "mvp": bool(h.get("mvp")),
                "revived": bool(h.get("respawn")),
                "job": h.get("job_cd") or "",
                # posição na formação de batalha (0 = não entrou, foi banido)
                "slot": h.get("position") or 0,
                "level": h.get("level") or 0,
                "stars": h.get("awaken_grade") or h.get("grade") or 0,
            }
        return saida

    cr = []
    for linha in _json_solto(bruto.get("energyGauge"), "energy_gauge"):
        if not linha.get("hero_code"):
            continue
        cr.append({
            "hero": linha["hero_code"],
            "cr": int(linha.get("energy") or 0),
            "isMyTeam": str(linha.get("team")) == "1",
            "slot": int(linha.get("position_no") or 0),
        })
    # Quem foi banido fica com CR 0 na resposta e não entra na ordem de ação.
    cr = [l for l in cr if l["hero"] not in (banido_em_mim, banido_neles)]

    mudanca = bruto.get("updownPointWinscore")
    # No cru o sinal é invertido: vitória vem negativa, derrota positiva.
    mudanca = -mudanca if isinstance(mudanca, (int, float)) else None

    return {
        "battle_seq": str(bruto.get("battle_seq")),
        "result": "win" if venceu else "loss",
        "date": (bruto.get("battle_day") or "")[:10],
        "datetime": bruto.get("battle_day") or "",
        "season": bruto.get("season_code") or "",
        "season_name": bruto.get("season_name") or "",
        "myFirstPick": bool(meu_deck and meu_deck[0].get("first_pick")),
        "myRank": bruto.get("grade_code") or "",
        "opponent": {
            "name": bruto.get("enemy_nick_no") or "",
            "id": str(bruto.get("matchPlayerNicknameno") or ""),
            "rank": bruto.get("enemy_grade_code") or "",
            "server": MUNDOS.get(bruto.get("enemy_world_code"),
                                 bruto.get("enemy_world_code") or ""),
            "hero": bruto.get("enemy_hero_code") or "",
        },
        "myPrebans": _json_solto(bruto.get("prebanList"), "preban_list"),
        "enemyPrebans": _json_solto(bruto.get("prebanListEnemy"), "preban_list"),
        "myPicks": [h["hero_code"] for h in meu_deck if h.get("hero_code")],
        "enemyPicks": [h["hero_code"] for h in deck_inimigo if h.get("hero_code")],
        "duration": _mmss(bruto.get("battle_time")),
        "seconds": int(bruto.get("battle_time") or 0),
        "turns": bruto.get("turn") or 0,
        "points": bruto.get("winScore"),
        "pointChange": mudanca,
        "myBan": banido_neles,
        "enemyBan": banido_em_mim,
        "myGear": detalhes(meu_time),
        "enemyGear": detalhes(time_inimigo),
        "myMvp": next((h["hero_code"] for h in meu_deck if h.get("mvp")), None),
        "enemyMvp": next((h["hero_code"] for h in deck_inimigo if h.get("mvp")), None),
        # `first_pick` vem marcado em um herói só, entre os dois decks: é o que
        # abriu o draft. `myFirstPick` diz de que lado foi, estes dizem quem foi.
        # Fica aqui e não no `detalhes` porque o teamBettleInfo não traz o campo.
        "myFirstPickHero": next((h["hero_code"] for h in meu_deck if h.get("first_pick")), None),
        "enemyFirstPickHero": next((h["hero_code"] for h in deck_inimigo if h.get("first_pick")), None),
        "opening_rule": bruto.get("opening_rule_desc_tid") or "",
        "opening_category": bruto.get("opening_rule_title") or "",
        "combat_readiness": cr,
    }


# ------------------------------------------------------------ sincronização
async def sincronizar(session: aiohttp.ClientSession, ident: dict,
                      forcar: bool = False, esperar_vaga: bool = True) -> int:
    """Puxa o que há de novo e arquiva. Devolve quantas partidas entraram.

    Paramos de paginar assim que uma página inteira já é conhecida: no dia a dia
    isso vira uma única chamada.

    `esperar_vaga=False` é para quem não pode entrar na fila (a primeira visita
    de um jogador, que segura uma thread do servidor): sem a trava do jogador e
    uma vaga do `_limite_sync` livres agora, levanta `SincronizacaoOcupada`."""
    chave = f"{ident['world_code']}_{ident['nick_no']}"
    if not forcar and time.time() - _ultima_sync(chave, ident) < TTL_SEGUNDOS:
        return 0

    trava = _locks_jogadores.get(chave)
    if trava is None:
        trava = _locks_jogadores[chave] = asyncio.Lock()
        # trava ocupada nunca sai: tirá-la deixaria duas sincronizações do
        # mesmo jogador rodarem juntas
        def removivel(k):
            outra = _locks_jogadores.get(k)
            return None if outra is None or outra is trava or outra.locked() else k
        _podar(_locks_jogadores, MAX_JOGADORES_EM_MEMORIA, removivel)
    # Com as duas livres, o `async with` abaixo pega ambas sem ceder o laço,
    # então nada as toma entre esta checagem e a entrada.
    if not esperar_vaga and (trava.locked() or _limite_sync.locked()):
        raise SincronizacaoOcupada("todas as vagas de sincronização estão ocupadas")
    async with trava, _limite_sync:
        if not forcar and time.time() - _ultima_sync(chave, ident) < TTL_SEGUNDOS:
            return 0

        conhecidas = {}       # temporada -> partidas já arquivadas
        alteradas = set()
        novas = 0
        # arquivo em formato antigo: vale varrer a janela toda uma vez
        varrer_tudo = _esquema_gravado(ident) != ESQUEMA

        for pagina in range(1, PAGINAS_MAXIMAS + 1):
            corpo = await _chamar(session, "getBattleList", {
                "nick_no": ident["nick_no"],
                "world_code": ident["world_code"],
                "current_page": pagina,
                "lang": "en",
            })
            lote = (corpo or {}).get("battle_list") or []
            if not lote:
                break

            inedita_na_pagina = False
            for bruto in lote:
                partida = _normalizar(bruto)
                temporada = partida["season"] or "sem_temporada"
                if temporada not in conhecidas:
                    # CÓPIA: o dicionário do `_temporadas_cache` não pode ganhar
                    # partidas que ainda não chegaram ao disco (página seguinte
                    # falhando, gravação recusada pelo Windows)
                    conhecidas[temporada] = dict(_ler_temporada(ident, temporada, estrito=True))
                ja_tinha = partida["battle_seq"] in conhecidas[temporada]
                if conhecidas[temporada].get(partida["battle_seq"]) != partida:
                    # regravar o que já existe deixa o arquivo em dia quando o
                    # normalizador ganha um campo novo
                    conhecidas[temporada][partida["battle_seq"]] = partida
                    alteradas.add(temporada)
                if ja_tinha:
                    continue
                inedita_na_pagina = True
                novas += 1

            if len(lote) < POR_PAGINA or (not inedita_na_pagina and not varrer_tudo):
                break

        try:
            for temporada in alteradas:
                _gravar_temporada(ident, temporada, conhecidas[temporada])
        except OSError as erro:
            # sem marcar como sincronizado: a próxima visita refaz a leitura
            raise FalhaAoBuscar(f"não consegui gravar as partidas: {erro}") from erro

        agora = time.time()
        _gravar_meta(ident, agora)
        _lembrar_sync(chave, agora)
        return novas


# ---------------------------------------------- tarefas em segundo plano (SWR)
def _tarefa_viva(chave):
    tarefa = _tarefas_em_fundo.get(chave)
    return tarefa if tarefa is not None and not tarefa.done() else None


def _em_fundo(chave, fabrica):
    """Single-flight: devolve a tarefa que já roda para `chave` ou cria uma com
    `fabrica()` (a corrotina só é criada se for mesmo rodar). None se já há
    tarefas demais — a rota é pública, e enumerar jogadores não pode empilhar
    trabalho sem fim."""
    tarefa = _tarefa_viva(chave)
    if tarefa is not None:
        return tarefa
    _tarefas_em_fundo.pop(chave, None)      # terminada, só faltava o callback
    if len(_tarefas_em_fundo) >= MAX_TAREFAS_EM_FUNDO:
        return None
    tarefa = asyncio.get_running_loop().create_task(fabrica())
    _tarefas_em_fundo[chave] = tarefa
    tarefa.add_done_callback(functools.partial(_tarefa_terminou, chave))
    return tarefa


def _tarefa_terminou(chave, tarefa):
    if _tarefas_em_fundo.get(chave) is tarefa:
        del _tarefas_em_fundo[chave]
    if not tarefa.cancelled():
        # falha de rede em segundo plano é como era a falha na requisição:
        # o arquivo segue servindo e a próxima visita tenta de novo. Ler a
        # exceção só evita o "Task exception was never retrieved" no log.
        tarefa.exception()


async def _primeira_sincronizacao(session: aiohttp.ClientSession, ident: dict) -> int:
    """Sincronização de quem ainda não tem arquivo, esperada pela requisição.

    Sem fila: se não há vaga no `_limite_sync` agora (ou já há
    `MAX_ESPERAS_DE_SYNC` requisições esperando), recusa na hora com
    `SincronizacaoOcupada` — a rota responde 503 com Retry-After em vez de
    deixar a thread parada atrás de chamadas lentas. Duas visitas ao mesmo
    jogador novo esperam a mesma tarefa."""
    global _esperas_de_sync
    chave = f"{ident['world_code']}_{ident['nick_no']}"
    tarefa = _tarefa_viva(("sync", chave))
    if _esperas_de_sync >= MAX_ESPERAS_DE_SYNC or (tarefa is None and _limite_sync.locked()):
        raise SincronizacaoOcupada("muitas buscas de jogador em andamento")
    if tarefa is None:
        tarefa = _em_fundo(("sync", chave),
                           lambda: sincronizar(session, ident, esperar_vaga=False))
        if tarefa is None:
            raise SincronizacaoOcupada("muitas buscas de jogador em andamento")
    _esperas_de_sync += 1
    try:
        # shield: a tarefa é compartilhada, não morre com uma das requisições
        return await asyncio.shield(tarefa)
    except SincronizacaoOcupada:
        raise
    except Exception:
        # Sem rede, como sempre foi: segue para o arquivo (vazio → 404).
        return 0
    finally:
        _esperas_de_sync -= 1


# --------------------------------------------------------------- agregações
def _wr(vitorias: int, total: int) -> float:
    return round(vitorias / total * 100, 1) if total else 0.0


def _contagem(pares) -> dict:
    """{chave: {total, wins, win_rate}} a partir de uma sequência (chave, venceu)."""
    bruto = defaultdict(lambda: [0, 0])
    for chave, venceu in pares:
        bruto[chave][0] += 1
        bruto[chave][1] += 1 if venceu else 0
    return {
        chave: {"total": t, "wins": v, "win_rate": _wr(v, t)}
        for chave, (t, v) in sorted(bruto.items(), key=lambda i: -i[1][0])
    }


def _bans(partidas: list, campo: str) -> dict:
    """{codigo: {count, rate, win_rate}} para prebans (lista) ou ban (código)."""
    total = len(partidas)
    bruto = defaultdict(lambda: [0, 0])
    for p in partidas:
        valores = p.get(campo)
        if not valores:
            continue
        for codigo in (valores if isinstance(valores, list) else [valores]):
            if not codigo:
                continue
            bruto[codigo][0] += 1
            bruto[codigo][1] += 1 if p["result"] == "win" else 0
    return {
        codigo: {"count": n, "rate": _wr(n, total), "win_rate": _wr(v, n)}
        for codigo, (n, v) in sorted(bruto.items(), key=lambda i: -i[1][0])
    }


def _estatisticas_de_herois(partidas: list) -> dict:
    bruto = defaultdict(lambda: defaultdict(float))
    for p in partidas:
        venceu = p["result"] == "win"
        banido = p.get("enemyBan")
        for codigo in p.get("myPicks") or []:
            s = bruto[codigo]
            s["picks"] += 1
            if codigo == banido:
                s["banned"] += 1
                continue
            s["played"] += 1
            s["wins"] += 1 if venceu else 0
            eq = (p.get("myGear") or {}).get(codigo) or {}
            s["damage"] += eq.get("damage", 0)
            s["damage_taken"] += eq.get("damageTaken", 0)
            s["healing"] += eq.get("healing", 0)
            s["kills"] += eq.get("kills", 0)
            s["score"] += eq.get("score", 0)
            s["mvp"] += 1 if eq.get("mvp") else 0

    saida = {}
    for codigo, s in bruto.items():
        jogadas = int(s["played"])
        media = lambda campo: round(s[campo] / jogadas) if jogadas else 0
        saida[codigo] = {
            "picks": int(s["picks"]),
            "played": jogadas,
            "wins": int(s["wins"]),
            "banned": int(s["banned"]),
            "win_rate": _wr(int(s["wins"]), jogadas),
            "ban_rate": _wr(int(s["banned"]), int(s["picks"])),
            "mvp": int(s["mvp"]),
            "avg_kills": round(s["kills"] / jogadas, 2) if jogadas else 0,
            "avg_damage": media("damage"),
            "avg_damage_taken": media("damage_taken"),
            "avg_healing": media("healing"),
            "avg_score": media("score"),
        }
    return dict(sorted(saida.items(), key=lambda i: -i[1]["played"]))


FAIXAS_DURACAO = [(60, "<1min"), (120, "1-2min"), (180, "2-3min"),
                  (240, "3-4min"), (300, "4-5min")]


def _faixa_de_duracao(segundos: int) -> str:
    for limite, rotulo in FAIXAS_DURACAO:
        if segundos < limite:
            return rotulo
    return ">5min"


def _duracao(partidas: list) -> dict:
    if not partidas:
        return {"avg_duration_seconds": 0, "avg_turns": 0, "by_duration": {}, "by_turns": {}}

    vitorias = [p for p in partidas if p["result"] == "win"]
    derrotas = [p for p in partidas if p["result"] != "win"]

    def media(itens, campo):
        return round(sum(p[campo] for p in itens) / len(itens), 1) if itens else 0

    return {
        "avg_duration_seconds": media(partidas, "seconds"),
        "avg_turns": media(partidas, "turns"),
        "avg_win_duration": media(vitorias, "seconds"),
        "avg_loss_duration": media(derrotas, "seconds"),
        "avg_win_turns": media(vitorias, "turns"),
        "avg_loss_turns": media(derrotas, "turns"),
        "by_duration": _contagem((_faixa_de_duracao(p["seconds"]), p["result"] == "win")
                                 for p in partidas),
        "by_turns": _contagem((f"{p['turns'] // 5 * 5}-{p['turns'] // 5 * 5 + 4} turnos",
                               p["result"] == "win") for p in partidas),
    }


def _adversarios(partidas: list) -> list:
    """Quem ele reencontra. A chave é o id numérico do adversário, então trocar
    de apelido não separa a mesma pessoa em duas linhas."""
    bruto = {}
    for p in partidas:
        adv = p.get("opponent") or {}
        chave = adv.get("id") or adv.get("name")
        if not chave:
            continue
        item = bruto.setdefault(chave, {"name": "—", "rank": "", "server": "",
                                        "total": 0, "wins": 0})
        item["total"] += 1
        item["wins"] += 1 if p["result"] == "win" else 0
        item["name"] = adv.get("name") or item["name"]
        item["rank"] = adv.get("rank") or item["rank"]
        item["server"] = adv.get("server") or item["server"]
    linhas = [dict(v, win_rate=_wr(v["wins"], v["total"]))
              for v in bruto.values() if v["total"] > 1]
    linhas.sort(key=lambda l: (-l["total"], -l["win_rate"]))
    return linhas[:20]


def _por_horario(partidas: list) -> dict:
    """Winrate por faixa de três horas. Só dá para fazer porque a API oficial
    manda a hora completa da partida, não só o dia.

    A hora vem em UTC e a faixa sai em horário de São Paulo (UTC-3): quem lê o
    painel quer saber em que parte da *sua* noite joga melhor."""
    pares = []
    for p in partidas:
        hora = (p.get("datetime") or "")[11:13]
        if not hora.isdigit():
            continue
        inicio = (int(hora) - 3) % 24 // 3 * 3
        pares.append((f"{inicio:02d}h-{inicio + 3:02d}h", p["result"] == "win"))
    return dict(sorted(_contagem(pares).items()))


def _resumo(partidas: list) -> dict:
    vitorias = sum(1 for p in partidas if p["result"] == "win")
    total = len(partidas)
    pontos = [p["points"] for p in partidas if isinstance(p.get("points"), (int, float))]
    ganhos = [p["pointChange"] for p in partidas
              if p["result"] == "win" and isinstance(p.get("pointChange"), (int, float))]
    perdas = [p["pointChange"] for p in partidas
              if p["result"] != "win" and isinstance(p.get("pointChange"), (int, float))]
    return {
        "total_matches": total,
        "wins": vitorias,
        "losses": total - vitorias,
        "win_rate": _wr(vitorias, total),
        "current_points": pontos[0] if pontos else None,
        "points_range": {"min": min(pontos), "max": max(pontos)} if pontos else None,
        "avg_point_change_win": round(sum(ganhos) / len(ganhos), 1) if ganhos else 0,
        "avg_point_change_loss": round(sum(perdas) / len(perdas), 1) if perdas else 0,
    }


def _sequencia(partidas: list) -> dict:
    """Sequência atual e as maiores do período — o painel só tinha o placar do dia."""
    if not partidas:
        return {"atual": 0, "tipo": "", "melhor_vitorias": 0, "pior_derrotas": 0}

    atual, tipo = 0, partidas[0]["result"]
    for p in partidas:
        if p["result"] != tipo:
            break
        atual += 1

    melhor = pior = corrente = 0
    anterior = None
    for p in reversed(partidas):
        corrente = corrente + 1 if p["result"] == anterior else 1
        anterior = p["result"]
        if p["result"] == "win":
            melhor = max(melhor, corrente)
        else:
            pior = max(pior, corrente)

    return {"atual": atual, "tipo": tipo, "melhor_vitorias": melhor, "pior_derrotas": pior}


def _lado(partidas: list, primeiro: bool) -> dict:
    itens = [p for p in partidas if bool(p.get("myFirstPick")) == primeiro]
    vitorias = sum(1 for p in itens if p["result"] == "win")
    return {"total": len(itens), "wins": vitorias, "win_rate": _wr(vitorias, len(itens))}


_perfil_cache = {}  # chave -> {"ts": float, "dados": dict}


async def _perfil(session: aiohttp.ClientSession, ident: dict, temporada: str,
                  forcar: bool = False, espera: float = None) -> dict:
    """Rank global, pontuação e o placar da temporada inteira — este último não
    está preso às 100 partidas, vem somado do próprio servidor.

    Com `espera` (segundos), quem chama não fica preso na API: perfil vencido
    sai da cópia em memória e é renovado em segundo plano; sem cópia nenhuma,
    aguarda a API até `espera` segundos e, passado isso, devolve {} (a tarefa
    continua e a próxima visita já encontra o perfil). Sem `espera`, ou com
    `forcar`, busca na hora como sempre."""
    chave = (ident.get("world_code"), str(ident.get("nick_no")), temporada)
    if not forcar:
        cached = _perfil_cache.get(chave)
        if cached and time.time() - cached["ts"] < TTL_SEGUNDOS:
            return cached["dados"]
        if espera is not None:
            tarefa = _em_fundo(("perfil",) + chave,
                               lambda: _buscar_perfil(session, ident, temporada, chave))
            if cached:
                return cached["dados"]
            if tarefa is None:
                return {}
            try:
                return await asyncio.wait_for(asyncio.shield(tarefa), espera)
            except Exception:       # TimeoutError incluso: a tarefa segue sozinha
                return {}
    return await _buscar_perfil(session, ident, temporada, chave)


async def _buscar_perfil(session: aiohttp.ClientSession, ident: dict, temporada: str,
                         chave: tuple) -> dict:
    """A ida à API do `_perfil`; o que voltar entra no `_perfil_cache`."""
    params = {"nick_no": ident["nick_no"], "world_code": ident["world_code"], "lang": "en"}
    try:
        if temporada:
            corpo = await _chamar(session, "getUserInfoSeason",
                                  dict(params, season_code=temporada))
        else:
            corpo = await _chamar(session, "getUserInfo", params)
    except Exception:
        if chave in _perfil_cache:
            return _perfil_cache[chave]["dados"]
        return {}
    if not corpo:
        return {}

    batalha = corpo.get("battle_info") or {}
    vitorias = batalha.get("win_score")
    derrotas = batalha.get("lose_score")

    dados = {
        "nickname": corpo.get("nickname"),
        "world": MUNDOS.get(corpo.get("world_code"), corpo.get("world_code")),
        "grade_code": corpo.get("grade_code"),
        "points": corpo.get("winScore"),
        "ranking": corpo.get("rank"),
        "top_percent": corpo.get("topPercent"),
        "hero_code": corpo.get("hero_code"),
        "clan": corpo.get("clan_name"),
        "updated_at": corpo.get("lastupdatedate"),
        "season_record": ({"wins": vitorias, "losses": derrotas,
                           "win_rate": round(batalha.get("win_rate") or 0, 1)}
                          if vitorias is not None else None),
        "season_heroes": corpo.get("hero_list") or [],
        "seasons": corpo.get("season_list") or [],
    }
    _perfil_cache.pop(chave, None)        # reinsere no fim (o mais recente)
    _perfil_cache[chave] = {"ts": time.time(), "dados": dados}
    _podar(_perfil_cache, MAX_PERFIS_EM_MEMORIA, lambda k: f"{k[0]}_{k[1]}")
    return dados


async def temporadas(session: aiohttp.ClientSession) -> list:
    """Lista oficial de temporadas de RTA, da mais recente para a mais antiga."""
    try:
        corpo = await _chamar(session, "getSeasonList", {})
    except Exception:
        return []
    return corpo or []


ANALISE_FILE = e7_api.CACHE_DIR / "analise_herois.json"
# A Smilegate recalcula a análise de heróis uma vez por dia; seis horas de
# cache já garante que o painel nunca fique com número de ontem por muito tempo
# e não faz a gente bater na API à toa.
ANALISE_TTL = 6 * 3600


# A API não tem "todas as ligas": cada uma é uma chamada e uma amostra
# diferente. Da mais baixa para a mais alta, como o site oficial lista.
LIGAS = ["gold", "master", "challenger", "champion", "warlord", "emperor", "legend"]
# Legend é a liga que o Taka quer ver primeiro: amostra menor, mas é o topo
# do ranking, onde o meta de verdade aparece.
LIGA_PADRAO = "legend"


async def analise_de_herois(session: aiohttp.ClientSession,
                            grade: str = LIGA_PADRAO) -> dict:
    """Estatística oficial de RTA por herói, indexada pelo código.

    Vem do mesmo `getPopularHero` que alimenta a aba "Hero Analysis" do site
    oficial: win/pick/ban rate, com quem o herói costuma aparecer junto
    (`with_heroes`) e contra quem ele sofre (`hard_heroes`). Uma chamada traz a
    temporada inteira de uma liga, então o cache serve qualquer herói."""
    if grade not in LIGAS:
        grade = LIGA_PADRAO
    try:
        arquivo = json.loads(ANALISE_FILE.read_text(encoding="utf-8"))
    except Exception:
        arquivo = {}
    guardado = arquivo.get(grade) or {}
    if time.time() - guardado.get("ts", 0) < ANALISE_TTL and guardado.get("dados"):
        return guardado["dados"]

    temps = await temporadas(session)
    atual = next((t for t in temps if t.get("is_now_season")), None) or (temps[0] if temps else None)
    if not atual:
        return guardado.get("dados") or {}

    try:
        corpo = await _chamar(session, "getPopularHero", {
            "season_code": atual["season_code"], "grade_code": grade, "lang": "en",
        })
    except Exception:
        # TTL vencido e a API fora: o número de ontem é melhor que erro
        if guardado.get("dados"):
            return guardado["dados"]
        raise
    dados = {}
    for item in corpo or []:
        codigo = item.get("hero_code")
        if not codigo:
            continue
        dados[codigo] = {
            "win_rate": item.get("win_rate"),
            "pick_rate": item.get("pick_rate"),
            "ban_rate": item.get("ban_rate"),
            "com": item.get("with_heroes") or [],
            "contra": item.get("hard_heroes") or [],
            "nomes": item.get("hero_names") or {},
            "temporada": atual.get("name") or atual["season_code"],
            "liga": grade,
            "atualizado": item.get("regDate") or "",
        }

    if dados:
        arquivo[grade] = {"ts": time.time(), "dados": dados}
        try:
            gravar_json(ANALISE_FILE, arquivo)
        except OSError:
            pass      # serve o que veio; a próxima passada tenta gravar de novo
    return dados or guardado.get("dados") or {}


_nomes_cache = {"mtime": 0, "dados": {}}


def nomes_conhecidos() -> dict:
    """Código → nome de herói, colhido da análise oficial que já está em cache.

    Cada item do `getPopularHero` traz um `hero_names` com os heróis que ele
    cita, então varrer as ligas guardadas dá um índice bem maior do que a lista
    de heróis analisados. Serve de reserva para herói recém-lançado: ele aparece
    no registro de partidas dias antes de entrar no herodata do fribbels, e sem
    isto a aba de RTA mostrava o código cru no lugar do nome.

    Só lê o que já está no disco — nunca chama a API."""
    try:
        st = ANALISE_FILE.stat()
        if _nomes_cache["mtime"] == st.st_mtime_ns:
            return _nomes_cache["dados"]
        arquivo = json.loads(ANALISE_FILE.read_text(encoding="utf-8"))
        nomes = {}
        for guardado in arquivo.values():
            for item in ((guardado or {}).get("dados") or {}).values():
                for codigo, nome in (item.get("nomes") or {}).items():
                    if nome:
                        nomes.setdefault(codigo, nome)
        _nomes_cache["mtime"] = st.st_mtime_ns
        _nomes_cache["dados"] = nomes
        return nomes
    except Exception:
        return _nomes_cache.get("dados") or {}


async def analisar(session: aiohttp.ClientSession, nome: str,
                   rank: str = "", de: str = "", ate: str = "",
                   temporada: str = "", forcar: bool = False, mundo: str = "") -> dict:
    """Mesma saída do `e7_player.analisar`, montada do arquivo local.

    `rank` filtra pelo rank do adversário, `de`/`ate` recortam um período
    (YYYY-MM-DD) e `temporada` escolhe um `season_code` — vazio é a mais
    recente arquivada, "todas" junta tudo que já foi salvo.

    Não espera a API oficial quando há arquivo (stale-while-revalidate; a
    saída ganha `atualizando`). Só a primeira visita de um jogador sem arquivo
    espera a sincronização — e levanta `SincronizacaoOcupada` se não houver
    vaga — e `forcar` sincroniza na hora, como sempre."""
    if mundo:
        from e7.e7_player_search import resolver as resolver_no_mundo
        ident = await resolver_no_mundo(session, nome, mundo)
    else:
        ident = await resolver(session, nome)

    chave = f"{ident['world_code']}_{ident['nick_no']}"
    novas = 0
    if forcar:
        # só o dono pede: espera a sincronização inteira, como sempre
        try:
            novas = await sincronizar(session, ident, True)
        except Exception:
            # Sem rede ainda dá para desenhar tudo: a fonte é o arquivo local.
            novas = 0
    elif time.time() - _ultima_sync(chave, ident) >= TTL_SEGUNDOS:
        if temporadas_arquivadas(ident):
            # stale-while-revalidate: responde do arquivo agora; as partidas
            # novas entram em segundo plano e aparecem na próxima visita
            _em_fundo(("sync", chave), lambda: sincronizar(session, ident))
        else:
            # primeira visita: sem arquivo não há o que mostrar. Levanta
            # SincronizacaoOcupada (503) em vez de esperar vaga.
            novas = await _primeira_sincronizacao(session, ident)

    guardadas = temporadas_arquivadas(ident)
    if not guardadas:
        raise JogadorNaoEncontrado(nome)

    escolhidas = guardadas if temporada == "todas" else [temporada or guardadas[0]]
    partidas = _carregar(ident, escolhidas)
    total_arquivado = sum(len(_ler_temporada(ident, t)) for t in guardadas)

    if rank:
        partidas = [p for p in partidas if (p["opponent"] or {}).get("rank") == rank]
    if de:
        partidas = [p for p in partidas if p["date"] >= de]
    if ate:
        partidas = [p for p in partidas if p["date"] <= ate]

    if not partidas:
        raise JogadorNaoEncontrado(nome)

    # Pelo disco também: depois de um restart a memória está vazia, e sem isso
    # a tela diria "gerado agora" para um arquivo sincronizado horas atrás.
    visto = _ultima_sync(f"{ident['world_code']}_{ident['nick_no']}", ident)
    ts_geracao = visto if visto else time.time()

    dados = {
        "player_name": ident.get("nome") or nome,
        "generated_at": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(ts_geracao)),
        "total_matches": len(partidas),
        "overall": _resumo(partidas),
        "pick_position": {
            "first_pick": _lado(partidas, True),
            "second_pick": _lado(partidas, False),
        },
        "hero_stats": _estatisticas_de_herois(partidas),
        "duration": _duracao(partidas),
        "my_prebans": _bans(partidas, "myPrebans"),
        "enemy_prebans": _bans(partidas, "enemyPrebans"),
        "post_draft_bans": {
            "my_bans": _bans(partidas, "myBan"),
            "enemy_bans": _bans(partidas, "enemyBan"),
        },
        "opponent_ranks": _contagem(((p["opponent"] or {}).get("rank") or "—",
                                     p["result"] == "win") for p in partidas),
        "opponent_servers": _contagem(((p["opponent"] or {}).get("server") or "—",
                                       p["result"] == "win") for p in partidas),
        "match_history": partidas,
        # daqui pra baixo é o que a fonte oficial acrescenta
        "fonte": "oficial",
        "sequencia": _sequencia(partidas),
        "adversarios_frequentes": _adversarios(partidas),
        "por_horario": _por_horario(partidas),
        "arquivo": {
            "total": total_arquivado,
            "novas": novas,
            "temporada": "todas" if len(escolhidas) > 1 else escolhidas[0],
            "temporadas": guardadas,
        },
    }

    # Com uma temporada escolhida dá para pedir o placar dela inteira ao
    # servidor — é o número que revela quanto o arquivo ainda não cobre.
    alvo = "" if len(escolhidas) > 1 else escolhidas[0]
    alvo = alvo if alvo.startswith("pvp_rta_") else ""
    dados["perfil"] = await _perfil(session, ident, alvo, forcar=forcar,
                                    espera=None if forcar else PERFIL_ESPERA_SEGUNDOS)
    dados["catalogo"] = await e7_player.montar_catalogo(session, dados, nomes_conhecidos())

    dados["cache_idade"] = int(time.time() - visto) if visto else 0
    # campo novo (só acrescenta): há sincronização ou perfil deste jogador
    # sendo renovado em segundo plano — pedir de novo daqui a pouco traz o novo
    dados["atualizando"] = (
        _tarefa_viva(("sync", chave)) is not None
        or _tarefa_viva(("perfil", ident.get("world_code"), str(ident.get("nick_no")), alvo)) is not None)
    return dados
