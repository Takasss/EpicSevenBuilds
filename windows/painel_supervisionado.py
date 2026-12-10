"""Supervisao sem janelas de console, compartilhada pelo painel e pelo bot."""
from __future__ import annotations

import ctypes
from ctypes import wintypes
from datetime import datetime
from pathlib import Path
import os
import socket
import subprocess
import sys
import time
import traceback

ROOT = Path(__file__).resolve().parent.parent
LOG_DIR = ROOT / "logs"


def log(message: str, target: str = "Painel") -> None:
    LOG_DIR.mkdir(exist_ok=True)
    with (LOG_DIR / f"{target.lower()}-supervisor.log").open("a", encoding="utf-8") as stream:
        stream.write(f"{datetime.now().astimezone().isoformat()} PID={os.getpid()} {message}\n")


def listening(port: int = 8711) -> bool:
    with socket.socket() as probe:
        probe.settimeout(1)
        return probe.connect_ex(("127.0.0.1", port)) == 0


def run(script: str = "admin.py", target: str = "Painel", port: int | None = 8711) -> int:
    if (script, target, port) not in (("admin.py", "Painel", 8711), ("teste.py", "Bot", None)):
        raise ValueError("Alvo de supervisao invalido")

    def write_log(message: str) -> None:
        log(message, target)

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
    kernel.CreateMutexW.restype = wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel.WaitForSingleObject.restype = wintypes.DWORD
    kernel.ReleaseMutex.argtypes = [wintypes.HANDLE]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.CreateMutexW(None, False, f"Local\\EpicSevenBuilds-{target}")
    if not handle:
        raise ctypes.WinError(ctypes.get_last_error())
    owned = False
    try:
        result = kernel.WaitForSingleObject(handle, 0)
        if result == 258:  # WAIT_TIMEOUT: another supervisor owns the mutex.
            return 0
        if result not in (0, 128):  # WAIT_OBJECT_0 / WAIT_ABANDONED
            raise ctypes.WinError(ctypes.get_last_error())
        owned = True
        executable = Path(sys.executable).with_name("python.exe")
        if not executable.is_file():
            raise FileNotFoundError(executable)
        write_log("Supervisor sem console iniciado.")
        while True:
            if port is not None and listening(port):
                write_log("Acompanhando painel existente; nenhuma segunda instancia sera criada.")
                while listening(port):
                    time.sleep(5)
                # Give an older/manual batch supervisor time to restart its
                # worker before taking over. Normal owned restarts use 15s.
                time.sleep(45)
                continue
            with (LOG_DIR / f"{Path(script).stem}.log").open("ab", buffering=0) as output:
                output.write(f"\n===== iniciando {script} sem console em {datetime.now().astimezone().isoformat()}\n".encode())
                child = subprocess.Popen(
                    [str(executable), "-u", script], cwd=ROOT,
                    stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                    creationflags=subprocess.CREATE_NO_WINDOW,
                    env={**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1"},
                )
                write_log(f"Python do {target.lower()} iniciado: PID={child.pid}.")
                code = child.wait()
                output.write(f"\n===== {script} encerrou com codigo {code}; recuperacao em 15s\n".encode())
            write_log(f"Python encerrou com codigo {code}; recuperacao em 15s.")
            time.sleep(15)
    finally:
        if owned:
            kernel.ReleaseMutex(handle)
        kernel.CloseHandle(handle)


if __name__ == "__main__":
    try:
        sys.exit(run())
    except Exception:
        log(traceback.format_exc())
        sys.exit(1)
