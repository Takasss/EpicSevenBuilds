# EpicSevenBuilds: o que é e como funciona

Escrito em 26/11/2026 e revisto em dezembro de 2026, quando o repositório foi
aberto. Explica o que existe, como cada parte funciona, de onde vêm os dados, o
que **não** está no repositório e por quê, as regras que não aparecem no código
e as armadilhas que já custaram tempo. Os outros arquivos de `docs/` aprofundam
assuntos específicos e estão listados no fim.

Site no ar: **https://epicseven.takinhaflix.com/**
Repositório: **github.com/Takasss/EpicSevenBuilds** (público, ramo `main`).

Detalhes de infraestrutura (servidor, configuração da Cloudflare, backups)
ficam fora do repositório, com o dono. Onde este texto diz "documentação
privada do dono", é desse material que se trata.

---

## 1. O que é o projeto

Projeto de fã de Epic Seven, em português, com três frentes:

| Parte | Arquivo de entrada | O que faz |
|---|---|---|
| Site público | `admin.py` + `templates/public_page.html` | Builds, compêndio, estatísticas de RTA, ferramentas, PvE, notas da Stove traduzidas |
| Painel de ADM | `admin.py` + `templates/admin_page.html` | Área com login: visitas, abas mais abertas, ajustes manuais de builds |
| Bot do Discord | `bot.py` (rodado por `teste.py`) | `/personagem` gera um card PNG com a build média do herói |

Apesar do nome, `teste.py` é a entrada do bot em produção: o nome fica porque
as tarefas agendadas e o supervisor apontam para ele.

O site é uma página só (SPA) servida pelo Flask, atrás do `waitress` e de um
túnel da Cloudflare (`cloudflared`). Não há build de front-end: os `.js` e
`.css` de `static/` são servidos como estão.

### Abas do site e onde cada uma mora

| Aba (endereço) | Front-end | Back-end / dados |
|---|---|---|
| Início `/` | `static/home.js`, `home.css` | `/api/herois`, destaques |
| Personagens `/personagens`, ficha `/personagem/<Nome>` | `public.js`, `builds.js`, `spine-stage.js` | `e7_api`, `e7_index`, `e7_codex`; animações Spine em `cache/assets/spine` |
| Artefatos `/artefatos`, `/artefato/<código>` | `public-artefatos.js` | `/api/codex/artefatos`, ficha oficial em `data/` |
| Explorador (RTA) `/explorador` | `public-explorador.js`, `arena.js` | `e7_corpus` (acervo de partidas) + `e7_explorer` (agregação) |
| Jogador `/jogador` | `public-jogador.js` | `e7_gg` (API oficial, um jogador fixo) |
| Samuh `/samuh` | `samuh.js`, `samuh-equipment.js` | `static/samuh-builds.json`, `e7_taka_builds` |
| Tier Maker `/tiermaker` | `public-tiermaker.js` | tudo no navegador |
| Ferramentas: Otimizador, GvG, Loja do Garo, Linha do Tempo | `tools.js`, `otimizador*.js` | `e7_optimizer`, `e7_habilidades`, `e7_gvg`, `e7_gvg_rta`, `e7_garo`, `data/timeline_official.json` |
| PvE `/pve-cacadas`, `/pve-abismo`, `/pve-abismo-desafio`, `/pve-expedicoes`, `/pve-rift` | `pve.js`, `pve.css` | `e7_pve` + `scripts/collect_pve.py`, banco `data/pve.sqlite3` |
| Notas `/notas`, `/nota-<id>` | `public-notas.js` | `e7_patch_notes` (fórum da Stove + tradução Google) |
| Sobre `/sobre` | `public.js` | `_versao_do_site` no `admin.py` (versão no ar e link do código); problema vai por issue no GitHub |

`public.js` é o núcleo (~180 KB). As abas grandes são partes carregadas sob
demanda (`public-<aba>.js`): o núcleo só chama função de uma parte depois de
`garantirParte('<aba>')`.

---

## 2. Onde roda (produção)

- **Servidor:** um PC Windows próprio, exposto à internet por um túnel da
  Cloudflare. Os detalhes ficam fora do git, na documentação privada do dono.
- **O servidor não tem git.** O commit que está no ar fica gravado no arquivo
  `.publicado`, na raiz do projeto lá.
