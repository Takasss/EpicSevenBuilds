# Otimização do carregamento — 01/10/2026

Aplicada ao painel em produção, preservando o JSON público do Samuh.

## Mudanças

- `optimizer-config.js` e `tools.js` são carregados ao abrir Otimizador,
  GvG ou Linha do Tempo. A dependência é carregada primeiro e reutilizada
  nas próximas visitas. Se o download falhar, a interface permite tentar
  novamente, sem executar a dependência duas vezes.
- Os filtros e as opções do otimizador são montados somente ao entrar
  nessa aba. Os controles ficam indisponíveis durante a inicialização,
  com aviso de carregamento, evitando interação antes de os eventos existirem.
- A imagem principal usa as variantes WebP existentes de 700 e 1130 pixels,
  escolhidas pelo navegador conforme tamanho da tela e densidade de pixels.
- `/api/status` responde com os dados locais e a última contagem conhecida
  de servidores. Uma única consulta em segundo plano atualiza a contagem
  do Discord. Falhas preservam o último valor e respeitam o intervalo de
  atualização de 120 segundos. Na primeira consulta, a contagem pode ser
  `null` até a atualização terminar. O frontend evita consultar o status
  periodicamente enquanto a página está oculta.
- Corrigida a transição dos itens dos menus para que o foco pelo teclado
  não dependa de uma transição de visibilidade. O aviso de carregamento
  é removido ao terminar, evitando texto residual no idioma anterior.
- Atualizadas as versões dos recursos para renovar o cache dos visitantes.

## Medição

Edge/Playwright, contextos novos, viewport 1440 × 950, densidade 1,
cinco segundos de observação por página, mesma origem local de produção.
Requisições de escrita foram interceptadas. Os números incluem os recursos
registrados pela API de performance do navegador nesse intervalo.

| Página | Antes, bytes transferidos | Depois, bytes transferidos | Recursos antes/depois |
| --- | ---: | ---: | ---: |
| Início | 1.284.519 | 1.069.723 | 41 / 38 |
| Personagens | 1.711.613 | 1.496.817 | 188 / 185 |
| Samuh | 1.205.952 | 991.156 | 109 / 106 |
| Explorador | 1.729.688 | 1.514.892 | 125 / 122 |

A redução foi de aproximadamente 17% no início e 18% no Samuh.
A imagem principal selecionada nesse ambiente passou de 311.580 para
152.710 bytes. Em telas de maior densidade, o navegador pode continuar
selecionando a imagem maior para preservar a definição.

Essa comparação demonstra redução de tráfego inicial; não é uma garantia
de melhora equivalente no tempo de carregamento. Rede, caches, consultas
externas e o dispositivo do visitante também afetam o resultado.

## Validação

- 39 testes Python das rotas e do status: resposta sem esperar o Discord,
  consulta única em andamento, preservação do cache e recuperação de falha.
- Testes de navegador: início (7), Samuh (21), Explorador/Arena (10),
  navegação geral (19), ferramentas (11), otimizador (7), regressões
  complementares (9) e carregamento sob demanda (4).
- Links diretos, troca de aba durante download lento, falha com nova
  tentativa, navegação por teclado e retorno de inglês para português.
- Quatro páginas medidas sem erros de JavaScript; site público e rotas
  essenciais respondendo HTTP 200 após a aplicação.
- Reiniciado somente o worker do painel pelo supervisor sem console;
  o processo do bot foi preservado e `/api/status` confirmou `online: true`.
- JSON do Samuh preservado: SHA-256
  `44A89104C40C4B3174DFCB979432C5C5F5ED4D3FA6CD85A2D7DD032BD10CCA82`.

As medições detalhadas estão em `scratch/site-perf-before.json` e
`scratch/site-perf-after.json`; o coletor é `scratch/measure_site.cjs`.
Os testes de navegador funcionais usam o servidor isolado
`python tests/test_site.py --serve`, na porta 18711.
