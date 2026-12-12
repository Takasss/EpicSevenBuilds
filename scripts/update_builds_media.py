"""Gera o índice leve de mídias de Builds a partir do catálogo do E7 Codex.

Lê o units.json do E7 Codex.
O índice de origem está em https://e7codex.com/data/units.json.
Sem opções, atualiza apenas o índice. --miniaturas prepara capas e espelha os
vídeos de ilustração; o navegador carrega a animação completa apenas no clique.
"""
import argparse
import glob
import json
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
# A rotina chama como módulo do pacote scripts; rodado como arquivo, a raiz
# do projeto não entra no caminho sozinha.
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
from e7 import e7_atomico  # noqa: E402
from e7 import e7_codex  # noqa: E402
INDICE_REMOTO = "https://e7codex.com/data/units.json"
NAVEGADOR = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
             "(KHTML, like Gecko) Chrome/140.0 Safari/537.36")
# Ligado por --refazer: sem isso o preparo pula tudo que já existe em disco, e
# uma mudança de resolução ou de qualidade não alcançaria os arquivos antigos.
REFAZER = False


def ler(nome):
    return json.loads((ROOT / nome).read_text(encoding="utf-8"))


def caminho(valor, video=False):
    # O índice usa WebM com ?v=timestamp em algumas ilustrações. Aceita apenas
    # esses caminhos de assets e sua versão; nunca URLs ou travessia de pasta.
    extensoes = r"png|jpg|webp|webm|mp4" if video else r"png|jpg|webp"
    if not isinstance(valor, str) or not re.fullmatch(
            rf"assets/[\w/-]+\.(?:{extensoes})(?:\?v=\d+)?", valor):
        return None
    return valor.removeprefix("assets/")


def eh_video(arquivo):
    return urlsplit(arquivo).path.endswith((".webm", ".mp4"))


def nome_video(arquivo):
    url = urlsplit(arquivo)
    versao = "_" + url.query.replace("=", "") if url.query else ""
    return "builds_video_" + re.sub(r"\W+", "_", url.path.rsplit(".", 1)[0]) + versao + Path(url.path).suffix


def nome_miniatura(arquivo):
    """Nome local estável para o primeiro plano de uma animação.

    Vem do caminho inteiro, não do nome do arquivo: `intimacy.webp` se repete em
    todo herói e só a pasta distingue um do outro.
    """
    url = urlsplit(arquivo)
    versao = "_" + url.query.replace("=", "") if url.query else ""
    return "builds_frame_" + re.sub(r"\W+", "_", url.path.rsplit(".", 1)[0]) + versao + ".webp"


def versao_1x(caminho: Path) -> Path:
    """Irmã pequena de uma arte local, para tela de densidade simples."""
    return caminho.with_name(caminho.stem + "_1x" + caminho.suffix)


def versao_leve_video(caminho: Path) -> Path:
    """Irmã de 1280 px de uma ilustração em vídeo."""
    return caminho.with_name(caminho.stem + "_1280.webm")


def aplicar_artefatos_oficiais(herois):
    oficial = ler("data/timeline_official.json")
    # Dono que ainda não está nos dados oficiais (a Cecília Coelhinha Maid, dona
    # do Serviço Oculto) é achado pelo apelido no compêndio ou nos anunciados do
    # e7codex — a mesma reserva da Linha do Tempo. Sem isto a ficha dela saía
    # sem o artefato associado.
    por_apelido = {}
    for arquivo, chave in (("cache/codex/lancamentos.json", "apelido"), ("cache/codex/herois.json", "_id")):
        try:
            itens = ler(arquivo).get("itens") or {}
        except (OSError, ValueError):
            continue
        por_apelido.update({f[chave]: c for c, f in itens.items() if f.get(chave)})
    for artefato in oficial["artefatos"].values():
        apelido = artefato.get("heroi")
        heroi = oficial["herois"].get(apelido) or (
            {"codigo": por_apelido[apelido]} if apelido in por_apelido else None)
        if not heroi:
            continue
        codigo = artefato["codigo"]
        # carta da pasta de imagens; sem ela, a de static/artefatos (só no
        # servidor)
        carta = f"/assets/icons/arti_db_{codigo}.webp"
        if not (ROOT / "cache" / "assets" / f"arti_db_{codigo}.webp").is_file() and \
                (ROOT / "static" / "artefatos" / f"arti_db_{codigo}.webp").is_file():
            carta = f"/static/artefatos/arti_db_{codigo}.webp"
        midia = herois.setdefault(heroi["codigo"], {})
        associados = midia.setdefault("artefatos", [])
        for existente in associados:
            if existente.get("codigo") == codigo or existente.get("nome") == artefato["nome"]:
                existente.update(codigo=codigo, nome_pt=artefato["nome_pt"])
                break
        else:
            associados.append({
                "codigo": codigo, "nome": artefato["nome"],
                "nome_pt": artefato["nome_pt"], "raridade": artefato["raridade"],
                "arte_local": carta,
            })


