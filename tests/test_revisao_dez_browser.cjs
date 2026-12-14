// Regressões da revisão de dezembro no painel público: notas (404, rolagem e
// aviso), ficha aberta sem montar o catálogo, arquivo do Samuh guardado,
// bandeja do Tier Maker, grade de Artefatos, troca de idioma na ficha e no
// Explorador, seletor de herói do otimizador, raio-x do Jogador e CSS.
// Usa Playwright contra o servidor isolado de testes (SITE_TEST_URL), nunca o
// site no ar. Leituras vão ao servidor de testes ou são interceptadas; nada é
// gravado.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V0AAAAASUVORK5CYII=', 'base64');
const heroiSemFicha = {automatico:{avg_atk:1000}, edicao:{}, efetivo:null, card:{}, ficha:null};
const POLITIS = 'Uncharted Pioneer Politis';
const heroiComFicha = {
  portrait_url:'/assets/icons/portrait_c5112_su.png',
  efetivo:{avg_atk:2000,avg_def:1200,avg_hp:16000,avg_spd:240,avg_crit_rate:25,avg_crit_dmg:160,avg_eff:50,avg_res:40,sample_size:10},
  card:{set_combos:[], artifacts:[]},
  ficha:{codigo:'c5112',elemento:'ice',papel:'ranger',raridade:5,status:{atk:993,hp:6002,def:611,spd:120,chc:.15,chd:1.5},
    habilidades:[{nome:'Pulso',texto:'Ataque.'},{nome:'Missão',texto:'Passiva.'},{nome:'Luz',texto:'Ataque em área.'}]},
};
const midias = {herois:{c5112:{pose:'c5112_1/pose.png', pose_local:'/assets/icons/builds_pose_c5112.webp',
  habilidades:[{arquivo:'c5112_1/skill_sk_c5112_3.webp',numero:3}], ilustracao:'c5112_1/intimacy.webp'}}};
