"""
Compõe uma imagem única (portrait do herói + stats médias + sets mais usados +
artefatos mais usados) a partir dos dados agregados em e7_api.py — no estilo
de um print da página do herói no fribbels, sem depender de screenshot manual.
"""

import asyncio
import io
import os
import re
import secrets
import time
from collections import OrderedDict
from pathlib import Path

import aiohttp
from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps

from e7 import e7_api
from e7 import e7_atomico
from e7.e7_localization import sets_pt

ASSET_CACHE_DIR = Path(__file__).resolve().parent.parent / "cache" / "assets"
ASSET_CACHE_DIR.mkdir(parents=True, exist_ok=True)

FONT_DIR = Path("C:/Windows/Fonts")
FONT_BOLD = FONT_DIR / "segoeuib.ttf"
FONT_REGULAR = FONT_DIR / "segoeui.ttf"

ASSET_BASE = "https://fribbels.github.io/e7/assets/"

# Espelhos para o que as fontes principais não têm: o fribbels não publica o
# ícone dos sets novos (Opener, Chase) e a Smilegate responde 403 nos artefatos
# recém-lançados. O E7 Analyzer hospeda os dois conjuntos, indexados pela mesma
# chave/código que já usamos aqui.
SET_ICON_MIRROR = "https://e7-analyzer-slendymang.vercel.app/assets/gear_sets/{code}.png"
ARTIFACT_ICON_MIRROR = "https://e7-analyzer-slendymang.vercel.app/assets/artifacts/{code}.png"

STAT_ICON_FILES = {
    "atk": "statatkdark.png",
    "def": "statdefdark.png",
    "hp": "stathpdark.png",
    "spd": "statspddark.png",
    "crit_rate": "statcrdark.png",
    "crit_dmg": "statcddark.png",
    "eff": "stateffdark.png",
    "res": "statresdark.png",
}

# Ícones de equipamento da aba de builds, na mesma fonte dos ícones de set.
# Chaveados pelo que o snapshot guarda (slot e tipo de atributo), para a página
# não precisar saber o nome do arquivo.
SLOT_ICON_FILES = {
    "Weapon": "gearweapon.png",
    "Helm": "gearhelmet.png",
    "Armor": "geararmor.png",
    "Necklace": "gearnecklace.png",
    "Ring": "gearring.png",
    "Boot": "gearboots.png",
}

# O sufixo `_dt` é a versão clara, feita para fundo escuro — a `dark` do mapa
# acima é o contrário, e some no painel.
SUBSTAT_ICON_FILES = {
    "att": "statatk_dt.png",
    "att_rate": "statatkpercent_dt.png",
    "def": "statdef_dt.png",
    "def_rate": "statdefpercent_dt.png",
    "max_hp": "stathp_dt.png",
    "max_hp_rate": "stathppercent_dt.png",
    "speed": "statspd_dt.png",
    "cri": "statcr_dt.png",
    "cri_dmg": "statcd_dt.png",
    "acc": "stateff_dt.png",
    "res": "statres_dt.png",
}

SET_ICON_FILES = {
    "Health Set": "sethealth.png",
    "Defense Set": "setdefense.png",
    "Attack Set": "setattack.png",
    "Speed Set": "setspeed.png",
    "Critical Set": "setcritical.png",
    "Hit Set": "sethit.png",
    "Destruction Set": "setdestruction.png",
    "Lifesteal Set": "setlifesteal.png",
    "Counter Set": "setcounter.png",
    "Resist Set": "setresist.png",
    "Unity Set": "setunity.png",
    "Rage Set": "setrage.png",
    "Immunity Set": "setimmunity.png",
    "Revenge Set": "setrevenge.png",
    "Injury Set": "setinjury.png",
    "Penetration Set": "setpenetration.png",
    "Protection Set": "setprotection.png",
    "Torrent Set": "settorrent.png",
    "Reversal Set": "setrevenant.png",
    "Riposte Set": "setriposte.png",
}

BG_COLOR = (32, 34, 37, 255)
TEXT_COLOR = (235, 235, 235, 255)
DIM_TEXT_COLOR = (165, 168, 172, 255)
SET_PCT_COLOR = (120, 200, 255, 255)
ART_PCT_COLOR = (255, 200, 120, 255)

# Layout no estilo da página do herói no fribbels: arte à esquerda ocupando até
# as colunas, com artefato/set principais sobrepostos nela, e três colunas
# (stats | sets | artefatos) alinhadas em linhas.
N_ROWS = 9
ROW_H = 32
MARGIN_TOP = 24
FOOTER_H = 38

