"""
Notas de atualização vindas do fórum oficial do Epic Seven (STOVE).

A página https://page.onstove.com/epicseven/global/list/986 é um SPA; o conteúdo
vem da API pública de comunidade da Stove, sem login:

* lista  — `GET /cwms/v3.0/article_group/BOARD/986/article/list`
* artigo — `GET /cwms/v3.0/article?article_id=...`

O corpo do post vem em HTML, com as imagens hospedadas no CloudFront da Stove.
Aqui ele é higienizado (nada de script, de handler inline ou de largura fixa) e
guardado em `cache/notas/`, para o painel não bater na Stove a cada F5.

**Tradução:** a Stove só publica o post em coreano, inglês, japonês e chinês —
não há português para pedir a ela. Então traduzimos aqui, escolhendo o serviço
pela variável de ambiente:

    EPIC7_TRADUTOR=google     (padrão, não precisa de chave)
    EPIC7_TRADUTOR=deepl      + DEEPL_API_KEY=...       (free tier dá e sobra)
    EPIC7_TRADUTOR=anthropic  + ANTHROPIC_API_KEY=...
    EPIC7_TRADUTOR=nenhum     (mostra o texto oficial em inglês)

Nome de herói, artefato e conjunto é trocado por um marcador antes de sair e
recolocado depois, senão "Conqueror Lilias" volta como "Conquistadora Lilias" e
ninguém acha o personagem no jogo.

Cada post é traduzido uma única vez e fica em cache — sai uma nota por semana,
então o volume é irrisório.
"""

import asyncio
import colorsys
import contextlib
import json
import os
import re
import time
import urllib.parse
from collections import OrderedDict

import aiohttp
from bs4 import BeautifulSoup, NavigableString
from bs4.element import PreformattedString

from e7 import e7_api
from e7.e7_atomico import gravar_json

API = "https://api.onstove.com/cwms/v3.0"
QUADRO = 986                     # "Game Maintenance" do Epic Seven global
QUADRO_DEV = 987                 # "Developer Notes" — balanceamento e arena
SITE = "https://page.onstove.com/epicseven/global/view/{id}"

CABECALHOS = {
    "Origin": "https://page.onstove.com",
    "Referer": "https://page.onstove.com/",
    "User-Agent": "Mozilla/5.0",
}
REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=40)

# A lista muda pouco; o artigo, uma vez publicado, praticamente não muda.
TTL_LISTA = 900
TTL_ARTIGO = 43200          # 12 h = duas conferencias por dia
# A Stove edita post depois de publicar (corrige horario de manutencao,
# item que entrou ou saiu). Reconferir 2x por dia pega essas correcoes sem
# peso: o texto volta do cache de traducao por trecho, entao reconferir e
# uma requisicao HTTP e quase nenhuma traducao nova.

# Entra no nome do arquivo de cache. Mexeu em `limpar_html` de um jeito que muda
# o que já está guardado? Sobe o número e o painel remonta os posts sozinho, em
# vez de servir por uma semana o HTML tratado pela regra antiga.
VERSAO_CACHE = 7

CACHE_DIR = e7_api.CACHE_DIR / "notas"
CACHE_DIR.mkdir(exist_ok=True)

# Rótulos do fórum. "Update" é a nota de atualização semanal; os outros são
# manutenção e correção, que também interessam.
ROTULOS_PT = {
    "Update": "Atualização",
    "Maintenance": "Manutenção",
    "Notice": "Aviso",
    "Event": "Evento",
    "GM Note": "Nota do GM",
    "Balance Adjustment": "Ajuste de Balanceamento",
    "Developer Note": "Nota do Dev",
}

# O quadro de Developer Notes não usa etiqueta: todo post de lá vem com
# `headline_info` vazio. Então a etiqueta sai do título, que é como o próprio
# fórum separa as coisas — o "Balance Adjustment Preview" sai umas seis vezes
# por ano e é o que interessa para quem joga RTA; o resto (infográfico de
# temporada, mudança de sistema) fica como nota do dev.
RE_BALANCEAMENTO = re.compile(r"balance\s+adjustment|balancing", re.I)


def _rotulo_dev(titulo: str) -> str:
    return ("Balance Adjustment" if RE_BALANCEAMENTO.search(titulo or "")
            else "Developer Note")

# Uma trava por artigo: abrir a nota B não pode ficar esperando a tradução da
# nota A terminar, mas dois pedidos da mesma nota também não podem traduzir o
# mesmo texto duas vezes.
#
# A entrada só existe enquanto alguém usa ou espera a trava. O id vem do
# endereço público: guardar uma trava por id para sempre era um dicionário que
# qualquer visitante fazia crescer sem limite.
_travas = {}     # chave -> [trava, quantos usam ou esperam]


@contextlib.asynccontextmanager
async def _trava(chave):
    entrada = _travas.get(chave)
    if entrada is None:
        entrada = _travas[chave] = [asyncio.Lock(), 0]
    entrada[1] += 1
    try:
        async with entrada[0]:
            yield
    finally:
        entrada[1] -= 1
        if entrada[1] <= 0 and _travas.get(chave) is entrada:
            del _travas[chave]


# Ids que a Stove respondeu e não são das notas do Epic Seven. Lembrar por
# alguns minutos evita uma ida à Stove a cada pedido repetido do mesmo id
# errado; o teto de tamanho evita que a própria lembrança vire o vazamento.
TTL_RECUSADO = 900
MAX_RECUSADOS = 512
_recusados = OrderedDict()     # article_id -> instante da recusa (monotônico)


def _foi_recusado(article_id) -> bool:
    quando = _recusados.get(article_id)
    if quando is None:
        return False
    if time.monotonic() - quando >= TTL_RECUSADO:
        _recusados.pop(article_id, None)
        return False
    return True


def _lembrar_recusa(article_id) -> None:
    _recusados[article_id] = time.monotonic()
    _recusados.move_to_end(article_id)
    while len(_recusados) > MAX_RECUSADOS:
        _recusados.popitem(last=False)


class FalhaAoBuscar(Exception):
    """A Stove não respondeu e não havia nada em cache."""


def _limpar_versoes_antigas():
    """Apaga o cache gravado por uma VERSAO_CACHE anterior.

    Sem isso o post tratado pela regra antiga ficaria até uma semana no disco
    (é o TTL dele) e a correção só apareceria depois disso — e os arquivos
    velhos ficariam ali para sempre, já que ninguém mais procura por eles."""
    sufixo = f"_v{VERSAO_CACHE}"
    for arquivo in list(CACHE_DIR.glob("artigo_*.json")) + list(CACHE_DIR.glob("lista_*.json")):
        if not arquivo.stem.endswith(sufixo):
            try:
                arquivo.unlink()
            except OSError:
                pass


