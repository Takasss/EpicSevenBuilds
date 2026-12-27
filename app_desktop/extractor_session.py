"""Capture-only lifecycle: receiving stays independent from HTTPS uploads."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
import time

from .extractor_io import ROOT, save_export, write_json
from .extractor_capture import Npcap
from .extractor_remote import RemoteDecoder, WaitingForLogin, TemporaryServerError


OPEN_STORAGE = ("Conta lida. Agora abra o Repositório no jogo para incluir as peças guardadas, "
                "ou clique em Verificar e gerar para salvar sem elas.")


def storage_missing(export):
    """O servidor leu a conta, mas as peças do Repositório ainda não passaram."""
    storage = export.get("coverage", {}).get("storage") if isinstance(export, dict) else None
    return isinstance(storage, dict) and storage.get("status") == "missing"


class CaptureSession:
    def __init__(self, stop, cancel, check, events, remote=None):
        self.stop, self.cancel, self.check, self.events = stop, cancel, check, events
        self.future = None
        self.remote = remote
        self.retry_at = 0
        self.retry_pending = False
        self.detected = None
        self.partial = None        # conta completa, ainda sem o Repositório
        self.finishing = False     # a pessoa pediu para gerar com o que houver
        self.failures = 0
        self.last_size = -1
        self.last_probe = 0
        self.stats = {}
        self.warnings = []
        self.last_wait = "Nenhuma resposta completa de login recebida."

    def progress(self, stats):
        self.stats = stats
        self.events.put(("progress", stats))

    def ready(self, count, warnings):
        self.warnings = warnings
        self.events.put(("ready", count, warnings))

    def accept_future(self):
        try:
            export = self.future.result()
            self.retry_pending = False
            self.failures = 0
            if storage_missing(export) and not self.finishing:
                self.partial = export
                self.last_wait = OPEN_STORAGE
                self.events.put(("waiting", OPEN_STORAGE))
            else:
                self.detected = export
        except WaitingForLogin as exc:
            self.last_wait = str(exc)
            self.retry_pending = False
            self.events.put(("waiting", self.last_wait))
        except TemporaryServerError as exc:
            self.last_wait = str(exc)
            self.retry_pending = True
            self.retry_at = time.monotonic() + exc.retry_after
            self.events.put(("waiting", self.last_wait))
            self.give_up_on_storage()
        except Exception:
            # Com a conta já lida, uma falha ao buscar o Repositório não a perde.
            if self.partial is None:
                raise
            self.retry_pending = False
            self.events.put(("waiting", OPEN_STORAGE))
            self.give_up_on_storage()
        finally:
            self.future = None

    def give_up_on_storage(self):
        self.failures += 1
        if self.partial is not None and self.finishing and self.failures >= 3:
            self.detected = self.partial

    def tick(self, blocks):
        if self.cancel.is_set():
            self.stop.set()
            return
        if self.future is not None and self.future.done():
            self.accept_future()
        if self.detected is not None:
            self.stop.set()
            return
        manual = self.check.is_set()
        if self.future is not None:
            return
        changed = blocks.byte_count != self.last_size
        now = time.monotonic()
        if now < max(self.retry_at, self.last_probe + 8):
            return
        if manual:
            self.check.clear()
            if self.partial is not None:
                self.finishing = True
                if not changed:
                    self.detected = self.partial
                    self.stop.set()
                    return
        # Depois da conta lida, conversa miúda do jogo não vale um novo envio.
        enough = blocks.byte_count >= 16000 if self.partial is None else blocks.byte_count >= self.last_size + 2000
        if manual or self.finishing or self.retry_pending or (changed and enough):
            if not blocks.byte_count:
                self.events.put(("waiting", "Nenhum dado do jogo recebido. Reabra o jogo e entre no saguão."))
                return
            # Snapshot on the receiving thread; decoder never touches mutable TCP
            # buffers. At most one job exists, regardless of click/packet rate.
            snapshot = blocks.blocks()
            self.last_size, self.last_probe = blocks.byte_count, now
            self.events.put(("checking",) if self.partial is None else
                            ("checking", "Procurando as peças do Repositório; a captura continua ativa..."))
            self.future = self.pool.submit(self.remote.decode, snapshot)

    def diagnostic(self, outcome, detail=""):
        path = ROOT / "cache" / "extractor_diagnostics" / (datetime.now().strftime("%Y%m%d_%H%M%S_%f") + ".json")
        try:
            write_json(path, {"outcome": outcome, "detail": detail,
                             "captureStats": self.stats, "interfaceWarnings": self.warnings})
            return path
        except OSError:
            return None  # Diagnostic failure must not mask the actual failure.

    def run(self, seconds=600):
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="e7-upload")
        try:
            self.remote = self.remote or RemoteDecoder.from_settings()
            self.events.put(("waiting", "Verificando conexão com o servidor..."))
            try:
                self.remote.check_ready()
            except TemporaryServerError:
                raise RuntimeError("Não foi possível conectar ao servidor. Confira a conexão e inicie novamente.") from None
            if self.cancel.is_set():
                self.events.put(("cancelled",))
                return
            blocks, self.warnings = Npcap().capture(self.stop, seconds=seconds,
                on_ready=self.ready, on_progress=self.progress, on_tick=self.tick)
            self.stats = blocks.stats()
            if self.cancel.is_set():
                self.events.put(("cancelled",))
                return
            if self.future is not None:
                while not self.future.done():
                    if self.cancel.wait(0.1):
                        self.events.put(("cancelled",))
                        return
                self.accept_future()
            if self.detected is None and blocks.byte_count and blocks.byte_count != self.last_size:
                try:
                    self.detected = self.remote.decode(blocks.blocks())
                except (WaitingForLogin, TemporaryServerError) as exc:
                    self.last_wait = str(exc)
                except Exception:
                    if self.partial is None:
                        raise
            if self.detected is None:
                self.detected = self.partial   # sem o Repositório, com o aviso no arquivo
            if self.detected is None:
                loss = " Houve perda de pacotes; reinicie a captura." if self.stats.get("droppedPackets") else ""
                raise RuntimeError(f"Tempo de captura esgotado. {self.last_wait}{loss}")
            self.events.put(("decoding",))
            if self.cancel.is_set():
                self.events.put(("cancelled",))
                return
            path, export = save_export(self.detected, capture_stats=self.stats)
            self.diagnostic("success")
            self.events.put(("done", path, export))
        except Exception as exc:
            if self.cancel.is_set():
                self.events.put(("cancelled",))
            else:
                log = self.diagnostic("error", str(exc))
                self.events.put(("error", str(exc) + (f" Diagnóstico: {log.name}" if log else "")))
        finally:
            self.pool.shutdown(wait=False, cancel_futures=True)
