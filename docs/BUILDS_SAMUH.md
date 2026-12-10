# Builds do Samuh

> **Dados de terceiro, fora da licença MIT.** `static/samuh-builds.json` e
> `static/samuh-pecas/` são dados da conta do Samuh, e `static/bba-cup.webp` é
> o logo do torneio Bebam Água Cup, da comunidade dele. Estão no repositório
> com autorização do Samuh, mas ficam fora da licença MIT do projeto: não
> reutilize sem pedir a ele.

A aba pública `#samuh` apresenta todos os personagens do catálogo. As builds
equipadas vêm de `static/samuh-builds.json`, gerado a partir do export enviado
pelo Samuh. É um retrato do arquivo importado, sem sincronização automática com o jogo.

Na primeira importação: 263 personagens com equipamentos, 286 cópias,
260 builds completas, 26 incompletas e 1.681 peças vinculadas. As 22 peças
cujo dono não consta no export foram descartadas; nenhuma foi atribuída por suposição.

O importador relaciona `items[].ingameEquippedId` com `heroes[].id` e usa o
código do personagem para resolver o nome no catálogo local. Cópias diferentes
do mesmo personagem ficam separadas. Peças livres, IDs da conta e campos brutos
do export não entram no arquivo público.

## Atualizar as builds

Na pasta do projeto, com o ambiente Python do site:

```powershell
python scripts/import_samuh_builds.py "C:\caminho\gear.txt"
```

O importador valida o conteúdo antes de substituir o snapshot. Ele mantém o
arquivo de origem intacto. Para conferir uma importação antes de atualizar:

```powershell
python scripts/import_samuh_builds.py "C:\caminho\gear.txt" --destino "scratch\builds-conferencia.json"
```

A importação requer os campos enriquecidos de equipamento (`main`, `substats`)
e o catálogo em `cache/herodata.json`. Percentuais como 65% usam o valor 65 de
`main`, não o 0,65 do campo bruto `mainStatValue`.

Herói novo no jogo entra no catálogo sozinho, mas a animação dele só aparece
depois de rodar `scripts/download_animations.py` de novo.

O novo snapshot é servido como arquivo estático e não exige reiniciar o painel.
Recarregue a página para buscá-lo imediatamente. A aba revalida o arquivo ao
ser aberta novamente depois de um minuto. Em outra instalação, publique também
os arquivos de interface e o snapshot no servidor usado pelo site.

## O que aparece

Na grade: busca por nome/apelido, filtro de elemento e disponibilidade de build.

Ao entrar no personagem, uma ficha no arranjo da tela do jogo — atributos à
esquerda, personagem animado ao centro, três slots de cada lado. Clicar num slot
abre a peça em detalhe. Só leitura: nada de equipar, desequipar ou modificar,
que aqui não teriam o que fazer.

- Arte do personagem borrada ao fundo, fazendo as vezes do cenário.
- Atributos com o ícone do jogo e o ganho que veio do equipamento, em laranja.
- Seis slots com a arte do jogo (espada, elmo, armadura, colar, anel, botas),
  grau, nível, melhoria e ícone do conjunto; slot sem peça fica tracejado.
- Conjuntos ativos empilhados no pé da coluna, com ícone e quantas vezes valem.
- Ficha da peça com atributo principal, subatributos e a marca de atributo
  modificado.
- A lista das seis peças lado a lado continua ali, recolhida, para comparar.
- Seleção de cópias e links diretos, por exemplo `/#samuh/Ran`.
- Tradução entre português e inglês, inclusive ao trocar o idioma na aba.

O export não informa artefato, equipamento exclusivo, os bônus consolidados de
imprint nem o nome ou a arte de cada peça — a ficha da peça mostra o conjunto e
o grau, que é o que o arquivo tem. Sem esses bônus também não dá para reproduzir
o Poder de Combate do jogo, e por isso ele não aparece. Os atributos vêm da base
de nível 60 totalmente desperta mais equipamentos e conjuntos; não são os
atributos finais do jogo, porque faltam também os efeitos das passivas.

## Animações de idle

A ficha desenha o rig de idle do personagem com o runtime da Spine. Os arquivos
ficam em `cache/assets/spine/` e o índice que liga código de herói a rig fica em
`static/animations.json`. Baixar tudo:

```powershell
python scripts/download_animations.py
```

