"""
Estado da live na Twitch, para o cartão da tela inicial do painel.

Fonte preferida é a API oficial (Helix), usada quando o painel tem as
credenciais de um aplicativo da Twitch (TWITCH_CLIENT_ID e
TWITCH_CLIENT_SECRET). O painel troca isso por um token de aplicativo sozinho
(client_credentials) e renova quando expira — não há login de usuário nem
OAuth na tela.

Sem essas credenciais o painel cai no decapi.me, que responde às mesmas
perguntas sem chave nenhuma (é o serviço que boa parte dos bots de chat usa).
É plano B mesmo: quatro requisições de texto em vez de uma de JSON e dependendo
de um terceiro para continuar de pé.

Em qualquer um dos dois caminhos o resultado fica num cache curto (ver
CACHE_HELIX/CACHE_DECAPI): o cartão da tela inicial reconsulta sozinho, e sem o
cache cada visitante bateria na Twitch. O tempo no ar vai em segundos junto com
os dados — inclusive corrigido pela idade do cache —, então o relógio do cartão
corre localmente e não depende da próxima consulta para andar.
"""

import asyncio
import os
import re
import time
from datetime import datetime, timezone

import aiohttp

CANAL = (os.environ.get("EPIC7_TWITCH_CANAL") or "samuhgamer").strip().lstrip("@")

CLIENT_ID = (os.environ.get("TWITCH_CLIENT_ID") or "").strip()
CLIENT_SECRET = (os.environ.get("TWITCH_CLIENT_SECRET") or "").strip()

# De quanto em quanto tempo vale a pena reconsultar. A Helix é uma requisição
# só e aguenta bem um giro curto (o limite é de 800 pontos por minuto); o
# decapi é serviço gratuito de terceiro e leva quatro requisições por giro,
# então lá o passo é mais folgado. O cartão da tela inicial recebe esse número
# junto com os dados e se acerta sozinho ao ritmo da fonte em uso.
CACHE_HELIX = int(os.environ.get("EPIC7_TWITCH_CACHE", 20))
CACHE_DECAPI = int(os.environ.get("EPIC7_TWITCH_CACHE_DECAPI", 45))
CACHE_AVATAR_SEGUNDOS = 6 * 3600

# Com a fonte fora do ar o cartão segue mostrando o último resultado bom, mas
# não para sempre: passado esse tempo, "ao vivo" com relógio correndo vira
# chute. Depois disso o cartão some até a fonte voltar.
VALIDADE_MAXIMA = 10 * 60

# Com um resultado ainda válido guardado, quem chega durante uma consulta lenta
# espera no máximo isto e leva o guardado. Sem resultado nenhum, espera a
# consulta inteira (não há o que mostrar no lugar).
ESPERA_COM_GUARDADO = 2.0

_cache = {"ts": 0.0, "dados": None}
_avatar = {"ts": 0.0, "url": None}
_token = {"valor": None, "expira": 0.0}


# ---------------- API oficial (Helix) ----------------
async def _token_app(session):
    """Token de aplicativo, renovado só quando falta pouco para expirar."""
    if _token["valor"] and time.time() < _token["expira"] - 60:
        return _token["valor"]

    async with session.post(
        "https://id.twitch.tv/oauth2/token",
        data={
            "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET,
            "grant_type": "client_credentials",
        },
        timeout=aiohttp.ClientTimeout(total=10),
    ) as r:
        r.raise_for_status()
        dados = await r.json()

    _token["valor"] = dados["access_token"]
    _token["expira"] = time.time() + float(dados.get("expires_in", 3600))
    return _token["valor"]


async def _helix(session, caminho, params):
    token = await _token_app(session)
    async with session.get(
        f"https://api.twitch.tv/helix/{caminho}",
        params=params,
        headers={"Client-Id": CLIENT_ID, "Authorization": f"Bearer {token}"},
        timeout=aiohttp.ClientTimeout(total=10),
    ) as r:
        if r.status == 401:
            # token vencido antes da hora (revogado, por exemplo): força a
            # renovação na próxima chamada em vez de deixar o cartão quebrado
            _token["valor"] = None
        r.raise_for_status()
        return await r.json()


async def _avatar_helix(session):
    if _avatar["url"] and time.time() - _avatar["ts"] < CACHE_AVATAR_SEGUNDOS:
        return _avatar["url"]
    dados = await _helix(session, "users", {"login": CANAL})
    itens = dados.get("data") or []
    _avatar["url"] = itens[0].get("profile_image_url") if itens else None
    _avatar["ts"] = time.time()
    return _avatar["url"]


