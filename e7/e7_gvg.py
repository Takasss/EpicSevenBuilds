"""
Gerenciador de Metas, Defesas e Contra-Ataques de Guerra de Guildas (GvG) para Epic Seven.

Responsável por:
- Armazenar e sincronizar defesas populares de GvG (trios de heróis).
- Registrar trios de ataque com contadores reais de vitórias e derrotas.
- Fornecer rotação tática de habilidades passo a passo (turn order).
- Alimentar a interface web e receber relatórios automáticos via API do sniffer.
"""

from __future__ import annotations
import copy
import json
import secrets
import threading
import time
from pathlib import Path
from typing import Dict, List, Optional, Any

from e7 import e7_atomico

ARQUIVO_GVG = Path(__file__).resolve().parent.parent / "cache" / "gvg_database.json"

# ---------------------------------------------------------------------------
# Não há semente.
#
# A primeira versão deste arquivo trazia quatro defesas com winrate escrito à
# mão (94,2%, 86,6%, …). Número digitado não é medição: a aritmética fechava,
# mas não havia fonte — e três dos nomes de herói nem existiam no catálogo.
# Winrate falso é pior que winrate nenhum, porque a tela não distingue os dois.
#
# Este arquivo guarda só **relato de GvG de verdade**, vindo de quem jogou.
# Enquanto ninguém reportou uma defesa, quem responde é o `e7_gvg_rta`, que
# deriva um palpite do acervo de RTA e vem marcado como palpite.
# ---------------------------------------------------------------------------
DEFESAS_SEMENTE = []

# ---------------------------------------------------------------------------
# Funções de Leitura e Gravação
# ---------------------------------------------------------------------------
# O relato chega pelo POST público e o waitress atende com várias threads: sem
# trava, dois relatos ao mesmo tempo liam o mesmo arquivo e o segundo a gravar
# apagava o primeiro. Pior, os dois escreviam no mesmo .tmp, e um JSON
# intercalado lido de volta como "banco vazio" fazia o relato seguinte gravar
# por cima de tudo com uma defesa só.
_trava_db = threading.Lock()


def _carregar_gvg_db(estrito: bool = False) -> List[dict]:
    """`estrito` é para quem vai gravar em seguida: arquivo ilegível vira erro
    em vez de lista vazia, que seria gravada por cima do banco inteiro."""
    if not ARQUIVO_GVG.is_file():
        ARQUIVO_GVG.parent.mkdir(parents=True, exist_ok=True)
        with open(ARQUIVO_GVG, "w", encoding="utf-8") as f:
            json.dump(DEFESAS_SEMENTE, f, ensure_ascii=False, indent=2)
        return copy.deepcopy(DEFESAS_SEMENTE)

    try:
        return json.loads(e7_atomico.ler_texto(ARQUIVO_GVG))
    except Exception:
        if estrito:
            raise
        return copy.deepcopy(DEFESAS_SEMENTE)

def _salvar_gvg_db(dados: List[dict]) -> None:
    e7_atomico.gravar_json(ARQUIVO_GVG, dados, indent=2)

# ---------------------------------------------------------------------------
# API do Banco de GvG
# ---------------------------------------------------------------------------
def get_all_defenses() -> List[dict]:
    """Retorna todas as defesas cadastradas com seus contadores e counters."""
    db = _carregar_gvg_db()
    # As mais enfrentadas primeiro; no empate, a relatada por último (torre
    # nova entra no fim do arquivo), que é a mais perto do meta de agora.
    ordem = sorted(enumerate(db), key=lambda p: (p[1].get("total_battles", 0), p[0]), reverse=True)
    return [d for _, d in ordem]

def find_defense_by_heroes(hero_list: List[str]) -> Optional[dict]:
    """Busca uma defesa que contenha exatamente os 3 heróis informados (independente da ordem)."""
    db = _carregar_gvg_db()
    alvo_set = {h.strip().lower() for h in hero_list if h}
    if len(alvo_set) != 3:
        return None

    for def_entry in db:
        entry_set = {h.strip().lower() for h in def_entry.get("heroes", [])}
        if entry_set == alvo_set:
            return def_entry
    return None

