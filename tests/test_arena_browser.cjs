// UI regressions for the RTA/meta workspaces. Requests are read-only or intercepted.
// NODE_PATH must contain Playwright. SITE_TEST_URL defaults to the isolated test
// server (py -3 tests/test_site.py --serve, port 18711), never the real panel.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (r,d) => r.fulfill({contentType:'application/json',body:JSON.stringify(d)});
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER || 'msedge'});
 let passed=0;
 async function test(name, run, width=1440) {
   const context=await browser.newContext({viewport:{width,height:1000}});
   const p=await context.newPage(); const errors=[];
   p.on('pageerror',e=>errors.push(e.message));
   await p.route('**/api/status',r=>json(r,{online:false}));
   await p.route('**/api/live',r=>json(r,{online:null}));
   try { await run(p); assert.deepEqual(errors,[]); console.log('OK',name); passed++; }
   finally { await context.close(); }
 }
 async function home(p,hash) {
   await p.goto(base+'/'+hash,{waitUntil:'domcontentloaded'});
   await p.waitForFunction(()=>window.herois?.length>0);
 }
 async function player(p) {
   await home(p,'#jogador/world_eu/Samuhrado');
   await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
 }
 async function overflow(p) {
   assert(await p.evaluate(()=>document.querySelector('main').scrollWidth <= innerWidth+1),'horizontal overflow');
   assert(await p.evaluate(()=>[...document.querySelectorAll('.arena-page:not(.oculto) [role="tabpanel"]:not(.arena-hidden)')].every(e=>e.scrollWidth<=e.clientWidth+1)),'panel overflow');
 }
 try {
   await test('RTA: entrada, busca e seleção de conta',async p=>{
     await p.route('**/api/jogadores/busca?*',r=>json(r,{total:1,jogadores:[{nome:'Samuhrado',world_code:'world_eu',servidor:'Europe'}],servidores_indisponiveis:[]}));
     await home(p,'#jogador');
     assert(await p.locator('#arena-rta-welcome').isVisible());
     assert(!(await p.locator('.jog-perfil').isVisible()));
     await p.locator('#rta-busca-nome').fill('Samuhrado');
     await p.locator('#rta-busca-resultados .rta-perfil-abrir').click();
     await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
     assert(!(await p.locator('#arena-rta-welcome').isVisible()));
     assert.equal(await p.locator('#arena-rta-tab-overview').getAttribute('aria-selected'),'true');
     await p.goBack();
     await p.locator('#arena-rta-welcome').waitFor();
     await p.goForward();
     await p.locator('#arena-rta-tab-overview').waitFor();
   });
   await test('RTA: seções, atalhos, raio-x e idioma preservam a análise',async p=>{
     await player(p);
     assert.equal(await p.locator('#jog-tiles .tile').count(),6);
     assert(!(await p.locator('#jog-pool').isVisible()));
     await p.locator('.arena-favorite').first().click();
     assert(await p.locator('#jog-pool').isVisible());
     assert(await p.locator('#jog-deep').isVisible());
     await p.locator('#arena-rta-tab-draft').click();
     assert(await p.locator('#jog-preban-meu').isVisible());
     assert(!(await p.locator('#jog-deep').isVisible()));
     await p.evaluate(()=>trocarIdioma('en'));
     assert.equal(await p.locator('#arena-rta-tab-draft').getAttribute('aria-selected'),'true');
     await p.locator('#arena-rta-tab-matches').click();
     assert(await p.locator('#jog-partidas').isVisible());
     await p.locator('[data-hf="win"]').click();
     assert.equal(await p.locator('[data-hf="win"]').getAttribute('aria-pressed'),'true');
     await p.locator('#arena-rta-tab-matches').focus();
     await p.keyboard.press('Home');
     assert.equal(await p.locator('#arena-rta-tab-overview').getAttribute('aria-selected'),'true');
     assert.equal(await p.locator('#jog-conteudo [role="tablist"]').count(),1);
   });
   await test('Explorador: destaques refletem o recorte e busca atualiza a contagem',async p=>{
     await home(p,'#explorador');
     await p.locator('.arena-spotlight').first().waitFor();
     const top=await p.evaluate(()=>expIndice.herois.slice().sort((a,b)=>b.partidas-a.partidas).slice(0,3).map(h=>expNomeTela(h.codigo)));
     assert.deepEqual(await p.locator('.arena-spotlight-name').allTextContents(),top);
     await p.locator('#exp-busca').fill('Ran');
     await p.waitForFunction(()=>document.querySelector('#arena-exp-spotlight').classList.contains('oculto'));
     const count=await p.locator('#exp-lista .item').count();
     assert((await p.locator('#arena-exp-count').textContent()).startsWith(String(count)));
     await p.locator('#exp-limpar').click();
     assert(!(await p.locator('#exp-limpar').isVisible()));
     assert(await p.locator('#arena-exp-spotlight').isVisible());
     await p.locator('#exp-liga').selectOption('legend');
     await p.waitForFunction(()=>expIndice.filtro==='legend');
     const expected=await p.evaluate(()=>Number(expIndice.partidas).toLocaleString('pt-BR'));
     assert.equal(await p.locator('#arena-exp-metrics strong').first().textContent(),expected);
   });
   await test('Draft: ranking, frequência real, expansão e estado vazio',async p=>{
     await player(p);
     await p.locator('#arena-rta-tab-draft').click();
     const expected=await p.evaluate(()=>Object.entries(jog.my_prebans).sort((a,b)=>b[1].count-a[1].count).map(([code,data])=>({code,...data})));
     const rows=p.locator('#jog-preban-meu .arena-ban-row:not([hidden])');
     assert.equal(await rows.count(),Math.min(5,expected.length));
     const first=rows.first();
     assert.equal(await first.getAttribute('data-code'),expected[0].code);
     assert.equal(await first.locator('.arena-ban-count b').textContent(),Number(expected[0].count).toLocaleString('pt-BR'));
     assert.equal(await first.locator('.arena-ban-rate b').textContent(),expected[0].rate.toLocaleString('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1})+'%');
     assert.equal(await first.locator('.arena-ban-meter i').evaluate(e=>parseFloat(e.style.width)),expected[0].rate);
     const toggle=p.locator('#jog-preban-meu .arena-ban-more');
     await toggle.click();
     assert.equal(await toggle.getAttribute('aria-expanded'),'true');
     assert.equal(await rows.count(),expected.length);
     await p.evaluate(()=>trocarIdioma('en'));
     assert.equal(await toggle.getAttribute('aria-expanded'),'true');
     assert.equal(await first.locator('.arena-ban-rate b').textContent(),expected[0].rate.toFixed(1)+'%');
     assert.equal(await first.locator('.arena-ban-rate small').textContent(),'of matches');
     await toggle.click(); assert.equal(await rows.count(),5);
     await p.evaluate(()=>{jog.my_prebans={};desenharJogador();});
     assert.equal(await rows.count(),0);
     assert(await p.locator('#jog-preban-meu .arena-ban-empty').isVisible());
     assert.equal(await toggle.count(),0);
   });
   await test('Partidas: resultado explícito e abertura dos detalhes',async p=>{
     await player(p);
     await p.locator('#arena-rta-tab-matches').click();
     const row=p.locator('#jog-partidas .hist-linha').first();
     assert.match(await row.locator('.arena-match-result').textContent(),/Vitória|Derrota/);
     await row.click();
     assert.equal(await row.getAttribute('aria-expanded'),'true');
     assert(await p.locator('#jog-partidas .hist-detalhe').first().isVisible());
     await row.click();
     assert.equal(await row.getAttribute('aria-expanded'),'false');
     assert.equal(await p.locator('#jog-partidas .hist-detalhe').count(),0);
   });
   await test('Explorador: detalhe agrupa todos os painéis e mantém seleção ao redesenhar',async p=>{
     await home(p,'#explorador');
     await p.locator('.arena-spotlight').first().click();
     await p.locator('#arena-exp-tab-overview').waitFor();
     assert(!(await p.locator('.arena-exp-intro').isVisible()));
     assert(!(await p.locator('#exp-liga').isVisible()));
     await p.locator('.arena-filter-toggle').click();
     assert(await p.locator('#exp-liga').isVisible());
     await p.locator('.arena-filter-toggle').click();
     assert.equal(await p.locator('.arena-detail-panels > .exp-card').count(),0);
     for (const id of ['allies','counters','builds','players','matches']) {
       await p.locator('#arena-exp-tab-'+id).click();
       assert(await p.locator('#arena-exp-panel-'+id).isVisible());
       assert.equal(await p.locator('.arena-detail-panels > [role="tabpanel"]:not(.arena-hidden)').count(),1);
     }
     await p.evaluate(()=>expDesenhar());
     assert.equal(await p.locator('#arena-exp-tab-matches').getAttribute('aria-selected'),'true');
     await p.evaluate(()=>trocarIdioma('en'));
     assert.equal(await p.locator('#arena-exp-tab-matches .arena-tab-label').textContent(),'Matches');
     await p.locator('#arena-exp-tab-matches').focus();
     await p.keyboard.press('ArrowRight');
     assert.equal(await p.locator('#arena-exp-tab-overview').getAttribute('aria-selected'),'true');
     await p.locator('#exp-voltar').click();
     assert(await p.locator('.arena-exp-intro').isVisible());
     assert.equal(await p.locator('.arena-spotlight').count(),3);
   });
   await test('Explorador: rostos de poses diferentes permanecem no quadro ao redimensionar',async p=>{
     await home(p,'#explorador');
     await p.locator('.arena-spotlight').first().click();
     await p.locator('#arena-exp-tab-overview').waitFor();
     // Face centers inspected in the source artwork, including off-center and tall canvases.
     const faces={c1140:[.5169,.3269],c2019:[.4923,.2771],c2066:[.6708,.3937],
       c2125:[.462,.09],c1113:[.2308,.1846],c1101:[.5169,.4339],c6020:[.478,.08],
       c2008:[.582,.133],c2042:[.2746,.0951]};
     for (const [code,face] of Object.entries(faces)) {
       await p.evaluate(code=>{expDados.codigo=code;expDesenhar();},code);
       await p.waitForFunction(()=>document.querySelector('.exp-topo .arte')?.dataset.framed==='true');
       for (const width of [1440,768,390]) {
         await p.setViewportSize({width,height:1000});
         await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
         const result=await p.locator('.exp-topo').evaluate((header,face)=>{
           const frame=header.querySelector('.arena-hero-art'),img=frame.querySelector('.arte');
           const a=img.getBoundingClientRect(),b=frame.getBoundingClientRect(),h=header.getBoundingClientRect();
           return {x:(a.left+a.width*face[0]-b.left)/b.width,y:(a.top+a.height*face[1]-b.top)/b.height,
             contained:b.left>=h.left&&b.right<=h.right&&b.top>=h.top&&b.bottom<=h.bottom,
             clipped:getComputedStyle(frame).overflow==='hidden',height:h.height};
         },face);
         assert(result.contained&&result.clipped,`${code}/${width}: art frame escapes header`);
         assert(result.x>.4&&result.x<.65&&result.y>.3&&result.y<.5,`${code}/${width}: face outside central safe area`);
         if(width>760)assert.equal(result.height,196,'framing must not grow the header');
         await overflow(p);
       }
     }
   });
   await test('Explorador: ausência ou falha da pose preserva o retrato sem ampliar a miniatura',async p=>{
     let releaseFocus;
     const focusGate=new Promise(resolve=>{releaseFocus=resolve;});
     await p.route('**/art-focus.json?*',async r=>{await focusGate;await r.continue();});
     await p.route('**/builds_pose_c1140*',r=>r.abort('failed'));
     await home(p,'#explorador');
     await p.locator('.arena-spotlight').first().click();
     await p.locator('#arena-exp-tab-overview').waitFor();
     for(const code of ['c5004','c2053','c1140']){
       await p.evaluate(code=>{expDados.codigo=code;expDesenhar();},code);
       await p.waitForFunction(()=>document.querySelector('.exp-topo .arena-hero-art')?.hidden===true);
       assert(await p.locator('.exp-topo .rosto').isVisible());
     }
     const loaded=p.waitForResponse('**/art-focus.json?*');releaseFocus();await loaded;
     await p.setViewportSize({width:390,height:1000});
     await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
     const fallback=await p.locator('.exp-topo .arte').evaluate(img=>({
       framed:img.dataset.framed,width:img.style.width,hidden:img.closest('.arena-hero-art').hidden
     }));
     assert.deepEqual(fallback,{framed:undefined,width:'',hidden:true},'late focus response must not frame the fallback');
   });
   await test('Explorador: carregamento e erro deixam nova tentativa acessível',async p=>{
     let release;
     const gate=new Promise(resolve=>{release=resolve;});
     let calls=0;
     await p.route(/\/api\/explorador\?/,async r=>{
       if (++calls===1) { await gate; await r.abort('failed'); }
       else await r.continue();
     });
     await home(p,'#explorador');
     await p.locator('#arena-exp-loading').waitFor();
     release();
     await p.locator('#exp-vazio .nota-retry').waitFor();
     assert(!(await p.locator('#arena-exp-loading').isVisible()));
     assert.equal(await p.locator('.arena-spotlight').count(),0);
     await p.locator('#exp-vazio .nota-retry').click();
     await p.locator('.arena-spotlight').first().waitFor();
     assert(!(await p.locator('#arena-exp-loading').isVisible()));
   });
   await test('Celular: RTA e Explorador sem transbordar em todas as seções',async p=>{
     await player(p);
     for(const id of ['overview','heroes','draft','matches']) {
       await p.locator('#arena-rta-tab-'+id).click(); await overflow(p);
     }
     await home(p,'#explorador');
     await p.locator('.arena-spotlight').first().waitFor(); await overflow(p);
     await p.screenshot({path:'scratch/arena-mobile-explorer.png'});
     await p.locator('.arena-spotlight').first().click();
     await p.locator('#arena-exp-tab-overview').waitFor();
     for(const id of ['overview','allies','counters','builds','players','matches']) {
       await p.locator('#arena-exp-tab-'+id).click(); await overflow(p);
     }
     await p.locator('#arena-exp-tab-overview').click();
     await p.screenshot({path:'scratch/arena-mobile-hero.png'});
     await home(p,'#jogador');
     await p.locator('#arena-rta-welcome').waitFor(); await overflow(p);
     await p.screenshot({path:'scratch/arena-mobile-rta.png'});
   },390);
   console.log(`${passed} regressões RTA/Explorador passaram.`);
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
