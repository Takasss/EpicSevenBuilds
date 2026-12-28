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
  const test = (...args) => { if (!so || so.split('|').some(parte => args[0].includes(parte))) fila.push(args); };
  async function rodar(nome, run, {init, idioma, tela = {viewport:{width:1440, height:1000}}} = {}) {
    const context = await browser.newContext(tela), p = await context.newPage(), erros = [], enviados = [];
    p.setDefaultTimeout(15000);
    p.on('pageerror', e => erros.push(e.message));
    p.on('request', r => { if (r.method() !== 'GET' && !r.url().includes('/api/presenca')) enviados.push(r.url()); });
    for (const rota of ['status', 'presenca']) await p.route(`**/api/${rota}`, r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    // sem média, o personagem abre sem metas; os testes que tratam dela respondem com a sua
    await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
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
  const coluna = (p, campo) => campo === 'dmg' ? p.locator('.otim-linha-build td:first-child').evaluateAll(es => es.map(e => Number(e.title.replace(/\D/g, '')))) : p.evaluate(campo => {   // o dano ordena, mas não tem coluna: está na dica do número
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
    test('artefato: o do arquivo já entra na conta, a troca da pessoa vale mais e fica no F5', async p => {
      const c = conta(['ran-1', 'achates-1'], 0);
      c.heroes[0].aeiAtk = 0; c.heroes[0].finalAtkMultiplier = 0;
      const lista = await (await p.request.get(base + '/api/otimizador/opcoes')).json().then(o => o.artefatos);
      const daClasse = lista.filter(a => a.classe === 'assassin' && a.base.atk && a.base.hp), [um, dois] = daClasse;
      c.artifacts = [{id:'a1', code:um.codigo, level:30, equippedById:'ran-1'}, {id:'a2', code:dois.codigo, level:9, equippedById:null}];
      await comRan(p, c);
      const agora = () => p.evaluate(() => ['atk', 'hp'].map(c => Number(document.querySelector('.otim-linha-atual').cells[[...document.querySelectorAll('#otim-cabeca tr:first-child th')].findIndex(th => th.querySelector(`[data-campo="${c}"]`))].textContent.replace(/\D/g, ''))));
      const mudou = async antes => { for (let i = 0; i < 40 && (await agora())[0] === antes; i++) await p.waitForTimeout(50); };
      assert.equal(await p.locator('#otim-artefato').inputValue(), um.codigo);
      const com = await agora();
      assert.equal(await p.locator('#otim-artefato-icone').isVisible(), true);
      await p.locator('#otim-artefato-busca').fill('');
      await p.locator('#otim-artefato-busca').press('Enter');
      await mudou(com[0]);
      const sem = await agora();
      assert(Math.abs(com[0] - sem[0] - um.base.atk * 13) <= 1 && Math.abs(com[1] - sem[1] - um.base.hp * 13) <= 1, `${com} ${sem}`);
      await p.locator('#otim-artefato-busca').fill(dois.nome);   // o nome em inglês também acha
      await p.locator('#otim-artefato-busca').press('Enter');
      assert.equal(await p.locator('#otim-artefato-busca').inputValue(), dois.nome_pt || dois.nome);
      await p.locator('#otim-artefato-nivel').fill('9');
      await mudou(sem[0]); await p.waitForTimeout(300);
      assert(Math.abs((await agora())[0] - sem[0] - dois.base.atk * 4.6) <= 1);
      // a busca usa o mesmo número que a linha de agora
      await p.locator('#otim-check-manter').check();
      await buscar(p);
      assert.equal((await coluna(p, 'atk'))[0], Math.round((await agora())[0]));
      await p.waitForTimeout(300);
      await p.reload(); await pronto(p);
      await escolher(p, 'Ran');
      assert.equal(await p.locator('#otim-artefato').inputValue(), dois.codigo);
      assert.equal(await p.locator('#otim-artefato-nivel').inputValue(), '9');
      // Limpar as metas não tira o artefato, e outra classe não vê o de assassino
      await p.locator('#otim-btn-limpar').click();
      assert.equal(await p.locator('#otim-artefato').inputValue(), dois.codigo);
      await escolher(p, 'Achates');
      assert.equal(await p.locator('#otim-artefato').inputValue(), '');
      assert.equal(await p.locator(`#otim-artefato option[value="${um.codigo}"]`).count(), 0);
    });
    test('campo do artefato: digitar filtra, setas e clique escolhem, texto pela metade volta ao que valia', async p => {
      await comRan(p, conta(undefined, 0));
      const campo = p.locator('#otim-artefato-busca'), itens = p.locator('#otim-artefato-lista .ot-lista-item'), valor = () => p.locator('#otim-artefato').inputValue();
      await campo.click();
      const todos = await itens.count();
      assert(todos > 30 && /Sem artefato/.test(await itens.first().textContent()));
      await campo.pressSequentially('rosa');
      assert(await itens.count() < todos && await itens.count() > 0);
      assert((await itens.allTextContents()).every(x => /rosa|rose|rosa/i.test(x)));
      await campo.press('ArrowDown'); await campo.press('Enter');
      const primeiro = await valor(), nome = await campo.inputValue();
      assert(primeiro && nome);
      assert(await p.locator('#otim-artefato-lista').isHidden());
      await campo.fill('zzz');
      assert.match(await p.locator('#otim-artefato-lista').textContent(), /Nenhum artefato desta classe/);
      await campo.press('Tab');
      assert.equal(await campo.inputValue(), nome);
      assert.equal(await valor(), primeiro);
      await campo.click(); await campo.fill('ros'); await campo.press('Escape');
      assert.equal(await campo.inputValue(), nome);
      await campo.press('Tab'); await campo.click();
      await clicar(p, itens.first());
      assert.equal(await valor(), '');
      assert.equal(await campo.inputValue(), '');
      await escolher(p, 'Achates');
      assert.equal(await campo.inputValue(), '');
    });
    test('filtro de pontuação mostra em cinza a conta dos atributos ao lado, sem filtrar', async p => {
      await comRan(p);
      await p.locator('#otim-btn-limpar').click();
      const cinza = c => p.locator('#filtro-' + c).getAttribute('placeholder'), por = (c, v) => p.locator('#filtro-' + c).fill(v);
      assert.equal(await cinza('ehp-min'), ' ');
      await por('def-min', '1400'); await por('hp-min', '14000');
      assert.equal(await cinza('ehp-min'), '79333');   // o mesmo número do Fribbels
      assert.equal(await cinza('ehpps-min'), ' ');
      assert.equal(await cinza('ehp-max'), ' ');
      await por('spd-min', '300');
      assert.equal(await cinza('hpps-min'), '4200');
      assert.equal(await cinza('ehpps-min'), '23799');
      assert.equal(await p.locator('#filtro-ehp-min').inputValue(), '');
      assert.equal(await p.locator('#otim-qtd-metricas').textContent(), '');
      await por('atk-min', '2000'); await por('chd-min', '300');
      assert.equal(await cinza('mcdmg-min'), '6000');
      await por('atk-max', '3000'); await por('chd-max', '300');
      assert.equal(await cinza('mcdmg-max'), ' ');
      await por('hp-min', '');
      assert.equal(await cinza('ehp-min'), ' ');
      await por('hp-min', '14000'); await p.locator('#otim-btn-limpar').click();
      assert.equal(await cinza('ehp-min'), ' ');
    });
    test('exclusivo: a porcentagem do arquivo entra na conta, a troca da pessoa fica, e quem não tem fica travado', async p => {
      const c = conta(['ran-1', 'achates-1'], 0);
      Object.assign(c.heroes[0], {aeiAtk:0, finalAtkMultiplier:0});
      await abrir(p);
      const [nome, campo, minimo] = await p.evaluate(async () => { const d = await (await fetch('/api/otimizador/opcoes')).json(); const h = window.herois.find(h => d.exclusivos[h.codigo]?.[0] === 'spd'); return [h.nome, ...d.exclusivos[h.codigo]]; });
      c.heroes[0].name = nome;
      c.exclusiveEquipment = [{equippedById:'ran-1', stats:[{type:'x', value:minimo + 1}]}, {equippedById:'outro', stats:[{value:9}]}, {equippedById:'achates-1', stats:[]}, null];
      await importar(p, c); await escolher(p, nome);
      const sel = p.locator('#otim-exclusivo'), atributo = campo.replace('_pct', '');
      const valor = () => p.evaluate(c => Number(document.querySelector('.otim-linha-atual').cells[[...document.querySelectorAll('#otim-cabeca tr:first-child th')].findIndex(th => th.querySelector(`[data-campo="${c}"]`))].textContent.replace(/\D/g, '')), atributo);
      assert.equal(await sel.inputValue(), String(minimo + 1));
      assert.equal(await sel.locator('option').count(), minimo + 2);
      const com = await valor();
      await sel.selectOption('');
      for (let i = 0; i < 40 && await valor() === com; i++) await p.waitForTimeout(50);
      const sem = await valor();
      assert(com > sem);
      assert.equal(com - sem, minimo + 1);
      await sel.selectOption(String(minimo * 2));
      await p.waitForTimeout(400);
      await p.reload(); await p.waitForFunction(() => window.herois?.length > 0 && document.querySelector('#painel-otimizador').getAttribute('aria-busy') === 'false');
      await escolher(p, nome);
      assert.equal(await sel.inputValue(), String(minimo * 2), 'a troca da pessoa fica');
      const semNenhum = await p.evaluate(async () => { const d = await (await fetch('/api/otimizador/opcoes')).json(); return window.herois.find(h => h.codigo && !d.exclusivos[h.codigo]).nome; });
      await escolher(p, semNenhum);
      assert(await sel.isDisabled());
      assert.match(await sel.locator('option:checked').textContent(), /Não tem/);
    });
    test('imprint: o grau do arquivo entra, o do time não, e a troca da pessoa fica', async p => {
      const c = conta(['ran-1', 'ran-2', 'achates-1'], 0);
      Object.assign(c.heroes[0], {aeiAtk:0, finalAtkMultiplier:0, imprint:{grade:'SSS', mode:null}});
      c.heroes[1].imprint = {grade:'SSS', mode:'team'};
      await comRan(p, c);
      const chc = () => p.evaluate(() => Number(document.querySelector('.otim-linha-atual').cells[[...document.querySelectorAll('#otim-cabeca tr:first-child th')].findIndex(th => th.querySelector('[data-campo="chc"]'))].textContent));
      assert.equal(await p.locator('#otim-imprint').inputValue(), 'SSS');
      assert.match(await p.locator('#otim-imprint option:checked').textContent(), /SSS: \+18%/);
      assert.match(await p.locator('#otim-imprint-dica').textContent(), /Se estiver no time/);
      const com = await chc();
      await p.locator('#otim-imprint').selectOption('');
      for (let i = 0; i < 40 && await chc() === com; i++) await p.waitForTimeout(50);
      assert.equal(com - await chc(), 18);
      await p.waitForTimeout(300);
      await p.locator('#otim-copia').selectOption('ran-2');
      assert.equal(await p.locator('#otim-imprint').inputValue(), '');
      assert.match(await p.locator('#otim-imprint-dica').textContent(), /está no time/);
      await p.locator('#otim-copia').selectOption('ran-1');
      assert.equal(await p.locator('#otim-imprint').inputValue(), '', 'a troca da pessoa fica');
    });
    test('artefato: arquivo do Fribbels já o soma nos bônus, e a tela avisa ao escolher outro', async p => {
      await comRan(p);
      assert.equal(await p.locator('#otim-artefato').inputValue(), '');
      await p.locator('#otim-artefato-busca').click();
      await p.locator('#otim-artefato-lista .ot-lista-item').nth(1).click();
      await p.waitForFunction(() => /conta duas vezes/.test(document.querySelector('#otim-artefato-dica').textContent));
      await p.locator('#otim-copia').selectOption('ran-2');
      assert.equal(await p.locator('#otim-artefato').inputValue(), '');
    });
    test('tabela sem Poder, Vida/vel., V. ef./vel. e Dano, com Score; o # devolve a ordem da busca', async p => {
      await comRan(p); await buscar(p);
      const pontos = () => p.locator('.ot-peca-lado b').evaluateAll(es => es.reduce((s, e) => s + parseInt(e.textContent, 10), 0));
      assert.equal((await coluna(p, 'score'))[0], await pontos(), 'o Score é a soma dos pontos das seis peças');
      await p.locator('#otim-cabeca [data-campo="score"]').click();
      const s = await coluna(p, 'score');
      assert.deepEqual(s, [...s].sort((a, b) => b - a));
      await p.locator('#otim-cabeca [data-campo="dmg"]').click();
      const campos = () => p.locator('#otim-cabeca [data-campo]').evaluateAll(es => es.map(e => e.dataset.campo));
      assert.deepEqual((await campos()).filter(c => ['cp', 'hpps', 'ehpps'].includes(c)), []);
      assert.equal(await p.locator('#otim-cabeca th').first().getAttribute('aria-sort'), 'descending');
      const antes = await coluna(p, 'dmg');
      assert.deepEqual(antes, [...antes].sort((a, b) => b - a));
      await p.locator('#otim-cabeca [data-campo="hp"]').click();
      await p.locator('#otim-cabeca [data-campo="dmg"]').click();
      assert.deepEqual(await coluna(p, 'dmg'), antes);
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
      // a busca espera as metas da média chegarem antes de conferir
      await p.waitForFunction(() => /Velocidade não passa de/.test(document.querySelector('#app-toast').textContent));
      await p.locator('#filtro-spd-min').fill('');
      await doAlto('#otim-btn-calcular'); await parada(p);
      await dentro();
      await p.locator('#filtro-spd-min').fill('200');
      await doAlto('#otim-btn-filtrar');
      await dentro();
      // em janela alta tudo já está à vista, e a página não se mexe
      await p.setViewportSize({width:1440, height:1100});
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
      await p.locator(`#otim-dialogo-excluidas [data-voltar="${fora}"]`).click();
      assert(await p.locator('#otim-excluidas').isHidden());
      assert(await p.locator('#otim-dialogo-excluidas').isHidden(), 'sem nenhuma de fora a janela fecha');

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
    test('peças excluídas: escolhe qual volta, e a escolha fica guardada; ou voltam todas', async p => {
      await comRan(p); await buscar(p);
      const tirar = async () => { const id = await p.locator('.ot-peca').first().getAttribute('data-id'); await p.locator('#otim-pecas [data-excluir]').first().click(); await linhas(p).first().click(); return id; };
      const fora = () => p.locator('#otim-dialogo-excluidas [data-voltar]').evaluateAll(es => es.map(e => e.dataset.voltar));
      const a = await tirar(), b = await tirar();
      assert.notEqual(a, b);
      const antes = await total(p);
      assert.match(await p.locator('#otim-excluidas').textContent(), /2 peças excluídas/);
      await p.locator('#otim-excluidas').click();
      assert.deepEqual(await fora(), [a, b]);
      assert.equal(await p.locator('#otim-dialogo-excluidas .ot-peca').count(), 2);
      await p.locator(`[data-voltar="${a}"]`).click();
      assert.deepEqual(await fora(), [b], 'só a escolhida volta');
      assert(await total(p) > antes, 'as builds com ela voltam à lista');
      await p.locator('#otim-dialogo-excluidas .ot-fechar').click();
      await p.waitForTimeout(400); await p.reload(); await abrir(p); await escolher(p, 'Ran');
      assert.match(await p.locator('#otim-excluidas').textContent(), /1 peça excluída/);
      await p.locator('#otim-excluidas').click();
      assert.deepEqual(await fora(), [b]);
      await p.locator('#otim-excluidas-todas').click();
      assert(await p.locator('#otim-excluidas').isHidden());
      assert(await p.locator('#otim-dialogo-excluidas').isHidden());
    });
    test('peça: cada bolinha é uma melhoria (o valor inicial não conta), e a gema tem a marca dela', async p => {
      const c = conta(); c.items.forEach(i => { i.substats = [5, 2, 1, 1].map((rolls, k) => ({type:['CriticalHitDamagePercent', 'HealthPercent', 'Speed', 'DefensePercent'][k], value:[35, 14, 4, 7][k], rolls, modified:k === 3})); });
      await comRan(p, c); await buscar(p);
      assert.deepEqual(await p.locator('.ot-peca').first().locator('.ot-sub i').allTextContents(), ['●●●●', '●', '', '↻']);
    });
    test('conjuntos: a lista mostra o emblema de cada um, e escolher com clique ou teclado funciona', async p => {
      await abrir(p);
      const sel = p.locator('#otim-conjunto-1');
      const opcoes = await sel.evaluate(s => [...s.options].map(o => [o.value, o.text, !!o.querySelector('img')?.getAttribute('src')]));
      assert(opcoes.length > 20 && opcoes.slice(1).every(o => o[2] && /\(\d\)$/.test(o[1])), JSON.stringify(opcoes));
      if (!await p.evaluate(() => CSS.supports('appearance', 'base-select'))) return;
      const aberta = quer => p.waitForFunction(q => document.querySelector('#otim-conjunto-1').matches(':open') === q, quer);
      await sel.click(); await aberta(true);
      await p.waitForFunction(() => { const i = document.querySelector('#otim-conjunto-1 option[value="set_warfare"] img'); return i.offsetWidth === 22 && i.complete; });
      await sel.locator('option[value="set_warfare"]').click(); await aberta(false);
      assert.equal(await sel.inputValue(), 'set_warfare');
      assert(await p.locator('.ot-conjunto > img').first().isVisible());
      await sel.press('Enter'); await aberta(true);
      await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await aberta(false);
      assert.notEqual(await sel.inputValue(), 'set_warfare');
    });
    for (const [nome, sets, esperado] of [
      ['Guerra e Perseguição', [{key:'set_chase', pieces:2}, {key:'set_opener', pieces:4}], ['set_warfare', 'set_pursuit']],
      ['Enfraquecimento e Fervor', [{key:'set_might', pieces:2}, {key:'set_weak', pieces:4}], ['set_weakening', 'set_fervor']],
    ]) test(`Médias reconhece ${nome} pela chave do jogo`, async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[{atk:4000, def:1100, hp:11000, spd:280, chc:100, chd:300, eff:0, efr:10, sets}]}));
      await abrir(p); await escolher(p, 'Ran');
      await p.locator('#otim-btn-medias').click();
      await p.waitForFunction(() => document.querySelector('#filtro-spd-min').value);
      assert.deepEqual([await p.locator('#otim-conjunto-1').inputValue(), await p.locator('#otim-conjunto-2').inputValue()], esperado);
    });

    /* ---------------- gemas, dano por habilidade e vários personagens ---------------- */
    const dicaDeGemas = (p, trecho) => p.waitForFunction(t => document.querySelector('#otim-gemas-dica').textContent.includes(t), trecho);
    test('troca com gema: a peça mostra o que sai e o que entra, salva junto e não mexe no inventário', async p => {
      await comRan(p);
      assert(await p.locator('#otim-gemas-mais').isHidden(), 'sem gema as opções dela nem aparecem');
      await buscar(p);
      const melhor = async () => (await coluna(p, 'dmg'))[0];
      const semGema = await melhor();
      assert.equal(await p.locator('.ot-troca').count(), 0);
      await p.locator('#otim-gemas').selectOption('1');
      await dicaDeGemas(p, '18 peças podem melhorar com gema');
      await buscar(p);
      assert(await melhor() > semGema, 'com uma gema dá para bater mais');
      assert.equal(await p.locator('.ot-troca').count(), 1);
      assert.equal(await p.locator('.ot-sub.entra').count(), 1);
      assert.equal(await linhas(p).first().locator('.ot-gemas').textContent(), '◆1');
      assert.doesNotMatch(await p.locator('.ot-troca s').textContent(), /Velocidade/, 'Velocidade começa protegida');
      const numeros = () => p.locator('#otim-atributos b').allTextContents(), troca = await p.locator('.ot-troca').textContent();
      const antes = await numeros(), pecas = () => p.evaluate(() => localStorage.getItem('e7_meu_inventario_local').match(/"substats":\[.*?\]/g).join());
      const guardadas = await pecas();
      await p.locator('#otim-btn-salvar').click();
      await p.locator('#otim-btn-equipar').click();
      assert.match(await aviso(p), /Falta aplicar a gema no jogo/);
      assert.equal(await pecas(), guardadas, 'equipar não finge que a gema já foi usada');
      await escolher(p, 'Achates');
      await p.locator('#otim-btn-salvas').click();
      assert.equal(await p.locator('.ot-salva .ot-gemas').textContent(), '◆1');
      await p.locator('.ot-salva [data-ver]').click();
      assert.equal(await p.locator('.ot-troca').textContent(), troca);
      assert.deepEqual(await numeros(), antes);
      // depois de usar a gema no jogo e importar de novo, a build salva mostra a peça como ela está
      const id = await p.locator('.ot-peca:has(.ot-troca)').getAttribute('data-id'), nova = conta();
      const [i, type, value] = await p.evaluate(() => { const {i, para} = JSON.parse(localStorage.getItem('e7-otim-builds-salvas')).flatMap(s => s.itens).find(x => x.troca).troca; return [i, para.type, para.value]; });
      const nomes = {att:'Attack', att_rate:'AttackPercent', cri_dmg:'CriticalHitDamagePercent', cri:'CriticalHitChancePercent', speed:'Speed'};
      nova.items.find(x => x.id === id).substats[i] = {type:nomes[type], value, rolls:2, modified:true};
      await importar(p, nova);
      await p.locator('#otim-btn-salvas').click();
      await p.locator('.ot-salva [data-ver]').click();
      assert.equal(await p.locator('.ot-troca').count(), 0);
      assert.deepEqual(await numeros(), antes, 'a conta de antes era a da peça trocada');
    });
    test('gema: arquivo sem os aumentos é explicado, e a épica dispensa escolher o valor', async p => {
      const c = conta(); c.items.forEach(i => i.substats.forEach(s => { delete s.rolls; }));
      await comRan(p, c);
      await p.locator('#otim-gemas').selectOption('3');
      await dicaDeGemas(p, 'quantas vezes cada substat subiu');
      assert(await p.locator('#otim-gema-valor').isEnabled());
      await p.locator('#otim-gema-tipo').selectOption('epica');
      assert(await p.locator('#otim-gema-valor').isDisabled());
      await buscar(p);
      assert.equal(await p.locator('.ot-troca').count(), 0);
      assert(await linhas(p).count() > 0, 'a busca segue valendo com as peças como estão');
    });
    const COM_HABILIDADES = async p => {   // números fixos: os do jogo mudam com as atualizações
      const golpe = {tipo:'dano', rate:1, pow:1, melhoria:0.3, alvos:1, critico:true};
      await p.route('**/api/otimizador/opcoes', async r => {
        const d = await (await r.fetch()).json(), codigo = n => p.evaluate(n => window.herois?.find(h => h.nome === n)?.codigo, n);
        await p.waitForFunction(() => window.herois?.length > 0);
        d.habilidades = {[await codigo('Ran')]:[[golpe], null, [{...golpe, rate:2, alvos:3}]], [await codigo('Achates')]:[[{...golpe, critico:false}], [{tipo:'cura', hp:0.15}, {tipo:'barreira', hp:0.3}], null]};
        await json(r, d);
      });
    };
    test('dano por habilidade: coluna, meta, objetivo, alvo e buffs seguem o personagem', async p => {
      await COM_HABILIDADES(p);
      await comRan(p);
      const campos = () => p.locator('#otim-cabeca [data-campo]').evaluateAll(es => es.map(e => e.dataset.campo).filter(c => /^s\d$/.test(c)));
      assert.deepEqual(await campos(), ['s1', 's3'], 'S2 sem número não ocupa coluna');
      const atual = () => p.evaluate(() => { const i = [...document.querySelectorAll('#otim-cabeca th')].findIndex(th => th.querySelector('[data-campo="s3"]')); return Number(document.querySelector('.otim-linha-atual').cells[i].textContent.replace(/\D/g, '')); });
      const cheio = await atual();
      assert(cheio > 0);
      await p.locator('#otim-btn-alvo').click();
      assert.match(await p.locator('#otim-habilidade-3').textContent(), /200% do Ataque, todos os inimigos/);
      assert(await p.locator('#otim-habilidade-2').isHidden());
      await p.locator('#otim-alvo-quebrada').check();
      await p.locator('#otim-alvo-ataque').check();
      await p.locator('#otim-dialogo-alvo .ot-fechar').click();
      await p.waitForTimeout(300);
      // Defesa 1250 com 70% a menos vira 375, e o Ataque sobe 50%
      assert(Math.abs(await atual() / cheio - 1.5 * (1250 / 300 + 1) / (375 / 300 + 1)) < 0.001);
      assert.equal(await p.locator('#otim-alvo-qtd').textContent(), '2');
      await p.locator('#otim-ordenar').selectOption('s3');
      await buscar(p);
      const s3 = await coluna(p, 's3');
      assert.deepEqual(s3, [...s3].sort((a, b) => b - a));
      const corte = s3[4];
      await p.locator('#filtro-s3-min').fill(String(corte));
      await buscar(p);
      assert((await coluna(p, 's3')).every(v => v >= corte));

      await escolher(p, 'Achates');
      assert.deepEqual(await campos(), ['s1', 's2']);
      assert.equal(await p.locator('#otim-ordenar').inputValue(), 'dmg', 'o objetivo do outro não vem junto');
      assert.equal(await p.locator('#filtro-s3-min').count(), 0);
      await p.locator('#otim-btn-alvo').click();
      await p.locator('#otim-efeito-2').selectOption('barreira');
      assert.match(await p.locator('#otim-efeito-texto-2').textContent(), /Barreira: 30% da Vida/);
      await p.keyboard.press('Escape');
      assert.match(await p.locator('#otim-ordenar').textContent(), /S2 barreira/);
      await escolher(p, 'Ran');
      assert.deepEqual([await p.locator('#otim-ordenar').inputValue(), await p.locator('#filtro-s3-min').inputValue()], ['s3', String(corte)]);
    });
    test('gemas em todas as peças: Parar responde logo e a lista já tem builds', async p => {
      await comRan(p, contaGrande(12));
      await p.locator('#otim-ordenar').selectOption('cp');
      await p.locator('#otim-gemas').selectOption('6');
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      const comeco = Date.now();
      await p.locator('#otim-btn-cancelar').click(); await parada(p);
      assert(Date.now() - comeco < 5000, 'parou em ' + (Date.now() - comeco) + ' ms');
    });
    test('mudar o alvo ou um bônus refaz a lista, a build escolhida e a comparada', async p => {
      await COM_HABILIDADES(p);
      await comRan(p);
      await p.locator('#otim-ordenar').selectOption('s3');
      await buscar(p);
      await p.locator('#otim-btn-comparar').click();
      const antes = await coluna(p, 's3'), nota = () => p.locator('.ot-nota').last().textContent();
      assert.doesNotMatch(await nota(), /[+−]/, 'comparada com ela mesma não há diferença');
      await p.locator('#otim-btn-alvo').click();
      await p.locator('#otim-alvo-quebrada').check();
      await p.keyboard.press('Escape');
      await comEstado(p, 'Você mudou as escolhas');
      const depois = await coluna(p, 's3'), vezes = (1250 / 300 + 1) / (375 / 300 + 1);
      assert(depois.every((v, i) => Math.abs(v / antes[i] - vezes) < 0.001), `${antes} → ${depois}`);
      assert.doesNotMatch(await nota(), /[+−]/, 'a comparada também foi refeita');
      await p.locator('#otim-btn-bonus').click();
      await p.locator('#otim-bonus-atk').fill('3000');
      await p.keyboard.press('Escape');
      await p.waitForFunction(v => { const i = [...document.querySelectorAll('#otim-cabeca th')].findIndex(th => th.querySelector('[data-campo="s3"]')); return Number(document.querySelector('.otim-linha-build').cells[i].textContent.replace(/\D/g, '')) > v * 1.3; }, depois[0]);
    });
    test('mudar o alvo refaz a lista também depois de trocar de cópia', async p => {
      await COM_HABILIDADES(p);
      await comRan(p, conta(undefined, 0));
      await p.evaluate(() => { for (const id of ['atk', 'atk_final_pct']) { const e = document.querySelector('#otim-bonus-' + id); e.value = 0; e.dispatchEvent(new Event('input', {bubbles:true})); } });
      const alvo = async v => { await p.evaluate(v => { const e = document.querySelector('#otim-alvo-defesa'); e.value = v; e.dispatchEvent(new Event('input', {bubbles:true})); }, v); await p.waitForTimeout(300); };
      await p.locator('#otim-copia').selectOption('ran-2'); await alvo('2500');
      await p.locator('#otim-copia').selectOption('ran-1'); await alvo('1250');
      await p.locator('#otim-copia').selectOption('ran-2');
      await buscar(p);
      const antes = await coluna(p, 's3');
      await alvo('1250');   // o mesmo alvo da outra cópia: a lista desta ainda é a de 2.500
      const vezes = (2500 / 300 + 1) / (1250 / 300 + 1), depois = await coluna(p, 's3');
      assert(depois.every((v, i) => Math.abs(v / antes[i] - vezes) < 0.002), `${antes} → ${depois}`);
    });
    test('Defesa do alvo com ponto vale o número inteiro, digitada ou guardada', async p => {
      await COM_HABILIDADES(p);
      await comRan(p);
      const atual = () => p.evaluate(() => { const i = [...document.querySelectorAll('#otim-cabeca th')].findIndex(th => th.querySelector('[data-campo="s3"]')); return Number(document.querySelector('.otim-linha-atual').cells[i].textContent.replace(/\D/g, '')); });
      const certo = await atual();
      await p.locator('#otim-btn-alvo').click();
      for (const texto of ['1.250', '1,250']) {
        await p.locator('#otim-alvo-defesa').fill('');
        await p.locator('#otim-alvo-defesa').pressSequentially(texto);
        assert.equal(await p.locator('#otim-alvo-defesa').inputValue(), '1250');
      }
      await p.locator('#otim-alvo-defesa').evaluate(e => { e.value = '1.250'; e.dispatchEvent(new Event('input', {bubbles:true})); });
      await p.waitForTimeout(300);
      assert.equal(await atual(), certo);
    });
    test('build salva com gema: outra troca na mesma peça também salva, e a reforja no jogo não perde a troca', async p => {
      const c = conta(); c.items.forEach(i => { i.level = 85; });
      await comRan(p, c);
      await p.locator('#otim-gemas').selectOption('1');
      for (const [tipo, valor] of [['menor', '0'], ['maior', '1']]) {
        await p.locator('#otim-gema-tipo').selectOption(tipo);
        await p.locator('#otim-gema-valor').selectOption(valor);
        await dicaDeGemas(p, 'melhorar com gema');
        await buscar(p);
        await p.locator('#otim-btn-salvar').click();
      }
      assert.equal(await p.locator('#otim-salvas-qtd').textContent(), '2');
      const ver = async () => { await p.locator('#otim-btn-salvas').click(); await p.locator('.ot-salva [data-ver]').first().click(); return [await p.locator('.ot-troca').allTextContents(), await p.locator('#otim-atributos b').allTextContents()]; };
      const antes = await ver();
      assert.equal(antes[0].length, 1);
      // as mesmas peças, reforjadas no jogo antes de usar a gema
      const prontas = await p.evaluate(() => JSON.parse(localStorage.getItem('e7_meu_inventario_local')).map(i => ({id:i.id, v:MotorOtim.valoresDaPeca(i, true)})));
      const nova = conta();
      for (const i of nova.items) { const {v} = prontas.find(x => x.id === i.id); i.main.value = v.principal.value; i.substats.forEach((s, n) => { s.value = v.substats[n].value; }); }
      await importar(p, nova);
      assert.deepEqual(await ver(), antes);
    });
    test('depois de equipar, a peça com troca também diz que já está com ele', async p => {
      await comRan(p);
      await p.locator('#otim-copia').selectOption('ran-2');
      await p.locator('#otim-gemas').selectOption('6');
      await buscar(p);
      assert(await p.locator('.ot-troca').count() > 0);
      await p.locator('#otim-btn-equipar').click();
      assert.deepEqual([...new Set(await p.locator('.ot-peca-dono span').allTextContents())], ['já está com ele']);
    });
    const naFila = async (p, ...nomes) => { for (const n of nomes) { await p.locator('#otim-varios-nome').fill(n); await p.locator('#otim-varios-nome').press('Enter'); } };
    const filaParada = p => p.waitForFunction(() => !document.querySelector('#otim-varios-buscar').classList.contains('rodando'));
    const donos = p => p.evaluate(() => Object.fromEntries(JSON.parse(localStorage.getItem('e7_meu_inventario_local')).map(i => [i.id, i.equippedById])));
    test('vários personagens: cada um com as suas peças, equipar todos, desfazer, salvar e ver', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p);
      const antes = await donos(p);
      await p.locator('#otim-btn-varios').click();
      assert.equal(await p.locator('#otim-varios-nome').inputValue(), 'Rhan', 'sugere quem está aberto');
      await naFila(p, 'Ran', 'Ran', 'Achates');
      const filas = p.locator('.ot-fila');
      assert.equal(await filas.count(), 3, 'o mesmo personagem de novo entra com a outra cópia');
      await naFila(p, 'Ran');
      assert.equal(await filas.count(), 3);
      assert.match(await aviso(p), /já está na fila/);
      assert(await p.locator('#otim-varios-equipar').isDisabled());
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      assert.deepEqual(await filas.evaluateAll(es => es.map(e => e.className)), Array(3).fill('ot-fila pronta'));
      assert.match(await p.locator('#otim-varios-estado').textContent(), /3 de 3 com build/);

      await p.locator('#otim-varios-equipar').click();
      const agora = await donos(p), contagem = {};
      for (const d of Object.values(agora)) contagem[d] = (contagem[d] || 0) + 1;
      assert.deepEqual(contagem, {'ran-1':6, 'ran-2':6, 'achates-1':6}, 'nenhuma peça em dois, nenhum lugar vazio');
      await p.locator('#otim-varios-equipar').click();
      assert.deepEqual(await donos(p), antes);
      await p.locator('#otim-varios-salvar').click();
      assert.equal(await p.locator('#otim-salvas-qtd').textContent(), '3');
      await p.locator('#otim-varios-salvar').click();
      assert.match(await aviso(p), /já estão salvas/);
      const ataque = (await filas.nth(1).locator('.ot-fila-build span').nth(1).evaluate(e => e.childNodes[1].textContent));
      await filas.nth(1).locator('[data-ver]').click();
      assert(await p.locator('#otim-dialogo-varios').isHidden());
      assert.equal(await p.locator('#otim-copia').inputValue(), 'ran-2');
      assert.equal(await p.locator('#otim-atributos b').first().textContent(), ataque);

      // a ordem é a prioridade: subir alguém desfaz o resultado, e a fila volta no F5
      await p.locator('#otim-btn-varios').click();
      await filas.nth(2).locator('[data-sobe]').click();
      assert.equal(await p.locator('.ot-fila-build').count(), 0);
      const nomes = () => filas.locator('strong').allTextContents(), ordem = await nomes();
      assert.equal(await p.evaluate(() => document.activeElement.dataset.sobe), '1', 'o foco acompanha quem subiu');
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p);
      await p.locator('#otim-btn-varios').click();
      assert.deepEqual(await nomes(), ordem);
      // com um arquivo que só tem uma cópia, a segunda sai da fila
      await p.locator('#otim-dialogo-varios .ot-fechar').click();
      await importar(p, conta(['ran-1', 'achates-1']));
      await p.locator('#otim-btn-varios').click();
      assert.equal(await filas.count(), 2);
    });
    test('vários personagens: quem não tem metas ganha as da média; quem não consegue é explicado', async p => {
      await p.route('**/api/heroi/*/builds', async r => { await new Promise(ok => setTimeout(ok, 400)); await json(r, {rows:[{atk:1500, def:900, hp:14000, spd:180, chc:15, chd:150, eff:0, efr:60, sets:[{key:'set_speed', pieces:4}]}]}); });
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('900');
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran', 'Achates');
      const texto = n => p.locator('.ot-fila').nth(n).locator('small').textContent();
      await p.locator('#otim-varios-buscar').click();   // sem esperar a média: ela segura a vez dele
      await filaParada(p);
      assert.match(await texto(0), /Veloc\. 900\+/, 'quem já tinha metas fica com as dele');
      assert.match(await texto(1), /V\. ef\.\/vel\..*Veloc\. 170\+/);
      assert.match(await p.locator('.ot-fila.falhou p').textContent(), /Velocidade não passa de/);
      assert.equal(await p.locator('.ot-fila.pronta').count(), 1);
      await p.locator('.ot-fila').nth(1).locator('[data-metas]').click();
      assert.equal(await heroi(p), 'Achates');
      assert.equal(await p.locator('#otim-conjunto-1').inputValue(), 'set_speed');
    });
    test('vários personagens: a fila segue com a janela fechada, para, e a busca comum toma o lugar dela', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p, contaGrande());
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran', 'Achates', 'Abigail');
      await p.locator('#otim-varios-tempo').selectOption('5');
      await p.locator('#otim-varios-buscar').click();
      await p.keyboard.press('Escape');
      await escolher(p, 'Achates');      // trocar de personagem não derruba a fila
      await p.waitForFunction(() => document.querySelector('#otim-varios-qtd').textContent === '1/3');
      await p.locator('#otim-btn-varios').click();
      assert.equal(await p.locator('.ot-fila.pronta').count(), 1);
      await p.locator('#otim-varios-buscar').click();
      assert.equal(await p.locator('#otim-varios-buscar').textContent(), 'Montar todos');
      assert.equal(await p.locator('.ot-fila.rodando').count(), 0);
      assert.equal(await p.locator('.ot-fila.pronta').count(), 1, 'parar guarda quem já ficou pronto');
      await p.locator('#otim-varios-buscar').click();
      await p.keyboard.press('Escape');
      await p.locator('#otim-btn-calcular').click();
      await linhas(p).first().waitFor();
      assert.match(await aviso(p), /fila de vários personagens parou/);
      assert.equal(await p.locator('#otim-varios-qtd').textContent(), '');
      await p.locator('#otim-btn-cancelar').click(); await parada(p);
      await p.locator('#otim-btn-varios').click();
      await p.locator('#otim-varios-buscar').click();
      await p.evaluate(() => trocarGuia('personagens'));
      for (let i = 0; i < 40 && p.workers().length; i++) await p.waitForTimeout(50);
      assert.equal(p.workers().length, 0, 'sair da aba encerra a fila');
    });
    test('voltar no navegador com uma janela aberta não trava o site', async p => {
      await p.goto(base + '/personagens', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0);
      await p.evaluate(() => trocarGuia('otimizador')); await pronto(p);
      await importar(p, conta());
      await p.locator('#otim-btn-varios').click();
      assert(await p.locator('#otim-dialogo-varios').isVisible());
      await p.goBack();
      await p.waitForFunction(() => location.pathname === '/personagens');
      assert.equal(await p.locator('dialog[open]').count(), 0);
      await p.locator('#lista .card, #lista a, #lista button').first().click({timeout:3000});
    });
    test('vários personagens: metas mudadas depois pedem para montar de novo, e desfazer segue à mão', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p);
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran', 'Achates');
      const filas = p.locator('.ot-fila');
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      const antes = await donos(p);
      await p.locator('#otim-varios-equipar').click();
      // abrir as metas e voltar sem mexer em nada não invalida
      const metas = async mexer => { await filas.first().locator('[data-metas]').click(); await mexer(); await p.waitForTimeout(250); await p.locator('#otim-btn-varios').click(); };
      await metas(async () => {});
      assert.equal(await p.locator('.ot-fila.pronta').count(), 2);
      await metas(() => p.locator('#filtro-spd-min').fill('900'));
      assert.equal(await p.locator('.ot-fila.pronta').count(), 1);
      assert.match(await filas.first().locator('p').textContent(), /As escolhas mudaram/);
      assert.equal(await p.locator('#otim-varios-equipar').textContent(), 'Desfazer');
      await p.locator('#otim-varios-equipar').click();
      assert.deepEqual(await donos(p), antes);
    });
    test('vários personagens: média que falhou é avisada e tentada de novo; trocar a cópia também traz a média', async p => {
      let falhar = true;
      await p.route('**/api/heroi/*/builds', async r => {
        await new Promise(ok => setTimeout(ok, 500));
        if (falhar) await json(r, {erro:'fora'}, 503); else await json(r, {rows:[{atk:1500, def:900, hp:14000, spd:180, chc:15, chd:150, eff:0, efr:60, sets:[]}]});
      });
      await comRan(p, conta(['achates-1', 'achates-2', 'ran-1']));
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Achates');
      const texto = () => p.locator('.ot-fila small').textContent(), botao = p.locator('#otim-varios-buscar');
      await botao.click();
      assert.equal(await botao.textContent(), 'Parar', 'responde ao clique mesmo com a média ainda vindo');
      assert(await p.locator('.ot-fila [data-tira]').isDisabled());
      await filaParada(p);
      assert.match(await p.locator('.ot-fila p').textContent(), /média dos jogadores não veio/);
      falhar = false;
      await botao.click(); await filaParada(p);
      assert.match(await texto(), /V\. ef\.\/vel\..*Veloc\. 170\+/);
      assert.doesNotMatch(await p.locator('.ot-fila p').textContent(), /não veio/);
      await p.locator('.ot-fila select').selectOption('achates-2');
      await p.waitForFunction(() => /Veloc\. 170\+/.test(document.querySelector('.ot-fila small').textContent));
    });
    test('vários personagens: com o armazenamento bloqueado, valem as metas que estão na tela', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('900');
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran');
      assert.match(await p.locator('.ot-fila small').textContent(), /Veloc\. 900\+/);
      await p.locator('#otim-dialogo-varios .ot-fechar').click();
      await escolher(p, 'Achates'); await escolher(p, 'Ran');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '900');
    }, {init:() => { Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('bloqueado', 'SecurityError'); }}); }});
    test('vários personagens: o erro de um não usa o nome da habilidade do outro, e a proteção volta com Desfazer', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await COM_HABILIDADES(p);
      await comRan(p);
      await escolher(p, 'Achates');
      await p.locator('#otim-btn-alvo').click();
      await p.locator('#otim-efeito-2').selectOption('barreira');
      await p.keyboard.press('Escape');
      await p.locator('#filtro-s2-min').fill('900');
      await p.locator('#filtro-s2-max').fill('100');
      await p.waitForTimeout(250);
      await escolher(p, 'Ran');
      await p.evaluate(() => { const o = [...document.querySelector('#otim-proteger-herois').options].find(o => o.value === 'Achates'); o.selected = true; document.querySelector('#otim-ordenar').dispatchEvent(new Event('input', {bubbles:true})); });
      await p.waitForTimeout(250);
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Achates', 'Abigail', 'Belian', 'Cecilia');
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      assert.match(await p.locator('.ot-fila p').first().textContent(), /^Em S2, o mínimo está maior/);
      await p.locator('#otim-varios-equipar').click();
      await p.locator('#otim-varios-equipar').click();
      assert.deepEqual(await p.evaluate(() => [...document.querySelector('#otim-proteger-herois').selectedOptions].map(o => o.value)), ['Achates']);
    });
    test('vários personagens: ver as metas da média e voltar não apaga os resultados, e metas apagadas não voltam sozinhas', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[{atk:1500, def:1500, hp:15000, spd:150, chc:15, chd:150, eff:0, efr:0, sets:[]}]}));
      const c = conta();
      c.items.forEach(i => { i.substats[1].value = 20; i.substats[2] = {type:'DefensePercent', value:25, rolls:3}; });
      await comRan(p, c);
      // listas guardadas pela versão anterior vinham na ordem da tela, não na alfabética
      await p.evaluate(() => localStorage.setItem('e7-otim-config-v2:Ran:ran-2', JSON.stringify({campos:{'otim-aprimoramento':'15', 'otim-banidos':['set_vampire', 'set_counter']}, bonus:{}, editados:[], excluidos:[]})));
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Achates', 'Ran', 'Ran');
      const filas = p.locator('.ot-fila'), texto = n => filas.nth(n).locator('small').textContent(), prontas = () => p.locator('.ot-fila.pronta').count();
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      assert.match(await texto(0), /Vida .*Defesa /);
      assert.equal(await prontas(), 3, (await filas.locator('p').allTextContents()).join());
      for (const [n, botao] of [[0, 'ver'], [0, 'metas'], [1, 'metas'], [2, 'metas']]) {
        await filas.nth(n).locator(`[data-${botao}]`).click();
        await p.waitForTimeout(250);
        await p.locator('#otim-btn-varios').click();
        assert.equal(await prontas(), 3, `${botao} de ${n + 1}`);
      }
      await filas.nth(0).locator('[data-metas]').click();
      await p.locator('#otim-btn-limpar').click();
      await p.waitForTimeout(250);
      await p.locator('#otim-btn-varios').click();
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      assert.match(await texto(0), /Melhor em Dano · sem metas/);
      assert.equal(await prontas(), 3);
    });
    test('vários personagens: Equipar todos não tira peça de quem é proibido, e o erro some quando a meta muda', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      const c = conta(['achates-1', 'ran-1', 'livre']);   // as melhores peças estão sem dono
      c.heroes.pop(); c.items.forEach(i => { if (i.ingameEquippedId === 'livre') delete i.ingameEquippedId; });
      await comRan(p, c);
      await p.locator('#otim-ordenar').selectOption('spd');
      await escolher(p, 'Achates');
      await p.locator('#otim-ordenar').selectOption('spd');
      await p.locator('#otim-check-equipados').uncheck();
      await p.waitForTimeout(250);
      const antes = await donos(p), filas = p.locator('.ot-fila'), prontas = () => p.locator('.ot-fila.pronta').count();
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran', 'Achates');
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      assert.equal(await prontas(), 2);   // Ran foi para as livres, e Achates para as que ele largou
      const meta = async v => { await filas.first().locator('[data-metas]').click(); await p.locator('#filtro-spd-min').fill(v); await p.waitForTimeout(250); await p.locator('#otim-btn-varios').click(); };
      await meta('100');
      assert.equal(await prontas(), 1);
      await p.locator('#otim-varios-equipar').click();
      assert.deepEqual(await donos(p), antes, 'sem a troca do Ran, as peças continuam com ele');
      assert.match(await aviso(p), /Nada foi equipado/);
      assert.match(await filas.nth(1).locator('p').textContent(), /mudaram de dono/);
      assert(await p.locator('#otim-varios-equipar').isDisabled());

      await meta('900');
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      assert.match(await p.locator('.ot-fila.falhou p').textContent(), /você pediu 900/);
      await meta('150');
      assert.equal(await p.locator('.ot-fila.falhou').count(), 0);
      assert.match(await filas.first().locator('p').textContent(), /As escolhas mudaram/);
    });
    test('vários personagens: a fila guarda a cópia ao tirar e importar as peças de novo', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p);
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran');
      await p.locator('.ot-fila select').selectOption('ran-2');
      await p.locator('#otim-dialogo-varios .ot-fechar').click();
      await p.locator('#otim-btn-limpar-inv').click();
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Ran');
      assert.match(await aviso(p), /já está na fila/);
      await p.locator('#otim-dialogo-varios .ot-fechar').click();
      await importar(p, conta());
      await p.locator('#otim-btn-varios').click();
      assert.equal(await p.locator('.ot-fila select').inputValue(), 'ran-2');
    });
    test('vários personagens: sem a lista de personagens a fila guardada não se perde', async p => {
      let falhar = true;
      await p.route('**/api/herois', r => falhar ? json(r, {erro:'fora'}, 503) : r.continue());
      await p.goto(base + '/otimizador', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => document.querySelector('#filtro-spd-min'));
      await p.locator('#otim-btn-varios').click();
      await p.waitForFunction(() => /carregar os personagens/.test(document.querySelector('#app-toast').textContent));
      assert(await p.locator('#otim-dialogo-varios').isHidden());
      falhar = false;
      await p.locator('#otim-btn-varios').click();
      await p.locator('.ot-fila').first().waitFor();
      assert.equal(await p.locator('.ot-fila').count(), 2);
    }, {init:() => localStorage.setItem('e7-otim-fila', JSON.stringify({fila:[{heroi:'Ran', copia:''}, {heroi:'Achates', copia:''}], tempo:'15'}))});
    test('vários personagens: sair da aba enquanto a lista de personagens não chega não trava o site', async p => {
      let falhar = true;
      await p.route('**/api/herois', async r => {
        if (falhar) return json(r, {erro:'fora'}, 503);
        await new Promise(ok => setTimeout(ok, 1200)); await r.continue();
      });
      await p.goto(base + '/otimizador', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => document.querySelector('#filtro-spd-min'));
      await p.waitForTimeout(300);
      falhar = false;
      const veio = p.waitForResponse(r => r.url().endsWith('/api/herois') && r.ok());
      await p.locator('#otim-btn-varios').click();
      await p.evaluate(() => trocarGuia('gvg'));
      await veio; await p.waitForTimeout(300);
      assert.equal(await p.locator('dialog[open]').count(), 0);
    });
    test('vários personagens: quem só foi mexido antes de importar também ganha as metas da média', async p => {
      let veio = false;   // ao escolher, a média falha; depois ela vem
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[{atk:1500, def:900, hp:14000, spd:180, chc:15, chd:150, eff:0, efr:60, sets:[]}]}, veio ? 200 : 503));
      await abrir(p); await escolher(p, 'Achates');
      const meta = p.locator('#filtro-spd-min');
      await meta.fill('150'); await p.waitForTimeout(250);
      await meta.fill(''); await p.waitForTimeout(250);
      await escolher(p, 'Ran');
      veio = true;
      await importar(p, conta());
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Achates');
      await p.waitForFunction(() => /Veloc\. 170\+/.test(document.querySelector('.ot-fila small').textContent));
      await p.locator('.ot-fila [data-metas]').click();
      assert.equal(await meta.inputValue(), '170');
    });
    test('vários personagens: metas apagadas continuam apagadas depois de trocar de cópia e voltar', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[{atk:1500, def:900, hp:14000, spd:180, chc:15, chd:150, eff:0, efr:60, sets:[]}]}));
      await comRan(p, conta(['ran-1', 'ran-2', 'achates-1']));
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Achates', 'Ran');
      const ran = p.locator('.ot-fila', {hasText:'Rhan'}), texto = () => ran.locator('small').textContent();
      const copias = () => p.waitForFunction(() => [...document.querySelectorAll('.ot-fila small')].every(s => s.textContent));
      await ran.locator('select').selectOption('ran-1'); await p.waitForTimeout(300);
      await ran.locator('[data-metas]').click();
      await p.locator('#otim-btn-limpar').click(); await p.waitForTimeout(250);
      await p.locator('#otim-btn-varios').click(); await copias();
      assert.match(await texto(), /sem metas/);
      await ran.locator('select').selectOption('ran-2');
      await p.waitForFunction(() => [...document.querySelectorAll('.ot-fila')].some(f => /Rhan/.test(f.textContent) && /Veloc\. 170\+/.test(f.querySelector('small').textContent)));
      await ran.locator('select').selectOption('ran-1'); await p.waitForTimeout(400);
      assert.match(await texto(), /sem metas/);
    });
    test('vários personagens: média que não coube no navegador vem de novo depois do F5', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[{atk:1500, def:900, hp:14000, spd:180, chc:15, chd:150, eff:0, efr:60, sets:[]}]}));
      await comRan(p);
      await p.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('e7-otim-config')) throw new DOMException('cheio', 'QuotaExceededError'); return o.call(this, k, v); }; });
      await p.locator('#otim-btn-varios').click();
      await naFila(p, 'Achates');
      const chegou = () => p.waitForFunction(() => /Veloc\. 170\+/.test(document.querySelector('.ot-fila small').textContent));
      await chegou();
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p);
      await p.locator('#otim-btn-varios').click();
      await p.locator('#otim-varios-buscar').click(); await filaParada(p);
      await chegou();
    });
    test('metas feitas sem peças passam para a cópia que chega, e ficam no F5', async p => {
      await comRan(p);
      await p.locator('#filtro-spd-min').fill('100');
      await p.waitForTimeout(250);
      await p.locator('#otim-btn-limpar-inv').click();
      await p.locator('#filtro-spd-min').fill('150');
      await p.waitForTimeout(250);
      await escolher(p, 'Achates');
      await importar(p, conta());
      await escolher(p, 'Ran');
      const meta = p.locator('#filtro-spd-min');
      assert.equal(await meta.inputValue(), '150');
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p); await escolher(p, 'Ran');
      assert.equal(await meta.inputValue(), '150');
    });
    test('metas feitas antes de importar valem mesmo com o armazenamento bloqueado', async p => {
      await abrir(p); await escolher(p, 'Ran');
      await p.locator('#filtro-spd-min').fill('190');
      await p.waitForTimeout(250);
      await importar(p, conta());
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '190');
    }, {init:() => { Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('bloqueado', 'SecurityError'); }}); }});
    test('aviso no celular não cobre os botões da janela, e não some nem se perde quando ela fecha', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p);
      await p.evaluate(() => document.querySelector('#otim-btn-varios').click());
      await naFila(p, 'Ran', 'Ran', 'Achates');
      await p.locator('#otim-varios-buscar').tap(); await filaParada(p);
      await p.locator('#otim-varios-equipar').tap();
      await p.waitForTimeout(400);
      const livre = q => p.evaluate(q => { const e = document.querySelector(q), r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)); }, q);
      for (const q of ['#otim-varios-buscar', '#otim-varios-equipar', '#otim-varios-salvar']) assert(await livre(q), q);
      await p.evaluate(() => { document.querySelector('#otim-dialogo-varios').scrollTop = 0; });
      assert(await livre('#otim-dialogo-varios .ot-fechar'));
      await p.locator('#otim-dialogo-varios .ot-fechar').tap();
      const visto = () => p.evaluate(() => { const t = document.querySelector('#app-toast'); return [t.parentElement === document.body, t.classList.contains('visivel') && t.offsetHeight > 0]; });
      await p.waitForFunction(() => document.querySelector('#app-toast').parentElement === document.body);
      assert.deepEqual(await visto(), [true, true]);
      // a janela de peça do Samuh troca todo o conteúdo ao abrir: o aviso não pode ir junto
      await p.evaluate(async () => {
        const d = document.querySelector('#samuh-peca-dialogo'); d.showModal(); mostrarToast('atrasado'); d.close();
        await new Promise(ok => setTimeout(ok, 50)); d.replaceChildren(); mostrarToast('ainda aqui');
      });
      assert.deepEqual(await visto(), [true, true]);
    }, {tela:{viewport:{width:390, height:844}, isMobile:true, hasTouch:true}});
    test('avisos aparecem por cima da janela aberta', async p => {
      await comRan(p);
      await p.evaluate(() => document.querySelector('#otim-btn-varios').click());
      await naFila(p, 'zzzz');
      assert.match(await aviso(p), /Não achei esse personagem/);
      await p.waitForTimeout(400);
      assert(await p.evaluate(() => { const a = document.querySelector('#app-toast'), r = a.getBoundingClientRect(); a.style.pointerEvents = 'auto'; const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); a.style.pointerEvents = ''; return e?.id === 'app-toast'; }));
      await p.locator('#otim-dialogo-varios .ot-fechar').tap();
      await p.evaluate(() => mostrarToast('de volta'));
      assert(await p.locator('#app-toast').isVisible(), 'com a janela fechada o aviso volta para a página');
    }, {tela:{viewport:{width:390, height:780}, isMobile:true, hasTouch:true}});
    test('vários personagens e alvo cabem no celular, com letra que não dá zoom', async p => {
      await p.route('**/api/heroi/*/builds', r => json(r, {rows:[]}));
      await comRan(p);
      await p.evaluate(() => document.querySelector('#otim-btn-varios').click());
      await naFila(p, 'Ran', 'Ran', 'Achates');
      await p.locator('#otim-varios-buscar').tap(); await filaParada(p);
      const confere = janela => p.evaluate(j => { const d = document.querySelector(j); return [d.scrollWidth <= d.clientWidth, [...d.querySelectorAll('input:not([type="checkbox"]), select')].filter(e => e.offsetParent).every(e => parseFloat(getComputedStyle(e).fontSize) >= 16)]; }, janela);
      assert.deepEqual(await confere('#otim-dialogo-varios'), [true, true]);
      await p.locator('#otim-dialogo-varios .ot-fechar').tap();
      await p.evaluate(() => document.querySelector('#otim-btn-alvo').click());
      assert.deepEqual(await confere('#otim-dialogo-alvo'), [true, true]);
    }, {tela:{viewport:{width:320, height:844}, isMobile:true, hasTouch:true}});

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
      await p.setViewportSize({width:1440, height:760});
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
      // o aviso fica no meio da tela em qualquer aba, e não segura o toque de quem está embaixo
      const noMeio = async () => {
        await p.evaluate(() => mostrarToast('aviso')); await p.waitForTimeout(400);
        return p.evaluate(() => { const a = document.querySelector('#app-toast'), r = a.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
          return Math.abs(x - document.documentElement.clientWidth / 2) < 2 && Math.abs(y - innerHeight / 2) < 2 && document.elementFromPoint(x, y) !== a; });
      };
      assert(await noMeio());
      await p.evaluate(() => trocarGuia('gvg'));
      assert(await noMeio());
    }, {tela:{viewport:{width, height:844}, isMobile:true, hasTouch:true}});

    /* ---------------- quem chega agora ---------------- */
    const MEDIA = {atk:3000, def:900, hp:11000, spd:200, chc:80, chd:250, eff:0, efr:0, sets:[{key:'set_speed', pieces:4}]};
    const CURA = {atk:1500, def:900, hp:14000, spd:180, chc:15, chd:150, eff:0, efr:60, sets:[]};
    const comMedia = (p, linha = MEDIA, espera = 0) => p.route('**/api/heroi/*/builds', async r => { if (espera) await new Promise(ok => setTimeout(ok, espera)); await json(r, {rows:[linha, linha]}); });
    const media = p => p.locator('#otim-media');
    const comMetas = p => p.waitForFunction(() => /média de 2 builds/.test(document.querySelector('#otim-media-texto').textContent));
    const guardado = (p, chave) => p.evaluate(c => localStorage.getItem(c), chave);
    for (const [onde, tela] of [['no notebook', {viewport:{width:1366, height:650}}], ['no celular', {viewport:{width:390, height:844}, isMobile:true, hasTouch:true}]]) {
      test(`sem peças, a página abre em Importar, com o exemplo e a ajuda à vista ${onde}`, async p => {
        await abrir(p);
        const pe = await p.evaluate(() => innerHeight - document.querySelector('#painel-otimizador .ot-barra').offsetHeight);
        for (const alvo of ['#otim-dropzone', '#otim-btn-exemplo', '.ot-ajuda li:nth-child(3)']) {
          const {y, height} = await p.locator(alvo).boundingBox();
          assert(y > 60 && y + height <= pe, `${alvo} na primeira tela (${y + height} de ${pe})`);
        }
        assert(await p.locator('#otim-btn-importar').isHidden(), 'um lugar só para importar');
        await importar(p, conta());
        assert(await p.locator('.ot-comeco').isHidden());
        assert(await p.locator('#otim-btn-importar').isVisible());
        await p.locator('#otim-btn-limpar-inv').click();
        assert(await p.locator('.ot-comeco').isVisible());
      }, {tela});
    }
    test('o começo também sai em inglês, e volta para o português', async p => {
      await abrir(p);
      const ajuda = p.locator('.ot-ajuda'), provar = p.locator('.ot-provar');
      assert.match(await ajuda.innerText(), /On a computer, install the free Fribbels optimizer\./);
      assert.doesNotMatch(await ajuda.innerText() + await provar.innerText(), /[ãçéí]/);
      await p.evaluate(async () => { await trocarIdioma('pt'); });
      assert.match(await ajuda.innerText(), /No computador, instale o otimizador do Fribbels, que é gratuito\./);
      assert.match(await provar.innerText(), /Testar com um exemplo/);
    }, {idioma:'en'});
    test('a página abre sem pular, com e sem peças salvas', async p => {
      await p.addInitScript(() => { window.__pulo = 0; new PerformanceObserver(l => l.getEntries().forEach(e => { if (!e.hadRecentInput) window.__pulo += e.value; })).observe({type:'layout-shift', buffered:true}); });
      await abrir(p); await p.waitForTimeout(400);
      assert(await p.evaluate(() => window.__pulo) < 0.02, 'sem peças');
      await importar(p, conta());
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p); await p.waitForTimeout(400);
      assert(await p.locator('.ot-comeco').isHidden());
      assert(await p.evaluate(() => window.__pulo) < 0.02, 'com peças');
    }, {tela:{viewport:{width:390, height:844}, isMobile:true, hasTouch:true}});

    test('exemplo: um clique traz peças inventadas, metas e builds, e nada disso fica gravado', async p => {
      await comMedia(p); await abrir(p);
      await p.locator('#otim-btn-exemplo').click();
      await linhas(p).first().waitFor(); await parada(p);
      assert.match(await p.locator('#otim-inv-badge').textContent(), /Exemplo · 1\.020 peças inventadas/);
      assert.equal(await heroi(p), 'Ran');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '190');
      assert(await p.locator('.otim-linha-atual').isVisible(), 'há uma build de hoje para comparar');
      // equipar e tirar peça valem só na visita
      await p.locator('#otim-btn-equipar').click();
      assert.deepEqual([...new Set(await p.locator('.ot-peca-dono span').allTextContents())], ['já está com ele']);
      await linhas(p).nth(5).click();
      await p.locator('.ot-peca-dono button').first().click(); await p.waitForTimeout(250);
      assert.equal(await guardado(p, 'e7_meu_inventario_local'), null);
      assert.equal(await guardado(p, 'e7_meus_herois_local'), null);
      // quem não tem cópia guarda a peça tirada no nome dele, e ela não pode sobrar depois
      await escolher(p, 'Ras'); await comMetas(p); await p.locator('#otim-media-tirar').click();
      await p.locator('#otim-btn-calcular').click(); await linhas(p).first().waitFor(); await parada(p);
      await p.locator('.ot-peca-dono button').first().click(); await p.waitForTimeout(250);
      assert(await p.locator('#otim-excluidas').isVisible());
      // importar as de verdade tira tudo o que era do exemplo
      await importar(p, conta());
      assert.match(await p.locator('#otim-inv-badge').textContent(), /^18 peças/);
      assert(await p.locator('#otim-excluidas').isHidden());
      assert.equal(await linhas(p).count(), 0);
      assert.equal(JSON.parse(await guardado(p, 'e7_meu_inventario_local')).length, 18);
    });
    test('exemplo: usa o personagem já escolhido, some no F5 e volta ao começo em Limpar', async p => {
      await comMedia(p, CURA); await abrir(p); await escolher(p, 'Achates'); await comMetas(p);
      await p.locator('#otim-btn-exemplo').click();
      await linhas(p).first().waitFor();
      assert.equal(await heroi(p), 'Achates');
      await p.locator('#otim-btn-limpar-inv').click();
      assert(await p.locator('.ot-comeco').isVisible());
      await p.locator('#otim-btn-exemplo').click();
      await linhas(p).first().waitFor();
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p);
      assert(await p.locator('.ot-comeco').isVisible());
    });
    test('exemplo: as peças seguem as regras do jogo e são as mesmas para todos', async p => {
      const {gerar} = require('../static/otimizador-exemplo.js'), {itens, herois} = gerar('Ran');
      assert.deepEqual(gerar('Ran'), {itens, herois});
      assert.equal(new Set(itens.map(i => i.id)).size, itens.length);
      const teto = {att_rate:8, max_hp_rate:8, def_rate:8, acc:8, res:8, cri:5, cri_dmg:7, speed:4, att:46, def:35, max_hp:202};
      for (const i of itens) {
        const tipos = i.substats.map(s => s.type);
        assert.equal(new Set([...tipos, i.main_stat.type]).size, 5, 'principal e substats sem repetir');
        assert.equal(i.substats.reduce((a, s) => a + s.n, 0), 9);
        assert(i.substats.every(s => s.n >= 1 && s.n <= 6 && s.value <= teto[s.type] * s.n));
        assert(!(i.slot === 'Weapon' && tipos.some(x => /^def/.test(x))) && !(i.slot === 'Armor' && tipos.some(x => /^att/.test(x))));
      }
      assert.equal(new Set(herois.Ran.copias[0].equipados.map(id => itens.find(i => i.id === id).slot)).size, 6);
      const conjuntos = await (await p.request.get(base + '/api/otimizador/opcoes')).json();
      assert.deepEqual(conjuntos.conjuntos.map(c => c.chave).filter(c => !itens.some(i => i.set === c)), [], 'todos os conjuntos aparecem');
    });

    test('primeira vez com um personagem: metas da média; tirar vale para sempre', async p => {
      await comMedia(p); await comRan(p); await comMetas(p);
      const spd = p.locator('#filtro-spd-min'), conjunto = p.locator('#otim-conjunto-1');
      assert.equal(await spd.inputValue(), '190');
      assert.equal(await conjunto.inputValue(), 'set_speed');
      // a linha continua lá depois do F5 e em outra visita ao personagem
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p); await escolher(p, 'Ran');
      assert(await media(p).isVisible());
      await p.locator('#otim-media-tirar').click(); await p.waitForTimeout(250);
      assert(await media(p).isHidden());
      assert.equal(await spd.inputValue(), ''); assert.equal(await conjunto.inputValue(), '');
      await escolher(p, 'Achates'); await comMetas(p); await escolher(p, 'Ran'); await p.waitForTimeout(300);
      assert.equal(await spd.inputValue(), '', 'quem tirou fica sem');
      await p.reload({waitUntil:'domcontentloaded'}); await pronto(p); await escolher(p, 'Ran'); await p.waitForTimeout(300);
      assert.equal(await spd.inputValue(), '');
      // na fila de vários personagens também
      await p.locator('#otim-btn-varios').click(); await naFila(p, 'Ran');
      await p.waitForFunction(() => /sem metas/.test(document.querySelector('.ot-fila small').textContent));
    });
    test('mexer numa meta da média a torna da pessoa; o botão Médias traz a linha de volta', async p => {
      await comMedia(p); await comRan(p); await comMetas(p);
      await p.locator('#filtro-spd-min').fill('210');
      assert(await media(p).isHidden());
      await escolher(p, 'Achates'); await comMetas(p); await escolher(p, 'Ran'); await p.waitForTimeout(200);
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '210');
      await p.locator('#otim-btn-medias').click(); await comMetas(p);
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '190');
    });
    test('quem não dá crítico abre em Vida efetiva por velocidade, e Tirar volta para Dano', async p => {
      await comMedia(p, CURA); await comRan(p); await comMetas(p);
      assert.equal(await p.locator('#otim-ordenar').inputValue(), 'ehpps');
      await p.locator('#otim-media-tirar').click();
      assert.equal(await p.locator('#otim-ordenar').inputValue(), 'dmg');
    });
    test('média que falha é dita e tentada de novo na próxima vez; sem média, também é dito', async p => {
      let resposta = [{}, 503];
      await p.route('**/api/heroi/*/builds', r => json(r, ...resposta));
      await comRan(p);
      await p.waitForFunction(() => /não veio agora/.test(document.querySelector('#otim-media').textContent));
      assert(await p.locator('#otim-media-tirar').isHidden());
      resposta = [{rows:[]}, 200];
      await escolher(p, 'Achates');
      await p.waitForFunction(() => /Ainda não há média/.test(document.querySelector('#otim-media').textContent));
      resposta = [{rows:[MEDIA, MEDIA]}, 200];
      await escolher(p, 'Ran'); await comMetas(p);
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '190');
    });
    test('Buscar com a média a caminho espera por ela; Parar ou outra aba desiste', async p => {
      await comMedia(p, {...MEDIA, atk:0, chc:0, chd:0, spd:180, sets:[]}, 900); await comRan(p);
      await p.locator('#otim-btn-calcular').click();
      assert.match(await estado(p), /Trazendo as metas da média/);
      await linhas(p).first().waitFor();
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '170');
      assert((await coluna(p, 'spd')).every(v => v >= 170), 'a busca já saiu com as metas');
      await escolher(p, 'Achates');
      await p.locator('#otim-btn-calcular').click();
      await p.locator('#otim-btn-cancelar').click();
      assert.equal(await p.locator('#otim-btn-calcular').textContent(), 'Buscar');
      await comMetas(p); await p.waitForTimeout(300);
      assert.equal(await linhas(p).count(), 0, 'parou antes de começar');
      await escolher(p, 'Ras');
      await p.locator('#otim-btn-calcular').click();
      await p.evaluate(() => trocarGuia('gvg')); await p.waitForTimeout(1300);
      assert.equal(await p.locator('.otim-linha-build').count(), 0, 'não busca com a página em outra aba');
    });
    test('média que chega depois de trocar de personagem não cai no outro', async p => {
      await p.route('**/api/heroi/*/builds', async r => {
        const ran = r.request().url().includes('/Ran/');
        await new Promise(ok => setTimeout(ok, ran ? 700 : 20));
        await json(r, {rows:ran ? [MEDIA, MEDIA] : [CURA, CURA]});
      });
      await comRan(p); await escolher(p, 'Achates'); await comMetas(p); await p.waitForTimeout(900);
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '170');
      assert.equal(await guardado(p, 'e7-otim-config-v2:Ran:ran-1'), null, 'quem só passou não tem nada gravado');
      await escolher(p, 'Ran'); await comMetas(p);
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '190');
    });
    test('meta digitada enquanto a média vem não é trocada por ela', async p => {
      await comMedia(p, MEDIA, 500); await comRan(p);
      await p.locator('#filtro-hp-min').fill('9000'); await p.waitForTimeout(900);
      assert.equal(await p.locator('#filtro-hp-min').inputValue(), '9000');
      assert.equal(await p.locator('#filtro-spd-min').inputValue(), '');
      assert(await media(p).isHidden());
    });
    test('cada cópia ganha a média na primeira vez, e a que já tem escolhas fica com elas', async p => {
      await comMedia(p); await comRan(p); await comMetas(p);
      const spd = p.locator('#filtro-spd-min'), copia = p.locator('#otim-copia');
      await spd.fill('205'); await p.waitForTimeout(250);
      await copia.selectOption('ran-2'); await comMetas(p);
      assert.equal(await spd.inputValue(), '190');
      await copia.selectOption('ran-1'); await p.waitForTimeout(250);
      assert.equal(await spd.inputValue(), '205');
      // limpar as peças e importar de novo não troca as escolhas de cada uma
      await p.locator('#otim-btn-limpar-inv').click(); await p.waitForTimeout(250);
      await importar(p, conta()); await p.waitForTimeout(250);
      assert.equal(await spd.inputValue(), '205');
    });

    test('sem build que sirva, Afrouxar baixa as metas até achar', async p => {
      await comRan(p);
      const spd = p.locator('#filtro-spd-min'), afrouxar = p.locator('#otim-btn-afrouxar');
      assert(await afrouxar.isHidden());
      await p.locator('#filtro-hp-min').fill('5000');
      await spd.fill('900');
      await comEstado(p, 'Velocidade não passa de');
      const teto = Number((await estado(p)).match(/passa de (\d+)/)[1]);
      await afrouxar.click(); await parada(p);
      assert.equal(await spd.inputValue(), String(Math.floor(teto * 0.9)), 'vai direto ao que as peças alcançam');
      assert.equal(await p.locator('#filtro-hp-min').inputValue(), '5000', 'a que cabia fica como estava');
      for (let i = 0; i < 6 && await afrouxar.isVisible(); i++) { await afrouxar.click(); await parada(p); }
      assert(await linhas(p).count() > 0);
      assert(await afrouxar.isHidden());
    });

    /* ---------------- lista e peças na mesma tela ---------------- */
    for (const [w, h] of [[1920, 950], [1920, 1080], [1536, 730], [1366, 650], [1280, 720], [820, 1180], [390, 844], [412, 915]]) test(`em ${w}×${h}, buscar deixa a lista e as seis peças juntas na tela`, async p => {
      await comMedia(p, {...MEDIA, atk:0, chc:0, chd:0, spd:180, sets:[]}); await abrir(p); await importar(p, contaGrande(60)); await escolher(p, 'Ran'); await comMetas(p);
      await p.locator(w > 700 ? '#otim-btn-calcular' : '#otim-btn-barra').click();
      await linhas(p).first().waitFor(); await p.waitForTimeout(700);
      const {cabeca, topo, fim, pe, vistas, larga} = await p.evaluate(() => {
        const r = q => document.querySelector('#painel-otimizador ' + q).getBoundingClientRect(), area = r('.ot-rolagem'), cab = r('#otim-cabeca');
        return {cabeca:document.querySelector('main').getBoundingClientRect().top, topo:r('.ot-grade').top, fim:Math.max(...[...document.querySelectorAll('.ot-peca')].map(e => e.getBoundingClientRect().bottom)), pe:innerHeight - document.querySelector('.ot-barra').offsetHeight,
          vistas:Math.floor((area.bottom - cab.bottom) / r('.otim-linha-build').height), larga:document.documentElement.scrollWidth - innerWidth};
      });
      assert.equal(await p.locator('.ot-peca').count(), 6);
      assert(topo >= cabeca && fim <= pe, `lista em ${topo}, peças até ${fim} de ${pe}`);
      assert(vistas >= 5, `${vistas} builds à vista`);
      assert(larga <= 0);
    }, {tela:{viewport:{width:w, height:h}, isMobile:w < 900, hasTouch:w < 900}});

    // quatro por vez: cada teste tem a própria janela e não divide nada com os outros
    await Promise.all(Array.from({length:4}, async () => { while (fila.length) await rodar(...fila.shift()); }));
    console.log(`${passed} testes do otimizador passaram.`);
    if (falhas.length) { console.error(`${falhas.length} falharam: ${falhas.join('; ')}`); process.exitCode = 1; }
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
