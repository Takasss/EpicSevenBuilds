"""
Acervo próprio de partidas de RTA, montado da API oficial da Smilegate.

Por que existe
--------------
O `e7_gg` arquiva as partidas de UM jogador. Perguntas como "com quem a Belian
mais joga" ou "que draft vence a Belian" precisam do contrário: muita partida,
de muita gente. A API oficial não tem esse agregado — o `getPopularHero` dá
win/pick/ban rate e três nomes de sinergia, sem número nenhum atrás deles.

Então o acervo é construído aqui, e tudo vem da fonte oficial:

* o registro de batalhas (`getBattleList`) é público para qualquer jogador,
  sem login — é o mesmo que o site oficial mostra;
* toda partida nomeia o adversário (id + mundo), o que dá um efeito bola de
  neve: varrer um jogador revela dezenas de outros;
* a mesma partida aparece na lista dos DOIS jogadores com o **mesmo**
  `battle_seq` (conferido em campo), então deduplicar é exato, não heurística.

A pressa tem motivo: a Smilegate guarda só as **100 últimas** partidas de cada
jogador, e o que passa dessa janela some para sempre. Por isso o acervo é
acumulativo e a varredura roda de 8 em 8 horas (tarefa agendada às 05:00, 13:00
e 21:00). O jogador mais ativo que medimos fez 60 partidas por dia, ou seja ~20
a cada 8 horas — bem dentro da janela de 100.

Onde fica
---------
`cache/corpus.db`, SQLite. Em JSON não daria: a casa dos 100 mil registros
passa de 300 MB, e agregar exigiria carregar tudo na memória a cada consulta.

Cada chamada faz uma varredura. `--semear` semeia o roster a partir do arquivo
local; `--limite` diz quantos jogadores entram na passada.
"""

import asyncio
import json
import sqlite3
import sys
import time
import zlib

import aiohttp

from e7 import e7_api
from e7 import e7_gg

BANCO = e7_api.CACHE_DIR / "corpus.db"

# 3 conexões simultâneas. Cada chamada leva ~1,5s no servidor da Stove
# (latência dela, não nossa), então isto dá ~2 pedidos/s — ritmo de gente
# navegando no site oficial, não de enxurrada.
SIMULTANEAS = 3

# Páginas de 10 partidas; além da décima a API devolve lista vazia.
PAGINAS_MAXIMAS = e7_gg.PAGINAS_MAXIMAS

# Um jogador só volta para a fila depois disto.
#
# TEM QUE SER MENOR QUE O INTERVALO DA TAREFA AGENDADA, senão as passadas
# intermediárias encontram a fila vazia e só a primeira do dia varre de fato.
# Aconteceu: com 18h aqui e a tarefa de 8 em 8 horas, a rodada das 21:00 achou
# 0 jogadores e terminou em 0,0 min. Hoje a tarefa roda 05:00/13:00/21:00, e 7h
# deixa todo mundo elegível a cada passada com uma hora de folga.
INTERVALO_VARREDURA = 7 * 3600

# Depois de tantas falhas seguidas o jogador passa a ser tentado só de tempos em
# tempos (conta apagada, apelido trocado, registro fechado).
#
# NÃO é exclusão permanente: `falhas` só zera com sucesso, e uma queda longa da
# API (3 passadas por dia, ~40 h) faz TODO MUNDO bater o limite junto. Antes
# isso tirava o roster inteiro da fila para sempre. Agora, passado o limite, o
# jogador espera um intervalo que cresce a cada falha nova (contado a partir de
# `tentado_em`, a última tentativa) e volta a ser tentado; um sucesso zera tudo.
FALHAS_PARA_DESISTIR = 5
ESPERA_APOS_FALHAS = 24 * 3600          # 1 dia na primeira vez além do limite
ESPERA_MAXIMA_APOS_FALHAS = 7 * 24 * 3600   # teto do intervalo crescente

