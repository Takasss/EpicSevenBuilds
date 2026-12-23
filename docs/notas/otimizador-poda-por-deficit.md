# Otimizador: poda por déficit

> **Histórico.** Este motor saiu do projeto em 23/12/2026, quando a busca passou
> para o navegador: veja [otimizador-no-navegador](otimizador-no-navegador.md).

> "O Fribbels varre 3,8e14 combinações numa GPU; o painel tem que podar antes. Como o filtro de atributo virou corte de combinação via déficit."

Fechado em 10/09/2026, depois de o Taka reportar que a aba recusava tudo com o
inventário real dele (1.654 peças, 298W·327H·316A·241N·242R·230B).

**O que o Fribbels faz e nós NÃO podemos copiar.** Lido no fonte, não suposto:
`OptimizationRequestHandler` monta um kernel OpenCL (Aparapi) e manda a **GPU**
percorrer o produto inteiro em blocos; a build só é reprovada na folha, em
`passesFilter`. Consequência: **filtro de atributo não reduz o número de
combinações lá**. Pedir 280 de Velocidade não corta candidato nenhum — o que
salva é hardware e uma barra de progresso num app desktop. Numa requisição web
em Python isso não existe: 3,8e14 combinações não cabem em tempo nenhum.

**Então aqui o filtro tem que podar, e a poda é dedução.** Duas camadas, nesta
ordem:

1. **Poda por envelope (`podar_por_limites`).** Uma peça só sobrevive se,
   colocada ao lado da MELHOR peça possível de cada outro slot e do conjunto
   mais generoso, ainda alcançar o mínimo. É sound — nenhuma build que passaria
   é perdida. **Mas é fraca:** com spd≥280 na Ran ela só esvaziou as Botas
   (230→33), porque o teto dos outros cinco slots é generoso. Sozinha, deixou
   59 trilhões.

2. **Encontro no meio por déficit (o que realmente resolve).** A restrição é
   **conjunta**: nenhum teste peça-por-peça a captura. "Déficit" de uma peça é o
   quanto ela fica abaixo da melhor peça do próprio slot no atributo guia; a
   folga é `teto_do_inventário - mínimo_pedido`. Uma build só passa se a **soma
   dos seis déficits** couber na folga. Para spd 280 na Ran (base 129, teto
   ~301) a folga é ~21 pontos — quase nada, e é isso que colapsa o espaço.

   Os 6 slots viram duas metades de 3. A metade dos **três slots menores** é
   materializada e ordenada por déficit; a dos três maiores é percorrida **em
   fluxo** (não materializada — materializar as duas estourava a memória). Para
   cada trio percorrido, um `searchsorted` acha o trecho contíguo da outra que
   ainda cabe na folga, e esse trecho é avaliado vetorizado de uma vez.

   As peças de cada slot ficam ordenadas pelo atributo guia em ordem
   decrescente: isso permite `break` no laço em vez de `continue`, porque da
   primeira peça que estoura a folga em diante todas contribuem menos.

**Tentativas que falharam, para não repetir:** branch-and-bound com 4 slots no
laço do Python e 2 vetorizados bateu no teto de 150M avaliadas em 16s nas duas
divisões possíveis (4 menores fora / 4 maiores fora). DFS em Python sobre 4
slots de ~300 peças é grande demais por si, e a poda só morde nos níveis
profundos — onde a árvore acima já é imensa.

**Resultado medido (inventário sintético com a forma do dele):** spd≥280 e
chc≥90 devolve 25 builds em ~13 s; spd≥400 responde "impossível" em 0,0 s
(conclusão, não desistência). Sem filtro nenhum continua recusando, e está
certo: não há do que podar.

**O que ficou incompleto, de propósito e declarado.** Com inventário grande a
varredura bate no `SEGUNDOS_MAXIMOS_DE_BUSCA` (12 s) e a resposta traz
`exaustiva: false`. A tela mostra selo âmbar "busca incompleta" e explica que
pode existir build melhor mais adiante. **Nunca apresentar topo de varredura
truncada como o melhor do inventário.** A metade materializada também trunca em
`LIMITE_LINHAS_METADE` (400 mil) — o corte é enviesado para o lado certo
(menores déficits primeiro), mas é corte.

Três estados de lista vazia que a tela distingue, porque confundi-los engana:
`impossivel` (provado contra todos os slots), varredura completa sem aprovação
(conclusão sobre o acervo), e varredura truncada sem aprovação (**não prova
nada**).

Relacionado: [jsonify-infinity-mata-a-tela](jsonify-infinity-mata-a-tela.md), [aba-ferramentas-e-gvg](aba-ferramentas-e-gvg.md).
