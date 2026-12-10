"""Troca a textura dos rigs Spine de PNG para WebP sem perda.

Uso: py -3 scripts/converter_spine_webp.py [--rig c2066 ...] [--trabalhadores N]
                                            [--verificar] [--reverter]

A textura e o maior peso da ficha do personagem (o c2066.png, 1,48 MB, era
metade da pagina). Em WebP sem perda ela sai ~35% menor com os MESMOS pixels,
inclusive a cor guardada embaixo de alfa zero (`exact`): o rig desenha com alfa
pre-multiplicado, e o brilho aditivo de alguns herois mora justamente em pixel
de alfa zero com cor (1.702 deles no c1166). Sem `exact` o codificador zera
esses pixels e o efeito some.

Por rig:
1. codifica o .png em .webp sem perda e decodifica de volta; so segue se o RGBA
   bater byte a byte com o do .png, e se o .webp sair menor;
2. grava o .webp (temporario + os.replace);
3. reescreve a linha da pagina no .atlas para `<rig>.webp?v=<hash do webp>`,
   tambem atomico. O runtime carrega a pagina relativa ao .atlas, entao o
   player nao muda nada.

O .png fica em disco. Navegador ou borda da Cloudflare com o .atlas antigo em
cache (30 dias pela URL) continua achando a textura que ele cita. O `?v=` da
pagina faz o mesmo pelo .webp: rig rebaixado e convertido de novo tem textura
com outra URL, que nao fica presa no cache.

No fim grava em static/animations.json a versao de cada rig (`v`), que o
spine-stage.js poe na URL do .atlas e do .json. O `gerado_em` nao muda: os
pixels sao os mesmos, e mexer nele invalidaria os enquadramentos guardados no
navegador de cada visitante.

Rodar de novo e barato: rig cujo atlas ja aponta para um .webp presente e
pulado. --verificar decodifica os ja convertidos e compara com o .png de novo;
--reverter devolve os atlas ao .png (o .webp fica, sem uso).
"""
from __future__ import annotations

import argparse
import concurrent.futures
import hashlib
import io
import json
import os
from pathlib import Path
import secrets
import sys
import time

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DESTINO_RIGS = ROOT / "cache" / "assets" / "spine"
MANIFESTO = ROOT / "static" / "animations.json"

# Sem perda sempre. `method=6` com `quality=80` fica a 0,1% do maximo
# (quality=100) em um quinto do tempo: ~2 s numa textura de 2036x2036.
OPCOES_WEBP = {"lossless": True, "quality": 80, "method": 6, "exact": True}
# PNG de 8 bits RGBA (tipo de cor 6). E o caso dos 456 rigs; outro formato --
# 16 bits, paleta, perfil de cor -- o navegador pode decodificar diferente do
# Pillow, entao fica em PNG em vez de arriscar um pixel diferente.
_CABECALHO_PNG = b"\x89PNG\r\n\x1a\n"
_PEDACOS_DE_COR = {"icc_profile", "gamma", "srgb", "chromaticity", "transparency"}


def gravar_atomico(destino: Path, conteudo: bytes) -> None:
    """Grava inteiro ou nao grava. No Windows o os.replace falha se o painel
    estiver entregando o arquivo naquele instante; tenta de novo."""
    destino.parent.mkdir(parents=True, exist_ok=True)
    temporario = destino.with_name(f"{destino.name}.{secrets.token_hex(6)}.tmp")
    try:
        temporario.write_bytes(conteudo)
        for tentativa in range(10):
            try:
                os.replace(temporario, destino)
                break
            except PermissionError:
                if tentativa == 9:
                    raise
                time.sleep(0.2)
    finally:
        temporario.unlink(missing_ok=True)


def _paginas(linhas: list[bytes]) -> list[int]:
    """Indices das linhas que nomeiam pagina. No formato 3.x a pagina e a
    primeira linha nao vazia do arquivo ou a que vem depois de linha em branco."""
    indices, anterior_vazia = [], True
    for i, linha in enumerate(linhas):
        vazia = not linha.strip()
        if not vazia and anterior_vazia:
            indices.append(i)
        anterior_vazia = vazia
    return indices


def _nome_da_pagina(linha: bytes) -> tuple[str, str]:
    """(arquivo, consulta) da linha da pagina: `c2066.webp?v=ab` -> ('c2066.webp', 'v=ab')."""
    nome = linha.strip().decode("utf-8")
    arquivo, _, consulta = nome.partition("?")
    if not arquivo or Path(arquivo).name != arquivo or "\\" in arquivo:
        raise ValueError(f"pagina com caminho inesperado: {nome!r}")
    return arquivo, consulta


def nomes_de_pagina(atlas: bytes) -> list[str]:
    linhas = atlas.splitlines(keepends=True)
    return [linhas[i].strip().decode("utf-8") for i in _paginas(linhas)]


