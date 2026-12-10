"""Nomes de conjuntos oficiais compartilhados, sem depender do catálogo remoto."""
from functools import lru_cache
import json
from pathlib import Path

PATH = Path(__file__).resolve().parents[1] / "translations/stove_pt.json"
ALIASES = {"set_warfare": "set_opener", "set_pursuit": "set_chase",
           "set_weakening": "set_weak", "set_fervor": "set_might"}


@lru_cache(maxsize=1)
def _sets(stamp):
    data = json.loads(PATH.read_text(encoding="utf-8"))
    names = data.get("conjuntos", {})
    return {**names, **{key: names[value] for key, value in ALIASES.items() if value in names}}


def sets_pt():
    try:
        return _sets(PATH.stat().st_mtime_ns)
    except FileNotFoundError:
        return {}


@lru_cache(maxsize=1)
def _expedition_bosses(stamp):
    return json.loads(PATH.read_text(encoding="utf-8")).get("chefes_expedicao", {})


def expedition_bosses_pt():
    try:
        return _expedition_bosses(PATH.stat().st_mtime_ns)
    except FileNotFoundError:
        return {}