São 453 rigs, cerca de 0,5 GB, e uma segunda execução só pega o que falta. O
material vem do e7codex, que republica o do jogo já convertido para o formato
3.8 mesmo quando o original é 2.1 — por isso um runtime único lê todos. Não dá
para apontar a página direto para lá: aquele host não manda CORS e o CSP daqui é
`connect-src 'self'`. Com o espelho local a aba também funciona sem internet.

Todo personagem ocupa o mesmo retângulo da tela. O palco tem formato fixo e
encosta na borda de cima e na de baixo do cartão — invade o respiro dele com
margem negativa, de modo que a altura que era espaço vazio vira personagem sem
o cartão crescer. O enquadramento sai de uma medição dos pixels que o rig
desenhou: o quadro é copiado para um canvas pequeno e a moldura do que está
aceso vira o novo corte, com o corte no formato exato do palco e a altura do
desenho mandando — o que sobra de largura fica de fora, e o que sobra é ponta de
arma e efeito, não corpo.

A medição percorre o ciclo inteiro. A animação é posta à força em 24 instantes
do idle e desenhada em cada um, tudo dentro do mesmo quadro, e a união dos 24 é
o alcance real. Amostrar ao vivo de 180 em 180 ms, como antes, só enxergava o
primeiro meio segundo: o resto do ciclo passava depois de a câmera já estar
fixa, e quem descia mais do que isso ficava com o pé raspando a borda de baixo.

A moldura sai da MÉDIA dos perfis do ciclo, não da união das molduras de cada
pose. É a mesma ideia do corte por densidade, aplicada na dimensão do tempo: um
efeito de tela cheia que aparece em 2 dos 24 instantes entra na média com um
doze avos da largura e cai abaixo do corte; uma perna, presente nos 24, passa
inteira. Unir as molduras reservava espaço para o transitório e encolhia o
personagem o ciclo todo.

O caso que revelou isso foi a New Moon Luna: o idle dela dura 28,3 s — contra
mediana de 6 s — e em duas poses um `FX/flare08` de 3500 unidades cobre o quadro
de borda a borda, enquanto a cauda e a saia descem 50 px na segunda metade do
ciclo. As duas pontas nunca acontecem juntas, então a união era maior que
qualquer pose real e ela aproveitava 84% da moldura. Numa amostra de 40 heróis a
média subiu de 97,7% para 99,5% e ninguém ficou abaixo de 90%; o preço é que o
transitório passa a ser cortado, com média de 0,4% da altura.

A medição conta por linha e por coluna, não pelo extremo bruto. Um pixel solto
— ponta de espada, faísca, fio de cabelo — esticava a moldura e encolhia o
personagem inteiro para caber nele: na Yufine Abissal o topo da caixa vinha de
uma linha de UM pixel de largura. Linha ou coluna abaixo de 6% da mais cheia
fica de fora. Isso devolveu 5 pontos de altura a ela e 7 ao Ainz Ooal Gown.

O eixo horizontal se apoia no centro de MASSA do desenho, não no centro da
moldura. Numa silhueta assimétrica os dois não coincidem — o Ainz tem uma foice
fina de um lado e o cajado com o manto do outro — e o personagem ficava jogado
para a direita: o Krau chegava a 63,7% da largura. Com a mediana dos centros de
massa do ciclo, os seis heróis medidos ficam entre 50,0% e 50,8%. O valor é
limitado ao quarto central da moldura, para que um efeito pesado de um lado só
não arraste o personagem para fora do palco.

Um rig com pedestal — a Yufine Abissal vem sobre uma plataforma de pedra — tem o
corpo menor dentro da mesma moldura, porque a plataforma é parte da arte dele.
Não é enquadramento: é o que o jogo desenha.

Duas correções fazem a conta fechar. A câmera se afasta 50% antes de varrer,
porque o recorte de partida é a caixa da exportação e o que o rig desenha fora
dela — a sombra no chão fica abaixo do zero, onde ficam os pés — o canvas
cortava antes de a medição ver, e o corte final herdava esse corte. E só conta
pixel opaco: sombra, aura e partícula saem translúcidas, e contá-las encolhia
quem tem muito efeito (a Yufine Abissal caía para 74% da altura por causa de um
brilho acima da cabeça). O que fica de fora é véu e some na borda; o que não
pode faltar é o corpo.

Durante a primeira medição, o palco mantém sua largura e altura e mostra um
indicador de carregamento. A varredura custa de 30 a 60 ms de uma vez, com o
canvas ainda escondido — menos do que o meio segundo que a amostragem ao vivo
esperava. O canvas só fica visível depois de desenhar com a
câmera final: não há retrato provisório nem animação pequena crescendo na tela.
As medidas ficam em um cache local de até 80 enquadramentos, separado por rig,
proporção da tela e versão dos arquivos. F5 e novas aberturas reutilizam essas
medidas sem repetir a varredura. Armazenamento indisponível ou
corrompido apenas faz a página medir novamente.

