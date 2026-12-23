// Regressões da análise de 23/12/2026 nas telas: busca de herói do otimizador e
// da tela inicial digitadas tecla a tecla, menu com uma ficha aberta, rolagem ao
// trocar de aba, modelo do Tier Maker por cima de uma lista montada e a busca
// completa do otimizador com a conexão falhando ou a página suspensa.
// Usa Playwright contra o servidor isolado de testes (SITE_TEST_URL), nunca o
// site no ar.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const slots = ['Weapon','Helm','Armor','Necklace','Ring','Boot'];
const arquivo = {heroes:[{name:'Ran', id:'ran-1'}], items:slots.map((gear, i) => ({id:gear, gear, ingameEquippedId:'ran-1',
  set:i < 4 ? 'SpeedSet' : 'HealthSet', level:90, enhance:15,
  main:{type:['Attack','Health','Defense','CriticalHitDamagePercent','AttackPercent','Speed'][i], value:[525,2835,310,70,65,45][i]},
  substats:[{type:'Speed', value:12}, {type:'HealthPercent', value:15}]}))};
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

  /* ---------------- otimizador ---------------- */
  async function abrirOtimizador(p) {
    await abrir(p, '/otimizador');
    await p.waitForFunction(() => document.querySelector('#filtro-spd-min')
      && document.querySelector('#painel-otimizador').getAttribute('aria-busy') === 'false');
  }
  async function prontoParaBuscar(p) {
    await abrirOtimizador(p);
    await p.locator('#otim-input-arquivo').setInputFiles({name:'f.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(arquivo))});
    await p.waitForFunction(() => document.querySelector('#otim-inv-badge').textContent.includes('6'));
    await p.locator('#otim-heroi-busca').fill('Ran');
    await p.locator('#otim-heroi-busca').press('Enter');
    // a busca automática sai do caminho: aqui só vale a do botão
    await p.evaluate(() => otimCancelarBusca(false));
  }
  const escolhido = p => p.evaluate(() => feEstado.heroiSelecionado);

  try {
    await test('otimizador: nome de variante digitado tecla a tecla mantém o espaço e escolhe o herói certo', async p => {
      await abrirOtimizador(p);
      const campo = p.locator('#otim-heroi-busca');
      for (const [texto, heroi] of [['Ras Aventureiro', 'Adventurer Ras'], ['Yufina Abissal', 'Abyssal Yufine'],
                                    ['Ainos 2.0', 'Ainos 2.0'], ['Rangwald', 'Ragnvald'], ['Ras', 'Ras']]) {
        await campo.click(); await campo.press('Control+A'); await campo.press('Backspace');
        assert.equal(await campo.inputValue(), '', 'apagar o campo não escolhe ninguém');
        assert.equal(await escolhido(p), null);
        await campo.pressSequentially(texto, {delay:15});
        await campo.press('Enter');
        assert.equal(await escolhido(p), heroi, texto);
      }
    });
    await test('otimizador: prefixo que é nome de outro herói não troca o escolhido no meio da digitação', async p => {
      await abrirOtimizador(p);
      const campo = p.locator('#otim-heroi-busca');
      await campo.fill('Belian'); await campo.press('Enter');
      assert.equal(await escolhido(p), 'Belian');
      await campo.click(); await campo.press('Control+A');
      await campo.pressSequentially('Ras ', {delay:15});
      assert.equal(await campo.inputValue(), 'Ras ');
      assert.notEqual(await escolhido(p), 'Ras');
    });
    const salvoDe = (p, heroi, campo) => p.evaluate(([h, c]) => Object.entries(localStorage)
      .filter(([k]) => k.startsWith(`e7-otim-config-v2:${h}:`)).map(([, v]) => JSON.parse(v).campos?.[c])[0], [heroi, campo]);
    await test('otimizador: sair do campo por um clique em filtro escolhe o herói digitado e o clique vale para ele', async p => {
      await prontoParaBuscar(p);                        // Ran escolhido, com inventário
      const campo = p.locator('#otim-heroi-busca'), caixa = p.locator('#otim-check-travados');
      assert.equal(await caixa.isChecked(), false);
      await campo.click(); await campo.press('Control+A');
      await campo.pressSequentially('Ras', {delay:15});
      await caixa.scrollIntoViewIfNeeded();
      const {x, y, width, height} = await caixa.boundingBox();
      await p.mouse.move(x + width / 2, y + height / 2);
      await p.mouse.down(); await p.waitForTimeout(90); await p.mouse.up();
      await p.waitForTimeout(400);                      // a versão com espera desfazia o clique aqui
      assert.equal(await escolhido(p), 'Ras');
      assert.equal(await caixa.isChecked(), true);
      assert(!await salvoDe(p, 'Ran', 'otim-check-travados'), 'a configuração do herói anterior não muda');
      // e na lista, o clique continua escolhendo o item clicado
      await campo.click(); await campo.press('Control+A');
      await campo.pressSequentially('Yufina', {delay:15});
      const item = p.locator('.otim-dropdown-item', {hasText:'Yufina Abissal'});
      await item.click();
      assert.equal(await escolhido(p), 'Abyssal Yufine');
      assert(await p.locator('#otim-heroi-dropdown').isHidden());
    });
    await test('otimizador: digitar o herói e clicar direto em Calcular, num bônus ou em "Tentar de novo" funciona', async p => {
      // Ran com duas cópias: escolher ou largar esse herói mostra/esconde um campo e desloca a página
      const duas = {heroes:[...arquivo.heroes, {name:'Ran', id:'ran-2'}],
        items:[...arquivo.items, ...arquivo.items.map(i => ({...i, id:i.id + '-2', ingameEquippedId:'ran-2'}))]};
      let falhar = true, buscas = 0;
      await p.route('**/api/herois', r => falhar ? json(r, {erro:'fora'}, 500) : r.continue());
      await p.route('**/api/otimizador/buscar', r => { buscas++; return json(r, {erro:'teste'}, 400); });
      const clicar = async alvo => {
        const {x, y, width, height} = await alvo.boundingBox();
        await p.mouse.move(x + width / 2, y + height / 2);
        await p.mouse.down(); await p.waitForTimeout(90); await p.mouse.up();
      };
      await p.goto(base + '/otimizador', {waitUntil:'domcontentloaded'});
      const campo = p.locator('#otim-heroi-busca'), topo = () => p.evaluate(() => { document.querySelector('main').scrollTop = 0; });
      await p.waitForFunction(() => document.querySelector('#filtro-spd-min')
        && document.querySelector('#painel-otimizador').getAttribute('aria-busy') === 'false');
      await campo.click();
      await p.locator('#otim-heroi-dropdown .nota-retry').waitFor();
      falhar = false;
      await clicar(p.locator('#otim-heroi-dropdown .nota-retry'));
      await p.locator('.otim-dropdown-item').first().waitFor();

      await p.locator('#otim-input-arquivo').setInputFiles({name:'f.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify(duas))});
      await p.waitForFunction(() => document.querySelector('#otim-inv-badge').textContent.includes('12'));
      for (const [antes, digitado, heroi] of [['Belian', 'Ran', 'Ran'], ['Ran', 'Ras', 'Ras']]) {
        await campo.fill(antes); await campo.press('Enter');
        await p.evaluate(() => otimCancelarBusca(false));
        await topo(); buscas = 0;
        await campo.click(); await campo.press('Control+A');
        await campo.pressSequentially(digitado, {delay:15});
        await clicar(p.locator('#otim-btn-calcular'));
        await p.waitForTimeout(300);
        assert.equal(await escolhido(p), heroi);
        assert.equal(buscas, 1, `de ${antes} para ${digitado}: o clique em Calcular precisa valer`);
      }

      await p.evaluate(() => document.querySelector('#otim-bonus-atk').closest('details')?.setAttribute('open', ''));
      await campo.click(); await campo.press('Control+A');
      await campo.pressSequentially('Yufina', {delay:15});
      const bonus = p.locator('#otim-bonus-atk');
      await bonus.scrollIntoViewIfNeeded();
      await clicar(bonus);
      await p.keyboard.type('123');
      assert.equal(await bonus.inputValue(), '123');
      // sair pelo teclado continua escolhendo na hora
      await campo.click(); await campo.press('Control+A');
      await campo.pressSequentially('Ras', {delay:15});
      await campo.press('Tab');
      assert.equal(await escolhido(p), 'Ras');
    });
    await test('otimizador: com o campo apagado, mexer num filtro não altera a configuração do herói anterior', async p => {
      await prontoParaBuscar(p);
      const campo = p.locator('#otim-heroi-busca'), spd = p.locator('#filtro-spd-min');
      await spd.fill('180'); await spd.press('Tab');
      await campo.click(); await campo.press('Control+A'); await campo.press('Backspace');
      assert.equal(await spd.inputValue(), '', 'sem herói, os filtros dele saem da tela');
      await spd.fill('250'); await spd.press('Tab');
      await campo.fill('Belian'); await campo.press('Enter');
      await campo.fill('Ran'); await campo.press('Enter');
      assert.equal(await spd.inputValue(), '180');
    });
    await test('busca do otimizador atravessa consultas que falham e mostra o resultado', async p => {
      await prontoParaBuscar(p);
      let n = 0;
      await p.route('**/api/otimizador/buscas/*', r => {
        if (r.request().method() !== 'GET') return r.continue();
        n++;
        if (n === 1) return r.abort('connectionreset');
        if (n === 2) return r.fulfill({status:502, contentType:'text/html', body:'<h1>Bad gateway</h1>'});
        return r.continue();
      });
      await p.locator('#otim-btn-calcular').click();
      await p.waitForFunction(() => /Reconectando/.test(document.querySelector('#otim-progresso')?.textContent || ''));
      await p.locator('.otim-linha-build').first().waitFor();
      assert(n >= 3);
      assert(await p.locator('#otim-btn-calcular').isEnabled());
    });
    await test('sem conexão de vez, a busca é encerrada no servidor e a próxima é aceita', async p => {
      // a tela insiste por mais de 3 min; aqui o mesmo arquivo com o prazo curto
      await p.route('**/static/tools.js*', async r => {
        const resposta = await r.fetch(), texto = await resposta.text();
        const curto = texto.replace('const OTIM_SEM_RESPOSTA_MAX = 200000;', 'const OTIM_SEM_RESPOSTA_MAX = 2500;');
        assert.notEqual(curto, texto, 'o prazo mudou de nome ou de valor');
        await r.fulfill({response:resposta, body:curto});
      });
      await prontoParaBuscar(p);
      // servidor com memória: enquanto uma busca estiver ativa, a próxima é recusada
      let ativa = null, criadas = 0, cortado = true;
      const apagadas = [];
      await p.route('**/api/otimizador/buscar', r => {
        if (ativa) return json(r, {erro:'A busca anterior está encerrando.'}, 429);
        ativa = `busca-${++criadas}`;
        return json(r, {ok:true, id:ativa, estado:'executando'}, 202);
      });
      await p.route('**/api/otimizador/buscas/*', r => {
        const id = r.request().url().split('/').pop();
        if (r.request().method() === 'DELETE') { apagadas.push(id); if (id === ativa) ativa = null; return json(r, {ok:true}); }
        if (cortado) return r.abort('connectionreset');
        return json(r, {ok:true, estado:id === ativa ? 'executando' : 'cancelada', progresso:{avaliadas:7, segundos:1}});
      });
      await p.locator('#otim-btn-calcular').click();
      await p.waitForFunction(() => /Erro de conexão/.test(document.querySelector('#otim-resultados').textContent));
      cortado = false;
      await p.locator('#otim-btn-calcular').click();
      await p.locator('#otim-progresso').waitFor();
      assert.deepEqual(apagadas, ['busca-1'], 'a busca abandonada, e só ela, é cancelada no servidor');
      assert.equal(ativa, 'busca-2');
    });
    await test('busca cancelada por falta de contato mostra as builds já achadas; descartada explica o motivo', async p => {
      await prontoParaBuscar(p);
      // um resultado de verdade, devolvido depois como se a página tivesse dormido
      await p.locator('#otim-btn-calcular').click();
      await p.locator('.otim-linha-build').first().waitFor();
      const resultado = await p.evaluate(() => otimUltimaBusca.resultado);
      Object.assign(resultado.busca, {exaustiva:false, incompleta:true, cancelada:true, motivo_interrupcao:'cancelada'});
      let resposta = {status:200, corpo:{ok:true, estado:'cancelada', progresso:{}, resultado}};
      await p.route('**/api/otimizador/buscar', r => json(r, {ok:true, id:'dormiu', estado:'executando'}, 202));
      await p.route('**/api/otimizador/buscas/dormiu', r => json(r, resposta.corpo, resposta.status));
      await p.locator('#otim-btn-calcular').click();
      await p.locator('.otim-selo-incompleto').waitFor();
      assert(await p.locator('.otim-linha-build').count() > 0);
      assert.match(await p.locator('#otim-resultados').innerText(), /falta de contato com esta página/);
      resposta = {status:404, corpo:{erro:'Busca encerrada ou não encontrada.'}};
      await p.locator('#otim-btn-calcular').click();
      await p.waitForFunction(() => /tempo demais sem contato/.test(document.querySelector('#otim-resultados').textContent));
    });
    await test('busca completa segura a tela acesa e solta no fim', async p => {
      await p.addInitScript(() => {
        window.__tela = {pedidos:0, soltas:0};
        Object.defineProperty(navigator, 'wakeLock', {configurable:true, value:{request:async () => {
          window.__tela.pedidos++;
          return {released:false, async release() { this.released = true; window.__tela.soltas++; }};
        }}});
      });
      await prontoParaBuscar(p);
      let n = 0;
      await p.route('**/api/otimizador/buscas/*', r => r.request().method() === 'GET' && ++n < 4
        ? json(r, {ok:true, estado:'executando', progresso:{avaliadas:n, segundos:n}}) : r.continue());
      await p.locator('#otim-btn-calcular').click();
      await p.locator('.otim-linha-build').first().waitFor();
      assert.deepEqual(await p.evaluate(() => window.__tela), {pedidos:0, soltas:0}, 'a busca rápida não mexe na tela');
      n = 0;
      await p.evaluate(() => { document.querySelector('#otim-modo-completa').checked = true; });
      // o pedido sai antes de o envio do inventário terminar (o Safari recusa depois)
      let soltarEnvio;
      const envio = new Promise(resolve => { soltarEnvio = resolve; });
      await p.route('**/api/otimizador/buscar', async r => { await envio; await r.continue(); });
      await p.locator('#otim-btn-calcular').click();
      await p.waitForFunction(() => window.__tela.pedidos === 1);
      soltarEnvio();
      await p.waitForFunction(() => window.__tela.soltas === 1);
      assert.equal(await p.evaluate(() => window.__tela.pedidos), 1);
    });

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
