// Rode da raiz do projeto: node tests/test_builds_browser.cjs
// SITE_TEST_URL deve apontar para tests/test_site.py --serve. Dados e mídias sintéticos.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (r, d, status = 200) => r.fulfill({status, contentType:'application/json', body:JSON.stringify(d)});
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V0AAAAASUVORK5CYII=', 'base64');
const webm = fs.readFileSync(path.join(__dirname, 'test_fixtures/builds-scene.webm'));
const hero = (codigo = 'c5112') => ({
  portrait_url:'/assets/icons/portrait_c5112_su.png',
  efetivo:{avg_atk:2000,avg_def:1200,avg_hp:16000,avg_spd:240,avg_crit_rate:25,avg_crit_dmg:160,avg_eff:50,avg_res:40,sample_size:10},
  card:{
    set_combos:Array.from({length:6}, (_,i) => ({text:`Speed Set (${i+1})`,pct:60-i*5,pieces_by_set:[{name:'Speed Set',pieces:i+1}],icons:[]})),
    artifacts:[{code:'efr34',name:'Light and Darkness',nome_pt:'Luz e Trevas',pct:90,icon:'/assets/icons/arti_art0249.webp'}],
  },
  ficha:{codigo,elemento:'ice',papel:'ranger',raridade:5,status:{atk:993,hp:6002,def:611,spd:120,chc:.15,chd:1.5},
    habilidades:[{nome:'Pulso',texto:'Ataque.'},{nome:'Missão',texto:'Passiva.'},{nome:'Luz Perfurando o Fim',texto:'Ataque em área.',aprimoramentos:[{grau:1,campo:'enh_damage_dealt',valor:.05,nome:'de dano'}]}]},
});
const manifesto = {herois:{c5112:{pose:'c5112_1/pose.png',pose_local:'/assets/icons/builds_pose_c5112.webp',
  habilidades:[{arquivo:'c5112_1/skill_sk_c5112_3.webp',numero:3}],ilustracao:'c5112_1/intimacy.webp',
  artefatos:[{codigo:'efr34',nome:'Light and Darkness',nome_pt:'Luz e Trevas',raridade:5,arte:'_artifacts/art0249_fu.png',arte_local:'/assets/icons/arti_art0249.webp'}]}}};

