"""Imagens de static/jogo/ para herói recém-anunciado: entram só quando o
cache não tem a dele.

A pasta mora só no servidor (fora do git); aqui ela é montada num temporário."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from e7 import e7_image


class ImagensDoJogo(unittest.TestCase):
    def setUp(self):
        e7_image._IMAGENS_DO_JOGO.update(nomes=None, quando=0.0)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        pasta = Path(tmp.name)
        for nome in ("rosto_c2188.webp", "portrait_c2188_su.webp"):
            (pasta / nome).write_bytes(b"RIFF")
        (pasta / "spine").mkdir()
        trava = patch.object(e7_image, "PASTA_IMAGENS_DO_JOGO", pasta)
        trava.start()
        self.addCleanup(trava.stop)

    def tearDown(self):
        e7_image._IMAGENS_DO_JOGO.update(nomes=None, quando=0.0)

    def test_sem_cache_usa_a_copia_do_repositorio(self):
        with patch.object(e7_image, "_get_asset_cache_set", return_value=set()):
            self.assertEqual(e7_image.local_icon_url("rosto_c2188.webp"), "/static/jogo/rosto_c2188.webp")
            # .png pedido acha a versão leve em .webp, como no cache
            self.assertEqual(e7_image.local_icon_url("portrait_c2188_su.png"),
                             "/static/jogo/portrait_c2188_su.webp")
            self.assertIsNone(e7_image.local_icon_url("rosto_c9999.webp"))

    def test_cache_do_servidor_passa_na_frente(self):
        with patch.object(e7_image, "_get_asset_cache_set", return_value={"rosto_c2188.webp"}):
            self.assertEqual(e7_image.local_icon_url("rosto_c2188.webp"), "/assets/icons/rosto_c2188.webp")

    def test_sem_a_pasta_nao_ha_imagem_do_jogo(self):
        with patch.object(e7_image, "PASTA_IMAGENS_DO_JOGO", Path(self.id()) / "nao-existe"), \
             patch.object(e7_image, "_get_asset_cache_set", return_value=set()):
            self.assertIsNone(e7_image.local_icon_url("rosto_c2188.webp"))

    def test_pasta_fora_do_repositorio_publico(self):
        # A arte extraída do jogo fica só no servidor e no repositório de
        # testes; o .gitignore a mantém fora da produção
        import subprocess
        raiz = Path(__file__).resolve().parent.parent
        for caminho in ("static/jogo/rosto_c2188.webp", "static/artefatos/x.png"):
            r = subprocess.run(["git", "check-ignore", "-q", "--no-index", caminho], cwd=raiz)
            self.assertEqual(r.returncode, 0, f"{caminho} tem de ficar fora do repositório público")

    def test_toda_imagem_tem_nome_de_cache(self):
        if not e7_image.PASTA_IMAGENS_DO_JOGO.is_dir():
            self.skipTest("static/jogo só existe no servidor")
        for arq in e7_image.PASTA_IMAGENS_DO_JOGO.iterdir():
            if arq.is_dir():  # spine/: rigs de animação, testados em test_rigs_do_jogo
                continue
            self.assertRegex(arq.name, r"^(rosto|arte|portrait|skill|artifact|img)_[a-z0-9_]+\.webp$")


if __name__ == "__main__":
    unittest.main()
