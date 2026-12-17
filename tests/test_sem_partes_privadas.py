"""O repositório público (a produção) nunca rastreia as partes privadas.

O EpicSevenBuilds-privado é o repositório de testes e tem tudo, inclusive o
decodificador do extrator e a arte extraída do jogo. Quando uma mudança vem de
lá para cá num pull request, este teste barra o que trouxer junto uma dessas
partes. No repositório privado ele é pulado.

Execute da raiz do projeto:
python -m unittest tests.test_sem_partes_privadas -v
"""
import subprocess
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent

# Pastas que nunca entram aqui, mesmo que alguém mexa no .gitignore
PASTAS_PROIBIDAS = ("privado/", "static/jogo/", "static/artefatos/")


def git(*args):
    r = subprocess.run(["git", *args], cwd=RAIZ, capture_output=True, text=True, encoding="utf-8")
    return r.stdout if r.returncode == 0 else None


def e_o_repositorio_publico():
    url = (git("config", "--get", "remote.origin.url") or "").strip().rstrip("/")
    if url.endswith(".git"):
        url = url[:-4]
    return url.lower().endswith("/epicsevenbuilds")


@unittest.skipUnless(e_o_repositorio_publico(), "só vale no repositório público")
class SemPartesPrivadas(unittest.TestCase):
    def test_nenhum_arquivo_rastreado_esta_no_gitignore(self):
        rastreados_e_ignorados = git("ls-files", "-ci", "--exclude-standard")
        self.assertIsNotNone(rastreados_e_ignorados)
        self.assertEqual(rastreados_e_ignorados.split(), [],
                         "arquivo listado no .gitignore entrou no repositório público")

    def test_pastas_privadas_fora(self):
        rastreados = git("ls-files") or ""
        achados = [c for c in rastreados.splitlines() if c.startswith(PASTAS_PROIBIDAS)]
        self.assertEqual(achados, [], "parte privada entrou no repositório público")


if __name__ == "__main__":
    unittest.main()
