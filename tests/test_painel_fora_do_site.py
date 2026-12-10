"""O painel do dono fica fora do site público e dos buscadores.
Execute da raiz do projeto:
python -m unittest tests.test_painel_fora_do_site -v

O site não mostra botão "Entrar" (o visitante achava que precisava criar
conta). O dono entra pelo endereço /admin direto, que continua funcionando e
responde com noindex para não aparecer no Google.
"""
import gzip
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin


def _texto(resp):
    corpo = resp.get_data()
    if resp.headers.get("Content-Encoding") == "gzip":
        corpo = gzip.decompress(corpo)
    return corpo.decode("utf-8")


class PainelForaDoSite(unittest.TestCase):
    def setUp(self):
        self.cliente = admin.app.test_client()

    def test_site_publico_nao_leva_ao_painel(self):
        for rota in ("/", "/sobre", "/personagens"):
            with self.subTest(rota=rota):
                html = _texto(self.cliente.get(rota))
                self.assertNotIn('href="/admin"', html)
                self.assertNotIn("nav-entrar", html)

    def test_painel_continua_no_endereco_direto(self):
        resp = self.cliente.get("/admin")
        self.assertEqual(resp.status_code, 200)
        self.assertIn("login", _texto(resp).lower())

    def test_painel_fora_dos_buscadores(self):
        resp = self.cliente.get("/admin")
        self.assertEqual(resp.headers.get("X-Robots-Tag"), "noindex, nofollow")
        self.assertIn('<meta name="robots" content="noindex, nofollow">', _texto(resp))


if __name__ == "__main__":
    unittest.main()