# Quantos jogadores o acervo se compromete a acompanhar.
#
# Este teto não é economia, é integridade. Cada jogador acompanhado precisa ser
# revisitado antes de fazer 100 partidas, senão a janela da API estoura e o
# meio perdido some para sempre. Se o roster crescer além do que uma passada
# dá conta, todo mundo passa a ser revisitado cada vez mais devagar — e aí o
# acervo fica cheio de buraco em vez de crescer.
#
# Então a bola de neve só engole gente nova enquanto os já acompanhados couberem
# na varredura. A regra é simples: mantenha `--limite` >= TETO_ACOMPANHADOS.
# (Referência: 847 jogadores frios levaram 14 min; manutenção é bem mais rápida,
# porque quase sempre para na primeira página.)
TETO_ACOMPANHADOS = 3000

ESQUEMA = """
CREATE TABLE IF NOT EXISTS partidas (
    battle_seq TEXT PRIMARY KEY,
    season     TEXT NOT NULL,
    dia        TEXT NOT NULL,
    dados      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partidas_temporada ON partidas(season, dia);

CREATE TABLE IF NOT EXISTS jogadores (
    chave      TEXT PRIMARY KEY,
    nick_no    TEXT NOT NULL,
    world_code TEXT NOT NULL,
    nome       TEXT,
    liga       TEXT,
    descoberto REAL,
    varrido_em REAL DEFAULT 0,
    partidas   INTEGER DEFAULT 0,
    falhas     INTEGER DEFAULT 0,
    vistas     INTEGER DEFAULT 0,
    tentado_em REAL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_jogadores_fila ON jogadores(falhas, varrido_em);
"""

# Peso da liga na hora de escolher quem varrer. Uma bola de neve solta cresce
# rápido demais — oito jogadores já revelaram 790 adversários, e varrer 40 mil
# contas não é o objetivo (o site de referência acompanha 1.849). Então a fila
# prioriza quem joga alto e quem aparece muito, que é onde está o volume de
# partidas e o meta que interessa.
PESO_LIGA = {"legend": 6, "emperor": 5, "warlord": 4, "champion": 3,
             "challenger": 2, "master": 1}
_CASE_LIGA = " ".join(f"WHEN '{liga}' THEN {peso}" for liga, peso in PESO_LIGA.items())

# O `opponent.server` do `_normalizar` já vem traduzido para nome legível;
# para chamar a API de novo é preciso o código do mundo de volta.
MUNDO_POR_NOME = {nome: codigo for codigo, nome in e7_gg.MUNDOS.items()}


def abrir() -> sqlite3.Connection:
    con = sqlite3.connect(BANCO)
    # WAL deixa o painel ler o acervo enquanto a varredura escreve.
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    con.execute("PRAGMA cache_size=-64000")
    con.execute("PRAGMA temp_store=MEMORY")
    con.executescript(ESQUEMA)
    # banco criado antes de `vistas` existir
    colunas = {linha[1] for linha in con.execute("PRAGMA table_info(jogadores)")}
    if "vistas" not in colunas:
        con.execute("ALTER TABLE jogadores ADD COLUMN vistas INTEGER DEFAULT 0")
    # banco criado antes do backoff de falhas (última tentativa que falhou)
    if "tentado_em" not in colunas:
        con.execute("ALTER TABLE jogadores ADD COLUMN tentado_em REAL DEFAULT 0")
    return con


def _chave(world_code: str, nick_no: str) -> str:
    return f"{world_code}_{nick_no}"