ART_X, ART_W = 0, 410

# Ícones em destaque, desenhados por cima da arte do personagem.
FEATURED_CX = 348
FEATURED_ART_Y, FEATURED_ART_SIZE = 44, 72
FEATURED_SET_Y, FEATURED_SET_SIZE = 136, 30

STAT_ICON_X = 440
STAT_TEXT_X = 472
SET_PCT_RIGHT = 704
SET_ICONS_X = 716
ART_PCT_RIGHT = 852
ART_NAME_X = 864
ART_NAME_MAX_W = 215

W = ART_NAME_X + ART_NAME_MAX_W + 16
H = MARGIN_TOP + N_ROWS * ROW_H + FOOTER_H

# As artes dos heróis são grandes, e há 386 delas: essas entram numa LRU.
PORTRAIT_CACHE_MAX = 48

# Os ícones ficam decodificados no tamanho ORIGINAL (é dele que sai o
# redimensionamento do card, então reduzir na carga mudaria os pixels). A
# maioria é pequena, mas parte dos de artefato é 512×512 e alguns 1024×1024
# (4 MB cada, decodificado): os ~320 do cache somam ~150 MB, e o aquecimento
# carrega todos. Por isso o teto é em bytes decodificados, não em quantidade:
# os pequenos cabem todos, os grandes revezam. O que sai daqui volta do disco
# quando for pedido de novo; a cópia já redimensionada (pequena) continua no
# `_resized_cache`.
IMAGE_CACHE_MAX_BYTES = 32 * 1024 * 1024

_font_cache = {}
_image_cache = OrderedDict()   # cache_key -> ícone decodificado (LRU por bytes)
_resized_cache = {}   # (cache_key, tamanho) -> ícone já redimensionado
_portrait_cache = OrderedDict()  # (url, tamanho) -> arte já recortada


def _bytes_decodificados(imagem) -> int:
    return imagem.width * imagem.height * len(imagem.getbands())


def _guardar_icone(cache_key: str, imagem) -> None:
    """Põe o ícone no cache e tira os menos usados até caber no teto. O que
    acabou de entrar fica sempre, mesmo se sozinho passar do teto."""
    _image_cache[cache_key] = imagem
    _image_cache.move_to_end(cache_key)
    total = sum(_bytes_decodificados(i) for i in list(_image_cache.values()))
    while total > IMAGE_CACHE_MAX_BYTES and len(_image_cache) > 1:
        _, fora = _image_cache.popitem(last=False)
        total -= _bytes_decodificados(fora)


def _font(bold: bool, size: int) -> ImageFont.FreeTypeFont:
    key = (bold, size)
    if key not in _font_cache:
        _font_cache[key] = ImageFont.truetype(str(FONT_BOLD if bold else FONT_REGULAR), size)
    return _font_cache[key]


# Os ícones vêm do fribbels.github.io e as artes dos heróis do raw.githubusercontent.com —
# ambos limitam requisições por IP. Sem isso, um pico de uso (ou um cache
# recém-limpo, com os 386 heróis ainda por baixar) esgota o limite e as fotos
# somem silenciosamente. Um pedido por vez, com nova tentativa, resolve.
_download_sem = asyncio.Semaphore(3)


async def _fetch_bytes(session: aiohttp.ClientSession, url: str, tentativas: int = 3) -> bytes:
    async with _download_sem:
        for tentativa in range(tentativas):
            try:
                async with session.get(url, timeout=aiohttp.ClientTimeout(total=10)) as resp:
                    resp.raise_for_status()
                    return await resp.read()
            except (aiohttp.ClientError, asyncio.TimeoutError) as e:
                # 403/404 não melhora tentando de novo: só atrasaria o card em
                # ~2s antes de cair no espelho, que é quem tem esse arquivo.
                definitivo = (isinstance(e, aiohttp.ClientResponseError)
                              and 400 <= e.status < 500)
                if definitivo or tentativa == tentativas - 1:
                    raise
                await asyncio.sleep(0.6 * (2 ** tentativa))


async def _baixar_com_reserva(session, url: str, reserva: "str | None", cache_key: str) -> bytes:
    """Baixa da fonte principal e, se ela não tiver o arquivo, tenta o espelho
    antes de desistir — é o que salva os sets e artefatos recém-lançados."""
    try:
        return await _fetch_bytes(session, url)
    except (aiohttp.ClientError, asyncio.TimeoutError):
        if not reserva:
            raise
        print(f"ℹ️  {cache_key} não veio da fonte principal; tentando o espelho")
        return await _fetch_bytes(session, reserva)


