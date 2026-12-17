"""Deploy automático: publica no ar o que entrar no `main` do GitHub.

Roda no servidor de produção, por uma tarefa agendada a cada poucos minutos,
dentro de um clone do repositório público que serve só para isso. A cada
rodada:

1. busca o `main` no GitHub;
2. se o commit de lá já é o que está no ar (o `.publicado` da pasta do site),
   não faz nada;
3. senão, deixa o clone exatamente nesse commit e roda o
   `scripts/publicar.py --enviar` em modo local (`"host": "local"` no
   `.publicar.json` do clone), que faz backup, envia e reinicia o painel;
4. avisa o resultado num canal do Discord, por webhook.

Uma publicação que falhou não é repetida a cada rodada: ela espera um commit
novo no `main` ou uma hora, para não encher o canal de avisos iguais.

Configuração, no `.publicar.json` do clone (fora do git), além do que o
`publicar.py` já lê: `"webhook"` com o endereço do webhook do Discord
(opcional; sem ele o aviso fica só no log).
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ESTADO = RAIZ / ".deploy_auto.json"
TRAVA = RAIZ / ".deploy_auto.trava"
LOG = RAIZ / "logs" / "deploy_auto.log"
RAMO = "main"
ESPERA_DEPOIS_DE_FALHA = 3600  # segundos
TRAVA_VELHA = 1800  # uma trava mais velha que isto é de uma rodada que morreu


def git(*args):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], cwd=RAIZ, capture_output=True)
    if r.returncode:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout.decode("utf-8", "replace").strip()


def registrar(texto):
    LOG.parent.mkdir(exist_ok=True)
    with LOG.open("a", encoding="utf-8") as f:
        f.write(f"[{datetime.now():%Y-%m-%d %H:%M:%S}] {texto}\n")


def ler_json(caminho, padrao):
    try:
        return json.loads(Path(caminho).read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return padrao


def commit_no_ar(pasta):
    """Commit gravado no `.publicado` da pasta do site (None se não houver)."""
    return ler_json(Path(pasta) / ".publicado", {}).get("commit")


def decidir(remoto, no_ar, estado, agora):
    """O que fazer nesta rodada: "nada", "esperar" (falhou há pouco com este
    mesmo commit) ou "publicar"."""
    if not remoto or remoto == no_ar:
        return "nada"
    if (estado.get("commit") == remoto and estado.get("resultado") == "falhou"
            and agora - estado.get("quando", 0) < ESPERA_DEPOIS_DE_FALHA):
        return "esperar"
    return "publicar"


def resumo_da_saida(saida):
    """Linhas que importam para quem lê o aviso: conflitos, avisos e o fim."""
    linhas = [l.strip() for l in saida.splitlines() if l.strip()]
    marcantes = [l for l in linhas if re.match(r"(CONFLITO|MANTIDO|aviso|AVISO)", l)]
    return marcantes, linhas[-6:]


def mensagem(ok, commit, titulo, autor, versao, saida):
    marcantes, fim = resumo_da_saida(saida)
    curto = commit[:7]
    if ok:
        texto = f"✅ **No ar:** `{curto}` {titulo} ({autor})"
        if versao:
            texto += f" · versão {versao}"
        if marcantes:
            texto += "\n" + "\n".join(f"• {l}" for l in marcantes[:10])
    else:
        texto = f"❌ **A publicação de `{curto}` falhou** ({titulo}, {autor}). O site continua na versão anterior."
        texto += "\n```\n" + "\n".join(fim)[-1500:] + "\n```"
    return texto[:1900]


def avisar(webhook, texto):
    if not webhook:
        return
    corpo = json.dumps({"content": texto, "allowed_mentions": {"parse": []}}).encode("utf-8")
    pedido = urllib.request.Request(webhook, data=corpo, method="POST", headers={
        "Content-Type": "application/json", "User-Agent": "EpicSevenBuilds-deploy"})
    try:
        urllib.request.urlopen(pedido, timeout=15).close()
    except Exception as erro:  # o aviso não pode derrubar a publicação
        registrar(f"aviso no Discord falhou: {erro}")


def pegar_trava():
    try:
        if TRAVA.exists() and time.time() - TRAVA.stat().st_mtime > TRAVA_VELHA:
            TRAVA.unlink()
        fd = os.open(TRAVA, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        return True
    except FileExistsError:
        return False


def rodada():
    cfg = ler_json(RAIZ / ".publicar.json", None)
    if not cfg or cfg.get("host") != "local":
        raise SystemExit('o .publicar.json deste clone precisa ter "host": "local"')
    git("fetch", "--quiet", "origin", RAMO)
    remoto = git("rev-parse", f"origin/{RAMO}")
    no_ar = commit_no_ar(cfg["pasta"])
    estado = ler_json(ESTADO, {})
    o_que = decidir(remoto, no_ar, estado, time.time())
    if o_que != "publicar":
        return o_que

    git("reset", "--quiet", "--hard", remoto)
    titulo = git("log", "-1", "--format=%s", remoto)[:120]
    autor = git("log", "-1", "--format=%an", remoto)
    versao = (RAIZ / "VERSION").read_text(encoding="utf-8-sig").strip() if (RAIZ / "VERSION").exists() else ""
    registrar(f"publicando {remoto[:10]} ({no_ar and no_ar[:10]} no ar)")
    r = subprocess.run([sys.executable, str(RAIZ / "scripts" / "publicar.py"), "--enviar", "--commit", remoto],
                       cwd=RAIZ, capture_output=True, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    saida = (r.stdout + r.stderr).decode("utf-8", "replace")
    ok = r.returncode == 0
    registrar(saida.strip())
    registrar(f"{'publicado' if ok else 'FALHOU'}: {remoto[:10]}")
    ESTADO.write_text(json.dumps({"commit": remoto, "resultado": "ok" if ok else "falhou",
                                  "quando": time.time()}), encoding="utf-8")
    avisar(cfg.get("webhook"), mensagem(ok, remoto, titulo, autor, versao, saida))
    return "publicado" if ok else "falhou"


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if not pegar_trava():
        return  # a rodada anterior ainda está publicando
    try:
        resultado = rodada()
        if resultado not in ("nada", "esperar"):
            print(resultado)
    except Exception as erro:
        registrar(f"erro: {erro}")
        raise
    finally:
        TRAVA.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
