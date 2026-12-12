"""
Módulo de Estatísticas e Métricas da Loja do Garo (Secret Shop Analytics) para Epic Seven.

Responsável por:
- Registrar sessões da loja anotadas pelo jogador (skystones gastas, tiros e ouro).
- Calcular métricas consolidadas com filtros de tempo (7 dias, 1 mês, período total).
- Fornecer séries temporais para gráficos e histórico detalhado na web.
"""

from __future__ import annotations
import copy
import json
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, List, Optional, Any

from e7 import e7_atomico

ARQUIVO_GARO = Path(__file__).resolve().parent.parent / "cache" / "garo_analytics.json"

# Custo oficial dos itens na loja do Garo
CUSTO_OURO_COVENANT = 184000   # 184.000 de Ouro por pacote de 5 Marcadores
CUSTO_OURO_MYSTIC = 280000     # 280.000 de Ouro por pacote de 50 Medalhas Místicas
SKYSTONE_POR_ROLL = 3          # 3 Pedras do Céu por rolagem

# Sessões históricas realistas de demonstração
SESSOES_SEMENTE = [
    {
        "id": "garo_01",
        "timestamp": time.time() - 86400 * 6,
        "date": (datetime.now() - timedelta(days=6)).strftime("%Y-%m-%d"),
        "skystones_spent": 450,
        "refreshes": 150,
        "covenant_packs": 7,      # 35 Marcadores
        "mystic_packs": 2,        # 100 Medalhas
        "gold_spent": (7 * CUSTO_OURO_COVENANT) + (2 * CUSTO_OURO_MYSTIC),
        "notes": "Sessão de exemplo",
    },
    {
        "id": "garo_02",
        "timestamp": time.time() - 86400 * 4,
        "date": (datetime.now() - timedelta(days=4)).strftime("%Y-%m-%d"),
        "skystones_spent": 900,
        "refreshes": 300,
        "covenant_packs": 14,     # 70 Marcadores
        "mystic_packs": 4,        # 200 Medalhas
        "gold_spent": (14 * CUSTO_OURO_COVENANT) + (4 * CUSTO_OURO_MYSTIC),
        "notes": "Rolagem pré-banner limitado",
    },
    {
        "id": "garo_03",
        "timestamp": time.time() - 86400 * 2,
        "date": (datetime.now() - timedelta(days=2)).strftime("%Y-%m-%d"),
        "skystones_spent": 600,
        "refreshes": 200,
        "covenant_packs": 9,      # 45 Marcadores
        "mystic_packs": 3,        # 150 Medalhas
        "gold_spent": (9 * CUSTO_OURO_COVENANT) + (3 * CUSTO_OURO_MYSTIC),
        "notes": "Sessão noturna rápida",
    },
    {
        "id": "garo_04",
        "timestamp": time.time() - 86400 * 1,
        "date": (datetime.now() - timedelta(days=1)).strftime("%Y-%m-%d"),
        "skystones_spent": 750,
        "refreshes": 250,
        "covenant_packs": 12,     # 60 Marcadores
        "mystic_packs": 3,        # 150 Medalhas
        "gold_spent": (12 * CUSTO_OURO_COVENANT) + (3 * CUSTO_OURO_MYSTIC),
        "notes": "Sessão do dia de GvG",
    },
]

def _carregar_garo_db(estrito: bool = False) -> List[dict]:
    """`estrito` é para quem vai gravar em seguida: arquivo ilegível vira erro
    em vez da lista de exemplo, que seria gravada por cima das sessões reais.
    A lista de exemplo sai sempre em cópia, para ninguém somar sessão nela."""
    if not ARQUIVO_GARO.is_file():
        ARQUIVO_GARO.parent.mkdir(parents=True, exist_ok=True)
        with open(ARQUIVO_GARO, "w", encoding="utf-8") as f:
            json.dump(SESSOES_SEMENTE, f, ensure_ascii=False, indent=2)
        return copy.deepcopy(SESSOES_SEMENTE)

    try:
        return json.loads(e7_atomico.ler_texto(ARQUIVO_GARO))
    except Exception:
        if estrito:
            raise
        return copy.deepcopy(SESSOES_SEMENTE)

def _salvar_garo_db(dados: List[dict]) -> None:
    e7_atomico.gravar_json(ARQUIVO_GARO, dados, indent=2)

def record_shop_session(
    skystones: int,
    covenant_packs: int,
    mystic_packs: int,
    gold_spent: Optional[int] = None,
    notes: str = "",
) -> dict:
    """Registra uma sessão da loja informada pelo dono (painel ou token)."""
    db = _carregar_garo_db(estrito=True)
    agora = time.time()
    dt_str = datetime.fromtimestamp(agora).strftime("%Y-%m-%d")
    
    if gold_spent is None or gold_spent <= 0:
        gold_spent = (covenant_packs * CUSTO_OURO_COVENANT) + (mystic_packs * CUSTO_OURO_MYSTIC)

    nova_sessao = {
        "id": f"sess_{int(agora)}",
        "timestamp": agora,
        "date": dt_str,
        "skystones_spent": skystones,
        "refreshes": skystones // SKYSTONE_POR_ROLL,
        "covenant_packs": covenant_packs,
        "mystic_packs": mystic_packs,
        "gold_spent": gold_spent,
        "notes": notes or "Registro manual",
    }
    db.append(nova_sessao)
    _salvar_garo_db(db)
    return {"ok": True, "sessao": nova_sessao}

