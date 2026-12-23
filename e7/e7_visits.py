"""
Contagem de visitantes do site público — únicos por dia, sem guardar IP.

O `e7_stats` conta uso do bot e diz na cara que não identifica ninguém; este
módulo segue a mesma regra. Para contar "únicos" sem guardar quem é quem:

* o identificador gravado é um hash de (sal do dia + IP + navegador), truncado;
* o sal é sorteado uma vez por dia e **substituído** no dia seguinte, então o
  hash de ontem não pode ser recalculado nem tendo o IP em mãos;
* o IP em si nunca é escrito em disco.

Dá para responder "quantas pessoas diferentes entraram hoje" e não dá para
responder "essa pessoa aqui entrou?". É de propósito.

Só o painel escreve (o site é servido pelo mesmo processo), mas a gravação é
atômica igual à do e7_stats, para o arquivo nunca ficar pela metade.
"""

import functools
import hashlib
import json
import secrets
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from e7 import e7_atomico

VISITAS_PATH = Path(__file__).resolve().parent.parent / "data" / "visitas.json"

RETENCAO_DIAS = 60        # o que fica no disco
INTERVALO_GRAVACAO = 20   # segundos entre gravações

# Mesmo fuso que o resto do painel usa para exibir, para "hoje" bater com o
# hoje de quem está olhando.
FUSO = timezone(timedelta(hours=-3))

# Rastreador não é visitante. Lista curta de propósito: pega o grosso sem
# tentar adivinhar navegador legítimo.
MARCAS_DE_ROBO = (
    "bot", "crawler", "spider", "slurp", "curl", "wget", "python-requests",
    "headlesschrome", "facebookexternalhit", "preview", "monitor", "uptime",
)

_memoria = None
_ultima_gravacao = 0.0
_sujo = False

# O waitress atende com várias threads e tudo aqui mexe no mesmo dicionário: o
# `json.dump` de uma percorria o conjunto de únicos enquanto outra acrescentava
# uma marca, e o "Set changed size during iteration" subia até a abertura da
# página, que respondia 500. Só protege a memória: ninguém vai ao disco com ela
# na mão (fora a primeira leitura), porque a abertura do site e o pulso de
# presença esperam por ela.
_trava = threading.RLock()
# Uma gravação por vez. Quem precisa das duas pega esta primeiro: na ordem
# contrária, uma gravação antiga e lenta terminaria por cima de uma mais nova.
_trava_gravacao = threading.Lock()


def _sob_trava(f):
    @functools.wraps(f)
    def envolta(*args, **kwargs):
        with _trava:
            return f(*args, **kwargs)
    return envolta


def _hoje() -> str:
    return datetime.now(FUSO).strftime("%Y-%m-%d")


def _marcas_do_dia(dia: dict):
    """Os únicos do dia viram `set` na memória.

    Em disco eles são, e continuam sendo, uma lista — é o formato que os
    arquivos já gravados têm, e converter na entrada é o que faz um arquivo
    antigo abrir sem perder ninguém. Na memória o que pesa é o teste "essa
    marca já veio hoje?": numa lista que só cresce até virar o dia isso é
    varredura linear que piora a cada visita; num `set` é custo constante.

    Dia que já passou guarda só o número (ver `_podar`): esse volta como veio.
    """
    unicos = dia.get("unicos")
    if isinstance(unicos, int) and not isinstance(unicos, bool):
        return max(0, unicos)
    return set(unicos) if isinstance(unicos, (list, set, tuple)) else set()


def _quantos(unicos) -> int:
    """Quantos únicos há: o campo é um conjunto de marcas (hoje, ou arquivo
    antigo ainda com a lista) ou já só o número (dia que passou)."""
    if isinstance(unicos, (set, list, tuple)):
        return len(unicos)
    return unicos if isinstance(unicos, int) and not isinstance(unicos, bool) and unicos > 0 else 0


