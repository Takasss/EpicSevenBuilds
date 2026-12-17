"""Copia o repositório privado para o público, sem as partes privadas.

O trabalho acontece no repositório privado, que tem o projeto inteiro. O
público é uma cópia dele sem os caminhos listados em `.publico-fora`. Este
script roda no GitHub (`.github/workflows/espelho.yml`) a cada commit no
`main` do privado:

1. apaga tudo do clone do público (menos o `.git`);
2. extrai ali o commit do privado, byte a byte (`git archive`);
3. tira os caminhos de `.publico-fora` e confere que nenhum sobrou;
4. se mudou alguma coisa, faz um commit com o autor e o título do commit
   original.

Quem envia (`git push`) é o workflow. Uso:

    python scripts/espelhar_publico.py <clone do privado> <clone do público>
"""
import io
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path


def git(repo, *args, entrada=None):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], cwd=repo, input=entrada,
                       capture_output=True)
    if r.returncode:
        raise SystemExit(f"git {' '.join(args)}: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout


def ler_lista(texto):
    """Caminhos de `.publico-fora`: sem comentários nem linhas vazias."""
    return [l.strip() for l in texto.splitlines() if l.strip() and not l.lstrip().startswith("#")]


def fica_fora(caminho, lista):
    for item in lista:
        if item.endswith("/"):
            if caminho.startswith(item):
                return True
        elif caminho == item:
            return True
    return False


def espelhar(privado, publico):
    privado, publico = Path(privado), Path(publico)
    lista = ler_lista((privado / ".publico-fora").read_text(encoding="utf-8"))
    if "privado/" not in lista:
        raise SystemExit(".publico-fora sem a linha privado/: lista quebrada, nada foi copiado")

    for item in publico.iterdir():
        if item.name == ".git":
            continue
        shutil.rmtree(item) if item.is_dir() else item.unlink()

    pacote = io.BytesIO(git(privado, "archive", "--format=tar", "HEAD"))
    with tarfile.open(fileobj=pacote) as tar:
        membros = [m for m in tar.getmembers() if not fica_fora(m.name, lista)]
        tar.extractall(publico, members=membros, filter="data")

    git(publico, "add", "-A")
    sobrou = [c for c in git(publico, "ls-files", "-z").decode("utf-8").split("\0") if c and fica_fora(c, lista)]
    if sobrou:
        raise SystemExit(f"caminho privado na cópia do público: {sobrou[:5]}")

    if not git(publico, "status", "--porcelain").strip():
        print("o público já está igual; nada a enviar")
        return False
    sha = git(privado, "rev-parse", "HEAD").decode().strip()
    nome, email = git(privado, "log", "-1", "--format=%an%n%ae").decode().strip().split("\n")
    # o e-mail do autor só aparece no público se for o noreply do GitHub
    if not email.endswith("@users.noreply.github.com"):
        email = git(publico, "config", "user.email").decode().strip()
    autor = f"{nome} <{email}>"
    titulo = git(privado, "log", "-1", "--format=%s").decode().strip()
    data = git(privado, "log", "-1", "--format=%aI").decode().strip()
    git(publico, "commit", "-q", "--author", autor, "--date", data, "-F", "-",
        entrada=f"{titulo}\n\nCópia do repositório privado ({sha[:10]}).\n".encode("utf-8"))
    print(f"commit no público: {titulo}")
    return True


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    espelhar(sys.argv[1], sys.argv[2])