(async () => {
  const browser = await chromium.launch({headless:true,channel:process.env.TEST_BROWSER || 'msedge'});
  let passou = 0;
  async function test(nome, executar, viewport={width:1280,height:900}) {
    const context = await browser.newContext({viewport});
    const p = await context.newPage(); p.setDefaultTimeout(10000);
    const erros = [], requisicoes = [];
    p.on('pageerror',e=>erros.push(e.message));
    p.on('request',r=>requisicoes.push(r.url()));
    await p.route('**/api/status',r=>json(r,{online:false}));
    await p.route('**/api/live',r=>json(r,{online:false}));
    await p.route('**/static/builds-media.json*',r=>json(r,manifesto));
    await p.route('**/api/heroi/Uncharted%20Pioneer%20Politis',r=>json(r,hero()));
    await p.route('**/api/heroi/Ran',r=>json(r,hero('sem-midia')));
    await p.route('https://e7codex.com/assets/**',r=>r.fulfill({contentType:'image/png',body:png}));
    const abrir = async () => {
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.locator('#builds-galeria').waitFor();
    };
    try { await executar(p, abrir, requisicoes); assert.deepEqual(erros,[]); console.log('OK',nome); passou++; }
    finally { await context.close(); }
  }
  try {
    await test('ilustração WebM carrega só ao clicar e libera o vídeo ao fechar',async(p,abrir,req)=>{
      await p.route('**/static/builds-media.json*',r=>json(r,{herois:{c5112:{...manifesto.herois.c5112,
        ilustracao:'c5112_1/intimacy.webm?v=123',ilustracao_tipo:'video',
        ilustracao_local:'/assets/icons/test-illustration.webm'}}}));
      await p.route('**/test-illustration.webm',r=>r.fulfill({contentType:'video/webm',body:webm}));
      await abrir();
      assert(!req.some(u=>u.includes('test-illustration.webm')));
      assert.equal(await p.locator('.builds-grupo-ilustracoes .builds-grupo-titulo').textContent(),'Ilustrações');
      await p.locator('.builds-grupo-ilustracoes button').click();
      await p.waitForFunction(()=>document.querySelector('#builds-midia-palco video')?.readyState>=2);
      const video = await p.locator('#builds-midia-palco video').elementHandle();
      assert(await video.evaluate(v=>v.controls && v.muted && v.playsInline));
      await p.keyboard.press('Escape');
      assert(await video.evaluate(v=>v.paused && !v.hasAttribute('src') && !v.isConnected));
      assert.equal(await p.locator('#builds-midia-palco video').count(),0);
    });
    await test('vídeo indisponível oferece nova tentativa e respeita movimento reduzido',async(p,abrir)=>{
      await p.emulateMedia({reducedMotion:'reduce'});
      await p.route('**/static/builds-media.json*',r=>json(r,{herois:{c5112:{...manifesto.herois.c5112,
        ilustracao:'c5112_1/intimacy.webm?v=123',ilustracao_tipo:'video'}}}));
      let tentativas=0;
      await p.route('**/intimacy.webm?*',r=>++tentativas===1?r.fulfill({status:503,body:''}):r.fulfill({contentType:'video/webm',body:webm}));
      await abrir(); await p.locator('.builds-grupo-ilustracoes button').click();
      await p.locator('#builds-midia-repetir').click();
      await p.waitForFunction(()=>document.querySelector('#builds-midia-palco video')?.readyState>=2);
      assert.equal(tentativas,2);
      assert(await p.locator('#builds-midia-palco video').evaluate(v=>v.paused && !v.autoplay));
      await p.evaluate(()=>trocarGuia('inicio'));
      assert.equal(await p.locator('#builds-midia-palco video').count(),0);
    });
    await test('falha no segundo palco não destrói o personagem do primeiro',async p=>{
      await p.addInitScript(()=>{
        window.palcosTeste=[];
        window.spine={SpinePlayer:class {
          constructor(container,opcoes) {
            window.palcosTeste.push(this);
            this.stopRendering=()=>{this.parado=true;}; this.startRendering=()=>{}; this.dispose=()=>{};
            if(window.palcosTeste.length===2) setTimeout(()=>opcoes.error(),0);
          }
        }};
      });
      await p.route('**/static/animations.json*',r=>json(r,{rigs:{teste:{animacoes:['idle']}},por_heroi:{c5112:'teste'}}));
      await p.goto(base+'/#inicio');
      await p.evaluate(async()=>{
        await window.PalcoSpine.carregarManifesto();
        for(const prefixo of ['teste-primeiro','teste-segundo']) {
          document.body.appendChild(window.PalcoSpine.montar({codigo:'c5112',prefixo,semArte:true}));
        }
      });
      await p.waitForFunction(()=>document.querySelector('.teste-segundo')?.dataset.estado==='estatico');
      assert.equal(await p.evaluate(()=>!!window.palcosTeste[0].parado),false);
      assert.equal(await p.evaluate(()=>!!window.palcosTeste[1].parado),true);
    });
    await test('mídias animadas só carregam ao clicar e Escape libera a imagem',async(p,abrir,req)=>{
      await abrir();
      assert.equal(req.filter(u=>u.includes('/skill_sk_') || u.includes('/intimacy.webp')).length,0);
      assert((await p.locator('#card-portrait').getAttribute('src')).includes('/assets/icons/builds_pose_'));
      await p.locator('#builds-midias button').first().click();
      await p.locator('#builds-midia-palco[aria-busy="false"] img').waitFor();
      assert(req.some(u=>u.includes('/skill_sk_c5112_3.webp')));
      await p.keyboard.press('Escape');
      await p.locator('#builds-visualizador').waitFor({state:'hidden'});
      assert.equal(await p.locator('#builds-midia-palco img').count(),0);
      assert.equal(await p.locator('#builds-midias button').first().evaluate(e=>e===document.activeElement),true);
    });
    await test('animação corresponde à S3 e continua acessível após mudar aprimoramento',async(p,abrir)=>{
      await abrir();
      assert.equal(await p.locator('#hab-lista .cx-skill').nth(0).locator('.builds-skill-video').count(),0);
      const s3 = p.locator('#hab-lista .cx-skill').nth(2);
      await s3.getByRole('button',{name:'Sem',exact:true}).click();
      assert.equal(await p.locator('#hab-lista .builds-skill-video').count(),1);
      await s3.locator('.builds-skill-video').click();
      assert.equal(await p.locator('#builds-midia-titulo').textContent(),'Luz Perfurando o Fim');
    });
    await test('traje alternativo troca o rig e o "Padrão" volta ao original',async p=>{
      // Traje não é pele dentro do rig: nenhum dos 453 rigs carrega dois
      // trajes. Cada traje é outro esqueleto, com atlas e textura próprios, e
      // trocar significa montar outro palco.
      await p.route('**/static/animations.json*',r=>json(r,{gerado_em:'t',
        rigs:{c5112:{animacoes:['idle'],peles:['normal'],x:0,y:0,largura:800,altura:1200},
              c5112_s01:{animacoes:['idle'],peles:['normal'],x:0,y:0,largura:800,altura:1200}},
        por_heroi:{c5112:'c5112'},
        skins:{c5112:[{rig:'c5112_s01',variante:'s01',nome:'Traje de Teste'}]}}));
      const rigsPedidos=[];
      await p.route(/\/assets\/spine\/.*\.json(\?|$)/,r=>{rigsPedidos.push(r.request().url());r.fulfill({status:404,body:''});});
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.locator('#detalhe .builds-palco').waitFor({state:'attached'});
      assert.deepEqual(await p.locator('.builds-traje').allTextContents(),['Padrão','Traje de Teste']);
      assert.equal(await p.locator('.builds-traje').first().getAttribute('aria-pressed'),'true');
      await p.locator('.builds-traje').nth(1).click();
      await p.waitForFunction(()=>document.querySelectorAll('.builds-traje')[1]?.getAttribute('aria-pressed')==='true');
      await p.waitForFunction(n=>performance.getEntriesByType('resource').some(r=>r.name.includes('c5112_s01')),null);
      assert.equal(await p.locator('.builds-traje').first().getAttribute('aria-pressed'),'false');
      await p.locator('.builds-traje').first().click();
      await p.waitForFunction(()=>document.querySelector('.builds-traje')?.getAttribute('aria-pressed')==='true');
    });
    await test('o visualizador congela o palco do cartão em vez de trocá-lo pela pose',async p=>{
      // O palco do cartão CONGELA enquanto o visualizador está aberto, em vez de
      // sair de cena. Trocar pelo retrato parado mudava tamanho e posição e
      // dava uma transição na volta; e desmontar sem tirar do DOM deixava um
      // canvas sem contexto, que pinta branco.
      await p.route('**/static/animations.json*',r=>json(r,{gerado_em:'t',
        rigs:{c5112:{animacoes:['idle'],peles:['normal'],x:0,y:0,largura:800,altura:1200}},
        por_heroi:{c5112:'c5112'}}));
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      const palco = p.locator('#detalhe .builds-palco');
      await palco.waitFor({state:'attached'});
      const caixa = () => palco.evaluate(e=>{const r=e.getBoundingClientRect();
        return [Math.round(r.width),Math.round(r.height),Math.round(r.left),Math.round(r.top)];});
      const antes = await caixa();
      await p.locator('.builds-ampliar').click();
      await p.locator('.builds-midia-cena-palco').waitFor({state:'attached'});
      assert.equal(await palco.count(),1,'o palco do cartão saiu do DOM');
      assert.deepEqual(await caixa(),antes,'o palco do cartão mudou de tamanho ou lugar');
      // O rig não existe no servidor de teste, então o palco daqui cai para o
      // estado estático; o que este teste garante é que ele não some nem se
      // mexe, que era o defeito. A troca visível pela pose é conferida no
      // painel real, onde o rig existe.
      await p.locator('#builds-midia-fechar').click();
      await p.waitForFunction(()=>!document.querySelector('.builds-midia-cena-palco'));
      assert.equal(await palco.count(),1);
      assert.deepEqual(await caixa(),antes);
    });
    await test('a barra do topo e o grau máximo do imprint respeitam a coluna',async(p,abrir)=>{
      // Dois defeitos que vieram da mesma classe `.topo`: a barra de trilha
      // usava a coluna de 1180 do public.css enquanto os cartões medem 1320, e
      // o grau SSS do imprint, que se chamava `.cx-grau.topo`, herdava o
      // `position: sticky` e o padding dessa barra.
      for (const [width,height] of [[1920,1000],[1500,900],[390,900]]) {
        await p.setViewportSize({width,height});
        await abrir();
        assert.equal(await p.evaluate(()=>{
          const cab=document.querySelector('#detalhe .card-heroi').getBoundingClientRect();
          const volta=document.querySelector('#detalhe .builds-voltar').getBoundingClientRect();
          return Math.round(volta.left-cab.left);
        }),0,`barra do topo fora da coluna em ${width}px`);
      }
      assert.equal(await p.locator('.cx-grau.topo').count(),0,'a classe `topo` voltou ao grau do imprint');
    });
    await test('com rig a pose não aparece; rig que falha a devolve; tudo some ao sair',async(p,abrir)=>{
      // Sem rig (o manifesto de teste não tem nenhum), a pose fica como está:
      // nenhum palco é montado e o cartão não muda de aparência.
      await p.route('**/static/animations.json*',r=>json(r,{rigs:{},por_heroi:{}}));
      await abrir();
      assert.equal(await p.locator('#detalhe .builds-palco').count(),0);
      assert.equal(await p.locator('.card-arte.builds-arte-animada').count(),0);
      assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('#card-portrait')).opacity),'1');
      // Com rig no manifesto, o palco é montado e a pose fica escondida.
      await p.unroute('**/static/animations.json*');
      await p.route('**/static/animations.json*',r=>json(r,{gerado_em:'t',
        rigs:{c5112:{animacoes:['idle'],peles:['normal'],x:0,y:0,largura:800,altura:1200}},
        por_heroi:{c5112:'c5112'}}));
      // Recarrega de verdade: o módulo do palco guarda o manifesto em memória e
      // trocar só o hash não o faria buscar de novo.
      await p.reload();
      // O título segue o idioma da tela (em pt, 'Politis Pioneira do Incerto');
      // o esperado sai do próprio site em vez de ficar fixo no nome em inglês.
      await p.waitForFunction(()=>document.getElementById('titulo')?.textContent===window.nomeHeroi('Uncharted Pioneer Politis'));
      // `attached` e não `visible`: o rig não existe no servidor de teste, então
      // o palco é montado e logo cai para o estado estático, sem nada dentro.
      await p.locator('#detalhe .builds-palco').waitFor({state:'attached'});
      // Rig que falha devolve a pose: o cartão não fica vazio.
      await p.waitForFunction(()=>document.querySelector('#detalhe .builds-palco')?.dataset.estado==='estatico');
      assert.equal(await p.locator('.card-arte.builds-arte-sem-pose').count(),0);
      // Sai do personagem: o palco vai junto, sem deixar canvas para trás.
      await p.locator('#voltar').click();
      await p.waitForFunction(()=>!document.querySelector('#detalhe .builds-palco'));
    });
    await test('arte e capa oferecem os dois tamanhos; a reserva remota vai sem srcset',async p=>{
      // A versão grande existe para tela de densidade dupla. Num monitor comum
      // ela é o dobro do necessário, então o par entra em srcset e o navegador
      // escolhe. Na arte remota de reserva o par não existe, e um candidato
      // quebrado apagaria a imagem inteira.
      const dois = {herois:{c5112:{...manifesto.herois.c5112,
        pose_local_1x:'/assets/icons/builds_pose_c5112_1x.webp',
        miniaturas:{'c5112_1/skill_sk_c5112_3.webp':'/assets/icons/builds_frame_c5112.webp'},
        miniaturas_1x:{'c5112_1/skill_sk_c5112_3.webp':'/assets/icons/builds_frame_c5112_1x.webp'}}}};
      await p.route('**/static/builds-media.json*',r=>json(r,dois));
      await p.route('**/assets/icons/**',r=>r.fulfill({contentType:'image/png',body:png}));
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.locator('#builds-galeria').waitFor();
      assert.equal(await p.locator('#card-portrait').getAttribute('srcset'),
        '/assets/icons/builds_pose_c5112_1x.webp 1x, /assets/icons/builds_pose_c5112.webp 2x');
      assert.equal(await p.locator('#builds-midias .builds-midia-fundo').first().getAttribute('srcset'),
        '/assets/icons/builds_frame_c5112_1x.webp 1x, /assets/icons/builds_frame_c5112.webp 2x');
      // A ilustração não tem par: capa única, sem srcset.
      assert.equal(await p.locator('#builds-midias .builds-midia-fundo').nth(1).getAttribute('srcset'),null);
      // Herói sem mídia nenhuma cai no retrato remoto, também sem srcset.
      await p.goto(base+'/#personagem/Ran');
      await p.locator('#card-portrait').waitFor();
      assert.equal(await p.locator('#card-portrait').getAttribute('srcset'),null);
    });
    await test('a capa do cartão é o quadro da animação; sem ele, a pose do herói',async(p,abrir)=>{
      // A capa nunca é o arquivo animado: ele tem de 1 a 2 MB e só desce no clique.
      const comQuadro = {herois:{c5112:{...manifesto.herois.c5112,
        miniaturas:{'c5112_1/skill_sk_c5112_3.webp':'/assets/icons/builds_frame_c5112.webp'}}}};
      await p.route('**/static/builds-media.json*',r=>json(r,comQuadro));
      await p.route('**/assets/icons/**',r=>r.fulfill({contentType:'image/png',body:png}));
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.locator('#builds-galeria').waitFor();
      const capas = p.locator('#builds-midias .builds-midia-cena');
      assert.equal(await capas.nth(0).getAttribute('data-quadro'),'1');
      assert.equal(await capas.nth(0).locator('.builds-midia-fundo').getAttribute('src'),'/assets/icons/builds_frame_c5112.webp');
      // A ilustração ficou de fora do mapa e cai na pose.
      assert.equal(await capas.nth(1).getAttribute('data-quadro'),null);
      assert.equal(await capas.nth(1).locator('.builds-midia-fundo').getAttribute('src'),'/assets/icons/builds_pose_c5112.webp');
      assert.equal(await p.locator('#builds-midia-palco img').count(),0);
    });
    await test('as duas partes da mesma habilidade ganham rótulos distintos',async p=>{
      // Trinta e dois heróis têm a S3 partida em dois ou três arquivos. Sem
      // numerar, a galeria mostrava o mesmo nome e o mesmo subtítulo repetidos.
      const partes = {herois:{c5112:{...manifesto.herois.c5112, habilidades:[
        {arquivo:'c5112_1/skill_sk_c5112_3_1.webp',numero:3},
        {arquivo:'c5112_1/skill_sk_c5112_3_2.webp',numero:3}]}}};
      await p.route('**/static/builds-media.json*',r=>json(r,partes));
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.locator('#builds-galeria').waitFor();
      assert.deepEqual((await p.locator('#builds-midias .builds-midia-texto small').allTextContents()).slice(0,2),
        ['Habilidade 3 · Parte 1/2','Habilidade 3 · Parte 2/2']);
      await p.locator('#builds-midias button').nth(1).click();
      await p.locator('#builds-midia-palco[aria-busy="false"] img').waitFor();
      assert((await p.locator('#builds-midia-palco img').getAttribute('src')).endsWith('skill_sk_c5112_3_2.webp'));
    });
    await test('filtros combinados recalculam as médias e podem ser limpos',async(p,abrir)=>{
      await p.route('**/api/heroi/Uncharted%20Pioneer%20Politis/builds',r=>json(r,{rows:[
        {atk:3000,def:1000,hp:15000,spd:250,chc:50,chd:170,eff:40,efr:60,sets:[{name:'Speed Set',pieces:1}],artifact:{code:'efr34'}},
        {atk:5000,sets:[{name:'Speed Set',pieces:2}],artifact:{code:'outro'}}]}));
      await abrir();
      await p.locator('.cl-sets').first().click();
      await p.locator('.cl-art').first().click();
      await p.waitForFunction(()=>document.querySelector('#card-linhas .cl-stat b').textContent==='3000');
      assert.equal(await p.locator('.cl-art').first().getAttribute('aria-pressed'),'true');
      await p.locator('#limpar-filtro-topo').click();
      assert.equal(await p.locator('#card-linhas .cl-stat b').first().textContent(),'2000');
      await p.locator('.builds-ranking-mais summary').click();
      assert(await p.locator('.cl-sets').nth(5).isVisible());
    });
    await test('mouse no artefato abre a prévia ao lado; sair, Esc e toque não deixam a janela aberta',async(p,abrir)=>{
      let pedidos=0;
      await p.route('**/api/codex/artefato/efr34*',r=>{pedidos++;json(r,{codigo:'efr34',nome:'Light and Darkness',nome_pt:'Luz e Trevas',
        raridade:5,classe:'common',arte:'/assets/icons/arti_art0249.webp',icone:'',icone_alt:'',
        efeito:'Aumenta o ataque em **{{variable}}**.',valores:[[0.01,0.02]],
        status:{base:{att:12,max_hp:60},nivel30:{att:156,max_hp:780}},selos:{efeitos:[],buff:[],debuff:[]},
        heroi:{codigo:'c1156',nome:'Albedo',icone:'/assets/icons/rosto_c1156.webp'}});});
      await abrir();
      const linha=p.locator('.cl-art').first(), previa=p.locator('#art-previa');
      // Toque não tem "passar por cima": nada abre, e o toque segue sendo o filtro.
      await linha.dispatchEvent('pointerenter',{pointerType:'touch'});await p.waitForTimeout(300);
      assert.equal(await previa.count(),0);
      // Entrar no bloco (sem chegar na linha) já adianta a ficha: a janela abre pronta.
      assert.equal(pedidos,0);
      await p.locator('#card-linhas .builds-ranking').nth(1).locator('h3').hover();
      for(let i=0;i<50&&pedidos===0;i++)await p.waitForTimeout(20);
      assert.equal(pedidos,1,'a ficha desce ao entrar no bloco');assert.equal(await previa.count(),0);
      await linha.hover();await previa.waitFor({state:'visible'});
      assert(!(await previa.innerText()).includes('Carregando'),'com a ficha adiantada não pisca o Carregando');
      await p.waitForFunction(()=>document.querySelector('#art-previa').innerText.includes('20%'));
      const texto=(await previa.innerText()).toLowerCase();
      for(const trecho of ['luz e trevas','5★','qualquer herói','artefato da albedo','20%'])assert(texto.includes(trecho),trecho);
      assert(!texto.includes('156')&&!texto.includes('780'),'ataque e vida saíram da prévia');
      assert(!texto.includes('rank máximo'),'o rótulo do rank saiu; no lugar, a dona do artefato');
      assert.equal(await previa.locator('.art-previa-dono img').count(),1);
      assert.equal(await linha.getAttribute('aria-describedby'),'art-previa');
      const a=await linha.boundingBox(), b=await previa.boundingBox();
      assert(b.x+b.width<=a.x+1||b.x>=a.x+a.width-1||b.y>=a.y+a.height-1,'a prévia não cobre a linha');
      assert(b.x>=0&&b.y>=0&&b.x+b.width<=1280&&b.y+b.height<=900,'a prévia cabe na tela');
      await p.mouse.move(5,5);await previa.waitFor({state:'hidden'});
      assert.equal(await linha.getAttribute('aria-describedby'),null);
      await linha.hover();await previa.waitFor({state:'visible'});assert.equal(pedidos,1,'a segunda vez sai do cache');
      await p.keyboard.press('Escape');await previa.waitFor({state:'hidden'});
      await linha.click();assert.equal(await linha.getAttribute('aria-pressed'),'true');
      await p.evaluate(()=>trocarIdioma('en'));await p.mouse.move(5,5);
      await p.waitForFunction(()=>document.querySelector('#card-linhas h3:last-of-type')?.textContent==='Popular artifacts'||[...document.querySelectorAll('#card-linhas h3')].some(h=>h.textContent==='Popular artifacts'));
      await p.locator('.cl-art').first().hover();
      await p.waitForFunction(()=>document.querySelector('#art-previa:not([hidden])')?.innerText.toLowerCase().includes("albedo's artifact"));
      assert((await previa.innerText()).includes('any hero'));
      await p.evaluate(()=>trocarGuia('inicio'));assert(await previa.isHidden());
    });
    await test('fichas das prévias são adiantadas em fila, duas por vez',async(p,abrir)=>{
      const h=hero();
      h.card.artifacts=['a1','a2','a3','a4','a5'].map((code,i)=>({code,name:'Art '+code,pct:50-i,icon:'/assets/icons/arti_art0249.webp'}));
      await p.route('**/api/heroi/Uncharted%20Pioneer%20Politis',r=>json(r,h));
      let ativos=0,pico=0,total=0;
      await p.route('**/api/codex/artefato/*',async r=>{
        ativos++;total++;pico=Math.max(pico,ativos);
        await new Promise(x=>setTimeout(x,150));ativos--;
        await json(r,{codigo:'x',nome:'X',raridade:3,classe:'common',efeito:'',valores:[],status:{},selos:{efeitos:[],buff:[],debuff:[]},heroi:{}});
      });
      await abrir();
      await p.locator('#card-linhas .builds-ranking').nth(1).locator('h3').hover();
      for(let i=0;i<150&&total<5;i++)await p.waitForTimeout(20);
      assert.equal(total,5,'as cinco fichas foram adiantadas');
      assert(pico<=2,`pico de ${pico} pedidos simultâneos`);
    });
    await test('falha de mídia oferece nova tentativa',async(p,abrir)=>{
      let n=0;
      await p.route('**/skill_sk_c5112_3.webp',r=>++n===1?r.fulfill({status:503,body:''}):r.fulfill({contentType:'image/png',body:png}));
      await abrir(); await p.locator('#builds-midias button').first().click();
      await p.locator('#builds-midia-repetir').click();
      await p.locator('#builds-midia-palco[aria-busy="false"] img').waitFor();
      assert.equal(n,2);
    });
    await test('troca de personagem e de aba fecha o visualizador e não mantém mídia anterior',async(p,abrir)=>{
      await abrir(); await p.locator('#builds-midias button').first().click();
      await p.evaluate(()=>abrirHeroi('Ran'));
      await p.waitForFunction(()=>document.querySelector('#card-portrait').getAttribute('src')?.includes('portrait_'));
      assert(!(await p.locator('#builds-galeria').isVisible()));
      assert.equal(await p.locator('#builds-midia-palco img').count(),0);
      await p.evaluate(()=>abrirHeroi('Uncharted Pioneer Politis'));
      await p.locator('#builds-midias button').first().click();
      await p.evaluate(()=>trocarGuia('personagens')); // mesma guia não deve interromper
      await p.evaluate(()=>trocarGuia('inicio'));
      assert(!(await p.locator('#builds-visualizador').isVisible()));
      assert.equal(await p.locator('#builds-midia-palco img').count(),0);
    });
    await test('resposta atrasada de mídias não restaura o personagem anterior',async(p,abrir)=>{
      let liberar; const espera = new Promise(r=>liberar=r);
      await p.route('**/static/builds-media.json*',async r=>{await espera; await json(r,manifesto);});
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.locator('#card-linhas .cl-stat').first().waitFor();
      await p.evaluate(()=>abrirHeroi('Ran')); liberar();
      await p.waitForFunction(()=>document.querySelector('#card-portrait').getAttribute('src')?.includes('portrait_'));
      assert.equal(await p.locator('#titulo').textContent(),await p.evaluate(()=>window.nomeHeroi('Ran')));
      assert(!(await p.locator('#builds-galeria').isVisible()));
    });
    await test('arte e dados ausentes preservam a página e limpam a identidade anterior',async(p,abrir)=>{
      await abrir();
      await p.route('**/api/heroi/Ran',r=>json(r,{card:{},ficha:null,efetivo:null}));
      await p.evaluate(()=>abrirHeroi('Ran'));
      await p.waitForFunction(()=>document.querySelector('#builds-arte-estado').textContent==='Arte indisponível');
      assert.equal(await p.locator('#builds-identidade').textContent(),'');
      assert.equal(await p.locator('#builds-ampliar').isVisible(),false);
      assert.equal(await p.locator('#card-linhas .cl-stat b').first().textContent(),'—');
    });
    await test('sem catálogo de mídias, atributos e arte anterior continuam disponíveis',async p=>{
      await p.route('**/static/builds-media.json*',r=>json(r,{},503));
      await p.goto(base+'/#personagem/Uncharted%20Pioneer%20Politis');
      await p.waitForFunction(()=>document.querySelector('#card-portrait').getAttribute('src')?.includes('portrait_'));
      assert.equal(await p.locator('#card-linhas .cl-stat b').first().textContent(),'2000');
      assert(!(await p.locator('#builds-galeria').isVisible()));
    });
    await test('cache local de arte ausente usa a pose remota antes do retrato',async(p,abrir)=>{
      await p.route('**/assets/icons/builds_pose_c5112.webp',r=>r.fulfill({status:404,body:''}));
      await abrir();
      await p.waitForFunction(()=>document.querySelector('#card-portrait').getAttribute('src')?.includes('/c5112_1/pose.png'));
      assert(!(await p.locator('#card-portrait').getAttribute('class') || '').includes('recortada'));
    });
    await test('inglês mantém novos títulos e artefato associado traduzidos',async(p,abrir)=>{
      await p.addInitScript(()=>localStorage.setItem('idioma','en'));
      await p.route('**/api/heroi/Uncharted%20Pioneer%20Politis?*',r=>json(r,hero()));
      await abrir();
      assert((await p.locator('.builds-stats h3').textContent()).includes('Average'));
      assert((await p.locator('#builds-artefatos-associados h4').textContent()).includes('Light and Darkness'));
      assert.equal(await p.locator('#builds-galeria h3').textContent(),'Hero gallery');
    });
    await test('celular mantém arte, dados e visualizador dentro da largura',async(p,abrir)=>{
      await abrir();
      const largura=await p.locator('#detalhe .conteudo').evaluate(e=>({w:e.clientWidth,scroll:e.scrollWidth}));
      assert(largura.scroll<=largura.w+1);
      await p.locator('#builds-midias button').last().click();
      const dialog=await p.locator('#builds-visualizador').boundingBox();
      assert(dialog.x>=0 && dialog.x+dialog.width<=390);
    },{width:390,height:844});
    console.log(`${passou} testes da ficha premium passaram.`);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