def registrar_jogador(con, world_code: str, nick_no: str, nome: str = "",
                      liga: str = "", visto: bool = False) -> bool:
    """Coloca um jogador na fila. Devolve True se ele ainda não estava lá.

    `visto=True` marca que ele apareceu como adversário de alguém: quem reaparece
    muito é quem joga muito, e é por aí que a fila decide as prioridades. A
    inserção e a atualização ficam em dois comandos de propósito — com um upsert
    só, `changes()` conta o UPDATE como se fosse linha nova e a contagem mente."""
    if not world_code or not nick_no:
        return False
    chave = _chave(world_code, nick_no)
    novo = con.execute(
        "INSERT OR IGNORE INTO jogadores (chave, nick_no, world_code, nome, liga, "
        "descoberto) VALUES (?,?,?,?,?,?)",
        (chave, str(nick_no), world_code, nome, liga, time.time()),
    ).rowcount == 1
    con.execute(
        "UPDATE jogadores SET nome = COALESCE(NULLIF(?, ''), nome), "
        "liga = COALESCE(NULLIF(?, ''), liga), vistas = vistas + ? WHERE chave = ?",
        (nome, liga, 1 if visto else 0, chave),
    )
    return novo


def empacotar(partida: dict) -> bytes:
    """O registro de uma partida, comprimido.

    Cru são ~4 KB por partida — 300 MB nas primeiras 74 mil, e a temporada
    ainda nem acabou. É JSON com muito nome de campo repetido, então o zlib
    tira ~80% e o custo é só na agregação, que roda de madrugada."""
    return zlib.compress(json.dumps(partida, ensure_ascii=False).encode("utf-8"), 6)


def desempacotar(blob) -> dict:
    """Aceita os dois formatos: o comprimido e o JSON cru das linhas antigas."""
    if isinstance(blob, str):
        return json.loads(blob)
    if blob[:1] == b"{":
        return json.loads(blob.decode("utf-8"))
    return json.loads(zlib.decompress(blob).decode("utf-8"))


def guardar_partida(con, partida: dict, dono: str = "", dono_nome: str = "",
                    dono_mundo: str = "") -> bool:
    """Grava uma partida. Devolve True se ela ainda não estava no acervo.

    Uma partida de RTA é simétrica: `myPicks`/`enemyPicks`, `myPrebans`/
    `enemyPrebans`, `myRank`/`opponent.rank` — os dois lados estão inteiros no
    mesmo registro. Por isso guardar uma perspectiva basta, e o `battle_seq`
    igual nos dois lados garante que a outra não vire linha duplicada.

    `dono` é de quem era o registro que trouxe esta partida. O lado "enemy" já
    vem identificado pela API (`opponent`), mas o lado "my" não — sem guardar
    aqui, metade dos jogadores do acervo fica anônima e não dá para responder
    "quem mais pilota este herói"."""
    if dono:
        partida = dict(partida, _dono=str(dono), _dono_nome=dono_nome or "",
                       _dono_mundo=dono_mundo or "")
    cur = con.execute(
        "INSERT OR IGNORE INTO partidas (battle_seq, season, dia, dados) VALUES (?,?,?,?)",
        (partida["battle_seq"], partida.get("season") or "sem_temporada",
         partida.get("date") or "", empacotar(partida)),
    )
    return cur.rowcount == 1


