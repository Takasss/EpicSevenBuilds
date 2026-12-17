"""Cópia do repositório privado para o público (scripts/espelhar_publico.py).

Execute da raiz do projeto:
python -m unittest tests.test_espelho -v
"""
import importlib.util
import subprocess
import tempfile
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("espelhar_publico", RAIZ / "scripts" / "espelhar_publico.py")
espelho = importlib.util.module_from_spec(spec)
spec.loader.exec_module(espelho)


def git(repo, *args):
    return subprocess.run(["git", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", *args],
                          cwd=repo, check=True, capture_output=True, text=True).stdout


class Espelho(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        base = Path(self._tmp.name)
        self.privado, self.publico = base / "privado", base / "publico"
        self.privado.mkdir(); self.publico.mkdir()
        git(self.privado, "init", "-q")
        git(self.publico, "init", "-q")
        git(self.publico, "config", "user.name", "espelho")
        git(self.publico, "config", "user.email", "espelho@users.noreply.github.com")
        (self.publico / "velho.txt").write_text("saiu do projeto\n", encoding="utf-8")
        git(self.publico, "add", "-A"); git(self.publico, "commit", "-q", "-m", "antes")

    def commit_privado(self, arquivos, autor="Fulano <fulano@exemplo.invalid>", titulo="Mudança"):
        for nome, texto in arquivos.items():
            (self.privado / nome).parent.mkdir(parents=True, exist_ok=True)
            (self.privado / nome).write_bytes(texto)
        git(self.privado, "add", "-A")
        git(self.privado, "-c", "user.name=x", "-c", "user.email=x@exemplo.invalid",
            "commit", "-q", "--author", autor, "-m", titulo)

    def arquivos_do_publico(self):
        return set(git(self.publico, "ls-files").split())

    def test_copia_o_site_sem_as_partes_privadas_e_byte_a_byte(self):
        self.commit_privado({
            ".publico-fora": b"# comentario\nprivado/\nstatic/jogo/\napp_desktop/extractor.py\n.publico-fora\n",
            "admin.py": b"print('ok')\r\n",
            "app_desktop/cliente.py": b"cliente\n",
            "app_desktop/extractor.py": b"decodificador\n",
            "privado/operacao.md": b"guia\n",
            "static/jogo/arte.webp": b"\x00\x01arte",
            "static/public.js": b"js\n",
        })
        self.assertTrue(espelho.espelhar(self.privado, self.publico))
        self.assertEqual(self.arquivos_do_publico(), {"admin.py", "app_desktop/cliente.py", "static/public.js"})
        self.assertEqual((self.publico / "admin.py").read_bytes(), b"print('ok')\r\n")
        self.assertFalse((self.publico / "velho.txt").exists())

    def test_autor_e_titulo_vem_do_commit_original_sem_e_mail_pessoal(self):
        self.commit_privado({".publico-fora": b"privado/\n", "a.txt": b"1\n"},
                            autor="Renan <renan@exemplo.invalid>", titulo="Aba nova")
        espelho.espelhar(self.privado, self.publico)
        nome, email, titulo = git(self.publico, "log", "-1", "--format=%an%n%ae%n%s").split("\n")[:3]
        self.assertEqual((nome, email, titulo), ("espelho", "espelho@users.noreply.github.com", "Aba nova"))

    def test_e_mail_noreply_do_autor_e_mantido(self):
        self.commit_privado({".publico-fora": b"privado/\n", "a.txt": b"1\n"},
                            autor="Taka <1+Taka@users.noreply.github.com>")
        espelho.espelhar(self.privado, self.publico)
        self.assertEqual(git(self.publico, "log", "-1", "--format=%ae").strip(), "1+Taka@users.noreply.github.com")

    def test_juncao_de_pull_request_usa_o_commit_do_pull_request(self):
        self.commit_privado({".publico-fora": b"privado/\n", "a.txt": b"1\n"})
        git(self.privado, "checkout", "-q", "-b", "ramo")
        self.commit_privado({"b.txt": b"2\n"}, autor="Taka <1+Taka@users.noreply.github.com>", titulo="Aba nova")
        git(self.privado, "checkout", "-q", "-")
        git(self.privado, "-c", "user.name=Nome Real", "-c", "user.email=pessoal@exemplo.invalid",
            "merge", "-q", "--no-ff", "ramo", "-m", "Merge pull request #9 from x/ramo")
        espelho.espelhar(self.privado, self.publico)
        nome, email, titulo = git(self.publico, "log", "-1", "--format=%an%n%ae%n%s").split("\n")[:3]
        self.assertEqual((nome, email, titulo), ("Taka", "1+Taka@users.noreply.github.com", "Aba nova"))

    def test_commit_que_so_mexe_no_privado_nao_gera_commit_no_publico(self):
        self.commit_privado({".publico-fora": b"privado/\n", "a.txt": b"1\n"})
        espelho.espelhar(self.privado, self.publico)
        antes = git(self.publico, "rev-parse", "HEAD")
        self.commit_privado({"privado/guia.md": b"novo guia\n"})
        self.assertFalse(espelho.espelhar(self.privado, self.publico))
        self.assertEqual(git(self.publico, "rev-parse", "HEAD"), antes)

    def test_lista_sem_a_pasta_privado_para_tudo(self):
        self.commit_privado({".publico-fora": b"static/jogo/\n", "privado/segredo.md": b"x\n"})
        with self.assertRaises(SystemExit):
            espelho.espelhar(self.privado, self.publico)
        self.assertEqual(self.arquivos_do_publico(), {"velho.txt"})

    @unittest.skipUnless((RAIZ / ".publico-fora").exists(), "a lista só existe no repositório privado")
    def test_lista_real_do_projeto_cobre_o_decodificador_e_a_arte(self):
        lista = espelho.ler_lista((RAIZ / ".publico-fora").read_text(encoding="utf-8"))
        for caminho in ("privado/operacao.md", "static/jogo/x.webp", "static/artefatos/y.png",
                        "app_desktop/extractor_decoder.py", "app_desktop/extractor_servidor.py",
                        ".github/workflows/espelho.yml"):
            self.assertTrue(espelho.fica_fora(caminho, lista), caminho)
        for caminho in ("admin.py", "app_desktop/cliente.py", "static/public.js", ".github/workflows/testes.yml"):
            self.assertFalse(espelho.fica_fora(caminho, lista), caminho)


if __name__ == "__main__":
    unittest.main()
