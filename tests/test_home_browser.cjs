// Run from the repository root. Optional HOME_CANDIDATE=1 validates the staged
// home files before installation; all writes are intercepted in the browser.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const base=process.env.SITE_TEST_URL||'http://127.0.0.1:18711';
const candidate=process.env.HOME_CANDIDATE==='1';
const dir=path.resolve('scratch/home-release');
const json=(r,data,status=200)=>r.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
(async()=>{
 const browser=await chromium.launch({channel:process.env.TEST_BROWSER||'msedge',headless:true});
 let passed=0;
 async function test(name,run){
  const context=await browser.newContext({viewport:{width:1440,height:900}});
  const page=await context.newPage();page.setDefaultTimeout(15000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(!['GET','HEAD'].includes(req.method()))return route.fulfill({status:204});
   if(candidate&&url.origin===new URL(base).origin){
    const name=url.pathname==='/'?'public_page.html':url.pathname.match(/^\/static\/(home\.(?:css|js)|public\.js)$/)?.[1];
    if(name)return route.fulfill({path:path.join(dir,name),contentType:name.endsWith('.html')?'text/html':name.endsWith('.css')?'text/css':'text/javascript'});
   }
   return route.fallback();
  });
  await page.route('**/api/live',r=>json(r,{online:null}));
  await page.route('**/api/status',r=>json(r,{online:false}));
  await page.route(/\/api\/notas\?/,r=>json(r,{itens:[],tem_mais:false}));
  try{await run(page);assert.deepEqual(errors,[]);console.log('OK',name);passed++;}finally{await context.close();}
 }
 async function open(p){await p.goto(base+'/#inicio');await p.locator('#home-hero-grid .hero-tile').first().waitFor();await p.evaluate(()=>document.fonts.ready);}
 try{
  await test('campeonato e CTA aparecem sem rolagem em desktop e celular, PT/EN',async p=>{
   await open(p);
   for(const lang of ['pt','en']){
    await p.evaluate(l=>trocarIdioma(l),lang);
    for(const [width,height] of [[1920,1080],[1440,900],[1366,768],[1024,600],[850,700],[768,650],[390,844],[320,568]]){
     await p.setViewportSize({width,height});
     await p.evaluate(()=>document.querySelector('main').scrollTo(0,0));
     const layout=await p.evaluate(()=>{
      const cup=document.querySelector('#home-cup'),button=cup.querySelector('.event-cta');
      const top=document.querySelector('#navtopo').getBoundingClientRect().bottom;
      return {cup:cup.getBoundingClientRect().toJSON(),button:button.getBoundingClientRect().toJSON(),top,
        overflow:document.querySelector('main').scrollWidth>innerWidth,scroll:document.querySelector('main').scrollTop,
        badImages:[...document.querySelectorAll('#boas-vindas img')].filter(i=>i.complete&&i.currentSrc&&!i.naturalWidth).map(i=>i.currentSrc)};
     });
     assert(layout.cup.top>=layout.top,`cup under header at ${width}`);
     assert(layout.cup.bottom<=height,`cup below fold at ${width}x${height}`);
     assert(layout.button.bottom<=height,`CTA below fold at ${width}`);
     assert.equal(layout.overflow,false,`horizontal overflow ${width}, ${lang}`);
     assert.equal(layout.scroll,0);assert.deepEqual(layout.badImages,[]);
    }
   }
  });
  await test('busca aceita apelidos, teclado, ausência de resultados e abre o herói na mesma aba',async p=>{
   await p.route('**/api/heroi/Ran',r=>json(r,{automatico:{avg_atk:1000},edicao:null,efetivo:null,card:{},ficha:null}));
   await open(p);await p.keyboard.press('Control+k');
   assert(await p.locator('#home-hero-search').evaluate(e=>e===document.activeElement));
   await p.locator('#home-hero-search').fill('rhan');
   await p.locator('.search-result').first().waitFor();
   assert.match(await p.locator('.search-result').first().textContent(),/Ran/);
   await p.keyboard.press('ArrowDown');
   assert(await p.locator('.search-result').first().evaluate(e=>e===document.activeElement));
   await p.keyboard.press('Escape');assert(await p.locator('#home-search-results').isHidden());
   await p.locator('#home-hero-search').fill('xyzz-inexistente');
   assert(await p.locator('.search-empty').isVisible());
   await p.locator('#home-hero-search').fill('rhan');await p.keyboard.press('Enter');
   await p.waitForURL('**/personagem/Ran');assert(await p.locator('#boas-vindas').isHidden());
   await p.goBack();assert(await p.locator('#boas-vindas').isVisible());
  });
  await test('links internos usam navegação do painel e retorno ao início mostra o campeonato',async p=>{
   await open(p);
   await p.locator('.samuh-card').click();await p.waitForURL('**/samuh');
   await p.locator('#samuh-grade .samuh-heroi').first().waitFor();
   await p.locator('#ir-inicio').click();assert(await p.locator('#home-cup').isVisible());
   await p.evaluate(()=>document.querySelector('main').scrollTo(0,10000));
   await p.locator('#ir-inicio').click();
   assert.equal(await p.evaluate(()=>document.querySelector('main').scrollTop),0);
   const bad=await p.locator('#boas-vindas a').evaluateAll(as=>as.filter(a=>!a.getAttribute('href')||/127\.0\.0\.1|localhost|18712/.test(a.getAttribute('href'))).map(a=>a.outerHTML));
   assert.deepEqual(bad,[]);assert.equal(await p.locator('.preview-bar').count(),0);
   assert.equal(await p.locator('#home-cup').getAttribute('href'),'https://bba.samuhgamer.com.br/');
  });
  await test('catálogo indisponível oferece nova tentativa sem impedir o início',async p=>{
   let count=0;
   await p.route('**/api/herois',r=>++count===1?json(r,{erro:'offline'},503):r.continue());
   await p.goto(base+'/#inicio');
   await p.locator('#home-hero-grid button').click();
   await p.locator('#home-hero-grid .hero-tile').first().waitFor();
   assert.equal(count,2);assert(await p.locator('#home-cup').isVisible());
  });
  await test('live mantém estados desconhecido, online e offline sem informações falsas',async p=>{
   await open(p);assert(await p.locator('#bv-live').isHidden());
   await p.evaluate(()=>desenharLive({online:true,canal:'Samuh',titulo:'Drafts da comunidade',jogo:'Epic Seven',espectadores:42,segundos:180}));
   assert(await p.locator('#bv-live').isVisible());assert.match(await p.locator('#bv-live-espec').textContent(),/42/);
   await p.evaluate(()=>desenharLive({online:false,canal:'Samuh'}));
   assert.equal(await p.locator('#bv-live-estado').textContent(),'offline');
   assert.equal(await p.locator('#bv-live-espec').textContent(),'');
  });
  await test('idioma mantém título, busca, campeonato e cartões traduzidos',async p=>{
   await open(p);await p.evaluate(()=>trocarIdioma('en'));
   assert.match(await p.locator('#home-hero-title').textContent(),/Every great victory/);
   assert.match(await p.locator('#home-cup .event-cta').textContent(),/Explore the tournament/);
   assert.match(await p.locator('.tile-type').first().textContent(),/Explore the build/);
   await p.locator('#home-hero-search').fill('yufine');assert.match(await p.locator('.search-result').first().textContent(),/View build/);
   await p.evaluate(()=>trocarIdioma('pt'));
   assert.match(await p.locator('#home-hero-title').textContent(),/Toda grande vitória/);
   assert.match(await p.locator('#home-cup .event-cta').textContent(),/Conhecer o campeonato/);
  });
  await test('capturas para revisão visual',async p=>{
   await open(p);
   await p.evaluate(async()=>{await Promise.all([...document.querySelectorAll('#boas-vindas img')].map(i=>i.decode().catch(()=>{})));});
   fs.mkdirSync(dir,{recursive:true});
   await p.screenshot({path:path.join(dir,'desktop.png')});
   await p.setViewportSize({width:390,height:844});
   await p.screenshot({path:path.join(dir,'mobile.png')});
  });
  console.log(`${passed} testes da nova página inicial passaram.`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
