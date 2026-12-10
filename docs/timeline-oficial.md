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
  `static/artefatos/`. **Desde 10/12/2026 as duas pastas moram só no
  servidor** (estão no `.gitignore`, a pedido do Taka, como a arte dos outros
  heróis, que fica no cache de lá): a arte nova é extraída no PC,
  enviada direto para a pasta do servidor e apagada do PC. O `publicar.py`
  mostra esses arquivos como `só fora` e não os apaga. O cache do servidor passa na frente delas assim que o
  espelho baixar as próprias (`e7_image.imagem_do_jogo_url`).
- A animação da ficha também saiu do jogo. Os dois chegam partidos em camadas
  de retrato (`c2188` cenário, `_1` asas, `_2` corpo, `_3` brilhos; `c1189`
  dragão e cenário, `_1` corpo, `_2` efeitos), coisa que nenhum herói tinha
  antes. As camadas foram juntadas num rig só, sem a de cenário (como o site já
  faz com a Ruiza), e ficam versionadas em `static/jogo/spine/<código>_jogo/`.
  O `/assets/spine` cai nessa pasta quando o espelho não tem o arquivo, e o
  `download_animations` põe esses rigs no manifesto na frente dos do e7codex,
  que publica uma camada só. Quando o e7codex tiver o personagem inteiro, apagar
  a pasta (no servidor). Como a pasta não está no git, o manifesto versionado
  não aponta para esses rigs; quem os põe no do servidor é a rotina ou
  `download_animations --so-jogo`.
- O mesmo cliente trouxe só rosto e animação de `c5019` e `c7072`. São heróis,
  não visuais: visual de herói vem com sufixo no código do próprio herói
  (`c1019_s01`), e `c5xxx`/`c7xxx` são versões jogáveis (Swift Flagbearer
  Sigret `c5072`, Bunny Girl Mafia Yufine `c7016`). Não estavam no cliente de
  24/11. Nenhuma nota de atualização da Stove fala deles, mas foram revelados
  no E7WC 2026 e na prévia de dezembro: **Azure Blood Dancer Ravi** (`c5019`,
  troca o fogo pelo gelo) e **Scythe of Illusion Sigret** (`c7072`; uma
  matéria do E7WC a chama de "Nightmare Sickle"). Ficha manual com
  `anunciado: true`: selo "Anunciado" em Personagens e aviso no dossiê. Sem
  nome oficial em português ainda; quando sair, trocar `nome_pt`. O campo
  `nao_anunciado: true` (selo "Não anunciado", nome provisório) continua
  valendo para herói que aparecer no cliente antes de qualquer anúncio.
- O nome em pt de herói e artefato com ficha manual sai da própria ficha
  (`e7_codex.nomes_pt`), por baixo do nome oficial da Stove. Antes o Sono Sem
  Sonhos e o Serviço Oculto apareciam sem nome em português.
- Quando e7codex e CeciliaBot trouxerem os três, as fichas daqui podem sair: o
  catálogo deles passa na frente.

Validação: testes de mesclagem, fronteira atual/futura, preservação da fonte e
rotas/tradução; inspeção no navegador da seção atual e da linha cronológica.
