"""Site-themed local account dashboard, sharing the existing capture controller.

Run: python -m app_desktop.extractor_dashboard [--preview]
The client captures and uploads; game decoding runs on the site's backend.
Character links remain in the export, not in the user interface.
"""
import argparse
from datetime import datetime
from pathlib import Path
import queue
import threading
import tkinter as tk
from tkinter import filedialog, ttk

from .extractor_io import OUTPUT_ROOT, read_json, save_export_copy
from .extractor_gui import ExtractorWindow

BG = "#15171c"
PANEL = "#1c1f26"
PANEL2 = "#232730"
BORDER = "#2f353f"
INK = "#e9ebef"
MUTED = "#aab2be"
DIM = "#79828f"
PURPLE = "#a78bfa"
ACCENT = "#8b5cf6"
GREEN = "#5fb98a"
FONT = "Segoe UI"


def label(parent, text="", size=10, color=INK, weight="normal", **kwargs):
    for option in ("padx", "pady", "bd", "highlightthickness"):
        kwargs.setdefault(option, 0)
    return tk.Label(parent, text=text, bg=parent.cget("bg"), fg=color,
                    font=(FONT, size, weight), anchor="w", **kwargs)


def button(parent, text, command, primary=False, **kwargs):
    return tk.Button(parent, text=text, command=command, font=(FONT, 10, "bold"),
                     bg=ACCENT if primary else PANEL2, fg="white" if primary else INK,
                     activebackground="#9b75f7" if primary else "#303644", activeforeground="white",
                     disabledforeground="#6c7484", relief="flat", bd=0, padx=18, pady=11,
                     cursor="hand2", highlightthickness=0, **kwargs)


def line(parent, color=BORDER):
    return tk.Frame(parent, bg=color, height=1)


def star(canvas, x, y, radius=10, color=PURPLE):
    points = [x, y-radius, x+radius*.28, y-radius*.28, x+radius, y,
              x+radius*.28, y+radius*.28, x, y+radius, x-radius*.28,
              y+radius*.28, x-radius, y, x-radius*.28, y-radius*.28]
    canvas.create_polygon(points, fill="", outline=color, width=2)