def _carregar() -> dict:
    global _memoria
    if _memoria is not None:
        return _memoria
    try:
        with open(VISITAS_PATH, "r", encoding="utf-8") as f:
            dados = json.load(f)
        _memoria = dados if isinstance(dados, dict) else {}
    except (OSError, json.JSONDecodeError):
        _memoria = {}
    _memoria.setdefault("dias", {})
    _memoria.setdefault("sal_dia", "")
    _memoria.setdefault("sal", "")
    for dia in _memoria["dias"].values():
        if isinstance(dia, dict):
            dia["unicos"] = _marcas_do_dia(dia)
            for conta in _contas_do_dia(dia):
                if isinstance(conta.get("unicos"), list):
                    conta["unicos"] = set(conta["unicos"])
    return _memoria


def _contas_do_dia(dia: dict):
    """Toda conta de aberturas do dia: uma por aba e uma por herói aberto em
    cada aba que mostra ficha de herói. As duas têm o mesmo formato
    ({aberturas, unicos}) e passam pelas mesmas conversões de set/número."""
    yield from (dia.get("abas") or {}).values()
    for por_heroi in (dia.get("herois") or {}).values():
        yield from por_heroi.values()


def _sal_de_hoje(dados: dict) -> str:
    """Um sal por dia. Ao virar o dia o antigo é jogado fora, e com ele a
    possibilidade de ligar os hashes de ontem a qualquer IP."""
    if dados.get("sal_dia") != _hoje() or not dados.get("sal"):
        dados["sal_dia"] = _hoje()
        dados["sal"] = secrets.token_hex(16)
    return dados["sal"]


def _juntar_conta(alvo: dict, conta: dict) -> None:
    alvo["aberturas"] = alvo.get("aberturas", 0) + int(conta.get("aberturas") or 0)
    alvo["unicos"] = alvo.get("unicos", 0) + _quantos(conta.get("unicos"))
    alvo["dias"] = alvo.get("dias", 0) + 1


def _guardar_no_acumulado(dados: dict, chave: str, dia: dict) -> None:
    """Soma as aberturas de abas e de fichas de um dia que vai sair do disco.

    É o que sustenta o período "Todos" do painel: o dia some depois de
    RETENCAO_DIAS, mas o que ele contou fica no acumulado. Únicos de dias
    diferentes não se somam (sal diário); guarda-se a soma dos únicos de cada
    dia e quantos dias entraram, para a média de pessoas por dia."""
    if not isinstance(dia, dict):
        return
    acumulado = dados.setdefault("acumulado", {"desde": chave, "abas": {}, "herois": {}})
    if chave < acumulado.get("desde", chave):
        acumulado["desde"] = chave
    for nome, conta in (dia.get("abas") or {}).items():
        _juntar_conta(acumulado.setdefault("abas", {}).setdefault(nome, {}), conta)
    for aba, por_heroi in (dia.get("herois") or {}).items():
        destino = acumulado.setdefault("herois", {}).setdefault(aba, {})
        for nome, conta in por_heroi.items():
            _juntar_conta(destino.setdefault(nome, {}), conta)


def _podar(dados: dict) -> None:
    limite = (datetime.now(FUSO) - timedelta(days=RETENCAO_DIAS)).strftime("%Y-%m-%d")
    for dia in sorted(d for d in dados["dias"] if d < limite):
        # antes de sair do disco, o dia entra no acumulado do período "Todos"
        _guardar_no_acumulado(dados, dia, dados["dias"][dia])
        del dados["dias"][dia]
    # Os únicos por aba de um dia que já passou viram só o número: o sal
    # daquele dia foi jogado fora, então as marcas não servem para mais nada,
    # e guardar 60 dias delas por aba deixaria o arquivo regravado a cada 20 s
    # várias vezes maior.
    hoje = _hoje()
    for chave, dia in dados["dias"].items():
        if chave == hoje or not isinstance(dia, dict):
            continue
        for conta in _contas_do_dia(dia):
            if isinstance(conta.get("unicos"), (set, list)):
                conta["unicos"] = len(conta["unicos"])
        # Os únicos do dia inteiro continuam como lista de marcas, mesmo nos
        # dias que passaram: é o formato que as versões anteriores do site
        # sabem ler, e voltar o código atrás não pode quebrar a contagem. O
        # tamanho fica contido pelo TETO_UNICOS_DO_DIA. A leitura já aceita o
        # número no lugar da lista, para o dia em que isso mudar.


