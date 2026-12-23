"""Deploy automático (scripts/deploy_auto.py) e o modo local do publicar.py.

Execute da raiz do projeto:
python -m unittest tests.test_deploy_auto -v
"""
import importlib.util
import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

RAIZ = Path(__file__).resolve().parent.parent


def carregar(nome):
    spec = importlib.util.spec_from_file_location(nome, RAIZ / "scripts" / f"{nome}.py")
    modulo = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(modulo)
    return modulo


deploy = carregar("deploy_auto")
publicar = carregar("publicar")


class Decisao(unittest.TestCase):
    def test_commit_que_ja_esta_no_ar_nao_publica(self):
        self.assertEqual(deploy.decidir("abc", "abc", {}, 1000), "nada")

    def test_commit_novo_publica(self):
        self.assertEqual(deploy.decidir("def", "abc", {}, 1000), "publicar")

    def test_sem_marca_no_servidor_publica(self):
        self.assertEqual(deploy.decidir("def", None, {}, 1000), "publicar")

    def test_falha_recente_com_o_mesmo_commit_espera(self):
        estado = {"commit": "def", "resultado": "falhou", "quando": 1000}
        self.assertEqual(deploy.decidir("def", "abc", estado, 1000 + 60), "esperar")

    def test_falha_antiga_tenta_de_novo(self):
        estado = {"commit": "def", "resultado": "falhou", "quando": 1000}
        agora = 1000 + deploy.ESPERA_DEPOIS_DE_FALHA + 1
        self.assertEqual(deploy.decidir("def", "abc", estado, agora), "publicar")

    def test_commit_que_ja_chegou_nao_volta_por_cima_do_backup_restaurado(self):
        for resultado in ("sem resposta", "sem confirmação"):
            estado = {"commit": "def", "resultado": resultado, "quando": 0}
            self.assertEqual(deploy.decidir("def", "abc", estado, 10**9), "esperar", resultado)
            self.assertEqual(deploy.decidir("ghi", "abc", estado, 1), "publicar", resultado)

    def test_commit_novo_depois_de_falha_nao_espera(self):
        estado = {"commit": "def", "resultado": "falhou", "quando": 1000}
        self.assertEqual(deploy.decidir("ghi", "abc", estado, 1060), "publicar")


class Mensagem(unittest.TestCase):
    def test_sucesso_mostra_commit_autor_versao_e_conflitos(self):
        saida = "no ar: a -> b\n  CONFLITO   static/x.js  (a cópia...)\n  atualizar  admin.py\npublicado: b"
        texto = deploy.mensagem(True, "b" * 40, "Aba nova", "Renan", "1.4.0", saida)
        self.assertIn("bbbbbbb", texto)
        self.assertIn("Renan", texto)
        self.assertIn("1.4.0", texto)
        self.assertIn("CONFLITO", texto)
        self.assertNotIn("atualizar", texto)

    def test_falha_diz_que_o_site_ficou_como_estava_e_traz_o_fim_da_saida(self):
        texto = deploy.mensagem(False, "c" * 40, "Quebrou", "João", "", "linha 1\nerro: git falhou")
        self.assertIn("falhou", texto)
        self.assertIn("versão anterior", texto)
        self.assertIn("erro: git falhou", texto)

    def test_mensagem_cabe_no_limite_do_discord(self):
        texto = deploy.mensagem(False, "c" * 40, "x" * 500, "y", "", "z" * 10000)
        self.assertLessEqual(len(texto), 2000)


