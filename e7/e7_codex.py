"""
Compêndio de heróis e artefatos: o texto que o jogo mostra e que nenhuma API
oficial publica — descrição de habilidade, equipamento exclusivo, árvore de
despertar e o efeito escrito de cada artefato.

Por que não é fonte oficial
---------------------------
A Smilegate publica catálogos estáticos em
`static-pubcomm.onstove.com/gameRecord/epic7/` (epic7_hero.json,
epic7_artifact.json), mas só com **nome e código** — em dez idiomas, incluindo
português. Nada de descrição de skill, efeito de artefato ou custo de
despertar. Procurei: `epic7_skill.json` responde 403 e a antiga página de
gameinfo saiu do ar. Esse texto só existe dentro do cliente do jogo, e quem o
publica são projetos de comunidade que fazem datamining.

Daí a escolha: o texto vem do CeciliaBot (`cecilia-bot-api.vercel.app`), mas
**espelhado para disco aqui**. O painel nunca consulta essa API ao responder um
pedido; lê `cache/codex/*.json`. Se o serviço deles cair, a aba continua
funcionando com o último espelho. É a mesma postura do acervo de RTA: fonte de
terceiro é aceitável para *encher* um arquivo nosso, não para servir a página.

A atualização é incremental. Cada item do catálogo traz `updated_dt`; só baixa
o detalhe de quem mudou desde o último espelho, então a rodada normal faz duas
chamadas e para.

Tabelas derivadas
-----------------
O imprint usa primeiro a tabela própria (`data/stove_imprints.json`), com
valores e posições por personagem.
As tabelas antigas ficam como fallback para personagens ainda não importados.
Despertar e o fallback de imprint não vêm da API — são fórmulas. As
tabelas abaixo (classe × signo, custo por raridade, grade de imprint) foram
extraídas do bundle do CeciliaBot e conferidas contra o `herodata` que o painel
já usava: recalculando Abigail do zero pelos atributos de acampamento, os
quatro status batem no valor exato do catálogo (984 / 6266 / 637 / 117).

Sem opção, atualiza o espelho. `--tudo` rebaixa tudo, ignorando o updated_dt;
`--imagens` baixa a arte dos artefatos e os ícones de habilidade.
"""

import asyncio
from copy import deepcopy
import datetime
import functools
import io
import html
import json
import re
import sys
import unicodedata
import time
from pathlib import Path

import aiohttp

from e7 import e7_api
from e7 import e7_image
from e7.e7_atomico import gravar_json, ler_texto

if sys.stdout.encoding and sys.stdout.encoding.lower() != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

API = "https://cecilia-bot-api.vercel.app/api/v1"
ASSETS = "https://raw.githubusercontent.com/CeciliaBot/E7Assets-Temp/main/assets"
OFICIAL = "https://static-pubcomm.onstove.com/gameRecord/epic7"
# Terceira fonte de arte de carta. O epic7db datamina em ritmo próprio, então
# artefato que o CeciliaBot ainda não tem pode estar lá — e vice-versa. É só
# imagem: nome e texto continuam vindo dos catálogos de sempre.
EPIC7DB = "https://epic7db.com"
# Quarta fonte, e a mais adiantada de todas: publica a arte no anúncio, antes
# de o herói existir em catálogo nenhum. Só serve para imagem.
E7CODEX = "https://e7codex.com"
NAVEGADOR = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
             "(KHTML, like Gecko) Chrome/140.0 Safari/537.36")

# Histórico de banners e rotação de loja. Não vem da API do CeciliaBot (que só
# serve herói e artefato) e sim de arquivos estáticos do site deles, montados a
# partir dos avisos oficiais da Stove. É a única fonte pública que guarda a
# data de cada banner desde 2018 — a Smilegate publica o aviso e depois o tira
# do ar.
TIMELINE = "https://ceciliabot.github.io/data/timeline"
BLOCOS_TIMELINE = ("covenant", "mystic", "powder-shop",
                   "galaxy-coin-shop", "covenant-coin-shop")

PASTA = e7_api.CACHE_DIR / "codex"
ARQ_HEROIS = PASTA / "herois.json"
ARQ_ARTEFATOS = PASTA / "artefatos.json"
ARQ_NOMES_PT = PASTA / "nomes_pt.json"
ARQ_STOVE_IMPRINTS = Path(__file__).resolve().parent.parent / "data" / "stove_imprints.json"
ARQ_STOVE_PT = Path(__file__).resolve().parent.parent / "translations" / "stove_pt.json"
ARQ_TIMELINE = PASTA / "timeline.json"
ARQ_TIMELINE_OFICIAL = Path(__file__).resolve().parents[1] / "data/timeline_official.json"
ARQ_LANCAMENTOS = PASTA / "lancamentos.json"
# Tradução para pt-BR. Fica fora do espelho de propósito: refazer o espelho
# (que vem da API em inglês) não pode apagar o que já foi traduzido.
ARQ_TRADUCOES = PASTA / "traducoes.json"
TRADUCOES_DO_SITE = tuple(Path(__file__).resolve().parent.parent / "translations" / nome
                         for nome in ("interface_pt.json", "effects_pt.json", "skill_names_pt.json"))
# codigos cujo icone nao existe em fonte nenhuma, apurado no aquecimento
ARQ_SEM_IMAGEM = PASTA / "sem_imagem.json"

# A API é um projeto pessoal em plano grátis da Vercel. Quatro por vez é o
# suficiente para o espelho inteiro sair em ~1 min sem parecer um ataque.
SIMULTANEAS = 4
TIMEOUT = aiohttp.ClientTimeout(total=25)


# ---------------------------------------------------------------------------
# Tabelas derivadas (extraídas do bundle do CeciliaBot, conferidas contra o
# herodata). Não mudam com patch de herói: são a regra do jogo, não dado.
# ---------------------------------------------------------------------------

# Quanto cada tipo de status rende num nó de despertar. Os nós 4, 5 e 6 valem
# o dobro disso.
VALOR_DESPERTAR = {'att_rate': 0.03,
 'max_hp_rate': 0.03,
 'def_rate': 0.03,
 'speed': 2,
 'cri': 0.04,
 'cri_dmg': 0.05,
 'acc': 0.06,
 'res': 0.06}

# Classe -> signo -> os seis nós da árvore. `None` no terceiro nó é o degrau
# que sobe uma habilidade em vez de dar status.
DESPERTAR_POR_CLASSE = {'warrior': {'ram': ['def_rate',
                     'max_hp_rate',
                     None,
                     'speed',
                     'def_rate',
                     'max_hp_rate'],
             'bull': ['att_rate', 'cri_dmg', None, 'cri', 'att_rate', 'cri_dmg'],
             'twins': None,
             'crab': ['max_hp_rate',
                      'def_rate',
                      None,
                      'max_hp_rate',
                      'max_hp_rate',
                      'def_rate'],
             'lion': ['att_rate', 'att_rate', None, 'cri', 'att_rate', 'att_rate'],
             'maiden': ['acc', 'cri', None, 'speed', 'acc', 'cri'],
             'scales': ['att_rate',
                        'max_hp_rate',
                        None,
                        'def_rate',
                        'att_rate',
                        'max_hp_rate'],
             'scorpion': ['max_hp_rate',
                          'att_rate',
                          None,
                          'def_rate',
                          'max_hp_rate',
                          'att_rate'],
             'archer': ['att_rate', 'cri', None, 'speed', 'att_rate', 'cri'],
             'goat': ['max_hp_rate',
                      'max_hp_rate',
                      None,
                      'def_rate',
                      'max_hp_rate',
                      'max_hp_rate'],
             'waterbearer': ['acc', 'speed', None, 'max_hp_rate', 'acc', 'speed'],
             'fish': ['def_rate', 'res', None, 'res', 'def_rate', 'res']},
 'knight': {'ram': ['max_hp_rate', 'acc', None, 'speed', 'max_hp_rate', 'acc'],
            'bull': ['att_rate',
                     'att_rate',
                     None,
                     'max_hp_rate',
                     'att_rate',
                     'att_rate'],
            'twins': ['speed', 'cri', None, 'att_rate', 'speed', 'cri'],
            'crab': ['max_hp_rate',
                     'def_rate',
                     None,
                     'max_hp_rate',
                     'max_hp_rate',
                     'def_rate'],
            'lion': ['att_rate', 'att_rate', None, 'cri', 'att_rate', 'att_rate'],
            'maiden': None,
            'scales': ['max_hp_rate',
                       'def_rate',
                       None,
                       'res',
                       'max_hp_rate',
                       'def_rate'],
            'scorpion': ['max_hp_rate',
                         'max_hp_rate',
                         None,
                         'att_rate',
                         'max_hp_rate',
                         'max_hp_rate'],
            'archer': ['max_hp_rate',
                       'speed',
                       None,
                       'def_rate',
                       'max_hp_rate',
                       'speed'],
            'goat': ['def_rate', 'res', None, 'def_rate', 'def_rate', 'res'],
            'waterbearer': ['def_rate',
                            'max_hp_rate',
                            None,
                            'cri',
                            'def_rate',
                            'max_hp_rate'],
            'fish': ['def_rate', 'res', None, 'max_hp_rate', 'def_rate', 'res']},
 'assassin': {'ram': ['att_rate', 'speed', None, 'cri', 'att_rate', 'speed'],
              'bull': ['att_rate', 'att_rate', None, 'speed', 'att_rate', 'att_rate'],
              'twins': ['att_rate', 'cri', None, 'acc', 'att_rate', 'cri'],
              'crab': ['max_hp_rate',
                       'max_hp_rate',
                       None,
                       'att_rate',
                       'max_hp_rate',
                       'max_hp_rate'],
              'lion': ['att_rate', 'att_rate', None, 'cri', 'att_rate', 'att_rate'],
              'maiden': ['max_hp_rate', 'acc', None, 'speed', 'max_hp_rate', 'acc'],
              'scales': ['att_rate', 'cri_dmg', None, 'speed', 'att_rate', 'cri_dmg'],
              'scorpion': ['att_rate',
                           'max_hp_rate',
                           None,
                           'cri',
                           'att_rate',
                           'max_hp_rate'],
              'archer': ['att_rate', 'cri', None, 'speed', 'att_rate', 'cri'],
              'goat': ['acc', 'speed', None, 'acc', 'acc', 'speed'],
              'waterbearer': ['speed', 'cri', None, 'cri', 'speed', 'cri'],
              'fish': ['acc', 'cri', None, 'speed', 'acc', 'cri']},
 'ranger': {'ram': None,
            'bull': ['att_rate', 'att_rate', None, 'cri', 'att_rate', 'att_rate'],
            'twins': ['acc', 'att_rate', None, 'att_rate', 'acc', 'att_rate'],
            'crab': None,
            'lion': ['att_rate', 'max_hp_rate', None, 'cri', 'att_rate', 'max_hp_rate'],
            'maiden': ['att_rate', 'att_rate', None, 'speed', 'att_rate', 'att_rate'],
            'scales': ['cri', 'att_rate', None, 'cri_dmg', 'cri', 'att_rate'],
            'scorpion': ['att_rate', 'cri', None, 'max_hp_rate', 'att_rate', 'cri'],
            'archer': ['speed', 'speed', None, 'att_rate', 'speed', 'speed'],
            'goat': ['speed', 'acc', None, 'acc', 'speed', 'acc'],
            'waterbearer': ['att_rate', 'cri', None, 'speed', 'att_rate', 'cri'],
            'fish': ['def_rate',
                     'max_hp_rate',
                     None,
                     'speed',
                     'def_rate',
                     'max_hp_rate']},
 'mage': {'ram': ['acc', 'cri', None, 'att_rate', 'acc', 'cri'],
          'bull': ['res', 'acc', None, 'speed', 'res', 'acc'],
          'twins': ['att_rate', 'acc', None, 'acc', 'att_rate', 'acc'],
          'crab': ['att_rate', 'att_rate', None, 'cri', 'att_rate', 'att_rate'],
          'lion': ['att_rate', 'att_rate', None, 'cri', 'att_rate', 'att_rate'],
          'maiden': ['att_rate', 'speed', None, 'cri', 'att_rate', 'speed'],
          'scales': ['max_hp_rate',
                     'max_hp_rate',
                     None,
                     'speed',
                     'max_hp_rate',
                     'max_hp_rate'],
          'scorpion': ['cri', 'att_rate', None, 'cri_dmg', 'cri', 'att_rate'],
          'archer': ['att_rate', 'cri', None, 'speed', 'att_rate', 'cri'],
          'goat': None,
          'waterbearer': ['att_rate', 'acc', None, 'max_hp_rate', 'att_rate', 'acc'],
          'fish': ['speed', 'max_hp_rate', None, 'speed', 'speed', 'max_hp_rate']},
 'manauser': {'ram': None,
              'bull': ['speed', 'res', None, 'res', 'speed', 'res'],
              'twins': ['res', 'max_hp_rate', None, 'res', 'res', 'max_hp_rate'],
              'crab': ['max_hp_rate',
                       'max_hp_rate',
                       None,
                       'def_rate',
                       'max_hp_rate',
                       'max_hp_rate'],
              'lion': None,
              'maiden': ['speed', 'acc', None, 'def_rate', 'speed', 'acc'],
              'scales': ['max_hp_rate',
                         'speed',
                         None,
                         'def_rate',
                         'max_hp_rate',
                         'speed'],
              'scorpion': ['acc', 'max_hp_rate', None, 'acc', 'acc', 'max_hp_rate'],
              'archer': ['speed', 'res', None, 'acc', 'speed', 'res'],
              'goat': None,
              'waterbearer': ['att_rate',
                              'speed',
                              None,
                              'att_rate',
                              'att_rate',
                              'speed'],
              'fish': ['max_hp_rate',
                       'def_rate',
                       None,
                       'res',
                       'max_hp_rate',
                       'def_rate']}}

# Material de cada nó, por raridade. "rune"/"greater"/"epic" viram runa do
# elemento do herói; "catalyst"/"epic_catalyst" viram catalisador da classe.
CUSTO_DESPERTAR = {'5': [[['rune', 10]],
       [['rune', 15], ['greater', 2]],
       [['rune', 20], ['greater', 10]],
       [['greater', 10], ['epic', 2]],
       [['epic', 6], ['catalyst', 15]],
       [['epic', 10], ['epic_catalyst', 10]]],
 '4': [[['rune', 8]],
       [['rune', 12], ['greater', 2]],
       [['rune', 17], ['greater', 8]],
       [['greater', 8], ['epic', 1]],
       [['epic', 5], ['catalyst', 12]],
       [['epic', 8], ['epic_catalyst', 8]]],
 '3': [[['rune', 5]],
       [['rune', 9]],
       [['rune', 12], ['greater', 6]],
       [['greater', 15]],
       [['epic', 4], ['catalyst', 9]],
       [['epic', 6], ['epic_catalyst', 6]]]}

