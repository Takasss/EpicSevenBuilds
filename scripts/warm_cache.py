"""
Preenche cache/assets com a arte de todos os heróis e os ícones de todos os
artefatos/sets/stats, de uma vez só — para nenhuma consulta no bot precisar
baixar nada na hora.

Depois de rodado uma vez não precisa rodar de novo: os arquivos ficam salvos
em cache/assets/ permanentemente (a arte do jogo não muda). Só vale rodar de
novo se você apagar a pasta cache/ ou quando personagens novos forem lançados
no site.

"""

import asyncio
import io
import sys

from pathlib import Path

import aiohttp

# rodado como arquivo, fora do pacote: a raiz do projeto entra no path
# para o `from e7 import ...` achar o pacote
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from e7 import e7_api
from e7 import e7_codex
from e7 import e7_image

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# Segundos de espera entre downloads. O raw.githubusercontent.com limita por IP,
# e ir rápido demais faz ele bloquear tudo por horas — devagar termina antes.
PAUSA_ENTRE_DOWNLOADS = 1.5

# A rotina roda a cada 8 h e é ela que mantém os dois catálogos em dia para o
# painel, que assim quase nunca vai ao S3 com alguém esperando. Precisa esperar
# a lista chegar: uma renovação por trás seria cancelada quando o script acaba.
CATALOGO_NOVO = {"esperar": True, "validade": 6 * 3600}


def _ja_tem(caminho) -> bool:
    """Existe *e* é uma imagem inteira. Só o `exists()` pulava para sempre um
    arquivo cortado por uma queda no meio ou uma página de erro gravada como
    imagem, e o retrato nunca mais era baixado."""
    try:
        return caminho.exists() and e7_image.imagem_valida(caminho.read_bytes())
    except OSError:
        return False


def _salvar_webp(imagem, caminho, quality) -> None:
    """Codifica na memória e grava atômico: quem lê ao mesmo tempo (o painel)
    ou uma queda no meio nunca encontra um .webp pela metade."""
    saida = io.BytesIO()
    imagem.save(saida, "WEBP", quality=quality, method=6)
    e7_image._gravar_bytes(caminho, saida.getvalue())


async def baixar_portraits(session):
    herois = await e7_api.get_hero_catalog(session, **CATALOGO_NOVO)
    print(f"Arte de {len(herois)} heróis...")

    ok = ja_tinha = falhou = 0
    falhas_seguidas = 0

    for i, nome in enumerate(sorted(herois), 1):
        url = await e7_api.get_hero_portrait_url(session, nome)
        if not url:
            falhou += 1
            print(f"  [{i}/{len(herois)}] {nome}: sem URL de arte no catálogo")
            continue

        caminho = e7_image.ASSET_CACHE_DIR / ("portrait_" + url.rsplit("/", 1)[-1])
        if _ja_tem(caminho):
            ja_tinha += 1
            continue

        dados = await e7_image._portrait_bytes(session, url)

        if dados is None:
            falhou += 1
            falhas_seguidas += 1
            # O raw.githubusercontent.com bloqueia por IP quando recebe muitos
            # pedidos. Insistir só prolonga o bloqueio, então paramos cedo e
            # deixamos para continuar depois — o que já baixou fica salvo.
            if falhas_seguidas >= 8:
                print(
                    f"\n  Parando: {falhas_seguidas} falhas seguidas, o GitHub está "
                    "limitando as requisições agora.\n  Rode este script de novo mais "
                    "tarde para continuar de onde parou."
                )
                break
        else:
            ok += 1
            falhas_seguidas = 0
            print(f"  [{i}/{len(herois)}] {nome}: baixado")

        # devagar de propósito, para não disparar o bloqueio de novo
        await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)

    print(f"\nHeróis -> baixados agora: {ok}  |  já em cache: {ja_tinha}  |  falharam: {falhou}\n")
    return falhou


