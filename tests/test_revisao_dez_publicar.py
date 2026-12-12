"""Revisão de dezembro de 2026: a publicação que falha no meio não se dá por
publicada.

Roda o `scripts/publicar.py` inteiro contra um repositório git temporário e um
servidor de mentira (uma pasta), sem rede:

* a marca `.publicado` só chega depois de todos os arquivos;
* extração que falha deixa a marca antiga, e publicar de novo reenvia o que
  faltou;
* arquivo que não deu para apagar fica pendente e a publicação seguinte tenta
  de novo;
* com o servidor já no commit, dá para só reiniciar o painel;
* painel que não foi derrubado não vira "publicado".
"""
import io
import json
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from scripts import publicar

# guardado antes de o teste trocar `publicar.Servidor` pelo de mentira
_COPIAS_DE_VERDADE = publicar.Servidor.copias


class ServidorDeMentira:
    """A pasta do site no servidor, com os poucos comandos que o script usa."""
    pasta_do_teste = None
    falhar_extracao_em = None      # nome de arquivo: a extração para nele
    nao_apagar = set()
    reinicio = "{m}=1 falharam=0"
    ordem = []                     # o que foi escrito no servidor, em ordem
    reinicios = 0

    def __init__(self, cfg):
        self.pasta = Path(self.pasta_do_teste)

    def rodar(self, comando, tolerar=False):
        cls = type(self)
        if comando.startswith("type "):
            arq = self.pasta / publicar.MARCA
            return arq.read_text(encoding="utf-8") if arq.exists() else ""
        if comando.startswith("if not exist scratch"):
            (self.pasta / "scratch").mkdir(exist_ok=True)
            return ""
        if comando.startswith("tar -czf"):
            nomes = (self.pasta / "scratch" / "_pub_lista.txt").read_text(encoding="utf-8").split()
            with tarfile.open(self.pasta / "scratch" / "_pub_srv.tgz", "w:gz") as tar:
                for nome in nomes:
                    if (self.pasta / nome).is_file():
                        tar.add(self.pasta / nome, arcname=nome)
            return ""
        if comando.startswith("tar -xzf"):
            with tarfile.open(self.pasta / "scratch" / "_pub.tgz") as tar:
                for m in tar:
                    if m.name == cls.falhar_extracao_em:
                        if tolerar:
                            return ""
                        raise SystemExit(f"servidor: {comando}\ntar: {m.name}: Permission denied")
                    destino = self.pasta / m.name
                    destino.parent.mkdir(parents=True, exist_ok=True)
                    destino.write_bytes(tar.extractfile(m).read())
                    cls.ordem.append(m.name)
            return ""
        if comando.startswith("del /f /q"):
            nome = comando.split('"')[1].replace("\\", "/")
            if nome not in cls.nao_apagar:
                (self.pasta / nome).unlink(missing_ok=True)
            return publicar.SOBROU if (self.pasta / nome).exists() else ""
        if comando.startswith("del /q"):
            return ""
        if comando.startswith("powershell"):
            cls.reinicios += 1
            return cls.reinicio.format(m=publicar.DERRUBADOS)
        raise AssertionError(f"comando inesperado: {comando}")

    def subir(self, local, nome):
        destino = self.pasta / nome
        destino.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(local, destino)
        type(self).ordem.append(nome)

    def baixar(self, nome, local):
        shutil.copyfile(self.pasta / nome, local)

    def copias(self, caminhos, tmp):
        return _COPIAS_DE_VERDADE(self, caminhos, tmp)


