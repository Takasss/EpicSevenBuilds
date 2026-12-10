"""
Aviso no Discord quando chega um relato de problema pelo site.

Quem manda é o próprio bot, por mensagem direta, usando o token que o painel
já tem no ambiente (`DISCORD_BOT_TOKEN`). O destinatário é o dono do
aplicativo do bot, lido da API do Discord; `EPIC7_RELATOS_DISCORD_ID` troca
por outra conta. Sem token, o aviso simplesmente não sai.

O texto do relato vem de um visitante anônimo, então:

* a mensagem vai com `allowed_mentions` vazio (não marca ninguém);
* o trecho do relato vai dentro de um bloco de código, onde o Discord não
  monta link, menção nem formatação, e sem crases que fechem o bloco;
* o contato do visitante não é enviado, só se ele deixou um ou não;
* há um intervalo mínimo entre avisos: uma rajada de relatos vira um aviso
  agora e um resumo depois, não uma mensagem por relato.

Nada aqui pode atrasar ou derrubar o envio do relato: roda numa thread à
parte, com tempo limite, e qualquer falha só vai para o log.
"""

import json
import os
import threading
import time
import urllib.error
import urllib.request

API = "https://discord.com/api/v10"
INTERVALO_MINIMO = 5 * 60        # segundos entre dois avisos
TRECHO_MAX = 300
TEMPO_LIMITE = 10

ROTULOS = {"erro": "Erro", "dado-errado": "Dado errado", "sugestao": "Sugestão", "outro": "Outro"}

_trava = threading.Lock()
_ultimo = 0.0                    # instante do último aviso enviado
_acumulados = 0                  # relatos que chegaram dentro do intervalo
_agendado = None                 # Timer do resumo
_canal = None                    # canal de mensagem direta, depois de aberto


def _chamar(metodo: str, caminho: str, corpo=None) -> dict:
    pedido = urllib.request.Request(
        API + caminho, method=metodo,
        data=None if corpo is None else json.dumps(corpo).encode("utf-8"),
        headers={"Authorization": "Bot " + os.environ.get("DISCORD_BOT_TOKEN", ""),
                 "Content-Type": "application/json",
                 "User-Agent": "DiscordBot (https://github.com, 1.0)"})
    with urllib.request.urlopen(pedido, timeout=TEMPO_LIMITE) as r:
        return json.loads(r.read().decode("utf-8") or "{}")


def _destinatario() -> str:
    fixo = (os.environ.get("EPIC7_RELATOS_DISCORD_ID") or "").strip()
    if fixo.isdigit():
        return fixo
    app = _chamar("GET", "/oauth2/applications/@me")
    dono = (app.get("owner") or {}).get("id") or ""
    # aplicativo de equipe: o "owner" é a equipe; vale o dono dela
    equipe = app.get("team") or {}
    return str(equipe.get("owner_user_id") or dono)


def _enviar(texto: str) -> None:
    global _canal
    if not _canal:
        alvo = _destinatario()
        if not alvo:
            raise RuntimeError("sem destinatário para o aviso")
        _canal = _chamar("POST", "/users/@me/channels", {"recipient_id": alvo})["id"]
    _chamar("POST", f"/channels/{_canal}/messages",
            {"content": texto[:1900], "allowed_mentions": {"parse": []}})


def texto_do_aviso(relato: dict, outros: int = 0) -> str:
    """Mensagem para um relato. `outros`: quantos mais chegaram sem aviso."""
    rotulo = ROTULOS.get(relato.get("categoria"), "Outro")
    onde = relato.get("onde") or ""
    # só letras, números e hífen: o nome da aba vem de uma lista fechada, mas
    # aqui ele sai fora do bloco de código
    onde = "".join(c for c in onde if c.isalnum() or c == "-")[:30]
    trecho = (relato.get("mensagem") or "")[:TRECHO_MAX].replace("`", "'")
    if len(relato.get("mensagem") or "") > TRECHO_MAX:
        trecho += "…"
    linhas = [f"📬 **Novo relato no site** · {rotulo}" + (f" · aba {onde}" if onde else ""),
              "```\n" + trecho + "\n```",
              "Deixou contato." if relato.get("contato") else "Sem contato."]
    if outros:
        linhas.append(f"Mais {outros} relato(s) chegaram desde o último aviso.")
    linhas.append("Veja em Relatos, no painel de ADM.")
    return "\n".join(linhas)


def _despachar(texto: str) -> None:
    def rodar():
        try:
            _enviar(texto)
        except Exception as e:      # rede, token, DM fechada: o relato já está guardado
            detalhe = e.code if isinstance(e, urllib.error.HTTPError) else type(e).__name__
            print(f"⚠️  aviso de relato no Discord falhou: {detalhe}")
    threading.Thread(target=rodar, daemon=True, name="aviso-relato").start()


def _resumo() -> None:
    global _ultimo, _acumulados, _agendado
    with _trava:
        quantos, _acumulados, _agendado = _acumulados, 0, None
        if not quantos:
            return
        _ultimo = time.time()
    _despachar(f"📬 **{quantos} novo(s) relato(s) no site** desde o último aviso.\n"
               "Veja em Relatos, no painel de ADM.")


def relato_novo(relato: dict) -> None:
    """Chamado pelo painel depois de guardar um relato novo. Não bloqueia."""
    global _ultimo, _acumulados, _agendado
    if not os.environ.get("DISCORD_BOT_TOKEN") or not relato.get("id"):
        return
    agora = time.time()
    with _trava:
        falta = INTERVALO_MINIMO - (agora - _ultimo)
        if falta > 0:
            _acumulados += 1
            if _agendado is None:
                _agendado = threading.Timer(falta, _resumo)
                _agendado.daemon = True
                _agendado.start()
            return
        _ultimo = agora
    _despachar(texto_do_aviso(relato))