def gerar(indice):
    unidades = {u["id"]: u for u in indice if u.get("kind") == "unit"}
    artes = ler("cache/codex/artefatos.json")["itens"]
    por_id = {a.get("id"): (codigo, a) for codigo, a in artes.items() if a.get("id")}
    # O artefato recém-lançado é gravado no compêndio com `id` vazio, então o
    # casamento por id erra justamente nele — e sem código o cartão perde o
    # link "Ver efeitos do artefato" e o nome em português. O nome resolve:
    # é o mesmo texto em inglês nas duas pontas.
    por_nome_art = {(a.get("name") or "").strip(): (codigo, a)
                    for codigo, a in artes.items() if (a.get("name") or "").strip()}
    nomes = ler("cache/codex/nomes_pt.json").get("artefatos", {})
    herois = ler("cache/herodata.json")["data"]
    # O herodata é do fribbels e atrasa (parado de 03/09 a 17/09/2026, sem a
    # Haru que saiu no dia). Sem esta soma, o herói recém-lançado ficava sem
    # galeria e sem o artefato associado na ficha. Mesma união que o admin.py
    # faz para montar o índice e o download_animations.py para os rigs.
    codigos = {h["code"] for h in herois.values() if h.get("code")}
    codigos |= e7_codex.somar_codigos_de_heroi(
        ler("cache/codex/herois.json")["itens"], ler("cache/codex/lancamentos.json")["itens"],
        ler("data/timeline_official.json"))
    resultado = {}
    for codigo in sorted(codigos):
        # Rigs recentes usam _1. O registro sem sufixo pode ser apenas cenário.
        opcoes = [unidades[k] for k in (codigo, codigo + "_1") if k in unidades]
        unidade = next((u for u in opcoes if u.get("spine")), opcoes[0] if opcoes else {})
        if not unidade:
            continue
        midia = {"pose": caminho(unidade.get("pose")), "habilidades": []}
        poster = ROOT / "cache" / "assets" / f"builds_pose_{codigo}.webp"
        if poster.is_file():
            midia["pose_local"] = f"/assets/icons/{poster.name}"
            if versao_1x(poster).is_file():
                midia["pose_local_1x"] = f"/assets/icons/{versao_1x(poster).name}"
        for arquivo in unidade.get("skills", []):
            url = caminho(arquivo)
            numero = re.search(r"_(\d+)(?:_[\w-]+)?\.webp$", arquivo)
            if url:
                midia["habilidades"].append({"arquivo": url, "numero": int(numero[1]) if numero else None})
        if caminho(unidade.get("intimacy"), video=True):
            midia["ilustracao"] = caminho(unidade["intimacy"], video=True)
            if eh_video(midia["ilustracao"]):
                midia["ilustracao_tipo"] = "video"
                video_local = ROOT / "cache" / "assets" / nome_video(midia["ilustracao"])
                if video_local.is_file():
                    # a versão de 1280 px, quando já existe, no lugar da original
                    leve = versao_leve_video(video_local)
                    escolhido = leve if leve.is_file() else video_local
                    midia["ilustracao_local"] = f"/assets/icons/{escolhido.name}"
        # Um mapa só, do arquivo animado para o quadro parado dele. Só entra o
        # que já existe em disco: o indice nunca promete arquivo que falta.
        miniaturas, pequenas = {}, {}
        for animado in [h["arquivo"] for h in midia["habilidades"]] + [midia.get("ilustracao")]:
            if not animado:
                continue
            local = ROOT / "cache" / "assets" / nome_miniatura(animado)
            if local.is_file():
                miniaturas[animado] = f"/assets/icons/{local.name}"
                if versao_1x(local).is_file():
                    pequenas[animado] = f"/assets/icons/{versao_1x(local).name}"
        if miniaturas:
            midia["miniaturas"] = miniaturas
        if pequenas:
            midia["miniaturas_1x"] = pequenas
        associados = []
        for art in unidade.get("signature_artifacts", []):
            chave, local = por_id.get(art.get("id")) \
                or por_nome_art.get((art.get("name") or "").strip(), (None, {}))
            if not caminho(art.get("art_full")):
                continue
            associado = {"codigo": chave, "nome": local.get("name") or art["name"],
                                "nome_pt": nomes.get(chave, ""), "raridade": art.get("rarity"),
                                "arte": caminho(art["art_full"])}
            for arquivo in (f"arti_{art['id']}.webp", f"arti_db_{chave}.webp" if chave else ""):
                if arquivo and (ROOT / "cache" / "assets" / arquivo).is_file():
                    associado["arte_local"] = f"/assets/icons/{arquivo}"
                    break
            associados.append(associado)
        # O compêndio local também possui a associação, inclusive em heróis antigos.
        if not associados:
            for chave, art in artes.items():
                if isinstance(art.get("hero"), dict) and art["hero"].get("id") == codigo and art.get("id"):
                    associados.append({"codigo": chave, "nome": art["name"], "nome_pt": nomes.get(chave, ""),
                                        "raridade": art.get("rarity"), "arte_local": f"/assets/icons/arti_{art['id']}.webp",
                                        "arte": f"_artifacts/{art['id']}_fu.png"})
        if associados:
            midia["artefatos"] = associados
        resultado[codigo] = midia
    aplicar_artefatos_oficiais(resultado)
    return {"versao": 1, "fonte": "https://e7codex.com/", "herois": resultado}


