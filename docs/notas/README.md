# Notas de trabalho

Notas acumuladas pela IA (Claude Code) durante o desenvolvimento, de setembro a novembro de 2026. Registram decisões, armadilhas e o porquê de coisas que o código sozinho não conta. Datas são absolutas; o que estiver em conflito com o código atual vale o código (confira antes de confiar).

Antes de ler:

- **Hashes de commit** citados nas notas (ex.: `914d475`) são do histórico antigo, anterior à abertura do código (dezembro de 2026). Esse histórico não está no repositório público, que começa num commit novo.
- **Nomes de arquivo antigos:** notas mais velhas citam arquivos pelo nome ou pasta de antes (ex.: `e7_visitas.py`, `iniciar.bat`, `explorador_diario.bat`). Alguns só mudaram de pasta (veja [estrutura-de-pastas](estrutura-de-pastas.md)); outros também mudaram de nome (veja a tabela abaixo).
- **`privado/`**, citada em alguns documentos do projeto, só existe no PC do dono. Quem clonou pode ignorar.

### Nomes antigos e atuais

| Nas notas | Hoje |
| --- | --- |
| `e7_visitas.py` | `e7/e7_visits.py` |
| `e7_notas.py` | `e7/e7_patch_notes.py` |
| `e7_explorador.py` | `e7/e7_explorer.py` |
| `traduzir_codex.py` | `scripts/translate_codex.py` |
| `teste_ferramentas.py` | `tests/smoke_test_tools.py` |
| `estatico/` (e a rota `/estatico/`) | `static/` (rota `/static/`) |
| `ferramentas.js` | `static/tools.js` |
| `otimizador-config.js` | `static/optimizer-config.js`, que saiu em 12/2026 (hoje `static/otimizador*.js`) |
| `explorador_diario.bat` | `windows/daily_explorer.bat` (legado; a rotina de hoje é `windows/atualizar_dados.py`) |
| `iniciar_oculto.vbs` | `iniciar.vbs`, na raiz |
| `iniciar.bat` | as variáveis ficam no `.env` (modelo em `.env.example`); bot e painel sobem pelo `iniciar.vbs` |

## Índice

- [Fontes de dados PvP do E7](fontes-dados-pvp-e7.md) — a API oficial da Smilegate é a fonte; o analyzer e o tracker da Fribbels saíram de cena.
- [Guia Jogador no painel](guia-jogador-rta-painel.md) — um jogador só (Samuhrado), com arquivo local que passa das 100 partidas da API.
- [Notas de atualização da Stove](notas-atualizacao-stove.md) — a aba puxa o fórum oficial; a tradução para PT sai sem chave (Google), blindando nomes e glossário.
- [Auditoria de desempenho](auditoria-desempenho-parcial.md) — quatro levas de melhorias no ar e commitadas em 16/10.
- [Reiniciar o painel](reiniciar-painel-supervisor.md) — o supervisor.bat sobe o painel de novo quando o processo morre; uma cmd aberta à mão duplicava o painel.
- [Explorador e acervo próprio](explorador-acervo-proprio.md) — a varredura não pode falhar: a API só guarda 100 partidas por jogador.
- [Histórico de jogadores sem teto](historico-de-jogadores-sem-teto.md) — partidas de todo mundo ficam inteiras; correção de segurança não poda isso.
- [Compêndio de heróis e artefatos](compendio-herois-artefatos.md) — o texto do jogo vem do CeciliaBot espelhado em disco; fração vem dividida por dez.
- [Navegação e carga do painel](painel-navegacao-e-carga.md) — endereço sem # desde 24/11 (aba nova entra em duas listas), voltar no navegador, idioma sem recarregar.
- [Contador de visitantes](contador-de-visitantes.md) — não conta tráfego local; desde 04/11 também conta abas por dia via pulso de presença.
- [Aba de Ferramentas e GvG](aba-ferramentas-e-gvg.md) — semente de GvG inventada, sem API oficial, quem escreve nas rotas novas e a fonte da Linha do Tempo.
- [Scripts do painel e escopo global](scripts-do-painel-escopo-global.md) — nome declarado duas vezes mata um .js inteiro sem erro visível.
- [Infinity mata a tela](jsonify-infinity-mata-a-tela.md) — jsonify emite JSON inválido que só o navegador recusa; teste com allow_nan=False.
- [Otimizador no navegador](otimizador-no-navegador.md) — a busca saiu do servidor em 12/2026; o porquê das escolhas do motor e da tela.
- [Otimizador: poda por déficit](otimizador-poda-por-deficit.md) — (motor antigo) o Fribbels varre tudo na GPU; aqui o filtro tem que cortar combinação antes.
- [CSS global vaza em painel novo](css-global-vaza-em-painel-novo.md) — `section > header` do public.css reestiliza markup semântico de aba nova sem avisar.
- [Versão de asset só no fim](versao-de-asset-so-no-fim.md) — subir o ?v= no meio do trabalho prende visitantes na versão intermediária por 30 dias.
- [Testes de navegador (Playwright)](testes-de-navegador-playwright.md) — o pacote não faz parte do projeto; os testes rodam contra um servidor isolado na 18711, nunca contra o site no ar.
- [Nomes de herói em PT](nomes-de-heroi-em-pt.md) — só a exibição traduz; o nome em inglês segue sendo a chave de URL, API e dado salvo.
- [Não truncar arquivo ao editar](editar-arquivo-nao-truncar.md) — open('w') com surrogate zerou o admin.py; backup no file-history do Claude Code.
- [Estrutura de pastas](estrutura-de-pastas.md) — desde 01/10/2026 os arquivos da raiz estão em e7/, scripts/, templates/, data/, windows/; notas antigas citam o caminho velho.
- [Otimizador: núcleo compilado](otimizador-nucleo-compilado.md) — (motor antigo) numba no servidor, de 10 a 12/2026.
- [Imagem adiada e arte que pula](imagem-adiada-e-arte-que-pula.md) — sem src a imagem tem 0 px e não carrega; arte que muda de tamanho fica escondida até enquadrar.
- [Ficha sem fusão de pose](ficha-sem-fusao-de-pose.md) — herói com rig mostra só o animado; a pose parada como ponte foi recusada.
- [Aba PvE e guia da Stove](aba-pve-guia-stove.md) — API pub-meta; só o topo do ranking ganha times, world_steam é inválido, Expedição sem PT.
- [Demo de cutscene removida](demo-cutscene-fora-da-producao.md) — descontinuada em 03/11 (914d475); os endereços dela dão 404 para todos.
- [CPU da animação a 60 FPS](animacao-cpu-piso-60fps.md) — ~60% é custo fixo do navegador; Taka decidiu não trocar qualidade por menos CPU.
- [Aba Sobre e relatos](aba-sobre-e-relatos.md) — créditos e direitos; formulário de problema, seção Relatos e aviso por DM saíram em 10/12 (problema vai por issue no GitHub); publicar só com o ok do Taka.
- [Publicar por script](publicar-por-script.md) — scripts/publicar.py envia o commit, com backup; arquivo mexido no servidor vira conflito.
- [public.js em partes](public-js-partes-sob-demanda.md) — cinco abas em public-<aba>.js sob demanda; núcleo só chama parte depois de garantirParte.
- [Revisão de código de dezembro](revisao-de-codigo-2026-12.md) — acervo que não perde partida em leitura falha, animação em aba de fundo, publicação que não se dá por feita pela metade.

Notas sobre a infraestrutura do servidor ficam fora do repositório, com o
dono. O extrator de conta tem um decodificador que fica no servidor e não faz
parte do repositório público; as notas sobre ele também ficaram de fora.