async def baixar_artes_do_catalogo(session):
    """Arte larga do herói (thumbnail `c####_l`) para o cartão do catálogo.

    Duas coisas acontecem aqui além do download:

    1. A margem transparente é aparada. As telas vêm de 154 a 326 px de largura
       e em algumas (Apocalypse Ravi, Assassin Cidd) quase metade é vazio — o
       cartão mostra a arte encostada na direita, então esse vazio empurrava o
       personagem para fora da área visível. Aparado, todo mundo encosta.
    2. Fica salva em WebP, não PNG: mesmo conteúdo, ~76% menor (10,2 MB dos
       386 heróis viraram 2,4 MB) — a aba Personagens carrega essa arte
       inteira de uma vez, então o formato pesa direto na velocidade de quem
       acessa por uma conexão mais lenta.
    3. Fica salva em cache/assets, servida por /assets/icons — assim o painel
       não depende do raw.githubusercontent a cada visita.
    """
    from PIL import Image

    herois = await e7_api.get_hero_catalog(session, **CATALOGO_NOVO)
    print(f"Arte de catálogo de {len(herois)} heróis...")

    ok = ja_tinha = falhou = 0
    falhas_seguidas = 0

    for i, nome in enumerate(sorted(herois), 1):
        info = herois[nome]
        code = info.get("code")
        url = (info.get("assets") or {}).get("thumbnail")
        if not code or not url or "question_circle" in url:
            falhou += 1
            continue

        caminho = e7_image.ASSET_CACHE_DIR / f"arte_{code}.webp"
        if _ja_tem(caminho):
            ja_tinha += 1
            continue

        dados = await e7_image._portrait_bytes(session, url)
        if dados is None:
            falhou += 1
            falhas_seguidas += 1
            if falhas_seguidas >= 8:
                print(
                    f"\n  Parando: {falhas_seguidas} falhas seguidas, o GitHub está "
                    "limitando as requisições agora.\n  Rode este script de novo mais "
                    "tarde para continuar de onde parou."
                )
                break
            await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)
            continue

        try:
            with Image.open(io.BytesIO(dados)) as bruta:
                arte = bruta.convert("RGBA")
                caixa = arte.split()[3].getbbox()
                if caixa:
                    arte = arte.crop(caixa)
                _salvar_webp(arte, caminho, 82)
        except Exception as erro:
            falhou += 1
            print(f"  [{i}/{len(herois)}] {nome}: não deu para aparar ({erro})")
            await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)
            continue

        ok += 1
        falhas_seguidas = 0
        print(f"  [{i}/{len(herois)}] {nome}: baixado e aparado")
        await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)

    print(f"\nArte de catálogo -> baixados agora: {ok}  |  já em cache: {ja_tinha}  |  falharam: {falhou}\n")
    return falhou


async def baixar_rostos_do_catalogo(session):
    """Ícone pequeno do herói (assets.icon, `c####_s`) para o cartão do
    catálogo — a mesma arte que aparece no retrato redondo da lista.

    Sem isso, toda carga da aba Personagens batia direto no
    raw.githubusercontent.com para os 386 ícones: uma dependência de rede a
    mais (DNS/TLS pra outro host) bem no momento em que a lista aparece
    inteira na tela, e o próprio fribbels já bloqueia por IP quando recebe
    muitos pedidos seguidos (mesmo limite que afeta `baixar_portraits`).
    Guardado em WebP, no mesmo host que já serve o resto da página.
    """
    from PIL import Image

    herois = await e7_api.get_hero_catalog(session, **CATALOGO_NOVO)
    print(f"Ícones de rosto de {len(herois)} heróis...")

    ok = ja_tinha = falhou = 0
    falhas_seguidas = 0

    for i, nome in enumerate(sorted(herois), 1):
        info = herois[nome]
        code = info.get("code")
        url = (info.get("assets") or {}).get("icon")
        if not code or not url or "question_circle" in url:
            falhou += 1
            continue

        caminho = e7_image.ASSET_CACHE_DIR / f"rosto_{code}.webp"
        if _ja_tem(caminho):
            ja_tinha += 1
            continue

        dados = await e7_image._portrait_bytes(session, url)
        if dados is None:
            falhou += 1
            falhas_seguidas += 1
            if falhas_seguidas >= 8:
                print(
                    f"\n  Parando: {falhas_seguidas} falhas seguidas, o GitHub está "
                    "limitando as requisições agora.\n  Rode este script de novo mais "
                    "tarde para continuar de onde parou."
                )
                break
            await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)
            continue

        try:
            with Image.open(io.BytesIO(dados)) as bruta:
                _salvar_webp(bruta.convert("RGBA"), caminho, 85)
        except Exception as erro:
            falhou += 1
            print(f"  [{i}/{len(herois)}] {nome}: não deu para converter ({erro})")
            await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)
            continue

        ok += 1
        falhas_seguidas = 0
        print(f"  [{i}/{len(herois)}] {nome}: baixado")
        await asyncio.sleep(PAUSA_ENTRE_DOWNLOADS)

    print(f"\nÍcones de rosto -> baixados agora: {ok}  |  já em cache: {ja_tinha}  |  falharam: {falhou}\n")
    return falhou