- **Cloudflare e regras de cache** são decisão do dono.

### Tarefas agendadas no servidor (sobem no boot)

| Tarefa | O que roda |
|---|---|
| `EpicSevenBuilds-Painel` | `windows\painel_supervisionado.py`: sobe o `admin.py` e o reinicia ~15 s depois se ele cair |
| `EpicSevenBuilds-Bot` | `windows\bot_supervisionado.py`: mesmo esquema para o bot (`teste.py`) |
| `EpicSevenBuilds-Explorador` | `windows\atualizar_dados.py` às 05h, 13h e 21h |

Quando o processo do painel cai, o supervisor o sobe de novo sozinho em
~20 s. Há um painel só por vez: dois disputariam a mesma porta.

O bot também roda num lugar só. Com o mesmo token em duas máquinas, cada
comando seria respondido duas vezes.

### Rotina de dados (`windows/atualizar_dados.py`, 3 vezes por dia)

As etapas rodam em ordem, cada uma isolada: a falha de uma não para as
seguintes. O log fica em `logs\explorador.log`.

1. `e7.e7_corpus`: varre as partidas de RTA dos jogadores acompanhados. **É a
   etapa que não pode deixar de rodar.** A API oficial guarda só as **100
   últimas** partidas de cada jogador; o que passa dessa janela some para
   sempre.
2. `e7.e7_explorer`: reagrega as estatísticas do Explorador.
3. `e7.e7_gvg_rta`: refaz a matriz de "palpite" de GvG a partir do RTA.
4. `e7.e7_codex`: espelha o compêndio (texto de skill e artefato), as datas
   de lançamento e as imagens.
5. `scripts.translate_codex`: junta as traduções.
6. `scripts.warm_cache`: baixa as artes que faltam e apara as artes de cartão.
7. `scripts.download_animations`: baixa os rigs Spine dos heróis novos e
   soma os rigs de `static/jogo/spine/` (só no servidor, veja
   `docs/timeline-oficial.md`). Com o e7codex fora do ar, soma só esses. O
   resultado vai para o `static/animations.json`, que o servidor regrava e o
   `publicar.py` não envia.
8. `scripts.update_builds_media`: monta a galeria das fichas (artes e
   miniaturas).
9. `scripts.check_languages`: confere se o site está completo nos dois
   idiomas (texto em português vazando na versão em inglês e vice-versa,
   dicionários do front-end e estado da tradução do compêndio).
10. `scripts.collect_pve`: estatísticas PvE da Stove, com teto de pedidos por
    passada e intervalo mínimo de 7 h entre coletas. Fica por último porque um
    429 da Stove não deve atrasar o resto.

Dentro do `admin.py` também há agendadores internos:
- o jogador fixo é sincronizado a cada 6 h;
- as notas da Stove são conferidas às 11h e às 23h UTC;
- o índice de heróis é refeito quando o arquivo de dados muda (conferido a
  cada 5 min).

---

## 3. Publicação e versões

**Como o código chega ao servidor.** Como o servidor não tem git, quem leva o
código até lá é o `scripts/publicar.py`:
- ele envia os arquivos que mudaram entre o commit gravado no `.publicado` e o
  commit atual. O que vai é o conteúdo **do commit**, não da cópia de
  trabalho;
- antes de sobrescrever, guarda uma cópia dos arquivos de lá;
- reinicia o painel quando `admin.py` ou `e7/*.py` mudam. O bot **não** é
  reiniciado pelo script;
- arquivo que alguém mexeu direto no servidor vira **CONFLITO** e fica de
  fora;
- arquivo que saiu do git **e** está ignorado (no `.gitignore` ou no
  `.git/info/exclude`) não é apagado no servidor: o script mostra `só fora` e
  deixa a cópia de lá como está. É o caso do decodificador do extrator de
  conta e do adaptador do servidor (`app_desktop/extractor_servidor.py`), que
  não fazem parte do repositório público (veja a seção 9);
- `static/animations.json` e `static/builds-media.json` são regravados pelo
  próprio servidor e nunca são enviados. A cópia do git serve de ponto de
  partida e pode ficar atrás da que está no ar.

**Dois repositórios (desde 16/12/2026).**

- **Este repositório (`EpicSevenBuilds`) é a produção.** Só o que entra no
  `main` dele vai para o site.
