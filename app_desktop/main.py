"""
EpicSevenBuilds Companion — Aplicativo Desktop Oficial.
Interface moderna, rápida e nativa para sincronização passiva de inventário e batalhas de Guerra de Guildas.
"""

import os
import sys
import threading
import time
import webbrowser
from datetime import datetime
import tkinter as tk
from tkinter import ttk, filedialog, messagebox

# Adiciona o diretório atual ao sys.path para imports locais
DIR_BASE = os.path.dirname(os.path.abspath(__file__))
if DIR_BASE not in sys.path:
    sys.path.insert(0, DIR_BASE)

from synchronizer import SincronizadorAPI, DEFAULT_SERVER_URL
from sniffer import SnifferEpicSeven, carregar_arquivo_equipamentos


# Paleta de Cores Gamer Premium
COR_BG = "#0b0e14"
COR_CARD = "#141824"
COR_CARD_BORDA = "#222a3d"
COR_TEXTO = "#f8fafc"
COR_SUBTEXTO = "#94a3b8"
COR_CIANO = "#38bdf8"
COR_OURO = "#e5a93c"
COR_VERDE = "#10b981"
COR_VERMELHO = "#ef4444"
COR_LOG_BG = "#080a0f"


class AppCompanionGUI:
    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("EpicSevenBuilds Companion")
        self.root.geometry("680x640")
        self.root.minsize(620, 580)
        self.root.configure(bg=COR_BG)

        # Estado da Aplicação
        self.api = SincronizadorAPI(DEFAULT_SERVER_URL)
        self.total_itens = 0
        self.total_gvg = 0
        self.sniffer_ativo = False
        self.ultima_sync = "Nenhuma"

        # Inicializa o Sniffer Passivo
        self.sniffer = SnifferEpicSeven(
            on_itens_detectados=self.ao_detectar_itens,
            on_gvg_detectado=self.ao_detectar_gvg,
            on_log=self.adicionar_log,
        )

        self._construir_interface()
        self._iniciar_verificador_conexao()

    def _construir_interface(self):
        # 1. Cabeçalho Superior
        topo = tk.Frame(self.root, bg=COR_BG, padx=20, pady=16)
        topo.pack(fill="x")

        lbl_titulo = tk.Label(
            topo,
            text="⚔️ EpicSevenBuilds Companion",
            font=("Segoe UI", 16, "bold"),
            fg=COR_TEXTO,
            bg=COR_BG,
        )
        lbl_titulo.pack(anchor="w")

        lbl_sub = tk.Label(
            topo,
            text="Sincronizador passivo de inventário e central de Guerra de Guildas",
            font=("Segoe UI", 10),
            fg=COR_SUBTEXTO,
            bg=COR_BG,
        )
        lbl_sub.pack(anchor="w", pady=(2, 0))

        # 2. Painel de Status e Conexão
        card_status = tk.Frame(self.root, bg=COR_CARD, bd=1, relief="solid", padx=16, pady=12)
        card_status.pack(fill="x", padx=20, pady=(0, 12))

        linha_status = tk.Frame(card_status, bg=COR_CARD)
        linha_status.pack(fill="x")

        self.lbl_status_servidor = tk.Label(
            linha_status,
            text="🌐 Servidor: Verificando...",
            font=("Segoe UI", 9, "bold"),
            fg=COR_SUBTEXTO,
            bg=COR_CARD,
        )
        self.lbl_status_servidor.pack(side="left")

        self.lbl_status_sniffer = tk.Label(
            linha_status,
            text="📡 Sniffer: Parado",
            font=("Segoe UI", 9, "bold"),
            fg=COR_SUBTEXTO,
            bg=COR_CARD,
        )
        self.lbl_status_sniffer.pack(side="right")

        # 3. Cards Numéricos de Métricas
        grid_kpis = tk.Frame(self.root, bg=COR_BG)
        grid_kpis.pack(fill="x", padx=20, pady=(0, 14))

        self.card_itens = self._criar_kpi_card(grid_kpis, "🎒 Itens Sincronizados", "0", COR_CIANO)
        self.card_itens.pack(side="left", expand=True, fill="x", padx=(0, 6))

        self.card_gvg = self._criar_kpi_card(grid_kpis, "🛡️ Batalhas GvG", "0", COR_VERDE)
        self.card_gvg.pack(side="left", expand=True, fill="x", padx=(6, 6))

        self.card_tempo = self._criar_kpi_card(grid_kpis, "⏱️ Última Sincronização", "Nenhuma", COR_OURO)
        self.card_tempo.pack(side="left", expand=True, fill="x", padx=(6, 0))

        # 4. Ações e Botões Principais
        barra_botoes = tk.Frame(self.root, bg=COR_BG)
        barra_botoes.pack(fill="x", padx=20, pady=(0, 14))

        self.btn_sniffer = tk.Button(
            barra_botoes,
            text="▶ Iniciar Sniffer Automático",
            font=("Segoe UI", 10, "bold"),
            bg="#0284c7",
            fg="#ffffff",
            activebackground="#0369a1",
            activeforeground="#ffffff",
            relief="flat",
            padx=14,
            pady=8,
            cursor="hand2",
            command=self.alternar_sniffer,
        )
        self.btn_sniffer.pack(side="left", padx=(0, 8))

        btn_importar = tk.Button(
            barra_botoes,
            text="📁 Importar Arquivo JSON",
            font=("Segoe UI", 10, "bold"),
            bg="#334155",
            fg="#f8fafc",
            activebackground="#475569",
            activeforeground="#ffffff",
            relief="flat",
            padx=14,
            pady=8,
            cursor="hand2",
            command=self.importar_arquivo_json,
        )
        btn_importar.pack(side="left", padx=(0, 8))

        btn_site = tk.Button(
            barra_botoes,
            text="🌐 Abrir no Navegador",
            font=("Segoe UI", 10, "bold"),
            bg="#1e293b",
            fg=COR_CIANO,
            activebackground="#334155",
            activeforeground=COR_CIANO,
            relief="flat",
            padx=14,
            pady=8,
            cursor="hand2",
            command=self.abrir_ferramentas_navegador,
        )
        btn_site.pack(side="right")

        # 5. Terminal de Logs em Tempo Real
        lbl_log_titulo = tk.Label(
            self.root,
            text="📋 Console de Atividades em Tempo Real",
            font=("Segoe UI", 9, "bold"),
            fg=COR_SUBTEXTO,
            bg=COR_BG,
        )
        lbl_log_titulo.pack(anchor="w", padx=20, pady=(0, 4))

        frame_log = tk.Frame(self.root, bg=COR_LOG_BG, bd=1, relief="solid")
        frame_log.pack(fill="both", expand=True, padx=20, pady=(0, 16))

        self.txt_log = tk.Text(
            frame_log,
            bg=COR_LOG_BG,
            fg="#93c5fd",
            font=("Consolas", 9),
            relief="flat",
            padx=10,
            pady=8,
            wrap="word",
        )
        scroll = tk.Scrollbar(frame_log, command=self.txt_log.yview, bg=COR_CARD)
        self.txt_log.configure(yscrollcommand=scroll.set)

        scroll.pack(side="right", fill="y")
        self.txt_log.pack(side="left", fill="both", expand=True)

        self.adicionar_log("🚀 Companion iniciado com sucesso! Pronto para sincronização.")

    def _criar_kpi_card(self, parent, titulo: str, valor: str, cor_destaque: str) -> tk.Frame:
        card = tk.Frame(parent, bg=COR_CARD, bd=1, relief="solid", padx=12, pady=10)
        lbl_t = tk.Label(card, text=titulo, font=("Segoe UI", 8, "bold"), fg=COR_SUBTEXTO, bg=COR_CARD)
        lbl_t.pack(anchor="w")
        lbl_v = tk.Label(card, text=valor, font=("Segoe UI", 14, "bold"), fg=cor_destaque, bg=COR_CARD)
        lbl_v.pack(anchor="w", pady=(2, 0))
        card.lbl_valor = lbl_v  # type: ignore
        return card

    def adicionar_log(self, msg: str):
        """Escreve uma linha no terminal com timestamp formatado."""
        def _escrever():
            agora = datetime.now().strftime("%H:%M:%S")
            self.txt_log.insert("end", f"[{agora}] {msg}\n")
            self.txt_log.see("end")

        self.root.after(0, _escrever)

    def _iniciar_verificador_conexao(self):
        def _loop():
            while True:
                online = self.api.testar_conexao()
                def _atualizar():
                    if online:
                        self.lbl_status_servidor.config(
                            text=f"🟢 Servidor Conectado ({self.api.base_url})",
                            fg=COR_VERDE,
                        )
                    else:
                        self.lbl_status_servidor.config(
                            text=f"🔴 Servidor Offline ({self.api.base_url})",
                            fg=COR_VERMELHO,
                        )
                self.root.after(0, _atualizar)
                time.sleep(5)

        threading.Thread(target=_loop, daemon=True).start()

    def alternar_sniffer(self):
        """Liga ou desliga a escuta passiva."""
        if not self.sniffer_ativo:
            self.sniffer.iniciar()
            self.sniffer_ativo = True
            self.btn_sniffer.config(text="⏹ Parar Sniffer", bg="#dc2626", activebackground="#b91c1c")
            self.lbl_status_sniffer.config(text="🟢 Sniffer Ativo (Monitorando)", fg=COR_VERDE)
            self.adicionar_log("📡 Sniffer ativo. Abra o Epic Seven no emulador para capturar!")
        else:
            self.sniffer.parar()
            self.sniffer_ativo = False
            self.btn_sniffer.config(text="▶ Iniciar Sniffer Automático", bg="#0284c7", activebackground="#0369a1")
            self.lbl_status_sniffer.config(text="⚪ Sniffer Pausado", fg=COR_SUBTEXTO)
            self.adicionar_log("⏹ Sniffer pausado.")

    def ao_detectar_itens(self, itens: list):
        """Callback acionado quando o sniffer detecta equipamentos do jogo."""
        self.adicionar_log(f"📦 Enviando {len(itens)} itens para o servidor...")
        res = self.api.enviar_inventario(itens)
        if res.get("ok"):
            self.total_itens = len(itens)
            self.ultima_sync = datetime.now().strftime("%H:%M:%S")
            self.root.after(0, lambda: self._atualizar_metricas())
            self.adicionar_log(f"✅ Sucesso! {len(itens)} itens sincronizados com o site.")
        else:
            self.adicionar_log(f"❌ Erro ao enviar itens: {res.get('erro')}")

    def ao_detectar_gvg(self, defesa: list, ataque: list, vitoria: bool):
        """Callback acionado quando uma partida de GvG é concluída."""
        self.adicionar_log(f"⚔️ Enviando resultado de GvG ({'Vitória' if vitoria else 'Derrota'})...")
        res = self.api.enviar_batalha_gvg(defesa, ataque, vitoria, reporter="Companion App")
        if res.get("ok"):
            self.total_gvg += 1
            self.ultima_sync = datetime.now().strftime("%H:%M:%S")
            self.root.after(0, lambda: self._atualizar_metricas())
            self.adicionar_log(f"✅ Batalha GvG registrada no banco! Nova taxa: {res.get('winrate')}%")
        else:
            self.adicionar_log(f"❌ Erro ao registrar GvG: {res.get('erro')}")

    def importar_arquivo_json(self):
        """Permite importar arquivos de exportação existentes (como Fribbels JSON)."""
        caminho = filedialog.askopenfilename(
            title="Selecione o arquivo de equipamentos (JSON)",
            filetypes=[("Arquivos JSON", "*.json"), ("Todos os Arquivos", "*.*")],
        )
        if not caminho:
            return

        try:
            self.adicionar_log(f"📂 Lendo arquivo: {os.path.basename(caminho)}...")
            itens = carregar_arquivo_equipamentos(caminho)
            if not itens:
                messagebox.showwarning("Aviso", "Nenhum equipamento reconhecido no formato deste arquivo.")
                return

            self.adicionar_log(f"🔍 {len(itens)} equipamentos convertidos com sucesso!")
            self.ao_detectar_itens(itens)
            messagebox.showinfo("Sucesso", f"{len(itens)} equipamentos foram sincronizados com o site!")
        except Exception as e:
            self.adicionar_log(f"❌ Falha ao processar arquivo: {e}")
            messagebox.showerror("Erro", f"Não foi possível processar o arquivo:\n{e}")

    def abrir_ferramentas_navegador(self):
        """Abre a aba de Ferramentas no navegador padrão."""
        url = f"{self.api.base_url}/#ferramentas"
        self.adicionar_log(f"🌐 Abrindo navegador em: {url}")
        webbrowser.open(url)

    def _atualizar_metricas(self):
        self.card_itens.lbl_valor.config(text=str(self.total_itens))  # type: ignore
        self.card_gvg.lbl_valor.config(text=str(self.total_gvg))  # type: ignore
        self.card_tempo.lbl_valor.config(text=self.ultima_sync)  # type: ignore


def main():
    root = tk.Tk()
    app = AppCompanionGUI(root)
    root.mainloop()


if __name__ == "__main__":
    main()
