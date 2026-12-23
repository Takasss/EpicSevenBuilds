"""
Painel de edição manual dos personagens.

Roda ao lado do bot e escreve em overrides.json; o bot lê esse arquivo a cada
consulta, então o que você salvar aqui vale na hora, sem reiniciar o bot.

Escuta apenas em 127.0.0.1 de propósito: quem publica na internet é o túnel da
Cloudflare, então o painel nunca fica exposto direto.
"""

import asyncio
import base64
import collections
import datetime
import functools
import gzip
import hashlib
import hmac
import io
import ipaddress
import json
import logging
import logging.handlers
import math
import mimetypes
import os
import queue
import re
import secrets
import socket
import sys
import threading
import time
import urllib.parse
import urllib.request
from datetime import timedelta
from pathlib import Path

import aiohttp
from flask import Flask, abort, g, has_request_context, jsonify, make_response, redirect, render_template, request, send_file, send_from_directory, session
from flask.sessions import SecureCookieSessionInterface
from werkzeug.exceptions import BadRequest, RequestEntityTooLarge
from werkzeug.routing import BaseConverter
from werkzeug.utils import safe_join

from e7 import e7_api
from e7 import e7_codex
from e7 import e7_localization
from e7 import e7_pve
from e7 import e7_image
from e7 import e7_explorer
from e7 import e7_gg
from e7 import e7_player_search
from e7 import e7_index
from e7 import e7_patch_notes
from e7 import e7_overrides
from e7 import e7_player
from e7 import e7_stats
from e7 import e7_trabalhos
from e7 import e7_twitch
from e7 import e7_vigia
from e7 import e7_visits
from e7 import e7_optimizer
from e7.e7_optimizer_jobs import buscas as buscas_otimizador, BuscaOcupada
from e7 import e7_optimizer_kernel

# Compila (ou carrega do cache em disco) o núcleo do otimizador em segundo
# plano; até ficar pronto, a busca usa o motor NumPy antigo.
e7_optimizer_kernel.preparar()
from e7 import e7_atomico
from e7 import e7_gvg
from e7 import e7_gvg_rta
from e7 import e7_garo

# Rodando em segundo plano o console não é UTF-8, e os prints com emoji
# derrubavam o painel logo na inicialização.
if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

def _valor_env(bruto):
    """Valor de uma linha do .env. Entre aspas vale tudo até a aspa que fecha
    (um '#' ali é parte da senha); sem aspas, comentário inline só começa em
    ' #' (espaço/tab antes), então 'abc#123' continua inteiro."""
    v = bruto.strip()
    if v[:1] in ("'", '"'):
        fim = v.find(v[0], 1)
        if fim > 0:
            return v[1:fim]
        return v.strip("'\"")
    for i, ch in enumerate(bruto):
        if ch == "#" and i > 0 and bruto[i - 1] in " 	":
            return bruto[:i].strip()
    return v


def _carregar_env():
    """Carrega variáveis do arquivo .env local se existir, sem sobrescrever o ambiente."""
    env_path = Path(__file__).parent / ".env"
    if env_path.is_file():
        try:
            with open(env_path, "r", encoding="utf-8") as f:
                for line in f:
                    line = line.strip()
                    if not line or line.startswith("#") or "=" not in line:
                        continue
                    k, v = line.split("=", 1)
                    k = k.strip()
                    v = _valor_env(v)
                    if k not in os.environ and v:
                        os.environ[k] = v
        except Exception:
            pass

_carregar_env()

HOST = "127.0.0.1"
# Porta local padrão; dá para trocar pela variável EPIC7_ADMIN_PORT.
PORT = int(os.environ.get("EPIC7_ADMIN_PORT", 8711))

# Endereço do repositório público no GitHub. Vazio enquanto ele for privado:
# o link levaria o visitante a uma página 404. Preenchido, a aba Sobre mostra
# o bloco "Código aberto" e a versão vira link para o commit.
REPO_URL = (os.environ.get("EPIC7_REPO_URL") or "").strip().rstrip("/")
if not re.fullmatch(r"https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", REPO_URL):
    REPO_URL = ""

# Dicionário de apelidos da comunidade (carregado uma vez só na memória)
_ALIASES_POR_HEROI = {}
if os.path.isfile("data/aliases.json"):
    try:
        with open("data/aliases.json", "r", encoding="utf-8") as _f_al:
            for _alias_k, _hero_v in json.load(_f_al).items():
                _ALIASES_POR_HEROI.setdefault(_hero_v, []).append(_alias_k)
    except Exception:
        pass

# No Windows o tipo dos arquivos vem do registro da máquina: no servidor o .webp
# saía como application/octet-stream (aqui, image/webp). Fixar não depende dele.
mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("video/webm", ".webm")
# fontes saíam como octet-stream; o .atlas do Spine (texto) também, e por isso
# ia sem compressão (14 KB que viram 2 KB em gzip)
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("text/plain", ".atlas")

app = Flask(__name__, static_folder=None, template_folder="templates")
# Templates and static assets are updated in place on this installation.
# Revalidate templates so a running worker cannot mix old HTML with new JS.
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.config["MAX_CONTENT_LENGTH"] = 16 * 1024 * 1024

# Separate credentials, no access to the owner's inventory or admin session.
from e7.e7_extractor_service import create_blueprint as create_extractor_blueprint
app.register_blueprint(create_extractor_blueprint())


@functools.lru_cache(maxsize=16)
def _gzip_static(bruto):
    return gzip.compress(bruto, compresslevel=6, mtime=0)


# Gzip de arquivo servido de /static, guardado por (caminho, mtime, tamanho).
# O `_gzip_static` acima é chaveado pelo CONTEÚDO, o que obriga a carregar o
# arquivo cru inteiro como chave — 634 KB só no samuh-builds.json — e por isso
# JSON ficava de fora e era recomprimido a cada visita nova (5,5 ms de CPU no
# samuh-builds.json, na thread que está atendendo o visitante). Aqui a chave é
# barata, então JSON estático entra junto de .js e .css.
_GZIP_ARQUIVO = {}
_GZIP_ARQUIVO_TETO = 128   # arquivos de /static e respostas JSON com ETag


def _gzip_arquivo(chave, bruto):
    pronto = _GZIP_ARQUIVO.get(chave)
    if pronto is None:
        pronto = gzip.compress(bruto, compresslevel=6, mtime=0)
        # Cada `?v=` novo e cada reimportação de mídia cria uma chave a mais;
        # sem teto isso cresce pelo tempo que o painel ficar de pé.
        if len(_GZIP_ARQUIVO) >= _GZIP_ARQUIVO_TETO:
            _GZIP_ARQUIVO.clear()
        _GZIP_ARQUIVO[chave] = pronto
    return pronto


@app.errorhandler(BadRequest)
@app.errorhandler(RequestEntityTooLarge)
def _erro_de_entrada(erro):
    mensagem = ("envio grande demais para esta rota" if erro.code == 413
                else str(erro.description))
    return jsonify({"erro": mensagem}), erro.code


# ---------------- log de acesso ----------------
# No pico do patch 8.7 (29-30/10/2026) não havia como saber QUAIS rotas
# estavam pesando: o waitress só avisa da fila, sem dizer o que estava nela.
# Uma linha por pedido que chega à origem (o que a Cloudflare atende da borda
# não passa por aqui), separada por tab para agrupar depois com qualquer
# planilha ou `cut`: horário, método, caminho, status, ms e bytes.
#
# NUNCA entra IP, cookie, User-Agent ou query string: o contador de visitas
# faz questão de não guardar IP, e o log não pode ser a porta dos fundos
# disso. Pelo mesmo motivo a rota de jogador grava o molde da rota
# (`/api/jogador/<path:nome>`) e não o apelido de quem foi buscado.
ARQUIVO_LOG_ACESSO = Path(__file__).parent / "logs" / "acesso.log"
LOG_ACESSO_BYTES = 5 * 1024 * 1024
LOG_ACESSO_COPIAS = 5
_ROTAS_COM_NOME_DE_PESSOA = {"api_jogador"}
_CONTROLE = re.compile(r"[\x00-\x1f\x7f]")
# Quem grava é uma thread à parte: disco lento ou cheio não pode segurar a
# resposta do visitante. A fila tem teto; se encher (disco travado), a linha
# se perde e o pedido segue.
_fila_acesso = queue.Queue(maxsize=20000)


class _ArquivoDeAcesso(logging.handlers.RotatingFileHandler):
    def handleError(self, record):
        # disco cheio, arquivo preso por outro programa na hora da rotação:
        # perde a linha em silêncio em vez de despejar um traceback no
        # console a cada pedido
        pass


def _gravador_de_acesso():
    try:
        ARQUIVO_LOG_ACESSO.parent.mkdir(parents=True, exist_ok=True)
        saida = _ArquivoDeAcesso(ARQUIVO_LOG_ACESSO, maxBytes=LOG_ACESSO_BYTES,
                                 backupCount=LOG_ACESSO_COPIAS, encoding="utf-8", delay=True)
    except Exception:
        return
    while True:
        linha = _fila_acesso.get()
        try:
            saida.emit(logging.makeLogRecord({"msg": linha}))
        except Exception:
            pass


threading.Thread(target=_gravador_de_acesso, daemon=True, name="log-acesso").start()


@app.before_request
def _marcar_inicio():
    # Registrado antes de `_antes_de_responder`: se aquele recusar o JSON com
    # um 400, o pedido ainda tem hora de início para o log.
    g.inicio_pedido = time.perf_counter()


# Ferramenta de ultimate completa descontinuada. Recusar também URLs antigas
# caso algum arquivo residual seja copiado por um deploy manual.
_CAMINHOS_DESCONTINUADOS = ("/static/cutscene-demo", "/assets/icons/cutscene-demo/")


@app.before_request
def _recusar_ferramentas_descontinuadas():
    if request.path.startswith(_CAMINHOS_DESCONTINUADOS):
        abort(404)
    return None


@app.after_request
def _registrar_acesso(resp):
    # Registrado ANTES de `_headers_de_seguranca`, e o Flask roda os
    # after_request de trás para frente: isto roda por último e vê o tamanho
    # já comprimido, que é o que de fato saiu pela rede.
    if app.testing:
        return resp
    try:
        regra = request.url_rule
        if regra is not None and request.endpoint in _ROTAS_COM_NOME_DE_PESSOA:
            caminho = regra.rule
        else:
            # o caminho vem decodificado: um %09 ou %0A viraria tab ou quebra
            # de linha e partiria a linha do log
            caminho = _CONTROLE.sub("?", request.path)[:300]
        inicio = g.get("inicio_pedido")
        ms = f"{(time.perf_counter() - inicio) * 1000:.0f}" if inicio is not None else "-"
        tamanho = resp.content_length
        _fila_acesso.put_nowait("\t".join((
            time.strftime("%Y-%m-%dT%H:%M:%S"), request.method, caminho,
            str(resp.status_code), ms, "-" if tamanho is None else str(tamanho))))
    except Exception:
        pass
    return resp


_SCRIPT_EMBUTIDO = re.compile(r"<script>(.*?)</script>", re.S)
_HASHES_CSP = {"chave": None, "valor": "", "conferido": 0.0}
# A conferência abaixo lista a pasta de templates e faz dois `stat()` por
# arquivo. Rodava em TODA resposta (JSON, imagem, .js), e só a página HTML
# usa a lista de hashes: fora dela a pasta é reolhada no máximo a cada tanto.
HASHES_CSP_INTERVALO = 2.0


def _hashes_dos_scripts(conferir: bool = True) -> str:
    """Hash de cada <script> sem src dos templates, para a CSP.

    Calculado do próprio arquivo e refeito quando ele muda (os templates
    recarregam sem reiniciar o painel). Script com Jinja dentro mudaria a
    cada página e não teria hash fixo: dado dinâmico vai em
    <script type="application/json">, que o navegador não executa. Entra o
    hash do texto como está e com CRLF trocado por LF, porque o Jinja
    normaliza a quebra de linha e o /admin sai do disco sem passar por ele.

    `conferir=False` (resposta que não é página) aceita a lista conferida há
    menos de `HASHES_CSP_INTERVALO` segundos sem olhar o disco. A página HTML
    sempre confere: template trocado tem de sair já com o hash novo, senão o
    navegador bloquearia o script dela."""
    agora = time.monotonic()
    if (not conferir and _HASHES_CSP["chave"] is not None
            and agora - _HASHES_CSP["conferido"] < HASHES_CSP_INTERVALO):
        return _HASHES_CSP["valor"]
    pasta = Path(__file__).parent / "templates"
    try:
        arquivos = sorted(pasta.glob("*.html"))
        chave = tuple((a.name, a.stat().st_mtime_ns, a.stat().st_size) for a in arquivos)
    except OSError:
        return _HASHES_CSP["valor"]
    _HASHES_CSP["conferido"] = agora
    if _HASHES_CSP["chave"] == chave:
        return _HASHES_CSP["valor"]
    hashes = []
    for arquivo in arquivos:
        try:
            texto = arquivo.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for corpo in _SCRIPT_EMBUTIDO.findall(texto):
            if "{{" in corpo or "{%" in corpo:
                continue
            for versao in (corpo, corpo.replace("\r\n", "\n")):
                digest = hashlib.sha256(versao.encode("utf-8")).digest()
                hashes.append(f"'sha256-{base64.b64encode(digest).decode()}'")
    _HASHES_CSP.update(chave=chave, valor=" ".join(dict.fromkeys(hashes)))
    return _HASHES_CSP["valor"]


@app.after_request
def _headers_de_seguranca(resp):
    # O painel só escuta em 127.0.0.1 (quem expõe é o túnel Cloudflare), mas
    # esses headers protegem quem acessa via túnel mesmo assim: sem eles, um
    # XSS futuro vira execução de script total e o painel pode ser embutido
    # em iframe de outro site (clickjacking).
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    resp.headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
    # Defesa extra aqui na origem; o HSTS que o navegador vê também depende do
    # proxy que fica na frente do site.
    resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    # Script só de arquivo do próprio site, mais os poucos <script> escritos
    # direto nos templates, liberados um a um pelo hash. Sem 'unsafe-inline',
    # um texto injetado na página (XSS) não roda: nem <script>, nem onclick=.
    # O estilo continua com 'unsafe-inline' (há style= em muito HTML gerado).
    resp.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        f"script-src 'self' {_hashes_dos_scripts(conferir=resp.mimetype == 'text/html')}; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' https: data: blob:; "
        "media-src 'self' https://e7codex.com; "
        "connect-src 'self'; "
        "frame-ancestors 'none'; "
        "base-uri 'self'; "
        "form-action 'self'"
    )

    # Resposta de API (jsonify) não vinha com nenhuma diretiva de cache — sem
    # isso, o navegador aplica a própria heurística e às vezes segura uma
    # resposta velha por minutos sem revalidar nada (foi o que causou o
    # herói/jogador desatualizado aparecendo no painel depois de uma correção
    # no servidor, mais de uma vez durante os testes desta sessão). Dado
    # dinâmico nunca deveria ficar em cache.
    if resp.mimetype == "application/json" and "Cache-Control" not in resp.headers:
        resp.headers["Cache-Control"] = "no-store"
    _conferir_borda(resp)

    # Compressão manual: sem isso o HTML (~195 KB) e o JSON de /api/herois
    # (~65 KB) trafegam crus em toda visita, mesmo o navegador anunciando que
    # aceita gzip. Só entra em texto (HTML/JSON) — imagem já vem comprimida
    # (WebP/PNG) e recomprimir não economiza nada, só gasta CPU.
    # Marca posta pela rota /static: diz que o corpo é um arquivo em disco, e
    # carrega o Last-Modified dele, que serve de chave de cache do gzip.
    de_arquivo = resp.headers.pop("X-Arquivo-Estatico", "")
    aceita_gzip = request.accept_encodings["gzip"] > 0
    comprimivel = resp.mimetype in (
        "text/html", "application/json", "text/css", "application/javascript", "text/javascript", "image/svg+xml",
        "text/plain",
    )
    if comprimivel and resp.status_code in (200, 304):
        resp.vary.add("Accept-Encoding")
        etag, _ = resp.get_etag()
        if etag:
            # O mesmo conteúdo pode viajar puro ou gzip. Um ETag fraco vale
            # para ambas as representações, inclusive nas respostas 304.
            resp.set_etag(etag, weak=True)
    if aceita_gzip and comprimivel and resp.status_code == 200 and "Content-Encoding" not in resp.headers:
        # send_from_directory devolve a página em "direct_passthrough" (modo
        # de streaming, pra suportar Range em arquivo grande) — sem desligar
        # isso aqui, get_data() vem vazio e a página de 195 KB nunca é
        # comprimida. É só texto (HTML/JSON) e pequeno, então materializar
        # tudo em memória pra comprimir não pesa em nada.
        if resp.direct_passthrough:
            resp.direct_passthrough = False
        bruto = resp.get_data()
        if len(bruto) > 500:
            etag_corpo = resp.get_etag()[0]
            if de_arquivo:
                # Mesmo caminho, mesma data e mesmo tamanho => mesmos bytes.
                comprimido = _gzip_arquivo((request.path, de_arquivo, len(bruto)), bruto)
            elif etag_corpo and len(bruto) <= 4 * 1024 * 1024:
                # O ETag que `_revalidavel` põe sai do próprio corpo: mesmo
                # endereço e mesmo ETag => mesmos bytes. O JSON de catálogo,
                # builds e explorador reaproveita o gzip em vez de refazê-lo a
                # cada pedido (8 a 25 ms de CPU nas respostas grandes).
                comprimido = _gzip_arquivo(("etag", request.full_path, etag_corpo), bruto)
            else:
                cacheavel = resp.mimetype != "application/json" and len(bruto) <= 1024 * 1024
                comprimido = _gzip_static(bruto) if cacheavel else gzip.compress(bruto, compresslevel=6, mtime=0)
            resp.set_data(comprimido)
            resp.headers["Content-Encoding"] = "gzip"
            resp.headers["Content-Length"] = str(len(resp.get_data()))
            resp.headers.pop("Accept-Ranges", None)  # Range não combina com corpo comprimido

    return resp


# ---------------- login ----------------
# Só editar (salvar/apagar override) exige login; ver o painel continua aberto
# pra poder mostrar numa live sem dar acesso de edição pra quem tiver a URL.
ADMIN_USER = os.environ.get("EPIC7_ADMIN_USER")
ADMIN_SENHA = os.environ.get("EPIC7_ADMIN_SENHA")
if not ADMIN_USER or not ADMIN_SENHA:
    sys.exit(
        "Defina EPIC7_ADMIN_USER e EPIC7_ADMIN_SENHA antes de rodar o painel "
        "(no .env) — sem isso ninguém consegue logar pra editar."
    )

# A chave de sessão do Flask precisa sobreviver a reinícios (senão todo mundo
# desloga a cada restart do painel), então fica salva num arquivo local — nunca
# no código, igual o token do bot.
_SECRET_KEY_PATH = Path(__file__).parent / ".flask_secret"
try:
    app.secret_key = _SECRET_KEY_PATH.read_bytes()
except OSError:
    app.secret_key = secrets.token_bytes(32)
    _SECRET_KEY_PATH.write_bytes(app.secret_key)

app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"


class _SessaoSoHttps(SecureCookieSessionInterface):
    """Cookie de login marcado Secure quando o pedido veio pelo túnel.

    Lá fora o visitante está sempre em HTTPS (a Cloudflare redireciona o
    http), e com Secure o navegador nunca manda o cookie por http puro. No
    PC (http://127.0.0.1) o Secure ficaria de fora para o login local
    continuar funcionando."""

    def get_cookie_secure(self, app):
        if has_request_context() and (request.headers.get("CF-Connecting-IP")
                                      or request.headers.get("X-Forwarded-Proto") == "https"):
            return True
        return super().get_cookie_secure(app)


app.session_interface = _SessaoSoHttps()
app.permanent_session_lifetime = timedelta(hours=12)

# Trava simples de força bruta: depois de várias tentativas erradas, bloqueia
# aquele "cliente" por um tempo em vez de deixar tentar sem parar.
LIMITE_TENTATIVAS_LOGIN = 5
BLOQUEIO_LOGIN_SEGUNDOS = 15 * 60
_tentativas_login = {}  # chave do cliente -> {"n": int, "bloqueado_ate": float}


def _chave_cliente() -> str:
    """IP de quem está batendo na API. Atrás do túnel Cloudflare, o IP real do
    visitante vem nesse header; sem ele, request.remote_addr seria sempre o do
    próprio túnel (mesmo "cliente" pra todo mundo)."""
    return (
        request.headers.get("CF-Connecting-IP")
        or request.headers.get("X-Forwarded-For", "").split(",")[0].strip()
        or request.remote_addr
        or "desconhecido"
    )


def _chave_login() -> str:
    """A chave do cliente para a trava do login: IPv6 agrupado pelo /64.

    Um assinante de IPv6 recebe um /64 inteiro, e trocar de endereço dentro
    dele é de graça: contando por endereço, cada tentativa vinha de um
    "cliente" novo e a trava nunca fechava. Só o login usa esta chave; o
    contador de visitas segue pelo endereço inteiro."""
    chave = _chave_cliente()
    try:
        ip = ipaddress.ip_address(chave)
    except ValueError:
        return chave
    if ip.version == 6 and ip.ipv4_mapped is None:
        return f"{ipaddress.ip_network((ip, 64), strict=False).network_address}/64"
    return chave


# Teto global: mesmo com uma chave por rede, muitos endereços diferentes
# (uma botnet) tentariam cinco senhas cada. Passando deste total de erros na
# janela, o login fecha para quem vem de fora até a janela esvaziar.
LIMITE_FALHAS_LOGIN_GLOBAL = 40
JANELA_FALHAS_LOGIN_GLOBAL = 10 * 60
TETO_CLIENTES_LOGIN = 2000
_falhas_login_recentes = collections.deque()
_login_trava = threading.Lock()


def _login_local() -> bool:
    """Pedido que não passou pelo túnel e vem da própria máquina ou de rede
    privada. Fica fora do teto global: senão, quem martelasse o login de fora
    trancaria também o acesso local."""
    if request.headers.get("CF-Connecting-IP"):
        return False
    try:
        ip = ipaddress.ip_address(request.remote_addr or "")
    except ValueError:
        return False
    return ip.is_loopback or ip.is_private


def _login_fechado_para_todos() -> float:
    """Segundos até o teto global reabrir (0 se está aberto)."""
    agora = time.time()
    with _login_trava:
        while _falhas_login_recentes and agora - _falhas_login_recentes[0] > JANELA_FALHAS_LOGIN_GLOBAL:
            _falhas_login_recentes.popleft()
        if len(_falhas_login_recentes) < LIMITE_FALHAS_LOGIN_GLOBAL:
            return 0.0
        return max(1.0, _falhas_login_recentes[0] + JANELA_FALHAS_LOGIN_GLOBAL - agora)


def _login_bloqueado_por(chave: str) -> float:
    """Segundos restantes de bloqueio (0 se já pode tentar de novo)."""
    return max(0.0, _tentativas_login.get(chave, {}).get("bloqueado_ate", 0.0) - time.time())


