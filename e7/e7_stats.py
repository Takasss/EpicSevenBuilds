"""
Contagem de uso do bot — apenas números agregados.

Guarda só totais por hora: quantas consultas, de quais personagens e em quais
servidores. Nada de identificar usuários, nem conteúdo de mensagem: isso
manteria o registro incompatível com a política de privacidade publicada.

O bot escreve e o painel lê (processos separados), então a gravação é atômica,
igual ao overrides.json.
"""

import json
import threading
import time
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

from e7 import e7_atomico

STATS_PATH = Path(__file__).resolve().parent.parent / "data" / "estatisticas.json"

JANELA_HORAS = 24        # o que o painel mostra
RETENCAO_HORAS = 48      # o que fica no disco (margem para fuso/atraso)
INTERVALO_GRAVACAO = 15  # segundos entre gravações, para não escrever a cada consulta

# Guardamos sempre em UTC (não muda com horário de verão nem com o fuso da
# máquina); a conversão para Brasília acontece só na hora de exibir.
FUSO_EXIBICAO = timezone(timedelta(hours=-3))

_memoria = None
_ultima_gravacao = 0.0
_sujo = False

# A gravação periódica roda em outra thread: sem trava o json.dump percorria o
# dicionário enquanto `registrar` acrescentava uma chave.
_trava = threading.RLock()


def _hora_atual() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H")


def _carregar() -> dict:
    global _memoria
    if _memoria is not None:
        return _memoria
    try:
        with open(STATS_PATH, "r", encoding="utf-8") as f:
            dados = json.load(f)
        _memoria = dados if isinstance(dados, dict) else {}
    except (OSError, json.JSONDecodeError):
        _memoria = {}
    _memoria.setdefault("horas", {})
    return _memoria


def _podar(dados: dict) -> None:
    limite = (datetime.now(timezone.utc) - timedelta(hours=RETENCAO_HORAS)).strftime("%Y-%m-%dT%H")
    for hora in [h for h in dados["horas"] if h < limite]:
        del dados["horas"][hora]


def _gravar(forcar: bool = False) -> None:
    global _ultima_gravacao, _sujo
    with _trava:
        if not _sujo:
            return
        agora = time.time()
        if not forcar and agora - _ultima_gravacao < INTERVALO_GRAVACAO:
            return

        dados = _carregar()
        _podar(dados)
        try:
            e7_atomico.gravar_json(STATS_PATH, dados)
            _ultima_gravacao = agora
            _sujo = False
        except OSError:
            pass


def registrar(personagem: str, servidor_id=None, servidor_nome=None) -> None:
    """Uma consulta a um personagem (comando ou clique numa variação)."""
    global _sujo
    with _trava:
        dados = _carregar()
        balde = dados["horas"].setdefault(
            _hora_atual(), {"total": 0, "personagens": {}, "servidores": {}}
        )

        balde["total"] += 1
        balde["personagens"][personagem] = balde["personagens"].get(personagem, 0) + 1

        chave = str(servidor_id) if servidor_id else "dm"
        reg = balde["servidores"].setdefault(chave, {"nome": servidor_nome or "Mensagem direta", "n": 0})
        reg["n"] += 1
        if servidor_nome:
            reg["nome"] = servidor_nome     # nome pode mudar; guarda o mais recente

        _sujo = True
        _gravar()
        pendente = _sujo
    if pendente:
        _gravador.garantir()


def encerrar() -> None:
    """Grava o que estiver pendente (chamado no desligamento do bot)."""
    _gravar(forcar=True)


# O bot é morto pelo supervisor (sem atexit), então o que o intervalo mínimo de
# `registrar` segurou sai daqui: a cada 10 s, só se houver pendência.
_gravador = e7_atomico.GravadorPeriodico(
    "estatisticas", lambda: _sujo, lambda: _gravar(forcar=True), intervalo=10.0)


def resumo(janela_horas: int = JANELA_HORAS) -> dict:
    """Agregados da janela, lidos do disco — usado pelo painel."""
    try:
        dados = json.loads(e7_atomico.ler_texto(STATS_PATH))
    except (OSError, ValueError):
        dados = {"horas": {}}
    horas = dados.get("horas", {})

    agora = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    chaves = [(agora - timedelta(hours=i)).strftime("%Y-%m-%dT%H") for i in range(janela_horas - 1, -1, -1)]

    por_hora, total = [], 0
    personagens = defaultdict(int)
    servidores = {}

    for chave in chaves:
        balde = horas.get(chave) or {}
        n = balde.get("total", 0)
        total += n

        hora_local = (
            datetime.strptime(chave, "%Y-%m-%dT%H")
            .replace(tzinfo=timezone.utc)
            .astimezone(FUSO_EXIBICAO)
            .strftime("%H")
        )
        por_hora.append({"hora": hora_local, "n": n})

        for nome, qtd in (balde.get("personagens") or {}).items():
            personagens[nome] += qtd
        for sid, reg in (balde.get("servidores") or {}).items():
            atual = servidores.setdefault(sid, {"nome": reg.get("nome", "?"), "n": 0})
            atual["n"] += reg.get("n", 0)
            if reg.get("nome"):
                atual["nome"] = reg["nome"]

    top_personagens = sorted(
        ({"nome": n, "n": q} for n, q in personagens.items()), key=lambda x: -x["n"]
    )[:8]
    top_servidores = sorted(servidores.values(), key=lambda x: -x["n"])[:8]

    return {
        "total": total,
        "janela_horas": janela_horas,
        "por_hora": por_hora,
        "top_personagens": top_personagens,
        "top_servidores": top_servidores,
    }
