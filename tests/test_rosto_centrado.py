"""Rosto redondo do cartão com o círculo inteiro (e7_image.rosto_centrado).

O ícone do jogo da Sigret nova (c7072) vinha com o círculo deslocado 16 px e
cortado na borda; o vazio deixava aparecer o fundo escuro do cartão.
"""
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from e7 import e7_image

LADO = 112


def circulo(deslocamento=0, cor=(200, 120, 90, 255)):
    """Círculo de 112 px empurrado para a direita e cortado pela borda."""
    im = Image.new("RGBA", (LADO, LADO), (0, 0, 0, 0))
    ImageDraw.Draw(im).ellipse((deslocamento, 0, deslocamento + LADO - 1, LADO - 1), fill=cor)
    return im


def sobra(im):
    caixa = im.getchannel("A").getbbox()
    return max(caixa[0], caixa[1], LADO - caixa[2], LADO - caixa[3])


class RostoCentrado(unittest.TestCase):
    def test_circulo_deslocado_sai_inteiro(self):
        novo = e7_image.rosto_centrado(circulo(16))
        self.assertIsNotNone(novo)
        self.assertEqual(novo.size, (LADO, LADO))
        self.assertLessEqual(sobra(novo), 2)
        # o meio é cheio e o canto continua vazio (é círculo, não quadrado)
        self.assertEqual(novo.getpixel((LADO // 2, LADO // 2))[3], 255)
        self.assertEqual(novo.getpixel((0, 0))[3], 0)

    def test_rodar_de_novo_nao_mexe(self):
        novo = e7_image.rosto_centrado(circulo(16))
        self.assertIsNone(e7_image.rosto_centrado(novo))

    def test_icone_certo_fica_como_esta(self):
        self.assertIsNone(e7_image.rosto_centrado(circulo(0)))
        self.assertIsNone(e7_image.rosto_centrado(circulo(2)))

    def test_desenho_vazado_na_borda_fica_como_esta(self):
        # recorte com um dente fundo na borda: o círculo não sairia inteiro
        im = circulo(10)
        ImageDraw.Draw(im).rectangle((92, 20, LADO, 92), fill=(0, 0, 0, 0))
        self.assertIsNone(e7_image.rosto_centrado(im))

    def test_imagem_que_nao_e_quadrada_fica_como_esta(self):
        self.assertIsNone(e7_image.rosto_centrado(Image.new("RGBA", (100, 112), (1, 2, 3, 255))))

    def test_rosto_de_verdade_mais_deslocado_do_disco(self):
        caminho = e7_image.ASSET_CACHE_DIR / "rosto_c1015.webp"
        if not caminho.exists():
            self.skipTest("sem cache/assets/rosto_c1015.webp")
        with Image.open(caminho) as im:
            novo = e7_image.rosto_centrado(im)
        if novo is not None:
            self.assertLessEqual(sobra(novo), 2)


class VersaoNoLink(unittest.TestCase):
    def test_rosto_leva_a_versao_e_o_resto_nao(self):
        nomes = {"rosto_c7072.webp", "set_speed.webp"}
        with patch.object(e7_image, "_ASSET_CACHE_SET", nomes), \
             patch.object(e7_image, "_ASSET_CACHE_SET_TS", 10 ** 12), \
             patch.object(e7_image, "_ASSET_VERSOES", {"rosto_c7072.webp": 1796900000}):
            self.assertEqual(e7_image.local_icon_url("rosto_c7072.webp"),
                             "/assets/icons/rosto_c7072.webp?v=1796900000")
            self.assertEqual(e7_image.local_icon_url("set_speed.webp"), "/assets/icons/set_speed.webp")


if __name__ == "__main__":
    unittest.main()
