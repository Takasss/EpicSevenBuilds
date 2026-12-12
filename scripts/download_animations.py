"""Espelha em disco as animacoes idle (Spine) dos personagens.

Opções: `--apenas-builds` baixa só os rigs das builds, `--forcar` rebaixa o que
já existe e `--trabalhadores` define o paralelismo.

Os rigs vem do e7codex, que republica o material do jogo ja convertido para o
formato 3.8.99 mesmo quando o original e 2.1.27 -- por isso um runtime unico le
todos. Nao da para apontar a pagina direto para la: o host de la nao manda CORS
(OPTIONS responde 403) e o CSP do painel e `connect-src 'self'`. Espelhar aqui e
o unico caminho, e de quebra a aba continua funcionando com a internet fora.

O JSON do esqueleto e guardado ja comprimido (.json.gz): sao ~1,7 MB por rig
crus contra ~250 KB, e a rota /assets/spine entrega com Content-Encoding, o que
o navegador desfaz sozinho. O .png vem como veio e ganha ao lado um .webp sem
perda (~35% menor, mesmos pixels), para onde o .atlas passa a apontar -- ver
scripts/converter_spine_webp.py. O .png fica em disco para quem ainda tem o
.atlas antigo em cache.

Rodar de novo e barato: pula o que ja esta completo em disco e o que ja esta
convertido. Com --forcar rebaixa tudo (e converte de novo).
"""
from __future__ import annotations

import argparse
import concurrent.futures
from datetime import datetime, timezone
import gzip
import json
from pathlib import Path
import sys
import time
import urllib.error
import urllib.request

try:
    from scripts import converter_spine_webp as conversor
except ImportError:  # rodado como arquivo, fora do pacote scripts
    import converter_spine_webp as conversor

ROOT = Path(__file__).resolve().parent.parent
DESTINO_RIGS = ROOT / "cache" / "assets" / "spine"
DESTINO_MANIFESTO = ROOT / "static" / "animations.json"
RIGS_DO_JOGO = ROOT / "static" / "jogo" / "spine"
INDICE = "https://e7codex.com/data/units.json"
CDN = "https://assets.e7codex.com/"
CABECALHO = {"User-Agent": "EpicSevenBuilds/1.0 (painel pessoal)"}
TENTATIVAS = 3

# Um rig por personagem: o retrato de lobby, que e o que tem `idle`. O rig de
# combate (<id>/combat) fica de fora -- e outra animacao e o dobro de disco.
def _baixar(url: str, tentativas: int = TENTATIVAS) -> bytes:
    ultimo = None
    for tentativa in range(tentativas):
        try:
            pedido = urllib.request.Request(url, headers=CABECALHO)
            with urllib.request.urlopen(pedido, timeout=120) as resposta:
                return resposta.read()
        except (urllib.error.URLError, TimeoutError, OSError) as erro:
            ultimo = erro
            if tentativa + 1 < tentativas:
                time.sleep(2 * (tentativa + 1))
    raise RuntimeError(f"{url}: {ultimo}")


def _gravar(destino: Path, conteudo: bytes) -> None:
    """Grava inteiro ou nao grava: um .png cortado pela metade trava o rig e
    nada na tela diz por que. A troca e a do conversor, que tenta de novo
    quando o painel esta entregando o arquivo naquele instante (no Windows nao
    da para trocar um arquivo aberto e a gravacao se perdia)."""
    conversor.gravar_atomico(destino, conteudo)


def gravar_manifesto(manifesto: dict, caminho: Path | None = None) -> bool:
    """Grava o manifesto so se ele mudou; devolve se gravou.

    A pagina versiona o animations.json pela data do arquivo (`?v=`) e o
    spine-stage.js guarda os enquadramentos medidos no navegador sob o
    `gerado_em`. Regravar a cada rotina com a hora nova fazia todo visitante
    baixar o manifesto de novo e perder os enquadramentos sem que rig nenhum
    tivesse mudado. Aqui o `gerado_em` anterior fica enquanto o resto do
    manifesto for igual ao que esta em disco, e ganha a hora de agora quando
    qualquer outra coisa muda (rig novo, rebaixado, convertido, skin)."""
    caminho = caminho or DESTINO_MANIFESTO
    try:
        bruto = caminho.read_bytes()
        anterior = json.loads(bruto)
    except (OSError, ValueError):
        bruto, anterior = None, None

    def resto(dados):
        return {chave: valor for chave, valor in dados.items() if chave != "gerado_em"}

    if isinstance(anterior, dict) and anterior.get("gerado_em") and resto(anterior) == resto(manifesto):
        manifesto["gerado_em"] = anterior["gerado_em"]
    else:
        manifesto["gerado_em"] = datetime.now(timezone.utc).isoformat()
    conteudo = conversor.serializar_manifesto(manifesto)
    if conteudo == bruto:
        return False
    _gravar(caminho, conteudo)
    return True


