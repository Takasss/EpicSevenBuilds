"""Ficha mínima de heróis para os testes do otimizador (não é teste: o nome
não começa com test_).

O otimizador lê o status base do herói em cache/herodata.json, que vem do
Fribbels e fica fora do git. Numa cópia nova do repositório esse arquivo não
existe, e os testes do otimizador acabavam em "Herói 'Ran' não encontrado no
catálogo". Aqui, quem não tem o catálogo passa a ler só os heróis que os testes
usam, com os mesmos números do catálogo (tests/test_fixtures/herodata-mini.json).

Com o catálogo presente nada muda: o teste continua lendo o arquivo de verdade.
Para baixar o catálogo completo: py -3 scripts/warm_cache.py (precisa de rede).
"""
import contextlib
import json
import unittest
from pathlib import Path
from unittest.mock import patch

from e7 import e7_optimizer

FICHA = Path(__file__).resolve().parent / "test_fixtures" / "herodata-mini.json"
HEROIS = ("Ran", "Achates", "Abigail")


def _troca_se_faltar():
    """Devolve um patch (ainda parado) que completa o catálogo com a ficha
    mínima, ou None quando o catálogo em disco já tem todos os heróis."""
    if all(e7_optimizer.get_hero_base_stats(nome) for nome in HEROIS):
        return None
    ficha = json.loads(FICHA.read_text(encoding="utf-8"))
    # o que estiver em disco vale mais que a ficha
    junto = {**ficha, **e7_optimizer.get_herodata()}
    return patch.object(e7_optimizer, "get_herodata", lambda: junto)


def usar_se_faltar():
    """Para chamar no setUpModule: vale para o módulo de teste inteiro."""
    troca = _troca_se_faltar()
    if troca is not None:
        troca.start()
        unittest.addModuleCleanup(troca.stop)


@contextlib.contextmanager
def ficha_se_faltar():
    """Mesma coisa, só dentro de um `with` (para um teste isolado)."""
    troca = _troca_se_faltar()
    if troca is None:
        yield
    else:
        with troca:
            yield
