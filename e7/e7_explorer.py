"""
Explorador de heróis: as estatísticas de draft que o acervo próprio permite.

O `getPopularHero` oficial responde "a Belian ganha 56% e é banida 8%". Só isso.
Quem quer saber *com quem* ela ganha, *em que posição do draft* ela entra, *o que
ela sofre* e *com que artefato* precisa das partidas cruas — e é isso que o
`e7_corpus` acumula. Este módulo transforma aquele acervo nos painéis.

Duas decisões de fundo:

**Pré-calculado, não sob demanda.** O painel é servido de um servidor pequeno
por um túnel; varrer dezenas de milhares de partidas a cada clique não é opção.
Uma passada escreve um arquivo por herói em `cache/explorador/<temporada>/`, e a
rota do Flask só entrega o arquivo pronto.

**Em lotes de heróis.** Agregar os ~390 heróis de uma vez estoura a memória por
causa das composições de time (cada partida rende 4 trios por herói, e trio é
combinatório). Varrer o acervo várias vezes, cada uma cuidando de um punhado de
heróis, é mais lento mas cabe na máquina e não perde nada — o custo é de um job
noturno, não de uma requisição.

Analisa a temporada corrente, ou outra temporada se vier como argumento.
"""

import datetime
import heapq
import itertools
import json
import sys
import time
from collections import Counter, defaultdict

from e7 import e7_api
from e7 import e7_corpus
from e7 import e7_gg
from e7.e7_atomico import gravar_json

SAIDA = e7_api.CACHE_DIR / "explorador"

# Quantos heróis por passada. Menos = menos memória, mais passadas.
LOTE_HEROIS = 80

# Abaixo disto uma linha não é informação, é ruído: 3 partidas viram 0%, 33%,
# 67% ou 100% e nada disso significa alguma coisa. O painel ainda deixa o
# usuário subir o piso; este é só o que nem chega a ser gravado.
MINIMO_PARA_LISTAR = 5

# Quantas linhas guardar em cada painel. O suficiente para o painel mostrar e
# ainda deixar o usuário expandir, sem inchar o arquivo de cada herói.
TETO_LISTA = 60
TETO_TRIOS = 25

# Quantas partidas recentes guardar por herói, para o painel de histórico.
# O acervo inteiro fica no SQLite; aqui é só a amostra que a tela mostra —
# paginar o acervo todo exigiria um índice por herói e uma consulta por
# clique, o que não vale para um painel num servidor pequeno.
RECENTES = 40

# As regras de guerra que a API devolve em `opening_rule_title`. Os nomes
# legíveis não vêm na resposta — estes saíram do `opening_rule_desc_tid` que
# acompanha cada categoria no acervo (uma descrição por categoria, conferido).
# A numeração é esparsa de propósito: nesta temporada existem 1, 2, 4 e 6.
REGRAS = {
    "rta_openingrule_category_1": "Ofensiva",      # rta_cs_soulburn_dmg_up
    "rta_openingrule_category_2": "Defensiva",     # rta_cs_heal_shield_up
    "rta_openingrule_category_4": "Resistência",   # rta_cs_resist_up_50
    "rta_openingrule_category_6": "Evasão",        # rta_cs_dodge_down
    "_": "Sem regra",
}

# Recortes de liga. O acervo mistura ligas, e o mesmo herói tem winrate bem
# diferente em cada uma — a Belian vai de 49% no gold a 65% no legend segundo o
# próprio getPopularHero. Sem este recorte o número do painel não dá para
# comparar com nada. A liga é a do *lado* da partida, não a da partida.
FILTROS = {
    "todas": None,
    "champion+": {"champion", "warlord", "emperor", "legend"},
    "warlord+": {"warlord", "emperor", "legend"},
    "emperor+": {"emperor", "legend"},
    "legend": {"legend"},
}

# Recortes de tempo, em dias contados a partir do último dia que existe no
# acervo (não de hoje: o registro oficial atrasa horas, e ancorar em "hoje"
# faria a janela de 7 dias virar 6 dias e meio de dado com um vazio no fim).
# O meta muda com balanceamento e herói novo, então a temporada inteira dilui
# justamente o que se quer ver depois de um patch.
PERIODOS = {"temporada": None, "14dias": 14, "7dias": 7}


