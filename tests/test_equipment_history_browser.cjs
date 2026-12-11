// Runs against the isolated test server (tests/test_site.py).
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const base=process.env.SITE_TEST_URL||'http://127.0.0.1:18711';
const source=JSON.parse(fs.readFileSync('static/samuh-builds.json','utf8'));
const [heroCode,hero]=Object.entries(source.personagens).find(([,h])=>h.nome==='Ran');
const boot={slot:'Boot',set:'set_speed',level:88,enhance:6,grade:'Epic',main_stat:{type:'speed',value:19.8},
 substats:[{type:'max_hp_rate',value:14},{type:'att_rate',value:13},{type:'def_rate',value:8},{type:'cri',value:5}],
 historico:{estado:'reconstructed',iniciais:[{type:'max_hp_rate',value:8},{type:'att_rate',value:8},{type:'def_rate',value:8},{type:'cri',value:5}],
 aprimoramentos:[{nivel:3,type:'att_rate',value:5},{nivel:6,type:'max_hp_rate',value:6}],reforja:[],modificacoes:[]}};
const ring={slot:'Ring',set:'set_cri',level:90,enhance:15,grade:'Epic',main_stat:{type:'att_rate',value:65},
 substats:[{type:'speed',value:12},{type:'cri_dmg',value:14},{type:'cri',value:10},{type:'res',value:18}],
 historico:{estado:'reconstructed',iniciais:[{type:'speed',value:3},{type:'cri_dmg',value:7},{type:'cri',value:5},{type:'res',value:8}],
 aprimoramentos:[{nivel:3,type:'speed',value:3},{nivel:6,type:'speed',value:4},{nivel:9,type:'cri',value:3},{nivel:12,type:'cri_dmg',value:5},{nivel:15,type:'res',value:7}],
 reforja:[{type:'speed',value:2},{type:'cri_dmg',value:2},{type:'cri',value:2},{type:'res',value:3}],modificacoes:[]}};
const modified={slot:'Weapon',set:'set_max_hp',level:75,enhance:15,grade:'Epic',main_stat:{type:'att',value:465},
 substats:[{type:'max_hp_rate',value:19},{type:'speed',value:7},{type:'max_hp',value:291,modified:true},{type:'res',value:7}],
 historico:{estado:'partial',iniciais:[{type:'max_hp_rate',value:7},{type:'speed',value:4},{indisponivel:true},{type:'res',value:7}],
 aprimoramentos:[{nivel:3,indisponivel:true},{nivel:6,type:'speed',value:3},{nivel:9,indisponivel:true},{nivel:12,type:'max_hp_rate',value:5},{nivel:15,type:'max_hp_rate',value:7}],
 reforja:[],modificacoes:[{type:'max_hp',value:291}]}};
const legacy={...boot,historico:undefined,enhance:0};
const invalid={...boot,historico:{estado:'unavailable',motivo:'inconsistent_options',modificacoes:[]}};
const legacyModified={...modified,historico:undefined};
const emptyModifiedHistory={...modified,historico:{estado:'unavailable',motivo:'missing_options',modificacoes:[]}};
const staleModifiedHistory={...modified,historico:{...modified.historico,modificacoes:[{type:'max_hp',value:111}]}};
const data={...source,equipamentos:[boot,ring,modified,legacy,invalid,legacyModified,emptyModifiedHistory,staleModifiedHistory],personagens:{[heroCode]:{...hero,copias:[{...hero.copias[0],pecas:[boot,ring,modified]}]}}};

