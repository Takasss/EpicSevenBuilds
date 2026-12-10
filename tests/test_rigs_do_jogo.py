"""Rigs de animação tirados da instalação do jogo (static/jogo/spine).

Herói recém-lançado que o e7codex ainda não tem chega no jogo partido em
camadas; as camadas são juntadas num rig só fora do repositório e o resultado
fica versionado em static/jogo/spine/<codigo>_jogo/. Aqui: o manifesto acha
esses rigs e dá prioridade a eles, a rota /assets/spine cai na pasta quando o
espelho não tem o arquivo, e os rigs gravados estão inteiros.
"""
import gzip
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

os.environ.update(EPIC7_ADMIN_USER="audit", EPIC7_ADMIN_SENHA="audit-local-only")
import admin
from scripts import download_animations as baixar
from scripts.converter_spine_webp import nomes_de_pagina

ESQUELETO = {"skeleton": {"width": 100, "height": 200}, "bones": [{"name": "root"}],
             "slots": [], "skins": [{"name": "default", "attachments": {}}],
             "animations": {"idle": {}}}


def _rig(pasta: Path, rig: str, paginas=("p1.webp",), esqueleto=ESQUELETO, faltando=()):
    alvo = pasta / rig
    alvo.mkdir(parents=True)
    (alvo / f"{rig}.json.gz").write_bytes(gzip.compress(json.dumps(esqueleto).encode()))
    blocos = [f"{nome}?v=abc\nsize: 4,4\nformat: RGBA8888\nfilter: Linear,Linear\nrepeat: none\n"
              for nome in paginas]
    (alvo / f"{rig}.atlas").write_text("\n".join(blocos), encoding="utf-8")
    for nome in paginas:
        if nome not in faltando:
            (alvo / nome).write_bytes(b"RIFF")
    return alvo


