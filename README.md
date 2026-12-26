# ⚔️ EpicSevenBuilds

> **Ecossistema completo para Epic Seven:** Bot interativo para Discord, Painel Web moderno (Público e Administrativo), Minerador de partidas RTA da Smilegate e Compêndio de Heróis traduzido para Português (pt-BR).

---

> **Quer entender o projeto a fundo?** Veja [docs/ENTREGA.md](docs/ENTREGA.md): onde roda, as rotinas, o que não está no git, as regras de negócio e as armadilhas conhecidas. Contexto resumido para assistentes de IA: [CLAUDE.md](CLAUDE.md). O porquê de decisões e bugs passados: [docs/notas/](docs/notas/README.md).

## 📋 Sumário
- [Visão Geral](#-visão-geral)
- [Funcionalidades Principais](#-funcionalidades-principais)
- [Arquitetura do Projeto](#-arquitetura-do-projeto)
- [Dados e Rotinas](#-dados-e-rotinas)
- [Privacidade e Segurança](#-privacidade-e-segurança)
- [Créditos e Fontes](#-créditos-e-fontes)
- [Como Contribuir](#-como-contribuir)
- [Licença](#-licença)

---

## 🌟 Visão Geral

O **EpicSevenBuilds** foi desenvolvido para centralizar consultas de builds, meta e estatísticas de **Epic Seven** de forma rápida, visual e acessível tanto no Discord quanto no navegador:

1. **Bot do Discord** (`bot.py`): Permite consultar a build média de qualquer personagem via comando Slash (`/personagem`) ou prefixo (`!`), gerando um card gráfico exclusivo em PNG com portrait, atributos médios, conjuntos mais usados e artefatos mais populares, com botões para alternar instantaneamente entre variações do mesmo herói (ex: Angelica Gelo / Luz / Trevas).
2. **Aplicação Web** (`admin.py`):
   - **Página Pública (`templates/public_page.html`):** Visualizador de alta performance com design escuro, busca instantânea, sistema de favoritos, status da stream da Twitch e compêndio de heróis, habilidades e artefatos.
   - **Painel Administrativo (`templates/admin_page.html`):** Área autenticada para edição manual (*overrides*) de atributos, artefatos em destaque e recomendações de conjuntos.
3. **Explorador de Dados RTA** (`e7/e7_corpus.py` / `e7/e7_explorer.py`): Rotina automatizada que extrai registros públicos de partidas de jogadores da Smilegate para alimentar análises de meta e taxas de vitória.
4. **Compêndio & Localização** (`e7/e7_codex.py` / `translations/`): Compêndio de habilidades, histórias, artefatos e equipamentos exclusivos, montado com dados de fontes da comunidade e traduzido para o português (tradução automática revisada).
5. **Otimizador de Builds** (`static/otimizador*.js`): Lê o arquivo de equipamentos da pessoa e procura as melhores builds no próprio navegador, com um trabalhador por núcleo. Mede o dano de cada habilidade, sugere troca de substat com gema e monta vários personagens sem repetir peça. Quem ainda não tem o arquivo pode testar com peças de exemplo. Nenhuma peça é enviada ao servidor; [como funciona](docs/OPTIMIZER.md).
6. **Extrator de conta** (`app_desktop/`): O cliente captura, via Npcap, as respostas que o jogo recebe no login e envia uma cópia ao servidor do site, que devolve um JSON com personagens, equipamentos, artefatos, exclusivos, imprints e inventário geral. O atalho **Extrair Conta E7.cmd** abre o cliente; [como funciona e limites](app_desktop/README.md). O decodificador do extrator não faz parte do repositório público: sem ele, a rota do extrator responde que está indisponível e o resto do site funciona igual.

---

## 🚀 Funcionalidades Principais

- 🎨 **Geração Dinâmica de Cartas:** Cartas de builds compostas em tempo real via Pillow, exibindo ícones de status, conjuntos recomendados e porcentagens de uso.
- 🔍 **Busca Inteligente & Apelidos:** Reconhece apelidos populares da comunidade brasileira (ex: `arby`, `voadeira`, `motokrau`, `aangelica`).
- ⚡ **Alta Performance & Cache Inteligente:** Compressão Gzip integrada, headers de segurança avançados (CSP, HSTS, X-Frame-Options) e cache de longa duração com invalidação atômica.
- 🔒 **Edições em Tempo Real sem Reinicialização:** Alterações salvas no painel de administração entram em vigor imediatamente no bot e na web através de escrita atômica em disco.
- 🌐 **Totalmente Adaptado para pt-BR:** Compêndio com suporte a marcadores de variáveis dinâmicas e glossário unificado.

---

## 📂 Arquitetura do Projeto

```text
├── admin.py            # Servidor web Flask: página pública e painel admin (porta 8711)
├── bot.py              # Bot do Discord
├── teste.py            # Entrada do bot usada pelo supervisor (mantém o nome antigo)
├── iniciar.vbs         # Sobe bot e painel em segundo plano (tarefa de logon do PC de uso diário)
├── Extrair Conta E7.cmd / Previa Extrator E7.cmd   # Atalhos do extrator de conta
│
├── e7/                 # Pacote com toda a lógica (`from e7 import e7_api`)
│   ├── e7_api.py, e7_codex.py, e7_index.py, e7_image.py      # builds, compêndio, busca, cards
│   ├── e7_corpus.py, e7_explorer.py, e7_gg.py, e7_gvg_rta.py # acervo e análises de RTA
│   ├── e7_optimizer.py, e7_habilidades.py                    # conjuntos, cálculo de referência e números das habilidades
│   ├── e7_patch_notes.py, e7_twitch.py, e7_player*.py        # notas, live, jogadores
│   ├── e7_overrides.py, e7_visits.py, e7_stats.py, e7_atomico.py  # persistência
│   ├── e7_trabalhos.py, e7_vigia.py                          # trabalho em segundo plano e vigia do laço
│   └── e7_gvg.py, e7_garo.py, e7_taka_builds.py, e7_extractor_service.py
│
├── scripts/            # Manutenção: warm_cache, translate_codex, check_languages,
│                       # update_builds_media, download_animations, import_samuh_builds…
├── templates/          # public_page.html e admin_page.html
├── static/             # CSS, JS, ícones e manifestos
├── fonts/              # Chakra Petch, Russo One
├── data/               # aliases.json, characters.json, overrides.json (+ estado local ignorado pelo Git)
├── translations/       # Lotes de tradução e glossário pt-BR
├── windows/            # start.bat, supervisores, configuração das tarefas e a rotina atualizar_dados.py
├── app_desktop/        # Cliente do extrator de conta (o decodificador fica fora do repositório público)
├── docs/               # Builds premium, builds do Samuh, otimizador, revisões
└── tests/              # Testes Python (unittest) e de navegador (Playwright)
```

> O projeto é feito e roda só no Windows: os cards do bot usam fontes do Windows, e as rotinas usam `.bat`, `.vbs` e o Agendador de Tarefas.
>
> Painel, bot e rotina sobem por tarefas do Agendador do Windows que apontam para os arquivos pelo caminho exato (`iniciar.vbs`, `windows/*_supervisionado.py`, `windows/atualizar_dados.py`). Por isso esses arquivos não mudam de lugar.

---

## 🔄 Dados e Rotinas

O repositório traz o código e alguns dados fixos (`data/`, `translations/`, parte de `static/`). O resto, que o site baixa e gera enquanto roda, fica em `cache/`, fora do git: o catálogo de heróis e artefatos, as builds médias, o compêndio, as artes, as animações e o acervo de partidas.

- **Painel e bot:** cada um roda sob um supervisor (`windows/painel_supervisionado.py` e `windows/bot_supervisionado.py`), que sobe o processo de novo quando ele cai.
- **Rotina de dados** (`windows/atualizar_dados.py`): roda às 5h, 13h e 21h. Em ordem, ela atualiza o acervo e as análises de RTA (`e7.e7_corpus`, `e7.e7_explorer`, `e7.e7_gvg_rta`), o compêndio e as imagens dele (`e7.e7_codex`), a tradução do compêndio (`scripts/translate_codex.py`), as artes e os ícones (`scripts/warm_cache.py`), as animações da ficha (`scripts/download_animations.py`), as mídias da aba Builds (`scripts/update_builds_media.py`), a conferência de idiomas (`scripts/check_languages.py`) e o PvE oficial (`scripts/collect_pve.py`). O registro fica em `logs/explorador.log`.
- **Publicação:** o servidor não tem git. O `scripts/publicar.py` envia para lá o que está no commit, não a cópia de trabalho, e o commit no ar fica anotado no arquivo `.publicado`.

---

## 🛡 Privacidade e Segurança

- **Segredos fora do repositório:** o `.env`, a chave de sessão (`.flask_secret`) e o estado local que o site gera (em `cache/` e em parte de `data/`) ficam fora do git (veja o `.gitignore`).
- **Dados de terceiros:** os dados e ícones da conta do Samuh (`static/samuh-builds.json` e `static/samuh-pecas/`) estão no repositório com autorização dele e fora da licença MIT. Veja [TERCEIROS.md](TERCEIROS.md).
- **Extrator de conta:** o decodificador do extrator não faz parte do repositório público.
- **Privacidade do Usuário no Discord:** O bot não armazena conteúdos de mensagens, identificadores pessoais nem histórico de consultas dos membros dos servidores.
- **Analytics Respeitosa:** O módulo de visitantes gera identificadores com base em hash temporário rotacionado diariamente com sal aleatório, inviabilizando o rastreamento individual de IPs.
- **Falhas de segurança:** avise em particular, pelo [SECURITY.md](SECURITY.md).

---

## 📜 Créditos e Fontes

- Builds médias: [Fribbels Epic 7 Hero Library](https://fribbels.github.io/e7/hero-library.html).
- Otimizador: fórmulas e tabelas do jogo conferidas com o [Fribbels Epic 7 Optimizer](https://github.com/fribbels/Fribbels-Epic-7-Optimizer); dano por habilidade conferido com a calculadora [e7calc](https://github.com/tyopoyt/epic7-damage-calc). O repositório dele também fornece as artes de herói dos cards do bot e do site (banners `{código}_su.png`) e os catálogos de heróis e artefatos (`herodata` e `artifactdata`).
- Compêndio, textos de habilidade e linha do tempo de banners: [CeciliaBot](https://ceciliabot.github.io).
- Artes e animações: [E7 Codex](https://e7codex.com), [Epic7DB](https://epic7db.com) e o repositório do Fribbels Epic 7 Optimizer; ícones de reserva: [E7 Analyzer](https://e7-analyzer-slendymang.vercel.app).
- Partidas de RTA, PvE e notas de atualização: fontes oficiais da Smilegate ([Epic7 GG](https://epic7.onstove.com/en/gg) e [STOVE](https://page.onstove.com/epicseven/global)).
- Dados de heróis, artefatos e imagens oficiais são marcas registradas e pertencem à **Smilegate Megaport** e **Super Creative**.
- Este é um projeto de fã para a comunidade de Epic Seven, sem fins lucrativos e não oficial.
- Lista completa do que é de terceiros, com licenças e links: [TERCEIROS.md](TERCEIROS.md).

---

## 🤝 Como Contribuir

Issues e pull requests são bem-vindos. Antes, leia o [CONTRIBUTING.md](CONTRIBUTING.md): ele explica como relatar problema e sugerir ideia, e quais regras do projeto uma PR precisa respeitar. Falha de segurança vai em particular, pelo [SECURITY.md](SECURITY.md).

Só o dono do projeto faz merge e publica no site.

---

## 📄 Licença

A licença [MIT](LICENSE) vale só para o código deste projeto. Não entram nela, e seguem as regras de cada dono:

- artes, textos, dados e demais materiais do jogo (Smilegate e Super Creative);
- os dados e ícones da conta do Samuh (`static/samuh-builds.json` e `static/samuh-pecas/`), publicados com autorização dele;
- o logo da Bebam Água Cup (`static/bba-cup.webp`);
- os ícones dos sites agradecidos na aba Sobre e a foto do canal do Samuh (`static/sobre/`, menos o `fribbels.webp`, que é do projeto);
- o runtime da Spine (`static/spine-player.js` e `.css`), com licença própria da Esoteric Software;
- as fontes de `fonts/` (SIL Open Font License 1.1).

A lista completa, com donos, licenças e links, está em [TERCEIROS.md](TERCEIROS.md).