def _wr(vitorias: int, total: int) -> float:
    return round(vitorias / total * 100, 1) if total else 0.0


def _lados(partida: dict):
    """Uma partida de RTA rende duas perspectivas simétricas.

    O registro é gravado do ponto de vista de quem foi varrido ("my"), mas o
    outro lado está inteiro no mesmo objeto. Para estatística de herói os dois
    valem igual — senão só contaríamos os times de quem por acaso está no nosso
    roster, o que enviesaria tudo para os heróis daquelas pessoas."""
    venceu = partida.get("result") == "win"
    adversario = partida.get("opponent") or {}
    # O mundo de quem foi varrido, no mesmo rótulo que o lado do adversário
    # usa ("Global", "Asia"...). Só existe nas partidas arquivadas depois de o
    # e7_corpus passar a gravá-lo; nas antigas fica vazio.
    mundo_dono = e7_gg.MUNDOS.get(partida.get("_dono_mundo") or "", "")
    yield {
        "picks": partida.get("myPicks") or [],
        "inimigos": partida.get("enemyPicks") or [],
        "venceu": venceu,
        "prebans": partida.get("myPrebans") or [],
        "baniu": partida.get("myBan"),          # quem este lado tirou do inimigo
        "perdeu_para_ban": partida.get("enemyBan"),
        "gear": partida.get("myGear") or {},
        "liga": partida.get("myRank") or "",
        "primeiro": bool(partida.get("myFirstPick")),
        # o `_dono` e gravado pelo e7_corpus na varredura; partida arquivada
        # antes disso existir fica sem dono e so nao entra no painel de pilotos
        "jogador": partida.get("_dono") or "",
        "jogador_nome": partida.get("_dono_nome") or "",
        "servidor": mundo_dono,
        "inimigo_nome": adversario.get("name") or "",
        "inimigo_liga": adversario.get("rank") or "",
        "gear_inimigo": partida.get("enemyGear") or {},
        "prebans_inimigo": partida.get("enemyPrebans") or [],
        "servidor_inimigo": adversario.get("server") or "",
        "espelhado": False,
    }
    yield {
        "picks": partida.get("enemyPicks") or [],
        "inimigos": partida.get("myPicks") or [],
        "venceu": not venceu,
        "prebans": partida.get("enemyPrebans") or [],
        "baniu": partida.get("enemyBan"),
        "perdeu_para_ban": partida.get("myBan"),
        "gear": partida.get("enemyGear") or {},
        "liga": adversario.get("rank") or "",
        "primeiro": not bool(partida.get("myFirstPick")),
        "jogador": adversario.get("id") or "",
        "jogador_nome": adversario.get("name") or "",
        "servidor": adversario.get("server") or "",
        "inimigo_nome": partida.get("_dono_nome") or "",
        "inimigo_liga": partida.get("myRank") or "",
        "gear_inimigo": partida.get("myGear") or {},
        "prebans_inimigo": partida.get("myPrebans") or [],
        # deste lado o "adversário" é quem foi varrido
        "servidor_inimigo": mundo_dono,
        # a partida foi gravada do ponto de vista do outro lado, então tudo que
        # a API marcou como "meu" (a ordem de ação, por exemplo) está invertido
        "espelhado": True,
    }