def _timestamp_do_dia(texto: str, campo: str) -> float:
    try:
        dia = datetime.strptime(texto, "%Y-%m-%d")
    except (TypeError, ValueError):
        raise ValueError(f"'{campo}' deve ser uma data no formato AAAA-MM-DD") from None
    try:
        return dia.timestamp()
    except (OSError, OverflowError, ValueError):
        # No Windows, `timestamp()` de data local fora de 1970..3000 levanta
        # OSError; a conta em UTC basta para comparar com sessões reais.
        return (dia - datetime(1970, 1, 1)).total_seconds()


def validar_intervalo(start_date: str = "", end_date: str = "") -> tuple:
    """(início, fim) em timestamp, ou None no lado não informado. O fim cobre
    o dia inteiro. Levanta ValueError para data inválida ou início > fim."""
    inicio = _timestamp_do_dia(start_date, "start") if start_date else None
    fim = _timestamp_do_dia(end_date, "end") + 86399 if end_date else None
    if inicio is not None and fim is not None and inicio > fim:
        raise ValueError("'start' não pode ser depois de 'end'")
    return inicio, fim


def get_garo_analytics(periodo: str = "7d", start_date: str = "", end_date: str = "") -> dict:
    """
    Retorna as estatísticas consolidadas da loja com base no filtro de tempo:
    - '7d': últimos 7 dias
    - '30d': último 1 mês
    - 'total': histórico completo
    - custom: intervalo definido por start_date e end_date (YYYY-MM-DD)
    """
    # Data inválida ou início depois do fim levanta ValueError (a rota
    # responde 400) em vez de ser ignorada e devolver o histórico inteiro.
    ts_inicio, ts_fim = validar_intervalo(start_date, end_date)
    db = _carregar_garo_db()
    agora = time.time()

    # Define o corte temporal
    timestamp_corte = 0.0
    if periodo == "7d":
        timestamp_corte = agora - (86400 * 7)
    elif periodo == "30d":
        timestamp_corte = agora - (86400 * 30)
    elif periodo == "custom" and ts_inicio is not None:
        timestamp_corte = ts_inicio

    filtrados = []
    for s in db:
        ts = s.get("timestamp", 0)
        if ts >= timestamp_corte:
            if periodo == "custom" and ts_fim is not None and ts > ts_fim:
                continue
            filtrados.append(s)

    total_skystones = sum(s.get("skystones_spent", 0) for s in filtrados)
    total_refreshes = sum(s.get("refreshes", 0) for s in filtrados)
    total_cov_packs = sum(s.get("covenant_packs", 0) for s in filtrados)
    total_cov_bookmarks = total_cov_packs * 5
    total_mys_packs = sum(s.get("mystic_packs", 0) for s in filtrados)
    total_mys_medals = total_mys_packs * 50
    total_gold = sum(s.get("gold_spent", 0) for s in filtrados)

    # Médias de eficiência
    ss_per_cov = round(total_skystones / total_cov_packs, 1) if total_cov_packs > 0 else 0
    ss_per_mys = round(total_skystones / total_mys_packs, 1) if total_mys_packs > 0 else 0

    # Comparativo com a loja oficial direta (950 SS = 50 Bookmarks = 10 pacotes)
    # Na loja comum, cada 95 SS dá 1 pacote de covenant e zero místicos.
    cov_na_loja_comum = (total_skystones // 95) if total_skystones > 0 else 0
    vantagem_cov = total_cov_packs - cov_na_loja_comum

    # Agrupamento diário para o gráfico
    agrupado_por_dia: Dict[str, dict] = {}
    for s in filtrados:
        d = s.get("date", "")
        if not d:
            continue
        if d not in agrupado_por_dia:
            agrupado_por_dia[d] = {
                "date": d,
                "skystones": 0,
                "covenants": 0,
                "mystics": 0,
                "gold": 0,
            }
        agrupado_por_dia[d]["skystones"] += s.get("skystones_spent", 0)
        agrupado_por_dia[d]["covenants"] += s.get("covenant_packs", 0) * 5
        agrupado_por_dia[d]["mystics"] += s.get("mystic_packs", 0) * 50
        agrupado_por_dia[d]["gold"] += s.get("gold_spent", 0)

    serie_temporal = sorted(agrupado_por_dia.values(), key=lambda x: x["date"])

    # Sessões mais recentes primeiro
    sessoes_ordenadas = sorted(filtrados, key=lambda x: x.get("timestamp", 0), reverse=True)

    return {
        "periodo": periodo,
        "totais": {
            "skystones": total_skystones,
            "refreshes": total_refreshes,
            "covenant_packs": total_cov_packs,
            "covenant_bookmarks": total_cov_bookmarks,
            "mystic_packs": total_mys_packs,
            "mystic_medals": total_mys_medals,
            "gold": total_gold,
        },
        "eficiencia": {
            "ss_por_covenant": ss_per_cov,
            "ss_por_mystic": ss_per_mys,
            "covenants_ganhos_a_mais": max(0, vantagem_cov * 5),
            "mystics_ganhos_gratis": total_mys_medals,
        },
        "serie_temporal": serie_temporal,
        "sessoes": sessoes_ordenadas,
    }
