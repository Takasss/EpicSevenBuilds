# EpicSevenBuilds: guia de entrega

Escrito em 26/11/2026 para quem assumir o projeto sem ter participado dele e
revisto em dezembro de 2026, quando o repositório foi aberto. Diz o que existe, como
cada parte funciona, como publicar, o que **não** está no repositório e as
armadilhas que já custaram tempo. Os outros arquivos de `docs/` aprofundam
assuntos específicos e estão listados no fim.

Site no ar: **https://epicseven.takinhaflix.com/**
Repositório: **github.com/Takasss/EpicSevenBuilds** (público, ramo `main`).

Detalhes de infraestrutura (endereço e acesso ao servidor, configuração da
Cloudflare, backups) ficam fora do repositório, com o dono. Onde este guia diz
"nota privada do dono", é desse material que se trata; quem clonou o
repositório pode ignorar.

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
| Jogador `/jogador` | `public-jogador.js` | `e7_gg` (API oficial, um jogador fixo: `EPIC7_JOGADOR`) |
| Samuh `/samuh` | `samuh.js`, `samuh-equipment.js` | `static/samuh-builds.json`, `e7_taka_builds` |
| Tier Maker `/tiermaker` | `public-tiermaker.js` | tudo no navegador |
| Ferramentas: Otimizador, GvG, Loja do Garo, Linha do Tempo | `tools.js`, `optimizer-config.js` | `e7_optimizer*`, `e7_gvg`, `e7_gvg_rta`, `e7_garo`, `data/timeline_official.json` |
| PvE `/pve-cacadas`, `/pve-abismo`, `/pve-abismo-desafio`, `/pve-expedicoes`, `/pve-rift` | `pve.js`, `pve.css` | `e7_pve` + `scripts/collect_pve.py`, banco `data/pve.sqlite3` |
| Notas `/notas`, `/nota-<id>` | `public-notas.js` | `e7_patch_notes` (fórum da Stove + tradução Google) |
| Sobre `/sobre` | `public.js` | `_versao_do_site` e `EPIC7_REPO_URL` no `admin.py` (versão no ar e link do código); problema vai por issue no GitHub |

`public.js` é o núcleo (~180 KB). As abas grandes são partes carregadas sob
demanda (`public-<aba>.js`): o núcleo só chama função de uma parte depois de
`garantirParte('<aba>')`.

---

## 2. Onde roda (produção)

- **Servidor:** um PC Windows próprio, exposto à internet por um túnel da
  Cloudflare. Endereço, acesso e configuração ficam fora do git (nota privada
  do dono).
- **O servidor não tem git.** O commit que está no ar fica gravado no arquivo
  `.publicado`, na raiz do projeto lá.
- O otimizador roda com prioridade de thread baixa, para não competir com os
  outros processos do servidor.
- **Cloudflare e regras de cache** são decisão do dono; não mexa sem ele (o que
  não pode ser mexido está na nota privada do dono).

### Tarefas agendadas no servidor (sobem no boot)

| Tarefa | O que roda |
|---|---|
| `EpicSevenBuilds-Painel` | `windows\painel_supervisionado.py`: sobe o `admin.py` e o reinicia ~15 s depois se ele cair |
| `EpicSevenBuilds-Bot` | `windows\bot_supervisionado.py`: mesmo esquema para o bot (`teste.py`) |
| `EpicSevenBuilds-Explorador` | `windows\atualizar_dados.py` às 05h, 13h e 21h |

**Reiniciar o painel:** basta matar os processos `python -u admin.py` (são
dois: o lançador do `.venv` e o Python real). O supervisor sobe de novo
sozinho em ~20 s. Não abra outro painel na mão, porque os dois vão disputar a
porta 8711.

**Nunca ligue o bot em dois lugares.** Com o mesmo token em duas máquinas,
cada comando é respondido duas vezes.

### Rotina de dados (`windows/atualizar_dados.py`, 3 vezes por dia)

As etapas rodam em ordem, cada uma isolada: a falha de uma não para as
seguintes. O log fica em `logs\explorador.log`.

1. `e7.e7_corpus --limite=3200`: varre as partidas de RTA dos jogadores
   acompanhados. **Esta etapa não pode deixar de rodar.** A API oficial guarda
   só as **100 últimas** partidas de cada jogador; o que passa dessa janela
   some para sempre.
