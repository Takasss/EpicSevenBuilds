"""
Módulo de Sincronização HTTP com a API do EpicSevenBuilds.
Envia os dados capturados pelo Sniffer ou importados via arquivo para o servidor local ou remoto.
"""

import json
import logging
import os
from typing import Dict, List, Any, Optional
import urllib.request
import urllib.error

logger = logging.getLogger("E7Sync")

DEFAULT_SERVER_URL = "http://127.0.0.1:8711"

# As rotas de inventário são do dono do painel: o site está publicado na
# internet pelo túnel, e sem uma trava qualquer um sobrescrevia o inventário
# com um POST. O painel aceita sessão de admin (navegador) ou este token
# (aqui, que não tem navegador). Tem que bater com o EPIC7_COMPANION_TOKEN do
# .env do painel; sem ele configurado nos dois lados, o painel recusa.
TOKEN = os.environ.get("EPIC7_COMPANION_TOKEN", "")


class SincronizadorAPI:
    def __init__(self, base_url: str = DEFAULT_SERVER_URL, token: str = TOKEN):
        self.base_url = base_url.rstrip("/")
        self.token = token or ""

    def _cabecalhos(self, json_body: bool = False) -> dict:
        h = {"User-Agent": "E7Companion/1.0"}
        if json_body:
            h["Content-Type"] = "application/json"
        if self.token:
            h["X-Companion-Token"] = self.token
        return h

    def testar_conexao(self) -> bool:
        """Verifica se o servidor do site está online."""
        try:
            req = urllib.request.Request(
                f"{self.base_url}/api/inventario/meu",
                headers=self._cabecalhos()
            )
            with urllib.request.urlopen(req, timeout=3) as resp:
                return resp.status == 200
        except Exception:
            return False

    def enviar_inventario(self, itens: List[dict]) -> dict:
        """Envia a lista de equipamentos para a API do otimizador."""
        url = f"{self.base_url}/api/inventario/sync"
        payload = json.dumps({"itens": itens}).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers=self._cabecalhos(json_body=True),
            method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                corpo = resp.read().decode("utf-8")
                return json.loads(corpo)
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", errors="ignore")
            return {"ok": False, "erro": f"HTTP {e.code}: {msg}"}
        except Exception as e:
            return {"ok": False, "erro": str(e)}

    def enviar_batalha_gvg(self, defesa: List[str], ataque: List[str], vitoria: bool, reporter: str = "Companion Sniffer") -> dict:
        """Envia o resultado de uma batalha de GvG detectada no jogo."""
        url = f"{self.base_url}/api/gvg/submit"
        payload = json.dumps({
            "defesa": defesa,
            "ataque": ataque,
            "vitoria": vitoria,
            "reporter": reporter
        }).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=payload,
            headers=self._cabecalhos(json_body=True),
            method="POST"
        )
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:
                corpo = resp.read().decode("utf-8")
                return json.loads(corpo)
        except Exception as e:
            return {"ok": False, "erro": str(e)}