async def varrer_jogador(session, con, jogador: dict) -> tuple:
    """Lê o registro de um jogador e arquiva o que for novo.

    Devolve (partidas_novas, adversarios_novos). Para de paginar assim que uma
    página inteira já é conhecida: no dia a dia isso vira uma chamada só.

    Exceto na PRIMEIRA varredura do jogador (`varrido_em` 0/ausente): os 10
    jogos mais recentes dele podem já ter entrado pelo registro dos adversários,
    e parar ali perderia as páginas 2 a 10 da janela de 100 partidas da API —
    que depois não voltam. Jogador nunca varrido percorre a janela inteira.

    A leitura que falhou no meio também percorre a janela inteira na vez
    seguinte (`falhas` > 0). As páginas só entram no banco no fim da leitura:
    gravadas uma a uma, uma falha na página 3 deixava as páginas 1 e 2 no
    acervo, a passada seguinte achava a página 1 toda conhecida e parava ali,
    e as partidas da página 3 em diante saíam da janela da API sem nunca
    terem sido buscadas. O mesmo valia para a rotina encerrada no meio da
    leitura, depois de outro jogador ter confirmado a transação."""
    janela_inteira = not jogador.get("varrido_em") or bool(jogador.get("falhas"))
    paginas = []

    def conhecida(partida) -> bool:
        return con.execute("SELECT 1 FROM partidas WHERE battle_seq = ?",
                           (partida["battle_seq"],)).fetchone() is not None

    def gravar() -> tuple:
        novas = descobertos = 0
        for lote in paginas:
            for partida in lote:
                if guardar_partida(con, partida, jogador["nick_no"],
                                   jogador.get("nome") or "", jogador["world_code"]):
                    novas += 1
                # o adversário de hoje é o jogador varrido de amanhã
                adv = partida.get("opponent") or {}
                mundo = MUNDO_POR_NOME.get(adv.get("server") or "")
                if adv.get("id") and mundo:
                    if registrar_jogador(con, mundo, adv["id"], adv.get("name") or "",
                                         adv.get("rank") or "", visto=True):
                        descobertos += 1
        return novas, descobertos

    try:
        for pagina in range(1, PAGINAS_MAXIMAS + 1):
            corpo = await e7_gg._chamar(session, "getBattleList", {
                "nick_no": jogador["nick_no"],
                "world_code": jogador["world_code"],
                "current_page": pagina,
                "lang": "en",
            })
            lote = [e7_gg._normalizar(bruto)
                    for bruto in (corpo or {}).get("battle_list") or []]
            if not lote:
                break
            paginas.append(lote)

            # página incompleta: acabou o registro
            if len(lote) < e7_gg.POR_PAGINA:
                break
            # página inteira já conhecida: daqui para trás é tudo repetido — mas
            # só para quem já foi lido até o fim antes (ver docstring)
            if not janela_inteira and all(conhecida(partida) for partida in lote):
                break
    except Exception:
        # O que já chegou não se joga fora. Quem chama conta a falha logo em
        # seguida, sem `await` no caminho, e é ela que manda a próxima passada
        # ler a janela inteira.
        gravar()
        raise

    return gravar()


def _fila(con, limite: int) -> list:
    """Quem varrer nesta rodada.

    Manutenção antes de expansão: quem já está no acervo vem primeiro, do mais
    velho para o mais novo. Perder a janela de 100 partidas de um jogador que já
    acompanhamos custa dado que não volta; deixar um candidato novo esperando
    mais um dia não custa nada.

    Entre os candidatos inéditos, ganha quem joga em liga alta e quem já foi
    visto mais vezes como adversário — os dois sinais de que ali tem volume.

    E só sobra vaga para gente nova enquanto o roster acompanhado couber no
    teto: crescer além do que a varredura diária alcança não aumenta o acervo,
    só espalha buracos por ele."""
    agora = time.time()
    limiar = agora - INTERVALO_VARREDURA
    # Passado o limite de falhas, o jogador só volta depois de uma espera que
    # cresce com cada falha a mais (linear, com teto), contada da última
    # tentativa. Nunca sai da fila para sempre.
    elegivel = (
        "(falhas < ? OR COALESCE(tentado_em, 0) <= ? - "
        "MIN((falhas - ? + 1) * ?, ?))"
    )
    params_elegivel = (FALHAS_PARA_DESISTIR, agora, FALHAS_PARA_DESISTIR,
                       ESPERA_APOS_FALHAS, ESPERA_MAXIMA_APOS_FALHAS)

    def buscar(so_conhecidos, quantos):
        if quantos <= 0:
            return []
        return con.execute(
            "SELECT chave, nick_no, world_code, nome, varrido_em, falhas FROM jogadores "
            f"WHERE {elegivel} AND varrido_em < ? AND varrido_em " +
            ("> 0 " if so_conhecidos else "= 0 ") +
            "ORDER BY varrido_em ASC, "
            f"        (CASE liga {_CASE_LIGA} ELSE 0 END) DESC, vistas DESC "
            "LIMIT ?",
            params_elegivel + (limiar, quantos),
        ).fetchall()

    # manutenção primeiro: perder a janela de quem já está no acervo custa
    # dado que não volta, enquanto um candidato pode esperar mais um dia
    linhas = buscar(True, limite)

    acompanhados = con.execute(
        "SELECT COUNT(*) FROM jogadores WHERE varrido_em > 0 AND falhas < ?",
        (FALHAS_PARA_DESISTIR,)).fetchone()[0]
    vagas = min(limite - len(linhas), TETO_ACOMPANHADOS - acompanhados)
    linhas += buscar(False, vagas)

    return [{"chave": c, "nick_no": n, "world_code": w, "nome": nm,
             "varrido_em": v or 0, "falhas": f or 0}
            for c, n, w, nm, v, f in linhas]