# A caixa da arte na ficha mede cerca de 500x540 (proporção 0,93). Com
# `object-fit: contain`, pose mais deitada que isso encaixa pela LARGURA e sobra
# altura vazia: o personagem aparece menor que os vizinhos. A Aramintha Lâmina
# de Prata exporta 3711x2563 e pintava 64% da altura da caixa — um terço menor
# que a do Cidd ao lado. Apertando toda pose em 0,80 ou menos, o encaixe passa a
# ser sempre pela altura e as 384 ficam do mesmo tamanho na tela.
ALVO_PROPORCAO = 0.80


def apertar(imagem):
    """Corta a pose deitada na horizontal, na janela com mais desenho.

    Centralizar às cegas cortaria o corpo de quem está de lado. Somando o alfa
    por coluna e escolhendo a janela de maior massa, o que fica de fora é rastro
    de efeito e ponta de arma: nas 42 poses afetadas essa janela guarda de 89% a
    100% do desenho, com mediana de 98%.
    """
    from PIL import Image

    largura, altura = imagem.size
    limite = int(altura * ALVO_PROPORCAO)
    if largura <= limite:
        return imagem
    # Perfil em baixa resolução: a janela não precisa de precisão de pixel.
    amostra = imagem.resize((min(400, largura), 1), Image.Resampling.BOX).split()[-1]
    colunas = list(amostra.getdata())
    escala = len(colunas) / largura
    passo = max(1, int(limite * escala))
    acumulado, soma = [0], 0
    for v in colunas:
        soma += v
        acumulado.append(soma)
    melhor, nota = 0, -1
    for inicio in range(0, len(colunas) - passo + 1):
        atual = acumulado[inicio + passo] - acumulado[inicio]
        if atual > nota:
            melhor, nota = inicio, atual
    esquerda = min(largura - limite, max(0, round(melhor / escala)))
    return imagem.crop((esquerda, 0, esquerda + limite, altura))