def _para_json(obj):
    """O `json` não sabe gravar `set`, e os únicos do dia moram num.

    Sai como lista ordenada: lista porque é o formato que o arquivo sempre
    teve (nada mais lê esse campo, mas um arquivo já gravado tem de continuar
    abrindo), ordenada para a gravação de um mesmo conteúdo dar sempre o mesmo
    texto.
    """
    if isinstance(obj, set):
        return sorted(obj)
    raise TypeError(f"{type(obj).__name__} não é serializável em JSON")


def _deve_gravar(forcar: bool) -> bool:
    return _sujo and (forcar or time.time() - _ultima_gravacao >= INTERVALO_GRAVACAO)


def _gravar(forcar: bool = False) -> None:
    """Grava o que estiver pendente. Chamar sem a `_trava` na mão.

    Com a gravação dentro da `_trava`, um disco lento segurava a abertura do
    site e o pulso de todo mundo até o arquivo sair."""
    global _ultima_gravacao, _sujo
    # Quem força (a saída do processo) espera a gravação em curso mesmo sem
    # nada pendente: a pendência é baixada antes do disco, e sair no meio
    # perderia o que está sendo gravado.
    if not forcar and not _deve_gravar(forcar):
        return
    # O visitante não espera a gravação de outro: o que ele contou fica
    # pendente e sai na próxima, no máximo 10 s depois (ver `_gravador`).
    if not _trava_gravacao.acquire(blocking=forcar):
        return
    try:
        with _trava:
            if not _deve_gravar(forcar):
                return          # outra thread gravou enquanto esta chegava
            dados = _carregar()
            _podar(dados)
            conteudo = e7_atomico.codificar_json(dados, default=_para_json)
            # visita contada daqui em diante volta a marcar pendência
            _sujo = False
            _ultima_gravacao = time.time()
        try:
            e7_atomico.gravar_bytes(VISITAS_PATH, conteudo)
        except BaseException as e:
            with _trava:
                _sujo = True
            if not isinstance(e, OSError):
                raise
    finally:
        _trava_gravacao.release()


def eh_robo(user_agent: str) -> bool:
    ua = (user_agent or "").lower()
    return not ua or any(marca in ua for marca in MARCAS_DE_ROBO)


# Quem chega sem passar pelo túnel Cloudflare não tem IP de visitante de
# verdade: `_chave_cliente()` no admin.py só acha o header CF-Connecting-IP em
# quem veio de fora, então "sem header" cai no IP de loopback (a própria
# máquina falando com o painel local — teste manual, o navegador do Claude
# analisando a página, um script batendo em 127.0.0.1). Isso não é visitante,
# é o painel sendo mexido; contar inflava "únicos" sem ninguém de verdade ter
# entrado (04/09/2026: 75 únicos num dia comum de ~20-30, no dia com mais
# testes no navegador).
IPS_LOCAIS = frozenset({"127.0.0.1", "::1", "localhost", "desconhecido"})


def eh_local(ip: str) -> bool:
    return (ip or "").strip() in IPS_LOCAIS


