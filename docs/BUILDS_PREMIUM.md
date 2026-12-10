# Ficha de Builds

A ficha mantém as médias, filtros combinados de conjunto/artefato, status base,
imprints, habilidades, equipamento exclusivo e despertar já disponíveis.
As listas mostram quatro opções inicialmente; “Mais opções” revela as demais.

As novas mídias vêm do índice público do [E7 Codex](https://e7codex.com/data/units.json).
O vínculo entre personagem e artefato usa esse índice e o compêndio local. Esse
vínculo é apresentado separadamente da frequência de uso dos artefatos nas builds.

## Arquivos

- `static/builds.js`: galeria, visualizador acessível e carregamento das artes.
- `static/builds.css`: aparência e adaptação para telas pequenas, isoladas da aba Samuh.
- `static/builds-media.json`: índice pequeno por código de personagem.
- `cache/assets/builds_pose_*.webp`: poses otimizadas para servir localmente.
- `cache/assets/builds_frame_*.webp`: capa de cada animação, um quadro do meio dela.
- `cache/assets/builds_video_*.webm`: ilustrações em vídeo, servidas localmente.
- `scripts/update_builds_media.py`: gera o índice e prepara as poses locais.

O índice atual contém 384 poses, 354 capas de animação, 307 personagens com
animações de habilidade,
14 com ilustração especial e 140 com artefato associado. Recursos ausentes não
geram botões vazios. Cada arquivo de habilidade é vinculado ao número da skill
no nome do arquivo, inclusive em personagens com rig `_1`.

Trinta e dois personagens têm a mesma habilidade partida em dois ou três
arquivos (`_3_1`, `_3_2`). A galeria numera essas partes — “Habilidade 3 ·
Parte 1/3” — porque sem isso o Krau exibia três cartões com o mesmo rótulo.

## Aparência da galeria

Habilidades e ilustrações mantêm títulos separados, mas ficam lado a lado, numa
linha só, divididos por um filete vertical. Isso é possível porque nenhum herói
passa de três mídias: 264 dos 384 têm uma, 39 têm duas e 4 têm três. Cabendo
numa linha, a galeria fica exatamente da altura da carta do artefato ao lado —
as duas seções esticam juntas (`align-items: stretch`), e a carta, que é a mais
baixa, centraliza o conteúdo nos poucos pixels que ganha.

O cartão parte de 180 px e encolhe, em vez de quebrar linha: tanto a fila de
grupos quanto a grade dentro de cada grupo são `nowrap` no desktop. Sem isso, o
grupo espremido quebrava por dentro e a galeria dobrava de altura. A largura não
é elástica para cima — um herói de uma mídia só teria um cartão de 660 px e uma
faixa de 400 px de altura.

Abaixo de 1050 px a coluna fica estreita demais: ali os cartões voltam a quebrar
em vez de encolher até virar selo, a galeria fica mais alta que a carta e o
alinhamento volta ao topo — esticar a carta para acompanhar uma caixa do dobro
da altura deixa o conteúdo boiando no meio dela. No celular os grupos empilham e
o filete vira separador horizontal.

Cada cartão mantém a proporção 16:9, com a capa da própria cena sem cortar o
quadro: um quadro parado de 480 px, guardado em disco, com o ícone da
habilidade no canto. Sem capa — mídia nova ainda não preparada — o cartão cai
na pose do personagem, desfocada e escurecida como atmosfera, e o ícone sobe
para o centro.

A capa **nunca** é o arquivo animado: a mídia completa só desce no clique.
Além dos WebP animados, cinco ilustrações usam WebM com `?v=timestamp` na fonte;
o índice preserva essa versão e identifica o formato. Esses cinco vídeos somam
cerca de 77 MB no disco, sem transferência na abertura da ficha. O visualizador
usa controles de vídeo, respeita a preferência por movimento reduzido e libera
a reprodução ao fechar, mudar de personagem/aba ou ocultar a página.

O quadro não é o primeiro da animação: quase toda cena de habilidade abre em
preto ou num clarão branco. O script pontua cinco instantes entre 30% e 70% da
cena pelo desvio padrão do brilho e fica com o mais cheio de detalhe.

As barras de uso dos conjuntos e artefatos, o brilho do artefato associado e a
borda dos cartões em foco seguem `--heroi-cor`, a cor do elemento do personagem
definida na abertura da ficha.


## Personagem animado

A ficha mostra o mesmo personagem animado da aba de Builds do Samuh. O palco em
si mora em `static/spine-stage.js`, dividido pelas duas abas: o runtime da
Spine, o espelho de rigs, o cache de enquadramento e a varredura do idle são os
mesmos, e só quem chama muda — cada aba passa o código do herói e o prefixo das
próprias classes.

O cartão e o visualizador podem coexistir, com o cartão pausado enquanto o
visualizador está aberto. Há um limite de três contextos WebGL. Desmontar um
palco, inclusive por falha de carregamento, não destrói os demais.

A área do personagem fica reservada desde o início. Quem possui rig mostra o
indicador de carregamento até o enquadramento ficar pronto, sem trocar um
retrato pela animação nem expandir o desenho. A pose estática serve aos heróis
sem rig ou como reserva em caso de falha. O botão de ampliar abre o mesmo idle.

Custo: cada rig são de 1 a 3 MB (JSON comprimido, atlas e textura), contra os
~60 KB da pose numa tela comum. Só desce quando alguém abre o personagem.

## Trajes

Sessenta e três heróis têm traje alternativo, e 66 trajes ao todo. Eles não são
peles dentro do rig: dos 453 rigs do espelho, **nenhum** carrega dois trajes — o
campo `peles` só tem expressão de rosto (`normal`, `angry`, `sad`, `smile`…),
e a `default` é sempre a maior, com mediana de 88 slots contra 1 das expressões.

O traje vem como unidade separada no codex, com id `<código>_sNN`, atlas e
textura próprios e até caixa de exportação diferente (`c1002` tem 58 slots,
`c1002_s01` tem 76). Trocar de traje é montar outro palco, não chamar um
`setSkin` no runtime — e é por isso que o enquadramento é medido por rig.

Os 66 rigs já estavam espelhados (91 MB dos 0,49 GB) e no manifesto, mas
inalcançáveis: o `por_heroi` mapeia só `<código>` e `<código>_1`. O
`escolher_skins` do `scripts/download_animations.py` monta agora um segundo mapa,
`skins`, a partir de `base_id` e `variant` do índice. Só entra rig completo em
disco.

Dois remendos manuais que o catálogo exige: a Mercedes é `c1005` no codex e
`c0002` aqui (lá o `c0002` é a "Powered up Mercedes"), e em seis entradas o
codex deixou o título da skin igual ao nome do herói — essas saem numeradas
("Traje 2"), porque inventar nome seria pior.

## Proporção da pose

A caixa da arte na ficha mede cerca de 500x540 e usa `object-fit: contain`. Pose
mais deitada que essa proporção encaixa pela LARGURA e deixa altura vazia: o
personagem aparece menor que o do herói ao lado. O Kayron, medido no navegador,
pintava 500x397 — 74% da altura, contra 100% do Cidd. Eram 42 poses assim, e o
enquadramento deitado vem do próprio codex (espada, martelo e rastro de efeito
esticados na horizontal), não do nosso preparo.

O preparo aperta toda pose em 0,80 antes de reduzir. A janela do corte sai da
soma do alfa por coluna, e não do centro: centralizar às cegas corta o corpo de
quem está de lado. Nas poses afetadas a janela guarda de 89% a 100% do desenho —
o que fica de fora é rastro e ponta de arma.

Uma exceção conhecida: `c2101 Urban Shadow Choux` chega da fonte em 322x735. Não
fica menor na tela (encaixa pela altura), mas não rende versão de densidade
dupla; o `srcset` simplesmente não entra para ela.

## Dois tamanhos por arte

Cada arte local tem uma irmã pequena, com `_1x` no nome: a pose sai em 1400x1700
e 700x850, a capa de animação em 960 e 480. O índice registra as duas e a página
monta `srcset`, então tela comum baixa a metade — menos do que baixava antes
desta mudança — e tela de densidade dupla ganha o dobro de resolução.

As reduzidas saem da cópia local já baixada, não de um segundo download. Rodar
só elas: `python scripts/update_builds_media.py <indice> --reduzidas`.

A carta do artefato é a exceção: 378x598 é o tamanho máximo que existe na fonte
(o `art_lobby` do catálogo é uma tirinha de 260x92). No visualizador ela usa
`object-fit: scale-down` para parar no tamanho nativo em vez de esticar e borrar.

## O que uma ficha carrega

Medido com o painel livre, navegador limpo, 1500x1000:

| momento | requisições | transferido |
|---|---|---|
| primeira visita (página inicial) | 28 | 380 KB |
| aba de Builds (catálogo de 388) | 161 | 985 KB |
| abrir um personagem | 51 | 1,7 MB |

Na página inicial o maior item é o `public.js` com 89 KB comprimidos (329 KB
crus), e a primeira pintura sai em 352 ms. O catálogo são 160 faixas de ~6 KB,
todas com `loading="lazy"` e 30 dias de cache.

Na ficha, 875 KB dos 1,7 MB são o rig da animação (textura, JSON e atlas) — é o
preço do personagem animado, e só desce quando alguém abre o personagem. Os
dados aparecem em 20 ms e o personagem anima em 452 ms.

O `srcset` faz diferença visível aí: a pose desce em 155 KB em vez de 298, e a
capa da animação em 24 KB em vez de 79.

O ícone de artefato era o desperdício restante. O espelho guarda o PNG como a
Smilegate publica — até 717x717 e 459 KB — para uma imagem que a ficha desenha
com 48 px. A versão WebP de 256 px fica ao lado, o `icone_artefato_local` a
prefere e o PNG continua como reserva. Gerar de novo:
`python scripts/warm_cache.py` chama `gerar_icones_leves()`, que não baixa nada.

## Desempenho e atualização

As capas usam WebP de 480/960 px no maior lado, selecionados por `srcset`.
As poses usam as duas resoluções descritas acima. O idle é carregado ao abrir
o personagem; animações de habilidade e ilustrações completas, apenas no clique.
Fechar o visualizador, trocar de personagem/aba ou ocultar a página remove a
mídia animada do DOM e interrompe a reprodução.

Para atualizar o catálogo e preparar novas artes, na pasta do projeto:

```powershell
curl.exe --fail --location --user-agent 'Mozilla/5.0' https://e7codex.com/data/units.json --output scratch/e7codex-units.json
python scripts/update_builds_media.py scratch/e7codex-units.json --artes --miniaturas
```

Para gerar capas de WebM/MP4, use FFmpeg instalado no PATH ou informe seu caminho
com `--ffmpeg C:/caminho/ffmpeg.exe`. Não é necessário FFmpeg para servir os
arquivos já preparados. O `--miniaturas` baixa cada animação uma vez para tirar
a capa e também mantém os vídeos de ilustração em disco. Arquivo já preparado
é pulado, de modo que rodar de novo só pega as animações novas.

Sem `--refazer`, o preparo pula tudo que já está em disco — é o que torna a
execução repetida barata, e também o que impede uma mudança de resolução, de
qualidade ou de proporção de alcançar os arquivos antigos.

O comando exige Pillow, já utilizado pelo projeto. Poses existentes são
reutilizadas; o índice é gravado depois da preparação. O navegador revalida o
índice a cada nova visita e o mantém em memória durante a navegação. Ambos os
manifestos, de mídia e de rigs, usam `cache: no-cache`; o servidor também envia
`max-age=0` em JSON sem versão para evitar catálogos antigos por 30 dias.

`cache/` não é versionado. Copie as poses junto com os demais assets ao instalar
o site em outro computador, ou execute o comando acima. Sem a pose local, a
ficha tenta a fonte remota e depois a arte anterior. Falhas de mídia não impedem
a leitura das builds. As habilidades e ilustrações WebP continuam na fonte
remota; as ilustrações WebM usam o espelho local, com a fonte como reserva.

## Ícones de habilidade

O ícone é montado por convenção de nome (`skill_<código>_<n>.webp` local, com o
repositório remoto de reserva). Duas coisas quebravam nisso:

- Passiva às vezes é publicada como `pa_` em vez de `sk_`. O espelhamento agora
  tenta o segundo prefixo quando a habilidade é passiva, gravando no mesmo nome
  local. Recuperou o Sol e a Angel of Light Angelica.
- Em 53 heróis — quase todo o elenco 3★ — o ícone não existe em fonte alguma.
  O espelho do CeciliaBot tem 482 arquivos `c1*`, 274 `c2*` e só 86 `c3*`; as
  faces desses mesmos heróis existem, então é lacuna da pasta de habilidades.
  O espelhamento anota esses pares em `cache/codex/sem_imagem.json` (chave
  `skills`) e o `icone_skill` passa a devolver vazio em vez de um endereço que
  dá 404. Sem o endereço, a página nem cria o elemento: some uma requisição
  perdida por habilidade, 153 no total. O `.cx-moldura:empty { display: none }`
  tira o quadrado transparente de 54 px que sobrava empurrando o título.

Conferido em todos os 388 heróis depois da mudança: 1004 ícones locais, 151
vazios, nenhum apontando para fora.

## Detalhes que custaram a aparecer

A barra de trilha no topo da ficha usa a classe `.topo`, e o grau SSS do imprint
também — `.cx-grau.topo`. O `#detalhe .topo` do `builds.css` (1-1-0) vencia
`.cx-grau.topo` (0-2-0): o SSS perdia a borda e o fundo e ainda herdava
`padding-top: 20px`, que era o que o deixava mais alto que os outros seis. A
regra virou `#detalhe > .topo`, filho direto, e não alcança mais o grau.

O `#ficha`, `#habilidades`, `#exclusivo` e `#despertar` herdam
`max-width: 1095px` do `public.css` — a largura da prévia que o bot desenha. O
cartão novo ocupa o conteúdo inteiro (1272 px em tela cheia), e as seções abaixo
ficavam 177 px mais curtas do lado direito. O `builds.css` anula esse limite.

A imagem do visualizador é posicionada com `position:absolute; inset:0`. O palco
é `grid` com a linha em `auto`, e nessa situação o navegador trata a altura como
indefinida: `height:100%` virava `auto`, e a carta do artefato (378 × 598) subia
para 1579 px dentro de um palco de 650 e saía cortada embaixo.

## Verificação

Com `python tests/test_site.py --serve` em execução, a partir da raiz do projeto:

```powershell
node tests/test_builds_browser.cjs
node tests/test_site_browser.cjs
```

Os testes usam dados sintéticos para verificar carregamento sob demanda,
Escape/foco, falhas e novas tentativas, respostas atrasadas, filtros combinados,
aprimoramento, idioma e largura da tela. Não escrevem inventários nem overrides.
