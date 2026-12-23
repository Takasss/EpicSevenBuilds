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
  const modalAberto=p=>p.evaluate(()=>!document.querySelector('#gvg-modal-seletor').classList.contains('oculto'));
  const focoNoSlot=(p,i)=>p.evaluate(i=>document.activeElement?.id==='gvg-slot-'+i,i);
  await test('modal de heróis do GvG é um diálogo: ARIA, foco, Esc, fundo e Tab preso',async p=>{
    await abrir(p,'#gvg');await p.locator('#gvg-slot-0').waitFor();
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true}));
    await abrirSeletorGvG(p,1);
    const caixa=p.locator('#gvg-modal-seletor .modal-caixa');
    assert.equal(await caixa.getAttribute('role'),'dialog');
    assert.equal(await caixa.getAttribute('aria-modal'),'true');
    assert.equal(await caixa.getAttribute('aria-label'),'Escolha o Herói da Torre');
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
    for(let i=0;i<3;i++){await abrirSeletorGvG(p,i);await p.locator('#gvg-seletor-grade .gvg-picker-item').nth(i).click();}
    await p.locator('.btn-vitoria').first().waitFor();
  }
  await test('relato de GvG recusado (429/400) mostra mensagem em vez de ficar mudo',async p=>{
    await montarTorre(p);
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false,erro:'limite'},429));
    await p.locator('.btn-vitoria').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Relatos demais'));
    await p.unroute('**/api/gvg/submit');
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false,erro:'defesa invalida'},400));
    await p.locator('.btn-derrota').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('não foi aceito'));
  });
  await test('relato de GvG em inglês: recusa e sucesso saem em inglês',async p=>{
    await montarTorre(p);
    await p.route('**/api/gvg/submit',r=>json(r,{ok:false},429));
    await p.locator('.btn-vitoria').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Too many reports'));
    await p.unroute('**/api/gvg/submit');
    await p.route('**/api/gvg/submit',r=>json(r,{ok:true,winrate:61}));
    await p.locator('.btn-vitoria').first().click();
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.includes('Battle recorded'));
  },{idioma:'en'});
  console.log(`${passed} testes de interface das ferramentas passaram.`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