2. `e7.e7_explorer`: reagrega as estatísticas do Explorador.
3. `e7.e7_gvg_rta`: refaz a matriz de "palpite" de GvG a partir do RTA.
4. `e7.e7_codex` e `e7.e7_codex --imagens`: espelha o compêndio (texto de
   skill e artefato), as datas de lançamento e as imagens.
5. `scripts.translate_codex auto`: junta as traduções.
6. `scripts.warm_cache`: baixa as artes que faltam e apara as artes de cartão.
7. `scripts.download_animations`: baixa os rigs Spine dos heróis novos e
   soma os rigs tirados do jogo (`static/jogo/spine/`, só no servidor, veja
   `docs/timeline-oficial.md`). Com o e7codex fora do ar, soma só os do jogo.
   Depois de publicar um rig do jogo, rode no servidor
   `py -3 -m scripts.download_animations --so-jogo` (sem rede) para não
   esperar a rotina: o `publicar.py` não envia o `static/animations.json`.
8. `scripts.update_builds_media --artes --miniaturas`: monta a galeria das
   fichas.
9. `scripts.check_languages`.
10. `scripts.collect_pve --max-requests=800 --min-hours=7`: estatísticas PvE
    da Stove. Fica por último porque um 429 da Stove não deve atrasar o resto.

Dentro do `admin.py` também há agendadores internos:
- o jogador fixo é sincronizado a cada 6 h (`EPIC7_SYNC_SEGUNDOS`, padrão 21600);
- as notas da Stove são conferidas às 11h e às 23h UTC;
- o índice de heróis é refeito quando o arquivo de dados muda (conferido a
  cada 5 min).

---

## 3. Como publicar

O fluxo é: edita no PC, testa, commita e publica com o script.

```powershell
py -3 scripts/publicar.py            # só mostra o que mudaria
py -3 scripts/publicar.py --enviar   # publica
git push origin main
```

- O script envia ao servidor os arquivos que mudaram entre o commit em
  `.publicado` e o `HEAD`. Ele envia o conteúdo **do commit**, não da cópia de
  trabalho, então commite antes.
- Onde fica o servidor vem do `.publicar.json` na raiz (fora do git; o formato
  está no começo do `scripts/publicar.py`).
- Antes de sobrescrever, salva os arquivos de lá na pasta indicada em
  `backups` no `.publicar.json`, numa subpasta
  `producao-antes-deploy-<data>-<commit>`.
- Reinicia o painel sozinho quando `admin.py` ou `e7/*.py` mudam. O bot
  **não** é reiniciado pelo script.
- Arquivo que alguém mexeu direto no servidor vira **CONFLITO** e fica de
  fora. `--forcar <caminho>` passa por cima.
- Arquivo que saiu do git **e** está ignorado (no `.gitignore` ou no
  `.git/info/exclude`) não é apagado no servidor: o script mostra `só fora` e
  deixa a cópia de lá como está. É o caso do decodificador do extrator de
  conta e do adaptador do servidor (`app_desktop/extractor_servidor.py`), que
  não fazem parte do repositório público (veja a seção 9). A lista desses
  arquivos fica no `.git/info/exclude` do PC do dono, não no `.gitignore`
  público; a lista completa está na documentação privada do dono. Quando um
  arquivo desses muda, ele é copiado à mão para o servidor.
- `static/animations.json` e `static/builds-media.json` são regravados pelo
  próprio servidor e nunca são enviados. A cópia do git serve de ponto de
  partida e pode ficar atrás da que está no ar.

**Histórico do repositório.** O repositório público começa num commit único,
de dezembro de 2026. O histórico anterior (de setembro até a abertura) fica num
repositório privado de arquivo, com o dono. Por isso:
- o `origin` é o repositório público; nunca envie para ele um ramo do
  histórico antigo;
- hashes de commit citados em notas antigas são desse histórico e não existem
  aqui;
- na troca, o `.publicado` do servidor foi regravado com o commit novo, que
  tem exatamente o mesmo conteúdo do último commit do histórico antigo. Se um
  dia o script parar com "o commit publicado (...) não existe neste
  repositório", apague o `.publicado` do servidor: sem ele, o script compara
  todos os arquivos do commit com a cópia de lá e envia só o que for diferente.