def arquivos_do_rig(rig: str, pasta_rigs: Path = DESTINO_RIGS) -> dict:
    pasta = pasta_rigs / rig
    return {"json": pasta / f"{rig}.json.gz", "atlas": pasta / f"{rig}.atlas", "png": pasta / f"{rig}.png"}


def completo(rig: str) -> bool:
    return all(caminho.exists() and caminho.stat().st_size > 0 for caminho in arquivos_do_rig(rig).values())


def baixar_rig(rig: str, caminho_json: str, caminho_atlas: str) -> tuple[str, int]:
    """Devolve (rig, bytes gravados). Levanta se qualquer peca faltar: rig pela
    metade e pior que rig ausente, porque a aba tentaria desenhar."""
    alvos = arquivos_do_rig(rig)
    base_json = CDN + caminho_json.removeprefix("assets/")
    bruto_json = _baixar(base_json)
    json.loads(bruto_json)  # recusa pagina de erro servida com status 200
    comprimido = gzip.compress(bruto_json, compresslevel=9, mtime=0)
    atlas = _baixar(CDN + caminho_atlas.removeprefix("assets/"))
    png = _baixar(base_json.removesuffix(".json") + ".png")
    _gravar(alvos["json"], comprimido)
    _gravar(alvos["atlas"], atlas)
    _gravar(alvos["png"], png)
    return rig, len(comprimido) + len(atlas) + len(png)


def ler_esqueleto(rig: str, pasta_rigs: Path = DESTINO_RIGS) -> dict | None:
    """Metadados que a aba precisa antes de montar o palco: quais animacoes de
    idle existem e o tamanho do boneco."""
    caminho = arquivos_do_rig(rig, pasta_rigs)["json"]
    try:
        with gzip.open(caminho, "rt", encoding="utf-8") as arquivo:
            dados = json.load(arquivo)
    except (OSError, ValueError):
        return None
    esqueleto = dados.get("skeleton") or {}
    animacoes = list(dados.get("animations") or {})
    if not animacoes:
        return None
    peles = dados.get("skins")
    nomes_pele = [p.get("name") for p in peles if isinstance(p, dict)] if isinstance(peles, list) else list(peles or {})
    # A caixa que o Spine gravou na exportacao enquadra o personagem. Nao da
    # para deixar o runtime calcular sozinho: ele mede os limites da ANIMACAO,
    # e esses rigs carregam dezenas de slots de efeito (a Yufine Abissal tem 152
    # slots, com "fx/" e "egoParticle" espalhados) que esticam a medida para
    # quase o dobro e deixam o personagem minusculo no meio da tela.
    return {
        "animacoes": animacoes,
        "peles": [n for n in nomes_pele if n],
        "x": round(float(esqueleto.get("x") or 0), 2),
        "y": round(float(esqueleto.get("y") or 0), 2),
        "largura": round(float(esqueleto.get("width") or 0), 2),
        "altura": round(float(esqueleto.get("height") or 0), 2),
    }


def escolher_rigs(indice: list, codigos: set[str]) -> tuple[dict, dict]:
    """Casa o codigo do heroi com o rig do indice.

    A maioria bate direto (`c1126`). Os lancamentos recentes vem com o rig
    partido e so existem como `<codigo>_1` -- Estelle, Salome, Notos, Rhianna e
    Luciella e mais nove. Sem essa segunda tentativa eles ficariam sem animacao
    a toa.
    """
    com_spine = {u["id"]: u for u in indice if u.get("kind") == "unit" and u.get("spine")}
    por_heroi = {}
    for codigo in sorted(codigos):
        for tentativa in (codigo, f"{codigo}_1"):
            if tentativa in com_spine:
                por_heroi[codigo] = tentativa
                break
    return com_spine, por_heroi, escolher_skins(com_spine, codigos)