def _trocar_linha(linha: bytes, novo: str) -> bytes:
    """Troca o nome mantendo o fim de linha original (os atlas vem em CRLF)."""
    corpo = linha.rstrip(b"\r\n")
    return novo.encode("utf-8") + linha[len(corpo):]


def _png_rgba(dados: bytes) -> Image.Image | None:
    if dados[:8] != _CABECALHO_PNG or dados[24:26] != b"\x08\x06":
        return None
    imagem = Image.open(io.BytesIO(dados))
    if imagem.mode != "RGBA" or _PEDACOS_DE_COR & set(imagem.info):
        return None
    imagem.load()
    return imagem


def _codificar(png: Path) -> tuple[bytes | None, str]:
    """(.webp, motivo). Devolve None quando o .png deve ficar como esta."""
    dados = png.read_bytes()
    imagem = _png_rgba(dados)
    if imagem is None:
        return None, "png fora do formato coberto (8 bits RGBA sem perfil de cor)"
    referencia = imagem.tobytes()
    saida = io.BytesIO()
    imagem.save(saida, "WEBP", **OPCOES_WEBP)
    webp = saida.getvalue()
    if not pixels_iguais(webp, referencia, imagem.size):
        return None, "o .webp decodificado nao bate com o .png"
    if len(webp) >= len(dados):
        return None, "o .webp nao saiu menor"
    return webp, ""


def pixels_iguais(webp: bytes, referencia: bytes, tamanho: tuple[int, int]) -> bool:
    with Image.open(io.BytesIO(webp)) as volta:
        volta.load()
        # Textura toda opaca volta do WebP como RGB; em RGBA ela e igual.
        return volta.size == tamanho and volta.convert("RGBA").tobytes() == referencia


def converter_rig(rig: str, pasta_rigs: Path = DESTINO_RIGS, verificar: bool = False,
                  reverter: bool = False) -> dict:
    """Converte (ou reverte) as paginas de um rig. Nunca levanta: devolve o
    estado -- `convertido`, `pronto`, `revertido`, `mantido` ou `falhou`."""
    pasta = pasta_rigs / rig
    resultado = {"rig": rig, "estado": "pronto", "png": 0, "webp": 0, "motivo": ""}
    try:
        caminho_atlas = pasta / f"{rig}.atlas"
        linhas = caminho_atlas.read_bytes().splitlines(keepends=True)
        paginas = _paginas(linhas)
        if not paginas:
            raise ValueError("atlas sem pagina")
        mudou = False
        for i in paginas:
            arquivo, consulta = _nome_da_pagina(linhas[i])
            base, extensao = os.path.splitext(arquivo)
            png, webp = pasta / f"{base}.png", pasta / f"{base}.webp"
            if reverter:
                if extensao.lower() == ".webp" and png.is_file():
                    linhas[i] = _trocar_linha(linhas[i], png.name)
                    mudou = True
                continue
            if extensao.lower() == ".webp" and webp.is_file():
                if verificar:
                    dados_webp = webp.read_bytes()
                    if consulta != "v=" + hashlib.sha256(dados_webp).hexdigest()[:10]:
                        raise ValueError(f"o ?v= da pagina nao e o hash de {webp.name}")
                    imagem = _png_rgba(png.read_bytes())
                    if imagem is None or not pixels_iguais(dados_webp, imagem.tobytes(), imagem.size):
                        raise ValueError(f"{webp.name} nao bate com {png.name}")
                resultado["png"] += png.stat().st_size if png.is_file() else 0
                resultado["webp"] += webp.stat().st_size
                continue
            if not png.is_file():
                raise FileNotFoundError(png.name)
            dados_webp, motivo = _codificar(png)
            tamanho_png = png.stat().st_size
            if dados_webp is None:
                resultado.update(estado="mantido", motivo=motivo)
                resultado["png"] += tamanho_png
                resultado["webp"] += tamanho_png
                continue
            # Textura antes do atlas: se o processo cair no meio, o atlas ainda
            # cita o .png e o rig continua inteiro.
            gravar_atomico(webp, dados_webp)
            versao = hashlib.sha256(dados_webp).hexdigest()[:10]
            linhas[i] = _trocar_linha(linhas[i], f"{webp.name}?v={versao}")
            resultado["png"] += tamanho_png
            resultado["webp"] += len(dados_webp)
            mudou = True
        if mudou:
            gravar_atomico(caminho_atlas, b"".join(linhas))
            resultado["estado"] = "revertido" if reverter else "convertido"
    except Exception as erro:  # um rig ruim nao derruba o lote
        resultado.update(estado="falhou", motivo=f"{type(erro).__name__}: {erro}")
    return resultado


