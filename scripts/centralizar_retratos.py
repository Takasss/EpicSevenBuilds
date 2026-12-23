"""Mede onde está o rosto em cada retrato de herói.

A arte larga do jogo (`portrait_<código>_su.png`) tem o rosto fora do centro, e
cada uma de um jeito: a pose, a arma e as asas empurram o personagem para um
lado. O otimizador mostra essa arte numa moldura estreita e precisa saber qual
ponto pôr no meio. O ícone redondo do herói é o mesmo rosto recortado (quase
sempre espelhado), então basta procurá-lo dentro do retrato.

Grava `data/rosto_no_retrato.json`: {código: posição horizontal do rosto, de 0
a 1}. Herói cujo rosto não foi achado com segurança fica de fora, e a tela usa o
centro da imagem. Retrato já medido só é refeito com `--tudo`. Usa numpy, que o
site não precisa e por isso não está no requirements.txt.
"""
import argparse
import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
# arte espelhada das fontes públicas e a que saiu dos arquivos do jogo
PASTAS = (RAIZ / "static" / "jogo", RAIZ / "cache" / "assets")
SAIDA = RAIZ / "data" / "rosto_no_retrato.json"

ESCALA = 4                      # procura na imagem reduzida: rápido e tolerante
LADOS = range(86, 152, 4)       # tamanhos em que o rosto aparece no retrato
CONFIANCA_MINIMA = 0.35         # abaixo disto não é o rosto, é coincidência


def _cinza(imagem) -> np.ndarray:
    a = np.asarray(imagem.convert("RGBA"), float)
    opaco = a[..., 3] / 255
    return a[..., :3].mean(2) * opaco + 20 * (1 - opaco)


def _achar(*nomes):
    return next((pasta / nome for pasta in PASTAS for nome in nomes if (pasta / nome).is_file()), None)


def medir(codigo: str):
    """(código, posição do rosto de 0 a 1), ou `None` quando não dá para saber."""
    retrato = _achar(f"portrait_{codigo}_su.webp", f"portrait_{codigo}_su.png")
    rosto = _achar(f"rosto_{codigo}.webp")
    if not retrato or not rosto:
        return codigo, None
    with Image.open(retrato) as im:
        largura = im.width
        cena = _cinza(im.convert("RGBA").resize((im.width // ESCALA, im.height // ESCALA), Image.BOX))
    with Image.open(rosto) as im:
        icone = im.convert("RGBA")
    melhor, centro = CONFIANCA_MINIMA, None
    for lado in LADOS:
        n = round(lado / ESCALA)
        if cena.shape[0] < n or cena.shape[1] < n:
            continue
        yy, xx = np.mgrid[:n, :n]
        disco = (xx - (n - 1) / 2) ** 2 + (yy - (n - 1) / 2) ** 2 < (n * .46) ** 2
        janelas = np.lib.stride_tricks.sliding_window_view(cena, (n, n))[..., disco]
        janelas = janelas - janelas.mean(-1, keepdims=True)
        tamanho = np.sqrt((janelas ** 2).sum(-1)) + 1e-6
        for modelo in (ImageOps.mirror(icone), icone):
            alvo = _cinza(modelo.resize((n, n), Image.BOX))[disco]
            alvo = alvo - alvo.mean()
            nota = (janelas @ alvo) / (tamanho * (np.sqrt((alvo ** 2).sum()) + 1e-6))
            linha, coluna = np.unravel_index(nota.argmax(), nota.shape)
            if nota[linha, coluna] > melhor:
                melhor, centro = float(nota[linha, coluna]), (coluna + n / 2) * ESCALA / largura
    return codigo, None if centro is None else round(float(centro), 3)


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--tudo", action="store_true", help="mede de novo os que já têm posição")
    args = ap.parse_args()
    from e7 import e7_atomico
    medidos = {} if args.tudo or not SAIDA.is_file() else json.loads(SAIDA.read_text(encoding="utf-8"))
    codigos = sorted({f.name[len("rosto_"):-len(".webp")] for pasta in PASTAS for f in pasta.glob("rosto_*.webp")} - set(medidos))
    with ProcessPoolExecutor() as grupo:
        novos = dict(grupo.map(medir, codigos, chunksize=8))
    achados = {c: x for c, x in novos.items() if x is not None}
    e7_atomico.gravar_json(SAIDA, dict(sorted({**medidos, **achados}.items())), indent=0)
    print(f"{len(achados)} medidos agora, {len(medidos)} já estavam; sem rosto achado:",
          ", ".join(sorted(set(codigos) - set(achados))) or "nenhum")


if __name__ == "__main__":
    main()