def preparar_artes(manifesto):
    from PIL import Image

    def baixar(codigo, midia):
        destino = ROOT / "cache" / "assets" / f"builds_pose_{codigo}.webp"
        if (destino.is_file() and not REFAZER) or not midia.get("pose"):
            return True
        # Um arquivo temporário por download; só publica imagens validadas e prontas.
        with tempfile.TemporaryDirectory(prefix="builds-arte-") as tmp:
            origem = Path(tmp) / "pose.png"
            try:
                subprocess.run(["curl.exe", "--silent", "--show-error", "--fail", "--location",
                                "--max-time", "40", "--retry", "1", "--user-agent", "Mozilla/5.0",
                                "https://e7codex.com/assets/" + midia["pose"], "--output", str(origem)],
                               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                with Image.open(origem) as im:
                    im = apertar(im.convert("RGBA"))
                    # A fonte chega em 2125x3120. O painel da arte mede cerca de
                    # 610x680 CSS, o que dá 1220x1360 numa tela de densidade
                    # dupla: 1400x1700 cobre isso com folga e ainda economiza
                    # três quartos do arquivo original.
                    im.thumbnail((1400, 1700), Image.Resampling.LANCZOS)
                    temporario = destino.with_suffix(".tmp")
                    im.save(temporario, "WEBP", quality=90, method=6)
                    temporario.replace(destino)
                return True
            except (OSError, ValueError, subprocess.SubprocessError):
                print(f"Sem arte local: {codigo}; mantida a fonte remota", flush=True)
                return False

    itens = manifesto["herois"]
    with ThreadPoolExecutor(max_workers=6) as pool:
        futuros = [pool.submit(baixar, c, m) for c, m in itens.items()]
        for i, futuro in enumerate(as_completed(futuros), 1):
            futuro.result()
            if i % 40 == 0 or i == len(futuros):
                print(f"Artes preparadas: {i}/{len(futuros)}", flush=True)


def preparar_miniaturas(manifesto, ffmpeg=None):
    """Guarda um quadro parado de cada animação para servir de capa na galeria.

    O primeiro quadro não serve: quase toda cena de habilidade abre em preto ou
    num clarão branco. Aqui alguns instantes do meio são pontuados pelo desvio
    padrão do brilho e vence o mais cheio de detalhe — que é o auge da cena.

    As capas são geradas em 960 px, com versão reduzida de 480 px depois.
    Vídeos de ilustração também ficam em disco. Arquivo pronto não é rebaixado.
    """
    from PIL import Image, ImageStat

    def melhor_quadro(imagem):
        total = getattr(imagem, "n_frames", 1)
        if total <= 1:
            return imagem.convert("RGBA")
        # Ignora as pontas: entrada e saída da cena são as partes vazias.
        candidatos = sorted({max(0, min(total - 1, round(total * f))) for f in (.3, .4, .5, .6, .7)})
        escolhido, melhor = None, -1
        for i in candidatos:
            imagem.seek(i)
            quadro = imagem.convert("RGBA")
            fundo = Image.new("RGBA", quadro.size, (0, 0, 0, 255))
            nota = ImageStat.Stat(Image.alpha_composite(fundo, quadro).convert("L")).stddev[0]
            if nota > melhor:
                escolhido, melhor = quadro, nota
        return escolhido

    def baixar(arquivo):
        destino = ROOT / "cache" / "assets" / nome_miniatura(arquivo)
        video = eh_video(arquivo)
        video_local = ROOT / "cache" / "assets" / nome_video(arquivo) if video else None
        if destino.is_file() and not REFAZER and (not video or video_local.is_file()):
            return True
        with tempfile.TemporaryDirectory(prefix="builds-quadro-") as tmp:
            origem = Path(tmp) / ("animacao" + Path(urlsplit(arquivo).path).suffix)
            try:
                if video and video_local.is_file() and not REFAZER:
                    origem = video_local
                else:
                    subprocess.run(["curl.exe", "--silent", "--show-error", "--fail", "--location",
                                    "--max-time", "90", "--retry", "1", "--user-agent", "Mozilla/5.0",
                                    "https://e7codex.com/assets/" + arquivo, "--output", str(origem)],
                                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                if video:
                    conversor = ffmpeg or shutil.which("ffmpeg")
                    if not conversor:
                        raise ValueError("Use --ffmpeg para preparar capas WebM/MP4")
                    frame = Path(tmp) / "quadro.png"
                    subprocess.run([conversor, "-hide_banner", "-loglevel", "error", "-y", "-i", str(origem),
                                    "-vf", "thumbnail=60,scale=960:-1", "-frames:v", "1", str(frame)],
                                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=60)
                    with Image.open(frame) as im:
                        quadro = im.convert("RGBA")
                    if origem != video_local:
                        temporario_video = video_local.with_suffix(".tmp")
                        shutil.copyfile(origem, temporario_video)
                        temporario_video.replace(video_local)
                else:
                    with Image.open(origem) as animada:
                        quadro = melhor_quadro(animada)
                # O quadro nasce em 1580x720. O cartão mede no máximo uns
                # 330 CSS de largura, o que pede 990 numa tela de densidade
                # tripla — 960 cobre qualquer caso que exista.
                quadro.thumbnail((960, 960), Image.Resampling.LANCZOS)
                temporario = destino.with_suffix(".tmp")
                quadro.save(temporario, "WEBP", quality=90, method=6)
                temporario.replace(destino)
                return True
            except (OSError, ValueError, subprocess.SubprocessError):
                print(f"Sem miniatura: {arquivo}; o cartao usa a pose do heroi", flush=True)
                return False

    animados = []
    for midia in manifesto["herois"].values():
        animados += [h["arquivo"] for h in midia.get("habilidades", [])]
        if midia.get("ilustracao"):
            animados.append(midia["ilustracao"])
    with ThreadPoolExecutor(max_workers=4) as pool:
        futuros = [pool.submit(baixar, a) for a in animados]
        for i, futuro in enumerate(as_completed(futuros), 1):
            futuro.result()
            if i % 25 == 0 or i == len(futuros):
                print(f"Miniaturas preparadas: {i}/{len(futuros)}", flush=True)


def preparar_videos_leves(ffmpeg=None):
    """Recodifica cada ilustração em vídeo para 1280 px de largura.

    A fonte chega em 2366x1080 e até 23 MB, para um quadro que a ficha mostra
    com no máximo ~1000 px de largura. Com autoplay, o navegador puxa o arquivo
    inteiro por um pedido Range, que no servidor segura uma thread do
    waitress enquanto os bytes saem pelo upload. A original fica em disco; o
    índice aponta para a leve quando ela existe.
    """
    conversor = ffmpeg or shutil.which("ffmpeg")
    if not conversor:
        print("Sem FFmpeg: ilustrações em vídeo continuam no tamanho original", flush=True)
        return
    feitas = 0
    for f in sorted(glob.glob(str(ROOT / "cache" / "assets" / "builds_video_*"))):
        original = Path(f)
        if (original.suffix not in (".webm", ".mp4") or original.stem.endswith("_1280")
                or ".tmp" in original.name):
            continue
        leve = versao_leve_video(original)
        if leve.is_file() and not REFAZER:
            continue
        temporario = leve.with_name(leve.stem + ".tmp.webm")
        try:
            subprocess.run([conversor, "-hide_banner", "-loglevel", "error", "-y", "-i", str(original),
                            "-vf", "scale='min(1280,iw)':-2",
                            "-c:v", "libvpx-vp9", "-crf", "34", "-b:v", "0", "-row-mt", "1",
                            "-deadline", "good", "-cpu-used", "4",
                            "-c:a", "libopus", "-b:a", "64k", str(temporario)],
                           check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, timeout=1800)
            # só vale se ficou menor; senão a original segue sendo a servida
            if temporario.stat().st_size < original.stat().st_size:
                temporario.replace(leve)
                feitas += 1
                print(f"Vídeo leve: {leve.name} ({original.stat().st_size:,} -> {leve.stat().st_size:,} bytes)", flush=True)
            else:
                temporario.unlink()
        except (OSError, subprocess.SubprocessError):
            temporario.unlink(missing_ok=True)
            print(f"Sem versão leve do vídeo: {original.name}", flush=True)
    print(f"Vídeos leves gerados: {feitas}", flush=True)


def preparar_reduzidas():
    """Gera a irmã pequena de cada arte local, a partir do arquivo já em disco.

    As grandes existem para tela de densidade dupla: a pose sai em 1400x1700 e
    a capa de animação em 960. Numa tela comum isso é o dobro do necessário e
    vira só peso. Com as duas no índice, o `srcset` deixa o navegador escolher —
    quem tem tela comum baixa menos do que baixava antes desta mudança.

    Reduzir a partir da cópia local evita baixar a fonte de novo: o original já
    passou por aqui, e encolher 1400 para 700 não perde nada visível.
    """
    from PIL import Image

    alvos = [(Path(f), 700) for f in sorted(glob.glob(str(ROOT / "cache" / "assets" / "builds_pose_*.webp")))]
    alvos += [(Path(f), 480) for f in sorted(glob.glob(str(ROOT / "cache" / "assets" / "builds_frame_*.webp")))]
    feitas = 0
    for grande, largura in alvos:
        if grande.stem.endswith("_1x"):
            continue
        pequena = versao_1x(grande)
        if pequena.is_file() and not REFAZER:
            continue
        try:
            with Image.open(grande) as im:
                copia = im.convert("RGBA")
            if copia.width <= largura:
                # Fonte pequena demais para render duas versões: o `srcset` fica
                # de fora e o navegador usa a única que existe.
                continue
            copia.thumbnail((largura, largura * 4), Image.Resampling.LANCZOS)
            temporario = pequena.with_suffix(".tmp")
            copia.save(temporario, "WEBP", quality=86, method=6)
            temporario.replace(pequena)
            feitas += 1
        except (OSError, ValueError):
            print(f"Sem versao reduzida: {grande.name}", flush=True)
    print(f"Versoes reduzidas geradas: {feitas}", flush=True)


def gravar_indice(saida, destino=None) -> bool:
    """Grava o índice só se ele mudou; devolve se gravou.

    A página versiona o builds-media.json pela data do arquivo (`?v=`): gravar
    de novo o mesmo conteúdo a cada rotina fazia todo visitante baixar o índice
    outra vez sem nada novo. E a gravação é inteira ou não acontece: o texto é
    codificado antes (surrogate solto não trunca mais o arquivo), vai para um
    temporário e troca de lugar, com nova tentativa se o painel estiver
    entregando o arquivo naquele instante."""
    destino = Path(destino) if destino else ROOT / "static" / "builds-media.json"
    conteudo = e7_atomico.codificar_json(saida, separators=(",", ":")) + b"\n"
    try:
        if destino.read_bytes() == conteudo:
            return False
    except OSError:
        pass
    destino.parent.mkdir(parents=True, exist_ok=True)
    temporario = destino.with_name(f"{destino.name}.{secrets.token_hex(4)}.tmp")
    try:
        temporario.write_bytes(conteudo)
        e7_atomico.substituir(temporario, destino)
    finally:
        temporario.unlink(missing_ok=True)
    return True


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("indice", type=Path, nargs="?",
                        help="cópia local do units.json; sem isso baixa do e7codex")
    parser.add_argument("--artes", action="store_true", help="baixa e otimiza as poses para servir localmente; requer Pillow")
    parser.add_argument("--miniaturas", action="store_true", help="baixa cada animação uma vez e guarda um quadro dela como capa; requer Pillow")
    parser.add_argument("--refazer", action="store_true", help="refaz o que já está em disco, para aplicar nova resolução ou qualidade")
    parser.add_argument("--reduzidas", action="store_true", help="gera só as versões de tela comum, a partir das artes já baixadas")
    parser.add_argument("--ffmpeg", help="executável FFmpeg para preparar capas de ilustrações em vídeo")
    args = parser.parse_args()
    REFAZER = args.refazer
    if args.indice:
        catalogo = json.loads(args.indice.read_text(encoding="utf-8"))
    else:
        # Sem caminho, busca sozinho — é o que permite a rotina diária rodar
        # isto sem ninguém baixar o índice à mão. O host recusa sem
        # User-Agent de navegador (403).
        import urllib.request
        pedido = urllib.request.Request(INDICE_REMOTO, headers={"User-Agent": NAVEGADOR})
        with urllib.request.urlopen(pedido, timeout=120) as resposta:
            catalogo = json.loads(resposta.read())
    saida = gerar(catalogo)
    if args.artes:
        preparar_artes(saida)
    if args.miniaturas:
        preparar_miniaturas(saida, args.ffmpeg)
        preparar_videos_leves(args.ffmpeg)
    if args.artes or args.miniaturas or args.reduzidas:
        preparar_reduzidas()
        saida = gerar(catalogo)
    destino = ROOT / "static" / "builds-media.json"
    mudou = gravar_indice(saida, destino)
    print(f"{len(saida['herois'])} personagens; {destino.stat().st_size:,} bytes"
          + ("" if mudou else " (sem mudança, arquivo mantido)"))