# ---------------- quem está com o site aberto agora ----------------
# "Online" é estado do instante, não histórico: mora só na memória do processo e
# zera quando ele reinicia — nada disso vai para o disco. O identificador usa um
# sal sorteado na subida, e não o sal do dia, justamente para não misturar com o
# que é gravado: some com o processo e não dá para religar a ninguém depois.
#
# Vale a mesma ressalva do contador de únicos: duas pessoas na mesma casa, com o
# mesmo navegador, chegam com IP e User-Agent iguais e contam como uma. O número
# é uma estimativa de gente com a página aberta, não uma contagem de abas.
JANELA_ONLINE = 90        # segundos sem pulso até a aba parar de contar
TETO_PRESENTES = 5000     # trava de memória contra pulso forjado em massa

_sal_presenca = secrets.token_hex(16)
_presentes = {}           # marca -> (instante do último pulso, aba à vista)

# As abas do site público, pelo nome que o public.js usa em `guia`. Só estas
# entram na contagem: o pulso vem do visitante, e nome livre viraria chave
# nova no arquivo a cada pedido forjado.
ABAS_DO_SITE = frozenset({
    "inicio", "personagens", "artefatos", "jogador", "explorador", "notas",
    "samuh", "samuh-equipamentos", "tiermaker", "otimizador", "gvg",
    "timeline", "garo", "pve-cacadas", "pve-abismo", "pve-abismo-desafio",
    "pve-expedicoes", "pve-rift", "sobre",
})
TETO_ABERTURAS_POR_PULSO = 30   # um pulso cobre 45 s de navegação
# A marca de único leva o User-Agent, que o visitante escolhe: um endereço só,
# trocando o navegador declarado a cada pulso, criava uma marca nova em cada
# aba (380 bytes por pedido num arquivo regravado a cada 20 s). Passando disto
# a aba segue somando aberturas, só para de guardar marca nova no dia.
TETO_UNICOS_POR_ABA = 20000
# O mesmo teto para os únicos do dia inteiro (a abertura da página): o conjunto
# de hoje é o único que ainda guarda marcas, e ele crescia sem limite com o
# mesmo truque. Fica acima do teto por aba porque a soma do site é maior que a
# de qualquer aba. Passando disto as visitas seguem contando.
TETO_UNICOS_DO_DIA = 50000

# Abas que abrem a ficha de um herói, para o "personagens mais procurados" do
# painel. O herói vai pelo nome em inglês (a chave de tudo no site) e só entra
# se `heroi_valido` o reconhecer: nome livre viraria chave nova no arquivo a
# cada pedido forjado, como as abas.
ABAS_COM_HEROI = frozenset({"personagens", "samuh"})
TETO_HEROIS_POR_PULSO = 30
TAMANHO_RANKING_HEROIS = 50


def _expirar_presentes(agora: float) -> None:
    for marca in [m for m, (visto, _) in _presentes.items() if agora - visto > JANELA_ONLINE]:
        del _presentes[marca]


def _aba_valida(aba) -> str:
    return aba if isinstance(aba, str) and aba in ABAS_DO_SITE else ""


def presenca(ip: str, user_agent: str, aba=None, aberturas=None, saindo=False,
             herois=None, heroi_valido=None) -> None:
    """Pulso de uma aba aberta no site público.

    `aba` é a que está à vista agora (alimenta o "online por aba");
    `aberturas` conta quantas vezes cada aba foi aberta desde o pulso
    anterior, e `herois` quantas vezes cada ficha de herói foi aberta
    (aba -> nome em inglês -> vezes). O pulso de saída (`saindo`, mandado
    quando a página some da tela) só entrega as aberturas pendentes: não
    renova a presença de quem acabou de sair.

    Robô e acesso local ficam de fora pelo mesmo motivo de `registrar`: não é
    visitante, é o painel sendo mexido."""
    if eh_robo(user_agent) or eh_local(ip):
        return
    contou = False
    with _trava:
        if isinstance(aberturas, dict) and aberturas:
            contou = _registrar_aberturas(ip, user_agent, aberturas)
        if isinstance(herois, dict) and herois and heroi_valido:
            contou = _registrar_herois(ip, user_agent, herois, heroi_valido) or contou
        if not saindo:
            _marcar_presente(ip, user_agent, aba)
    if contou:
        _gravar_pendente()