# A Mercedes e o unico caso em que o codigo do codex nao e o nosso: la ela e
# `c1005` e o `c0002` e a "Powered up Mercedes". Sem este apelido a skin
# "Fluffy Lady" nao acharia dona.
APELIDOS_DE_CODIGO = {"c1005": "c0002"}


# Erro de digitacao do proprio codex.
CORRECOES_DE_TRAJE = {"Mysetious Transfer Student": "Mysterious Transfer Student"}

# Nome do traje em portugues. Nenhuma fonte publica isso traduzido (o codex so
# tem ingles e o catalogo oficial da Smilegate nao lista traje), entao a
# traducao e feita a mao, como a do compendio. Traje novo que nao estiver aqui
# aparece em ingles ate entrar na lista.
TRAJES_PT = {
    "Fluffy Lady": "Dama Fofinha",
    "Black-Winged Succubus": "Súcubo de Asas Negras",
    "Dark Angel": "Anjo Sombrio",
    "Distinguished Gentleman": "Cavalheiro Distinto",
    "Shore Patrol": "Patrulha da Praia",
    "Masked Gentleman": "Cavalheiro Mascarado",
    "Adorable Flower Bud": "Botão de Flor Adorável",
    "Qipao": "Qipao",
    "Azure Sea": "Mar Celeste",
    "Star of Ezera": "Estrela de Ezera",
    "Rainbow Rush": "Corrida Arco-Íris",
    "Heir of Radiance": "Herdeira do Esplendor",
    "Time Rabbit": "Coelho do Tempo",
    "Night of White Flowers": "Noite de Flores Brancas",
    "Demon Hunter": "Caçador de Demônios",
    "Afterschool Party": "Festa Depois da Aula",
    "Aloof Lifeguard": "Salva-Vidas Indiferente",
    "Bride of Roses": "Noiva das Rosas",
    "Phantom Schoolgirl": "Colegial Fantasma",
    "Sophisticated Magnate": "Magnata Sofisticado",
    "Mysterious Transfer Student": "Aluna Transferida Misteriosa",
    "Glacial Purity": "Pureza Glacial",
    "Starlight Concert": "Concerto à Luz das Estrelas",
    "Miracle Maid Kingdom": "Reino das Criadas Milagrosas",
    "Ardent Gentleman": "Cavalheiro Ardente",
    "Magical Girl D": "Garota Mágica D",
    "Beachside Merrymaker Cermia": "Cérmia Festeira da Praia",
    "Cobalt Pearl Cerise": "Cerise Pérola de Cobalto",
    "Lovely Patissiere": "Confeiteira Adorável",
    "Villainess": "Vilã",
    "Starlit Melody": "Melodia Estrelada",
    "Special Gift": "Presente Especial",
    "Gift Granny": "Vovó dos Presentes",
    "2022 E7WC": "E7WC 2022",
    "Sparkling Summer": "Verão Cintilante",
    "Wolf": "Lobo",
    "Maiden of the Fox Shrine": "Donzela do Santuário da Raposa",
    "Harmonic Conductor": "Maestrina Harmônica",
    "Pure White Heart": "Coração Puro e Branco",
    "Code Name S": "Codinome S",
    "Snow White Warmth": "Calor Branco como a Neve",
    "Heir of Holy Light": "Herdeira da Luz Sagrada",
    "Dark Monarch": "Monarca Sombrio",
    "Elegant Excursion": "Passeio Elegante",
    "Avatar of Bloodlust": "Avatar da Sede de Sangue",
    "Spring Breeze": "Brisa de Primavera",
    "Knight Commander": "Comandante dos Cavaleiros",
    "Victorious Knight": "Cavaleira Vitoriosa",
    "Energetic": "Enérgica",
    "Dark Tyrant": "Tirana Sombria",
    "Prophet of the Stars": "Profetisa das Estrelas",
    "Autumnal Beauty": "Beleza Outonal",
    "Hidden Piece": "Peça Oculta",
    "Calamity's Equilibrium": "Equilíbrio da Calamidade",
    "Victorious Night": "Noite Vitoriosa",
    "Lilac Fragrance": "Fragrância de Lilás",
    "Sentinel of Twilight": "Sentinela do Crepúsculo",
    "Sea Witch": "Bruxa do Mar",
    "Red Lotus Fighter": "Lutadora do Lótus Vermelho",
    "Serene Sea": "Mar Sereno",
}


