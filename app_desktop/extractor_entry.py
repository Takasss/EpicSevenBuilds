"""Entry point for the Windows capture-only executable."""
import sys

from app_desktop.extractor_dashboard import ExtractorDashboard, main


def self_test(report_path):
    """Exercise bundled Tk, Npcap loading and paths, without capture or network."""
    import tkinter as tk
    from app_desktop.extractor_capture import Npcap
    from app_desktop.extractor_io import ROOT, CONFIG_PATH, write_json
    from app_desktop.extractor_remote import load_settings
    from app_desktop.extractor_remote import RemoteDecoder
    report = {"frozen": bool(getattr(sys, "frozen", False)), "capturesStarted": 0, "networkRequests": 0}
    original_capture, original_request = Npcap.capture, RemoteDecoder.request
    def forbidden_capture(*args, **kwargs):
        report["capturesStarted"] += 1
        raise RuntimeError("O autoteste não pode iniciar captura.")
    def forbidden_request(*args, **kwargs):
        report["networkRequests"] += 1
        raise RuntimeError("O autoteste não pode enviar requisições.")
    Npcap.capture, RemoteDecoder.request = forbidden_capture, forbidden_request
    root = None
    try:
        root = tk.Tk()
        root.withdraw()
        window = ExtractorDashboard(root)
        root.update_idletasks()
        report["tkReady"] = True
        report["npcapInterfaces"] = len(Npcap().devices())
        report["dataDirectory"] = str(ROOT)
        settings = load_settings()
        report["serverUrl"] = settings["serverUrl"]
        report["accessConfigured"] = bool(settings["token"])
        report["usesSidecar"] = CONFIG_PATH.name == "acesso.json"
        forbidden = ("app_desktop.extractor", "app_desktop.extractor_decoder",
                     "app_desktop.extractor_metadata", "app_desktop.extractor_images", "admin", "flask")
        report["serverModulesLoaded"] = [name for name in forbidden if name in sys.modules]
        if report["serverModulesLoaded"]:
            raise RuntimeError("O cliente carregou um componente do servidor.")
        report["ok"] = True
        window.closed = True
    except Exception as exc:
        report.update(ok=False, error=type(exc).__name__ + ": " + str(exc))
    finally:
        Npcap.capture, RemoteDecoder.request = original_capture, original_request
        if root is not None:
            root.destroy()
        write_json(report_path, report)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--self-test":
        raise SystemExit(self_test(sys.argv[2]))
    main()
