# Otimizador de builds

Reescrito em 23/12/2026 (versão 1.4.0; dano por habilidade, gemas e vários
personagens entraram na 1.5.0; o começo guiado, o exemplo e as metas automáticas,
na 1.6.0). Dado o inventário de uma conta de Epic
Seven, procura as melhores combinações de seis peças para um herói, conforme as
metas de quem usa. **Tudo roda no aparelho do visitante**: o servidor só entrega
a página e o catálogo. Nenhuma peça é enviada.

A tela segue a organização que a comunidade conhece do
[Fribbels Epic 7 Optimizer](https://github.com/fribbels/Fribbels-Epic-7-Optimizer)
(escolhas em cima, tabela no meio, as seis peças embaixo). O código daqui é
próprio.

## Por que saiu do servidor

Até a versão 1.3 a busca era em Python compilado (numba), com fila e limite de
duas buscas ao mesmo tempo. Cada visitante ocupava o processador do servidor,
que também roda o site e o bot. No navegador, cada um usa o próprio aparelho:
não há fila, o servidor não sente a busca e o inventário não sai dali.

## Peças do sistema

| Arquivo | O que faz |
| --- | --- |
| `static/otimizador.js` | A tela: escolhas, busca, tabela, build escolhida, builds salvas |
| `static/otimizador-motor.js` | O motor: separa as peças, faz as contas e procura as builds. Não toca na página |
| `static/otimizador-trab.js` | O trabalhador (Web Worker), um por núcleo |
| `static/otimizador-arquivo.js` | Lê o arquivo de peças, também dentro de um trabalhador |
| `static/otimizador-exemplo.js` | Inventa as peças do exemplo, também dentro de um trabalhador |
| `static/optimizer.css` | Estilos, todos com prefixo `ot-` |
| `e7/e7_optimizer.py` | Tabela de conjuntos, nomes e o cálculo de referência em Python |
| `e7/e7_habilidades.py` | Os números de S1, S2 e S3 de cada herói, tirados do catálogo e do compêndio |
| `data/rosto_no_retrato.json` | Onde está o rosto em cada arte, para centralizar o herói |

O servidor participa de duas rotas: `/api/otimizador/opcoes` (conjuntos com os
bônus, atributos principais por peça, arte dos heróis e números das habilidades) e `/api/herois/base`
(atributos de nível 60, desperto).

Conjunto novo do jogo entra em `CONJUNTOS` (bônus) e `SET_MAP` (nomes usados nos
arquivos) do `e7_optimizer.py`, em `NOMES_SET` do `static/otimizador-arquivo.js`
e em `SET_NOMES_EN` do `static/tools.js`. Entra também em `PAPEIS`, do
`static/otimizador-exemplo.js`, para aparecer no exemplo. A tela e o motor recebem o bônus
pronto; os testes acusam nome que falte no leitor.

`/api/otimizador/buscar` responde 410 e pede para recarregar: atende só quem
ficou com a página antiga aberta.

## Quem chega agora

Sem peças, a página abre com três blocos no alto: importar, testar com um exemplo
e como conseguir o arquivo. Com peças eles somem, e "Importar" vai para a barra.

- **Exemplo.** Um clique traz 1.020 peças inventadas, escolhe um personagem e já
  busca. As peças seguem as regras do jogo (principal, substats e aumentos
  possíveis) e são as mesmas para todos; não vieram da conta de ninguém. Nada do
  exemplo é gravado: some ao recarregar ou ao importar as peças de verdade.
- **Metas da média.** Na primeira vez com um personagem, as metas e os conjuntos
  vêm da média dos jogadores, com um aviso e o botão "Tirar". Quem tira fica sem,
  também nas próximas visitas. Meta mexida passa a ser da pessoa e a média não
  volta sozinha. Se "Buscar" é clicado antes de a média chegar, a busca espera por
  ela (até 6 segundos).
- **Afrouxar as metas.** Aparece quando nenhuma build serve. Baixa os mínimos e
  sobe os máximos em 10% e busca de novo. Se uma meta sozinha já não cabe nas
  peças, só ela muda, para perto do que as peças alcançam.

A altura da lista acompanha a da janela, para as seis peças da build escolhida
aparecerem junto com ela. Em celular muito baixo, a última fileira de peças ainda
pede um pouco de rolagem.

## Como a busca funciona

1. **Separação** (`montar`). Aplica as escolhas ao inventário e conta o motivo
   de cada peça que ficou de fora. Meta que nem as melhores peças alcançam é
   avisada na hora, com o valor máximo possível, sem buscar.
2. **Largada**. Cada trabalhador parte de builds sorteadas entre as peças boas e
   troca de duas em duas enquanto melhora. Não prova nada, mas acha builds ótimas
   em instantes.
3. **Varredura exata** (`fatia`). Percorre a árvore de combinações e corta um
   ramo só quando nenhuma build dele pode cumprir as metas ou entrar entre as
   1.000 melhores. Os cortes usam o teto de cada atributo, de somas de atributos
   e da pontuação, já com o melhor conjunto que ainda cabe.
4. **Corte dividido**. Quando um trabalhador melhora a milésima nota, avisa os
   outros, e todos passam a cortar mais.

"Busca completa" só aparece quando a árvore inteira foi resolvida. Se o tempo
acaba antes, a tela diz que é o melhor até ali e oferece continuar de onde
parou. Um topo parcial nunca é apresentado como o melhor do inventário.

Conta só o tempo trabalhado: um celular que dormiu no meio não perde o prazo. O
celular usa no máximo 4 núcleos e o computador, 8, sempre com folga para o
resto do aparelho.

## Regras das contas

- Porcentagem de peça e de conjunto incide sobre o atributo **base**. Depois
  entram os bônus fixos e, por último, os multiplicadores finais.
- Mínimo e máximo valem para o inteiro que aparece na tabela, incluindo as
  pontas.
- Pontuações (poder, vida efetiva, dano médio e as outras) usam as fórmulas e os
  arredondamentos conferidos com o Fribbels. São réguas de comparação, não
  simulação de combate: penetração considera um alvo com 1.500 de defesa, e
  Fúria conta como ativa.
- No filtro de pontuação, o número em cinza é a conta feita com os atributos
  digitados no filtro ao lado (vida e defesa dão a vida efetiva). É referência:
  só filtra o que for digitado.
- Reforja vale só para peça de nível 85 +15 (as da Gaveleet, não). Sem o número
  de aumentos no arquivo, ele é deduzido pelos valores.
- Arquivo que não diz o aprimoramento não tem peça barrada por ele.
- "Melhores %" guarda o topo de cada tipo de peça pela prioridade dos substats.
  Conjunto exigido concorre à parte, para o corte não sumir com o que foi pedido.
- Os bônus vêm do arquivo quando ele os traz; o que a pessoa digita vence o
  arquivo, e só isso.

## Dano por habilidade

S1, S2 e S3 aparecem como coluna, meta e "Melhor em". A habilidade pode medir
dano, cura ou barreira; quando faz mais de uma coisa, a pessoa escolhe qual
olhar em "Habilidades: alvo e buffs".

```
golpe = (Ataque × rate + Vida × k + Defesa × k) × 1960 ÷ (1050 + 3,5 × defesa)
        × pow × (1 + aprimoramentos)
        × (1 + Velocidade × k + condição + Fúria + Torrent)
        × crítico × elemento (1,1) × alvo marcado (1,15)
```

- `defesa` é a do alvo, já com Defesa quebrada (−70%), a penetração da habilidade
  e a do conjunto. As duas penetrações multiplicam entre si, e o conjunto só vale
  em golpe de um alvo.
- O crítico para em 350% somando o buff (+70%). O bônus de dano crítico da
  própria habilidade entra por fora desse teto.
- Dano adicional entra à parte, sem crítico nem `pow`, e ignora 70% da defesa.
- O alvo começa com 1.250 de Defesa: metade das builds do acervo tem mais que
  isso, metade tem menos.
- **Ficam de fora** o que o equipamento exclusivo muda na habilidade, o efeito escrito do artefato e o que muda durante a luta
  (vida perdida, debuffs, atributos do alvo). A penetração que cresce durante a
  luta é a exceção: conta no máximo, como vem no catálogo. É régua para comparar
  builds, não promessa de abate, e a tela diz isso.

Os multiplicadores vêm do catálogo do Fribbels e os aprimoramentos, do
compêndio. O `pow` do catálogo não inclui os aprimoramentos. Herói que ainda não
está no compêndio usa a estimativa `1,30 − pow`, que acerta nove de cada dez
habilidades.

As duas fontes têm buracos. `e7/e7_habilidades.py` lê o texto da habilidade para
tapar estes:

- **Golpe que sempre dá crítico** (Ravi, Estelle, Little Queen Charlotte…) usa o
  crítico inteiro. Pela chance crítica, a busca gastaria peça com um atributo que
  não muda nada nesse golpe.
- **Golpe extra descrito junto** ("**Nome**: …" no fim do texto): "sempre" ou
  "nunca dá crítico" escrito ali não vale para o golpe comum.
- **Vida do alvo** não conta no dano: o catálogo a guarda no campo da Vida do
  personagem.
- **Passiva que ataca todos** vem do catálogo como golpe de um alvo, e aí o
  conjunto Penetração entraria à toa.
- **"Ataque extra do S1"** é como a tela chama o golpe que o S1 solta e que o
  catálogo guarda como S2.
- **Passiva que ataca com o próprio S1** (o contra-ataque do Ains, o golpe extra
  da Zio) leva os aprimoramentos do S1. É dedução: nesses heróis os dois golpes
  têm o mesmo `pow`, e nos golpes extras que não herdam ele já vem completo.
- **Cura e barreira** contam os aprimoramentos. Quando dependem da Vida de quem
  recebe, o número é o que o próprio personagem receberia, e a tela avisa.
- Cura ou barreira que só existe com equipamento exclusivo fica de fora: o texto
  do equipamento diz que a dá, e o da habilidade não fala dela.
- O que nenhuma regra acerta está escrito à mão em `_A_MAO`, herói por herói. A
  penetração que falta no catálogo é o caso mais comum: a mesma frase, em outros
  heróis, fala de outro golpe.

Mudar o alvo, um buff ou um bônus refaz na hora os números das builds à mostra. A
lista ainda é a das escolhas de antes, então a tela continua pedindo nova busca.

## Troca com gema

Com "Trocar substat com gema" ligado, a busca também tenta mudar um substat por
peça, até o número de peças escolhido. A peça mostra o que sai e o que entra.

- Só peça +15 de nível 75 ou mais, e só se o arquivo diz quantas vezes cada
  substat subiu: o valor novo depende disso.
- O substat novo não repete outro da peça nem o principal. Arma não recebe
  Defesa e armadura não recebe Ataque. Fixo e porcentagem são atributos
  diferentes.
- Peça que já levou gema só pode mudar o mesmo substat. No mesmo atributo, o jogo
  fica com o maior entre o valor antigo e o novo.
- O jogo sorteia o valor numa faixa. A pessoa escolhe contar com o mínimo, o meio
  ou o máximo. A gema épica dá sempre o maior; o jogo não publica qual é, e aqui
  vale o teto da gema maior.
- As faixas (`GEMAS`, no motor) vieram do Fribbels e batem com 1.372 peças reais
  que já levaram gema. Substat com quatro aumentos ou mais não apareceu nessas
  peças: ali a tabela é a da comunidade, sem prova.
- Equipar no site não aplica a gema: a build atual segue com o substat que a peça
  tem hoje, até a pessoa trocar no jogo e importar de novo.

## Vários personagens

Uma fila monta um personagem por vez, de cima para baixo, cada um com as escolhas
guardadas nele. Um inventário de mentira anda junto: quem já escolheu fica com as
peças, e as que largou ficam livres para os seguintes. Por isso a ordem é a
prioridade. Mexer na fila apaga os resultados, porque eles dependem da ordem.
Mudar as metas de quem já ficou pronto apaga só o resultado dele. "Equipar todos"
confere antes de vestir cada um: se uma peça passou para alguém de quem ele não
pode tirar, ele fica de fora e a linha pede para montar de novo.

Quem entra sem nenhuma escolha recebe as metas da média dos jogadores; sem isso
até curandeiro seria montado para dano. A média entra uma vez só: quem apaga as
metas depois quis ficar sem. Se ela não carregar, a linha dele diz isso, e montar
de novo tenta outra vez. A fila segue com a janela fechada e para
quando se faz uma busca comum, troca o inventário ou sai da aba.

## O que fica no navegador

Inventário, heróis, escolhas por personagem e por cópia, builds salvas, a fila de
personagens e o tempo de busca. Se não couber (ou o armazenamento estiver bloqueado), as peças valem
até fechar a aba, com aviso. Escolhas feitas na tela antiga continuam valendo.

"Equipar" muda só o inventário guardado no navegador, para planejar várias
builds; nada muda no jogo.

## Medidas

Inventário real de 2.795 peças, 10,1 quatrilhões de combinações possíveis.

| Medida (23/12/2026) | Computador | Celular simulado, 4× mais lento |
| --- | ---: | ---: |
| Ler o arquivo e mostrar | 0,07 s | 0,12 s |
| Primeira build na tela | 0,8 s | 1,0 s |
| Combinações por segundo | 112 milhões | 39 milhões |
| Resposta a um toque durante a busca | 15 ms | 50 ms |
| Rolagem da lista durante a busca | 152 quadros/s | 80 quadros/s |

"Celular simulado" deixa mais lenta só a página, não os trabalhadores, então a
coluna de combinações é otimista. Falta medir em aparelho de verdade.

## Como é conferido

- `tests/test_otimizador_motor.py`: 1.200 inventários sorteados contra a força
  bruta (`tests/otimizador_oraculo.cjs`) e outros 1.200 com todas as trocas de
  gema possíveis, 400 builds contra o cálculo em Python, o dano por habilidade
  contra a fórmula acima, cada opção da tela e cada formato de arquivo.
- `tests/test_otimizador_browser.cjs`: a página inteira, no computador e no
  celular, nos dois idiomas, com armazenamento cheio ou bloqueado; o começo, o
  exemplo, as metas da média e a lista junto das peças em oito tamanhos de tela.

## Imprint

Só conta o do próprio personagem (Concentração): o do time não muda os atributos
dele. Os valores vêm de `data/stove_imprints.json`, por grau. A captura do
extrator traz o grau, mas quase nunca diz onde o imprint está: o grau entra
marcado e a tela avisa. O de ataque duplo (dois personagens) não entra.

## Equipamento exclusivo

Cada personagem tem um só, com um atributo só: a lista mostra os valores
possíveis, do dobro do mínimo até o mínimo. O arquivo do extrator traz o valor
sorteado de quem está usando, e ele já entra sozinho; o que a pessoa troca vale
mais. No arquivo do Fribbels ele já vem somado em "Bônus do herói", e a tela
avisa. O que a peça muda nas habilidades não entra na conta.

## Artefato

O campo **Artefato**, em Opções, funciona como o do personagem (digitar em português ou
inglês, setas, Enter) e mostra só os da classe e os comuns. Ele soma o Ataque, a Vida ou a Defesa que o artefato
dá no nível escolhido: cada nível vale 40% do valor inicial, 13 vezes no +30. O
arquivo do extrator diz quem usa qual artefato, e ele já entra sozinho; o que a
pessoa troca vale mais que o arquivo. No arquivo do Fribbels o artefato já vem
somado em "Bônus do herói", então nada é escolhido e a tela avisa se a pessoa
escolher um. O efeito escrito do artefato não entra na conta.

## Colunas da tabela

Poder, Vida/vel., V. ef./vel. e Dano não têm coluna, a pedido do Taka: seguem em
"Melhor em", nos filtros e no quadro de atributos. Quando a busca é por um deles,
o "#" mostra e devolve essa ordem. **Score** é a soma dos pontos das seis peças,
os mesmos dos cartões; ordena a lista, mas a busca não procura por ele.

## Ainda não tem

Efeito do artefato e do equipamento exclusivo no dano por habilidade, condições da luta e uso
da placa de vídeo. A imagem real de cada equipamento ficou de fora por decisão do
Taka: dependeria de tirar a arte dos arquivos do jogo.