_limpar_versoes_antigas()


# ------------------------------------------------------------------ utilidades
def _ler(nome: str, ttl: float):
    caminho = CACHE_DIR / nome
    try:
        with open(caminho, "r", encoding="utf-8") as f:
            guardado = json.load(f)
    except (OSError, json.JSONDecodeError):
        return None, None
    idade = time.time() - guardado.get("ts", 0)
    return guardado.get("dados"), (idade if idade < ttl else None)


def _gravar(nome: str, dados):
    # tmp de nome único + troca com re-tentativa (e7_atomico): com o `.tmp`
    # fixo, duas gravações do mesmo arquivo ao mesmo tempo escreviam uma por
    # cima da outra, e a troca falhava no Windows com o destino aberto
    try:
        gravar_json(CACHE_DIR / nome, {"ts": time.time(), "dados": dados})
    except OSError:
        pass


async def _pegar(session: aiohttp.ClientSession, caminho: str, params: dict):
    async with session.get(f"{API}/{caminho}", params=params,
                           headers=CABECALHOS, timeout=REQUEST_TIMEOUT) as r:
        if r.status != 200:
            raise FalhaAoBuscar(f"HTTP {r.status}")
        corpo = await r.json(content_type=None)
    if corpo.get("code") != 0:
        raise FalhaAoBuscar(corpo.get("message") or "resposta inesperada")
    return corpo.get("value") or {}


def _data(ms) -> str:
    if not ms:
        return ""
    return time.strftime("%Y-%m-%d %H:%M", time.localtime(ms / 1000))


# ------------------------------------------------------------------- higiene
TAGS_PROIBIDAS = ("script", "style", "iframe", "object", "embed", "form",
                  "noscript", "link", "meta", "base", "svg")

# Só estes atributos sobrevivem. Era uma lista do que tirar, e por ela passava
# tudo o que ninguém lembrou de proibir: `data-en` (que a troca de idioma do
# site escrevia como HTML), `formaction`, `xlink:href`, `srcdoc`. O `class` do
# embrulho de tabela é posto depois, pelo próprio limpar_html.
ATRIBUTOS_PERMITIDOS = frozenset((
    "src", "href", "style", "alt", "title", "rowspan", "colspan", "span",
    "start", "dir", "lang"))

# O painel é escuro. Estas são as cores do public_page.html: var(--painel),
# var(--painel-2) e var(--ink).
FUNDO_PAINEL = (0x1c, 0x1f, 0x26)
FUNDO_REALCE = (0x23, 0x27, 0x30)
TINTA_CLARA = "#eceef2"
TINTA_ESCURA = "#14161a"
CONTRASTE_MINIMO = 4.5                 # WCAG AA para texto normal

# Propriedades que nunca sobrevivem: largura/altura fixa quebram o layout, a
# fonte do Word não existe aqui e os "background-*: initial" que o editor da
# Stove despeja são só ruído em volta do background-color que interessa.
PROPS_FORA = re.compile(
    r"^(?:(?:max-|min-)?(?:width|height)"
    r"|font-family|font"
    r"|background-(?:image|position|size|repeat|attachment|origin|clip)"
    r"|mso-[\w-]+|-webkit-[\w-]+|text-indent|word-break)$")

# Dentro de tabela quem manda é a folha de estilo do painel: borda, respiro e
# fundo saem de lá, senão cada post desenha a tabela de um jeito.
PROPS_FORA_TABELA = re.compile(r"^(?:border[\w-]*|padding[\w-]*|margin[\w-]*)$")

# Fora cor e fundo (refeitos à parte), só estas propriedades passam. `position`,
# `z-index`, `transform`, `inset` e companhia deixavam um post desenhar por cima
# da página inteira. A lista saiu do que as notas guardadas usam de verdade.
_LADO = r"(?:-(?:top|right|bottom|left))?"
PROPS_PERMITIDAS = re.compile(
    r"^(?:line-height|text-align|vertical-align|white-space|letter-spacing"
    r"|text-transform|font-size|font-weight|font-style"
    r"|text-decoration(?:-(?:line|style|color))?"
    rf"|margin{_LADO}|padding{_LADO}"
    rf"|border{_LADO}(?:-(?:width|style|color))?"
    r"|border-collapse|border-spacing|list-style(?:-type)?)$")
_RE_IMPORTANTE = re.compile(r"(?i)\s*!\s*important\s*$")
_RE_FUNCAO_DE_COR = re.compile(r"(?i)\b(?:rgba?|hsla?)\([\d\s.,%/-]*\)")
_RE_VALOR_SIMPLES = re.compile(r"^[\w\s#.,%+-]*$")


def _valor_de_estilo_seguro(prop: str, valor: str) -> bool:
    """Valor sem função (`url(`, `expression(`), sem escape e sem aspas; a
    única função aceita é a de cor. Margem negativa também fica de fora: é
    outro jeito de sair da caixa da nota."""
    if not _RE_VALOR_SIMPLES.match(_RE_FUNCAO_DE_COR.sub("", valor)):
        return False
    if prop.startswith("margin") and re.search(r"(?:^|\s)-", valor):
        return False
    return True
TAGS_TABELA = ("table", "thead", "tbody", "tfoot", "tr", "td", "th")

CORES_NOMEADAS = {
    "white": (255, 255, 255), "black": (0, 0, 0), "red": (255, 0, 0),
    "green": (0, 128, 0), "blue": (0, 0, 255), "yellow": (255, 255, 0),
    "orange": (255, 165, 0), "purple": (128, 0, 128), "gray": (128, 128, 128),
    "grey": (128, 128, 128), "silver": (192, 192, 192), "navy": (0, 0, 128),
    "maroon": (128, 0, 0), "olive": (128, 128, 0), "teal": (0, 128, 128),
    "lime": (0, 255, 0), "aqua": (0, 255, 255), "cyan": (0, 255, 255),
    "fuchsia": (255, 0, 255), "magenta": (255, 0, 255),
    # cores de sistema herdadas do Word; no fórum claro dão preto/branco
    "windowtext": (0, 0, 0), "buttontext": (0, 0, 0), "window": (255, 255, 255),
}

# O Word exporta "border: 1pt windowtext" — sem estilo de borda, o navegador
# não desenha nada, mas a declaração fica lá poluindo o HTML guardado.
_RE_BORDA = re.compile(r"^border(?:-(?:top|right|bottom|left))?"
                       r"(?:-(?:width|style|color))?$")
