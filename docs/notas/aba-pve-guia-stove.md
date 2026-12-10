# Aba PvE e guia da Stove

> "Aba PvE (Caçadas, Abismo, Expedição, Fenda) puxa a API pub-meta do guia da Stove; armadilhas da fonte e por que só o topo do ranking ganha times."

A aba PvE (e7/e7_pve.py, scripts/collect_pve.py, static/pve.js) foi feita por outra IA e revisada em 01/11/2026. Fonte: `api.onstove.com/pub-meta/v1.0/epic7/guide/{hunt,abyss,expedition,crack}`, a mesma que o guia epic7.onstove.com chama.

Armadilhas da fonte, conferidas na API:
- `hero-ranking/all` devolve o ranking inteiro numa resposta (total_count vem 0); times não têm `/all` (404) e vêm 20 por página, sem parâmetro de tamanho.
- `world_steam` não é servidor válido (Abismo 92002, Expedição 92500); Caçadas devolvem lista vazia para qualquer código inventado, então vazio não prova nada.
- Expedição não tem `last-update-time` (404): usa o ciclo das Caçadas. Chefes: Brutal Pherus, Blooming Snag Lich, Hopeless Symaqus, Destructive Gigantes, Pain Pursuer Moroi. O guia não tem PT (/pt redireciona para /en), então não inventar tradução.
- Fenda estava sem dados em todos os servidores em 01/11/2026 (o próprio guia mostra vazio).

Visual: em 02/11/2026 o Taka escolheu manter o estilo roxo do painel que a outra IA fez, no lugar do azul-marinho do guia oficial que eu tinha montado. Não voltar ao visual do guia sem ele pedir. A outra IA também criou o modo Abismo Desafio (`abismo-desafio`, 20 andares, endpoints `abyss-challenge/*`) e o `periodo=latest`; o front novo exige o backend novo rodando (servidor velho responde 400 e a aba mostra "Não foi possível carregar").

Desempenho (02/11/2026, no ar): listas em blocos de `PAGE = 20` no `pve.js` (heróis e times só criam o bloco visível; a pior tela tinha 708 times e 28 mil elementos). `prune_teams` + `compact()` na coleta mantêm só `TEAM_PUBLICATIONS_KEPT = 2` publicações de times por modalidade (rankings de heróis ficam todos). O fim do `pve.js` desenha a aba se o `public.js` chamou `Pve.mostrar` antes de o arquivo carregar (link direto com cache frio deixava o painel vazio). Explicação completa em `docs/pve-oficial.md`, seção "Desempenho e tamanho do banco"; o Taka quer que outra IA revise.

**Why:** times de todos os heróis davam 176 mil consultas por publicação contra ~2.400/dia de orçamento; o banco tinha chegado a 126 MB.
**How to apply:** manter `TEAM_TOP` e a limpeza de ciclo velho (`purge_stale`) ao mexer na coleta; não guardar o payload cru (só os campos de `ROW_FIELDS`). Na data desta nota, ainda não estava publicado no servidor.
