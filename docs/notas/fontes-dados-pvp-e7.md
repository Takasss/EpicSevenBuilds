# Fontes de dados PvP do E7

> Quais APIs de PvP de Epic Seven estão vivas ou mortas (GvG da Fribbels caiu; E7 Analyzer é a fonte de RTA)

Levantamento feito em 18/08/2026 sobre fontes de dados de PvP para o bot:

- **GW Meta Tracker da Fribbels (gw-meta.html) está morto.** O backend
  `z4tfy2r5kc.execute-api.us-west-2.amazonaws.com` nem resolve em DNS
  (NXDOMAIN); a página carrega mas fica presa em "Loading..." para sempre.
  Não adianta tentar reaproveitar aquele endpoint.
- **Ark GW Tracker** (`ark-gw-tracker-web.vercel.app`) é a única fonte de GvG
  viva: Supabase com leitura pública, mas só ~6.000 partidas e parado desde
  out/2025. No campo `outcome`, `win` = vitória da defesa.
- **E7 Analyzer** (`e7analyzerslendymang-production.up.railway.app/api`) é a
  fonte de RTA viva e rápida, usada em [guia-jogador-rta-painel](guia-jogador-rta-painel.md).
  Endpoints úteis: `/player-analyzer?playerName=`, `/seasons`, `/player-list`,
  `/meta-dashboard`, `/hero-explorer`.

Espelhos de ícone (o analyzer hospeda o que as fontes oficiais não têm):

- `/{base}/assets/gear_sets/{code}.png` — sets pela chave do jogo (`opener`,
  `chase`, `immune`...). O fribbels só publica os sets antigos.
- `/{base}/assets/artifacts/{code}.png` — artefatos pelo código (`efw41`).
  A Smilegate responde **403** nos artefatos recém-lançados.
- `/{base}/assets/heroes/{code}.png` — heróis, para os que faltam no herodata.

Base: `https://e7-analyzer-slendymang.vercel.app`. Usados como reserva em
`e7_image.py` (cards do bot) e `e7_player.py` (painel).

**O herodata do fribbels também está atrasando (17/09/2026).**
`e7-optimizer-game-data.s3-accelerate.amazonaws.com/herodata.json` (que dá o
índice de heróis e o status numérico do painel) estava parado desde **03/09**,
sem o Haru, lançado em 17/09. Conferir com `Last-Modified` num HEAD antes de
culpar o nosso código. Quem tem o elenco atual é o catálogo oficial da
Smilegate (`static-pubcomm.onstove.com/gameRecord/epic7/epic7_hero.json`,
390 heróis, atualizado no dia) — só que ele traz **só nome, código, raridade,
classe e elemento**, sem status. Ver [compendio-herois-artefatos](compendio-herois-artefatos.md) para como o
painel costura os dois.

**e7codex.com é a fonte mais adiantada de arte** — publica no anúncio, antes de
o herói existir em catálogo nenhum. `data/units.json` lista tudo; a arte de
cada um sai do `artworks` (`face_<cod>_s.png` retrato, `face_<cod>_l.png` arte
larga). **Exige User-Agent de navegador** (403 sem). O caminho do diretório não
é dedutível do código, tem de sair do `units.json`.

**Fonte oficial (achada em 25/08/2026, a montante do analyzer):** o site
`epic7.onstove.com/{lang}/gg` ("Match History" da Smilegate) roda sobre uma API
JSON **pública, sem login**, em `https://e7api.onstove.com/gameApi/` — POST com
os parâmetros na query string e header `Content-Type: application/json`:

- `getBattleList?nick_no=&world_code=&current_page=&lang=` — 10 partidas por
  página, `total_count` fica em 100 (janela rolante do jogo).
- `getBattleDetail?nick_no=&world_code=&battle_seq=`
- `getUserInfo` / `getUserInfoSeason` (+ `season_code`) — rank, winScore, topPercent.
- `getSeasonList` — `pvp_rta_ss21` = Fall 2026.

Índice de apelido → `nick_no` em `https://static-pubcomm.onstove.com/gameRecord/
epic7/epic7_user_{world_code}.json` (world_global/asia/kor/jpn/eu; 4–16 MB cada).
Catálogos: `epic7_hero.json`, `epic7_artifact.json` no mesmo diretório.

O `battle_seq` é o mesmo que o E7 Analyzer devolve — ele só reempacota isso. A
API oficial traz **a mais**: dano causado/recebido, cura, mvp_point, kills,
`winScore` e a variação de pontos. Traz **a menos**: nada de winrate/sinergia
prontos (é preciso calcular) e só 100 partidas.

**Fórum oficial (26/08/2026):** `https://api.onstove.com/cwms/v3.0/` também é
público e sem login — `article_group/BOARD/986/article/list` para a lista e
`article?article_id=` para o post inteiro em HTML. É o que alimenta
[notas-atualizacao-stove](notas-atualizacao-stove.md). Achado lendo `performance.getEntriesByType(
'resource')` na página, já que o SPA não deixa a URL à vista.

