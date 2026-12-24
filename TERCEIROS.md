# Material de terceiros

A licença MIT do arquivo [LICENSE](LICENSE) vale **só para o código** do
EpicSevenBuilds. Os itens abaixo **não** são cobertos por ela e seguem as
regras de cada dono:

- material do jogo Epic Seven (Smilegate e Super Creative);
- dados e ícones da conta do Samuh, publicados com autorização dele;
- ícones dos sites agradecidos na aba Sobre e a foto do canal do Samuh, em
  `static/sobre/` (menos o `fribbels.webp`, que é do projeto);
- logo da Bebam Água Cup, publicado com autorização;
- Spine Runtimes, com licença própria da Esoteric Software;
- fontes de `fonts/`, sob a SIL Open Font License 1.1.

Esta página diz, para cada um, de quem é, sob que regras e onde conferir. Ela
também lista as fontes de dados que o site consulta enquanto roda.

É dono de algum desses materiais e quer que ele saia daqui? Abra uma issue.

## Resumo

| O quê | Onde | De quem | Licença |
| :--- | :--- | :--- | :--- |
| Spine Runtimes 3.8 (spine-player) | `static/spine-player.js`, `static/spine-player.css` | Esoteric Software LLC | Spine Runtimes License Agreement |
| Fonte Chakra Petch | `fonts/chakrapetch-*.woff2` | The Chakra Petch Project Authors | SIL Open Font License 1.1 |
| Fonte Russo One | `fonts/russoone-*.woff2` | Jovanny Lemonad | SIL Open Font License 1.1 |
| Material de Epic Seven | ícones, artes, textos e dados do jogo (lista abaixo) | Smilegate e Super Creative | todos os direitos são dos donos |
| Dados e ícones da conta do Samuh | `static/samuh-builds.json`, `static/samuh-pecas/` | Samuh | publicados com autorização dele, fora da MIT |
| Logo da Bebam Água Cup | `static/bba-cup.webp` | organização da Bebam Água Cup | publicado com autorização, fora da MIT |
| Ícones dos sites agradecidos | `static/sobre/ceciliabot.webp`, `e7codex.webp`, `epic7db.webp`, `e7analyzer.webp`, `samuh.webp` | cada site; arte de personagens da Smilegate em três deles; a foto é do Samuh | todos os direitos são dos donos, fora da MIT |

## Spine Runtimes 3.8