async def _pela_helix(session):
    dados = await _helix(session, "streams", {"user_login": CANAL})
    itens = dados.get("data") or []
    try:
        avatar = await _avatar_helix(session)
    except Exception:
        avatar = _avatar["url"]

    if not itens:
        return _molde(online=False, avatar=avatar, fonte="helix")

    live = itens[0]
    return _molde(
        online=True,
        titulo=live.get("title") or "",
        jogo=live.get("game_name") or "",
        espectadores=live.get("viewer_count"),
        desde=live.get("started_at"),
        segundos=_segundos_desde(live.get("started_at")),
        avatar=avatar,
        fonte="helix",
    )


def _segundos_desde(iso):
    if not iso:
        return None
    try:
        inicio = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None
    return max(0, int((datetime.now(timezone.utc) - inicio).total_seconds()))


# ---------------- plano B sem chave (decapi.me) ----------------
async def _texto(session, caminho):
    async with session.get(
        f"https://decapi.me/twitch/{caminho}/{CANAL}",
        timeout=aiohttp.ClientTimeout(total=10),
    ) as r:
        r.raise_for_status()
        return (await r.text()).strip()


class FonteRuim(Exception):
    """O decapi respondeu 200 com texto de erro no corpo (acontece quando ele
    leva 429 da Twitch). Vira exceção aqui para o `estado` tratar como falha e
    devolver o último resultado bom, em vez de escrever o erro no cartão."""


# O texto de erro do decapi muda de forma: às vezes vem "[Error from Twitch
# API] 429: ...", às vezes uma frase seca como "An error occurred retrieving
# data from the API.". Filtrar só o colchete deixava a frase passar e ela ia
# parar no lugar do título da live.
#
# O critério tem de ser estreito: o título da live é texto livre do streamer e
# "[PT-BR] RTA Legend" ou "Rank 1? Try again tomorrow" são títulos legítimos.
# Só vale como erro a mensagem que ABRE com uma frase de erro conhecida do
# decapi (ou o colchete "[Error ...]") e que é curta como uma mensagem de erro.
_ERRO_DO_DECAPI = re.compile(
    r"^(?:\[\s*error\b"
    r"|an error occurred"
    r"|error from twitch"
    r"|no user with\b"
    r"|(?:you )?must provide\b"
    r"|too many requests"
    r"|unable to (?:get|find|fetch|retrieve|load|resolve)\b"
    r"|(?:the )?(?:user|channel|stream)\b[^.]{0,60}\bnot found\b"
    r"|(?:please )?try again (?:later|in)\b"
    r")",
    re.IGNORECASE,
)
_LIMITE_MSG_ERRO = 160


def _ruim(v):
    if isinstance(v, Exception) or not v:
        return True
    b = v.strip()
    return len(b) <= _LIMITE_MSG_ERRO and bool(_ERRO_DO_DECAPI.match(b))


def _anterior(campo):
    """Valor do último resultado bom. Serve para uma resposta ruim isolada
    (só o título, por exemplo) não apagar o que já estava certo na tela."""
    antes = _cache["dados"] or {}
    return (antes.get(campo) or "") if antes.get("online") else ""


async def _pelo_decapi(session):
    uptime, jogo, titulo, espectadores = await asyncio.gather(
        _texto(session, "uptime"),
        _texto(session, "game"),
        _texto(session, "title"),
        _texto(session, "viewercount"),
        return_exceptions=True,
    )

    def limpo(v):
        return "" if _ruim(v) else v.strip()

    if _ruim(uptime):
        # sem o uptime não dá para saber se está no ar; melhor manter o que já
        # tínhamos do que chutar offline ou publicar o erro
        raise FonteRuim(str(uptime)[:120])

    uptime = uptime.strip()
    if "offline" in uptime.lower():
        return _molde(online=False, avatar=await _avatar_decapi(session), fonte="decapi")

    espectadores = limpo(espectadores)
    return _molde(
        online=True,
        titulo=limpo(titulo) or _anterior("titulo"),
        jogo=limpo(jogo) or _anterior("jogo"),
        espectadores=int(espectadores) if espectadores.isdigit() else None,
        ha=uptime,
        segundos=_segundos_do_texto(uptime),
        avatar=await _avatar_decapi(session),
        fonte="decapi",
    )


_UNIDADES = {"day": 86400, "hour": 3600, "minute": 60, "second": 1}


def _segundos_do_texto(t):
    """O decapi devolve o tempo já escrito ("5 hours, 59 minutes, 20 seconds").
    Vira número aqui para o cartão poder tocar o relógio sozinho entre uma
    consulta e outra."""
    total, achou = 0, False
    for n, u in re.findall(r"(\d+)\s*(day|hour|minute|second)s?", t or "", re.I):
        total += int(n) * _UNIDADES[u.lower()]
        achou = True
    return total if achou else None


