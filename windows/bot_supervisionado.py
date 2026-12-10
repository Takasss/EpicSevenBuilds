"""Entrada do bot para a tarefa Windows, sem janelas de console."""
import sys
import traceback

from painel_supervisionado import log, run

if __name__ == "__main__":
    try:
        sys.exit(run("teste.py", "Bot", None))
    except Exception:
        log(traceback.format_exc(), "Bot")
        sys.exit(1)