def _registrar_falha_login(chave: str) -> None:
    agora = time.time()
    with _login_trava:
        _falhas_login_recentes.append(agora)
        # o dicionário crescia para sempre, uma entrada por endereço que errou
        if len(_tentativas_login) >= TETO_CLIENTES_LOGIN:
            for velha in [c for c, i in _tentativas_login.items()
                          if i.get("bloqueado_ate", 0.0) < agora
                          and agora - i.get("ultima", 0.0) > BLOQUEIO_LOGIN_SEGUNDOS]:
                del _tentativas_login[velha]
            while len(_tentativas_login) >= TETO_CLIENTES_LOGIN:
                del _tentativas_login[next(iter(_tentativas_login))]
        info = _tentativas_login.setdefault(chave, {"n": 0, "bloqueado_ate": 0.0})
        # erro antigo não soma com o de hoje
        if agora - info.get("ultima", agora) > BLOQUEIO_LOGIN_SEGUNDOS:
            info["n"] = 0
        info["ultima"] = agora
        info["n"] += 1
        if info["n"] >= LIMITE_TENTATIVAS_LOGIN:
            info["bloqueado_ate"] = agora + BLOQUEIO_LOGIN_SEGUNDOS
            info["n"] = 0


@app.post("/api/login")
def api_login():
    chave = _chave_login()
    resta = _login_bloqueado_por(chave)
    if not resta and not _login_local():
        resta = _login_fechado_para_todos()
    if resta > 0:
        return jsonify({"erro": f"muitas tentativas erradas — tente de novo em {int(resta // 60) + 1} min"}), 429

    dados = request.get_json(silent=True) or {}
    usuario = str(dados.get("usuario", ""))
    senha = str(dados.get("senha", ""))

    # compare_digest nos dois pra não vazar por tempo de resposta se o usuário
    # bateu certo mas a senha não (ou vice-versa).
    # surrogatepass: um surrogate solto no JSON (barra-u d800) não pode virar
    # 500 no encode(); vira só uma credencial que não bate.
    usuario_ok = hmac.compare_digest(usuario.encode("utf-8", "surrogatepass"), ADMIN_USER.encode("utf-8", "surrogatepass"))
    senha_ok = hmac.compare_digest(senha.encode("utf-8", "surrogatepass"), ADMIN_SENHA.encode("utf-8", "surrogatepass"))
    if not (usuario_ok and senha_ok):
        # Sem `sleep` aqui: ele prendia uma thread do servidor por erro, e umas
        # poucas tentativas por segundo paravam o site. Quem segura a força
        # bruta são as travas acima.
        _registrar_falha_login(chave)
        return jsonify({"erro": "usuário ou senha incorretos"}), 401

    _tentativas_login.pop(chave, None)
    dono_busca = session.get("otimizador_dono")   # a busca em curso não pode ficar órfã
    session.clear()
    if dono_busca:
        session["otimizador_dono"] = dono_busca
    session["autenticado"] = True
    session.permanent = True
    return jsonify({"ok": True})


@app.post("/api/logout")
def api_logout():
    dono_busca = session.get("otimizador_dono")
    session.clear()
    if dono_busca:
        session["otimizador_dono"] = dono_busca
    return jsonify({"ok": True})


@app.get("/api/auth")
def api_auth():
    # o usuário do admin é metade da credencial: só quem já entrou pode vê-lo
    logado = bool(session.get("autenticado"))
    return jsonify({"logado": logado, **({"usuario": ADMIN_USER} if logado else {})})


def _requer_login(f):
    @functools.wraps(f)
    def wrapper(*args, **kwargs):
        if not session.get("autenticado"):
            return jsonify({"erro": "faça login para editar"}), 401
        return f(*args, **kwargs)
    return wrapper


# O app companion não tem navegador nem sessão, então não dá para exigir login
# dele. Ele manda um token no cabeçalho; quem não tiver nem sessão de admin nem
# token fica de fora. Sem o token configurado no .env, só a sessão vale — o
# padrão é fechado, e não uma senha em branco que aceita todo mundo.
COMPANION_TOKEN = os.environ.get("EPIC7_COMPANION_TOKEN")


def _e_companion() -> bool:
    if not COMPANION_TOKEN:
        return False
    enviado = request.headers.get("X-Companion-Token", "")
    return secrets.compare_digest(enviado.encode("utf-8"), COMPANION_TOKEN.encode("utf-8"))


def _requer_dono(f):
    """Rota que mexe em dado do dono do painel (inventário, gastos do Garo).

    Não é conteúdo de comunidade: é um arquivo só, do Taka. Sem esta trava
    qualquer visitante do túnel público sobrescrevia o inventário inteiro com
    um POST, e o `/api/inventario/meu` entregava o equipamento dele a quem
    pedisse."""
    @functools.wraps(f)
    def wrapper(*args, **kwargs):
        if not (session.get("autenticado") or _e_companion()):
            return jsonify({"erro": "essa rota é do dono do painel"}), 401
        return f(*args, **kwargs)
    return wrapper


# ---- ponte para o código assíncrono (e7_api usa aiohttp) ----
_loop = asyncio.new_event_loop()
_thread_do_laco = threading.Thread(target=_loop.run_forever, daemon=True, name="admin-loop")
_thread_do_laco.start()
_session = None


def rodar(coro, timeout=40):
    return asyncio.run_coroutine_threadsafe(coro, _loop).result(timeout=timeout)


async def _no_prazo(coro, prazo, reserva):
    """Espera `coro` por até `prazo` segundos; passado isso devolve `reserva`.

    A busca não é cancelada: segue no laço até o fim e grava o cache dela, e
    o pedido seguinte já a encontra pronta. Cancelar jogaria fora uma ida à
    rede que estava quase no fim."""
    tarefa = asyncio.ensure_future(coro)
    tarefa.add_done_callback(lambda t: t.cancelled() or t.exception())
    try:
        return await asyncio.wait_for(asyncio.shield(tarefa), prazo)
    except TimeoutError:
        return reserva


# ---- trabalho demorado em segundo plano (ver e7/e7_trabalhos.py) ----
# Quanto o pedido segura esperando antes de responder 202 "processando".
# Oito segundos cobrem a nota já traduzida e o jogador com arquivo (que voltam
# em milissegundos) e a maioria das primeiras visitas; o resto vira 202 e a
# página pergunta de novo em `TENTAR_EM` segundos.
ESPERA_NA_REQUISICAO = 8.0
TENTAR_EM = 3
# `?esperar=1` volta ao comportamento antigo (o pedido espera até o fim), com
# os mesmos limites de antes: 4 min a nota, 3 min o jogador. Só para o dono
# logado: aberto a qualquer visitante, 16 pedidos numa nota ainda sem tradução
# seguravam as 16 threads do site por minutos.
ESPERA_NOTA_BLOQUEANTE = 240
ESPERA_JOGADOR_BLOQUEANTE = 180
# Tradução de nota bate num serviço externo por parágrafo: quatro ao mesmo
# tempo é folgado para a semana de patch (as notas novas são uma ou duas).
# O jogador já tem as vagas próprias no `e7_gg`; o teto aqui só impede uma
# pilha de chaves diferentes (filtros) ocupando o laço.
_trabalhos_notas = e7_trabalhos.Trabalhos(_loop, limite=4, prazo=600)
_trabalhos_jogador = e7_trabalhos.Trabalhos(_loop, limite=8, prazo=300)


def _quer_esperar() -> bool:
    return request.args.get("esperar") == "1" and bool(session.get("autenticado"))


def _em_segundo_plano(trabalhos, chave, fabrica, espera_bloqueante):
    espera = espera_bloqueante if _quer_esperar() else ESPERA_NA_REQUISICAO
    return trabalhos.pedir(chave, fabrica, espera)


def _processando():
    """Contrato com a página: 202 quer dizer "ainda não, pergunte de novo em
    `tentar_em` segundos". Nunca guardado em cache nenhum."""
    resp = jsonify({"processando": True, "tentar_em": TENTAR_EM})
    resp.status_code = 202
    resp.headers["Cache-Control"] = "no-store"
    resp.headers["Retry-After"] = str(TENTAR_EM)
    return resp


async def _get_session():
    global _session
    if _session is None:
        _session = aiohttp.ClientSession()
    return _session


indice = e7_index.HeroIndex()


# Quando o herodata em disco foi lido para dentro do índice. O catálogo do
# fribbels tem TTL de 24 h e se renova sozinho no disco, mas o índice era
# montado uma vez na subida do painel e ficava lá: herói novo só aparecia
# depois de reiniciar o processo, o que na prática só acontece quando a
# máquina reinicia. Agora o índice se refaz quando o arquivo muda.
_indice_carimbo = 0.0
_compendio_carimbo = 0.0
_indice_conferido = 0.0
INTERVALO_CONFERE_INDICE = 300     # segundos entre uma olhada e outra no mtime


def _mtime_compendio() -> float:
    """Soma dos mtimes das fontes que somam heróis ao índice: o compêndio
    (herói recém-lançado), o espelho de lançamentos (herói anunciado) e a
    ficha oficial (herói que nenhuma das duas traz)."""
    total = 0.0
    for arq in (e7_codex.ARQ_HEROIS, e7_codex.ARQ_LANCAMENTOS, e7_codex.ARQ_TIMELINE_OFICIAL):
        try:
            total += arq.stat().st_mtime
        except OSError:
            pass
    return total

_api_herois_cache = None          # ((chave do catálogo, balde dos selos), overrides_mtime, json_bytes)
_impressao_assets_cache = (None, None)   # (carimbo da listagem de assets, impressão)


def _impressao_dados_herois():
    """O que, além do índice, muda o resultado de /api/herois e do catálogo
    de códigos: quais artes/rostos locais existem em cache/assets (a listagem
    é relida a cada 60 s; enquanto ela não muda a impressão sai do cache) e o
    mtime do arquivo de nomes em pt. Sem isso `arte`, `icone` e `nome_pt`
    ficavam presos na URL remota mesmo depois de o arquivo local aparecer."""
    global _impressao_assets_cache
    conjunto = e7_image._get_asset_cache_set()
    carimbo = e7_image._ASSET_CACHE_SET_TS
    if _impressao_assets_cache[0] != carimbo:
        impressao = hash(frozenset(n for n in conjunto if n.startswith(("arte_", "rosto_"))))
        # rosto regravado no mesmo nome muda o ?v= do link
        impressao = hash((impressao, frozenset(e7_image._ASSET_VERSOES.items())))
        _impressao_assets_cache = (carimbo, impressao)
    return (_impressao_assets_cache[1], e7_codex._mtime(e7_codex.ARQ_NOMES_PT),
            e7_codex._mtime(e7_codex.ARQ_STOVE_PT), e7_codex._mtime(e7_codex.ARQ_AJUSTE_ARTE))


def _chave_catalogo_herois():
    return (_indice_carimbo, _impressao_dados_herois())


# Os selos "novo" e "anunciado" de /api/herois saem do relógio (o banner de
# estreia abre numa hora marcada), e nenhum arquivo muda nessa hora: sem o
# tempo na chave, o JSON guardado seguia com o selo velho até algum dado ser
# regravado. A lista é remontada a cada balde; se nenhum selo virou, o corpo
# sai igual e o ETag (que vem do corpo) continua valendo para o 304.
SELOS_SEGUNDOS = 120