class SiteQueNaoSobe(unittest.TestCase):
    """O publicar.py troca os arquivos e grava a marca antes de conferir o
    endereço: se o site não sobe, dizer que ele "continua na versão anterior"
    é falso, e nada avisava quando ele voltava."""

    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.site = Path(pasta.name)
        self.cfg = {"host": "local", "pasta": str(self.site), "url": "http://site.invalid/", "webhook": "x"}
        self.alvo = {"nome": "", "repo": self.site, "marca": ".publicado", "extra": []}
        self.estados, self.avisos, self.chamadas = {}, [], 0
        self.marcar("velho")
        self.saida, self.troca_marca, self.remoto, self.testes = "", True, "novo", ""
        for nome, valor in {"git": lambda *a, **k: self.remoto if a[0] == "rev-parse" else "texto",
                            "rodar_testes": lambda repo: self.testes, "registrar": lambda t: None,
                            "ESTADO": self.site / "estado.json",
                            "avisar": lambda w, t: self.avisos.append(t)}.items():
            p = mock.patch.object(deploy, nome, valor); p.start(); self.addCleanup(p.stop)
        p = mock.patch.object(deploy.subprocess, "run", self.publicar); p.start(); self.addCleanup(p.stop)

    def marcar(self, commit):
        (self.site / ".publicado").write_text(json.dumps({"commit": commit}), encoding="utf-8")

    def publicar(self, *args, **kwargs):
        self.chamadas += 1
        if self.troca_marca:
            self.marcar(self.remoto)
        return subprocess.CompletedProcess(args, 1, self.saida.encode("utf-8"), b"")

    def rodada(self, responde=False):
        with mock.patch.object(deploy, "site_responde", lambda url: responde):
            return deploy.publicar_alvo(self.cfg, self.alvo, self.estados)

    def test_avisa_que_o_codigo_novo_ja_esta_la_e_depois_que_voltou(self):
        self.saida = "o site não respondeu em http://site.invalid/: confira o servidor; o backup está em X"
        self.assertEqual(self.rodada(), "sem resposta")
        self.assertNotIn("versão anterior", self.avisos[0])
        self.assertIn("já estão no servidor", self.avisos[0])
        self.assertIn("o backup está em X", self.avisos[0])
        self.assertEqual(self.rodada(), "nada")            # segue fora: não repete o aviso
        self.assertEqual(len(self.avisos), 1)
        self.assertEqual(self.rodada(responde=True), "voltou")
        self.assertIn("voltou a responder", self.avisos[1])
        self.assertEqual(self.rodada(responde=True), "nada")
        self.assertEqual((len(self.avisos), self.chamadas), (2, 1))   # e nunca republica

    def test_backup_restaurado_nao_e_desfeito_pelo_deploy(self):
        self.saida = "o site não respondeu em http://site.invalid/"
        self.rodada()
        self.marcar("velho")                                # o backup traz a marca antiga junto
        self.assertEqual(self.rodada(responde=True), "voltou")
        self.assertIn("`velho`", self.avisos[1])            # diz o que está lá, não o commit que caiu
        self.assertEqual(self.rodada(responde=True), "esperar")
        self.assertEqual(self.chamadas, 1)
        self.remoto = "conserto"
        self.rodada()
        self.assertEqual(self.chamadas, 2)

    def test_conserto_que_falha_nos_testes_nao_apaga_o_acompanhamento(self):
        self.saida = "o site não respondeu em http://site.invalid/"
        self.rodada()
        self.remoto, self.testes = "conserto", "test_x: a"
        self.assertEqual(self.rodada(), "testes falharam")
        self.assertIn("não estava respondendo", self.avisos[1])
        self.assertNotIn("versão anterior", self.avisos[1])
        self.assertEqual(self.rodada(responde=True), "voltou")
        self.assertIn("voltou a responder", self.avisos[2])
        self.assertEqual(self.rodada(responde=True), "esperar")
        self.assertEqual(len(self.avisos), 3)

    def test_aviso_do_privado_diz_de_quem_e_e_sabe_que_o_publico_derrubou_o_site(self):
        self.saida = "o site não respondeu em http://site.invalid/"
        self.rodada()
        self.alvo, self.testes = {**self.alvo, "nome": "privado", "marca": ".publicado-privado"}, "test_x: a"
        self.assertEqual(self.rodada(), "testes falharam")
        self.assertIn("não estava respondendo", self.avisos[1])
        self.estados["privado"]["fora"] = True
        (self.site / ".publicado-privado").write_text('{"commit": "abc1234def"}', encoding="utf-8")
        self.rodada(responde=True)
        self.assertIn("`privado abc1234`", self.avisos[2])

    def test_reinicio_nao_confirmado_nao_vira_aviso_de_que_voltou(self):
        self.saida = "site respondendo\narquivos de novo no servidor, mas o reinício do painel não foi confirmado"
        self.assertEqual(self.rodada(), "sem confirmação")
        self.assertIn("já estão no servidor", self.avisos[0])
        self.assertEqual(self.rodada(responde=True), "nada")

    def test_falha_antes_da_marca_continua_dizendo_versao_anterior(self):
        self.saida, self.troca_marca = "erro: tar falhou", False
        self.assertEqual(self.rodada(), "falhou")
        self.assertIn("versão anterior", self.avisos[0])
        self.assertEqual(self.rodada(), "esperar")


class MarcaDoServidor(unittest.TestCase):
    def test_le_o_commit_do_publicado(self):
        with tempfile.TemporaryDirectory() as pasta:
            Path(pasta, ".publicado").write_text(json.dumps({"commit": "abc", "versao": "1.0.0"}), encoding="utf-8")
            self.assertEqual(deploy.commit_no_ar(pasta), "abc")

    def test_sem_publicado_ou_ilegivel_da_none(self):
        with tempfile.TemporaryDirectory() as pasta:
            self.assertIsNone(deploy.commit_no_ar(pasta))
            Path(pasta, ".publicado").write_text("{quebrado", encoding="utf-8")
            self.assertIsNone(deploy.commit_no_ar(pasta))


@unittest.skipUnless(sys.platform == "win32", "o modo local usa o cmd do Windows")
class PublicarLocal(unittest.TestCase):
    def test_modo_local_le_escreve_e_empacota_na_propria_pasta(self):
        with tempfile.TemporaryDirectory() as pasta, tempfile.TemporaryDirectory() as tmp:
            srv = publicar.Local({"pasta": pasta})
            Path(pasta, "static").mkdir()
            Path(pasta, "static", "a.js").write_bytes(b"console.log(1)\r\n")
            achados = srv.copias(["static/a.js", "nao/existe.txt"], Path(tmp))
            self.assertEqual(achados, {"static/a.js": b"console.log(1)\r\n"})
            self.assertFalse(Path(pasta, "scratch", "_pub_srv.tgz").exists())

            local = Path(tmp, "marca.json")
            local.write_text('{"commit": "x"}', encoding="utf-8")
            srv.subir(local, ".publicado")
            self.assertEqual(srv.rodar("type .publicado").strip(), '{"commit": "x"}')


