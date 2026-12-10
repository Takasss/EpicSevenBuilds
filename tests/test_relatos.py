"""Relatos de problema da aba Sobre. Execute da raiz do projeto:
py -3 -m unittest tests.test_relatos -v

O formulário é um POST aberto a qualquer visitante, então os testes são quase
todos de abuso: campo fora do esperado, texto disfarçado, HTML e script como
texto, excesso de envios, caixa cheia, pedido vindo de outro site, corpo
grande e acesso ao painel sem login.

Sem rede e sem tocar em data/ de verdade.
"""
import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from e7 import e7_avisos, e7_reports

BOM = {"categoria": "erro", "mensagem": "A aba de artefatos não abre no celular."}


class _Isolado(unittest.TestCase):
    def setUp(self):
        pasta = tempfile.TemporaryDirectory()
        self.addCleanup(pasta.cleanup)
        self.caminho = Path(pasta.name) / "relatos.json"
        self.despachar_de_verdade = e7_avisos._despachar
        for p in (patch.object(e7_reports, "ARQUIVO_RELATOS", self.caminho),
                  patch.object(e7_reports, "_memoria", None),
                  patch.object(e7_reports, "_envios", {}),
                  patch.object(e7_reports, "_envios_globais", []),
                  patch.object(e7_reports, "_recentes", {}),
                  patch.object(admin, "_indice_em_dia"),
                  # nenhum teste fala com o Discord de verdade
                  patch.object(e7_avisos, "_despachar"),
                  patch.object(e7_avisos, "_ultimo", 0.0),
                  patch.object(e7_avisos, "_acumulados", 0),
                  patch.object(e7_avisos, "_agendado", None),
                  patch.dict(os.environ, {"DISCORD_BOT_TOKEN": "token-de-teste"})):
            p.start()
            self.addCleanup(p.stop)
        self.avisos = e7_avisos._despachar
        admin.app.config.update(TESTING=True, SECRET_KEY="isolated-test-key")
        self.client = admin.app.test_client()

    def enviar(self, corpo, ip="203.0.113.1", **cabecalhos):
        return self.client.post("/api/relatos", json=corpo,
                                headers={"CF-Connecting-IP": ip, **cabecalhos})

    def logar(self):
        with self.client.session_transaction() as s:
            s["autenticado"] = True

    def guardados(self):
        return e7_reports.listar()["relatos"]


