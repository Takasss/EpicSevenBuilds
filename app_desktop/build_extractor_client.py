"""Build an allowlisted capture-only ZIP; never include cache or credentials."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
CLIENT_FILES = (
    "Extrair Conta E7.cmd", "app_desktop/run_extractor.ps1",
    "app_desktop/extractor_capture.py", "app_desktop/extractor_dashboard.py",
    "app_desktop/extractor_gui.py", "app_desktop/extractor_io.py",
    "app_desktop/extractor_protocol.py", "app_desktop/extractor_remote.py",
    "app_desktop/extractor_session.py", "app_desktop/EXTRACTOR_CLIENT.md",
    "app_desktop/extractor_entry.py",
    "app_desktop/extractor_safety.py",
)
EXECUTABLE_NAME = "EpicSevenBuilds-Extrator"
QUICK_START = """EPICSEVENBUILDS - EXTRATOR DE CONTA (WINDOWS 64 BITS)

1. Extraia todos os arquivos do ZIP para uma pasta.
2. Abra EpicSevenBuilds-Extrator.exe.
3. Clique em Iniciar captura, reabra o Epic Seven e entre no saguão.
4. Quando o programa pedir, abra o Repositório no jogo (as peças guardadas).
   Sem peças guardadas, clique em Verificar e gerar.
5. Aguarde o arquivo e clique em Salvar cópia do JSON.

Não precisa instalar Python. O Npcap deve estar instalado.
Conexão com a internet necessária. Servidor: https://epicseven.takinhaflix.com

Se você recebeu acesso.json, mantenha-o ao lado do executável: o acesso é
configurado automaticamente. Sem esse arquivo, use Servidor para importar
uma configuração privada fornecida pelo responsável pelo teste.

Não repasse seu ZIP individual ou acesso.json. O acesso pode ser revogado
e expira após o período de teste. O ZIP público não contém uma chave.

O app captura e envia respostas do jogo ao servidor para decodificação.
Essas respostas podem conter dados e identificadores da conta. O app não
lê arquivos do jogo. A rota não mantém um arquivo de captura; o servidor
HTTP pode usar arquivos temporários durante o processamento.

Os JSONs ficam em %LOCALAPPDATA%\\EpicSevenBuilds\\Extrator\\cache\\extractor_runs.
O botão Abrir pasta leva até eles. Nenhum inventário acompanha este pacote.
Cancelar interrompe novos envios; não desfaz um envio já realizado.

Versão de testes. A decodificação no servidor não garante proteção contra ban.
Captura passiva, sem alteração de arquivos ou memória do jogo. A gravação em
pastas reconhecidas do jogo, launcher ou sistema é bloqueada. Salvar cópia
aceita apenas JSON de conta; não substitui configurações de outros apps.
Veja SEGURANCA.txt para o alcance e os limites dessas proteções.
"""


def build(output):
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in CLIENT_FILES:
            archive.write(ROOT / name, name)
        archive.writestr("app_desktop/__init__.py", "")
    return output


def build_executable(output):
    """Compile from a clean allowlist, never from the full site's directory."""
    if os.name != "nt":
        raise RuntimeError("O executável Windows deve ser compilado no Windows.")
    output = Path(output).resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    build_root = ROOT / "scratch" / "extractor-builds"
    build_root.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="client-", dir=build_root)).resolve()
    if not work.is_relative_to(build_root.resolve()):
        raise RuntimeError("Diretório de compilação fora da pasta esperada.")
    source = work / "source"
    source.mkdir()
    for name in CLIENT_FILES:
        if name.endswith(".py"):
            target = source / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(ROOT / name, target)
    (source / "app_desktop" / "__init__.py").write_text("", encoding="utf-8")
    # Direct imports make dependencies explicit to the packager; the module's
    # script entry handles both normal launch and the no-capture smoke test.
    shutil.copy2(ROOT / "app_desktop/extractor_entry.py", source / "main.py")
    command = [sys.executable, "-m", "PyInstaller", "--onefile", "--windowed", "--noupx",
               "--name", EXECUTABLE_NAME, "--distpath", str(work / "dist"),
               "--workpath", str(work / "build"), "--specpath", str(work),
               "--paths", str(source), str(source / "main.py")]
    for name in ("admin", "e7_extractor_service", "flask", "app_desktop.extractor",
                 "app_desktop.extractor_decoder", "app_desktop.extractor_metadata", "app_desktop.extractor_images"):
        command += ["--exclude-module", name]
    environment = os.environ.copy()
    environment.pop("PYTHONPATH", None)
    subprocess.run(command, cwd=source, env=environment, check=True)
    executable = work / "dist" / (EXECUTABLE_NAME + ".exe")
    manifest = {
        "executable": {"name": executable.name, "sha256": hashlib.sha256(executable.read_bytes()).hexdigest()},
        "clientSources": {name: hashlib.sha256((source / name).read_bytes()).hexdigest()
                          for name in CLIENT_FILES if name.endswith(".py")},
        "scope": "capture-only; no live-login or account transfer performed by this build",
    }
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.write(executable, executable.name)
        archive.writestr("LEIA-ME.txt", QUICK_START.encode("utf-8-sig"))
        archive.writestr("SEGURANCA.txt", (ROOT / "app_desktop/EXTRACTOR_CLIENT.md").read_bytes())
        archive.writestr("manifesto.json", json.dumps(manifest, ensure_ascii=False, indent=2))
    output.with_suffix(".sha256").write_text(hashlib.sha256(output.read_bytes()).hexdigest() + "  " + output.name + "\n")
    return output


def main():
    parser = argparse.ArgumentParser(description="Empacotar somente o cliente de captura.")
    parser.add_argument("--exe", action="store_true", help="Gerar EXE autônomo com PyInstaller")
    parser.add_argument("--output", type=Path,
                        default=ROOT / "cache" / "extractor_client_package" / "EpicSevenBuilds-Extrator.zip")
    args = parser.parse_args()
    print(build_executable(args.output) if args.exe else build(args.output))


if __name__ == "__main__":
    main()
