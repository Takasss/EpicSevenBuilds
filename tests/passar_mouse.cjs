// Passar o mouse num elemento só depois que ele parou de se mexer.
// Usado pelos testes de navegador que abrem um cartão no hover.
//
// Antes do hover, o Playwright confere se a caixa do elemento ficou igual em
// dois quadros. Se ele ainda se mexe (transição de :hover, conteúdo que entrou
// acima dele), a ação tenta de novo, e da segunda tentativa em diante força
// scrollIntoView (block "end", depois "center", depois "start"). A rolagem
// forçada dispara um evento scroll, e o site fecha os cartões de hover a cada
// scroll. Se esse evento chega logo depois do pointerenter, o cartão que ia
// abrir é cancelado, e o teste falha só de vez em quando.
//
// Esperar a caixa ficar igual por alguns quadros faz a primeira tentativa do
// Playwright passar, sem rolagem forçada. A espera também deixa sair, antes do
// hover, o evento scroll de uma rolagem recente (da página ou de um
// scrollIntoViewIfNeeded do próprio teste).

async function esperarParado(alvo, {quadros = 3, limite = 3000} = {}) {
  await alvo.evaluate((el, {quadros, limite}) => new Promise((pronto, falhou) => {
    let antes = '', iguais = 0;
    const prazo = setTimeout(() => falhou(new Error(`o elemento não parou em ${limite} ms`)), limite);
    const quadro = () => {
      const r = el.getBoundingClientRect(), agora = [r.x, r.y, r.width, r.height].join();
      iguais = agora === antes ? iguais + 1 : 0;
      antes = agora;
      if (iguais >= quadros) { clearTimeout(prazo); pronto(); }
      else requestAnimationFrame(quadro);
    };
    requestAnimationFrame(quadro);
  }), {quadros, limite});
}

async function passarMouse(alvo, opcoes) {
  await esperarParado(alvo, opcoes);
  await alvo.hover();
}

module.exports = {esperarParado, passarMouse};