class _Acumulador:
    """Tudo que sabemos sobre um herói, sendo somado partida a partida."""

    def __init__(self, codigo):
        self.codigo = codigo
        self.total = self.vitorias = 0
        self.fp = [0, 0]                      # [partidas, vitórias]
        self.sp = [0, 0]
        self.jogadores = set()
        # quem pilota: [n, vitórias, n_fp, vitórias_fp, n_sp, vitórias_sp]
        self.pilotos = defaultdict(lambda: [0, 0, 0, 0, 0, 0])
        self.nomes_pilotos = {}
        # heap das RECENTES partidas mais novas por `quando`: o acervo sai
        # ordenado por dia, não por hora, então "as últimas que entraram" não
        # eram as mais recentes. Entradas: (quando, contador, registro).
        self.recentes = []
        self._n_recentes = 0
        self.posicao = defaultdict(lambda: [0, 0])          # idx -> [n, vitórias]
        self.colega_na_posicao = defaultdict(lambda: defaultdict(lambda: [0, 0]))
        # colegas guardam o recorte por lado do draft: com quem ele funciona
        # abrindo o draft costuma ser bem diferente de com quem funciona
        # respondendo, e sem separar isso a média esconde as duas coisas
        self.colegas = defaultdict(lambda: [0, 0, 0, 0, 0, 0])
        self.trios = defaultdict(lambda: [0, 0])
        self.contra = defaultdict(lambda: [0, 0, 0, 0, 0, 0])
        # contra: [n, vitórias, n_fp, vitórias_fp, n_sp, vitórias_sp]
        self.draft_perdedor = defaultdict(lambda: defaultdict(int))  # idx -> cod -> n
        self.prebans = defaultdict(lambda: [0, 0])
        self.preban_duplas = defaultdict(lambda: [0, 0])
        self.bans = defaultdict(lambda: [0, 0])
        self.artefatos = defaultdict(lambda: [0, 0])
        self.sets = defaultdict(lambda: [0, 0])
        self.regras = defaultdict(lambda: [0, 0])
        self.diario = defaultdict(lambda: [0, 0])
        self.ligas = defaultdict(lambda: [0, 0])

    def somar(self, lado: dict, dia: str, regra: str, partida: dict = None):
        v = 1 if lado["venceu"] else 0
        self.total += 1
        self.vitorias += v
        (self.fp if lado["primeiro"] else self.sp)[0] += 1
        (self.fp if lado["primeiro"] else self.sp)[1] += v
        if lado["jogador"]:
            self.jogadores.add(lado["jogador"])
            piloto = self.pilotos[lado["jogador"]]
            piloto[0] += 1
            piloto[1] += v
            base_p = 2 if lado["primeiro"] else 4
            piloto[base_p] += 1
            piloto[base_p + 1] += v
            if lado["jogador_nome"]:
                # O nome é o da última partida vista; o servidor não: partida
                # antiga do próprio registro do piloto vem sem mundo, e gravar
                # o vazio por cima apagava o servidor que outra partida trouxe.
                servidor = (lado["servidor"]
                            or self.nomes_pilotos.get(lado["jogador"], ("", ""))[1])
                self.nomes_pilotos[lado["jogador"]] = (lado["jogador_nome"], servidor)

        picks = lado["picks"]
        posicao = picks.index(self.codigo)
        self.posicao[posicao][0] += 1
        self.posicao[posicao][1] += v

        colegas = [c for c in picks if c != self.codigo]
        for i, colega in enumerate(picks):
            if colega == self.codigo:
                continue
            self.colega_na_posicao[i][colega][0] += 1
            self.colega_na_posicao[i][colega][1] += v
        for colega in colegas:
            linha_c = self.colegas[colega]
            linha_c[0] += 1
            linha_c[1] += v
            base_c = 2 if lado["primeiro"] else 4
            linha_c[base_c] += 1
            linha_c[base_c + 1] += v
        for trio in itertools.combinations(sorted(colegas), 3):
            self.trios[trio][0] += 1
            self.trios[trio][1] += v

        for inimigo in lado["inimigos"]:
            linha = self.contra[inimigo]
            linha[0] += 1
            linha[1] += v
            base = 2 if lado["primeiro"] else 4
            linha[base] += 1
            linha[base + 1] += v
        if not lado["venceu"]:
            for i, inimigo in enumerate(lado["inimigos"]):
                self.draft_perdedor[i][inimigo] += 1

        for codigo in lado["prebans"]:
            self.prebans[codigo][0] += 1
            self.prebans[codigo][1] += v
        for dupla in itertools.combinations(sorted(set(lado["prebans"])), 2):
            self.preban_duplas[dupla][0] += 1
            self.preban_duplas[dupla][1] += v
        if lado["baniu"]:
            self.bans[lado["baniu"]][0] += 1
            self.bans[lado["baniu"]][1] += v

        equipamento = (lado["gear"] or {}).get(self.codigo) or {}
        if equipamento.get("artifact"):
            self.artefatos[equipamento["artifact"]][0] += 1
            self.artefatos[equipamento["artifact"]][1] += v
        for s in equipamento.get("gearSets") or []:
            self.sets[s][0] += 1
            self.sets[s][1] += v

        if regra:
            self.regras[regra][0] += 1
            self.regras[regra][1] += v
        if dia:
            self.diario[dia][0] += 1
            self.diario[dia][1] += v
        if lado["liga"]:
            self.ligas[lado["liga"]][0] += 1
            self.ligas[lado["liga"]][1] += v

        if partida is not None:
            # O heap guarda as RECENTES partidas mais novas por (quando,
            # contador). O contador só cresce, então com o heap cheio uma
            # partida mais velha que a mais velha guardada nunca entra: montar
            # o registro inteiro dela (dois times, ordem de ação) era trabalho
            # jogado fora em quase toda aparição de herói popular. Empate em
            # `quando` entra, como antes — o contador novo é sempre maior.
            quando = partida.get("datetime") or ""
            self._n_recentes += 1
            if len(self.recentes) >= RECENTES and quando < self.recentes[0][0]:
                return

            def timesito(codigos, equipamento, banido):
                saida = []
                for cod in codigos:
                    eq = (equipamento or {}).get(cod) or {}
                    saida.append({
                        "c": cod,
                        "a": eq.get("artifact") or "",
                        "s": eq.get("gearSets") or [],
                        "b": cod == banido,
                        # o histórico da aba de RTA mostra estes números na
                        # partida aberta; sem eles o detalhe daqui ficaria
                        # visivelmente mais pobre que o de lá
                        "dano": eq.get("damage") or 0,
                        "recebido": eq.get("damageTaken") or 0,
                        "cura": eq.get("healing") or 0,
                        "abates": eq.get("kills") or 0,
                        "mvp": bool(eq.get("mvp")),
                        "reviveu": bool(eq.get("revived")),
                        # o detalhe do RTA desenha a formação em campo a partir
                        # do slot, com classe, nível e estrelas no retrato
                        "slot": eq.get("slot") or 0,
                        "job": eq.get("job") or "",
                        "nivel": eq.get("level") or 0,
                        "estrelas": eq.get("stars") or 0,
                    })
                return saida

            ordem = []
            for linha in partida.get("combat_readiness") or []:
                meu = bool(linha.get("isMyTeam"))
                ordem.append({"c": linha.get("hero"), "cr": linha.get("cr") or 0,
                              "meu": meu != lado["espelhado"]})

            registro = {
                "seq": partida.get("battle_seq"),
                "dia": dia,
                "hora": (partida.get("datetime") or "")[11:16],
                "res": "win" if lado["venceu"] else "loss",
                "fp": lado["primeiro"],
                "liga": lado["liga"],
                "liga_adv": lado["inimigo_liga"] or "",
                "piloto": lado["jogador_nome"] or "",
                "adv": lado["inimigo_nome"] or "",
                "picks": list(picks),
                "inimigos": list(lado["inimigos"]),
                "meu_time": timesito(picks, lado["gear"], lado["perdeu_para_ban"]),
                "time_inimigo": timesito(lado["inimigos"], lado["gear_inimigo"],
                                         lado["baniu"]),
                # quem abriu o draft: o selo "1º pick" do detalhe marca o herói,
                # não só o lado
                "abriu": (partida.get("myFirstPickHero") if not lado["espelhado"]
                          else partida.get("enemyFirstPickHero")) or "",
                "abriu_inimigo": (partida.get("enemyFirstPickHero") if not lado["espelhado"]
                                  else partida.get("myFirstPickHero")) or "",
                "meus_prebans": list(lado["prebans"]),
                "prebans_inimigo": list(lado["prebans_inimigo"]),
                "ordem": ordem,
                "regra": regra,
                "dur": partida.get("duration") or "",
                "turnos": partida.get("turns") or 0,
                "quando": quando,
                "servidor": lado["servidor_inimigo"],
            }
            entrada = (quando, self._n_recentes, registro)
            if len(self.recentes) < RECENTES:
                heapq.heappush(self.recentes, entrada)
            else:
                heapq.heappushpop(self.recentes, entrada)

    # ---------------------------------------------------------------- saída
    def _linhas(self, mapa, teto=TETO_LISTA, minimo=MINIMO_PARA_LISTAR, chave="codigo"):
        saida = [{chave: k, "total": n, "wins": v, "win_rate": _wr(v, n)}
                 for k, (n, v) in mapa.items() if n >= minimo]
        saida.sort(key=lambda l: (-l["total"], -l["win_rate"]))
        return saida[:teto]

    def resultado(self, total_lados_temporada: int, lados_por_dia: dict = None) -> dict:
        wr_geral = _wr(self.vitorias, self.total)
        wr_fp = _wr(self.fp[1], self.fp[0])
        wr_sp = _wr(self.sp[1], self.sp[0])

        contra = []
        for codigo, (n, v, nfp, vfp, nsp, vsp) in self.contra.items():
            if n < MINIMO_PARA_LISTAR:
                continue
            contra.append({
                "codigo": codigo, "total": n, "wins": v, "derrotas": n - v,
                "win_rate": _wr(v, n),
                # "quanto acima ou abaixo do normal dele" — é o número que diz
                # se o confronto é bom, não o winrate cru
                "vs_media": round(_wr(v, n) - wr_geral, 1),
                "fp": {"total": nfp, "win_rate": _wr(vfp, nfp),
                       "vs_media": round(_wr(vfp, nfp) - wr_fp, 1) if nfp else 0.0},
                "sp": {"total": nsp, "win_rate": _wr(vsp, nsp),
                       "vs_media": round(_wr(vsp, nsp) - wr_sp, 1) if nsp else 0.0},
            })
        contra.sort(key=lambda l: -l["total"])

        return {
            "codigo": self.codigo,
            "partidas": self.total,
            "jogadores": len(self.jogadores),
            "wins": self.vitorias,
            "losses": self.total - self.vitorias,
            "win_rate": wr_geral,
            "pick_rate": _wr(self.total, total_lados_temporada),
            "fp": {"total": self.fp[0], "wins": self.fp[1], "win_rate": wr_fp},
            "sp": {"total": self.sp[0], "wins": self.sp[1], "win_rate": wr_sp},
            "posicao_draft": [
                {"posicao": i + 1, "total": n, "wins": v, "win_rate": _wr(v, n),
                 "share": _wr(n, self.total)}
                for i, (n, v) in sorted(self.posicao.items())
            ],
            "colegas_por_posicao": {
                str(i + 1): self._linhas(mapa, teto=10)
                for i, mapa in sorted(self.colega_na_posicao.items())
            },
            "colegas": [
                {"codigo": c, "total": n, "wins": v, "win_rate": _wr(v, n),
                 "fp": {"total": nfp, "win_rate": _wr(vfp, nfp)},
                 "sp": {"total": nsp, "win_rate": _wr(vsp, nsp)}}
                for c, (n, v, nfp, vfp, nsp, vsp) in sorted(
                    self.colegas.items(), key=lambda i: -i[1][0])[:TETO_LISTA]
                if n >= MINIMO_PARA_LISTAR
            ],
            "pilotos": [
                {"id": pid, "nome": self.nomes_pilotos.get(pid, ("?", ""))[0],
                 "servidor": self.nomes_pilotos.get(pid, ("", ""))[1],
                 "total": n, "wins": v, "win_rate": _wr(v, n),
                 "fp": {"total": nfp, "win_rate": _wr(vfp, nfp)},
                 "sp": {"total": nsp, "win_rate": _wr(vsp, nsp)}}
                for pid, (n, v, nfp, vfp, nsp, vsp) in sorted(
                    self.pilotos.items(), key=lambda i: -i[1][0])[:40]
                if n >= 3 and pid in self.nomes_pilotos
            ],
            "recentes": [r for _, _, r in sorted(self.recentes, reverse=True)],
            "composicoes": [
                {"trio": list(t), "total": n, "wins": v, "win_rate": _wr(v, n)}
                for t, (n, v) in sorted(self.trios.items(),
                                        key=lambda i: -i[1][0])[:TETO_TRIOS]
                if n >= MINIMO_PARA_LISTAR
            ],
            "draft_inimigo_vencedor": {
                str(i + 1): [
                    {"codigo": c, "total": n,
                     "share": _wr(n, self.total - self.vitorias)}
                    for c, n in sorted(mapa.items(), key=lambda x: -x[1])[:10]
                    if n >= MINIMO_PARA_LISTAR
                ]
                for i, mapa in sorted(self.draft_perdedor.items())
            },
            "prebans": self._linhas(self.prebans),
            "preban_duplas": [
                {"dupla": list(d), "total": n, "wins": v, "win_rate": _wr(v, n)}
                for d, (n, v) in sorted(self.preban_duplas.items(),
                                        key=lambda i: -i[1][0])[:TETO_LISTA]
                if n >= MINIMO_PARA_LISTAR
            ],
            "bans_pos_draft": [
                dict(l, share=_wr(l["total"], self.total))
                for l in self._linhas(self.bans)
            ],
            "contra": contra[:200],
            "artefatos": [
                dict(l, share=_wr(l["total"], self.total))
                for l in self._linhas(self.artefatos, minimo=1)
            ],
            "sets": [
                dict(l, share=_wr(l["total"], self.total))
                for l in self._linhas(self.sets, minimo=1)
            ],
            "regras": [
                {"regra": r, "nome": REGRAS.get(r, r), "total": n, "wins": v,
                 "win_rate": _wr(v, n), "vs_media": round(_wr(v, n) - wr_geral, 1)}
                for r, (n, v) in sorted(self.regras.items(), key=lambda i: -i[1][0])
            ],
            "ligas": self._linhas(self.ligas, minimo=1, chave="liga"),
            "diario": _serie_diaria(self.diario, lados_por_dia or {}),
        }