def _marcar_presente(ip: str, user_agent: str, aba) -> None:
    agora = time.time()
    _expirar_presentes(agora)
    marca = hashlib.sha256(f"{_sal_presenca}|{ip}|{user_agent}".encode("utf-8")).hexdigest()[:16]
    if marca not in _presentes and len(_presentes) >= TETO_PRESENTES:
        return
    _presentes[marca] = (agora, _aba_valida(aba))


def _gravar_pendente() -> None:
    """Grava se já deu o intervalo; o que sobrar fica com o `_gravador`."""
    _gravar()
    if _sujo:
        _gravador.garantir()


def _registrar_aberturas(ip: str, user_agent: str, aberturas: dict) -> bool:
    """Soma as aberturas de aba do dia; diz se contou alguma. Os únicos por aba
    usam a mesma marca do dia de `registrar` (sal do dia + IP + navegador), com
    as mesmas garantias: dá para dizer quantas pessoas abriram a aba, não quem."""
    global _sujo
    validas = {}
    for aba, n in aberturas.items():
        if not _aba_valida(aba) or isinstance(n, bool) or not isinstance(n, int) or n <= 0:
            continue
        validas[aba] = min(n, TETO_ABERTURAS_POR_PULSO)
    if not validas:
        return False
    dados = _carregar()
    marca = hashlib.sha256(f"{_sal_de_hoje(dados)}|{ip}|{user_agent}".encode("utf-8")).hexdigest()[:16]
    dia = dados["dias"].setdefault(_hoje(), {"unicos": set(), "visitas": 0})
    abas = dia.setdefault("abas", {})
    for aba, n in validas.items():
        _somar(abas.setdefault(aba, {"aberturas": 0, "unicos": set()}), n, marca)
    _sujo = True
    return True


def _somar(conta: dict, n: int, marca: str) -> None:
    conta["aberturas"] += n
    if isinstance(conta["unicos"], set) and len(conta["unicos"]) < TETO_UNICOS_POR_ABA:
        conta["unicos"].add(marca)


def _registrar_herois(ip: str, user_agent: str, herois: dict, heroi_valido) -> bool:
    """Soma as fichas de herói abertas no dia, por aba; diz se contou alguma.
    Mesma marca do dia e mesmas garantias de `_registrar_aberturas`; o teto
    vale para o pulso inteiro, somando as abas."""
    global _sujo
    validas, restante = [], TETO_HEROIS_POR_PULSO
    for aba, por_nome in herois.items():
        if aba not in ABAS_COM_HEROI or not isinstance(por_nome, dict):
            continue
        for nome, n in por_nome.items():
            if restante <= 0:
                break
            if isinstance(n, bool) or not isinstance(n, int) or n <= 0:
                continue
            if not isinstance(nome, str) or not heroi_valido(nome):
                continue
            n = min(n, restante)
            restante -= n
            validas.append((aba, nome, n))
    if not validas:
        return False
    dados = _carregar()
    marca = hashlib.sha256(f"{_sal_de_hoje(dados)}|{ip}|{user_agent}".encode("utf-8")).hexdigest()[:16]
    dia = dados["dias"].setdefault(_hoje(), {"unicos": set(), "visitas": 0})
    por_aba = dia.setdefault("herois", {})
    for aba, nome, n in validas:
        _somar(por_aba.setdefault(aba, {}).setdefault(nome, {"aberturas": 0, "unicos": set()}), n, marca)
    _sujo = True
    return True


@_sob_trava
def online() -> dict:
    agora = time.time()
    _expirar_presentes(agora)
    por_aba = {}
    for _, aba in _presentes.values():
        if aba:
            por_aba[aba] = por_aba.get(aba, 0) + 1
    return {"agora": len(_presentes), "janela_segundos": JANELA_ONLINE, "por_aba": por_aba}