- **`EpicSevenBuilds-privado` é o repositório de testes** dos mantenedores. Tem
  tudo: o código do site e as partes que não podem ser públicas (o
  decodificador do extrator, a arte e os textos extraídos do jogo, as
  ferramentas de extração e o guia de operação). O que se faz lá não vai para
  o site nem para cá sozinho: cada mudança que deu certo nos testes vem para
  cá num pull request próprio, uma de cada vez.
- As partes privadas estão no `.gitignore` deste repositório, e o teste
  `tests/test_sem_partes_privadas.py` barra o pull request que traga alguma.
  Elas chegam ao servidor só quando o dono decide.

**Deploy automático.** O que entra no `main` deste repositório vai para o ar
sozinho. Uma tarefa no servidor confere o GitHub a cada 2 minutos; quando o
`main` tem um commit que não é o do `.publicado`, ela roda o
`scripts/deploy_auto.py`, que deixa um clone nesse commit, **roda os testes
Python** de novo e, com eles passando, chama o `publicar.py` em modo local (o
mesmo envio, backup e reinício descritos acima). O resultado sai num canal do
Discord. Uma publicação que falhou, nos testes ou no envio, só é tentada de
novo com um commit novo ou depois de uma hora. Quando os arquivos novos chegam e
só o site não responde no fim, o aviso diz isso (não é a versão anterior que está
no servidor): nada é republicado, e outro aviso sai quando o site voltar. Esse
commit não vai de novo para o ar nem se alguém voltar os arquivos do backup; só
um commit novo publica.

Por isso o `main` é protegido: toda mudança entra por pull request, e o pull
request só pode ser juntado com os testes passando no GitHub
(`.github/workflows/testes.yml`). A regra vale para todos, inclusive o dono.
Juntar um pull request no `main` **é** publicar.

**Histórico do repositório.** O repositório público começa num commit único,
de dezembro de 2026. O histórico anterior (de setembro até a abertura) fica no
ramo `historico-antigo` do repositório privado e nunca vai para o público. Por
isso, hashes de commit citados em notas antigas são desse histórico e não
existem aqui. Na troca, o `.publicado` do servidor foi regravado com o commit
novo, que tem exatamente o mesmo conteúdo do último commit do histórico
antigo.

**Número da versão do site (`VERSION`).** O arquivo `VERSION` na raiz guarda
só o número que a aba Sobre mostra (`v1.0.0`). Ele sobe a cada publicação:
correção sobe o último (1.0.0 → 1.0.1), novidade sobe o do meio e zera o
último (1.0.1 → 1.1.0), mudança grande sobe o primeiro. O `publicar.py` mostra
a versão no ar e a do commit, avisa quando ela não mudou e grava o número no
`.publicado`. A data e o commit que aparecem ao lado na aba Sobre vêm do
`.publicado`.

**Versão dos arquivos estáticos (`?v=`).** `/static/*` é servido com cache de
30 dias. Cada tag de `public.js`, `public.css`, `pve.js` etc. em
`templates/public_page.html` leva um `?v=`; sem trocar esse número, os
visitantes continuam com o arquivo velho. Ele só é trocado **no fim**, com o
conteúdo pronto: trocado no meio do trabalho, quem abrisse o site nessa janela
guardaria a versão intermediária por 30 dias.

---

## 4. Testes

A pasta `tests/` tem ~500 testes Python (`test_*.py`, unittest) e testes de
navegador (`test_*_browser.cjs`, Playwright). Os de navegador rodam contra um
servidor isolado de testes (`tests/test_site.py`), nunca contra o site no ar.

O servidor de testes usa o waitress, como a produção, e reaproveita a
conexão. Até 10/12/2026 ele usava o servidor do Flask, que fecha a conexão a
cada pedido: uma bateria inteira deixava ~15 mil conexões em TIME_WAIT,
esgotava as portas locais do Windows e a suíte seguinte caía com
`ERR_ADDRESS_IN_USE`. Hoje as 20 suítes seguidas não passam de ~700.
Em 24/11/2026, o teste do Samuh acusava a página mais larga que a tela em
1.241 px, mas esse erro já existia antes das mudanças daquela semana.

---

## 5. O que NÃO está no repositório (e se perde sem backup)

O `.gitignore` deixa de fora segredos, caches e dados que crescem. O
**importante** é o que não dá para baixar de novo:

