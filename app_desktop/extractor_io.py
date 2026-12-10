"""Client-side JSON storage. No game files, catalogs or decoder imports."""
from datetime import datetime
import json
import os
from pathlib import Path
import sys
import tempfile
import threading

from .extractor_safety import json_destination

def storage_root():
    if getattr(sys, "frozen", False):
        # A one-file bundle extracts code into a temporary directory. Account
        # files must survive exit and must never become part of the shared ZIP.
        local = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        return local / "EpicSevenBuilds" / "Extrator"
    return Path(__file__).resolve().parent.parent


def configuration_path(root):
    if getattr(sys, "frozen", False):
        supplied = Path(sys.executable).resolve().parent / "acesso.json"
        if supplied.is_file():
            return supplied
    return root / "cache" / "extractor_client.json"


ROOT = storage_root()
OUTPUT_ROOT = ROOT / "cache" / "extractor_runs"
CONFIG_PATH = configuration_path(ROOT)
_JSON_COMMIT_LOCK = threading.Lock()
MAX_JSON_BYTES = 48 * 1024 * 1024


def read_json(path):
    with Path(path).open("rb") as file:
        data = file.read(MAX_JSON_BYTES + 1)
    if len(data) > MAX_JSON_BYTES:
        raise ValueError("Arquivo JSON acima do limite de leitura (48 MB).")
    try:
        return json.loads(data.decode("utf-8-sig"),
                          parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
    except (UnicodeError, ValueError, RecursionError):
        raise ValueError("Arquivo JSON inválido.") from None


def write_json(path, data):
    path = json_destination(path)
    encoded = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = None
    try:
        with tempfile.NamedTemporaryFile(mode="wb", dir=path.parent,
                                         prefix=path.name + ".", suffix=".tmp", delete=False) as file:
            temp = Path(file.name)
            file.write(encoded)
        with _JSON_COMMIT_LOCK:
            if json_destination(path) != path:
                raise ValueError("O destino mudou durante a gravação.")
            temp.replace(path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def save_export_copy(source, destination):
    """Save validated JSON, rather than copying bytes to any requested filename."""
    target = json_destination(destination)
    if target == Path(source).resolve():
        return target
    if target.exists():
        # A save dialog may point to another application's configuration.
        # Replace only a previous account export with this supported schema.
        validate_export(read_json(target))
    write_json(target, validate_export(read_json(source)))
    return target


def validate_export(export):
    if not isinstance(export, dict) or export.get("schemaVersion") != 1:
        raise ValueError("O servidor não retornou um JSON de conta compatível.")
    for key in ("summary", "coverage", "source", "inventory"):
        if not isinstance(export.get(key), dict):
            raise ValueError("O JSON de conta está incompleto.")
    for key in ("heroes", "items", "artifacts", "exclusiveEquipment", "otherItems"):
        if not isinstance(export.get(key), list) or any(not isinstance(x, dict) for x in export[key]):
            raise ValueError("O JSON de conta está incompleto.")
    if not isinstance(export.get("warnings"), list):
        raise ValueError("O JSON de conta está incompleto.")
    for key in ("units", "equipment", "artifacts", "exclusiveEquipment", "equippedArtifacts"):
        value = export["summary"].get(key)
        if type(value) is not int or value < 0:
            raise ValueError("Contagens inválidas no JSON de conta.")
    return export


def save_export(export, capture_stats=None, output=None):
    validate_export(export)
    if capture_stats is not None:
        export["source"]["captureStats"] = capture_stats
    directory = Path(output) if output else OUTPUT_ROOT / datetime.now().strftime("%Y%m%d_%H%M%S_%f")
    write_json(directory / "conta.json", export)
    write_json(directory / "resumo.json", {key: export[key] for key in ("summary", "coverage", "warnings")})
    return directory / "conta.json", export