def imagem_valida(data) -> bool:
    """True se os bytes são uma imagem que o PIL reconhece e não está cortada.

    Gravar antes de validar deixava para sempre no disco uma resposta 200 que
    não era imagem (página de erro, limite do GitHub) ou um download cortado: o
    `exists()` pulava o download dali em diante. `verify()` checa a estrutura
    (e o CRC dos blocos do PNG) sem decodificar a arte inteira."""
    if not data:
        return False
    try:
        with Image.open(io.BytesIO(data)) as im:
            im.verify()
        return True
    except Exception:
        return False


def _decodificar(data) -> "Image.Image | None":
    """Bytes -> imagem RGBA carregada por inteiro, ou None se não for imagem
    (ou estiver truncada: o `convert` força a decodificação completa)."""
    if not data:
        return None
    try:
        return Image.open(io.BytesIO(data)).convert("RGBA")
    except Exception:
        return None


def _gravar_bytes(path: Path, data: bytes) -> None:
    """Grava atômico (tmp único + replace com re-tentativa): quem lê o arquivo
    ao mesmo tempo, ou uma queda no meio, nunca vê um arquivo pela metade."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{secrets.token_hex(4)}.tmp")
    try:
        with open(tmp, "wb") as f:
            f.write(data)
        e7_atomico.substituir(tmp, path)
    except BaseException:
        try:
            tmp.unlink()
        except OSError:
            pass
        raise


_NOME_DE_CACHE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]{0,120}")


async def _cached_image(session: aiohttp.ClientSession, url: str, cache_key: str,
                        reserva: str = None) -> "Image.Image | None":
    """Ícones nunca mudam, então além do cache em disco guardamos a imagem já
    decodificada em memória — sem isso cada card relia e redecodificava ~35
    arquivos PNG."""
    imagem = _image_cache.get(cache_key)
    if imagem is not None:
        try:
            _image_cache.move_to_end(cache_key)      # usado agora: último a sair
        except KeyError:
            pass                                     # saiu do cache neste instante
        return imagem
    # O nome sai de dado de fora (fim de URL, código de catálogo). Com barra,
    # contrabarra ou `..` ele escapava de cache/assets no Windows.
    if not _NOME_DE_CACHE.fullmatch(cache_key):
        print(f"⚠️  nome de ícone recusado: {cache_key[:80]!r}")
        return None

    path = ASSET_CACHE_DIR / cache_key
    try:
        imagem = None
        if path.exists():
            # arquivo corrompido (resposta 200 que não era imagem, queda no meio
            # de uma gravação antiga) conta como ausente: baixa de novo
            imagem = _decodificar(path.read_bytes())
            if imagem is None:
                print(f"ℹ️  {cache_key} em cache está inválido; baixando de novo")
        if imagem is None:
            data = await _baixar_com_reserva(session, url, reserva, cache_key)
            imagem = _decodificar(data)
            if imagem is None:
                raise OSError("a resposta não é uma imagem válida")
            # só grava o que decodificou, e de forma atômica
            _gravar_bytes(path, data)
            if _ASSET_CACHE_SET is not None:
                _ASSET_CACHE_SET.add(cache_key)
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
        print(f"⚠️  não consegui baixar o ícone {cache_key} ({type(e).__name__}: {e})")
        return None

    imagem.cache_key = cache_key  # usado para reaproveitar o redimensionamento
    _guardar_icone(cache_key, imagem)
    return imagem


async def _portrait_bytes(session: aiohttp.ClientSession, url: str) -> "bytes | None":
    """Bytes da arte do herói, em cache no disco — sem isso cada card fazia um
    download. Só os bytes ficam guardados; a imagem decodificada é grande e
    entra no _portrait_cache já no tamanho final."""
    path = ASSET_CACHE_DIR / ("portrait_" + url.rsplit("/", 1)[-1])
    try:
        if path.exists():
            data = path.read_bytes()
            if imagem_valida(data):
                return data
            # arquivo ruim no disco conta como ausente: baixa de novo
            print(f"ℹ️  {path.name} em cache está inválido; baixando de novo")
        data = await _fetch_bytes(session, url)
        if not imagem_valida(data):
            raise OSError("a resposta não é uma imagem válida")
        _gravar_bytes(path, data)
        return data
    except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
        print(f"⚠️  não consegui baixar a arte de {url.rsplit('/', 1)[-1]} ({type(e).__name__}: {e})")
        return None


async def get_portrait_ajustado(session: aiohttp.ClientSession, url: str, tamanho: tuple):
    """Arte já recortada no tamanho do card. Guarda apenas o resultado final e
    mantém no máximo PORTRAIT_CACHE_MAX heróis para o uso de memória não subir
    junto com o número de personagens consultados."""
    if not url:
        return None

    chave = (url, tamanho)
    pronta = _portrait_cache.get(chave)
    if pronta is not None:
        _portrait_cache.move_to_end(chave)
        return pronta

    data = await _portrait_bytes(session, url)
    if data is None:
        return None
    try:
        art = Image.open(io.BytesIO(data)).convert("RGBA")
    except OSError:
        return None

    # Preenche a faixa inteira (como o banner do site), ancorando no alto para
    # que o rosto do personagem nunca seja cortado.
    pronta = ImageOps.fit(art, tamanho, method=Image.LANCZOS, centering=(0.4, 0.05))
    art.close()

    _portrait_cache[chave] = pronta
    while len(_portrait_cache) > PORTRAIT_CACHE_MAX:
        _portrait_cache.popitem(last=False)
    return pronta


async def _get_stat_icon(session, key: str):
    filename = STAT_ICON_FILES[key]
    return await _cached_image(session, ASSET_BASE + filename, filename)


async def _get_set_icon(session, set_name: str):
    espelho = SET_ICON_MIRROR.format(code=e7_api.codigo_do_set(set_name))
    filename = SET_ICON_FILES.get(set_name)
    if not filename:
        # set que o fribbels ainda não publicou: o espelho vira a fonte única
        return await _cached_image(session, espelho, f"set_{e7_api.codigo_do_set(set_name)}.png")
    return await _cached_image(session, ASSET_BASE + filename, filename, reserva=espelho)


async def _get_artifact_icon(session, icon_url: str):
    filename = icon_url.rsplit("/", 1)[-1]
    codigo = filename.split("_")[0]          # "efk25_ico.png" -> "efk25"
    return await _cached_image(session, icon_url, f"artifact_{filename}",
                               reserva=ARTIFACT_ICON_MIRROR.format(code=codigo))


def _paste_icon(canvas: Image.Image, icon, xy, size):
    if icon is None:
        return
    # cada ícone sempre entra no mesmo tamanho, então o redimensionado é reusável
    chave = getattr(icon, "cache_key", None)
    if chave is not None:
        pronta = _resized_cache.get((chave, size))
        if pronta is None:
            pronta = icon.resize((size, size), Image.LANCZOS)
            _resized_cache[(chave, size)] = pronta
        icon = pronta
    else:
        icon = icon.resize((size, size), Image.LANCZOS)
    canvas.paste(icon, xy, icon)


def _truncate(draw: ImageDraw.ImageDraw, text: str, font, max_w: int) -> str:
    if draw.textlength(text, font=font) <= max_w:
        return text
    while text and draw.textlength(text + "…", font=font) > max_w:
        text = text[:-1]
    return text + "…"


async def render_build_card(
    session: aiohttp.ClientSession,
    portrait_url: str,
    summary: dict,
) -> io.BytesIO:
    set_combos = summary["set_combos"][:N_ROWS]
    artifacts = summary["artifacts"][:N_ROWS]

    canvas = Image.new("RGBA", (W, H), BG_COLOR)
    draw = ImageDraw.Draw(canvas)

    # ---- arte do herói (banner "_su"), ocupando toda a faixa esquerda ----
    art = await get_portrait_ajustado(session, portrait_url, (ART_W, H))
    if art is not None:
        canvas.paste(art, (ART_X, 0), art)

    # ---- destaque: ícones grandes por cima da arte ----
    # Por padrão é o item mais usado (topo de cada lista), mas o painel pode
    # escolher outro sem mexer na ordem das listas da direita.
    destaque_art = summary.get("featured_artifact") or (artifacts[0] if artifacts else None)
    destaque_set = summary.get("featured_set") or (set_combos[0] if set_combos else None)

    if destaque_art and destaque_art.get("icon"):
        icon = await _get_artifact_icon(session, destaque_art["icon"])
        _paste_icon(
            canvas,
            icon,
            (FEATURED_CX - FEATURED_ART_SIZE // 2, FEATURED_ART_Y),
            FEATURED_ART_SIZE,
        )
    if destaque_set and destaque_set.get("set_names"):
        names = destaque_set["set_names"]
        step = FEATURED_SET_SIZE + 6
        sx = FEATURED_CX - (len(names) * step - 6) // 2
        for set_name in names:
            icon = await _get_set_icon(session, set_name)
            _paste_icon(canvas, icon, (sx, FEATURED_SET_Y), FEATURED_SET_SIZE)
            sx += step

    # ---- linhas: stats | sets | artefatos ----
    stat_rows = [
        ("atk", str(summary["avg_atk"])),
        ("def", str(summary["avg_def"])),
        ("hp", str(summary["avg_hp"])),
        ("spd", str(summary["avg_spd"])),
        ("crit_rate", f"{summary['avg_crit_rate']}%"),
        ("crit_dmg", f"{summary['avg_crit_dmg']}%"),
        ("eff", f"{summary['avg_eff']}%"),
        ("res", f"{summary['avg_res']}%"),
    ]

    font_value = _font(True, 17)
    font_pct = _font(True, 16)
    font_name = _font(False, 16)

    icon_size = 22
    for i in range(N_ROWS):
        # Tudo é ancorado na linha média da linha ("lm"/"rm" para texto, e os
        # ícones centrados nela), garantindo que as colunas fiquem alinhadas
        # mesmo com fontes de tamanhos diferentes.
        mid = MARGIN_TOP + i * ROW_H + ROW_H // 2
        icon_y = mid - icon_size // 2

        # coluna 1: stat médio
        if i < len(stat_rows):
            key, value = stat_rows[i]
            icon = await _get_stat_icon(session, key)
            _paste_icon(canvas, icon, (STAT_ICON_X, icon_y), icon_size)
            draw.text((STAT_TEXT_X, mid), value, font=font_value, fill=TEXT_COLOR, anchor="lm")

        # coluna 2: % do combo de set + ícones do set
        if i < len(set_combos):
            combo = set_combos[i]
            draw.text(
                (SET_PCT_RIGHT, mid),
                f"{combo['pct']}%",
                font=font_pct,
                fill=SET_PCT_COLOR,
                anchor="rm",
            )
            ix = SET_ICONS_X
            for set_name in combo["set_names"]:
                icon = await _get_set_icon(session, set_name)
                _paste_icon(canvas, icon, (ix, icon_y), icon_size)
                ix += icon_size + 4

        # coluna 3: % do artefato + nome
        if i < len(artifacts):
            art = artifacts[i]
            draw.text(
                (ART_PCT_RIGHT, mid),
                f"{art['pct']}%",
                font=font_pct,
                fill=ART_PCT_COLOR,
                anchor="rm",
            )
            name = _truncate(draw, art["name"], font_name, ART_NAME_MAX_W)
            draw.text((ART_NAME_X, mid), name, font=font_name, fill=TEXT_COLOR, anchor="lm")

    footer_text = f"Baseado em {summary['sample_size']} builds • fribbels.github.io/e7/hero-library.html"
    draw.text((STAT_ICON_X, H - 26), footer_text, font=_font(False, 13), fill=DIM_TEXT_COLOR)

    buf = io.BytesIO()
    canvas.convert("RGB").save(buf, format="PNG")
    buf.seek(0)
    return buf


# ---------------------------------------------------------------------------
# URLs de ícone pro card interativo da página pública (admin.py serve
# cache/assets em /assets/icons/<arquivo>). Mesma convenção de nome de arquivo
# usada acima pra desenhar o card do bot — só que aqui é sync e não baixa nada:
# se já tiver em cache/assets (o bot roda há tempo e warm_cache.py cobre o
# resto), devolve o link local; senão cai pro link remoto de sempre.
# ---------------------------------------------------------------------------

_ASSET_CACHE_SET = None
_ASSET_CACHE_SET_TS = 0.0
# mtime dos rostos (rosto_*.webp), lido junto com a listagem: vira o ?v= do
# link, porque /assets/icons fica 30 dias no navegador e o rosto pode ser
# regravado (ver `rosto_centrado`)
_ASSET_VERSOES: dict = {}


def _get_asset_cache_set() -> set:
    global _ASSET_CACHE_SET, _ASSET_CACHE_SET_TS, _ASSET_VERSOES
    agora = time.time()
    if _ASSET_CACHE_SET is None or agora - _ASSET_CACHE_SET_TS > 60.0:
        nomes, versoes = set(), {}
        try:
            with os.scandir(ASSET_CACHE_DIR) as itens:
                for item in itens:
                    nomes.add(item.name)
                    if item.name.startswith("rosto_"):
                        try:
                            versoes[item.name] = int(item.stat().st_mtime)
                        except OSError:
                            pass
        except OSError:
            pass
        _ASSET_CACHE_SET, _ASSET_VERSOES = nomes, versoes
        _ASSET_CACHE_SET_TS = agora
    return _ASSET_CACHE_SET


def rosto_centrado(rosto: "Image.Image", folga: int = 2) -> "Image.Image | None":
    """O rosto redondo do herói com o círculo inteiro e no meio do quadrado.

    O `face_<código>_s` do jogo vem, em quase 90 heróis, com o círculo
    deslocado para um lado e cortado na borda do outro (a Sigret nova, c7072,
    tem 16 px vazios). No cartão da lista o vazio deixa aparecer o fundo
    escuro, que parece uma borda preta. Aqui o quadrado do meio do que é
    visível vira o ícone inteiro, recortado em círculo: para um círculo só
    deslocado, ele sai inteiro com um zoom pequeno (16 px de sobra = 1,17x).

    Devolve None quando o ícone já ocupa o quadrado (até `folga` px de sobra)
    e também quando o resultado não sairia inteiro: desenho com partes
    vazadas na borda fica como veio, em vez de ganhar zoom a cada rodada."""
    largura, altura = rosto.size
    if largura != altura:
        return None
    rosto = rosto.convert("RGBA")

    def sobra(imagem):
        caixa = imagem.getchannel("A").getbbox()
        if not caixa:
            return None, None
        return caixa, max(caixa[0], caixa[1], largura - caixa[2], altura - caixa[3])

    caixa, vazio = sobra(rosto)
    if caixa is None or vazio <= folga:
        return None
    esq, cima, dir_, baixo = caixa
    w, h = dir_ - esq, baixo - cima
    lado = min(w, h)
    x0, y0 = esq + (w - lado) // 2, cima + (h - lado) // 2
    novo = rosto.crop((x0, y0, x0 + lado, y0 + lado)).resize((largura, altura), Image.LANCZOS)
    # círculo de borda suave: desenhado 4x maior e reduzido
    mascara = Image.new("L", (largura * 4, altura * 4), 0)
    ImageDraw.Draw(mascara).ellipse((0, 0, largura * 4 - 1, altura * 4 - 1), fill=255)
    mascara = mascara.resize((largura, altura), Image.LANCZOS)
    novo.putalpha(ImageChops.multiply(novo.getchannel("A"), mascara))
    if sobra(novo)[1] > folga:
        return None
    return novo


def local_icon_url(filename: str) -> "str | None":
    """Link do ícone em cache para a página. Um .png com a versão leve .webp
    ao lado (gerada por `warm_cache.gerar_icones_leves`) sai pela leve: os
    ícones de set/atributo da Smilegate vêm em PNG quase sem compressão (30 KB
    para 19 px na tela), e os de artefato chegam a 717 px. O Pillow, que monta
    imagens no servidor, lê o PNG direto do disco e não passa por aqui."""
    cache = _get_asset_cache_set()
    if filename.endswith(".png"):
        leve = filename[:-4] + ".webp"
        if leve in cache:
            return f"/assets/icons/{leve}"
    if filename in cache:
        versao = _ASSET_VERSOES.get(filename)
        return f"/assets/icons/{filename}" + (f"?v={versao}" if versao else "")
    return imagem_do_jogo_url(filename)


# Imagens de herói ou artefato recém-anunciado (rosto, arte, retrato,
# habilidades, ícone), com o mesmo nome do cache; o cache passa na frente assim que o espelho
# baixar a dele. A pasta mora só no servidor (fora do git desde 10/12/2026,
# veja docs/timeline-oficial.md); sem ela, aqui só não há imagem.
PASTA_IMAGENS_DO_JOGO = Path(__file__).resolve().parent.parent / "static" / "jogo"
_IMAGENS_DO_JOGO = {"nomes": None, "quando": 0.0}


def imagem_do_jogo_url(filename: str) -> "str | None":
    agora = time.time()
    if _IMAGENS_DO_JOGO["nomes"] is None or agora - _IMAGENS_DO_JOGO["quando"] > 60.0:
        try:
            _IMAGENS_DO_JOGO["nomes"] = set(os.listdir(PASTA_IMAGENS_DO_JOGO))
        except OSError:
            _IMAGENS_DO_JOGO["nomes"] = set()
        _IMAGENS_DO_JOGO["quando"] = agora
    nomes = _IMAGENS_DO_JOGO["nomes"]
    for nome in ((filename[:-4] + ".webp", filename) if filename.endswith(".png") else (filename,)):
        if nome in nomes:
            return f"/static/jogo/{nome}"
    return None


def versao_1x_url(url: "str | None") -> str:
    """Irmã `_1x` (para tela de densidade comum) de uma arte local .webp, se já
    gerada por `warm_cache.gerar_icones_leves`; "" se não houver."""
    if url and url.startswith("/static/artefatos/") and url.endswith(".webp") and not url.endswith("_1x.webp"):
        # carta de static/artefatos, só no servidor (e7_codex.carta_versionada):
        # a irmã 1x mora ao lado, na mesma pasta
        irma = Path(__file__).resolve().parents[1] / url.lstrip("/")
        irma = irma.with_name(irma.stem + "_1x.webp")
        return url[:-len(".webp")] + "_1x.webp" if irma.is_file() else ""
    if not url or not url.startswith("/assets/icons/") or not url.endswith(".webp"):
        return ""
    nome = url.rsplit("/", 1)[-1]
    if nome.endswith("_1x.webp"):
        return ""
    return local_icon_url(nome[:-len(".webp")] + "_1x.webp") or ""


def set_icon_urls(set_name: str) -> tuple:
    """(url principal, url espelho) do ícone de um set."""
    codigo = e7_api.codigo_do_set(set_name)
    espelho = SET_ICON_MIRROR.format(code=codigo)
    filename = SET_ICON_FILES.get(set_name)
    if not filename:
        filename = f"set_{codigo}.png"
        return local_icon_url(filename) or espelho, espelho
    return local_icon_url(filename) or (ASSET_BASE + filename), espelho


def icone_artefato_local(code: str) -> "str | None":
    """Cópia local do ícone de um artefato, a leve na frente da pesada.

    O espelho traz o PNG como a Smilegate publica: até 717x717 e 459 KB, para um
    ícone que a ficha desenha com 48 px. A versão WebP ao lado tem 256 px e um
    décimo do peso; o PNG continua em disco como reserva de quem ainda não a
    gerou (`warm_cache.py --icones-leves`)."""
    return local_icon_url(f"artifact_{code}_ico.webp") or local_icon_url(f"artifact_{code}_ico.png")


def artifact_icon_urls(code: str) -> tuple:
    """(url principal, url espelho) do ícone de um artefato, pelo código."""
    principal = icone_artefato_local(code) or e7_api.ARTIFACT_ICON_TEMPLATE.format(code=code)
    return principal, ARTIFACT_ICON_MIRROR.format(code=code)


def melhorar_icone_artefato_url(icon_url: "str | None") -> "str | None":
    """Troca um link remoto de ícone de artefato (ex: vindo de uma edição
    manual salva antes) pelo local, se já estiver em cache."""
    if not icon_url:
        return icon_url
    filename = icon_url.rsplit("/", 1)[-1]     # "{code}_ico.png"
    if filename.endswith("_ico.png"):
        local = icone_artefato_local(filename[:-len("_ico.png")])
        if local:
            return local
    return local_icon_url(f"artifact_{filename}") or icon_url


def portrait_url_local(remote_url: "str | None") -> "str | None":
    if not remote_url:
        return remote_url
    filename = "portrait_" + remote_url.rsplit("/", 1)[-1]
    return local_icon_url(filename) or remote_url


def montar_card_publico(efetivo: "dict | None", automatico: "dict | None") -> dict:
    """Dados prontos pra página pública desenhar o card no mesmo estilo da
    prévia que o bot manda (arte + destaque sobreposto + linhas de stats/sets/
    artefatos), com ícone de set/artefato/stat sempre que possível.

    As linhas de sets e artefatos vêm sempre do automático: é o único dado que
    corresponde a builds de jogador de verdade, então é o único que dá pra
    clicar e filtrar (uma edição manual pode ter um combo que nunca existiu
    numa build real). Os números de cabeçalho (stats médias) continuam vindo
    do efetivo, que já é o automático com a curadoria do admin por cima.
    """
    stat_icons = {
        key: local_icon_url(arquivo) or (ASSET_BASE + arquivo)
        for key, arquivo in STAT_ICON_FILES.items()
    }

    SET_NOMES_PT = {
        "Speed Set": "Conjunto de Velocidade",
        "Critical Set": "Conjunto de Crítico",
        "Hit Set": "Conjunto de Eficácia",
        "Destruction Set": "Conjunto de Destruição",
        "Health Set": "Conjunto de Vida",
        "Defense Set": "Conjunto de Defesa",
        "Attack Set": "Conjunto de Ataque",
        "Lifesteal Set": "Conjunto de Roubo de Vida",
        "Counter Set": "Conjunto de Contra-Ataque",
        "Resist Set": "Conjunto de Resistência",
        "Unity Set": "Conjunto de União",
        "Rage Set": "Conjunto de Fúria",
        "Immunity Set": "Conjunto de Imunidade",
        "Penetration Set": "Conjunto de Penetração",
        "Revenge Set": "Conjunto de Vingança",
        "Injury Set": "Conjunto de Ferimento",
        "Protection Set": "Conjunto de Proteção",
        "Torrent Set": "Conjunto de Torrente",
        "Reversal Set": "Conjunto de Reversão",
        "Revenant Set": "Conjunto de Reversão",
        "Riposte Set": "Conjunto de Riposte",
        "Weak Set": "Conjunto de Enfraquecer",
        "Weakening Set": "Conjunto de Enfraquecer",
        "Warfare Set": "Conjunto de Guerra",
        "Pursuit Set": "Conjunto de Perseguição",
        "Chase Set": "Conjunto de Perseguição",
        "Opener Set": "Conjunto de Abertura",
        "Fervor Set": "Conjunto de Fervor",
    }

    for codigo, nome in sets_pt().items():
        SET_NOMES_PT[e7_api.nome_do_set(codigo)] = nome

    def _traduzir_combo_text(texto: str) -> str:
        if not texto:
            return ""
        partes = []
        for parte in texto.split(" + "):
            m = re.match(r'^(.*?)\s*\((\d+)\)$', parte.strip())
            if m:
                nome_set = m.group(1).strip()
                qtd = m.group(2)
                nome_pt = SET_NOMES_PT.get(nome_set, nome_set)
                partes.append(f"{nome_pt} ({qtd})")
            else:
                partes.append(parte)
        return " + ".join(partes)

    try:
        from e7 import e7_codex
        pt_artefatos = e7_codex.nomes_pt().get("artefatos", {})
    except Exception:
        pt_artefatos = {}

    set_combos = []
    for combo in (automatico or {}).get("set_combos") or []:
        icones = []
        for item in combo.get("pieces_by_set") or []:
            principal, espelho = set_icon_urls(item["name"])
            nome_pt = SET_NOMES_PT.get(item["name"], item["name"])
            icones.append({
                "name": item["name"],
                "name_pt": nome_pt,
                "nome_pt": nome_pt,
                "pieces": item["pieces"],
                "icon": principal,
                "icon_alt": espelho
            })
        texto_original = combo.get("text", "")
        texto_pt = _traduzir_combo_text(texto_original)
        set_combos.append({
            **combo,
            "text_pt": texto_pt,
            "texto_pt": texto_pt,
            "icons": icones
        })

    artifacts = []
    for art in (automatico or {}).get("artifacts") or []:
        codigo = art.get("code") or ""
        nome_pt = pt_artefatos.get(codigo, "")
        if codigo:
            principal, espelho = artifact_icon_urls(codigo)
        else:
            principal, espelho = art.get("icon"), None
        artifacts.append({
            **art,
            "nome_pt": nome_pt,
            "name_pt": nome_pt,
            "icon": principal,
            "icon_alt": espelho
        })

    featured_artifact = None
    fa = (efetivo or {}).get("featured_artifact")
    if fa and fa.get("icon"):
        fa_code = fa.get("code") or ""
        fa_pt = fa.get("nome_pt") or fa.get("name_pt") or pt_artefatos.get(fa_code, "")
        featured_artifact = {
            "name": fa["name"],
            "nome_pt": fa_pt,
            "name_pt": fa_pt,
            "icon": melhorar_icone_artefato_url(fa["icon"])
        }
    elif artifacts:
        featured_artifact = {
            "name": artifacts[0]["name"],
            "nome_pt": artifacts[0].get("nome_pt", ""),
            "name_pt": artifacts[0].get("nome_pt", ""),
            "icon": artifacts[0]["icon"]
        }

    fs = (efetivo or {}).get("featured_set") or {}
    nomes_destaque = fs.get("set_names") or (set_combos[0]["set_names"] if set_combos else [])
    featured_set = None
    if nomes_destaque:
        featured_set = {
            "set_names": nomes_destaque,
            "icons": [
                {
                    "icon": set_icon_urls(n)[0],
                    "icon_alt": set_icon_urls(n)[1],
                    "name": n,
                    "name_pt": SET_NOMES_PT.get(n, n),
                    "nome_pt": SET_NOMES_PT.get(n, n),
                }
                for n in nomes_destaque
            ],
        }

    return {
        "stat_icons": stat_icons,
        "set_combos": set_combos,
        "artifacts": artifacts,
        "featured_artifact": featured_artifact,
        "featured_set": featured_set,
    }