class Manifesto(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.jogo = Path(self.tmp.name) / "jogo"
        self.jogo.mkdir()

    def test_acha_so_rig_inteiro_com_sufixo_jogo(self):
        _rig(self.jogo, "c9001_jogo", paginas=("c9001_jogo_1.webp", "c9001_jogo_2.webp"))
        _rig(self.jogo, "c9002_jogo", paginas=("a.webp", "b.webp"), faltando=("b.webp",))
        _rig(self.jogo, "c9003", paginas=("x.webp",))
        self.assertEqual(baixar.rigs_do_jogo(self.jogo), {"c9001": "c9001_jogo"})

    def test_pasta_ausente_nao_quebra(self):
        self.assertEqual(baixar.rigs_do_jogo(self.jogo / "nao-existe"), {})

    def test_rig_do_jogo_passa_na_frente_do_espelho(self):
        _rig(self.jogo, "c9001_jogo")
        espelho = Path(self.tmp.name) / "espelho"
        _rig(espelho, "c9001_1", paginas=("c9001_1.png",))
        (espelho / "c9001_1" / "c9001_1.png").write_bytes(b"png")
        with patch.object(baixar, "DESTINO_RIGS", espelho):
            manifesto = baixar.montar_manifesto({"c9001_1": {}}, {"c9001": "c9001_1"}, {},
                                                pasta_jogo=self.jogo)
        self.assertEqual(manifesto["por_heroi"], {"c9001": "c9001_jogo"})
        self.assertIn("c9001_jogo", manifesto["rigs"])
        self.assertTrue(manifesto["rigs"]["c9001_jogo"]["v"])
        self.assertEqual(manifesto["rigs"]["c9001_jogo"]["altura"], 200)


class SomarSemRede(unittest.TestCase):
    """O manifesto no ar só é regravado no servidor; `--so-jogo` põe o rig do
    jogo nele sem depender do índice do e7codex."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.jogo = self.base / "jogo"
        _rig(self.jogo, "c9001_jogo")

    def test_soma_mantendo_o_resto(self):
        manifesto = self.base / "animations.json"
        manifesto.write_text(json.dumps({"versao": 1, "rigs": {"c1": {"animacoes": ["idle"]}},
                                         "por_heroi": {"c1": "c1", "c9001": "c9001_1"}, "skins": {}}),
                             encoding="utf-8")
        self.assertEqual(baixar.somar_rigs_do_jogo(manifesto, self.jogo), 1)
        dados = json.loads(manifesto.read_text(encoding="utf-8"))
        self.assertEqual(dados["por_heroi"], {"c1": "c1", "c9001": "c9001_jogo"})
        self.assertIn("c1", dados["rigs"])
        self.assertTrue(dados["rigs"]["c9001_jogo"]["v"])

    def test_atlas_ilegivel_pula_so_aquele_rig(self):
        ruim = _rig(self.jogo, "c9002_jogo")
        (ruim / "c9002_jogo.atlas").write_bytes("p1.webp\n".encode("utf-16"))
        self.assertEqual(baixar.rigs_do_jogo(self.jogo), {"c9001": "c9001_jogo"})

    def test_sem_indice_ainda_soma_o_jogo(self):
        manifesto = self.base / "animations.json"
        with patch.object(baixar, "_baixar", side_effect=RuntimeError("fora do ar")), \
             patch.object(baixar, "DESTINO_MANIFESTO", manifesto), \
             patch.object(baixar, "RIGS_DO_JOGO", self.jogo), \
             patch.object(sys, "argv", ["download_animations"]), \
             patch("e7.e7_optimizer.get_herodata", return_value={"x": {"code": "c1"}}), \
             patch("e7.e7_codex.codigos_de_heroi", return_value=set()):
            self.assertEqual(baixar.main(), 1)
        self.assertEqual(json.loads(manifesto.read_text(encoding="utf-8"))["por_heroi"], {"c9001": "c9001_jogo"})


class Rota(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name)
        self.espelho, self.jogo = base / "espelho", base / "jogo"
        self.espelho.mkdir()
        _rig(self.jogo, "c9001_jogo")
        _rig(self.jogo, "c9002_jogo")
        _rig(self.espelho, "c9002_jogo", esqueleto={"do": "espelho"})
        for alvo in (patch.object(admin, "SPINE_DIR", self.espelho),
                     patch.object(admin, "SPINE_JOGO_DIR", self.jogo),
                     patch.object(admin, "_indice_em_dia"),
                     patch.object(admin.e7_visits, "registrar")):
            alvo.start()
            self.addCleanup(alvo.stop)
        self.client = admin.app.test_client()

    def pedir(self, caminho, **kw):
        r = self.client.get(caminho, **kw)
        r.close()
        return r

    def test_cai_na_pasta_do_jogo(self):
        r = self.client.get("/assets/spine/c9001_jogo/c9001_jogo.json")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.get_json()["skeleton"]["height"], 200)
        r.close()
        r = self.pedir("/assets/spine/c9001_jogo/c9001_jogo.json", headers={"Accept-Encoding": "gzip"})
        self.assertEqual(r.headers.get("Content-Encoding"), "gzip")
        self.assertEqual(self.pedir("/assets/spine/c9001_jogo/p1.webp").status_code, 200)
        self.assertEqual(self.pedir("/assets/spine/c9001_jogo/c9001_jogo.atlas").status_code, 200)

    def test_espelho_vale_quando_tem_o_arquivo(self):
        r = self.client.get("/assets/spine/c9002_jogo/c9002_jogo.json")
        self.assertEqual(r.get_json(), {"do": "espelho"})
        r.close()

    def test_static_nao_entrega_o_rig(self):
        # pelo /static o .json.gz sairia com gzip para qualquer cliente; o
        # arquivo real existe, e a resposta tem de ser 404 mesmo assim
        rig = next(iter(baixar.rigs_do_jogo().values()), None)
        if not rig:
            self.skipTest("sem rig em static/jogo/spine")
        self.assertTrue((admin.STATIC_DIR / "jogo" / "spine" / rig / f"{rig}.json.gz").is_file())
        self.assertEqual(self.pedir(f"/static/jogo/spine/{rig}/{rig}.json.gz").status_code, 404)
        self.assertEqual(self.pedir(f"/static/jogo/spine/{rig}/{rig}.atlas").status_code, 404)

    def test_nome_inexato_ou_fora_da_pasta_da_404(self):
        for ruim in ("C9001_jogo/c9001_jogo.atlas", "c9001_jogo/c9001_jogo.atlas.",
                     "c9001_jogo/P1.webp", "../jogo/c9001_jogo/p1.webp", "c9001_jogo/nada.json"):
            with self.subTest(ruim=ruim):
                self.assertEqual(self.pedir(f"/assets/spine/{ruim}").status_code, 404)


def _regioes(atlas: str) -> set:
    nomes, pagina = set(), True
    for linha in atlas.splitlines():
        if not linha.strip():
            pagina = True
            continue
        if pagina:
            pagina = False
        elif not linha[0].isspace() and ":" not in linha:
            nomes.add(linha)
    return nomes


class RigsGravados(unittest.TestCase):
    """Os rigs versionados de verdade: o que a página vai carregar."""

    def test_rigs_versionados_estao_inteiros(self):
        if not baixar.RIGS_DO_JOGO.is_dir():
            self.skipTest("static/jogo/spine só existe no servidor")
        rigs = baixar.rigs_do_jogo()
        pastas = [p for p in baixar.RIGS_DO_JOGO.iterdir() if p.is_dir()] if baixar.RIGS_DO_JOGO.is_dir() else []
        self.assertEqual(len(rigs), len(pastas), "pasta em static/jogo/spine sem rig inteiro")
        for codigo, rig in rigs.items():
            with self.subTest(rig=rig):
                pasta = baixar.RIGS_DO_JOGO / rig
                atlas = (pasta / f"{rig}.atlas").read_text(encoding="utf-8")
                for pagina in nomes_de_pagina(atlas.encode()):
                    self.assertRegex(pagina, r"^[\w.]+\.webp\?v=[0-9a-f]{10}$")
                regioes = _regioes(atlas)
                with gzip.open(pasta / f"{rig}.json.gz", "rt", encoding="utf-8") as f:
                    dados = json.load(f)
                self.assertIn("idle", dados["animations"])
                nomes_osso = [o["name"] for o in dados["bones"]]
                self.assertEqual(len(nomes_osso), len(set(nomes_osso)))
                self.assertEqual(nomes_osso[0], "root")
                ossos = set(nomes_osso)
                slots = {s["name"] for s in dados["slots"]}
                self.assertEqual(len(slots), len(dados["slots"]))
                for s in dados["slots"]:
                    self.assertIn(s["bone"], ossos)
                for o in dados["bones"][1:]:
                    self.assertIn(o["parent"], ossos)
                for skin in dados["skins"]:
                    for slot, anexos in skin["attachments"].items():
                        self.assertIn(slot, slots)
                        for nome, anexo in anexos.items():
                            tipo = anexo.get("type", "region")
                            if tipo in ("region", "mesh"):
                                self.assertIn(anexo.get("path") or nome, regioes, f"{slot}/{nome}")
                            if tipo == "mesh" and len(anexo["vertices"]) != len(anexo["uvs"]):
                                v, k = anexo["vertices"], 0
                                for _ in range(len(anexo["uvs"]) // 2):
                                    n = int(v[k]); k += 1
                                    for _ in range(n):
                                        self.assertLess(int(v[k]), len(nomes_osso))
                                        k += 4
                                self.assertEqual(k, len(v))
                for secao in ("bones", "slots"):
                    for chave in dados["animations"]["idle"].get(secao, {}):
                        self.assertIn(chave, ossos if secao == "bones" else slots)


if __name__ == "__main__":
    unittest.main()