# Grade de imprint. `dev` é a liberação (vale para o time), `self` é a
# concentração (vale para o próprio herói). O índice na lista é o grau, de Z a
# SSS; o nono valor é a fração por cópia e não é usado aqui.
IMPRINT_DEV = {'att_g3_s2': [0, 36, 54, 72, 90, 108, 126, 144, 29],
 'att_g3_s4': [0, 30, 45, 60, 75, 90, 105, 120, 24],
 'def_g3_s2': [0, 18, 27, 36, 45, 54, 63, 72, 14],
 'def_g3_s4': [0, 16, 24, 32, 40, 48, 56, 64, 12],
 'max_hp_g3_s2': [0, 175, 262, 350, 437, 525, 612, 700, 144],
 'max_hp_g3_s4': [0, 150, 225, 300, 375, 450, 525, 600, 120],
 'speed_g3_s2': [0, 3, 4, 6, 7, 9, 10, 12, 3],
 'speed_g3_s4': [0, 2, 3, 4, 5, 6, 7, 8, 2],
 'att_rate_g4_s2': [0, 0, 0.04, 0.06, 0.08, 0.1, 0.11, 0.12, 0.029],
 'att_rate_g4_s4': [0, 0, 0.03, 0.05, 0.06, 0.07, 0.08, 0.09, 0.024],
 'def_rate_g4_s2': [0, 0, 0.04, 0.06, 0.08, 0.1, 0.11, 0.12, 0.029],
 'def_rate_g4_s4': [0, 0, 0.03, 0.05, 0.06, 0.07, 0.08, 0.09, 0.024],
 'max_hp_rate_g4_s2': [0, 0, 0.04, 0.06, 0.08, 0.1, 0.11, 0.12, 0.029],
 'max_hp_rate_g4_s4': [0, 0, 0.03, 0.05, 0.06, 0.07, 0.08, 0.09, 0.024],
 'speed_g4_s2': [0, 0, 4, 6, 8, 10, 12, 14, 4],
 'speed_g4_s4': [0, 0, 3, 4, 6, 7, 9, 10, 3],
 'cri_g4_s2': [0, 0, 0.05, 0.07, 0.09, 0.11, 0.13, 0.15, 0.043],
 'cri_g4_s4': [0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.13, 0.036],
 'acc_g4_s2': [0, 0, 0.05, 0.07, 0.09, 0.11, 0.13, 0.15, 0.043],
 'acc_g4_s4': [0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.13, 0.036],
 'res_g4_s2': [0, 0, 0.05, 0.07, 0.09, 0.11, 0.13, 0.15, 0.043],
 'res_g4_s4': [0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.13, 0.036],
 'coop_g4_s2': [0, 0, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.009],
 'coop_g4_s4': [0, 0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.007],
 'att_rate_g5_s2': [0, 0, 0, 0.05, 0.08, 0.11, 0.13, 0.15, 0.043],
 'att_rate_g5_s4': [0, 0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.036],
 'def_rate_g5_s2': [0, 0, 0, 0.05, 0.08, 0.11, 0.13, 0.15, 0.043],
 'def_rate_g5_s4': [0, 0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.036],
 'max_hp_rate_g5_s2': [0, 0, 0, 0.05, 0.08, 0.11, 0.13, 0.15, 0.043],
 'max_hp_rate_g5_s4': [0, 0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.036],
 'speed_g5_s2': [0, 0, 0, 6, 9, 12, 14, 16, 5],
 'speed_g5_s4': [0, 0, 0, 4, 6, 8, 10, 12, 4],
 'cri_g5_s2': [0, 0, 0, 0.06, 0.09, 0.12, 0.15, 0.18, 0.058],
 'cri_g5_s4': [0, 0, 0, 0.05, 0.08, 0.11, 0.13, 0.15, 0.048],
 'acc_g5_s2': [0, 0, 0, 0.06, 0.09, 0.12, 0.15, 0.18, 0.058],
 'acc_g5_s4': [0, 0, 0, 0.05, 0.08, 0.11, 0.13, 0.15, 0.048],
 'res_g5_s2': [0, 0, 0, 0.06, 0.09, 0.12, 0.15, 0.18, 0.058],
 'res_g5_s4': [0, 0, 0, 0.05, 0.08, 0.11, 0.13, 0.15, 0.048],
 'coop_g5_s2': [0, 0, 0, 0.04, 0.06, 0.08, 0.09, 0.1, 0.012],
 'coop_g5_s4': [0, 0, 0, 0.03, 0.05, 0.07, 0.08, 0.09, 0.01]}

IMPRINT_SELF = {'att_rate_g5': [0, 0, 0, 0.07, 0.11, 0.15, 0.18, 0.21, 0.06],
 'max_hp_rate_g5': [0, 0, 0, 0.07, 0.11, 0.15, 0.18, 0.21, 0.06],
 'def_rate_g5': [0, 0, 0, 0.07, 0.11, 0.15, 0.18, 0.21, 0.06],
 'cri_g5': [0, 0, 0, 0.06, 0.09, 0.12, 0.15, 0.18, 0.056],
 'acc_g5': [0, 0, 0, 0.09, 0.14, 0.19, 0.23, 0.27, 0.09],
 'res_g5': [0, 0, 0, 0.09, 0.14, 0.19, 0.23, 0.27, 0.09],
 'coop_g5': [0, 0, 0, 0.04, 0.06, 0.08, 0.1, 0.12, 0.02],
 'att_rate_g4': [0, 0, 0.06, 0.09, 0.12, 0.14, 0.16, 0.18, 0.04],
 'max_hp_rate_g4': [0, 0, 0.06, 0.09, 0.12, 0.14, 0.16, 0.18, 0.04],
 'def_rate_g4': [0, 0, 0.06, 0.09, 0.12, 0.14, 0.16, 0.18, 0.04],
 'cri_g4': [0, 0, 0.05, 0.07, 0.09, 0.11, 0.13, 0.15, 0.042],
 'acc_g4': [0, 0, 0.08, 0.12, 0.15, 0.18, 0.21, 0.24, 0.068],
 'res_g4': [0, 0, 0.08, 0.12, 0.15, 0.18, 0.21, 0.24, 0.068],
 'coop_g4': [0, 0, 0.03, 0.05, 0.06, 0.07, 0.08, 0.09, 0.014],
 'att_g3': [0, 42, 63, 84, 105, 126, 147, 168, 36],
 'max_hp_g3': [0, 230, 345, 460, 575, 690, 805, 920, 180],
 'def_g3': [0, 22, 33, 44, 55, 66, 77, 88, 18],
 'cri_g3': [0, 0.04, 0.06, 0.08, 0.09, 0.1, 0.11, 0.12, 0.028],
 'acc_g3': [0, 0.06, 0.08, 0.1, 0.12, 0.14, 0.16, 0.18, 0.045],
 'res_g3': [0, 0.06, 0.08, 0.1, 0.12, 0.14, 0.16, 0.18, 0.045],
 'coop_g3': [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.009]}

