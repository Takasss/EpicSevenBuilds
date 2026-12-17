"""Publica no servidor de produção o que está commitado.

Sem opção, só mostra o que mudaria. Com `--enviar`, faz backup do que está no
ar, envia e reinicia o painel.

O servidor não tem git. Este script faz o papel do `git pull`: o servidor
guarda em `.publicado` o commit que está no ar, e a publicação envia só o que
mudou desse commit até o HEAD. O que sai é o conteúdo do commit, nunca a cópia
de trabalho, então mudança sem commit não vai junto por engano.

Antes de escrever um arquivo, a cópia do servidor é comparada com a versão
publicada da última vez. Se alguém mexeu nele lá (ou uma rotina do servidor o
regravou), o arquivo fica de fora e aparece como CONFLITO, e a próxima
publicação tenta de novo. `--forcar caminho` passa por cima.

Onde fica o servidor vem de `.publicar.json` na raiz (fora do git):

    {"host": "usuario@endereco", "chave": "~/.ssh/arquivo", "pasta": "<pasta do site no servidor>",
     "url": "https://site/", "backups": "<pasta de backups neste PC>"}

Com `"host": "local"` (sem `chave`), o script roda no próprio servidor e
escreve direto na pasta, sem SSH. É o modo do deploy automático
(`scripts/deploy_auto.py`), que roda num clone do repositório no servidor.
"""
import argparse
import io
import json
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from datetime import datetime
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
# repositório de onde sai o que é publicado (--repo; padrão: este)
REPO = RAIZ
# arquivo do servidor com o commit no ar (--marca; o repositório privado usa outro)
MARCA = ".publicado"

# Rastreados no git, mas regravados por rotinas do próprio servidor: a cópia de
# lá é a que vale.
GERADOS_NO_SERVIDOR = {"static/animations.json", "static/builds-media.json"}
# o que os comandos remotos escrevem para este script ler
SOBROU = "_PUB_SOBROU_"
DERRUBADOS = "_PUB_DERRUBADOS_"

# Texto sai com fim de linha do Windows, como os arquivos que já estão lá
# (.cmd e .bat com LF quebram no cmd).
TEXTO = {".py", ".js", ".cjs", ".css", ".html", ".json", ".md", ".txt", ".cmd", ".bat",
         ".vbs", ".ps1", ".example", ".gitignore", ".svg", ".toml", ".cfg", ".ini"}


