"""Endereço de aba sem # (/personagens): mesma página, e só nomes conhecidos."""
import unittest

import admin


class RotasDeAba(unittest.TestCase):
    def setUp(self):
        self.client = admin.app.test_client()

    def test_aba_e_item_entregam_a_pagina(self):
        for url in ("/personagens", "/personagem/Abyssal%20Yufine", "/explorador/c1117",
                    "/artefato/efh30", "/jogador/world_global/A%20B", "/samuh/equipamentos",
                    "/nota-14641953", "/pve-abismo", "/sobre"):
            with self.subTest(url=url):
                resposta = self.client.get(url)
                self.assertEqual(resposta.status_code, 200)
                self.assertIn(b"rotaDoEndereco", resposta.data)

    def test_caminho_desconhecido_continua_404(self):
        for url in ("/naoexiste", "/personagem", "/personagem/", "/nota-", "/nota-abc",
                    "/personagensx", "/api/inexistente", "/static/../admin.py"):
            with self.subTest(url=url):
                self.assertEqual(self.client.get(url).status_code, 404)

    def test_rota_de_aba_nao_engole_api(self):
        # um <path:> genérico transformava o 404 de POST em rota inexistente em 405
        # (POST sem origem já cai em 400 antes do roteamento; o que importa é não ser 405)
        self.assertNotEqual(self.client.post("/api/inexistente").status_code, 405)
        self.assertNotEqual(self.client.post("/personagens/x").status_code, 405)


if __name__ == "__main__":
    unittest.main()
