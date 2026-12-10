// Regressões da aba de Ferramentas (static/tools.js e optimizer-config.js):
// bônus reimportados, painel preso em "Buscando", herói fantasma, inventário
// que some sem quota, modal do GvG e mensagens de erro.
//   NODE_PATH=<pasta com playwright> SITE_TEST_URL=http://127.0.0.1:18711 node tests/test_tools_browser.cjs
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json=(r,d,status=200)=>r.fulfill({status,contentType:'application/json',body:JSON.stringify(d)});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const slots=['Weapon','Helm','Armor','Necklace','Ring','Boot'];

function montarArquivo(bonusAtk,copias=['ran-1','achates-1']) {
  const a={heroes:[],items:[]};
  copias.forEach((owner,copy)=>{
    a.heroes.push({name:owner.startsWith('ran')?'Ran':'Achates',id:owner,bonusAtk:owner==='ran-1'?bonusAtk:0});
    slots.forEach((gear,i)=>a.items.push({id:`${owner}-${gear}`,gear,ingameEquippedId:owner,
      set:i<4?'SpeedSet':'HealthSet',level:90,enhance:15,
      main:{type:['Attack','Health','Defense','CriticalHitDamagePercent','AttackPercent','Speed'][i],value:[525,2835,310,70,65,45][i]},
      substats:[{type:'Speed',value:12+copy},{type:'HealthPercent',value:15},{type:'CriticalHitChancePercent',value:10}]}));
  });
  return a;
}
const arquivo=montarArquivo(100);
const anexo=(a,nome='fixture.json')=>({name:nome,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(a))});