# Tetos do que fica guardado. O envio é aberto a qualquer visitante, e cada
# trio novo vira uma defesa ou um counter novo no arquivo, que é regravado
# inteiro a cada relato. Sem teto, quem troca de endereço sem parar faria o
# arquivo crescer à vontade. Os números ficam muito acima do uso real.
TETO_DEFESAS = 2000
TETO_COUNTERS_POR_DEFESA = 200


class GvgCheio(Exception):
    """O relato criaria uma defesa ou um counter além do teto."""


def record_battle_result(
    defense_heroes: List[str],
    attack_heroes: List[str],
    won: bool,
    reporter: str = "auto",
) -> dict:
    """
    Registra o resultado de uma batalha de GvG (ex: vindo do sniffer battle_end).
    Incrementa vitórias ou derrotas e recalcula a taxa de sucesso.
    """
    with _trava_db:
        return _registrar_sob_trava(defense_heroes, attack_heroes, won, reporter)


def _registrar_sob_trava(defense_heroes, attack_heroes, won, reporter) -> dict:
    db = _carregar_gvg_db(estrito=True)
    def_set = {h.strip().lower() for h in defense_heroes if h}
    atk_set = {h.strip().lower() for h in attack_heroes if h}

    # Procura se a defesa já existe
    def_item = None
    for d in db:
        if {h.strip().lower() for h in d.get("heroes", [])} == def_set:
            def_item = d
            break

    # Se a defesa for nova, cria
    if not def_item:
        if len(db) >= TETO_DEFESAS:
            raise GvgCheio("defesas")
        def_id = "def_" + "_".join(sorted([h.lower().replace(" ", "") for h in defense_heroes]))[:30]
        def_item = {
            "def_id": def_id,
            "heroes": defense_heroes,
            "total_battles": 0,
            "counters": [],
        }
        db.append(def_item)

    def_item["total_battles"] = def_item.get("total_battles", 0) + 1

    # Procura o counter correspondente
    counter_item = None
    for c in def_item.get("counters", []):
        if {h.strip().lower() for h in c.get("heroes", [])} == atk_set:
            counter_item = c
            break

    if not counter_item:
        if len(def_item.get("counters", [])) >= TETO_COUNTERS_POR_DEFESA:
            raise GvgCheio("counters")
        cnt_id = "cnt_" + "_".join(sorted([h.lower().replace(" ", "") for h in attack_heroes]))[:30]
        counter_item = {
            "id": cnt_id,
            "heroes": attack_heroes,
            "wins": 0,
            "losses": 0,
            "winrate": 0.0,
            # sem rotação inventada: "inicie com o herói de controle" não é
            # estratégia, é texto de enfeite ocupando o lugar onde deveria
            # estar o que alguém de fato fez. Vazio a tela sabe esconder.
            "skill_order": [],
            "notes": f"Comp registrada automaticamente por {reporter}.",
        }
        def_item.setdefault("counters", []).append(counter_item)

    if won:
        counter_item["wins"] = counter_item.get("wins", 0) + 1
    else:
        counter_item["losses"] = counter_item.get("losses", 0) + 1

    total = counter_item["wins"] + counter_item["losses"]
    counter_item["winrate"] = round((counter_item["wins"] / total) * 100.0, 1) if total > 0 else 0.0

    # Ordena os counters da defesa por taxa de vitória e volume
    def_item["counters"].sort(key=lambda c: (c.get("winrate", 0), c.get("wins", 0)), reverse=True)

    _salvar_gvg_db(db)
    return {
        "ok": True,
        "def_id": def_item["def_id"],
        "counter_id": counter_item["id"],
        "winrate": counter_item["winrate"],
        "total": total,
    }
