# ⚔️ EpicSevenBuilds

> **Ecossistema completo para Epic Seven:** Bot interativo para Discord, Painel Web moderno (Público e Administrativo), Minerador de partidas RTA da Smilegate e Compêndio de Heróis traduzido para Português (pt-BR).

---

> **Assumindo o projeto?** Comece por [docs/ENTREGA.md](docs/ENTREGA.md): onde roda, como publicar, rotinas, o que não está no git e as armadilhas conhecidas. Para usar com IA: [CLAUDE.md](CLAUDE.md) (contexto resumido) e [docs/notas/](docs/notas/README.md) (notas de trabalho).

## 📋 Sumário
- [Visão Geral](#-visão-geral)
- [Funcionalidades Principais](#-funcionalidades-principais)
- [Arquitetura do Projeto](#-arquitetura-do-projeto)
- [Pré-requisitos](#-pré-requisitos)
- [Instalação e Configuração](#-instalação-e-configuração)
- [Primeira Execução](#-primeira-execução)
- [Como Executar](#-como-executar)
- [Variáveis de Ambiente](#-variáveis-de-ambiente)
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
5. **Otimizador de Builds** (`e7/e7_optimizer.py`): Busca exaustiva de equipamentos nível 60, com paridade conferida contra o Fribbels e execução assíncrona isolada por sessão.
6. **Extrator de conta** (`app_desktop/`): O cliente captura, via Npcap, as respostas que o jogo recebe no login e envia uma cópia ao servidor do site, que devolve um JSON com personagens, equipamentos, artefatos, exclusivos, imprints e inventário geral. Abra **Extrair Conta E7.cmd**; [instruções e limites](app_desktop/README.md). O decodificador do extrator não faz parte do repositório público: sem ele, a rota do extrator responde que está indisponível e o resto do site funciona igual.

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
│   ├── e7_optimizer*.py                                      # otimizador de builds
│   ├── e7_patch_notes.py, e7_twitch.py, e7_player*.py        # notas, live, jogadores
│   ├── e7_overrides.py, e7_visits.py, e7_stats.py, e7_atomico.py  # persistência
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

> Os módulos de `e7/` que também são rotinas rodam com `-m` a partir da raiz, por exemplo `py -3 -m e7.e7_codex --imagens`. Os scripts de `scripts/` rodam pelo caminho: `py -3 scripts\warm_cache.py`.
>
> As tarefas do Agendador do Windows apontam para os arquivos pelo caminho exato (`iniciar.vbs`, `windows/*_supervisionado.py`, `windows/atualizar_dados.py`); mover esses arquivos exige recriar as tarefas.

---

## 🛠 Pré-requisitos

- **Windows 10 ou 11.** O projeto é feito e testado só no Windows: os cards do bot usam fontes do Windows, e o modo prático e as rotinas usam `.bat`, `.vbs` e o Agendador de Tarefas. Linux e macOS não são suportados.
- **Python 3.10 ou superior** instalado no Windows, com o lançador `py` (ele vem no instalador do [python.org](https://www.python.org/downloads/windows/)). O projeto usa o Python global por `py -3`, sem ambiente virtual: é assim nos comandos deste README, nos `.bat` de `windows/` e no `iniciar.vbs` (que usa `pyw -3`).
- Um **Bot no Discord** configurado com seu token no [Discord Developer Portal](https://discord.com/developers/applications).
  - *Dica:* Ative as *Privileged Gateway Intents* (especialmente *Message Content Intent*, se desejar usar o prefixo `!`).

---

## ⚙ Instalação e Configuração

### 1. Clonar o Repositório
```powershell
git clone https://github.com/Takasss/EpicSevenBuilds.git
cd EpicSevenBuilds
```

### 2. Conferir o Python
O projeto usa o Python global do Windows pelo lançador `py`. Confira se a versão é 3.10 ou superior:
```powershell
py -3 --version
```
Não crie ambiente virtual (venv). Com versão escrita no comando, como em `py -3`, o lançador ignora a venv ativa e abre o Python global. As bibliotecas instaladas na venv não seriam achadas, e o site e o bot parariam com `ModuleNotFoundError`.

### 3. Instalar Dependências
```powershell
py -3 -m pip install -r requirements.txt
```

### 4. Configurar as Variáveis de Ambiente
Copie o arquivo de exemplo `.env.example` para `.env` (no CMD ou no PowerShell):
```powershell
copy .env.example .env
```
Abra o `.env` e preencha o que for usar. O [.env.example](.env.example) explica cada variável.

**Obrigatórios:** `EPIC7_ADMIN_USER` e `EPIC7_ADMIN_SENHA` (usuário e senha do painel de ADM). Eles não têm valor padrão, e o `admin.py` não sobe sem os dois. O bot também precisa do `DISCORD_BOT_TOKEN`.

---

## 🧭 Primeira Execução

O repositório traz o código e alguns dados fixos (`data/`, `translations/`, parte de `static/`). O resto, que o site baixa e gera enquanto roda, fica em `cache/`, fora do git. Numa instalação nova o site sobe quase vazio até isso ser preenchido:

1. Configure o `.env` (veja acima).
2. Suba o painel com internet: `py -3 admin.py`. Conforme o uso, ele baixa e guarda em `cache/` o catálogo de heróis e artefatos e as builds médias.
3. Rode a rotina completa uma vez, a partir da raiz:
   ```powershell
   py -3 windows/atualizar_dados.py
   ```
   Ela roda, em ordem: acervo e análises de RTA (`e7.e7_corpus`, `e7.e7_explorer`, `e7.e7_gvg_rta`), compêndio e imagens (`e7.e7_codex` e `e7.e7_codex --imagens`), tradução do compêndio (`scripts.translate_codex auto`), artes e ícones (`scripts.warm_cache`), animações da ficha (`scripts.download_animations`), mídias da aba Builds (`scripts.update_builds_media`), conferência de idiomas (`scripts.check_languages`) e PvE oficial (`scripts.collect_pve`). A primeira vez demora. O registro fica em `logs/explorador.log`, e `py -3 windows/atualizar_dados.py --listar` mostra os comandos sem rodar nada.
4. Se quiser só o básico de imagens, rode as duas etapas sozinhas:
   ```powershell
   py -3 scripts/warm_cache.py          # artes dos heróis e ícones de artefatos, conjuntos e atributos
   py -3 scripts/download_animations.py # animações dos personagens
   ```

Depois disso, a mesma rotina mantém os dados em dia: a tarefa criada pelo `configurar_servidor.ps1` a roda às 5h, 13h e 21h (veja abaixo).

---

## 🖥 Como Executar

### Modo Prático (Windows)
Basta dar um duplo clique em **`windows\start.bat`**.  
O script abrirá duas janelas de console:
1. Uma janela para o **Bot do Discord** (`bot.py`).
2. Uma janela para o **Painel Web** (`admin.py` na porta `8711`).

### Servidor dedicado (Windows)

Para uma máquina que sobe com o Windows, sem sessão aberta, crie as tarefas
uma vez no PowerShell, a partir da raiz:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\configurar_servidor.ps1 -Python <caminho do python.exe> -User <usuário do Windows> -Activate
```

O script cria três tarefas: `EpicSevenBuilds-Painel` e `EpicSevenBuilds-Bot`
(supervisores que reiniciam o processo quando ele cai) e
`EpicSevenBuilds-Explorador` (a rotina `windows/atualizar_dados.py`, às 5h, 13h
e 21h). Ele não sobrescreve tarefa que já existe. Sem `-Activate`, as tarefas
são criadas desligadas.

### Painel em segundo plano no PC de uso diário (Windows)

Num PC em que você faz login, configure uma vez no PowerShell, a partir da raiz:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\configurar_painel.ps1
```

O script precisa que já exista a tarefa de logon `EpicSevenBuilds`, que roda o
`iniciar.vbs` (nenhum script daqui a cria): é dela que ele copia o usuário.
Numa máquina nova, prefira o `configurar_servidor.ps1`.
A tarefa `EpicSevenBuilds-Painel` acompanha o supervisor, inicia no logon do
usuário atual da tarefa `EpicSevenBuilds` e verifica a recuperação a cada minuto.
O supervisor roda com `pythonw.exe`, sem criar consoles, e reinicia `admin.py`
após 15 segundos quando ele encerra. A tarefa
usa privilégios normais e impede execuções simultâneas. O `iniciar.vbs` passa
a iniciar o painel por essa tarefa; o bot continua com sua inicialização própria.
O usuário precisa manter a sessão do Windows aberta e o computador ligado.
Veja [diagnóstico e operação do painel](docs/operacao-painel.md).

O bot também pode usar uma tarefa independente em segundo plano:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File windows\configurar_painel.ps1 -Target Bot
```

A tarefa `EpicSevenBuilds-Bot` acompanha `windows/bot_supervisionado.py` via
`pythonw.exe`, registra a saída em `logs/teste.log` e recupera o bot após
15 segundos quando o Python encerra. O `iniciar.vbs` delega a inicialização
às duas tarefas. Veja [operação do bot](docs/operacao-bot.md).

### Execução Individual via Linha de Comando

- **Subir apenas o Bot do Discord:**
  ```powershell
  py -3 bot.py
  ```

- **Subir apenas o Servidor Web / Painel:**
  ```powershell
  py -3 admin.py
  ```
  Acesse no navegador: `http://127.0.0.1:8711`

- **Executar a rotina de dados** (partidas de RTA, compêndio, imagens, PvE; veja [Primeira Execução](#-primeira-execução)):
  ```powershell
  py -3 windows/atualizar_dados.py
  ```

---

## 🔐 Variáveis de Ambiente

As principais variáveis do arquivo `.env` estão abaixo. A lista completa, com comentários (chaves de tradução, Twitch, companion e extrator), está no [.env.example](.env.example).

| Variável | Obrigatória | Padrão | Descrição |
| :--- | :---: | :---: | :--- |
| `EPIC7_ADMIN_USER` | **Sim** | — | Usuário do painel de ADM. Sem ele o `admin.py` não sobe. |
| `EPIC7_ADMIN_SENHA` | **Sim** | — | Senha do painel de ADM. Sem ela o `admin.py` não sobe. |
| `DISCORD_BOT_TOKEN` | Para o bot | — | Token do bot do Discord. O painel funciona sem ele. |
| `EPIC7_ADMIN_PORT` | Não | `8711` | Porta local onde o servidor web escuta. |
| `EPIC7_REPO_URL` | Não | — | Endereço do repositório (`https://github.com/<dono>/<repo>`). Preenchido, a aba Sobre mostra o bloco "Código aberto" e a versão no ar vira link para o commit. |
| `EPIC7_JOGADOR` | Não | definido no código | Jogador sugerido na aba Jogador. |
| `EPIC7_JOGADOR_NICKNO` / `EPIC7_JOGADOR_WORLD` | Não | — | Número e servidor desse jogador; com os dois, o painel não precisa procurar o apelido. |
| `EPIC7_SYNC_SEGUNDOS` | Não | `21600` (6 h) | Intervalo de atualização das partidas desse jogador. |
| `EPIC7_OTIM_THREADS` | Não | núcleos − 1 (máx. 8) | Threads de CPU do otimizador, somando todas as buscas. |
| `EPIC7_TRADUTOR` | Não | `google` | Tradutor das notas de atualização (`google`, `deepl`, `anthropic` ou `nenhum`). |
| `EPIC7_TWITCH_CANAL` | Não | definido no código | Canal da Twitch do cartão "ao vivo" da tela inicial. |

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
- Otimizador: fórmulas e tabelas do jogo conferidas com o [Fribbels Epic 7 Optimizer](https://github.com/fribbels/Fribbels-Epic-7-Optimizer). O repositório dele também fornece as artes de herói dos cards do bot e do site (banners `{código}_su.png`) e os catálogos de heróis e artefatos (`herodata` e `artifactdata`).
- Compêndio, textos de habilidade e linha do tempo de banners: [CeciliaBot](https://ceciliabot.github.io).
- Artes e animações: [E7 Codex](https://e7codex.com), [Epic7DB](https://epic7db.com) e o repositório do Fribbels Epic 7 Optimizer; ícones de reserva: [E7 Analyzer](https://e7-analyzer-slendymang.vercel.app).
- Partidas de RTA, PvE e notas de atualização: fontes oficiais da Smilegate ([Epic7 GG](https://epic7.onstove.com/en/gg) e [STOVE](https://page.onstove.com/epicseven/global)).
- Dados de heróis, artefatos e imagens oficiais são marcas registradas e pertencem à **Smilegate Megaport** e **Super Creative**.
- Este é um projeto de fã para a comunidade de Epic Seven, sem fins lucrativos e não oficial.
- Lista completa do que é de terceiros, com licenças e links: [TERCEIROS.md](TERCEIROS.md).

---

## 🤝 Como Contribuir

Issues e pull requests são bem-vindos. Antes, leia o [CONTRIBUTING.md](CONTRIBUTING.md): ele explica como relatar problema, sugerir ideia, rodar o projeto e testar. Falha de segurança vai em particular, pelo [SECURITY.md](SECURITY.md).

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