- **Arquivos:** `static/spine-player.js` e `static/spine-player.css`, o
  player do [spine-ts 3.8](https://github.com/EsotericSoftware/spine-runtimes/tree/3.8/spine-ts).
  Ficam no repositório porque o CSP da página só aceita scripts do próprio site.
- **Dono:** Esoteric Software LLC. Copyright (c) 2013-2020, Esoteric Software LLC.
- **Licença:** [Spine Runtimes License Agreement](https://github.com/EsotericSoftware/spine-runtimes/blob/3.8/LICENSE)
  (veja também <http://esotericsoftware.com/spine-runtimes-license>). Não é
  MIT nem licença de código aberto. O aviso integral está no topo dos dois
  arquivos, igual ao que acompanha os fontes do spine-ts 3.8.
- **Atenção:** a licença permite integrar o runtime num produto desde que cada
  usuário do produto tenha a própria licença do Spine Editor e que toda
  redistribuição leve a licença e o aviso de copyright. Quem reaproveitar
  esses arquivos precisa cumprir essas condições por conta própria.
- **Mudanças:** o `spine-player.css` é igual ao original. O `spine-player.js`
  tem alguns ajustes do projeto, marcados com comentários "E7" e "Samuh".

## Fontes tipográficas

As duas famílias estão sob a [SIL Open Font License, versão 1.1](https://openfontlicense.org).
Os arquivos `.woff2` são os subsets latin e latin-ext servidos pelo Google
Fonts, sem alteração. Os textos de licença são cópias dos `OFL.txt` do
repositório [google/fonts](https://github.com/google/fonts).

- **Chakra Petch** (pesos 400, 500, 600 e 700):
  `Copyright 2018 The Chakra Petch Project Authors (https://github.com/m4rc1e/Chakra-Petch.git)`.
  Licença em [fonts/OFL-ChakraPetch.txt](fonts/OFL-ChakraPetch.txt).
- **Russo One** (peso 400):
  `Copyright (c) 2011-2012, Jovanny Lemonad (jovanny.ru), with Reserved Font Name "Russo"`.
  Licença em [fonts/OFL-RussoOne.txt](fonts/OFL-RussoOne.txt).

Resumo em português: [fonts/LICENCA.txt](fonts/LICENCA.txt).

## Epic Seven (Smilegate)

Epic Seven e todos os seus nomes, personagens, imagens, animações, textos,
dados e demais materiais pertencem à Smilegate e à Super Creative. O
EpicSevenBuilds é um projeto de fã, sem fins lucrativos e não oficial: não
tem ligação com a Smilegate nem com a Super Creative, nem é patrocinado ou
aprovado por elas.

Material do jogo que está neste repositório:

- **Imagens:** ícones de elemento (`static/element-*.png`), ícones de peças de
  equipamento (`static/samuh-pecas/`) e os ícones que aparecem em
  `data/ficha_reforja.png`. A arte de herói e de artefato (rosto, retrato,
  animação, habilidades, carta) não está no repositório: fica no servidor. Isso
  inclui a de heróis recém-anunciados (`static/jogo/` e `static/artefatos/`),
  fora do repositório desde 10/12/2026.
- **Marca e arte oficiais:** a logo do jogo e o ícone do aplicativo
  (`static/marca/`, também no `static/favicon.ico`), o ícone do Epic7 GG e a
  arte de fundo do site oficial (`static/sobre/stove.webp`,
  `static/sobre/epic7gg.webp`, `static/sobre/fundo.webp`).
- **Textos:** textos do jogo em inglês (usados como chave das traduções) e
  nomes e textos oficiais em português, em `translations/`.
- **Dados:** nomes, tabelas e números do jogo em `data/` (por exemplo
  `data/stove_*.json` e `data/timeline_official.json`) e em
  `app_desktop/hero_experience.json`.

As demais artes, animações e dados que o site mostra são baixados enquanto
ele roda, das fontes listadas mais abaixo, e ficam em `cache/`, fora do git.
Nada disso entra na licença MIT.

## Dados e ícones da conta do Samuh

- `static/samuh-builds.json`: builds, equipamentos e progressão dos
  personagens da conta do Samuh, criador de conteúdo de Epic Seven. É o que a
  aba Samuh do site mostra.
- `static/samuh-pecas/`: ícones das peças de equipamento dessa conta. A arte
  em si é do jogo (Smilegate).

Esses dados estão aqui **com autorização do Samuh** e **fora da licença MIT**:
o repositório não dá permissão para reaproveitá-los em outro lugar. Ele pode
pedir a retirada quando quiser.

## Ícones dos sites nos agradecimentos

`static/sobre/` também guarda, em 96 px, o ícone de cada site agradecido na
aba Sobre. Cada um está aqui só para identificar o site no crédito e fica fora
da licença MIT:

- `ceciliabot.webp`, `e7codex.webp` e `epic7db.webp`: ícones do CeciliaBot, do
  E7 Codex e do Epic7DB. Os três usam arte de personagens de Epic Seven, que é
  da Smilegate e da Super Creative.
- `e7analyzer.webp`: ícone do E7 Analyzer, de quem o mantém.
- `samuh.webp`: foto do canal do Samuh no YouTube, dele.

O `fribbels.webp` não é material de terceiro: é um monograma feito pelo
próprio projeto, sob a licença MIT.

## Logo da Bebam Água Cup

`static/bba-cup.webp` é o logo da [Bebam Água Cup](https://bba.samuhgamer.com.br/),
torneio da comunidade do Samuh. Está aqui com autorização e fora da licença
MIT; a marca é da organização do torneio.

## Fontes de dados e créditos

O site consulta estes projetos e serviços enquanto roda. O conteúdo baixado
fica em `cache/`, fora do git. Os créditos também aparecem na aba Sobre do
site. "Sem licença declarada" quer dizer que o repositório ou o site não
publica uma licença (conferido em dezembro de 2026): o projeto usa esse
material como fonte de dados ou de referência, sempre com crédito.

| Projeto | Para que serve aqui | Licença |
| :--- | :--- | :--- |
| [CeciliaBot](https://ceciliabot.github.io) (API e repositórios [CeciliaBot/E7Assets-Temp](https://github.com/CeciliaBot/E7Assets-Temp) e [CeciliaBot/CeciliaBot.github.io](https://github.com/CeciliaBot/CeciliaBot.github.io)) | heróis, artefatos, textos em inglês de habilidades e histórias, artes e linha do tempo de banners do compêndio | sem licença declarada |
| [Fribbels Epic 7 Optimizer](https://github.com/fribbels/Fribbels-Epic-7-Optimizer) | referência para conferir as fórmulas e as tabelas do jogo usadas pelo otimizador (bônus de conjunto, cálculo de atributos, faixas de valor das gemas); multiplicadores das habilidades; catálogos de heróis e artefatos (`herodata.json` e `artifactdata.json`, publicados pelo otimizador); e artes de herói usadas nos cards do bot e no site (banners `{código}_su.png` da pasta `data/cachedimages` do repositório, veja `HERO_BANNER_TEMPLATE` em `e7/e7_api.py`) | sem licença declarada (o repositório não tem arquivo de licença nem o campo `license` no `package.json`) |
| [e7calc](https://e7calc.xyz) ([tyopoyt/epic7-damage-calc](https://github.com/tyopoyt/epic7-damage-calc)) | referência para conferir a fórmula do dano por habilidade; nenhum código ou dado copiado | sem licença declarada |
| [Fribbels Hero Library](https://fribbels.github.io/e7/hero-library.html) ([fribbels/fribbels.github.io](https://github.com/fribbels/fribbels.github.io)) | builds médias por herói e ícones de classe, atributo e conjunto | sem licença declarada |
| [E7 Codex](https://e7codex.com) | animações dos personagens, mídias da aba Builds e artes publicadas antes dos catálogos | site sem licença declarada; ele mesmo diz que o conteúdo do jogo é da Smilegate e da Super Creative |
| [Epic7DB](https://epic7db.com) | artes de carta de artefato, como reserva | site com aviso de copyright próprio e sem licença de uso publicada |
| [E7 Analyzer](https://e7-analyzer-slendymang.vercel.app) | ícones de reserva de herói, artefato e conjunto | site com [Termos de Uso](https://e7-analyzer-slendymang.vercel.app/terms/) próprios e sem licença publicada para os ícones |
| Epic Seven oficial ([Epic7 GG](https://epic7.onstove.com/en/gg), [STOVE](https://page.onstove.com/epicseven/global)) | partidas e ranking de RTA, PvE, notas de atualização, avisos e catálogos oficiais | material da Smilegate |

Outros serviços usados enquanto o site roda: Discord (bot), Twitch e
decapi.me (status da live) e um tradutor para as notas de atualização (Google
por padrão; DeepL ou Anthropic, se configurados).

## Dependências

As bibliotecas Python listadas em `requirements.txt` e o Playwright (usado só
nos testes de navegador) têm licenças próprias. Elas não estão copiadas neste
repositório.
