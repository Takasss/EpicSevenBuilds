# Aba Sobre e relatos

> "Aba Sobre (créditos, direitos da Smilegate) e formulário 'Encontrou um problema?' que cai na seção Relatos do painel de ADM; feito em 09/11/2026, publicado e commitado no mesmo dia (9fddd13)."

Em 09/11/2026 o Taka pediu a aba **Sobre** no site público (`#sobre`): projeto de fã, direitos da Smilegate/Super Creative, créditos só com nome e link dos sites (sem dizer o que vem de cada um) e o formulário "Encontrou um problema?".

- Relatos: `e7/e7_reports.py` (validação, limpeza de texto, tetos) + rotas `/api/relatos` no `admin.py`; arquivo `data/relatos.json` (no `.gitignore`, tem contato de visitante). No painel, seção **Relatos** com selo de novos; o texto entra só por `textContent`.
- Testes: `tests/test_relatos.py` (abuso) e dois casos em `tests/test_site_browser.cjs`.
- Aba nova precisa estar em `ABAS_DO_SITE` ([contador-de-visitantes](contador-de-visitantes.md)) e em `NOMES_ABAS` do painel.

**Why:** o Taka quer deixar claro que não quer infringir nada e pediu que o formulário não sirva para injeção nem abuso.
**How to apply:** publicado em 09/11 com o ok dele; mudança nova nessa aba também espera o "pode publicar". "Sem fins lucrativos" foi confirmado pelo dono em 09/12/2026 e pode ser usado; um jeito opcional de apoiar o projeto pode vir no futuro. O `admin.py` segue com mudanças não commitadas de outra sessão (ficaram fora do 9fddd13): `git apply --unidiff-zero` de hunk isolado cai na linha errada; montar o arquivo do índice a partir do HEAD.

**16/11/2026, aviso no Discord (1631f9b, no ar):** `e7/e7_avisos.py` manda mensagem direta pelo bot ao dono do aplicativo quando um relato novo é guardado (`EPIC7_RELATOS_DISCORD_ID` troca o destinatário). Trecho do relato em bloco de código, `allowed_mentions` vazio, sem o contato; rajada vira um aviso e um resumo cinco minutos depois. Se o ambiente tiver um `DISCORD_BOT_TOKEN` válido, teste que posta em `/api/relatos` tem que trocar `e7_avisos._despachar` por mock, senão manda mensagem de verdade. O título da aba passou a "Sobre o EpicSevenBuilds".
