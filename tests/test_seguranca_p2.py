"""Regressões da prioridade 2 da auditoria de segurança de 16/10/2026
(auditoria de segurança de 16/10/2026, fora do git; itens 9, 10, 12, 13, 14 e 15).
Execute da raiz do projeto:
python -m unittest tests.test_seguranca_p2 -v

Sem rede e sem tocar nos dados reais: imagens em pasta temporária, login e
cache de builds com o estado do módulo limpo a cada teste.
"""
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_api
from e7 import e7_patch_notes

limpar = e7_patch_notes.limpar_html


class Sanitizador(unittest.TestCase):
    def test_data_en_e_outros_atributos_fora_da_lista_somem(self):
        bruto = ('<p data-en="&lt;img src=x onerror=alert(1)&gt;" data-en-alvo="html" '
                 'contenteditable="true" draggable="true" id="a" class="b">texto</p>'
                 '<button formaction="javascript:alert(1)">ok</button>'
                 '<a xlink:href="javascript:alert(1)" href="https://page.onstove.com/x">link</a>'
                 '<div srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;" onmouseover="bad()">d</div>')
        limpo = limpar(bruto)
        for proibido in ("data-en", "onerror", "contenteditable", "draggable", "formaction",
                         "xlink", "srcdoc", "onmouseover", "javascript", 'id="a"'):
            self.assertNotIn(proibido, limpo)
        self.assertIn("texto", limpo)
        self.assertIn('href="https://page.onstove.com/x"', limpo)

    def test_o_que_a_nota_precisa_continua(self):
        limpo = limpar('<table><tr><td rowspan="2" colspan="3">c</td></tr></table>'
                       '<img src="https://img.onstove.com/a.png" alt="banner" title="t">')
        for mantido in ('rowspan="2"', 'colspan="3"', 'alt="banner"', 'title="t"',
                        "/api/notas/imagem?url="):
            self.assertIn(mantido, limpo)

    def test_esquema_escondido_atras_de_caractere_de_controle(self):
        for href in ("\x01javascript:alert(1)", "java\tscript:alert(1)", " jAvAsCrIpT:alert(1)",
                     "\u200bjavascript:alert(1)", "vbscript:x", "data:text/html,<script>1</script>",
                     "data:image/svg+xml,<svg onload=alert(1)>", "file:///c:/x", "blob:https://x/y"):
            with self.subTest(href=href):
                self.assertNotIn("href", limpar(f'<a href="{href}">x</a>'))
                self.assertNotIn("src=", limpar(f'<img src="{href}">'))

    def test_enderecos_validos_passam(self):
        for href in ("https://page.onstove.com/a", "http://x.smilegate.com/b", "mailto:a@b.c",
                     "/api/notas/imagem?url=x", "#topo", "pagina.html"):
            with self.subTest(href=href):
                self.assertIn("href=", limpar(f'<a href="{href}">x</a>'))
        # imagem embutida só em <img>, e só nos formatos de bitmap
        self.assertIn("src=", limpar('<img src="data:image/png;base64,AAAA">'))
        self.assertNotIn("href", limpar('<a href="data:image/png;base64,AAAA">x</a>'))

    def test_estilo_so_com_propriedades_permitidas(self):
        limpo = limpar('<p style="position:fixed;top:0;left:0;z-index:99999;inset:0;'
                       'transform:scale(50);opacity:0;line-height:150%;text-align:center;'
                       'font-size:15px;margin-top:0cm">x</p>')
        for proibido in ("position", "z-index", "inset", "transform", "opacity", ";top:", "left:"):
            self.assertNotIn(proibido, limpo)
        for mantido in ("line-height:150%", "text-align:center", "font-size:15px", "margin-top:0cm"):
            self.assertIn(mantido, limpo)

    def test_valor_de_estilo_perigoso_derruba_a_declaracao(self):
        casos = {
            "list-style:url(https://evil.example/x.png)": "url",
            "margin-left:-9999px": "-9999",
            "margin:0 -50vw": "-50vw",
            "text-align:expression(alert(1))": "expression",
            "font-size:15px\\3b position:fixed": "position",
            "padding:4px !important": "important",
        }
        for estilo, proibido in casos.items():
            with self.subTest(estilo=estilo):
                self.assertNotIn(proibido, limpar(f'<p style="{estilo}">x</p>'))
        # o !important sai, a declaração fica; cor em função continua valendo
        self.assertIn("padding:4px", limpar('<p style="padding:4px !important">x</p>'))
        self.assertIn("rgb(1, 2, 3)", limpar('<p style="text-decoration-color:rgb(1, 2, 3)">x</p>'))

    def test_cor_e_fundo_seguem_tratados(self):
        limpo = limpar('<span style="color:#00a885;background-color:#28324e">x</span>')
        self.assertIn("color:", limpo)
        self.assertIn("background-color:", limpo)

    def test_segunda_passada_nao_muda_nada(self):
        uma = limpar('<p style="line-height:150%;color:#db7472" data-x="1">a</p>'
                     '<table><tr><td style="vertical-align:top">c</td></tr></table>'
                     '<img src="https://img.onstove.com/a.png">')
        self.assertEqual(limpar(uma), uma)