| O quê | Onde | Tamanho (PC, 11/2026) | Dá para refazer? |
|---|---|---|---|
| **Acervo de partidas de RTA** | `cache/corpus.db` | ~1,1 GB no PC; no servidor 1 milhão+ de partidas (~1,3 a 1,5 GB) | **Não.** A API só guarda as 100 últimas por jogador |
| **Histórico do jogador fixo** e de jogadores consultados | `cache/partidas/`, `cache/jogadores/` | ~22 MB | **Não**, pelo mesmo motivo |
| Estatísticas PvE arquivadas | `data/pve.sqlite3` (+ `-wal`) | ~190 MB | Só a publicação atual; o histórico não |
| Visitas, estatísticas | `data/visitas.json`, `data/estatisticas.json` | pequeno | Não |
| Traduções mescladas do compêndio | `cache/codex/traducoes.json` | ~0,8 MB | Em boa parte sim: os lotes estão em `translations/` |
| Imagens, animações, notas traduzidas, builds | `cache/assets`, `cache/notas`, `cache/builds`, `cache/explorador` | ~2 GB | Sim, a rotina baixa de novo |
| Segredos e configuração local: `.env`, `.flask_secret` (chave de sessão), `.publicar.json` | raiz | — | Não são dados; ficam fora por serem segredos |

O banco e o acervo não cabem no GitHub (limite de 100 MB por arquivo).
- **`data/pve.sqlite3` está em modo WAL:** o arquivo `pve.sqlite3-wal` faz
  parte do banco.
- Há backups fora do git; o que existe e onde fica está na documentação
  privada do dono.

**Decisão do dono:** o histórico de partidas é o único registro do que passou
da janela de 100. Ele **nunca** ganha teto, poda ou expiração, nem quando o
disco aperta: aí o arquivo é compactado ou movido, sem apagar partida.

---

## 6. Fontes de dados

| Dado | Fonte | Observação |
|---|---|---|
| Partidas de RTA | API oficial `e7api.onstove.com/gameApi/` (`getBattleList`, `getBattleDetail`, `getUserInfo`, `getSeasonList`) | POST com parâmetros na query string. Só as 100 últimas por jogador |
| Apelido → `nick_no` | `static-pubcomm.onstove.com/gameRecord/epic7/epic7_user_{world}.json` | 4 a 16 MB cada |
| Quem existe (heróis/artefatos) | `epic7_hero.json` e `epic7_artifact.json` no mesmo diretório | É a fonte mais atual, mas só traz nome, código, raridade, classe e elemento |
| Status numérico, builds médias | Fribbels (`herodata.json`, `artifactdata.json`) | **Atrasa dias ou para de vez.** Toda lista que decide "quem existe" precisa somar compêndio + anunciados, nunca só o Fribbels |
| Texto de skill e artefato | CeciliaBot (`cecilia-bot-api.vercel.app`) | Espelhado em `cache/codex/`; o site lê do disco |
| Datas de lançamento, artes, rigs Spine | e7codex.com (`units.json`, `artifacts.json`) | Espelhado em `cache/` pela rotina de dados |
| Banners e linha do tempo | `data/timeline_official.json` (ficha oficial), mais o histórico do CeciliaBot | |
| PvE | `api.onstove.com/pub-meta/v1.0/epic7/guide/{hunt,abyss,abyss-challenge,expedition,crack}` | Mesma API do guia oficial |
| Notas de atualização | `api.onstove.com/cwms/v3.0` (quadros 986 e 987) | Traduzidas pelo Google sem chave, com nomes e glossário blindados. O código também aceita DeepL ou Anthropic como tradutor |

**Não existe API oficial de GvG.** A aba GvG mostra relatos de quem jogou mais
um "palpite" derivado do RTA, sempre em faixas separadas e identificadas.

---

## 7. Regras de negócio que não são óbvias pelo código

- **Selo "Novo" de herói e artefato** (`_estado_de_lancamento` e
  `_estado_de_artefato` no `admin.py`):
  - entram só os lançamentos com a data mais recente do e7codex, mais as
    estreias com banner oficial no ar;
  - quando o banner de estreia começa depois do último lançamento datado pelo
    e7codex, o selo fica só nos heróis desse banner (o e7codex demora a datar
    a estreia);
  - "Anunciado" vem do campo `announced`, não de "não tem data".
