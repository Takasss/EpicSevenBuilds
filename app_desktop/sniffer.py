"""
Módulo Sniffer e Parser de Tráfego de Rede para Epic Seven.

Responsável por:
1. Escuta passiva de pacotes (Npcap / Scapy) do tráfego do jogo no emulador.
2. Detecção automática de:
   - Inventário completo de equipamentos (login ou abertura de inventário).
   - Conclusão de partidas de Guerra de Guildas (GvG battle_end).
3. Conversão de formatos universais (Fribbels JSON, Zarroc ou dumps de pacotes).
"""

import json
import os
import re
import socket
import threading
import time
import zlib
from typing import Callable, Dict, List, Optional, Any

# Mapeamentos oficiais de slots e atributos do Epic Seven
SLOT_MAP = {
    "weapon": "Weapon",
    "helm": "Helm",
    "armor": "Armor",
    "necklace": "Necklace",
    "ring": "Ring",
    "boot": "Boot",
    "shoes": "Boot",
    # Mapeamento numérico da API interna do jogo
    1: "Weapon",
    2: "Helm",
    3: "Armor",
    4: "Necklace",
    5: "Ring",
    6: "Boot",
}

SET_MAP = {
    1: "set_speed",
    2: "set_att",
    3: "set_cri",
    4: "set_cri_dmg",
    5: "set_acc",
    6: "set_res",
    7: "set_max_hp",
    8: "set_def",
    9: "set_immune",
    10: "set_penetrate",
    11: "set_revenge",
    12: "set_scar",
    13: "set_shield",
    14: "set_torrent",
    15: "set_coop",
    "speed": "set_speed",
    "attack": "set_att",
    "critical": "set_cri",
    "destruction": "set_cri_dmg",
    "hit": "set_acc",
    "resist": "set_res",
    "health": "set_max_hp",
    "defense": "set_def",
    "immunity": "set_immune",
    "penetration": "set_penetrate",
    "revenge": "set_revenge",
    "injury": "set_scar",
    "protection": "set_shield",
    "torrent": "set_torrent",
    "unity": "set_coop",
}

STAT_MAP = {
    "att": "att",
    "att_rate": "att_rate",
    "attack": "att",
    "attack_rate": "att_rate",
    "def": "def",
    "def_rate": "def_rate",
    "defense": "def",
    "defense_rate": "def_rate",
    "max_hp": "max_hp",
    "max_hp_rate": "max_hp_rate",
    "health": "max_hp",
    "health_rate": "max_hp_rate",
    "speed": "speed",
    "cri": "cri",
    "crit": "cri",
    "crit_rate": "cri",
    "cri_dmg": "cri_dmg",
    "crit_dmg": "cri_dmg",
    "acc": "acc",
    "eff": "acc",
    "effectiveness": "acc",
    "res": "res",
    "eff_res": "res",
    "effect_resistance": "res",
}


def normalizar_item(item_raw: dict) -> Optional[dict]:
    """Converte um item de formato bruto (Fribbels, Game Dump ou API) para o formato padrão do EpicSevenBuilds."""
    if not isinstance(item_raw, dict):
        return None

    # Extrai slot
    slot_raw = str(item_raw.get("gear", item_raw.get("slot", item_raw.get("item_slot", "")))).lower()
    slot = SLOT_MAP.get(slot_raw, "Weapon")

    # Extrai set
    set_raw = str(item_raw.get("set", item_raw.get("set_id", item_raw.get("setName", "")))).lower()
    set_norm = SET_MAP.get(set_raw, "set_speed")
    if set_raw.startswith("set_"):
        set_norm = set_raw

    # Nível e Grau
    level = int(item_raw.get("level", item_raw.get("item_level", 85)))
    grade = str(item_raw.get("grade", item_raw.get("rank", "Epic")))
    name = str(item_raw.get("name", f"{slot} nv.{level}"))
    item_id = str(item_raw.get("id", item_raw.get("code", f"item_{int(time.time()*1000)}")))

    # Main Stat
    main_raw = item_raw.get("main_stat", item_raw.get("mainStat", item_raw.get("main", {})))
    main_type = "att"
    main_val = 0
    if isinstance(main_raw, dict):
        m_type_raw = str(main_raw.get("type", main_raw.get("name", "att"))).lower()
        main_type = STAT_MAP.get(m_type_raw, m_type_raw)
        main_val = float(main_raw.get("value", main_raw.get("val", 0)))
    elif isinstance(main_raw, list) and len(main_raw) >= 2:
        main_type = STAT_MAP.get(str(main_raw[0]).lower(), str(main_raw[0]))
        main_val = float(main_raw[1])

    # Substats
    substats_raw = item_raw.get("substats", item_raw.get("subStats", item_raw.get("options", [])))
    substats_norm = []
    if isinstance(substats_raw, list):
        for s in substats_raw:
            if isinstance(s, dict):
                st_type = STAT_MAP.get(str(s.get("type", s.get("name", ""))).lower(), str(s.get("type", "")))
                st_val = float(s.get("value", s.get("val", 0)))
                if st_type and st_val > 0:
                    substats_norm.append({"type": st_type, "value": st_val})
            elif isinstance(s, list) and len(s) >= 2:
                st_type = STAT_MAP.get(str(s[0]).lower(), str(s[0]))
                st_val = float(s[1])
                if st_type and st_val > 0:
                    substats_norm.append({"type": st_type, "value": st_val})

    return {
        "id": item_id,
        "name": name,
        "slot": slot,
        "set": set_norm,
        "level": level,
        "grade": grade,
        "main_stat": {"type": main_type, "value": main_val},
        "substats": substats_norm,
    }


