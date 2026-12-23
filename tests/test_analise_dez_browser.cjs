// Regressões da análise de 23/12/2026 nas telas: busca de herói da tela inicial
// digitada tecla a tecla, menu com uma ficha aberta, rolagem ao trocar de aba e
// modelo do Tier Maker por cima de uma lista montada. As do otimizador estão em
// test_otimizador_browser.cjs.
// Usa Playwright contra o servidor isolado de testes (SITE_TEST_URL), nunca o
// site no ar.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const heroiSemFicha = {automatico:{avg_atk:1000}, edicao:{}, efetivo:null, card:{}, ficha:null};

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  async function test(name, run) {
    const context = await browser.newContext({viewport:{width:1366, height:800}});
    const p = await context.newPage();
    p.setDefaultTimeout(15000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    for (const rota of ['status', 'presenca']) await p.route(`**/api/${rota}`, r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    try {
      await run(p);
      assert.deepEqual(errors, [], `erros de JavaScript em ${name}`);
      console.log('OK', name); passed++;
    } finally { await context.close(); }
  }
  async function abrir(p, destino) {
    await p.goto(base + destino, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
  }
  const caminho = p => decodeURIComponent(new URL(p.url()).pathname);
  const menu = (p, g) => p.evaluate(g => document.querySelector(`.guia[data-g="${g}"]`).click(), g);
  const rolagem = p => p.evaluate(() => document.querySelector('main').scrollTop);

  try {
    /* ---------------- tela inicial ---------------- */
    await test('início: o nome exato é o primeiro da busca, nos dois idiomas, e o Enter abre ele', async p => {
      await abrir(p, '/');
      for (const idioma of ['pt', 'en']) {
        await p.evaluate(l => trocarIdioma(l), idioma);
        const errados = await p.evaluate(() => {
          const campo = document.querySelector('#home-hero-search'), erros = [];
          for (const h of window.herois) {
            const mostrado = nomeHeroi(h.nome);
            campo.value = mostrado; campo.dispatchEvent(new Event('input'));
            const primeiro = document.querySelector('.search-result')?.dataset.homeDestination.slice(11);
            if (primeiro !== h.nome && nomeHeroi(primeiro || '') !== mostrado) erros.push([mostrado, primeiro]);
          }
          campo.value = ''; campo.dispatchEvent(new Event('input'));
          return erros;
        });
        assert.deepEqual(errados, [], idioma);
      }
      await p.route('**/api/heroi/Ras', r => json(r, heroiSemFicha));
      await p.locator('#home-hero-search').click();
      await p.locator('#home-hero-search').pressSequentially('Ras', {delay:15});
      await p.keyboard.press('Enter');
      await p.waitForURL('**/personagem/Ras');
    });

    /* ---------------- menu e rolagem ---------------- */
    await test('clicar no menu da própria aba com um item aberto volta à lista', async p => {
      await p.route('**/api/heroi/Belian', r => json(r, heroiSemFicha));
      await abrir(p, '/personagem/Belian');
      await p.waitForFunction(() => !document.querySelector('#detalhe').classList.contains('oculto'));
      await menu(p, 'personagens');
      await p.waitForURL('**/personagens');
      assert(await p.locator('#painel-personagens').isVisible());
      assert(await p.locator('#detalhe').isHidden());

      await p.goto(base + '/artefato/efw31', {waitUntil:'domcontentloaded'});
      await p.locator('#art-detalhe').waitFor();
      await menu(p, 'artefatos');
      await p.locator('#art-grade').waitFor();
      assert.equal(caminho(p), '/artefatos');
      assert(await p.locator('#art-detalhe').isHidden());
      // na lista, o clique continua não fazendo nada
      const antes = await p.evaluate(() => history.length);
      await menu(p, 'artefatos');
      assert.equal(await p.evaluate(() => history.length), antes);
    });
    await test('nota aberta: clicar em Notas no menu volta à lista de notas', async p => {
      await p.route(/\/api\/notas\?/, r => json(r, {total:1, pagina:1, tem_mais:false, itens:[{id:7, titulo:'Nota', resumo:'', rotulo:'Update', data:'2026-12-01'}]}));
      await p.route('**/api/notas/7*', r => json(r, {id:7, titulo:'Nota', html:'<p>Texto da nota</p>', data:'2026-12-01'}));
      await abrir(p, '/nota-7');
      await p.locator('#notas-artigo').waitFor();
      await menu(p, 'notas');
      await p.locator('#notas-lista').waitFor();
      assert(await p.locator('#notas-artigo').isHidden());
    });
    await test('sair da nota para outra aba e voltar pelo navegador devolve o lugar na lista de notas', async p => {
      const itens = Array.from({length:40}, (_, i) => ({id:100 + i, titulo:`Nota ${i}`, resumo:'Resumo', rotulo:'Update', data:'2026-12-01'}));
      await p.route(/\/api\/notas\?/, r => json(r, {total:40, pagina:1, tem_mais:false, itens}));
      await p.route(/\/api\/notas\/\d+/, r => json(r, {id:122, titulo:'Nota 22', html:'<p>Texto</p>', data:'2026-12-01'}));
      await abrir(p, '/notas');
      await p.waitForFunction(() => { const m = document.querySelector('main'); m.scrollTop = 1500; return m.scrollTop === 1500; });
      await p.evaluate(() => abrirNota(122));
      await p.waitForURL('**/nota-122');
      await menu(p, 'personagens');
      await p.waitForURL('**/personagens');
      await p.goBack(); await p.locator('#notas-artigo').waitFor();
      await p.goBack(); await p.locator('#notas-lista').waitFor();
      await p.waitForFunction(() => document.querySelector('main').scrollTop === 1500);
    });
    await test('trocar de aba abre a nova no topo; voltar de um item devolve o lugar na lista', async p => {
      await p.route(/\/api\/heroi\/[^/]+$/, r => json(r, heroiSemFicha));
      await abrir(p, '/personagens');
      await p.locator('#painel-personagens').waitFor();
      await menu(p, 'artefatos');                       // já visitada: a segunda abertura chega cheia
      await p.waitForFunction(() => document.querySelector('main').scrollHeight > 4000);
      await menu(p, 'personagens');
      await p.waitForFunction(() => { const m = document.querySelector('main'); m.scrollTop = 3000; return m.scrollTop === 3000; });
      await menu(p, 'artefatos');
      assert.equal(await rolagem(p), 0);
      await p.waitForTimeout(300);
      assert.equal(await rolagem(p), 0);
      await menu(p, 'personagens');
      assert.equal(await rolagem(p), 0);
      await p.waitForFunction(() => { const m = document.querySelector('main'); m.scrollTop = 2500; return m.scrollTop === 2500; });
      await p.evaluate(() => abrirHeroi('Belian'));
      await p.locator('#voltar').click();
      await p.waitForFunction(() => document.querySelector('main').scrollTop === 2500);
    });

    /* ---------------- Tier Maker ---------------- */
    await test('trocar de modelo no Tier Maker pergunta antes de tirar os heróis já colocados', async p => {
      await abrir(p, '/tiermaker');
      await p.locator('#tm-grade-pool .tm-card-heroi').first().waitFor();
      const perguntas = [];
      let aceitar = false;
      p.on('dialog', d => { perguntas.push(d.message()); return aceitar ? d.accept() : d.dismiss(); });
      const colocados = () => p.locator('#tm-tabela-tiers .tm-card-heroi').count();
      const modelo = async () => { await p.locator('#tm-btn-modelos').click(); await p.locator('[data-modelo="rta"]').click(); };
      await modelo();
      assert.equal(perguntas.length, 0, 'linhas vazias não perguntam');
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').first().click();
      assert.equal(await colocados(), 1);
      await modelo();
      assert.equal(perguntas.length, 1);
      assert.equal(await colocados(), 1, 'recusar mantém a lista');
      aceitar = true;
      await modelo();
      assert.equal(await colocados(), 0);
      await p.evaluate(() => trocarIdioma('en'));
      assert.match(await p.evaluate(() => T('Trocar de modelo tira das linhas os heróis que você já colocou. Continuar?')), /^Switching templates/);
    });
    console.log(`${passed} regressões da análise de dezembro passaram.`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
