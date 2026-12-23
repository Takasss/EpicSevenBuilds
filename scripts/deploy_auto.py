"""Deploy automático: publica no ar o que entrar no `main` do GitHub.

Roda no servidor de produção, por uma tarefa agendada a cada poucos minutos,
dentro de um clone do repositório público que serve só para isso. A cada
rodada:

1. busca o `main` no GitHub (o repositório público, que é a produção);
2. se o commit de lá já é o que está no ar (o `.publicado` da pasta do site),
   não faz nada;
3. senão, deixa o clone exatamente nesse commit, roda os testes Python de
   novo (segunda barreira, além do check do pull request) e, com eles
   passando, roda o
   `scripts/publicar.py --enviar` em modo local (`"host": "local"` no
   `.publicar.json` do clone), que faz backup, envia e reinicia o painel;
4. avisa o resultado num canal do Discord, por webhook.

A pasta `privado/` nunca vai para o servidor. Com `"privado"` no
`.publicar.json`, um segundo clone é acompanhado do mesmo jeito, com marca
própria (`.publicado-privado`); hoje isso fica desligado, porque o repositório
privado é só de testes.

Uma publicação que falhou não é repetida a cada rodada: ela espera um commit
novo no `main` ou uma hora, para não encher o canal de avisos iguais. Se os
arquivos chegaram e só o site não respondeu no fim, o aviso diz isso, nada é
republicado e as rodadas seguintes avisam quando ele voltar.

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
    mesmo commit, ou ele já esteve no servidor e foi tirado de lá) ou
    "publicar"."""
    if not remoto or remoto == no_ar:
        return "nada"
    # Este commit chegou ao servidor e a conferência não passou. Se a marca
    # recuou, alguém voltou o backup: publicar de novo derrubaria o site outra
    # vez. Só um commit novo sai daqui.
    if estado.get("commit") == remoto and estado.get("resultado") in ("sem resposta", "sem confirmação"):
        return "esperar"
    if (estado.get("commit") == remoto and estado.get("resultado") == "falhou"
            and agora - estado.get("quando", 0) < ESPERA_DEPOIS_DE_FALHA):
        return "esperar"
    return "publicar"


def resumo_da_saida(saida):
    """Linhas que importam para quem lê o aviso: conflitos, avisos e o fim."""
    linhas = [l.strip() for l in saida.splitlines() if l.strip()]
    marcantes = [l for l in linhas if re.match(r"(CONFLITO|MANTIDO|aviso|AVISO)", l)]
    return marcantes, linhas[-6:]


def resultado_da_publicacao(ok, chegou, saida):
    """"ok"; "falhou" (o site segue na versão anterior); ou, quando os arquivos
    novos já chegaram e só a conferência do fim não passou, "sem resposta" (o
    endereço não respondeu) ou "sem confirmação" (o resto, como o painel que não
    foi derrubado)."""
    if ok:
        return "ok"
    if not chegou:
        return "falhou"
    return "sem resposta" if "o site não respondeu" in saida else "sem confirmação"


def site_responde(url):
    try:
        pedido = urllib.request.Request(url, headers={"User-Agent": "deploy_auto.py"})
        with urllib.request.urlopen(pedido, timeout=10) as r:
            return r.status == 200
    except Exception:
        return False


def guardar(estados, chave, commit, resultado):
    """Grava o resultado da rodada. `fora` marca que o site ficou sem responder:
    continua lá se a tentativa seguinte falhar (ela não mexeu no site) e some
    quando uma publicação passa pela conferência do endereço."""
    novo = {"commit": commit, "resultado": resultado, "quando": time.time()}
    if resultado == "sem resposta" or (resultado == "falhou" and estados.get(chave, {}).get("fora")):
        novo["fora"] = True
    estados[chave] = novo
    ESTADO.write_text(json.dumps(estados), encoding="utf-8")


