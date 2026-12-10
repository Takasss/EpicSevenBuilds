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
- As fichas dos três entraram à mão em 10/12: Psyche é `c2188` (elemento
  novo, Éter, `aether`), Nil é `c1189` e Dreamless Sleep (Sono Sem Sonhos) é
  `efh31`. As fichas da Psyche, do Nil, da Cecília Coelhinha Maid e do Sono
  Sem Sonhos só têm o texto em português: o inglês (texto e nome da
  habilidade) fica vazio de propósito até o espelho trazer o dele. Não
  inventar tradução nem trocar o `nome`.
- As imagens ficam em `static/jogo/` (rosto, arte, retrato largo, habilidades
  e ícone do artefato, com o mesmo nome do cache) e a carta do artefato em
  `static/artefatos/`. **Desde 10/12/2026 as duas pastas moram só no
  servidor** (estão no `.gitignore`, a pedido do Taka, como a arte dos outros
  heróis, que fica no cache de lá). O `publicar.py` mostra esses arquivos como
  `só fora` e não os apaga. O cache do servidor passa na frente delas assim que o
  espelho baixar as próprias (`e7_image.imagem_do_jogo_url`).
- A animação dos dois fica em `static/jogo/spine/<código>_jogo/`, também só
  no servidor. O `/assets/spine` cai nessa pasta quando o espelho não tem o
  arquivo, e o `download_animations` põe esses rigs no manifesto na frente dos
  do e7codex, porque o rig local tem o personagem inteiro e o e7codex pode
  publicar só uma camada do retrato (na Psyche, o `_1` são só as asas). Só
  apagar a pasta (no servidor) quando o rig do e7codex mostrar o herói
  inteiro. Como a pasta não está no git, o manifesto versionado
  não aponta para esses rigs; quem os põe no do servidor é a rotina ou
  `download_animations --so-jogo`.
- `c5019` e `c7072` são heróis revelados no E7WC 2026 e na prévia de
  dezembro, ainda sem nota de atualização da Stove: **Azure Blood Dancer
  Ravi** (`c5019`, troca o fogo pelo gelo) e **Scythe of Illusion Sigret**
  (`c7072`; uma matéria do E7WC a chama de "Nightmare Sickle"). Ficha manual
  com `anunciado: true`, só com rosto e animação: selo "Anunciado" em
  Personagens e aviso no dossiê. Sem nome oficial em português ainda; quando
  sair, trocar `nome_pt`. O campo `nao_anunciado: true` (selo "Não
  anunciado", nome provisório) continua valendo para herói ainda sem anúncio
  nenhum.
- Efeitos nas habilidades da ficha manual (desde 10/12/2026, versão 1.2.4):
  as listas `buff`, `debuff` e `efeitos` citam o efeito só pelo nome em
  inglês, exatamente como o compêndio o chama; `e7_codex.completar_efeitos`
  põe id, descrição e arte, e é isso que dá ícone e cartão ao termo do texto e
  descrição ao selo. Efeito próprio do herói que o compêndio não tem leva
  `"proprio": true` e o nome em pt em `translations/effects_pt.json`; a
  descrição dele (e de todo estado próprio que o compêndio não descreve, de
  qualquer herói: promoção da Revna, Projéteis de Cântico, Transcendente da
  Psyche, ganho de Alma...) vai em `data/efeitos_proprios.json`, resumida do
  próprio texto da habilidade, sem número que o jogo não mostra. Assim todo
  buff/debuff do texto abre o cartão; sem arte, o termo ganha um sublinhado
  pontilhado no lugar do ícone. O texto em português segue o
  jeito da Stove nos heróis antigos: `++buff++` e `--debuff--` sempre;
  `**negrito**` quase só em Penetra, ferida e turno extra, além do que o texto
  da Stove já destacava (na Yufine Coelhinha Máfia, determinação e reduz o
  dano). A Stove quase nunca destaca "todos os inimigos", Prontidão ou Vida
  máxima, e o valor fica sem negrito. O teste
  `tests/test_efeitos_ficha_manual.py` acusa nome que não existe no
  compêndio e buff/debuff, de qualquer herói, que não abre o cartão. Nos artefatos da ficha manual a
  descrição dos selos vem do compêndio pelo `_id`.
- O nome em pt de herói e artefato com ficha manual sai da própria ficha
  (`e7_codex.nomes_pt`), por baixo do nome oficial da Stove. Antes o Sono Sem
  Sonhos e o Serviço Oculto apareciam sem nome em português.
- Quando e7codex e CeciliaBot trouxerem os três, as fichas daqui podem sair: o
  catálogo deles passa na frente.

Validação: testes de mesclagem, fronteira atual/futura, preservação da fonte e
rotas/tradução; inspeção no navegador da seção atual e da linha cronológica.
