# Guia Jogador no painel

> "A guia \"Jogador\" do painel acompanha o RTA de Samuhrado a partir da API oficial do jogo, com arquivo local de partidas"

O painel (`admin.py` + `admin_page.html` + `public_page.html`) tem uma guia
"Jogador" com as estatísticas de RTA de **um único jogador**, definido em
`EPIC7_JOGADOR` (padrão `Samuhrado` no `admin.py`, trocável pelo `.env`; `EPIC7_JOGADOR_NICKNO` e
`EPIC7_JOGADOR_WORLD` evitam baixar o índice de 16 MB da Smilegate).

**Why:** o Taka pediu para acompanhar só esse jogador. Em 27/08/2026 ele mandou
tirar o campo "Jogador" e o botão "Buscar" da barra do `public_page.html`
também: agora as duas páginas acompanham o jogador fixo de `EPIC7_JOGADOR` e
não existe mais busca por nome em lugar nenhum. Não reintroduzir.

**How to apply:** em 26/08/2026 a fonte deixou de ser o E7 Analyzer e passou a
ser a API oficial da Smilegate, via `e7_gg.py` — ver [fontes-dados-pvp-e7](fontes-dados-pvp-e7.md).
O `e7_player.py` continua no repositório só pela função `montar_catalogo`
(tradução de código → nome/ícone/elemento).

Pontos que não são óbvios pelo código:

- **O arquivo local é a fonte de verdade.** A API oficial só devolve as 100
  últimas partidas; `cache/partidas/{world}_{nick}/{season}.json` acumula tudo.
  Um agendador em `admin.py` sincroniza de 30 em 30 minutos
  (`EPIC7_SYNC_SEGUNDOS`) justamente para não perder partida.
- `ESQUEMA` em `e7_gg.py` sobe quando `_normalizar` ganha campo — isso faz a
  sincronização varrer as 10 páginas uma vez e regravar o arquivo no formato novo.
- As agregações do raio-x de herói e do "win rate contra" são calculadas **no
  navegador**, a partir de `match_history`, para respeitarem os filtros ativos
  sem ida ao servidor.