No link direto, os dados da ficha e o runtime carregam em paralelo com o
catálogo. O player aguarda tanto seu JavaScript quanto seu CSS. Falhas têm
limite de espera e uma nova abertura permite tentar novamente.

Nenhuma medida do próprio esqueleto serve no lugar disso. A caixa da animação,
que o runtime calcula sozinho, conta anexo invisível (alfa zero, escala zero)
espalhado longe do corpo — a Yufine Abissal tem 152 slots, com `fx/` e
`egoParticle` por toda parte — e deixa o personagem do tamanho de um polegar no
meio do vazio. A caixa gravada na exportação é melhor e serve de enquadramento
inicial, mas inclui efeito que nem sempre aparece no idle, e tem o canto zerado
nos 453 rigs. Pixel desenhado não mente.

A pele escolhida é a `normal`. A `default` destes rigs traz o corpo e deixa
olhos, sobrancelha e boca nas peles de expressão: sem escolher uma, o
personagem aparece sem rosto. Ela existe em 378 dos 384 heróis, e o que a pele
não tiver o runtime busca na `default`.

Dos 388 heróis do catálogo, 384 têm rig: 371 pelo próprio código e 13 pela
variante `<código>_1`, usada nos lançamentos recentes. Os quatro restantes —
Archdemon's Shadow (`c5004`), Desert Jewel Basar (`c2053`), Mighty Scout
(`m0063`) e Wild Angara (`m0171`) — não estão no índice do e7codex nem no CDN
deles (404 nos quatro), então não há rig para espelhar; se um dia aparecerem
por lá, basta rodar o script de novo. Eles, e qualquer herói novo antes da
próxima execução do script, aparecem com a arte parada. Ela é a faixa de 189x89
do catálogo do jogo e não é ampliada além do dobro: esticada até encher o palco
virava um borrão. Essa arte também é usada quando a animação falha ao carregar, mantendo
o mesmo espaço reservado. O mesmo vale para uma instalação sem o espelho: o
`static/animations.json` é versionado, mas os rigs não (moram em `cache/`).

O `static/spine-player.js` é cópia local do runtime da Esoteric Software,
necessária porque o CSP é `script-src 'self'`. Ele desce só quando alguém abre
um personagem. Os runtimes da Spine são cobertos pelo Spine Runtimes License
Agreement, que exige licença válida da Spine — vale conferir antes de publicar
o site para fora.

Há três ajustes locais nesse runtime: evitar a simulação de 100 quadros quando
um recorte explícito já foi fornecido; dispensar listeners de interação no
visualizador sem controles; e permitir parar/retomar o loop de renderização.
A animação pausa fora da área visível ou com a aba do navegador escondida e
retoma ao voltar. Trocar de personagem cancela a medição e libera o contexto
WebGL anterior.

## Ícones de equipamento

Slot e subatributo vêm do mesmo lugar que os ícones de conjunto: os assets do
fribbels, espelhados em `cache/assets/` por `python scripts/warm_cache.py`. São 17
arquivos de poucos KB, baixados uma vez. O
`/api/icones/equipamento` devolve tudo já chaveado do jeito que o snapshot
guarda — conjunto pela chave curta, slot pelo nome do slot, subatributo pelo
tipo —, então a página não precisa saber nome de arquivo. O que não estiver em
disco cai no fribbels; funciona, mas passa a depender de terceiro.

A arte própria de cada peça (a figura de "Botas de Draco do Abismo", por
exemplo) não entra, e não é questão de procurar mais: o export não identifica a
peça, e o único espelho público de arte de equipamento que achei — o do
CeciliaBot, que o compêndio já usa — só tem 15 peças comuns, contra os 134
ícones de equipamento exclusivo. O ícone do slot é o mais perto disso que dá
para servir com honestidade.

## Verificação

A partir da raiz do projeto:

```powershell
python -m unittest tests.test_samuh tests.test_site -v
node tests/test_samuh_browser.cjs
node tests/test_site_browser.cjs
```

Os testes de navegador requerem Playwright e o servidor isolado iniciado com
`python tests/test_site.py --serve`, por padrão em `http://127.0.0.1:18711`.
Eles não salvam equipamentos nem alteram a conta do Samuh.
