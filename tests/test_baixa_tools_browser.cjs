// Regressões de prioridade baixa em static/tools.js, static/arena.js e
// static/spine-stage.js: HTML sem escape, rótulos de elemento, respostas
// antigas sobrescrevendo novas (GvG e Garo), estimativa do otimizador que
// ignorava os filtros de dono, descarte por valor inválido sem rótulo, falha
// de rede guardada para sempre na Arena, hora da partida em UTC e palco que
// saía pelo teto preso em "Carregando animação…".
//   NODE_PATH=<pasta com playwright> SITE_TEST_URL=http://127.0.0.1:18711 node tests/test_baixa_tools_browser.cjs
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const base=process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json=(r,d,status=200)=>r.fulfill({status,contentType:'application/json',body:JSON.stringify(d)});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const slots=['Weapon','Helm','Armor','Necklace','Ring','Boot'];
const mains=['Attack','Health','Defense','CriticalHitDamagePercent','AttackPercent','Speed'];

// Ran sem Bota; Achates com as seis. A Bota de Achates é a única do inventário.
function inventarioSemBotaDoRan() {
  const a={heroes:[{name:'Ran',id:'ran-1'},{name:'Achates',id:'achates-1'}],items:[]};
  for(const [owner,lista] of [['ran-1',slots.slice(0,5)],['achates-1',slots]]) {
    lista.forEach(gear=>{
      const i=slots.indexOf(gear);
      a.items.push({id:`${owner}-${gear}`,gear,ingameEquippedId:owner,set:'SpeedSet',level:90,enhance:15,
        main:{type:mains[i],value:[525,2835,310,70,65,45][i]},
        substats:[{type:'Speed',value:12},{type:'HealthPercent',value:15}]});
    });
  }
  return a;
}