def _serie_diaria(diario: dict, lados_por_dia: dict) -> list:
    """Winrate e pick rate dia a dia, mais a média móvel de 7 dias.

    A média móvel existe porque o número cru de um dia balança demais: numa
    amostra de 200 partidas, 10 a mais ou a menos mexem 5 pontos no winrate e
    desenham uma tendência que não está lá. A linha suave é a que se lê."""
    dias = sorted(diario)
    saida = []

    def ordinal(dia):
        try:
            return datetime.date.fromisoformat(str(dia)[:10]).toordinal()
        except ValueError:
            return None

    ordinais = [ordinal(d) for d in dias]
    inicio = 0
    for i, dia in enumerate(dias):
        n, v = diario[dia]
        base = lados_por_dia.get(dia) or 0
        # 7 dias de calendário (hoje e os 6 anteriores): dias sem partida não
        # entram na janela, mas também não emprestam dias mais velhos a ela
        if ordinais[i] is None:
            inicio = max(0, i - 6)
        else:
            while ordinais[inicio] is None or ordinais[i] - ordinais[inicio] > 6:
                inicio += 1
        janela_dias = dias[inicio:i + 1]
        janela = [diario[d] for d in janela_dias]
        soma_n = sum(x[0] for x in janela)
        soma_v = sum(x[1] for x in janela)
        janela_base = sum(lados_por_dia.get(d, 0) for d in janela_dias)
        saida.append({
            "dia": dia, "total": n, "wins": v, "win_rate": _wr(v, n),
            "pick_rate": _wr(n, base),
            "win_rate_movel": _wr(soma_v, soma_n),
            "pick_rate_movel": _wr(soma_n, janela_base),
        })
    return saida