class ExtractorDashboard(ExtractorWindow):
    def __init__(self, root, preview=False):
        # Same controller contract; this module only replaces the presentation.
        self.root = root
        self.events, self.stop, self.cancel = queue.Queue(), threading.Event(), threading.Event()
        self.busy, self.closed, self.last_export = False, False, None
        self.export = None
        self.check = threading.Event()
        self.operation = None
        self.preview = preview
        self.status = tk.StringVar(value="Pronto para uma nova extração.")
        self.counter = tk.StringVar()
        root.title("EpicSevenBuilds — Prévia do extrator" if preview else "EpicSevenBuilds — Extrator de conta")
        root.geometry("1180x690")
        root.minsize(1080, 640)
        root.configure(bg=BG)
        root.protocol("WM_DELETE_WINDOW", self.close)
        self._build()
        root.after(100, self.poll)
        self.status.trace_add("write", lambda *_: self._status_changed())
        candidates = sorted(OUTPUT_ROOT.glob("*/conta.json")) if OUTPUT_ROOT.exists() else []
        if candidates:
            try:
                self.show_result(candidates[-1], read_json(candidates[-1]))
            except (OSError, ValueError, KeyError):
                self.status.set("Não foi possível abrir a última extração.")

    def _build(self):
        nav = tk.Frame(self.root, bg=PANEL, height=60)
        nav.pack(fill="x")
        nav.pack_propagate(False)
        logo = tk.Canvas(nav, width=36, height=36, bg=ACCENT, bd=0, highlightthickness=0)
        logo.pack(side="left", padx=(34, 12))
        star(logo, 18, 18, 12, "white")
        label(nav, "EPIC SEVEN", 13, weight="bold").pack(side="left")
        tk.Frame(nav, bg=BORDER, width=1, height=25).pack(side="left", padx=24)
        label(nav, "Extrator de conta", 11, PURPLE, "bold").pack(side="left")
        if self.preview:
            label(nav, "PRÉVIA", 8, PURPLE, "bold", padx=9, pady=4).pack(side="left", padx=12)
        label(nav, "●  Decodificação no servidor", 10, PURPLE).pack(side="right", padx=34)
        line(self.root).pack(fill="x")

        viewport = tk.Frame(self.root, bg=BG)
        viewport.pack(fill="both", expand=True, padx=34, pady=(20, 16))
        canvas = tk.Canvas(viewport, bg=BG, bd=0, highlightthickness=0, yscrollincrement=20)
        canvas.pack(side="left", fill="both", expand=True)
        scrollbar = ttk.Scrollbar(viewport, command=canvas.yview, orient="vertical", style="Extract.Vertical.TScrollbar")
        canvas.configure(yscrollcommand=scrollbar.set)
        body = tk.Frame(canvas, bg=BG)
        body_window = canvas.create_window((0, 0), anchor="nw", window=body)
        def layout(event=None):
            canvas.itemconfigure(body_window, width=canvas.winfo_width())
            canvas.configure(scrollregion=canvas.bbox("all"))
            if body.winfo_reqheight() > canvas.winfo_height():
                scrollbar.pack(side="right", fill="y", padx=(10, 0))
            else:
                scrollbar.pack_forget()
                canvas.yview_moveto(0)
        canvas.bind("<Configure>", layout)
        body.bind("<Configure>", layout)
        self.root.bind("<MouseWheel>", lambda event: canvas.yview_scroll(-int(event.delta / 120) * 3, "units"))
        heading = tk.Frame(body, bg=BG)
        heading.pack(fill="x")
        intro = tk.Frame(heading, bg=BG)
        intro.pack(side="left")
        label(intro, "SEU INVENTÁRIO", 8, PURPLE, "bold").pack(anchor="w")
        label(intro, "Sua conta, organizada.", 23, weight="bold").pack(anchor="w", pady=(1, 4))
        label(intro, "Personagens, equipamentos e artefatos em um só arquivo.", 10, MUTED).pack(anchor="w")
        self.convert_button = button(heading, "Abrir JSON pronto", self.convert)
        self.convert_button.pack(side="right", pady=(18, 0))
        self.server_button = button(heading, "Servidor", self.configure_server)
        self.server_button.pack(side="right", padx=(0, 10), pady=(18, 0))
        self.server_label = label(body, self.server_caption(), 9, MUTED)
        self.server_label.pack(anchor="w", pady=(10, 0))

        action = tk.Frame(body, bg=BG)
        action.pack(fill="x", pady=(19, 18))
        action.columnconfigure(0, weight=7)
        action.columnconfigure(1, weight=4)
        main = tk.Frame(action, bg=PANEL, highlightbackground="#413558", highlightthickness=1)
        main.grid(row=0, column=0, sticky="nsew", padx=(0, 16))
        tk.Frame(main, bg=ACCENT, width=3).pack(side="left", fill="y")
        content = tk.Frame(main, bg=PANEL, padx=23, pady=17)
        content.pack(fill="both", expand=True)
        over = tk.Frame(content, bg=PANEL)
        over.pack(fill="x")
        self.stage = label(over, "●  PRONTO PARA EXTRAIR", 8, PURPLE, "bold")
        self.stage.pack(side="left")
        label(over, "CAPTURA + ENVIO", 8, DIM).pack(side="right")
        label(content, "Abra o jogo. O resto é automático.", 17, weight="bold").pack(anchor="w", pady=(11, 5))
        self.capture_caption = label(content, "Inicie a captura e reabra o Epic Seven até o saguão.", 10, MUTED)
        self.capture_caption.pack(anchor="w")
        commands = tk.Frame(content, bg=PANEL)
        commands.pack(fill="x", pady=(15, 10))
        self.start_button = button(commands, "▶  Iniciar captura", self.start, primary=True)
        self.start_button.pack(side="left", padx=(0, 10))
        self.finish_button = button(commands, "Verificar e gerar", self.finish, state="disabled")
        self.finish_button.pack(side="left")
        self.cancel_button = button(commands, "Cancelar", self.abort, state="disabled")
        self.cancel_button.pack(side="right")
        status_row = tk.Frame(content, bg=PANEL)
        status_row.pack(fill="x")
        self.status_label = label(status_row, size=9, color=MUTED, textvariable=self.status, wraplength=360)
        self.status_label.pack(side="left", anchor="w")
        label(status_row, size=9, color=DIM, textvariable=self.counter).pack(side="right")

        guide = tk.Frame(action, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=22, pady=18)
        guide.grid(row=0, column=1, sticky="nsew")
        label(guide, "Três passos. Um arquivo.", 11, weight="bold").pack(anchor="w", pady=(0, 9))
        for index, title, desc in [(1, "Inicie a captura", "O extrator aguarda o login."),
                                   (2, "Reabra o Epic Seven", "Entre na conta que quer extrair."),
                                   (3, "Seu JSON está pronto", "Abra a pasta e use no seu site.")]:
            row = tk.Frame(guide, bg=PANEL)
            row.pack(fill="x", pady=4)
            circle = tk.Canvas(row, width=26, height=28, bg=PANEL, highlightthickness=0)
            circle.pack(side="left", padx=(0, 12))
            circle.create_oval(1, 1, 25, 25, outline="#484056", fill="#292436")
            circle.create_text(13, 13, text=str(index), fill=PURPLE, font=(FONT, 9, "bold"))
            copy = tk.Frame(row, bg=PANEL)
            copy.pack(side="left")
            label(copy, title, 10, INK, "bold").pack(anchor="w")
            label(copy, desc, 9, DIM).pack(anchor="w")

        latest = tk.Frame(body, bg=BG)
        latest.pack(fill="x", pady=(0, 12))
        label(latest, "Última extração", 13, weight="bold").pack(side="left")
        self.date_label = label(latest, "Nenhum arquivo carregado", 9, DIM)
        self.date_label.pack(side="right")
        stats = tk.Frame(body, bg=BG)
        stats.pack(fill="x")
        self.counts = {}
        for index, (key, title, caption) in enumerate([
                ("units", "Unidades", "Personagens e demais unidades"),
                ("equipment", "Equipamentos", "Peças livres e equipadas"),
                ("artifacts", "Artefatos", "Com vínculo por personagem"),
                ("imprints", "Imprints identificados", "Graus confirmados ou calculados")]):
            stats.columnconfigure(index, weight=1, uniform="stats")
            card = tk.Frame(stats, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=18, pady=10)
            card.grid(row=0, column=index, sticky="nsew", padx=(0 if index == 0 else 6, 0 if index == 3 else 6))
            top = tk.Frame(card, bg=PANEL)
            top.pack(fill="x")
            label(top, title, 10, MUTED).pack(side="left")
            label(top, "◇", 13, PURPLE).pack(side="right")
            self.counts[key] = label(card, "—", 25, INK, "bold")
            self.counts[key].pack(anchor="w", pady=(0, 1))
            label(card, caption, 8, DIM).pack(anchor="w")

        inventory = tk.Frame(body, bg=BG)
        inventory.pack(fill="x", pady=(10, 14))
        self.extra_counts = label(inventory, "Os dados da conta aparecerão após a extração.", 9, MUTED)
        self.extra_counts.pack(side="left")
        self.details_button = tk.Button(inventory, text="Cobertura dos dados  ↗", command=self.show_coverage,
                                        bg=BG, fg=PURPLE, activebackground=BG, activeforeground=INK,
                                        bd=0, cursor="hand2", font=(FONT, 9), state="disabled")
        self.details_button.pack(side="right")

        style = ttk.Style(self.root)
        style.theme_use("clam")
        style.configure("Extract.Vertical.TScrollbar", background=BORDER, troughcolor=BG,
                        bordercolor=BG, lightcolor=BORDER, darkcolor=BORDER, arrowcolor=MUTED, width=10)
        style.map("Extract.Vertical.TScrollbar", background=[("active", "#4a405b")])

        footer = tk.Frame(body, bg=BG)
        footer.pack(fill="x", pady=(15, 0))
        file_copy = tk.Frame(footer, bg=BG)
        file_copy.pack(side="left")
        self.file_title = label(file_copy, "Nenhum JSON gerado", 10, INK, "bold")
        self.file_title.pack(anchor="w")
        label(file_copy, "JSON salvo neste PC. Captura processada pelo servidor configurado.", 9, DIM).pack(anchor="w", pady=(2, 0))
        self.save_button = button(footer, "Salvar cópia do JSON", self.save_copy, primary=True, state="disabled")
        self.save_button.pack(side="right", padx=(10, 0))
        self.open_button = button(footer, "Abrir pasta", self.open_output, state="disabled")
        self.open_button.pack(side="right")
        # The legacy controller writes its textual report here; detailed
        # coverage is available through its own dialog in this presentation.
        self.result = tk.Text(body, height=1, state="disabled")

    def _status_changed(self):
        message = self.status.get()
        failed = message.startswith("Falha:")
        self.status_label.configure(fg="#e29b91" if failed else MUTED)
        if failed:
            text, color = "●  VERIFIQUE A CAPTURA", "#e29b91"
        elif self.busy:
            text, color = "●  CAPTURA EM ANDAMENTO", PURPLE
        else:
            text, color = "●  PRONTO PARA EXTRAIR", PURPLE
        self.stage.configure(text=text, fg=color)
        if message.startswith("Decodificando") or message.startswith("Encerrando"):
            self.stage.configure(text="●  PREPARANDO SEU ARQUIVO")

    def set_busy(self, busy):
        super().set_busy(busy)
        self.start_button.configure(text="Capturando…" if busy else "▶  Iniciar captura")

    def show_result(self, path, export):
        # Do not display personally identifying local paths in the main view.
        super().show_result(path, export)
        self.export = export
        summary = export["summary"]
        for key, widget in self.counts.items():
            number = summary.get(key, 0) if key != "imprints" else sum(bool(h.get("imprint", {}).get("grade")) for h in export["heroes"])
            widget.configure(text=f"{number:,}".replace(",", "."))
        self.extra_counts.configure(text=f"+ {summary.get('exclusiveEquipment', 0)} exclusivos   ·   "
                                   f"{summary.get('inventoryEntries', 0)} entradas de itens e materiais   ·   "
                                   f"{summary.get('currencyTypes', 0)} tipos de moeda")
        try:
            date = datetime.fromisoformat(export["generatedAt"]).astimezone().strftime("%d/%m/%Y às %H:%M")
        except (KeyError, ValueError):
            date = "Horário indisponível"
        self.date_label.configure(text=f"●  Arquivo salvo   ·   {date}", fg=GREEN)
        self.file_title.configure(text="conta.json  ·  Pronto para usar")
        self.save_button.configure(state="normal")
        self.details_button.configure(state="normal")

    def dialog(self, title, content):
        window = tk.Toplevel(self.root)
        window.title(title)
        x = max(0, self.root.winfo_rootx() + (self.root.winfo_width() - 640) // 2)
        y = max(0, self.root.winfo_rooty() + (self.root.winfo_height() - 520) // 2)
        window.geometry(f"640x520+{x}+{y}")
        window.minsize(560, 400)
        window.configure(bg=BG)
        window.transient(self.root)
        label(window, title, 18, INK, "bold").pack(anchor="w", padx=25, pady=(22, 12))
        button(window, "Fechar", window.destroy).pack(side="bottom", anchor="e", padx=25, pady=(0, 20))
        text = tk.Text(window, bg=PANEL, fg=INK, relief="flat", wrap="word", font=(FONT, 11),
                       height=10, padx=18, pady=15, spacing3=9, selectbackground="#493773", insertbackground=PURPLE)
        text.pack(fill="both", expand=True, padx=25, pady=(0, 15))
        text.insert("1.0", content)
        text.configure(state="disabled")
        window.bind("<Escape>", lambda _: window.destroy())

    def show_coverage(self):
        if not self.export:
            return
        text = ("O arquivo contém os dados retornados no login capturado. Inventários que o jogo carrega depois "
                "podem exigir uma extração adicional.\n\n"
                "O JSON distingue imprints conferidos no jogo e graus calculados; "
                "campos ausentes permanecem como não informados.\n\n")
        text += "\n".join(self.export.get("warnings", []))
        self.dialog("Cobertura dos dados", text)

    def save_copy(self):
        if not self.last_export:
            return
        target = filedialog.asksaveasfilename(parent=self.root, title="Salvar cópia da conta", initialfile="conta.json",
                                             defaultextension=".json", filetypes=[("Arquivo JSON", "*.json")])
        if not target:
            return
        try:
            save_export_copy(self.last_export, target)
            self.status.set("Cópia do JSON salva.")
        except (OSError, ValueError) as exc:
            self.status.set(f"Falha: {exc}")


def main():
    parser = argparse.ArgumentParser(description="Interface local do extrator EpicSevenBuilds")
    parser.add_argument("--preview", action="store_true", help="Identificar a janela como prévia visual")
    args = parser.parse_args()
    root = tk.Tk()
    ExtractorDashboard(root, preview=args.preview)
    root.mainloop()


if __name__ == "__main__":
    main()
