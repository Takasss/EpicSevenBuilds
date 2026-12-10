# Linha do tempo: complementos oficiais

O histórico comunitário continua em `cache/codex/timeline.json`. Atualização
pontual: executar `_espelhar_timeline` em `e7.e7_codex` com uma sessão aiohttp;
a manutenção existente já o chama durante a atualização do compêndio.

`data/timeline_official.json` guarda complementos revisados na Stove. A leitura
mescla por tipo/início/fim, priorizando o elenco oficial sem duplicar a rotação.
Essas correções sobrevivem ao próximo espelhamento. Elas não constituem um
coletor automático de novos anúncios oficiais: precisam de revisão quando
houver nova programação. Datas são armazenadas em UTC e exibidas no fuso local.

Conferido em 02/11/2026 contra
https://page.onstove.com/epicseven/global/view/14606225:

- Mística: Moro e Shadow Rose, 29/10 após manutenção (encerrada às 09:00 UTC)
  até 19/11 às 02:59 UTC.
- Pacto: Bunny Girl Mafia Yufine e A Boss's Dignity, de 05/11 às 03:00 UTC
  até 26/11 às 02:59 UTC; ainda futura na data da revisão.
- Lojas de moedas do Pacto e Galáctica: elenco de cinco heróis por loja,
  iniciado em 01/11 às 03:00 UTC, na rotação mensal de novembro.

Os nomes PT e códigos dos dois heróis recentes foram conferidos no texto oficial
do jogo em português. O artefato `efk26` usa o nome PT Grandiosidade da Chefe.
Não reutilizar o código da Yufine original para a nova versão.

Conferido em 10/12/2026 contra
https://page.onstove.com/epicseven/global/view/14670002:

- Mística: Psyche (nova) com Moon Bunny Dominiel, de 10/12 às 08:00 UTC até
  07/01 às 02:59 UTC.
- Pacto: Nil e o artefato Dreamless Sleep (novos), de 17/12 às 03:00 UTC até
  07/01 às 02:59 UTC.
- Nenhuma fonte de fora (e7codex, CeciliaBot, Fribbels, Epic7DB) tinha os três
  em 10/12. Os códigos, as fichas e as imagens saíram da instalação do jogo
  atualizada nesse dia: Psyche é `c2188` (elemento novo, Éter, `aether`), Nil é
  `c1189` e Dreamless Sleep (Sono Sem Sonhos) é `efh31`. As fichas em
  `herois`/`artefatos` levam o texto oficial em português do cliente; o texto
  em inglês fica vazio até o espelho trazer o dele.
- As imagens ficam em `static/jogo/` (rosto, arte, retrato largo, habilidades
  e ícone do artefato, com o mesmo nome do cache) e a carta do artefato em
  `static/artefatos/`. O cache do servidor passa na frente delas assim que o
  espelho baixar as próprias (`e7_image.imagem_do_jogo_url`).
- Quando e7codex e CeciliaBot trouxerem os três, as fichas daqui podem sair: o
  catálogo deles passa na frente.

Validação: testes de mesclagem, fronteira atual/futura, preservação da fonte e
rotas/tradução; inspeção no navegador da seção atual e da linha cronológica.