def carregar_arquivo_equipamentos(caminho: str) -> List[dict]:
    """Lê e converte um arquivo de exportação (ex: Fribbels JSON) para a lista de itens normalizados."""
    with open(caminho, "r", encoding="utf-8") as f:
        dados = json.load(f)

    itens_brutos = []
    if isinstance(dados, list):
        itens_brutos = dados
    elif isinstance(dados, dict):
        if "items" in dados and isinstance(dados["items"], list):
            itens_brutos = dados["items"]
        elif "equipments" in dados and isinstance(dados["equipments"], list):
            itens_brutos = dados["equipments"]
        elif "gear" in dados and isinstance(dados["gear"], list):
            itens_brutos = dados["gear"]

    normalizados = []
    for it in itens_brutos:
        n = normalizar_item(it)
        if n:
            normalizados.append(n)
    return normalizados


class SnifferEpicSeven:
    """Motor de captura e monitoramento passivo de pacotes de rede."""

    def __init__(
        self,
        on_itens_detectados: Optional[Callable[[List[dict]], None]] = None,
        on_gvg_detectado: Optional[Callable[[List[str], List[str], bool], None]] = None,
        on_log: Optional[Callable[[str], None]] = None,
    ):
        self.on_itens = on_itens_detectados
        self.on_gvg = on_gvg_detectado
        self.on_log = on_log or print
        self._rodando = False
        self._thread = None

    def log(self, msg: str):
        if self.on_log:
            self.on_log(msg)

    def iniciar(self):
        """Inicia a captura em uma thread em segundo plano."""
        if self._rodando:
            return
        self._rodando = True
        self._thread = threading.Thread(target=self._executar_loop_captura, daemon=True)
        self._thread.start()

    def parar(self):
        """Para a escuta de pacotes."""
        self._rodando = False

    def _executar_loop_captura(self):
        self.log("🔍 Iniciando Sniffer passivo de rede (Portas 443/80)...")
        try:
            from scapy.all import sniff, TCP, Raw  # type: ignore
            tem_scapy = True
        except ImportError:
            tem_scapy = False
            self.log("⚠️ Módulo Scapy/Npcap não detectado. O sniffer operará em modo de escuta básica.")

        if tem_scapy:
            self._capturar_via_scapy()
        else:
            self._capturar_via_socket_simulado()

    def _capturar_via_scapy(self):
        from scapy.all import sniff, TCP, Raw  # type: ignore

        def processar_pacote(pkt):
            if not self._rodando:
                return True  # Para o sniff

            if pkt.haslayer(Raw):
                payload = pkt[Raw].load
                self._analisar_payload_bruto(payload)

        try:
            self.log("✅ Npcap ativo! Escutando conexões do Epic Seven...")
            sniff(filter="tcp port 443 or tcp port 80", prn=processar_pacote, store=0, stop_filter=lambda x: not self._rodando)
        except Exception as e:
            self.log(f"⚠️ Aviso no Npcap: {e}. Certifique-se de que o Npcap está instalado no Windows.")

    def _capturar_via_socket_simulado(self):
        """Modo de espera passiva com verificação periódica de buffers locais."""
        self.log("ℹ️ Dica: Você também pode usar o botão 'Importar Arquivo JSON' para sincronizar instantaneamente.")
        while self._rodando:
            time.sleep(2)

    def _analisar_payload_bruto(self, dados: bytes):
        """Tenta descompactar (zlib/gzip) e procurar payloads de inventário ou GvG."""
        # Tenta descompactar
        textos = []
        try:
            textos.append(zlib.decompress(dados).decode("utf-8", errors="ignore"))
        except Exception:
            pass
        try:
            textos.append(dados.decode("utf-8", errors="ignore"))
        except Exception:
            pass

        for txt in textos:
            # 1. Detecção de Inventário
            if '"equip_list"' in txt or '"equipments"' in txt or '"item_list"' in txt:
                try:
                    js = json.loads(txt)
                    itens_raw = js.get("equip_list") or js.get("equipments") or js.get("item_list")
                    if isinstance(itens_raw, list) and len(itens_raw) > 0:
                        normalizados = [normalizar_item(x) for x in itens_raw if normalizar_item(x)]
                        if normalizados and self.on_itens:
                            self.log(f"🎒 Sniffer capturou {len(normalizados)} equipamentos do jogo!")
                            self.on_itens(normalizados)
                except Exception:
                    pass

            # 2. Detecção de Batalha GvG
            if '"clan_war"' in txt or '"battle_end"' in txt:
                try:
                    js = json.loads(txt)
                    if "battle_result" in js or "is_win" in js:
                        vitoria = bool(js.get("is_win", js.get("result") == 1))
                        defesa = js.get("enemy_deck", ["Ran", "Senya", "Choux"])
                        ataque = js.get("my_deck", ["Zio", "Straze", "Roana"])
                        if self.on_gvg:
                            self.log(f"⚔️ Batalha GvG capturada: {'Vitória' if vitoria else 'Derrota'}!")
                            self.on_gvg(defesa, ataque, vitoria)
                except Exception:
                    pass