def _balde_dos_selos() -> int:
    return int(time.time() // SELOS_SEGUNDOS)


def _invalidar_cache_herois():
    global _api_herois_cache
    _api_herois_cache = None


_catalogo_codigos_cache = None
_catalogo_codigos_carimbo = 0.0


def _invalidar_catalogo_codigos():
    global _catalogo_codigos_cache, _catalogo_codigos_carimbo
    _catalogo_codigos_cache = None
    _catalogo_codigos_carimbo = 0.0


def preparar():
    async def _prep():
        session = await _get_session()
        return await e7_api.get_hero_catalog(session)

    carimbo = _mtime_herodata()
    _montar_indice(rodar(_prep()), carimbo)
    print(f"📚 Índice pronto: {len(indice.herois)} personagens")


def _completar_com_o_compendio(catalogo: dict) -> dict:
    """Devolve o catálogo acrescido dos heróis que só o compêndio conhece.

    O índice do painel sai do `herodata` do fribbels, que é de terceiro e
    **atrasa**: em 17/09/2026 ele estava parado desde 03/09 e não tinha Haru
    (lançado naquele dia) nem Renoa. O compêndio do CeciliaBot e o catálogo
    oficial da Smilegate tinham os dois no mesmo dia, e sem esta costura o
    herói novo só aparecia na aba quando o fribbels resolvesse publicar — se
    publicasse.

    O que entra é o que o cartão da lista precisa: nome, raridade, classe,
    elemento e o retrato (que o `--imagens` baixa para `cache/assets`). O que
    **não** entra é o bloco numérico de status, que só o `herodata` traz — a
    ficha do herói esconde esse pedaço em vez de mostrar zero, do mesmo jeito
    que já faz com herói sem texto de habilidade.
    """
    ja_tem = {info.get("code") for info in catalogo.values() if info.get("code")}
    juntos = dict(catalogo)

    def somar(codigo, nome, raridade, elemento, classe, signo=""):
        nome = (nome or "").strip()
        if not nome or codigo in ja_tem or nome in juntos:
            return
        ja_tem.add(codigo)
        juntos[nome] = {
            "code": codigo,
            "name": nome,
            "rarity": raridade or 0,
            "attribute": elemento or "",
            "role": classe or "",
            "zodiac": signo or "",
            # Sem link remoto: o retrato é a cópia local, e quem não tiver
            # cópia cai no mesmo lugar de sempre (ícone de reserva na tela).
            "assets": {},
            "skills": [],
        }

    for codigo, ficha in e7_codex.herois().items():
        somar(codigo, ficha.get("name"), ficha.get("rarity"),
              ficha.get("attribute"), ficha.get("role"), ficha.get("zodiac"))

    # Herói anunciado e ainda não jogável costuma não existir em catálogo
    # nenhum — a Mei Lin (c1191) só está no e7codex. Entra pelo selo de
    # anunciada, com arte e nome; o resto da ficha nasce vazio, e é honesto
    # que nasça: o herói ainda não existe no jogo para ter status. Lançado e
    # ainda fora do compêndio também entra (a Moro Coelhinha Detetive, c2187,
    # ficou dias assim): quem tem data no e7codex é herói de verdade.
    for codigo, ficha in e7_codex.lancamentos().items():
        if ficha.get("anunciado") or ficha.get("data"):
            somar(codigo, ficha.get("nome"), ficha.get("raridade"),
                  ficha.get("elemento"), ficha.get("classe"))

    # Herói com ficha manual (data/timeline_official.json) existe mesmo que
    # nenhuma fonte de fora o traga. Em 02/12/2026 a Cecília Coelhinha Maid
    # (c5002), com banner de estreia no ar desde 26/11, sumiu de Personagens:
    # o e7codex tirou o `announced` dela sem pôr `released`, e o compêndio
    # ainda não a tinha. Sem ela no índice o selo Novo não tinha onde aparecer
    # e o dono do Serviço Oculto saía em inglês.
    for ficha in e7_codex.timeline_oficial().get("herois", {}).values():
        dados = ficha.get("ficha") or {}
        if ficha.get("codigo") and dados:
            somar(ficha["codigo"], ficha.get("nome"), ficha.get("raridade") or dados.get("rarity"),
                  dados.get("attribute"), dados.get("role"), dados.get("zodiac"))
    return juntos


def _mtime_herodata() -> float:
    try:
        return e7_api.HERO_CACHE_FILE.stat().st_mtime
    except OSError:
        return 0.0


def _montar_indice(catalogo: dict, carimbo: float = None) -> None:
    """`carimbo` é a data do herodata olhada ANTES de ler o catálogo. Olhada
    depois, um arquivo renovado por trás enquanto o índice se monta ficava com
    a data nova e o conteúdo velho, e o herói novo só entrava na rotina
    seguinte."""
    global _indice_carimbo, _compendio_carimbo
    if carimbo is None:
        carimbo = _mtime_herodata()
    compendio = _mtime_compendio()
    indice.construir(_completar_com_o_compendio(catalogo))
    _por_codigo.cache_clear()
    _invalidar_cache_herois()
    _invalidar_catalogo_codigos()
    _indice_carimbo = carimbo
    _compendio_carimbo = compendio


def _indice_em_dia() -> None:
    """Refaz o índice se o herodata **ou o compêndio** mudou em disco.

    Os dois contam porque o índice é a soma dos dois: herói novo costuma
    chegar primeiro pelo compêndio (que espelha o CeciliaBot 3x/dia) e só
    depois pelo herodata do fribbels. Vigiar só o herodata deixava o herói
    novo esperando um reinício do processo.

    Custa dois `stat()` a cada cinco minutos; a reconstrução em si só roda
    quando algum dos arquivos é outro."""
    global _indice_conferido
    agora = time.time()
    if agora - _indice_conferido < INTERVALO_CONFERE_INDICE:
        return
    _indice_conferido = agora
    try:
        carimbo = e7_api.HERO_CACHE_FILE.stat().st_mtime
    except OSError:
        return
    if carimbo == _indice_carimbo and _mtime_compendio() == _compendio_carimbo:
        return
    dados, _ = e7_api._load_disk_json(e7_api.HERO_CACHE_FILE)
    if not dados:
        return
    antes = len(indice.herois)
    _montar_indice(dados, carimbo)
    print(f"📚 Índice refeito: {antes} → {len(indice.herois)} personagens")


def _tem_surrogate(texto: str) -> bool:
    try:
        texto.encode("utf-8")
    except UnicodeEncodeError:
        return True
    return False


# Teto do corpo de um POST, por rota. O limite global de 16 MB existe por causa
# do extrator; valendo para todas, um `/api/presenca` de 16 MB levava 1,6 s
# para decodificar segurando o GIL, e alguns em sequência congelavam o site.
# Quase toda rota recebe um objeto pequeno; só as que carregam o inventário
# (até 10.000 peças) precisam de megabytes.
CORPO_POST_PADRAO = 64 * 1024
CORPO_POST_POR_ROTA = {
    "api_inventario_sync": 8 * 1024 * 1024,
    "api_otimizador_buscar": 8 * 1024 * 1024,
    "api_salvar": 512 * 1024,
    "api_preview": 512 * 1024,
}


@app.before_request
def _antes_de_responder():
    if request.blueprint == "extractor_api":
        # This bounded binary API authenticates before reading the body and
        # does not need public catalogs refreshed on every capture probe.
        return
    if request.path.startswith("/api/"):
        if request.method == "POST" and request.endpoint != "api_logout":
            # Vale para a leitura do corpo logo abaixo: o werkzeug recusa com
            # 413 antes de ler, pelo Content-Length, e corta o que vier sem ele.
            teto = CORPO_POST_POR_ROTA.get(request.endpoint, CORPO_POST_PADRAO)
            geral = app.config.get("MAX_CONTENT_LENGTH")
            request.max_content_length = min(teto, geral) if geral else teto
            try:
                dados = request.get_json(silent=True)
            except RecursionError:
                # `silent=True` só engole ValueError: `[` x 100000 estoura a
                # pilha do decodificador e virava 500 em HTML.
                raise BadRequest("JSON aninhado demais") from None
            if not isinstance(dados, dict):
                raise BadRequest("envie um objeto JSON válido")
            # Surrogate solto ("\ud800" escapado no JSON) decodifica, mas
            # quebra na hora de gravar/codificar em UTF-8 — 500 longe daqui.
            # O login compara com surrogatepass e responde 401 por conta própria.
            checar_surrogate = request.endpoint != "api_login"
            pendentes = [(dados, 0)]
            while pendentes:
                valor, nivel = pendentes.pop()
                if nivel > 32:
                    raise BadRequest("JSON aninhado demais")
                if isinstance(valor, float) and not math.isfinite(valor):
                    raise BadRequest("valores numéricos devem ser finitos")
                if checar_surrogate and isinstance(valor, str) and _tem_surrogate(valor):
                    raise BadRequest("texto com caractere inválido (surrogate solto)")
                if isinstance(valor, dict):
                    if checar_surrogate and any(_tem_surrogate(k) for k in valor):
                        raise BadRequest("texto com caractere inválido (surrogate solto)")
                    pendentes.extend((v, nivel + 1) for v in valor.values())
                elif isinstance(valor, list):
                    pendentes.extend((v, nivel + 1) for v in valor)
        _indice_em_dia()


def _revalidavel(resp, borda=0):
    """Catálogo ou página que muda raro: troca `no-store` por revalidação.

    Sem isto o navegador rebaixa o conteúdo inteiro toda visita. Com ETag
    calculado do corpo, a segunda visita manda um `If-None-Match` e recebe um
    304 de algumas centenas de bytes. Continua sempre correto: se o corpo
    mudou, o ETag muda e a resposta vem inteira.

    `borda` (segundos) libera a Cloudflare para guardar a resposta — ver
    `_na_borda`. O navegador continua revalidando sempre (max-age=0).
    """
    resp.headers["Cache-Control"] = "private, max-age=0, must-revalidate"
    if borda:
        _na_borda(resp, borda)
    resp.add_etag()
    return resp.make_conditional(request)


# ---------------- cache na borda (Cloudflare) ----------------
# A origem diz, rota a rota, o que um cache compartilhado na borda pode
# guardar e por quanto tempo (`s-maxage`). No pico do patch 8.7 (29/10/2026,
# ~15× o tráfego) o mesmo /api/herois de 65 KB saía da origem para cada
# visitante; guardado por um minuto na borda, sai uma vez por minuto por
# datacenter.
#
# A Cloudflare IGNORA o Vary (só respeita Accept-Encoding): a chave do cache é
# a URL e nada mais. Por isso só entra rota cuja resposta é a mesma para todo
# visitante — idioma por query string pode (a query faz parte da chave);
# sessão, cookie, Accept-Language, User-Agent ou IP não podem. E só a resposta
# 200 de sucesso: erro, 202, resposta degradada por falha de rede ficam fora.
#
# Quanto cada rota pode ficar na borda. O teto de cada número é "quanto tempo
# alguém pode ver o dado velho sem que isso atrapalhe":
# - lista de heróis e ficha do herói levam a edição manual do admin (o
#   `editado`, o `edicao`/`efetivo`): um minuto até a edição aparecer para
#   todo mundo é aceitável, mais que isso confunde quem acabou de salvar;
BORDA_HEROIS = 60
BORDA_HEROI = 60
# - atributos base só mudam quando o herodata do fribbels muda (1x/dia);
BORDA_BASE = 600
# - catálogos de artefato, compêndio, linha do tempo, sets e ícones mudam com
#   a rotina de espelho (3x/dia) ou com deploy; builds se renovam 1x/dia por
#   herói, e o acervo do Explorador é regerado pela rotina, não por visita;
BORDA_CATALOGO = 300
BORDA_BUILDS = 300
BORDA_EXPLORADOR = 300
# - post de nota, uma vez traduzido, não muda; a lista ganha nota nova duas
#   vezes por dia e já é servida de um cache de 15 min no e7_patch_notes;
BORDA_NOTA = 300
BORDA_LISTA_NOTAS = 120
# - GvG muda com cada relato de batalha da comunidade: curto, para quem
#   acabou de relatar ver o número andar logo;
BORDA_GVG = 30
# - live: só o "offline" vai para a borda (ver `api_live`).
BORDA_LIVE = 30


def _na_borda(resp, segundos: int):
    """Marca uma resposta 200 de rota pública como guardável na borda.

    `max-age=0` mantém o navegador revalidando como antes; só o cache
    compartilhado (`s-maxage`) segura a cópia. Qualquer outro status sai sem
    tocar no que a rota já pôs."""
    if segundos and resp.status_code == 200:
        resp.headers["Cache-Control"] = f"public, max-age=0, s-maxage={int(segundos)}, must-revalidate"
    return resp


def _conferir_borda(resp):
    """Última trava antes de a resposta sair, para as regras do `_na_borda`
    não dependerem de cada rota lembrar delas.

    Quem traz o cookie de sessão (o admin logado, ou quem já usou o
    otimizador) recebe a resposta com `Set-Cookie`: a sessão permanente do
    Flask é renovada a cada pedido, e o cookie é gravado DEPOIS dos
    after_request, então não dá para vê-lo aqui. Uma resposta pública com o
    cookie de alguém dentro, guardada na borda, entregaria a sessão do admin
    ao visitante seguinte. Para essas, e para qualquer status que não seja
    200/304, o `s-maxage` sai."""
    controle = resp.headers.get("Cache-Control", "")
    if "s-maxage" not in controle:
        return
    if resp.status_code not in (200, 304) or request.cookies.get(app.config.get("SESSION_COOKIE_NAME", "session")):
        resp.headers["Cache-Control"] = "private, max-age=0, must-revalidate"


def _url_de_dado(nome):
    """JSON de /static com `?v=` da data do arquivo.

    Sem versão, os manifestos (Samuh, animações, mídias) saíam com max-age=0 e
    voltavam ao servidor a cada abertura de aba (um 304, mas um pedido a mais
    na fila do servidor). Com `?v=` valem 30 dias no navegador e nos caches
    compartilhados; a rotina que regrava o arquivo muda a data, e a página — que
    sempre revalida — já sai com o endereço novo."""
    try:
        return f"/static/{nome}?v={(STATIC_DIR / nome).stat().st_mtime_ns // 1_000_000}"
    except OSError:
        return f"/static/{nome}"


# ---------------- páginas ----------------
# Endereço de cada aba (/personagens, /personagem/Belian). É a mesma página:
# quem escolhe a aba é o public.js, lendo o caminho. Só os nomes abaixo entram;
# qualquer outro caminho segue dando 404.
ABAS_DO_SITE = frozenset({
    "jogador", "notas", "personagens", "explorador", "artefatos", "tiermaker",
    "ferramentas", "otimizador", "gvg", "garo", "timeline", "pve-cacadas",
    "pve-abismo", "pve-abismo-desafio", "pve-expedicoes", "pve-rift", "sobre",
    "samuh", "inicio",
})
# abas com um item depois da barra: /personagem/<nome>, /jogador/<servidor>/<nome>
ABAS_COM_ITEM = frozenset({"personagem", "explorador", "artefato", "jogador", "samuh"})


class _RotaDeAba(BaseConverter):
    """Casa só caminho de aba. Um `<path:...>` genérico também pegaria
    /api/gvg/xyz e trocaria o 404 de quem chama com POST por 405."""
    part_isolating = False
    regex = ("(?:" + "|".join(map(re.escape, sorted(ABAS_DO_SITE))) + ")"
             + "|(?:" + "|".join(map(re.escape, sorted(ABAS_COM_ITEM))) + ")/.+"
             + r"|nota-\d{1,9}")


app.url_map.converters["aba"] = _RotaDeAba


@app.get("/<aba:rota>")
def pagina_de_aba(rota):
    return pagina()


_VERSAO = {"chave": "", "valor": None}
_MESES_EN = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
# 1.0.1 (ou 1.1); o scripts/publicar.py recusa publicar o que não casar com isto
_VERSAO_VALIDA = re.compile(r"\d{1,4}\.\d{1,4}(?:\.\d{1,4})?")


def _texto_de_versao(bruto: bytes) -> str:
    """Conteúdo do arquivo VERSION, aceitando o que o Windows grava sem pedir:
    BOM do UTF-8 (`Set-Content`/`Out-File -Encoding utf8`) ou UTF-16 (`>` e
    `Out-File` sem `-Encoding`, no PowerShell 5.1). Sem isso o número sumia da
    aba Sobre em silêncio.
    O `scripts/publicar.py` tem a mesma leitura e recusa número inválido."""
    if bruto[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return bruto.decode("utf-16").strip()
    return bruto.decode("utf-8-sig").strip()


def _versao_do_site(marca=None, arquivo_versao=None):
    """Versão mostrada na aba Sobre: número, data da publicação e commit no ar.

    O número (1.0.0, 1.0.1, 1.1.0...) vem do arquivo VERSION do repositório:
    correção sobe o último dígito, novidade sobe o do meio. A data e o commit
    vêm do `.publicado` que o `scripts/publicar.py` grava no servidor (lá não
    há git). Os dois são relidos só quando mudam: publicar só estáticos não
    reinicia o painel. Sem o `.publicado` (PC de desenvolvimento) ou com ele
    ilegível, a página diz "versão de desenvolvimento"."""
    raiz = Path(__file__).parent
    marca = Path(marca) if marca else raiz / ".publicado"
    arquivo_versao = Path(arquivo_versao) if arquivo_versao else raiz / "VERSION"
    partes = []
    for arq in (marca, arquivo_versao):
        try:
            estado = arq.stat()
            partes.append(f"{arq}:{estado.st_mtime_ns}:{estado.st_size}")
        except OSError:
            partes.append(f"{arq}:-")
    chave = "|".join(partes)
    if _VERSAO["chave"] == chave and _VERSAO["valor"] is not None:
        return _VERSAO["valor"]
    commit = quando = numero = ""
    try:
        dados = json.loads(marca.read_text(encoding="utf-8"))
        if isinstance(dados, dict):
            commit, quando = str(dados.get("commit") or ""), str(dados.get("quando") or "")
    except (OSError, ValueError):
        pass
    try:
        numero = _texto_de_versao(arquivo_versao.read_bytes())
    except (OSError, ValueError):
        pass
    if not _VERSAO_VALIDA.fullmatch(numero):
        numero = ""
    if not re.fullmatch(r"[0-9a-f]{7,40}", commit):
        commit = ""
    # DD/MM/AAAA em português e "Dec 7, 2026" em inglês: a data sozinha, em
    # DD/MM, seria lida como mês/dia por quem lê em inglês (07/12 = 12 de julho)
    data = data_en = data_iso = ""
    try:
        dia = datetime.date.fromisoformat(quando[:10]) if commit else None
    except ValueError:
        dia = None
    if dia:
        data_iso = dia.isoformat()
        data = f"{dia.day:02d}/{dia.month:02d}/{dia.year}"
        data_en = f"{_MESES_EN[dia.month - 1]} {dia.day}, {dia.year}"
    valor = {"numero": numero, "data": data, "data_en": data_en, "data_iso": data_iso, "commit": commit[:7],
             "url": f"{REPO_URL}/commit/{commit}" if REPO_URL and commit else ""}
    _VERSAO.update(chave=chave, valor=valor)
    return valor


@app.get("/")
def pagina():
    # conta só a abertura da página, não cada chamada de API — senão um visitante
    # que fica clicando viraria "movimento" inflado
    e7_visits.registrar(_chave_cliente(), request.headers.get("User-Agent", ""))
    return _revalidavel(make_response(render_template("public_page.html", builds_owner="Samuh",
        builds_snapshot_url=_url_de_dado("samuh-builds.json"),
        versao=_versao_do_site(), repo_url=REPO_URL,
        conjuntos_pt=e7_localization.sets_pt(),
        dados_url={"midias": _url_de_dado("builds-media.json"),
                   "animacoes": _url_de_dado("animations.json")})))


@app.get("/admin")
def pagina_admin():
    # A própria página decide o que mostrar (login ou dashboard) chamando
    # /api/auth ao carregar; a proteção de verdade é no backend, em cada rota
    # de escrita/telemetria (@_requer_login).
    # O site não tem mais botão "Entrar": o dono entra pelo endereço direto, e
    # o cabeçalho tira a página dos buscadores (o <meta> da página diz o mesmo).
    resp = send_from_directory("templates", "admin_page.html")
    resp.headers["X-Robots-Tag"] = "noindex, nofollow"
    return resp


STATIC_DIR = Path(__file__).parent / "static"

# Listagem de cada pasta servida, renovada quando o mtime da pasta muda.
_LISTAGENS = {}
_LISTAGENS_TETO = 256


def _nome_exato(base, nome: str) -> bool:
    """O caminho pedido é exatamente o nome de um arquivo em disco?

    O Windows aceita apelidos do mesmo arquivo: `public.js.`, `public.js ` e
    `public.js::$DATA` abrem o `public.js`, e `PUBLIC.JS` também. Servidos com
    200, o apelido em maiúsculas escapava da regra de cache curto (o sufixo
    `.JS` não bate com `.js`) e cada apelido virava chave nova no cache de
    gzip. Aqui só passa nome sem `:`, sem ponto/espaço no fim e com o caso
    igual ao da listagem real da pasta."""
    pasta = str(base)
    for parte in nome.split("/"):
        if (not parte or parte in (".", "..") or ":" in parte or "\\" in parte
                or parte[-1] in ". "):
            return False
        try:
            carimbo = os.stat(pasta).st_mtime_ns
        except OSError:
            return False
        guardado = _LISTAGENS.get(pasta)
        if guardado is None or guardado[0] != carimbo:
            try:
                nomes = frozenset(os.listdir(pasta))
            except OSError:
                return False
            if len(_LISTAGENS) >= _LISTAGENS_TETO:
                _LISTAGENS.clear()
            guardado = _LISTAGENS[pasta] = (carimbo, nomes)
        if parte not in guardado[1]:
            return False
        pasta = os.path.join(pasta, parte)
    return True


def _exigir_nome_exato(base, nome: str) -> None:
    if not _nome_exato(base, nome):
        abort(404)


@app.get("/favicon.ico")
def api_favicon():
    return send_from_directory(str(STATIC_DIR), "favicon.ico", mimetype="image/x-icon", max_age=2592000)


@app.get("/static/<path:nome>")
def api_static(nome):
    # arte fixa do painel (logo do campeonato, por exemplo) — nada gerado nem
    # baixado em tempo de execução, só arquivo versionado junto do projeto.
    # Sem max_age o Flask manda "Cache-Control: no-cache", que revalida com o
    # servidor a cada visita mesmo o arquivo nunca mudando; 30 dias evita essa
    # ida e volta sem prender pra sempre um logo que um dia troque.
    # Manifestos JSON também mudam ao importar novas mídias/rigs. Guardá-los por
    # 30 dias fazia visitantes antigos continuarem com ilustrações ausentes.
    _exigir_nome_exato(STATIC_DIR, nome)
    if nome.startswith("jogo/spine/"):
        # Rig local sai só pelo /assets/spine, que entrega o .json.gz com o
        # Content-Encoding certo para quem aceita e descomprime para quem não.
        # Por aqui o .gz sairia com gzip para qualquer um, por 30 dias.
        abort(404)
    max_age = 2592000 if request.args.get("v") or Path(nome).suffix not in (".js", ".css", ".json") else 0
    resp = send_from_directory(str(STATIC_DIR), nome, max_age=max_age)
    # O corpo é um arquivo em disco: o gzip dele pode ser guardado por
    # (caminho, data, tamanho) em vez de recomprimido a cada visitante novo.
    # `Last-Modified` já vem do próprio arquivo servido, então não custa stat.
    marca = resp.headers.get("Last-Modified")
    if marca:
        resp.headers["X-Arquivo-Estatico"] = marca
    return resp


@app.get("/assets/icons/<path:nome>")
def api_asset_icon(nome):
    # cache/assets/ só tem arte de jogo (herói/artefato/set/stat) baixada por
    # e7_image.py e warm_cache.py — nada sensível, serve local pra não ficar
    # refazendo download de CDN de terceiro a cada visita. Mesmo motivo do
    # max_age acima: a arte de um herói não muda, então 30 dias de cache no
    # navegador poupa a revalidação em toda visita repetida.
    _exigir_nome_exato(e7_image.ASSET_CACHE_DIR, nome)
    return send_from_directory(str(e7_image.ASSET_CACHE_DIR), nome, max_age=2592000)


SPINE_DIR = e7_image.ASSET_CACHE_DIR / "spine"
# Rigs de heroi recem-lancado que o e7codex ainda nao tem inteiro. A pasta
# mora so no servidor, fora do espelho em cache/. Ver
# scripts/download_animations.rigs_do_jogo.
SPINE_JOGO_DIR = STATIC_DIR / "jogo" / "spine"


@app.get("/assets/spine/<path:nome>")
def api_asset_spine(nome):
    # Rig de animacao espelhado por download_animations.py. Mesma natureza do
    # /assets/icons acima: arte de jogo, nada gerado em tempo de execucao.
    #
    # O esqueleto fica em disco como .json.gz (1,7 MB viram ~170 KB) e e pedido
    # pela pagina como .json -- entregar o proprio arquivo comprimido poupa
    # recomprimir 1,7 MB a cada abertura de personagem, e o navegador desfaz o
    # gzip antes do runtime ver. Quem nao anuncia gzip recebe descomprimido.
    alvo = nome + ".gz" if nome.endswith(".json") else nome
    if _nome_exato(SPINE_DIR, alvo):
        pasta = SPINE_DIR
    elif _nome_exato(SPINE_JOGO_DIR, alvo):
        pasta = SPINE_JOGO_DIR
    else:
        abort(404)
    if nome.endswith(".json"):
        if request.accept_encodings["gzip"] > 0:
            resp = send_from_directory(str(pasta), alvo, max_age=2592000)
            resp.headers["Content-Encoding"] = "gzip"
            resp.mimetype = "application/json"
            return resp
        caminho = safe_join(str(pasta), alvo)
        if not caminho or not Path(caminho).is_file():
            abort(404)
        resp = make_response(gzip.decompress(Path(caminho).read_bytes()))
        resp.mimetype = "application/json"
        resp.cache_control.max_age = 2592000
        return resp
    return send_from_directory(str(pasta), nome, max_age=2592000)


@app.get("/fonts/<path:nome>")
def api_fonte(nome):
    # Fontes hospedadas aqui em vez de puxar do Google: assim o CSP não precisa
    # abrir style-src/font-src pra terceiro, e o IP de quem visita pelo túnel
    # não vaza pro Google a cada carregamento.
    pasta = Path(__file__).parent / "fonts"
    _exigir_nome_exato(pasta, nome)
    return send_from_directory(str(pasta), nome, max_age=31536000)


DIA_MS = 86400000


def _data_ms(data):
    """Início (UTC) de uma data `AAAA-MM-DD`, em ms; None sem data."""
    try:
        dia = datetime.datetime.strptime(str(data), "%Y-%m-%d").replace(tzinfo=datetime.timezone.utc)
    except (TypeError, ValueError):
        return None
    return int(dia.timestamp() * 1000)


def _selos_de_lancamento(fichas: dict, oficial: dict, chave: str) -> tuple:
    """(códigos do lançamento mais recente, códigos anunciados).

    **O selo Novo fica no último lançamento até sair o próximo**, com ou sem
    banner no ar (regra do Taka, 02/12/2026). Antes ele dependia do banner de
    estreia estar aberto: quando o banner fechava, o selo voltava para o
    último herói que o e7codex datou, que podia ser de dois meses atrás (com o
    banner da Cecília Coelhinha no ar, o "mais recente" do e7codex ainda era a
    Mei Lin, de 08/10).

    A data de lançamento de cada código é a mais antiga que se conhece: a do
    e7codex (`fichas`, código -> {data, anunciado}) ou o início do banner de
    estreia na ficha oficial (`oficial`, data/timeline_official.json; `chave`
    é "herois" ou "artefatos"). Leva o selo quem saiu no dia do lançamento
    mais recente, com um dia de folga porque o e7codex data à meia-noite UTC
    e o banner abre horas depois, e o mesmo lançamento não pode virar dois.

    **Anunciado vem do campo `announced`** do e7codex ou de banner de estreia
    ainda por vir, e sai quando o banner abre. Não dá para deduzir de "está
    sem data": o `Support Model Brinus` também não tem data e não é
    lançamento nenhum, é unidade antiga que nunca saiu.
    """
    agora = time.time() * 1000
    lancado = {}
    for codigo, ficha in fichas.items():
        ms = _data_ms(ficha.get("data"))
        if ms is not None:
            lancado[codigo] = ms
    por_id = oficial.get(chave, {})
    por_vir, estreou = set(), {}
    for evento in oficial.get("itens", []):
        for item in evento.get(chave, []):
            codigo = por_id.get(item.get("id"), {}).get("codigo")
            if not codigo or not item.get("novo"):
                continue
            if evento["inicio"] > agora:
                por_vir.add(codigo)
            else:
                estreou[codigo] = min(estreou.get(codigo, evento["inicio"]), evento["inicio"])
    # ficha manual marcada como anunciada: herói revelado pela Smilegate
    # (Ravi e Sigret novas, reveladas no E7WC 2026)
    manuais = {f.get("codigo") for f in por_id.values()
               if isinstance(f, dict) and f.get("anunciado") and f.get("codigo")}
    anunciados = ({c for c, f in fichas.items() if f.get("anunciado")} | por_vir | manuais) - set(estreou)
    for codigo, inicio in estreou.items():
        lancado[codigo] = min(lancado.get(codigo, inicio), inicio)
    candidatos = {c: ms for c, ms in lancado.items() if c not in anunciados and ms <= agora}
    if not candidatos:
        return set(), anunciados
    topo = max(candidatos.values())
    return {c for c, ms in candidatos.items() if ms >= topo - DIA_MS}, anunciados


def _estado_de_lancamento() -> tuple:
    """Selo Novo e Anunciado dos heróis (regra em `_selos_de_lancamento`).

    A regra antiga era "os dois últimos do catálogo do fribbels": dependia da
    ordem de inserção de um arquivo de terceiro e, com esse arquivo parado
    (03/09 a 17/09/2026), o selo ficou preso em herói de três semanas antes
    enquanto a Haru saía sem selo nenhum.
    """
    return _selos_de_lancamento(e7_codex.lancamentos(), e7_codex.timeline_oficial(), "herois")


def _codigos_nao_anunciados() -> set:
    """Heróis da ficha manual que ainda não têm anúncio nenhum.

    Vêm da ficha manual (data/timeline_official.json, `nao_anunciado`): sem
    nome, elemento, classe nem habilidade. O nome deles no site é provisório,
    e o selo diz isso.
    """
    return {str(f.get("codigo")) for f in e7_codex.timeline_oficial().get("herois", {}).values()
            if isinstance(f, dict) and f.get("nao_anunciado") and f.get("codigo")}


def _estado_de_artefato() -> tuple:
    """Selo Novo e Anunciado dos artefatos, pela mesma regra dos heróis.

    Banner oficial vale como o dos heróis: com o banner ainda por vir o
    artefato é anunciado, e sem ele o artefato que o e7codex ainda não trouxe
    ficava sem selo nenhum.
    """
    return _selos_de_lancamento(e7_codex.artefatos_do_codex(), e7_codex.timeline_oficial(), "artefatos")


# ---------------- API ----------------
@app.get("/api/herois")
def api_herois():
    global _api_herois_cache
    try:
        ov_mtime = e7_overrides.OVERRIDES_PATH.stat().st_mtime
    except OSError:
        ov_mtime = 0.0

    chave_catalogo = (_chave_catalogo_herois(), _balde_dos_selos())
    if _api_herois_cache and _api_herois_cache[0] == chave_catalogo and _api_herois_cache[1] == ov_mtime:
        resp = make_response(_api_herois_cache[2])
        resp.mimetype = "application/json"
        return _revalidavel(resp, borda=BORDA_HEROIS)

    editados = set(e7_overrides.carregar())

    def arte_do_catalogo(info):
        """Arte larga do cartão: a cópia local aparada e comprimida, quando
        existe."""
        remoto = (info.get("assets") or {}).get("thumbnail", "")
        code = info.get("code")
        if not code:
            return remoto
        local = e7_image.local_icon_url(f"arte_{code}.webp")
        if not local:
            return remoto
        # /assets/icons guarda 30 dias no navegador: a arte regravada (aparada
        # pelo warm_cache) precisa de outro endereço para chegar a quem já viu.
        try:
            versao = int((e7_image.ASSET_CACHE_DIR / f"arte_{code}.webp").stat().st_mtime)
        except OSError:
            return local
        return f"{local}?v={versao}"

    def icone_do_catalogo(info):
        """Ícone pequeno do cartão: cópia local, quando existe."""
        remoto = (info.get("assets") or {}).get("icon", "")
        code = info.get("code")
        if not code:
            return remoto
        return e7_image.local_icon_url(f"rosto_{code}.webp") or remoto

    pt_herois = e7_codex.nomes_pt().get("herois", {})
    novos, anunciados = _estado_de_lancamento()
    nao_anunciados = _codigos_nao_anunciados()
    dados = [
        {
            "nome": nome,
            # O codigo (c1126) e o que liga o heroi ao rig de animacao e ao
            # snapshot de builds, ambos indexados por codigo e nao por nome.
            "codigo": (indice.herois.get(nome) or {}).get("code", ""),
            "nome_pt": pt_herois.get((indice.herois.get(nome) or {}).get("code"), ""),
            "emoji": indice.elemento(nome)[0],
            "elemento": indice.herois.get(nome, {}).get("attribute", ""),
            "icone": icone_do_catalogo(indice.herois.get(nome, {})),
            "arte": arte_do_catalogo(indice.herois.get(nome, {})),
            "raridade": indice.herois.get(nome, {}).get("rarity", 0),
            "classe": indice.herois.get(nome, {}).get("role", ""),
            "apelidos": " ".join(_ALIASES_POR_HEROI.get(nome, [])),
            "editado": nome in editados,
            "novo": (indice.herois.get(nome) or {}).get("code", "") in novos,
            # anunciado mas ainda não lançado: entra na lista com arte e nome,
            # sem prometer status de quem ainda não existe no jogo
            "anunciado": (indice.herois.get(nome) or {}).get("code", "") in anunciados,
            # ainda sem anúncio nenhum: nome provisório, só retrato e
            # animação
            "nao_anunciado": (indice.herois.get(nome) or {}).get("code", "") in nao_anunciados,
        }
        for nome in sorted(indice.herois)
    ]
    # arte cujo rosto não cai no meio da caixa como nos outros cartões: o
    # navegador a desloca, mas só se a arte ainda tiver a largura anotada
    ajustes = e7_codex.ajustes_de_arte()
    for item in dados:
        ajuste = ajustes.get(item["codigo"])
        if ajuste and item["arte"]:
            item["arte_ajuste"] = {"largura": ajuste.get("largura"),
                                   "deslocamento": ajuste.get("deslocamento")}
    corpo_json = json.dumps(dados, ensure_ascii=False)
    _api_herois_cache = (chave_catalogo, ov_mtime, corpo_json)
    resp = make_response(corpo_json)
    resp.mimetype = "application/json"
    return _revalidavel(resp, borda=BORDA_HEROIS)


_api_base_cache = None


@app.get("/api/herois/em-alta")
def api_herois_em_alta():
    """Faixa "Em alta esta semana" da lista de Personagens: até 6 nomes em
    inglês, do mais procurado para o menos (ver `e7_visits.em_alta`). Só
    nomes, sem número: a contagem completa fica atrás do login, no painel.

    Herói que saiu do índice (renomeado) cai fora. Vale 5 min na borda: o
    ranking da semana não muda de um minuto para o outro, e cada abertura da
    lista pede isto."""
    nomes = [n for n in e7_visits.em_alta() if n in indice.herois]
    return _revalidavel(jsonify({"herois": nomes}), borda=BORDA_CATALOGO)


@app.get("/api/herois/base")
def api_herois_base():
    """Atributos de nivel 60 totalmente desperto, por codigo de heroi.

    Sao a linha de base contra a qual a aba de builds mostra o ganho de cada
    equipamento (o "+648 de Ataque" que o jogo pinta de laranja). Fica fora de
    /api/herois de proposito: sao 8 numeros por heroi que so a aba de builds
    usa, e aquele catalogo desce em toda visita da pagina.
    """
    global _api_base_cache
    if _api_base_cache and _api_base_cache[0] == _indice_carimbo:
        resp = make_response(_api_base_cache[1])
        resp.mimetype = "application/json"
        return _revalidavel(resp, borda=BORDA_BASE)

    campos = ("atk", "hp", "def", "spd", "chc", "chd", "eff", "efr", "dac")
    bases = {}
    for nome in e7_optimizer.get_herodata():
        base = e7_optimizer.get_hero_base_stats(nome)
        if base and base.get("code"):
            bases[base["code"]] = {c: base[c] for c in campos}
            if base["zodiac"]:
                bases[base["code"]]["zodiaco"] = base["zodiac"]
    corpo_json = json.dumps(bases, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    _api_base_cache = (_indice_carimbo, corpo_json)
    resp = make_response(corpo_json)
    resp.mimetype = "application/json"
    return _revalidavel(resp, borda=BORDA_BASE)


@app.get("/api/artefatos")
def api_artefatos():
    """Lista rasa de nome + código, do jeito que o select do painel de admin
    espera. Quem quer a carta inteira usa /api/codex/artefatos."""
    async def _buscar():
        return await e7_api.get_artifact_catalog(await _get_session())

    catalogo = rodar(_buscar())
    itens = [
        {
            "name": nome,
            "code": info["code"],
            "icon": e7_api.ARTIFACT_ICON_TEMPLATE.format(code=info["code"]),
        }
        for nome, info in catalogo.items()
    ]
    itens.sort(key=lambda x: x["name"])
    return _na_borda(jsonify(itens), BORDA_CATALOGO)


# Abaixo disto não entra na aba: são os artefatos de início de jogo.
RARIDADE_MINIMA_ARTEFATO = 3


@app.get("/api/codex/artefatos")
def api_codex_artefatos():
    """Catálogo de artefatos para a aba: a carta inteira, não só o ícone.

    Junta as duas metades que o painel já tem em disco — os números vêm do
    catálogo do `e7_api`, o texto e a arte da carta vêm do espelho do
    `e7_codex`. Artefato que ainda não entrou no compêndio (lançamento
    recente) entra pela ficha do e7codex quando a carta dele já está em disco,
    marcado "sem texto"; sem carta fica de fora até haver o que mostrar.
    """
    async def _buscar():
        return await e7_api.get_artifact_catalog(await _get_session())

    catalogo = rodar(_buscar())
    compendio = e7_codex.artefatos()
    pt = e7_codex.nomes_pt().get("artefatos", {})
    en = e7_codex.nomes_en_artefatos()

    # O catálogo do fribbels atrasa igual ao de heróis: em 17/09/2026 tinha
    # 279 artefatos contra 290 da Smilegate, sem os dois que saíram com a Haru
    # e a Renoa. Quem está no compêndio e não nele entra assim mesmo — é a
    # mesma costura do índice de heróis. Em cópia: o `get_artifact_catalog`
    # devolve o dicionário em cache, compartilhado entre requisições.
    catalogo = dict(catalogo)
    ja_tem = {i.get("code") for i in catalogo.values() if i.get("code")}
    for codigo, ficha in compendio.items():
        nome_en = en.get(codigo) or ficha.get("name") or ""
        if codigo in ja_tem or not nome_en or nome_en in catalogo:
            continue
        catalogo[nome_en] = {"code": codigo, "rarity": ficha.get("rarity") or 0,
                             "role": ficha.get("role") or ""}
    # Idem para o que só o e7codex tem: lançamento que nem o compêndio
    # escreveu ainda. Quem decide se tem cartão é o `_artefato_so_no_codex`.
    for codigo, ficha in e7_codex.artefatos_do_codex().items():
        nome_en = en.get(codigo) or ficha.get("nome") or ""
        if codigo in ja_tem or codigo in compendio or not nome_en or nome_en in catalogo:
            continue
        catalogo[nome_en] = {"code": codigo, "rarity": ficha.get("raridade") or 0,
                             "role": ficha.get("classe") or ""}
    # E o que só os dados oficiais têm (lançamento e anúncio que nenhuma
    # fonte de fora escreveu ainda).
    codigos_no_catalogo = {i.get("code") for i in catalogo.values()}
    for ficha in e7_codex.timeline_oficial().get("artefatos", {}).values():
        codigo = ficha.get("codigo")
        nome_en = en.get(codigo) or ficha.get("nome") or ""
        if not codigo or codigo in codigos_no_catalogo or not nome_en or nome_en in catalogo:
            continue
        catalogo[nome_en] = {"code": codigo, "rarity": ficha.get("raridade") or 0,
                             "role": ficha.get("classe") or ""}

    artefatos_novos, artefatos_anunciados = _estado_de_artefato()
    # o aquecimento já tentou baixar e não achou: não adianta a página tentar
    mudos = e7_codex.sem_imagem()

    # Chaveado por CÓDIGO, não por nome. O catálogo do fribbels é indexado por
    # nome e guarda grafia antiga junto com a nova apontando para o mesmo item
    # ("Fullmetal's Automail" e "Fullmetals Automail" são os dois o efw28;
    # "Succubus Mirror" é o nome velho do ef427). Iterar por nome punha o mesmo
    # artefato duas vezes na grade. O nome que vale é o do catálogo oficial da
    # Smilegate; o do fribbels só entra quando o oficial não tem o código.
    itens = {}
    for nome, info in catalogo.items():
        codigo = info.get("code")
        if not codigo or codigo in itens:
            continue
        cod = compendio.get(codigo) or _artefato_so_no_codex(codigo) or _artefato_so_no_oficial(codigo)
        if not cod:
            # Lançamento recente que nem o compêndio nem o e7codex trazem com
            # carta: mostrar isso na grade é só um cartão quebrado. Reaparece
            # sozinho quando uma das duas fontes tiver a carta (a rotina roda
            # 3x/dia); não precisa mexer aqui de novo quando isso acontecer.
            continue
        raridade = cod.get("rarity") or info.get("rarity") or 0
        # 1★ e 2★ ficam de fora: são os doze artefatos iniciais, que ninguém
        # equipa depois das primeiras horas de jogo. São também os únicos sem
        # arte de carta espelhada aqui — apareciam como um ícone quadrado no
        # meio da grade, e o ícone vinha da Smilegate, não do nosso cache.
        if raridade < RARIDADE_MINIMA_ARTEFATO:
            continue
        principal, espelho = ("", "") if codigo in mudos             else e7_image.artifact_icon_urls(codigo)
        arte = e7_codex.arte_por_codigo(codigo, cod.get("id") or "")
        itens[codigo] = {
            "codigo": codigo,
            "nome": en.get(codigo) or cod.get("name") or nome,
            "nome_pt": pt.get(codigo, ""),
            "raridade": raridade,
            "classe": cod.get("role") or info.get("role") or "",
            "arte": arte,
            # carta de 190 px: a grade a desenha com ~180 px e a de 378 px só
            # serve à tela de densidade dupla (o catálogo rolado somava 15 MB)
            "arte_1x": e7_image.versao_1x_url(arte),
            "icone": principal,
            # o espelho só acompanha quando o principal não é a cópia local:
            # sendo local ele nunca falha, e a reserva seria peso morto
            "icone_alt": "" if principal.startswith("/assets/") else espelho,
            "heroi": _heroi_do_artefato(cod, codigo)["nome"],
            "efeitos": [e["_id"] for e in _efeitos_comuns_artefato(cod, codigo) if e.get("_id")],
            # Mesma regra da ficha do artefato: a ficha manual pode ter o
            # texto num idioma só (o Sono Sem Sonhos só tem o português).
            "com_texto": bool(cod.get("description") or _artefato_oficial(codigo).get(
                "efeito_en" if _idioma() == "en" else "efeito_pt")),
            "novo": codigo in artefatos_novos,
            "anunciado": codigo in artefatos_anunciados,
        }
    lista = sorted(itens.values(), key=lambda x: x["nome"])
    return _revalidavel(jsonify({"itens": lista,
                                 "moldura": e7_codex.moldura_artefato()}), borda=BORDA_CATALOGO)


@app.get("/api/codex/artefato/<codigo>")
def api_codex_artefato(codigo):
    """Ficha de um artefato. O código vem da URL, então só passa o que tem
    cara de código de artefato do jogo (efw31, ef412) — sem isso viraria
    chave livre num dicionário vindo de fora."""
    if not re.fullmatch(r"[A-Za-z0-9_]{3,12}", codigo or ""):
        return jsonify({"erro": "código inválido"}), 400

    cod = e7_codex.artefatos().get(codigo) or _artefato_so_no_codex(codigo) or _artefato_so_no_oficial(codigo)
    if not cod:
        return jsonify({"erro": "artefato desconhecido"}), 404

    # A raridade vem com a ficha. O catálogo do fribbels é só a reserva, e lido
    # de onde já estiver: esta é a rota mais pedida do site (uma por artefato
    # apontado com o mouse), e passar pelo laço em todas a fazia esperar por
    # qualquer coisa lenta que estivesse nele.
    raridade = cod.get("rarity") or next(
        (v.get("rarity") for v in (e7_api._artifact_catalog["data"] or {}).values()
         if v.get("code") == codigo), 0)

    # o jogo multiplica o status base por 13 no nível 30 (conferido em
    # artefatos de 3★ e 5★, a razão é a mesma nos dois)
    base = {x["type"]: x["value"] for x in (cod.get("stats") or []) if x.get("value")}
    heroi = _heroi_do_artefato(cod, codigo)
    heroi_codigo = heroi["codigo"]
    oficial = _artefato_oficial(codigo)
    base = {**oficial.get("status_base", {}), **base}
    idioma = _idioma()
    historia = _tr(cod.get("story")) or oficial.get(f"historia_{idioma}", "")
    efeito = _tr(cod.get("description"))
    valores = cod.get("values") or []
    if not efeito:
        efeito = oficial.get("efeito_en" if _idioma() == "en" else "efeito_pt", "")
        valores = oficial.get("valores", [])

    # o texto sai traduzido conforme `?idioma=` — query, que faz parte da
    # chave da borda; nada aqui depende de sessão ou cabeçalho
    return _revalidavel(jsonify({
        "codigo": codigo,
        "nome": e7_codex.nomes_en_artefatos().get(codigo) or cod.get("name") or "",
        "nome_pt": e7_codex.nomes_pt().get("artefatos", {}).get(codigo, ""),
        "raridade": raridade or 0,
        "classe": cod.get("role") or "",
        "arte": e7_codex.arte_por_codigo(codigo, cod.get("id") or ""),
        "moldura": e7_codex.moldura_artefato(),
        "icone": e7_image.artifact_icon_urls(codigo)[0],
        "icone_alt": e7_image.artifact_icon_urls(codigo)[1],
        "historia": historia,
        "efeito": efeito,
        # cada variável do texto vem como [valor no rank 1, valor no rank máximo];
        # a tela mostra os dois, porque quem ainda não subiu o artefato precisa
        # saber com o que está jogando hoje
        "valores": valores,
        "valores_base": [(v[0] if isinstance(v, list) and v else v)
                         for v in valores],
        "status": {"base": base, "nivel30": {k: v * 13 for k, v in base.items()}},
        "heroi": dict(heroi, icone=(e7_image.local_icon_url(f"rosto_{heroi_codigo}.webp") or "")
                      if heroi_codigo else "") if heroi["nome"] else None,
        "selos": {
            "buff": [_selo(b) for b in (cod.get("buff") or [])],
            "debuff": [_selo(b) for b in (cod.get("debuff") or [])],
            "efeitos": [
                _selo(b, mostrar_icone=b.get("_id") not in {"cmn_ab_up", "cmn_penetration"})
                for b in _efeitos_comuns_artefato(cod, codigo)
            ],
        },
        "novo": codigo in _estado_de_artefato()[0],
    }), borda=BORDA_CATALOGO)


def _artefato_so_no_codex(codigo: str) -> dict:
    """Ficha no formato do compêndio para o artefato que só o e7codex tem.

    O compêndio (CeciliaBot) leva semanas para escrever o artefato novo: a
    Joia do Dragão Flamejante (efa34), da Mei Lin, saiu em 08/10/2026 e em
    16/10 ainda não estava lá, enquanto a Mei Lin já aparecia em Personagens
    com o selo "Novo" e o artefato nem entrava na grade. O e7codex publica no
    lançamento o nome, a raridade, a classe, o dono e a carta. Com a carta em
    disco o cartão tem o que mostrar, e a tela marca "sem texto" até o
    compêndio trazer o efeito. Sem carta continua de fora: cartão vazio não
    ajuda ninguém.
    """
    ficha = e7_codex.artefatos_do_codex().get(codigo)
    if not ficha or not e7_codex.arte_por_codigo(codigo, ficha.get("id") or ""):
        return {}
    dono = ficha.get("heroi") or {}
    return {"name": ficha.get("nome") or "", "rarity": ficha.get("raridade") or 0,
            "role": ficha.get("classe") or "", "id": ficha.get("id") or "",
            "hero": {"id": dono.get("codigo") or "", "name": dono["nome"]} if dono.get("nome") else ""}


def _artefato_so_no_oficial(codigo: str) -> dict:
    """Ficha no formato do compêndio para o artefato que só os dados oficiais
    (data/timeline_official.json) trazem.

    A Grandiosidade da Chefe (efk26) saiu em 05/11/2026 e em 24/11 nem o
    compêndio nem o e7codex a tinham: a aba Artefatos simplesmente não a
    mostrava, e o Serviço Oculto (efh30) anunciado para 26/11 também não. O
    texto, os valores e o dono já estão na ficha oficial; as rotas de
    artefato leem de lá quando o compêndio não tem."""
    ficha = _artefato_oficial(codigo)
    if not ficha:
        return {}
    dono = e7_codex.timeline_oficial().get("herois", {}).get(ficha.get("heroi") or "") or {}
    if not dono.get("codigo"):
        # dono ainda fora dos dados oficiais (a Cecília, c5002): o compêndio
        # de heróis resolve pelo apelido
        apelido = ficha.get("heroi") or ""
        codigo_dono = next((c for c, h in e7_codex.herois().items() if h.get("_id") == apelido), "")
        nome_dono = e7_codex.herois().get(codigo_dono, {}).get("name")
        if not codigo_dono:
            # ainda não lançado: o e7codex já o lista como anunciado (é por
            # aqui que a Linha do Tempo acha o código da Cecília)
            codigo_dono = next((c for c, f in e7_codex.lancamentos().items()
                                if f.get("apelido") == apelido), "")
            nome_dono = e7_codex.lancamentos().get(codigo_dono, {}).get("nome")
        nome_dono = nome_dono or _nome_do_apelido(apelido)
        dono = {"codigo": codigo_dono, "nome": nome_dono} if apelido else {}
    return {"name": ficha.get("nome") or "", "rarity": ficha.get("raridade") or 0,
            "role": ficha.get("classe") or "", "id": "",
            "hero": {"id": dono.get("codigo") or "", "name": dono["nome"]} if dono.get("nome") else ""}


def _artefato_oficial(codigo: str) -> dict:
    oficial = e7_codex.timeline_oficial()
    return next((a for a in oficial.get("artefatos", {}).values()
                 if a.get("codigo") == codigo), {})


def _efeitos_comuns_artefato(cod: dict, codigo: str) -> list:
    return cod.get("common") or e7_codex.completar_comuns_de_artefato(
        _artefato_oficial(codigo).get("efeitos_comuns", []))


def _heroi_do_artefato(cod: dict, codigo: str) -> dict:
    """O campo `hero` do compêndio não tem forma fixa: na maioria vem como
    objeto, em três artefatos vem só o nome como texto, e no resto vem vazio.
    Normaliza para um só formato em vez de espalhar o `isinstance` pelas rotas."""
    vinculo = _artefato_oficial(codigo).get("heroi")
    if vinculo:
        heroi = e7_codex.timeline_oficial().get("herois", {}).get(vinculo)
        if heroi:
            return {"codigo": heroi["codigo"], "nome": heroi["nome"]}
    bruto = cod.get("hero")
    if isinstance(bruto, dict):
        return {"codigo": bruto.get("id") or "", "nome": bruto.get("name") or ""}
    if isinstance(bruto, str) and bruto:
        # veio o apelido interno ("baal-&-sezan"); vira nome legível
        return {"codigo": "", "nome": bruto.replace("-", " ").title()
                if "-" in bruto else bruto}
    return {"codigo": "", "nome": ""}


def _selo(b: dict, *, mostrar_icone: bool = True) -> dict:
    """Um dos ícones de efeito que acompanham a descrição (buff, debuff ou
    efeito comum). `src` é o caminho dentro do repositório de assets; quando
    vem vazio, a tela mostra só o nome."""
    src = b.get("src") if mostrar_icone else ""
    nome = b.get("nome_pt") if _idioma() != "en" else None
    return {"nome": nome or _tr(b.get("name")), "texto": _tr(b.get("description")),
            "icone": f"{e7_codex.ASSETS}/buff/{src}.png" if src else ""}


def _nome_do_apelido(apelido: str) -> str:
    """`uncharted-pioneer-politis` -> `Uncharted Pioneer Politis`.

    Só serve para quem o compêndio ainda não tem: a linha do tempo anuncia
    banner com semanas de antecedência, e o herói do banner futuro costuma não
    existir em catálogo nenhum no dia do anúncio. Mostrar o nome deduzido do
    apelido é melhor do que esconder a entrada — que é justamente a que
    interessa."""
    return " ".join(p.capitalize() for p in apelido.replace("_", "-").split("-") if p)


@app.get("/api/codex/timeline")
def api_codex_timeline():
    """Banners e rotação de loja, do primeiro de 2018 ao que ainda vai abrir.

    O espelho (`e7_codex.linha_do_tempo`) guarda só apelidos — `lisette`,
    `light-and-darkness`. Quem traduz apelido em retrato, nome e raridade é
    esta rota, contra o compêndio que o painel já tem em disco. Vai como dois
    dicionários à parte em vez de repetir a ficha do herói dentro de cada
    entrada: Destina aparece em dezenas de banners, e inline isso seria o
    mesmo objeto copiado dezenas de vezes.
    """
    compendio_h = e7_codex.herois()
    compendio_a = e7_codex.artefatos()
    pt = e7_codex.nomes_pt()
    pt_h, pt_a = pt.get("herois", {}), pt.get("artefatos", {})
    en_a = e7_codex.nomes_en_artefatos()
    lancamentos = e7_codex.lancamentos()
    artefatos_recentes = e7_codex.artefatos_do_codex()

    por_apelido_h = {h["_id"]: c for c, h in compendio_h.items() if h.get("_id")}
    por_apelido_a = {a["_id"]: c for c, a in compendio_a.items() if a.get("_id")}
    # O histórico usa duas grafias diferentes das fichas do compêndio.
    for origem, destino in {"elhyas-knife": "elyhas-knife",
                            "rhianna-and-luciella": "rhianna-luciella"}.items():
        if destino in por_apelido_a:
            por_apelido_a.setdefault(origem, por_apelido_a[destino])
    # The banner feed can precede the compendium. Resolve recent artifacts
    # against current catalog names, ignoring slug punctuation (Dragon's -> dragons).
    # Ambiguous names stay unresolved rather than linking a different artifact.
    por_nome_a = {}
    for codigo in set(en_a) | set(artefatos_recentes):
        nome = en_a.get(codigo) or artefatos_recentes.get(codigo, {}).get("nome", "")
        chave = re.sub(r"[^a-z0-9]", "", nome.casefold())
        if chave:
            por_nome_a.setdefault(chave, set()).add(codigo)
    # Herói anunciado (ex: Mei Lin) não está no compêndio — só existe aqui,
    # sem o resto da ficha. Sem este segundo mapa ele cai sempre no retrato
    # genérico mesmo já tendo o rosto espelhado em disco.
    por_apelido_anunciado = {f["apelido"]: c for c, f in lancamentos.items() if f.get("apelido")}

    itens = [dict(e, nome_pt=e7_codex.pt(e.get("nome") or ""))
             for e in e7_codex.linha_do_tempo()]
    usados_h = {x["id"] for e in itens for x in e["herois"]}
    usados_a = {x["id"] for e in itens for x in e["artefatos"]}

    elenco_h = {}
    for apelido in usados_h:
        codigo = por_apelido_h.get(apelido, "")
        ficha = compendio_h.get(codigo) or {}
        if not codigo:
            codigo = por_apelido_anunciado.get(apelido, "")
            ficha = lancamentos.get(codigo) or {}
            ficha = {"name": ficha.get("nome"), "rarity": ficha.get("raridade"),
                      "attribute": ficha.get("elemento"), "role": ficha.get("classe")}
        elenco_h[apelido] = {
            "codigo": codigo,
            "nome": ficha.get("name") or _nome_do_apelido(apelido),
            "nome_pt": pt_h.get(codigo, ""),
            "icone": (e7_image.local_icon_url(f"rosto_{codigo}.webp") or "") if codigo else "",
            "raridade": ficha.get("rarity") or 0,
            "elemento": ficha.get("attribute") or "",
            "classe": ficha.get("role") or "",
        }

    elenco_a = {}
    for apelido in usados_a:
        codigo = por_apelido_a.get(apelido, "")
        if not codigo:
            candidatos = por_nome_a.get(re.sub(r"[^a-z0-9]", "", apelido.casefold()), set())
            if len(candidatos) == 1:
                codigo = next(iter(candidatos))
        ficha = compendio_a.get(codigo) or {}
        recente = artefatos_recentes.get(codigo) or {}
        # O ícone quadrado (`artifact_<código>_ico`) é o do warm_cache.py, e um
        # artefato de poucos dias ainda leva 403 na Smilegate. A carta inteira
        # (`arti_db_<código>`) já existe — outra fonte, baixada pelo próprio
        # e7_codex — e é melhor que o "?" até o ícone chegar.
        icone = (e7_image.icone_artefato_local(codigo) or e7_codex.arte_por_codigo(
            codigo, ficha.get("id") or recente.get("id") or "")) if codigo else ""
        elenco_a[apelido] = {
            "codigo": codigo,
            "nome": en_a.get(codigo) or ficha.get("name") or recente.get("nome") or _nome_do_apelido(apelido),
            "nome_pt": pt_a.get(codigo, ""),
            "icone": icone,
            "raridade": ficha.get("rarity") or recente.get("raridade") or 0,
            "classe": ficha.get("role") or recente.get("classe") or "",
        }

    official = e7_codex.timeline_oficial()
    for key, ficha in official.get('herois', {}).items():
        if key in usados_h:
            codigo = ficha.get('codigo', '')
            elenco_h[key] = {**elenco_h.get(key, {}), **ficha,
                            'icone': e7_image.local_icon_url(f'rosto_{codigo}.webp') or
                                     e7_image.local_icon_url(f'face_{codigo}_s.webp') or
                                     elenco_h.get(key, {}).get('icone', '')}
    for key, ficha in official.get('artefatos', {}).items():
        if key in usados_a:
            merged = {**elenco_a.get(key, {}), **ficha}
            codigo = merged.get('codigo', '')
            merged['icone'] = e7_image.icone_artefato_local(codigo) or merged.get('icone', '')
            elenco_a[key] = merged

    return _revalidavel(jsonify({"itens": itens, "herois": elenco_h,
                                 "artefatos": elenco_a}), borda=BORDA_CATALOGO)


DISCORD_API = "https://discord.com/api/v10"
UA_DISCORD = "DiscordBot (https://github.com/EpicSevenBuilds, 1.0)"
PORTA_TRAVA_BOT = 8712          # a mesma que teste.py segura enquanto roda
CACHE_STATUS_SEGUNDOS = 120
_status_cache = {"dados": None, "ts": 0.0}
_status_trava = threading.Lock()
_status_atualizando = False


def _atualizar_status_discord(token):
    global _status_atualizando
    try:
        servidores = rodar(_contar_servidores(token), timeout=30)
        with _status_trava:
            if servidores is not None:
                _status_cache["dados"] = {"servidores": servidores}
    except Exception:
        # Preserve the last known count during an upstream failure.
        pass
    finally:
        with _status_trava:
            _status_cache["ts"] = time.time()
            _status_atualizando = False


def _bot_esta_rodando() -> bool:
    """O bot segura a porta 8712 como trava de instância única. Se ela estiver
    ocupada, ele está no ar — jeito simples de saber sem falar com o Discord."""
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", PORTA_TRAVA_BOT))
        return False          # conseguiu ocupar => bot não está rodando
    except OSError:
        return True
    finally:
        s.close()


async def _contar_servidores(token: str) -> "int | None":
    """Pergunta ao Discord em quantos servidores o bot está. A lista vem
    paginada de 200 em 200, então seguimos até acabar."""
    session = await _get_session()
    headers = {"Authorization": f"Bot {token}", "User-Agent": UA_DISCORD}
    total, depois = 0, None
    for _ in range(20):        # teto de segurança: 4000 servidores
        url = f"{DISCORD_API}/users/@me/guilds?limit=200"
        if depois:
            url += f"&after={depois}"
        async with session.get(url, headers=headers, timeout=aiohttp.ClientTimeout(total=15)) as r:
            if r.status != 200:
                return None
            pagina = await r.json()
        total += len(pagina)
        if len(pagina) < 200:
            return total
        depois = pagina[-1]["id"]
    return total


def _dados_status() -> dict:
    """O que /api/status responde. À parte porque o pulso de presença devolve
    o mesmo corpo (ver `api_presenca`)."""
    global _status_atualizando
    agora = time.time()
    token = os.environ.get("DISCORD_BOT_TOKEN")
    with _status_trava:
        resposta = dict(_status_cache["dados"] or {"servidores": None})
        atualizar = bool(token) and not _status_atualizando and (
            not _status_cache["ts"] or agora - _status_cache["ts"] >= CACHE_STATUS_SEGUNDOS
        )
        if atualizar:
            _status_atualizando = True
    if atualizar:
        try:
            threading.Thread(target=_atualizar_status_discord, args=(token,),
                             daemon=True, name="status-discord").start()
        except Exception:
            with _status_trava:
                _status_atualizando = False
                _status_cache["ts"] = agora
    resposta["personagens"] = len(indice.herois)
    resposta["online"] = _bot_esta_rodando()
    return resposta


@app.get("/api/status")
def api_status():
    # Continua de pé para as abas abertas com o public.js antigo em cache,
    # que ainda pedem status e presença em separado.
    return jsonify(_dados_status())


@app.get("/api/live")
def api_live():
    """Se a live do canal está no ar e o que está sendo jogado. O cache de um
    minuto mora no e7_twitch; aqui é só a ponte pro cartão da tela inicial."""
    async def _live():
        return await e7_twitch.estado(await _get_session())

    try:
        dados = rodar(_live(), timeout=20)
    except Exception:
        return jsonify({"online": None, "canal": e7_twitch.CANAL})
    # Só o "offline" vai para a borda. No ar, o corpo leva `segundos` (há
    # quanto tempo a live começou), e a página acerta o relógio por ele: uma
    # cópia de 30 s atrás faria o relógio do cartão pular para trás. Com
    # `online: None` (não deu para saber) também não: é resposta degradada.
    return _na_borda(jsonify(dados), BORDA_LIVE if dados.get("online") is False else 0)


@app.get("/api/estatisticas")
@_requer_login
def api_estatisticas():
    # Telemetria interna (inclui nome de servidor Discord) — não é pra ficar
    # público, só o admin logado vê essa aba.
    return jsonify(e7_stats.resumo())


@app.get("/api/visitas")
@_requer_login
def api_visitas():
    # números agregados, mas de visitante do site — fica atrás do login junto
    # com o resto da telemetria
    return jsonify(e7_visits.resumo())


@app.post("/api/presenca")
def api_presenca():
    """Pulso das abas abertas no site público, para o "online agora" do painel.

    Sem login de propósito: quem bate aqui é o visitante. O corpo traz a aba à
    vista (`aba`), as abas abertas desde o pulso anterior (`abas`, nome ->
    vezes), as fichas de herói abertas em Personagens e na aba do Samuh
    (`herois`, aba -> nome em inglês -> vezes) e `saindo` no pulso mandado
    quando a página some da tela; o e7_visits só aceita nomes de aba
    conhecidos e heróis do índice. O `{}` das abas antigas com o
    public.js em cache continua valendo: conta só a presença.

    Responde com o mesmo corpo de GET /api/status: cada aba visível pedia
    status a cada 30 s e mandava presença a cada 45 s — dois pedidos fazendo
    fila nas mesmas 16 threads, que no pico do patch 8.7 (29/10/2026, ~15× o
    tráfego) já não davam conta. Um pulso só leva a presença e traz o status
    de volta."""
    corpo = request.get_json(silent=True) or {}
    e7_visits.presenca(_chave_cliente(), request.headers.get("User-Agent", ""),
                       aba=corpo.get("aba"), aberturas=corpo.get("abas"),
                       saindo=corpo.get("saindo") is True,
                       herois=corpo.get("herois"), heroi_valido=indice.herois.__contains__)
    return jsonify(_dados_status())


@app.get("/api/online")
def api_online():
    """Quantas abas estão com o site aberto agora.

    Além do painel logado, um monitor externo do dono também lê isto. Ele não
    tem navegador nem sessão, então entra pelo token do app companion — que
    continua fechado por padrão se `EPIC7_COMPANION_TOKEN` não estiver no .env.

    Não dá para liberar por "veio do 127.0.0.1": atrás do túnel, TODO visitante
    chega com esse `remote_addr` (é por isso que `_chave_cliente` existe)."""
    if not (session.get("autenticado") or _e_companion()):
        return jsonify({"erro": "faça login para ver"}), 401
    return jsonify(e7_visits.online())


@app.get("/api/pve/catalogo")
def api_pve_catalogo():
    return _na_borda(jsonify(e7_pve.catalog()), 60)


@app.get("/api/pve/<modo>")
def api_pve(modo):
    try:
        data = e7_pve.query(modo, request.args.get("alvo", "1"), request.args.get("nivel", "13"),
            request.args.get("servidor", "all"), request.args.get("periodo", "all"),
            request.args.get("heroi", ""))
    except ValueError as error:
        return jsonify({"erro": str(error)}), 400
    return _na_borda(jsonify(data), 60)


@app.get("/api/sets")
def api_sets():
    """Sets com ícone (os que o card consegue desenhar) primeiro; depois os que
    o jogo lançou e ainda não têm ícone no fribbels — esses aparecem só como
    texto no card, então avisamos no painel."""
    com_icone = sorted(e7_image.SET_ICON_FILES)
    sem_icone = sorted(
        n for n in e7_api.SETS_DESCONHECIDOS.values() if n not in e7_image.SET_ICON_FILES
    )
    return _na_borda(jsonify({"com_icone": com_icone, "sem_icone": sem_icone}), BORDA_CATALOGO)


@app.get("/api/icones/equipamento")
def api_icones_equipamento():
    """Arte de equipamento da aba de builds, chaveada do jeito que o snapshot
    guarda: conjunto pela chave curta (`set_immune`), slot pelo nome do slot e
    subatributo pelo tipo. A pagina nao precisa saber nome de arquivo, e a
    conversao para o nome exibido (que e como o icone de set e indexado) mora
    aqui, no servidor, que ja tem os dois mapas."""
    # Os quatro sets mais novos foram espelhados em disco com a chave INTERNA do
    # jogo, que nao e a mesma que o otimizador usa (o proprio SET_MAP do
    # e7_optimizer registra "opener" como Guerra e "chase" como Perseguicao).
    # Sem esta ponte eles cairiam no espelho remoto tendo o arquivo aqui do lado.
    CHAVE_DO_JOGO = {"set_warfare": "opener", "set_pursuit": "chase", "set_weakening": "weak", "set_fervor": "might"}

    def fixo(arquivo):
        """Copia local quando existe; o fribbels responde pelo resto. As duas
        URLs passam no CSP (img-src aceita https)."""
        return e7_image.local_icon_url(arquivo) or (e7_image.ASSET_BASE + arquivo)

    conjuntos = {}
    for chave in e7_optimizer.SET_INDICE:
        principal, espelho = e7_image.set_icon_urls(e7_api.nome_do_set(chave))
        if principal.startswith("http") and chave in CHAVE_DO_JOGO:
            principal = e7_image.local_icon_url(f"set_{CHAVE_DO_JOGO[chave]}.png") or principal
        conjuntos[chave] = {"icone": principal, "icone_alt": espelho}

    saida = {
        "conjuntos": conjuntos,
        "slots": {slot: fixo(arquivo) for slot, arquivo in e7_image.SLOT_ICON_FILES.items()},
        "atributos": {tipo: fixo(arquivo) for tipo, arquivo in e7_image.SUBSTAT_ICON_FILES.items()},
    }
    resp = make_response(json.dumps(saida, ensure_ascii=False, separators=(",", ":")))
    resp.mimetype = "application/json"
    return _revalidavel(resp, borda=BORDA_CATALOGO)


# Jogador acompanhado por padrão na guia "Jogador" (dá para trocar no painel;
# esta é só a sugestão inicial).
JOGADOR_PADRAO = os.environ.get("EPIC7_JOGADOR", "Samuhrado")

# De quanto em quanto tempo o agendador puxa partidas novas. Atualiza a cada
# 6 horas por padrão (21600 segundos).
SYNC_SEGUNDOS = int(os.environ.get("EPIC7_SYNC_SEGUNDOS", 21600))


@app.get("/api/jogador")
def api_jogador_padrao():
    return jsonify({"nome": JOGADOR_PADRAO})


@app.get("/api/jogador/<path:nome>")
def api_jogador(nome):
    """Histórico de RTA vindo da API oficial do jogo (e7.gg) e do arquivo local.

    O registro da Smilegate só guarda as 100 últimas partidas; o `e7_gg` arquiva
    tudo que passa por lá, então esta rota responde do arquivo — que é maior que
    a janela oficial e continua funcionando se a API estiver fora do ar."""
    # forçar a sincronização ignora a janela de 6 horas; como custa chamadas à
    # API oficial, só o admin logado pode pedir. De resto o endpoint é público,
    # é só informação de jogo.
    # apelido do jogo tem até ~20 caracteres; nome sem teto entrava inteiro no
    # cache negativo (8.000 caracteres foram aceitos)
    if not 2 <= len(nome) <= 64:
        return jsonify({"erro": "nome de jogador inválido"}), 400
    forcar = request.args.get("forcar") == "1" and bool(session.get("autenticado"))
    mundo = request.args.get("servidor", "")
    if mundo and mundo not in e7_gg.MUNDOS:
        return jsonify({"erro": "Servidor inválido"}), 400
    # Lidos aqui, na thread do pedido: o trabalho pode seguir rodando depois
    # que a resposta 202 já saiu, e aí não existe mais `request`.
    filtros = {campo: request.args.get(campo, "") for campo in ("rank", "de", "ate", "temporada")}

    def _buscar():
        async def _analisar():
            return await e7_gg.analisar(await _get_session(), nome, forcar=forcar,
                                        mundo=mundo, **filtros)
        return _analisar()

    # Jogador com arquivo responde do arquivo na hora (stale-while-revalidate:
    # a sincronização vencida segue em segundo plano no laço, e o JSON ganha
    # "atualizando": true). Só a primeira visita de um jogador sem arquivo — ou
    # o `forcar` do dono — espera a API; e a primeira visita não entra em
    # fila: sem vaga de sincronização, 503 na hora em vez de prender a thread.
    # A espera pela API oficial chegava a 3 min dentro do pedido; agora roda
    # em segundo plano e, passados alguns segundos, a página recebe o 202.
    chave = (nome, mundo, forcar, tuple(sorted(filtros.items())))
    erro_ocupado = {"erro": "muitas buscas de jogador ao mesmo tempo — tente de novo em instantes"}
    try:
        # O `forcar` entra na chave: a página repete a MESMA URL (com
        # `forcar=1`) enquanto recebe 202, e cada repetição se junta à
        # sincronização em andamento — ou recebe a que acabou de terminar —
        # em vez de forçar outra ida à API oficial.
        pronto, dados = _em_segundo_plano(_trabalhos_jogador, chave, _buscar,
                                          ESPERA_JOGADOR_BLOQUEANTE)
        if not pronto:
            if not _quer_esperar():
                return _processando()
            raise TimeoutError()
        # `cache_idade` (segundos desde a sincronização) muda a cada segundo
        # e nenhuma tela desta rota o lê: com ele no corpo o ETag nunca se
        # repetia, o 304 nunca saía e cada resposta deixava uma entrada sem
        # reuso no cache de gzip. Sai numa cópia: `dados` é o resultado
        # guardado do trabalho, e outro pedido pode estar lendo o mesmo objeto.
        if isinstance(dados, dict) and "cache_idade" in dados:
            dados = {k: v for k, v in dados.items() if k != "cache_idade"}
        return _revalidavel(jsonify(dados))
    except e7_trabalhos.Lotado:
        resposta = jsonify(erro_ocupado)
        resposta.headers["Retry-After"] = "10"
        return resposta, 503
    except e7_gg.JogadorNaoEncontrado:
        return jsonify({"erro": "jogador sem partidas no período escolhido"}), 404
    except (e7_gg.ResolucaoOcupada, e7_gg.SincronizacaoOcupada):
        resposta = jsonify(erro_ocupado)
        resposta.headers["Retry-After"] = "10"
        return resposta, 503
    except Exception:
        return jsonify({"erro": "não consegui falar com o registro oficial do jogo"}), 502


@app.get("/api/jogadores/busca")
def api_buscar_jogadores():
    nome = request.args.get("q", "").strip()
    mundo = request.args.get("servidor", "")
    if not 2 <= len(nome) <= 64 or (mundo and mundo not in e7_gg.MUNDOS):
        return jsonify({"erro": "Digite de 2 a 64 caracteres e escolha um servidor válido."}), 400
    async def buscar():
        return await e7_player_search.buscar(await _get_session(), nome, mundo)
    try:
        return jsonify(rodar(buscar()))
    except Exception:
        return jsonify({"erro": "Não foi possível consultar os servidores. Tente novamente."}), 502


# ---------------- explorador de heróis (acervo próprio) ----------------
# O `getPopularHero` oficial só dá win/pick/ban rate e três nomes soltos de
# sinergia. Tudo que estas rotas entregam a mais — posição de draft, duplas com
# número, artefato, o que vence o herói — vem do acervo que o `e7_corpus`
# monta das partidas públicas, e é pré-calculado pelo `e7_explorer`. Aqui só
# se entrega arquivo pronto: agregar na hora da requisição não caberia num
# servidor pequeno atrás de um túnel.
def _idioma() -> str:
    """Idioma da resposta. O compêndio é guardado em inglês (é a língua da
    fonte) e traduzido na saída; pedir `?idioma=en` devolve o original, que é
    o que o botão de idioma da página usa."""
    return "en" if request.args.get("idioma") == "en" else "pt"


def _tr(texto: str) -> str:
    return texto or "" if _idioma() == "en" else e7_codex.pt(texto)


_TEMPORADAS_EXPLORADOR_CACHE = {"lista": [], "ts": 0.0}


def _temporadas_explorador_geradas() -> list:
    agora = time.time()
    if _TEMPORADAS_EXPLORADOR_CACHE["lista"] and agora - _TEMPORADAS_EXPLORADOR_CACHE["ts"] < 60.0:
        return _TEMPORADAS_EXPLORADOR_CACHE["lista"]
    base = e7_explorer.SAIDA
    if not base.exists():
        return []
    geradas = sorted((d.name for d in base.glob("pvp_rta_*") if d.is_dir()),
                     key=e7_gg._ordem_da_temporada, reverse=True)
    _TEMPORADAS_EXPLORADOR_CACHE["lista"] = geradas
    _TEMPORADAS_EXPLORADOR_CACHE["ts"] = agora
    return geradas


def _pasta_explorador(temporada: str, filtro: str, periodo: str = "temporada"):
    if filtro not in e7_explorer.FILTROS:
        filtro = "todas"
    if periodo not in e7_explorer.PERIODOS:
        periodo = "temporada"
    base = e7_explorer.SAIDA
    geradas = _temporadas_explorador_geradas()
    if not geradas:
        return None
    if not temporada:
        temporada = geradas[0]
    elif temporada not in geradas:
        return None
    pasta = base / temporada / filtro / periodo
    return pasta if pasta.is_dir() else None


def _ler_json(caminho):
    try:
        return json.loads(caminho.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


@app.get("/api/explorador")
def api_explorador_indice():
    """Lista de heróis com amostra suficiente, para alimentar a busca da aba."""
    pasta = _pasta_explorador(request.args.get("temporada", ""),
                              request.args.get("liga", "todas"),
                              request.args.get("periodo", "temporada"))
    if pasta is None:
        return jsonify({"erro": "o acervo ainda não foi gerado", "herois": []}), 404
    indice = _ler_json(pasta / "indice.json")
    if indice is None:
        return jsonify({"erro": "o acervo ainda não foi gerado", "herois": []}), 404
    indice["filtros"] = list(e7_explorer.FILTROS)
    indice["periodos"] = list(e7_explorer.PERIODOS)
    indice["temporadas"] = _temporadas_explorador_geradas()
    indice["catalogo"] = _catalogo_de_codigos(
        {h["codigo"] for h in indice.get("herois") or []})
    return _revalidavel(jsonify(indice), borda=BORDA_EXPLORADOR)


@app.get("/api/explorador/<codigo>")
def api_explorador_heroi(codigo):
    pasta = _pasta_explorador(request.args.get("temporada", ""),
                              request.args.get("liga", "todas"),
                              request.args.get("periodo", "temporada"))
    if pasta is None:
        return jsonify({"erro": "o acervo ainda não foi gerado"}), 404
    if not re.fullmatch(r"c\d{3,5}", codigo or ""):
        return jsonify({"erro": "código de herói inválido"}), 400
    dados = _ler_json(pasta / f"{codigo}.json")
    if dados is None:
        return jsonify({"erro": "herói sem amostra suficiente no acervo"}), 404

    citados = {codigo}
    for campo in ("colegas", "prebans", "bans_pos_draft", "contra"):
        citados.update(l["codigo"] for l in dados.get(campo) or [])
    for lista in (dados.get("colegas_por_posicao") or {}).values():
        citados.update(l["codigo"] for l in lista)
    for lista in (dados.get("draft_inimigo_vencedor") or {}).values():
        citados.update(l["codigo"] for l in lista)
    for c in dados.get("composicoes") or []:
        citados.update(c["trio"])
    for d in dados.get("preban_duplas") or []:
        citados.update(d["dupla"])
    for p in dados.get("recentes") or []:
        citados.update(p.get("picks") or [])
        citados.update(p.get("inimigos") or [])
        citados.update(p.get("meus_prebans") or [])
        citados.update(p.get("prebans_inimigo") or [])
    dados["catalogo"] = _catalogo_de_codigos(citados)
    arts = {a["codigo"] for a in dados.get("artefatos") or []}
    sets = {x["codigo"] for x in dados.get("sets") or []}
    for p in dados.get("recentes") or []:
        for time_ in (p.get("meu_time") or []) + (p.get("time_inimigo") or []):
            if time_.get("a"):
                arts.add(time_["a"])
            sets.update(time_.get("s") or [])
    dados["artefatos_nomes"] = _nomes_de_artefatos(arts)
    dados["sets_nomes"] = _nomes_de_sets(sets)
    return _revalidavel(jsonify(dados), borda=BORDA_EXPLORADOR)


def _get_catalogo_global_codigos() -> dict:
    global _catalogo_codigos_cache, _catalogo_codigos_carimbo
    chave = _chave_catalogo_herois()
    if _catalogo_codigos_cache is not None and _catalogo_codigos_carimbo == chave:
        return _catalogo_codigos_cache

    por_codigo = {info["code"]: (nome, info)
                  for nome, info in indice.herois.items() if info.get("code")}
    reserva = e7_gg.nomes_conhecidos()
    pt_herois = e7_codex.nomes_pt().get("herois", {})
    saida = {}
    todos_codigos = set(por_codigo) | set(reserva) | set(pt_herois)
    for codigo in todos_codigos:
        nome, info = por_codigo.get(codigo, (None, {}))
        atributo = info.get("attribute", "")
        nome_real = nome or reserva.get(codigo) or codigo
        saida[codigo] = {
            "nome": nome_real,
            "nome_pt": pt_herois.get(codigo, ""),
            "icone": (e7_image.local_icon_url(f"rosto_{codigo}.webp")
                      or (info.get("assets") or {}).get("icon")
                      or e7_player.ICONE_ANALYZER.format(code=codigo)),
            "elemento": atributo,
            "classe": info.get("role", ""),
            "apelidos": " ".join(_ALIASES_POR_HEROI.get(nome_real, []) or _ALIASES_POR_HEROI.get(nome, [])),
        }
    _catalogo_codigos_cache = saida
    _catalogo_codigos_carimbo = chave
    return saida


def _catalogo_de_codigos(codigos) -> dict:
    """código -> {nome, icone, elemento}. Usa catálogo cacheado em memória."""
    catalogo = _get_catalogo_global_codigos()
    saida = {}
    reserva = None
    for codigo in codigos:
        item = catalogo.get(codigo)
        if item:
            saida[codigo] = item
        else:
            if reserva is None:
                reserva = e7_gg.nomes_conhecidos()
            nome_real = reserva.get(codigo) or codigo
            saida[codigo] = {
                "nome": nome_real,
                "nome_pt": "",
                "icone": (e7_image.local_icon_url(f"rosto_{codigo}.webp")
                          or e7_player.ICONE_ANALYZER.format(code=codigo)),
                "elemento": "",
                "classe": "",
                "apelidos": "",
            }
    return saida


_SETS_NOMES_CACHE = {}


def _inicializar_nomes_de_sets():
    todos_os_sets = list(e7_api.SET_DISPLAY_NAMES) + list(e7_api.SETS_DESCONHECIDOS)
    for chave in todos_os_sets:
        curto = chave[4:] if chave.startswith("set_") else chave
        nome = e7_api.nome_do_set(chave)
        arquivo = e7_image.SET_ICON_FILES.get(nome)
        reserva = e7_player.ICONE_SET_ALT.format(code=curto)
        info = {
            "nome": nome,
            "icone": (e7_image.ASSET_BASE + arquivo) if arquivo else reserva,
            "icone_alt": reserva,
        }
        _SETS_NOMES_CACHE[chave] = info
        _SETS_NOMES_CACHE[curto] = info


def _nomes_de_sets(codigos) -> dict:
    """código -> {nome, icone}. Utiliza cache estático em memória."""
    if not _SETS_NOMES_CACHE:
        _inicializar_nomes_de_sets()
    saida = {}
    for codigo in codigos:
        item = _SETS_NOMES_CACHE.get(codigo)
        if item:
            saida[codigo] = item
        else:
            chave = codigo if codigo.startswith("set_") else f"set_{codigo}"
            nome = e7_api.nome_do_set(chave)
            arquivo = e7_image.SET_ICON_FILES.get(nome)
            curto = chave[4:]
            reserva = e7_player.ICONE_SET_ALT.format(code=curto)
            info = {
                "nome": nome,
                "icone": (e7_image.ASSET_BASE + arquivo) if arquivo else reserva,
                "icone_alt": reserva,
            }
            _SETS_NOMES_CACHE[codigo] = info
            saida[codigo] = info
    return saida


_ARTEFATOS_POR_CODIGO_CACHE = {"map": {}, "ts": 0.0}


def _get_artefatos_por_codigo() -> dict:
    agora = time.time()
    if _ARTEFATOS_POR_CODIGO_CACHE["map"] and agora - _ARTEFATOS_POR_CODIGO_CACHE["ts"] < 3600.0:
        return _ARTEFATOS_POR_CODIGO_CACHE["map"]

    async def _buscar():
        return await e7_api.get_artifact_catalog(await _get_session())

    try:
        catalogo = rodar(_buscar())
        _ARTEFATOS_POR_CODIGO_CACHE["map"] = {info["code"]: nome for nome, info in catalogo.items() if info.get("code")}
        _ARTEFATOS_POR_CODIGO_CACHE["ts"] = agora
    except Exception:
        pass
    return _ARTEFATOS_POR_CODIGO_CACHE["map"]


def _nomes_de_artefatos(codigos) -> dict:
    por_codigo = _get_artefatos_por_codigo()
    saida = {}
    for c in codigos:
        reserva = e7_player.ICONE_ARTEFATO_ALT.format(code=c)
        saida[c] = {
            "nome": por_codigo.get(c, c),
            # o WebP de 256 px na frente: o PNG da Smilegate chega a 717 px e
            # 400 KB para um ícone que a aba de builds desenha com 30 px
            "icone": (e7_image.icone_artefato_local(c)
                      or e7_api.ARTIFACT_ICON_TEMPLATE.format(code=c)),
            "icone_alt": reserva,
        }
    return saida


# ---------------- notas de atualização (fórum oficial da Stove) ----------------
@app.get("/api/notas")
def api_notas():
    pagina = max(1, request.args.get("pagina", type=int) or 1)
    forcar = request.args.get("forcar") == "1" and bool(session.get("autenticado"))
    # o fórum tem ~50 páginas de 24; cada página nova é ida à Stove, tradução
    # de título e um arquivo em cache para sempre, então o número vem com teto
    if pagina > 200:
        return _na_borda(jsonify({"total": 0, "pagina": pagina, "tem_mais": False, "itens": []}),
                         BORDA_LISTA_NOTAS)

    async def _buscar():
        return await e7_patch_notes.listar(await _get_session(), pagina=pagina, forcar=forcar)

    try:
        dados = rodar(_buscar())
        # `cache_idade: -1` é a lista guardada servida porque a Stove falhou:
        # degradada, não vai para a borda. Nem o `forcar` do dono (ver api_nota).
        guardavel = dados.get("cache_idade") != -1 and not request.args.get("forcar")
        return _na_borda(jsonify(dados), BORDA_LISTA_NOTAS if guardavel else 0)
    except TimeoutError:
        return jsonify({"erro": "o fórum oficial está demorando; tente de novo"}), 504
    except Exception as e:
        print(f"⚠️  lista de notas falhou: {e}")
        return jsonify({"erro": "não consegui falar com o fórum oficial"}), 502


@app.get("/api/notas/<int:article_id>")
def api_nota(article_id):
    forcar = request.args.get("forcar") == "1" and bool(session.get("autenticado"))

    def _buscar():
        async def _artigo():
            return await e7_patch_notes.artigo(await _get_session(), article_id, forcar=forcar)
        return _artigo()

    # Nota nova com tradução longa prendia a thread por até 4 min. Agora a
    # tradução corre em segundo plano (uma só por nota, por mais gente que
    # abra a mesma nota ao mesmo tempo) e a página pergunta de novo.
    try:
        pronto, dados = _em_segundo_plano(_trabalhos_notas, (article_id, forcar), _buscar,
                                          ESPERA_NOTA_BLOQUEANTE)
        if not pronto:
            if not _quer_esperar():
                return _processando()
            raise TimeoutError()
        # o `forcar` do dono nunca fica na borda: uma cópia guardada para
        # `?forcar=1` responderia ao clique dele sem passar por aqui
        return _na_borda(jsonify(dados), 0 if request.args.get("forcar") else BORDA_NOTA)
    except e7_trabalhos.Lotado:
        resposta = jsonify({"erro": "muitas notas sendo traduzidas ao mesmo tempo — "
                                    "tente de novo em instantes"})
        resposta.headers["Retry-After"] = "10"
        return resposta, 503
    except TimeoutError:
        # a tradução do post continua rodando no loop de fundo e vai para o
        # cache; em alguns segundos o mesmo pedido volta pronto
        return jsonify({"erro": "a nota é longa e ainda está sendo traduzida — "
                                "espere alguns segundos e tente de novo"}), 504
    except e7_patch_notes.ForaDosQuadros:
        return jsonify({"erro": "essa publicação não é das notas do Epic Seven"}), 404
    except Exception as e:
        print(f"⚠️  nota {article_id} falhou: {e}")
        return jsonify({"erro": "não consegui carregar essa nota"}), 502


IMAGENS_NOTAS_DIR = e7_patch_notes.CACHE_DIR / "imagens"
IMAGENS_NOTAS_DIR.mkdir(parents=True, exist_ok=True)


_downloads_notas_trava = threading.Lock()
_downloads_notas_ativos = set()


CLOUDFRONT_DA_STOVE = frozenset({"d2x8kymwjom7h7.cloudfront.net", "d3kxs6kpbh59hp.cloudfront.net"})


def _url_imagem_permitida(url):
    # `\` e caracteres de controle: o urlsplit do Python lê o host de
    # `https://evil.com\.onstove.com` como terminado em `.onstove.com`, mas o
    # navegador troca `\` por `/` e segue o redirecionamento para `evil.com`;
    # CR/LF ainda derrubavam o `redirect` do werkzeug com um 500
    if not url or "\\" in url or any(ord(c) < 32 or ord(c) == 127 for c in url):
        return False
    try:
        parsed = urllib.parse.urlsplit(url)
        host = (parsed.hostname or "").lower()
        # CloudFront só as duas distribuições da Stove: `*.cloudfront.net` é de
        # qualquer cliente da AWS, e aceitar todas fazia do proxy um depósito
        # (cada URL nova grava até 10 MB para sempre) e um redirecionamento aberto
        return (parsed.scheme in ("http", "https") and not parsed.username
                and not parsed.password and parsed.port in (None, 80, 443)
                and (host in CLOUDFRONT_DA_STOVE
                     or any(host == d or host.endswith("." + d)
                            for d in ("onstove.com", "smilegate.com"))))
    except ValueError:
        return False


# Teto da pasta de imagens das notas: o proxy é público e cada URL distinta
# grava até 10 MB, então sem limite um anônimo enche o disco.
LIMITE_IMAGENS_NOTAS_BYTES = 500 * 1024 * 1024
LIMITE_IMAGENS_NOTAS_ARQUIVOS = 4000
_poda_imagens_trava = threading.Lock()


def _url_imagem_normalizada(url):
    """Chave/alvo do cache: sem `#fragmento` (o servidor nunca o recebe, mas
    entrava no sha1 e cada `#1`, `#2`… baixava a mesma imagem de novo) e, nas
    duas distribuições CloudFront da Stove, sem `?query` (é só cache-buster)."""
    sem_fragmento, _ = urllib.parse.urldefrag(url)
    partes = urllib.parse.urlsplit(sem_fragmento)
    if (partes.hostname or "").lower() in CLOUDFRONT_DA_STOVE:
        partes = partes._replace(query="")
    return urllib.parse.urlunsplit(partes)


def _podar_imagens_notas(pasta, espaco_extra=0):
    """Apaga as mais antigas até a pasta caber nos tetos (com folga de 20%).
    Devolve False se, mesmo podada, não há espaço para `espaco_extra`."""
    with _poda_imagens_trava:
        itens = []
        try:
            with os.scandir(pasta) as it:
                for e in it:
                    if e.is_file(follow_symlinks=False):
                        st = e.stat()
                        itens.append((st.st_mtime, st.st_size, e.path))
        except OSError:
            return True
        total = sum(t for _, t, _ in itens)
        n = len(itens)
        if (total + espaco_extra <= LIMITE_IMAGENS_NOTAS_BYTES
                and n < LIMITE_IMAGENS_NOTAS_ARQUIVOS):
            return True
        alvo_bytes = LIMITE_IMAGENS_NOTAS_BYTES * 0.8 - espaco_extra
        alvo_n = LIMITE_IMAGENS_NOTAS_ARQUIVOS * 0.8
        for _, tam, caminho in sorted(itens):
            if total <= alvo_bytes and n <= alvo_n:
                break
            try:
                os.remove(caminho)
            except OSError:
                continue
            total -= tam
            n -= 1
        return total + espaco_extra <= LIMITE_IMAGENS_NOTAS_BYTES and n < LIMITE_IMAGENS_NOTAS_ARQUIVOS


class _RedirecionamentoImagem(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _url_imagem_permitida(newurl):
            raise ValueError("redirecionamento para domínio não permitido")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


MINIATURA_NOTA_LARGURA = 640
# Um PNG de 20 KB pode declarar 13000×13000 px: aberto, são 1,76 GB de memória
# e ~10 s de CPU, e acima de 16383 px de lado o WebP nem aceita gravar, então
# a conversão falhava e se repetia a cada pedido. As imagens de verdade das
# notas ficam bem abaixo disto (a maior tira de infográfico tem ~20 MP).
IMAGEM_NOTA_MAX_PIXELS = 40_000_000
WEBP_LADO_MAX = 16383
# Conversão é CPU e memória na thread do pedido: duas de cada vez. Quem chega
# com as duas vagas ocupadas leva a imagem original, sem esperar.
_conversoes_notas = threading.BoundedSemaphore(2)


def _webp_pronto(original, destino, **opcoes):
    """True se o WebP derivado existe ou acabou de ser gerado.

    Conversão que falha deixa um marcador `<arquivo>.falhou` ao lado e não é
    tentada de novo: sem ele, a imagem que estoura o teto custava a abertura
    do arquivo em todo pedido."""
    if destino.exists() and destino.stat().st_size > 0:
        return True
    falhou = destino.with_name(destino.name + ".falhou")
    if falhou.exists():
        return False
    if not _conversoes_notas.acquire(blocking=False):
        return False
    try:
        _webp_da_nota(original, destino, **opcoes)
        return True
    except Exception as e:
        print(f"⚠️  conversão da imagem da nota falhou ({destino.name}): {e}")
        try:
            falhou.touch()
        except OSError:
            pass
        return False
    finally:
        _conversoes_notas.release()


def _webp_da_nota(original, destino, largura=None, qualidade=80):
    """WebP de uma imagem de nota, a partir da cópia já guardada.

    Capa da lista (`largura`=640): o banner da Stove é um PNG de 940 px e
    ~420 KB, desenhado com 120 a 320 px, e a aba baixava de 19 a 26 deles.
    Imagem dentro da nota (tamanho original): capturas e banners em PNG de até
    1,6 MB, de 3 a 9 MB por nota aberta; em WebP 85 caem ~90% sem perda
    visível. As duas saem pela banda da origem."""
    from PIL import Image
    with Image.open(original) as im:
        # `open` só lê o cabeçalho; a memória vai embora no `convert` abaixo
        px_largura, px_altura = im.size
        if px_largura * px_altura > IMAGEM_NOTA_MAX_PIXELS:
            raise ValueError(f"imagem de {px_largura}×{px_altura} px passa do teto")
        if not largura and max(px_largura, px_altura) > WEBP_LADO_MAX:
            raise ValueError(f"imagem de {px_largura}×{px_altura} px não cabe num WebP")
        transparente = "A" in im.getbands() or (im.mode == "P" and "transparency" in im.info)
        copia = im.convert("RGBA" if transparente else "RGB")
    if largura:
        copia.thumbnail((largura, largura * 4), Image.Resampling.LANCZOS)
    tmp = destino.with_name(f"{destino.name}.{secrets.token_hex(4)}.tmp")
    try:
        copia.save(tmp, "WEBP", quality=qualidade, method=4)
        e7_atomico.substituir(tmp, destino)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


@app.get("/api/notas/imagem")
def api_nota_imagem():
    url = request.args.get("url", "").strip()
    if not url or not url.startswith(("http://", "https://")):
        return ("URL inválida", 400)

    if not _url_imagem_permitida(url):
        return ("Domínio não permitido", 403)
    url = _url_imagem_normalizada(url)
    parsed = urllib.parse.urlparse(url)

    ext = os.path.splitext(parsed.path)[1].lower()
    if ext not in (".png", ".jpg", ".jpeg", ".gif", ".webp"):
        ext = ".png"

    nome_arquivo = hashlib.sha1(url.encode("utf-8")).hexdigest() + ext
    caminho_local = IMAGENS_NOTAS_DIR / nome_arquivo

    if caminho_local.exists() and caminho_local.stat().st_size > 0:
        # `mini=1` é a capa da lista; a imagem dentro da nota segue a original.
        # GIF fica de fora para não perder a animação.
        if request.args.get("mini") == "1" and ext != ".gif":
            nome_mini = caminho_local.stem + "_mini.webp"
            caminho_mini = IMAGENS_NOTAS_DIR / nome_mini
            try:
                if _webp_pronto(caminho_local, caminho_mini,
                                largura=MINIATURA_NOTA_LARGURA, qualidade=80):
                    resp = make_response(send_from_directory(str(IMAGENS_NOTAS_DIR), nome_mini))
                    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
                    return resp
            except Exception as e:
                print(f"⚠️  miniatura da nota falhou para {url}: {e}")
        # Imagem dentro da nota: o WebP do mesmo tamanho, quando sai menor.
        # Gerado uma vez; se não ficar menor, o arquivo fica (para não refazer)
        # e quem vai é a original.
        if ext in (".png", ".jpg", ".jpeg"):
            nome_leve = caminho_local.stem + "_leve.webp"
            caminho_leve = IMAGENS_NOTAS_DIR / nome_leve
            try:
                if (_webp_pronto(caminho_local, caminho_leve, qualidade=85)
                        and caminho_leve.stat().st_size < caminho_local.stat().st_size):
                    resp = make_response(send_from_directory(str(IMAGENS_NOTAS_DIR), nome_leve))
                    resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
                    return resp
            except Exception as e:
                print(f"⚠️  versão leve da imagem da nota falhou para {url}: {e}")
        resp = make_response(send_from_directory(str(IMAGENS_NOTAS_DIR), nome_arquivo))
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        return resp

    with _downloads_notas_trava:
        em_andamento = url in _downloads_notas_ativos
        if not em_andamento and len(_downloads_notas_ativos) >= 8:
            return redirect(url, code=302)
        if not em_andamento:
            _downloads_notas_ativos.add(url)

    if not em_andamento:
        def _baixar_bg(u, dest):
            try:
                # a Stove põe coreano no nome do arquivo ("스토브-공지배너01_EN.png") e o
                # urllib só aceita ASCII na linha do pedido: sem isso a imagem nunca
                # entrava no cache e cada visita voltava ao CloudFront
                pedido = urllib.parse.quote(u, safe=":/?#[]@!$&'()*+,;=%~")
                req = urllib.request.Request(pedido, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.build_opener(_RedirecionamentoImagem()).open(req, timeout=15) as r:
                    if not r.headers.get_content_type().startswith("image/"):
                        return
                    conteudo = r.read(10 * 1024 * 1024 + 1)
                    if len(conteudo) > 10 * 1024 * 1024:
                        return
                    if conteudo and _podar_imagens_notas(dest.parent, len(conteudo)):
                        tmp = dest.with_name(f"{dest.name}.{secrets.token_hex(4)}.tmp")
                        try:
                            with open(tmp, "wb") as f:
                                f.write(conteudo)
                            e7_atomico.substituir(tmp, dest)
                        except BaseException:
                            tmp.unlink(missing_ok=True)
                            raise
            except Exception as e:
                print(f"⚠️  proxy de imagem bg falhou para {u}: {e}")
            finally:
                with _downloads_notas_trava:
                    _downloads_notas_ativos.discard(u)

        threading.Thread(target=_baixar_bg, args=(url, caminho_local), daemon=True, name="img-notas-dl").start()

    return redirect(url, code=302)


# Quanto a ficha do herói e a rota de builds esperam o fribbels. O pior caso
# do e7_api é ~13,7 s (2 tentativas de 6 s + pausas, ver BUILDS_TENTATIVAS);
# 12 s aqui mais a folga de 3 s do rodar() fecham a rota em ≤ 15 s. Quem
# estoura o prazo recebe a ficha sem builds e a busca termina por trás.
BUILDS_PRAZO_PAINEL = 12


async def _resumo_automatico_async(nome):
    """O corpo de rede de `_resumo_automatico`, à parte para poder entrar num
    gather junto de outra busca em vez de esperar sozinho."""
    try:
        return await e7_api.get_build_summary(await _get_session(), nome), False
    except e7_api.FalhaAoBuscar:
        return None, True


def _avisar_falha(nome, falhou):
    if falhou:
        print(f"⚠️  não consegui buscar as builds de {nome} (fribbels não respondeu)")


def _resumo_automatico(nome, com_falha=False):
    """Resumo automático do herói. Com com_falha=True devolve (resumo, falhou),
    separando "o fribbels não tem builds suficientes" de "não consegui falar com
    o fribbels agora" — sem isso os dois viram a mesma tela vazia e não dá para
    saber qual dos dois aconteceu."""
    resumo, falhou = rodar(_resumo_automatico_async(nome))
    _avisar_falha(nome, falhou)
    return (resumo, falhou) if com_falha else resumo


def _heroi_na_memoria(nome):
    """(arte, resumo) de um herói que já está na memória e em dia, sem passar
    pelo laço; None quando falta alguma das duas partes. Herói já aberto não
    pode esperar porque outro pedido está lento."""
    tem_arte, arte = e7_api.retrato_em_dia(nome)
    builds = e7_api.builds_em_dia(nome) if tem_arte else None
    return None if builds is None else (arte, builds["summary"])


@app.get("/api/heroi/<path:nome>")
def api_heroi(nome):
    if nome not in indice.herois:
        return jsonify({"erro": "personagem desconhecido"}), 404

    async def _portrait():
        return await e7_api.get_hero_portrait_url(await _get_session(), nome)

    # As duas buscas batem no fribbels e não dependem uma da outra. Em série a
    # tela de carregamento do herói somava os dois tempos de rede (~3 s no
    # cache frio); juntas, espera só a mais lenta. Cada uma tem prazo próprio
    # (BUILDS_PRAZO_PAINEL): passado ele a ficha sai sem builds e com
    # `falha_ao_buscar`, e a busca termina em segundo plano para a próxima
    # visita. Antes o pior caso era ~32 s de fribbels num limite de 40 s.
    async def _ambas():
        return await asyncio.gather(
            _no_prazo(_portrait(), BUILDS_PRAZO_PAINEL, None),
            _no_prazo(_resumo_automatico_async(nome), BUILDS_PRAZO_PAINEL, (None, True)))

    pronto = _heroi_na_memoria(nome)
    if pronto:
        arte, automatico = pronto
        falhou = False
    else:
        try:
            arte, (automatico, falhou) = rodar(_ambas(), timeout=BUILDS_PRAZO_PAINEL + 3)
        except TimeoutError:
            # Os prazos de `_ambas` também dependem do laço: com ele parado
            # nenhum vence, e a rota respondia 500.
            arte, automatico, falhou = None, None, True
        _avisar_falha(nome, falhou)
        copia = e7_api.builds_na_memoria(nome) if falhou else None
        if copia:       # vencida ainda é melhor que a ficha sem builds
            automatico, falhou = copia["summary"], False
    if not arte:
        # `get_hero_portrait_url` procura o código no catálogo do fribbels, que
        # não tem o herói recém-lançado. O índice tem (veio do compêndio), e o
        # arquivo local é achado pelo nome do arquivo remoto — então basta
        # montar o endereço padrão para o `portrait_url_local` encontrar a
        # cópia que o `--imagens` baixou.
        codigo = (indice.herois.get(nome) or {}).get("code")
        if codigo:
            arte = e7_api.HERO_BANNER_TEMPLATE.format(code=codigo)

    edicao = e7_overrides.obter(nome)
    # Edição salva vale mesmo sem resumo automático (herói sem builds no
    # fribbels ou fonte fora do ar): a tela já mostra "curadoria manual".
    efetivo = e7_overrides.aplicar(nome, automatico, edicao, mesmo_sem_automatico=True)
    # Só a ficha completa vai para a borda: com `falha_ao_buscar` ela é uma
    # resposta degradada, e guardada lá seguiria "sem builds" para todo mundo
    # depois de o fribbels voltar.
    return _revalidavel(jsonify({
        "nome": nome,
        "emoji": indice.elemento(nome)[0],
        "portrait_url": e7_image.portrait_url_local(arte),
        "automatico": automatico,
        "edicao": edicao,
        "efetivo": efetivo,
        # a tela vazia é ambígua: isto diz se foi falha de rede ou falta de dados
        "falha_ao_buscar": falhou,
        "card": e7_image.montar_card_publico(efetivo, automatico),
        "ficha": _ficha_do_heroi(nome),
        # a ficha mostra "Ver a build do Samuh" quando ele tem o herói equipado
        "samuh": nome in _herois_do_samuh(),
    }), borda=0 if falhou else BORDA_HEROI)


_SAMUH_HEROIS = {"chave": None, "nomes": frozenset()}


def _herois_do_samuh() -> frozenset:
    """Nomes (em inglês) dos heróis com equipamento no arquivo do Samuh, para a
    ficha de Personagens ligar à ficha dele.

    O arquivo tem 4 MB e o navegador de quem está em Personagens não o baixa;
    aqui ele é lido uma vez e de novo só quando a importação muda a data ou o
    tamanho. Arquivo ausente ou ilegível deixa a ficha sem o botão, sem erro."""
    arquivo = STATIC_DIR / "samuh-builds.json"
    try:
        info = arquivo.stat()
    except OSError:
        return frozenset()
    chave = (info.st_mtime_ns, info.st_size)
    if _SAMUH_HEROIS["chave"] != chave:
        try:
            personagens = json.loads(arquivo.read_text(encoding="utf-8")).get("personagens") or {}
            nomes = frozenset(
                p["nome"] for p in personagens.values()
                if isinstance(p, dict) and p.get("nome")
                and any(c.get("pecas") for c in (p.get("copias") or []) if isinstance(c, dict)))
        except (OSError, ValueError, AttributeError):
            nomes = frozenset()
        _SAMUH_HEROIS.update(chave=chave, nomes=nomes)
    return _SAMUH_HEROIS["nomes"]


@functools.lru_cache(maxsize=1)
def _por_codigo() -> dict:
    return {info.get("code"): info for info in indice.herois.values() if info.get("code")}


# Exclusivo que o CeciliaBot publica sem nome. O nome em inglês saiu da tabela
# (em imagem) da nota oficial que lançou cada um; o português é tradução nossa.
NOMES_DE_EXCLUSIVO = {
    "c1126": ("Window of All Creation", "Janela de Toda a Criação"),      # Lua, 6/4/2026
    "c5009": ("Twin Fish Blades", "Lâminas Gêmeas de Peixe"),             # Charlotte das Férias, 29/1/2026
    "c2043": ("Wand of Misguided Protection", "Varinha da Proteção Equivocada"),  # Romann Benevolente, 5/6/2019
}


def _ficha_do_heroi(nome: str) -> dict:
    """Tudo que a página do personagem mostra além das builds: status, imprint,
    habilidades, equipamento exclusivo e árvore de despertar.

    Duas fontes, as duas já em disco — nenhuma chamada de rede por herói. Os
    números saem do `herodata` que o índice carregou; o texto (nome e descrição
    de habilidade, do exclusivo e o custo do despertar) sai do espelho do
    `e7_codex`, porque nenhuma API oficial publica isso. Se o espelho ainda não
    existir, a ficha continua devolvendo os números e a tela some com os blocos
    de texto em vez de quebrar.
    """
    info = indice.herois.get(nome) or {}
    codigo = info.get("code") or ""
    cod = e7_codex.herois().get(codigo) or {}
    if not cod:
        oficial = next((h.get("ficha", {}) for h in e7_codex.timeline_oficial().get("herois", {}).values()
                        if h.get("codigo") == codigo), {})
        if oficial:
            cod = dict(oficial, id=codigo,
                       skills=[e7_codex.completar_efeitos(s) for s in oficial.get("skills") or []])
    exclusivo = (info.get("ex_equip") or [{}])[0].get("stat") or {}

    ficha = {
        "codigo": codigo,
        "raridade": info.get("rarity"),
        "papel": info.get("role") or "",
        "zodiaco": info.get("zodiac") or cod.get("zodiac") or "",
        "elemento": info.get("attribute") or "",
        # 60/6★ desperto é o patamar que interessa a quem joga RTA; é também o
        # ponto de partida da calculadora da tela, que aplica os interruptores
        # em cima dos atributos de acampamento
        "status": (info.get("calculatedStatus") or {}).get("lv60SixStarFullyAwakened") or cod.get("status") or {},
        "acampamento": cod.get("stats") or {},
        "nome_pt": e7_codex.nomes_pt().get("herois", {}).get(codigo, ""),
    }

    if cod.get("nao_anunciado") or cod.get("anunciado"):
        # Só rosto e animação: não há status, habilidade nem imprint a montar.
        ficha["nao_anunciado" if cod.get("nao_anunciado") else "anunciado"] = True
        return ficha
    if not cod:
        return ficha

    ficha["icones"] = dict(
        e7_codex.icones_da_ficha(),
        classe=e7_codex.icone_img(f"cm_icon_role_{info.get('role')}"),
        elemento=e7_codex.icone_img(f"cm_icon_prom{info.get('attribute')}"),
        zodiaco=e7_codex.icone_img(f"cm_icon_zodiac_{ficha['zodiaco']}"),
        formacao=e7_codex.icone_formacao(e7_codex.slots_imprint(cod)),
    )
    ficha["imprints"] = e7_codex.imprints(cod)
    ficha["despertar"] = [
        dict(no, custos=[dict(c, nome=(c.get("nome_en") or c.get("nome")) if _idioma() == "en" else c.get("nome"))
                         for c in no.get("custos", [])])
        for no in e7_codex.despertar(cod)
    ]
    ficha["habilidades"] = [
        dict(_traduzir_skill(h),
             icone=e7_codex.icone_skill(codigo, i + 1),
             aprimoramentos=[
                 dict(a,
                      nome=_tr(a.get("nome")),
                      custos=[dict(c, nome=(c.get("nome_en") or c.get("nome")) if _idioma() == "en" else c.get("nome"))
                              for c in a.get("custos", [])])
                 for a in e7_codex.aprimoramentos(cod, h)
             ])
        for i, h in enumerate(cod.get("skills") or [])
    ]
    ee = cod.get("ex_equip")
    if ee:
        ficha["exclusivo"] = dict(
            ee,
            nome=_tr(ee.get("nome")) or (NOMES_DE_EXCLUSIVO.get(codigo) or ("", ""))[_idioma() != "en"],
            texto=_tr(ee.get("texto")),
            # Exclusivo de efeito único chega da fonte com duas vagas vazias
            # (texto "", habilidade 1) — viravam cartões sem texto na tela.
            efeitos=[dict(e, texto=_tr(e.get("texto")))
                     for e in ee.get("efeitos") or [] if e.get("texto")],
            icone=e7_codex.icone_exclusivo(codigo),
            stat=ee.get("stat") or exclusivo,
        )
    return ficha


# Buff/debuff aleatório: o compêndio descreve só com a lista do que pode sair
_SORTEIO = {"Random Buff", "Random Debuff"}


def _descricao_efeito(b: dict) -> str:
    texto = _tr(b.get("texto"))
    if texto and b.get("nome") in _SORTEIO:
        return ("One of these, at random: " if _idioma() == "en" else "Um destes, ao acaso: ") + texto
    return texto


def _traduzir_selos(lista, tipo=None):
    saida = []
    for b in lista or []:
        selo = dict(b, nome=_tr(b.get("nome")), texto=_descricao_efeito(b))
        # efeito próprio do herói: nome e descrição de data/efeitos_proprios.json
        estado = None if selo["texto"] or not tipo else e7_codex.estado_proprio(
            b.get("nome") or "", tipo, _idioma() == "en")
        if estado:
            selo.update(nome=estado["nome"], texto=estado["texto"])
        saida.append(selo)
    return saida


def _traduzir_skill(h: dict) -> dict:
    """Passa pela camada de tradução tudo que a tela do personagem escreve.
    O que ainda não tem entrada no dicionário volta em inglês, não em branco."""
    pt = _idioma() == "pt"
    texto = h.get("texto_desperto") or h.get("texto")
    texto_saida = ((h.get("texto_desperto_pt") or h.get("texto_pt")) if pt else None) or _tr(texto)
    alma_saida = (h.get("alma_texto_pt") if pt else None) or _tr(h.get("alma_texto"))
    if pt:
        # o texto oficial da Stove chega sem ++buff++/--debuff--: sem isto o
        # efeito sai em branco e sem ícone em quase 400 habilidades
        texto_saida = e7_codex.recolorir(texto, texto_saida, h.get("buff"), h.get("debuff"))
        alma_saida = e7_codex.recolorir(h.get("alma_texto"), alma_saida, h.get("buff"), h.get("debuff"))
        texto_saida = e7_codex.colorir_estados(texto, texto_saida)
        alma_saida = e7_codex.colorir_estados(h.get("alma_texto"), alma_saida)

    def no_texto(original, mostrado):
        # um item por marca do texto mostrado (**comum**, ++buff++, --debuff--),
        # na ordem da página; None onde o termo não casou com efeito nenhum
        saida = []
        for (tipo, termo), b in zip(e7_codex.marcas_de_efeito(mostrado, comum=True),
                                    e7_codex.efeitos_no_texto(original, mostrado,
                                                              h.get("buff"), h.get("debuff"),
                                                              h.get("efeitos") or [])):
            item = {"tipo": tipo, "nome": _tr(b.get("nome")), "texto": _descricao_efeito(b),
                    "icone": e7_codex.icone_efeito(b)} if b else None
            if tipo != "comum" and not (item and (item["icone"] or item["texto"])):
                # estado próprio do herói (data/efeitos_proprios.json)
                item = e7_codex.estado_proprio(termo, tipo, not pt) or item
            saida.append(item)
        return saida

    return dict(
        h,
        nome=(h.get("nome_pt") if pt else None) or _tr(h.get("nome")),
        texto=texto_saida,
        alma_texto=alma_saida,
        efeitos_texto=no_texto(texto, texto_saida),
        efeitos_alma=no_texto(h.get("alma_texto"), alma_saida),
        buff=_traduzir_selos(h.get("buff"), "buff"),
        debuff=_traduzir_selos(h.get("debuff"), "debuff"),
        efeitos=_traduzir_selos(h.get("efeitos")),
        melhorias=[dict(m, nome=_tr(m.get("nome")))
                   for m in h.get("melhorias") or []],
    )



@app.get("/api/heroi/<path:nome>/builds")
def api_heroi_builds(nome):
    """Builds individuais cruas, para a página pública filtrar por set e/ou
    artefato no navegador (clique-para-filtrar, igual ao hero-library do
    fribbels). Sempre a partir dos dados automáticos — mesmo que o admin
    tenha uma edição manual salva, não há como filtrar um número editado à
    mão, só builds reais."""
    if nome not in indice.herois:
        return jsonify({"erro": "personagem desconhecido"}), 404

    async def _buscar():
        try:
            return await e7_api.get_build_rows(await _get_session(), nome), False
        except e7_api.FalhaAoBuscar:
            return None, True

    copia = e7_api.builds_em_dia(nome)
    if copia is not None:
        linhas, falhou = copia["rows"], False
    else:
        # mesmo prazo da ficha (BUILDS_PRAZO_PAINEL); estourado, a busca segue
        # por trás, e vale a cópia da memória se houver, como na ficha
        try:
            linhas, falhou = rodar(_no_prazo(_buscar(), BUILDS_PRAZO_PAINEL, (None, True)),
                                   timeout=BUILDS_PRAZO_PAINEL + 3)
        except TimeoutError:
            linhas, falhou = None, True
        copia = e7_api.builds_na_memoria(nome) if falhou else None
        if copia:
            linhas, falhou = copia["rows"], False
    if linhas is None and falhou:
        # "não consegui buscar agora" não é "não há builds": a página tenta de
        # novo no próximo clique em vez de dar o herói por vazio
        resposta = jsonify({"erro": "não consegui buscar as builds agora, tente de novo"})
        resposta.headers["Retry-After"] = "10"
        return resposta, 503
    if linhas is None:
        return jsonify({"erro": "sem builds suficientes para filtrar"}), 404
    return _revalidavel(jsonify({"rows": linhas}), borda=BORDA_BUILDS)


@app.post("/api/heroi/<path:nome>")
@_requer_login
def api_salvar(nome):
    if nome not in indice.herois:
        return jsonify({"erro": "personagem desconhecido"}), 404

    edicao = _limpar_edicao(request.get_json(silent=True) or {})
    e7_overrides.salvar(nome, edicao)
    _invalidar_cache_herois()
    return jsonify({"ok": True, "edicao": edicao})


@app.delete("/api/heroi/<path:nome>")
@_requer_login
def api_limpar(nome):
    e7_overrides.limpar(nome)
    _invalidar_cache_herois()
    return jsonify({"ok": True})


@app.post("/api/preview/<path:nome>")
@_requer_login
def api_preview(nome):
    """Renderiza o card exatamente como o bot mandaria, sem precisar salvar."""
    if nome not in indice.herois:
        return jsonify({"erro": "personagem desconhecido"}), 404

    edicao = _limpar_edicao(request.get_json(silent=True) or {})
    resumo = e7_overrides.aplicar(nome, _resumo_automatico(nome), edicao, mesmo_sem_automatico=True)
    if not resumo:
        return jsonify({"erro": "sem dados de build para este personagem"}), 404
    # Sem resumo automático, o stat que a edição não preencheu vem None; o
    # card desenha o valor com str(), então vira "—" em vez de "None".
    resumo = {k: ("—" if v is None and k in e7_overrides.CAMPOS_STATS else v) for k, v in resumo.items()}

    async def _render():
        session = await _get_session()
        portrait = await e7_api.get_hero_portrait_url(session, nome)
        return await e7_image.render_build_card(session, portrait, resumo)

    buf = rodar(_render())
    return send_file(io.BytesIO(buf.getvalue()), mimetype="image/png")


# O ícone salvo vira download do bot e do /api/preview, e o fim da URL vira
# nome de arquivo no cache: uma URL livre deixava baixar de qualquer host
# (inclusive a rede local do servidor) e, com `\..\` no nome, gravar fora de
# cache/assets. Só os endereços que o próprio catálogo produz passam.
_ICONE_DE_ARTEFATO = re.compile(
    r"(?:https://(?:static\.smilegatemegaport\.com|fribbels\.github\.io"
    r"|e7-analyzer-slendymang\.vercel\.app)(?:/[A-Za-z0-9_-]+)+/|/assets/icons/)"
    r"[A-Za-z0-9_-]+\.(?:png|webp)")


def _limpar_edicao(dados: dict) -> dict:
    """Mantém só o que foi realmente preenchido, para não gravar campo vazio
    (campo ausente = continua automático)."""
    for chave in ("stats", "featured_artifact", "featured_set"):
        if dados.get(chave) is not None and not isinstance(dados[chave], dict):
            raise BadRequest(f"'{chave}' deve ser um objeto")
    for chave in ("artifacts", "set_combos"):
        lista = dados.get(chave)
        if lista is not None and (not isinstance(lista, list) or any(not isinstance(v, dict) for v in lista)):
            raise BadRequest(f"'{chave}' deve ser uma lista de objetos")
    for item in (dados.get("artifacts") or []) + [dados.get("featured_artifact") or {}]:
        for chave in ("name", "icon"):
            if item.get(chave) is not None and not isinstance(item[chave], str):
                raise BadRequest(f"'{chave}' deve ser um texto")
        if (item.get("icon") or "").strip() and not _ICONE_DE_ARTEFATO.fullmatch(item["icon"].strip()):
            raise BadRequest("'icon' deve ser o ícone de um artefato do catálogo")
        if item.get("pct") not in (None, ""):
            _numero_finito(item["pct"])
    for item in (dados.get("set_combos") or []) + [dados.get("featured_set") or {}]:
        nomes = item.get("set_names", [])
        if not isinstance(nomes, list) or any(not isinstance(n, str) for n in nomes):
            raise BadRequest("'set_names' deve ser uma lista de nomes")
        if item.get("text") is not None and not isinstance(item["text"], str):
            raise BadRequest("'text' deve ser um texto")
        if item.get("pct") not in (None, ""):
            _numero_finito(item["pct"])
    for valor in (dados.get("stats") or {}).values():
        if valor not in (None, ""):
            _numero_finito(valor)
    edicao = {}

    stats = {}
    for campo in e7_overrides.CAMPOS_STATS:
        valor = (dados.get("stats") or {}).get(campo)
        if valor in (None, ""):
            continue
        try:
            stats[campo] = int(round(float(valor)))
        except (TypeError, ValueError):
            continue
    if stats:
        edicao["stats"] = stats

    artefatos = []
    for a in dados.get("artifacts") or []:
        nome_a = (a.get("name") or "").strip()
        icone = (a.get("icon") or "").strip()
        if not nome_a or not icone:
            continue
        try:
            pct = round(float(a.get("pct", 0)), 1)
        except (TypeError, ValueError):
            pct = 0.0
        artefatos.append({"name": nome_a, "icon": icone, "pct": pct})
    if artefatos:
        edicao["artifacts"] = artefatos

    # ícones em destaque (na frente da arte do personagem)
    fa = dados.get("featured_artifact") or {}
    if (fa.get("name") or "").strip() and (fa.get("icon") or "").strip():
        edicao["featured_artifact"] = {"name": fa["name"].strip(), "icon": fa["icon"].strip()}

    fs = dados.get("featured_set") or {}
    nomes_fs = [n for n in (fs.get("set_names") or []) if n]
    if nomes_fs:
        edicao["featured_set"] = {"set_names": nomes_fs}

    combos = []
    for c in dados.get("set_combos") or []:
        nomes = [n for n in (c.get("set_names") or []) if n]
        if not nomes:
            continue
        try:
            pct = round(float(c.get("pct", 0)), 1)
        except (TypeError, ValueError):
            pct = 0.0
        texto = (c.get("text") or "").strip() or " + ".join(nomes)
        combos.append({"text": texto, "set_names": nomes, "pct": pct})
    if combos:
        edicao["set_combos"] = combos

    return edicao


# ---------------------------------------------------------------------------
# Endpoints do Otimizador de Builds, GvG Meta e Loja do Garo
# ---------------------------------------------------------------------------
ARQUIVO_MEU_INVENTARIO = Path(__file__).parent / "cache" / "meu_inventario.json"


def _numero_finito(valor):
    try:
        numero = float(valor)
        if isinstance(valor, bool) or not math.isfinite(numero) or abs(numero) > 1e9:
            raise ValueError
        return numero
    except (TypeError, ValueError, OverflowError):
        raise BadRequest("valor numérico inválido ou fora do limite") from None


def _validar_itens(itens):
    if not isinstance(itens, list) or len(itens) > 10000:
        raise BadRequest("'itens' deve ser uma lista de até 10000 equipamentos")
    for item in itens:
        if not isinstance(item, dict):
            raise BadRequest("cada equipamento deve ser um objeto")
        try:
            normalizado = e7_optimizer.normalize_gear_item(item)
            main = normalizado.get("main_stat")
            if main is not None:
                if not isinstance(main, dict):
                    raise ValueError
                _numero_finito(main.get("value", 0))
            for sub in normalizado.get("substats", []):
                _numero_finito(sub.get("value", 0))
            for chave in ("level", "enhance"):
                valor = normalizado.get(chave)
                if valor is not None and (isinstance(valor, bool) or not isinstance(valor, (int, float))):
                    raise ValueError
            if not isinstance(normalizado.get("slot"), str):
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            raise BadRequest("equipamento com atributos inválidos") from None


def _validar_otimizador(dados):
    for chave in ("metas", "heroi_bonus", "filtros", "mains_por_slot"):
        valor = dados.get(chave)
        if valor is not None and not isinstance(valor, dict):
            raise BadRequest(f"'{chave}' deve ser um objeto")
    for chave in ("sets", "conjuntos_exigidos", "conjuntos_excluidos", "itens_excluidos", "pecas_atuais", "herois_excluidos"):
        valor = dados.get(chave)
        if valor is not None and (not isinstance(valor, list) or any(not isinstance(v, str) for v in valor)):
            raise BadRequest(f"'{chave}' deve ser uma lista de textos")
    for valor in (dados.get("mains_por_slot") or {}).values():
        if not isinstance(valor, list) or any(not isinstance(v, str) for v in valor):
            raise BadRequest("atributos principais devem ser listas de textos")
    for chave in ("metas", "heroi_bonus", "filtros"):
        for valor in (dados.get(chave) or {}).values():
            valores = valor.values() if chave == "filtros" and isinstance(valor, dict) else [valor]
            for numero in valores:
                if numero not in (None, ""):
                    _numero_finito(numero)
    if "max_resultados" in dados:
        _numero_finito(dados["max_resultados"])
    for chave in ("incluir_equipados", "manter_atuais", "incluir_travados", "apenas_nivel_maximo", "assincrono"):
        if chave in dados and not isinstance(dados[chave], bool):
            raise BadRequest(f"'{chave}' deve ser verdadeiro ou falso")
    if "itens" in dados:
        _validar_itens(dados["itens"])

@app.get("/api/inventario/meu")
@_requer_dono
def api_inventario_meu():
    """Retorna o inventário salvo pelo usuário (ou itens de exemplo se vazio)."""
    if ARQUIVO_MEU_INVENTARIO.is_file():
        try:
            with open(ARQUIVO_MEU_INVENTARIO, "r", encoding="utf-8") as f:
                itens = json.load(f)
                return jsonify({"ok": True, "itens": itens, "origem": "usuario"})
        except Exception:
            pass
    itens = e7_optimizer.get_sample_inventory()
    return jsonify({"ok": True, "itens": itens, "origem": "demonstracao"})


@app.post("/api/inventario/sync")
@_requer_dono
def api_inventario_sync():
    """Recebe e salva os equipamentos enviados pelo app companion desktop."""
    dados = request.get_json(silent=True) or {}
    itens = dados.get("itens")
    if not isinstance(itens, list):
        return jsonify({"erro": "o campo 'itens' deve ser uma lista de equipamentos"}), 400

    ARQUIVO_MEU_INVENTARIO.parent.mkdir(parents=True, exist_ok=True)
    _validar_itens(itens)
    # Troca atômica com re-tentativa: no Windows o `replace` puro falha com
    # PermissionError quando /api/inventario/meu está lendo o arquivo agora.
    e7_atomico.gravar_json(ARQUIVO_MEU_INVENTARIO, itens, allow_nan=False)

    return jsonify({"ok": True, "total": len(itens)})


# O caminho síncrono do otimizador é CPU puro (8^6 combinações levam ~6 s) e roda
# na própria thread da requisição; umas oito chamadas juntas ocupavam todas as
# threads do servidor e congelavam o site inteiro, estáticos incluídos. Duas de
# cada vez bastam: a busca assíncrona tem o próprio limite (`BuscaOcupada`).
_otimizador_sincrono = threading.BoundedSemaphore(2)
# A busca completa roda até provar o top-K enquanto a página acompanha, com
# teto de 10 min; fechada a página, a fila a cancela (e7_optimizer_jobs). Era
# sem limite, e o otimizador é aberto a quem não tem login: duas sessões que
# seguissem perguntando seguravam as duas vagas de busca completa para sempre.
# No prazo ela devolve o melhor que achou, marcado como busca incompleta.
SEGUNDOS_BUSCA_COMPLETA = 600.0


def _otimizador_ocupado():
    return jsonify({"erro": "o otimizador está ocupado — tente de novo em instantes"}), 429


@app.get("/api/otimizador/opcoes")
def api_otimizador_opcoes():
    """Vocabulário do otimizador: conjuntos, métricas e atributos principais.

    A tela monta os seletores a partir daqui em vez de repetir as listas em
    JavaScript — assim conjunto novo do jogo entra num lugar só.
    """
    return jsonify({
        "ok": True,
        "conjuntos": [
            {"chave": chave, "nome": nome, "pecas": pecas}
            for _, chave, nome, pecas, _, _, _ in e7_optimizer.CONJUNTOS
        ],
        "metricas": [
            {"chave": k, "nome": e7_optimizer.ROTULOS_METRICAS[k]}
            for k in e7_optimizer.METRICAS
        ],
        "atributos": [
            {"chave": k, "nome": v} for k, v in e7_optimizer.STAT_TRANSLATIONS.items()
        ],
        "main_por_slot": {
            slot: [{"chave": t, "nome": e7_optimizer.STAT_TRANSLATIONS.get(t, t)} for t in tipos]
            for slot, tipos in e7_optimizer.MAIN_POSSIVEL.items()
        },
        "nomes_slot": e7_optimizer.NOMES_SLOT,
        "limite_combinacoes": e7_optimizer.LIMITE_COMBINACOES,
    })


@app.post("/api/otimizador/buscar")
def api_otimizador_buscar():
    """Busca no modelo do Fribbels: filtra por mínimo/máximo e ordena por métrica.

    A build passa ou não passa, e o que sobra é ordenado. É o que permite
    varrer todas as combinações sem descartar peça por heurística. (A rota
    antiga, `/api/otimizador/calcular`, pontuava distância até a meta; saiu em
    12/2026, quando a tela já não a usava.)
    """
    dados = request.get_json(silent=True) or {}
    _validar_otimizador(dados)
    heroi = str(dados.get("heroi", "")).strip()
    if not heroi:
        return jsonify({"erro": "selecione um herói para otimizar"}), 400

    itens = dados.get("itens")
    if isinstance(itens, list) and itens:
        inventario = itens
    elif (session.get("autenticado") or _e_companion()) and ARQUIVO_MEU_INVENTARIO.is_file():
        try:
            with open(ARQUIVO_MEU_INVENTARIO, "r", encoding="utf-8") as f:
                inventario = json.load(f)
        except Exception:
            inventario = e7_optimizer.get_sample_inventory()
    else:
        inventario = e7_optimizer.get_sample_inventory()

    def _lista(chave):
        v = dados.get(chave)
        return [str(x) for x in v] if isinstance(v, list) else None

    mains = dados.get("mains_por_slot")
    if not isinstance(mains, dict):
        mains = None

    bonus = dados.get("heroi_bonus")
    heroi_bonus = None
    if isinstance(bonus, dict):
        heroi_bonus = {}
        for chave in e7_optimizer.BONUS_CAMPOS:
            try:
                heroi_bonus[chave] = float(bonus.get(chave) or 0)
            except (TypeError, ValueError):
                heroi_bonus[chave] = 0.0

    try:
        maximo = int(dados.get("max_resultados", 25))
    except (TypeError, ValueError):
        maximo = 25
    maximo = max(1, min(maximo, 100))

    opcoes = dict(
        filtros=dados.get("filtros") or {},
        ordenar_por=str(dados.get("ordenar_por") or "cp"),
        conjuntos_exigidos=_lista("conjuntos_exigidos"),
        conjuntos_excluidos=_lista("conjuntos_excluidos"),
        mains_por_slot=mains,
        itens_excluidos=_lista("itens_excluidos"),
        incluir_travados=bool(dados.get("incluir_travados", False)),
        apenas_nivel_maximo=bool(dados.get("apenas_nivel_maximo", False)),
        heroi_bonus=heroi_bonus,
        pecas_atuais=_lista("pecas_atuais"),
        incluir_equipados=dados.get("incluir_equipados", True),
        manter_atuais=dados.get("manter_atuais", False),
        herois_excluidos=_lista("herois_excluidos"),
        max_results=maximo,
    )
    # Busca completa: sem o prazo de 12 s, até provar o top-K ou dar o teto
    # de SEGUNDOS_BUSCA_COMPLETA. Mesma prioridade baixa e mesma fila de
    # threads da rápida.
    # Só com o núcleo compilado: o motor NumPy seguraria o GIL por minutos.
    completa = (dados.get("modo") == "completa" and bool(dados.get("assincrono"))
                and e7_optimizer_kernel.disponivel())
    if completa:
        opcoes["segundos"] = SEGUNDOS_BUSCA_COMPLETA
    if dados.get("assincrono"):
        dono=session.get("otimizador_dono")
        if not dono:
            dono=secrets.token_urlsafe(24)
            session["otimizador_dono"]=dono
        try:
            ident=buscas_otimizador.iniciar(dono,heroi,inventario,opcoes,completa=completa)
        except BuscaOcupada as exc:
            return jsonify({"erro":str(exc)}),429
        return jsonify({"ok":True,"id":ident,"estado":"executando"}),202
    if not _otimizador_sincrono.acquire(blocking=False):
        return _otimizador_ocupado()
    try:
        resultado = e7_optimizer.otimizar(heroi,inventario,**opcoes)
    finally:
        _otimizador_sincrono.release()
    if "erro" in resultado:
        return jsonify(resultado), 400
    return jsonify({"ok": True, "resultado": resultado})


@app.route("/api/otimizador/buscas/<ident>", methods=["GET", "DELETE"])
def api_otimizador_execucao(ident):
    dono=session.get("otimizador_dono")
    if request.method=="DELETE":
        if not buscas_otimizador.cancelar(dono,ident):
            return jsonify({"erro":"Busca não encontrada."}),404
        return jsonify({"ok":True})
    resultado=buscas_otimizador.obter(dono,ident)
    if resultado is None:
        return jsonify({"erro":"Busca encerrada ou não encontrada. Faça uma nova busca."}),404
    response=jsonify({"ok":True,**resultado})
    response.headers["Cache-Control"]="no-store"
    return response


@app.get("/api/gvg/defesas")
def api_gvg_defesas():
    """Lista as defesas cadastradas no GvG Meta Tracker com counters e winrates."""
    return _na_borda(jsonify({"ok": True, "defesas": e7_gvg.get_all_defenses()}), BORDA_GVG)


# Regra de abertura, lida do que a habilidade **de fato faz** — os `efeitos`
# que o compêndio marca em cada skill, não uma rotação escrita à mão. A ordem
# aqui é a prioridade: a primeira regra que casar é a sugestão.
#
# O raciocínio de cada uma: preparo do time vale mais que dano no primeiro
# turno (buff dado depois que o time já agiu não serve para nada); empurrar
# Prontidão adianta todo mundo; tirar buff da defesa antes do dano evita bater
# em escudo e imunidade; e debuff em área pega os três de uma vez. Sem nada
# disso, abre com o maior dano.
REGRAS_DE_ABERTURA = (
    ("cmn_non_attack_skill", True,
     "prepara o time sem gastar o turno atacando",
     "prepares the team without using turn to attack"),
    ("cmn_ab_up",            None,
     "empurra a Prontidão de Combate e adianta o time",
     "pushes Combat Readiness to advance team"),
    ("cmn_dispel",           None,
     "tira os buffs da defesa antes de bater",
     "strips enemy buffs before striking"),
    ("cmn_ab_down",          None,
     "atrasa a defesa antes que ela aja",
     "pushes back enemy team before they act"),
)


def _abertura_da_skill(skill: dict) -> tuple:
    """(prioridade, motivo) de usar esta habilidade primeiro. Menor = antes."""
    en = _idioma() == "en"
    ids = {e.get("id") for e in skill.get("efeitos") or []}
    tem_buff = bool(skill.get("buff"))
    tem_debuff = bool(skill.get("debuff"))

    for i, (efeito, exige_buff, motivo_pt, motivo_en) in enumerate(REGRAS_DE_ABERTURA):
        if efeito in ids and (exige_buff is None or tem_buff == exige_buff):
            return i, (motivo_en if en else motivo_pt)
    n = len(REGRAS_DE_ABERTURA)
    if tem_debuff and "cmn_aoe" in ids:
        return n, ("spreads debuffs to all three enemies at once" if en else "espalha debuff nos três de uma vez")
    if tem_debuff:
        return n + 1, ("applies debuff to target" if en else "aplica debuff no alvo")
    if "cmn_aoe" in ids:
        return n + 2, ("hits all three enemies at once" if en else "acerta os três de uma vez")
    return n + 3, ("highest damage skill in kit" if en else "maior dano do kit")


def _skill_de_abertura(nome_heroi: str) -> dict:
    """A habilidade com que este herói abre, e o porquê.

    Recarga não entra na escolha: no começo da luta tudo está pronto. Passiva
    fica de fora porque não é uma habilidade que se usa."""
    try:
        ficha = _ficha_do_heroi(nome_heroi)
    except Exception:
        return {}
    usaveis = [s for s in (ficha.get("habilidades") or []) if not s.get("passiva")]
    if not usaveis:
        return {}

    def chave(s):
        prioridade, _ = _abertura_da_skill(s)
        # empate vai para a habilidade mais alta: entre duas que fazem a mesma
        # coisa, a S3 faz mais
        return (prioridade, -(s.get("indice") or 0))

    escolhida = min(usaveis, key=chave)
    _, motivo = _abertura_da_skill(escolhida)
    return {
        "indice": escolhida.get("indice"),
        "nome": escolhida.get("nome") or "",
        "icone": escolhida.get("icone") or "",
        "recarga": escolhida.get("recarga") or 0,
        "alma_queima": bool(escolhida.get("alma_queima")),
        "motivo": motivo,
        "efeitos": [e.get("nome") for e in (escolhida.get("efeitos") or []) if e.get("nome")][:4],
        "buff": [b.get("nome") for b in (escolhida.get("buff") or []) if b.get("nome")][:3],
        "debuff": [d.get("nome") for d in (escolhida.get("debuff") or []) if d.get("nome")][:3],
    }


def _plano_de_abertura(ataque: list, defesa: list) -> list:
    """Quem age primeiro e com o quê, para os seis heróis da luta.

    A ordem sai da Prontidão de Combate observada no acervo (`e7_gvg_rta`); a
    habilidade sai do texto do compêndio. Só o lado do ataque ganha sugestão de
    skill — a defesa de GvG é IA, quem decide o que ela faz não é ninguém."""
    por_nome = {}
    for nome in list(ataque) + list(defesa):
        info = indice.herois.get(nome) or {}
        if info.get("code"):
            por_nome[info["code"]] = nome
    if not por_nome:
        return []

    linhas = []
    for item in e7_gvg_rta.ordem_de_turno(list(por_nome)):
        nome = por_nome.get(item["heroi"], item["heroi"])
        do_ataque = nome in ataque
        linha = {
            "heroi": nome,
            "lado": "ataque" if do_ataque else "defesa",
            "ordem": item["ordem"],
            "pc": item["pc"],
            "amostra": item["amostra"],
        }
        if do_ataque:
            linha["skill"] = _skill_de_abertura(nome)
        linhas.append(linha)
    return linhas


def _sugestao_do_rta(nomes: list) -> dict:
    """Palpite de counter tirado do acervo de RTA, com nome de herói de volta.

    O `e7_gvg_rta` trabalha em código porque o acervo é em código; a tela fala
    em nome. A tradução é aqui, não lá, para o módulo continuar testável sem
    depender do índice do painel."""
    codigos = {}
    for nome in nomes:
        info = indice.herois.get(nome) or {}
        if not info.get("code"):
            return {}
        codigos[info["code"]] = nome

    resultado = e7_gvg_rta.sugerir(list(codigos))
    if not resultado.get("ok") or not resultado.get("trios"):
        return {}

    por_codigo = _por_codigo()
    def batizar(codigo):
        return (por_codigo.get(codigo) or {}).get("name") or codigo

    for trio in resultado["trios"]:
        trio["herois"] = [batizar(c) for c in trio["herois"]]
        for det in trio["detalhe"]:
            det["heroi"] = batizar(det["heroi"])
            for alvo in det.get("contra", []):
                alvo["alvo"] = batizar(alvo["alvo"])
        trio["abertura"] = _plano_de_abertura(trio["herois"], nomes)
    return resultado


@app.get("/api/gvg/counters")
def api_gvg_counters():
    """Counters para uma defesa de 3 heróis.

    Duas origens, sempre separadas: `defesa` é relato de GvG de verdade e
    `rta` é palpite derivado do acervo de World Arena. Misturar os dois num
    número só seria a mesma mentira dos winrates inventados que estavam aqui
    antes — a tela precisa poder dizer de onde veio cada coisa."""
    h1 = request.args.get("h1", "").strip()
    h2 = request.args.get("h2", "").strip()
    h3 = request.args.get("h3", "").strip()
    if not (h1 and h2 and h3):
        return jsonify({"erro": "informe os 3 heróis da defesa (?h1=...&h2=...&h3=...)"}), 400

    encontrado = e7_gvg.find_defense_by_heroes([h1, h2, h3])
    resposta = {
        "ok": True,
        "encontrado": bool(encontrado),
        "counters": [],
        "rta": _sugestao_do_rta([h1, h2, h3]),
    }
    if encontrado:
        resposta["defesa"] = encontrado
    # a abertura sugerida sai no idioma de `?idioma=` (query, parte da chave)
    return _na_borda(jsonify(resposta), BORDA_GVG)


# Os botões "Venci / Fui Derrotado" da aba de GvG são de qualquer visitante, e
# é assim que tem que ser — o dado só existe se a comunidade reportar. Mas isso
# é um POST de escrita aberto num site que está na internet pelo túnel, então
# vale o mesmo cuidado do login: um teto por IP e nome de herói conferido
# contra o catálogo. Sem os dois, uma pessoa sozinha num laço escreve o winrate
# que quiser e ainda cria defesa com nome inventado.
# A conta é pela mesma chave do login (IPv6 agrupado pelo /64), com um teto
# global por hora para quem troca de rede e um teto de clientes lembrados.
LIMITE_RELATOS_GVG = 30          # por janela, por rede
LIMITE_RELATOS_GVG_GLOBAL = 300  # por janela, todos somados
JANELA_RELATOS_GVG = 3600        # uma hora
TETO_CLIENTES_GVG = 5000
_relatos_gvg = {}                # chave do cliente -> [instantes]
_relatos_gvg_globais = collections.deque()
_trava_relatos_gvg = threading.Lock()


def _pode_relatar_gvg(chave: str) -> bool:
    agora = time.time()
    with _trava_relatos_gvg:
        while _relatos_gvg_globais and agora - _relatos_gvg_globais[0] >= JANELA_RELATOS_GVG:
            _relatos_gvg_globais.popleft()
        if len(_relatos_gvg_globais) >= LIMITE_RELATOS_GVG_GLOBAL:
            return False
        if chave not in _relatos_gvg and len(_relatos_gvg) >= TETO_CLIENTES_GVG:
            for k in [k for k, ts in _relatos_gvg.items() if not ts or agora - ts[-1] >= JANELA_RELATOS_GVG]:
                del _relatos_gvg[k]
            if len(_relatos_gvg) >= TETO_CLIENTES_GVG:
                return False
        recentes = [t for t in _relatos_gvg.get(chave, []) if agora - t < JANELA_RELATOS_GVG]
        if len(recentes) >= LIMITE_RELATOS_GVG:
            _relatos_gvg[chave] = recentes
            return False
        recentes.append(agora)
        _relatos_gvg[chave] = recentes
        _relatos_gvg_globais.append(agora)
        return True


def _trio_valido(nomes) -> list:
    """Devolve os 3 nomes como o catálogo os escreve, ou lista vazia.

    Casa sem diferenciar maiúscula para o relato do app não morrer por causa
    de caixa, mas o que é gravado é sempre a grafia do catálogo — senão o
    mesmo trio entra duas vezes com grafias diferentes, que foi exatamente o
    que duplicou artefato na grade um tempo atrás."""
    if not isinstance(nomes, list) or len(nomes) != 3:
        return []
    oficial = {n.lower(): n for n in indice.herois}
    casados = [oficial.get(str(n).strip().lower()) for n in nomes]
    if any(c is None for c in casados) or len(set(casados)) != 3:
        return []
    return casados


@app.post("/api/gvg/submit")
def api_gvg_submit():
    """Registra uma batalha de GvG (enviada pelo app ou via feedback)."""
    dados = request.get_json(silent=True) or {}
    vitoria = dados.get("vitoria")
    if not isinstance(vitoria, bool):
        return jsonify({"erro": "'vitoria' deve ser true ou false"}), 400
    reporter = str(dados.get("reporter", "Web / App"))[:40]
    try:
        reporter.encode("utf-8")
    except UnicodeEncodeError:
        return jsonify({"erro": "'reporter' com caractere inválido"}), 400

    defesa = _trio_valido(dados.get("defesa"))
    ataque = _trio_valido(dados.get("ataque"))
    if not defesa or not ataque:
        return jsonify({"erro": "defesa e ataque devem ter 3 heróis diferentes, "
                                "com nome que exista no catálogo"}), 400

    if not _pode_relatar_gvg(_chave_login()):
        return jsonify({"erro": "muitos relatos seguidos — tente de novo mais tarde"}), 429

    try:
        res = e7_gvg.record_battle_result(defesa, ataque, vitoria, reporter)
    except e7_gvg.GvgCheio:
        return jsonify({"erro": "a lista de GvG está cheia; avise o dono do site"}), 507
    return jsonify(res)


@app.get("/api/garo/stats")
def api_garo_stats():
    """Retorna as estatísticas e séries temporais de gastos da loja do Garo."""
    periodo = request.args.get("periodo", "7d")
    start = request.args.get("start", "")
    end = request.args.get("end", "")
    try:
        e7_garo.validar_intervalo(start, end)
    except ValueError as erro:
        return jsonify({"erro": str(erro)}), 400
    dados = e7_garo.get_garo_analytics(periodo, start, end)
    return jsonify({"ok": True, "dados": dados})


@app.post("/api/garo/submit")
@_requer_dono
def api_garo_submit():
    """Registra uma sessão da loja informada pelo dono (painel ou token)."""
    dados = request.get_json(silent=True) or {}
    try:
        skystones = int(dados.get("skystones", 0))
        covenant_packs = int(dados.get("covenant_packs", 0))
        mystic_packs = int(dados.get("mystic_packs", 0))
        gold_spent = dados.get("gold_spent")
        if gold_spent is not None:
            gold_spent = int(gold_spent)
    except (ValueError, TypeError):
        return jsonify({"erro": "valores numéricos inválidos"}), 400

    notes = str(dados.get("notes", ""))
    res = e7_garo.record_shop_session(skystones, covenant_packs, mystic_packs, gold_spent, notes)
    return jsonify(res)


def _agendador():
    """Mantém o arquivo de partidas e as notas em dia sem depender de alguém
    com a aba aberta.

    O registro oficial de RTA só guarda as 100 últimas partidas: se ninguém
    sincronizar por tempo demais, partida some. Meia hora é folgado para quem
    joga RTA e é o mesmo intervalo que o site oficial permite a quem está
    logado.

    Cada tarefa tem o próprio horário. O laço dormia `SYNC_SEGUNDOS` (6 h)
    fixos entre uma volta e outra, e a conferência das notas, que é ancorada
    no relógio (`e7_patch_notes.intervalo_de_checagem`), só era olhada quando
    ele acordava: saía com até 6 h de atraso."""
    proxima_sync = 0.0
    proxima_nota = 0.0

    while True:
        sincronizar, conferir_notas, _ = _passo_do_agendador(time.time(), proxima_sync, proxima_nota)
        if sincronizar:
            try:
                novas = rodar(_sincronizar_jogador(), timeout=180)
                if novas:
                    print(f"⚔️  {novas} partida(s) nova(s) arquivada(s)")
            except Exception as e:
                print(f"⚠️  sincronização de RTA falhou: {e}")
            proxima_sync = time.time() + SYNC_SEGUNDOS

        if conferir_notas:
            try:
                resultado = rodar(_verificar_notas(), timeout=300)
                for item in resultado.get("novidades") or []:
                    print(f"📰 nota nova: {item['titulo']}")
            except Exception as e:
                print(f"⚠️  checagem de notas falhou: {e}")
            proxima_nota = time.time() + e7_patch_notes.intervalo_de_checagem()

        time.sleep(_passo_do_agendador(time.time(), proxima_sync, proxima_nota)[2])


# O laço nunca dorme menos que isto: uma tarefa que venceu "agora há pouco"
# espera a volta seguinte em vez de fazer o laço girar sem parar.
AGENDADOR_ESPERA_MINIMA = 30.0


def _passo_do_agendador(agora: float, proxima_sync: float, proxima_nota: float) -> tuple:
    """(sincronizar o jogador?, conferir as notas?, segundos a dormir).

    Vence o que já chegou na hora; o sono vai até o compromisso mais próximo
    dos dois, com o piso de `AGENDADOR_ESPERA_MINIMA`. Sem relógio nem rede
    aqui dentro: quem chama passa a hora e guarda os dois horários."""
    dormir = max(AGENDADOR_ESPERA_MINIMA, min(proxima_sync, proxima_nota) - agora)
    return agora >= proxima_sync, agora >= proxima_nota, dormir


async def _sincronizar_jogador():
    session = await _get_session()
    ident = await e7_gg.resolver(session, JOGADOR_PADRAO)
    return await e7_gg.sincronizar(session, ident, forcar=True)


async def _verificar_notas():
    return await e7_patch_notes.verificar(await _get_session())


def _aquecer_pve() -> None:
    """Abre o banco do PvE na subida do painel, para que índice novo e
    catálogo não fiquem por conta do primeiro visitante da aba."""
    try:
        e7_pve.catalog()
    except Exception as e:
        print(f"⚠️  não consegui preparar o banco do PvE: {e}")


def _porta_livre() -> bool:
    """No Windows dois processos conseguem escutar a mesma porta e as chamadas
    se dividem entre eles — foi assim que sobrou um painel velho respondendo
    metade dos pedidos. Melhor recusar a subir do que virar dois."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1) if hasattr(
            socket, "SO_EXCLUSIVEADDRUSE") else None
        try:
            s.bind((HOST, PORT))
            return True
        except OSError:
            return False


if __name__ == "__main__":
    if not _porta_livre():
        print(f"⛔ já existe um painel escutando em {HOST}:{PORT}. "
              f"Feche o outro antes de subir este.")
        sys.exit(1)

    preparar()
    e7_vigia.iniciar(_loop, _thread_do_laco)
    threading.Thread(target=_aquecer_pve, daemon=True, name="aquece-pve").start()
    threading.Thread(target=_agendador, daemon=True, name="agendador").start()
    print(f"🛠️  Painel em http://{HOST}:{PORT}")
    try:
        from waitress import serve
        # Os avisos do waitress (fila, limite de conexão) saíam sem horário, e
        # não dava para cruzar um pico com a rotina diária ou com uma visita.
        # O serve() chama basicConfig() sem argumentos, que não sobrescreve este.
        import logging
        logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
        print(f"🚀 Servidor WSGI Waitress ativo em http://{HOST}:{PORT}")
        # O cloudflared guarda até 100 conexões ociosas por 90 s, e o
        # connection_limit padrão do waitress (100) conta essas também: depois de
        # uma rajada (patch 8.7, 29/10/2026) o painel ficava ~90 s recusando
        # conexão nova com as threads paradas. No Windows o waitress usa
        # select(), que não passa de ~512 sockets — por isso 400, não mais.
        serve(app, host=HOST, port=PORT, threads=16, connection_limit=400)
    except Exception as e:
        print(f"⚠️ Waitress indisponível ({e}), rodando no servidor Flask...")
        app.run(host=HOST, port=PORT, debug=False, threaded=True)