const notasDaPagina = (pagina, quantas=40) => ({
  total:120, pagina, tem_mais:pagina < 3, cache_idade:300,
  itens:Array.from({length:quantas}, (_, i) => ({id:pagina*1000+i, titulo:`Nota ${pagina}-${i}`, resumo:'Resumo da nota',
    rotulo:'Update', rotulo_pt:'Atualização', data:'2026-12-01'})),
});

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  async function test(name, run, viewport={width:1280,height:900}) {
    const context = await browser.newContext({viewport});
    const p = await context.newPage();
    p.setDefaultTimeout(15000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/api/status', r => json(r, {online:false}));
    await p.route('**/api/presenca', r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    try {
      await run(p);
      assert.deepEqual(errors, [], `erros de JavaScript em ${name}`);
      console.log('OK', name); passed++;
    } finally { await context.close(); }
  }
  async function abrir(p, destino='') {
    await p.goto(base + '/' + destino, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
  }
  const rolagem = p => p.evaluate(() => document.querySelector('main').scrollTop);
  const rolarPara = (p, y) => p.evaluate(y => { const m = document.querySelector('main'); m.scrollTop = y; return m.scrollTop; }, y);
  const semReceita = texto => assert(!/start\.bat|EPIC7|reinici|restart/i.test(texto), 'texto de operação na tela: ' + texto);

  try {
    /* ---------------- 1. notas: 404 e avisos sem texto de operação ---------------- */
    await test('nota que não é do jogo (404) mostra aviso simples, sem botão de repetir', async p => {
      let pedidos = 0;
      await p.route(/\/api\/notas\?/, r => json(r, notasDaPagina(1, 3)));
      await p.route('**/api/notas/999*', r => (pedidos++, json(r, {erro:'essa publicação não é das notas do Epic Seven'}, 404)));
      await abrir(p, '#nota-999');
      await p.waitForFunction(() => /não faz parte das notas/.test(document.querySelector('#notas-artigo').textContent));
      const texto = await p.locator('#notas-artigo').innerText();
      semReceita(texto);
      assert.equal(await p.locator('#notas-artigo .nota-retry').count(), 0, '404 não leva "Tentar de novo"');
      assert.equal(await p.locator('#notas-artigo .nota-voltar').count(), 1, 'o voltar continua lá');
      // em inglês o mesmo aviso sai traduzido
      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(() => /not part of the Epic Seven patch notes/.test(document.querySelector('#notas-artigo').textContent));
      assert.equal(await p.locator('#notas-artigo .nota-retry').count(), 0);
      assert(pedidos >= 2);
      // 404 sem JSON (endereço que não existe): aviso neutro, também sem repetir
      await p.route('**/api/notas/998*', r => r.fulfill({status:404, contentType:'text/html', body:'<h1>Not Found</h1>'}));
      await p.evaluate(() => trocarIdioma('pt'));
      await p.evaluate(() => abrirNota(998));
      await p.waitForFunction(() => /Não encontrei essa nota/.test(document.querySelector('#notas-artigo').textContent));
      assert.equal(await p.locator('#notas-artigo .nota-retry').count(), 0);
    });

    await test('nota sem tradução e lista fora do ar falam com o visitante, não com o operador', async p => {
      let listaNoAr = false;
      await p.route(/\/api\/notas\?/, r => listaNoAr ? json(r, notasDaPagina(1, 3)) : r.fulfill({status:404, contentType:'text/html', body:'x'}));
      await p.route('**/api/notas/123*', r => json(r, {titulo:'Patch', conteudo:'<p>Original text</p>', data:'2026-12-01',
        link:'https://page.onstove.com/', rotulo:'Update', traduzido:false}));
      await abrir(p, '#notas');
      await p.waitForFunction(() => !document.querySelector('#notas-erro').classList.contains('oculto'));
      const erro = await p.locator('#notas-erro').innerText();
      assert.match(erro, /As notas não estão disponíveis agora\./);
      semReceita(erro);
      await p.evaluate(() => trocarIdioma('en'));
      listaNoAr = true;
      await p.locator('#notas-erro .nota-retry').click();
      await p.locator('#notas-lista .nota-card').first().waitFor();
      await p.evaluate(() => trocarIdioma('pt'));
      await p.evaluate(() => abrirNota(123));
      await p.locator('#notas-artigo .aviso-idioma').waitFor();
      const aviso = await p.locator('#notas-artigo .aviso-idioma').innerText();
      assert.match(aviso, /inglês original do fórum oficial/);
      semReceita(aviso);
    });

    await test('lista fora do ar em inglês usa o par do dicionário', async p => {
      await p.addInitScript(() => { try { localStorage.setItem('idioma', 'en'); } catch {} });
      await p.route(/\/api\/notas\?/, r => r.fulfill({status:404, contentType:'text/html', body:'x'}));
      await abrir(p, '#notas');
      await p.waitForFunction(() => !document.querySelector('#notas-erro').classList.contains('oculto'));
      assert.match(await p.locator('#notas-erro').innerText(), /Patch notes are unavailable right now\./);
    });

    /* ---------------- 2. notas: rolagem do "carregar mais" e aviso no idioma ---------------- */
    await test('"carregar mais" só devolve a rolagem se a lista de notas ainda é a tela', async p => {
      let soltar;
      const espera = new Promise(ok => { soltar = ok; });
      await p.route(/\/api\/notas\?/, async r => {
        const pagina = Number(new URL(r.request().url()).searchParams.get('pagina') || 1);
        if (pagina === 3) await espera;
        await json(r, notasDaPagina(pagina));
      });
      await abrir(p, '#notas');
      await p.waitForFunction(() => document.querySelectorAll('#notas-lista .nota-card').length === 40);
      // ficando na lista, a rolagem volta para onde estava no clique (o botão
      // fica no fim da lista, então a tela já está rolada até ele)
      await p.locator('#notas-mais button').scrollIntoViewIfNeeded();
      const noClique = await rolagem(p);
      assert(noClique > 0, 'a lista de teste precisa rolar');
      await p.locator('#notas-mais button').click();
      await p.waitForFunction(() => notas.length === 80);
      assert.equal(await rolagem(p), noClique);
      // o aviso acima da lista acompanha a troca de idioma
      assert.match(await p.locator('#notas-aviso').innerText(), /publicações no fórum/);
      await p.evaluate(() => trocarIdioma('en'));
      assert.match(await p.locator('#notas-aviso').innerText(), /120 forum posts\. List updated 5 min ago\./);
      await p.evaluate(() => trocarIdioma('pt'));
      assert.match(await p.locator('#notas-aviso').innerText(), /120 publicações no fórum\. Lista de 5 min atrás\./);
      // saindo da aba antes de a resposta chegar, a outra tela não é rolada
      await p.locator('#notas-mais button').scrollIntoViewIfNeeded();
      const guardada = await rolagem(p);
      await p.locator('#notas-mais button').click();
      await p.evaluate(() => trocarGuia('personagens'));
      await p.waitForFunction(() => document.querySelectorAll('#lista .item').length > 300);
      const onde = await rolarPara(p, 150);
      assert(onde === 150 && onde !== guardada, 'o catálogo fica numa posição diferente da guardada');
      soltar();
      await p.waitForFunction(() => notas.length === 120);
      assert.equal(await rolagem(p), onde, 'a resposta atrasada não mexe na rolagem do catálogo');
    });

    /* ---------------- 3. ficha direta não monta o catálogo ---------------- */
    await test('ficha aberta por link direto não monta o catálogo; o voltar mostra todos', async p => {
      await p.route(/\/api\/heroi\/Ran(\?|$)/, r => json(r, heroiSemFicha));
      await p.goto(base + '/personagem/Ran', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0 && document.getElementById('amostra').textContent === 'sem dados de build');
      assert(await p.locator('#detalhe').isVisible());
      assert.equal(await p.locator('#lista .item').count(), 0, 'nenhum cartão do catálogo antes de voltar');
      // trocar de idioma na ficha também não monta a grade escondida
      await p.evaluate(() => trocarIdioma('en'));
      assert.equal(await p.locator('#lista .item').count(), 0);
      await p.locator('#voltar').click();
      assert.equal(await p.locator('#lista .item').count(), await p.evaluate(() => herois.length));
      assert(await p.locator('#painel-personagens').isVisible());
      assert.match(await p.locator('#contador').innerText(), /heroes$/);
    });

    await test('ficha aberta a partir da tela inicial e F5 também não montam o catálogo', async p => {
      await p.route(/\/api\/heroi\/Ran(\?|$)/, r => json(r, heroiSemFicha));
      await abrir(p);
      await p.evaluate(() => abrirHeroi('Ran'));
      await p.waitForFunction(() => document.getElementById('amostra').textContent === 'sem dados de build');
      assert.equal(await p.locator('#lista .item').count(), 0);
      await p.reload({waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0 && document.getElementById('amostra').textContent === 'sem dados de build');
      assert.equal(await p.locator('#lista .item').count(), 0);
      // voltar pelo navegador cai no catálogo inteiro
      await p.locator('#voltar').click();
      await p.waitForFunction(() => document.querySelectorAll('#lista .item').length === herois.length);
    });

    /* ---------------- 4. arquivo do Samuh não é pedido de novo ---------------- */
    await test('arquivo do Samuh com versão no endereço é lido uma vez só', async p => {
      const pedidos = [];
      p.on('request', r => { if (r.url().includes('/static/samuh-builds.json')) pedidos.push(r.url()); });
      await abrir(p, '#samuh');
      await p.locator('#samuh-grade .samuh-card, #samuh-grade > *').first().waitFor();
      assert.equal(pedidos.length, 1);
      assert(pedidos[0].includes('?v='), 'o servidor de testes entrega o endereço com versão');
      await p.evaluate(async () => { window.__dadosSamuh = (await window.Samuh.inventario()).dados; });
      const primeiro = await p.evaluate(() => { const c = document.querySelector('#samuh-grade > *'); c.__marca = 1; return !!c; });
      assert(primeiro);
      // dois minutos depois: o mesmo objeto, sem novo pedido e sem refazer a grade
      await p.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 120000; });
      await p.evaluate(() => window.Samuh.mostrar());
      await p.locator('#samuh-grade > *').first().waitFor();
      assert.equal(await p.evaluate(async () => (await window.Samuh.inventario()).dados === window.__dadosSamuh), true);
      assert.equal(pedidos.length, 1);
      assert.equal(await p.evaluate(() => document.querySelector('#samuh-grade > *').__marca), 1, 'os cartões da grade foram reaproveitados');
    });

    await test('arquivo do Samuh sem versão no endereço continua sendo conferido de novo', async p => {
      // Sem ?v= o endereço pode passar a entregar outro arquivo: aí a releitura
      // depois de um minuto segue valendo, e quem guarda coisas por objeto refaz.
      const pedidos = [];
      p.on('request', r => { if (r.url().includes('/static/samuh-builds.json')) pedidos.push(r.url()); });
      await p.route(u => u.origin === new URL(base).origin && u.pathname === '/', async r => {
        const resposta = await r.fetch();
        const html = (await resposta.text()).replace(/(data-snapshot-url="[^"?]*)\?v=[^"]*"/, '$1"');
        await r.fulfill({response:resposta, body:html});
      });
      await abrir(p, '#samuh');
      await p.locator('#samuh-grade > *').first().waitFor();
      assert.equal(pedidos.length, 1);
      assert(!pedidos[0].includes('?v='));
      await p.evaluate(async () => { window.__dadosSamuh = (await window.Samuh.inventario()).dados; });
      // dentro do mesmo minuto nada é pedido
      await p.evaluate(() => window.Samuh.mostrar());
      await p.locator('#samuh-grade > *').first().waitFor();
      assert.equal(pedidos.length, 1);
      await p.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() + 61000; });
      await p.evaluate(() => window.Samuh.mostrar());
      await p.locator('#samuh-grade > *').first().waitFor();
      assert.equal(pedidos.length, 2);
      assert.equal(await p.evaluate(async () => (await window.Samuh.inventario()).dados === window.__dadosSamuh), false);
    });

    /* ---------------- 5. bandeja do Tier Maker ---------------- */
    await test('colocar um herói tira só o cartão dele da bandeja, igual ao desenho completo', async p => {
      await p.goto(base + '/', {waitUntil:'domcontentloaded'});
      await p.evaluate(() => {
        localStorage.removeItem('e7_tiermaker_salvas');
        localStorage.setItem('e7_tiermaker_draft', JSON.stringify({titulo:'T', modo:'linhas',
          tiers:[{id:'a', nome:'A', cor:'#ffbf7f', itens:[]}]}));
      });
      await p.goto(base + '/#tiermaker', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0);
      await p.waitForSelector('#tm-grade-pool .tm-card-heroi');
      const bandeja = () => p.evaluate(() => ({
        nomes:[...document.querySelectorAll('#tm-grade-pool > *')].map(c => c.dataset.heroi),
        contador:document.getElementById('tm-contador-herois').textContent,
      }));
      const antes = await bandeja();
      assert(antes.nomes.length > 300);
      // marca um cartão que fica: se a bandeja for refeita, a marca some
      await p.evaluate(() => { document.querySelectorAll('#tm-grade-pool .tm-card-heroi')[5].__marca = 1; });
      const escolhido = antes.nomes[0];
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').first().click();
      const depois = await bandeja();
      assert.deepEqual(depois.nomes, antes.nomes.slice(1));
      assert.equal(depois.contador, `${antes.nomes.length - 1} heróis`);
      assert.equal(await p.evaluate(() => document.querySelectorAll('#tm-grade-pool .tm-card-heroi')[4].__marca), 1, 'os outros cartões não foram refeitos');
      assert.equal(await p.locator(`.tm-itens-tier .tm-card-heroi`).count(), 1);
      assert.deepEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('e7_tiermaker_draft')).tiers[0].itens), [escolhido]);
      // com busca ligada o contador segue o que está à vista
      await p.locator('#tm-busca').fill('ra');
      await p.waitForFunction(n => document.querySelectorAll('#tm-grade-pool > *').length < n, depois.nomes.length);
      const filtrada = await bandeja();
      await p.locator('#tm-grade-pool .tm-card-heroi').nth(1).click();
      await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').first().click();
      const filtradaDepois = await bandeja();
      assert.deepEqual(filtradaDepois.nomes, filtrada.nomes.filter((_, i) => i !== 1));
      // modo gráfico: o mesmo caminho pelo botão do popup
      await p.locator('#tm-btn-modo-xy').click();
      const xyAntes = await bandeja();
      await p.locator('#tm-grade-pool .tm-card-heroi').first().click();
      await p.locator('#tm-popup-rapido-botoes .tm-popup-btn').first().click();
      const xyDepois = await bandeja();
      assert.deepEqual(xyDepois.nomes, xyAntes.nomes.slice(1));
      assert.equal(await p.locator('#tm-xy-board .tm-xy-item').count(), 1);
      // o desenho completo dá exatamente a mesma bandeja e o mesmo contador
      await p.evaluate(() => tmRenderizarPool());
      assert.deepEqual(await bandeja(), xyDepois);
      // devolver à bandeja segue pelo desenho completo: o herói reaparece
      await p.locator('#tm-busca').fill('');
      await p.waitForFunction(n => document.querySelectorAll('#tm-grade-pool > *').length > n, xyDepois.nomes.length);
      const cheia = await bandeja();
      await p.locator('#tm-xy-board .tm-card-heroi').click();
      await p.locator('#tm-btn-remover-heroi').click();
      assert.equal((await bandeja()).nomes.length, cheia.nomes.length + 1);
    });

    /* ---------------- 6. grade de Artefatos ---------------- */
    await test('Artefatos: índice em memória não redesenha a grade e a busca espera a digitação', async p => {
      await abrir(p, '#artefatos');
      await p.waitForFunction(() => document.querySelectorAll('#art-lista .carta').length > 50);
      const total = await p.locator('#art-lista .carta').count();
      const marcar = () => p.evaluate(() => { document.querySelector('#art-lista .carta').__marca = 1; });
      const marcado = () => p.evaluate(() => document.querySelector('#art-lista .carta')?.__marca === 1);
      await marcar();
      await p.evaluate(() => artCarregarIndice());
      assert(await marcado(), 'mesmo índice e idioma: os cartões ficam');
      // abrir um artefato e voltar pelo navegador passa duas vezes pela carga do índice
      await p.locator('#art-lista .carta').first().click();
      await p.waitForFunction(() => !document.querySelector('#art-detalhe').classList.contains('oculto') && document.querySelector('#art-conteudo').childElementCount > 0);
      await p.goBack();
      await p.waitForFunction(() => !document.querySelector('#art-grade').classList.contains('oculto'));
      await p.waitForTimeout(200);
      assert(await marcado(), 'o voltar do navegador não refaz a grade');
      assert.equal(await p.locator('#art-lista .carta').count(), total);
      // digitar não redesenha na mesma tarefa; depois da pausa, sim
      const naHora = await p.evaluate(() => {
        const campo = document.getElementById('art-busca');
        campo.value = 'zzzzqqq';
        campo.dispatchEvent(new Event('input', {bubbles:true}));
        return document.querySelectorAll('#art-lista .carta').length;
      });
      assert.equal(naHora, total, 'a grade espera a digitação parar');
      await p.waitForFunction(() => document.querySelectorAll('#art-lista .carta').length === 0);
      assert.match(await p.locator('#art-vazio').innerText(), /Nenhum artefato com esses filtros/);
      await p.locator('#art-busca').fill('');
      await p.waitForFunction(n => document.querySelectorAll('#art-lista .carta').length === n, total);
      // idioma novo é outro desenho: aí os cartões são refeitos
      await marcar();
      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(n => document.querySelectorAll('#art-lista .carta').length === n, total);
      assert(!(await marcado()));
      assert.match(await p.locator('#art-fonte').innerText(), /artifacts$/);
    });

    await test('Artefatos: trocar de idioma com um artefato aberto não refaz a grade escondida', async p => {
      await abrir(p, '#artefatos');
      await p.waitForFunction(() => document.querySelectorAll('#art-lista .carta').length > 50);
      const total = await p.locator('#art-lista .carta').count();
      await p.evaluate(() => { document.querySelector('#art-lista .carta').__marca = 1; });
      const marcado = () => p.evaluate(() => document.querySelector('#art-lista .carta')?.__marca === 1);
      await p.locator('#art-lista .carta').first().click();
      await p.waitForFunction(() => document.querySelector('#art-conteudo').childElementCount > 0);
      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(() => document.querySelector('#art-conteudo').childElementCount > 0 && idioma === 'en');
      await p.waitForTimeout(300);
      assert(await marcado(), 'a grade escondida ficou como estava');
      assert.match(await p.locator('#art-fonte').innerText(), /artefatos$/);
      // ao voltar, a grade aparece no idioma novo
      await p.locator('#art-voltar').click();
      await p.waitForFunction(() => /artifacts$/.test(document.getElementById('art-fonte').innerText));
      assert(!(await marcado()));
      assert.equal(await p.locator('#art-lista .carta').count(), total);
      await p.evaluate(() => trocarIdioma('pt'));
    });

    /* ---------------- 7. troca de idioma na ficha mantém o palco e o traje ---------------- */
    await test('trocar de idioma na ficha mantém o personagem animado e o traje escolhido', async p => {
      const rigsPedidos = [];
      await p.route('**/static/builds-media.json*', r => json(r, midias));
      await p.route(/\/api\/heroi\/Uncharted%20Pioneer%20Politis/, r => json(r, heroiComFicha));
      await p.route('https://e7codex.com/assets/**', r => r.fulfill({contentType:'image/png', body:png}));
      await p.route('**/static/animations.json*', r => json(r, {gerado_em:'t',
        rigs:{c5112:{animacoes:['idle'],peles:['normal'],x:0,y:0,largura:800,altura:1200},
              c5112_s01:{animacoes:['idle'],peles:['normal'],x:0,y:0,largura:800,altura:1200}},
        por_heroi:{c5112:'c5112'},
        skins:{c5112:[{rig:'c5112_s01',variante:'s01',nome:'Traje de Teste'}]}}));
      await p.route(/\/assets\/spine\/.*\.json(\?|$)/, r => { rigsPedidos.push(r.request().url()); r.fulfill({status:404, body:''}); });
      await p.goto(base + '/#personagem/' + encodeURIComponent(POLITIS));
      await p.locator('#detalhe .builds-palco').waitFor({state:'attached'});
      assert.deepEqual(await p.locator('.builds-traje').allTextContents(), ['Padrão', 'Traje de Teste']);
      await p.locator('.builds-traje').nth(1).click();
      await p.waitForFunction(() => document.querySelectorAll('.builds-traje')[1]?.getAttribute('aria-pressed') === 'true');
      await p.waitForFunction(() => performance.getEntriesByType('resource').some(r => r.name.includes('c5112_s01')));
      await p.waitForFunction(() => ['estatico', 'pronto'].includes(document.querySelector('#detalhe .builds-palco')?.dataset.estado));
      await p.evaluate(() => { document.querySelector('#detalhe .builds-palco').__marca = 1; });
      const pedidosAntes = rigsPedidos.length;

      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(() => document.querySelector('.builds-traje')?.textContent === 'Default');
      assert.equal(await p.evaluate(() => document.querySelector('#detalhe .builds-palco')?.__marca), 1, 'o palco é o mesmo, não foi remontado');
      assert.equal(await p.locator('#detalhe .builds-palco').count(), 1);
      assert.equal(await p.locator('.builds-traje').nth(1).getAttribute('aria-pressed'), 'true', 'o traje escolhido continua');
      assert.equal(await p.locator('.builds-traje').first().getAttribute('aria-pressed'), 'false');
      assert.equal(rigsPedidos.length, pedidosAntes, 'nenhum rig pedido de novo');
      // os textos da ficha acompanham o idioma
      assert.equal(await p.locator('.builds-grupo-ilustracoes .builds-grupo-titulo').textContent(), 'Illustrations');
      assert.equal(await p.locator('#builds-atalhos button').first().textContent(), 'Stats & imprint');
      assert.equal(await p.locator('.builds-trajes').getAttribute('aria-label'), 'Hero outfits');

      // de volta ao português, ainda o mesmo palco; e o "Padrão" segue funcionando
      await p.evaluate(() => trocarIdioma('pt'));
      await p.waitForFunction(() => document.querySelector('.builds-traje')?.textContent === 'Padrão');
      assert.equal(await p.evaluate(() => document.querySelector('#detalhe .builds-palco')?.__marca), 1);
      await p.locator('.builds-traje').first().click();
      await p.waitForFunction(() => document.querySelector('.builds-traje')?.getAttribute('aria-pressed') === 'true');
      // sair da ficha desmonta; abrir outra vez monta do zero, no traje padrão
      await p.locator('#voltar').click();
      await p.waitForFunction(() => !document.querySelector('#detalhe .builds-palco'));
      await p.evaluate(nome => abrirHeroi(nome), POLITIS);
      await p.locator('#detalhe .builds-palco').waitFor({state:'attached'});
      await p.waitForFunction(() => document.querySelectorAll('.builds-traje').length === 2);
      assert.equal(await p.locator('.builds-traje').first().getAttribute('aria-pressed'), 'true');
    });

    /* ---------------- 8. Explorador e Jogador na troca de idioma ---------------- */
    await test('Explorador: trocar de idioma não pede o herói de novo nem recolhe a tela', async p => {
      const pedidos = [];
      p.on('request', r => { if (/\/api\/explorador\/c\d+/.test(r.url())) pedidos.push(r.url()); });
      await abrir(p, '#explorador');
      await p.waitForFunction(() => typeof expIndice !== 'undefined' && expIndice && document.querySelectorAll('#exp-lista .item').length > 0);
      const rotulosPt = await p.locator('#exp-temporada option').allTextContents();
      assert(rotulosPt.length > 0 && rotulosPt.every(t => /^(Temporada|Pré-temporada) \d+/.test(t)), rotulosPt.join());
      assert.match(await p.locator('#exp-fonte').innerText(), /partidas.*registro oficial do jogo/);
      await p.locator('#exp-lista .item').first().click();
      await p.locator('#exp-conteudo .exp-topo').waitFor();
      assert.equal(pedidos.length, 1);
      await p.evaluate(() => { expEstado.expandido.teste = true; });
      const onde = await rolarPara(p, 260);
      assert(onde > 0, 'o detalhe precisa rolar');

      await p.evaluate(() => trocarIdioma('en'));
      await p.locator('#exp-conteudo .exp-topo').waitFor();
      assert.equal(pedidos.length, 1, 'a mesma rota não é pedida de novo');
      assert.equal(await p.evaluate(() => expEstado.expandido.teste), true, 'as listas abertas continuam abertas');
      assert.equal(await rolagem(p), onde, 'a tela não volta para o topo');
      const rotulosEn = await p.locator('#exp-temporada option').allTextContents();
      assert(rotulosEn.every(t => /^(Season|Pre-season) \d+/.test(t)), rotulosEn.join());
      assert.equal(rotulosEn.length, rotulosPt.length);
      assert.match(await p.locator('#exp-fonte').innerText(), /matches.*official game record/);
      assert.match(await p.locator('#exp-conteudo .exp-topo .sub').innerText(), /players/);
      // a temporada escolhida não muda com os rótulos
      assert.equal(await p.evaluate(() => document.getElementById('exp-temporada').value), await p.evaluate(() => expTemporada));

      await p.evaluate(() => trocarIdioma('pt'));
      assert.match(await p.locator('#exp-fonte').innerText(), /partidas.*registro oficial do jogo/);
      assert.deepEqual(await p.locator('#exp-temporada option').allTextContents(), rotulosPt);
      // voltar à grade e abrir o herói de novo é visita nova: volta ao topo, listas recolhidas
      await p.locator('#exp-voltar').click();
      await p.locator('#exp-lista .item').first().click();
      await p.locator('#exp-conteudo .exp-topo').waitFor();
      assert.equal(await p.evaluate(() => expEstado.expandido.teste), undefined);
      assert.equal(await rolagem(p), 0);
      assert.equal(pedidos.length, 1, 'e sai do que já estava em memória');
    });

    await test('Jogador: temporadas no idioma da tela e o atalho de herói só abre o raio-x', async p => {
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      const pt = await p.locator('#jog-temporada option').allTextContents();
      assert.equal(pt[0], 'Temporada atual');
      const escolhida = await p.evaluate(() => document.getElementById('jog-temporada').value);
      await p.evaluate(() => trocarIdioma('en'));
      const en = await p.locator('#jog-temporada option').allTextContents();
      assert.equal(en[0], 'Current season');
      assert.equal(en.length, pt.length);
      assert(en.every(t => !/Temporada/.test(t)), en.join());
      assert.equal(await p.evaluate(() => document.getElementById('jog-temporada').value), escolhida);
      await p.evaluate(() => trocarIdioma('pt'));
      assert.deepEqual(await p.locator('#jog-temporada option').allTextContents(), pt);

      // 10: clicar duas vezes no mesmo herói mais escolhido mantém o raio-x aberto
      await p.locator('.arena-favorite').first().click();
      assert(await p.locator('#jog-deep').isVisible());
      const aberto = await p.evaluate(() => jogHeroiAberto);
      assert(aberto);
      await p.locator('#arena-rta-tab-overview').click();
      await p.locator('.arena-favorite').first().click();
      assert(await p.locator('#jog-deep').isVisible(), 'o segundo clique não fecha o raio-x');
      assert.equal(await p.evaluate(() => jogHeroiAberto), aberto);
      // o cartão do pool continua alternando, e o ✕ fecha
      await p.locator('#jog-deep .deep-cab button').click();
      assert(!(await p.locator('#jog-deep').isVisible()));
      await p.locator('#arena-rta-tab-overview').click();
      await p.locator('.arena-favorite').first().click();
      assert(await p.locator('#jog-deep').isVisible());
    });

    /* ---------------- 9. seletor de herói do otimizador ---------------- */
    await test('seletor de herói do otimizador: imagens adiadas, clique sem remontar e digitação com espera', async p => {
      await p.goto(base + '/#otimizador', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0 && typeof window.inicializarModuloFerramentas === 'function');
      await p.locator('#filtro-spd-min').waitFor();
      await p.waitForFunction(() => document.querySelector('#painel-otimizador').getAttribute('aria-busy') === 'false');
      const campo = p.locator('#otim-heroi-busca');
      await campo.focus();
      await p.waitForFunction(() => document.querySelectorAll('#otim-heroi-dropdown .otim-dropdown-item').length > 300);
      assert.equal(await p.evaluate(() => [...document.querySelectorAll('#otim-heroi-dropdown img')].every(i => i.loading === 'lazy')), true);
      // o clique no campo já aberto não refaz as linhas
      await p.evaluate(() => { document.querySelector('#otim-heroi-dropdown .otim-dropdown-item').__marca = 1; });
      await campo.click();
      assert.equal(await p.evaluate(() => document.querySelector('#otim-heroi-dropdown .otim-dropdown-item')?.__marca), 1);
      // três teclas seguidas: uma montagem só, depois da pausa
      const naHora = await p.evaluate(() => {
        window.__montagens = 0;
        new MutationObserver(rs => {
          for (const r of rs) for (const n of r.addedNodes) if (n.classList?.contains('otim-drop-header')) window.__montagens++;
        }).observe(document.getElementById('otim-heroi-dropdown'), {childList:true});
        const c = document.getElementById('otim-heroi-busca');
        for (const v of ['a', 'ar', 'arb']) { c.value = v; c.dispatchEvent(new Event('input', {bubbles:true})); }
        return document.querySelector('#otim-heroi-dropdown .otim-dropdown-item')?.__marca === 1;
      });
      assert(naHora, 'a lista não é refeita a cada tecla');
      await p.waitForFunction(() => window.__montagens === 1);
      await p.waitForTimeout(250);
      assert.equal(await p.evaluate(() => window.__montagens), 1);
      const achados = await p.locator('#otim-heroi-dropdown .otim-dropdown-item').count();
      assert(achados > 0 && achados < 300);
      // seta para baixo logo depois de digitar anda na lista do texto atual
      await campo.fill('ran');
      await campo.press('ArrowDown');
      assert.equal(await p.evaluate(() => document.querySelectorAll('#otim-heroi-dropdown .otim-dropdown-item.selecionado').length >= 1
        && document.querySelectorAll('#otim-heroi-dropdown .otim-dropdown-item').length < 300), true);
      // Enter logo depois de digitar escolhe o herói e a lista agendada não reabre
      await campo.fill('Ran');
      await campo.press('Enter');
      await p.waitForTimeout(300);
      assert.equal(await p.evaluate(() => document.getElementById('otim-heroi-dropdown').classList.contains('oculto')), true);
      assert.equal(await campo.inputValue(), await p.evaluate(() => window.nomeHeroi('Ran')));
    });

    /* ---------------- 11. CSS ---------------- */
    await test('cartão favorito mantém o véu do cartão comum e a estrela vai no ::before', async p => {
      await p.goto(base + '/personagens', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0 && document.querySelectorAll('#lista .item').length > 300);
      await p.evaluate(() => { try { localStorage.removeItem('e7_favoritos'); } catch {} });
      const veu = seletor => p.evaluate(s => {
        const c = getComputedStyle(document.querySelector(s), '::after');
        return {content:c.content, top:c.top, right:c.right, bottom:c.bottom, left:c.left, opacity:c.opacity,
                zIndex:c.zIndex, fundo:c.backgroundImage, fonte:c.fontSize};
      }, seletor);
      await p.locator('#lista .item .btn-fav').nth(3).click();
      await p.waitForFunction(() => document.querySelectorAll('#lista .item.favoritado').length === 1);
      const favorito = await veu('#lista .item.favoritado');
      const comum = await veu('#lista .item:not(.favoritado)');
      assert.deepEqual(favorito, comum, 'o véu do favorito é o mesmo dos outros cartões');
      assert.equal(favorito.opacity, '1');
      assert.equal(favorito.top, '0px'); assert.equal(favorito.right, '0px');
      const estrela = await p.evaluate(() => {
        const c = getComputedStyle(document.querySelector('#lista .item.favoritado'), '::before');
        return {content:c.content, zIndex:c.zIndex, position:c.position};
      });
      assert(estrela.content.includes('⭐'));
      assert.equal(estrela.position, 'absolute');
      assert(Number(estrela.zIndex) > Number(favorito.zIndex), 'a estrela fica acima do véu');
      assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('#lista .item:not(.favoritado)'), '::before').content), 'none');
      await p.evaluate(() => { try { localStorage.removeItem('e7_favoritos'); } catch {} });
    });

    await test('celular: ícone redondo da partida, altura reservada do cartão e gaveta em dvh', async p => {
      await p.goto(base + '/personagens', {waitUntil:'domcontentloaded'});
      await p.waitForFunction(() => window.herois?.length > 0 && document.querySelectorAll('#lista .item').length > 300);
      // (b) o ícone de 34 px do detalhe da partida não herda os 40 px de altura mínima
      const icone = await p.evaluate(() => {
        const caixa = document.createElement('div');
        caixa.className = 'det-heroi';
        caixa.innerHTML = '<div class="itens"><img class="item" width="34" height="34" alt=""></div>';
        document.querySelector('main').appendChild(caixa);
        const img = caixa.querySelector('img');
        const r = img.getBoundingClientRect();
        const saida = {minimo:getComputedStyle(img).minHeight, largura:r.width, altura:r.height,
                       generico:getComputedStyle(document.querySelector('#lista .item')).minHeight};
        caixa.remove();
        return saida;
      });
      assert.equal(icone.minimo, '0px');
      assert.equal(icone.altura, icone.largura, 'o ícone continua redondo');
      // (c) o espaço reservado do cartão fora da tela bate com o cartão de 80 px
      const cartao = await p.evaluate(() => {
        const c = document.querySelector('#lista .item');
        const s = getComputedStyle(c);
        return {altura:c.getBoundingClientRect().height,
                conteudo:c.getBoundingClientRect().height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom)
                  - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth),
                reservado:s.getPropertyValue('contain-intrinsic-height') || s.getPropertyValue('contain-intrinsic-size')};
      });
      assert.equal(cartao.altura, 80);
      assert.equal(cartao.conteudo, 54);
      assert.match(cartao.reservado, /54px/);
      // todos os cartões têm a mesma altura, à vista ou não: a página não muda de tamanho ao rolar
      const alturas = await p.evaluate(() => [...new Set([...document.querySelectorAll('#lista .item')].map(c => c.getBoundingClientRect().height))]);
      assert.deepEqual(alturas, [80]);
      // (d) a gaveta usa a altura dinâmica da tela
      const gaveta = await p.evaluate(() => {
        const achar = regras => {
          let ultimo = null;
          for (const r of regras) {
            if (r.cssRules && r.cssRules.length && r.selectorText === undefined) ultimo = achar(r.cssRules) || ultimo;
            else if (r.selectorText === '#nav-gaveta' && r.style.maxHeight) ultimo = r.style.maxHeight;
          }
          return ultimo;
        };
        let valor = null;
        for (const folha of document.styleSheets) {
          try { valor = achar(folha.cssRules) || valor; } catch { }
        }
        return valor;
      });
      assert.match(gaveta || '', /100dvh/);
      await p.locator('#menu').click();
      const medida = await p.evaluate(() => ({max:parseFloat(getComputedStyle(document.getElementById('nav-gaveta')).maxHeight),
        tela:innerHeight, topo:document.getElementById('navtopo').getBoundingClientRect().height}));
      assert(medida.max > 0 && medida.max <= medida.tela, 'a gaveta cabe na tela');
    }, {width:390, height:780});

    console.log(`${passed} regressões da revisão passaram.`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
