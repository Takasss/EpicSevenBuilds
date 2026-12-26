# Otimizador no navegador

> "A busca saiu do servidor em 23/12/2026; o porquê das escolhas do motor e da tela."

O Taka pediu um otimizador no estilo do Fribbels que usasse "o próprio
computador do cara", porque o servidor não aguentaria muita gente buscando ao
mesmo tempo. Como funciona está em `docs/OPTIMIZER.md`; aqui fica o que não dá
para ver lendo o código.

- **JavaScript puro bastou.** Medido no PC: ~112 milhões de builds/s com 8
  trabalhadores, sem WebAssembly nem placa de vídeo. O que decide não é a
  velocidade bruta, é o corte: 10 quatrilhões de combinações não cabem em
  tempo nenhum sem ele.
- **A largada vale mais que a varredura no começo.** Trocar peças de duas em
  duas acha uma lista ótima em menos de um segundo, e a nota dela é o corte que
  faz a varredura exata andar.
- **O teto da pontuação só corta quando ela cresce com todos os atributos.**
  Abaixo de 45 de velocidade ou de 100% de dano crítico a conta inverte, e
  cortar ali perderia build boa. O teste de força bruta pega isso.
- **Folga nos arredondamentos.** Somar as mesmas peças em outra ordem dá
  999,9999999999 ou 1000; sem a folga (`EPS`), a mesma build tinha duas notas.
- **A lista desenha só as linhas à vista, em blocos de oito.** Com mil linhas na
  página, ou redesenhando a cada linha rolada, o celular lento engasgava.
- **Peça travada entra por padrão.** Na tela antiga ficava de fora, mas a
  maioria trava justamente as boas. Escolha salva antes da mudança segue o
  padrão novo.
- **O rosto fica no meio da moldura.** Pedido do Taka: a arte larga tem o
  personagem fora do centro. `scripts/centralizar_retratos.py` mede cada uma e
  grava em `data/rosto_no_retrato.json`; herói sem medida usa o meio da imagem.
- **A constante do dano é 1960/1050, não 1,871.** As calculadoras da comunidade
  usam 1,871, uma aproximação 0,2% alta. Dos três golpes medidos no jogo
  que achamos, a fração acerta dois na unidade e o outro por 0,2%.
- **O bônus por Velocidade soma com Fúria e Torrent.** O Fribbels multiplica e
  infla o número. Ele também não conta os aprimoramentos da habilidade; aqui
  contam, então o dano daqui sai maior que o de lá.
- **Procurar trocas de gema custa mais que testar a build.** Com seis gemas são
  milhões de maneiras por build. Por isso esse trabalho conta no limite de cada
  volta do trabalhador (`_passos`): sem contar, uma volta passava de dez segundos
  e o Parar ficava mudo. Pelo mesmo motivo a largada roda até em conta pequena
  quando há gemas.
- **O teto das gemas é uma reta por atributo** (`medirTrocas`). Cada troca ganha o
  máximo que poderia somar com os outros atributos no ponto mais alto, e perde o
  mínimo com eles no mais baixo. Só vale porque a pontuação sem arredondar
  (`pontuacaoLivre`) cresce em linha reta em cada atributo. Mudou a fórmula de uma
  pontuação? Mude nas duas, e rode a força bruta com gemas.
- **Essa medida é refeita no meio do caminho.** Feita uma vez só, ela supõe as seis
  gemas em cada atributo ao mesmo tempo. No Poder, que multiplica quatro deles, o
  teto ficava tão alto que nada era cortado e uma build sozinha levava até sete
  segundos. Refeita com as peças e as gemas que restam, costuma levar até 0,3 s; na
  varredura exata, com várias metas juntas, uma build rara ainda passa de 1 s.
- **A largada desiste da build que dá trabalho demais** (`_limite`): ela só procura
  um bom ponto de partida, e a varredura exata passa por essa build depois.
- **Filtro de máximo é régua do avesso**, em pontuação e em atributo. Ela mede o
  menor valor que as gemas ainda alcançam. Sem ela no atributo, um "Ataque até
  1.500" fazia o Parar esperar até quatro segundos. Cuidado com a chance crítica acima de 100%: descer dali conta como
  perda, senão o corte joga fora build que servia.
- **"Não tirar: Velocidade" vem marcado nas gemas.** Sem isso a busca troca
  velocidade por dano em qualquer peça, e quase ninguém quer isso.
- **"Melhores %" olha a peça como ela é hoje.** A troca com gema só é tentada
  depois, dentro da busca: quem corta muito pode perder peça que a gema salvaria.
- **A fila é um de cada vez, não o melhor conjunto para todos.** Achar o ótimo
  para vários ao mesmo tempo multiplicaria as combinações. Quem joga já pensa em
  prioridade, e a ordem da fila diz qual é.
- **A foto real das peças foi descartada em 23/12/2026** (decisão do Taka): só
  viria dos arquivos do jogo.
- **As metas da média entram sozinhas desde a 1.6.0.** Sem meta nenhuma, a busca
  dava build que ninguém usa. Conferido antes: a média cabe em 60 de 62 heróis numa
  conta grande e em 59 no exemplo. "Afrouxar as metas" existe para o resto e para
  quem tem pouca peça.
- **Quem só passou por um personagem não tem nada gravado.** Gravar as metas da
  média ao passar faria a média de hoje valer para sempre.
- **O exemplo é inventado de propósito.** Conta de gente de verdade não vai para
  arquivo público. A semente é fixa: todos veem as mesmas peças, e os testes também.
- **A lista é montada em fatias de 6 ms** (`adiantar`). Mil builds de uma vez
  travavam a rolagem por uns 120 ms num celular lento; em fatias, uns 60.
- **O aviso de carregamento das ferramentas flutua.** Ocupando espaço, ele empurrava
  a página inteira ao sumir. Vale para todas as abas de Ferramentas.
- **`numpy` e `numba` saíram do `requirements.txt`.** Só o motor antigo usava.

**How to apply:** mudou conta ou conjunto no `e7_optimizer.py`, rode o teste do
motor: ele compara o JavaScript com o Python. Conjunto novo entra em mais de um
lugar (lista em `docs/OPTIMIZER.md`). Nada do otimizador pode voltar a
mandar o inventário para o servidor.
