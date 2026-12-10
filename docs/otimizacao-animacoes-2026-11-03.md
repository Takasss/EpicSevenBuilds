# Animações dos personagens — 03/11/2026

## Comportamento final

O desenho é **fixo em 60 FPS** em qualquer monitor (60/75/120/144/165/240 Hz).
Os callbacks de `requestAnimationFrame` que caem fora da grade de 16,7 ms são
pulados, com 2 ms de folga para a oscilação do vsync; em 144 Hz o desenho
alterna 2 e 3 atualizações da tela e a média fecha em 60. Monitor de 60 Hz
desenha toda atualização. A velocidade do movimento usa tempo real.

A animação também para em segundo plano: outra aba, janela minimizada
(`visibilitychange`) e janela sem foco, mesmo visível atrás de outro programa
ou em outro monitor (`blur`/`focus` + `document.hasFocus()`). Foco num iframe
da própria página, como o player da live, não conta como saída.

**Pausar animações / Retomar animações** vale para todos os personagens, trajes,
Samuh e visualizador ampliado. A escolha fica no `localStorage`, chave
`personagens-animacoes-pausadas`, e sincroniza outras abas do site. Sem acesso
ao armazenamento, funciona durante a visita. Sem escolha explícita, respeita
movimento reduzido do sistema. Pausa cancela o loop e conserva o último quadro;
resize pode redesenhar a mesma pose uma vez. A pausa local do cartão coberto
pelo modal continua independente. Vídeos/cenas de habilidades abertos na galeria
mantêm seus próprios controles.

## Correções

- O catálogo escondido mantinha aproximadamente 1.100 imagens no
  `IntersectionObserver`, recalculadas a cada quadro do personagem. O perfil
  registrou cerca de 200 ms dessas verificações em cinco segundos; desconectar
  a grade oculta reduziu para cerca de 43 ms. `public.js` agora observa somente
  imagens de painéis visíveis e retoma ao voltar às grades, preservando retratos
  já carregados. Inclui grades de Personagens, Explorador e Artefatos.
- O canvas acompanha a densidade real entre 1× e 2×, mantendo mipmaps. Tela 1×
  deixa de usar supersampling; tela 2× mantém a resolução anterior.
- Atributos/uniformes da GPU e configuração de vértices são reutilizados por
  programa, com VAOs em WebGL2. Perda/restauração de contexto invalida os caches.
  A instância recuperada usa a configuração original dos vértices, também
  usada em WebGL1, para compatibilidade com os drivers testados.
- Anexos com alfa exatamente zero são omitidos somente durante o desenho,
  restaurados imediatamente sem apagar deformações nem remover máscaras de
  clipping ou slots de fim. A animação continua atualizando todos os anexos.
- Não se atualiza a linha de tempo invisível nem se executa o passe de depuração
  desligado. Viewport não recebe repetidamente a mesma configuração.
- Redimensionamentos são agrupados no próximo quadro, fora da entrega do
  `ResizeObserver`, evitando ciclos de notificações no WebKit. Um palco pausado
  redesenha a mesma pose uma vez quando o tamanho muda.

Adaptações em `static/spine-stage.js`; runtime de terceiros não alterado.
O enquadramento permanece compatível. A primeira abertura ainda baixa arquivos
e mede o idle para enquadrar; o cache evita repetir essa calibração.

## Teto de 60 FPS (medido depois)

Edge 156, monitor de 165 Hz, mesmo benchmark, comparando o código final com
e sem o teto (`SPINE_BASELINE` com o corte desligado):

| Personagem | FPS | Thread principal | CPU dos processos do navegador |
| --- | --- | --- | --- |
| Rhan | 164,9 → 59,9 | 71,9 → 42,7 ms/s (−41%) | 289,6 → 155,6 ms/s (−46%) |
| Yufine Abissal | 164,9 → 60,0 | 83,2 → 42,8 ms/s (−49%) | 319,1 → 158,5 ms/s (−50%) |

Em monitor de 60 Hz o teto não muda nada; o ganho vem só de telas mais rápidas.

## Medições sem reduzir FPS

Windows, RTX 4060, viewport 1440×1000, densidade 1×, rigs reais. Navegadores
headless com perfis temporários, seis segundos por amostra após carregamento,
medidos em sequência sem suítes concorrentes. Scripts antigos são interceptados
somente no navegador de teste.