class Publicacao(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        tmp = Path(self._tmp.name)
        self.repo, self.servidor = tmp / "repo", tmp / "servidor"
        self.repo.mkdir(); self.servidor.mkdir()
        self._git("init", "-q")
        (self.repo / ".gitignore").write_text(".publicar.json\n", encoding="utf-8")
        (self.repo / ".publicar.json").write_text(json.dumps({
            "host": "x@y", "chave": "~/.ssh/z", "pasta": "C:\\site",
            "backups": str(tmp / "backups")}), encoding="utf-8")
        self._commit({"VERSION": "1.0.0\n", "admin.py": "a = 1\n", "static/a.js": "1\n",
                      "templates/p.html": "<p>1</p>\n", "velho.txt": "sai depois\n"})
        ServidorDeMentira.pasta_do_teste = self.servidor
        ServidorDeMentira.falhar_extracao_em = None
        ServidorDeMentira.nao_apagar = set()
        ServidorDeMentira.reinicio = "{m}=1 falharam=0"
        ServidorDeMentira.ordem = []
        ServidorDeMentira.reinicios = 0
        for p in (patch.object(publicar, "RAIZ", self.repo),
                  patch.object(publicar, "Servidor", ServidorDeMentira),
                  patch.object(publicar.time, "sleep", lambda s: None)):
            p.start()
            self.addCleanup(p.stop)

    def _git(self, *args):
        subprocess.run(["git", "-c", "user.name=teste", "-c", "user.email=teste@exemplo.invalid",
                        "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", *args],
                       cwd=self.repo, check=True, capture_output=True)

    def _commit(self, arquivos, apagar=()):
        for nome, texto in arquivos.items():
            (self.repo / nome).parent.mkdir(parents=True, exist_ok=True)
            (self.repo / nome).write_bytes(texto.encode("utf-8"))
        for nome in apagar:
            (self.repo / nome).unlink()
        self._git("add", "-A")
        self._git("commit", "-q", "-m", "teste")
        return subprocess.run(["git", "rev-parse", "HEAD"], cwd=self.repo, capture_output=True,
                              text=True).stdout.strip()

    def _publicar(self, *args):
        saida = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
        ServidorDeMentira.ordem = []
        with patch.object(sys, "argv", ["publicar.py", "--enviar", *args]), \
                patch.object(sys, "stdout", saida):
            try:
                publicar.main()
                erro = None
            except SystemExit as e:
                erro = e
        saida.flush()
        return saida.buffer.getvalue().decode("utf-8"), erro

    def _marca(self):
        arq = self.servidor / publicar.MARCA
        return json.loads(arq.read_text(encoding="utf-8")) if arq.exists() else {}

    def _no_servidor(self, nome):
        arq = self.servidor / nome
        return arq.read_bytes().replace(b"\r\n", b"\n").decode("utf-8") if arq.exists() else None

    def test_marca_chega_depois_de_todos_os_arquivos(self):
        primeiro = subprocess.run(["git", "rev-parse", "HEAD"], cwd=self.repo,
                                  capture_output=True, text=True).stdout.strip()
        texto, erro = self._publicar()
        self.assertIsNone(erro, texto)
        self.assertEqual(self._marca()["commit"], primeiro)
        escritos = [n for n in ServidorDeMentira.ordem if not n.startswith("scratch/")]
        self.assertEqual(escritos[-1], publicar.MARCA)
        self.assertEqual(set(escritos[:-1]),
                         {".gitignore", "VERSION", "admin.py", "static/a.js", "templates/p.html", "velho.txt"})
        self.assertEqual(ServidorDeMentira.reinicios, 1)
        self.assertIn("publicado:", texto)

    def test_extracao_que_falha_nao_marca_e_a_seguinte_completa(self):
        self._publicar()
        primeiro = self._marca()["commit"]
        segundo = self._commit({"VERSION": "1.0.1\n", "admin.py": "a = 2\n",
                                "static/a.js": "2\n", "templates/p.html": "<p>2</p>\n"})
        ServidorDeMentira.falhar_extracao_em = "admin.py"
        texto, erro = self._publicar()
        self.assertIsNotNone(erro)
        # chegou uma parte, e a marca continua dizendo o commit antigo
        self.assertEqual(self._no_servidor("static/a.js"), "2\n")
        self.assertEqual(self._no_servidor("admin.py"), "a = 1\n")
        self.assertEqual(self._marca()["commit"], primeiro)
        self.assertNotIn("publicado:", texto)

        ServidorDeMentira.falhar_extracao_em = None
        texto, erro = self._publicar()
        self.assertIsNone(erro, texto)
        self.assertEqual(self._no_servidor("admin.py"), "a = 2\n")
        self.assertEqual(self._no_servidor("templates/p.html"), "<p>2</p>\n")
        self.assertEqual(self._marca()["commit"], segundo)
        self.assertEqual(self._marca()["pendentes"], [])

    def test_arquivo_que_nao_apagou_fica_pendente_e_e_tentado_de_novo(self):
        self._publicar()
        self._commit({"VERSION": "1.0.1\n"}, apagar=["velho.txt"])
        ServidorDeMentira.nao_apagar = {"velho.txt"}
        texto, erro = self._publicar()
        self.assertIsNone(erro, texto)
        self.assertIn("não consegui apagar velho.txt", texto)
        self.assertEqual(self._marca()["apagar"], ["velho.txt"])
        self.assertIsNotNone(self._no_servidor("velho.txt"))

        ServidorDeMentira.nao_apagar = set()
        texto, erro = self._publicar()
        self.assertIsNone(erro, texto)
        self.assertIsNone(self._no_servidor("velho.txt"))
        self.assertEqual(self._marca()["apagar"], [])

    def test_servidor_ja_no_commit_so_reinicia_se_pedirem(self):
        self._publicar()
        ServidorDeMentira.reinicios = 0
        texto, erro = self._publicar()
        self.assertIsNone(erro, texto)
        self.assertIn("já está neste commit", texto)
        self.assertEqual(ServidorDeMentira.reinicios, 0)
        self.assertEqual([n for n in ServidorDeMentira.ordem if n == publicar.MARCA], [])

        texto, erro = self._publicar("--reiniciar", "sim")
        self.assertIsNone(erro, texto)
        self.assertEqual(ServidorDeMentira.reinicios, 1)

    def test_painel_que_nao_caiu_nao_vira_publicado(self):
        ServidorDeMentira.reinicio = "{m}=0 falharam=1"
        texto, erro = self._publicar()
        self.assertIsNotNone(erro)
        self.assertIn("não foi confirmado", str(erro))
        self.assertNotIn("publicado:", texto)
        # sem a linha de resultado (o comando nem rodou) também não confirma
        ServidorDeMentira.reinicio = ""
        self._commit({"VERSION": "1.0.1\n", "admin.py": "a = 3\n"})
        texto, erro = self._publicar()
        self.assertIsNotNone(erro)

    def test_painel_parado_nao_e_erro(self):
        ServidorDeMentira.reinicio = "{m}=0 falharam=0"
        texto, erro = self._publicar()
        self.assertIsNone(erro, texto)
        self.assertIn("não estava rodando", texto)

    def test_resultado_do_reinicio(self):
        m = publicar.DERRUBADOS
        self.assertEqual(publicar.resultado_do_reinicio(f"lixo\r\n{m}=2 falharam=0\r\n"), (2, 0))
        self.assertEqual(publicar.resultado_do_reinicio(f"{m}=1 falharam=3"), (1, 3))
        self.assertIsNone(publicar.resultado_do_reinicio(""))
        self.assertIsNone(publicar.resultado_do_reinicio(None))


if __name__ == "__main__":
    unittest.main()