def converter_rigs(rigs, pasta_rigs: Path = DESTINO_RIGS, trabalhadores: int = 4,
                   verificar: bool = False, reverter: bool = False, progresso=None) -> list[dict]:
    """Varias texturas em paralelo. Threads bastam: o Pillow solta o GIL ao
    codificar e decodificar (4x mais rapido com 6 threads do que em serie)."""
    rigs = list(rigs)
    resultados = []
    with concurrent.futures.ThreadPoolExecutor(max(1, trabalhadores)) as executor:
        futuros = [executor.submit(converter_rig, rig, pasta_rigs, verificar, reverter) for rig in rigs]
        for n, futuro in enumerate(concurrent.futures.as_completed(futuros), 1):
            resultado = futuro.result()
            resultados.append(resultado)
            if progresso and resultado["estado"] in ("falhou", "mantido"):
                progresso(f"  {resultado['estado']} {resultado['rig']}: {resultado['motivo']}")
            if progresso and (n % 50 == 0 or n == len(rigs)):
                progresso(f"  {n}/{len(rigs)} rigs")
    resultados.sort(key=lambda r: r["rig"])
    return resultados


def versao_do_rig(rig: str, pasta_rigs: Path = DESTINO_RIGS) -> str:
    """Muda sempre que o rig muda em disco. O .atlas ja carrega o hash do .webp
    na linha da pagina; pagina sem `?v=` (o .png antes da conversao) entra
    pelo conteudo."""
    pasta = pasta_rigs / rig
    atlas = (pasta / f"{rig}.atlas").read_bytes()
    soma = hashlib.sha256(atlas)
    soma.update(b"\0" + (pasta / f"{rig}.json.gz").read_bytes())
    for nome in nomes_de_pagina(atlas):
        if "?" not in nome:
            soma.update(b"\0" + (pasta / nome).read_bytes())
    return soma.hexdigest()[:10]


def serializar_manifesto(manifesto: dict) -> bytes:
    return json.dumps(manifesto, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode("utf-8")


def gravar_versoes(caminho: Path = MANIFESTO, pasta_rigs: Path = DESTINO_RIGS) -> tuple[int, int]:
    """Poe `v` em cada rig do manifesto. Devolve (alterados, total)."""
    manifesto = json.loads(caminho.read_bytes())
    rigs = manifesto.get("rigs") or {}
    alterados = 0
    for rig, meta in rigs.items():
        try:
            versao = versao_do_rig(rig, pasta_rigs)
        except (OSError, ValueError):
            continue
        if meta.get("v") != versao:
            meta["v"] = versao
            alterados += 1
    if alterados:
        gravar_atomico(caminho, serializar_manifesto(manifesto))
    return alterados, len(rigs)


def rigs_em_disco(pasta_rigs: Path = DESTINO_RIGS) -> list[str]:
    return sorted(p.name for p in pasta_rigs.iterdir() if p.is_dir() and (p / f"{p.name}.atlas").is_file())


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--rig", action="append", help="so este rig (repita para mais de um)")
    parser.add_argument("--trabalhadores", type=int, default=max(1, min(4, (os.cpu_count() or 2) - 1)),
                        help="texturas em paralelo (padrao: ate 4)")
    parser.add_argument("--verificar", action="store_true",
                        help="confere de novo, pixel a pixel, os rigs ja convertidos")
    parser.add_argument("--reverter", action="store_true", help="volta os atlas para o .png")
    parser.add_argument("--sem-manifesto", action="store_true", help="nao grava as versoes no animations.json")
    args = parser.parse_args(argv)

    if not DESTINO_RIGS.is_dir():
        print(f"Sem rigs em {DESTINO_RIGS}", file=sys.stderr)
        return 1
    rigs = args.rig or rigs_em_disco()
    acao = "Revertendo" if args.reverter else "Verificando" if args.verificar else "Convertendo"
    print(f"{acao} {len(rigs)} rigs com {args.trabalhadores} trabalhador(es)...")
    inicio = time.perf_counter()
    resultados = converter_rigs(rigs, trabalhadores=args.trabalhadores, verificar=args.verificar,
                                reverter=args.reverter, progresso=print)
    por_estado = {}
    for r in resultados:
        por_estado[r["estado"]] = por_estado.get(r["estado"], 0) + 1
    print(f"Concluido em {time.perf_counter() - inicio:.0f} s: "
          + ", ".join(f"{n} {estado}" for estado, n in sorted(por_estado.items())))
    if not args.reverter:
        png = sum(r["png"] for r in resultados if r["estado"] in ("convertido", "pronto"))
        webp = sum(r["webp"] for r in resultados if r["estado"] in ("convertido", "pronto"))
        if png:
            print(f"Texturas em WebP: {png / 1048576:.1f} MB em PNG -> {webp / 1048576:.1f} MB "
                  f"({100 * (1 - webp / png):.1f}% menor)")
    if not args.sem_manifesto and MANIFESTO.is_file():
        alterados, total = gravar_versoes()
        print(f"Manifesto: versao atualizada em {alterados} de {total} rigs ({MANIFESTO})")
    falhas = [r["rig"] for r in resultados if r["estado"] == "falhou"]
    if falhas:
        print(f"{len(falhas)} rig(s) falharam e seguem em PNG: {', '.join(falhas[:20])}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
