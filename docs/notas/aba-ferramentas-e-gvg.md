# Aba de Ferramentas e GvG

> "De onde (não) vem o dado de GvG, por que a semente do e7_gvg.py não vale nada, quem pode escrever nas rotas novas e a fonte da Linha do Tempo."

Analisado em 09/09/2026 a pedido do Taka, sobre a aba de Ferramentas nova
(`e7_gvg.py`, `e7_garo.py`, `e7_optimizer.py`, `estatico/ferramentas.js`,
`app_desktop/`).

**A semente saiu (09/09/2026).** `DEFESAS_SEMENTE = []`, e o arquivo que estava
em disco foi para `cache/gvg_database.inventado.bak.json` (4 defesas alegando
637 batalhas). Quem responde no lugar é o `e7_gvg_rta`. O `e7_gvg.py` agora
guarda **só relato de gente que jogou**, e counter novo nasce com
`skill_order: []` — texto de enfeite tipo "inicie com o herói de controle"
ocupa o lugar onde deveria estar o que alguém de fato fez.

**O que a semente era, para não voltar:** As 4 defesas de
`DEFESAS_SEMENTE` têm winrate digitado à mão (94,2% / 86,6% / …). A aritmética
fecha, mas não há fonte. Dois sinais: `def_ran_senya_choux` declara
`total_battles: 184` e os counters somam 164; e 3 dos 27 nomes de herói não
existem no catálogo (`Autumn Sword Hasol`, `Bride Senya`, `Jack-O'` — o
catálogo tem `Hasol`, `Dragon Bride Senya`, `Jack-O`), então essas cartas caem
no ícone de fallback. **Não tratar esses números como dado.**

**Não existe API oficial de GvG.** Conferido, não suposto: 12 nomes de método
de guilda no `e7api.onstove.com/gameApi` deram **404** (só `getBattleList`,
`getSeasonList` e `getPopularHero`, todos de RTA, respondem); `epic7_guild.json`
e afins no catálogo estático dão **403** (não existem); o site oficial `gg` só
tem Match History / Hero Analysis / Ranking. A Smilegate publica registro de
World Arena e mais nada.

**As duas fontes de comunidade, em 09/2026:**

* **Fribbels GW Meta Tracker** — morto. A página abre, mas o backend
  `z4tfy2r5kc.execute-api.us-west-2.amazonaws.com` dá **NXDOMAIN**.
