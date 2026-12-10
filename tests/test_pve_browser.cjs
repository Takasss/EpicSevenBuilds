const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SITE_TEST_URL||'http://127.0.0.1:18711';
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||process.env.PLAYWRIGHT_CHANNEL||'msedge'});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/live',r=>r.fulfill({json:{online:null}}));
  await page.goto(base+'/#pve-cacadas');
  const ready=()=>page.waitForSelector('#pve-conteudo[aria-busy=false] .pve-resultados');
  const click=async locator=>{await locator.click();await ready()};
  const tabs=cls=>page.locator(cls+' [role=tab]');
  const language=async(lang,title)=>{await page.getByRole('button',{name:lang,exact:true}).click();await page.waitForFunction(t=>document.querySelector('#painel-pve h1')?.textContent===t,title);await ready()};
  const mode=async(name,title)=>{await page.locator('#dropdown-pve .nav-dropdown-btn').click();await click(page.locator('#menu-pve-painel').getByRole('menuitem').filter({has:page.getByText(name,{exact:true})}));assert.equal(await page.locator('#painel-pve h1').innerText(),title||name)};
  const server=async(value)=>{await page.locator('.pve-servidor select').selectOption(value);await ready()};
  await ready();
  assert.equal(await page.locator('#menu-pve-painel [role=menuitem]').count(),4);
  assert.equal(await page.locator('.pve-modos').count(),0);
  assert.deepEqual(await tabs('.pve-niveis').allTextContents(),['Normal','Difícil','Infernal']);
  assert.equal(await page.locator('.pve-linha:visible').count(),20);
  await click(page.getByRole('button',{name:'Mostrar mais heróis',exact:true}));
  assert.equal(await page.locator('.pve-linha:visible').count(),40);
  // Só as linhas mostradas existem no DOM (antes eram ~390 escondidas).
  assert.equal(await page.locator('.pve-linha').count(),40);
  const first=await page.locator('.pve-linha .pve-quem strong').first().innerText();
  await click(page.locator('.pve-linha').first());
  assert((await page.locator('.pve-times-cab').innerText()).includes(first));
  assert.equal(await page.locator('.pve-time').first().locator('.pve-membro').count(),4);
  // Times em blocos de 20: o botão acrescenta o próximo bloco sem refazer a tela.
  const totalTimes=Number((await page.locator('.pve-times .pve-paginacao span').innerText()).match(/de (\d+) times/)[1]);
  assert.equal(await page.locator('.pve-time').count(),Math.min(20,totalTimes));
  if(totalTimes>20){
   await page.getByRole('button',{name:'Mostrar mais times',exact:true}).click();
   assert.equal(await page.locator('.pve-time').count(),Math.min(40,totalTimes));
   assert.equal(await page.locator('.pve-time .pve-rank').nth(20).innerText(),'21');
  }
  assert.equal(await page.locator('.pve-lado-herois').count(),0);
  assert.equal(await page.locator('.pve-heroi-selecionado .pve-retrato').count(),1);
  await server('all');assert.equal(await page.locator('.pve-por-servidor').count(),0);
  await language('EN','Hunts');
  assert.deepEqual(await tabs('.pve-niveis').allTextContents(),['Normal','Hard','Hell']);
  assert((await page.locator('.pve-times-cab').innerText()).includes('Team compositions with this hero'));
  assert.match(await page.locator('.pve-info-meta').innerText(),/\d{2}\/\d{2}\/\d{4}/);
  await language('PT','Caçadas');
  await click(page.locator('.pve-voltar').first());await server('world_global');
  const search=page.locator('.pve-busca');await search.fill('<img onerror=alert(1)>');
  assert.equal(await page.locator('.pve-linha:visible').count(),0);
  assert(await page.locator('.pve-sem-resultados').isVisible());await search.fill('');
  // Teclado ativa a próxima dificuldade e mantém o foco após redesenhar.
  await page.locator('.pve-niveis .ativo').focus();await page.keyboard.press('ArrowLeft');await ready();
  assert.equal(await page.locator('.pve-niveis .ativo').innerText(),'Difícil');
  assert.equal(await page.locator('.pve-niveis .ativo').evaluate(e=>e===document.activeElement),true);
  await mode('Abismo');assert.equal(await page.locator('.pve-andar option').count(),120);
  await click(page.getByRole('tab',{name:'Desafio · 20 andares',exact:true}));
  assert.equal(await page.locator('.pve-andar option').count(),20);
  assert.equal(await page.locator('.pve-andar select').inputValue(),'1');
  assert((await page.locator('.pve-link').getAttribute('href')).includes('/abyssChallenge'));
  const challenge=await (await page.request.get(base+'/api/pve/abismo-desafio?alvo=1&nivel=0&servidor=world_global&periodo=latest')).json();
  assert(challenge.items.length>0);
  const expectedPercent=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2}).format(challenge.items[0].mean)+'%';
  assert((await page.locator('.pve-linha').first().innerText()).includes(expectedPercent));
  await page.locator('.pve-andar select').selectOption('20');await ready();
  assert.equal(await page.getByRole('button',{name:'Próximo andar',exact:true}).isEnabled(),false);
  await language('EN','Abyss');assert(await page.getByRole('tab',{name:'Challenge · 20 floors',exact:true}).isVisible());
  await page.reload();await ready();
  assert.equal(await page.getByRole('tab',{name:'Challenge · 20 floors',exact:true}).getAttribute('aria-selected'),'true');
  await language('PT','Abismo');
  await mode('Expedições');
  assert.deepEqual(await tabs('.pve-niveis').allTextContents(),['Fase 1','Fase 2','Fase 3']);
  assert.deepEqual(await page.locator('.pve-chefes img').evaluateAll(es=>es.map(e=>e.alt)),['Fogo','Terra','Gelo','Trevas','Luz']);
  for(let i=0;i<5;i++){await click(tabs('.pve-chefes').nth(i));assert(await page.locator('.pve-linha').first().isVisible())}
  await language('EN','Expeditions');
  assert.deepEqual(await tabs('.pve-niveis').allTextContents(),['Stage 1','Stage 2','Stage 3']);
  assert.deepEqual(await page.locator('.pve-chefes img').evaluateAll(es=>es.map(e=>e.alt)),['Fire','Earth','Ice','Dark','Light']);
  await mode('Rift');assert(await page.locator('.pve-vazio').isVisible());
  await language('PT','Fenda');assert((await page.locator('.pve-vazio').innerText()).includes('Stove'));
  await mode('Expedições');await page.screenshot({path:'scratch/pve-expeditions-desktop.png'});
  for(const width of [390,320]){
   await page.setViewportSize({width,height:844});
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  }
  await page.setViewportSize({width:390,height:844});await page.screenshot({path:'scratch/pve-mobile.png'});
  await page.locator('#menu').click();await page.locator('#dropdown-pve .nav-dropdown-btn').click();
  await page.locator('#menu-pve-painel [data-g=pve-abismo]').click();await ready();
  assert.equal(await page.locator('#painel-pve h1').innerText(),'Abismo');
  // Link direto com cache frio: pve.js chega depois de o public.js restaurar a
  // aba. Antes o painel ficava vazio (aconteceu no ar em 02/11/2026).
  const fria=await browser.newPage();fria.on('pageerror',e=>errors.push(e.message));
  await fria.route('**/api/live',r=>r.fulfill({json:{online:null}}));
  await fria.route('**/static/pve.js*',async r=>{await new Promise(s=>setTimeout(s,1500));await r.continue()});
  await fria.goto(base+'/#pve-cacadas');
  await fria.waitForSelector('#pve-conteudo[aria-busy=false] .pve-linha',{timeout:15000});
  await fria.close();
  assert.deepEqual(errors,[]);
  console.log('OK PvE: modalidades, Challenge 1–20, times, elementos, PT/EN, teclado, busca, paginação e mobile');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
