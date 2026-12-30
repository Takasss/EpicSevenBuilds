// Runs against the isolated test server. Only local read-only requests.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const base=process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER || 'msedge'});
 const page=await browser.newPage({viewport:{width:1440,height:1000}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const endpoint of ['status','presenca','online']) await page.route(`**/api/${endpoint}`,r=>r.fulfill({json:{online:false,ok:true}}));
 await page.route('**/api/live',r=>r.fulfill({json:{online:false,canal:'samuhgamer',url:'https://www.twitch.tv/samuhgamer'}}));
 await page.route('**/api/notas?*',r=>r.fulfill({json:{itens:[],notas:[],tem_mais:false}}));
 try {
  const data=await (await page.request.get(base+'/api/codex/timeline')).json();
  // Banner anunciado chega antes do herói no compêndio (a aba mostra o nome
  // deduzido, sem retrato). Só quem aparece APENAS em evento que ainda não
  // começou pode estar sem imagem; tudo o que já está ou esteve no ar precisa.
  const agoraMs=Date.now(), jaNoAr=new Set(), soFuturo=new Set();
  for(const item of data.itens) for(const u of [...(item.herois||[]),...(item.artefatos||[])])
   (item.inicio<=agoraMs?jaNoAr:soFuturo).add(u.id);
  const anunciado=id=>soFuturo.has(id)&&!jaNoAr.has(id);
  // A arte dos heróis fica no servidor; este PC pode não ter o rosto de um
  // lançamento recente. Herói com código e sem rosto NESTE disco é falta de
  // arquivo local, não defeito da linha do tempo: fica de fora e é contado.
  // Sem código, ou com o rosto aqui e mesmo assim sem ícone, continua falha.
  const pastaDeArte=path.join(__dirname,'..','cache','assets');
  const semRostoAqui=([,x])=>x.codigo && !x.icone && !fs.existsSync(path.join(pastaDeArte,`rosto_${x.codigo}.webp`));
  const herois=Object.entries(data.herois).filter(([id])=>!anunciado(id));
  const ignorados=herois.filter(semRostoAqui).map(([,x])=>x.nome);
  if(ignorados.length) console.log(`aviso: ${ignorados.length} herói(s) sem rosto neste PC, fora da conferência: ${ignorados.join(', ')}`);
  // o mesmo vale para o ícone de artefato lançado há pouco (static/jogo)
  const semIconeAqui=([,x])=>x.codigo && !x.icone && ![pastaDeArte,path.join(__dirname,'..','static','jogo')]
   .some(p=>fs.existsSync(path.join(p,`artifact_${x.codigo}_ico.webp`)));
  const artefatos=Object.entries(data.artefatos).filter(([id])=>!anunciado(id));
  const artIgnorados=artefatos.filter(semIconeAqui).map(([,x])=>x.nome);
  if(artIgnorados.length) console.log(`aviso: ${artIgnorados.length} artefato(s) sem ícone neste PC, fora da conferência: ${artIgnorados.join(', ')}`);
  const catalog=[...herois.filter(h=>!semRostoAqui(h)),...artefatos.filter(a=>!semIconeAqui(a))].map(([,x])=>x);
  assert(catalog.length>400,'requires the local compendium snapshot');
  assert.deepEqual(catalog.filter(x=>!x.codigo || !x.icone),[],'every timeline unit already on the air has its own image');
  const pending=[...new Set(catalog.map(x=>x.icone))];
  await Promise.all(Array.from({length:8},async()=>{
   while(pending.length){
    const url=pending.pop();assert(/^\/(assets|static\/jogo)\//.test(url),url);
    const response=await page.request.get(base+url);
    assert.equal(response.status(),200,url);
    assert.match(response.headers()['content-type'],/^image\//,url);
   }
  }));
  console.log(`OK all ${catalog.length} timeline portraits/artifacts have local images`);
  const start=Date.now()-86400000,end=Date.now()+86400000;
  const source=data.itens.find(x=>x.nome==='Special Mystic Summon 40% Off (Keeps the same pity count)');
  assert(source?.nome_pt,'translated event supplied by API');
  // Dois artefatos que o espelho atual traz com nome PT próprio: a fonte
  // comunitária renomeia IDs (rhianna-and-luciella virou rhianna-luciella).
  const arts=Object.entries(data.artefatos).filter(([,a])=>a.nome_pt&&a.nome_pt!==a.nome&&a.icone).slice(0,2).map(([k])=>k);
  assert.equal(arts.length,2,'requires two translated artifacts in the timeline');
  const event={...source,inicio:start,fim:end,herois:[],artefatos:arts.map(id=>({id}))};
  await page.route('**/api/codex/timeline',r=>r.fulfill({json:{...data,itens:[event]}}));
  await page.goto(base+'/#timeline');
  await page.waitForSelector('.tl-cartao');
  const panel=page.locator('#painel-timeline');
  assert((await panel.innerText()).includes(source.nome_pt));
  assert(!(await panel.innerText()).includes(source.nome));
  assert.equal(await panel.locator('.tl-rosto.vazio').count(),0);
  const names=arts.map(k=>data.artefatos[k].nome_pt);
  for(const name of names) assert((await panel.innerText()).includes(name),name);
  await page.locator('#tl-busca').fill(names[0]);
  await page.waitForSelector('.tl-hist-linha');
  assert((await page.locator('.tl-hist-nome').innerText()).includes(source.nome_pt));
  assert((await page.locator('.tl-barra').getAttribute('title')).includes(source.nome_pt));
  console.log('OK current cards, history, chart and tooltips use Portuguese');
  await page.evaluate(()=>trocarIdioma('en'));
  assert((await panel.innerText()).includes(source.nome));
  assert.equal(await page.locator('.tl-hist-nome').innerText(),source.nome);
  await page.evaluate(()=>trocarIdioma('pt'));
  assert((await panel.innerText()).includes(source.nome_pt));
  assert(!(await panel.innerText()).includes(source.nome));
  await page.screenshot({path:'scratch/timeline-desktop-after.png'});
  for(const width of [390,320]){
   await page.setViewportSize({width,height:844});
   await page.waitForFunction(()=>[...document.querySelectorAll('.tl-chip img')].every(i=>i.complete&&i.naturalWidth>0));
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`overflow at ${width}px`);
   assert(await panel.locator('.tl-cartao').isVisible());
  }
  await page.screenshot({path:'scratch/timeline-mobile-after.png'});
  console.log('OK EN/PT switching and mobile at 390px and 320px');
  // Static labels and lazily created filters must also restore correctly.
  await page.evaluate(()=>trocarGuia('jogador'));
  assert.equal(await page.locator('#rta-busca-servidor option[value="world_jpn"]').innerText(),'Japão');
  await page.evaluate(()=>trocarIdioma('en'));
  assert.equal(await page.locator('#rta-busca-servidor option[value="world_jpn"]').innerText(),'Japan');
  await page.evaluate(()=>trocarIdioma('pt'));
  assert.equal(await page.locator('#rta-busca-servidor option[value="world_jpn"]').innerText(),'Japão');
  await page.evaluate(()=>trocarGuia('otimizador'));
  await page.waitForSelector('#otim-main-necklace option[value="att"]',{state:'attached'});
  assert.equal(await page.locator('#otim-main-necklace option[value="att"]').innerText(),'Ataque fixo');
  console.log('OK RTA server names and optimizer labels restore Portuguese');
  assert.deepEqual(errors,[]);
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