- **Nome de herói em português é só para exibir.** O nome em inglês continua
  sendo a chave de URL, favoritos, API e dados salvos.
- **Endereços sem `#`** (desde 24/11/2026): as abas vivem no caminho
  (`/personagens`). Cada aba está em **duas listas**:
  - `ROTA_DO_SITE` no `<head>` do `public_page.html`;
  - `ABAS_DO_SITE` / `ABAS_COM_ITEM` no `admin.py`.

  Uma aba que falte numa delas dá 404 ao recarregar a página. Para entrar na
  contagem de visitas, a aba também precisa estar em `ABAS_DO_SITE` do
  `e7/e7_visits.py` e em `NOMES_ABAS` do `admin_page.html`.
- **Contador de visitas:**
  - não conta acesso local (127.0.0.1);
  - não guarda IP: usa o hash de sal do dia + IP + navegador.
- **Relatos de GvG** (`/api/gvg/submit`, `e7_gvg`): o envio tem teto por hora
  por rede (IPv6 agrupado pelo /64, como no login) e um teto global por hora;
  o arquivo guarda no máximo um número fixo de defesas e de counters por
  defesa. Com a lista cheia, a rota responde 507 e pede para avisar o dono.
- **Dados do Samuh** (`static/samuh-builds.json`, `static/samuh-pecas/` e o
  logo `static/bba-cup.webp` da Bebam Água Cup): são dados da conta dele,
  publicados com autorização dele e **fora** da licença MIT do código.
- **Otimizador** (`static/otimizador*.js`, detalhes em `OPTIMIZER.md`):
  - roda inteiro no navegador do visitante, com Web Workers: o servidor só
    entrega o catálogo e nenhuma peça é enviada a ele;
  - conjunto novo do jogo entra em `CONJUNTOS` e `SET_MAP` do
    `e7_optimizer.py` (que também guarda o cálculo de referência dos testes),
    em `NOMES_SET` do `static/otimizador-arquivo.js` e, para o nome em inglês,
    em `SET_NOMES_EN` do `static/tools.js`;
  - o dano de S1, S2 e S3 sai do `e7_habilidades.py`, que junta o catálogo e o
    compêndio: herói novo aparece quando o catálogo se atualiza, com os
    aprimoramentos estimados até o compêndio trazer a ficha dele;
  - "busca completa" só aparece quando tudo foi resolvido; lista parcial diz
    que é parcial e nunca é apresentada como a melhor build.
- **Compêndio:** fração vem dividida por dez (`0.035` = 35%). Os marcadores
  `**efeito**`, `++buff++` e `--debuff--` entram como texto, nunca como HTML.
- **Fenda (PvE):** a última temporada ("Pesadelo do Oceano") terminou em
  27/08/2026 e a Stove não tem dados desde então. A aba mostra isso com o
  nome e as datas que a coleta guarda de `crack/info`.
- **Pré-temporada de RTA:** no fim da temporada o jogo marca as partidas como
  `pvp_rta_ssNNf`, e o Explorador mostra "Pré-temporada NN". A temporada cheia
  continua no seletor.
- **Aba Sobre:** o bloco "Código aberto" e o link da versão no ar para o
  commit só aparecem quando o endereço do repositório público está
  configurado.

---

## 8. Armadilhas que já custaram tempo

1. **Um nome declarado duas vezes derruba um `.js` inteiro sem erro
   visível.** Os scripts do site dividem o mesmo escopo global: `const $` em
   dois arquivos faz o segundo ser descartado e a aba fica inerte. Por isso
   os scripts usam prefixo próprio ou `window.X = window.X || ...`, e o bloco
   que inicializa cada arquivo fica no fim dele.
2. **`jsonify` com `float("inf")` gera `Infinity`,** que é JSON inválido. O
   Python aceita, o navegador recusa. Os testes usam `json.dumps(...,
   allow_nan=False)` para pegar isso.
3. **CSS global vaza.** `section > header` do `public.css` reestiliza
   qualquer `<section><header>` de aba nova.
4. **Imagem sem `src` tem 0 px** e o IntersectionObserver nunca a carrega. A
   regra `img[data-src] { min-width:1px }` existe por isso.
5. **`open(f, 'w')` direto já zerou arquivo:** um erro de codificação no meio
   deixa o arquivo vazio. Por isso o projeto grava num `.tmp` e usa
   `os.replace`.
