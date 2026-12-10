"""CSP sem 'unsafe-inline' para script e cookie de login só por HTTPS no túnel.
Execute da raiz do projeto:
python -m unittest tests.test_csp_e_cookie -v

O que trava aqui:
- todo <script> escrito direto num template tem o hash na CSP (senão a página
  para de funcionar em silêncio: o navegador só reclama no console);
- nenhum onclick=/onerror=/onload= volta para o HTML ou para HTML gerado em JS;
- a resposta 304 leva a mesma CSP da 200 (o navegador troca os cabeçalhos
  guardados pelos do 304);
- o cookie sai Secure quando o pedido veio pela Cloudflare, e sem Secure no
  PC (http://127.0.0.1), para o login local continuar.
"""
import base64
import gzip
import hashlib
import os
import re
import sys
import unittest
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin

SCRIPT_EMBUTIDO = re.compile(r"<script>(.*?)</script>", re.S)
HANDLER_INLINE = re.compile(r"""[\s"'`]on[a-z]+\s*=\s*\\?["'$]""")


def _html(resp):
    corpo = resp.get_data()
    if resp.headers.get("Content-Encoding") == "gzip":
        corpo = gzip.decompress(corpo)
    return corpo.decode("utf-8")


def _script_src(resp):
    csp = resp.headers["Content-Security-Policy"]
    return next(p for p in csp.split(";") if p.strip().startswith("script-src")).strip()


def _hash(texto):
    return "'sha256-%s'" % base64.b64encode(hashlib.sha256(texto.encode("utf-8")).digest()).decode()


class PoliticaDeScripts(unittest.TestCase):
    def setUp(self):
        self.cliente = admin.app.test_client()

    def test_script_src_sem_unsafe_inline(self):
        resp = self.cliente.get("/")
        self.assertNotIn("unsafe-inline", _script_src(resp))
        self.assertNotIn("unsafe-eval", _script_src(resp))

    def test_todo_script_embutido_tem_hash(self):
        for rota in ("/", "/sobre", "/personagens", "/admin"):
            with self.subTest(rota=rota):
                resp = self.cliente.get(rota)
                self.assertEqual(resp.status_code, 200)
                scripts = SCRIPT_EMBUTIDO.findall(_html(resp))
                self.assertTrue(scripts, "a página tem script embutido")
                politica = _script_src(resp)
                for corpo in scripts:
                    self.assertIn(_hash(corpo), politica, corpo[:80])

    def test_resposta_304_tem_a_mesma_csp(self):
        primeira = self.cliente.get("/")
        etag = primeira.headers.get("ETag")
        self.assertTrue(etag)
        segunda = self.cliente.get("/", headers={"If-None-Match": etag})
        self.assertEqual(segunda.status_code, 304)
        self.assertEqual(segunda.headers["Content-Security-Policy"],
                         primeira.headers["Content-Security-Policy"])

    def test_templates_sem_jinja_dentro_de_script_executavel(self):
        for arquivo in (RAIZ / "templates").glob("*.html"):
            texto = arquivo.read_text(encoding="utf-8")
            for corpo in SCRIPT_EMBUTIDO.findall(texto):
                with self.subTest(arquivo=arquivo.name):
                    self.assertNotIn("{{", corpo)
                    self.assertNotIn("{%", corpo)

    def test_nenhum_handler_inline(self):
        arquivos = list((RAIZ / "templates").glob("*.html")) + list((RAIZ / "static").glob("*.js"))
        for arquivo in arquivos:
            if arquivo.name == "spine-player.js":  # biblioteca de terceiros, não gera HTML
                continue
            for numero, linha in enumerate(arquivo.read_text(encoding="utf-8").splitlines(), 1):
                codigo = linha.split("//")[0] if arquivo.suffix == ".js" else linha
                with self.subTest(arquivo=arquivo.name, linha=numero):
                    self.assertIsNone(HANDLER_INLINE.search(codigo), linha.strip()[:120])

    def test_dados_dinamicos_vao_em_bloco_json(self):
        html = _html(self.cliente.get("/"))
        self.assertIn('<script type="application/json" id="dados-url">', html)
        self.assertNotRegex(html, r'window\.DADOS_URL = \{"')


class CookieDeLogin(unittest.TestCase):
    def setUp(self):
        admin._tentativas_login.clear()
        admin._falhas_login_recentes.clear()

    def _cookie(self, cabecalhos):
        resp = admin.app.test_client().post(
            "/api/login", json={"usuario": "audit", "senha": "audit-local-only"}, headers=cabecalhos)
        self.assertEqual(resp.status_code, 200, resp.get_data(as_text=True))
        return next(v for k, v in resp.headers.items() if k.lower() == "set-cookie")

    def test_pelo_tunel_sai_secure(self):
        cookie = self._cookie({"CF-Connecting-IP": "203.0.113.9"})
        self.assertIn("Secure", cookie)
        self.assertIn("HttpOnly", cookie)

    def test_https_por_proxy_sai_secure(self):
        self.assertIn("Secure", self._cookie({"X-Forwarded-Proto": "https"}))

    def test_no_pc_sem_secure(self):
        cookie = self._cookie({})
        self.assertNotIn("Secure", cookie)
        self.assertIn("HttpOnly", cookie)


if __name__ == "__main__":
    unittest.main()