def git(*args, binario=False):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], cwd=REPO, capture_output=True)
    if r.returncode:
        raise SystemExit(f"git {' '.join(args)}: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout if binario else r.stdout.decode("utf-8")


def no_commit(commit, caminho):
    """Conteúdo do arquivo no commit, ou None se ele não existe lá."""
    r = subprocess.run(["git", "cat-file", "blob", f"{commit}:{caminho}"], cwd=REPO, capture_output=True)
    return None if r.returncode else r.stdout


def igual(a, b):
    if a is None or b is None:
        return a is b
    return a.replace(b"\r\n", b"\n") == b.replace(b"\r\n", b"\n")


# o mesmo formato que o admin.py aceita para mostrar na aba Sobre (_VERSAO_VALIDA)
VERSAO_VALIDA = re.compile(r"\d{1,4}\.\d{1,4}(?:\.\d{1,4})?")


def texto_de_versao(bruto):
    """Conteúdo do VERSION aceitando BOM do UTF-8 e UTF-16, que o PowerShell
    5.1 grava sem pedir (igual ao `_texto_de_versao` do admin.py)."""
    if bruto[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return bruto.decode("utf-16", "replace").strip()
    return bruto.decode("utf-8-sig", "replace").strip()


def versao_do_commit(commit):
    """Número do arquivo VERSION naquele commit (None se o commit não o tiver,
    como os anteriores a 10/12/2026)."""
    r = subprocess.run(["git", "show", f"{commit}:VERSION"], cwd=REPO, capture_output=True)
    return texto_de_versao(r.stdout) if r.returncode == 0 else None


def resultado_do_reinicio(saida):
    """(derrubados, falharam) lidos da saída do comando que derruba o painel;
    None quando a linha não veio (o comando nem rodou)."""
    achado = re.search(rf"{DERRUBADOS}=(\d+) falharam=(\d+)", saida or "")
    return (int(achado.group(1)), int(achado.group(2))) if achado else None


def conferir_versao(versao):
    """Para a publicação se o VERSION existe mas não é um número como 1.0.1
    (vazio também conta): no servidor ele sumiria da aba Sobre sem aviso."""
    if versao is not None and not VERSAO_VALIDA.fullmatch(versao):
        raise SystemExit(f"VERSION inválido no commit: {versao[:40]!r}. Use só o número, "
                         "como 1.0.1, salvo em UTF-8.")


def fora_do_git(caminho):
    """True se o caminho está no .gitignore (arquivo que só existe fora do git)."""
    return subprocess.run(["git", "check-ignore", "-q", "--no-index", caminho], cwd=REPO).returncode == 0


def para_envio(caminho, dados):
    p = Path(caminho)
    if (p.suffix.lower() or p.name) not in TEXTO or b"\0" in dados[:8000]:
        return dados
    return dados.replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")


class Servidor:
    def __init__(self, cfg):
        self.host, self.pasta = cfg["host"], cfg["pasta"].rstrip("\\/")
        self.base = ["-i", str(Path(cfg["chave"]).expanduser()), "-o", "ConnectTimeout=15", "-o", "BatchMode=yes"]

    def rodar(self, comando, tolerar=False):
        r = subprocess.run(["ssh", *self.base, self.host, f'cd /d "{self.pasta}" && {comando}'],
                           capture_output=True)
        if r.returncode and not tolerar:
            raise SystemExit(f"servidor: {comando}\n{r.stderr.decode('utf-8', 'replace')}")
        return r.stdout.decode("utf-8", "replace")

    def _remoto(self, nome):
        return f"{self.host}:{self.pasta.replace(chr(92), '/')}/{nome}"

    def subir(self, local, nome):
        subprocess.run(["scp", "-q", *self.base, str(local), self._remoto(nome)], check=True, capture_output=True)

    def baixar(self, nome, local):
        subprocess.run(["scp", "-q", *self.base, self._remoto(nome), str(local)], check=True, capture_output=True)

    def copias(self, caminhos, tmp):
        return copias_por_tar(self, caminhos, tmp)


class Local:
    """O mesmo que Servidor, para quando o script roda na máquina de produção."""

    def __init__(self, cfg):
        self.pasta = cfg["pasta"].rstrip("\\/")

    def rodar(self, comando, tolerar=False):
        r = subprocess.run(f'cd /d "{self.pasta}" && {comando}', shell=True, capture_output=True)
        if r.returncode and not tolerar:
            raise SystemExit(f"servidor: {comando}\n{r.stderr.decode('utf-8', 'replace')}")
        return r.stdout.decode("utf-8", "replace")

    def subir(self, local, nome):
        destino = Path(self.pasta) / nome
        destino.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(local, destino)

    def baixar(self, nome, local):
        shutil.copyfile(Path(self.pasta) / nome, local)

    def copias(self, caminhos, tmp):
        return copias_por_tar(self, caminhos, tmp)


def copias_por_tar(srv, caminhos, tmp):
    """{caminho: bytes} do que existe no servidor entre os caminhos pedidos
    (um tar feito lá e trazido de uma vez)."""
    if not caminhos:
        return {}
    lista = tmp / "lista.txt"
    lista.write_text("\n".join(caminhos) + "\n", encoding="utf-8", newline="\n")
    srv.rodar("if not exist scratch mkdir scratch")
    srv.subir(lista, "scratch/_pub_lista.txt")
    # arquivo que não existe lá faz o tar sair com erro; o pacote sai mesmo assim
    srv.rodar("tar -czf scratch\\_pub_srv.tgz -T scratch\\_pub_lista.txt 2>nul", tolerar=True)
    pacote = tmp / "srv.tgz"
    srv.baixar("scratch/_pub_srv.tgz", pacote)
    achados = {}
    with tarfile.open(pacote) as tar:
        for m in tar:
            if m.isfile():
                achados[m.name.replace("\\", "/")] = tar.extractfile(m).read()
    srv.rodar("del /q scratch\\_pub_srv.tgz scratch\\_pub_lista.txt", tolerar=True)
    return achados


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--enviar", action="store_true", help="publica de verdade (sem isto, só mostra)")
    ap.add_argument("--commit", default="HEAD", help="o que publicar (padrão: HEAD)")
    ap.add_argument("--manter", action="append", default=[], metavar="CAMINHO",
                    help="não tocar neste arquivo do servidor nesta publicação")
    ap.add_argument("--forcar", action="append", default=[], metavar="CAMINHO",
                    help="sobrescrever mesmo com a cópia do servidor alterada")
    ap.add_argument("--reiniciar", choices=("auto", "sim", "nao"), default="auto",
                    help="reiniciar o painel (auto: só se mudou admin.py, e7/ ou app_desktop/)")
    ap.add_argument("--repo", metavar="PASTA",
                    help="publicar de outro repositório (o privado), com o .publicar.json deste")
    ap.add_argument("--marca", default=".publicado",
                    help="arquivo do servidor que guarda o commit no ar (um por repositório)")
    ap.add_argument("--fora", action="append", default=[], metavar="PREFIXO",
                    help="nunca enviar caminhos que começam assim (ex.: privado/)")
    args = ap.parse_args()
    global REPO, MARCA
    REPO = Path(args.repo).resolve() if args.repo else RAIZ
    MARCA = args.marca
    sys.stdout.reconfigure(encoding="utf-8")

    arq_cfg = RAIZ / ".publicar.json"
    if not arq_cfg.exists():
        raise SystemExit("falta o .publicar.json na raiz (veja o começo deste arquivo)")
    cfg = json.loads(arq_cfg.read_text(encoding="utf-8"))
    srv = Local(cfg) if cfg.get("host") == "local" else Servidor(cfg)
    alvo = git("rev-parse", args.commit).strip()
    versao = versao_do_commit(alvo)
    conferir_versao(versao)

    marca = {}
    bruto = srv.rodar(f"type {MARCA} 2>nul", tolerar=True).strip()
    if bruto:
        try:
            marca = json.loads(bruto)
        except ValueError:
            raise SystemExit(f"{MARCA} do servidor ilegível: {bruto[:80]!r}")
    base = marca.get("commit")
    if base and subprocess.run(["git", "cat-file", "-e", base + "^{commit}"], cwd=REPO,
                               capture_output=True).returncode:
        raise SystemExit(f"o commit publicado ({base[:10]}) não existe neste repositório; faça git fetch")

    # arquivos que a publicação anterior quis apagar e não conseguiu
    apagar_de_novo = set(marca.get("apagar", []))
    if base:
        candidatos = {l.split("\t", 1)[1] for l in git("diff", "--no-renames", "--name-status", base, alvo).splitlines() if l}
        candidatos |= set(marca.get("pendentes", []))
        candidatos |= apagar_de_novo
        print(f"no ar: {base[:10]}  ->  publicar: {alvo[:10]}")
        no_ar = marca.get("versao") or versao_do_commit(base)
        print(f"versão: {no_ar or '?'}  ->  {versao or '?'}")
        if base != alvo and versao and versao == no_ar:
            print("  aviso: a versão não mudou; suba o VERSION (correção: 1.0.1, novidade: 1.1.0)")
    else:
        candidatos = set(filter(None, git("ls-tree", "-r", "--name-only", alvo).splitlines()))
        print(f"primeira publicação por este script: comparando os {len(candidatos)} arquivos do commit {alvo[:10]}")

    with tempfile.TemporaryDirectory() as pasta_tmp:
        tmp = Path(pasta_tmp)
        la = srv.copias(sorted(candidatos), tmp)
        enviar, apagar, pendentes = {}, [], []
        for c in sorted(candidatos):
            if any(c.startswith(prefixo) for prefixo in args.fora):
                continue
            novo, atual = no_commit(alvo, c), la.get(c)
            if igual(novo, atual):
                continue
            if c in GERADOS_NO_SERVIDOR:
                continue
            if novo is None and fora_do_git(c):
                # saiu do repositório e está ignorado (.gitignore ou
                # .git/info/exclude): o arquivo passa a existir só aqui e no
                # servidor (o decodificador, por exemplo). Vem antes do teste
                # de conflito: a cópia de lá pode ter sido atualizada à mão.
                print(f"  só fora    {c}  (ignorado pelo git; fica no servidor)")
                continue
            if c in args.manter:
                print(f"  MANTIDO    {c}")
                pendentes.append(c)
                continue
            if (base and atual is not None and c not in args.forcar and c not in apagar_de_novo
                    and not igual(atual, no_commit(base, c))):
                print(f"  CONFLITO   {c}  (a cópia do servidor não é a publicada; fica como está)")
                pendentes.append(c)
                continue
            if novo is None:
                apagar.append(c)
                print(f"  apagar     {c}")
            else:
                enviar[c] = para_envio(c, novo)
                print(f"  {'novo      ' if atual is None else 'atualizar '} {c}")

        mudam = list(enviar) + apagar
        reinicio_incerto = False
        nao_apagados = []
        reiniciar = args.reiniciar == "sim" or (args.reiniciar == "auto" and any(
            c == "admin.py" or (c.startswith(("e7/", "app_desktop/")) and c.endswith(".py")) for c in mudam))
        if any(c in ("bot.py", "teste.py") for c in mudam):
            print("  aviso: o código do bot mudou; o bot só usa depois de reiniciado (este script não reinicia o bot)")
        print(f"{len(enviar)} para enviar, {len(apagar)} para apagar, {len(pendentes)} de fora; "
              f"painel {'reinicia' if reiniciar else 'não reinicia'}")
        if not args.enviar:
            print("nada foi alterado (rode com --enviar para publicar)")
            return
        destino = None
        if not mudam and base == alvo:
            print("o servidor já está neste commit")
            if args.reiniciar != "sim":
                return
        else:
            destino = Path(cfg["backups"]) / f"producao-antes-deploy-{datetime.now():%Y%m%d-%H%M}-{alvo[:7]}"
            for c in mudam:
                if c in la:
                    (destino / c).parent.mkdir(parents=True, exist_ok=True)
                    (destino / c).write_bytes(la[c])
            destino.mkdir(parents=True, exist_ok=True)
            (destino / MARCA).write_text(bruto or "(sem marca)", encoding="utf-8")
            print(f"backup do que estava no ar: {destino}")

            # ordem do pacote: primeiro os arquivos que os outros apontam (estáticos,
            # dados), depois o código e por último as páginas, para a página nova
            # nunca pedir um arquivo que ainda não chegou
            ordem = lambda c: (2 if c.startswith("templates/") else 1 if c.endswith(".py") else 0, c)
            pacote = tmp / "pub.tgz"
            with tarfile.open(pacote, "w:gz") as tar:
                for c in sorted(enviar, key=ordem):
                    dados = enviar[c]
                    info = tarfile.TarInfo(c)
                    info.size, info.mtime, info.mode = len(dados), int(time.time()), 0o644
                    tar.addfile(info, io.BytesIO(dados))
            if enviar:
                srv.subir(pacote, "scratch/_pub.tgz")
                # Se a extração falhar (arquivo aberto pelo painel, antivírus), o
                # script para aqui com a marca antiga no servidor: rodar de novo
                # compara tudo outra vez e reenvia o que faltou.
                srv.rodar("tar -xzf scratch\\_pub.tgz && del /q scratch\\_pub.tgz")
            for c in apagar:
                caminho = c.replace("/", chr(92))
                sobrou = srv.rodar(f'del /f /q "{caminho}" & if exist "{caminho}" echo {SOBROU}', tolerar=True)
                if SOBROU in sobrou:
                    print(f"  aviso: não consegui apagar {c}; a próxima publicação tenta de novo")
                    nao_apagados.append(c)
            print("arquivos no servidor")

            # A marca vai por último e fora do pacote: ela só diz "este commit
            # está no ar" depois de todos os arquivos chegarem. Dentro do
            # pacote, uma extração que falhava num arquivo gravava a marca
            # nova assim mesmo, e a publicação seguinte achava que não havia
            # nada a fazer.
            marca_nova = json.dumps({"commit": alvo, "versao": versao or "", "quando": datetime.now().isoformat(timespec="seconds"),
                                     "pendentes": pendentes, "apagar": nao_apagados},
                                    ensure_ascii=False).encode("utf-8")
            arq_marca = tmp / "marca.json"
            arq_marca.write_bytes(marca_nova)
            srv.subir(arq_marca, MARCA)

        if reiniciar:
            ps1 = tmp / "reiniciar.ps1"
            ps1.write_text(
                "$n = 0; $f = 0\n"
                "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*-u admin.py*' } | ForEach-Object {\n"
                "  try { Stop-Process -Id $_.ProcessId -Force -ErrorAction Stop; $n++ } catch { $f++ }\n"
                "}\n"
                f"Write-Output \"{DERRUBADOS}=$n falharam=$f\"\n", encoding="utf-8")
            srv.subir(ps1, "scratch/_pub_reiniciar.ps1")
            saida = srv.rodar("powershell -NoProfile -ExecutionPolicy Bypass -File scratch\\_pub_reiniciar.ps1 & del /q scratch\\_pub_reiniciar.ps1", tolerar=True)
            resultado = resultado_do_reinicio(saida)
            if resultado is None or resultado[1]:
                # sem isto o teste de "site respondendo" abaixo passava com o
                # processo antigo ainda no ar
                reinicio_incerto = True
                print("  AVISO: não confirmei a derrubada do painel; o código antigo pode continuar rodando")
            elif resultado[0]:
                print("painel derrubado; o supervisor sobe de novo em ~20 s")
            else:
                print("o painel não estava rodando; o supervisor sobe o código novo")
            time.sleep(8)

    url = cfg.get("url")
    if url:
        for tentativa in range(30):
            try:
                pedido = urllib.request.Request(url, headers={"User-Agent": "publicar.py"})
                with urllib.request.urlopen(pedido, timeout=10) as r:
                    if r.status == 200:
                        print(f"site respondendo ({url})")
                        break
            except Exception:
                pass
            time.sleep(3)
        else:
            raise SystemExit(f"o site não respondeu em {url}: confira o servidor"
                             + (f"; o backup está em {destino}" if destino else ""))
    if reinicio_incerto:
        raise SystemExit(f"arquivos de {alvo[:10]} no servidor, mas o reinício do painel não foi confirmado")
    print(f"publicado: {alvo[:10]}")


if __name__ == "__main__":
    main()
