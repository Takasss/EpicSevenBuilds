"""Deploy automático: publica no ar o que entrar no `main` do GitHub.

Roda no servidor de produção, por uma tarefa agendada a cada poucos minutos,
dentro de um clone do repositório público que serve só para isso. A cada
rodada:

1. busca o `main` no GitHub (o repositório privado, que tem o projeto inteiro);
2. se o commit de lá já é o que está no ar (o `.publicado` da pasta do site),
   não faz nada;
3. senão, deixa o clone exatamente nesse commit, roda os testes Python (o
   GitHub gratuito não protege o `main` de repositório privado, então é aqui
   que um commit quebrado é barrado) e, com eles passando, roda o
   `scripts/publicar.py --enviar` em modo local (`"host": "local"` no
   `.publicar.json` do clone), que faz backup, envia e reinicia o painel;
4. avisa o resultado num canal do Discord, por webhook.

A pasta `privado/` (guias e ferramentas de extração) nunca vai para o
servidor. Com `"privado"` no `.publicar.json`, um segundo clone é acompanhado
do mesmo jeito, com marca própria (`.publicado-privado`): era o arranjo de
antes de o privado virar o projeto completo.

Uma publicação que falhou não é repetida a cada rodada: ela espera um commit
novo no `main` ou uma hora, para não encher o canal de avisos iguais.

Configuração, no `.publicar.json` do clone (fora do git), além do que o
`publicar.py` já lê:

- `"webhook"`: endereço do webhook do Discord (opcional; sem ele o aviso fica
  só no log);
- `"privado"`: pasta do clone do repositório privado (opcional).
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
TRAVA_VELHA = 3600  # uma trava mais velha que isto é de uma rodada que morreu
TEMPO_DOS_TESTES = 900  # segundos


def git(*args, repo=RAIZ):
    r = subprocess.run(["git", "-c", "core.quotepath=off", *args], cwd=repo, capture_output=True)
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


def commit_no_ar(pasta, marca=".publicado"):
    """Commit gravado na marca da pasta do site (None se não houver)."""
    return ler_json(Path(pasta) / marca, {}).get("commit")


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


def mensagem(ok, commit, titulo, autor, versao, saida, nome=""):
    marcantes, fim = resumo_da_saida(saida)
    curto = commit[:7]
    if nome:
        curto = f"{nome} {curto}"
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


def _unittest(repo, *args):
    """(passou, saída) de um `python -m unittest discover` no clone."""
    try:
        r = subprocess.run([sys.executable, "-m", "unittest", "discover", "-s", "tests", *args],
                           cwd=repo, capture_output=True, timeout=TEMPO_DOS_TESTES,
                           env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    except subprocess.TimeoutExpired:
        return False, f"os testes passaram de {TEMPO_DOS_TESTES // 60} min"
    return r.returncode == 0, (r.stdout + r.stderr).decode("utf-8", "replace")


def testes_que_falharam(saida):
    """{arquivo: [teste, ...]} lido das linhas `FAIL:`/`ERROR:` do unittest."""
    falhas = {}
    for nome, ident in re.findall(r"^(?:FAIL|ERROR): (\S+) \(([\w.]+)\)", saida, re.M):
        modulo = ident.split(".")[0]
        if modulo == "unittest":  # arquivo que nem importou: o nome é o do arquivo
            modulo, nome = nome, ""
        if modulo.startswith("test_"):
            falhas.setdefault(modulo, []).append(nome)
    return falhas


def rodar_testes(repo, repeticoes=2):
    """Roda os testes Python do clone. Devolve "" se passaram, ou o resumo das
    falhas. Teste que falhou é repetido sozinho até `repeticoes` vezes: no
    servidor (Windows 10, relógio de 15 ms, máquina ocupada) alguns oscilam, e
    só barra a publicação o que falha sempre."""
    passou, saida = _unittest(repo, "-p", "test_*.py")
    if passou:
        return ""
    falhas = testes_que_falharam(saida)
    if not falhas:  # nem chegou a rodar (erro de importação geral, tempo esgotado)
        return saida[-1500:]
    resumo = []
    for modulo, nomes in falhas.items():
        filtros = [a for n in nomes if n for a in ("-k", n)]
        for _ in range(repeticoes):
            ok, saida_modulo = _unittest(repo, "-p", f"{modulo}.py", *filtros)
            if ok:
                break
        else:
            resumo += [l for l in saida_modulo.splitlines() if l.startswith(("FAIL:", "ERROR:"))]
    return "\n".join(resumo[:12])


def alvos(cfg):
    """Repositórios que esta rodada acompanha: o público e, se configurado, o privado."""
    lista = [{"nome": "", "repo": RAIZ, "marca": ".publicado", "extra": ["--fora", "privado/"]}]
    if cfg.get("privado"):
        lista.append({"nome": "privado", "repo": Path(cfg["privado"]), "marca": ".publicado-privado",
                      "extra": ["--repo", str(cfg["privado"]), "--fora", "privado/"]})
    return lista


def publicar_alvo(cfg, alvo, estados):
    repo, chave = alvo["repo"], alvo["nome"] or "publico"
    git("fetch", "--quiet", "origin", RAMO, repo=repo)
    remoto = git("rev-parse", f"origin/{RAMO}", repo=repo)
    no_ar = commit_no_ar(cfg["pasta"], alvo["marca"])
    o_que = decidir(remoto, no_ar, estados.get(chave, {}), time.time())
    if o_que != "publicar":
        return o_que

    # O publicar.py roda sempre do clone público (é ele que tem o script e o
    # .publicar.json); o privado só entra com --repo.
    git("reset", "--quiet", "--hard", remoto, repo=repo)
    titulo = git("log", "-1", "--format=%s", remoto, repo=repo)[:120]
    autor = git("log", "-1", "--format=%an", remoto, repo=repo)
    versao = ""
    if not alvo["nome"] and (RAIZ / "VERSION").exists():
        versao = (RAIZ / "VERSION").read_text(encoding="utf-8-sig").strip()
    registrar(f"{chave}: testando {remoto[:10]}")
    falhou = rodar_testes(repo)
    if falhou:
        registrar(f"{chave}: TESTES FALHARAM em {remoto[:10]}; nada publicado\n{falhou}")
        estados[chave] = {"commit": remoto, "resultado": "falhou", "quando": time.time()}
        ESTADO.write_text(json.dumps(estados), encoding="utf-8")
        avisar(cfg.get("webhook"), mensagem(False, remoto, titulo, autor, versao,
                                            "os testes falharam:\n" + falhou, alvo["nome"]))
        return "testes falharam"
    registrar(f"{chave}: publicando {remoto[:10]} ({no_ar and no_ar[:10]} no ar)")
    r = subprocess.run([sys.executable, str(RAIZ / "scripts" / "publicar.py"), "--enviar", "--commit", remoto,
                        "--marca", alvo["marca"], *alvo["extra"]],
                       cwd=RAIZ, capture_output=True, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    saida = (r.stdout + r.stderr).decode("utf-8", "replace")
    ok = r.returncode == 0
    registrar(saida.strip())
    registrar(f"{chave}: {'publicado' if ok else 'FALHOU'}: {remoto[:10]}")
    estados[chave] = {"commit": remoto, "resultado": "ok" if ok else "falhou", "quando": time.time()}
    ESTADO.write_text(json.dumps(estados), encoding="utf-8")
    avisar(cfg.get("webhook"), mensagem(ok, remoto, titulo, autor, versao, saida, alvo["nome"]))
    return "publicado" if ok else "falhou"


def rodada():
    cfg = ler_json(RAIZ / ".publicar.json", None)
    if not cfg or cfg.get("host") != "local":
        raise SystemExit('o .publicar.json deste clone precisa ter "host": "local"')
    estados = ler_json(ESTADO, {})
    if "commit" in estados:  # formato antigo, de antes do repositório privado
        estados = {"publico": estados}
    resultados = []
    for alvo in alvos(cfg):
        try:
            resultados.append(publicar_alvo(cfg, alvo, estados))
        except Exception as erro:  # um repositório com problema não trava o outro
            registrar(f"{alvo['nome'] or 'publico'}: erro: {erro}")
            resultados.append("erro")
    return ",".join(resultados)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if not pegar_trava():
        return  # a rodada anterior ainda está publicando
    try:
        resultado = rodada()
        if any(r not in ("nada", "esperar") for r in resultado.split(",")):
            print(resultado)
    except Exception as erro:
        registrar(f"erro: {erro}")
        raise
    finally:
        TRAVA.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