def escolher_skins(com_spine: dict, codigos: set[str]) -> dict:
    """Trajes alternativos, que o codex publica como UNIDADE separada.

    Nao sao peles dentro do rig: nenhum dos 453 rigs carrega dois trajes -- o
    campo `peles` so tem expressao de rosto (`normal`, `angry`, `sad`...). O
    traje vem em outro esqueleto, com id `<codigo>_sNN`, atlas e textura
    proprios, e ate a caixa de exportacao e outra. Trocar de skin, portanto, e
    carregar outro rig, nao chamar um `setSkin` no runtime.
    """
    por_heroi = {}
    for uid, unidade in com_spine.items():
        variante = str(unidade.get("variant") or "")
        if not variante:
            continue
        base = str(unidade.get("base_id") or "")
        base = APELIDOS_DE_CODIGO.get(base, base)
        if base not in codigos:
            continue
        nome = str(unidade.get("name") or "").strip()
        # Em cinco entradas o codex deixou o `name` igual ao do heroi. Inventar
        # o titulo da skin seria pior do que numerar.
        if not nome or nome == str(unidade.get("hero_name") or "").strip():
            nome = ""
        nome = CORRECOES_DE_TRAJE.get(nome, nome)
        por_heroi.setdefault(base, []).append({"rig": uid, "variante": variante, "nome": nome})
    for lista in por_heroi.values():
        lista.sort(key=lambda s: s["variante"])
        for i, skin in enumerate(lista, 1):
            # A pagina escreve "Traje N" / "Outfit N" no idioma de quem ve; o
            # numero conta o padrao como 1.
            skin["numero"] = i + 1
            if skin["nome"]:
                skin["nome_pt"] = TRAJES_PT.get(skin["nome"], skin["nome"])
    return por_heroi


def rigs_do_jogo(pasta: Path = RIGS_DO_JOGO) -> dict:
    """{codigo: rig} dos rigs locais de static/jogo/spine/.

    Heroi recem-lancado pode ter o rig em static/jogo/spine/<codigo>_jogo/, so
    no servidor -- .json.gz, .atlas e as paginas .webp que o atlas cita. O
    /assets/spine do painel cai nessa pasta quando o rig nao esta no espelho.
    Rig pela metade fica de fora: o manifesto nunca promete o que a pagina nao
    carrega.
    """
    achados = {}
    if not pasta.is_dir():
        return achados
    for item in sorted(pasta.iterdir()):
        rig = item.name
        if not item.is_dir() or not rig.endswith("_jogo"):
            continue
        arquivos = arquivos_do_rig(rig, pasta)
        try:
            paginas = conversor.nomes_de_pagina(arquivos["atlas"].read_bytes())
        except (OSError, ValueError):  # atlas ilegivel derruba so este rig
            continue
        if not paginas or not arquivos["json"].is_file():
            continue
        if all((item / nome.partition("?")[0]).is_file() for nome in paginas):
            achados[rig.removesuffix("_jogo")] = rig
    return achados


