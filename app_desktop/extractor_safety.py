"""Conservative destination checks; never open game files for writing."""
import os
from pathlib import Path


PROTECTED_NAMES = {"epicseven", "stove", "smilegate", "supercreative",
                   "windows", "programfiles", "programfiles(x86)"}
GAME_MARKERS = ("EpicSeven.exe", "data.pack")


def json_destination(value):
    original = Path(value).absolute()
    # Reject alternate data streams as well as executable/config formats.
    if any(":" in part for part in original.parts if part != original.anchor):
        raise ValueError("O destino não pode conter um fluxo alternativo de arquivo.")
    if original.is_symlink():
        raise ValueError("O destino não pode ser um link para outro arquivo.")
    path = original.resolve()
    if original.suffix.lower() != ".json" or path.suffix.lower() != ".json":
        raise ValueError("O extrator só pode salvar arquivos .json.")
    for directory in path.parents:
        name = directory.name.casefold().replace(" ", "").replace("-", "").replace("_", "")
        if name in PROTECTED_NAMES or any((directory / marker).is_file() for marker in GAME_MARKERS):
            raise ValueError("Não é permitido gravar na pasta do jogo, launcher ou sistema.")
    for setting in ("EPIC7_GAME_EXE", "EPIC7_EXTRACTOR_GAME_EXE"):
        if os.environ.get(setting):
            game_dir = Path(os.environ[setting]).resolve().parent
            if path.is_relative_to(game_dir):
                raise ValueError("Não é permitido gravar na pasta configurada do jogo.")
    return path