class ImagemDaNota(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = Path(self.tmp.name)

    def _png(self, nome, tamanho):
        from PIL import Image
        caminho = self.dir / nome
        Image.new("1", tamanho).save(caminho, "PNG")
        return caminho

    def test_imagem_normal_vira_webp(self):
        original = self._png("ok.png", (940, 320))
        destino = self.dir / "ok_leve.webp"
        self.assertTrue(admin._webp_pronto(original, destino, qualidade=85))
        self.assertGreater(destino.stat().st_size, 0)

    def test_imagem_acima_do_teto_nao_e_aberta_e_nao_se_repete(self):
        original = self._png("bomba.png", (7000, 7000))       # 49 MP declarados
        destino = self.dir / "bomba_leve.webp"
        self.assertFalse(admin._webp_pronto(original, destino, qualidade=85))
        self.assertFalse(destino.exists())
        self.assertTrue((self.dir / "bomba_leve.webp.falhou").exists())
        with patch.object(admin, "_webp_da_nota") as conversao:
            self.assertFalse(admin._webp_pronto(original, destino, qualidade=85))
        conversao.assert_not_called()

    def test_lado_maior_que_o_webp_aceita_so_falha_no_tamanho_original(self):
        original = self._png("tira.png", (20, 17000))
        self.assertFalse(admin._webp_pronto(original, self.dir / "tira_leve.webp", qualidade=85))
        self.assertTrue(admin._webp_pronto(original, self.dir / "tira_mini.webp",
                                           largura=admin.MINIATURA_NOTA_LARGURA, qualidade=80))

    def test_sem_vaga_de_conversao_devolve_a_original_sem_marcar_falha(self):
        original = self._png("ok.png", (64, 64))
        destino = self.dir / "ok_leve.webp"
        admin._conversoes_notas.acquire()
        admin._conversoes_notas.acquire()
        try:
            self.assertFalse(admin._webp_pronto(original, destino, qualidade=85))
        finally:
            admin._conversoes_notas.release()
            admin._conversoes_notas.release()
        self.assertFalse((self.dir / "ok_leve.webp.falhou").exists())
        self.assertTrue(admin._webp_pronto(original, destino, qualidade=85))


class _Rotas(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        for mock in (
            patch.object(admin, "_indice_em_dia"),
            patch.object(admin.e7_visits, "registrar"),
            patch.object(admin.e7_visits, "presenca", return_value=None),
            patch.object(admin, "ARQUIVO_MEU_INVENTARIO", Path(self.tmp.name) / "inventario.json"),
            # /api/presenca devolve o corpo de /api/status, que com o token no
            # ambiente abre uma thread que fala com o Discord de verdade
            patch.dict(os.environ, {"DISCORD_BOT_TOKEN": ""}),
        ):
            mock.start()
            self.addCleanup(mock.stop)
        for estado in (admin._tentativas_login, admin._falhas_login_recentes):
            estado.clear()
            self.addCleanup(estado.clear)
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()


class CorpoDoPost(_Rotas):
    def _post(self, rota, tamanho):
        corpo = '{"enchimento":"' + "x" * tamanho + '"}'
        return self.client.post(rota, data=corpo, content_type="application/json")

    def test_rota_publica_pequena_recusa_corpo_grande(self):
        for rota in ("/api/presenca", "/api/login", "/api/gvg/submit", "/api/garo/submit"):
            with self.subTest(rota=rota):
                r = self._post(rota, admin.CORPO_POST_PADRAO + 1)
                self.assertEqual(r.status_code, 413)
                self.assertIn("erro", r.get_json())

    def test_corpo_dentro_do_teto_nao_e_413(self):
        self.assertNotEqual(self._post("/api/presenca", 1000).status_code, 413)

    def test_rotas_do_inventario_aceitam_megabytes(self):
        for rota in ("/api/otimizador/calcular", "/api/inventario/sync"):
            with self.subTest(rota=rota):
                self.assertNotEqual(self._post(rota, 2 * 1024 * 1024).status_code, 413)
                self.assertEqual(self._post(rota, 9 * 1024 * 1024).status_code, 413)

    def test_toda_rota_da_tabela_existe(self):
        rotas = {regra.endpoint for regra in admin.app.url_map.iter_rules()}
        self.assertLessEqual(set(admin.CORPO_POST_POR_ROTA), rotas)


class Login(_Rotas):
    def _errar(self, ip=None):
        cabecalhos = {"CF-Connecting-IP": ip} if ip else {}
        return self.client.post("/api/login", json={"usuario": "audit", "senha": "errada"},
                                headers=cabecalhos).status_code

    def test_erro_de_senha_nao_dorme_na_thread(self):
        with patch.object(admin.time, "sleep") as dormir:
            self.assertEqual(self._errar(), 401)
        dormir.assert_not_called()

    def test_ipv6_do_mesmo_64_conta_como_um_cliente(self):
        for i in range(admin.LIMITE_TENTATIVAS_LOGIN):
            self.assertEqual(self._errar(f"2001:db8:1:2::{i + 1:x}"), 401)
        self.assertEqual(self._errar("2001:db8:1:2:ffff:ffff:ffff:ffff"), 429)
        # outra rede não herda o bloqueio; IPv4 segue por endereço
        self.assertEqual(self._errar("2001:db8:1:3::1"), 401)
        self.assertEqual(self._errar("203.0.113.9"), 401)

    def test_teto_global_fecha_para_quem_vem_de_fora_e_nao_para_acesso_local(self):
        with patch.object(admin, "LIMITE_FALHAS_LOGIN_GLOBAL", 3):
            for i in range(3):
                self.assertEqual(self._errar(f"203.0.113.{i + 1}"), 401)
            self.assertEqual(self._errar("198.51.100.7"), 429)
            # senha certa de fora também espera: o teto vale antes da conferência
            r = self.client.post("/api/login", json={"usuario": "audit", "senha": "audit-local-only"},
                                 headers={"CF-Connecting-IP": "198.51.100.8"})
            self.assertEqual(r.status_code, 429)
            # sem o cabeçalho do túnel e vindo de 127.0.0.1: o dono entra
            r = self.client.post("/api/login", json={"usuario": "audit", "senha": "audit-local-only"})
            self.assertEqual(r.status_code, 200)

    def test_teto_global_reabre_quando_a_janela_passa(self):
        with patch.object(admin, "LIMITE_FALHAS_LOGIN_GLOBAL", 2):
            self._errar("203.0.113.1")
            self._errar("203.0.113.2")
            self.assertEqual(self._errar("203.0.113.3"), 429)
            for i in range(len(admin._falhas_login_recentes)):
                admin._falhas_login_recentes[i] -= admin.JANELA_FALHAS_LOGIN_GLOBAL + 1
            self.assertEqual(self._errar("203.0.113.3"), 401)

    def test_dicionario_de_tentativas_tem_teto(self):
        with patch.object(admin, "TETO_CLIENTES_LOGIN", 5), \
             patch.object(admin, "LIMITE_FALHAS_LOGIN_GLOBAL", 10 ** 6):
            for i in range(40):
                self._errar(f"203.0.113.{i + 1}")
            self.assertLessEqual(len(admin._tentativas_login), 5)

    def test_erro_antigo_nao_soma_com_o_de_agora(self):
        for _ in range(admin.LIMITE_TENTATIVAS_LOGIN - 1):
            self._errar("203.0.113.50")
        admin._tentativas_login["203.0.113.50"]["ultima"] -= admin.BLOQUEIO_LOGIN_SEGUNDOS + 1
        self.assertEqual(self._errar("203.0.113.50"), 401)
        self.assertEqual(self._errar("203.0.113.50"), 401)


class CacheDeBuilds(unittest.TestCase):
    def test_memoria_guarda_so_os_usados_por_ultimo(self):
        with patch.object(e7_api, "_builds_memory_cache", {}) as memoria, \
             patch.object(e7_api, "BUILDS_MEMORIA_MAX", 3):
            for i in range(5):
                e7_api._lembrar_builds(f"heroi{i}", float(i), {"n": i})
            self.assertEqual(list(memoria), ["heroi2", "heroi3", "heroi4"])
            e7_api._lembrar_builds("heroi2", 9.0, {"n": 2})      # usado de novo: vai para o fim
            e7_api._lembrar_builds("heroi5", 5.0, {"n": 5})
            self.assertEqual(list(memoria), ["heroi4", "heroi2", "heroi5"])
            self.assertEqual(memoria["heroi2"], (9.0, {"n": 2}))

    def test_teto_real_e_pequeno(self):
        self.assertLessEqual(e7_api.BUILDS_MEMORIA_MAX, 64)


if __name__ == "__main__":
    unittest.main()
