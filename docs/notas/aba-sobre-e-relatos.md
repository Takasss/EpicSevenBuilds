# Aba Sobre e relatos

> "Aba Sobre (créditos, direitos da Smilegate). O formulário 'Encontrou um problema?', a seção Relatos do painel de ADM e o aviso por DM do bot existiram de 09/11 a 10/12/2026; desde então problema vai por issue no GitHub."

**10/12/2026, relatos removidos:** a pedido do Taka saíram o formulário "Encontrou um problema?" da aba Sobre, a seção **Relatos** do painel de ADM, as rotas `/api/relatos`, o aviso por DM do bot e a variável `EPIC7_RELATOS_DISCORD_ID` (junto foram `e7/e7_reports.py`, `e7/e7_avisos.py` e `tests/test_relatos.py`). Motivo: o código agora é aberto no GitHub, e quem achar problema abre uma issue lá. O arquivo antigo de relatos (`data/relatos.json`) ficou no servidor, sem uso; a linha dele no `.gitignore` continua para ele nunca entrar no git (tem contato de visitante). O que vem abaixo é o histórico de quando o recurso existia.

**10/12/2026, aba Sobre redesenhada** a pedido do Taka (achou a aba feia):
- capa com a arte oficial da catedral (`static/sobre/fundo.webp`, do site da Stove) e a logo do jogo. A barra do topo também passou a usar a logo oficial (`static/marca/logo-epic7.png`) seguida de "Builds", e o favicon é o ícone do `EpicSeven.exe` (`static/marca/icone-epic7.png`). Primeiro tentei um emblema próprio (cristal com o 7) e o Taka recusou: quer a marca do jogo. O "Builds" ao lado e o aviso legal deixam claro que o site não é oficial;
- bloco "Código aberto" em destaque, só com o botão "Abrir no GitHub" (o Taka tirou "Abrir uma issue" e "Como contribuir": quem usa o GitHub sabe chegar lá);
- "Agradecimentos": uma linha por fonte, com o ícone do site (guardado em `static/sobre/`) e uma frase curta do que o site usa dela. Isso **substitui** a decisão de 09/11 de não dizer o que vem de cada site. Se uma fonte deixar de ser usada ou entrar outra, atualize o cartão;
- aviso legal e contato num bloco só, compacto;
- versão no formato `v1.0.0`, lida do arquivo `VERSION` (veja `docs/ENTREGA.md`), com a data e o commit publicados ao lado.

**10/12/2026, revisão da PR do redesenho:**
- o bloco "Código aberto" dizia que "cada linha do site" estava no GitHub com licença MIT e que qualquer um podia copiar. Não é verdade: o decodificador do extrator fica fora do repositório e o `spine-player.js` tem licença própria. O texto agora diz "quase todo o código" (o README explica a exceção) e avisa que arte do jogo e material de terceiros seguem as regras de cada dono;
- a data da versão sai em DD/MM/AAAA em português e em "Dec 7, 2026" em inglês (`data-en` no `<time>`): DD/MM sozinho seria lido como mês/dia em inglês;
- o ícone do Fribbels era o logo padrão do Electron (o átomo azul), marca de outro projeto. Virou um monograma "F" feito aqui, com a fonte Russo One e as cores do site; é o único ícone de `static/sobre/` sob a licença MIT;
- a logo oficial (`static/marca/logo-epic7.png`) só existe em 165×59: em tela de alta densidade a capa a mostra um pouco borrada. Para ficar nítida precisa de um arquivo maior da Stove.

Em 09/11/2026 o Taka pediu a aba **Sobre** no site público (`#sobre`): projeto de fã, direitos da Smilegate/Super Creative, créditos só com nome e link dos sites (sem dizer o que vem de cada um) e o formulário "Encontrou um problema?".

- Relatos: `e7/e7_reports.py` (validação, limpeza de texto, tetos) + rotas `/api/relatos` no `admin.py`; arquivo `data/relatos.json` (no `.gitignore`, tem contato de visitante). No painel, seção **Relatos** com selo de novos; o texto entra só por `textContent`.
- Testes: `tests/test_relatos.py` (abuso) e dois casos em `tests/test_site_browser.cjs`.
- Aba nova precisa estar em `ABAS_DO_SITE` ([contador-de-visitantes](contador-de-visitantes.md)) e em `NOMES_ABAS` do painel.

**Why:** o Taka quer deixar claro que não quer infringir nada e pediu que o formulário não sirva para injeção nem abuso.
**How to apply:** publicado em 09/11 com o ok dele; mudança nova nessa aba também espera o "pode publicar". "Sem fins lucrativos" foi confirmado pelo dono em 09/12/2026 e pode ser usado; um jeito opcional de apoiar o projeto pode vir no futuro. O `admin.py` segue com mudanças não commitadas de outra sessão (ficaram fora do 9fddd13): `git apply --unidiff-zero` de hunk isolado cai na linha errada; montar o arquivo do índice a partir do HEAD.

**16/11/2026, aviso no Discord (1631f9b, no ar):** `e7/e7_avisos.py` manda mensagem direta pelo bot ao dono do aplicativo quando um relato novo é guardado (`EPIC7_RELATOS_DISCORD_ID` troca o destinatário). Trecho do relato em bloco de código, `allowed_mentions` vazio, sem o contato; rajada vira um aviso e um resumo cinco minutos depois. Se o ambiente tiver um `DISCORD_BOT_TOKEN` válido, teste que posta em `/api/relatos` tem que trocar `e7_avisos._despachar` por mock, senão manda mensagem de verdade. O título da aba passou a "Sobre o EpicSevenBuilds".