def registrar(ip: str, user_agent: str) -> None:
    """Uma abertura da página pública feita por alguém de fora.

    Robô conhecido e acesso local (sem vir do túnel) não entram na conta."""
    if eh_robo(user_agent) or eh_local(ip):
        return
    _contar_visita(ip, user_agent)
    _gravar_pendente()


@_sob_trava
def _contar_visita(ip: str, user_agent: str) -> None:
    global _sujo
    dados = _carregar()
    sal = _sal_de_hoje(dados)
    marca = hashlib.sha256(f"{sal}|{ip}|{user_agent}".encode("utf-8")).hexdigest()[:16]

    dia = dados["dias"].setdefault(_hoje(), {"unicos": set(), "visitas": 0})
    dia["visitas"] += 1
    # Só `set` recebe marca: se o relógio voltar para um dia já resumido em
    # número, a visita ainda conta, mas não há mais marcas para comparar.
    unicos = dia.get("unicos")
    if isinstance(unicos, set) and len(unicos) < TETO_UNICOS_DO_DIA:
        unicos.add(marca)
    _sujo = True


def encerrar() -> None:
    _gravar(forcar=True)


# Pendência que o intervalo mínimo de `registrar` deixou de gravar (e o último
# trecho antes de um restart) sai daqui: a cada 10 s, só se houver algo, e no
# atexit. A thread nasce na primeira visita, não no import.
_gravador = e7_atomico.GravadorPeriodico(
    "visitas", lambda: _sujo or _trava_gravacao.locked(), lambda: _gravar(forcar=True), intervalo=10.0)


@_sob_trava
def em_alta(dias: int = 7, quantos: int = 6, minimo_pessoas: int = 3) -> list:
    """Os heróis mais procurados da semana, para a faixa "Em alta" da lista
    de Personagens. Só os nomes saem daqui: é o que o site público vê.

    Conta pessoas, não aberturas — a soma dos únicos de cada dia, somando
    Personagens e a aba do Samuh. Aberturas uma pessoa sozinha infla clicando
    (até 30 por pulso); pessoas diferentes por dia, não. Herói com menos de
    `minimo_pessoas` fica de fora, para a faixa não mostrar ruído."""
    dados = _carregar()
    hoje = datetime.now(FUSO).date()
    soma = {}
    for i in range(dias):
        dia = dados["dias"].get((hoje - timedelta(days=i)).strftime("%Y-%m-%d")) or {}
        for por_nome in (dia.get("herois") or {}).values():
            for nome, conta in por_nome.items():
                u = conta.get("unicos", 0)
                pessoas = len(u) if isinstance(u, (set, list)) else int(u or 0)
                linha = soma.setdefault(nome, [0, 0])
                linha[0] += pessoas
                linha[1] += conta.get("aberturas", 0)
    ordem = sorted((nome for nome, linha in soma.items() if linha[0] >= minimo_pessoas),
                   key=lambda nome: (-soma[nome][0], -soma[nome][1], nome))
    return ordem[:quantos]