class Alvos(unittest.TestCase):
    def test_so_o_publico_quando_nao_ha_privado(self):
        self.assertEqual([a["marca"] for a in deploy.alvos({"host": "local"})], [".publicado"])

    def test_privado_tem_marca_propria_e_nunca_envia_a_pasta_privado(self):
        alvos = deploy.alvos({"host": "local", "privado": "C:/deploy/privado"})
        self.assertEqual([a["marca"] for a in alvos], [".publicado", ".publicado-privado"])
        extra = alvos[1]["extra"]
        self.assertIn("--repo", extra)
        self.assertEqual(extra[extra.index("--fora") + 1], "privado/")

    def test_aviso_do_privado_diz_de_qual_repositorio_e(self):
        texto = deploy.mensagem(True, "d" * 40, "Decodificador novo", "Renan", "", "", "privado")
        self.assertIn("privado ddddddd", texto)


@unittest.skipUnless(sys.platform == "win32", "o modo local usa o cmd do Windows")
class PublicarOutroRepositorio(unittest.TestCase):
    def _git(self, repo, *args):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@exemplo.invalid", "-c",
                        "core.autocrlf=false", "-c", "commit.gpgsign=false", *args],
                       cwd=repo, check=True, capture_output=True)

    def test_publica_do_repo_privado_com_marca_propria_e_sem_a_pasta_privado(self):
        with tempfile.TemporaryDirectory() as base:
            base = Path(base)
            raiz, repo, site = base / "publico", base / "privado", base / "site"
            for d in (raiz, repo, site):
                d.mkdir()
            (raiz / ".publicar.json").write_text(json.dumps(
                {"host": "local", "pasta": str(site), "backups": str(base / "backups")}), encoding="utf-8")
            (site / ".publicado").write_text('{"commit": "do-publico"}', encoding="utf-8")
            (repo / "app_desktop").mkdir(); (repo / "privado").mkdir()
            (repo / "app_desktop" / "dec.txt").write_text("decodificador\n", encoding="utf-8")
            (repo / "privado" / "guia.md").write_text("guia\n", encoding="utf-8")
            self._git(repo, "init", "-q"); self._git(repo, "add", "-A"); self._git(repo, "commit", "-q", "-m", "x")
            saida = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
            argv = ["publicar.py", "--enviar", "--repo", str(repo), "--marca", ".publicado-privado",
                    "--fora", "privado/", "--reiniciar", "nao"]
            with mock.patch.object(publicar, "RAIZ", raiz), mock.patch.object(sys, "argv", argv), \
                    mock.patch.object(sys, "stdout", saida):
                publicar.main()
            self.assertEqual((site / "app_desktop" / "dec.txt").read_text(encoding="utf-8").strip(), "decodificador")
            self.assertFalse((site / "privado").exists())
            self.assertIn("commit", json.loads((site / ".publicado-privado").read_text(encoding="utf-8")))
            self.assertEqual((site / ".publicado").read_text(encoding="utf-8"), '{"commit": "do-publico"}')


class TestesAntesDePublicar(unittest.TestCase):
    def test_le_quais_testes_falharam_por_arquivo(self):
        saida = ("FAIL: test_a (test_pve.PveTests.test_a)\n"
                 "ERROR: test_b (test_pve.PveTests.test_b)\n"
                 "FAIL: test_c (test_otim.X.test_c)\n"
                 "ERROR: test_x (unittest.loader._FailedTest.test_x)\n")
        self.assertEqual(deploy.testes_que_falharam(saida),
                         {"test_pve": ["test_a", "test_b"], "test_otim": ["test_c"], "test_x": [""]})

    def test_falha_que_some_na_repeticao_nao_barra(self):
        respostas = iter([(False, "FAIL: test_a (test_pve.PveTests.test_a)"), (False, "FAIL: test_a (...)"), (True, "OK")])
        with mock.patch.object(deploy, "_unittest", lambda *a: next(respostas)):
            self.assertEqual(deploy.rodar_testes("x"), "")

    def test_falha_que_se_repete_barra(self):
        sempre = (False, "FAIL: test_a (test_pve.PveTests.test_a)")
        with mock.patch.object(deploy, "_unittest", lambda *a: sempre):
            self.assertIn("test_a", deploy.rodar_testes("x"))

    def test_erro_geral_sem_lista_de_falhas_barra(self):
        with mock.patch.object(deploy, "_unittest", lambda *a: (False, "os testes passaram de 15 min")):
            self.assertIn("15 min", deploy.rodar_testes("x"))


if __name__ == "__main__":
    unittest.main()