def _varrer(con, temporada: str, desde: str = ""):
    """Devolve as partidas da temporada, já decodificadas, uma a uma.

    Com `desde`, só as daquele dia em diante. O corte é feito no SQL (o índice
    `idx_partidas_temporada (season, dia)` atende): antes cada recorte de
    "7 dias" descomprimia e interpretava a temporada inteira para jogar fora
    quase tudo. Quem chama continua conferindo o dia, e as linhas que sobram
    saem na mesma ordem de antes (a do índice)."""
    if desde:
        cursor = con.execute(
            "SELECT dia, dados FROM partidas WHERE season = ? AND dia >= ? ORDER BY dia",
            (temporada, desde))
    else:
        cursor = con.execute(
            "SELECT dia, dados FROM partidas WHERE season = ? ORDER BY dia", (temporada,))
    while True:
        lote = cursor.fetchmany(2000)
        if not lote:
            return
        for dia, bruto in lote:
            yield dia, e7_corpus.desempacotar(bruto)


def _panorama(con, temporada: str, ligas, desde: str = "") -> dict:
    """Uma passada barata só para saber quem existe e quanto cada um aparece.

    Serve para dois fins: montar os lotes de heróis e, principalmente, dar o
    denominador da pick rate — que é o número de *lados* (dois por partida)
    dentro do recorte, não de partidas."""
    aparicoes = Counter()
    lados = partidas = 0
    dias = set()
    lados_por_dia = Counter()   # denominador da pick rate de cada dia
    for dia, partida in _varrer(con, temporada, desde):
        if desde and dia < desde:
            continue
        entrou = False
        for lado in _lados(partida):
            if ligas and lado["liga"] not in ligas:
                continue
            lados += 1
            entrou = True
            aparicoes.update(set(lado["picks"]))
            if dia:
                lados_por_dia[dia] += 1
        # `lados` e `partidas` sao coisas diferentes num recorte: se so um dos
        # lados esta na liga escolhida, a partida entra uma vez, nao duas. O
        # denominador da pick rate e o de lados; o numero que o painel mostra
        # como "partidas" e este.
        if entrou:
            partidas += 1
            if dia:
                dias.add(dia)
    return {"aparicoes": aparicoes, "lados": lados, "partidas": partidas,
            "dias": len(dias), "lados_por_dia": dict(lados_por_dia)}