(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||'msedge'});let passed=0;
 async function test(name,run){
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),p=await context.newPage(),errors=[];
  p.setDefaultTimeout(12000);p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:data}));
  await p.route('**/api/status',r=>r.fulfill({json:{online:false}}));
  await p.route('**/api/live',r=>r.fulfill({json:{online:null}}));
  try{await run(p);assert.deepEqual(errors,[]);console.log('OK',name);passed++;}finally{await context.close();}
 }
 const history=p=>p.locator('#inventario-detalhe .samuh-historico');
 async function open(p,index){await p.goto(base+'/#samuh/equipamentos');await p.locator('#inventario-conteudo:not([hidden])').waitFor();await p.locator(`#inventario-grade [data-key="item:${index}"]`).click();await history(p).locator('summary').click();}
 try{
  await test('valores iniciais e aumentos no +3/+6, PT/EN e celular',async p=>{
   await open(p,0);
   assert.deepEqual(await history(p).locator('.samuh-historico-nivel').allTextContents(),['+3','+6']);
   assert.deepEqual(await history(p).locator('.samuh-historico-grupo').nth(1).locator('.samuh-historico-valor').allTextContents(),['+5%','+6%']);
   assert.equal(await history(p).locator('.samuh-historico-grupo').first().locator('li').count(),4);
   await p.screenshot({path:'scratch/equipment-history-desktop.png',fullPage:true});
   await history(p).screenshot({path:'scratch/equipment-history-card.png'});
   await p.setViewportSize({width:390,height:844});await history(p).scrollIntoViewIfNeeded();
   assert(await p.evaluate(()=>document.querySelector('main').scrollWidth<=innerWidth+1));
   await p.screenshot({path:'scratch/equipment-history-mobile.png',fullPage:true});
   await p.evaluate(()=>trocarIdioma('en'));await p.waitForFunction(()=>document.querySelector('#inventario-detalhe .samuh-historico-titulo').textContent==='Enhancement history');
   await history(p).locator('summary').click();assert((await history(p).locator('h5').allTextContents()).includes('Initial substats'));
  });
  await test('reforja mantém cinco níveis e mostra bônus separados',async p=>{
   await open(p,1);assert.deepEqual(await history(p).locator('.samuh-historico-nivel').allTextContents(),['+3','+6','+9','+12','+15']);
   const section=history(p).locator('section').filter({has:p.getByText('Bônus de reforja · subatributos',{exact:true})});
   assert.deepEqual(await section.locator('.samuh-historico-valor').allTextContents(),['+2','+2%','+2%','+3%']);
  });
  await test('modificação não atribui valores zerados ao histórico anterior',async p=>{
   await open(p,2);assert.equal(await history(p).locator('.samuh-historico-indisponivel').count(),3);
   assert.equal(await history(p).locator('.samuh-historico-grupo-modificacoes, .samuh-historico-selo').count(),0);
   assert(!(await history(p).innerText()).includes('291'));
   assert((await p.locator('.inventario-substats').innerText()).includes('291'));
   assert.equal(await history(p).locator('.samuh-historico-valor').filter({hasText:/^\+?0%?$/}).count(),0);
   await history(p).screenshot({path:'scratch/equipment-history-modified.png'});
  });
  await test('modificação fica fora do histórico mesmo em arquivos antigos ou com lista de modificações',async p=>{
   for(const index of [5,6,7]){
    await open(p,index);
    assert.equal(await history(p).locator('.samuh-historico-grupo-modificacoes, .samuh-historico-selo').count(),0);
    assert(!(await history(p).innerText()).includes('291'));
    assert(!(await history(p).innerText()).includes('111'));
    assert((await p.locator('.inventario-substats').innerText()).includes('291'));
   }
   await p.setViewportSize({width:320,height:740});
   assert(await p.evaluate(()=>document.querySelector('main').scrollWidth<=innerWidth+1));
   assert(await history(p).evaluate(e=>e.scrollWidth<=e.clientWidth+1));
  });
  await test('arquivo antigo e opções inconsistentes mostram ausência sem fabricar rolls',async p=>{
   await open(p,3);assert((await history(p).innerText()).includes('não contém o histórico'));
   assert.equal(await history(p).locator('.samuh-historico-nivel').count(),0);
   await p.locator('#inventario-grade [data-key="item:4"]').click();await history(p).locator('summary').click();
   assert((await history(p).innerText()).includes('não permitem reconstruir'));assert.equal(await history(p).locator('li').count(),0);
  });
  await test('ficha do personagem usa o mesmo histórico no diálogo e na lista',async p=>{
   await p.goto(base+'/#samuh/Ran');await p.locator('.samuh-slot').filter({has:p.locator('.samuh-slot-enhance',{hasText:'+6'})}).click();
   const dialog=p.locator('#samuh-peca-dialogo');await dialog.locator('.samuh-historico summary').click();
   assert.deepEqual(await dialog.locator('.samuh-historico-nivel').allTextContents(),['+3','+6']);
   await p.keyboard.press('Escape');await p.locator('.samuh-lista-pecas>summary').click();
   await p.locator('.samuh-peca .samuh-historico').first().waitFor({state:'attached'});
   assert.equal(await p.locator('.samuh-peca .samuh-historico').count(),3);
  });
 }finally{await browser.close();}
 console.log(passed+' testes de histórico passaram');
})().catch(e=>{console.error(e);process.exit(1)});