@_sob_trava
def resumo(janela_dias: int = 30) -> dict:
    """Únicos e aberturas por dia, do mais antigo para o mais recente."""
    dados = _carregar()
    hoje = datetime.now(FUSO).date()
    chaves = [(hoje - timedelta(days=i)).strftime("%Y-%m-%d")
              for i in range(janela_dias - 1, -1, -1)]

    por_dia = []
    for chave in chaves:
        dia = dados["dias"].get(chave) or {}
        por_dia.append({
            "dia": chave,
            "unicos": _quantos(dia.get("unicos")),
            "visitas": dia.get("visitas", 0),
        })

    def somar(n, campo):
        return sum(d[campo] for d in por_dia[-n:])

    # únicos de vários dias não se somam (a mesma pessoa vira hash diferente a
    # cada dia, por causa do sal). O que dá para dizer é a média por dia.
    dias_com_movimento = [d for d in por_dia if d["visitas"]]

    acumulado = dados.get("acumulado") if isinstance(dados.get("acumulado"), dict) else {}
    todos_os_dias = sorted(dados["dias"])

    def somar_em(n, contas_do_dia, campo, base=None):
        """Aberturas e média de únicos por dia de cada aba (ou herói) nos
        últimos `n` dias (`None`: todos os dias guardados, mais o `base`, que
        é o acumulado dos dias que já saíram do disco). Únicos de dias
        diferentes não se somam (sal diário): vira média sobre os dias em que
        ela foi aberta."""
        soma = {}
        for nome, conta in (base or {}).items():
            if isinstance(conta, dict):
                soma[nome] = {campo: nome, "aberturas": int(conta.get("aberturas") or 0),
                              "unicos": int(conta.get("unicos") or 0), "dias": int(conta.get("dias") or 0)}
        for chave in (todos_os_dias if n is None else chaves[-n:]):
            for nome, conta in contas_do_dia(dados["dias"].get(chave) or {}).items():
                linha = soma.setdefault(nome, {campo: nome, "aberturas": 0, "unicos": 0, "dias": 0})
                linha["aberturas"] += conta.get("aberturas", 0)
                linha["unicos"] += _quantos(conta.get("unicos", 0))
                linha["dias"] += 1
        linhas = []
        for linha in soma.values():
            dias = linha.pop("dias")
            linha["unicos_dia"] = round(linha["unicos"] / dias, 1) if dias else 0
            linhas.append(linha)
        return sorted(linhas, key=lambda l: (-l["aberturas"], l[campo]))

    def abas_em(n):
        base = acumulado.get("abas") if n is None else None
        return somar_em(n, lambda dia: dia.get("abas") or {}, "aba", base)

    def herois_em(aba, n):
        # Só o topo: o ranking inteiro de 30 dias passa de 300 linhas, e o
        # painel o busca a cada minuto.
        base = (acumulado.get("herois") or {}).get(aba) if n is None else None
        return somar_em(n, lambda dia: (dia.get("herois") or {}).get(aba) or {},
                        "nome", base)[:TAMANHO_RANKING_HEROIS]

    def desde_todos(campo):
        """Primeiro dia contado no período "Todos": o do acumulado, se houver."""
        if acumulado.get(campo) and acumulado.get("desde"):
            return acumulado["desde"]
        dias = [c for c in todos_os_dias if (dados["dias"].get(c) or {}).get(campo)]
        return dias[0] if dias else None

    dias_com_abas = [c for c in chaves if (dados["dias"].get(c) or {}).get("abas")]
    dias_com_herois = [c for c in chaves if (dados["dias"].get(c) or {}).get("herois")]
    return {
        "abas": {"hoje": abas_em(1), "7d": abas_em(7), "30d": abas_em(janela_dias),
                 "todos": abas_em(None)},
        "abas_desde": dias_com_abas[0] if dias_com_abas else None,
        "abas_desde_todos": desde_todos("abas"),
        "herois": {aba: {"hoje": herois_em(aba, 1), "7d": herois_em(aba, 7),
                         "30d": herois_em(aba, janela_dias), "todos": herois_em(aba, None)}
                   for aba in sorted(ABAS_COM_HEROI)},
        "herois_desde": dias_com_herois[0] if dias_com_herois else None,
        "herois_desde_todos": desde_todos("herois"),
        "janela_dias": janela_dias,
        "por_dia": por_dia,
        "hoje": por_dia[-1] if por_dia else {"unicos": 0, "visitas": 0},
        "unicos_7d_media": round(sum(d["unicos"] for d in por_dia[-7:]) / 7, 1),
        "visitas_7d": somar(7, "visitas"),
        "visitas_30d": somar(30, "visitas"),
        "dias_com_movimento": len(dias_com_movimento),
    }