def _ultimo_dia(con, temporada: str) -> str:
    linha = con.execute("SELECT MAX(dia) FROM partidas WHERE season = ?",
                        (temporada,)).fetchone()
    return (linha and linha[0]) or ""


def _podar_herois(pasta, codigos: set) -> int:
    """Remove da pasta de UM recorte os arquivos de herói que saíram do índice
    novo (herói que caiu abaixo do mínimo continuaria servido com dado velho).

    Só olha os `*.json` diretamente dentro de `pasta` — nada de subpasta, nada
    fora dela, nunca o `indice.json` nem temporários. Devolve quantos apagou."""
    removidos = 0
    try:
        base = pasta.resolve()
        arquivos = list(pasta.glob("*.json"))
    except OSError:
        return 0
    for arq in arquivos:
        try:
            if (arq.name == "indice.json" or arq.stem in codigos
                    or not arq.is_file() or arq.resolve().parent != base):
                continue
            arq.unlink()
            removidos += 1
        except OSError:
            pass      # aberto pelo painel no Windows: fica para a próxima
    return removidos


def _gerar_recorte(con, temporada: str, filtro: str, periodo: str,
                   minimo_partidas: int) -> dict:
    ligas = FILTROS[filtro]
    dias_atras = PERIODOS[periodo]
    desde = ""
    if dias_atras:
        fim = _ultimo_dia(con, temporada)
        if fim:
            desde = (datetime.date.fromisoformat(fim)
                     - datetime.timedelta(days=dias_atras - 1)).isoformat()
    t0 = time.time()
    pano = _panorama(con, temporada, ligas, desde)
    aparicoes, total_lados = pano["aparicoes"], pano["lados"]
    herois = [c for c, n in aparicoes.most_common() if n >= minimo_partidas]
    rotulo = f"{filtro}/{periodo}"
    print(f"  [{rotulo}] {pano['partidas']} partidas / {total_lados} perspectivas, "
          f"{len(herois)} heróis com {minimo_partidas}+ aparições")
    if not herois:
        return {"filtro": filtro, "periodo": periodo, "herois": 0,
                "partidas": pano["partidas"]}

    pasta = SAIDA / temporada / filtro / periodo
    pasta.mkdir(parents=True, exist_ok=True)
    indice = []

    for inicio in range(0, len(herois), LOTE_HEROIS):
        lote = herois[inicio:inicio + LOTE_HEROIS]
        acumuladores = {c: _Acumulador(c) for c in lote}
        alvos = set(lote)

        for dia, partida in _varrer(con, temporada, desde):
            if desde and dia < desde:
                continue
            regra = partida.get("opening_category") or ""
            for lado in _lados(partida):
                if ligas and lado["liga"] not in ligas:
                    continue
                for codigo in set(lado["picks"]) & alvos:
                    acumuladores[codigo].somar(lado, dia, regra, partida)

        for codigo, acumulador in acumuladores.items():
            dados = acumulador.resultado(total_lados, pano["lados_por_dia"])
            dados.update(temporada=temporada, filtro=filtro, periodo=periodo,
                         desde=desde, ate=_ultimo_dia(con, temporada),
                         gerado_em=time.strftime("%Y-%m-%d %H:%M:%S"))
            # atômico: o painel lê estes arquivos enquanto a geração roda
            gravar_json(pasta / f"{codigo}.json", dados)
            indice.append({"codigo": codigo, "partidas": dados["partidas"],
                           "win_rate": dados["win_rate"],
                           "pick_rate": dados["pick_rate"],
                           "jogadores": dados["jogadores"]})

    indice.sort(key=lambda h: -h["partidas"])
    gravar_json(pasta / "indice.json",
                {"temporada": temporada, "filtro": filtro, "periodo": periodo,
                 "desde": desde, "ate": _ultimo_dia(con, temporada),
                 "partidas": pano["partidas"], "perspectivas": total_lados,
                 "dias": pano["dias"], "herois": indice,
                 "gerado_em": time.strftime("%Y-%m-%d %H:%M:%S")})
    podados = _podar_herois(pasta, {h["codigo"] for h in indice})
    print(f"  [{rotulo}] {len(indice)} heróis gravados em {time.time() - t0:.0f}s"
          + (f" ({podados} arquivo(s) antigo(s) removido(s))" if podados else ""))
    return {"filtro": filtro, "periodo": periodo, "herois": len(indice),
            "partidas": pano["partidas"]}