**Número da versão do site (`VERSION`).** O arquivo `VERSION` na raiz guarda
o número que a aba Sobre mostra (`v1.0.0`). A cada publicação, suba o número:
correção sobe o último (1.0.0 → 1.0.1), novidade sobe o do meio e zera o
último (1.0.1 → 1.1.0), mudança grande sobe o primeiro. O `publicar.py` mostra
a versão no ar e a do commit, avisa quando ela não mudou e grava o número no
`.publicado`. A data e o commit que aparecem ao lado vêm do `.publicado`.
O arquivo leva só o número. O `publicar.py` para se ele tiver outra coisa; BOM
e UTF-16, que o PowerShell grava sem pedir (`"1.0.1" > VERSION`), são aceitos
pelos dois lados, mas o mais simples é `Set-Content VERSION 1.0.1 -Encoding ascii`.

**Versão dos arquivos estáticos (`?v=`).** `/static/*` é servido com cache de
30 dias. Quem mexe em `public.js`, `public.css`, `pve.js` etc. precisa trocar
o `?v=` da tag correspondente em `templates/public_page.html`, senão os
visitantes continuam com o arquivo velho. Troque **só no fim**, com o
conteúdo pronto. Se trocar no meio do trabalho, quem abrir o site nessa janela
guarda a versão intermediária por 30 dias.

---

## 4. Rodar e testar no PC

```powershell
py -3 -m pip install -r requirements.txt
py -3 admin.py                     # site em http://127.0.0.1:8711
py -3 tests/test_site.py --serve   # servidor isolado de testes na 18711
py -3 -m unittest discover -s tests -p "test_*.py"   # ~500 testes Python
```

Os testes de navegador são `tests/test_*_browser.cjs` e usam Playwright. O
pacote não está no projeto: instale com `npm i playwright` e `npx playwright
install chromium`, ou aponte `NODE_PATH` para uma pasta `node_modules` que já
tenha o Playwright (no PC do dono, o caminho está na nota privada do dono):

```powershell
$env:NODE_PATH = "<pasta node_modules com o playwright>"
$env:SITE_TEST_URL = "http://127.0.0.1:18711"
node tests/test_site_browser.cjs
```

Rode os testes contra a 18711, nunca contra o site no ar.
O servidor de testes usa o waitress, como a produção, e reaproveita a
conexão. Até 10/12/2026 ele usava o servidor do Flask, que fecha a conexão a
cada pedido: uma bateria inteira deixava ~15 mil conexões em TIME_WAIT,
esgotava as portas locais do Windows e a suíte seguinte caía com
`ERR_ADDRESS_IN_USE`. Hoje as 20 suítes seguidas não passam de ~700. Se o erro
voltar, confira se o servidor da 18711 responde com `Server: waitress`. Em 24/11/2026, o teste do Samuh acusava a página
mais larga que a tela em 1.241 px, mas esse erro já existia antes das
mudanças daquela semana.

### Variáveis de ambiente (`.env`, fora do git; modelo em `.env.example`)

| Variável | Para quê |
|---|---|
| `DISCORD_BOT_TOKEN` | Token do bot. Uma variável de ambiente do Windows vence o `.env`: confira qual está valendo antes de trocar o token |
| `EPIC7_ADMIN_USER`, `EPIC7_ADMIN_SENHA`, `EPIC7_ADMIN_PORT` | Login e porta do painel de ADM |
| `EPIC7_JOGADOR`, `EPIC7_JOGADOR_NICKNO`, `EPIC7_JOGADOR_WORLD` | O jogador fixo da aba Jogador (padrão `Samuhrado`) |
| `EPIC7_SYNC_SEGUNDOS` | Intervalo da sincronização desse jogador |
| `EPIC7_TRADUTOR` | `google` (padrão, sem chave), `deepl` ou `anthropic` |
| `EPIC7_TWITCH_CANAL` | Canal cuja live aparece no site |
| `EPIC7_COMPANION_TOKEN` | Libera as rotas de inventário do dono para o app desktop |
| `EPIC7_OTIM_THREADS` | Threads do otimizador (padrão: núcleos − 1, teto 8) |
| `EPIC7_REPO_URL` | Endereço do repositório público (`https://github.com/<dono>/<repo>`). Preenchido, a aba Sobre mostra o bloco "Código aberto" e a versão no ar vira link para o commit. Vazio ou fora desse formato, o bloco some |