async def _avatar_decapi(session):
    if _avatar["url"] and time.time() - _avatar["ts"] < CACHE_AVATAR_SEGUNDOS:
        return _avatar["url"]
    try:
        url = await _texto(session, "avatar")
    except Exception:
        return _avatar["url"]
    if url.startswith("http"):
        _avatar["url"] = url
        _avatar["ts"] = time.time()
    return _avatar["url"]


# ---------------- resultado ----------------
def _molde(online, titulo="", jogo="", espectadores=None, desde=None, ha=None,
           segundos=None, avatar=None, fonte=""):
    return {
        "canal": CANAL,
        "url": f"https://www.twitch.tv/{CANAL}",
        "online": online,
        "titulo": titulo,
        "jogo": jogo,
        "espectadores": espectadores,
        "desde": desde,        # ISO, quando vem da Helix
        "ha": ha,              # texto pronto, quando vem do decapi
        "segundos": segundos,  # há quanto tempo no ar, em segundos
        "avatar": avatar,
        "fonte": fonte,
    }


def _janela():
    return CACHE_HELIX if (CLIENT_ID and CLIENT_SECRET) else CACHE_DECAPI


def _com_idade(dados, idade):
    """Resposta guardada em cache já nasceu velha: o tempo no ar precisa
    andar junto, senão o relógio do cartão daria um pulo para trás a cada
    reconsulta."""
    copia = dict(dados)
    if copia.get("segundos") is not None:
        copia["segundos"] = copia["segundos"] + int(idade)
    return copia


async def estado(session):
    """Como está a live agora. Nunca levanta exceção: se as duas fontes
    falharem, devolve o último resultado bom ou `online: None` (desconhecido),
    e o cartão da tela inicial simplesmente não aparece."""
    agora = time.time()
    janela = _janela()

    if _cache["dados"] and agora - _cache["ts"] < janela:
        return _com_idade(_cache["dados"], agora - _cache["ts"])

    # A fonte acabou de falhar: pela mesma janela do cache ninguém volta à
    # rede. Sem isto, com a Twitch ou o decapi pendurados, cada pulso do cartão
    # refazia a consulta e segurava uma thread do painel por 10 a 20 s.
    if agora - _falha["ts"] < janela:
        return _guardado(agora)

    # Uma ida à rede por vez: quem chega com a consulta em andamento espera a
    # mesma. O shield deixa a consulta terminar (e gravar o cache) mesmo se
    # quem esperava desistir pelo prazo do painel.
    laco = asyncio.get_running_loop()
    tarefa = _em_voo["tarefa"]
    if tarefa is None or tarefa.done() or tarefa.get_loop() is not laco:
        tarefa = laco.create_task(_consultar(session))
        _em_voo["tarefa"] = tarefa
    if _cache["dados"] and agora - _cache["ts"] < VALIDADE_MAXIMA:
        # Twitch ou decapi pendurados não seguram a página de ninguém: a
        # consulta continua por trás e grava o cache quando terminar.
        try:
            dados = await asyncio.wait_for(asyncio.shield(tarefa), ESPERA_COM_GUARDADO)
        except asyncio.TimeoutError:
            return _guardado(time.time())
    else:
        dados = await asyncio.shield(tarefa)
    return dados if dados is not None else _guardado(time.time())


_falha = {"ts": 0.0}        # quando a última consulta falhou (0 = a última deu certo)
_em_voo = {"tarefa": None}  # a consulta em andamento, compartilhada por quem chega


def _guardado(agora):
    """O último resultado bom, enquanto ele ainda vale; depois, desconhecido."""
    idade = agora - _cache["ts"]
    if _cache["dados"] and idade < VALIDADE_MAXIMA:
        return _com_idade(_cache["dados"], idade)
    return _molde(online=None, fonte="indisponível")


async def _consultar(session):
    """Uma ida à fonte. Guarda o resultado no cache e o devolve; na falha
    anota a hora e devolve None. Nunca levanta exceção."""
    inicio = time.time()
    janela = _janela()
    try:
        dados = await (_pela_helix(session) if CLIENT_ID and CLIENT_SECRET
                       else _pelo_decapi(session))
    except Exception:
        _falha["ts"] = time.time()
        return None

    # o cartão usa isto para reconsultar no ritmo da fonte, sem chutar
    dados["recarregar"] = janela * 1000
    _cache["dados"] = dados
    _cache["ts"] = inicio
    _falha["ts"] = 0.0
    return dados