(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.TEST_BROWSER||'msedge'});
 let passed=0;
 async function test(name,run,{init,idioma}={}){
  const context=await browser.newContext({viewport:{width:1440,height:1000}});const p=await context.newPage();
  const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(20000);
  await p.route('**/api/status',r=>json(r,{online:false}));await p.route('**/api/live',r=>json(r,{online:null}));
  if(idioma) await p.addInitScript(l=>{try{localStorage.setItem('idioma',l);}catch{}},idioma);
  if(init) await p.addInitScript(init);
  try {await run(p);assert.deepEqual(errors,[]);passed++;console.log('OK',name);}finally{await context.close();}
 }
 async function abrir(p,hash){
  await p.goto(base+'/'+hash,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.herois?.length>0);
  if(['#gvg','#otimizador'].includes(hash)) await p.waitForFunction(()=>typeof window.inicializarModuloFerramentas==='function');
  if(hash==='#otimizador') await p.locator('#filtro-spd-min').waitFor();
  if(['#gvg','#otimizador'].includes(hash)) await p.waitForFunction(hash=>document.querySelector('#painel-'+hash.slice(1)).getAttribute('aria-busy')==='false',hash);
 }
 try{
  // 1 ---------------------------------------------------------------------
  await test('GvG: efeito, buff e motivo da ordem de abertura saem como texto',async p=>{
    await p.route('**/api/gvg/counters**',r=>json(r,{ok:true,rta:{partidas:10,temporada:'<i id="xss-temporada">S</i>',gerado_em:1,
      trios:[{herois:['Ran','Achates','Rhan'],counter:1,sinergia:1,encontros:5,
        abertura:[{heroi:'Ran',lado:'ataque',ordem:1,pc:50,amostra:3,
          skill:{nome:'Golpe',indice:1,recarga:2,buff:['<img id="xss-buff" src="x">'],debuff:['<img id="xss-debuff" src="x">'],
            efeitos:['<img id="xss-efeito" src="x">'],motivo:'<img id="xss-motivo" src="x">'}}]}]}}));
    await abrir(p,'#gvg');await p.locator('#gvg-slot-0').waitFor();
    await p.evaluate(()=>{feEstado.gvgDefesa=['Ran','Achates','Rhan'];return buscarCountersDefesaAtual();});
    await p.locator('.ordem-skill-motivo').waitFor();
    assert.equal(await p.locator('[id^="xss-"]').count(),0,'HTML do servidor virou elemento');
    assert.equal(await p.locator('.ordem-skill-motivo').textContent(),'<img id="xss-motivo" src="x">');
    assert.equal(await p.locator('.chip.buff').textContent(),'+ <img id="xss-buff" src="x">');
    assert.match(await p.locator('.gvg-faixa-origem').textContent(),/<i id="xss-temporada">S<\/i>/);
  });
  // 2 ---------------------------------------------------------------------
  await test('Otimizador: conjunto, retrato de origem e descarte inválido',async p=>{
    await abrir(p,'#otimizador');await p.locator('#otim-resultados').waitFor({state:'attached'});
    // retrato de quem perde a peça: o ícone vai escapado no src
    const retrato=await p.evaluate(()=>{
      window.herois.push({nome:'Zz Teste Escape',icone:'x.png" data-xss="1',codigo:'zz'});
      const caixa=document.createElement('div');
      caixa.innerHTML=otimOrigemDaPecaHTML({equipadoPor:'Zz Teste Escape'},false,false);
      window.herois.pop();
      const img=caixa.querySelector('img');
      return {xss:img.getAttribute('data-xss'),src:img.getAttribute('src')};
    });
    assert.deepEqual(retrato,{xss:null,src:'x.png" data-xss="1'});
    // nome de conjunto e o motivo novo de descarte
    await p.evaluate(()=>renderizarBusca({ordenar_por:'cp',
      builds:[{rank:1,stats:{cp:1000,active_sets:['<img id="xss-set" src="x">']},items:[]}],
      busca:{exaustiva:true,segundos:1,avaliadas:1,descartes:{invalido:3,travado:2}}},null));
    await p.locator('.tag-set').first().waitFor();
    assert.equal(await p.locator('#xss-set').count(),0);
    assert.equal(await p.locator('.tag-set').first().textContent(),'<img id="xss-set" src="x">');
    assert.match(await p.locator('#otim-resultados').textContent(),/3 com valores inválidos no arquivo/);
    await p.evaluate(()=>trocarIdioma('en'));
    await p.evaluate(()=>renderizarBusca(otimUltimaBusca.resultado,null));
    assert.match(await p.locator('#otim-resultados').textContent(),/3 with invalid values in the file/);
  });
  // 3 ---------------------------------------------------------------------
  await test('Ferramentas: gelo e terra têm os mesmos nomes do resto do site',async p=>{
    await abrir(p,'#otimizador');
    assert.deepEqual(await p.evaluate(()=>['fire','ice','wind','light','dark'].map(rotuloElemento)),
      ['Fogo','Gelo','Terra','Luz','Trevas']);
    await p.evaluate(()=>trocarIdioma('en'));
    assert.deepEqual(await p.evaluate(()=>['fire','ice','wind','light','dark'].map(rotuloElemento)),
      ['Fire','Ice','Earth','Light','Dark']);
  });
  // 4 ---------------------------------------------------------------------
  await test('GvG: resposta antiga das defesas populares não sobrescreve a nova',async p=>{
    let corrida=false,n=0,liberar;const portao=new Promise(r=>{liberar=r;});
    await p.route('**/api/gvg/defesas**',async r=>{
      if(!corrida) return json(r,{ok:true,defesas:[{heroes:['Ran','Achates','Rhan'],total_battles:5}]});
      if(++n===1){await portao;return json(r,{ok:true,defesas:[{heroes:['Ran','Achates','Rhan'],total_battles:111}]});}
      await json(r,{ok:true,defesas:[{heroes:['Ran','Achates','Rhan'],total_battles:222}]});
      setTimeout(liberar,150);
    });
    await abrir(p,'#gvg');
    await p.waitForFunction(()=>document.querySelector('#gvg-defesas-populares')?.textContent.includes('5 relatos'));
    corrida=true;
    await p.evaluate(()=>Promise.all([carregarDefesasGvG(),carregarDefesasGvG()]));
    const texto=await p.locator('#gvg-defesas-populares').textContent();
    assert(texto.includes('222')&&!texto.includes('111'),texto);
  });
  // 5 ---------------------------------------------------------------------
  await test('Garo: trocar de período depressa termina no último período pedido',async p=>{
    let corrida=false,liberar;const portao=new Promise(r=>{liberar=r;});
    const dados=ss=>({ok:true,dados:{totais:{skystones:ss},eficiencia:{},serie_temporal:[],sessoes:[]}});
    await p.route('**/api/garo/stats?*',async r=>{
      const periodo=new URL(r.request().url()).searchParams.get('periodo');
      if(!corrida) return json(r,dados(5));
      if(periodo==='7d'){await portao;return json(r,dados(111));}
      await json(r,dados(222));setTimeout(liberar,150);
    });
    // A aba do Garo está bloqueada na navegação (#garo volta ao início), mas o
    // painel e o carregador continuam na página: chama direto.
    await p.goto(base+'/#otimizador',{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>typeof carregarGaroAnalytics==='function'&&!!document.querySelector('#garo-kpi-ss'));
    await p.evaluate(()=>carregarGaroAnalytics('7d'));
    assert.equal(await p.locator('#garo-kpi-ss').textContent(),'5');
    corrida=true;
    await p.evaluate(()=>Promise.all([carregarGaroAnalytics('7d'),carregarGaroAnalytics('30d')]));
    assert.equal(await p.locator('#garo-kpi-ss').textContent(),'222');
  });
  // 6 ---------------------------------------------------------------------
  await test('Otimizador: a estimativa respeita heróis protegidos e peças equipadas',async p=>{
    await abrir(p,'#otimizador');
    await p.evaluate(()=>{document.querySelector('#app-toast').textContent='';});
    await p.locator('#otim-input-arquivo').setInputFiles({name:'inv.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(inventarioSemBotaDoRan()))});
    await p.waitForFunction(()=>document.querySelector('#app-toast').textContent.length>0);
    await p.locator('#otim-heroi-busca').fill('Ran');await p.locator('#otim-heroi-busca').press('Enter');
    await p.waitForFunction(()=>document.querySelector('#otim-heroi-busca').value===(window.nomeHeroi?window.nomeHeroi('Ran'):'Ran'));
    const aviso=p.locator('#otim-estimativa');
    await p.waitForFunction(()=>/combina/.test(document.querySelector('#otim-estimativa').textContent));
    // a única Bota é de Achates: protegê-lo esvazia o slot, como no servidor
    await p.locator('details:has(#otim-proteger-herois) > summary').click();
    await p.locator('#otim-proteger-herois').selectOption(['Achates']);
    await p.waitForFunction(()=>document.querySelector('#otim-estimativa').classList.contains('ruim'));
    assert.match(await aviso.textContent(),/Sem nenhuma peça para/);
    await p.locator('#otim-proteger-herois').selectOption([]);
    await p.waitForFunction(()=>!document.querySelector('#otim-estimativa').classList.contains('ruim'));
    // sem usar peças equipadas em outros heróis, idem
    await p.locator('#otim-check-equipados').uncheck();
    await p.waitForFunction(()=>document.querySelector('#otim-estimativa').classList.contains('ruim'));
    assert.match(await aviso.textContent(),/Sem nenhuma peça para/);
    // "manter as atuais" com peças equipadas: o produto vira 1 em cada slot do Ran
    await p.locator('#otim-check-equipados').check();
    await p.locator('#otim-check-manter').check();
    await p.waitForFunction(()=>/\(1 × 1 × 1 × 1 × 1 × 1\)/.test(document.querySelector('#otim-estimativa').textContent));
  });
  // 7 ---------------------------------------------------------------------
  await test('Arena: falha ao baixar as poses não fica guardada até recarregar',async p=>{
    let chamadas=0;
    await p.route('**/static/builds-media.json*',async r=>{
      if(++chamadas===1) return r.abort('failed');
      await r.continue();
    });
    await abrir(p,'#explorador');
    await p.locator('.arena-spotlight').first().waitFor();
    for(let i=0;i<50&&chamadas<1;i++) await sleep(100);
    await sleep(300);   // a primeira (abortada) já voltou como falha
    assert.equal(chamadas,1);
    await p.locator('.arena-spotlight').first().click();
    await p.locator('#arena-exp-tab-overview').waitFor();
    await p.waitForFunction(()=>(document.querySelector('.exp-topo .arte')?.getAttribute('src')||'').includes('builds_pose_'));
    assert(chamadas>=2,'não houve nova tentativa');
  });
  // 8 ---------------------------------------------------------------------
  await test('Arena: hora da partida no Ritmo Recente sai em São Paulo',async p=>{
    await p.route(/\/api\/jogador\/[^/?]+\?/,async r=>{
      const resposta=await r.fetch();const d=await resposta.json();
      if(d.match_history?.length) d.match_history[0].datetime='2026-08-22 01:30:00.0';
      await r.fulfill({response:resposta,json:d});
    });
    await abrir(p,'#jogador/world_eu/Samuhrado');
    await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
    const pilula=p.locator('.arena-recent-pill.is-last');
    await pilula.waitFor();
    // 01:30 UTC do dia 22 é 22:30 do dia 21 em São Paulo
    assert.match(await pilula.getAttribute('title'),/^21\/08 22:30 · /);
    await p.evaluate(()=>trocarIdioma('en'));
    await p.waitForFunction(()=>/^08\/21 22:30 · /.test(document.querySelector('.arena-recent-pill.is-last')?.title||''));
  });
  // 9 ---------------------------------------------------------------------
  await test('Palco: o que sai pelo teto mostra a arte estática',async p=>{
    await p.addInitScript(()=>{
      window.spine={SpinePlayer:class {
        // nunca chama success nem error: todo palco fica carregando
        constructor() { this.stopRendering=()=>{}; this.startRendering=()=>{}; }
      }};
    });
    await p.route('**/static/animations.json*',r=>json(r,{rigs:{teste:{animacoes:['idle']}},por_heroi:{c5112:'teste'}}));
    await p.goto(base+'/#inicio',{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>!!window.PalcoSpine);
    const estados=await p.evaluate(async()=>{
      await window.PalcoSpine.carregarManifesto();
      for(let i=0;i<4;i++) document.body.appendChild(window.PalcoSpine.montar({codigo:'c5112',prefixo:'pz'+i,arte:'/static/x-teste.png',nome:'Teste'}));
      return [0,1,2,3].map(i=>{
        const c=document.querySelector('.pz'+i);
        return {estado:c.dataset.estado,arte:!!c.querySelector('.pz'+i+'-arte'),carregando:!!c.querySelector('.pz'+i+'-carregando'),busy:c.getAttribute('aria-busy')};
      });
    });
    assert.deepEqual(estados[0],{estado:'estatico',arte:true,carregando:false,busy:'false'});
    for(const e of estados.slice(1)) assert.equal(e.estado,'carregando');
  });
  console.log(`\n${passed} testes passaram`);
 } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exit(1);});