_RE_ESTILO_BORDA = re.compile(
    r"(?i)(?:solid|dashed|dotted|double|groove|ridge|inset|outset|none|hidden)")

_RE_VAR = re.compile(r"var\(\s*--[\w-]+\s*(?:,\s*([^()]*?)\s*)?\)")
_RE_HEX = re.compile(r"^#([0-9a-f]{3,8})$")
_RE_RGB = re.compile(r"^rgba?\(([^)]*)\)$")


def _sem_var(valor: str) -> str:
    """`var(--fr-grayscale7, #FFFFFF)` vira `#FFFFFF`.

    O editor da Stove escreve as cores assim: a variável do tema claro do fórum
    e o valor real no fallback. Sem resolver isso, todo fundo de post passava
    por "cor desconhecida" e escapava do tratamento abaixo."""
    anterior = None
    while anterior != valor and "var(" in valor:
        anterior = valor
        valor = _RE_VAR.sub(lambda m: m.group(1) or "", valor)
    return valor.strip()


def _cor(valor: str):
    """(r, g, b), ou None quando a cor não dá para resolver aqui."""
    v = _sem_var(valor or "").strip().lower()
    if not v or v in ("transparent", "initial", "inherit", "unset", "revert",
                      "none", "auto", "currentcolor"):
        return None
    if v in CORES_NOMEADAS:
        return CORES_NOMEADAS[v]

    m = _RE_HEX.match(v)
    if m:
        h = m.group(1)
        if len(h) in (3, 4):
            h = "".join(c * 2 for c in h[:3])
        if len(h) < 6:
            return None
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))

    m = _RE_RGB.match(v)
    if m:
        partes = [p for p in re.split(r"[,\s/]+", m.group(1).strip()) if p]
        if len(partes) < 3:
            return None
        try:
            canais = [float(p[:-1]) * 2.55 if p.endswith("%") else float(p)
                      for p in partes[:3]]
            if len(partes) >= 4:
                alfa = partes[3]
                a = float(alfa[:-1]) / 100 if alfa.endswith("%") else float(alfa)
                if a < 0.15:            # transparente demais para valer fundo
                    return None
        except ValueError:
            return None
        return tuple(max(0, min(255, int(round(c)))) for c in canais)

    return None