def gerar(temporada: str = "", minimo_partidas: int = 20, filtros=None) -> dict:
    """Recalcula os arquivos do explorador para uma temporada.

    Um recorte de liga por vez, e dentro dele um lote de heróis por vez: são
    várias varreduras do acervo, mas cada uma cabe folgada na memória e o custo
    é de um job que roda de madrugada."""
    con = e7_corpus.abrir()
    if not temporada:
        temporada = e7_corpus.temporada_atual(con)
        if not temporada:
            return {"erro": "acervo vazio"}

    t0 = time.time()
    total = con.execute("SELECT COUNT(*) FROM partidas WHERE season = ?",
                        (temporada,)).fetchone()[0]
    print(f"{temporada}: {total} partidas no acervo")

    recortes = [f for f in (filtros or FILTROS) if f in FILTROS]
    feitos = [_gerar_recorte(con, temporada, f, p, minimo_partidas)
              for f in recortes for p in PERIODOS]

    gravar_json(SAIDA / f"resumo_{temporada}.json",
                {"temporada": temporada, "partidas": total,
                 "recortes": feitos, "filtros": list(FILTROS),
                 "periodos": list(PERIODOS),
                 "gerado_em": time.strftime("%Y-%m-%d %H:%M:%S")})
    con.close()
    print(f"pronto em {time.time() - t0:.0f}s -> {SAIDA / temporada}")
    return {"temporada": temporada, "partidas": total, "recortes": feitos}


if __name__ == "__main__":
    if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    alvo = next((a for a in sys.argv[1:] if not a.startswith("-")), "")
    gerar(alvo)