def site_fora(estados):
    """O site é um só: vale a marca de qualquer um dos repositórios."""
    return any(e.get("fora") for e in estados.values())


def mensagem(ok, commit, titulo, autor, versao, saida, nome="", chegou=False, fora=False):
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
        if chegou:
            texto = (f"🚨 **Os arquivos de `{curto}` já estão no servidor, mas a conferência não passou** ({titulo}, {autor}). "
                     "O site pode estar fora do ar ou ainda com o código antigo; confira.")
        else:
            texto = f"❌ **A publicação de `{curto}` falhou** ({titulo}, {autor}). "
            texto += "O site segue com o código de antes, que não estava respondendo." if fora else "O site continua na versão anterior."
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


def conferir_volta(cfg, alvo, chave, estados):
    """Depois de um deploy em que o site não respondeu, avisa quando ele volta,
    haja ou não commit novo. O resultado guardado não muda: é ele que impede o
    `decidir` de republicar por cima de um backup restaurado. O aviso diz quais
    arquivos estão no servidor, não qual código está rodando, que daqui não dá
    para saber."""
    if not estados.get(chave, {}).get("fora") or not site_responde(cfg.get("url")):
        return False
    no_ar = f"{alvo['nome']} {(commit_no_ar(cfg['pasta'], alvo['marca']) or '?')[:7]}".strip()
    registrar(f"{chave}: o site voltou a responder; arquivos de {no_ar}")
    del estados[chave]["fora"]
    ESTADO.write_text(json.dumps(estados), encoding="utf-8")
    avisar(cfg.get("webhook"), f"✅ O site voltou a responder. Arquivos no servidor: `{no_ar}`. Se a mudança era em "
           "Python, confira se o painel reiniciou: a aba Sobre mostra os arquivos, não o código em execução.")
    return True


def publicar_alvo(cfg, alvo, estados):
    repo, chave = alvo["repo"], alvo["nome"] or "publico"
    voltou = conferir_volta(cfg, alvo, chave, estados)
    git("fetch", "--quiet", "origin", RAMO, repo=repo)
    remoto = git("rev-parse", f"origin/{RAMO}", repo=repo)
    no_ar = commit_no_ar(cfg["pasta"], alvo["marca"])
    o_que = decidir(remoto, no_ar, estados.get(chave, {}), time.time())
    if o_que != "publicar":
        return "voltou" if voltou else o_que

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
        guardar(estados, chave, remoto, "falhou")
        avisar(cfg.get("webhook"), mensagem(False, remoto, titulo, autor, versao, "os testes falharam:\n" + falhou,
                                            alvo["nome"], fora=site_fora(estados)))
        return "testes falharam"
    registrar(f"{chave}: publicando {remoto[:10]} ({no_ar and no_ar[:10]} no ar)")
    r = subprocess.run([sys.executable, str(RAIZ / "scripts" / "publicar.py"), "--enviar", "--commit", remoto,
                        "--marca", alvo["marca"], *alvo["extra"]],
                       cwd=RAIZ, capture_output=True, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    saida = (r.stdout + r.stderr).decode("utf-8", "replace")
    ok = r.returncode == 0
    # O publicar.py grava a marca antes de conferir o endereço e o reinício.
    # Falha com a marca já no commit novo é código novo no servidor: dizer que o
    # site "continua na versão anterior" atrasava o conserto com ele fora do ar.
    chegou = not ok and commit_no_ar(cfg["pasta"], alvo["marca"]) == remoto
    resultado = resultado_da_publicacao(ok, chegou, saida)
    registrar(saida.strip())
    registrar(f"{chave}: {'publicado' if ok else resultado.upper()}: {remoto[:10]}")
    guardar(estados, chave, remoto, resultado)
    avisar(cfg.get("webhook"), mensagem(ok, remoto, titulo, autor, versao, saida, alvo["nome"], chegou, site_fora(estados)))
    return "publicado" if ok else resultado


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