def _luminancia(rgb) -> float:
    def canal(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = (canal(x) for x in rgb)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _contraste(a, b) -> float:
    la, lb = _luminancia(a), _luminancia(b)
    if la < lb:
        la, lb = lb, la
    return (la + 0.05) / (lb + 0.05)


def _hex(rgb) -> str:
    return "#%02x%02x%02x" % tuple(rgb)


def _legivel(rgb, fundo):
    """Empurra o brilho da cor para longe do fundo até dar contraste, sem mexer
    no matiz — o vermelho de aviso do post continua vermelho."""
    passo = 0.05 if _luminancia(fundo) < 0.35 else -0.05
    h, l, s = colorsys.rgb_to_hls(*[c / 255 for c in rgb])
    for _ in range(20):
        if _contraste(rgb, fundo) >= CONTRASTE_MINIMO:
            break
        novo_l = max(0.0, min(1.0, l + passo))
        if novo_l == l:
            break
        l = novo_l
        rgb = tuple(round(c * 255) for c in colorsys.hls_to_rgb(h, l, s))
    return rgb


def _fundo_no_escuro(rgb):
    """Traduz um fundo pensado para o papel branco do fórum.

    Branco é o papel do post, não realce: sai fora — era ele que virava aquelas
    tarjas brancas por cima do painel escuro. Cinza claro é o quadro que a
    Stove usa em cabeçalho de tabela, e vira o tom de painel equivalente. Cor
    de verdade (amarelo, vermelho) é ênfase de propósito e fica.

    Cinza que já é escuro fica como está — inclusive o FUNDO_REALCE que esta
    função devolve. Descartar aqui deixava `limpar_html` não-idempotente: passar
    duas vezes no mesmo HTML (a migração de cache faz isso) apagava o cabeçalho
    de tabela que a primeira passada tinha acabado de pintar."""
    _, l, s = colorsys.rgb_to_hls(*[c / 255 for c in rgb])
    if s < 0.18 and l >= 0.96:         # branco: é o papel do fórum
        return None
    if s < 0.18 and l >= 0.5:          # cinza claro: cabeçalho de tabela
        return FUNDO_REALCE
    return rgb


def _tinta(cor, fundo, herdavel: bool):
    """Cor de texto que funciona sobre `fundo`, ou None para herdar a do painel.

    `herdavel` diz se o fundo é o do próprio painel: só aí dá para deixar o
    texto herdar var(--ink-2), que foi escolhida pensando nesse fundo. Sobre um
    realce que veio do post (um azul escuro, por exemplo) a cor herdada pode
    ficar em 3:1, então ali a cor sai escrita."""
    fundo_escuro = _luminancia(fundo) < 0.35
    padrao = (None if herdavel else TINTA_CLARA) if fundo_escuro else TINTA_ESCURA
    if cor is None:
        return padrao
    _, _, s = colorsys.rgb_to_hls(*[c / 255 for c in cor])
    if s < 0.18:                       # preto/cinza do post não é ênfase
        return padrao
    return _hex(_legivel(cor, fundo))


def _partir_estilo(estilo: str) -> list:
    """[(propriedade, valor)] na ordem em que aparecem."""
    saida = []
    for pedaco in estilo.split(";"):
        prop, _, valor = pedaco.partition(":")
        prop = prop.strip().lower()
        valor = valor.strip()
        if prop and valor:
            saida.append((prop, valor))
    return saida


def _tratar_estilo(estilo: str, em_tabela: bool) -> str:
    """Refaz o `style` do post para o fundo escuro do painel."""
    fundo_bruto = cor_bruta = None
    restante = []

    for prop, valor in _partir_estilo(estilo):
        if PROPS_FORA.match(prop) or (em_tabela and PROPS_FORA_TABELA.match(prop)):
            continue
        if prop in ("background", "background-color"):
            fundo_bruto = valor
            continue
        if prop == "color":
            cor_bruta = valor
            continue
        if _RE_BORDA.match(prop) and not _RE_ESTILO_BORDA.search(valor):
            continue
        valor = _sem_var(valor)
        # windowtext & cia. são cores de sistema do Word: no escuro dariam preto
        valor = re.sub(r"(?i)\b(?:windowtext|buttontext)\b", "currentColor", valor)
        valor = _RE_IMPORTANTE.sub("", valor)
        if not PROPS_PERMITIDAS.match(prop) or not _valor_de_estilo_seguro(prop, valor):
            continue
        restante.append(f"{prop}:{valor}")

    fundo = _fundo_no_escuro(_cor(fundo_bruto)) if _cor(fundo_bruto) else None
    if fundo is not None:
        restante.append(f"background-color:{_hex(fundo)}")

    tinta = _tinta(_cor(cor_bruta), fundo or FUNDO_PAINEL,
                   herdavel=fundo is None or fundo == FUNDO_REALCE)
    if tinta:
        restante.append(f"color:{tinta}")

    return ";".join(restante)


_RE_INVISIVEL = re.compile(r"[\x00-\x20\x7f-\x9f​-‏  ﻿]")
_RE_ESQUEMA = re.compile(r"^([a-z][a-z0-9+.-]*):")
ESQUEMAS_DE_LINK = ("http", "https", "mailto")
IMAGENS_EMBUTIDAS = ("data:image/png", "data:image/jpeg", "data:image/gif", "data:image/webp")


def _link_seguro(valor: str, imagem: bool = False) -> bool:
    """Endereço relativo ou de um esquema conhecido.

    Era uma lista de esquemas proibidos conferida depois de tirar só espaço:
    `\\x01javascript:` passava, porque o navegador ignora o caractere de
    controle na frente e a conferência não. Agora os invisíveis saem antes e
    vale o inverso: só entra o esquema que está na lista."""
    v = _RE_INVISIVEL.sub("", valor or "").lower()
    esquema = _RE_ESQUEMA.match(v)
    if not esquema:
        return True
    if esquema.group(1) in ESQUEMAS_DE_LINK:
        return True
    return imagem and v.startswith(IMAGENS_EMBUTIDAS)


def limpar_html(bruto: str) -> str:
    """Deixa o corpo do post seguro, legível no escuro e responsivo.

    A Stove escreve com largura fixa de 940px, handlers inline e cores pensadas
    para o fundo branco do fórum; nada disso sobrevive aqui. As imagens vêm com
    URL sem protocolo (`//host/...`)."""
    sopa = BeautifulSoup(bruto or "", "lxml")

    # comentário, CDATA, doctype e instrução de processamento: o `str()` deles
    # devolve só o miolo, sem `<!-- -->`, e o "".join lá embaixo reinseria esse
    # miolo como HTML vivo (`<!--<img onerror=…>-->` virava um <img> de verdade)
    for no in sopa.find_all(string=lambda t: isinstance(t, PreformattedString)):
        no.extract()

    # vídeo embutido morre junto com o <iframe>; vira link para não sumir calado
    for quadro in sopa.find_all("iframe"):
        src = quadro.get("src") or ""
        if src.startswith("//"):
            src = "https:" + src
        if src.startswith(("http://", "https://")):
            link = sopa.new_tag("a", href=src)
            link.string = "▶ ver o vídeo no site original"
            quadro.replace_with(link)

    for tag in sopa.find_all(TAGS_PROIBIDAS):
        tag.decompose()

    for tag in sopa.find_all(True):
        em_tabela = tag.name in TAGS_TABELA

        for atributo in list(tag.attrs):
            if atributo.lower() not in ATRIBUTOS_PERMITIDOS:
                del tag.attrs[atributo]

        estilo = tag.get("style") or ""
        if estilo:
            estilo = _tratar_estilo(estilo, em_tabela)
            if estilo:
                tag["style"] = estilo
            else:
                del tag["style"]

        for atributo in ("src", "href"):
            valor = tag.get(atributo)
            if not valor:
                continue
            if valor.startswith("//"):
                tag[atributo] = valor = "https:" + valor
            if not _link_seguro(valor, imagem=tag.name == "img" and atributo == "src"):
                del tag.attrs[atributo]

        if tag.name == "img":
            src = tag.get("src")
            if src and src.startswith(("http://", "https://")):
                if "image.onstove.com/" in src and "//d2x8kymwjom7h7.cloudfront.net" in src:
                    src = "https://d2x8kymwjom7h7.cloudfront.net" + src.split("//d2x8kymwjom7h7.cloudfront.net")[-1]
                tag["src"] = f"/api/notas/imagem?url={urllib.parse.quote(src, safe='')}"
            tag["loading"] = "lazy"
            tag["decoding"] = "async"
        if tag.name == "a":
            tag["target"] = "_blank"
            tag["rel"] = "noopener"

    # tabela larga precisa de um pai com rolagem própria: `overflow` no <table>
    # não faz efeito, e sem isso o post empurra o painel inteiro para o lado
    for tabela in sopa.find_all("table"):
        if tabela.find_parent("table"):
            continue
        pai = tabela.parent
        # numa segunda passada o `class` do embrulho já foi raspado lá em cima
        # junto com o lixo do fórum; sem reconhecer o embrulho de volta, cada
        # passada empilhava mais um <div> em volta da tabela
        if (pai is not None and pai.name == "div"
                and len(pai.find_all(True, recursive=False)) == 1):
            pai["class"] = "tabela-rolavel"
            continue
        caixa = sopa.new_tag("div")
        caixa["class"] = "tabela-rolavel"
        tabela.wrap(caixa)

    corpo = sopa.body or sopa
    return "".join(str(filho) for filho in corpo.children)


# ---------------------------------------------------------------- tradução
def _provedor() -> str:
    return (os.environ.get("EPIC7_TRADUTOR") or "google").strip().lower()


# Memória de tradução: a mesma frase aparece semana após semana ("Olá, Herdeiros.
# Aqui é o GM Dominiel."), e a lista inteira era retraduzida a cada 15 min, que é
# o TTL dela. Guardar trecho -> tradução corta quase toda essa conversa com o
# tradutor e faz a aba abrir na hora quando a Stove está lenta.
ARQUIVO_MEMORIA = CACHE_DIR / "traducoes.json"
LIMITE_MEMORIA = 8000
_memoria = None


def _carregar_memoria() -> dict:
    global _memoria
    if _memoria is None:
        try:
            with open(ARQUIVO_MEMORIA, "r", encoding="utf-8") as f:
                _memoria = json.load(f)
        except (OSError, json.JSONDecodeError):
            _memoria = {}
        if not isinstance(_memoria, dict):
            _memoria = {}
        # arquivo mexido à mão ou de uma versão antiga não pode derrubar a aba
        _memoria = {k: v for k, v in _memoria.items() if isinstance(v, dict)}
    return _memoria.setdefault(_provedor(), {})


def _gravar_memoria():
    if _memoria is None:
        return
    for provedor, itens in _memoria.items():
        if len(itens) > LIMITE_MEMORIA:      # dict mantém a ordem de inserção
            for chave in list(itens)[:len(itens) - LIMITE_MEMORIA]:
                del itens[chave]
    try:
        gravar_json(ARQUIVO_MEMORIA, _memoria)      # mesma troca atômica do `_gravar`
    except OSError:
        pass


# Termo do jogo que o tradutor automático erra sempre, e sempre do mesmo jeito.
# "Balance Adjustment" volta como "ajuste de saldo" — saldo de banco —, e a
# origem do herói vira "Luar" e "Pacto", que ninguém usa falando do jogo. Vão
# pelo mesmo caminho do nome próprio: saem como marcador e voltam já resolvidos,
# a diferença é que aqui o que volta é a versão em português, não o original.
GLOSSARIO_PT = {
    "Balance Adjustment Preview": "Prévia de Ajuste de Balanceamento",
    "Balance Adjustments": "Ajustes de Balanceamento",
    "Balance Adjustment": "Ajuste de Balanceamento",
    "balance adjustments": "ajustes de balanceamento",
    "balance adjustment": "ajuste de balanceamento",
    "Moonlight": "Moonlight",
    "Covenant": "Covenant",
}

# Nomes próprios do jogo, do mais longo para o mais curto — "Conqueror Lilias"
# tem que ser trocado antes de "Lilias". Montado uma vez por execução.
_nomes_cache = None
MARCADOR = re.compile(r"%%(\d+)%%")


async def _nomes_do_jogo(session: aiohttp.ClientSession) -> list:
    global _nomes_cache
    if _nomes_cache is not None:
        return _nomes_cache

    nomes = set(GLOSSARIO_PT)
    try:
        # espera a lista nova: ela é montada uma vez só por execução, e a cópia
        # vencida deixaria de fora justo o herói que a nota está lançando
        nomes.update(await e7_api.get_hero_catalog(session, esperar=True))
        nomes.update(await e7_api.get_artifact_catalog(session, esperar=True))
    except Exception:
        pass

    # nome curto demais vira falso positivo em texto corrido
    uteis = [n for n in nomes if len(n) >= 4]
    _nomes_cache = sorted(uteis, key=len, reverse=True)
    return _nomes_cache


def _proteger(textos: list, nomes: list) -> tuple:
    """Troca cada nome próprio por %%n%%, que atravessa o tradutor intacto."""
    achados = []
    indice = {}
    saida = []
    for texto in textos:
        for nome in nomes:
            if nome not in texto:
                continue
            if nome not in indice:
                indice[nome] = len(achados)
                achados.append(GLOSSARIO_PT.get(nome, nome))
            texto = re.sub(r"(?<![\w])" + re.escape(nome) + r"(?![\w])",
                           f"%%{indice[nome]}%%", texto)
        saida.append(texto)
    return saida, achados


def _restaurar(textos: list, achados: list) -> list:
    def troca(m):
        i = int(m.group(1))
        return achados[i] if i < len(achados) else m.group(0)
    return [MARCADOR.sub(troca, t) for t in textos]


async def _traduzir_lote(session: aiohttp.ClientSession, textos: list) -> list:
    """Traduz uma lista de trechos preservando a ordem. Devolve os originais se
    não houver tradutor configurado ou se o serviço falhar."""
    provedor = _provedor()
    if provedor == "google":
        # endpoint aberto usado pela extensão de dicionário do Chrome: aceita
        # vários q= e devolve um array na mesma ordem
        params = [("client", "dict-chrome-ex"), ("sl", "en"), ("tl", "pt")]
        params += [("q", t) for t in textos]
        async with session.get("https://clients5.google.com/translate_a/t",
                               params=params,
                               headers={"User-Agent": "Mozilla/5.0"},
                               timeout=REQUEST_TIMEOUT) as r:
            if r.status != 200:
                raise FalhaAoBuscar(f"google HTTP {r.status}")
            corpo = await r.json(content_type=None)
        if not isinstance(corpo, list) or len(corpo) != len(textos):
            raise FalhaAoBuscar("google devolveu tamanho diferente")
        return [t if isinstance(t, str) else textos[i] for i, t in enumerate(corpo)]

    if provedor == "deepl":
        chave = os.environ.get("DEEPL_API_KEY", "")
        host = "api-free.deepl.com" if chave.endswith(":fx") else "api.deepl.com"
        dados = [("text", t) for t in textos]
        dados += [("target_lang", "PT-BR"), ("source_lang", "EN"), ("tag_handling", "xml")]
        async with session.post(f"https://{host}/v2/translate",
                                data=dados,
                                headers={"Authorization": f"DeepL-Auth-Key {chave}"},
                                timeout=REQUEST_TIMEOUT) as r:
            if r.status != 200:
                raise FalhaAoBuscar(f"deepl HTTP {r.status}")
            corpo = await r.json(content_type=None)
        return [t["text"] for t in corpo["translations"]]

    if provedor == "anthropic":
        chave = os.environ.get("ANTHROPIC_API_KEY", "")
        # Um JSON por vez mantém o alinhamento entre entrada e saída.
        pedido = json.dumps(textos, ensure_ascii=False)
        corpo_req = {
            "model": os.environ.get("EPIC7_TRADUTOR_MODELO", "claude-sonnet-5"),
            "max_tokens": 8000,
            "system": ("Você traduz notas de atualização do jogo Epic Seven do inglês "
                       "para o português do Brasil. Mantenha nomes próprios de heróis, "
                       "artefatos, conjuntos e modos de jogo em inglês. Responda apenas "
                       "com um array JSON de strings, do mesmo tamanho e na mesma ordem "
                       "da entrada."),
            "messages": [{"role": "user", "content": pedido}],
        }
        async with session.post("https://api.anthropic.com/v1/messages",
                                json=corpo_req,
                                headers={"x-api-key": chave,
                                         "anthropic-version": "2023-06-01",
                                         "content-type": "application/json"},
                                timeout=aiohttp.ClientTimeout(total=180)) as r:
            if r.status != 200:
                raise FalhaAoBuscar(f"anthropic HTTP {r.status}")
            corpo = await r.json(content_type=None)
        texto = "".join(b.get("text", "") for b in corpo.get("content") or [])
        traduzido = json.loads(texto[texto.index("["):texto.rindex("]") + 1])
        if len(traduzido) != len(textos):
            raise FalhaAoBuscar("tradução voltou com tamanho diferente")
        return traduzido

    return textos


# Trechos curtos demais (pontuação, espaço) não valem uma chamada.
def _vale_traduzir(texto: str) -> bool:
    return bool(re.search(r"[A-Za-z]{2,}", texto))


# O Google recebe os trechos na query string, então o limite que importa não é
# a quantidade e sim o tamanho da URL — 60 parágrafos de nota de patch passam
# fácil dos 8 KB que o servidor aceita e voltava 413.
LOTE_ITENS = 60
LOTE_CARACTERES = 3500


def _lotes(textos: list):
    lote, tamanho = [], 0
    for texto in textos:
        if lote and (len(lote) >= LOTE_ITENS or
                     tamanho + len(texto) > LOTE_CARACTERES):
            yield lote
            lote, tamanho = [], 0
        lote.append(texto)
        tamanho += len(texto)
    if lote:
        yield lote


async def _traduzir_lembrando(session: aiohttp.ClientSession, textos: list) -> list:
    """`_traduzir_lote` com memória: só vai para o tradutor o que é inédito."""
    memoria = _carregar_memoria()
    faltando = []
    for texto in textos:
        if texto not in memoria and texto not in faltando and _vale_traduzir(texto):
            faltando.append(texto)

    novos = 0
    for lote in _lotes(faltando):
        for origem, destino in zip(lote, await _traduzir_lote(session, lote)):
            memoria[origem] = destino
            novos += 1
    if novos:
        _gravar_memoria()

    return [memoria.get(texto, texto) for texto in textos]


def _nos_traduziveis(html: str) -> tuple:
    """(sopa, nós de texto que valem uma ida ao tradutor)."""
    sopa = BeautifulSoup(html, "lxml")
    return sopa, [n for n in sopa.find_all(string=True) if _vale_traduzir(str(n))]


def _faltou_traduzir(html: str) -> bool:
    """O post saiu sem tradução (`traduzir_html` devolveu False) porque o
    tradutor falhou — e não porque não há tradutor ou não há texto?"""
    return _provedor() != "nenhum" and bool(_nos_traduziveis(html)[1])


async def traduzir_html(session: aiohttp.ClientSession, html: str) -> tuple:
    """Traduz só os nós de texto, preservando imagens, cores e tabelas.

    Devolve (html, traduzido?) — em caso de falha entrega o original em vez de
    quebrar a tela."""
    if _provedor() == "nenhum":
        return html, False

    sopa, nos = _nos_traduziveis(html)
    if not nos:
        return html, False

    textos = [str(n) for n in nos]
    nomes = await _nomes_do_jogo(session)
    protegidos, achados = _proteger(textos, nomes)

    try:
        traduzidos = await _traduzir_lembrando(session, protegidos)
    except Exception:
        return html, False

    traduzidos = _restaurar(traduzidos, achados)

    for no, novo in zip(nos, traduzidos):
        no.replace_with(NavigableString(novo))

    corpo = sopa.body or sopa
    return "".join(str(filho) for filho in corpo.children), True


# O tradutor decide sozinho se abrevia o dia da semana: a mesma lista sai com
# "27/08 (qui) Atualização de conteúdo" e "27/08 (quinta-feira) Aviso de
# manutenção". Aqui vira tudo por extenso. As formas em inglês entram na tabela
# porque de vez em quando o "(Thu)" do original atravessa a tradução intacto.
DIAS_POR_EXTENSO = {
    "seg": "segunda-feira", "segunda": "segunda-feira", "mon": "segunda-feira",
    "ter": "terça-feira", "terca": "terça-feira", "terça": "terça-feira",
    "tue": "terça-feira", "tues": "terça-feira",
    "qua": "quarta-feira", "quarta": "quarta-feira", "wed": "quarta-feira",
    "qui": "quinta-feira", "quinta": "quinta-feira", "thu": "quinta-feira",
    "thur": "quinta-feira", "thurs": "quinta-feira",
    "sex": "sexta-feira", "sexta": "sexta-feira", "fri": "sexta-feira",
    "sab": "sábado", "sáb": "sábado", "sabado": "sábado", "sábado": "sábado",
    "sat": "sábado",
    "dom": "domingo", "domingo": "domingo", "sun": "domingo",
}

# só o que está sozinho entre parênteses: "(UTC)" e "(concluído)" não são dia
_RE_PARENTESES = re.compile(r"\(\s*([^()]{1,12}?)\s*\)")
_RE_SUFIXO_FEIRA = re.compile(r"\s*-?\s*feira$")


def _dia_por_extenso(texto: str) -> str:
    def troca(m):
        palavra = _RE_SUFIXO_FEIRA.sub("", m.group(1).lower().rstrip(".")).strip()
        dia = DIAS_POR_EXTENSO.get(palavra)
        return f"({dia})" if dia else m.group(0)
    return _RE_PARENTESES.sub(troca, texto)


async def traduzir_titulos(session: aiohttp.ClientSession, titulos: list) -> list:
    """Traduz uma lista de títulos, devolvendo os originais se não houver
    tradutor configurado ou se o serviço falhar."""
    if _provedor() == "nenhum" or not titulos:
        return list(titulos)

    nomes = await _nomes_do_jogo(session)
    protegidos, achados = _proteger(titulos, nomes)
    try:
        traduzidos = await _traduzir_lembrando(session, protegidos)
    except Exception:
        return list(titulos)
    return [_dia_por_extenso(t) for t in _restaurar(traduzidos, achados)]


# --------------------------------------------------------------------- lista
def _resumo(artigo: dict, rotulo_padrao: str = "") -> dict:
    rotulo = (artigo.get("headline_info") or {}).get("headline_name") or rotulo_padrao
    pontos = artigo.get("user_interaction_score_info") or {}
    miniatura = artigo.get("media_thumbnail_url") or ""
    if miniatura.startswith("//"):
        miniatura = "https:" + miniatura
    if "image.onstove.com/" in miniatura and "//d2x8kymwjom7h7.cloudfront.net" in miniatura:
        miniatura = "https://d2x8kymwjom7h7.cloudfront.net" + miniatura.split("//d2x8kymwjom7h7.cloudfront.net")[-1]
    if miniatura.startswith(("http://", "https://")):
        # mini=1: o servidor entrega um WebP leve em vez do banner PNG inteiro
        miniatura = f"/api/notas/imagem?url={urllib.parse.quote(miniatura, safe='')}&mini=1"
    return {
        "id": artigo.get("article_id"),
        "titulo": artigo.get("title") or "",
        "resumo": (artigo.get("summary") or "").strip(),
        "rotulo": rotulo,
        "rotulo_pt": ROTULOS_PT.get(rotulo, rotulo),
        "miniatura": miniatura,
        "data": _data(artigo.get("create_datetime")),
        "publicado_em": artigo.get("create_datetime") or 0,
        "visualizacoes": pontos.get("view_score") or 0,
        "comentarios": pontos.get("comment_score") or 0,
        "link": SITE.format(id=artigo.get("article_id")),
    }


async def _pagina_bruta(session: aiohttp.ClientSession, quadro: int,
                        pagina: int, tamanho: int) -> dict:
    return await _pegar(session, f"article_group/BOARD/{quadro}/article/list", {
        "interaction_type_code": "VIEW,COMMENT",
        "content_yn": "N",
        "summary_yn": "Y",
        "sort_type_code": "LATEST",
        "headline_title_yn": "Y",
        "translation_yn": "N",
        "page": pagina,
        "size": tamanho,
    })


async def _todo_o_quadro_dev(session: aiohttp.ClientSession) -> list:
    """O quadro de Developer Notes inteiro, de uma vez.

    São ~130 posts desde 2019 e sai pouco mais de um por mês: cabe em duas
    requisições. Ter a lista completa é o que faz o encaixe por data funcionar
    em qualquer página do quadro principal, e não só na primeira."""
    itens, pagina = [], 1
    while pagina <= 5:
        valor = await _pagina_bruta(session, QUADRO_DEV, pagina, 100)
        lote = valor.get("list") or []
        itens += [_resumo(a, _rotulo_dev(a.get("title"))) for a in lote]
        if not lote or (valor.get("next_yn") or "N") != "Y":
            break
        pagina += 1
    return itens


async def _piso_da_pagina_anterior(session: aiohttp.ClientSession, pagina: int,
                                   tamanho: int):
    """Data do último item da página anterior do quadro principal: é onde
    termina a faixa de posts do dev que a página anterior já mostrou. None na
    primeira página ou se a Stove não responder."""
    if pagina <= 1:
        return None
    try:
        valor = await _pagina_bruta(session, QUADRO, pagina - 1, tamanho)
    except Exception:
        return None
    lote = valor.get("list") or []
    return (lote[-1].get("create_datetime") or 0) if lote else None


def _encaixar_dev(itens: list, dev: list, pagina: int, tem_mais: bool,
                  piso_anterior=None) -> list:
    """Mistura os posts do dev na página do quadro principal, por data.

    A faixa vai da data do último item desta página (inclusive) até a do
    último item da página anterior (`piso_anterior`, exclusive) — e não só
    até o primeiro item desta: o intervalo entre a última nota de uma página
    e a primeira da seguinte também é desta, senão o post do dev que caísse
    ali não aparecia em página nenhuma. Na primeira página o teto é aberto —
    o post do dev pode ser mais novo que tudo o que saiu na manutenção — e na
    última o piso também, senão sumiria post nas duas pontas. Assim as faixas
    de páginas vizinhas se encostam sem se sobrepor e nenhum post aparece
    duas vezes. Sem `piso_anterior` (a página anterior não respondeu), o teto
    volta a ser o primeiro item desta página."""
    if not itens:
        # quadro principal vazio só é "o fórum inteiro é do dev" na primeira
        # página; além do fim, devolver o quadro do dev inteiro fazia qualquer
        # `?pagina=900` traduzir os ~130 posts dele de uma vez
        return list(dev) if pagina == 1 and not tem_mais else []
    piso = itens[-1]["publicado_em"] if tem_mais else 0
    if pagina <= 1:
        def na_faixa(t):
            return t >= piso
    elif piso_anterior is not None:
        def na_faixa(t):
            return piso <= t < piso_anterior
    else:
        teto = itens[0]["publicado_em"]

        def na_faixa(t):
            return piso <= t <= teto
    juntos = itens + [d for d in dev if na_faixa(d["publicado_em"])]
    juntos.sort(key=lambda i: i["publicado_em"], reverse=True)
    return juntos


# listas sendo renovadas por trás, para dois visitantes não renovarem a mesma
_renovando = {}


async def listar(session: aiohttp.ClientSession, pagina: int = 1,
                 tamanho: int = 24, forcar: bool = False) -> dict:
    nome = f"lista_{pagina}_{tamanho}_{_provedor()}_v{VERSAO_CACHE}.json"
    if forcar:
        return await _buscar_lista(session, nome, pagina, tamanho)

    dados, idade = _ler(nome, float("inf"))
    if dados is None:
        return await _buscar_lista(session, nome, pagina, tamanho)
    if idade >= TTL_LISTA and nome not in _renovando:
        # Vencida, mas entregue na hora: quem abria a aba depois de 15 min
        # parados esperava 2–3 s pela Stove (e ~12 s numa página com título
        # inédito para traduzir). A renovação corre no loop de fundo e o
        # próximo pedido já pega a lista nova.
        tarefa = asyncio.create_task(_buscar_lista(session, nome, pagina, tamanho))
        _renovando[nome] = tarefa

        def _fim(t, nome=nome):
            _renovando.pop(nome, None)
            if not t.cancelled() and t.exception() is not None:
                print(f"⚠️  renovação da lista de notas ({nome}) falhou: {t.exception()}")
        tarefa.add_done_callback(_fim)
    return dict(dados, cache_idade=int(idade))


async def _buscar_lista(session: aiohttp.ClientSession, nome: str,
                        pagina: int, tamanho: int) -> dict:
    try:
        valor = await _pagina_bruta(session, QUADRO, pagina, tamanho)
    except Exception:
        dados, _ = _ler(nome, float("inf"))
        if dados is None:
            raise FalhaAoBuscar("sem lista em cache")
        return dict(dados, cache_idade=-1)

    itens = [_resumo(a) for a in valor.get("list") or []]
    tem_mais = (valor.get("next_yn") or "N") == "Y"

    # Developer Notes é um quadro à parte no fórum, mas na aba entra na mesma
    # lista: o "Balance Adjustment Preview" é o que muda a build de todo mundo
    # e não faz sentido ficar escondido noutra tela. Se esse quadro não
    # responder, a lista sai só com o principal em vez de dar erro.
    try:
        dev = await _todo_o_quadro_dev(session)
    except Exception:
        dev = []
    piso_anterior = await _piso_da_pagina_anterior(session, pagina, tamanho) if itens else None
    itens = _encaixar_dev(itens, dev, pagina, tem_mais, piso_anterior)

    # título e resumo no mesmo pedido: o resumo é o que a busca da aba varre, e
    # em inglês ela não achava nada do que está escrito na tela
    traduzidos = await traduzir_titulos(
        session, [i["titulo"] for i in itens] + [i["resumo"] for i in itens])
    for item, titulo_pt, resumo_pt in zip(itens, traduzidos, traduzidos[len(itens):]):
        item["titulo_original"] = item["titulo"]
        item["resumo_original"] = item["resumo"]
        item["titulo"] = titulo_pt
        item["resumo"] = resumo_pt

    dados = {
        "total": (valor.get("total") or 0) + len(dev),
        "pagina": valor.get("page") or pagina,
        "tem_mais": tem_mais,
        "itens": itens,
    }
    _gravar(nome, dados)
    return dict(dados, cache_idade=0)


class ForaDosQuadros(LookupError):
    """O post existe, mas não é das notas do Epic Seven que a aba mostra."""


def _nome_artigo(article_id: int) -> str:
    return f"artigo_{article_id}_{_provedor()}_v{VERSAO_CACHE}.json"


# O tradutor falhou e o post foi guardado em inglês: essa cópia vale só por
# alguns minutos. Com o TTL normal (12 h) uma queda de segundos do tradutor na
# hora em que a nota da semana saía deixava a nota em inglês até o dia seguinte.
TTL_SEM_TRADUCAO = 300


def _artigo_guardado(nome: str):
    """A cópia em cache do post, se ainda vale; senão None."""
    dados, idade = _ler(nome, TTL_ARTIGO)
    if dados is None or idade is None:
        return None
    if isinstance(dados, dict) and dados.get("traducao_pendente") and idade >= TTL_SEM_TRADUCAO:
        return None
    return dados


def _traducao_pendente(nome: str) -> bool:
    dados, _ = _ler(nome, float("inf"))
    return isinstance(dados, dict) and bool(dados.get("traducao_pendente"))


async def artigo(session: aiohttp.ClientSession, article_id: int,
                 forcar: bool = False) -> dict:
    """Post completo, já higienizado e (se houver tradutor) em português."""
    nome = _nome_artigo(article_id)
    if not forcar:
        if _foi_recusado(article_id):
            raise ForaDosQuadros(article_id)
        dados = _artigo_guardado(nome)
        if dados is not None:
            return dados

    async with _trava(article_id):
        if not forcar:
            dados = _artigo_guardado(nome)
            if dados is not None:
                return dados

        valor = await _pegar(session, "article", {
            "article_id": article_id,
            "interaction_type_code": "VIEW,COMMENT",
            "translation_yn": "N",
            "request_id": "CM",
        })
        # O id vem do endereço, e qualquer post da Stove (de qualquer jogo)
        # responde: sem esta conferência um visitante fazia o painel baixar,
        # traduzir e guardar para sempre o post que quisesse.
        if valor.get("board_seq") not in (QUADRO, QUADRO_DEV):
            _lembrar_recusa(article_id)
            raise ForaDosQuadros(article_id)
        _recusados.pop(article_id, None)

        conteudo_original = limpar_html(valor.get("content") or "")
        conteudo, traduzido = await traduzir_html(session, conteudo_original)
        pendente = not traduzido and _faltou_traduzir(conteudo_original)
        titulo_original = valor.get("title") or ""
        titulo_pt, = await traduzir_titulos(session, [titulo_original]) or [titulo_original]
        # o post do quadro de Developer Notes não tem etiqueta própria; o
        # `board_seq` vem na resposta e diz de qual quadro ele saiu
        rotulo = (valor.get("headline_info") or {}).get("headline_name") or ""
        if not rotulo and valor.get("board_seq") == QUADRO_DEV:
            rotulo = _rotulo_dev(titulo_original)

        dados = {
            "id": article_id,
            "titulo": titulo_pt,
            "titulo_original": titulo_original,
            "rotulo": rotulo,
            "rotulo_pt": ROTULOS_PT.get(rotulo, rotulo),
            "data": _data(valor.get("create_datetime")),
            "atualizado": _data(valor.get("update_datetime")),
            "autor": (valor.get("user_info") or {}).get("nickname") or "",
            "conteudo": conteudo,
            "conteudo_original": conteudo_original,
            "traduzido": traduzido,
            "idioma": "pt" if traduzido else "en",
            "link": SITE.format(id=article_id),
        }
        if pendente:
            # só aparece quando a tradução era para ter vindo e não veio; é o
            # que faz esta cópia vencer em TTL_SEM_TRADUCAO em vez de 12 h
            dados["traducao_pendente"] = True
        _gravar(nome, dados)
        return dados


# ------------------------------------------------------------------ agenda
# Duas conferências por dia, em horário fixo. Antes a checagem se concentrava
# na quarta — de meia em meia hora dentro de uma janela, de seis em seis fora
# dela — e o Taka pediu cadência plana (04/09/2026).
#
# Os horários não são arbitrários. A nota "(Thu) Update Content" sai na QUARTA,
# não na quinta: conferindo as datas de publicação das últimas semanas, ela
# aparece entre 17h e 19h30 no horário da Coreia (08h–10h30 UTC, 05h–07h30 em
# Brasília) — o que acontece na quinta de manhã é a manutenção que aplica o
# update, não a publicação. Então a passada das 11h UTC pega a nota da semana
# com cerca de meia hora de atraso, e a das 23h UTC cobre o resto (manutenção
# fora de hora, evento, nota de GM), que sai em qualquer dia.
HORARIOS_UTC = (11, 23)


def intervalo_de_checagem(agora=None) -> int:
    """Segundos até a próxima conferência da lista.

    Ancorado no relógio, não no "faz doze horas desde a última": o painel
    reinicia (supervisor, máquina religada) e um contador relativo iria
    escorregando para longe do horário em que a nota sai."""
    agora = agora or time.gmtime()
    passou = agora.tm_hour * 3600 + agora.tm_min * 60 + agora.tm_sec
    for hora in HORARIOS_UTC:
        falta = hora * 3600 - passou
        if falta > 0:
            return falta
    return 86400 - passou + HORARIOS_UTC[0] * 3600


async def verificar(session: aiohttp.ClientSession) -> dict:
    """Busca a lista e adianta o conteúdo do post mais recente de atualização.

    Chamado pelo agendador do painel: assim, quando alguém abre a aba, a nota
    da semana já está traduzida e em cache."""
    lista = await listar(session, pagina=1, forcar=True)
    novidades = []
    for item in lista["itens"][:3]:
        nome = _nome_artigo(item["id"])
        existia = (CACHE_DIR / nome).exists()
        # cópia guardada em inglês por falha do tradutor não conta como pronta:
        # o `artigo` tenta de novo (respeitando o TTL curto dela)
        if existia and not _traducao_pendente(nome):
            continue
        try:
            await artigo(session, item["id"])
            if not existia:
                novidades.append(item)
        except Exception:
            break
    return {"total": lista["total"], "novidades": novidades}