`.flask_secret` (chave de sessão) e `.publicar.json` também ficam fora do git.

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
| `.env`, `.flask_secret`, `.publicar.json` | raiz | — | Recriar à mão |

O banco e o acervo não cabem no GitHub (limite de 100 MB por arquivo). Para
guardar, copie para outro disco ou nuvem.
- **`data/pve.sqlite3` está em modo WAL:** copie junto com
  `pve.sqlite3-wal`, ou pare o painel e a coleta antes.
- Há backups fora do git; o que existe e onde fica está na documentação
  privada do dono.

**Decisão do dono:** o histórico de partidas é o único registro do que passou
da janela de 100. Ele **nunca** deve ganhar teto, poda ou expiração. Se o
disco apertar, compacte ou mova o arquivo, sem apagar partida.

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
| Notas de atualização | `api.onstove.com/cwms/v3.0` (quadros 986 e 987) | Traduzidas pelo Google sem chave, com nomes e glossário blindados |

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
  (`/personagens`). Uma aba nova precisa entrar em **duas listas**:
  - `ROTA_DO_SITE` no `<head>` do `public_page.html`;
  - `ABAS_DO_SITE` / `ABAS_COM_ITEM` no `admin.py`.

  Sem isso, recarregar a página nessa aba dá 404. Para contar visitas, a aba
  também precisa estar em `ABAS_DO_SITE` do `e7/e7_visits.py` e em
  `NOMES_ABAS` do `admin_page.html`.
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
- **Otimizador** (`e7_optimizer_kernel.py`, numba):
  - faz ~200 milhões de builds/s no PC e 55 a 70 milhões no servidor;
  - sem o Visual C++ Redistributable o numba não carrega e cai no motor
    NumPy, dezenas de vezes mais lento;
  - busca truncada aparece como "busca incompleta" e nunca é apresentada como
    a melhor build.
- **Compêndio:** fração vem dividida por dez (`0.035` = 35%). Os marcadores
  `**efeito**`, `++buff++` e `--debuff--` entram como texto, nunca como HTML.
- **Fenda (PvE):** a última temporada ("Pesadelo do Oceano") terminou em
  27/08/2026 e a Stove não tem dados desde então. A aba mostra isso com o
  nome e as datas que a coleta guarda de `crack/info`.
- **Pré-temporada de RTA:** no fim da temporada o jogo marca as partidas como
  `pvp_rta_ssNNf`, e o Explorador mostra "Pré-temporada NN". A temporada cheia
  continua no seletor.

---

## 8. Armadilhas que já custaram tempo

1. **Um nome declarado duas vezes derruba um `.js` inteiro sem erro
   visível.** Os scripts do site dividem o mesmo escopo global: `const $` em
   dois arquivos faz o segundo ser descartado e a aba fica inerte. Use prefixo
   próprio ou `window.X = window.X || ...`. O bloco que inicializa o arquivo
   vai sempre no fim dele.
2. **`jsonify` com `float("inf")` gera `Infinity`,** que é JSON inválido. O
   Python aceita, o navegador recusa. Nos testes, use `json.dumps(...,
   allow_nan=False)`.
3. **CSS global vaza.** `section > header` do `public.css` reestiliza
   qualquer `<section><header>` de aba nova. Teste em 390 px de largura.
4. **Imagem sem `src` tem 0 px** e o IntersectionObserver nunca a carrega. A
   regra `img[data-src] { min-width:1px }` existe por isso.
5. **Nunca grave arquivo com `open(f, 'w')` direto:** um erro de codificação
   no meio deixa o arquivo vazio. Grave num `.tmp` e use `os.replace`.
6. **Arquivos do servidor são CRLF.** Para comparar com o git, use
   `diff --strip-trailing-cr`.