def montar_manifesto(com_spine: dict, por_heroi: dict, skins: dict,
                     pasta_jogo: Path = RIGS_DO_JOGO) -> dict:
    """Le do disco, nao do indice: o manifesto so promete o que esta baixado."""
    rigs = {}
    for rig in sorted(com_spine):
        if not completo(rig):
            continue
        meta = ler_esqueleto(rig)
        if meta:
            # Vai na URL do .atlas e do .json: o /assets fica 30 dias em cache
            # pela URL, e sem isso um rig rebaixado ou convertido continuaria
            # velho no navegador e na borda.
            try:
                meta["v"] = conversor.versao_do_rig(rig, DESTINO_RIGS)
            except (OSError, ValueError):
                pass
            rigs[rig] = meta
    por_heroi = {codigo: rig for codigo, rig in por_heroi.items() if rig in rigs}
    # O rig local passa na frente do espelho: ele tem o personagem inteiro, e
    # o e7codex pode publicar so uma camada do retrato (no `X`/`X_1` ele fica
    # com o `_1`, que na Psyche sao so as asas). So apagar a pasta
    # static/jogo/spine/<codigo>_jogo quando o rig do espelho mostrar o heroi
    # inteiro.
    for codigo, rig in rigs_do_jogo(pasta_jogo).items():
        meta = ler_esqueleto(rig, pasta_jogo)
        if not meta:
            continue
        try:
            meta["v"] = conversor.versao_do_rig(rig, pasta_jogo)
        except (OSError, ValueError):
            continue
        rigs[rig] = meta
        por_heroi[codigo] = rig
    return {
        "versao": 1,
        "gerado_em": datetime.now(timezone.utc).isoformat(),
        "rigs": rigs,
        "por_heroi": dict(sorted(por_heroi.items())),
        # So entra skin cujo rig esta inteiro em disco: o manifesto nunca promete
        # o que a pagina nao conseguiria carregar.
        "skins": {codigo: [s for s in lista if s["rig"] in rigs]
                  for codigo, lista in sorted(skins.items())
                  if any(s["rig"] in rigs for s in lista)},
    }


