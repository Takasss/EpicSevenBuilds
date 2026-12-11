// Runs against the isolated test server (tests/test_site.py). Player APIs are mocked.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const key = 'e7_rta_favoritos_v1';
const players = [
  {nome:'Samuhrado', world_code:'world_eu', servidor:'Europe'},
  {nome:'Samuhrado', world_code:'world_global', servidor:'Global'},
];
(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  async function test(name, run, width=1440) {
    const context = await browser.newContext({viewport:{width,height:1000}});
    const errors = [];
    context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
    await context.route('**/api/status', r => r.fulfill({json:{online:false}}));
    await context.route('**/api/live', r => r.fulfill({json:{online:null}}));
    await context.route('**/api/jogadores/busca?*', r => r.fulfill({json:{total:2,jogadores:players,servidores_indisponiveis:[]}}));
    await context.route('**/api/jogador/**', r => r.fulfill({status:404,json:{erro:'No matches in test fixture'}}));
    try { await run(await context.newPage(), context); assert.deepEqual(errors, []); passed++; console.log('OK', name); }
    finally { await context.close(); }
  }
  async function home(p, hash='#jogador') {
    await p.goto(base+'/'+hash, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
    await p.locator('#rta-favoritos').waitFor();
  }
  async function search(p) {
    await p.locator('#rta-busca-nome').fill('Samuhrado');
    await p.waitForFunction(() => document.querySelectorAll('#rta-busca-resultados .rta-perfil-atalho').length === 2);
  }
  const saved = p => p.locator('#rta-favoritos-lista .rta-perfil-atalho');
  try {
    await test('HTML anterior não interrompe busca, navegação ou troca de idioma', async p => {
      await p.route(base+'/', async r => {
        const response = await r.fetch();
        const html = (await response.text())
          .replace(/<section id="rta-favoritos"[\s\S]*?<\/section>/, '')
          .replace(/<button id="rta-perfil-favorito"[^>]*><\/button>/, '');
        await r.fulfill({response, body:html});
      });
      await p.goto(base+'/#jogador', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0);
      await search(p);
      assert.equal(await p.locator('#rta-busca-resultados .rta-favorito-toggle').count(), 0);
      await p.locator('#rta-busca-resultados .rta-perfil-abrir').first().click();
      await p.locator('#jog-erro:not(.oculto)').waitFor();
      assert.equal(await p.locator('#jog-titulo').textContent(), 'Samuhrado');
      await p.evaluate(() => trocarIdioma('en'));
    });
    await test('Salvar resultados por servidor, persistir e abrir sem pesquisar novamente', async p => {
      await home(p); await search(p);
      const stars = p.locator('#rta-busca-resultados .rta-favorito-toggle');
      await stars.nth(0).click(); await stars.nth(1).click();
      assert.equal(await saved(p).count(), 2);
      assert.equal(await p.locator('#jog-titulo').textContent(), '—', 'favoriting must not navigate');
      await p.reload(); await p.locator('#rta-favoritos-lista .rta-perfil-abrir').first().waitFor();
      assert.equal(await saved(p).count(), 2);
      let searches=0; p.on('request', r => {if(r.url().includes('/api/jogadores/busca')) searches++;});
      const request=p.waitForRequest('**/api/jogador/Samuhrado?servidor=world_eu');
      await saved(p).first().locator('.rta-perfil-abrir').click(); await request;
      assert(p.url().endsWith('/jogador/world_eu/Samuhrado'));
      assert.equal(await p.locator('#rta-perfil-favorito').getAttribute('aria-pressed'), 'true');
      assert.equal(searches, 0);
      await p.locator('#rta-perfil-favorito').click();
      assert.equal(await saved(p).count(), 1);
      assert.equal(await saved(p).first().locator('.rta-perfil-abrir span').textContent(), 'Global');
      await p.screenshot({path:'scratch/rta-favorites-desktop.png'});
    });
    await test('Perfil por link, teclado, idioma e remoção do último favorito no celular', async p => {
      await home(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#rta-perfil-favorito').focus(); await p.keyboard.press('Enter');
      assert.equal(await saved(p).count(), 1);
      await p.evaluate(() => trocarIdioma('en'));
      assert.match(await p.locator('#rta-perfil-favorito').getAttribute('aria-label'), /Remove favorite/);
      assert.equal(await p.locator('#rta-favoritos-titulo').textContent(), 'Favorite profiles');
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
      await p.screenshot({path:'scratch/rta-favorites-mobile.png'});
      await saved(p).first().locator('.rta-favorito-toggle').click();
      assert.equal(await saved(p).count(), 0);
      assert.equal(await p.evaluate(() => document.activeElement.id), 'rta-busca-nome');
      await p.reload();
      await p.locator('#rta-perfil-favorito').waitFor();
      assert.equal(await p.locator('#rta-perfil-favorito').getAttribute('aria-pressed'), 'false');
    }, 390);
    await test('Armazenamento indisponível preserva favoritos durante a sessão', async p => {
      await p.addInitScript(() => {
        for (const name of ['getItem','setItem','removeItem']) Storage.prototype[name] = () => {throw new DOMException('blocked','SecurityError');};
      });
      await home(p); await search(p);
      await p.locator('#rta-busca-resultados .rta-favorito-toggle').first().click();
      assert.equal(await saved(p).count(), 1);
      assert.match(await p.locator('#rta-favoritos-status').textContent(), /apenas nesta sessão/);
      await saved(p).first().locator('.rta-perfil-abrir').click();
      assert.equal(await p.locator('#rta-perfil-favorito').getAttribute('aria-pressed'), 'true');
    });
    await test('Dados inválidos, duplicados e sincronização entre abas', async (p, context) => {
      await home(p);
      await p.evaluate(({key,players}) => localStorage.setItem(key, JSON.stringify([null,{}, {...players[0],world_code:'__proto__'}, players[0], {...players[0],nome:'SAMUHRADO'}, players[1]])), {key,players});
      await p.reload(); await p.locator('#rta-favoritos-lista .rta-perfil-abrir').first().waitFor();
      assert.equal(await saved(p).count(), 2);
      const second = await context.newPage(); await home(second);
      await saved(p).first().locator('.rta-favorito-toggle').click();
      await second.waitForFunction(() => document.querySelectorAll('#rta-favoritos-lista .rta-perfil-atalho').length === 1);
      await second.evaluate(key => localStorage.setItem(key, '{invalid'), key);
      await p.waitForFunction(() => document.querySelectorAll('#rta-favoritos-lista .rta-perfil-atalho').length === 0);
    });
    console.log(`${passed} testes de favoritos RTA passaram.`);
  } finally { await browser.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});