async def baixar_artefatos(session):
    artefatos = await e7_api.get_artifact_catalog(session, **CATALOGO_NOVO)
    codigos = [info["code"] for _, info in sorted(artefatos.items())]
    # Artefato anunciado entra no nome oficial (e na Linha do Tempo) dias antes
    # de o fribbels o catalogar: o Covert Service (efh30) ficou sem ícone no
    # banner da Cecília por isso. Os que só o compêndio conhece vão junto;
    # o espelho do analyzer costuma tê-los antes do lançamento.
    conhecidos = set(codigos)
    codigos += sorted(c for c in e7_codex.nomes_en_artefatos() if c not in conhecidos)
    print(f"Ícones de {len(codigos)} artefatos ({len(codigos) - len(conhecidos)} fora do catálogo do fribbels)...")

    ok = ja_tinha = falhou = 0
    for code in codigos:
        url = e7_api.ARTIFACT_ICON_TEMPLATE.format(code=code)
        filename = f"artifact_{code}_ico.png"
        caminho = e7_image.ASSET_CACHE_DIR / filename
        ja_estava = caminho.exists()

        # artefato lançado há pouco responde 403 na Smilegate; o espelho do
        # analyzer tem os mesmos (é o que o card do bot já usa em produção).
        reserva = e7_image.ARTIFACT_ICON_MIRROR.format(code=code)
        imagem = await e7_image._cached_image(session, url, filename, reserva=reserva)

        if imagem is None:
            falhou += 1
        elif ja_estava:
            ja_tinha += 1
        else:
            ok += 1

    print(f"Artefatos -> baixados agora: {ok}  |  já em cache: {ja_tinha}  |  falharam: {falhou}\n")
    return falhou


async def baixar_icones_fixos(session):
    print("Ícones de stats e sets...")
    for key in e7_image.STAT_ICON_FILES:
        await e7_image._get_stat_icon(session, key)
    for set_name in e7_image.SET_ICON_FILES:
        await e7_image._get_set_icon(session, set_name)
    # Slot e subatributo: usados pela ficha de personagem da aba de
    # builds. Sao ~20 arquivos de poucos KB, baixados uma vez e para sempre.
    fixos = list(e7_image.SLOT_ICON_FILES.values()) + list(e7_image.SUBSTAT_ICON_FILES.values())
    for arquivo in dict.fromkeys(fixos):
        await e7_image._cached_image(session, e7_image.ASSET_BASE + arquivo, arquivo)
    print("Ícones de stats e sets: prontos.\n")


async def main():
    async with aiohttp.ClientSession() as session:
        await baixar_icones_fixos(session)
        falhas_artefatos = await baixar_artefatos(session)
        falhas_herois = await baixar_portraits(session)
        falhas_artes = await baixar_artes_do_catalogo(session)
        falhas_rostos = await baixar_rostos_do_catalogo(session)

    total_falhas = falhas_artefatos + falhas_herois + falhas_artes + falhas_rostos
    if total_falhas:
        print(
            f"⚠️  {total_falhas} itens falharam (provavelmente limite de requisições "
            "do GitHub/fribbels). Rode este script de novo daqui a pouco para "
            "completar o que faltou — o que já baixou não será refeito."
        )
    else:
        print("✅ Cache completo: todos os heróis e artefatos já estão salvos localmente.")


