const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SITE_TEST_URL||'http://127.0.0.1:18711';
(async()=>{
 const browser=await chromium.launch({channel:process.env.TEST_BROWSER||'msedge',headless:true});
 try{
  async function check(name,run){
   const context=await browser.newContext({viewport:{width:1440,height:950}});
   const page=await context.newPage(),errors=[],requests=[];
   page.setDefaultTimeout(15000);
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>requests.push(new URL(r.url()).pathname));
   await page.route('**/api/status',r=>r.fulfill({json:{online:true}}));
   await page.route('**/api/live',r=>r.fulfill({json:{online:null}}));
   await page.route('**/api/gvg/defesas*',r=>r.fulfill({json:{ok:true,defesas:[]}}));
   try{await run(page,requests);assert.deepEqual(errors,[]);console.log('OK',name);}
   finally{await context.close();}
  }
  await check('home does not fetch tools/options; first use initializes once',async(p,requests)=>{
   await p.goto(base+'/#inicio',{waitUntil:'domcontentloaded'});
   await p.locator('#home-hero-grid .hero-tile').first().waitFor();
   await p.waitForFunction(()=>document.querySelector('.hero-art img').complete);
   assert(!requests.some(url=>/tools\.js|optimizer-config\.js|otimizador\/opcoes/.test(url)));
   assert((await p.locator('.hero-art img').evaluate(i=>i.currentSrc)).endsWith('_1x.webp'));
   await p.evaluate(()=>trocarGuia('otimizador'));
   await p.locator('#filtro-spd-min').waitFor();
   await p.evaluate(()=>trocarGuia('inicio'));
   await p.evaluate(()=>trocarGuia('otimizador'));
   await p.locator('#filtro-spd-min').waitFor();
   assert.equal(requests.filter(url=>url==='/static/tools.js').length,1);
   assert.equal(requests.filter(url=>url==='/static/optimizer-config.js').length,1);
   assert.equal(requests.filter(url=>url==='/api/otimizador/opcoes').length,1);
  });
  await check('failed script can retry without redeclaring its dependency',async(p,requests)=>{
   let attempts=0;
   await p.route('**/static/tools.js?*',r=>++attempts===1?r.abort():r.continue());
   await p.goto(base+'/#otimizador',{waitUntil:'domcontentloaded'});
   await p.locator('.ferramenta-carregamento-erro button').click();
   await p.locator('#filtro-spd-min').waitFor();
   assert.equal(attempts,2);
   assert.equal(requests.filter(url=>url==='/static/optimizer-config.js').length,1);
  });
  await check('leaving during load does not fetch hidden optimizer options',async(p,requests)=>{
   let release,entered;
   const gate=new Promise(resolve=>{release=resolve;});
   const started=new Promise(resolve=>{entered=resolve;});
   await p.route('**/static/tools.js?*',async r=>{entered();await gate;await r.continue();});
   await p.goto(base+'/#inicio',{waitUntil:'domcontentloaded'});
   await p.locator('#home-hero-grid .hero-tile').first().waitFor();
   await p.evaluate(()=>trocarGuia('otimizador'));
   await started;
   assert(await p.locator('#painel-otimizador').evaluate(e=>e.inert));
   assert(await p.locator('#ferramentas-carregando').isVisible());
   await p.evaluate(()=>trocarGuia('inicio'));
   assert(!await p.locator('#ferramentas-carregando').isVisible());
   release();
   await p.waitForFunction(()=>typeof window.inicializarModuloFerramentas==='function');
   assert(!requests.includes('/api/otimizador/opcoes'));
   await p.evaluate(()=>{trocarIdioma('en');trocarGuia('otimizador');});
   await p.locator('#filtro-spd-min').waitFor();
   assert.equal(requests.filter(url=>url==='/static/tools.js').length,1);
  });
  await check('timeline direct link initializes without loading optimizer options',async(p,requests)=>{
   await p.route('**/api/codex/timeline',r=>r.fulfill({json:{itens:[]}}));
   await p.goto(base+'/#timeline',{waitUntil:'domcontentloaded'});
   await p.waitForFunction(()=>document.querySelector('#tl-carregando').classList.contains('oculto'));
   assert.equal(requests.filter(url=>url==='/static/tools.js').length,1);
   assert.equal(requests.filter(url=>url==='/api/codex/timeline').length,1);
   assert(!requests.includes('/api/otimizador/opcoes'));
  });
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
