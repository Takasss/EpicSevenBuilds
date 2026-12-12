const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const base=process.env.SITE_TEST_URL||'http://127.0.0.1:18711';
const original=JSON.parse(fs.readFileSync('static/samuh-builds.json','utf8'));
// Com inventário no arquivo a contagem inclui as peças livres; sem ele, só as equipadas.
// A chave é o índice no inventário completo, antes de aplicar qualquer filtro.
const inventory=Array.isArray(original.equipamentos)
 ? original.equipamentos.map((piece,i)=>({...piece,key:`item:${i}`}))
 : Object.entries(original.personagens).flatMap(([code,h])=>h.copias.flatMap((c,i)=>c.pecas.map((piece,j)=>({...piece,key:`${code}:${i}:${j}`,equipado:true}))));
const total=inventory.length;
const fixture=JSON.parse(JSON.stringify(original));
const pieces=Object.values(fixture.personagens).flatMap(h=>h.copias.flatMap((c,i)=>c.pecas.map(p=>({...p,portador:{nome:h.nome,copia:i+1},equipado:true}))));
fixture.equipamentos=pieces.slice(0,6);
fixture.equipamentos.push({...pieces[0],slot:'Ring',equipado:false,portador:null,imagem:'test',nome:'<img id="unsafe" src=x>'});
fixture.imagens={test:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=='};
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||'msedge'});let passed=0;
 async function test(name,run){const context=await browser.newContext({viewport:{width:1536,height:1000}});const p=await context.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.route('**/api/status',r=>r.fulfill({json:{online:false}}));await p.route('**/api/live',r=>r.fulfill({json:{online:null}}));try{await run(p);assert.deepEqual(errors,[]);passed++;console.log('OK',name)}finally{await context.close()}}
 async function open(p){await p.goto(base+'/#samuh/equipamentos');await p.locator('#inventario-conteudo:not([hidden])').waitFor();}
 const cards=p=>p.locator('#inventario-grade .inventario-item');
 // O rodapé do cartão mostra o atributo principal.
 const footer=card=>card.locator('.inventario-item-stat strong').innerText();
 const keys=p=>cards(p).evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
 try{
  await test('link direto, grade limitada e atributos da peça selecionada',async p=>{await open(p);assert.equal(await cards(p).count(),56);assert((await p.locator('#inventario-contagem').innerText()).includes(new Intl.NumberFormat('pt-BR').format(total)));await cards(p).nth(1).click();assert.equal(await cards(p).nth(1).getAttribute('aria-pressed'),'true');assert.equal(await p.locator('#inventario-detalhe').getAttribute('data-key'),await cards(p).nth(1).getAttribute('data-key'));await cards(p).nth(1).press('ArrowRight');assert.equal(await cards(p).nth(2).getAttribute('aria-pressed'),'true');await p.locator('#inventario-mais').click();assert.equal(await cards(p).count(),112);await p.screenshot({path:'scratch/samuh-inventario-desktop.png',fullPage:true});});
  await test('principal e subatributos filtram em qualquer posição e combinam com os outros filtros',async p=>{
   const piece=(slot,type,value,subs)=>({...pieces[0],slot,main_stat:{type,value},substats:subs.map(type=>({type,value:5}))});
   const data={...fixture,equipamentos:[
    piece('Boot','speed',45,['att_rate','cri','cri_dmg','max_hp']),
    piece('Weapon','att',515,['speed','cri','cri_dmg','att_rate']),
    piece('Weapon','att',515,['cri_dmg','speed','def','res']),
    piece('Necklace','cri_dmg',60,['speed','cri','att_rate','max_hp_rate']),
    piece('Helm','max_hp',2700,['max_hp_rate','def_rate','res','acc'])
   ]};
   const pick=(id,value)=>p.locator('#inventario-'+id).selectOption(value);
   await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:data}));await open(p);
   // O Ordenar ficou só com critérios do equipamento (sem datas, sem "Mais recentes").
   assert.deepEqual(await p.locator('#inventario-ordem option').evaluateAll(o=>o.map(n=>n.value)),['level','enhance','quality']);
   assert.equal(await p.locator('#inventario-ordem optgroup').count(),0);
   await pick('atributo-principal','att');assert.deepEqual(await keys(p),['item:1','item:2']);
   await pick('subatributo-1','cri');assert.deepEqual(await keys(p),['item:1']);
   await pick('subatributo-2','speed');assert.deepEqual(await keys(p),['item:1']);
   await pick('atributo-principal','');assert.deepEqual(await keys(p),['item:1','item:3'],'subatributo vale em qualquer posição');
   await pick('subatributo-1','');await pick('subatributo-3','cri_dmg');assert.deepEqual(await keys(p),['item:1','item:2']);
   // Um atributo escolhido numa caixa fica indisponível nas outras (o jogo não repete atributo na peça).
   const disabled=(id,value)=>p.locator(`#inventario-${id} option[value="${value}"]`).evaluate(o=>o.disabled);
   assert(await disabled('atributo-principal','speed'));assert(await disabled('subatributo-4','cri_dmg'));assert(!(await disabled('subatributo-2','speed')));
   await pick('subatributo-1','cri');await pick('subatributo-4','att_rate');assert.deepEqual(await keys(p),['item:1'],'os quatro subatributos juntos');
   await pick('subatributo-1','');await pick('subatributo-3','');await pick('subatributo-4','');
   await p.locator('[data-slot="Necklace"]').click();assert.deepEqual(await keys(p),['item:3']);
   assert.equal(await footer(cards(p).first()),'60%','o cartão continua mostrando o principal');
   await p.locator('#inventario-limpar').click();assert.equal(await cards(p).count(),5);
   for(const id of ['atributo-principal','subatributo-1','subatributo-2','subatributo-3','subatributo-4'])assert.equal(await p.locator('#inventario-'+id).inputValue(),'');
   assert.equal(await p.locator('.inventario-filtros-atributos option:disabled').count(),0);
  });
  await test('portador mostra retrato real e peças livres não inventam personagem',async p=>{
   await open(p);const portrait=p.locator('.inventario-portador-retrato');assert.equal(await portrait.count(),1);
   await p.waitForFunction(()=>document.querySelector('.inventario-portador-retrato').naturalWidth>0);
   assert((await p.locator('.inventario-portador strong').innerText()).length>0);
   await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:fixture}));
   await p.reload();await p.locator('#inventario-conteudo:not([hidden])').waitFor();
   await p.locator('#inventario-local').selectOption('free');assert.equal(await portrait.count(),0);
  });
  await test('filtros de atributo no arquivo real, em inglês e no celular',async p=>{
   await open(p);
   assert.deepEqual(await p.locator('#inventario-ordem option').evaluateAll(o=>o.map(n=>n.value)),['level','enhance','quality','recent']);
   const count=()=>p.locator('#inventario-contagem').innerText();const fmt=n=>new Intl.NumberFormat('pt-BR').format(n)+' /';
   await p.locator('#inventario-atributo-principal').selectOption('speed');
   assert((await count()).startsWith(fmt(inventory.filter(x=>x.main_stat.type==='speed').length)));
   await p.locator('#inventario-subatributo-1').selectOption('cri');await p.locator('#inventario-subatributo-2').selectOption('cri_dmg');
   const both=inventory.filter(x=>x.main_stat.type==='speed'&&['cri','cri_dmg'].every(s=>x.substats.some(y=>y.type===s))).length;
   assert((await count()).startsWith(fmt(both)));
   await p.evaluate(()=>trocarIdioma('en'));await p.waitForFunction(()=>document.querySelector('#inventario-atributo-principal option:checked').textContent==='Speed');
   assert.equal(await p.locator('#inventario-subatributo-2').inputValue(),'cri_dmg');
   assert((await p.locator('.inventario-filtros-atributos').innerText()).includes('Main stat'));
   await p.setViewportSize({width:390,height:844});assert(await p.evaluate(()=>document.querySelector('main').scrollWidth<=innerWidth+1));
  });
  await test('ícones vêm de arquivos próprios e só os dos cartões visíveis são baixados',async p=>{
   // Embutidos, os 286 PNGs eram 80% do JSON e todo visitante baixava todos.
   assert(!JSON.stringify(original.imagens).includes('base64'),'o snapshot publicado não embute PNG');
   const pedidos=new Set();p.on('request',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/static/samuh-pecas/'))pedidos.add(u.pathname)});
   await open(p);
   const usados=new Set(await cards(p).evaluateAll(n=>n.map(b=>b.querySelector('.samuh-item-icone')?.getAttribute('src')).filter(Boolean)));
   assert(usados.size>0&&[...usados].every(src=>/^\/static\/samuh-pecas\/\w+\.png\?v=[0-9a-f]+$/.test(src)));
   await p.waitForFunction(()=>[...document.querySelectorAll('#inventario-grade .samuh-item-icone')].slice(0,9).every(i=>i.complete&&i.naturalWidth>0));
   assert(pedidos.size<=usados.size,`${pedidos.size} ícones baixados para ${usados.size} usados na grade`);
   assert(pedidos.size<Object.keys(original.imagens).length/2);
  });
  await test('recentes ordena pela data de obtenção e filtra a janela antes da importação',async p=>{
   // Importação em 31/10: "7 dias" vai de 25/10 a 31/10. Mesmo dia: a peça
   // que vem depois no export foi obtida depois (o extrator lista por id).
   const dated=(obtido_em,extra={})=>({...pieces[0],...extra,...(obtido_em?{obtido_em}:{})});
   const data={...fixture,importado_em:'2026-10-31T01:28:33.406158+00:00',equipamentos:[
    dated('2026-01-10'),dated('2026-10-31'),dated('2026-10-25'),dated('2026-10-24'),
    dated('2026-10-25',{slot:'Ring'}),dated(null),dated('2026-08-15')
   ]};
   const keys=()=>cards(p).evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
   const hint=()=>p.locator('#inventario-criterio').innerText();
   await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:data}));await open(p);
   assert(await p.locator('#inventario-recentes-campo').isVisible());
   await p.locator('#inventario-ordem').selectOption('recent');
   assert.deepEqual(await keys(),['item:1','item:4','item:2','item:3','item:6','item:0','item:5'],'sem data vai para o fim');
   assert((await hint()).includes('Mais recentes primeiro')&&(await hint()).includes('31/10/2026'));
   await p.locator('#inventario-grade [data-key="item:1"]').click();
   assert((await p.locator('#inventario-detalhe').innerText()).includes('Obtida em 31/10/2026'));
   await p.locator('#inventario-recentes').selectOption('7');
   assert.deepEqual(await keys(),['item:1','item:4','item:2']);
   assert((await hint()).includes('Obtidas nos 7 dias até a importação de 31/10/2026'));
   await p.locator('#inventario-recentes').selectOption('30');assert.deepEqual(await keys(),['item:1','item:4','item:2','item:3']);
   await p.locator('#inventario-recentes').selectOption('90');assert.deepEqual(await keys(),['item:1','item:4','item:2','item:3','item:6']);
   // Combina com os filtros que já existiam e só mostra a janela, em qualquer ordem.
   await p.locator('#inventario-recentes').selectOption('7');await p.locator('[data-slot="Ring"]').click();
   assert.deepEqual(await keys(),['item:4']);
   await p.locator('[data-slot=""]').click();await p.locator('#inventario-ordem').selectOption('level');
   assert.deepEqual(await keys(),['item:1','item:2','item:4']);
   await p.locator('#inventario-grade [data-key="item:5"]').count().then(n=>assert.equal(n,0));
   await p.locator('#inventario-limpar').click();assert.equal(await p.locator('#inventario-recentes').inputValue(),'');assert.equal(await cards(p).count(),7);
   await p.locator('#inventario-recentes').selectOption('7');await p.evaluate(()=>trocarIdioma('en'));
   await p.waitForFunction(()=>document.querySelector('#inventario-recentes option:checked').textContent==='Last 7 days');
   assert.deepEqual(await keys(),['item:1','item:2','item:4']);assert((await hint()).includes('Obtained in the 7 days'));
   await p.locator('#inventario-grade [data-key="item:1"]').click();
   assert((await p.locator('#inventario-detalhe').innerText()).includes('Obtained on 10/31/2026'));
   // Snapshot antigo, sem datas: o filtro e a ordenação somem em vez de esvaziar a grade.
   await p.unroute('**/static/samuh-builds.json*');await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:fixture}));
   await p.evaluate(()=>trocarIdioma('pt'));await p.reload();await p.locator('#inventario-conteudo:not([hidden])').waitFor();
   assert(await p.locator('#inventario-recentes-campo').isHidden());
   assert.equal(await p.locator('#inventario-ordem option[value="recent"]').count(),0);assert.equal(await cards(p).count(),7);
   assert(!(await p.locator('#inventario-detalhe').innerText()).includes('Obtida em'));
  });
  await test('recentes no arquivo real: mais nova primeiro e contagem da janela de 30 dias',async p=>{
   const day=s=>Date.parse(s+'T00:00:00Z')/864e5;const importDay=Math.floor(Date.parse(original.importado_em)/864e5);
   const dated=inventory.map((piece,position)=>({key:piece.key,position,day:piece.obtido_em?day(piece.obtido_em):null}));
   assert(dated.some(piece=>piece.day!==null),'o snapshot publicado precisa trazer obtido_em');
   const newest=[...dated].sort((a,b)=>(b.day??-1)-(a.day??-1)||b.position-a.position)[0].key;
   const inWindow=dated.filter(piece=>piece.day!==null&&piece.day>=importDay-29).length;
   await open(p);await p.locator('#inventario-ordem').selectOption('recent');
   assert.equal(await cards(p).first().getAttribute('data-key'),newest);
   await p.locator('#inventario-recentes').selectOption('30');
   assert((await p.locator('#inventario-contagem').innerText()).startsWith(new Intl.NumberFormat('pt-BR').format(inWindow)+' /'));
  });
  await test('conjuntos com ícones, filtro, limpeza e teclado acessível',async p=>{
   await open(p);const trigger=p.locator('#inventario-conjunto-botao');const menu=p.locator('#inventario-conjunto-lista');
   await trigger.click();assert(await menu.isVisible());
   const fervor=menu.locator('[data-set="set_fervor"]');await fervor.scrollIntoViewIfNeeded();
   await p.waitForFunction(()=>document.querySelector('[data-set="set_fervor"] img').naturalWidth>0);
   assert((await fervor.locator('img').getAttribute('src')).endsWith('/set_might.webp'));
   const tabCenters=await p.locator('#inventario-tipos button>img').evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return r.y+r.height/2}));
   assert(Math.max(...tabCenters)-Math.min(...tabCenters)<1);
   const choice=menu.locator('[data-set]:not([data-set=""])').first();const key=await choice.getAttribute('data-set');
   const label=await choice.innerText();assert.equal(await choice.locator('img').count(),1);
   await choice.locator('img').evaluate(img=>img.complete&&img.naturalWidth>0?Promise.resolve():new Promise((resolve,reject)=>{img.addEventListener('load',resolve,{once:true});img.addEventListener('error',()=>reject(new Error('Ícone de conjunto não carregou')),{once:true});}));
   await choice.click();assert(await menu.isHidden());assert.equal(await p.locator('#inventario-conjunto').inputValue(),key);
   assert((await trigger.innerText()).includes(label));assert.equal(await trigger.locator('img').count(),1);
   const allowed=inventory.filter(piece=>piece.set===key).map(piece=>piece.key);
   const visible=await cards(p).evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
   assert.equal(visible.length,Math.min(56,allowed.length));
   assert.equal(new Set(visible).size,visible.length,'o filtro não pode duplicar cartões');
   assert(visible.every(id=>allowed.includes(id)));
   await trigger.press('ArrowDown');assert.equal(await menu.locator('[aria-selected="true"]').evaluate(e=>e===document.activeElement),true);
   await p.keyboard.press('Home');await p.keyboard.press('Enter');assert.equal(await p.locator('#inventario-conjunto').inputValue(),'');
   await trigger.press('ArrowDown');await p.keyboard.press('Escape');assert(await menu.isHidden());assert(await trigger.evaluate(e=>e===document.activeElement));
   await trigger.click();await p.locator('#inventario-busca').click();assert(await menu.isHidden());
   await trigger.click();await menu.locator(`[data-set="${key}"]`).click();await p.locator('#inventario-limpar').click();assert((await trigger.innerText()).includes('Todos'));
   await p.setViewportSize({width:390,height:844});await trigger.click();const box=await menu.boundingBox();assert(box.x>=0&&box.x+box.width<=391);await p.keyboard.press('Escape');
   await trigger.click();await menu.locator(`[data-set="${key}"]`).click();await p.evaluate(()=>trocarIdioma('en'));
   await p.waitForFunction(()=>document.querySelector('#inventario-conteudo').hidden===false&&document.querySelector('#inventario-conjunto-rotulo').textContent==='Set');
   assert.equal(await p.locator('#inventario-conjunto').inputValue(),key);assert.equal(await trigger.locator('img').count(),1);
  });
  await test('filtros de slot e localização, busca e limpeza',async p=>{
   await open(p);await p.locator('[data-slot="Ring"]').click();
   assert((await cards(p).first().getAttribute('aria-label')).startsWith('Anel'));
   await p.locator('#inventario-local').selectOption('free');
   const allowed=inventory.filter(piece=>piece.slot==='Ring'&&!(piece.equipado??piece.portador?.nome)).map(piece=>piece.key);
   const visible=await cards(p).evaluateAll(nodes=>nodes.map(n=>n.dataset.key));
   assert.equal(visible.length,Math.min(56,allowed.length));
   assert.equal(new Set(visible).size,visible.length);
   assert(visible.every(id=>allowed.includes(id)),'só anéis livres do arquivo devem aparecer');
   if(allowed.length)assert((await p.locator('#inventario-detalhe').innerText()).includes('Não equipado'));
   else assert(await p.locator('.inventario-vazio').first().isVisible());
   // Exercita também o estado vazio, mesmo quando o export possui peças livres.
   await p.locator('#inventario-busca').fill('sem resultado de teste xyz');
   await p.waitForFunction(()=>document.querySelectorAll('#inventario-grade .inventario-item').length===0);
   assert(await p.locator('.inventario-vazio').first().isVisible());
   await p.locator('#inventario-limpar').click();
   assert.equal(await p.locator('#inventario-local').inputValue(),'');
   assert.equal(await p.locator('#inventario-busca').inputValue(),'');
   await p.locator('#inventario-busca').fill('Mercedes');
   await p.waitForFunction(()=>document.querySelector('#inventario-detalhe').innerText.includes('Mercedes'));
   assert((await cards(p).first().getAttribute('aria-label')).includes('Mercedes'));
  });
  await test('filtros reaproveitam cartões e seleção altera somente duas marcações',async p=>{
   await open(p);const result=await p.evaluate(()=>{
    const grid=document.getElementById('inventario-grade'),detail=document.getElementById('inventario-detalhe'),order=document.getElementById('inventario-ordem');
    const originalNodes=[...grid.children];const normalize=String.prototype.normalize;let normalizations=0;
    String.prototype.normalize=function(...args){normalizations++;return normalize.apply(this,args)};
    try{order.value='enhance';order.dispatchEvent(new Event('change'));order.value='level';order.dispatchEvent(new Event('change'));}finally{String.prototype.normalize=normalize;}
    const reused=[...grid.children].every((n,i)=>n===originalNodes[i]);
    const observer=new MutationObserver(()=>{});observer.observe(grid,{subtree:true,attributes:true,childList:true});
    grid.children[1].click();const selectionChanges=observer.takeRecords().length;
    const unchangedDetail=detail.firstChild;grid.children[1].click();const repeatChanges=observer.takeRecords().length;
    order.dispatchEvent(new Event('change'));const sameFilterChanges=observer.takeRecords().length;observer.disconnect();
    return {reused,normalizations,selectionChanges,repeatChanges,sameFilterChanges,detailRetained:detail.firstChild===unchangedDetail};
   });
   assert(result.reused);assert(result.normalizations<=2);assert.equal(result.selectionChanges,2);assert.equal(result.repeatChanges,0);assert.equal(result.sameFilterChanges,0);assert(result.detailRetained);
  });
  await test('voltar ao inventário preserva seleção, quantidade carregada e rolagem',async p=>{
   await open(p);await p.locator('#inventario-mais').click();await cards(p).nth(60).click();
   const key=await p.locator('#inventario-detalhe').getAttribute('data-key');const scroll=await p.locator('#inventario-grade').evaluate(e=>e.scrollTop);assert(scroll>0);
   await p.evaluate(()=>trocarGuia('samuh'));await p.locator('.samuh-heroi').first().waitFor();await p.goBack();
   await p.locator('#inventario-conteudo:not([hidden])').waitFor();assert.equal(await cards(p).count(),112);
   assert.equal(await p.locator('#inventario-detalhe').getAttribute('data-key'),key);assert(Math.abs(await p.locator('#inventario-grade').evaluate(e=>e.scrollTop)-scroll)<=1);
   await p.evaluate(()=>trocarIdioma('en'));await p.waitForFunction(()=>document.querySelector('#inventario-detalhe').innerText.includes('Set:'));
   assert.equal(await cards(p).count(),112);assert.equal(await p.locator('#inventario-detalhe').getAttribute('data-key'),key);assert(Math.abs(await p.locator('#inventario-grade').evaluate(e=>e.scrollTop)-scroll)<=1);
  });
  await test('novo snapshot invalida a busca, a ordenação e a ficha em cache',async p=>{
   // Só o endereço sem ?v= é conferido de novo: com versão ele aponta sempre
   // para o mesmo arquivo, e a página deixou de pedi-lo a cada minuto.
   await p.route('**/*',r=>r.request().resourceType()!=='document'?r.fallback():r.fetch().then(async res=>r.fulfill({response:res,body:(await res.text()).replace(/(data-snapshot-url="[^"?]*)\?v=[^"]*"/,'$1"')})));
   let data=JSON.parse(JSON.stringify(fixture));await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:data}));await open(p);
   const key=await p.locator('#inventario-detalhe').getAttribute('data-key');const index=Number(key.split(':')[1]);
   data.equipamentos[index].main_stat={type:'att',value:777};data.equipamentos[index].nome='Peça atualizada';data.equipamentos[index].substats=[{type:'speed',value:29}];
   await p.evaluate(async()=>{const now=Date.now;Date.now=()=>now()+61000;try{await SamuhEquipamentos.mostrar()}finally{Date.now=now}});
   assert((await p.locator('.inventario-principal').innerText()).includes('777'));assert((await p.locator('#inventario-detalhe h3').innerText()).includes('Peça atualizada'));
   await p.locator('#inventario-subatributo-1').selectOption('speed');assert((await keys(p)).includes(key));
   await p.locator('#inventario-busca').fill('peca atualizada');await p.waitForFunction(()=>document.querySelectorAll('#inventario-grade button').length===1);
   assert.equal(await cards(p).first().getAttribute('data-key'),key);
  });
  await test('inventário novo inclui peça livre, imagem embutida e texto seguro',async p=>{await p.route('**/static/samuh-builds.json*',r=>r.fulfill({json:fixture}));await open(p);assert.equal(await cards(p).count(),7);await p.locator('#inventario-local').selectOption('free');assert.equal(await cards(p).count(),1);assert((await p.locator('#inventario-detalhe').innerText()).includes('Não equipado'));assert.equal(await p.locator('#unsafe').count(),0);assert((await p.locator('#inventario-detalhe h3').innerText()).includes('<img'));assert((await cards(p).first().locator('.samuh-item-icone').getAttribute('src')).startsWith('data:image/png;base64,'));await p.waitForFunction(()=>document.querySelector('#inventario-grade .samuh-item-icone').naturalWidth>0);await p.evaluate(()=>trocarIdioma('en'));await p.waitForFunction(()=>document.querySelector('#inventario-conteudo').hidden===false&&document.querySelector('#inventario-detalhe').innerText.includes('Unequipped'));assert((await cards(p).first().getAttribute('aria-label')).startsWith('Ring'));});
  await test('erro recupera com nova tentativa e troca de aba não revela resposta antiga',async p=>{let fail=true;await p.route('**/static/samuh-builds.json*',r=>fail?r.fulfill({status:503,body:'offline'}):r.fulfill({json:original}));await p.goto(base+'/#samuh/equipamentos');await p.locator('#inventario-estado button').waitFor();fail=false;await p.locator('#inventario-estado button').click();await p.locator('#inventario-conteudo:not([hidden])').waitFor();await p.evaluate(()=>trocarGuia('inicio'));assert(await p.locator('#painel-samuh-equipamentos').evaluate(e=>e.classList.contains('oculto')));});
  await test('navegação do menu e voltar preservam a aba de builds',async p=>{await open(p);await p.evaluate(()=>trocarGuia('samuh'));await p.locator('.samuh-heroi').first().waitFor();await p.goBack();await p.locator('#inventario-conteudo:not([hidden])').waitFor();assert.equal(new URL(p.url()).pathname,'/samuh/equipamentos');await p.locator('#btn-samuh-menu').click();await p.locator('[data-g="samuh-equipamentos"]').click();assert.equal(await p.locator('[data-g="samuh-equipamentos"]').getAttribute('aria-pressed'),'true');});
  await test('celular sem recorte horizontal, seleção e tradução reversível',async p=>{await p.setViewportSize({width:390,height:844});await open(p);assert(await p.evaluate(()=>document.querySelector('main').scrollWidth<=innerWidth+1));await cards(p).nth(3).click();await p.evaluate(()=>trocarIdioma('en'));await p.waitForFunction(()=>document.querySelector('#inventario-conteudo').hidden===false&&document.querySelector('#inventario-detalhe').innerText.includes('Set:'));await p.evaluate(()=>trocarIdioma('pt'));await p.waitForFunction(()=>document.querySelector('#inventario-conteudo').hidden===false&&document.querySelector('#inventario-detalhe').innerText.includes('Conjunto de'));await p.screenshot({path:'scratch/samuh-inventario-mobile.png',fullPage:true});});
 }finally{await browser.close()}console.log(passed+' testes de inventário passaram.');
})().catch(e=>{console.error(e);process.exitCode=1});
