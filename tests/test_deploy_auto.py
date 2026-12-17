"""Deploy automático (scripts/deploy_auto.py) e o modo local do publicar.py.

Execute da raiz do projeto:
python -m unittest tests.test_deploy_auto -v
"""
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()
