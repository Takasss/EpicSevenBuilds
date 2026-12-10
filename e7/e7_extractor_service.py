"""Authenticated, stateless decoding API for the site's Flask backend.

Captures, decoded documents and exports are not saved, cached or logged by
this service.

O decodificador não faz parte do repositório público: numa instalação sem ele
a API responde "decoder_unavailable" e o resto do site funciona igual.
"""
import argparse
from collections import deque
import hashlib
import json
import os
from pathlib import Path
import secrets
import threading
import time

from flask import Blueprint, jsonify, request
from werkzeug.exceptions import BadRequest, RequestEntityTooLarge

from app_desktop.extractor_io import ROOT, write_json
from app_desktop.extractor_protocol import CONTENT_TYPE, MAX_BODY_BYTES, decode_capture

DEFAULT_TOKENS = ROOT / "cache" / "extractor_server_tokens.json"
TOKEN_LOCK = threading.Lock()


try:
    # O adaptador do decodificador fica fora do repositório público.
    from app_desktop.extractor_servidor import AccountDecoder, DecoderUnavailable, IncompleteCapture
except ImportError:
    class DecoderUnavailable(Exception):
        pass

    class IncompleteCapture(Exception):
        pass

    class AccountDecoder:
        """Instalação sem o decodificador: a API responde decoder_unavailable."""

        def ready(self):
            return False

        def decode(self, blocks):
            raise DecoderUnavailable()


def read_tokens(path):
    try:
        if path.stat().st_size > 1024 * 1024:
            return {}
        records = json.loads(path.read_text(encoding="utf-8"))
        return records if isinstance(records, dict) else {}
    except (OSError, ValueError, RecursionError):
        return {}


def create_blueprint(decoder=None, tokens_path=None, now=time.time):
    decoder = decoder or AccountDecoder()
    blueprint = Blueprint("extractor_api", __name__, url_prefix="/api/extractor")
    slots = threading.BoundedSemaphore(1)
    rate_lock, attempts = threading.Lock(), {}

    def reply(data, code=200, retry=None):
        response = jsonify(data)
        response.status_code = code
        response.headers["Cache-Control"] = "no-store, private"
        response.headers["Pragma"] = "no-cache"
        response.headers["X-Content-Type-Options"] = "nosniff"
        if retry:
            response.headers["Retry-After"] = str(retry)
        return response

    def authorize():
        header = request.headers.get("Authorization", "")
        if not header.startswith("Bearer ") or not 39 <= len(header) <= 135:
            return None
        digest = hashlib.sha256(header[7:].encode("utf-8")).hexdigest()
        path = Path(tokens_path or os.environ.get("EPIC7_EXTRACTOR_TOKENS_FILE") or DEFAULT_TOKENS)
        records = read_tokens(path)
        record = records.get(digest)
        if not isinstance(record, dict) or record.get("revoked") is not False:
            return None
        expiry = record.get("expiresAt")
        if type(expiry) not in (float, int) or not now() < expiry:
            return None
        return digest

    @blueprint.before_request
    def guard():
        identity = authorize()
        if identity is None:
            return reply({"error": "unauthorized"}, 401)
        if request.endpoint == "extractor_api.decode":
            with rate_lock:
                current = now()
                for key in list(attempts):
                    if not attempts[key] or attempts[key][-1] <= current - 60:
                        del attempts[key]
                history = attempts.setdefault(identity, deque())
                while history and history[0] <= current - 60:
                    history.popleft()
                if len(history) >= 10:
                    return reply({"error": "rate_limited"}, 429, 15)
                history.append(current)

    @blueprint.get("/status")
    def status():
        if not decoder.ready():
            return reply({"error": "decoder_unavailable"}, 409)
        return reply({"status": "ready", "protocolVersion": 1, "maxCaptureBytes": MAX_BODY_BYTES})

    @blueprint.post("/decode")
    def decode():
        if request.mimetype != CONTENT_TYPE or request.headers.get("Content-Encoding", "identity") != "identity":
            return reply({"error": "unsupported_capture_format"}, 415)
        length = request.content_length
        if length is None:
            return reply({"error": "content_length_required"}, 411)
        if length > MAX_BODY_BYTES:
            return reply({"error": "capture_too_large"}, 413)
        if not slots.acquire(blocking=False):
            return reply({"error": "busy"}, 503, 10)
        try:
            # cache=False prevents Flask retaining an extra body copy. No disk.
            blocks = decode_capture(request.get_data(cache=False))
            result = decoder.decode(blocks)
            return reply({"status": "complete", "export": result})
        except IncompleteCapture:
            return reply({"status": "waiting"}, 202)
        except DecoderUnavailable:
            return reply({"error": "decoder_unavailable"}, 409)
        except RequestEntityTooLarge:
            return reply({"error": "capture_too_large"}, 413)
        except (BadRequest, ValueError, TypeError, KeyError, IndexError, RecursionError, OverflowError):
            return reply({"error": "invalid_capture"}, 400)
        except Exception:
            # Do not put payloads, identifiers, paths or tracebacks in responses
            # or logs. An unexpected failure can be investigated with fixtures.
            return reply({"error": "decode_failed"}, 500)
        finally:
            slots.release()

    return blueprint


def provision(server_url, name, output, days=30, tokens_path=DEFAULT_TOKENS):
    from app_desktop.extractor_remote import normalize_url
    server_url = normalize_url(server_url)
    if not name or len(name) > 80 or not 1 <= days <= 365:
        raise ValueError("Nome e validade da chave inválidos.")
    token = secrets.token_urlsafe(32)
    digest = hashlib.sha256(token.encode()).hexdigest()
    with TOKEN_LOCK:
        records = read_tokens(Path(tokens_path))
        if len(records) >= 2000:
            raise ValueError("Limite de chaves atingido. Remova chaves expiradas.")
        records[digest] = {"name": name, "expiresAt": int(time.time()) + days * 86400, "revoked": False}
        write_json(tokens_path, records)
        # The only plaintext token is in the user's private config file.
        write_json(output, {"serverUrl": server_url, "token": token})


def main():
    parser = argparse.ArgumentParser(description="Administrar acesso ao extrator do site.")
    parser.add_argument("--tokens-file", type=Path, default=Path(os.environ.get("EPIC7_EXTRACTOR_TOKENS_FILE") or DEFAULT_TOKENS))
    sub = parser.add_subparsers(dest="command", required=True)
    issue = sub.add_parser("provision", help="Criar configuração privada para um usuário")
    issue.add_argument("--server-url", required=True)
    issue.add_argument("--name", required=True)
    issue.add_argument("--output", required=True, type=Path)
    issue.add_argument("--days", type=int, default=30)
    revoke = sub.add_parser("revoke", help="Revogar todas as chaves de um nome")
    revoke.add_argument("--name", required=True)
    args = parser.parse_args()
    if args.command == "provision":
        if args.output.exists():
            parser.error("O arquivo de saída já existe. Escolha outro caminho.")
        provision(args.server_url, args.name, args.output, args.days, args.tokens_file)
        print(f"Configuração privada criada em {args.output}. Não publique nem inclua no pacote público.")
    else:
        records = read_tokens(args.tokens_file)
        count = 0
        for record in records.values():
            if isinstance(record, dict) and record.get("name") == args.name:
                record["revoked"] = True
                count += 1
        write_json(args.tokens_file, records)
        print(f"Chaves revogadas: {count}.")


if __name__ == "__main__":
    main()