def gerar_icones_leves():
    """Escreve a versão leve de cada ícone de artefato, a partir do PNG em disco.

    Não baixa nada: o PNG original já passou por aqui. São 265 ícones somando
    28 MB, com casos de 459 KB para uma imagem que a ficha desenha com 48 px.
    Em 256 px de WebP eles caem para cerca de um décimo, e a ficha de um herói
    deixa de carregar 336 KB de ícone.
    """
    from PIL import Image

    pasta = e7_image.ASSET_CACHE_DIR
    feitos = pulados = 0
    for png in sorted(pasta.glob("artifact_*_ico.png")):
        destino = png.with_suffix(".webp")
        if destino.is_file():
            pulados += 1
            continue
        try:
            with Image.open(png) as im:
                copia = im.convert("RGBA")
            copia.thumbnail((256, 256), Image.Resampling.LANCZOS)
            temporario = destino.with_suffix(".tmp")
            copia.save(temporario, "WEBP", quality=88, method=6)
            temporario.replace(destino)
            feitos += 1
        except (OSError, ValueError):
            print(f"  sem versao leve: {png.name}", flush=True)
    print(f"Ícones leves de artefato: {feitos} novos, {pulados} já existiam")

    # Ícones fixos de set, atributo e equipamento: PNG quase sem compressão
    # (stat*_dt.png: 30 KB para 19 px na tela). WebP sem perda, mesmo tamanho,
    # pixels idênticos — cai para uma fração sem mudar o desenho.
    feitos = pulados = 0
    for png in sorted(p for p in pasta.glob("*.png")
                      if p.name.startswith(("set", "stat", "gear")) and not p.name.startswith("settings")):
        destino = png.with_suffix(".webp")
        if destino.is_file():
            pulados += 1
            continue
        try:
            with Image.open(png) as im:
                copia = im.convert("RGBA")
            temporario = destino.with_suffix(".tmp")
            copia.save(temporario, "WEBP", lossless=True, quality=100, method=6, exact=True)
            temporario.replace(destino)
            feitos += 1
        except (OSError, ValueError):
            print(f"  sem versao leve: {png.name}", flush=True)
    print(f"Ícones leves de set/atributo/equipamento: {feitos} novos, {pulados} já existiam")

    # Cartas de artefato: 378 px para uma grade que as desenha com ~180 px. A
    # irmã de 190 px atende a tela comum; a grande fica para densidade dupla.
    feitos = pulados = 0
    for carta in sorted(pasta.glob("arti_*.webp")):
        if carta.stem.endswith("_1x") or carta.stem == "arti_moldura":
            continue
        destino = carta.with_name(carta.stem + "_1x.webp")
        if destino.is_file():
            pulados += 1
            continue
        try:
            with Image.open(carta) as im:
                copia = im.convert("RGBA")
            if copia.width <= 190:
                continue
            copia.thumbnail((190, 190 * 4), Image.Resampling.LANCZOS)
            temporario = destino.with_suffix(".tmp")
            copia.save(temporario, "WEBP", quality=85, method=6)
            temporario.replace(destino)
            feitos += 1
        except (OSError, ValueError):
            print(f"  sem versao 1x: {carta.name}", flush=True)
    print(f"Cartas de artefato em 1x: {feitos} novas, {pulados} já existiam")


def aparar_artes_do_catalogo():
    """Corta a margem transparente de toda `arte_*.webp` que ainda tenha uma.

    O `baixar_artes_do_catalogo` já apara o que baixa, mas a arte de herói
    anunciado chega antes pelo `e7_codex._retratos_do_e7codex`, que grava sem
    aparar. A Cecília Coelhinha Maid veio com 34 px vazios à esquerda; como o
    cartão espelha a arte, o vazio ia para a direita e empurrava o rosto para
    o lado do texto. Rodar sobre o disco pega qualquer fonte, e o que já está
    aparado sai sem regravar."""
    from PIL import Image

    aparadas = 0
    for caminho in sorted(e7_image.ASSET_CACHE_DIR.glob("arte_*.webp")):
        try:
            with Image.open(caminho) as bruta:
                arte = bruta.convert("RGBA")
            caixa = arte.split()[3].getbbox()
            if not caixa or caixa == (0, 0, arte.width, arte.height):
                continue
            _salvar_webp(arte.crop(caixa), caminho, 82)
            aparadas += 1
            print(f"  {caminho.name}: margem aparada ({arte.width} -> {caixa[2] - caixa[0]} px)")
        except (OSError, ValueError):
            print(f"  não deu para aparar: {caminho.name}", flush=True)
    print(f"Arte de catálogo aparada: {aparadas}")


def centralizar_rostos():
    """Rosto redondo com o círculo inteiro e no meio (ver
    `e7_image.rosto_centrado`). Vale para o que veio do herodata e do e7codex;
    o que já está certo sai sem regravar."""
    from PIL import Image

    acertados = 0
    for caminho in sorted(e7_image.ASSET_CACHE_DIR.glob("rosto_*.webp")):
        try:
            with Image.open(caminho) as bruto:
                novo = e7_image.rosto_centrado(bruto)
            if novo is None:
                continue
            _salvar_webp(novo, caminho, 85)
            acertados += 1
        except (OSError, ValueError):
            print(f"  não deu para centralizar: {caminho.name}", flush=True)
    print(f"Rostos centralizados: {acertados}")


if __name__ == "__main__":
    asyncio.run(main())
    aparar_artes_do_catalogo()
    centralizar_rostos()
    # artefato novo chega como PNG da Smilegate; sem isto ele ficava pesado até
    # alguém rodar o check_artifact_icon (efw42/efa34: 600 KB na Linha do Tempo)
    gerar_icones_leves()
