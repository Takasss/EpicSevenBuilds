"""HTTPS client: sends copies to the configured backend, never to the game."""
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request

from .extractor_io import CONFIG_PATH, read_json, validate_export
from .extractor_protocol import CONTENT_TYPE, encode_capture

MAX_RESPONSE_BYTES = 48 * 1024 * 1024
TOKEN_PATTERN = re.compile(r"[A-Za-z0-9_-]{32,128}\Z")
DEFAULT_SERVER_URL = "https://epicseven.takinhaflix.com"


class WaitingForLogin(Exception):
    pass


class TemporaryServerError(Exception):
    def __init__(self, message, retry_after=10):
        super().__init__(message)
        self.retry_after = max(8, min(60, retry_after))


def normalize_url(url):
    url = str(url).strip().rstrip("/")
    parsed = urllib.parse.urlsplit(url)
    try:
        parsed.port
    except ValueError:
        raise ValueError("Porta do servidor inválida.") from None
    if (not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment
            or parsed.path not in ("", "/") or any(c.isspace() for c in url)):
        raise ValueError("Informe somente a origem do servidor, como https://seu-site.com.")
    if parsed.scheme != "https" and not (parsed.scheme == "http" and parsed.hostname in ("127.0.0.1", "::1", "localhost")):
        raise ValueError("Use HTTPS. HTTP só é permitido para testes neste computador.")
    return url


def load_settings():
    settings = read_json(CONFIG_PATH) if CONFIG_PATH.is_file() else {}
    if not isinstance(settings, dict):
        raise ValueError("Configuração do servidor inválida.")
    return {"serverUrl": settings.get("serverUrl", DEFAULT_SERVER_URL), "token": settings.get("token", "")}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward captures or credentials to another origin.


class RemoteDecoder:
    def __init__(self, server_url, token, timeout=20):
        self.url = normalize_url(server_url)
        if not isinstance(token, str) or not TOKEN_PATTERN.fullmatch(token):
            raise ValueError("Informe uma chave válida do extrator, fornecida pelo administrador do site.")
        self.token, self.timeout = token, timeout
        # HTTPS uses certificate verification. Ignore ambient proxy settings,
        # which could otherwise send account payloads to an unexpected proxy.
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    @classmethod
    def from_settings(cls):
        settings = load_settings()
        return cls(settings["serverUrl"], settings["token"])

    def request(self, path, body=None):
        request = urllib.request.Request(self.url + "/api/extractor/" + path, data=body,
            headers={"Authorization": "Bearer " + self.token, "Content-Type": CONTENT_TYPE,
                     "Accept": "application/json", "User-Agent": "E7Extractor/2"})
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                if response.headers.get_content_type() != "application/json":
                    raise ValueError("O servidor retornou uma resposta incompatível.")
                data = response.read(MAX_RESPONSE_BYTES + 1)
                if len(data) > MAX_RESPONSE_BYTES:
                    raise ValueError("Resposta do servidor acima do limite.")
                try:
                    result = json.loads(data, parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
                except (ValueError, RecursionError):
                    raise ValueError("JSON inválido retornado pelo servidor.") from None
                if not isinstance(result, dict):
                    raise ValueError("Resposta do servidor inválida.")
                return response.status, result
        except urllib.error.HTTPError as exc:
            code = exc.code
            retry = exc.headers.get("Retry-After", "10")
            exc.close()
            if code in (401, 403):
                raise ValueError("Chave do extrator inválida, expirada ou revogada. Confira Servidor.") from None
            if code in (429, 502, 503, 504):
                raise TemporaryServerError("Servidor ocupado ou indisponível; a captura continua.",
                                           int(retry) if retry.isdigit() else 10) from None
            if code == 409:
                raise ValueError("O servidor precisa das tabelas do jogo atualizadas. Contate o administrador.") from None
            if 300 <= code < 400:
                raise ValueError("Redirecionamento recusado. Configure o endereço HTTPS final do servidor.") from None
            raise ValueError(f"O servidor recusou a operação (HTTP {code}). Confira a configuração.") from None
        except (urllib.error.URLError, TimeoutError, socket.timeout, ConnectionError, OSError):
            raise TemporaryServerError("Sem resposta do servidor; a captura continua e o envio será repetido.") from None

    def check_ready(self):
        status, data = self.request("status")
        if status != 200 or data.get("protocolVersion") != 1 or data.get("status") != "ready":
            raise ValueError("O servidor não está pronto para decodificar capturas.")

    def decode(self, blocks):
        status, data = self.request("decode", encode_capture(blocks))
        if status == 202 and data.get("status") == "waiting":
            raise WaitingForLogin("Servidor aguardando o login completo. Continue até o saguão.")
        if status != 200 or data.get("status") != "complete":
            raise ValueError("Resposta de decodificação incompatível.")
        return validate_export(data.get("export"))
