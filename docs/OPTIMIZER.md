# Otimizador de builds

Reescrito em 23/12/2026 (versão 1.4.0). Dado o inventário de uma conta de Epic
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
| `static/optimizer.css` | Estilos, todos com prefixo `ot-` |
| `e7/e7_optimizer.py` | Tabela de conjuntos, nomes e o cálculo de referência em Python |
| `data/rosto_no_retrato.json` | Onde está o rosto em cada arte, para centralizar o herói |

O servidor participa de duas rotas: `/api/otimizador/opcoes` (conjuntos com os
bônus, atributos principais por peça, arte dos heróis) e `/api/herois/base`
(atributos de nível 60, desperto).

Conjunto novo do jogo entra em `CONJUNTOS` (bônus) e `SET_MAP` (nomes usados nos
arquivos) do `e7_optimizer.py`, em `NOMES_SET` do `static/otimizador-arquivo.js`
e em `SET_NOMES_EN` do `static/tools.js`. A tela e o motor recebem o bônus
pronto; os testes acusam nome que falte no leitor.

`/api/otimizador/buscar` responde 410 e pede para recarregar: atende só quem
ficou com a página antiga aberta.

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
- Reforja vale só para peça de nível 85 +15 (as da Gaveleet, não). Sem o número
  de aumentos no arquivo, ele é deduzido pelos valores.
- Arquivo que não diz o aprimoramento não tem peça barrada por ele.
- "Melhores %" guarda o topo de cada tipo de peça pela prioridade dos substats.
  Conjunto exigido concorre à parte, para o corte não sumir com o que foi pedido.
- Os bônus vêm do arquivo quando ele os traz; o que a pessoa digita vence o
  arquivo, e só isso.

## O que fica no navegador

Inventário, heróis, escolhas por personagem e por cópia, builds salvas e o tempo
de busca. Se não couber (ou o armazenamento estiver bloqueado), as peças valem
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
  bruta (`tests/otimizador_oraculo.cjs`), 400 builds contra o cálculo em Python,
  cada opção da tela e cada formato de arquivo.
- `tests/test_otimizador_browser.cjs`: a página inteira, no computador e no
  celular, nos dois idiomas, com armazenamento cheio ou bloqueado.

## Ainda não tem

Dano por habilidade (S1, S2 e S3), sugestão de troca com gema, busca de vários
heróis ao mesmo tempo, imagem real de cada equipamento e uso da placa de vídeo.
