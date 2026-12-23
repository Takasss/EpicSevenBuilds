// Aba do otimizador (static/otimizador*.js): importar, buscar no próprio
// navegador, escolher, salvar e usar no celular. Roda com o Playwright contra o
// servidor isolado de testes (SITE_TEST_URL), nunca contra o site no ar.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (r, d, status = 200) => r.fulfill({status, contentType:'application/json', body:JSON.stringify(d)});
const SLOTS = ['Weapon', 'Helm', 'Armor', 'Necklace', 'Ring', 'Boot'];
const PRINCIPAIS = {Weapon:['Attack', 525], Helm:['Health', 2835], Armor:['Defense', 310], Necklace:['CriticalHitDamagePercent', 70], Ring:['AttackPercent', 65], Boot:['Speed', 45]};

/** Conta com um jogo de peças por dono, no formato do export do Fribbels. */
function conta(donos = ['ran-1', 'ran-2', 'achates-1'], bonusAtk = 100) {
  const c = {heroes:[], items:[]};
  donos.forEach((dono, n) => {
    c.heroes.push({name:dono.startsWith('ran') ? 'Ran' : 'Achates', id:dono, bonusAtk:dono === 'ran-1' ? bonusAtk : 0, aeiAtk:dono === 'ran-1' ? 50 : 0, finalAtkMultiplier:dono === 'ran-1' ? 20 : 0});
    SLOTS.forEach((gear, i) => c.items.push({id:`${dono}-${gear}`, gear, ingameEquippedId:dono, set:i < 4 ? 'SpeedSet' : 'HealthSet', level:90, enhance:15, rank:'Epic',
      main:{type:PRINCIPAIS[gear][0], value:PRINCIPAIS[gear][1]},
      substats:[{type:'Speed', value:10 + n * 2 + i, rolls:3}, {type:'HealthPercent', value:15 - n, rolls:2}, {type:'CriticalHitChancePercent', value:8 + n, rolls:2}]}));
  });
  return c;
}
/** Inventário grande e variado: a busca dele não termina em segundos. */
function contaGrande(porSlot = 160) {
  let s = 7;
  const sorte = n => (s = (s * 16807) % 2147483647) % n;
  const conjuntos = ['SpeedSet', 'HealthSet', 'AttackSet', 'CriticalSet', 'DestructionSet', 'DefenseSet', 'HitSet', 'PenetrationSet'];
  const tipos = ['Speed', 'HealthPercent', 'AttackPercent', 'DefensePercent', 'CriticalHitChancePercent', 'CriticalHitDamagePercent', 'EffectivenessPercent', 'EffectResistancePercent', 'Attack', 'Health', 'Defense'];
  const c = {heroes:[{name:'Ran', id:'ran-1'}], items:[]};
  for (const gear of SLOTS) for (let i = 0; i < porSlot; i++) {
    const usados = new Set();
    while (usados.size < 4) usados.add(tipos[sorte(tipos.length)]);
    c.items.push({id:`${gear}-${i}`, gear, set:conjuntos[sorte(conjuntos.length)], level:90, enhance:15, rank:'Epic', main:{type:PRINCIPAIS[gear][0], value:PRINCIPAIS[gear][1]},
      substats:[...usados].map(type => ({type, value:/Percent/.test(type) ? 5 + sorte(20) : type === 'Speed' ? 3 + sorte(17) : 40 + sorte(200), rolls:2}))});
  }
  return c;
}
const anexo = (c, name = 'conta.json') => ({name, mimeType:'application/json', buffer:Buffer.from(typeof c === 'string' ? c : JSON.stringify(c))});

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  const so = process.argv[2], falhas = [];
  let passed = 0;
  const fila = [];
  const test = (...args) => { if (!so || args[0].includes(so)) fila.push(args); };
  async function rodar(nome, run, {init, idioma, tela = {viewport:{width:1440, height:1000}}} = {}) {
    const context = await browser.newContext(tela), p = await context.newPage(), erros = [], enviados = [];
    p.setDefaultTimeout(15000);
    p.on('pageerror', e => erros.push(e.message));
    p.on('request', r => { if (r.method() !== 'GET' && !r.url().includes('/api/presenca')) enviados.push(r.url()); });
    for (const rota of ['status', 'presenca']) await p.route(`**/api/${rota}`, r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    if (idioma) await p.addInitScript(l => { try { localStorage.setItem('idioma', l); } catch {} }, idioma);
    if (init) await p.addInitScript(init);
    try {
      await run(p);
      assert.deepEqual(erros, [], 'erro de JavaScript');
      assert.deepEqual(enviados, [], 'nada do otimizador sai do aparelho');
      console.log('OK', nome); passed++;
    } catch (e) {
      const tela = await p.evaluate(() => ['#otim-estimativa', '#otim-arte .ot-arte-tags', '#otim-btn-barra', '#otim-detalhes', '#app-toast'].map(q => document.querySelector(q)?.textContent).join(' | ')).catch(() => '');
      console.error('FALHOU', nome, '\n', e.stack, '\nna tela:', tela, erros);
      falhas.push(nome);
    } finally { await context.close(); }
  }

  const pronto = p => p.waitForFunction(() => window.herois?.length > 0 && document.querySelector('#filtro-spd-min')
    && document.querySelector('#painel-otimizador').getAttribute('aria-busy') === 'false');
  async function abrir(p) { await p.goto(base + '/otimizador', {waitUntil:'domcontentloaded'}); await pronto(p); }
  async function importar(p, c, contem) {
    await p.evaluate(() => { document.querySelector('#app-toast').textContent = ''; });
    await p.locator('#otim-input-arquivo').setInputFiles(c.name ? c : anexo(c));
    await p.waitForFunction(n => document.querySelector('#app-toast').textContent && document.querySelector('#otim-inv-badge').textContent.includes(n), String(contem ?? c.items.length));
  }
  const heroi = p => p.evaluate(() => document.querySelector('#otim-arte').dataset.heroi);
  async function escolher(p, nome) {
    await p.locator('#otim-heroi-busca').fill(nome);
    await p.locator('#otim-heroi-busca').press('Enter');
    assert.equal(await heroi(p), nome);
  }
  const parada = p => p.waitForFunction(() => !document.querySelector('#otim-btn-barra').classList.contains('rodando'));
  async function buscar(p) { await p.locator('#otim-btn-calcular').click(); await parada(p); }
  async function comRan(p, c = conta()) { await abrir(p); await importar(p, c); await escolher(p, 'Ran'); }
  const estado = p => p.locator('#otim-estimativa').textContent();
  const comEstado = (p, trecho) => p.waitForFunction(t => document.querySelector('#otim-estimativa').textContent.includes(t), trecho);
  const aviso = p => p.locator('#app-toast').textContent();
  const linhas = p => p.locator('.otim-linha-build');
  /** Valores de uma coluna nas linhas que estão na página. */
  const coluna = (p, campo) => p.evaluate(campo => {
    const i = [...document.querySelectorAll('#otim-cabeca th')].findIndex(th => th.querySelector(`[data-campo="${campo}"]`));
    return [...document.querySelectorAll('.otim-linha-build')].map(tr => Number(tr.cells[i].textContent.replace(/\D/g, '')));
  }, campo);
  /** Quantas builds a tabela tem ao todo, contando as que ainda não foram desenhadas. */
  const total = p => p.evaluate(() => Number([...document.querySelectorAll('.otim-linha-build')].at(-1)?.dataset.i ?? -1) + 1
    + Math.round((document.querySelector('[data-vao="depois"]')?.offsetHeight || 0) / (document.querySelector('.otim-linha-build')?.offsetHeight || 1)));
  const clicar = async (p, alvo) => {   // clique de gente: o botão do mouse demora a subir
    await alvo.scrollIntoViewIfNeeded();
    const {x, y, width, height} = await alvo.boundingBox();
    await p.mouse.move(x + width / 2, y + height / 2);
    await p.mouse.down(); await p.waitForTimeout(90); await p.mouse.up();
  };

  try {
    /* ---------------- importar ---------------- */
    test('importar separa cópias, reconhece donos e traz os bônus', async p => {
      await comRan(p);
      assert.match(await p.locator('#otim-inv-badge').textContent(), /18 peças · 2 personagens/);
      assert.equal(await p.locator('#otim-copia option').count(), 2);
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '150');
      assert.equal(await p.locator('#otim-bonus-atk_final_pct').inputValue(), '20');
      assert.equal(await p.locator('#otim-bonus-qtd').textContent(), '2');
      assert(await p.locator('.otim-linha-atual').isVisible(), 'a build de hoje aparece antes de buscar');
      await p.locator('#otim-copia').selectOption('ran-2');
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '0');
      // "manter as atuais" prende as seis peças da cópia escolhida
      await p.locator('#otim-check-manter').check();
      await buscar(p);
      assert.equal(await linhas(p).count(), 1);
      assert.match(await p.locator('.ot-peca-dono').first().textContent(), /já está com ele/);
    });
    test('importar de novo atualiza os bônus, mas o que a pessoa digitou fica, inclusive no F5', async p => {
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('200');
      await importar(p, conta(undefined, 500));
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '550');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '200');
      await p.locator('#otim-btn-bonus').click();
      await p.locator('#otim-bonus-hp').fill('777');
      await p.locator('#otim-dialogo-bonus .ot-fechar').click();
      await importar(p, conta(undefined, 900));
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '950');
      assert.equal(await p.locator('#otim-bonus-hp').inputValue(), '777');
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p);
      assert.match(await p.locator('#otim-inv-badge').textContent(), /18 peças/);
      await escolher(p, 'Ran');
      assert.equal(await p.locator('#otim-bonus-hp').inputValue(), '777');
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '950');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '200');
    });
    test('arquivo pode ser solto na página; arquivo errado é explicado e não apaga as peças', async p => {
      await abrir(p);
      const soltar = (texto, nome) => p.evaluate(([texto, nome]) => {
        const dados = new DataTransfer();
        dados.items.add(new File([texto], nome));
        for (const tipo of ['dragover', 'drop']) document.querySelector('#otim-filtros-grid').dispatchEvent(new DragEvent(tipo, {bubbles:true, cancelable:true, dataTransfer:dados}));
      }, [texto, nome]);
      await soltar(JSON.stringify(conta()), 'solto.json');
      await p.waitForFunction(() => document.querySelector('#otim-inv-badge').textContent.includes('18'));
      assert(await p.locator('#otim-dropzone').isHidden());
      await soltar('isto não é um inventário', 'foto.txt');
      await p.waitForFunction(() => /Não consegui ler/.test(document.querySelector('#app-toast').textContent));
      assert.match(await p.locator('#otim-inv-badge').textContent(), /18 peças/);
      assert(await p.locator('#otim-btn-importar').isEnabled());
      await p.locator('#otim-btn-limpar-inv').click();
      assert(await p.locator('#otim-dropzone').isVisible());
      assert.equal(await p.evaluate(() => localStorage.getItem('e7_meu_inventario_local')), null);
    });
    test('arquivo regravado em UTF-16 (Bloco de Notas, PowerShell) também é lido', async p => {
      await abrir(p);
      const buffer = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(JSON.stringify(conta()), 'utf16le')]);
      await importar(p, {name:'gear.txt', mimeType:'text/plain', buffer}, 18);
    });
    test('metas feitas antes de importar as peças valem para elas', async p => {
      await abrir(p); await escolher(p, 'Ran');
      await p.locator('#filtro-spd-min').fill('210');
      await p.locator('#otim-conjunto-1').selectOption('set_speed');
      await p.locator('#otim-btn-bonus').click();
      await p.locator('#otim-bonus-atk').fill('999');
      await p.locator('#otim-dialogo-bonus .ot-fechar').first().click();
      await importar(p, conta());
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '210');
      assert.equal(await p.locator('#otim-conjunto-1').inputValue(), 'set_speed');
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '150', 'o bônus de verdade é o do arquivo');

      // sem peças de novo: vale o que foi digitado agora, e só se algo foi digitado
      await p.locator('#otim-btn-limpar-inv').click();
      await importar(p, conta());
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '210', 'limpar e importar sem mexer devolve as metas de antes');
      await p.locator('#otim-btn-limpar-inv').click();
      await p.locator('#filtro-spd-min').fill('260');
      await importar(p, conta());
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '260');
    });
    test('bônus digitado antes de importar fica quando o arquivo não traz nenhum', async p => {
      await abrir(p); await escolher(p, 'Ran');
      await p.locator('#otim-btn-bonus').click();
      await p.locator('#otim-bonus-atk').fill('999');
      await p.locator('#otim-dialogo-bonus .ot-fechar').first().click();
      const c = conta(); c.heroes = c.heroes.map(({name, id}) => ({name, id}));
      await importar(p, c);
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '999');
    });
    test('texto do arquivo aparece como texto, nunca como marcação', async p => {
      const mau = '<img src=x onerror="window.injetado=1">', c = conta(['ran-1']);
      c.heroes.push({name:mau, id:'mau'});
      for (const i of c.items) Object.assign(i, {name:mau, set:mau, rank:`"${mau}`, id:i.id + mau, substats:[{type:mau, value:3}]});
      c.items.push(...c.items.map(i => ({...i, id:i.id + '2', ingameEquippedId:'mau'})));
      await comRan(p, c);
      await buscar(p);
      await linhas(p).first().waitFor();
      await p.locator('#otim-btn-salvar').click();
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva').waitFor();
      await p.locator('#otim-dialogo-salvas .ot-fechar').click();
      await p.locator('.ot-multi[data-para="otim-proteger-herois"] button').click();
      await p.waitForTimeout(200);
      assert.equal(await p.locator('#painel-otimizador img[src="x"]').count(), 0);
      assert.equal(await p.evaluate(() => window.injetado), undefined);
      assert.match(await p.locator('#otim-pecas').textContent(), /<img src=x/);
    });

    /* ---------------- buscar ---------------- */
    test('busca pequena termina, sai em ordem e mostra a melhor build com as peças', async p => {
      await comRan(p);
      await p.locator('#otim-ordenar').selectOption('spd');
      await p.locator('#filtro-hp-min').fill('10000');
      await buscar(p);
      assert.match(await estado(p), /Busca completa/);
      assert.match(await p.locator('#otim-ritmo').textContent(), /todas resolvidas/);
      const spd = await coluna(p, 'spd');
      assert(spd.length > 10);
      assert.deepEqual(spd, [...spd].sort((a, b) => b - a));
      assert((await coluna(p, 'hp')).every(v => v >= 10000));
      assert.equal(await p.locator('.ot-peca').count(), 6);
      assert.match(await p.locator('#otim-atributos').innerText(), new RegExp(String(spd[0])));
      // ordenar pela coluna não busca de novo; clicar outra vez inverte
      await p.locator('#otim-cabeca [data-campo="hp"]').click();
      const hp = await coluna(p, 'hp');
      assert.deepEqual(hp, [...hp].sort((a, b) => b - a));
      await p.locator('#otim-cabeca [data-campo="hp"]').click();
      const sobe = await coluna(p, 'hp');
      assert.deepEqual(sobe, [...sobe].sort((a, b) => a - b));
      assert.equal(await p.locator('#otim-cabeca th[aria-sort="ascending"]').count(), 1);
      // e o teclado anda pela lista
      await p.locator('#otim-rolagem').focus();
      await p.keyboard.press('Home'); await p.keyboard.press('ArrowDown');
      assert.equal(await p.locator('.otim-linha-build[aria-selected="true"]').getAttribute('data-i'), '1');
      await p.keyboard.press('End');
      assert.equal(await p.locator('.otim-linha-build[aria-selected="true"]').getAttribute('data-i'), String(await total(p) - 1));
    });
    test('busca grande mostra builds no meio, para, continua e só desenha as linhas à vista', async p => {
      await comRan(p, contaGrande());
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      assert(await p.locator('#otim-btn-calcular').isDisabled());
      assert.equal(await p.locator('#otim-estimativa').textContent(), 'Procurando as melhores builds…');
      const [primeira] = await coluna(p, 'dmg');
      await p.waitForFunction(() => /1\.000/.test(document.querySelector('#otim-detalhes div:last-child dd').textContent));
      await p.locator('#otim-btn-cancelar').click();
      await parada(p);
      assert.match(await estado(p), /Continuar pode achar/);
      assert(await linhas(p).count() < 80, 'mil linhas na página travariam o celular');
      const [antes] = await coluna(p, 'dmg');
      assert(antes >= primeira);
      const tempo = await p.locator('#otim-ritmo').textContent();
      await p.waitForTimeout(500);
      assert.equal(await p.locator('#otim-ritmo').textContent(), tempo, 'parada é parada');
      await p.locator('#otim-btn-continuar').click();
      await p.waitForFunction(t => document.querySelector('#otim-ritmo').textContent !== t && document.querySelector('#otim-btn-barra').classList.contains('rodando'), tempo);
      await p.waitForTimeout(700);
      await p.locator('#otim-btn-cancelar').click(); await parada(p);
      assert((await coluna(p, 'dmg'))[0] >= antes, 'continuar nunca piora a lista');
      // rolar até o fim traz as últimas linhas
      await p.locator('#otim-rolagem').evaluate(e => { e.scrollTop = e.scrollHeight; });
      await p.waitForFunction(() => document.querySelector('.otim-linha-build[data-i="999"]'));
    });
    test('sair da aba encerra os trabalhadores e a lista continua lá na volta', async p => {
      await comRan(p, contaGrande());
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      assert(p.workers().length > 0);
      await p.evaluate(() => trocarGuia('personagens'));
      for (let i = 0; i < 40 && p.workers().length; i++) await p.waitForTimeout(50);
      assert.equal(p.workers().length, 0);
      await p.evaluate(() => trocarGuia('otimizador')); await pronto(p);
      assert(await linhas(p).count() > 0);
      assert(await p.locator('#otim-btn-calcular').isEnabled());
      assert(await p.locator('#otim-btn-continuar').isHidden(), 'sem trabalhadores não há o que continuar');
      await p.locator('#filtro-spd-min').fill('150');
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
    });
    test('trocar de personagem no meio larga a busca, e cada um guarda as suas metas', async p => {
      await comRan(p, contaGrande());
      await p.locator('#filtro-spd-min').fill('180');
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      await escolher(p, 'Achates');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '');
      await p.waitForTimeout(900);
      assert.equal(await linhas(p).count(), 0, 'resultado do anterior não aparece no novo');
      assert(await p.locator('#otim-btn-calcular').isEnabled());
      await escolher(p, 'Ran');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '180');
    });
    test('meta impossível e mínimo acima do máximo são explicados na hora, sem buscar', async p => {
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('900');
      await comEstado(p, 'Velocidade não passa de');
      assert.match(await estado(p), /você pediu 900/);
      await p.locator('#otim-btn-calcular').click();
      assert.equal(await linhas(p).count(), 0);
      assert(await p.locator('#otim-btn-calcular').isEnabled());
      await p.locator('#filtro-spd-min').fill('300'); await p.locator('#filtro-spd-max').fill('200');
      await comEstado(p, 'o mínimo está maior que o máximo');
      await p.locator('#otim-limpar-filtros').click();
      await comEstado(p, 'Tudo pronto');
      await p.locator('.ot-multi[data-para="otim-main-necklace"] button').click();
      await p.locator('.ot-multi[data-para="otim-main-necklace"] input[value="def"]').check();
      await comEstado(p, 'Não sobrou nenhuma peça para: colar');
      assert.match(await estado(p), /atributo principal \(3\)/);
    });
    test('proteger heróis e não usar peças dos outros tiram as peças certas', async p => {
      const c = conta(['ran-1', 'achates-1']);
      c.items = c.items.filter(i => i.id !== 'ran-1-Boot');     // a única bota é de Achates
      await comRan(p, c);
      const caixa = p.locator('.ot-multi[data-para="otim-proteger-herois"]');
      await caixa.locator('button').click();
      await caixa.locator('input[value="Achates"]').check();
      await comEstado(p, 'Não sobrou nenhuma peça para: bota');
      await caixa.locator('input[value="Achates"]').uncheck();
      await comEstado(p, 'Tudo pronto');
      await p.keyboard.press('Escape');
      await p.locator('#otim-check-equipados').uncheck();
      await comEstado(p, 'peças de outros heróis (6)');
      await p.locator('#otim-check-equipados').check();
      await p.locator('#otim-check-manter').check();
      await comEstado(p, 'Tudo pronto');
      assert.deepEqual(await p.locator('#otim-detalhes dd').evaluateAll(es => es.slice(0, 6).map(e => e.textContent)), ['1', '1', '1', '1', '1', '1']);
    });
    test('atributo principal aceita mais de um por acessório; Esc fecha a lista', async p => {
      const c = conta();
      c.items.filter(i => i.gear === 'Necklace').forEach((i, n) => { i.main.type = ['Attack', 'Health', 'CriticalHitDamagePercent'][n]; });
      await comRan(p, c);
      const caixa = p.locator('.ot-multi[data-para="otim-main-necklace"]'), resumo = () => caixa.locator('button').innerText();
      assert.match(await resumo(), /qualquer/);
      await caixa.locator('button').click();
      const larguras = () => p.locator('#otim-config .ot-multi[data-peca]').evaluateAll(es => es.map(e => Math.round(e.getBoundingClientRect().width)));
      const antes = await larguras();
      for (const v of ['att', 'max_hp']) await caixa.locator(`input[value="${v}"]`).check();
      assert(await caixa.locator('.ot-multi-lista').isVisible(), 'a lista fica aberta enquanto marca');
      assert.match(await resumo(), / \+1$/);
      assert.deepEqual(await larguras(), antes, 'marcar não empurra os vizinhos');
      await p.waitForFunction(() => document.querySelectorAll('#otim-detalhes dd')[3].textContent === '2');
      await p.keyboard.press('Escape');
      assert(await caixa.locator('.ot-multi-lista').isHidden());
      await p.locator('#otim-btn-limpar').click();
      assert.match(await resumo(), /qualquer/);
    });
    test('mudar uma escolha avisa que a lista é da busca anterior; Filtrar aperta sem buscar', async p => {
      await comRan(p);
      await buscar(p);
      const todas = await total(p), meta = Math.max(...await coluna(p, 'spd'));
      await p.locator('#filtro-spd-min').fill(String(meta));
      await comEstado(p, 'Você mudou as escolhas');
      await p.locator('#otim-btn-filtrar').click();
      assert.match(await estado(p), /builds da lista passam nos filtros/);
      assert((await coluna(p, 'spd')).every(v => v >= meta));
      assert(await total(p) < todas);
      await p.locator('#otim-btn-filtrar').click();
      assert.equal(await total(p), todas);
      await p.locator('#filtro-spd-min').fill('');
      await comEstado(p, 'Busca completa');

      // com o filtro ligado, qualquer mudança solta o filtro e volta a avisar
      await p.locator('#filtro-spd-min').fill(String(meta));
      await p.locator('#otim-btn-filtrar').click();
      assert(await total(p) < todas);
      await p.locator('#otim-conjunto-1').selectOption('set_max_hp');
      await comEstado(p, 'Você mudou as escolhas');
      assert.equal(await total(p), todas);
      assert.equal(await p.locator('#otim-btn-filtrar').getAttribute('aria-pressed'), 'false');
      await p.locator('#filtro-spd-min').fill('900');
      await comEstado(p, 'Velocidade não passa de');
    });
    test('buscar de novo começa a lista pelo alto; Filtrar sem lista só avisa', async p => {
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('900');
      await comEstado(p, 'Velocidade não passa de');
      await p.locator('#otim-btn-filtrar').click();
      assert.match(await aviso(p), /Busque primeiro/);
      assert.match(await estado(p), /Velocidade não passa de/);
      assert.equal(await p.locator('#otim-btn-filtrar').getAttribute('aria-pressed'), 'false');
      await p.locator('#filtro-spd-min').fill('');
      await buscar(p);
      await p.locator('#otim-rolagem').evaluate(a => { a.scrollTop = a.scrollHeight; });
      await p.waitForFunction(() => document.querySelector('.otim-linha-build').dataset.i > 100);
      await p.locator('#otim-ordenar').selectOption('ehp');
      await buscar(p);
      assert.equal(await p.locator('#otim-rolagem').evaluate(a => a.scrollTop), 0);
      assert.equal(await p.locator('.otim-linha-build[aria-selected="true"]').getAttribute('data-i'), '0');
    });
    test('o que muda durante a busca vale na tela assim que ela para', async p => {
      await comRan(p, (() => { const c = contaGrande(); c.items.filter(i => /-0$/.test(i.id)).forEach(i => { i.ingameEquippedId = 'ran-1'; }); return c; })());
      const ataque = () => p.locator('.otim-linha-atual td').nth(2).textContent();
      const antes = Number((await ataque()).replace(/\D/g, ''));
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      await p.locator('#otim-btn-bonus').click();
      await p.locator('#otim-bonus-atk').fill('1500');
      await p.locator('#otim-dialogo-bonus .ot-fechar').first().click();
      await p.waitForTimeout(250);
      assert(await p.locator('#otim-btn-calcular').isDisabled(), 'a busca ainda estava rodando');
      await p.locator('#otim-btn-cancelar').click(); await parada(p);
      assert.equal(Number((await ataque()).replace(/\D/g, '')), antes + 1500);
      await comEstado(p, 'Você mudou as escolhas');
    });
    test('a build clicada continua à mostra quando chegam mil melhores', async p => {
      await comRan(p, contaGrande(166));
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      // a última da lista é a primeira a sair quando chegam melhores
      await p.waitForFunction(() => {
        const a = document.querySelector('#otim-rolagem'), ultima = [...document.querySelectorAll('.otim-linha-build')].at(-1);
        a.scrollTop = a.scrollHeight;
        if (ultima?.dataset.i !== '999') return false;
        ultima.click();
        return true;
      });
      const pecas = () => p.locator('.ot-peca').evaluateAll(es => es.map(e => e.dataset.id).join());
      const minha = await pecas();
      await p.waitForFunction(() => !document.querySelector('.otim-linha-build[aria-selected="true"]') && document.querySelector('.otim-linha-build')
        && !document.querySelector('#otim-btn-barra').disabled, null, {timeout:14000});
      await p.waitForTimeout(700);
      assert.equal(await pecas(), minha);
    }, {init:() => Object.defineProperty(navigator, 'hardwareConcurrency', {get:() => 2})});
    test('rolar a página com o dedo sobre um controle deslizante não muda o valor', async p => {
      await comRan(p);
      const barra = p.locator('#otim-melhores');
      const gesto = (fim, valor) => barra.evaluate((e, [fim, valor]) => {
        e.dispatchEvent(new PointerEvent('pointerdown', {bubbles:true}));
        e.value = valor; e.dispatchEvent(new Event('input', {bubbles:true}));
        e.dispatchEvent(new PointerEvent(fim, {bubbles:true}));
      }, [fim, valor]);
      await gesto('pointercancel', '40');
      assert.equal(await barra.inputValue(), '100');
      assert.match(await p.locator('.ot-melhores').textContent(), /100/);
      await gesto('pointerup', '40');
      assert.equal(await barra.inputValue(), '40');
    });
    test('em janela baixa, Buscar e Filtrar levam até a lista e o erro vira aviso', async p => {
      await comRan(p);
      const dentro = () => p.waitForFunction(() => { const r = document.querySelector('#otim-estimativa').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
      // o Playwright às vezes rola a página para clicar; aqui a conta parte sempre do alto
      const doAlto = botao => p.evaluate(b => { document.querySelector('main').scrollTop = 0; document.querySelector(b).click(); }, botao);
      await p.locator('#filtro-spd-min').fill('900');
      await doAlto('#otim-btn-calcular');
      assert.match(await aviso(p), /Velocidade não passa de/);
      await p.locator('#filtro-spd-min').fill('');
      await doAlto('#otim-btn-calcular'); await parada(p);
      await dentro();
      await p.locator('#filtro-spd-min').fill('200');
      await doAlto('#otim-btn-filtrar');
      await dentro();
      // em janela alta a linha já está à vista, e a página não se mexe
      await p.setViewportSize({width:1440, height:1000});
      await doAlto('#otim-btn-calcular'); await parada(p); await p.waitForTimeout(400);
      assert.equal(await p.evaluate(() => document.querySelector('main').scrollTop), 0);
    }, {tela:{viewport:{width:1366, height:650}}});
    test('lista de marcar fecha ao sair dela com Tab', async p => {
      await comRan(p);
      const colar = p.locator('.ot-multi[data-para="otim-main-necklace"]');
      await colar.locator('button').press('Enter');
      assert(await colar.locator('.ot-multi-lista').isVisible());
      for (let i = await colar.locator('input').count(); i > 0; i--) await p.keyboard.press('Tab');
      assert(await colar.locator('.ot-multi-lista').isHidden());
      assert(await p.evaluate(() => document.activeElement.closest('.ot-multi')?.dataset.para === 'otim-main-ring'));
    });
    test('clique demorado numa linha vale mesmo com a lista chegando', async p => {
      await comRan(p, contaGrande());
      await p.locator('#otim-ordenar').selectOption('cp');
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).nth(6).waitFor();
      await p.locator('#otim-rolagem').scrollIntoViewIfNeeded();
      const caixa = await p.locator('#otim-rolagem').boundingBox();
      await p.evaluate(() => { window.__cliques = 0; document.querySelector('#otim-rolagem').addEventListener('click', e => { if (e.target.closest('tr[data-i]')) window.__cliques++; }); });
      for (let i = 0; i < 14; i++) {
        await p.mouse.move(caixa.x + 200, caixa.y + 100 + (i % 5) * 26);
        await p.mouse.down(); await p.waitForTimeout(320); await p.mouse.up();
        await p.waitForTimeout(60);
      }
      assert.equal(await p.evaluate(() => window.__cliques), 14);
      assert(await p.locator('#otim-btn-barra').evaluate(b => b.classList.contains('rodando')), 'a busca ainda estava rodando');
    });
    test('conjunto, principal e prioridade chegam à busca; o terceiro conjunto só aparece quando cabe', async p => {
      await comRan(p, contaGrande(12));
      assert(await p.locator('#otim-conjunto-3').isHidden());
      await p.locator('#otim-conjunto-1').selectOption('set_max_hp');
      await p.locator('#otim-conjunto-2').selectOption('set_cri');
      assert(await p.locator('#otim-conjunto-3').isVisible());
      await p.locator('#otim-conjunto-1').selectOption('set_speed');
      assert(await p.locator('#otim-conjunto-3').isHidden());
      await p.locator('#otim-conjunto-2').selectOption('');
      await p.locator('#otim-btn-calcular').click(); await linhas(p).first().waitFor(); await parada(p);
      assert(await p.locator('.otim-linha-build').evaluateAll(ls => ls.length > 0 && ls.every(l => l.cells[1].querySelector('img[alt*="elocidade"]'))));
      await p.locator('#otim-prio-spd').fill('3');
      await p.locator('#otim-melhores').fill('30');
      await p.waitForFunction(() => /melhores % da prioridade/.test(document.querySelector('#otim-detalhes').innerHTML));
      assert.equal(await p.locator('#otim-melhores-valor').textContent(), '30%');
      await p.locator('#otim-btn-limpar').click();
      assert.equal(await p.locator('#otim-conjunto-1').inputValue(), '');
      assert.equal(await p.locator('#otim-prio-spd').inputValue(), '0');
    });
    test('busca de um minuto ou mais segura a tela acesa e solta no fim', async p => {
      await comRan(p);
      await buscar(p);
      assert.deepEqual(await p.evaluate(() => window.__tela), {pedidos:0, soltas:0}, 'a rápida não mexe na tela');
      await p.locator('#otim-tempo').selectOption('60');
      await buscar(p);
      await p.waitForFunction(() => window.__tela.soltas === 1);
      assert.equal(await p.evaluate(() => window.__tela.pedidos), 1);
    }, {init:() => {
      window.__tela = {pedidos:0, soltas:0};
      Object.defineProperty(navigator, 'wakeLock', {configurable:true, value:{request:async () => { window.__tela.pedidos++; return {async release() { window.__tela.soltas++; }}; }}});
    }});
    test('sem trabalhadores, a busca diz que não abriu em vez de ficar presa', async p => {
      await comRan(p);
      await p.evaluate(() => { window.Worker = class { constructor() { throw new Error('bloqueado'); } }; });
      await p.locator('#otim-btn-calcular').click();
      assert.match(await estado(p), /não abriu neste navegador/);
      assert(await p.locator('#otim-btn-calcular').isEnabled());
    });

    /* ---------------- build escolhida ---------------- */
    test('comparar, equipar, desfazer, excluir peça e builds salvas', async p => {
      await comRan(p);
      await buscar(p);
      await linhas(p).nth(3).click();
      const pecas = await p.locator('.ot-peca').evaluateAll(es => es.map(e => e.dataset.id));
      await p.locator('#otim-btn-comparar').click();
      assert.match(await p.locator('#otim-atributos-rotulo').textContent(), /comparada/);
      await p.locator('#otim-btn-comparar').click();

      await p.locator('#otim-btn-equipar').click();
      assert.match(await p.locator('#otim-btn-equipar').textContent(), /Desfazer/);
      const vestidas = () => p.evaluate(() => JSON.parse(localStorage.getItem('e7_meu_inventario_local')).filter(i => i.equipadoPor === 'Ran' && i.equippedById === 'ran-1').map(i => i.id).sort());
      assert.deepEqual(await vestidas(), [...pecas].sort());
      assert.match(await estado(p), /Busca completa/, 'equipar não invalida a lista');
      // com outra build à mostra o botão equipa essa outra; de volta à equipada, desfaz
      await linhas(p).nth(8).click();
      assert.equal((await p.locator('#otim-btn-equipar').textContent()).trim(), 'Equipar');
      await linhas(p).nth(3).click();
      assert.equal((await p.locator('#otim-btn-equipar').textContent()).trim(), 'Desfazer');
      await p.locator('#otim-btn-equipar').click();
      assert.deepEqual(await vestidas(), SLOTS.map(s => 'ran-1-' + s).sort());
      assert.match(await aviso(p), /Desfeito/);

      await p.locator('#otim-btn-salvar').click();
      assert.equal(await p.locator('#otim-salvas-qtd').textContent(), '1');
      await p.locator('#otim-btn-salvar').click();
      assert.equal(await p.locator('#otim-salvas-qtd').textContent(), '1', 'a mesma build não entra duas vezes');

      const fora = pecas[0], antes = await total(p);
      await p.locator(`.ot-peca[data-id="${fora}"] [data-excluir]`).click();
      assert.equal(await total(p), antes * 2 / 3, 'saem da lista as builds com a peça, uma de três armas');
      assert.match(await p.locator('#otim-excluidas').textContent(), /1 peça excluída/);
      await buscar(p);
      assert.equal(await p.locator('#otim-detalhes dd').first().textContent(), '2');
      await p.locator('#otim-excluidas').click();
      assert(await p.locator('#otim-excluidas').isHidden());

      // a salva abre mesmo com outro personagem na tela e sem as peças no inventário
      await escolher(p, 'Achates');
      await p.locator('#otim-btn-limpar-inv').click();
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva [data-ver]').click();
      assert.equal(await heroi(p), 'Ran');
      assert.deepEqual(await p.locator('.ot-peca').evaluateAll(es => es.map(e => e.dataset.id)), pecas);
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva [data-apagar]').click();
      assert.equal(await p.locator('.ot-salva').count(), 0);
    });
    test('Desfazer é só da build equipada: ordenar ou abrir uma salva volta a ser Equipar', async p => {
      const c = conta(); c.items.forEach(i => { delete i.ingameEquippedId; }); c.heroes.forEach(h => { h.equipment = {}; });
      await comRan(p, c);
      await buscar(p);
      const texto = async () => (await p.locator('#otim-btn-equipar').textContent()).trim(), pecas = () => p.locator('.ot-peca').evaluateAll(es => es.map(e => e.dataset.id).sort());
      const vestidas = () => p.evaluate(() => JSON.parse(localStorage.getItem('e7_meu_inventario_local')).filter(i => i.equipadoPor === 'Ran').map(i => i.id).sort());
      await linhas(p).nth(20).click();
      const salva = await pecas();
      await p.locator('#otim-btn-salvar').click();
      await linhas(p).nth(0).click();
      assert.match(await p.locator('#otim-copia option').first().textContent(), /0\/6/);
      await p.locator('#otim-btn-equipar').click();
      assert.match(await p.locator('#otim-copia option').first().textContent(), /6\/6/, 'o seletor conta as peças de agora');
      assert.equal(await texto(), 'Desfazer');
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva [data-ver]').click();
      assert.deepEqual(await pecas(), salva);
      assert.equal(await texto(), 'Equipar');
      await p.locator('#otim-btn-equipar').click();
      assert.deepEqual(await vestidas(), salva);
    });
    test('Equipar não esconde o aviso de que as escolhas mudaram, nem prende as peças antigas', async p => {
      await comRan(p);
      await buscar(p);
      await linhas(p).nth(3).click();
      const novas = await p.locator('.ot-peca').evaluateAll(es => es.map(e => e.dataset.id).sort());
      const minhas = () => p.evaluate(() => JSON.parse(localStorage.getItem('e7_meu_inventario_local')).filter(i => i.equippedById === 'ran-1').map(i => i.id).sort());
      await p.locator('#filtro-spd-min').fill('150');
      await comEstado(p, 'Você mudou as escolhas');
      for (const vez of ['equipar', 'desfazer']) {
        await p.locator('#otim-btn-equipar').click();
        assert.match(await estado(p), /Você mudou as escolhas/, vez);
      }
      await p.locator('#filtro-spd-min').fill('');
      await comEstado(p, 'Busca completa');
      // com um pedido inválido na tela, as seis de antes também são liberadas
      await p.locator('#filtro-spd-min').fill('300'); await p.locator('#filtro-spd-max').fill('200');
      await comEstado(p, 'o mínimo está maior que o máximo');
      assert(await p.locator('.otim-linha-atual').isVisible(), 'a build atual continua à vista');
      await linhas(p).nth(3).click();
      await p.locator('#otim-btn-equipar').click();
      assert.deepEqual(await minhas(), novas);
    });
    test('build salva abre na cópia em que foi salva; sem peças, Equipar explica', async p => {
      await comRan(p);
      await p.locator('#otim-copia').selectOption('ran-2');
      await buscar(p);
      await linhas(p).nth(1).click();
      const ataque = () => p.locator('#otim-atributos b').first().textContent();
      const antes = await ataque();
      await p.locator('#otim-btn-salvar').click();
      await escolher(p, 'Achates');
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva [data-ver]').click();
      assert.equal(await p.locator('#otim-copia').inputValue(), 'ran-2');
      assert.equal(await ataque(), antes);
      await p.locator('#otim-btn-limpar-inv').click();
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva [data-ver]').click();
      await p.locator('#otim-btn-equipar').click();
      assert.match(await aviso(p), /peças que não estão mais no seu inventário/);
    });
    test('Médias que chegam depois da troca de cópia não mexem na outra', async p => {
      await p.route('**/api/heroi/*/builds', async r => { await new Promise(ok => setTimeout(ok, 900)); await json(r, {rows:[{atk:4000, def:1100, hp:11000, spd:280, chc:100, chd:300, eff:0, efr:10, sets:[]}]}); });
      await comRan(p);
      await p.locator('#otim-btn-medias').click();
      await p.locator('#otim-copia').selectOption('ran-2');
      await p.locator('#filtro-hp-min').fill('7777');
      await p.waitForFunction(() => !document.querySelector('#otim-btn-medias').disabled);
      assert.deepEqual([await p.locator('#filtro-hp-min').inputValue(), await p.locator('#filtro-spd-min').inputValue()], ['7777', '']);
    });
    test('Médias preenche metas e conjuntos a partir das builds dos jogadores', async p => {
      const build = {atk:4000, def:1100, hp:11000, spd:280, chc:100, chd:300, eff:0, efr:10, sets:[{key:'set_speed', pieces:4}, {key:'set_cri', pieces:2}]};
      let resposta = {rows:[build, {...build, spd:260}, {...build, sets:[{key:'set_att', pieces:4}]}]}, status = 500;
      await p.route('**/api/heroi/*/builds', r => json(r, resposta, status));
      await abrir(p); await escolher(p, 'Ran');
      await p.locator('#otim-btn-medias').click();
      await p.waitForFunction(() => /Não deu para carregar/.test(document.querySelector('#app-toast').textContent));
      status = 200;
      await p.locator('#otim-btn-medias').click();
      await p.waitForFunction(() => document.querySelector('#filtro-spd-min').value);
      const meta = c => p.locator(`#filtro-${c}-min`).inputValue();
      assert.equal(await meta('spd'), '255');
      assert.equal(await meta('chc'), '90');
      assert.equal(await meta('efr'), '', 'atributo em que ninguém investe não vira meta');
      assert.deepEqual([await p.locator('#otim-conjunto-1').inputValue(), await p.locator('#otim-conjunto-2').inputValue()], ['set_speed', 'set_cri']);
    });

    /* ---------------- campo do personagem ---------------- */
    test('campo do personagem: variante digitada tecla a tecla escolhe o herói certo', async p => {
      await abrir(p);
      const campo = p.locator('#otim-heroi-busca');
      for (const [texto, nome] of [['Ras Aventureiro', 'Adventurer Ras'], ['Yufina Abissal', 'Abyssal Yufine'], ['Ainos 2.0', 'Ainos 2.0'], ['Rangwald', 'Ragnvald'], ['Ras', 'Ras']]) {
        await campo.click(); await campo.press('Control+A'); await campo.press('Backspace');
        assert.equal(await heroi(p), '', 'apagar o campo não escolhe ninguém');
        await campo.pressSequentially(texto, {delay:15});
        await campo.press('Enter');
        assert.equal(await heroi(p), nome, texto);
      }
      // o prefixo de outro nome não troca o escolhido no meio da digitação
      await escolher(p, 'Belian');
      await campo.click(); await campo.press('Control+A');
      await campo.pressSequentially('Ras ', {delay:15});
      assert.equal(await campo.inputValue(), 'Ras ');
      assert.notEqual(await heroi(p), 'Ras');
      // texto que não é de ninguém não segue valendo para o anterior
      await campo.fill('zzzzqqq');
      await p.locator('#otim-btn-calcular').click();
      assert.equal(await heroi(p), '');
      assert.match(await p.locator('#otim-heroi-tags').textContent(), /Escolha um personagem/);
    });
    test('digitar o personagem e clicar direto em Buscar, numa opção ou no item da lista funciona', async p => {
      await comRan(p, conta());
      const campo = p.locator('#otim-heroi-busca'), travadas = p.locator('#otim-check-travados');
      const digitar = async texto => { await campo.click(); await campo.press('Control+A'); await campo.pressSequentially(texto, {delay:15}); };
      // (com muitos nomes a lista cobre o Buscar; com um só, ele fica à mão)
      await digitar('Belian');
      await p.waitForFunction(() => document.querySelectorAll('.ot-lista-item').length === 1);
      await clicar(p, p.locator('#otim-btn-calcular'));
      await linhas(p).first().waitFor();
      assert.equal(await heroi(p), 'Belian');
      // com a página rolada até o fim, trocar de personagem a encurta: o botão não pode fugir do clique
      await escolher(p, 'Ran');
      await digitar('Belian');
      await p.waitForFunction(() => document.querySelectorAll('.ot-lista-item').length === 1);
      await p.evaluate(() => { const m = document.querySelector('main'), b = document.querySelector('#otim-btn-calcular'); m.scrollTop += b.getBoundingClientRect().top - 130; });
      assert(await p.evaluate(() => document.querySelector('main').scrollTop) > 60, 'a página rolou');
      await clicar(p, p.locator('#otim-btn-calcular'));
      await linhas(p).first().waitFor();
      assert.equal(await p.evaluate(() => document.querySelector('#painel-otimizador').style.minHeight), '');
      await escolher(p, 'Ran');
      assert.equal(await travadas.isChecked(), true);
      await digitar('Ras');
      await clicar(p, travadas);
      assert.equal(await heroi(p), 'Ras');
      assert.equal(await travadas.isChecked(), false);
      await p.waitForTimeout(250);
      await escolher(p, 'Ran');
      assert.equal(await travadas.isChecked(), true, 'a escolha do anterior não muda');
      await digitar('Yufina');
      await p.locator('.ot-lista-item', {hasText:'Yufina Abissal'}).click();
      assert.equal(await heroi(p), 'Abyssal Yufine');
      assert(await p.locator('#otim-heroi-dropdown').isHidden());
      await digitar('Ras'); await campo.press('Tab');
      assert.equal(await heroi(p), 'Ras');
    });
    test('com o campo apagado, mexer numa meta não altera a do personagem anterior', async p => {
      await comRan(p);
      const campo = p.locator('#otim-heroi-busca'), spd = p.locator('#filtro-spd-min');
      await spd.fill('180'); await spd.press('Tab');
      await campo.click(); await campo.press('Control+A'); await campo.press('Backspace');
      assert.equal(await spd.inputValue(), '', 'sem personagem, as metas dele saem da tela');
      await spd.fill('250'); await spd.press('Tab');
      await escolher(p, 'Belian'); await escolher(p, 'Ran');
      assert.equal(await spd.inputValue(), '180');
    });
    test('catálogo fora do ar: a lista oferece tentar de novo e funciona', async p => {
      let falhar = true, pedidos = 0;
      await p.route('**/api/herois', r => { pedidos++; return falhar ? json(r, {erro:'fora'}, 500) : r.continue(); });
      await p.goto(base + '/otimizador', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => document.querySelector('#filtro-spd-min') && document.querySelector('#painel-otimizador').getAttribute('aria-busy') === 'false');
      await p.locator('#otim-heroi-busca').click();
      await p.locator('#otim-heroi-dropdown .nota-retry').waitFor();
      assert(pedidos < 6, `${pedidos} pedidos`);
      falhar = false;
      await clicar(p, p.locator('#otim-heroi-dropdown .nota-retry'));
      await p.locator('.ot-lista-item').first().waitFor();
    });
    test('o rosto do personagem fica no meio da moldura', async p => {
      await abrir(p);
      const rostos = await p.evaluate(async () => (await (await fetch('/api/otimizador/opcoes')).json()).retratos);
      const codigo = {Ran:'c1118', Ruele:'c1022'};
      let vistos = 0;
      for (const [nome, c] of Object.entries(codigo)) {
        if (!rostos[c]) continue;                         // cópia sem as imagens em cache
        await p.locator('#otim-heroi-busca').fill(nome === 'Ruele' ? 'Ruele of Light' : nome);
        await p.locator('#otim-heroi-busca').press('Enter');
        await p.waitForFunction(() => { const i = document.querySelector('#otim-heroi-portrait'); return !i.hidden && i.naturalWidth && i.getBoundingClientRect().width; });
        const desvio = await p.evaluate(x => {
          const i = document.querySelector('#otim-heroi-portrait').getBoundingClientRect(), m = document.querySelector('#otim-arte').getBoundingClientRect();
          return i.left + i.width * x - (m.left + m.width / 2);
        }, rostos[c].x);
        assert(Math.abs(desvio) < 2, `${nome}: ${desvio}`);
        vistos++;
      }
      console.log(`   (${vistos} retratos conferidos)`);
    });

    /* ---------------- idioma, armazenamento e configuração antiga ---------------- */
    test('trocar o idioma mantém escolhas e lista, e tudo sai em inglês', async p => {
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('150');
      await p.locator('#otim-conjunto-1').selectOption('set_speed');
      await buscar(p);
      const n = await total(p);
      assert.equal(await p.locator('#ot-t-atributos-nome').textContent(), 'Atributos');
      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(() => /Search complete/.test(document.querySelector('#otim-estimativa').textContent));
      assert.equal(await total(p), n);
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '150');
      assert.equal(await p.locator('#otim-conjunto-1').inputValue(), 'set_speed');
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '150');
      const texto = await p.locator('#painel-otimizador').innerText();
      assert(!/[ãõçáéíóú]/i.test(texto.replace(/Epic|pt-BR/g, '')), 'sobrou português: ' + texto.match(/.*[ãõçáéíóú].*/gi)?.slice(0, 5).join(' | '));
      assert(await p.getByRole('combobox', {name:'Hero', exact:true}).isVisible(), 'o campo é anunciado no idioma da página');
      await p.evaluate(() => trocarIdioma('pt'));
      await p.waitForFunction(() => /Busca completa/.test(document.querySelector('#otim-estimativa').textContent));
      assert.equal(await p.locator('#otim-btn-calcular').textContent(), 'Buscar');
    });
    test('trocar o idioma no meio da busca não acusa mudança nem troca o botão de parar', async p => {
      await comRan(p, contaGrande());
      const banidos = p.locator('.ot-multi[data-para="otim-banidos"]');
      await banidos.locator('button').click();
      for (const c of ['set_acc', 'set_def', 'set_cri_dmg', 'set_penetrate']) await banidos.locator(`input[value="${c}"]`).check();
      await p.keyboard.press('Escape');
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      await p.evaluate(() => trocarIdioma('en'));
      assert.deepEqual([await p.locator('#otim-btn-barra').textContent(), await p.locator('#otim-btn-calcular').textContent()], ['Stop', 'Searching…']);
      await p.locator('#otim-btn-cancelar').click(); await parada(p);
      assert(await p.locator('#otim-btn-continuar').isVisible());
      await p.evaluate(() => trocarIdioma('pt'));
      assert(await p.locator('#otim-btn-continuar').isVisible());
      assert.match(await estado(p), /melhor achado até aqui/);
    });
    test('de 701 a 1920 px nada vaza da moldura nem fica um número sobre o outro', async p => {
      const c = conta();
      c.heroes[0].equipment = {}; c.items.forEach(i => { if (i.ingameEquippedId === 'ran-1') i.ingameEquippedId = 'undefined'; });
      await comRan(p, c);
      await p.locator('#otim-ordenar').selectOption('ehp');
      await buscar(p);
      for (const width of [720, 801, 834, 900, 1024, 1181, 1380, 1381, 1440, 1470, 1490, 1491, 1920]) {
        await p.setViewportSize({width, height:900});
        const alturas = () => p.evaluate(() => ['atk', 'ehp'].map(c => Math.round(document.querySelector(`#filtro-${c}-min`).getBoundingClientRect().top - document.querySelector('.ot-faixa').getBoundingClientRect().top)));
        const vazio = await alturas();
        for (const c of ['cp', 'ehp']) await p.locator(`#filtro-${c}-min`).fill('150000');
        await p.waitForFunction(() => document.querySelector('#otim-qtd-atributos').textContent === '1');
        assert.deepEqual(await alturas(), vazio, 'a quantidade não empurra os campos em ' + width);
        const cortados = await p.evaluate(() => ['cp', 'ehp'].filter(c => { const e = document.querySelector(`#filtro-${c}-min`), f = getComputedStyle(e), t = document.createElement('canvas').getContext('2d'); t.font = `${f.fontWeight} ${f.fontSize} ${f.fontFamily}`; return t.measureText('150000').width > e.clientWidth - parseFloat(f.paddingLeft) - parseFloat(f.paddingRight); }));
        assert.deepEqual(cortados, [], 'número de seis dígitos cabe em ' + width);
        for (const c of ['cp', 'ehp']) await p.locator(`#filtro-${c}-min`).fill('');
        await p.waitForFunction(() => document.querySelector('#otim-qtd-atributos').textContent === '');
        const r = await p.evaluate(() => {
          // um herói forte e sem peças antes: os maiores números que a coluna recebe
          const poder = document.querySelector('.ot-nota');
          poder.querySelector('b').textContent = '170.164'; poder.querySelector('i').textContent = '+153.839';
          const main = document.querySelector('main'), moldura = document.querySelector('.ot-faixa').getBoundingClientRect();
          const fora = [...document.querySelectorAll('.ot-faixa .ot-bloco, .ot-faixa input, .ot-faixa select:not([multiple]), .ot-faixa button')].filter(e => e.offsetWidth && !e.closest('[hidden]') && e.getBoundingClientRect().right > moldura.right + 1).map(e => e.id || e.className);
          const juntos = [...document.querySelectorAll('.ot-atributo')].filter(l => { const f = [...l.children].filter(e => e.textContent || e.tagName === 'IMG').map(e => { const x = document.createRange(); x.selectNodeContents(e); return e.tagName === 'IMG' ? e.getBoundingClientRect() : x.getBoundingClientRect(); }); return f.some((r, i) => i && r.left < f[i - 1].right - 0.5); }).map(l => l.textContent);
          return {rola:main.scrollWidth - main.clientWidth, fora, juntos};
        });
        assert.deepEqual(r, {rola:0, fora:[], juntos:[]}, width + ' px');
      }
    });
    test('escolhas e peças guardadas pela tela antiga continuam valendo', async p => {
      await abrir(p); await escolher(p, 'Ran');
      assert.equal(await p.locator('#otim-aprimoramento').inputValue(), '0');
      assert(await p.locator('#otim-check-travados').isChecked(), 'peça travada passou a entrar por padrão');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '210');
      assert.equal(await p.locator('#otim-bonus-atk').inputValue(), '321');
      assert.equal(await p.locator('#otim-bonus-chc').inputValue(), '7');
      assert.match(await p.locator('.ot-multi[data-para="otim-main-ring"]').textContent(), /Ataque/);
      assert(await p.locator('.otim-linha-atual').isVisible());
    }, {init:() => {
      const peca = (slot, i) => ({id:'v' + i, slot, set:'set_speed', level:85, enhance:15, locked:true, equipadoPor:'Ran', equippedById:'r1', main_stat:{type:'speed', value:40}, substats:[{type:'speed', value:8}]});
      const copia = {nome:'Ran', id:'r1', bonus_atk:321, bonus_cri:7, equipados:['v0', 'v1', 'v2', 'v3', 'v4', 'v5']};
      localStorage.setItem('e7_meu_inventario_local', JSON.stringify(['Weapon', 'Helm', 'Armor', 'Necklace', 'Ring', 'Boot'].map(peca)));
      localStorage.setItem('e7_meus_herois_local', JSON.stringify({Ran:{...copia, copias:[copia]}}));
      localStorage.setItem('e7-otim-config-v2:Ran:r1', JSON.stringify({campos:{'filtro-spd-min':'210', 'otim-check-maximo':false, 'otim-check-travados':false, 'otim-main-ring':'att_rate'}, bonus:{atk:321}, editados:[], excluidos:[]}));
    }});
    test('peças que não cabem no navegador ficam na memória, com aviso', async p => {
      await abrir(p); await importar(p, conta());
      assert.match(await aviso(p), /não couberam/);
      assert(await p.locator('#otim-inv-badge.ot-aviso').isVisible());
      await p.evaluate(() => trocarGuia('gvg'));
      await p.evaluate(() => trocarGuia('otimizador')); await pronto(p);
      await escolher(p, 'Ran');
      await buscar(p);
      assert(await linhas(p).count() > 0);
    }, {init:() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'e7_meu_inventario_local') throw new DOMException('cheio', 'QuotaExceededError'); return o.call(this, k, v); }; }});
    test('gravação pela metade volta ao par antigo: herói velho nunca fica com peça nova', async p => {
      await abrir(p); await importar(p, conta());
      await p.evaluate(() => { window.__quebrar = true; });
      await importar(p, conta(['ran-1']));
      assert.match(await aviso(p), /não couberam/);
      assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('e7_meu_inventario_local')).length), 18);
      assert.equal(await p.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('e7_meus_herois_local'))).length), 2);
    }, {init:() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__quebrar && k === 'e7_meus_herois_local') throw new DOMException('cheio', 'QuotaExceededError'); return o.call(this, k, v); }; }});
    test('armazenamento todo bloqueado: importa, busca e avisa ao salvar', async p => {
      await comRan(p);
      await buscar(p);
      assert(await linhas(p).count() > 0);
      await p.locator('#otim-btn-salvar').click();
      assert.match(await aviso(p), /sem espaço/);
    }, {init:() => { for (const n of ['getItem', 'setItem', 'removeItem']) Storage.prototype[n] = () => { throw new DOMException('blocked', 'SecurityError'); }; }});

    /* ---------------- celular ---------------- */
    for (const width of [390, 360, 320]) test(`celular de ${width} px: tudo cabe, blocos abrem e o botão do pé busca e para`, async p => {
      await abrir(p);
      const cabe = async onde => assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('main').scrollWidth <= innerWidth), 'passou da largura: ' + onde);
      await cabe('vazio');
      await importar(p, contaGrande());
      await escolher(p, 'Ran');
      assert(await p.locator('#filtro-spd-min').isHidden(), 'os blocos começam fechados');
      for (const bloco of await p.locator('.ot-dobra .ot-abre').all()) { await bloco.scrollIntoViewIfNeeded(); await bloco.tap(); assert.equal(await bloco.getAttribute('aria-expanded'), 'true'); }
      await cabe('blocos abertos');
      // pedido impossível: a linha que explica está longe do dedo, então vem um aviso
      await p.locator('#filtro-spd-min').fill('900');
      await p.locator('#otim-btn-barra').tap();
      await p.waitForFunction(() => /Velocidade não passa de/.test(document.querySelector('#app-toast').textContent));
      await p.locator('#filtro-spd-min').fill('');
      assert(await p.evaluate(() => [...document.querySelectorAll('#painel-otimizador input:not([type="checkbox"]):not([type="range"]):not([type="file"]), #painel-otimizador select:not([multiple])')].every(e => parseFloat(getComputedStyle(e).fontSize) >= 16)), 'letra menor que 16 px faz o iPhone dar zoom');
      await p.locator('#otim-ordenar').selectOption('ehp');
      await p.locator('#otim-btn-barra').tap();
      await linhas(p).first().waitFor();
      assert.equal(await p.locator('#otim-btn-barra').textContent(), 'Parar');
      assert.equal(await p.locator('#otim-cabeca button').first().getAttribute('data-campo'), 'ehp', 'a coluna da ordem vem primeiro');
      await p.locator('#otim-btn-barra').tap(); await parada(p);
      // ordenar por uma coluna lá da direita traz a tabela de volta, com a coluna à vista
      await p.locator('#otim-rolagem').evaluate(a => { a.scrollLeft = 520; });
      await p.locator('#otim-cabeca button[data-campo="dmgps"]').tap();
      assert.equal(await p.locator('#otim-rolagem').evaluate(a => a.scrollLeft), 0);
      assert.equal(await p.locator('#otim-cabeca th.ordem button').getAttribute('data-campo'), 'dmgps');
      await linhas(p).nth(2).tap();
      assert.equal(await p.locator('.otim-linha-build[aria-selected="true"]').getAttribute('data-i'), '2');
      await cabe('com resultado');
      const topo = await p.evaluate(() => document.querySelector('#otim-resultados').getBoundingClientRect().top);
      assert(topo < 844, 'buscar leva até a lista');
      const juntos = await p.evaluate(() => [...document.querySelectorAll('.ot-atributo')].filter(l => { const f = [...l.children].filter(e => e.textContent).map(e => { const x = document.createRange(); x.selectNodeContents(e); return x.getBoundingClientRect(); }); return f.some((r, i) => i && r.left < f[i - 1].right - 0.5); }).map(l => l.textContent));
      assert.deepEqual(juntos, [], 'números um sobre o outro');
      const altura = () => p.evaluate(() => getComputedStyle(document.querySelector('.app-toast')).bottom);
      assert.equal(await altura(), '84px');
      await p.evaluate(() => trocarGuia('gvg'));
      assert.equal(await altura(), '26px', 'o aviso das outras abas não sobe');
    }, {tela:{viewport:{width, height:844}, isMobile:true, hasTouch:true}});

    // quatro por vez: cada teste tem a própria janela e não divide nada com os outros
    await Promise.all(Array.from({length:4}, async () => { while (fila.length) await rodar(...fila.shift()); }));
    console.log(`${passed} testes do otimizador passaram.`);
    if (falhas.length) { console.error(`${falhas.length} falharam: ${falhas.join('; ')}`); process.exitCode = 1; }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