(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||'msedge'});
 let passed=0;
 async function test(name,run,{init,idioma}={}){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});const p=await context.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(15000);
  await p.route('**/api/status',r=>json(r,{online:false}));await p.route('**/api/live',r=>json(r,{online:null}));
  if(idioma) await p.addInitScript(l=>{try{localStorage.setItem('idioma',l);}catch{}},idioma);
  if(init) await p.addInitScript(init);
  try {await run(p);assert.deepEqual(errors,[]);passed++;console.log('OK',name);}finally{await context.close();}
 }
 async function abrir(p,hash='#otimizador'){
  await p.goto(base+'/'+hash,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.herois?.length>0&&typeof window.inicializarModuloFerramentas==='function');
  if(hash==='#otimizador') await p.locator('#filtro-spd-min').waitFor();
  await p.waitForFunction(hash=>document.querySelector('#painel-'+hash.slice(1)).getAttribute('aria-busy')==='false',hash);
 }
 async function importar(p,a,contem='12'){
  // o aviso da importação é o sinal de que o arquivo foi lido (o selo pode já mostrar o mesmo número)
  await p.evaluate(()=>{document.querySelector('#app-toast').textContent='';});
  await p.locator('#otim-input-arquivo').setInputFiles(anexo(a));
  await p.waitForFunction(t=>document.querySelector('#app-toast').textContent.length>0&&document.querySelector('#otim-inv-badge').textContent.includes(t),contem);
 }
 async function select(p,hero){await p.locator('#otim-heroi-busca').fill(hero);await p.locator('#otim-heroi-busca').press('Enter');await p.waitForFunction(hero=>document.querySelector('#otim-heroi-busca').value===(window.nomeHeroi?window.nomeHeroi(hero):hero),hero);}
 const toast=p=>p.locator('#app-toast').textContent();
 try{
  // 1 ---------------------------------------------------------------------
  await test('reimportar um export novo atualiza os bônus do herói, mas o que o jogador editou fica',async p=>{
    await abrir(p);await importar(p,montarArquivo(100));await select(p,'Ran');
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'100');
    // mudar um filtro grava a configuração inteira (era aí que os 14 bônus congelavam)
    await p.locator('#filtro-spd-min').fill('200');await p.locator('#filtro-spd-min').press('Tab');
    await importar(p,montarArquivo(500));
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'500');
    assert.equal(await p.locator('#filtro-spd-min').inputValue(),'200');
    // o que foi digitado à mão sobrevive a outra importação
    await p.locator('details:has(#otim-bonus-grid) > summary').click();
    await p.locator('#otim-bonus-hp').fill('777');await p.locator('#otim-bonus-hp').press('Tab');
    await importar(p,montarArquivo(900));
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'900');
    assert.equal(await p.locator('#otim-bonus-hp').inputValue(),'777');
    // e no F5
    await p.reload({waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.herois?.length>0&&document.querySelector('#filtro-spd-min'));
    await select(p,'Ran');
    assert.equal(await p.locator('#otim-bonus-hp').inputValue(),'777');
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'900');
  });
  // 2 ---------------------------------------------------------------------
  await test('busca cancelada por um filtro que não reinicia devolve o painel ao estado normal',async p=>{
    await abrir(p);await importar(p,arquivo);await select(p,'Ran');
    await p.route('**/api/otimizador/buscar',r=>json(r,{ok:true,id:'abc',estado:'executando'},202));
    await p.route('**/api/otimizador/buscas/abc',r=>{
      if(r.request().method()==='DELETE')return json(r,{ok:true});
      return json(r,{ok:true,estado:'executando',progresso:{avaliadas:1234,segundos:1}});
    });
    await p.locator('#otim-btn-calcular').click();await p.locator('#otim-progresso').waitFor();
    assert(await p.locator('#otim-btn-calcular').isDisabled());
    // um main de colar que o inventário não tem: a estimativa fica "ruim" e a busca não recomeça
    const valor=await p.locator('#otim-main-necklace option').evaluateAll(os=>os.map(o=>o.value).find(v=>v&&v!=='cri_dmg'&&v!=='chd'&&!/dmg|damage/i.test(v)));
    assert(valor);
    // a caixa visível é a lista de marcar; o <select multiple> escondido é o dado
    await p.locator('.otim-multi[data-para="otim-main-necklace"] .otim-multi-botao').click();
    await p.locator(`.otim-multi[data-para="otim-main-necklace"] input[value="${valor}"]`).check();
    await p.waitForFunction(()=>document.querySelector('#otim-estimativa').classList.contains('ruim'));
    await sleep(1000);
    assert.equal(await p.locator('#otim-progresso').count(),0);
    assert(!(await p.locator('#otim-resultados').innerText()).includes('combinações avaliadas'));
    assert(await p.locator('#otim-btn-calcular').isEnabled());
    assert(await p.locator('#otim-resultados').innerText());
  });
  // 3 ---------------------------------------------------------------------
  await test('texto que não bate com nenhum herói não calcula o herói anterior',async p=>{
    await abrir(p);await importar(p,arquivo);await select(p,'Ran');
    let pedidos=0;
    await p.route('**/api/otimizador/buscar',r=>{pedidos++;return json(r,{ok:false,erro:'nao devia'},400);});
    await p.locator('#otim-heroi-busca').fill('zzzzqqq');
    await p.locator('#otim-btn-calcular').click();
    await sleep(700);
    assert.equal(pedidos,0);
    assert(/Nenhum personagem corresponde a "zzzzqqq"/.test(await toast(p)),await toast(p));
    assert.equal(await p.locator('#otim-heroi-busca').inputValue(),'zzzzqqq');
    assert(/Selecione um personagem/.test(await p.locator('#otim-heroi-elemento').textContent()));
    assert((await p.locator('#otim-inv-badge').textContent()).includes('12'));
    // o inventário e a configuração continuam ali: escolher o herói de novo funciona
    await select(p,'Ran');
    assert.equal(await p.locator('#otim-bonus-atk').inputValue(),'100');
  });
  await test('sair do campo com texto sem correspondência tira o herói',async p=>{
    await abrir(p);await importar(p,arquivo);await select(p,'Ran');
    let pedidos=0;
    await p.route('**/api/otimizador/buscar',r=>{pedidos++;return json(r,{ok:false},400);});
    await p.locator('#otim-heroi-busca').fill('zzzzqqq');await p.locator('#otim-heroi-busca').blur();
    await sleep(500);
    await p.locator('#otim-btn-calcular').click();await sleep(400);
    assert.equal(pedidos,0);
  });
  // 4 ---------------------------------------------------------------------
  const quotaItens=()=>{const orig=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
    if(k==='e7_meu_inventario_local')throw new DOMException('cheio','QuotaExceededError');return orig.call(this,k,v);};};
  await test('sem quota: avisa que não coube e mantém o inventário ao sair da aba e voltar',async p=>{
    await abrir(p);await importar(p,arquivo);
    const t=await toast(p);
    assert(t.includes('⚠️')&&t.includes('não couberam'),t);
    assert(!t.includes('✅'),t);
    assert(/Não salvo/.test(await p.locator('#otim-drop-sub').textContent()));
    await p.evaluate(()=>{location.hash='#gvg';});
    await p.waitForFunction(()=>!document.querySelector('#painel-gvg').classList.contains('oculto'));
    await p.evaluate(()=>{location.hash='#otimizador';});
    await p.waitForFunction(()=>!document.querySelector('#painel-otimizador').classList.contains('oculto'));
    await sleep(300);
    assert((await p.locator('#otim-inv-badge').textContent()).includes('12'),await p.locator('#otim-inv-badge').textContent());
    // e ainda dá para calcular com ele: o pedido leva as 12 peças
    let enviado=null;
    await p.route('**/api/otimizador/buscar',r=>{enviado=JSON.parse(r.request().postData());return json(r,{ok:false,erro:'teste'},400);});
    await select(p,'Ran');await p.locator('#otim-btn-calcular').click();
    for(let i=0;i<40&&!enviado;i++)await sleep(50);
    assert.equal(enviado?.itens?.length,12);
  },{init:quotaItens});
  await test('sem quota, em inglês, o aviso sai em inglês',async p=>{
    await abrir(p);await importar(p,arquivo);
    const t=await toast(p);
    assert(t.includes('did not fit')&&!t.includes('couberam'),t);
  },{init:quotaItens,idioma:'en'});
  await test('itens gravam mas heróis não: volta o par antigo, sem herói velho ligado a itens novos',async p=>{
    await abrir(p);await importar(p,arquivo);
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('e7_meu_inventario_local')).length),12);
    await p.evaluate(()=>{window.__quebrarHerois=true;});
    await importar(p,montarArquivo(100,['ran-1']),'6');
    const t=await toast(p);
    assert(t.includes('⚠️')&&!t.includes('✅'),t);
    // continua o par antigo inteiro (12 itens e os heróis dele), nunca 6 itens novos com heróis antigos
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('e7_meu_inventario_local')).length),12);
    assert.equal(await p.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('e7_meus_herois_local')||'{}')).length>0),true);
  },{init:()=>{const orig=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){
    if(window.__quebrarHerois&&k==='e7_meus_herois_local')throw new DOMException('cheio','QuotaExceededError');return orig.call(this,k,v);};}});
  // 5 ---------------------------------------------------------------------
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
  // 6 ---------------------------------------------------------------------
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
  // 7 ---------------------------------------------------------------------
  await test('atributo principal aceita mais de um por acessório e o limpar desmarca',async p=>{
    await abrir(p);await importar(p,arquivo);await select(p,'Ran');
    const pedidos=[];
    await p.route('**/api/otimizador/buscar',r=>{pedidos.push(JSON.parse(r.request().postData()||'{}'));return json(r,{ok:true,id:'m1',estado:'executando'},202);});
    await p.route('**/api/otimizador/buscas/m1',r=>json(r,{ok:true,estado:'executando',progresso:{avaliadas:1,segundos:1}}));
    const caixa=p.locator('.otim-multi[data-para="otim-main-necklace"]');
    assert.equal(await caixa.locator('.otim-multi-resumo').innerText(),'Qualquer');
    await caixa.locator('.otim-multi-botao').click();
    assert(await caixa.locator('.otim-multi-lista').isVisible());
    const valores=await caixa.locator('input').evaluateAll(es=>es.map(e=>e.value).slice(0,2));
    assert.equal(valores.length,2);
    for(const v of valores) await caixa.locator(`input[value="${v}"]`).check();
    assert(await caixa.locator('.otim-multi-lista').isVisible(),'a lista fica aberta enquanto marca');
    const resumo=await caixa.locator('.otim-multi-resumo').innerText();
    assert(/ \+1$/.test(resumo),resumo);
    // com todos marcados, as três colunas seguem do mesmo tamanho
    const todos=await caixa.locator('input').evaluateAll(es=>es.map(e=>e.value));
    for(const v of todos) await caixa.locator(`input[value="${v}"]`).check();
    const larguras=await p.locator('.otim-mains-grid > .meta-field').evaluateAll(es=>es.map(e=>Math.round(e.getBoundingClientRect().width)));
    assert(Math.max(...larguras)-Math.min(...larguras)<=1,String(larguras));
    for(const v of todos) if(!valores.includes(v)) await caixa.locator(`input[value="${v}"]`).uncheck();
    assert.deepEqual(await p.evaluate(()=>lerMainsPorSlot()),{Necklace:valores});
    await p.keyboard.press('Escape');
    assert(!(await caixa.locator('.otim-multi-lista').isVisible()));
    await p.locator('#otim-btn-calcular').click();
    for(let i=0;i<40&&!pedidos.length;i++) await sleep(100);
    assert.deepEqual(pedidos.at(-1).mains_por_slot,{Necklace:valores});
    await p.locator('#otim-limpar-mains').click();
    assert.equal(await caixa.locator('.otim-multi-resumo').innerText(),'Qualquer');
    assert.equal(await caixa.locator('input:checked').count(),0);
    assert.deepEqual(await p.evaluate(()=>lerMainsPorSlot()),{});
  });
  console.log(`${passed} testes de interface das ferramentas passaram.`);
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