6. **Os arquivos do servidor são CRLF:** comparados com o git sem ignorar o
   fim de linha, parecem todos diferentes.
7. **Pico de visitas com o site "travando"** (30/10/2026): o sinal aparece
   nos avisos do waitress no log do painel. O caso foi resolvido com
   `connection_limit=400` e keepalive curto do túnel (32 conexões, 30 s). O limite fica abaixo de ~450 porque o `select()` do
   Windows trava perto de 512.
8. **`/api/otimizador/buscar` responde 410 de propósito** desde a versão 1.4:
   a busca saiu do servidor, e a rota só avisa quem ficou com a página antiga
   aberta.

---

## 9. Coisas deixadas de lado de propósito

- **App desktop / extrator de conta (`app_desktop/`, `Extrair Conta E7.cmd`):**
  foi feito por outra IA e o dono pediu para não mexer. O repositório público
  tem só o cliente (captura e envio). O decodificador do extrator e o
  adaptador do servidor (`app_desktop/extractor_servidor.py`) não fazem parte
  do repositório público: ficam no repositório privado e no servidor, e o
  `publicar.py` não mexe neles. As rotas de inventário do dono só respondem ao
  app desktop com um token próprio.
- **A demo de cutscene foi removida** (03/11/2026). Os endereços dela dão 404
  de propósito.
- **A animação a 60 FPS gasta ~60% de CPU fixos do navegador.** O dono decidiu
  não trocar qualidade por menos CPU.
- **Na ficha, sem fusão de pose parada com animação:** o dono recusou.
- **Configurações do Windows, da rede e da Cloudflare** são do dono do
  servidor.

---

## 10. Linha do tempo resumida

| Quando | O quê |
|---|---|
| ago/2026 | Bot do Discord e painel; guia Jogador; notas da Stove traduzidas |
| set/2026 | Compêndio de heróis e artefatos; Explorador com acervo próprio; Ferramentas (otimizador, GvG, Garo, Linha do Tempo); tradução PT; 1º commit (07/09) |
| out/2026 | Pastas reorganizadas (01/10); migração para o servidor (13/10); revisões de desempenho e de segurança; otimizador compilado (22/10); ajuste para pico de tráfego (30/10) |
| nov/2026 | Aba PvE; animações a 60 FPS; painel de ADM refeito; aba Sobre e relatos com aviso no Discord; publicação por script (16/11); reforço de segurança; aba Artefatos com a ficha oficial; endereços sem `#` (24/11); arte dos cartões centrada no rosto; selo Novo corrigido; aviso de Fenda sem temporada (26/11) |
| dez/2026 | Repositório aberto (09/12), com histórico novo a partir de um commit único; formulário de problema, seção Relatos e aviso por DM removidos (10/12): problema vai por issue no GitHub |

O `git log` do repositório público começa na abertura (dezembro de 2026); o
anterior fica no repositório privado de arquivo (veja a seção 3). Cada commit
diz o porquê da mudança.

---

## 11. Documentos de apoio em `docs/`

| Arquivo | Assunto |
|---|---|
| `operacao-painel.md`, `operacao-bot.md` | Como o painel e o bot são supervisionados no Windows e o incidente de 01/10/2026 |
| `pve-oficial.md` | Aba PvE: fonte, coleta, tamanho do banco |
| `timeline-oficial.md` | Linha do Tempo e ficha oficial de banners |
| `revisao-timeline-pt-2026-10-20.md` | Revisão do português |
| `OPTIMIZER.md` | Otimizador |
| `BUILDS_PREMIUM.md` (ficha de builds), `BUILDS_SAMUH.md`, `builds-samuh.md` (aba Samuh) | Fichas de builds e a aba Samuh |
| `auditoria-desempenho-2026-10-15.md` | Auditoria de desempenho e o que foi feito |
| `otimizacao-*.md`, `SITE_REVIEW.md` | Otimizações do site, consultas e animações |
| `monitoramento-site.md` | Monitor do site e o que ele verifica |
| `app_desktop/README.md`, `app_desktop/EXTRACTOR_CLIENT.md` | Cliente do extrator de conta (o decodificador não está no repositório público) |
| `translations/HOW-TO-TRANSLATE.md` | Tradução de texto novo do compêndio |