7. **Pico de visitas com o site "travando"?** Veja primeiro os avisos do
   waitress em `logs\admin.log`. O `connection_limit=400` e o keepalive curto
   do túnel (32 conexões, 30 s) resolveram o caso de 30/10/2026. Não passe de
   ~450 conexões, porque o `select()` do Windows trava perto de 512.
8. **`schtasks /create` come as aspas** de caminho com espaço. Crie tarefa com
   `New-ScheduledTaskAction -Execute ... -WorkingDirectory ...` e confira
   `LastTaskResult`.
9. Se o otimizador no servidor voltar a responder com `limites_e_blocos`, o
   primeiro teste é `import numba` no venv.

---

## 9. Coisas deixadas de lado de propósito

- **App desktop / extrator de conta (`app_desktop/`, `Extrair Conta E7.cmd`):**
  foi feito por outra IA e o dono pediu para não mexer. O repositório público
  tem só o cliente (captura e envio). O decodificador do extrator e o
  adaptador do servidor (`app_desktop/extractor_servidor.py`) não fazem parte
  do repositório público: ficam no PC do dono e no servidor, listados no
  `.git/info/exclude` do PC do dono, e quando mudam são copiados à mão para o
  servidor (o `publicar.py` não mexe neles).
- **A demo de cutscene foi removida** (03/11/2026). Os endereços dela dão 404
  de propósito; não recrie.
- **A animação a 60 FPS gasta ~60% de CPU fixos do navegador.** O dono decidiu
  não trocar qualidade por menos CPU.
- **Na ficha, sem fusão de pose parada com animação:** o dono recusou.
- **Configurações do Windows, da rede e da Cloudflare** são do dono do
  servidor. Não mexa sem ele.

---

## 10. Linha do tempo resumida

| Quando | O quê |
|---|---|
| ago/2026 | Bot do Discord e painel; guia Jogador; notas da Stove traduzidas |
| set/2026 | Compêndio de heróis e artefatos; Explorador com acervo próprio; Ferramentas (otimizador, GvG, Garo, Linha do Tempo); tradução PT; 1º commit (07/09) |
| out/2026 | Pastas reorganizadas (01/10); migração para o servidor (13/10); revisões de desempenho e de segurança; otimizador compilado (22/10); ajuste para pico de tráfego (30/10) |
| nov/2026 | Aba PvE; animações a 60 FPS; painel de ADM refeito; aba Sobre e relatos com aviso no Discord; publicação por script (16/11); reforço de segurança; aba Artefatos com a ficha oficial; endereços sem `#` (24/11); arte dos cartões centrada no rosto; selo Novo corrigido; aviso de Fenda sem temporada (26/11) |
| dez/2026 | Repositório aberto (09/12), com histórico novo a partir de um commit único; formulário de problema, seção Relatos e aviso por DM removidos (10/12): problema vai por issue no GitHub |

O `git log` do repositório público começa na abertura (dezembro de 2026); o anterior fica no
repositório privado de arquivo (veja a seção 3). Cada commit diz o porquê da
mudança.

---

## 11. Documentos de apoio em `docs/`

| Arquivo | Assunto |
|---|---|
| `operacao-painel.md`, `operacao-bot.md` | Supervisão e recuperação do painel e do bot no Windows |
| `pve-oficial.md` | Aba PvE: fonte, coleta, tamanho do banco |
| `timeline-oficial.md` | Linha do Tempo e ficha oficial de banners |
| `revisao-timeline-pt-2026-10-20.md` | Revisão do português |
| `OPTIMIZER.md` | Otimizador |
| `BUILDS_PREMIUM.md` (ficha de builds), `BUILDS_SAMUH.md`, `builds-samuh.md` (aba Samuh) | Fichas de builds e a aba Samuh |
| `auditoria-desempenho-2026-10-15.md` | Auditoria de desempenho e o que foi feito |
| `otimizacao-*.md`, `SITE_REVIEW.md` | Otimizações do site, consultas e animações |
| `monitoramento-site.md` | Monitor do site |
| `app_desktop/README.md`, `app_desktop/EXTRACTOR_CLIENT.md` | Cliente do extrator de conta (o decodificador não está no repositório público) |
| `translations/HOW-TO-TRANSLATE.md` | Como traduzir texto novo do compêndio |
