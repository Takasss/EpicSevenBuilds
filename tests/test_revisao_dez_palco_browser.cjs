// Revisão de dezembro de 2026: ficha aberta numa aba em segundo plano não
// perde a animação. Usa Playwright contra o servidor isolado de testes
// (SITE_TEST_URL) e um rig de verdade do disco; sem rigs, o teste é pulado.
//
// O palco só desenha com a aba à vista (é de propósito, para não gastar o
// computador de quem deixou a aba aberta). O que este teste trava é o prazo
// de 20 s de "não carregou": ele não pode correr com a aba escondida, porque
// escondida o rig nem tem como terminar de carregar.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});

(async () => {
  const manifesto = await fetch(base+'/static/animations.json').then(r=>r.ok?r.json():null).catch(()=>null);
  if (!manifesto || !(manifesto.por_heroi||{}).c1144) {
    console.log('PULADO: sem o rig da Abigail em cache/assets/spine.');
    return;
  }
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  try {
    const context = await browser.newContext({viewport:{width:1280,height:900}});
    const p = await context.newPage();
    p.setDefaultTimeout(15000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/api/status',r=>json(r,{online:false}));
    await p.route('**/api/presenca',r=>json(r,{online:false}));
    await p.route('**/api/live',r=>json(r,{online:null}));
    await p.route(/\/api\/notas\?/,r=>json(r,{itens:[],notas:[],tem_mais:false}));
    // a página acredita estar em segundo plano desde antes de abrir a ficha
    await p.addInitScript(()=>{
      window.__oculta=true;
      Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.__oculta});
      Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__oculta?'hidden':'visible'});
    });
    await p.goto(base+'/personagem/Abigail',{waitUntil:'domcontentloaded'});
    await p.waitForSelector('.builds-palco[data-estado="carregando"]');
    // passa do prazo de 20 s com a aba "escondida"
    await p.waitForTimeout(22000);
    const escondida = await p.evaluate(()=>{
      const palco=document.querySelector('.builds-palco');
      return {estado:palco?.dataset.estado, canvas:!!palco?.querySelector('canvas')};
    });
    assert.deepEqual(escondida,{estado:'carregando',canvas:true},
      'o palco foi trocado pela arte parada com a aba em segundo plano');
    // de volta ao primeiro plano: termina de carregar e mostra a animação
    await p.evaluate(()=>{ window.__oculta=false; document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForSelector('.builds-palco[data-estado="pronto"]');
    assert.equal(await p.locator('.builds-palco canvas').count(),1);
    assert.deepEqual(errors,[],'erros de JavaScript');
    console.log('OK ficha aberta em segundo plano mantém a animação');
    await context.close();
    console.log('1 regressão do palco passou.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