async def varredura(session, con, limite: int = 400) -> dict:
    """Uma passada: varre até `limite` jogadores da fila, em paralelo contido."""
    fila = _fila(con, limite)
    if not fila:
        return {"jogadores": 0, "partidas": 0, "descobertos": 0, "falhas": 0}

    porteiro = asyncio.Semaphore(SIMULTANEAS)
    total = {"partidas": 0, "descobertos": 0, "falhas": 0}
    feitos = 0

    async def um(jogador):
        nonlocal feitos
        async with porteiro:
            try:
                novas, novos = await varrer_jogador(session, con, jogador)
            except Exception as erro:
                con.execute("UPDATE jogadores SET falhas = falhas + 1, tentado_em = ? "
                            "WHERE chave = ?", (time.time(), jogador["chave"]))
                total["falhas"] += 1
                print(f"  ! {jogador['nome'] or jogador['chave']}: {erro}")
                return
            con.execute(
                "UPDATE jogadores SET varrido_em = ?, falhas = 0, partidas = partidas + ? "
                "WHERE chave = ?", (time.time(), novas, jogador["chave"]))
            total["partidas"] += novas
            total["descobertos"] += novos
            feitos += 1
            if feitos % 25 == 0:
                con.commit()
                print(f"  {feitos}/{len(fila)} jogadores | "
                      f"+{total['partidas']} partidas | +{total['descobertos']} na fila")

    await asyncio.gather(*(um(j) for j in fila))
    con.commit()
    return dict(total, jogadores=len(fila))


