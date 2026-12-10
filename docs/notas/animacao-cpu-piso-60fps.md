# CPU da animação a 60 FPS

> A 60 FPS a CPU da animação Spine é quase toda custo fixo do navegador; otimizar o desenho não rende mais. Taka decidiu manter assim em 03/11/2026.

Em 03/11/2026 o desenho ficou fixo em 60 FPS (`renderizarAte60` em `static/spine-stage.js`), com pausa global, pausa sem foco/aba oculta, e foi publicado no servidor.

Medição (Edge, RTX 4060, tela de 60 Hz simulada, CPU ms/s): personagem 158–161; sem desenhar o personagem 141–149; canvas WebGL vazio só limpando a 60 FPS ~95. Ou seja, ~60% é o preço fixo de apresentar 60 quadros/s. Spine já faz só 5–8 drawElements e 55–88 KB por quadro. Desligar `preserveDrawingBuffer`, tirar o border-radius do canvas e acordar menos vezes em 165 Hz não mudaram nada mensurável. `preserveDrawingBuffer` é necessário para a calibração (`perfilDesenho` lê os pixels).

**Why:** o Taka pediu mais redução em monitor de 60 Hz "sem perder qualidade"; mostrei que só sobra trocar qualidade (30 FPS no idle ou pausa automática após inatividade) e ele escolheu deixar como está.
**How to apply:** não gastar outra rodada otimizando o renderizador. Se o assunto voltar, as únicas alavancas reais são as duas trocas acima. Scripts de bancada desta sessão eram temporários (não estão no repo); `tests/benchmark_spine_browser.cjs` serve para comparar com `SPINE_BASELINE`.
