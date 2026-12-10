// Regressões de navegação, gráfico do Explorador e exibição (agente A).
// SITE_TEST_URL deve apontar para um servidor de testes. Rode da raiz do projeto:
//   node tests/test_regressoes_agenteA_browser.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  async function test(name, run) {
    const context = await browser.newContext({viewport:{width:1280, height:900}});
    const p = await context.newPage();
    p.setDefaultTimeout(20000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/api/status', r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    await p.route(/\/api\/notas\?/, r => json(r, {itens:[], notas:[], tem_mais:false}));
    try {
      await run(p);
      assert.deepEqual(errors, [], `erros de JavaScript em ${name}`);
      console.log('OK', name); passed++;
    } finally { await context.close(); }
  }
  const abrir = async (p, hash) => {
    await p.goto(base + '/?t=' + Date.now() + hash, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
  };

  try {
    for (const ruim of ['#explorador/zzz', '#explorador/c99999', '#artefato/!!']) {
      await test(`Voltar não fica preso em link inválido (${ruim})`, async p => {
        await p.route('**/api/explorador/c99999*', r => json(r, {erro:'x'}, 404));
        await abrir(p, '#inicio');
        await p.evaluate(h => { location.hash = h; }, ruim);
        await p.waitForFunction(() => /^#(explorador|artefatos)$/.test(rotaDoEndereco()));
        await p.waitForTimeout(500);
        const antes = await p.evaluate(() => history.length);
        await p.goBack();
        await p.waitForTimeout(500);
        assert(['', '#inicio'].includes(await p.evaluate(() => rotaDoEndereco())),
               'o primeiro Voltar deveria sair do link inválido, ficou em ' + await p.evaluate(() => rotaDoEndereco()));
        assert.equal(antes, 3, 'o link inválido empilhou um registro a mais no histórico');
      });
    }

    await test('gráfico de win rate: 0% fica em 0% e nenhum ponto sai do desenho', async p => {
      await abrir(p, '#explorador/c1034');          // primeiro dia 0/15
      await p.waitForSelector('.exp-serie');
      const r = await p.evaluate(() => {
        const svg = document.querySelector('.exp-serie');
        const H = svg.viewBox.baseVal.height, Top = 16, B = 28;
        const cy = [...svg.querySelectorAll('circle[r="2.2"]')].map(c => +c.getAttribute('cy'));
        const rot = [...svg.querySelectorAll('text')].map(t => t.textContent);
        return {cy, H, Top, B, rot};
      });
      assert(r.cy.length > 0);
      assert(Math.min(...r.cy) >= r.Top - 0.5 && Math.max(...r.cy) <= r.H - r.B + 0.5,
             `pontos fora do gráfico: ${Math.min(...r.cy)}..${Math.max(...r.cy)}`);
      assert(r.rot.includes('0%'), 'a escala deveria chegar a 0%');
      const kpi = await p.locator('.kpi-item').first().innerText();
      assert(/ pp /.test(kpi) && !/\d%\s*(vs|$)/i.test(kpi.split('\n').pop()), kpi);
    });

    await test('KPI de volume soma todos os dias, inclusive os de amostra pequena', async p => {
      await abrir(p, '#explorador/c1073');
      await p.waitForSelector('.exp-serie');
      const r = await p.evaluate(() => {
        const soma = expDados.diario.reduce((s, d) => s + (d.total || 0), 0);
        const kpi = [...document.querySelectorAll('.kpi-item')].find(k => /Volume/i.test(k.innerText));
        return {esperado: expNum(soma), kpi: kpi.querySelector('.kpi-val').textContent,
                pequenos: expDados.diario.filter(d => d.total < 3).length};
      });
      assert.equal(r.kpi, r.esperado);
    });

    await test('nós de despertar mostram Dano Crítico em %, não cri_dmg', async p => {
      await abrir(p, '#personagem/Batisse');
      await p.waitForSelector('#desp-lista .cx-no');
      const t = await p.locator('#despertar').innerText();
      assert(!/cri_dmg/.test(t), 'cri_dmg cru na tela');
      assert(/Dano Crítico/.test(t));
      const f = await p.evaluate(() => [valorDeAtributo('cri_dmg', 0.05), textoDeAtributo('cri_dmg', 0.05)]);
      assert.deepEqual(f, ['+5%', '+5% de Dano Crítico']);
      await p.evaluate(() => trocarIdioma('en'));
      assert.equal(await p.evaluate(() => textoDeAtributo('cri_dmg', 0.05)), '+5% Critical Hit Damage');
    });

    await test('dia da partida é o de São Paulo, e "Hoje" também', async p => {
      await abrir(p, '#inicio');
      // a aba Jogador é uma parte do public.js carregada sob demanda
      await p.evaluate(() => garantirParte('jogador'));
      const r = await p.evaluate(() => ({
        tarde: diaDaPartida({datetime: '2026-09-27 00:27:00.0', date: '2026-09-27'}),
        cedo: diaDaPartida({datetime: '2026-09-27 03:00:00.0', date: '2026-09-27'}),
        semHora: diaDaPartida({date: '2026-09-27'}),
        hoje: rotuloDia(new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Sao_Paulo'}).format(new Date())),
      }));
      assert.equal(r.tarde, '2026-09-26');
      assert.equal(r.cedo, '2026-09-27');
      assert.equal(r.semHora, '2026-09-27');
      assert.equal(r.hoje, 'Hoje');
    });

    await test('histórico do Explorador aparece do mais novo para o mais velho', async p => {
      // devolve as partidas na pior ordem (as mais velhas primeiro) e confere a tela
      await p.route(/\/api\/explorador\/c1034\?/, async r => {
        const resp = await r.fetch();
        const d = await resp.json();
        d.recentes = [...(d.recentes || [])].sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
        await json(r, d);
      });
      await abrir(p, '#explorador/c1034');
      await p.waitForSelector('.exp-serie');
      // o histórico só é montado quando a aba Partidas abre
      await p.locator('#arena-exp-tab-matches').click();
      await p.waitForSelector('.hist-linha');
      const r = await p.evaluate(() => {
        const rec = [...expDados.recentes].sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
        const esperado = rec.map(x => { const [, m, d] = diaDaPartida({datetime: x.quando, date: x.dia}).split('-'); return `${d}/${m}`; });
        const tela = [...document.querySelectorAll('.hist-linha .hist-data b')].map(b => b.textContent);
        return {esperado, tela, n: rec.length};
      });
      assert(r.n > 5);
      assert.deepEqual(r.tela, r.esperado);
    });
  } finally {
    await browser.close();
  }
  console.log(`${passed} testes passaram`);
})().catch(e => { console.error(e); process.exit(1); });