* **[Ark GW Tracker](https://ark-gw-tracker-web.vercel.app/)** — backend
  Supabase (`sdjhjdsdjrjrfktrtsch.supabase.co`), tabela `matches`, **leitura
  anônima liberada** (a chave anon vem no bundle do site). 5.997 batalhas, 645
  defesas distintas, 128 com 10+ batalhas, 224 heróis — e **100% dos nomes
  casam com o catálogo do painel**, zero mapeamento. Campos:
  `defense_hero1..3`, `offense_hero1..3`, `outcome`, `match_timestamp`,
  `guild_rank`. **Congelado: última partida 2025-10-12**, e o repositório do
  uploader (`Arktey/ArkGWTrackerUploader`) teve o último push em 2025-10-06 —
  o projeto inteiro parou junto. Nada mais novo existe: busca no GitHub só
  acha um repo de 2022.

Consumir o Ark **não exige tracker nenhum** na máquina — é um GET.

**O sniffer legado do `app_desktop` (`sniffer.py`) provavelmente nunca
funcionou.** Ele procura JSON em tráfego que chega cifrado. Pior: se disparar,
o fallback grava partida falsa — `js.get("enemy_deck", ["Ran","Senya","Choux"])`
inventa o deck quando o campo falta. Não tratar o que ele grava como dado.

**Quem pode escrever nas rotas novas (fechado em 09/09/2026).** Elas subiram
sem `@_requer_login` num site que está na internet pelo túnel — qualquer um
sobrescrevia o inventário com um POST. Agora:

* `_requer_dono` (sessão de admin **ou** header `X-Companion-Token`, que casa
  com `EPIC7_COMPANION_TOKEN` do `.env`) em `/api/inventario/meu`,
  `/api/inventario/sync` e `/api/garo/submit` — é arquivo único do Taka, não
  conteúdo de comunidade. Sem o token configurado, só a sessão passa: o padrão
  é fechado.
* `/api/gvg/submit` **continua público de propósito** (os botões "Venci / Fui
  Derrotado" são o único jeito do dado existir), mas com tetos e nome de herói
  conferido contra o catálogo, gravando sempre a grafia oficial — senão o
  mesmo trio entra duas vezes com grafias diferentes, que foi o que duplicou
  artefato na grade um tempo atrás. Os tetos (09/12/2026): relatos por hora
  por rede (a mesma chave do login, que agrupa IPv6 pelo /64), relatos por
  hora somando todo mundo, clientes lembrados na memória e defesas/counters
  guardados em `e7_gvg` (`TETO_DEFESAS`, `TETO_COUNTERS_POR_DEFESA`; acima
  disso a rota responde 507). Os números ficam no código.
* `/api/otimizador/calcular` (o modelo antigo, por distância até a meta) saiu
  do servidor em 12/2026: a tela já não a usava, e cada chamada direta fazia
  uma busca pesada. Antes disso ela já não caía no inventário do dono quando o
  visitante não mandava itens.

Relacionado: [fontes-dados-pvp-e7](fontes-dados-pvp-e7.md), [explorador-acervo-proprio](explorador-acervo-proprio.md).

## O palpite tirado do RTA (`e7_gvg_rta.py`, 09/09/2026)

Como não existe fonte de GvG, a aba usa o acervo próprio como ponto de partida.
Uma passada no `corpus.db` (216.872 partidas da ss21, **13 s**) monta três
tabelas em `cache/gvg/matriz_rta.json` (530 KB): `base` (herói → n/vitórias),
`contra` (par em lados opostos, 14.354 pares) e `junto` (dupla no mesmo time,
6.242). O `explorador_diario.bat` refaz depois da varredura.

**Três decisões que valem lembrar:**

1. **Vantagem, não winrate.** `wr(a contra d) - wr_geral(a)`. Winrate cru
   ranqueia herói forte, não counter. Conferido: a correlação entre a nota
   contra uma defesa e o winrate geral do herói é **+0,35** — tem resíduo, mas
   as sugestões mudam **por completo** de defesa para defesa (zero heróis em
   comum entre três defesas testadas), que é o teste que importa.
2. **Encolhimento em vez de corte seco.** `(v + 40*p0)/(n + 40)`. Par com 5
   encontros mal sai do lugar, par com 500 fica no valor medido.
3. **Banido não entra.** `_lados()` tira do time quem o outro lado baniu — o
   herói banido nunca lutou, contar o encontro é inventar dado. (É a diferença
   para o `e7_explorador._lados`, que trabalha com o *pick*.)

Alvo que os dois nunca se enfrentaram entra como **zero de vantagem, dividindo
por 3 assim mesmo** — senão um herói com um confronto sortudo passa na frente
de quem tem vantagem medida contra os três. Na tela isso vira "Senya: —" em
itálico apagado, que é ausência de dado, não zero medido.

Sugestões repetidas eram um problema: o topo da lista de candidatos aparecia em
quase toda combinação. Agora cada trio precisa ter **pelo menos dois heróis
diferentes** dos já escolhidos, senão as seis sugestões são a mesma trocando um.

**Na tela as duas origens nunca se misturam:** faixa verde "Relatado por quem
jogou" para GvG de verdade, faixa roxa "Palpite do acervo de RTA" para o
derivado, e a segunda explica que na Arena é 4v4 entre jogadores e no GvG é 3v3
contra **IA**. O palpite mostra **vantagem em pontos percentuais**, nunca
winrate — para ninguém ler 70% e achar que setenta por cento das batalhas de
GvG acabaram assim.

Armadilha que me pegou: `e7_corpus` expõe `desempacotar()`, não
`descomprimir()`. Com `except Exception` mudo em volta, a matriz saiu **vazia**
como se o acervo estivesse vazio. O `construir()` agora levanta `RuntimeError`
quando nenhuma partida foi lida.

## Ordem de ação e habilidade de abertura (09/09/2026)

> Saiu da tela em 31/12/2026 (1.13.1). Fica aqui como histórico.

Substituiu o bloco "quanto cada um vai acima da própria média", a pedido do
Taka. São **dois dados diferentes**, nenhum inventado:

**Quem age primeiro sai do próprio acervo.** Cada partida arquivada traz
`combat_readiness`: a Prontidão de Combate inicial dos oito heróis que lutaram
(`{hero, cr, isMyTeam, slot}`, presente em ~97% das partidas). A PC inicial é
função direta da velocidade com que a pessoa montou aquele herói, então a
**mediana** da PC por herói é velocidade observada em build real — nada de
estimar do status base. `e7_gvg_rta` guarda o histograma em baldes de 5%
(mediana, porque o mesmo herói é montado rápido por uns e lento por outros e a
média no meio dos dois não descreve ninguém); 203 heróis passam do mínimo de 30
partidas. Confere com o jogo: Zio, Harsetti, Lidica, Ran no topo com 100%;
Boss Arunka e Requiem Roana no fim com 37,5% e 22,5%.

Cuidado no `_mediana_pc`: o último balde guarda só o 100 cravado, então o ponto
médio dele é 100 e não 102,5. Herói sem amostra vai para o **fim** da ordem,
marcado "sem amostra" — não para a frente com pc=0.

**Com que habilidade abrir sai do compêndio**, não de rotação escrita à mão. O
`efeitos` de cada skill tem um vocabulário fechado e útil (`cmn_ab_up`,
`cmn_dispel`, `cmn_non_attack_skill`, `cmn_aoe`, `cmn_ab_down`, `cmn_cleanse`,
`cmn_heal`…). `REGRAS_DE_ABERTURA` no `admin.py` casa na ordem: preparar o time
sem atacar > empurrar PC > tirar buff da defesa > atrasar a defesa > debuff em
área > debuff simples > área > maior dano. Passiva fica fora (não se usa) e
recarga não entra (no começo da luta tudo está pronto). Empate vai para a skill
de índice maior. Custa ~2 ms por herói, 37 ms pelos 18 de uma resposta inteira.

Só o **ataque** recebe sugestão de skill: a defesa de GvG é IA, não há o que
sugerir para ela. A tela diz que a ordem é velocidade de **RTA** e no GvG serve
de referência, não de garantia.

## A quarta ferramenta: Linha do Tempo (13/09/2026)

Pedida pelo Taka com o site do CeciliaBot como referência. Mostra o que está no
ar agora (banner + as três lojas, com contagem regressiva), uma faixa rolável
tipo Gantt com linha do "hoje", e busca no histórico por herói.

**A fonte não é a API deles.** O `cecilia-bot-api.vercel.app` só serve herói e
artefato. A linha do tempo mora em **arquivos estáticos do GitHub Pages deles**
(`ceciliabot.github.io/data/timeline/{covenant,mystic,powder-shop,
galaxy-coin-shop,covenant-coin-shop}.json`), montados dos avisos oficiais da
Stove. É a única fonte pública com a data de cada banner desde 2018 — a
Smilegate publica o aviso e depois tira do ar. Espelhado em
`cache/codex/timeline.json` pelo `atualizar()`, então entra de graça nas 3
passadas diárias do `explorador_diario.bat`.

**Três coisas que custaram atenção:**

1. **Três formatos de data no mesmo campo `dt`**: epoch em ms (lojas), ISO com
   Z (banners recentes) e `YYYY-MM-DD` seco (2018/2019). Normalizados para ms
   no espelho — o navegador só vê número. Detalhe que ajudou: os banners vão
   das 03:00 UTC às 02:59 UTC, que **em horário de Brasília é meia-noite a
   meia-noite**, então a data local sai redonda sem tratamento nenhum.
2. **O banner futuro costuma ter herói que não existe em catálogo nenhum.** No
   dia em que montei, `haru` e `custommade-power-anchor` estavam anunciados e
   não estavam no compêndio. Isso é o caso *mais* interessante da aba, não um
   erro: `_nome_do_apelido()` no `admin.py` deduz "Haru" do apelido e a tela
   mostra sem retrato. Nunca esconder entrada por não casar.
3. **Apelido casa com o compêndio pelo campo `_id`** (`lisette` -> `c2186`),
   não pelo nome. Cobertura medida: 237 de 238 heróis e 170 de 171 artefatos,
   e todos os casados têm retrato/ícone local.

A resposta manda `itens` + dois dicionários (`herois`, `artefatos`) em vez de
embutir a ficha em cada entrada: Destina aparece em dezenas de banners. 910
entradas viram 246 KB, e desenhar as 910 barras da janela "Tudo" custa ~112 ms.

**Thumbnail dos banners ficou de fora de propósito** — é link do CloudFront da
Stove, e a aba inteira de imagem do painel é servida do `cache/assets`. Seriam
559 artes de banner antigo hotlinkadas de servidor alheio para substituir o
retrato do herói, que já temos e identifica melhor.

## A tela nova e o registro de batalhas (31/12/2026)

Redesenho pedido pelo Taka. O quadro de cima tem a torre inimiga de um lado e
"Com que time você atacou?" do outro, com Venci e Perdi embaixo. Antes só dava
para relatar um time que o site já sugeria, então time diferente não entrava na
base. Os times para atacar viraram uma linha cada, e os detalhes abrem no toque.

* A torre começa vazia (1.13.1, pedido do Taka). Conforme a pessoa escolhe, a
  tela mostra até quatro torres relatadas parecidas (`gvgTorresParecidas`).
* "Quem deve agir primeiro" e a habilidade de abertura saíram na 1.13.1, a
  pedido do Taka, da tela e do servidor. `e7_gvg_rta.ordem_de_turno` e o
  histograma de Prontidão continuam no módulo, sem uso na aba.
* Relato aparece como "3 de 4 venceram", não em porcentagem: com 2 batalhas,
  "0%" parecia medição.
* O palpite do RTA continua separado: cor própria, rótulo na linha, pontos de
  vantagem em vez de taxa, e o aviso no fim da lista.
* Os 44 relatos feitos até 31/12/2026 foram zerados a pedido do Taka: na tela
  antiga só dava para clicar num time sugerido, sem dizer qual a pessoa usou.
  Pelo mesmo motivo, os times da lista não têm mais Venci e Perdi (1.13.2), e
  sim "Usei este time", que preenche o quadro para a pessoa conferir e marcar.
* O seletor de heróis segue aberto enquanto falta herói no trio.
* Os times já registrados ficam só no aparelho (`gvg-times-usados`).
* Depois de um relato aceito a conta sobe na tela (`gvgSomarRelato`), sem buscar
  de novo: as duas rotas ficam 30 s guardadas na borda e devolveriam a conta
  antiga, como se o relato tivesse sumido.

## Duas armadilhas de teste que custaram tempo

`navigate` para uma URL que só muda o **fragmento** (`#gvg`) não recarrega o
documento — o navegador ficou servindo o `ferramentas.js` velho e eu fiquei
achando que a edição não tinha pegado. Para valer, `location.reload()`. Some-se
a isso que `/estatico/<nome>` vai com `max-age=2592000`: sem trocar o `?v=` no
`public_page.html`, nem recarregar resolve.

E o CSS da linha do tempo precisa de `flex-wrap: wrap` no `.ordem-linha`: as
duas colunas somam 410px de mínimo e no celular, sem o wrap, elas espremem e
quebram uma palavra por linha em vez de empilhar.
