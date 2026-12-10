// Regressões do Tier Maker. SITE_TEST_URL deve apontar para um servidor de testes.
// Requer Playwright. Rode da raiz do projeto: node tests/test_tiermaker_browser.cjs
// Tudo acontece em localStorage do navegador de teste; nada é gravado no servidor.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const XSS = '<img src=x onerror="window.__xss=1">';

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  async function test(name, run, opcoes={}) {
    const context = await browser.newContext(Object.assign({viewport:{width:1280,height:900}}, opcoes));
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.on('dialog', d => d.accept());
    await p.route('**/api/status', r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    await p.route(/\/api\/notas\?/, r => json(r, {itens:[], notas:[], tem_mais:false}));
    try {
      await run(p, context);
      assert.deepEqual(errors, [], `erros de JavaScript em ${name}`);
      console.log('OK', name); passed++;
    } finally { await context.close(); }
  }
  // grava o que o Tier Maker lê do localStorage e só então abre a aba
  async function abrir(p, {draft, salvas, idioma}={}) {
    await p.goto(base + '/', {waitUntil:'domcontentloaded'});
    await p.evaluate(([d, s, i]) => {
      localStorage.removeItem('e7_tiermaker_draft');
      localStorage.removeItem('e7_tiermaker_salvas');
      if (d) localStorage.setItem('e7_tiermaker_draft', JSON.stringify(d));
      if (s) localStorage.setItem('e7_tiermaker_salvas', JSON.stringify(s));
      if (i) localStorage.setItem('idioma', i);
    }, [draft, salvas, idioma]);
    await p.goto(base + '/?t=' + Date.now() + '#tiermaker', {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
    await p.waitForSelector('#tm-grade-pool .tm-card-heroi');
  }
  const rascunho = p => p.evaluate(() => JSON.parse(localStorage.getItem('e7_tiermaker_draft') || 'null'));
  const corLinha = p => p.evaluate(() => document.querySelector('.tm-rotulo-tier').style.backgroundColor);
  const ranEm = tiers => ({titulo:'T', modo:'linhas', tiers});

  try {
    await test('cor da paleta: só vale ao confirmar e o seletor custom sobrevive', async p => {
      await abrir(p, {draft: ranEm([{id:'a', nome:'A', cor:'#ffbf7f', itens:[]}])});
      const original = await corLinha(p);
      const cancelar = {
        'X': () => p.locator('#tm-linha-fechar').click(),
        'Esc': () => p.keyboard.press('Escape'),
        'fora': () => p.locator('#tm-modal-linha').click({position:{x:4, y:4}}),
      };
      for (const [nome, fechar] of Object.entries(cancelar)) {
        await p.locator('.tm-rotulo-tier').first().click();
        await p.locator('.tm-cor-circulo').nth(3).click();      // lançava TypeError
        assert.equal(await p.locator('#tm-input-cor-custom').count(), 1, 'seletor custom destruído');
        await fechar();
        assert.equal(await corLinha(p), original, `cor mudou ao cancelar com ${nome}`);
        assert.equal((await rascunho(p)).tiers[0].cor, '#ffbf7f', `rascunho mudou com ${nome}`);
      }
      await p.locator('.tm-rotulo-tier').first().click();
      const escolhida = await p.locator('.tm-cor-circulo').nth(3).evaluate(e => e.dataset.cor);
      await p.locator('.tm-cor-circulo').nth(3).click();
      assert.equal(await p.locator('#tm-input-cor-custom').inputValue(), escolhida);
      await p.locator('#tm-linha-salvar').click();
      assert.notEqual(await corLinha(p), original);
      assert.equal((await rascunho(p)).tiers[0].cor.toLowerCase(), escolhida);
    });

    await test('nome do tier e da lista salva entram como texto, não como HTML', async p => {
      await abrir(p, {
        draft: ranEm([{id:'x', nome:XSS, cor:'#ffff7f', itens:[]}]),
        salvas: [{id:'s1', nome:XSS, data:'01/01/2026 10:00',
                  estado:{titulo:'x', tiers:[{id:'x', nome:'S', cor:'#fff', itens:[]}]}}],
      });
      const heroi = await p.locator('#tm-grade-pool .tm-card-heroi').first().getAttribute('data-heroi');
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      assert((await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').first().textContent()).includes('<img'));
      await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').first().click();
      await p.locator(`#tm-tabela-tiers .tm-card-heroi[data-heroi="${heroi}"]`).click();
      assert((await p.locator('#tm-select-mover-tier option').first().textContent()).includes('<img'));
      await p.locator('#tm-heroi-fechar').click();
      await p.locator('#tm-btn-gerenciar-salvas').click();
      assert((await p.locator('#tm-lista-salvas-container b').first().textContent()).includes('<img'));
      await p.waitForTimeout(300);
      assert.equal(await p.evaluate(() => window.__xss), undefined, 'HTML do nome foi executado');
      assert.equal(await p.locator('#tm-lista-salvas-container img, #tm-popup-rapido-botoes img').count(), 0);
    });

    await test('modelo de RTA não duplica o prefixo "Tier"; XY traduzido em inglês', async p => {
      await abrir(p, {idioma:'en'});
      await p.locator('#tm-btn-modelos').click();
      await p.locator('[data-modelo="rta"]').click();
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      const rotulos = await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').allTextContents();
      assert(rotulos.some(t => t.trim() === 'Tier S+'), JSON.stringify(rotulos));
      assert(!rotulos.some(t => /Tier\s+Tier/i.test(t)), JSON.stringify(rotulos));
      await p.keyboard.press('Escape');
      await p.locator('#tm-btn-modo-xy').click();
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      assert.equal((await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').textContent()).trim(), '+ Add to XY Chart');
      assert.equal(await p.evaluate(() => T('Cor personalizada')), 'Custom color');
      assert.equal(await p.evaluate(() => T('Nota:')), 'Note:');
      assert.equal(await p.evaluate(() => T('Tentar de novo')), 'Try again');
      assert.equal(await p.evaluate(() => T('Carregando…')), 'Loading…');
    });

    await test('carregar lista salva antiga atualiza o título e não quebra', async p => {
      const antiga = {id:'s1', nome:'Antiga', data:'01/01/2020 10:00',
        estado:{titulo:'Titulo Antigo', tiers:[{id:'a', nome:'S', cor:'#ff0000', itens:[]}]}};
      await abrir(p, {draft: ranEm([{id:'z', nome:'Z', cor:'#00ff00', itens:[]}]), salvas:[antiga]});
      await p.locator('#tm-btn-gerenciar-salvas').click();
      await p.locator('#tm-lista-salvas-container button', {hasText: /Carregar/}).click();
      assert.equal(await p.locator('#tm-titulo-input').inputValue(), 'Titulo Antigo');
      assert.equal(await p.locator('.tm-linha-tier').count(), 1);
      await p.locator('#tm-btn-modo-xy').click();                 // xy/configs/comentarios completados
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').click();
      assert.equal(await p.locator('.tm-xy-item').count(), 1);
      assert.equal((await rascunho(p)).titulo, 'Titulo Antigo');
    });

    await test('rascunho com tiers vazio é respeitado no reload', async p => {
      await abrir(p, {draft: {titulo:'Vazia', modo:'linhas', tiers:[]}});
      assert.equal(await p.locator('.tm-linha-tier').count(), 0);
      assert.equal(await p.locator('#tm-titulo-input').inputValue(), 'Vazia');
    });

    await test('exportar PNG: contraste pelo hex, sem depender de atributo inexistente', async p => {
      await abrir(p, {draft: ranEm([
        {id:'a', nome:'PASTEL', cor:'#ffff7f', itens:[]},
        {id:'b', nome:'ESCURO', cor:'#222222', itens:[]},
      ])});
      await p.evaluate(() => {
        window.__ft = [];
        const f = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (t, ...r) { window.__ft.push([String(t), this.fillStyle]); return f.call(this, t, ...r); };
      });
      const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('#tm-btn-exportar-img').click()]);
      assert(dl.suggestedFilename().endsWith('.png'));
      const ft = await p.evaluate(() => window.__ft);
      assert.deepEqual(ft.find(x => x[0] === 'PASTEL')[1], '#111827', 'texto claro sobre pastel');
      assert.deepEqual(ft.find(x => x[0] === 'ESCURO')[1], '#ffffff');
      assert.equal(await p.evaluate(() => tmCorContraste('rgb(255, 255, 127)')), '#111827');
      assert.equal(await p.evaluate(() => tmCorContraste('rgb(34, 34, 34)')), '#ffffff');
    });

    await test('exportar PNG no modo XY desenha o gráfico, não a tabela de linhas', async p => {
      await abrir(p, {draft: {titulo:'Gráfico', modo:'xy',
        tiers:[{id:'a', nome:'LINHAVAZIA', cor:'#ffff7f', itens:[]}],
        xy:{rotulos:{esq:'ESQ', dir:'DIR', topo:'TOPO', fundo:'FUNDO'}, itens:[]}}});
      const nomes = await p.evaluate(() => herois.slice(0, 2).map(h => h.nome));
      await p.evaluate(ns => {
        tmEstado.xy.itens = [{heroi: ns[0], x: 25, y: 75}, {heroi: ns[1], x: 80, y: 20}];
        window.__ft = []; window.__di = 0;
        const f = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (t, ...r) { window.__ft.push(String(t)); return f.call(this, t, ...r); };
        const d = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = function (...a) { window.__di++; return d.apply(this, a); };
      }, nomes);
      const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('#tm-btn-exportar-img').click()]);
      const ft = await p.evaluate(() => window.__ft);
      for (const t of ['ESQ', 'DIR', 'TOPO', 'FUNDO']) assert(ft.includes(t), `faltou o eixo ${t}: ${ft}`);
      assert(!ft.includes('LINHAVAZIA'), 'a tabela de linhas foi desenhada');
      assert.equal(await p.evaluate(() => window.__di), 2, 'uma imagem por ponto');
      const png = fs.readFileSync(await dl.path());
      assert.equal(png.readUInt32BE(16), 2120);                    // 1060 * 2
      assert.equal(png.readUInt32BE(20), (24 + 80 + 652 + 40 + 24) * 2);
    });

    await test('arrastar com o mouse no XY continua funcionando', async p => {
      await abrir(p, {draft: {titulo:'x', modo:'xy', tiers:[], xy:{rotulos:{}, itens:[]}}});
      const nome = await p.evaluate(() => herois[0].nome);
      await p.evaluate(n => { tmEstado.xy.itens = [{heroi:n, x:50, y:50}]; tmRenderizar(); }, nome);
      const board = await p.locator('#tm-xy-board').boundingBox();
      await p.locator('.tm-xy-item .tm-card-heroi').dragTo(p.locator('#tm-xy-board'),
        {targetPosition:{x: board.width * 0.2, y: board.height * 0.8}});
      const it = (await rascunho(p)).xy.itens[0];
      assert(Math.abs(it.x - 20) <= 3 && Math.abs(it.y - 80) <= 3, JSON.stringify(it));
    });

    const celular = {viewport:{width:390, height:844}, hasTouch:true, isMobile:true};
    await test('celular: barra alcançável, tabuleiro XY utilizável e arrasto por toque', async (p, ctx) => {
      await abrir(p, {draft: {titulo:'x', modo:'xy', tiers:[], xy:{rotulos:{}, itens:[]}}});
      const nome = await p.evaluate(() => herois[0].nome);
      await p.evaluate(n => { tmEstado.xy.itens = [{heroi:n, x:50, y:50}]; tmRenderizar(); }, nome);
      const barra = await p.evaluate(() => {
        const b = document.querySelector('.tm-barra-topo');
        const ids = ['tm-btn-modo-linhas', 'tm-btn-modo-xy', 'tm-btn-exportar-img', 'tm-btn-gerenciar-salvas', 'tm-btn-limpar'];
        return {sw: b.scrollWidth, cw: b.clientWidth,
                fora: ids.filter(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5; })};
      });
      assert(barra.sw <= barra.cw, `barra rola: ${barra.sw} > ${barra.cw}`);
      assert.deepEqual(barra.fora, []);
      const board = p.locator('#tm-xy-board');
      await board.scrollIntoViewIfNeeded();
      const caixa = await board.boundingBox();
      assert(caixa.height >= 320, `tabuleiro com ${caixa.height}px`);
      assert(caixa.width <= 390);

      const cdp = await ctx.newCDPSession(p);
      const card = await p.locator('.tm-xy-item .tm-card-heroi').boundingBox();
      const x0 = card.x + card.width / 2, y0 = card.y + card.height / 2;
      const x1 = caixa.x + caixa.width * 0.25, y1 = caixa.y + caixa.height * 0.7;
      await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x:x0, y:y0}]});
      for (let i = 1; i <= 8; i++) {
        await cdp.send('Input.dispatchTouchEvent', {type:'touchMove',
          touchPoints:[{x: x0 + (x1 - x0) * i / 8, y: y0 + (y1 - y0) * i / 8}]});
      }
      await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
      await p.waitForTimeout(200);
      const it = (await rascunho(p)).xy.itens[0];
      assert(Math.abs(it.x - 25) <= 4 && Math.abs(it.y - 70) <= 4, `posição ${JSON.stringify(it)}`);
      assert(await p.locator('#tm-modal-heroi.oculto').count() === 1, 'o arrasto abriu o modal do herói');
    }, celular);

    await test('celular estreito 360x640: tabuleiro não é espremido', async p => {
      await abrir(p, {draft: {titulo:'x', modo:'xy', tiers:[], xy:{rotulos:{}, itens:[]}}});
      const h = await p.locator('#tm-xy-board').evaluate(e => e.getBoundingClientRect().height);
      assert(h >= 320, `tabuleiro com ${h}px`);
      const ov = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(ov <= 0, `overflow horizontal de ${ov}px`);
    }, {viewport:{width:360, height:640}, hasTouch:true, isMobile:true});

    await test('modal do seletor de GvG: trilhas não colapsam no celular', async p => {
      await p.goto(base + '/#inicio', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0);
      const r = await p.evaluate(() => {
        const g = document.getElementById('gvg-seletor-grade');
        g.innerHTML = window.herois.slice(0, 40).map(h => `<button type="button" class="gvg-picker-item"><img src="${h.icone}"><span>${h.nome}</span></button>`).join('');
        document.getElementById('gvg-modal-seletor').classList.remove('oculto');
        return [...g.children].map(b => {
          const im = b.querySelector('img').getBoundingClientRect(), sp = b.querySelector('span').getBoundingClientRect();
          return {h: b.getBoundingClientRect().height, sobrepoe: im.bottom > sp.top + 1};
        });
      });
      assert(r.every(x => x.h > 60 && !x.sobrepoe), JSON.stringify(r.slice(0, 3)));
      assert.equal(await p.locator('#gvg-modal-seletor [role="dialog"][aria-modal="true"]').count(), 1);
    }, celular);
  } finally {
    await browser.close();
  }
  console.log(`${passed} testes do Tier Maker passaram`);
})().catch(e => { console.error(e); process.exit(1); });
