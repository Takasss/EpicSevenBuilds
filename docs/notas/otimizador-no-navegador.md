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
- **`numpy` e `numba` saíram do `requirements.txt`.** Só o motor antigo usava.

**How to apply:** mudou conta ou conjunto no `e7_optimizer.py`, rode o teste do
motor: ele compara o JavaScript com o Python. Conjunto novo entra em mais de um
lugar (lista em `docs/OPTIMIZER.md`). Nada do otimizador pode voltar a
mandar o inventário para o servidor.