class Validacao(_Isolado):
    def test_relato_bom_e_guardado_so_com_os_campos_conhecidos(self):
        r = self.enviar({**BOM, "contato": "taka#1234", "onde": "artefatos",
                         "estado": "resolvido", "id": "x", "admin": True, "criado": "1999"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json(), {"ok": True})        # não devolve o relato
        (relato,) = self.guardados()
        self.assertEqual(set(relato), {"categoria", "mensagem", "contato", "onde", "id", "criado", "estado"})
        self.assertEqual(relato["estado"], "novo")
        self.assertRegex(relato["id"], r"^[0-9a-f]{16}$")
        self.assertNotIn("203.0.113.1", self.caminho.read_text(encoding="utf-8"))

    def test_campos_de_tipo_errado_viram_400(self):
        ruins = (
            {}, {"categoria": "erro"}, {"mensagem": "sem categoria aqui, só texto"},
            {**BOM, "categoria": "admin"}, {**BOM, "categoria": ["erro"]}, {**BOM, "categoria": 1},
            {**BOM, "mensagem": ["a"] * 20}, {**BOM, "mensagem": {"$ne": ""}}, {**BOM, "mensagem": 12345678901},
            {**BOM, "mensagem": "curta"}, {**BOM, "mensagem": " \n\t " * 30},
            {**BOM, "mensagem": "a" * 1501}, {**BOM, "mensagem": "linha\n" * 60},
            {**BOM, "contato": {"a": 1}}, {**BOM, "contato": "c" * 81}, {**BOM, "contato": 7},
        )
        for corpo in ruins:
            with self.subTest(corpo=str(corpo)[:60]):
                r = self.enviar(corpo)
                self.assertEqual(r.status_code, 400)
                self.assertIn("erro", r.get_json())
        self.assertEqual(self.guardados(), [])

    def test_html_e_script_ficam_como_texto_puro(self):
        ataque = '<script>alert(1)</script><img src=x onerror=alert(2)> {{7*7}} ${x} \'; DROP TABLE relatos;-- javascript:alert(3)'
        self.assertEqual(self.enviar({"categoria": "outro", "mensagem": ataque, "contato": "<b onclick=x>eu</b>"}).status_code, 200)
        (relato,) = self.guardados()
        self.assertEqual(relato["mensagem"], ataque)        # guardado igual, sem interpretar
        self.assertEqual(relato["contato"], "<b onclick=x>eu</b>")
        self.logar()
        r = self.client.get("/api/relatos")
        self.assertEqual(r.mimetype, "application/json")    # nunca HTML
        self.assertEqual(r.headers["X-Content-Type-Options"], "nosniff")

    def test_controle_invisivel_e_bidi_sao_removidos(self):
        sujo = "abc\x00\x1b[31mdef‮oculto​⁦fim\x7f﻿ outra linha"
        self.enviar({"categoria": "erro", "mensagem": sujo, "contato": "nome\nfalso‮\tx"})
        (relato,) = self.guardados()
        self.assertEqual(relato["mensagem"], "abc[31mdefocultofim\noutra linha")
        self.assertEqual(relato["contato"], "nome falso x")

    def test_texto_so_de_invisiveis_nao_passa_como_mensagem(self):
        self.assertEqual(self.enviar({"categoria": "erro", "mensagem": "​" * 200}).status_code, 400)

    def test_linhas_em_branco_e_espacos_sao_compactados(self):
        self.enviar({"categoria": "erro", "mensagem": "primeira   linha\r\n\r\n\r\n\r\n\r\nsegunda linha  "})
        self.assertEqual(self.guardados()[0]["mensagem"], "primeira linha\n\nsegunda linha")

    def test_onde_so_aceita_aba_conhecida(self):
        self.enviar({**BOM, "onde": "../../etc/passwd"})
        self.assertEqual(self.guardados()[0]["onde"], "")


class Abuso(_Isolado):
    def test_limite_por_pessoa(self):
        codigos = [self.enviar({"categoria": "erro", "mensagem": f"problema número {i} no site"}).status_code
                   for i in range(5)]
        self.assertEqual(codigos, [200, 200, 200, 429, 429])
        self.assertEqual(len(self.guardados()), 3)
        # outra pessoa não é afetada
        self.assertEqual(self.enviar(BOM, ip="198.51.100.9").status_code, 200)

    def test_ipv6_do_mesmo_64_conta_como_uma_pessoa(self):
        # trocar de endereço dentro da própria rede é de graça no IPv6
        codigos = [self.enviar({"categoria": "erro", "mensagem": f"problema número {i} no site"},
                               ip=f"2001:db8:aa:bb::{i + 1:x}").status_code
                   for i in range(5)]
        self.assertEqual(codigos, [200, 200, 200, 429, 429])
        # outra rede não é afetada
        self.assertEqual(self.enviar(BOM, ip="2001:db8:aa:cc::1").status_code, 200)

    def test_limite_global_por_hora(self):
        with patch.object(e7_reports, "LIMITE_GLOBAL_HORA", 4):
            codigos = [self.enviar({"categoria": "erro", "mensagem": f"relato de teste número {i}"}, ip=f"203.0.113.{i}").status_code
                       for i in range(6)]
        self.assertEqual(codigos, [200] * 4 + [429] * 2)

    def test_mesmo_texto_de_novo_nao_guarda_duas_vezes(self):
        self.assertEqual(self.enviar(BOM).status_code, 200)
        self.assertEqual(self.enviar(BOM, ip="198.51.100.2").status_code, 200)
        self.assertEqual(len(self.guardados()), 1)

    def test_caixa_cheia_recusa_e_so_descarta_resolvido(self):
        with patch.object(e7_reports, "TETO_GUARDADOS", 2), patch.object(e7_reports, "LIMITE_GLOBAL_HORA", 99):
            for i in range(2):
                self.enviar({"categoria": "erro", "mensagem": f"relato que enche a caixa {i}"}, ip=f"203.0.113.{i}")
            self.assertEqual(self.enviar({"categoria": "erro", "mensagem": "relato que não cabe mais"}, ip="203.0.113.7").status_code, 429)
            self.assertEqual(len(self.guardados()), 2)
            antigo = self.guardados()[-1]["id"]
            e7_reports.mudar_estado(antigo, "resolvido")
            self.assertEqual(self.enviar({"categoria": "erro", "mensagem": "relato que agora cabe na caixa"}, ip="203.0.113.8").status_code, 200)
            self.assertNotIn(antigo, [r["id"] for r in self.guardados()])
            self.assertEqual(len(self.guardados()), 2)

    def test_campo_isca_preenchido_finge_sucesso_e_nao_guarda(self):
        r = self.enviar({**BOM, "site": "http://spam.example"})
        self.assertEqual((r.status_code, r.get_json()), (200, {"ok": True}))
        self.assertEqual(self.guardados(), [])

    def test_pedido_de_outro_site_e_recusado(self):
        for origem in ("cross-site", "same-site"):
            with self.subTest(origem=origem):
                self.assertEqual(self.enviar(BOM, **{"Sec-Fetch-Site": origem}).status_code, 403)
        self.assertEqual(self.enviar(BOM, **{"Sec-Fetch-Site": "same-origin"}).status_code, 200)

    def test_formulario_html_de_outro_site_nao_e_aceito(self):
        # <form> de outro site só consegue mandar estes tipos de conteúdo
        for tipo in ("application/x-www-form-urlencoded", "text/plain", "multipart/form-data"):
            with self.subTest(tipo=tipo):
                r = self.client.post("/api/relatos", data=json.dumps(BOM), content_type=tipo)
                self.assertEqual(r.status_code, 400)
        self.assertEqual(self.guardados(), [])

    def test_corpo_grande_e_recusado(self):
        r = self.enviar({**BOM, "lixo": "x" * 20000})
        self.assertEqual(r.status_code, 413)
        self.assertEqual(self.guardados(), [])


class Painel(_Isolado):
    def test_rotas_do_painel_exigem_login(self):
        self.enviar(BOM)
        ident = self.guardados()[0]["id"]
        self.assertEqual(self.client.get("/api/relatos").status_code, 401)
        self.assertEqual(self.client.post(f"/api/relatos/{ident}", json={"estado": "resolvido"}).status_code, 401)
        self.assertEqual(self.client.delete(f"/api/relatos/{ident}").status_code, 401)
        self.assertEqual(self.guardados()[0]["estado"], "novo")

    def test_resolver_reabrir_e_apagar(self):
        self.enviar(BOM)
        ident = self.guardados()[0]["id"]
        self.logar()
        self.assertEqual(self.client.get("/api/relatos").get_json()["novos"], 1)
        self.assertEqual(self.client.post(f"/api/relatos/{ident}", json={"estado": "resolvido"}).status_code, 200)
        self.assertEqual(self.client.get("/api/relatos").get_json()["novos"], 0)
        self.assertEqual(self.client.post(f"/api/relatos/{ident}", json={"estado": "novo"}).status_code, 200)
        self.assertEqual(self.client.delete(f"/api/relatos/{ident}").status_code, 200)
        self.assertEqual(self.guardados(), [])

    def test_id_e_estado_invalidos_viram_404(self):
        self.enviar(BOM)
        ident = self.guardados()[0]["id"]
        self.logar()
        for alvo, corpo in ((ident, {"estado": "apagado"}), (ident, {"estado": ["novo"]}), (ident, {}),
                            ("0" * 16, {"estado": "novo"}), ("..%2Frelatos", {"estado": "novo"}),
                            ("A" * 16, {"estado": "novo"})):
            with self.subTest(alvo=alvo, corpo=corpo):
                self.assertEqual(self.client.post(f"/api/relatos/{alvo}", json=corpo).status_code, 404)
        self.assertEqual(self.client.delete("/api/relatos/nao-existe").status_code, 404)
        self.assertEqual(len(self.guardados()), 1)

    def test_arquivo_corrompido_nao_derruba_o_painel(self):
        self.caminho.write_text('{"relatos": [1, "x", null, {"mensagem": "ok"}]', encoding="utf-8")
        self.logar()
        self.assertEqual(self.client.get("/api/relatos").get_json()["relatos"], [])


class Aviso(_Isolado):
    def test_relato_novo_avisa_uma_vez_e_duplicado_nao_avisa(self):
        self.enviar(BOM)
        self.enviar(BOM, ip="198.51.100.2")            # mesmo texto: não guarda, não avisa
        self.assertEqual(self.avisos.call_count, 1)
        texto = self.avisos.call_args.args[0]
        self.assertIn("Novo relato no site", texto)
        self.assertIn("Erro", texto)

    def test_relato_recusado_ou_de_robo_nao_avisa(self):
        self.enviar({**BOM, "mensagem": "curta"})
        self.enviar({**BOM, "site": "http://spam.example"})
        self.enviar(BOM, **{"Sec-Fetch-Site": "cross-site"})
        self.avisos.assert_not_called()

    def test_texto_do_visitante_nao_marca_ninguem_nem_sai_do_bloco(self):
        ataque = "@everyone <@123> ``` fora do bloco [clique](http://x.example) " + "a" * 500
        texto = e7_avisos.texto_do_aviso({"categoria": "outro", "mensagem": ataque,
                                          "contato": "segredo@x.example", "onde": "inicio`@everyone"})
        self.assertEqual(texto.count("```"), 2)          # só as cercas do próprio aviso
        dentro = texto.split("```")[1]
        self.assertIn("@everyone", dentro)               # o texto fica, mas dentro do bloco
        self.assertNotIn("@everyone", texto.replace(dentro, ""))
        self.assertNotIn("segredo@x.example", texto)     # contato não sai do painel
        self.assertLess(len(texto), 700)

    def test_envio_ao_discord_nunca_permite_mencao(self):
        chamadas = []
        with patch.object(e7_avisos, "_canal", "42"), \
             patch.object(e7_avisos, "_chamar", lambda *a: chamadas.append(a) or {}):
            e7_avisos._enviar("@everyone oi")
        ((metodo, caminho, corpo),) = chamadas
        self.assertEqual((metodo, caminho), ("POST", "/channels/42/messages"))
        self.assertEqual(corpo["allowed_mentions"], {"parse": []})

    def test_rajada_vira_um_aviso_e_um_resumo(self):
        with patch.object(e7_avisos.threading, "Timer") as temporizador:
            for i in range(3):
                self.enviar({"categoria": "erro", "mensagem": f"problema número {i} no site"})
            self.assertEqual(self.avisos.call_count, 1)      # o primeiro sai na hora
            temporizador.assert_called_once()                # os outros dois esperam o resumo
            self.assertEqual(e7_avisos._acumulados, 2)
            e7_avisos._resumo()
        self.assertEqual(self.avisos.call_count, 2)
        self.assertIn("2 novo(s) relato(s)", self.avisos.call_args.args[0])

    def test_sem_token_nao_tenta_avisar(self):
        with patch.dict(os.environ, {"DISCORD_BOT_TOKEN": ""}):
            self.assertEqual(self.enviar(BOM).status_code, 200)
        self.avisos.assert_not_called()

    def test_falha_do_discord_nao_derruba_o_envio(self):
        with patch.object(e7_avisos, "_despachar", self.despachar_de_verdade), \
             patch.object(e7_avisos, "_enviar", side_effect=OSError("sem rede")) as envio:
            self.assertEqual(self.enviar(BOM).status_code, 200)
            for fio in threading.enumerate():
                if fio.name == "aviso-relato":
                    fio.join(5)
            envio.assert_called_once()
        self.assertEqual(len(self.guardados()), 1)


if __name__ == "__main__":
    unittest.main()