def somar_rigs_do_jogo(caminho: Path | None = None, pasta_jogo: Path | None = None) -> int:
    """Poe os rigs locais (static/jogo/spine) no manifesto que ja esta em
    disco, sem rede.

    O manifesto no ar e regravado so pela rotina do servidor (o publicar.py
    nao envia o static/animations.json), e a rotina depende do indice do
    e7codex. Isto roda logo depois de por um rig novo na pasta do servidor e
    tambem quando o e7codex esta fora, para o rig local nao esperar a proxima
    rotina boa. Devolve quantos rigs locais ficaram no manifesto.
    """
    caminho = caminho or DESTINO_MANIFESTO
    pasta_jogo = pasta_jogo or RIGS_DO_JOGO
    try:
        manifesto = json.loads(caminho.read_bytes())
    except (OSError, ValueError):
        manifesto = {"versao": 1, "rigs": {}, "por_heroi": {}, "skins": {}}
    rigs, por_heroi = manifesto.setdefault("rigs", {}), manifesto.setdefault("por_heroi", {})
    achados = 0
    for codigo, rig in rigs_do_jogo(pasta_jogo).items():
        meta = ler_esqueleto(rig, pasta_jogo)
        if not meta:
            continue
        try:
            meta["v"] = conversor.versao_do_rig(rig, pasta_jogo)
        except (OSError, ValueError):
            continue
        rigs[rig] = meta
        por_heroi[codigo] = rig
        achados += 1
    manifesto["por_heroi"] = dict(sorted(por_heroi.items()))
    gravar_manifesto(manifesto, caminho)
    return achados


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apenas-builds", action="store_true",
                        help="so os personagens que aparecem em static/samuh-builds.json")
    parser.add_argument("--forcar", action="store_true", help="rebaixa o que ja esta em disco")
    parser.add_argument("--trabalhadores", type=int, default=4, help="downloads simultaneos (padrao 4)")
    parser.add_argument("--so-jogo", action="store_true",
                        help="so soma ao manifesto os rigs de static/jogo/spine, sem rede")
    args = parser.parse_args()
    if args.so_jogo:
        print(f"{somar_rigs_do_jogo()} rig(s) locais no manifesto")
        return 0

    from e7 import e7_optimizer as motor
    catalogo = motor.get_herodata()
    if not catalogo:
        print("Catalogo de herois indisponivel em cache/herodata.json", file=sys.stderr)
        return 1
    codigos = {info["code"] for info in catalogo.values() if info.get("code")}

    # O herodata e do fribbels e atrasa (parado de 03/09 a 17/09/2026, sem a
    # Haru que saiu no dia). Quem so esta no compendio ou so foi anunciado
    # ficava de fora daqui e aparecia na aba com arte parada, sem o
    # visualizador ao vivo que todo o resto do elenco tem. A mesma soma que o
    # admin.py faz para montar o indice.
    from e7 import e7_codex
    antes = len(codigos)
    codigos |= e7_codex.codigos_de_heroi()
    if len(codigos) > antes:
        print(f"{len(codigos) - antes} heroi(s) fora do herodata somados do compendio")

    print("Lendo o indice de rigs...")
    try:
        indice = json.loads(_baixar(INDICE))
    except (RuntimeError, ValueError) as erro:
        # Sem o indice nao da para remontar o manifesto do e7codex, mas o rig
        # local nao depende dele.
        print(f"Indice do e7codex indisponivel ({erro}); so os rigs locais entram", file=sys.stderr)
        print(f"{somar_rigs_do_jogo()} rig(s) locais no manifesto")
        return 1
    com_spine, por_heroi, skins = escolher_rigs(indice, codigos)
    print(f"{len(com_spine)} rigs no indice; {len(por_heroi)} de {len(codigos)} herois do catalogo tem rig")

    if args.apenas_builds:
        try:
            snapshot = json.loads((ROOT / "static" / "samuh-builds.json").read_text(encoding="utf-8"))
            desejados = {por_heroi[c] for c in snapshot.get("personagens", {}) if c in por_heroi}
        except (OSError, ValueError):
            print("Snapshot de builds ilegivel; use sem --apenas-builds", file=sys.stderr)
            return 1
    else:
        desejados = set(com_spine)

    pendentes = sorted(desejados if args.forcar else {r for r in desejados if not completo(r)})
    print(f"{len(desejados)} rigs no alvo, {len(pendentes)} a baixar")
    if not pendentes:
        print("Nada a baixar.")

    baixados = bytes_totais = 0
    falhas = []
    with concurrent.futures.ThreadPoolExecutor(max(1, args.trabalhadores)) as executor:
        trabalhos = {
            executor.submit(baixar_rig, rig, com_spine[rig]["spine"][0]["json"], com_spine[rig]["spine"][0]["atlas"]): rig
            for rig in pendentes
        }
        for concluido in concurrent.futures.as_completed(trabalhos):
            rig = trabalhos[concluido]
            try:
                _, tamanho = concluido.result()
            except Exception as erro:  # nao derruba o lote inteiro por um rig
                falhas.append(rig)
                print(f"  falhou {rig}: {erro}", file=sys.stderr)
                continue
            baixados += 1
            bytes_totais += tamanho
            if baixados % 10 == 0 or baixados == len(pendentes):
                print(f"  {baixados}/{len(pendentes)} rigs · {bytes_totais / 1048576:.0f} MB")

    # Todo rig inteiro em disco, nao so os de agora: o que ja esta convertido
    # sai na hora, e um lote interrompido termina aqui.
    prontos = sorted(r for r in com_spine if completo(r))
    print(f"Convertendo texturas para WebP sem perda ({len(prontos)} rigs, os prontos sao pulados)...")
    conversoes = conversor.converter_rigs(prontos, DESTINO_RIGS, trabalhadores=max(1, args.trabalhadores),
                                          progresso=print)
    novos = sum(1 for r in conversoes if r["estado"] == "convertido")
    sem_webp = [r["rig"] for r in conversoes if r["estado"] == "falhou"]
    print(f"{novos} textura(s) convertida(s)")
    if sem_webp:
        # Nao derruba a etapa: o rig continua funcionando com o .png.
        print(f"{len(sem_webp)} rig(s) seguem em PNG: {', '.join(sem_webp[:10])}", file=sys.stderr)

    print("Montando o manifesto (le cada esqueleto do disco)...")
    manifesto = montar_manifesto(com_spine, por_heroi, skins)
    mudou = gravar_manifesto(manifesto, DESTINO_MANIFESTO)
    em_disco = sum(f.stat().st_size for f in DESTINO_RIGS.rglob("*") if f.is_file())
    print(f"{len(manifesto['rigs'])} rigs prontos, {len(manifesto['por_heroi'])} herois com animacao")
    print(f"{em_disco / 1073741824:.2f} GB em {DESTINO_RIGS}")
    print(f"Manifesto em {DESTINO_MANIFESTO}" + ("" if mudou else " (sem mudanca, arquivo mantido)"))
    if falhas:
        print(f"{len(falhas)} rigs falharam; rode de novo para tentar so eles: {', '.join(falhas[:10])}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