| Navegador | Personagem | FPS antes → depois | Thread principal antes → depois | Redução |
| --- | --- | --- | --- | --- |
| Edge 156.0.4314.58 | Rhan | 164,9 → 164,9 | 106,5 → 70,6 ms/s | 33,7% |
| Edge | Yufine Abissal | 164,8 → 164,7 | 114,4 → 77,3 ms/s | 32,4% |
| Chrome 156.0.8078.80 | Rhan | 164,8 → 164,8 | 100,3 → 65,0 ms/s | 35,2% |
| Chrome | Yufine Abissal | 164,9 → 164,8 | 110,6 → 86,0 ms/s | 22,3% |
| Brave 1.98.63 / Chromium 156 | Rhan | 164,9 → 164,8 | 108,0 → 67,3 ms/s | 37,7% |
| Brave | Yufine Abissal | 164,8 → 164,8 | 113,1 → 76,5 ms/s | 32,3% |

No Firefox de testes 140.0.2, sem a métrica CDP da thread principal, o tempo de
desenho por quadro caiu 27,6% em Rhan e 36,2% em Yufine Abissal. A cadência
headless variou: Rhan 77,0 → 77,3 FPS; Yufine 92,1 → 77,3 FPS. Essa medição não
demonstra 144 FPS no Firefox; o teste funcional confere que o palco acompanha
os callbacks que o navegador efetivamente fornece.

Pausado: **zero novos desenhos** nos quatro navegadores.

`TaskDuration` mede a thread principal, não a CPU total do computador. Também
foi amostrada a soma da CPU dos processos Chromium: ganho de 9,1–14,8% no Edge,
de **−3,4 a 33,3%** no Chrome e de 11,7–32,7% no Brave. Uma amostra Chrome/Yufine
não reduziu CPU total, apesar de reduzir a thread principal. Amostras curtas
variam com processos auxiliares, personagem e hardware; alta frequência
continua exigindo mais trabalho que 60 ou 30 FPS.

Brave não estava instalado: foi usado o
[ZIP oficial 1.98.63](https://github.com/brave/brave-browser/releases/tag/v1.98.63),
com SHA-256 conferido e perfil temporário. Não houve instalação nem alteração
de perfis pessoais. Resultados e traços estão em `scratch/animation-performance/`,
ignorado pelo Git.

## Verificação e reprodução

Validação final: Edge **11/11**; Chrome, Brave, Firefox, Chromium e WebKit
**9/9 cada**. O WebKit é o motor fornecido pelo Playwright para testes no
Windows, não uma instalação do Safari. A frequência observada no teste
funcional foi aproximadamente 165 FPS no Chrome, Edge e Brave,
115 no Firefox, 60 no Chromium de testes e 40 no WebKit. Em todos, o desenho
acompanhou o `requestAnimationFrame` disponível, sem limitar artificialmente.

Regressões aprovadas: Builds 21/21, Samuh 21/21, site 19/19,
desempenho do site 4/4 e backend do site 43/43.

Servidor isolado: `python tests/test_site.py --serve`.

- `node tests/test_spine_performance_browser.cjs`: teto de 60 FPS, pausa, foco da janela,
  persistência, modal, heróis, Samuh, idioma, abas, invisibilidade, resize 2×,
  cache, storage bloqueado, imagens da lista e restauração de contexto.
  No Edge também compara pixels de seis rigs em oito poses com o renderizador
  original e testa WebGL1. A comparação usa cor premultiplicada e tolerância
  mínima de arredondamento nas bordas MSAA; não exige hashes idênticos.
- `node tests/benchmark_spine_browser.cjs`: comparação opcional;
  `SPINE_BASELINE` e `PUBLIC_BASELINE` apontam para cópias anteriores dos scripts.
  Saída: `scratch/animation-performance/native-<navegador>.json`.
- `TEST_BROWSER`: msedge, chrome, brave, firefox, chromium ou webkit.
  `TEST_BROWSER_EXECUTABLE` seleciona o executável do Brave;
  `PLAYWRIGHT_MODULE` permite usar a instalação compatível de testes.
- Regressões: `test_builds_browser.cjs`, `test_samuh_browser.cjs`,
  `test_site_browser.cjs`, `test_site_performance_browser.cjs` e
  `python -m unittest tests.test_site -q`.

As medições anteriores limitadas a 30 FPS foram substituídas por estas.
