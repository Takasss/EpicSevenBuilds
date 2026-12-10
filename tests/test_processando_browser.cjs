// Contrato do pico (patch 8.7) no navegador: pulso único de presença+status e
// as rotas lentas respondendo 202 {"processando": true, "tentar_em": N}.
// Tudo interceptado com page.route, para valer contra servidor antigo e novo.
// SITE_TEST_URL deve apontar para um servidor de testes. Rode da raiz:
//   node tests/test_processando_browser.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const esperar = ms => new Promise(r => setTimeout(r, ms));
const PROCESSANDO = (s=1) => ({processando:true, tentar_em:s});
const NOTA = titulo => ({titulo, conteudo:'<p>Conteúdo</p>', data:'2026-10-29', link:'https://page.onstove.com/', rotulo:'Update'});

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  const falhas = [];
  // `presenca` decide como o pulso responde; o resto é o que todo teste precisa
  async function test(name, run, {presenca} = {}) {
    const context = await browser.newContext({viewport:{width:1280, height:900}});
    const p = await context.newPage();
    p.setDefaultTimeout(30000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    const conta = {status:0, presenca:0};
    p.on('request', r => {
      if (/\/api\/status$/.test(r.url())) conta.status++;
      if (/\/api\/presenca$/.test(r.url())) conta.presenca++;
    });
    await p.route('**/api/status', r => json(r, {online:false, servidores:3, personagens:1}));
    await p.route('**/api/presenca', presenca || (r => r.fulfill({status:204, body:''})));
    await p.route('**/api/live', r => json(r, {online:null}));
    await p.route(/\/api\/notas\?/, r => json(r, {itens:[], notas:[], tem_mais:false}));
    try {
      await run(p, conta);
      assert.deepEqual(errors, [], `erros de JavaScript em ${name}`);
      console.log('OK', name); passed++;
    } catch (e) {
      console.log('FALHOU', name, '\n ', e.message);
      falhas.push(name);
    } finally { await context.close(); }
  }
  const abrir = async (p, hash='') => {
    await p.goto(base + '/' + hash, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
  };
  const statusTxt = p => p.locator('#status-txt').innerText();
  // com relógio falso: avança o tempo até `pronto()` ou estourar `limite` passos
  async function avancarAte(p, pronto, passo=15000, limite=40) {
    for (let i = 0; i < limite; i++) {
      if (await pronto()) return i;
      await p.clock.fastForward(passo);
      for (let j = 0; j < 20 && !(await pronto()); j++) await esperar(50);
    }
    if (!(await pronto())) throw new Error('não chegou ao estado esperado');
  }

  try {
    /* ---------------- A. pulso único ---------------- */
    await test('pulso 200 + JSON pinta o cabeçalho sem GET /api/status', async (p, conta) => {
      await abrir(p);
      await p.waitForFunction(() => /online/.test(document.querySelector('#status-txt').textContent));
      assert.match(await statusTxt(p), /Bot online · 7 servidores/);
      assert.equal(conta.presenca, 1, 'a carga inicial deveria fazer um pulso só');
      assert.equal(conta.status, 0, 'com pulso novo, /api/status não deveria ser pedido');
    }, {presenca: r => json(r, {online:true, servidores:7, personagens:1})});

    await test('pulso 204 (servidor antigo) cai no GET /api/status', async (p, conta) => {
      await abrir(p);
      await p.waitForFunction(() => /offline/.test(document.querySelector('#status-txt').textContent));
      assert.match(await statusTxt(p), /Bot offline · 3 servidores/);
      assert.equal(conta.presenca, 1);
      assert.equal(conta.status, 1);
    });

    await test('pulso com erro de rede ou 429 em JSON cai no GET /api/status', async (p, conta) => {
      let n = 0;
      await p.route('**/api/presenca', r => (++n === 1 ? r.abort('failed') : json(r, {erro:'devagar'}, 429)));
      await abrir(p);
      await p.waitForFunction(() => /offline/.test(document.querySelector('#status-txt').textContent));
      assert.equal(conta.status, 1);
      // segundo pulso (429 com JSON que não é status) também não pinta lixo
      await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await esperar(300);
      // dentro de 10s do último pulso e com o próximo agendado: não pulsa de novo
      assert.equal(conta.presenca, 1, 'alt-tab logo depois do pulso não deveria pulsar');
    });

    await test('ritmo: 1 pulso a cada 45s com a aba visível, nada escondida, pulso ao voltar', async (p, conta) => {
      await p.clock.install();
      await abrir(p);
      await p.waitForFunction(() => /online/.test(document.querySelector('#status-txt').textContent));
      assert.equal(conta.presenca, 1);
      // 3 minutos de aba visível: 4 pulsos a mais, nenhum GET de status
      for (let i = 0; i < 4; i++) {
        await p.clock.fastForward(45000);
        for (let j = 0; j < 40 && conta.presenca < 2 + i; j++) await esperar(50);
      }
      assert.equal(conta.presenca, 5, 'pulsos em 3 min');
      assert.equal(conta.status, 0);
      // esconde a aba: o timer pendente dispara e não reagenda
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', {configurable:true, get:() => window.__escondida === true});
        window.__escondida = true;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      for (let i = 0; i < 4; i++) { await p.clock.fastForward(45000); await esperar(100); }
      assert.equal(conta.presenca, 5, 'aba escondida não deveria pulsar');
      // volta: pulsa na hora
      await p.evaluate(() => { window.__escondida = false; document.dispatchEvent(new Event('visibilitychange')); });
      for (let j = 0; j < 40 && conta.presenca < 6; j++) await esperar(50);
      assert.equal(conta.presenca, 6, 'a volta da aba deveria pulsar');
      // e o próximo vem 45s depois da volta, não antes
      await p.clock.fastForward(30000); await esperar(200);
      assert.equal(conta.presenca, 6);
      await p.clock.fastForward(15500);
      for (let j = 0; j < 40 && conta.presenca < 7; j++) await esperar(50);
      assert.equal(conta.presenca, 7);
    }, {presenca: r => json(r, {online:true, servidores:7, personagens:1})});

    /* ---------------- B. jogador com 202 ---------------- */
    await test('jogador: 202, 202, 200 mostra a espera e depois o perfil', async p => {
      let n = 0;
      await p.route('**/api/jogador/**', r => (++n <= 2 ? json(r, PROCESSANDO(1), 202) : r.continue()));
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#jog-espera').waitFor();
      assert.match(await p.locator('#jog-carregando').innerText(), /Buscando no servidor do jogo/);
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      assert.equal(n, 3);
      assert.equal(await p.locator('#jog-espera').count(), 0, 'o aviso de espera deveria sumir');
      assert(await p.locator('#jog-carregando').evaluate(e => e.classList.contains('oculto')));
      assert(await p.locator('#jog-erro').evaluate(e => e.classList.contains('oculto')));
    });

    await test('jogador: espera em inglês e troca de idioma no meio', async p => {
      let n = 0;
      await p.route('**/api/jogador/**', r => (++n <= 3 ? json(r, PROCESSANDO(1), 202) : r.continue()));
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#jog-espera').waitFor();
      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(() => /Fetching from the game server/.test(document.querySelector('#jog-carregando').textContent));
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      await p.evaluate(() => trocarIdioma('pt'));
      assert.match(await p.evaluate(() => T('Carregando…')), /Carregando/);
    });

    await test('jogador: 202 até o teto vira o erro amigável com "Tentar de novo"', async p => {
      let n = 0, liberar = false;
      await p.route('**/api/jogador/**', r => (liberar ? r.continue() : (++n, json(r, PROCESSANDO(15), 202))));
      await p.clock.install();
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#jog-espera').waitFor();
      await avancarAte(p, () => p.locator('#jog-erro:not(.oculto)').count());
      assert.match(await p.locator('#jog-erro').innerText(), /O registro oficial do jogo não respondeu/);
      // 5 min com tentar_em 15: o primeiro + 20 repetições
      assert(n >= 20 && n <= 22, 'pedidos até o teto: ' + n);
      const parado = n;
      await p.clock.fastForward(60000); await esperar(300);
      assert.equal(n, parado, 'depois do teto não pode seguir pedindo');
      liberar = true;
      await p.locator('#jog-erro .nota-retry').click();
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      assert(await p.locator('#jog-erro').evaluate(e => e.classList.contains('oculto')));
    });

    await test('jogador: tentar_em fora da faixa é limitado (0 → 1s, 999 → 15s)', async p => {
      const tempos = [];
      await p.route('**/api/jogador/**', r => {
        tempos.push(Date.now());
        return tempos.length === 1 ? json(r, {processando:true, tentar_em:0}, 202)
             : tempos.length === 2 ? json(r, {processando:true, tentar_em:999}, 202)
             : r.continue();
      });
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      assert.equal(tempos.length, 3);
      const a = tempos[1] - tempos[0], b = tempos[2] - tempos[1];
      assert(a >= 900 && a < 5000, 'espera mínima ' + a);
      assert(b >= 14500 && b < 20000, 'espera máxima ' + b);
    });

    await test('jogador: sair da aba corta as repetições e voltar retoma', async p => {
      let n = 0, liberar = false;
      await p.route('**/api/jogador/**', r => (liberar ? r.continue() : (++n, json(r, PROCESSANDO(1), 202))));
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#jog-espera').waitFor();
      await p.evaluate(() => trocarGuia('personagens'));
      const parado = n;
      await esperar(3500);
      assert(n <= parado + 1, `seguiu pedindo com a aba fechada: ${parado} → ${n}`);
      liberar = true;
      await p.evaluate(() => trocarGuia('jogador'));
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
    });

    await test('jogador: trocar de jogador no meio da espera não deixa o antigo pintar a tela', async p => {
      let antigo = 0;
      await p.route('**/api/jogador/**', r => {
        if (r.request().url().includes('/Samuhrado')) { antigo++; return json(r, PROCESSANDO(1), 202); }
        return json(r, {erro:'nada'}, 404);
      });
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#jog-espera').waitFor();
      await p.evaluate(() => rtaSelecionar({nome:'Outro', world_code:'world_global', servidor:'Global'}));
      await p.locator('#jog-erro:not(.oculto)').waitFor();
      const parado = antigo;
      await esperar(3000);
      assert.equal(antigo, parado, 'o jogador anterior seguiu sendo pedido');
      assert.match(await p.locator('#jog-erro').innerText(), /Nenhuma partida de Outro/);
      assert.equal(await p.locator('#jog-erro .nota-retry').count(), 0, '404 não leva botão de tentar de novo');
      assert.equal(await p.locator('#jog-espera').count(), 0);
    });

    /* ---------------- B. notas com 202 ---------------- */
    await test('nota: 202, 202, 200 mostra a espera e depois o artigo', async p => {
      let n = 0;
      await p.route('**/api/notas/123', r => (++n <= 2 ? json(r, PROCESSANDO(1), 202) : json(r, NOTA('Nota de teste'))));
      await abrir(p, '#nota-123');
      await p.waitForFunction(() => /preparando a nota/.test(document.querySelector('#notas-artigo').textContent));
      await p.locator('#notas-artigo h3').waitFor();
      assert.equal(await p.locator('#notas-artigo h3').textContent(), 'Nota de teste');
      assert.equal(n, 3);
    });

    await test('nota: 202 até o teto vira o erro com "Tentar de novo"', async p => {
      let n = 0, liberar = false;
      await p.route('**/api/notas/123', r => (liberar ? json(r, NOTA('Nota de teste')) : (++n, json(r, PROCESSANDO(15), 202))));
      await p.clock.install();
      await abrir(p, '#nota-123');
      await p.waitForFunction(() => /preparando a nota/.test(document.querySelector('#notas-artigo').textContent));
      await avancarAte(p, () => p.locator('#notas-artigo .nota-retry').count());
      assert.match(await p.locator('#notas-artigo').innerText(), /Não consegui carregar essa nota/);
      assert(n >= 20 && n <= 22, 'pedidos até o teto: ' + n);
      liberar = true;
      await p.locator('#notas-artigo .nota-retry').click();
      await p.locator('#notas-artigo h3').waitFor();
    });

    await test('nota: abrir outra no meio da espera corta a primeira', async p => {
      let n = 0;
      await p.route('**/api/notas/123', r => (++n, json(r, PROCESSANDO(1), 202)));
      await p.route('**/api/notas/124', r => json(r, NOTA('Outra nota')));
      await abrir(p, '#nota-123');
      await p.waitForFunction(() => /preparando a nota/.test(document.querySelector('#notas-artigo').textContent));
      await p.evaluate(() => abrirNota('124'));
      await p.locator('#notas-artigo h3').waitFor();
      const parado = n;
      await esperar(3000);
      assert.equal(n, parado, 'a nota anterior seguiu sendo pedida');
      assert.equal(await p.locator('#notas-artigo h3').textContent(), 'Outra nota');
    });

    await test('nota: trocar de aba no meio da espera corta as repetições', async p => {
      let n = 0;
      await p.route('**/api/notas/123', r => (++n, json(r, PROCESSANDO(1), 202)));
      await abrir(p, '#nota-123');
      await p.waitForFunction(() => /preparando a nota/.test(document.querySelector('#notas-artigo').textContent));
      await p.evaluate(() => trocarGuia('personagens'));
      const parado = n;
      await esperar(3000);
      assert(n <= parado + 1, `seguiu pedindo: ${parado} → ${n}`);
      assert(await p.locator('#notas-artigo').evaluate(e => e.classList.contains('oculto')));
    });
  } finally {
    await browser.close();
  }
  console.log(`${passed} passaram, ${falhas.length} falharam`);
  if (falhas.length) process.exit(1);
})();