# Custo de cada degrau de aprimoramento de habilidade, por raridade e pela
# quantidade de degraus que a habilidade tem. Conferido contra a tela do
# CeciliaBot: Abigail 5★, Ambush (7 degraus) começa em 1 molagora + 4.000 de
# ouro e termina em 4 molagora + 3 catalisadores épicos + 110.000.
CUSTO_APRIMORAMENTO = {'5': [None,
       [[['molagora', 3], ['catalyst', 8], ['gold', 52000]]],
       [[['molagora', 1], ['catalyst', 5], ['gold', 29000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 2], ['catalyst', 5], ['gold', 33000]],
        [['molagora', 4], ['epic_catalyst', 3], ['gold', 110000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 3], ['catalyst', 5], ['gold', 37000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 5], ['gold', 29000]],
        [['molagora', 3], ['catalyst', 7], ['gold', 47000]],
        [['molagora', 5], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 2], ['gold', 14000]],
        [['molagora', 2], ['catalyst', 4], ['gold', 28000]],
        [['molagora', 4], ['catalyst', 5], ['gold', 45000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 3], ['catalyst', 4], ['gold', 32000]],
        [['molagora', 4], ['catalyst', 7], ['gold', 55000]],
        [['molagora', 4], ['epic_catalyst', 3], ['gold', 110000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 2], ['catalyst', 5], ['gold', 33000]],
        [['molagora', 4], ['catalyst', 8], ['gold', 60000]],
        [['molagora', 4], ['epic_catalyst', 1], ['gold', 50000]],
        [['molagora', 4], ['epic_catalyst', 3], ['gold', 110000]]]],
 '4': [None,
       [[['molagora', 1], ['catalyst', 8], ['gold', 44000]]],
       [[['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 2], ['epic_catalyst', 1], ['gold', 38000]]],
       [[['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 3], ['epic_catalyst', 1], ['gold', 42000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 2], ['catalyst', 3], ['gold', 23000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 2], ['catalyst', 2], ['gold', 18000]],
        [['molagora', 2], ['catalyst', 4], ['gold', 28000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 2], ['catalyst', 2], ['gold', 18000]],
        [['molagora', 3], ['catalyst', 5], ['gold', 37000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 80000]]],
       [[['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['gold', 4000]],
        [['molagora', 1], ['catalyst', 1], ['gold', 9000]],
        [['molagora', 1], ['catalyst', 3], ['gold', 19000]],
        [['molagora', 2], ['catalyst', 6], ['gold', 38000]],
        [['molagora', 3], ['epic_catalyst', 1], ['gold', 42000]],
        [['molagora', 4], ['epic_catalyst', 2], ['gold', 42000]]]],
 '3': [None,
       [[['stigma', 300], ['gold', 4000]]],
       [[['stigma', 250], ['catalyst', 2], ['gold', 14000]],
        [['stigma', 650], ['catalyst', 3], ['gold', 24000]]],
       [[['stigma', 200], ['catalyst', 2], ['gold', 13000]],
        [['stigma', 450], ['catalyst', 3], ['gold', 21000]],
        [['stigma', 850], ['catalyst', 5], ['gold', 37000]]],
       [[['stigma', 150], ['gold', 2000]],
        [['stigma', 300], ['catalyst', 2], ['gold', 14000]],
        [['stigma', 550], ['catalyst', 3], ['gold', 23000]],
        [['stigma', 1100], ['catalyst', 4], ['gold', 35000]]],
       [[['stigma', 120], ['gold', 2000]],
        [['stigma', 270], ['gold', 4000]],
        [['stigma', 470], ['catalyst', 3], ['gold', 22000]],
        [['stigma', 740], ['catalyst', 4], ['gold', 30000]],
        [['stigma', 1100], ['catalyst', 5], ['gold', 40000]]],
       [[['stigma', 80], ['gold', 2000]],
        [['stigma', 180], ['gold', 3000]],
        [['stigma', 320], ['catalyst', 1], ['gold', 10000]],
        [['stigma', 530], ['catalyst', 2], ['gold', 18000]],
        [['stigma', 850], ['catalyst', 4], ['gold', 32000]],
        [['stigma', 1340], ['catalyst', 6], ['gold', 48000]]],
       [[['stigma', 50], ['gold', 1000]],
        [['stigma', 120], ['gold', 2000]],
        [['stigma', 230], ['gold', 4000]],
        [['stigma', 400], ['catalyst', 3], ['gold', 21000]],
        [['stigma', 650], ['catalyst', 4], ['gold', 29000]],
        [['stigma', 1000], ['catalyst', 5], ['gold', 39000]],
        [['stigma', 1450], ['catalyst', 6], ['gold', 50000]]],
       [[['stigma', 50], ['gold', 1000]],
        [['stigma', 100], ['gold', 2000]],
        [['stigma', 170], ['gold', 3000]],
        [['stigma', 280], ['catalyst', 1], ['gold', 9000]],
        [['stigma', 450], ['catalyst', 2], ['gold', 16000]],
        [['stigma', 700], ['catalyst', 3], ['gold', 25000]],
        [['stigma', 1050], ['catalyst', 5], ['gold', 39000]],
        [['stigma', 1400], ['catalyst', 7], ['gold', 54000]]]]}

MATERIAIS_SKILL = {"molagora": ("Molagora", "ma_moragora1"),
                   "gold": ("Ouro", "token_gold"),
                   "stigma": ("Estigma", "token_stigma")}
MATERIAIS_SKILL_EN = {"molagora": "MolaGora", "gold": "Gold", "stigma": "Stigma"}

GRAUS = ["Z", "D", "C", "B", "A", "S", "SS", "SSS"]

# nome de item dos catalisadores de classe, como o jogo mostra
CATALISADOR = {"knight": "Oath", "warrior": "Fighting Spirit", "assassin": "Secret",
               "ranger": "Sniper", "mage": "Mysterious", "manauser": "Benevolent"}
CATALISADOR_PT = {"knight": "Juramento", "warrior": "Espírito de Luta", "assassin": "Segredo",
                  "ranger": "Franco-Atirador", "mage": "Misterioso", "manauser": "Benevolente"}
RUNA = {"rune": (1, "Lesser Rune"), "greater": (2, "Greater Rune"), "epic": (3, "Epic Rune")}
RUNA_PT = {"rune": (1, "Runa Menor"), "greater": (2, "Runa Maior"), "epic": (3, "Runa Épica")}

# Ícones soltos que a ficha do personagem usa. Nomes conferidos no bundle do
# CeciliaBot; os de imprint são calculados, não fixos:
#   liberação   -> hero_dedi_p_<posições preenchidas>  (slots [0,1,0,1] = "24")
#   concentração-> hero_dedi_type2, sempre
#   grau        -> hero_dedi_a_<grau em minúsculo>     (a letra colorida)
ICONES_STAT = ("att", "def", "max_hp", "speed", "cri", "cri_dmg", "acc", "res", "coop")
ICONES_ESTRELA = ("cm_icon_star", "cm_icon_star_e", "cm_icon_star_j", "cm_icon_star_s")
FORMACOES = ("0", "12", "13", "14", "23", "24", "34", "1234")
ELEMENTOS = ("fire", "ice", "wind", "light", "dark")
SIGNOS = ("ram", "bull", "twins", "crab", "lion", "maiden",
          "scales", "scorpion", "archer", "goat", "waterbearer", "fish")


def icone_img(arquivo: str) -> str:
    """Um ícone solto da pasta /img do repositório de assets."""
    return _local_ou(f"img_{arquivo}.webp", f"{ASSETS}/img/{arquivo}.png")


def icone_stat(tipo: str) -> str:
    return icone_img(f"cm_icon_stat_{tipo}")


def icone_formacao(slots) -> str:
    """O losango que mostra em quais posições da formação o imprint vale."""
    pos = "".join(str(i + 1) for i, v in enumerate(slots or []) if v) or "0"
    return icone_img(f"hero_dedi_p_{pos}")


def icone_grau(grau: str) -> str:
    return icone_img(f"hero_dedi_a_{(grau or '').lower()}")


def icones_da_ficha() -> dict:
    """Tudo que a tela do personagem precisa e não depende do herói."""
    return {
        "stats": {t: icone_stat(t) for t in ICONES_STAT},
        "estrela": icone_img("cm_icon_star"),
        "estrela_vazia": icone_img("cm_icon_star_e"),
        "estrela_desperta": icone_img("cm_icon_star_j"),
        "alma": icone_img("cm_icon_star_s"),
        "recarga": icone_img("cm_icon_etctime_b2"),
        "concentracao": icone_img("hero_dedi_type2"),
        "graus": {g: icone_grau(g) for g in GRAUS},
    }


# ---------------------------------------------------------------------------
# Espelho
# ---------------------------------------------------------------------------

def _ler(caminho: Path, padrao):
    try:
        return json.loads(caminho.read_text(encoding="utf-8"))
    except Exception:
        return padrao


def _gravar(caminho: Path, dados) -> None:
    PASTA.mkdir(parents=True, exist_ok=True)
    # tmp único + replace com re-tentativa (o painel lê estes arquivos)
    gravar_json(caminho, dados)
    # o que este processo acabou de gravar aparece na leitura seguinte, sem
    # esperar a folga do `_mtime_recente`
    _esquecer_carimbos(caminho)


async def _pegar(session, url, tentativas=3):
    for n in range(tentativas):
        try:
            async with session.get(url, timeout=TIMEOUT) as r:
                if r.status == 200:
                    return await r.json(content_type=None)
                if r.status == 404:
                    return None
        except Exception:
            pass
        await asyncio.sleep(0.8 * (n + 1))
    return None


# Campos guardados de cada herói. O resto do que a API devolve (perfil, dublagem,
# relacionamento, changelog, skin) não entra em nenhuma tela nossa — guardar
# viraria peso morto no arquivo e no navegador.
CAMPOS_HEROI = ("_id", "id", "name", "rarity", "role", "attribute", "zodiac",
                "stats", "devotion", "self_devotion", "skills", "ex_equip")
CAMPOS_ARTEFATO = ("_id", "id", "identifier", "name", "story", "description",
                   "values", "role", "rarity", "stats", "hero", "common",
                   "buff", "debuff")


def _limpo(t):
    """Texto do jogo vem com espaço inquebrável (U+00A0) e sobra de espaço nas
    pontas. Como o dicionário de tradução casa por texto exato, uma frase com
    NBSP no fim vira uma chave diferente da mesma frase sem ele — e a tradução
    nunca pega. Normaliza na entrada, uma vez, em vez de tratar caso a caso."""
    if not isinstance(t, str):
        return t
    return t.replace(" ", " ").replace("​", "").strip()


def _enxugar(item, campos):
    return {c: _limpo(item[c]) for c in campos if c in item}


def _limpar_skill(s):
    """Tira das listas de buff/debuff/efeito o que a tela não usa."""
    def selos(lista):
        return [{"id": b.get("_id"), "nome": _limpo(b.get("name")),
                 "texto": _limpo(b.get("description")) or "", "src": b.get("src")}
                for b in (lista or []) if b.get("name")]
    return {
        "nome": _limpo(s.get("name")) or "",
        "texto": _limpo(s.get("description")) or "",
        # os {{variable}} do texto saem daqui, na ordem em que aparecem
        "valores": s.get("values") or [],
        "passiva": bool(s.get("passive")),
        "recarga": s.get("cooldown") or 0,
        "alma_ganha": s.get("soul_gain") or 0,
        "alma_queima": bool(s.get("soulburn")),
        "alma_custo": s.get("soul_requirement") or 0,
        "alma_texto": _limpo(s.get("soul_description")) or "",
        "melhorias": [{"valor": e.get("value"), "nome": _limpo(e.get("name")) or "",
                       "campo": e.get("string") or ""}
                      for e in (s.get("enhancements") or [])],
        "multiplicadores": (s.get("multipliers") or "").strip(),
        "indice": s.get("skill") or 0,
        "buff": selos(s.get("buff")), "debuff": selos(s.get("debuff")),
        "efeitos": selos(s.get("common")),
    }


def _limpar_heroi(h):
    d = _enxugar(h, CAMPOS_HEROI)
    d["skills"] = [_limpar_skill(s) for s in (h.get("skills") or [])]
    exclusivo = (h.get("ex_equip") or [None])[0]
    if exclusivo:
        d["ex_equip"] = {
            "nome": _limpo(exclusivo.get("name")) or "",
            "texto": _limpo(exclusivo.get("description")) or "",
            "stat": exclusivo.get("stat") or {},
            "efeitos": [{"skill": e.get("skill"), "texto": _limpo(e.get("description")) or "",
                         "valores": e.get("values") or [],
                         "buff": [b.get("name") for b in (e.get("buff") or [])],
                         "debuff": [b.get("name") for b in (e.get("debuff") or [])]}
                        for e in (exclusivo.get("skills") or [])],
        }
    else:
        d["ex_equip"] = None
    # só os atributos de acampamento interessam da caixa `stats`; o resto é
    # estrutura de skill que a calculadora do painel não usa
    st = h.get("stats") or {}
    d["stats"] = {k: st.get(k) for k in ("bra", "int", "fai", "des")}
    return d


async def _espelhar(session, lista_nome, chave_de, limpar, arquivo, tudo=False):
    """Baixa `getList`, compara `updated_dt` com o espelho e busca só o que mudou."""
    lista = await _pegar(session, f"{API}/getList?list={lista_nome}")
    if not isinstance(lista, list) or not lista:
        print(f"  {lista_nome}: a API não devolveu lista — espelho mantido como está")
        return None, 0

    antigo = _ler(arquivo, {})
    guardados = antigo.get("itens") or {}
    carimbos = antigo.get("carimbos") or {}

    pendentes = []
    for it in lista:
        slug = it.get("_id")
        if not slug:
            continue
        carimbo = str(it.get("updated_dt") or it.get("created_dt") or 0)
        if tudo or carimbos.get(slug) != carimbo or slug not in {v.get("_id") for v in guardados.values()}:
            pendentes.append((slug, carimbo))

    print(f"  {lista_nome}: {len(lista)} no catálogo, {len(pendentes)} para baixar")
    if not pendentes:
        return guardados, 0

    trava = asyncio.Semaphore(SIMULTANEAS)
    novos = {}

    async def um(slug, carimbo):
        async with trava:
            item = await _pegar(session, f"{API}/getItem?list={lista_nome}&id={slug}")
        if not item:
            return
        chave = chave_de(item)
        if not chave:
            return
        novos[chave] = limpar(item)
        carimbos[slug] = carimbo

    feitos = 0
    for i in range(0, len(pendentes), 40):
        await asyncio.gather(*(um(s, c) for s, c in pendentes[i:i + 40]))
        feitos += len(pendentes[i:i + 40])
        print(f"    {feitos}/{len(pendentes)}", end="\r", flush=True)

    guardados.update(novos)
    _gravar(arquivo, {"itens": guardados, "carimbos": carimbos, "ts": time.time()})
    print(f"    {lista_nome}: {len(novos)} gravados, {len(guardados)} no total")
    return guardados, len(novos)


@functools.lru_cache(maxsize=1)
def _codigo_por_nome() -> dict:
    """Nome do artefato -> código do jogo (efw31), do catálogo que o painel já
    mantém. Serve de saída para os 73 artefatos que o CeciliaBot cadastrou sem
    o campo `identifier`: sem isto eles ficariam guardados sob o id interno
    deles (art0193) e nunca casariam com o resto do painel."""
    dados = _ler(e7_api.ARTIFACT_CACHE_FILE, {}).get("data") or {}
    return {nome: info["code"] for nome, info in dados.items() if info.get("code")}


CODIGO_ARTEFATO = re.compile(r"^ef[a-z0-9]{3}$")


@functools.lru_cache(maxsize=1)
def _nome_por_codigo() -> dict:
    """O inverso do `_codigo_por_nome`, para conferir se um identifier bate."""
    return {c: n for n, c in _codigo_por_nome().items()}


@functools.lru_cache(maxsize=1)
def _codigo_oficial_de_artefato_por_nome() -> dict:
    """Nome em inglês do artefato -> código do jogo, pelo catálogo da Smilegate.

    Mesmo papel que o `_codigo_por_nome` (que lê o catálogo do fribbels), mas
    a partir da fonte que **não atrasa**: em 17/09/2026 o fribbels tinha 279
    artefatos e a Smilegate 290, sem a `Custom-Made Power Anchor` (efw42) nem
    a `Sorrow of the Rose` (efr35), que são justamente as dos heróis novos.
    """
    return {n: c for c, n in (nomes_pt().get("artefatos_en") or {}).items() if n}


@functools.lru_cache(maxsize=1)
def _codigo_de_heroi_por_nome() -> dict:
    """Nome em inglês do herói -> código do jogo, pelo catálogo da Smilegate.

    Sai do `nomes_pt.json`, que o `_nomes_oficiais` já grava a cada passada.
    É a fonte **mais atual** que temos de código de herói: a Smilegate publica
    o herói no dia do lançamento, enquanto o `herodata` do fribbels (de onde o
    painel monta o índice) chega dias depois — quando chega.
    """
    return {n: c for c, n in (nomes_pt().get("herois_en") or {}).items() if n}


def _chave_heroi(item) -> str:
    """Sob qual código do jogo este herói é guardado.

    O compêndio cadastra o herói **antes** de saber o código do jogo: Haru e
    Renoa entraram na API do CeciliaBot com `id` vazio no dia do lançamento
    (17/09/2026). Como a chave saía direto do `id`, os dois caíam na mesma
    chave vazia e o espelho os descartava — o painel ficou com 386 heróis
    enquanto a API deles já tinha 388, e o Taka viu os personagens novos no
    e7codex e não aqui.

    Sem código, o nome resolve: o catálogo oficial da Smilegate traz os dois
    (c1192, c1193) no mesmo dia. Se nem assim aparecer, é herói anunciado e
    ainda não lançado — aí fica de fora até existir de verdade.
    """
    codigo = (item.get("id") or "").strip()
    if codigo:
        return codigo
    return _codigo_de_heroi_por_nome().get(item.get("name") or "", "")


def _chave_artefato(item) -> str:
    """Sob qual código do jogo este artefato é guardado.

    O `identifier` do compêndio parece a resposta óbvia, mas erra em alguns:
    a "Pipette Lance" vem marcada como efw36, que é o Ruyi Jingu Bang, e a
    "Staff of Ainz Ooal Gown" como efm29, que é o Umbral Keystones. Quando o
    catálogo diz que aquele código pertence a outro nome, o identifier está
    errado e vale mais a busca pelo nome. Um deles nem código de jogo traz
    ("art4_39"), e aí só o nome resolve.

    O artefato **recém-lançado** não tem nada disso: o compêndio o cadastra com
    `id` e `identifier` vazios, e o catálogo do fribbels ainda não o conhece.
    Sem a saída pelo catálogo oficial da Smilegate, os dois de 17/09/2026
    (efw42 e efr35, os dos heróis novos) caíam na mesma chave vazia e sumiam
    do espelho — 277 guardados contra 279 que a API deles já tinha.
    """
    nome = item.get("name") or ""
    por_nome = (_codigo_por_nome().get(nome)
                or _codigo_oficial_de_artefato_por_nome().get(nome))
    ident = item.get("identifier")
    # código de artefato do jogo é sempre "ef" + três (efw31, ef427, efh20);
    # os 279 do catálogo seguem isso sem exceção. A "Midnight Pizza Delivery"
    # vem com identifier "art4_39", que é id interno do compêndio, não código.
    if ident and not CODIGO_ARTEFATO.match(ident):
        ident = ""
    if ident:
        dono = _nome_por_codigo().get(ident)
        if dono and nome and dono != nome and por_nome:
            return por_nome        # o identifier aponta para outro artefato
        return ident
    return por_nome or item.get("id") or ""


# Desempate manual para nome em pt que a Smilegate deixou duplicado entre dois
# artefatos diferentes. O coreano (a língua de origem) distingue os dois, mas
# não há como saber por programa de qual deles a tradução veio — então o dono
# vai declarado aqui, conferido à mão contra o coreano:
#   efw21 작은 여왕의 거대 왕관 = a coroa;  efk21 3F herdou o nome dela
#   efh20 관조자의 눈 = o olhar;           efm31 매직 버블 메이커 herdou
# Fica inerte sozinho: no dia em que a tradução dos outros dois sair, o nome
# deixa de ser duplicado e este mapa não é consultado.
def _resolver_en(oficial: dict, fribbels: dict, compendio: dict) -> dict:
    """Nome em inglês por código, cruzando as três fontes.

    Nenhuma delas está certa sozinha:
      - o catálogo oficial da Smilegate herda nome de outro item nos códigos
        ef5xx (o ef510 aparece como "Elbris Ritual Sword", que é o efk02);
      - o do fribbels guarda grafia velha ("Succubus Mirror" para o ef427);
      - o compêndio erra o código de alguns ("Pipette Lance" gravado no efw36,
        que na verdade é o Ruyi Jingu Bang).

    Quando oficial e fribbels concordam, são duas fontes independentes dizendo
    a mesma coisa e isso basta. Quando divergem, o compêndio desempata; sem ele,
    o fribbels, que erra menos que o oficial nesses casos.
    """
    saida = {}
    for cod in set(oficial) | set(fribbels) | set(compendio):
        o, f, c = oficial.get(cod), fribbels.get(cod), compendio.get(cod)
        saida[cod] = o if (o and o == f) else (c or f or o or "")
    return saida


def _fribbels_por_codigo() -> dict:
    # Pelo `_lido` porque isto está no caminho de request: o `nomes_en_artefatos`
    # é chamado pelas rotas de artefatos e da linha do tempo, e com `_ler` o
    # catálogo do fribbels (42 KB) era reparseado a cada visita à aba.
    arq = e7_api.ARTIFACT_CACHE_FILE
    dados = _lido(str(arq), _mtime(arq)).get("data") or {}
    return {info["code"]: nome for nome, info in dados.items() if info.get("code")}


def nomes_en_artefatos() -> dict:
    """O nome em inglês que o painel mostra, já cruzado entre as três fontes."""
    return _resolver_en(nomes_pt().get("artefatos_en", {}),
                        _fribbels_por_codigo(),
                        {k: a["name"] for k, a in artefatos().items() if a.get("name")})


NOME_PT_DONO = {
    "A Coroa da Pequena Rainha": "efw21",   # efk21 é o "3F"
    "Olhar da Observadora": "efh20",        # efm31 é o "Magic Bubble Maker"
    "Espada Cerimonial de Elbris": "efk02",  # ef510 é outro artefato
    "Livro Antigo de Tagehel": "efm03",      # ef511 é outro artefato
}

# Nomes em português oficiais ou corrigidos para itens que a API da Smilegate
# omitiu ou onde a deduplicação teve que descartar a entrada duplicada.
NOMES_PT_EXTRA = {
    "artefatos": {
        "efk21": "3F",
        "efm31": "Criador de Bolhas Mágico",
        "ef440": "Bolo Especial de Morango",
        "ef510": "Machado do Mandato Celestial Desencadeado",
        "ef511": "Terra Onde a Luz Permanece",
    }
}


async def _nomes_oficiais(session):
    """Nome em português de herói e artefato, do catálogo público da Smilegate.

    É o único pedaço deste compêndio que tem fonte oficial — e o único
    traduzido. Serve de subtítulo: o nome em inglês continua sendo o principal
    porque é por ele que se procura em qualquer lugar do jogo e da comunidade.
    """
    saida = {"herois": {}, "artefatos": {}, "herois_en": {}, "artefatos_en": {}}
    falharam = []
    for chave, arq in (("herois", "epic7_hero"), ("artefatos", "epic7_artifact")):
        d = await _pegar(session, f"{OFICIAL}/{arq}.json")
        if not isinstance(d, dict) or "pt" not in d or "en" not in d:
            falharam.append(chave)
            continue
        pt = {it["code"]: it["name"] for it in d["pt"] if it.get("code")}
        en = {it["code"]: it["name"] for it in d["en"] if it.get("code")}
        saida[chave + "_en"] = en

        # Para decidir se dois códigos são o mesmo item, o inglês do catálogo
        # oficial não serve sozinho: nos códigos ef5xx ele também vem herdado
        # (o ef510 aparece como "Elbris Ritual Sword", que é o efk02). O
        # compêndio acerta esses, então ele tem a palavra final aqui.
        melhor = dict(en)
        if chave == "artefatos":
            melhor = _resolver_en(
                en, _fribbels_por_codigo(),
                {k: a["name"] for k, a in artefatos().items() if a.get("name")})

        # Nome em pt repetido tem duas causas bem diferentes, e só uma é erro:
        #
        #  - o mesmo item cadastrado sob dois códigos (a Smilegate faz isso em
        #    relançamento: "Sashe Ithanes" é efr04 e ef512). Aí o inglês também
        #    é igual, e o nome em pt vale para os dois.
        #  - item que ainda não foi traduzido e herdou o nome do vizinho: "3F"
        #    (efk21) aparece como "A Coroa da Pequena Rainha", que é o efw21.
        #    Aí o inglês diverge, e o nome em pt é lixo naquele código.
        #
        # Descartar todo nome repetido, como antes, jogava fora os legítimos
        # junto — a Coroa da Pequena Rainha ficava sem tradução por causa do 3F.
        por_nome = {}
        for c, n in pt.items():
            por_nome.setdefault(n, []).append(c)
        limpo, jogados = {}, 0
        for n, codigos in por_nome.items():
            ingleses = {melhor.get(c) for c in codigos}
            if len(codigos) == 1 or len(ingleses) == 1:
                for c in codigos:
                    limpo[c] = n
            elif NOME_PT_DONO.get(n) in codigos:
                limpo[NOME_PT_DONO[n]] = n
                jogados += len(codigos) - 1
            else:
                jogados += len(codigos)
        for cod, nome_extra in NOMES_PT_EXTRA.get(chave, {}).items():
            if cod not in limpo:
                limpo[cod] = nome_extra
        saida[chave] = limpo
        if jogados:
            print(f"  {chave}: {jogados} nome(s) em pt sem tradução própria, descartados")
    # Um catálogo falhou e o outro veio: o lado que falhou NÃO pode ir vazio
    # para o disco — apagaria os nomes pt e o `*_en` bons da passada anterior
    # (e o `_codigo_de_heroi_por_nome`, que sai daqui, ficaria vazio). Mantém
    # esse lado como estava no arquivo.
    if falharam and len(falharam) < 2:
        try:
            anterior = json.loads(ler_texto(ARQ_NOMES_PT))
        except (OSError, ValueError):
            anterior = {}
        if not isinstance(anterior, dict):
            anterior = {}
        for chave in falharam:
            for k in (chave, chave + "_en"):
                if isinstance(anterior.get(k), dict):
                    saida[k] = anterior[k]
            print(f"  {chave}: catálogo oficial não veio, mantido o da passada anterior")
    if saida["herois"] or saida["artefatos"]:
        _gravar(ARQ_NOMES_PT, saida)
        print(f"  nomes pt: {len(saida['herois'])} heróis, {len(saida['artefatos'])} artefatos")
    return saida


def _instante(v) -> int:
    """Qualquer das três grafias de data da linha do tempo -> epoch em ms.

    Os arquivos deles misturam os formatos dentro do mesmo campo: epoch em ms
    nos blocos de loja, ISO com Z nos banners recentes e `YYYY-MM-DD` seco nos
    de 2018/2019. Normalizar aqui, uma vez, evita ter três caminhos de parse
    espalhados pela tela — o navegador só vê número.
    """
    if isinstance(v, (int, float)):
        return int(v)
    texto = str(v or "").strip()
    if not texto:
        return 0
    # `fromisoformat` do 3.10 não engole o "Z"; data seca vira meia-noite UTC.
    if texto.endswith("Z"):
        texto = texto[:-1] + "+00:00"
    try:
        quando = datetime.datetime.fromisoformat(texto)
    except ValueError:
        return 0
    if quando.tzinfo is None:
        quando = quando.replace(tzinfo=datetime.timezone.utc)
    return int(quando.timestamp() * 1000)


def _elenco(entrada, chave) -> list:
    """Os `id` de herói (ou artefato) de uma entrada, sem os vazios.

    Banner sem elenco definido vem como `[{"id": ""}]` — é o caso do "Mystic
    Summon 40% Off", que é promoção de preço e não tem herói em destaque.
    """
    saida = []
    for item in (entrada.get(chave) or []):
        ident = str((item or {}).get("id") or "").strip()
        if ident and ident not in [s["id"] for s in saida]:
            saida.append({"id": ident, "novo": bool((item or {}).get("new"))})
    return saida


# Prefixo do código de artefato -> classe (conferido nos 223 do compêndio).
CLASSE_POR_PREFIXO = {"efa": "assassin", "efh": "manauser", "efk": "knight",
                      "efm": "mage", "efr": "ranger", "efw": "warrior"}


def _casar_artefatos_sem_nome(crus: list, por_nome_oficial: dict) -> dict:
    """id do e7codex -> código do jogo, para o artefato que lá vem sem nome.

    O e7codex publica a carta do artefato novo antes de saber o nome: o da
    Yufine Coelhinha Mafiosa (art0251, 29/10/2026) veio só com id e arte, e o
    casamento por nome o descartava. A Smilegate já tinha o código (efk26, "A
    Boss's Dignity"). Só casa quando sobra exatamente um de cada lado — um
    artefato novo sem nome lá e um código oficial que nenhum nome de lá reclama e
    que o compêndio não tem; com dois ou mais não há como saber qual é qual.
    """
    # Sem nome lá há outros quinze, itens antigos fora de uso; só conta o que
    # o e7codex marca como novo ou anunciado.
    sem_nome = [a.get("id") for a in crus if a.get("id") and not a.get("name")
                and (a.get("new") or a.get("announced"))]
    if len(sem_nome) != 1:
        return {}
    reclamados = {por_nome_oficial.get(a.get("name") or "") for a in crus}
    livres = [c for c in set(por_nome_oficial.values())
              if c[:3] in CLASSE_POR_PREFIXO and c not in reclamados and c not in artefatos()]
    return {sem_nome[0]: livres[0]} if len(livres) == 1 else {}


async def _espelhar_lancamentos(session):
    """Data de lançamento e situação de cada herói, do e7codex.

    Nenhuma das outras fontes diz **quando** o herói saiu: o catálogo do
    fribbels e o compêndio só dizem que ele existe, e a ordem de inserção
    deles não é confiável (era por ela que o selo "Novo" era decidido, e por
    isso ele vivia grudado em herói de dois meses atrás).

    Duas coisas vêm daqui:

    * `data` — a data ISO de lançamento, que decide quem é o herói mais novo.
    * `anunciado` — o campo `announced` do e7codex, que marca o herói já
      revelado e ainda não jogável. **Não** dá para deduzir isso de "sem data
      de lançamento": o `Support Model Brinus` (c1098) também não tem data e
      não é lançamento nenhum, é uma unidade antiga que nunca saiu. O próprio
      e7codex só põe o selo em quem tem `announced`, e o Brinus fica sem.

    Nome, raridade, elemento e classe vão junto porque o herói **anunciado
    costuma não existir em catálogo nenhum** — a Mei Lin (c1191) só existe
    aqui, e sem esses campos não dá para desenhar o cartão dela.
    """
    cabecalhos = {"User-Agent": NAVEGADOR, "Referer": E7CODEX + "/"}
    try:
        async with session.get(f"{E7CODEX}/data/units.json",
                               timeout=TIMEOUT, headers=cabecalhos) as r:
            if r.status != 200:
                print(f"  lançamentos: e7codex respondeu HTTP {r.status}, mantido o antigo")
                return
            unidades = await r.json(content_type=None)
    except Exception as e:
        print(f"  lançamentos: e7codex fora do ar ({type(e).__name__}), mantido o antigo")
        return
    if not isinstance(unidades, list):
        return

    fichas = {}
    for u in unidades:
        if u.get("kind") != "unit":
            continue
        cod = u.get("base_id")
        if not cod or cod in fichas:
            continue
        fichas[cod] = {
            # Lançamento do dia às vezes vem só com `new`/`new_since`, sem
            # `released`: a Moro Coelhinha Detetive (c2187, 29/10/2026) ficava
            # sem data, sem selo e — sem compêndio — fora do índice.
            "data": u.get("released") or (u.get("new_since") if u.get("new") else "") or "",
            "anunciado": bool(u.get("announced")),
            "nome": u.get("hero_name") or u.get("name") or "",
            "raridade": u.get("rarity") or 0,
            "elemento": u.get("attribute") or "",
            "classe": u.get("role") or "",
            # A linha do tempo casa herói por este apelido (`mei-lin`), não por
            # código. Sem gravar aqui, um herói anunciado nunca acha o próprio
            # retrato: ele não está no compêndio, só aqui.
            "apelido": u.get("hero_slug") or u.get("slug") or "",
        }
    if not fichas:
        return

    # Os artefatos moram em outro arquivo lá, e são a única fonte da arte de
    # artefato recém-lançado: o compêndio grava esses com `id` vazio, então o
    # `arti_<id>.webp` de sempre não tem nome de arquivo para procurar.
    artefatos_codex = {}
    try:
        async with session.get(f"{E7CODEX}/data/artifacts.json",
                               timeout=TIMEOUT, headers=cabecalhos) as r:
            crus = await r.json(content_type=None) if r.status == 200 else []
    except Exception:
        crus = []
    por_nome_oficial = _codigo_oficial_de_artefato_por_nome()
    crus = crus if isinstance(crus, list) else []
    # Os heróis vieram e os artefatos não (rede, HTTP de erro, resposta vazia):
    # a seção `artefatos` NÃO pode ir vazia para o disco — apagaria a arte e o
    # dono dos artefatos recém-lançados até a passada seguinte. Fica a da
    # passada anterior, como o `_nomes_oficiais` faz com os catálogos.
    artefatos_anteriores = None
    if not crus:
        anterior = _ler(ARQ_LANCAMENTOS, {})
        anteriores = anterior.get("artefatos") if isinstance(anterior, dict) else None
        if isinstance(anteriores, dict) and anteriores:
            artefatos_anteriores = anteriores
            print("  lançamentos: artefatos do e7codex não vieram, "
                  "mantidos os da passada anterior")
    sem_nome = _casar_artefatos_sem_nome(crus, por_nome_oficial)
    for a in crus:
        codigo = por_nome_oficial.get(a.get("name") or "") or sem_nome.get(a.get("id") or "")
        if not codigo or codigo in artefatos_codex:
            continue
        if not a.get("name"):
            # Deduzido do código: o prefixo diz a classe; raridade nenhuma fonte
            # diz ainda, e artefato de lançamento é 5★.
            a = dict(a, name=(nomes_pt().get("artefatos_en") or {}).get(codigo, ""),
                     rarity=a.get("rarity") or 5,
                     role=a.get("role") or CLASSE_POR_PREFIXO.get(codigo[:3], ""))
        # o dono também só vem daqui enquanto o compêndio não escreve o
        # artefato (a Joia do Dragão Flamejante, da Mei Lin, em 10/2026)
        dono = next((u for u in (a.get("owner_units") or [])
                     if isinstance(u, dict) and u.get("base_id")), {})
        artefatos_codex[codigo] = {
            "id": a.get("id") or "",
            "arte": a.get("art_full") or "",
            "nome": a.get("name") or "",
            "raridade": a.get("rarity") or 0,
            "classe": a.get("role") or "",
            "anunciado": bool(a.get("announced")),
            "data": a.get("new_since") or "",
            "heroi": {"codigo": dono["base_id"], "nome": dono.get("name") or ""} if dono else {},
        }
    if artefatos_anteriores is not None:
        artefatos_codex = artefatos_anteriores

    _gravar(ARQ_LANCAMENTOS, {"itens": fichas, "artefatos": artefatos_codex,
                              "ts": time.time()})
    anunciados = [c for c, f in fichas.items() if f["anunciado"]]
    print(f"  lançamentos: {len(fichas)} heróis, "
          f"anunciado(s): {', '.join(sorted(anunciados)) or 'nenhum'}"
          f" | {len(artefatos_codex)} artefatos do e7codex")


async def _espelhar_timeline(session):
    """Espelha o histórico de banners e a rotação das lojas.

    Guarda só o que a tela usa: tipo, começo, fim, elenco e o nome que o aviso
    deu ao evento. A `thumbnail` de cada banner fica de fora de propósito — é
    um link do CloudFront da Stove, e a aba inteira de imagem do painel é
    servida do nosso `cache/assets`. Baixar 559 artes de banner antigo para
    hotlinkar arte de terceiro seria trocar o retrato do herói (que já temos,
    e identifica melhor) por peso e por um IP nosso batendo em servidor alheio
    a cada visita.
    """
    itens, por_bloco = [], {}
    for bloco in BLOCOS_TIMELINE:
        dados = await _pegar(session, f"{TIMELINE}/{bloco}.json")
        if not isinstance(dados, list):
            print(f"  linha do tempo {bloco}: sem resposta, mantido o antigo")
            return
        for entrada in dados:
            datas = entrada.get("dt") or []
            inicio = _instante(datas[0] if datas else 0)
            fim = _instante(datas[1] if len(datas) > 1 else 0)
            if not inicio or not fim:
                continue
            itens.append({
                "tipo": bloco,
                "inicio": inicio,
                "fim": fim,
                "nome": _limpo(entrada.get("name") or ""),
                "herois": _elenco(entrada, "c"),
                "artefatos": _elenco(entrada, "a"),
            })
        por_bloco[bloco] = len(dados)

    itens.sort(key=lambda e: e["inicio"])
    _gravar(ARQ_TIMELINE, {"itens": itens, "ts": time.time()})
    print("  linha do tempo: " + ", ".join(f"{b} {n}" for b, n in por_bloco.items()))


async def renovar_catalogos(session):
    """Rebaixa o catálogo de heróis e o de artefatos, sem esperar o TTL.

    Os dois têm validade de 24 h e se renovam sozinhos quando alguma consulta
    esbarra no vencimento — o que faria um herói recém-lançado demorar até um
    dia para aparecer. Forçando aqui, a espera cai para a próxima passada da
    rotina. O painel percebe pelo mtime do arquivo e refaz o índice sozinho.
    """
    for url, arquivo in ((e7_api.HERO_CACHE_URL, e7_api.HERO_CACHE_FILE),
                         (e7_api.ARTIFACT_CACHE_URL, e7_api.ARTIFACT_CACHE_FILE)):
        try:
            async with session.get(url, timeout=TIMEOUT) as r:
                if r.status != 200:
                    print(f"  catálogo {arquivo.name}: HTTP {r.status}, mantido o antigo")
                    continue
                dados = await r.json(content_type=None)
        except Exception as e:
            print(f"  catálogo {arquivo.name}: {type(e).__name__}, mantido o antigo")
            continue
        if not isinstance(dados, dict) or not dados:
            print(f"  catálogo {arquivo.name}: resposta vazia, mantido o antigo")
            continue
        e7_api._save_disk_json(arquivo, dados, time.time())
        print(f"  catálogo {arquivo.name}: {len(dados)} itens")


async def atualizar(tudo=False):
    async with aiohttp.ClientSession() as session:
        print("Renovando catálogos...")
        await renovar_catalogos(session)
        _lido.cache_clear()      # o nome->código do fribbels vem desses arquivos
        _codigo_por_nome.cache_clear()
        _nome_por_codigo.cache_clear()
        print("Espelhando o compêndio...")
        await _espelhar(session, "hero", _chave_heroi,
                        _limpar_heroi, ARQ_HEROIS, tudo)
        await _espelhar(session, "artifact", _chave_artefato,
                        lambda a: _enxugar(a, CAMPOS_ARTEFATO), ARQ_ARTEFATOS, tudo)
        await _nomes_oficiais(session)
        # O `_nomes_oficiais` acabou de reescrever o nomes_pt.json, e é dele que
        # sai o nome->código oficial. Sem limpar, o `_espelhar_lancamentos`
        # logo abaixo reusaria o mapa que o `_chave_artefato` congelou lá em
        # cima, montado com o arquivo da passada anterior — e o artefato
        # lançado hoje ficaria sem código, logo sem a carta do e7codex, até a
        # rotina de amanhã.
        _codigo_oficial_de_artefato_por_nome.cache_clear()
        _codigo_de_heroi_por_nome.cache_clear()
        await _espelhar_lancamentos(session)
        await _espelhar_timeline(session)

# ---------------------------------------------------------------------------
# Leitura (é o que o painel usa; não toca a rede)
# ---------------------------------------------------------------------------

def _mtime(caminho: Path) -> float:
    try:
        return caminho.stat().st_mtime
    except OSError:
        return 0.0


# Por quantos segundos o carimbo de um arquivo vale sem novo `stat()`. Zero
# desliga a folga (cada chamada confere o disco, como o `_mtime`).
FOLGA_DO_CARIMBO = 1.0
# A folga só vale para arquivo em repouso: o que foi mexido há menos que isto
# é conferido a cada chamada. Quem acabou de gravar (uma rotina, um teste) lê
# em seguida e espera ver o que gravou; o arquivo parado há horas, que é o caso
# do painel no ar, é o que não precisa de `stat` a cada frase traduzida.
REPOUSO_DO_CARIMBO = 60.0
_carimbos_recentes = {}     # caminho -> (instante da conferência, mtime)


def _mtime_recente(caminho: Path) -> float:
    """O `_mtime`, conferido no disco no máximo uma vez por FOLGA_DO_CARIMBO
    enquanto o arquivo está em repouso.

    Só para as leituras quentes: o `pt()` roda milhares de vezes para montar
    uma resposta e cada chamada fazia cinco `stat()`, um por arquivo de
    tradução — num perfil, 0,60 s de 0,82 s eram `stat`. Arquivo trocado
    continua aparecendo sem reiniciar o painel, só que em até um segundo.
    Quem lê para regravar (ler, mexer, gravar) usa o `_mtime` exato."""
    chave = str(caminho)
    agora = time.monotonic()
    visto = _carimbos_recentes.get(chave)
    if (visto is not None and 0 <= agora - visto[0] < FOLGA_DO_CARIMBO
            and time.time() - visto[1] >= REPOUSO_DO_CARIMBO):
        return visto[1]
    carimbo = _mtime(caminho)
    _carimbos_recentes[chave] = (agora, carimbo)
    return carimbo


def _esquecer_carimbos(caminho=None) -> None:
    """Faz a próxima leitura conferir o disco de novo: a de um arquivo só ou,
    sem argumento, a de todos."""
    if caminho is None:
        _carimbos_recentes.clear()
    else:
        _carimbos_recentes.pop(str(caminho), None)


@functools.lru_cache(maxsize=16)
def _lido(caminho: str, _carimbo: float) -> dict:
    """O `_carimbo` é o mtime do arquivo: entra na chave do cache só para que
    uma atualização do espelho apareça sem reiniciar o painel."""
    return _ler(Path(caminho), {})


ARQ_AJUSTE_ARTE = Path(__file__).resolve().parents[1] / "data/ajuste_arte_catalogo.json"


def ajustes_de_arte() -> dict:
    """Código do herói -> {"largura", "deslocamento"} da arte do cartão que
    precisa andar para o rosto cair onde cai nos outros (ver o "sobre" do
    data/ajuste_arte_catalogo.json)."""
    return _lido(str(ARQ_AJUSTE_ARTE), _mtime(ARQ_AJUSTE_ARTE)).get("herois") or {}


def herois() -> dict:
    """Código do herói (c1144) -> ficha do compêndio."""
    return _lido(str(ARQ_HEROIS), _mtime(ARQ_HEROIS)).get("itens") or {}


def artefatos() -> dict:
    """Código do artefato (efw31) -> ficha do compêndio."""
    return _lido(str(ARQ_ARTEFATOS), _mtime(ARQ_ARTEFATOS)).get("itens") or {}


def lancamentos() -> dict:
    """Código do herói -> {data, anunciado, nome, raridade, elemento, classe}."""
    return _lido(str(ARQ_LANCAMENTOS), _mtime(ARQ_LANCAMENTOS)).get("itens") or {}


def artefatos_do_codex() -> dict:
    """Código do artefato -> {id, arte, nome, raridade, classe, anunciado, data, heroi}."""
    return _lido(str(ARQ_LANCAMENTOS), _mtime(ARQ_LANCAMENTOS)).get("artefatos") or {}


def linha_do_tempo() -> list:
    """Banners e rotações de loja, do mais antigo para o mais novo."""
    base = _lido(str(ARQ_TIMELINE), _mtime(ARQ_TIMELINE)).get("itens") or []
    oficiais = timeline_oficial().get('itens', [])
    # Retificações verificadas na Stove sobrevivem ao próximo espelhamento, e
    # tomam o lugar do evento do e7codex que é o mesmo. O mesmo nem sempre tem
    # o mesmo horário: a troca de loja de 19/11/2026 começava às 03:00 no
    # e7codex e às 09:00 no aviso, e a de dezembro terminava um dia depois,
    # e as duas apareciam na tela. Mesmo tipo, períodos que se cruzam e algum
    # herói ou artefato em comum bastam para ser o mesmo evento.
    #
    # O item em comum também vale para horário idêntico. Antes a chave era só
    # (tipo, início, fim), e os banners duplos do e7codex (dois heróis em
    # destaque ao mesmo tempo, como Ken e Haste) colidiam: só o último ficava,
    # e 103 banners sumiam da Linha do Tempo.
    def itens(e):
        return {('h', x.get('id')) for x in e.get('herois') or []} | \
               {('a', x.get('id')) for x in e.get('artefatos') or []}

    def mesmo(e, oficial):
        return (e['tipo'] == oficial['tipo']
                and e['inicio'] < oficial['fim'] and oficial['inicio'] < e['fim']
                and bool(itens(e) & itens(oficial)))

    restantes = [e for e in base if not any(mesmo(e, o) for o in oficiais)]
    return sorted(restantes + list(oficiais), key=lambda e: e['inicio'])


def timeline_oficial():
    return _lido(str(ARQ_TIMELINE_OFICIAL), _mtime(ARQ_TIMELINE_OFICIAL)) or {}


def codigos_de_heroi() -> set:
    """Todo herói que já existe para nós, além do catálogo do fribbels (que
    atrasa dias num lançamento).

    Um lugar só para a regra, que estava copiada em quatro scripts. Em
    02/12/2026 o e7codex tirou o `data` da Cecília Coelhinha Maid uma semana
    depois do lançamento: o índice do painel, as poses da ficha e o manifesto
    de animações perderam a heroína na mesma rodada da rotina. A Linha do
    Tempo oficial não desfaz lançamento, então ela entra também."""
    return somar_codigos_de_heroi(herois(), lancamentos(), timeline_oficial())


def somar_codigos_de_heroi(compendio: dict, lancados: dict, oficial: dict) -> set:
    """A conta do `codigos_de_heroi`, sem ler disco: o `update_builds_media`
    passa os arquivos que já leu (e os testes dele passam os de mentira)."""
    codigos = set(compendio or {})
    codigos |= {c for c, f in (lancados or {}).items() if f.get("anunciado") or f.get("data")}
    codigos |= {f["codigo"] for f in ((oficial or {}).get("herois") or {}).values()
                if f.get("codigo")}
    return codigos


def nomes_pt() -> dict:
    """Nome oficial por código, em pt e em en. O `en` serve de fonte da verdade
    quando o catálogo do fribbels traz nome velho ou duas grafias do mesmo
    item."""
    padrao = {"herois": {}, "artefatos": {}, "herois_en": {}, "artefatos_en": {}}
    base = _lido(str(ARQ_NOMES_PT), _mtime(ARQ_NOMES_PT)) or padrao
    stove = _lido(str(ARQ_STOVE_PT), _mtime(ARQ_STOVE_PT)) or {}
    # Ficha manual (data/timeline_official.json) de quem ainda
    # não está em fonte nenhuma: o nome em pt vem dela. Fica por baixo, para o
    # nome oficial da Stove ou o do arquivo de nomes ganhar quando chegarem.
    manual = timeline_oficial()
    manuais = {key: {str(f["codigo"]): str(f["nome_pt"])
                     for f in (manual.get(key) or {}).values()
                     if isinstance(f, dict) and f.get("codigo") and f.get("nome_pt")}
               for key in ("herois", "artefatos")}
    return {**base, **{key: {**manuais[key], **base.get(key, {}), **stove.get(key, {})}
                      for key in ("herois", "artefatos")}}


def sem_imagem() -> set:
    """Artefatos sem imagem em fonte nenhuma. A lista sai do aquecimento, que é
    quem de fato tenta baixar. Serve para a página não mandar o navegador
    buscar duas URLs que vão falhar — a Smilegate demora a devolver o 403, e
    até lá a carta fica com a imagem quebrada na tela."""
    return set(_lido(str(ARQ_SEM_IMAGEM), _mtime(ARQ_SEM_IMAGEM)).get("artefatos") or [])


def traducoes() -> dict:
    """Texto em inglês -> texto em pt-BR. Casamento exato: o texto do jogo é
    gerado por gabarito, então a mesma frase reaparece igual em heróis
    diferentes e uma entrada serve para todas as ocorrências."""
    arquivos = (ARQ_TRADUCOES, *TRADUCOES_DO_SITE, ARQ_STOVE_PT)
    return _traducoes_combinadas(tuple((str(p), _mtime_recente(p)) for p in arquivos))


def traducao_propria(texto: str):
    """A tradução nossa, sem o texto oficial da Stove por cima (ou None).

    A Stove tem a última palavra no `pt()`, mas o texto dela não traz as
    marcas `++buff++`/`--debuff--` do jogo; a nossa traz, e é dela que sai qual
    trecho do texto oficial é efeito (ver `recolorir`)."""
    arquivos = (ARQ_TRADUCOES, *TRADUCOES_DO_SITE)
    return _traducoes_combinadas(tuple((str(p), _mtime_recente(p)) for p in arquivos)).get(texto)


# duas combinações vivas: a completa (`traducoes`) e a sem Stove (`traducao_propria`)
@functools.lru_cache(maxsize=2)
def _traducoes_combinadas(arquivos: tuple) -> dict:
    # Mantém o cache de traduções existente e aplica as revisões versionadas.
    # O carimbo de cada arquivo invalida a combinação sem reiniciar o serviço.
    resultado = {}
    for caminho, carimbo in arquivos:
        dados = _lido(caminho, carimbo) or {}
        resultado.update(dados.get("traducoes", {}) if Path(caminho) == ARQ_STOVE_PT else dados)
    return resultado


def pt(texto: str) -> str:
    """Devolve a tradução quando existe; senão o original. Frase ainda não
    traduzida aparece em inglês em vez de sumir."""
    if not texto:
        return texto or ""
    return traducoes().get(texto, texto)


# ---------------------------------------------------------------------------
# Ícone ao lado do efeito destacado no texto da habilidade
# ---------------------------------------------------------------------------
#
# O texto marca o efeito com `++cascata++` (buff) e `--restrição--` (debuff),
# mas a marca é só o termo, sem dizer qual efeito do jogo ele é. Quem diz são
# as listas `buff`/`debuff` da habilidade, que trazem o id (`stic_danger_4`) e,
# com ele, o ícone. O casamento é feito no texto em inglês, onde termo e nome
# do efeito são a mesma língua ("immobilize" -> "Immobilize"); o português
# herda pela ordem das marcas, porque a tradução troca a palavra
# ("ocultamento" no texto, "Ocultação" no nome do efeito) mas não a sequência.

# A mesma conta de `marcar` em textoDoJogo (public.js): mesma regex, mesmo
# limite de aninhamento. Se as duas lerem o texto de jeitos diferentes, o
# ícone cai no termo errado — a página confere a contagem antes de usar.
_MARCA_TEXTO = re.compile(r"(\*\*|\+\+|--)([\s\S]+?)\1")


_TIPO_DA_MARCA = {"++": "buff", "--": "debuff", "**": "comum"}


def marcas_de_efeito(texto: str, comum: bool = False) -> list:
    """Os trechos `++buff++` e `--debuff--` (e `**comum**`, com `comum`), na
    ordem em que a página os desenha."""
    saida = []

    def andar(t, nivel):
        if nivel > 3:
            return
        for m in _MARCA_TEXTO.finditer(t):
            if comum or m.group(1) != "**":
                saida.append((_TIPO_DA_MARCA[m.group(1)], m.group(2)))
            andar(m.group(2), nivel + 1)

    andar(texto or "", 0)
    return saida


# O texto conjuga, o nome do efeito não: "enraged" é Rage, "asleep" é Sleep.
_FLEXOES = {
    "decreased": "decrease", "increased": "increase", "enraged": "rage",
    "stealthed": "stealth", "asleep": "sleep", "stunning": "stun", "stunned": "stun",
    "bleeding": "bleed", "bombs": "bomb", "provoked": "provoke",
    "invincibility": "invincible", "immortality": "immortal", "sealed": "seal",
    "targeted": "target", "silenced": "silence", "burning": "burn",
    "poisoned": "poison", "restricted": "restrict", "immobilized": "immobilize",
    "increases": "increase", "increasing": "increase", "decreases": "decrease",
    "decreasing": "decrease", "stuns": "stun", "healing": "heal", "deified": "deify",
    "swiit": "swift",   # erro de digitação do próprio texto do jogo
}
_FRASES = {"unable to be buffed": "cannot buff", "unable to be healed": "unhealable"}
# Sufixo de categoria, não de nome: "Concealment (Undispellable)" é o
# "concealment" do texto. "(Greater)" fica — distingue Increase Attack de
# Increase Attack (Greater).
_SUFIXO = re.compile(r"\((?:undispellable|unidspellable|unique effect)\)", re.I)
# Efeito genérico do compêndio sem arte própria no repositório de assets
_SEM_ICONE = re.compile(r"random_(?:de)?buff|class_debuff")


def _chave_efeito(nome: str) -> str:
    t = _SUFIXO.sub(" ", unicodedata.normalize("NFKD", nome or "").lower())
    t = "".join(c for c in t if not unicodedata.combining(c))
    palavras = re.findall(r"[a-z0-9]+", t)
    t = " ".join(_FLEXOES.get(p, p) for p in palavras)
    return _FRASES.get(t, t)


def _radicais(chave: str) -> set:
    return {p[:5] for p in chave.split() if len(p) > 2}


def icone_efeito(selo: dict) -> str:
    alvo = selo.get("src") or selo.get("id") or ""
    if not alvo or _SEM_ICONE.search(alvo):
        return ""
    return f"{ASSETS}/buff/{alvo}.png"


@functools.lru_cache(maxsize=2)
def _efeitos_globais(_carimbo: float) -> dict:
    """(tipo, chave do nome) -> efeito mais citado com esse nome no compêndio.

    Socorro para habilidade cuja lista veio vazia na fonte (Champion Zerato
    marca --stun-- e --sleep-- no texto e não lista debuff nenhum). Só casa
    nome exato: aqui um palpite erraria o ícone de herói que nem tem o efeito."""
    contagem = {}
    for h in herois().values():
        for s in h.get("skills") or []:
            for tipo in ("buff", "debuff"):
                for b in s.get(tipo) or []:
                    if not b.get("id"):
                        continue
                    chave = (tipo, _chave_efeito(b.get("nome")))
                    por_id = contagem.setdefault(chave, {})
                    item = por_id.setdefault(b["id"], [0, b])
                    item[0] += 1
    return {k: max(v.values(), key=lambda x: x[0])[1] for k, v in contagem.items()}


@functools.lru_cache(maxsize=2)
def _comuns_globais(_carimbo: float) -> dict:
    """Chave do nome -> efeito comum (`efeitos` da habilidade) mais citado com
    esse nome no compêndio. A mesma conta do `_efeitos_globais`."""
    contagem = {}
    for h in herois().values():
        for s in h.get("skills") or []:
            for b in s.get("efeitos") or []:
                if not b.get("id"):
                    continue
                por_id = contagem.setdefault(_chave_efeito(b.get("nome")), {})
                item = por_id.setdefault(b["id"], [0, b])
                item[0] += 1
    return {k: max(v.values(), key=lambda x: x[0])[1] for k, v in contagem.items()}


@functools.lru_cache(maxsize=2)
def _comuns_de_artefato(_carimbo: float) -> dict:
    """`_id` -> efeito comum (`common`) de artefato no compêndio."""
    por_id = {}
    for a in artefatos().values():
        for b in a.get("common") or []:
            if b.get("_id") and b.get("description"):
                por_id.setdefault(b["_id"], b)
    return por_id


ARQ_ESTADOS = Path(__file__).resolve().parents[1] / "data/efeitos_proprios.json"


def _termo_normal(termo: str) -> str:
    t = unicodedata.normalize("NFC", (termo or "").replace("’", "'")).lower()
    return " ".join(t.split())


@functools.lru_cache(maxsize=2)
def _estados(_carimbo: float) -> tuple:
    """(termo normalizado -> estado, [(regex, estado)]) do data/efeitos_proprios.json."""
    exatos, padroes = {}, []
    for e in _lido(str(ARQ_ESTADOS), _carimbo).get("estados") or []:
        for termo in e.get("termos") or []:
            if e.get("regex"):
                padroes.append((re.compile(termo, re.I), e))
            else:
                exatos[_termo_normal(termo)] = e
    return exatos, padroes


def estado_proprio(termo: str, tipo: str, en: bool) -> dict | None:
    """Efeito marcado no texto que o compêndio não descreve (promoção da Revna,
    Projéteis de Cântico, ganho de Alma...), já no idioma pedido, no formato
    de `efeitos_texto`: {tipo, nome, texto, icone}. None se não houver."""
    e = _estado_do_termo(termo)
    if not e or e.get("tipo") != tipo:
        return None
    if e.get("efeito"):
        # efeito que o compêndio tem, citado no texto por outra palavra
        b = _efeitos_globais(_mtime_recente(ARQ_HEROIS)).get((tipo, _chave_efeito(e["efeito"])))
        if not b:
            return None
        return {"tipo": tipo, "nome": b.get("nome") if en else pt(b.get("nome")),
                "texto": (b.get("texto") if en else pt(b.get("texto"))) or "",
                "icone": icone_efeito(b)}
    return {"tipo": tipo, "nome": e["nome"] if en else e.get("nome_pt") or e["nome"],
            "texto": e["texto"] if en else e.get("texto_pt") or e["texto"],
            "icone": f"{ASSETS}/{e['arte']}" if e.get("arte") else ""}


_MARCA_COR = re.compile(r"(\+\+|--)(.+?)\1")
_NEGRITO = re.compile(r"\*\*(.+?)\*\*")


def _estado_do_termo(termo: str):
    exatos, padroes = _estados(_mtime_recente(ARQ_ESTADOS))
    chave = _termo_normal(termo)
    return exatos.get(chave) or next((e for r, e in padroes if r.search(chave)), None)


def colorir_estados(texto_en: str, texto_pt: str) -> str:
    """No texto oficial em português, estado próprio que o inglês marca como
    buff/debuff e a Stove deixou em **negrito** (o Aroma Oculto da Byblis)
    volta a ter a cor. Só quantas vezes o inglês marca: o mesmo nome em
    negrito pode ser outra coisa (o ataque Projétil de Cântico da Renoa)."""
    if not texto_pt or not texto_en:
        return texto_pt
    falta = {}
    for _, termo in _MARCA_COR.findall(texto_en):
        e = _estado_do_termo(termo)
        if e:
            falta[id(e)] = falta.get(id(e), 0) + 1
    for _, termo in _MARCA_COR.findall(texto_pt):
        e = _estado_do_termo(termo)
        if e and id(e) in falta:
            falta[id(e)] -= 1

    def trocar(m):
        e = _estado_do_termo(m.group(1))
        marca = {"buff": "++", "debuff": "--"}.get((e or {}).get("tipo"))
        if not marca or falta.get(id(e), 0) <= 0:
            return m.group(0)
        falta[id(e)] -= 1
        return f"{marca}{m.group(1)}{marca}"
    return _NEGRITO.sub(trocar, texto_pt)


def completar_comuns_de_artefato(lista: list) -> list:
    """Os efeitos comuns do artefato da ficha manual com a descrição do
    compêndio. A ficha traz `_id`, nome e arte, mas não a `description`, e é
    ela que aparece ao passar o mouse no selo embaixo do efeito do artefato.
    O que a ficha traz fica por cima."""
    globais = _comuns_de_artefato(_mtime_recente(ARQ_ARTEFATOS))
    return [dict(globais.get(b.get("_id")) or {}, **b) for b in lista or []]


def com_dados_do_jogo(codigo: str, numero: int, skill: dict, en: bool = False) -> dict:
    """A habilidade do compêndio com o que o jogo diz só dela.

    O `translations/stove_pt.json` traz, em `habilidades`, o que não cabe no
    dicionário inglês -> português: texto que muda de um herói para outro e
    número que o jogo já alterou e o compêndio ainda não (valores, recarga,
    Almas, aprimoramentos). Em inglês entram só os números, e nem os `valores`
    quando o texto em inglês é de outra versão da habilidade (`so_pt`)."""
    dados = _lido(str(ARQ_STOVE_PT), _mtime_recente(ARQ_STOVE_PT)) or {}
    novo = ((dados.get("habilidades") or {}).get(codigo) or {}).get(str(skill.get("indice") or numero))
    if not novo:
        return skill
    saida = dict(skill)
    for campo in ("recarga", "alma_ganha", "melhorias", "multiplicadores", "valores"):
        if campo in novo and not (en and campo == "valores" and novo.get("so_pt")):
            saida[campo] = novo[campo]
    if en:
        return saida
    for campo in ("nome", "texto", "alma_texto"):
        if novo.get(campo):
            saida[campo + "_pt"] = novo[campo]
    if "efeitos" in novo:                    # habilidade refeita: os selos são outros
        saida.update(completar_efeitos({t: novo.get(t) or [] for t in ("buff", "debuff", "efeitos")}))
    return saida


def completar_efeitos(skill: dict) -> dict:
    """A habilidade da ficha manual com os efeitos no formato do compêndio.

    A ficha manual (data/timeline_official.json) cita o efeito só pelo nome em
    inglês (`{"nome": "Stealth"}`); o compêndio traz também id, descrição e
    arte. Sem isso o termo do texto não ganha ícone nem o cartão do efeito, e
    o selo embaixo da habilidade sai sem descrição. Cada nome vira o efeito do
    compêndio com o mesmo nome (o que a ficha trouxer a mais fica por cima);
    efeito que o compêndio ainda não tem fica como veio."""
    globais = _efeitos_globais(_mtime_recente(ARQ_HEROIS))
    comuns = _comuns_globais(_mtime_recente(ARQ_HEROIS))
    saida = dict(skill)
    for tipo in ("buff", "debuff", "efeitos"):
        lista = skill.get(tipo)
        if not lista:
            continue
        completa = []
        for b in lista:
            chave = _chave_efeito(b.get("nome"))
            achado = None if b.get("id") else (
                comuns.get(chave) if tipo == "efeitos" else globais.get((tipo, chave)))
            completa.append(dict(achado, **{k: v for k, v in b.items() if k != "nome"}) if achado else b)
        saida[tipo] = completa
    return saida


def _efeito_do_termo(termo: str, lista: list, tipo: str):
    n = _chave_efeito(termo)
    if not n:
        return None
    nomes = [(b, _chave_efeito(b.get("nome"))) for b in lista or []]
    for b, m in nomes:
        if m == n:
            return b
    for b, m in nomes:
        if len(m) >= 4 and len(n) >= 4 and (m in n or n in m):
            return b
    rn = _radicais(n)
    for b, m in nomes:
        if rn and rn == _radicais(m):
            return b
    # Nome exato no compêndio vem antes do radical parcial: "increased Hit
    # Chance" cabe nos radicais de "Increase Critical Hit Chance", mas é o
    # Increase Hit Chance que a lista da habilidade deixou de citar (Glenn).
    global_ = _efeitos_globais(_mtime_recente(ARQ_HEROIS)).get((tipo, n))
    if global_:
        return global_
    for b, m in nomes:
        rm = _radicais(m)
        if rn and rm and (rn <= rm or rm <= rn):
            return b
    return None


def _comum_do_termo(termo: str, lista: list):
    """Efeito comum (`**Penetrates**` -> Penetration) só da própria habilidade
    e só com casamento firme: o negrito também marca frase solta ("**all
    enemies**", "**dispelling two buffs**"), e ícone em frase solta engana."""
    n = _chave_efeito(termo)
    if not n:
        return None
    nomes = [(b, _chave_efeito(b.get("nome"))) for b in lista or []]
    rn = _radicais(n)
    for b, m in nomes:
        if m == n or (rn and rn == _radicais(m)):
            return b
    # O nome inteiro dentro do termo ("increases combat readiness of all
    # allies") casa, e vence o nome mais longo: "cannot counterattack" é Cannot
    # Trigger a Counterattack, não Counterattack.
    dentro = [(b, m) for b, m in nomes if len(m) >= 4 and f" {m} " in f" {n} "]
    if dentro:
        return max(dentro, key=lambda x: len(x[1]))[0]
    # O termo dentro do nome ("combat readiness" em Increase/Decrease Combat
    # Readiness) só quando não há dúvida de qual é.
    fora = [b for b, m in nomes if len(n) >= 4 and f" {n} " in f" {m} "]
    return fora[0] if len(fora) == 1 else None


# Nome que a Stove dá ao efeito no texto oficial e que não bate nem com a
# tradução nossa nem com o nome traduzido do efeito ("raiva" é Rage, que no
# resto do site é Fúria). Chave: o nome em inglês do efeito, como _chave_efeito.
_NOMES_DA_STOVE = {
    "rage": ["raiva"], "cannot buff": ["bloqueio de reforço"],
    "sleep": ["dormindo", "dormir", "adormecido"], "beguile": ["ludibriar"],
    "bind": ["confinado", "confinando", "confinar"], "stigma": ["mácula"],
    "daydream": ["delírio"], "loveliness": ["amabilidade"],
    "phantom sword": ["lâmina da ilusão"], "exploiting weak points": ["ruptura de fraqueza"],
    "seal": ["sela", "selar", "selá-los", "selado"], "lingering fragrance": ["aroma oculto"],
    "spirit lord s protection": ["bênção do lorde espiritual"],
    "poison": ["envenenado"], "venom": ["intoxicado"], "engulf": ["infringência"],
    "offensive mission": ["missão de ataque"], "defensive mission": ["missão de defesa"],
    "blood aura": ["sangue vital"], "war god": ["deusa da guerra", "deus da guerra"],
    "revive": ["reviver"], "injury": ["ferida"],
    "random buff": ["reforço aleatório", "reforços aleatórios"],
    "random debuff": ["penalidade aleatória", "penalidades aleatórias"],
    "restrict": ["conter", "contê-los", "contendo-o"], "curse": ["amaldiçoa", "amaldiçoar"],
    "vampirism": ["sede de sangue"], "cascade": ["dilúvio"], "dawn": ["aurora"],
    "mind s eye": ["terceiro olho"], "multilayer barrier": ["barreira multicamada"],
    "ferocious stand": ["postura inquebrável"], "redirected provoke": ["provocação direcionada"],
    "oasis all ride pass": ["cortesia do oásis"], "defensive magic": ["magia de defesa"],
    "sacred covenant": ["promessa sagrada"], "fracture": ["fenda"],
    "dragon eye milim eye": ["visão do dragão (olho de milim)"],
    "superhumanization": ["super-humanização"], "chain of chiron": ["chain of chiron"],
    "enhanced dual attack": ["reforço de ataque em dupla"], "bzzt": ["zás"],
    "detain": ["custódia"], "deterrence": ["inibição"], "willful flame": ["chama da determinação"],
    "pestilence": ["propagação da peste"], "weakness shared": ["revelar fraqueza"],
    "immobilize": ["rigidez"], "collapse": ["desintegra"], "pilfer": ["roubar"],
}


def _nomes_pt(b: dict) -> list:
    """Como o efeito pode aparecer escrito no texto em português."""
    return [pt(b.get("nome"))] + _NOMES_DA_STOVE.get(_chave_efeito(b.get("nome")), [])


def efeitos_no_texto(texto_en: str, texto_mostrado: str, buff: list, debuff: list,
                     efeitos: list = None) -> list:
    """Um item por marca de `texto_mostrado`, na ordem da página: o efeito do
    jogo que o termo nomeia, ou None quando não dá para saber. As marcas são
    `++`/`--`; com `efeitos` (a lista de efeitos comuns da habilidade), o
    `**negrito**` entra também, e casa só com efeito comum que tem ícone.

    `texto_en` é o mesmo texto no original. Cada tipo de marca é casado à
    parte: quando o texto mostrado tem tantas marcas daquele tipo quanto o
    inglês, o casamento feito em inglês vale pela ordem (com troca onde a
    tradução inverteu dois efeitos); quando não tem, cada termo traduzido
    procura o efeito pelo próprio texto."""
    comum = efeitos is not None
    listas = {"buff": buff or [], "debuff": debuff or [],
              "comum": [b for b in efeitos or [] if b.get("src")]}
    mostradas = marcas_de_efeito(texto_mostrado, comum)
    if not mostradas:
        return []
    originais = marcas_de_efeito(texto_en, comum)
    casados = [(_comum_do_termo(termo, listas["comum"]) if tipo == "comum"
                else _efeito_do_termo(termo, listas[tipo], tipo)) for tipo, termo in originais]
    propria = traducao_propria(texto_en)
    nossas = marcas_de_efeito(propria or "", comum)
    globais = None
    saida = [None] * len(mostradas)

    for tipo in listas:
        io = [i for i, (t, _) in enumerate(originais) if t == tipo]
        im = [i for i, (t, _) in enumerate(mostradas) if t == tipo]
        if not im:
            continue
        if len(io) == len(im):
            grupo = [casados[i] for i in io]
            # A tradução pode inverter a ordem ("barrier and immunity" virou
            # "imunidade e barreira" em Angelica S3): onde o termo traduzido
            # bate com o efeito do vizinho e não com o seu, os dois trocam.
            casa = lambda k, b: bool(b) and max(_parecido_pt(mostradas[im[k]][1], n) for n in _nomes_pt(b)) >= 3
            for k in range(len(grupo)):
                if casa(k, grupo[k]):
                    continue
                for j in range(len(grupo)):
                    if j != k and casa(k, grupo[j]) and not casa(j, grupo[j]):
                        grupo[k], grupo[j] = grupo[j], grupo[k]
                        break
            for k, i in enumerate(im):
                saida[i] = grupo[k]
            continue
        # Contagem diferente (texto da Stove recolorido só em parte): cada
        # termo procura o efeito pelo próprio texto, contra o termo da tradução
        # nossa alinhada ao inglês e contra os nomes do efeito em português.
        candidatos = [(n, b) for b in listas[tipo] for n in _nomes_pt(b)]
        candidatos += [(n, casados[i]) for i in io if casados[i] for n in _nomes_pt(casados[i])]
        ino = [i for i, (t, _) in enumerate(nossas) if t == tipo]
        if len(ino) == len(io):
            candidatos += [(nossas[a][1], casados[i]) for a, i in zip(ino, io) if casados[i]]
        for i in im:
            termo = mostradas[i][1]
            nota, achado = 0, None
            for n, b in candidatos:
                p = _parecido_pt(termo, n)
                if p > nota:
                    nota, achado = p, b
            if tipo == "comum" and nota < 3:
                achado = None
            elif nota < 3 and tipo != "comum":
                # O texto oficial às vezes cita efeito que a lista da
                # habilidade não tem (Glenn S3: "aumento de Chance de Acerto"):
                # vale qualquer efeito do compêndio, mas só com radicais iguais.
                if globais is None:
                    globais = [(t, n, b) for (t, _), b in _efeitos_globais(_mtime_recente(ARQ_HEROIS)).items()
                               for n in _nomes_pt(b)]
                for t, n, b in globais:
                    p = _parecido_pt(termo, n) if t == tipo else 0
                    if p >= 3 and p > nota:
                        nota, achado = p, b
            saida[i] = achado

    # negrito que embrulha buff/debuff ("**Imune a --atordoamento--**"): o
    # ícone fica com os de dentro
    for i, (tipo, termo) in enumerate(mostradas):
        if tipo == "comum" and marcas_de_efeito(termo):
            saida[i] = None
    return saida


# ---- recolorir o texto oficial da Stove ----
#
# O texto da Stove é o oficial, e por isso vence a tradução nossa no `pt()`.
# Só que ele não traz `++buff++`/`--debuff--`: em quase 400 habilidades o
# efeito chega como `**negrito**` (branco na tela, sem ícone) ou sem marca
# nenhuma. A tradução nossa diz, em português, qual termo é buff e qual é
# debuff; aqui esse termo é procurado nos trechos em negrito do texto oficial.

_PALAVRAS_VAZIAS = {"a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "em",
                    "no", "na", "nos", "nas", "por", "para", "com", "que", "se", "um",
                    "uma", "ao", "aos", "à", "às", "seu", "sua", "si", "mesmo", "própria",
                    "próprio", "propria", "proprio"}


def _palavras_pt(t: str) -> list:
    t = unicodedata.normalize("NFKD", (t or "").lower())
    t = "".join(ch for ch in t if not unicodedata.combining(ch))
    t = re.sub(r"\([^)]*\)", " ", t)
    # a Stove escreve "diminuir a Defesa" onde a tradução nossa e o nome do
    # efeito dizem "reduzir"/"Reduz": mesmo debuff
    return [re.sub(r"^diminu", "reduz", p) for p in re.findall(r"[a-z0-9]+", t)
            if p not in _PALAVRAS_VAZIAS]


def _parecido_pt(a: str, b: str) -> int:
    """0 a 4: o quanto dois trechos em português nomeiam a mesma coisa.
    4 igual, 3 mesmos radicais ("aumentar a Defesa" x "aumenta a Defesa"),
    2 um contém o outro, 1 os radicais de um cabem no outro. Radical igual
    vale mais que conter: "Chance de Acerto" contém-se em "Chance de Acerto
    Crítico", mas é outro efeito."""
    pa, pb = _palavras_pt(a), _palavras_pt(b)
    if not pa or not pb:
        return 0
    if pa == pb:
        return 4
    ra, rb = {p[:5] for p in pa}, {p[:5] for p in pb}
    if ra == rb:
        return 3
    sa, sb = " ".join(pa), " ".join(pb)
    if f" {sa} " in f" {sb} " or f" {sb} " in f" {sa} ":
        return 2
    return 1 if ra <= rb or rb <= ra else 0


def recolorir(texto_en: str, texto_pt: str, buff: list, debuff: list) -> str:
    """O texto em português com os efeitos marcados como no inglês.

    Só mexe quando o original tem `++`/`--` e o texto mostrado perdeu todos:
    cada `**trecho**` que nomeia um buff ou debuff da habilidade troca de
    marca e o resto fica como a Stove escreveu. Trecho que não dá para
    reconhecer continua em negrito: o texto oficial vale mesmo sem a cor."""
    if not texto_pt or not marcas_de_efeito(texto_en) or marcas_de_efeito(texto_pt):
        return texto_pt
    propria = traducao_propria(texto_en)
    listas = {"buff": buff or [], "debuff": debuff or []}
    candidatos = [(tipo, termo) for tipo, termo in marcas_de_efeito(propria or "")]
    for tipo, lista in listas.items():
        candidatos += [(tipo, n) for b in lista for n in _nomes_pt(b)]
    # o efeito que o inglês aponta, mesmo fora da lista da habilidade, com os
    # nomes que a Stove usa para ele ("raiva" para Rage)
    for tipo, termo in marcas_de_efeito(texto_en):
        b = _efeito_do_termo(termo, listas[tipo], tipo)
        if b:
            candidatos += [(tipo, n) for n in _nomes_pt(b)]

    def trocar(m):
        notas = {}
        for tipo, termo in candidatos:
            notas[tipo] = max(notas.get(tipo, 0), _parecido_pt(m.group(1), termo))
        b, d = notas.get("buff", 0), notas.get("debuff", 0)
        if b == d:   # nada parecido, ou empate entre buff e debuff
            return m.group(0)
        marca = "++" if b > d else "--"
        return f"{marca}{m.group(1)}{marca}"

    return re.sub(r"\*\*([^*]+?)\*\*", trocar, texto_pt)


# ---------------------------------------------------------------------------
# Cálculos
# ---------------------------------------------------------------------------

def _imprint_stove(h: dict):
    catalog = _lido(str(ARQ_STOVE_IMPRINTS), _mtime(ARQ_STOVE_IMPRINTS)) or {}
    return catalog.get('heroes', {}).get(h.get('id'))


def slots_imprint(h: dict):
    official = _imprint_stove(h)
    return list(official['positions']) if official is not None else (h.get('devotion') or {}).get('slots')


def imprints(h: dict) -> dict:
    """Os dois imprints do herói, priorizando os valores oficiais da Stove.

    `liberacao` é o bônus que o herói dá ao time inteiro (depende de quantos
    slots de formação ele tem preenchidos); `concentracao` é o que ele dá a si
    mesmo. Um herói 5★ só tem os graus de B para cima — por isso o corte."""
    official = _imprint_stove(h)
    if official is not None:
        return deepcopy(official["imprints"])
    raridade = h.get("rarity") or 5
    corte = raridade - 2
    graus = GRAUS[corte:]

    def linha(tabela, chave):
        """Devolve [(grau, valor)], não dicionário: o Flask ordena as chaves de
        um objeto JSON em ordem alfabética, e isso põe A antes de B — a escada
        de imprint saía fora de ordem na tela."""
        valores = tabela.get(chave)
        if not valores:
            return None
        return [[g, valores[i + corte]] for i, g in enumerate(graus)
                if i + corte < len(valores)]

    saida = {}
    dev = h.get("devotion") or {}
    if dev.get("type"):
        slots = len([s for s in (dev.get("slots") or []) if s])
        linha_dev = linha(IMPRINT_DEV, f"{dev['type']}_g{raridade}_s{slots}")
        if linha_dev:
            saida["liberacao"] = {"tipo": dev["type"], "graus": linha_dev, "slots": slots}

    prop = h.get("self_devotion") or {}
    if prop.get("type"):
        linha_self = linha(IMPRINT_SELF, f"{prop['type']}_g{raridade}")
        if linha_self:
            saida["concentracao"] = {"tipo": prop["type"], "graus": linha_self}
    return saida


def _material_skill(token: str, classe: str) -> dict:
    if token in ("catalyst", "epic_catalyst"):
        epico = token == "epic_catalyst"
        arquivo = f"ma_{classe}_es{2 if epico else 1}"
        base_en = CATALISADOR.get(classe, classe)
        base_pt = CATALISADOR_PT.get(classe, classe)
        nome_en = ("Epic " if epico else "") + base_en + " Catalyst"
        nome = ("Catalisador Épico de " if epico else "Catalisador de ") + base_pt
    else:
        nome, arquivo = MATERIAIS_SKILL.get(token, (token, token))
        nome_en = MATERIAIS_SKILL_EN.get(token, nome)
    return {"arquivo": arquivo, "nome": nome, "nome_en": nome_en, "icone": icone_item(arquivo)}


def aprimoramentos(h: dict, skill: dict) -> list:
    """Os degraus (+1, +2, ...) de uma habilidade: o que cada um melhora e o
    que custa. O ganho vem da API; o custo é tabela, indexada pela raridade do
    herói e pela quantidade de degraus que a habilidade tem."""
    passos = skill.get("melhorias") or []
    if not passos:
        return []
    tabela = (CUSTO_APRIMORAMENTO.get(str(h.get("rarity") or 5)) or [])
    custos = tabela[len(passos)] if len(passos) < len(tabela) else None
    classe = h.get("role") or ""
    saida = []
    for i, m in enumerate(passos):
        linha = (custos or [])[i] if custos and i < len(custos) else []
        saida.append({
            "grau": i + 1,
            "valor": m.get("valor"),
            "nome": m.get("nome") or "",
            "campo": m.get("campo") or "",
            "custos": [dict(_material_skill(t, classe), quantidade=q) for t, q in linha],
        })
    return saida


def _material(token: str, elemento: str, classe: str) -> dict:
    if token in ("catalyst", "epic_catalyst"):
        epico = token == "epic_catalyst"
        arquivo = f"ma_{classe}_es{2 if epico else 1}"
        base_en = CATALISADOR.get(classe, classe)
        base_pt = CATALISADOR_PT.get(classe, classe)
        nome_en = ("Epic " if epico else "") + base_en + " Catalyst"
        nome = ("Catalisador Épico de " if epico else "Catalisador de ") + base_pt
    else:
        n, nome = RUNA_PT.get(token, (1, "Runa"))
        _, nome_en = RUNA.get(token, (1, "Rune"))
        arquivo = f"ma_rune{elemento}{n}"
    return {"arquivo": arquivo, "nome": nome, "nome_en": nome_en, "icone": icone_item(arquivo)}


def despertar(h: dict) -> list:
    """Os seis nós da árvore de despertar: o que cada um dá e o que custa.

    Não vem da API — é fórmula. O nó vale o valor-base da tabela nos três
    primeiros degraus e o dobro nos três últimos, e todo nó dá ainda ataque e
    vida fixos (20/60 embaixo, 30/80 em cima)."""
    classe, signo = h.get("role"), h.get("zodiac")
    raridade = str(h.get("rarity") or 5)
    trilha = (DESPERTAR_POR_CLASSE.get(classe) or {}).get(signo)
    custos = CUSTO_DESPERTAR.get(raridade)
    if not trilha or not custos:
        return []

    elemento = h.get("attribute") or ""
    saida = []
    for i, tipo in enumerate(trilha):
        alto = i > 2
        ganhos = []
        if tipo:
            ganhos.append({"tipo": tipo, "valor": VALOR_DESPERTAR[tipo] * (2 if alto else 1)})
        ganhos.append({"tipo": "att", "valor": 30 if alto else 20})
        ganhos.append({"tipo": "max_hp", "valor": 80 if alto else 60})
        saida.append({
            "no": i + 1,
            "sobe_habilidade": tipo is None,
            "ganhos": ganhos,
            "custos": [dict(_material(t, elemento, classe), quantidade=q)
                       for t, q in custos[i]],
        })
    return saida


# ---------------------------------------------------------------------------
# Imagens (cópia local quando existe, link do espelho quando não)
# ---------------------------------------------------------------------------

def _local_ou(arquivo_webp: str, remoto: str) -> str:
    return e7_image.local_icon_url(arquivo_webp) or remoto


def skills_sem_imagem() -> set:
    """Habilidades que nenhuma fonte publica - anotadas pelo espelhamento."""
    return set(_lido(str(ARQ_SEM_IMAGEM), _mtime(ARQ_SEM_IMAGEM)).get("skills") or [])


def icone_skill(codigo: str, n: int) -> str:
    """Vazio quando nao existe imagem, em vez de um link que da 404.

    O padrao era devolver o endereco remoto sempre; nos 53 herois cujo icone nao
    existe em fonte nenhuma isso virava uma requisicao perdida por habilidade e
    um vao no card, porque a pagina apaga a imagem que falha ao carregar. Com
    vazio, a ficha nem cria o elemento."""
    local = e7_image.local_icon_url(f"skill_{codigo}_{n}.webp")
    if local:
        return local
    return "" if f"{codigo}_{n}" in skills_sem_imagem() else f"{ASSETS}/skill/sk_{codigo}_{n}.png"


def icone_exclusivo(codigo: str) -> str:
    return _local_ou(f"ee_{codigo}.webp", f"{ASSETS}/item/icon_eq_exclusive_{codigo}.png")


def icone_item(arquivo: str) -> str:
    return _local_ou(f"item_{arquivo}.webp", f"{ASSETS}/item/{arquivo}.png")


def arte_artefato(art_id: str) -> str:
    """A carta inteira do artefato — a arte grande, não o ícone quadrado."""
    return _local_ou(f"arti_{art_id}.webp", f"{ASSETS}/item_arti/{art_id}_fu.png")


def arte_por_codigo(codigo: str, art_id: str = "") -> str:
    """A carta de um artefato, pelo código do jogo.

    Primeiro a cópia vinda do repositório do CeciliaBot (indexada pelo id
    interno deles), depois a do epic7db, que cobre alguns que o outro não tem.
    Só devolve link local: se nenhuma das duas foi baixada, devolve vazio, e a
    tela desenha o marcador de "sem imagem" em vez de tentar buscar fora."""
    if art_id:
        local = e7_image.local_icon_url(f"arti_{art_id}.webp")
        if local:
            return local
    return e7_image.local_icon_url(f"arti_db_{codigo}.webp") or carta_versionada(codigo)


# Carta de artefato recém-anunciado, em static/artefatos/. A pasta mora só no servidor (fora
# do git desde 10/12/2026, como static/jogo/); quando o espelho baixar a
# carta dele, ela passa na frente desta.
PASTA_CARTAS_VERSIONADAS = Path(__file__).resolve().parents[1] / "static" / "artefatos"


def carta_versionada(codigo: str) -> str:
    if not re.fullmatch(r"[a-z0-9]{3,12}", codigo or ""):
        return ""
    return (f"/static/artefatos/arti_db_{codigo}.webp"
            if (PASTA_CARTAS_VERSIONADAS / f"arti_db_{codigo}.webp").is_file() else "")


def moldura_artefato() -> str:
    return _local_ou("arti_moldura.webp", f"{ASSETS}/item_arti/arti_frame_deco_2.png")


# ---------------------------------------------------------------------------
# Aquecimento das imagens
# ---------------------------------------------------------------------------

# O repositório de assets do CeciliaBot é servido pelo raw.githubusercontent e,
# medido, aguenta ~25 pedidos/s sem reclamar — nada a ver com o limite por IP
# que o repositório do fribbels impõe (por isso `warm_cache.py` espera 1,5 s
# entre downloads e aqui não). Mesmo assim vai de seis em seis: o ganho de ir
# mais rápido é pequeno e o risco de levar bloqueio não é.
IMAGENS_SIMULTANEAS = 6


def _sem_imagem_da_passada(anteriores, faltaram, incertos) -> set:
    """A lista de "sem imagem em fonte nenhuma" depois de uma passada.

    Entra quem a fonte disse que não existe (404). Quem deu erro de rede não
    se sabe: fica na lista se já estava e fora dela se não estava. O resto
    (baixou agora ou já tinha arquivo) sai."""
    return set(faltaram) | (set(anteriores) & set(incertos))


def _ja_tem(destino: Path) -> bool:
    """Existe *e* é uma imagem inteira. Arquivo cortado (queda no meio de uma
    gravação antiga) ou página de erro gravada como imagem conta como ausente
    e é baixado de novo; com o `exists()` puro ele ficava para sempre. O
    `verify()` lê só a estrutura: conferir a pasta inteira leva cerca de 1 s."""
    try:
        return destino.is_file() and e7_image.imagem_valida(destino.read_bytes())
    except OSError:
        return False


async def _baixar_webp(session, url, destino: Path, cabecalhos=None) -> str:
    """Baixa e converte para WebP. Devolve 'ok', 'tinha', 'faltou' ou 'erro'."""
    from PIL import Image
    if _ja_tem(destino):
        return "tinha"
    try:
        async with session.get(url, timeout=TIMEOUT, headers=cabecalhos) as r:
            if r.status == 404:
                return "faltou"
            if r.status != 200:
                return "erro"
            dados = await r.read()
    except Exception:
        return "erro"
    try:
        # codifica na memória e grava por troca atômica: uma queda no meio não
        # deixa um .webp pela metade no nome final
        saida = io.BytesIO()
        with Image.open(io.BytesIO(dados)) as bruta:
            bruta.convert("RGBA").save(saida, "WEBP", quality=85, method=6)
        e7_image._gravar_bytes(destino, saida.getvalue())
    except Exception:
        return "erro"
    return "ok"


async def _baixar_bruto(session, url, destino: Path, cabecalhos=None) -> str:
    """Grava os bytes como vieram, sem converter. Devolve 'ok'/'tinha'/'erro'.

    A arte de topo da ficha é procurada em disco pelo nome do arquivo remoto
    (`portrait_<cod>_su.png`), então ela precisa continuar sendo .png de
    verdade — gravar WebP com nome .png funcionaria por farejamento do
    navegador, mas é mentira no Content-Type.
    """
    if _ja_tem(destino):
        return "tinha"
    try:
        async with session.get(url, timeout=TIMEOUT, headers=cabecalhos) as r:
            if r.status != 200:
                return "erro"
            dados = await r.read()
        # Um 200 que não é imagem (página de erro, limite do host) ou um
        # download cortado, gravado direto no nome final, ficava para sempre:
        # o `exists()` de cima pula o arquivo dali em diante. Só vai para o
        # disco o que o PIL reconhece, e por troca atômica.
        if not e7_image.imagem_valida(dados):
            return "erro"
        e7_image._gravar_bytes(destino, dados)
    except Exception:
        return "erro"
    return "ok"


async def _retratos_do_e7codex(session, codigos) -> int:
    """Retrato e arte de cartão dos heróis que o `herodata` ainda não tem.

    O `warm_cache.baixar_rostos_do_catalogo` tira as duas imagens do
    `assets` de cada entrada do herodata — então herói que só existe no
    compêndio fica sem rosto e sem arte, e o cartão dele nasce com o ícone de
    reserva e o fundo vazio. O e7codex publica a arte no dia do anúncio, antes
    de todo mundo, e é a quarta fonte já mapeada aqui.

    São os mesmos dois tamanhos que o painel já usa: `face_<cod>_s` vira o
    `rosto_` (retrato redondo da lista) e `face_<cod>_l` vira o `arte_`
    (faixa larga ao fundo do cartão, 189x89 — a mesma proporção da que vem do
    fribbels).

    O caminho do arquivo **não é dedutível** do código: o Haru mora em
    `assets/c1192/` e o Renoa em `assets/c1193_1/`. Por isso o índice
    (`units.json`) é consultado em vez de montar a URL na mão.
    """
    if not codigos:
        return 0
    # Sem User-Agent de navegador o site devolve 403.
    cabecalhos = {"User-Agent": NAVEGADOR, "Referer": E7CODEX + "/"}
    try:
        async with session.get(f"{E7CODEX}/data/units.json",
                               timeout=TIMEOUT, headers=cabecalhos) as r:
            if r.status != 200:
                print(f"  retratos: e7codex respondeu HTTP {r.status}, pulando")
                return 0
            unidades = await r.json(content_type=None)
    except Exception as e:
        print(f"  retratos: e7codex fora do ar ({type(e).__name__}), pulando")
        return 0

    # código -> {"rosto": url pequena, "arte": url larga}
    por_codigo = {}
    for u in unidades if isinstance(unidades, list) else []:
        if u.get("kind") != "unit":
            continue
        cod = u.get("base_id")
        if not cod or cod in por_codigo:
            continue
        # As duas saem do `artworks`; o `thumb.png` do mesmo diretório é a arte
        # inteira em tamanho de pôster, que passa de 7 MB — não serve aqui.
        achadas = {}
        for caminho in (u.get("artworks") or []):
            if caminho.endswith(f"face_{cod}_s.png"):
                achadas["rosto"] = f"{E7CODEX}/{caminho}"
            elif caminho.endswith(f"face_{cod}_l.png"):
                achadas["arte"] = f"{E7CODEX}/{caminho}"
            elif caminho.endswith(f"face_{cod}_su.png"):
                achadas["su"] = f"{E7CODEX}/{caminho}"
        if achadas:
            por_codigo[cod] = achadas

    baixados = 0
    for cod in sorted(codigos):
        urls = por_codigo.get(cod) or {}
        for chave in ("rosto", "arte"):
            url = urls.get(chave)
            if not url:
                continue
            destino = e7_image.ASSET_CACHE_DIR / f"{chave}_{cod}.webp"
            if await _baixar_webp(session, url, destino, cabecalhos) == "ok":
                baixados += 1
        # A arte larga do topo da ficha. Sem ela a página escrevia "Arte
        # indisponível" no lugar do personagem inteiro.
        if urls.get("su"):
            destino = e7_image.ASSET_CACHE_DIR / f"portrait_{cod}_su.png"
            if await _baixar_bruto(session, urls["su"], destino, cabecalhos) == "ok":
                baixados += 1
    faltaram = [c for c in codigos if c not in por_codigo]
    print(f"  retratos do e7codex: {baixados} baixado(s)"
          + (f" | sem arte lá: {', '.join(sorted(faltaram))}" if faltaram else ""))
    return baixados


async def _cartas_de_artefato_do_e7codex(session, cartas: dict) -> int:
    """Carta dos artefatos que o CeciliaBot e o epic7db ainda não têm."""
    if not cartas:
        return 0
    cabecalhos = {"User-Agent": NAVEGADOR, "Referer": E7CODEX + "/"}
    baixados = 0
    for codigo, caminho in sorted(cartas.items()):
        destino = e7_image.ASSET_CACHE_DIR / f"arti_db_{codigo}.webp"
        if await _baixar_webp(session, f"{E7CODEX}/{caminho}", destino, cabecalhos) == "ok":
            baixados += 1
    print(f"  cartas de artefato do e7codex: {baixados} de {len(cartas)} que faltavam")
    return baixados


async def baixar_imagens():
    """Guarda localmente a arte das cartas de artefato e os ícones do compêndio.

    Dá para rodar quantas vezes quiser: pula o que já está em disco, então
    interromper no meio não perde nada. Enquanto um arquivo não estiver aqui, a
    página cai no link do repositório remoto — funciona igual, só depende de
    outro host.
    """
    e7_image.ASSET_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    dest = e7_image.ASSET_CACHE_DIR

    tarefas = []   # (url, destino)
    for codigo, art in artefatos().items():
        art_id = art.get("id")
        if art_id:
            tarefas.append((f"{ASSETS}/item_arti/{art_id}_fu.png", dest / f"arti_{art_id}.webp"))
    tarefas.append((f"{ASSETS}/item_arti/arti_frame_deco_2.png", dest / "arti_moldura.webp"))

    for codigo, h in herois().items():
        for n, skill in enumerate(h.get("skills") or [], 1):
            # Passiva as vezes e publicada como `pa_` em vez de `sk_`. O nome
            # local nao muda: quem le a ficha nao precisa saber disso.
            reserva = f"{ASSETS}/skill/pa_{codigo}_{n}.png" if skill.get("passiva") else ""
            tarefas.append((f"{ASSETS}/skill/sk_{codigo}_{n}.png", dest / f"skill_{codigo}_{n}.webp", reserva))
        if h.get("ex_equip"):
            tarefas.append((f"{ASSETS}/item/icon_eq_exclusive_{codigo}.png", dest / f"ee_{codigo}.webp", ""))

    materiais = [f"ma_rune{el}{n}" for el in ("fire", "ice", "wind", "light", "dark")
                 for n in (1, 2, 3)]
    materiais += [f"ma_{c}_es{n}" for c in CATALISADOR for n in (1, 2)]
    materiais += [arq for _, arq in MATERIAIS_SKILL.values()]
    for m in materiais:
        tarefas.append((f"{ASSETS}/item/{m}.png", dest / f"item_{m}.webp"))

    soltos = [f"cm_icon_stat_{t}" for t in ICONES_STAT]
    soltos += list(ICONES_ESTRELA) + ["cm_icon_etctime_b2", "hero_dedi_type2"]
    soltos += [f"hero_dedi_p_{p}" for p in FORMACOES]
    soltos += [f"hero_dedi_a_{g.lower()}" for g in GRAUS]
    soltos += [f"cm_icon_role_{r}" for r in CATALISADOR]
    soltos += [f"cm_icon_prom{e}" for e in ELEMENTOS]
    soltos += [f"cm_icon_zodiac_{z}" for z in SIGNOS]
    for i in soltos:
        tarefas.append((f"{ASSETS}/img/{i}.png", dest / f"img_{i}.webp"))

    # Artefato sem arte de carta ainda pode ter o ícone quadrado. Tenta a
    # Smilegate e, se ela recusar (403 é comum em lançamento recente), o
    # espelho do analyzer. Quem falhar nos dois entra na lista de sem imagem.
    conhecidos = artefatos()
    # Os anunciados e os já lançados entram junto: eles podem não estar no
    # compêndio (a Mei Lin só existia no e7codex) e são justamente os que
    # precisam da arte de lá.
    conhecidos_herois = sorted(codigos_de_heroi())
    nomes_en = nomes_en_artefatos()
    sem_carta = {c for c, a in conhecidos.items() if not a.get("id")}
    sem_carta |= {v["code"] for v in (_ler(e7_api.ARTIFACT_CACHE_FILE, {}).get("data") or {}).values()
                  if v.get("code") and v["code"] not in conhecidos}
    icones_artefato = [(c, e7_image.ASSET_CACHE_DIR / f"artifact_{c}_ico.png")
                       for c in sorted(sem_carta)]
    # os mesmos, para procurar a carta no epic7db (que casa por nome)
    faltam_carta = {c: nomes_en.get(c) or (conhecidos.get(c) or {}).get("name") or ""
                    for c in sorted(sem_carta)}
    faltam_carta = {c: n for c, n in faltam_carta.items() if n}

    print(f"{len(tarefas)} imagens no total.")
    contagem = {"ok": 0, "tinha": 0, "faltou": 0, "erro": 0}
    # Habilidade sem icone em fonte nenhuma. Sem registrar, a ficha emitia o
    # link remoto assim mesmo: 404 por habilidade, e um vao de 54 px no card
    # onde o `onerror` apagou a imagem. Sao 151, quase todo o elenco 3 estrelas.
    faltando_skill = set()
    # as que deram erro (rede, 5xx, imagem ilegível): não se sabe se existem
    incertas_skill = set()
    trava = asyncio.Semaphore(IMAGENS_SIMULTANEAS)

    async with aiohttp.ClientSession() as session:
        async def uma(url, destino, reserva=""):
            async with trava:
                estado = await _baixar_webp(session, url, destino)
                if estado == "faltou" and reserva:
                    estado = await _baixar_webp(session, reserva, destino)
                if destino.name.startswith("skill_"):
                    if estado == "faltou":
                        faltando_skill.add(destino.stem.removeprefix("skill_"))
                    elif estado == "erro":
                        incertas_skill.add(destino.stem.removeprefix("skill_"))
                contagem[estado] += 1

        for i in range(0, len(tarefas), 120):
            await asyncio.gather(*(uma(*t) for t in tarefas[i:i + 120]))
            feitos = sum(contagem.values())
            print(f"  {feitos}/{len(tarefas)}  (novas {contagem['ok']}, "
                  f"em cache {contagem['tinha']}, sem arte {contagem['faltou']}, "
                  f"erro {contagem['erro']})", end="\r", flush=True)

    # A lista era reescrita só com os 404 desta passada: a habilidade que hoje
    # deu erro de rede saía dela (e a ficha voltava a emitir o link que dá
    # 404), e numa passada sem 404 nenhum a lista velha nunca era esvaziada.
    # Agora: os 404 de hoje, mais as que já estavam e hoje não deu para conferir.
    registro = dict(_lido(str(ARQ_SEM_IMAGEM), _mtime(ARQ_SEM_IMAGEM)))
    anteriores = registro.get("skills")
    anteriores = set(anteriores) if isinstance(anteriores, list) else set()
    skills_sem = _sem_imagem_da_passada(anteriores, faltando_skill, incertas_skill)
    if faltando_skill or skills_sem != anteriores:
        registro["skills"] = sorted(skills_sem)
        registro["ts"] = time.time()
        _gravar(ARQ_SEM_IMAGEM, registro)

    print(f"\nImagens -> novas {contagem['ok']} | já tinha {contagem['tinha']} | "
          f"sem arte no repositório {contagem['faltou']} | erro {contagem['erro']}")

    # Herói que está no compêndio e ainda não tem retrato (ou arte) em disco.
    # Quem abastece os dois é o `warm_cache`, a partir do herodata do fribbels —
    # então é exatamente o herói recém-lançado que fica de fora.
    sem_retrato = [c for c in conhecidos_herois
                   if not _ja_tem(e7_image.ASSET_CACHE_DIR / f"rosto_{c}.webp")
                   or not _ja_tem(e7_image.ASSET_CACHE_DIR / f"arte_{c}.webp")
                   or not _ja_tem(e7_image.ASSET_CACHE_DIR / f"portrait_{c}_su.png")]

    # Carta de artefato que nenhuma das três fontes de cima tem. O e7codex
    # publica no anúncio, e grava no mesmo lugar de reserva que o
    # `arte_por_codigo` já consulta (`arti_db_<codigo>.webp`) — assim não é
    # preciso saber o `id` interno, que nesses vem vazio do compêndio.
    cartas_do_codex = {
        c: f["arte"] for c, f in artefatos_do_codex().items()
        if f.get("arte") and not arte_por_codigo(c, (conhecidos.get(c) or {}).get("id") or "")
    }

    async with aiohttp.ClientSession() as session:
        await _cartas_do_epic7db(session, faltam_carta)
        await _retratos_do_e7codex(session, sem_retrato)
        await _cartas_de_artefato_do_e7codex(session, cartas_do_codex)
    await _icones_de_artefato(icones_artefato)
    if contagem["erro"]:
        print("Alguns falharam por rede; o que já baixou não é refeito na próxima passada.")


def _chave_de_nome(t: str) -> str:
    """Nome reduzido a letras e dígitos, para casar entre catálogos que
    escrevem o mesmo item de jeitos diferentes ("Necro & Undine" virou
    "Necro and Undine" no slug, e o HTML ainda entrega "&amp;")."""
    t = html.unescape(t or "").lower()
    t = unicodedata.normalize("NFKD", t)
    t = "".join(c for c in t if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]", "", t)


async def _cartas_do_epic7db(session, faltantes: dict) -> int:
    """Busca no epic7db a carta dos artefatos que o repositório do CeciliaBot
    não tem. Casa por nome, que é o único elo entre os dois — eles não expõem
    o código do jogo. Erro aqui não é problema: é fonte de reserva."""
    if not faltantes:
        return 0
    try:
        async with session.get(f"{EPIC7DB}/artifacts", timeout=TIMEOUT) as r:
            if r.status != 200:
                print(f"  epic7db: HTTP {r.status}, pulando")
                return 0
            pagina = await r.text()
    except Exception as e:
        print(f"  epic7db: {type(e).__name__}, pulando")
        return 0

    achados = re.findall(
        r'href="https://epic7db\.com/artifacts/([a-z0-9-]+)"[\s\S]{0,300}?alt="([^"]+)"', pagina)
    por_nome = {}
    for slug, nome in achados:
        por_nome.setdefault(_chave_de_nome(nome), slug)
    if not por_nome:
        print("  epic7db: não achei nenhum artefato na página, pulando")
        return 0

    baixados = 0
    for codigo, nome in faltantes.items():
        slug = por_nome.get(_chave_de_nome(nome))
        if not slug:
            continue
        destino = e7_image.ASSET_CACHE_DIR / f"arti_db_{codigo}.webp"
        if _ja_tem(destino):
            continue
        if await _baixar_webp(session, f"{EPIC7DB}/images/artifacts/{slug}.webp",
                              destino) == "ok":
            baixados += 1
    print(f"  epic7db: {baixados} carta(s) que faltavam")
    return baixados


async def _icones_de_artefato(alvos):
    """Baixa o ícone quadrado dos artefatos sem carta e anota os que nenhuma
    fonte tem. A lista é reescrita inteira a cada passada: no dia em que a
    Smilegate publicar o ícone que faltava, o código sai dela sozinho."""
    if not alvos:
        return
    # `faltando`: as duas fontes disseram que o arquivo não existe. `incertos`:
    # alguma delas não respondeu direito (rede, 5xx, 200 que não é imagem) —
    # isso não é "sem imagem em fonte nenhuma", é "não deu para conferir hoje".
    faltando, incertos, baixados, tinha = [], [], 0, 0
    trava = asyncio.Semaphore(IMAGENS_SIMULTANEAS)

    async with aiohttp.ClientSession() as sessao:
        async def um(cod, destino):
            nonlocal baixados, tinha
            if _ja_tem(destino):
                tinha += 1
                return
            incerto = False
            async with trava:
                # (endereço, respostas que querem dizer "esse arquivo não existe
                # aqui"). A Smilegate responde 403 para ícone que ainda não
                # publicou; no espelho, 403 seria bloqueio, não ausência.
                for url, ausente in (
                        (e7_api.ARTIFACT_ICON_TEMPLATE.format(code=cod), (403, 404, 410)),
                        (e7_image.ARTIFACT_ICON_MIRROR.format(code=cod), (404, 410))):
                    try:
                        async with sessao.get(url, timeout=TIMEOUT) as r:
                            if r.status != 200:
                                incerto = incerto or r.status not in ausente
                                continue
                            dados = await r.read()
                        # só vai para o disco o que é imagem de verdade, e por
                        # troca atômica: o `exists()` de cima nunca mais baixa
                        # de novo o que foi gravado aqui
                        if not e7_image.imagem_valida(dados):
                            incerto = True
                            continue
                        e7_image._gravar_bytes(destino, dados)
                        baixados += 1
                        return
                    except Exception:
                        incerto = True
                        continue
            (incertos if incerto else faltando).append(cod)

        await asyncio.gather(*(um(c, d) for c, d in alvos))

    # o mesmo arquivo guarda também `skills` (gravado por baixar_imagens); regravar
    # só `artefatos` apagava essa chave e devolvia a URL remota 404 a cada
    # habilidade sem ícone
    registro = dict(_lido(str(ARQ_SEM_IMAGEM), _mtime(ARQ_SEM_IMAGEM)))
    # quem não deu para conferir fica como estava: nem entra na lista por
    # causa de uma queda de rede, nem sai dela por causa de uma
    anteriores = registro.get("artefatos")
    anteriores = set(anteriores) if isinstance(anteriores, list) else set()
    registro["artefatos"] = sorted(_sem_imagem_da_passada(anteriores, faltando, incertos))
    registro["ts"] = time.time()
    _gravar(ARQ_SEM_IMAGEM, registro)
    print(f"Ícone de artefato sem carta -> novos {baixados} | em cache {tinha} | "
          f"sem imagem em fonte nenhuma {len(faltando)}"
          + (": " + ", ".join(sorted(faltando)) if faltando else "")
          + (f" | sem resposta agora {len(incertos)}" if incertos else ""))


def main():
    args = sys.argv[1:]
    if "--imagens" in args:
        asyncio.run(baixar_imagens())
        return
    asyncio.run(atualizar(tudo="--tudo" in args))
    h, a = herois(), artefatos()
    print(f"\nCompêndio: {len(h)} heróis, {len(a)} artefatos")


if __name__ == "__main__":
    main()
