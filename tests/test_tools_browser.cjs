// Regressões da aba de GvG (static/tools.js): modal de heróis e mensagens de
// erro. O otimizador tem o próprio teste, test_otimizador_browser.cjs.
// Usa Playwright contra o servidor isolado de testes (SITE_TEST_URL).
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json=(r,d,status=200)=>r.fulfill({status,contentType:'application/json',body:JSON.stringify(d)});
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||'msedge'});
 let passed=0;
 async function test(name,run,{idioma}={}){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});const p=await context.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000);
  await p.route('**/api/status',r=>json(r,{online:false}));await p.route('**/api/live',r=>json(r,{online:null}));
  if(idioma) await p.addInitScript(l=>{try{localStorage.setItem('idioma',l);}catch{}},idioma);
  try {await run(p);assert.deepEqual(errors,[]);passed++;console.log('OK',name);}finally{await context.close();}
 }
 async function abrir(p,hash){
  await p.goto(base+'/'+hash,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.herois?.length>0&&typeof window.inicializarModuloFerramentas==='function');
  await p.waitForFunction(hash=>document.querySelector('#painel-'+hash.slice(1)).getAttribute('aria-busy')==='false',hash);
 }
 try{
  // 1 ---------------------------------------------------------------------
  async function abrirSeletorGvG(p,i=0){
    await p.waitForFunction(()=>document.querySelector('#painel-gvg').getAttribute('aria-busy')==='false');
    await p.locator(`#gvg-slot-${i}`).focus();await p.keyboard.press('Enter');
    await p.locator('#gvg-modal-seletor:not(.oculto)').waitFor();
    await p.waitForFunction(()=>document.querySelectorAll('#gvg-seletor-grade .gvg-picker-item').length>0);
  }
  const usarTorre=(p,trio)=>p.evaluate(t=>gvgEscolherTorre(t),trio);
  const modalAberto=p=>p.evaluate(()=>!document.querySelector('#gvg-modal-seletor').classList.contains('oculto'));
  const focoNoSlot=(p,i)=>p.evaluate(i=>document.activeElement?.id==='gvg-slot-'+i,i);
  await test('modal de heróis do GvG é um diálogo: ARIA, foco, Esc, fundo e Tab preso',async p=>{
    await abrir(p,'#gvg');await p.locator('#gvg-slot-0').waitFor();
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true}));
    await usarTorre(p,['Ran','Senya','Choux']);
    await abrirSeletorGvG(p,1);
    const caixa=p.locator('#gvg-modal-seletor .modal-caixa');
    assert.equal(await caixa.getAttribute('role'),'dialog');
    assert.equal(await caixa.getAttribute('aria-modal'),'true');
    assert.equal(await caixa.getAttribute('aria-label'),'Torre inimiga: herói 2 de 3');
    assert.equal(await p.locator('#gvg-seletor-fechar').getAttribute('aria-label'),'Fechar');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'gvg-seletor-busca');
    // Tab não sai do modal, nem para frente nem para trás
    for(let i=0;i<70;i++){await p.keyboard.press('Tab');
      assert(await p.evaluate(()=>!!document.activeElement.closest('#gvg-modal-seletor')),'Tab escapou do modal na volta '+i);}
    await p.locator('#gvg-seletor-fechar').focus();await p.keyboard.press('Shift+Tab');
    assert(await p.evaluate(()=>!!document.activeElement.closest('#gvg-modal-seletor')&&document.activeElement.id!=='gvg-seletor-fechar'));
    // Esc fecha e o foco volta ao slot que abriu
    await p.keyboard.press('Escape');
    assert.equal(await modalAberto(p),false);
    assert(await focoNoSlot(p,1));
    // clique no fundo fecha; clique dentro não
    await abrirSeletorGvG(p,2);
    await caixa.click({position:{x:20,y:20}});
    assert.equal(await modalAberto(p),true);
    await p.mouse.click(4,4);
    assert.equal(await modalAberto(p),false);
    assert(await focoNoSlot(p,2));
    // escolher um herói também devolve o foco
    await abrirSeletorGvG(p,0);await p.locator('#gvg-seletor-grade .gvg-picker-item').first().click();
    assert.equal(await modalAberto(p),false);
    assert(await focoNoSlot(p,0));
  });
  await test('modal do GvG fecha quando a aba muda e não engole cliques nas outras',async p=>{
    await abrir(p,'#gvg');await p.locator('#gvg-slot-0').waitFor();
    await abrirSeletorGvG(p,0);
    await p.evaluate(()=>{location.hash='#tiermaker';});
    await p.waitForFunction(()=>document.querySelector('#gvg-modal-seletor').classList.contains('oculto'));
    // troca de aba sem hashchange (o public.js usa replaceState)
    await p.evaluate(()=>{location.hash='#gvg';});
    await p.waitForFunction(()=>!document.querySelector('#painel-gvg').classList.contains('oculto'));
    await abrirSeletorGvG(p,0);
    await p.evaluate(()=>trocarGuia('personagens'));
    await p.waitForFunction(()=>document.querySelector('#gvg-modal-seletor').classList.contains('oculto'));
    const topo=await p.evaluate(()=>{const e=document.elementFromPoint(innerWidth/2,innerHeight/2);return !!e&&!e.closest('#gvg-modal-seletor');});
    assert(topo);
  });
  // 2 ---------------------------------------------------------------------
  async function montarTorre(p){
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true,defesa:{counters:[{heroes:['Ran','Achates','Rhan'],winrate:60,wins:3,losses:2,skill_order:[]}]}}));
    await abrir(p,'#gvg');await p.locator('#gvg-slot-0').waitFor();
    await usarTorre(p,['Ran','Senya','Choux']);
    await p.locator('.gvg-ataque > summary').first().click();
    // "Usei este time" só preenche o quadro: quem marca o resultado é a pessoa
    let enviou=false;p.on('request',r=>{if(r.url().includes('/api/gvg/submit'))enviou=true;});
    await p.locator('.gvg-usei').first().click();
    assert.deepEqual(await p.evaluate(()=>feEstado.gvgAtaque),['Ran','Achates','Rhan']);
    assert.equal(await p.evaluate(()=>document.activeElement.id),'gvg-venci');
    assert.equal(enviou,false);
    await p.locator('#gvg-venci').first().waitFor();
  }
  await test('relato de GvG recusado (429/400) mostra mensagem em vez de ficar mudo',async p=>{
    await montarTorre(p);
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false,erro:'limite'},429));
    await p.locator('#gvg-venci').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Relatos demais'));
    await p.unroute('**/api/gvg/submit');
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false,erro:'defesa invalida'},400));
    await p.locator('#gvg-perdi').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('não foi aceito'));
  });
  await test('relato de GvG em inglês: recusa e sucesso saem em inglês',async p=>{
    await montarTorre(p);
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false},429));
    await p.locator('#gvg-venci').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Too many reports'));
    await p.unroute('**/api/gvg/submit');
    await p.route('**/api/gvg/submit',r=>json(r,{ok:true,winrate:61}));
    await p.locator('#gvg-venci').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Battle recorded'));
  },{idioma:'en'});
  // 3 ---------------------------------------------------------------------
  const relatada={def_id:'d',heroes:['Ran','Senya','Choux'],total_battles:3,counters:[{heroes:['Ran','Achates','Rhan'],wins:2,losses:1,skill_order:[]}]};
  const escolher=async(p,nome)=>{await p.locator('#gvg-seletor-busca').fill(nome);await p.locator(`#gvg-seletor-grade img[alt="${nome}"]`).click();};
  await test('registrar a própria batalha: três toques, contagem na hora e time lembrado',async p=>{
    const enviados=[];
    await p.route('**/api/gvg/defesas**',r=>json(r,{ok:true,defesas:[relatada]}));
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true,encontrado:true,defesa:relatada}));
    await p.route('**/api/gvg/submit',r=>{enviados.push(r.request().postDataJSON());return json(r,{ok:true,winrate:100,total:1});});
    await abrir(p,'#gvg');
    // começa vazia; a relatada aparece como parecida e entra num toque
    assert.deepEqual(await p.evaluate(()=>feEstado.gvgDefesa),['','','']);
    assert.equal(await p.locator('#gvg-torre-nova').isVisible(),false);
    assert.equal(await p.locator('#gvg-parecidas button').count(),0);
    await p.evaluate(()=>{feEstado.gvgDefesa=['Senya','',''];atualizarSlotsGvGVisual();});
    await p.locator('#gvg-parecidas button').click();
    assert.equal(await p.locator('#gvg-parecidas button').count(),0);
    await p.waitForFunction(()=>document.querySelector('#gvg-placar').textContent.includes('3 batalhas relatadas'));
    // sem time escolhido, o Venci leva para a escolha em vez de enviar
    await p.locator('#gvg-venci').click();
    assert.equal(await modalAberto(p),true);
    assert.match(await p.locator('#gvg-modal-seletor h4').textContent(),/Seu time: herói 1 de 3/);
    const nomes=await p.evaluate(()=>['Luna','Ken','Vivian'].map(ferNomeHeroi));
    await escolher(p,nomes[0]);
    assert.match(await p.locator('#gvg-modal-seletor h4').textContent(),/herói 2 de 3/);
    // quem já está no time sai da grade
    await p.locator('#gvg-seletor-busca').fill(nomes[0]);
    assert.equal(await p.locator(`#gvg-seletor-grade img[alt="${nomes[0]}"]`).count(),0);
    await escolher(p,nomes[1]);await escolher(p,nomes[2]);
    assert.equal(await modalAberto(p),false);
    assert.equal(enviados.length,0);
    await p.locator('#gvg-venci').dblclick();
    await p.waitForFunction(()=>document.querySelector('#gvg-registro-aviso').textContent.includes('Batalha registrada'));
    assert.deepEqual(enviados.map(e=>[e.defesa,e.ataque,e.vitoria]),[[['Ran','Senya','Choux'],['Luna','Ken','Vivian'],true]]);
    // a conta sobe na tela sem esperar a borda, que ainda devolve a antiga
    assert.match(await p.locator('#gvg-placar').textContent(),/4 batalhas relatadas/);
    assert.match(await p.locator('.gvg-torre-relatada').first().textContent(),/3 V\s+1 D/);
    assert.equal(await p.locator('.gvg-ataque.relato').count(),2);
    await p.evaluate(()=>carregarDefesasGvG());
    assert.match(await p.locator('#gvg-placar').textContent(),/4 batalhas relatadas/);
    // o time volta com um toque, e "outra torre" já abre a escolha
    await p.keyboard.press('Escape');
    await p.locator('.gvg-time-usado').click();
    assert.deepEqual(await p.evaluate(()=>feEstado.gvgAtaque),['Luna','Ken','Vivian']);
    await p.locator('#gvg-torre-nova').click();
    assert.match(await p.locator('#gvg-modal-seletor h4').textContent(),/Torre inimiga: herói 1 de 3/);
    assert.deepEqual(await p.evaluate(()=>feEstado.gvgDefesa),['','','']);
  });
  await test('relato recusado não apaga o time nem soma na tela',async p=>{
    await p.route('**/api/gvg/defesas**',r=>json(r,{ok:true,defesas:[relatada]}));
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true,defesa:relatada}));
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false},429));
    await abrir(p,'#gvg');await usarTorre(p,relatada.heroes);
    await p.evaluate(()=>{feEstado.gvgAtaque=['Luna','Ken','Vivian'];atualizarSlotsGvGVisual();});
    await p.locator('#gvg-perdi').click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Relatos demais'));
    assert.deepEqual(await p.evaluate(()=>feEstado.gvgAtaque),['Luna','Ken','Vivian']);
    assert.match(await p.locator('#gvg-placar').textContent(),/3 batalhas relatadas/);
    assert.equal(await p.locator('#gvg-registro-aviso').textContent(),'');
  });
  await test('sem nenhum relato a aba começa vazia; busca e filtro funcionam',async p=>{
    let defesas=[];
    await p.route('**/api/gvg/defesas**',r=>json(r,{ok:true,defesas}));
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true,defesa:relatada,rta:{partidas:10,gerado_em:1,trios:[{herois:['Luna','Ken','Vivian'],counter:6.2,sinergia:1,encontros:5,abertura:[]}]}}));
    await abrir(p,'#gvg');
    await p.waitForFunction(()=>document.querySelector('#gvg-lista-counters').textContent.includes('Escolha os 3 heróis'));
    assert.match(await p.locator('#gvg-defesas-populares').textContent(),/pode ser a primeira/);
    defesas=[relatada,{heroes:['Luna','Ken','Vivian'],total_battles:1,counters:[{heroes:['Ran','Achates','Rhan'],wins:0,losses:1}]}];
    await p.evaluate(()=>carregarDefesasGvG());
    assert.equal(await p.locator('.gvg-torre-relatada').count(),2);
    // com os três escolhidos, parecida é a que tem dois iguais
    await usarTorre(p,['Ran','Senya','Ken']);
    assert.equal(await p.locator('#gvg-parecidas button').count(),1);
    await p.locator('#gvg-torres-busca').fill('luna ken');
    assert.equal(await p.locator('.gvg-torre-relatada').count(),1);
    await p.locator('.gvg-ataque.palpite').waitFor();
    assert.match(await p.locator('.gvg-ataque.palpite .gvg-nota').textContent(),/\+6,2/);
    await p.locator('#gvg-filtro button').nth(1).click();
    assert.equal(await p.locator('.gvg-ataque.palpite').count(),0);
    await p.locator('#gvg-filtro button').nth(2).click();
    assert.equal(await p.locator('.gvg-ataque.relato').count(),0);
  });
  await test('celular: nada passa da largura da tela, em português e em inglês',async p=>{
    await p.setViewportSize({width:360,height:760});
    await p.route('**/api/gvg/defesas**',r=>json(r,{ok:true,defesas:Array(12).fill(relatada)}));
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true,defesa:relatada}));
    await abrir(p,'#gvg');await usarTorre(p,['Ran','Senya','Ken']);await p.locator('.gvg-ataque').first().waitFor();
    for(const l of ['pt','en']){
      await p.evaluate(l=>trocarIdioma(l),l);await p.waitForTimeout(300);
      assert.deepEqual(await p.evaluate(()=>[...document.querySelectorAll('#painel-gvg *')].filter(e=>!e.closest('.gvg-defesas-populares')&&e.getBoundingClientRect().right>innerWidth+1).map(e=>e.className)),[]);
    }
    assert.match(await p.locator('#gvg-registro h3').textContent(),/Which team/);
  });
  console.log(`${passed} testes de interface das ferramentas passaram.`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
