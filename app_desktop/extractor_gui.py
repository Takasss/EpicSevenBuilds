"""Small local UI for capturing an account at game startup."""
from __future__ import annotations

import os
from pathlib import Path
import queue
import threading
import tkinter as tk
from tkinter import filedialog, ttk

from .extractor_io import CONFIG_PATH, OUTPUT_ROOT, read_json, save_export, write_json
from .extractor_remote import RemoteDecoder, load_settings
from .extractor_session import CaptureSession


class ExtractorWindow:
    def __init__(self, root):
        self.root = root
        root.title("EpicSevenBuilds — Extrator de conta")
        root.geometry("780x510")
        root.minsize(680, 470)
        self.events = queue.Queue()
        self.stop = threading.Event()
        self.cancel = threading.Event()
        self.check = threading.Event()
        self.operation = None
        self.busy = False
        self.closed = False
        self.last_export = None
        self.status = tk.StringVar(value="Pronto para capturar o login do Epic Seven.")
        self.counter = tk.StringVar(value="")
        body = ttk.Frame(root, padding=22)
        body.pack(fill="both", expand=True)
        ttk.Label(body, text="Seu inventário em um arquivo", font=("Segoe UI", 18, "bold")).pack(anchor="w")
        ttk.Label(body, text="1. Inicie a captura.  2. Reabra o jogo e entre no saguão.\n"
                  "3. O arquivo será gerado quando o login for reconhecido.", font=("Segoe UI", 11)).pack(anchor="w", pady=(14, 10))
        self.server_label = ttk.Label(body, text=self.server_caption(), wraplength=720)
        self.server_label.pack(anchor="w", pady=(0, 16))
        self.server_button = ttk.Button(body, text="Configurar servidor", command=self.configure_server)
        self.server_button.pack(anchor="w", pady=(0, 10))
        row = ttk.Frame(body)
        row.pack(fill="x")
        self.start_button = ttk.Button(row, text="Iniciar captura", command=self.start)
        self.start_button.pack(side="left", padx=(0, 8))
        self.finish_button = ttk.Button(row, text="Verificar e gerar JSON", command=self.finish, state="disabled")
        self.finish_button.pack(side="left", padx=(0, 8))
        self.cancel_button = ttk.Button(row, text="Cancelar", command=self.abort, state="disabled")
        self.cancel_button.pack(side="left")
        ttk.Label(body, textvariable=self.status, wraplength=720).pack(anchor="w", pady=(18, 4))
        ttk.Label(body, textvariable=self.counter).pack(anchor="w")
        self.result = tk.Text(body, height=10, wrap="word", font=("Segoe UI", 10), state="disabled")
        self.result.pack(fill="both", expand=True, pady=12)
        footer = ttk.Frame(body)
        footer.pack(fill="x")
        self.convert_button = ttk.Button(footer, text="Abrir JSON pronto", command=self.convert)
        self.convert_button.pack(side="left")
        self.open_button = ttk.Button(footer, text="Abrir pasta do JSON", command=self.open_output, state="disabled")
        self.open_button.pack(side="right")
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(100, self.poll)
        # Show the most recent result so the first launch is useful offline too.
        candidates = sorted(OUTPUT_ROOT.glob("*/conta.json")) if OUTPUT_ROOT.exists() else []
        if candidates:
            try:
                self.show_result(candidates[-1], read_json(candidates[-1]))
            except (OSError, ValueError, KeyError):
                pass

    def set_busy(self, busy):
        self.busy = busy
        for button in (self.start_button, self.convert_button, self.server_button):
            button.configure(state="disabled" if busy else "normal")
        self.cancel_button.configure(state="normal" if busy else "disabled")
        self.finish_button.configure(state="disabled")

    def start(self):
        if self.busy:
            return
        try:
            self.remote = RemoteDecoder.from_settings()
        except (OSError, ValueError):
            self.status.set("Configure o servidor e sua chave antes de iniciar a captura.")
            self.configure_server()
            return
        self.stop.clear()
        self.cancel.clear()
        self.check.clear()
        self.operation = "capture"
        self.set_busy(True)
        self.status.set("Verificando conexão com o servidor...")
        self.counter.set("")
        threading.Thread(target=self.capture_worker, daemon=True).start()

    def capture_worker(self):
        CaptureSession(self.stop, self.cancel, self.check, self.events, self.remote).run()

    def server_caption(self):
        try:
            url = load_settings().get("serverUrl") or "não configurado"
        except (OSError, ValueError):
            url = "não configurado"
        return f"Destino da captura: {url}\nO servidor decodifica os dados e devolve o JSON."

    def configure_server(self):
        if self.busy:
            return
        dialog = tk.Toplevel(self.root)
        dialog.title("Servidor de decodificação")
        dialog.transient(self.root)
        dialog.resizable(False, False)
        body = ttk.Frame(dialog, padding=22)
        body.pack(fill="both", expand=True)
        try:
            settings = load_settings()
        except (OSError, ValueError):
            settings = {}
        url = tk.StringVar(value=settings.get("serverUrl", ""))
        token = tk.StringVar(value=settings.get("token", ""))
        notice = tk.StringVar()
        ttk.Label(body, text="Endereço HTTPS do seu site").pack(anchor="w")
        ttk.Entry(body, textvariable=url, width=62).pack(fill="x", pady=(4, 12))
        ttk.Label(body, text="Chave pessoal do extrator").pack(anchor="w")
        ttk.Entry(body, textvariable=token, show="•", width=62).pack(fill="x", pady=(4, 12))
        ttk.Label(body, text="Ao iniciar, cópias dos dados de login capturados serão enviadas\n"
                  "ao servidor acima, que poderá ler dados e identificadores da conta.\n"
                  "A chave fica salva neste computador. Não compartilhe sua configuração.",
                  wraplength=475).pack(anchor="w", pady=(0, 12))
        ttk.Label(body, textvariable=notice, wraplength=475).pack(anchor="w")
        def imported():
            path = filedialog.askopenfilename(parent=dialog, title="Configuração privada do extrator",
                                             filetypes=[("JSON", "*.json")])
            if path:
                try:
                    data = read_json(path)
                    remote = RemoteDecoder(data["serverUrl"], data["token"])
                    url.set(remote.url)
                    token.set(remote.token)
                except (OSError, ValueError, KeyError, TypeError):
                    notice.set("Arquivo de configuração inválido.")
        def saved():
            try:
                remote = RemoteDecoder(url.get(), token.get())
                write_json(CONFIG_PATH, {"serverUrl": remote.url, "token": remote.token})
                self.server_label.configure(text=self.server_caption())
                self.status.set("Servidor configurado. Inicie a captura quando estiver pronto.")
                dialog.destroy()
            except (OSError, ValueError) as exc:
                notice.set(str(exc))
        buttons = ttk.Frame(body)
        buttons.pack(fill="x", pady=(14, 0))
        ttk.Button(buttons, text="Importar configuração", command=imported).pack(side="left")
        ttk.Button(buttons, text="Salvar", command=saved).pack(side="right")

    def finish(self):
        if not self.busy or self.cancel.is_set() or self.operation != "capture":
            return
        self.finish_button.configure(state="disabled")
        self.status.set("Verificando; a captura continua ativa...")
        self.check.set()

    def abort(self):
        if not self.busy or self.operation != "capture":
            return
        self.cancel.set()
        self.stop.set()
        self.status.set("Cancelando captura...")

    def convert(self):
        if self.busy:
            return
        path = filedialog.askopenfilename(title="JSON de conta já gerado",
                                         filetypes=[("JSON", "*.json"), ("Todos", "*.*")])
        if not path:
            return
        self.set_busy(True)
        self.operation = "convert"
        self.cancel_button.configure(state="disabled")
        self.status.set("Abrindo JSON pronto...")
        def work():
            try:
                result, export = save_export(read_json(path))
                self.events.put(("done", result, export))
            except Exception as exc:
                self.events.put(("error", str(exc)))
        threading.Thread(target=work, daemon=True).start()

    def show_result(self, path, export):
        self.last_export = Path(path)
        summary = export["summary"]
        confirmed = sum(h.get("imprint", {}).get("status") == "confirmed" for h in export["heroes"])
        calculated = sum(h.get("imprint", {}).get("status") == "calculated" for h in export["heroes"])
        lines = [f"{summary['units']} unidades · {summary['equipment']} equipamentos · "
                 f"{summary['artifacts']} artefatos · {summary['exclusiveEquipment']} exclusivos",
                 f"{summary['equippedArtifacts']} artefatos equipados vinculados por ID de personagem.",
                 f"{summary.get('inventoryEntries', 0)} entradas de itens e {summary.get('currencyTypes', 0)} tipos de moeda.",
                 f"Imprints: {confirmed} conferidos no jogo e {calculated} calculados. Campos ausentes ficam indicados.",
                 "", f"Arquivo: {path}", ""] + export["warnings"]
        self.result.configure(state="normal")
        self.result.delete("1.0", "end")
        self.result.insert("end", "\n".join(lines))
        self.result.configure(state="disabled")
        self.open_button.configure(state="normal")
        storage = export["coverage"].get("storage") or {}
        self.status.set("Arquivo gerado sem as peças do Repositório. Para incluí-las, capture de novo e abra o Repositório."
                        if storage.get("status") == "missing" else
                        f"Arquivo gerado, com {storage['equipment']} peças do Repositório."
                        if storage.get("equipment") else "Arquivo da conta gerado.")

    def poll(self):
        while not self.events.empty():
            event = self.events.get_nowait()
            if event[0] == "ready":
                if not self.cancel.is_set():
                    self.status.set(f"Capturando em {event[1]} interfaces. Reabra o jogo e entre no saguão.")
                    self.finish_button.configure(state="normal")
                if event[2]:
                    self.counter.set(f"{len(event[2])} interfaces indisponíveis; captura ativa nas demais.")
            elif event[0] == "progress":
                stats = event[1]
                elapsed = stats.get("elapsedSeconds", 0)
                self.counter.set(f"{stats['packets']} pacotes · {stats['payloadBytes'] / 1024:.1f} KB · {elapsed // 60:02d}:{elapsed % 60:02d}")
                if stats["payloadBytes"] and self.status.get().startswith("Nenhum dado"):
                    self.status.set("Pacotes recebidos. Aguardando o login completo; continue até o saguão.")
                if stats.get("droppedPackets"):
                    self.counter.set(self.counter.get() + f" · {stats['droppedPackets']} perdidos")
            elif event[0] in ("waiting", "checking"):
                if not self.cancel.is_set():
                    self.status.set(event[1] if len(event) > 1 else "Verificando o login; a captura continua ativa...")
                    self.finish_button.configure(state="normal" if event[0] == "waiting" else "disabled")
            elif event[0] == "decoding":
                self.status.set("Salvando o JSON recebido do servidor...")
                self.finish_button.configure(state="disabled")
            elif event[0] == "done":
                self.set_busy(False)
                self.show_result(event[1], event[2])
            elif event[0] == "cancelled":
                self.set_busy(False)
                self.status.set("Captura cancelada.")
            elif event[0] == "error":
                self.set_busy(False)
                self.status.set(f"Falha: {event[1]}")
        if not self.closed:
            self.root.after(100, self.poll)

    def open_output(self):
        if self.last_export:
            os.startfile(str(self.last_export.parent))

    def close(self):
        self.closed = True
        self.cancel.set()
        self.stop.set()
        self.root.destroy()


def main():
    root = tk.Tk()
    ExtractorWindow(root)
    root.mainloop()


if __name__ == "__main__":
    main()
