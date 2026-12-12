// Runs against the isolated test server (tests/test_site.py). The rich account fixture is
// mocked inside this browser only; it never replaces the public Samuh file.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const output = path.resolve('scratch/builds-game-browser');
fs.mkdirSync(output, {recursive:true});
const order = ['atk','def','hp','spd','chc','chd','eff','efr'];
const formatStats = stats => order.map((key,i) => i>3 ? Number(stats[key]).toFixed(1)+'%' : String(Math.round(stats[key])));

(async()=>{
  // A ficha rica sai de cache/taka-builds.json, gerado a partir do export da
  // conta do dono (pelo e7/e7_taka_builds.py). Num clone sem
  // esse arquivo o teste pula em vez de falhar.
  if(!fs.existsSync('cache/taka-builds.json')){
    console.log('PULADO: sem cache/taka-builds.json (vem do e7/e7_taka_builds.py).');
    return;
  }
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  try {
    const ctx = await browser.newContext({viewport:{width:1440,height:1000}});
    const page = await ctx.newPage();
    const errors=[]; page.on('pageerror', e=>errors.push(e.message));
    let snapshotRequests=0, releaseCatalog;
    const snapshotStarted=new Promise(resolve=>{releaseCatalog=resolve;});
    page.on('request',request=>{
      if (new URL(request.url()).pathname==='/static/samuh-builds.json') {
        snapshotRequests++; releaseCatalog();
      }
    });
    let parallelLoad=false;
    await page.route('**/api/herois',async route=>{
      let timer;
      await Promise.race([snapshotStarted,new Promise(resolve=>{timer=setTimeout(resolve,1000);})]);
      clearTimeout(timer);
      parallelLoad=snapshotRequests>0;
      await route.continue();
    });
    await page.route('**/static/spine-player.js?*',async r=>{
      const response=await r.fetch();
      await r.fulfill({response,body:(await response.text())+`\n;(()=>{
        const Original=spine.SpinePlayer;
        window.playersDeTeste=[];
        spine.SpinePlayer=function(node,config){const p=new Original(node,config);playersDeTeste.push(p);return p;};
        spine.SpinePlayer.prototype=Original.prototype;
      })();`});
    });
    await page.route('**/api/status',r=>r.fulfill({json:{online:false}}));
    await page.route('**/api/live',r=>r.fulfill({json:{online:null}}));
    assert.equal((await ctx.request.get(base+'/api/interno/builds-taka')).status(),404);
    const snapshot=JSON.parse(fs.readFileSync('cache/taka-builds.json','utf8'));
    await page.route('**/static/samuh-builds.json*',r=>r.fulfill({json:snapshot}));
    // O passo de atualização mais abaixo só vale para o endereço sem ?v=: com
    // versão ele aponta sempre para o mesmo arquivo e não é pedido de novo.
    // Fica aqui porque as trocas de endereço seguintes não recarregam a página.
    await page.route('**/*',r=>r.request().resourceType()!=='document'?r.fallback():r.fetch().then(async res=>r.fulfill({response:res,body:(await res.text()).replace(/(data-snapshot-url="[^"?]*)\?v=[^"]*"/,'$1"')})));
    await page.goto(base+'/#samuh');
    await page.locator('.samuh-heroi').first().waitFor();
    assert(parallelLoad,'Snapshot starts before a slow catalog finishes');
    assert.equal(snapshotRequests,1,'Prefetch and page rendering share one request');
    await page.unroute('**/api/herois');
    assert.equal(await page.locator('#samuh-titulo').innerText(),'Samuh');
    await page.evaluate(()=>{window.gridCardBefore=document.querySelector('.samuh-heroi[data-nome="Ran"]');});
    await page.locator('#samuh-busca').fill('Rhan');
    await page.waitForFunction(()=>document.querySelectorAll('.samuh-heroi').length===1);
    await page.locator('#samuh-busca').fill('');
    await page.waitForFunction(()=>document.querySelectorAll('.samuh-heroi').length===window.herois.length);
    assert(await page.evaluate(()=>window.gridCardBefore===document.querySelector('.samuh-heroi[data-nome="Ran"]')),'Search reuses the same card and portrait');
    await page.evaluate(()=>{
      document.querySelector('main').scrollTop=800;
      window.gridScrollBefore=document.querySelector('main').scrollTop;
      document.querySelector('.samuh-heroi[data-nome="Ran"]').click();
    });
    await page.locator('#samuh-heroi-titulo').waitFor();
    await page.locator('#samuh-voltar').click();
    assert(await page.evaluate(()=>document.querySelector('main').scrollTop===window.gridScrollBefore),'Back restores the catalog scroll position');
    assert(await page.evaluate(()=>document.activeElement===window.gridCardBefore),'Back returns keyboard focus to the selected card');
    await page.locator('#samuh-disponibilidade').selectOption('com');
    await page.waitForFunction(n=>document.querySelectorAll('.samuh-heroi').length===n,snapshot.resumo.personagens_com_build);
    await page.locator('.samuh-heroi[data-nome="Adventurer Ras"]').click();
    await page.locator('.samuh-palco-vivo').waitFor({timeout:30000});
    await page.evaluate(()=>document.fonts.ready);
    const ras=Object.values(snapshot.personagens).find(h=>h.nome==='Adventurer Ras').copias[0];
    assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(ras.atributos_referencia));
    assert.equal(await page.locator('.samuh-elenco-heroi').count(),snapshot.resumo.personagens_com_build);
    assert.equal(await page.locator('.samuh-elenco-heroi[aria-current=true]').getAttribute('data-nome'),'Adventurer Ras');
    assert.equal(await page.locator('.samuh-slot').count(),6);
    assert.equal(await page.locator('.samuh-imprint-grau').textContent(),ras.imprint?.grau||'Não informado');
    assert.equal(await page.locator('.samuh-nome-pt').count(),0,'PT has no English subtitle');
    assert.equal(await page.locator('.samuh-estrela').count(),ras.estrelas);
    assert.equal(await page.locator('.samuh-estrela[data-desperta=true]').count(),ras.despertar||0);
    assert.equal(await page.locator('.samuh-tela-imprint').getAttribute('data-modo'),ras.imprint?.modo||'desconhecido');
    assert.equal(await page.locator('.samuh-peca').count(),0,'Collapsed item list does not create hidden cards');
    if (!ras.artefatos?.length) {
      assert.equal(await page.locator('.samuh-slot-artefato-ausente').innerText(),'Artefato não informado');
      assert.equal(await page.locator('.samuh-conta-extras').count(),0);
    }
    const box=await page.locator('.samuh-ficha-jogo').boundingBox();
    assert(box.height>600 && box.height<1000,'Roster must scroll independently, not stretch the hero scene');
    await page.screenshot({path:path.join(output,'personagem-jogo-desktop.png')});
    const actualImages=ras.pecas.filter(p=>p.imagem&&snapshot.imagens[p.imagem]).length;
    assert.equal(await page.locator('.samuh-slot .samuh-item-icone').count(),actualImages);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.samuh-slot .samuh-item-icone')).every(i=>i.complete&&i.naturalWidth>0));
    if (ras.artefatos?.length) {
      const scroll=await page.locator('main').evaluate(e=>e.scrollTop);
      await page.locator('button.samuh-slot-artefato').click();
      await page.locator('#samuh-peca-dialogo[open] .samuh-artefato-nome').waitFor();
      await page.waitForFunction(()=>playersDeTeste.at(-1).stopRequestAnimationFrame);
      assert((await page.locator('.samuh-artefato-nome').innerText()).includes(ras.artefatos[0].nome_pt||ras.artefatos[0].nome));
      await page.screenshot({path:path.join(output,'artefato-local-dialogo.png')});
      await page.keyboard.press('Escape');
      await page.waitForFunction(()=>!playersDeTeste.at(-1).stopRequestAnimationFrame);
      assert(await page.locator('button.samuh-slot-artefato').evaluate(e=>e===document.activeElement));
      assert.equal(await page.locator('main').evaluate(e=>e.scrollTop),scroll,'Artifact details do not move the hero page');
    }
    const firstSlot=page.locator('button.samuh-slot').first();
    await firstSlot.click();
    await page.locator('#samuh-peca-dialogo[open]').waitFor();
    assert.equal(await page.locator('.samuh-ficha-principal strong').textContent(),String(ras.pecas[0].main_stat.value));
    await page.screenshot({path:path.join(output,'equipamento-jogo.png')});
    await page.keyboard.press('Escape');
    assert(await firstSlot.evaluate(e=>e===document.activeElement),'Dialog returns focus to equipment');
    await page.locator('.samuh-lista-pecas > summary').click();
    await page.locator('.samuh-peca').last().waitFor();
    assert.equal(await page.locator('.samuh-peca').count(),6);
    await page.locator('.samuh-lista-pecas > summary').click();
    await page.locator('.samuh-lista-pecas > summary').click();
    assert.equal(await page.locator('.samuh-peca').count(),6,'Reopening does not duplicate cards');
    await page.locator('.samuh-lista-pecas > summary').click();
    for (const width of [1024,768,390,320]) {
      await page.setViewportSize({width,height:844});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert(await page.evaluate(()=>document.querySelector('main').scrollWidth<=innerWidth),'No page overflow at '+width);
      const scene=await page.locator('.samuh-cena').boundingBox();
      const slots=await page.locator('.samuh-slot').evaluateAll(es=>es.map(e=>({x:e.getBoundingClientRect().x,right:e.getBoundingClientRect().right})));
      assert(slots.every(s=>s.x>=scene.x-1&&s.right<=scene.x+scene.width+1),'All slots inside scene at '+width);
      assert(await page.locator('.samuh-ficha-linha').evaluateAll(es=>es.every(e=>{
        const label=e.querySelector('dt').getBoundingClientRect(), value=e.querySelector('dd').getBoundingClientRect();
        return label.right<=value.left+1 && value.right<=e.getBoundingClientRect().right+1;
      })),'Stats remain readable without overlapping at '+width);
      assert.equal(await page.locator('.samuh-slot').count(),6);
      if (width===390) {
        await page.screenshot({path:path.join(output,'personagem-jogo-mobile.png')});
        await page.locator('.samuh-ficha-stats').scrollIntoViewIfNeeded();
        await page.screenshot({path:path.join(output,'atributos-jogo-mobile.png')});
      }
    }
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('.samuh-elenco-busca').fill('zzzzzz');
    assert.equal(await page.locator('.samuh-elenco-heroi:visible').count(),0);
    assert(await page.locator('.samuh-elenco-vazio').isVisible());
    const alternate=Object.values(snapshot.personagens).find(h=>h.nome!=='Adventurer Ras'&&h.copias.some(c=>c.pecas.length)).nome;
    await page.evaluate(()=>{ window.rosterBefore=document.querySelector('.samuh-elenco'); });
    await page.locator('.samuh-elenco-busca').fill(alternate);
    const target=page.locator('.samuh-elenco-heroi:visible').first();
    assert.equal(await target.getAttribute('data-nome'),alternate);
    await target.click();
    await page.waitForFunction(nome=>document.querySelector('.samuh-elenco-heroi[aria-current=true]')?.dataset.nome===nome,alternate);
    assert.equal(await page.locator('.samuh-elenco-busca').inputValue(),alternate);
    assert(await page.evaluate(()=>window.rosterBefore===document.querySelector('.samuh-elenco')),'Hero navigation reuses the roster');
    await page.evaluate(()=>{ window.stageBefore=document.querySelector('.samuh-palco'); });
    await page.locator('.samuh-elenco-heroi[aria-current=true]').click();
    assert(await page.evaluate(()=>window.stageBefore===document.querySelector('.samuh-palco')),'Clicking the selected hero does not rebuild the animation');
    await page.goBack();
    await page.locator('#samuh-heroi-titulo').filter({hasText:'Ras Aventureiro'}).waitFor();
    await page.evaluate(()=>trocarIdioma('en'));
    await page.locator('.samuh-elenco-busca[placeholder="Search heroes"]').waitFor();
    assert.equal(await page.locator('#samuh-heroi-titulo').innerText(),'Adventurer Ras');
    assert(!(await page.evaluate(()=>window.rosterBefore===document.querySelector('.samuh-elenco'))),'Changing language refreshes cached labels');
    await page.evaluate(()=>trocarIdioma('pt'));
    await page.locator('.samuh-elenco-busca[placeholder="Buscar personagem"]').waitFor();
    const partialAwaken=Object.values(snapshot.personagens).find(h=>h.copias[0]?.estrelas===6&&h.copias[0]?.despertar===5&&h.copias[0]?.pecas.length);
    if (partialAwaken) {
      await page.locator('.samuh-elenco-busca').fill(partialAwaken.nome);
      await page.locator('.samuh-elenco-heroi:visible').first().click();
      await page.waitForFunction(n=>document.querySelector('.samuh-elenco-heroi[aria-current=true]')?.dataset.nome===n,partialAwaken.nome);
      await page.locator('.samuh-palco-vivo').waitFor({timeout:30000});
      assert.equal(await page.locator('.samuh-estrela[src$="img_cm_icon_star_j.webp"]').count(),5);
      assert.equal(await page.locator('.samuh-estrela[src$="img_cm_icon_star.webp"]').count(),1);
      await page.locator('.samuh-elenco-busca').fill('');
      await page.screenshot({path:path.join(output,'despertar-capturado.png')});
    }
    const muwi=Object.values(snapshot.personagens).find(h=>h.nome==='Muwi')?.copias[0];
    if (muwi?.imprint?.contabilizado) {
      await page.evaluate(()=>Samuh.restaurar('Muwi'));
      if (muwi.base_status === 'capturada') {
        const levelLabel=(muwi.nivel===muwi.nivel_maximo?'Nv. Máx.':`Nv. ${muwi.nivel}`)+`/${muwi.nivel_maximo}`;
        assert.equal(await page.locator('.samuh-tela-nivel strong').textContent(),levelLabel);
        assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(muwi.atributos_referencia));
        for (const [i,key] of ['atk','def','hp'].entries()) {
          const gain=muwi.atributos_referencia[key]-muwi.atributos_base[key];
          const label=page.locator('.samuh-ficha-linha').nth(i).locator('.samuh-ficha-ganho');
          if (gain>0) assert.equal(await label.textContent(),'▲'+gain);
          else assert.equal(await label.count(),0);
        }
      }
      assert.equal(await page.locator('.samuh-tela-imprint .samuh-extra-rotulo').textContent(),'Imprint próprio');
      assert.equal(await page.locator('.samuh-imprint-grau').textContent(),muwi.imprint.grau);
      assert.equal(await page.locator('.samuh-imprint-bonus').textContent(),`Eficácia +${muwi.imprint.atributo.value}%`);
      assert.equal((await page.locator('.samuh-ficha-total').allTextContents())[6],Number(muwi.atributos_referencia.eff).toFixed(1)+'%');
      await page.locator('.samuh-palco-vivo').waitFor({timeout:30000});
      await page.screenshot({path:path.join(output,'muwi-imprint-atualizado.png')});
      if (await page.locator('.samuh-copia').count()>1) {
        const playerCount=await page.evaluate(()=>{
          window.copyCanvasBefore=document.querySelector('.samuh-palco canvas');
          return playersDeTeste.length;
        });
        await page.locator('.samuh-copia').nth(1).click();
        assert(await page.evaluate(()=>window.copyCanvasBefore===document.querySelector('.samuh-palco canvas')),'Copy changes preserve the canvas');
        assert.equal(await page.evaluate(()=>playersDeTeste.length),playerCount,'No new WebGL player for a different copy');
        assert(await page.locator('.samuh-copia').nth(1).evaluate(e=>document.activeElement===e),'Selected copy keeps keyboard focus');
        const second=Object.values(snapshot.personagens).find(h=>h.nome==='Muwi').copias[1];
        assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(second.atributos_referencia));
        await page.locator('.samuh-copia').first().click();
        assert.equal(await page.evaluate(()=>playersDeTeste.length),playerCount);
        assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(muwi.atributos_referencia));
        await page.evaluate(()=>{window.copyPanelBefore=document.querySelector('.samuh-ficha-jogo');});
        await page.locator('.samuh-copia').first().click();
        assert(await page.evaluate(()=>window.copyPanelBefore===document.querySelector('.samuh-ficha-jogo')),'Clicking the active copy does not redraw');
      }
    }
    const exclusiveHero=Object.values(snapshot.personagens).find(h=>h.nome==='Cermia'&&h.copias[0]?.exclusivo);
    if (exclusiveHero) {
      await page.evaluate(name=>Samuh.restaurar(name),exclusiveHero.nome);
      const copy=exclusiveHero.copias[0];
      assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(copy.atributos_referencia));
      const tile=page.locator('.samuh-slot-exclusivo');
      assert.equal(await tile.count(),1);
      assert.equal(await page.locator('.samuh-slot').count(),6,'EE does not replace one of the six gear slots');
      await page.locator('.samuh-palco-vivo').waitFor({timeout:30000});
      await page.waitForFunction(()=>Array.from(document.querySelectorAll('.samuh-exclusivo-icone')).every(i=>i.complete&&i.naturalWidth>0));
      await page.screenshot({path:path.join(output,'cermia-exclusivo.png')});
      await tile.click();
      const dialog=page.locator('#samuh-peca-dialogo[open]');
      await dialog.waitFor();
      assert((await dialog.innerText()).includes(`Opção de habilidade ${copy.exclusivo.opcao_habilidade}`));
      assert((await dialog.locator('.samuh-artefato-atributos').innerText()).includes(String(copy.exclusivo.atributos[0].value)));
      await page.waitForFunction(()=>playersDeTeste.at(-1).stopRequestAnimationFrame);
      await page.screenshot({path:path.join(output,'exclusivo-dialogo.png')});
      await page.keyboard.press('Escape');
      assert(await tile.evaluate(e=>e===document.activeElement));
      await page.waitForFunction(()=>!playersDeTeste.at(-1).stopRequestAnimationFrame);
      await tile.click();
      await page.evaluate(()=>{window.playerLeaving=playersDeTeste.at(-1);trocarGuia('inicio');});
      await page.waitForFunction(()=>!document.querySelector('#samuh-peca-dialogo').open);
      assert(await page.evaluate(()=>playerLeaving.stopRequestAnimationFrame),'Leaving the page stops its animation');
      assert(await page.evaluate(()=>playerLeaving.context.gl.isContextLost()),'Leaving releases the WebGL context');
      await page.evaluate(()=>trocarGuia('samuh'));
      await page.locator('.samuh-palco-vivo').waitFor({timeout:30000});
    }
    // Gear/empty copies and long names must share one frame at each viewport.
    const equippedNames=Object.values(snapshot.personagens).filter(h=>h.copias.some(c=>c.pecas.length)).map(h=>h.nome);
    const additional=await page.evaluate(codes=>{
      const longest=[...herois].sort((a,b)=>(b.nome_pt||b.nome).length-(a.nome_pt||a.nome).length)[0];
      const absent=herois.find(h=>!codes.includes(h.nome));
      return [longest?.nome,absent?.nome].filter(Boolean);
    },Object.values(snapshot.personagens).map(h=>h.nome));
    const layoutCases=[...new Set([...equippedNames,...additional])];
    const layoutReport=[];
    for (const width of [1920,1440,1024,768,390,320]) {
      await page.setViewportSize({width,height:1000});
      let frameSize;
      for (const name of layoutCases) {
        await page.evaluate(name=>Samuh.restaurar(name),name);
        const geometry=await page.locator('.samuh-ficha-jogo').evaluate(frame=>{
          const f=frame.getBoundingClientRect(),s=frame.querySelector('.samuh-cena').getBoundingClientRect();
          const [left,right]=Array.from(frame.querySelectorAll('.samuh-slots')).map(e=>e.getBoundingClientRect());
          const artifact=frame.querySelector('.samuh-slot-artefato')?.getBoundingClientRect();
          const exclusive=frame.querySelector('.samuh-slot-exclusivo')?.getBoundingClientRect();
          return {width:f.width,height:f.height,sceneHeight:s.height,
            left:left.left-s.left,right:s.right-right.right,
            gearInside:left.top>=s.top&&left.bottom<=s.bottom&&right.top>=s.top&&right.bottom<=s.bottom,
            artifactInside:!artifact||artifact.top>=s.top,
            exclusiveInside:!exclusive||(exclusive.left>=s.left&&exclusive.right<=s.right&&exclusive.top>=s.top),
            exclusiveSeparate:!exclusive||!artifact||exclusive.right<=artifact.left};
        });
        const size=[geometry.width,geometry.height];
        if (frameSize) assert.deepEqual(size,frameSize,`Same panel size for ${name} at ${width}`);
        else frameSize=size;
        assert(geometry.left>=7&&Math.abs(geometry.left-geometry.right)<1,`Equipment symmetrically inset for ${name} at ${width}`);
        assert(geometry.gearInside&&geometry.artifactInside,`Equipment stays inside the scene for ${name} at ${width}`);
        assert(geometry.exclusiveInside&&geometry.exclusiveSeparate,`EE is inside the scene, beside the artifact for ${name} at ${width}`);
      }
      layoutReport.push({viewport:width,panel:frameSize,heroes:layoutCases.length});
    }
    fs.writeFileSync(path.join(output,'panel-layout.json'),JSON.stringify(layoutReport,null,2));
    await page.setViewportSize({width:1440,height:1000});
    await page.evaluate(()=>Samuh.restaurar('Vildred'));
    const beforeCopy=await page.locator('.samuh-ficha-jogo').boundingBox();
    await page.locator('.samuh-copia').last().click();
    const afterCopy=await page.locator('.samuh-ficha-jogo').boundingBox();
    assert.equal(afterCopy.height,beforeCopy.height,'An empty duplicate does not resize the panel');
    await page.evaluate(()=>Samuh.restaurar('Adventurer Ras'));
    const beforeNotes=await page.locator('.samuh-ficha-jogo').boundingBox();
    await page.locator('.samuh-notas-atributos summary').click();
    assert.equal((await page.locator('.samuh-ficha-jogo').boundingBox()).height,beforeNotes.height,'Expanded notes do not resize the panel');
    await page.locator('#samuh-voltar').click();
    await page.locator('#samuh-grade-view').waitFor();
    assert(!(await page.locator('#painel-samuh').evaluate(e=>e.classList.contains('samuh-ficha-aberta'))));
    assert(await page.locator('#samuh-resumo').isVisible());

    // Browser-only fixture for a capture containing artifact, imprint and icons;
    // the user's account file is never written to satisfy this test.
    const enriched=structuredClone(snapshot);
    const ran=Object.values(enriched.personagens).find(h=>h.nome==='Ran').copias[0];
    ran.pecas=structuredClone(ras.pecas);
    ran.imprint={grau:'SSS',modo:'proprio',atributo:{type:'coop',value:7},contabilizado:true};
    ran.bonus_imprint={dac:7};
    ran.estrelas=6; ran.despertar=5;
    ran.artefatos=[{nome:'Test artifact',nome_pt:'Artefato de teste',icone:'/assets/icons/img_cm_icon_star.webp',nivel:15,atributos:[{type:'Attack',value:147},{type:'Health',value:224}]}];
    ran.atributos_referencia={atk:3447,def:829,hp:10546,spd:237,chc:85,chd:233,eff:11,efr:15};
    enriched.imagens={...enriched.imagens,test:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/pkAAAAASUVORK5CYII='};
    ran.pecas.forEach(p=>p.imagem='test');
    await page.route('**/static/samuh-builds.json*',r=>r.fulfill({json:enriched}));
    await page.goto(base+'/#samuh/Ran');
    await page.reload(); // A hash-only navigation keeps the previous snapshot cache.
    await page.locator('.samuh-slot-artefato-icone').waitFor();
    assert.equal(await page.locator('.samuh-imprint-grau').textContent(),'SSS');
    assert.equal(await page.locator('.samuh-tela-imprint .samuh-extra-rotulo').textContent(),'Imprint próprio');
    assert.equal(await page.locator('.samuh-imprint-bonus').innerText(),'Chance Atq em Dupla +7%');
    assert.equal(await page.locator('.samuh-ficha-total').last().innerText(),'10.0%');
    assert.equal(await page.locator('.samuh-estrela').count(),6);
    assert.equal(await page.locator('.samuh-estrela[src$="img_cm_icon_star_j.webp"]').count(),5);
    assert.equal(await page.locator('.samuh-estrela[src$="img_cm_icon_star.webp"]').count(),1);
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.samuh-estrela')).every(i=>i.complete&&i.naturalWidth>0));
    assert.equal(await page.locator('.samuh-nome-pt').count(),0);
    await page.screenshot({path:path.join(output,'estrelas-imprint.png')});
    assert.equal(await page.locator('.samuh-slot-artefato .samuh-slot-enhance').innerText(),'+15');
    assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(ran.atributos_referencia));
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.samuh-slot .samuh-item-icone')).every(i=>i.complete&&i.naturalWidth>0));
    assert.equal(await page.locator('.samuh-slot .samuh-item-icone').count(),6);
    await page.locator('.samuh-slot-artefato').click();
    assert(await page.locator('#samuh-peca-dialogo[open] .samuh-conta-extras').isVisible());
    assert.equal(await page.locator('.samuh-artefato-nivel').innerText(),'+15');
    await page.keyboard.press('Escape');
    await page.locator('button.samuh-slot').first().click();
    assert.equal(await page.locator('#samuh-peca-dialogo .samuh-item-icone').count(),1);
    assert.equal(await page.locator('#samuh-peca-dialogo .samuh-ficha-aviso').count(),0);
    await page.keyboard.press('Escape');
    await page.setViewportSize({width:390,height:844});
    await page.locator('.samuh-slot-artefato').scrollIntoViewIfNeeded();
    await page.locator('.samuh-slot-artefato').click();
    assert(await page.locator('#samuh-peca-dialogo[open] .samuh-conta-extras').isVisible());
    await page.keyboard.press('Escape');
    // Revalidate the snapshot in an already-open tab. No disk/account mutation.
    const withoutGear=structuredClone(enriched);
    const refreshedRan=Object.values(withoutGear.personagens).find(h=>h.nome==='Ran').copias[0];
    refreshedRan.pecas=[];
    refreshedRan.artefatos=[];
    refreshedRan.atributos_referencia=null;
    await page.unroute('**/static/samuh-builds.json*');
    await page.route('**/static/samuh-builds.json*',r=>r.fulfill({json:withoutGear}));
    await page.evaluate(()=>{
      window.rosterBeforeRefresh=document.querySelector('.samuh-elenco');
      window.nowBeforeRefresh=Date.now;
      Date.now=()=>window.nowBeforeRefresh()+61000;
    });
    await page.evaluate(()=>Samuh.mostrar());
    await page.waitForFunction(()=>!document.querySelector('.samuh-elenco-heroi[data-nome="Ran"]'));
    assert(await page.locator('.samuh-slot-artefato-ausente').isVisible());
    assert(!(await page.evaluate(()=>window.rosterBeforeRefresh===document.querySelector('.samuh-elenco'))));
    await page.evaluate(()=>{Date.now=window.nowBeforeRefresh;});
    await page.unroute('**/static/samuh-builds.json*');
    await page.goto(base+'/#samuh/Adventurer%20Ras');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('#samuh-heroi-titulo').waitFor();
    const publicSnapshot=JSON.parse(fs.readFileSync('static/samuh-builds.json','utf8'));
    assert.equal(await page.locator('.samuh-elenco-heroi').count(),publicSnapshot.resumo.personagens_com_build);
    assert.equal(await page.locator('#samuh-titulo').innerText(),'Samuh');
    const publicRas=Object.values(publicSnapshot.personagens).find(h=>h.nome==='Adventurer Ras').copias[0];
    assert.deepEqual((await page.locator('.samuh-ficha-total').allTextContents()).slice(0,8),formatStats(publicRas.atributos_referencia));
    // Desde o export de 31/10/2026 o arquivo público também traz artefato,
    // exclusivo e imprint: a ficha mostra exatamente o que veio nele.
    assert.equal(await page.locator('button.samuh-slot-artefato,.samuh-slot-exclusivo').count(),
      (publicRas.artefatos||[]).length+(publicRas.exclusivo?1:0));
    assert.equal(await page.locator('.samuh-imprint-grau').textContent(),publicRas.imprint?.grau||'Não informado');
    await page.waitForLoadState('networkidle');
    assert.equal((await ctx.request.get(base+'/api/interno/builds-taka')).status(),404);
    assert.deepEqual(errors,[]);
    await ctx.close();
    console.log('OK: public Samuh source, rich local fixture, current stats, roster/history, copy canvas reuse, dialog/focus, stable panel at 6 sizes, artifact/imprint/EE/icons and no JS errors.');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
