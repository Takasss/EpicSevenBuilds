# public.js em partes

> "Desde 16/11/2026 Jogador, Notas, Explorador, Artefatos e Tier Maker moram em static/public-<aba>.js, carregados quando a aba abre."

O `public.js` (400 KB) virou núcleo de 180 KB mais cinco partes (`public-jogador.js`, `-notas`, `-explorador`, `-artefatos`, `-tiermaker`), commit f05ee7e. Os endereços com `?v=` ficam no `<template id="partes-scripts">` da página.

- As partes são scripts clássicos no mesmo escopo global do núcleo ([scripts-do-painel-escopo-global](scripts-do-painel-escopo-global.md) vale entre elas).
- O núcleo só chama função de uma parte depois de `garantirParte(nome)` ou atrás de `parteCarregada(nome)`; em `trocarGuia` isso é `comParte`. `restaurarEndereco` espera a parte antes de `_restaurar`.
- Estado que o núcleo lê a qualquer hora (`jogNome`, `expHeroi`, `artAtual`, `notas`…) e utilidade usada por mais de uma parte (`pct`, `taxa`, `numero`, `CLASSE_PT`…) ficam no núcleo, no bloco "compartilhado com as partes sob demanda".
- Teste que chama função de uma aba direto precisa de `await garantirParte('<aba>')` antes.
- Aba nova grande: criar outra parte em vez de engordar o núcleo.

**Why:** todo visitante baixava as cinco abas para ver uma só.
**How to apply:** ao mexer numa dessas abas, editar o arquivo da parte e subir o `?v=` dela no template ([versao-de-asset-so-no-fim](versao-de-asset-so-no-fim.md)).