def semear(con) -> int:
    """Põe na fila os jogadores que o `e7_gg` já arquivou e os adversários deles.

    O acervo começa do que a casa já tem: as partidas do painel de RTA. Cada uma
    nomeia um adversário, então uma semente pequena já abre centenas de portas."""
    novos = 0
    for pasta in e7_gg.PARTIDAS_DIR.glob("*_*"):
        if not pasta.is_dir():
            continue
        world_code, _, nick_no = pasta.name.rpartition("_")
        if world_code in e7_gg.MUNDOS and nick_no.isdigit():
            novos += registrar_jogador(con, world_code, nick_no)

        for arquivo in pasta.glob("*.json"):
            if arquivo.stem.startswith("_"):
                continue
            try:
                guardadas = json.loads(arquivo.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            for partida in guardadas.values():
                guardar_partida(con, partida, nick_no if nick_no.isdigit() else "")
                adv = partida.get("opponent") or {}
                mundo = MUNDO_POR_NOME.get(adv.get("server") or "")
                if adv.get("id") and mundo:
                    novos += registrar_jogador(con, mundo, adv["id"],
                                               adv.get("name") or "",
                                               adv.get("rank") or "", visto=True)
    con.commit()
    return novos


def comprimir(con, lote: int = 2000) -> dict:
    """Reescreve as linhas antigas (JSON cru) no formato comprimido.

    Roda uma vez; depois disso `guardar_partida` já grava comprimido. O VACUUM
    no fim é o que devolve o espaço ao disco — sem ele o arquivo continua do
    mesmo tamanho, só com paginas livres por dentro."""
    antes = BANCO.stat().st_size
    convertidas = 0
    while True:
        linhas = con.execute(
            "SELECT battle_seq, dados FROM partidas "
            "WHERE typeof(dados) = 'text' LIMIT ?", (lote,)).fetchall()
        if not linhas:
            break
        con.executemany(
            "UPDATE partidas SET dados = ? WHERE battle_seq = ?",
            [(empacotar(json.loads(d)), seq) for seq, d in linhas])
        con.commit()
        convertidas += len(linhas)
        print(f"  {convertidas} partidas convertidas...")

    print("  compactando o arquivo (VACUUM)...")
    con.execute("VACUUM")
    depois = BANCO.stat().st_size
    return {"convertidas": convertidas,
            "antes_mb": round(antes / 1048576, 1),
            "depois_mb": round(depois / 1048576, 1)}


# Uma temporada recém-aberta tem poucas partidas nos primeiros dias; abaixo disto
# o recorte sairia quase vazio, então a anterior segue como padrão até esta encorpar
MINIMO_TEMPORADA_ATUAL = 5000


def temporada_atual(con, minimo: int = MINIMO_TEMPORADA_ATUAL) -> str:
    """A temporada corrente do acervo: a de partida mais recente que já tem
    `minimo` partidas, ou a mais recente de todas se nenhuma chega lá.

    O padrão antigo era a temporada com *mais* partidas, que não é a corrente
    quando uma nova começa: a ss22 só passaria a ss21 depois de mais da metade
    do tempo dela, e até lá o explorador e a matriz de GvG seriam regerados para
    a temporada passada."""
    linhas = con.execute(
        "SELECT season, COUNT(*) FROM partidas WHERE season != 'sem_temporada' "
        "GROUP BY season ORDER BY MAX(dia) DESC").fetchall()
    for temporada, n in linhas:
        if n >= minimo:
            return temporada
    return linhas[0][0] if linhas else ""


def resumo(con) -> dict:
    partidas = con.execute("SELECT COUNT(*) FROM partidas").fetchone()[0]
    jogadores = con.execute("SELECT COUNT(*) FROM jogadores").fetchone()[0]
    varridos = con.execute(
        "SELECT COUNT(*) FROM jogadores WHERE varrido_em > 0").fetchone()[0]
    por_temporada = dict(con.execute(
        "SELECT season, COUNT(*) FROM partidas GROUP BY season ORDER BY 2 DESC").fetchall())
    return {"partidas": partidas, "jogadores": jogadores, "varridos": varridos,
            "temporadas": por_temporada}


async def main():
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    limite = 400
    for arg in sys.argv[1:]:
        if arg.startswith("--limite="):
            limite = int(arg.split("=", 1)[1])

    con = abrir()
    if "--comprimir" in sys.argv:
        r = comprimir(con)
        print(f"Compressao: {r['convertidas']} partidas | "
              f"{r['antes_mb']} MB -> {r['depois_mb']} MB")
        con.close()
        return

    if "--semear" in sys.argv:
        print(f"Semeando do arquivo local... +{semear(con)} jogadores na fila")

    antes = resumo(con)
    print(f"Acervo antes: {antes['partidas']} partidas | "
          f"{antes['varridos']}/{antes['jogadores']} jogadores varridos")

    t0 = time.time()
    async with aiohttp.ClientSession() as session:
        r = await varredura(session, con, limite)
    dt = time.time() - t0

    depois = resumo(con)
    print(f"\nVarredura: {r['jogadores']} jogadores em {dt / 60:.1f} min "
          f"({r['falhas']} falharam)")
    print(f"  +{r['partidas']} partidas novas | +{r['descobertos']} jogadores na fila")
    print(f"Acervo agora: {depois['partidas']} partidas | "
          f"{depois['varridos']}/{depois['jogadores']} jogadores varridos")
    for temporada, n in list(depois["temporadas"].items())[:5]:
        print(f"    {temporada}: {n}")
    con.close()


if __name__ == "__main__":
    asyncio.run(main())
