const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json=(r,d,status=200)=>r.fulfill({status,contentType:'application/json',body:JSON.stringify(d)});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const slots=['Weapon','Helm','Armor','Necklace','Ring','Boot'];
const arquivo={heroes:[{name:'Ran',id:'ran-1',bonusAtk:100,aeiAtk:50,bonusAtkPercent:10,aeiAtkPercent:5,finalAtkMultiplier:20},
  {name:'Ran',id:'ran-2',bonusAtk:300},{name:'Achates',id:'achates-1'}],items:[]};
for(const [copy,owner] of ['ran-1','ran-2','achates-1'].entries()) {
  for(const [i,gear] of slots.entries()) arquivo.items.push({id:`${copy}-${gear}`,gear,ingameEquippedId:owner,
    set:i<4?'SpeedSet':'HealthSet',level:90,enhance:15,
    main:{type:['Attack','Health','Defense','CriticalHitDamagePercent','AttackPercent','Speed'][i],value:[525,2835,310,70,65,45][i]},
    substats:[{type:'Speed',value:12+copy},{type:'HealthPercent',value:15},{type:'CriticalHitChancePercent',value:10}]});
}
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||'msedge'});
 let passed=0;
 async function test(name,run){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});const p=await context.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000);
  await p.route('**/api/status',r=>json(r,{online:false}));await p.route('**/api/live',r=>json(r,{online:null}));
  try {await run(p);assert.deepEqual(errors,[]);passed++;console.log('OK',name);}finally{await context.close();}
 }
 async function open(p){
  await p.goto(base+'/#otimizador',{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.herois?.length>0&&document.querySelector('#filtro-spd-min'));
  await p.locator('#otim-input-arquivo').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(arquivo))});
  await p.waitForFunction(()=>document.querySelector('#otim-inv-badge').textContent.includes('18'));
  await select(p,'Ran');
 }
 // O campo mostra o nome no idioma da tela (em pt, 'Ran' vira 'Rhan'), então o
 // esperado sai do próprio site em vez de ficar fixo no nome em inglês.
 async function select(p,hero){await p.waitForFunction(()=>document.querySelector('#painel-otimizador').getAttribute('aria-busy')==='false');await p.locator('#otim-heroi-busca').fill(hero);await p.locator('#otim-heroi-busca').press('Enter');await p.waitForFunction(hero=>document.querySelector('#otim-heroi-busca').value===(window.nomeHeroi?window.nomeHeroi(hero):hero),hero);}
 try{
  await test('importação separa cópias, identifica donos e preserva bônus percentuais',async p=>{
    await open(p);
    assert.equal(await p.locator('#otim-copia option').count(),2);
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'150');
    assert.equal(await p.locator('#otim-bonus-atk_pct').inputValue(),'15');
    assert.equal(await p.locator('#otim-bonus-atk_final_pct').inputValue(),'20');
    await p.locator('#otim-copia').selectOption('ran-2');
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'300');
    await p.locator('#otim-check-manter').check();
    await p.locator('#otim-btn-calcular').click();
    await p.locator('.otim-linha-build').first().waitFor();
    assert.equal(await p.locator('.otim-linha-build').count(),1);
    assert(await p.locator('.otim-linha-atual').isVisible());
  });
  await test('busca real assíncrona mostra resultados confirmados e preserva configuração no F5',async p=>{
    await open(p);
    await p.locator('#otim-ordenar').selectOption('spd');
    await p.locator('#filtro-spd-min').fill('200');
    await p.locator('#otim-btn-calcular').click();
    await p.locator('.otim-selo-exaustivo').waitFor();
    assert((await p.locator('.otim-busca-resumo').textContent()).includes('melhores resultados confirmados'));
    await p.reload({waitUntil:'domcontentloaded'});await select(p,'Ran');
    assert.equal(await p.locator('#filtro-spd-min').inputValue(),'200');
    assert.equal(await p.locator('#otim-ordenar').inputValue(),'spd');
  });
  await test('cancelar durante o POST cancela o trabalho criado depois e ignora sua resposta',async p=>{
    await open(p);let release,cancelled=false;
    const gate=new Promise(resolve=>release=resolve);
    await p.route('**/api/otimizador/buscar',async r=>{await gate;await json(r,{ok:true,id:'slow',estado:'executando'},202);});
    await p.route('**/api/otimizador/buscas/slow',r=>{
      if(r.request().method()==='DELETE'){cancelled=true;return json(r,{ok:true});}
      return json(r,{ok:true,estado:cancelled?'cancelada':'executando',progresso:{avaliadas:15}});
    });
    await p.locator('#otim-btn-calcular').click();await p.locator('#otim-btn-cancelar').click();release();
    await p.waitForFunction(()=>document.querySelector('#otim-resultados').textContent.includes('Busca cancelada'));
    for(let i=0;i<30&&!cancelled;i++)await sleep(50);
    assert(cancelled);assert(await p.locator('#otim-btn-calcular').isEnabled());
    assert.equal(await p.locator('.otim-linha-build').count(),0);
  });
  await test('trocar herói cancela a busca anterior e mantém filtros por herói',async p=>{
    await open(p);await p.locator('#filtro-spd-min').fill('220');
    let cancelled=false;
    await p.route('**/api/otimizador/buscar',r=>json(r,{ok:true,id:'old',estado:'executando'},202));
    await p.route('**/api/otimizador/buscas/old',r=>{
      if(r.request().method()==='DELETE'){cancelled=true;return json(r,{ok:true});}
      return json(r,{ok:true,estado:cancelled?'cancelada':'executando',progresso:{avaliadas:100}});
    });
    await p.locator('#otim-btn-calcular').click();await p.locator('#otim-progresso').waitFor();
    await select(p,'Achates');assert.equal(await p.locator('#filtro-spd-min').inputValue(),'');
    await select(p,'Ran');assert.equal(await p.locator('#filtro-spd-min').inputValue(),'220');
    for(let i=0;i<30&&!cancelled;i++)await sleep(50);assert(cancelled);
  });
  await test('mínimo maior que máximo é explicado antes de iniciar a busca',async p=>{
    await open(p);let requests=0;
    await p.route('**/api/otimizador/buscar',r=>{requests++;return json(r,{ok:false});});
    await p.locator('#filtro-spd-min').fill('300');await p.locator('#filtro-spd-max').fill('200');
    await p.locator('#otim-btn-calcular').click();
    assert((await p.locator('#otim-resultados').innerText()).includes('mínimo maior que o máximo'));
    assert.equal(requests,0);
  });
  await test('trocar herói invalida também a busca aguardando um cancelamento',async p=>{
    await open(p);let release,cancelled=false,requests=0;
    const gate=new Promise(resolve=>release=resolve);
    await p.route('**/api/otimizador/buscar',async r=>{requests++;await gate;await json(r,{ok:true,id:'pending',estado:'executando'},202);});
    await p.route('**/api/otimizador/buscas/pending',r=>{
      if(r.request().method()==='DELETE'){cancelled=true;return json(r,{ok:true});}
      return json(r,{ok:true,estado:cancelled?'cancelada':'executando'});
    });
    await p.locator('#otim-btn-calcular').click();
    await p.locator('#otim-btn-cancelar').click();
    await p.locator('#otim-btn-calcular').click();
    await select(p,'Achates');release();
    for(let i=0;i<30&&!cancelled;i++)await sleep(50);
    await sleep(600);
    assert(cancelled);assert.equal(requests,1);
    assert(await p.locator('#otim-btn-calcular').isEnabled());
  });
  await test('configuração funciona com armazenamento bloqueado e em tela estreita',async p=>{
    await p.addInitScript(()=>{Storage.prototype.setItem=function(){throw new DOMException('blocked','SecurityError');};});
    await open(p);await p.setViewportSize({width:390,height:844});
    assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth));
    await p.locator('#otim-btn-calcular').click();await p.locator('.otim-linha-build').first().waitFor();
  });
  console.log(`${passed} testes de interface do otimizador passaram.`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
