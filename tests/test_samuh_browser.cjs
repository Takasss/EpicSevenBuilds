// Usa Playwright contra o servidor isolado de testes (tests/test_site.py).
// O snapshot abaixo é lido a partir do diretório de trabalho, não deste arquivo.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
// O slot sobe 2 px no :hover (samuh.css): veja o porquê em passar_mouse.cjs.
const {passarMouse} = require('./passar_mouse.cjs');
const snapshot = JSON.parse(fs.readFileSync('static/samuh-builds.json','utf8'));
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (r,d,status=200) => r.fulfill({status,contentType:'application/json',body:JSON.stringify(d)});
// Quantos heróis têm alguma peça no arquivo: muda a cada export do Samuh.
const comBuild = Object.values(snapshot.personagens).filter(h=>h.copias.some(c=>c.pecas.length)).length;
// Os esperados da ficha saem do próprio arquivo, formatados como a tela faz
// (static/samuh.js: `valorStat`, `colunaFicha`), para não envelhecer a cada export.
const heroiDoArquivo = nome => Object.values(snapshot.personagens).find(h=>h.nome===nome);
const codigoDoArquivo = nome => Object.keys(snapshot.personagens).find(k=>snapshot.personagens[k].nome===nome);
const slotsOrdem = ['Weapon','Helm','Armor','Necklace','Ring','Boot'];
const statPercentual = new Set(['att_rate','def_rate','max_hp_rate','cri','cri_dmg','acc','res','coop']);
const numeroPt = new Intl.NumberFormat('pt-BR',{maximumFractionDigits:2});
const valorStat = s => numeroPt.format(Number(s.value)) + (statPercentual.has(s.type)?'%':'');
const ordemFicha = ['atk','def','hp','spd','chc','chd','eff','efr'];
const fichaPercentual = new Set(['chc','chd','eff','efr','dac']);
const formatoFicha = (campo,v) => fichaPercentual.has(campo) ? Number(v).toFixed(1)+'%' : String(Math.round(v));
// Linhas da ficha como a tela monta: as oito do jogo e, quando a base (catálogo
// + atributos_base da cópia) tem `dac`, a chance de ataque em dupla.
async function linhasFicha(nome,copia) {
  const bases = await (await fetch(base+'/api/herois/base')).json();
  const b = copia.atributos_base ? {...(bases[codigoDoArquivo(nome)]||{}),...copia.atributos_base} : (bases[codigoDoArquivo(nome)]||null);
  const linhas = ordemFicha.map(campo=>[campo,copia.atributos_referencia[campo]]);
  if (b && typeof b.dac === 'number') linhas.push(['dac',b.dac+(copia.bonus_imprint?.dac||0)+(copia.bonus_exclusivo?.dac||0)]);
  return linhas.map(([campo,v])=>[campo,formatoFicha(campo,v)]);
}
const selector = nome => `.samuh-heroi[data-nome="${nome}"]`;
const pausa = ms => new Promise(resolve=>setTimeout(resolve,ms));

(async()=>{
  const browser = await chromium.launch({headless:true,channel:process.env.TEST_BROWSER || 'msedge'});
  let passed=0;
  async function test(nome,run) {
    const context=await browser.newContext({viewport:{width:1440,height:1000}});
    const p=await context.newPage(); p.setDefaultTimeout(10000);
    const errors=[]; p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/api/status',r=>json(r,{online:false}));
    await p.route('**/api/live',r=>json(r,{online:null}));
    await p.route(/\/api\/notas\?/,r=>json(r,{itens:[],notas:[],tem_mais:false}));
    try {await run(p);assert.deepEqual(errors,[]);console.log('OK',nome);passed++;}
    finally {await context.close();}
  }
  async function open(p,hash='#samuh') {
    await p.goto(base+'/'+hash,{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>document.querySelector('#samuh-estado').hidden
      && (document.querySelector('.samuh-heroi') || document.querySelector('#samuh-heroi-titulo')));
  }
  async function count(p,n) {await p.waitForFunction(n=>document.querySelectorAll('.samuh-heroi').length===n,n);}
  // O título mostra o nome no idioma da tela (em pt, 'Ran' vira 'Rhan'); o
  // esperado sai do próprio site em vez de ficar fixo no nome em inglês.
  async function detail(p,nome) {await p.waitForFunction(nome=>document.querySelector('#samuh-heroi-titulo')?.textContent===(window.nomeHeroi?window.nomeHeroi(nome):nome)&&!document.querySelector('#samuh-detalhe').hidden,nome);}
  async function animacao(p) {await p.locator('.samuh-palco-vivo').waitFor({timeout:25000});}
  async function retangulo(p) {return p.locator('.samuh-palco').boundingBox();}
  async function observarRuntime(p) {
    // Instrumentação só no teste: permite conferir a câmera e o loop real do
    // runtime, sem expor esses objetos na aplicação.
    await p.route('**/static/spine-player.js?*',async r=>{
      const response=await r.fetch();
      await r.fulfill({response,body:(await response.text())+`\n;(()=>{
        const Original=spine.SpinePlayer;
        window.playersDeTeste=[];
        spine.SpinePlayer=function(node,config){
          const player=new Original(node,config);playersDeTeste.push(player);return player;
        };
        spine.SpinePlayer.prototype=Original.prototype;
      })();`});
    });
  }
  // A lista das seis peças nasce recolhida: a tela principal é a ficha do
  // personagem. innerText de elemento não renderizado volta vazio, então quem
  // lê texto abre a lista antes.
  async function lista(p) {
    const d=p.locator('.samuh-lista-pecas');
    if(!(await d.evaluate(e=>e.open)))await d.locator('summary').click();
    await d.locator('.samuh-equipamentos').waitFor();
  }
  try {
    await test('aba inclui todo o catálogo; filtros combinam nome, elemento e disponibilidade',async p=>{
      await open(p);
      const total=await p.evaluate(()=>window.herois.length);
      assert(total>300);assert.equal(await p.locator('.samuh-heroi').count(),total);
      assert.equal(await p.locator('[data-g="samuh"]').getAttribute('aria-pressed'),'true');
      await p.selectOption('#samuh-disponibilidade','com');await count(p,comBuild);
      await p.selectOption('#samuh-disponibilidade','sem');await count(p,total-comBuild);
      await p.selectOption('#samuh-disponibilidade','');
      await p.fill('#samuh-busca','Rhan');await count(p,1);
      assert.equal(await p.locator('.samuh-heroi').getAttribute('data-nome'),'Ran');
      await p.selectOption('#samuh-elemento','fire');await count(p,0);
      await p.selectOption('#samuh-elemento','ice');await count(p,1);
    });
    await test('Ran mostra os valores exatos do arquivo e os conjuntos ativos',async p=>{
      const copia=heroiDoArquivo('Ran').copias[0];
      const pecaDo=slot=>copia.pecas.find(peca=>peca.slot===slot);
      assert.equal(copia.pecas.length,6,'a Ran do arquivo deveria ter build completa');
      await open(p,'#samuh/Ran');await detail(p,'Ran');await lista(p);
      assert.equal(await p.locator('.samuh-peca').count(),6);
      assert.deepEqual(await p.locator('.samuh-principal strong').allTextContents(),slotsOrdem.map(slot=>valorStat(pecaDo(slot).main_stat)));
      // Subatributos de cada peça, na ordem do arquivo.
      for(const [i,slot] of slotsOrdem.entries())
        assert.deepEqual(await p.locator('.samuh-peca').nth(i).locator('.samuh-substat dd').allTextContents(),pecaDo(slot).substats.map(valorStat),`${slot}: subatributos`);
      assert((await p.locator('.samuh-peca').nth(4).innerText()).includes(`Nv. ${pecaDo('Ring').level}`));
      // Cada conjunto ativo ocupa uma linha; o que não fecha aparece uma vez, como inativo.
      // Em PT a tela usa o nome oficial da Stove quando ele existe.
      const nomesPT=await p.evaluate(sets=>sets.map(s=>window.nomeConjuntoPT(s.chave,s.nome)),copia.conjuntos);
      assert.deepEqual(await p.locator('.samuh-conjunto strong').allTextContents(),
        copia.conjuntos.flatMap((set,i)=>Array(Math.max(1,set.ativos)).fill(nomesPT[i])));
      assert.equal(await p.locator('.samuh-conjunto.ativo').count(),copia.conjuntos.reduce((n,set)=>n+set.ativos,0));
      const modificados=copia.pecas.flatMap(peca=>peca.substats).filter(s=>s.modified).length;
      assert(modificados>0,'a Ran do arquivo deveria ter subatributo modificado');
      assert.equal(await p.locator('.samuh-mod, .samuh-mod-icone').count(),modificados);
      const ficha=await linhasFicha('Ran',copia);
      assert.equal(await p.locator('.samuh-ficha-linha dd').count(),ficha.length);
      assert.deepEqual(await p.locator('.samuh-ficha-linha .samuh-ficha-total').allTextContents(),ficha.map(([,v])=>v));
      assert.deepEqual(await p.locator('.samuh-tela-tag').allTextContents(),['Gelo','Ladrão','Áries']);
      // Artefato: botão com nome e nível quando o arquivo traz; aviso quando não.
      const artefato=copia.artefatos?.[0];
      if(artefato){
        assert.equal(await p.locator('button.samuh-slot-artefato').count(),1);
        assert.equal(await p.locator('.samuh-slot-artefato-ausente').count(),0);
        assert.equal(await p.locator('button.samuh-slot-artefato').getAttribute('aria-label'),`Artefato · ${artefato.nome_pt||artefato.nome}`);
        if(artefato.nivel!==null)assert.equal(await p.locator('button.samuh-slot-artefato .samuh-slot-enhance').textContent(),'+'+artefato.nivel);
      } else {
        assert.equal(await p.locator('button.samuh-slot-artefato').count(),0);
        assert.equal(await p.locator('.samuh-slot-artefato-ausente').innerText(),'Artefato não informado');
      }
      assert.equal(await p.locator('button.samuh-slot-exclusivo').count(),copia.exclusivo?1:0);
      // Selo do imprint: grau e modo como o arquivo informa.
      const imprint=copia.imprint||{};
      assert.equal(await p.locator('.samuh-tela-imprint').getAttribute('data-modo'),imprint.modo||'desconhecido');
      assert.equal(await p.locator('.samuh-imprint-grau').textContent(),imprint.grau||'Não informado');
      // A nota principal depende de base_status; as de artefato e imprint
      // incompletos só aparecem quando o arquivo marca a falta.
      const notas=await p.locator('.samuh-ficha-nota').allTextContents();
      const esperada=!copia.base_status?'não é o número final do jogo'
        :copia.base_status==='capturada'?'lidos do JSON':'Referência de nível 60';
      assert(notas[0].includes(esperada),`nota da ficha: ${notas[0]}`);
      assert.equal(notas.some(n=>n.includes('atributos deste artefato estão incompletos')),copia.artefato_contabilizado===false);
      assert.equal(notas.some(n=>n.includes('modo de imprint desta cópia ainda não foi confirmado')),Boolean(imprint.grau&&!imprint.modo));
    });
    await test('busca pendente não fecha o personagem escolhido; seleção volta ao topo',async p=>{
      await open(p);
      await p.evaluate(()=>{
        const input=document.querySelector('#samuh-busca');input.value='Ran';input.dispatchEvent(new Event('input'));
        document.querySelector('.samuh-heroi[data-nome="Ran"]').click();
      });
      await detail(p,'Ran');await pausa(200);
      assert(await p.locator('#samuh-detalhe').isVisible());
      assert.equal(await p.evaluate(()=>document.querySelector('main').scrollTop),0);
      await p.locator('#samuh-voltar').click();await p.locator('#samuh-grade-view').waitFor();
      assert(await p.locator(selector('Ran')).isVisible());
      assert.equal(await p.inputValue('#samuh-busca'),'Ran');
    });
    await test('cópias do mesmo personagem mantêm peças separadas',async p=>{
      // O principal da última peça de cada cópia, lido do arquivo; as duas
      // precisam diferir para a troca de cópia ser observável. O personagem
      // sai do próprio arquivo: a conta muda a cada captura (a Belian deixou
      // de ter duas cópias equipadas em 18/12/2026).
      const ultimoPrincipal=c=>valorStat(slotsOrdem.map(slot=>c.pecas.find(peca=>peca.slot===slot)).filter(Boolean).at(-1).main_stat);
      const heroi=Object.values(snapshot.personagens).find(h=>h.copias.length>=2&&h.copias.every(c=>c.pecas.length)
        &&ultimoPrincipal(h.copias[0])!==ultimoPrincipal(h.copias[1]));
      assert(heroi,'o arquivo precisa de um personagem com duas cópias de builds diferentes');
      const nome=heroi.nome,copias=heroi.copias;
      await open(p,'#samuh/'+encodeURIComponent(nome));await detail(p,nome);await lista(p);
      assert.equal(await p.locator('.samuh-copia').count(),copias.length);
      assert.equal(await p.locator('.samuh-principal strong').last().textContent(),ultimoPrincipal(copias[0]));
      await p.locator('.samuh-copia').nth(1).click();
      await lista(p);
      assert.equal(await p.locator('.samuh-principal strong').last().textContent(),ultimoPrincipal(copias[1]));
      assert.equal(await p.locator('.samuh-copia').nth(1).getAttribute('aria-pressed'),'true');
      await p.locator('.samuh-copia').first().click();
      await lista(p);
      assert.equal(await p.locator('.samuh-principal strong').last().textContent(),ultimoPrincipal(copias[0]));
    });
    await test('build incompleta exibe o slot ausente; personagem sem build continua acessível',async p=>{
      // O personagem sai do próprio arquivo: em 27/12/2026 a Conqueror Lilias,
      // que era fixa aqui, apareceu com a build completa.
      const heroi=Object.values(snapshot.personagens).find(h=>h.copias[0].pecas.length>0&&h.copias[0].pecas.length<6);
      assert(heroi,'o arquivo precisa de um personagem com build incompleta na primeira cópia');
      const nome=heroi.nome,copia=heroi.copias[0];
      const nomesSlot={Weapon:'Arma',Helm:'Elmo',Armor:'Armadura',Necklace:'Colar',Ring:'Anel',Boot:'Botas'};
      const ausentes=slotsOrdem.filter(slot=>!copia.pecas.some(peca=>peca.slot===slot));
      await open(p,'#samuh/'+encodeURIComponent(nome));await detail(p,nome);await lista(p);
      assert.equal(await p.locator('.samuh-peca-ausente').count(),ausentes.length);
      assert.equal(await p.locator('.samuh-slot-vazio').count(),ausentes.length);
      assert.deepEqual(await p.locator('.samuh-peca-ausente h4').allTextContents(),ausentes.map(slot=>nomesSlot[slot]));
      assert((await p.locator('.samuh-conjuntos-titulo').innerText()).includes(`${copia.pecas.length}/6`));
      await p.locator('#samuh-voltar').click();
      await p.selectOption('#samuh-disponibilidade','sem');
      await p.locator('.samuh-heroi').first().click();
      await p.locator('.samuh-sem-build').waitFor();
      assert.equal(await p.locator('.samuh-peca').count(),0);
    });
    await test('lista abre com quem tem build e imprint sem modo mostra só a letra',async p=>{
      await open(p);
      // build completa: só o resumo (conjuntos e velocidade); incompleta: resumo
      // e o aviso amarelo; sem build: só o aviso
      const estados=await p.$$eval('.samuh-heroi',els=>els.map(e=>{
        const aviso=e.querySelector('.samuh-disponivel'), resumo=e.querySelector('.samuh-heroi-resumo');
        return !aviso&&resumo?0:aviso?.classList.contains('parcial')&&resumo?1:!resumo&&aviso?2:-1;
      }));
      assert(estados.length>300);
      assert(!estados.includes(-1),'todo cartão é completo, incompleto ou sem build');
      assert(await p.locator('.samuh-heroi-vel').count()>200);
      assert.deepEqual(estados,[...estados].sort((a,b)=>a-b),'completa, depois incompleta, depois sem build');
      assert.equal(estados[0],0);assert.equal(estados.at(-1),2);
      // selo de imprint: altura fixa para qualquer letra e sem "Modo não confirmado"
      await p.goto(base+'/samuh/'+encodeURIComponent('Adventurer Ras'),{waitUntil:'domcontentloaded'});
      await p.locator('.samuh-tela-imprint').waitFor();
      assert(!(await p.locator('.samuh-tela-imprint').innerText()).includes('Modo não confirmado'));
      const alturas=[];
      for (const nome of ['Adventurer Ras','Tywin']) {
        await p.goto(base+'/samuh/'+encodeURIComponent(nome),{waitUntil:'domcontentloaded'});
        await p.waitForFunction(()=>document.querySelector('.samuh-imprint-icone')?.complete);
        alturas.push(await p.$eval('.samuh-imprint-icone',i=>Math.round(i.getBoundingClientRect().height)));
      }
      assert.equal(alturas[0],alturas[1],'SSS e A com a mesma altura');
    });
    await test('ordenar por atributo põe o maior primeiro e o selo mostra o atributo',async p=>{
      await open(p);
      // "Pausar animações" divide a linha com os contadores
      const linha=await p.evaluate(()=>{const a=document.querySelector('#samuh-resumo').getBoundingClientRect(),b=document.querySelector('#painel-samuh [data-pausar-animacoes]').getBoundingClientRect();return Math.abs((a.top+a.bottom)/2-(b.top+b.bottom)/2);});
      assert(linha<12,'botão de pausar na linha dos contadores');
      const valores=()=>p.$$eval('.samuh-heroi .samuh-heroi-vel:not([hidden]) strong',els=>els.map(e=>parseFloat(e.textContent)));
      await p.selectOption('#samuh-ordem','spd');
      const vel=await valores();
      assert(vel.length>200);
      assert.deepEqual(vel,[...vel].sort((a,b)=>b-a),'velocidade do maior para o menor');
      await p.selectOption('#samuh-ordem','chd');
      const dano=await valores();
      assert.deepEqual(dano,[...dano].sort((a,b)=>b-a),'dano crítico do maior para o menor');
      assert((await p.locator('.samuh-heroi .samuh-heroi-vel strong').first().innerText()).endsWith('%'));
      // quem não tem build fica no fim
      const ultimo=await p.locator('.samuh-heroi').last().locator('.samuh-disponivel').innerText();
      assert.equal(ultimo,'Sem build no arquivo');
      await p.selectOption('#samuh-ordem','');
      assert(!(await p.locator('.samuh-heroi .samuh-heroi-vel strong').first().innerText()).endsWith('%'));
    });
    await test('links diretos e histórico de voltar e avançar restauram a aba',async p=>{
      await open(p);await p.locator(selector('Ran')).click();await detail(p,'Ran');
      assert(p.url().endsWith('/samuh/Ran'));
      await p.goBack();await p.locator('#samuh-grade-view').waitFor();
      await p.goForward();await detail(p,'Ran');
      await p.locator('[data-g="personagens"]').click();
      assert(!(await p.locator('#painel-samuh').isVisible()));
      await p.goBack();await detail(p,'Ran');
    });
    await test('falha no snapshot permite tentar novamente',async p=>{
      let requests=0, available=false;
      await p.route('**/static/samuh-builds.json*',r=>{requests++;return available?json(r,snapshot):json(r,{erro:'temporário'},503);});
      await p.goto(base+'/#samuh');await p.locator('#samuh-estado .nota-retry').waitFor();
      const beforeRetry=requests;available=true;
      await p.locator('#samuh-estado .nota-retry').click();
      await p.locator('.samuh-heroi').first().waitFor();assert.equal(requests,beforeRetry+1);
    });
    await test('resposta atrasada não reabre aba já fechada',async p=>{
      let release;
      const delay=new Promise(resolve=>release=resolve);
      await p.route('**/static/samuh-builds.json*',async r=>{await delay;await json(r,snapshot);});
      await p.goto(base+'/#samuh',{waitUntil:'domcontentloaded'});
      await p.locator('[data-g="personagens"]').click();release();await pausa(100);
      assert(!(await p.locator('#painel-samuh').isVisible()));
      await p.locator('#btn-samuh-menu').click();
      await p.locator('[data-g="samuh"]').click();await p.locator('.samuh-heroi').first().waitFor();
    });
    await test('idioma muda textos da build sem perder o personagem',async p=>{
      await open(p,'#samuh/Ran');await p.evaluate(()=>trocarIdioma('en'));await detail(p,'Ran');await lista(p);
      assert.equal(await p.locator('#samuh-titulo').textContent(),'Samuh');
      const copia=heroiDoArquivo('Ran').copias[0];
      // A nona linha (ataque em dupla) só existe quando a base tem `dac`.
      const rotulos={atk:'Attack',def:'Defense',hp:'Health',spd:'Speed',chc:'Crit chance',chd:'Crit damage',eff:'Effectiveness',efr:'Effect resistance',dac:'Dual attack chance'};
      assert.deepEqual(await p.locator('.samuh-ficha-linha dt').allTextContents(),(await linhasFicha('Ran',copia)).map(([campo])=>rotulos[campo]));
      assert.deepEqual(await p.locator('.samuh-conjunto strong').allTextContents(),
        copia.conjuntos.flatMap(set=>Array(Math.max(1,set.ativos)).fill(set.nome_en)));
      assert((await p.locator('.samuh-peca').first().innerText()).includes('Weapon'));
      assert((await p.locator('.samuh-nivel').first().innerText()).includes('Lv.'));
      await p.evaluate(()=>trocarIdioma('pt'));await detail(p,'Ran');
      assert.equal(await p.locator('#samuh-titulo').textContent(),'Samuh');
    });
    await test('ficha do personagem: ganho do equipamento, seis slots e a peça em detalhe',async p=>{
      const copia=heroiDoArquivo('Ran').copias[0];
      const ficha=await linhasFicha('Ran',copia);
      await open(p);await p.locator(selector('Ran')).click();await detail(p,'Ran');
      assert.equal(await p.locator('.samuh-slot').count(),6);
      assert.equal(await p.locator('.samuh-palco-arte').count(),0);
      // Arte nos seis slots — a da própria peça quando o arquivo tem a imagem
      // (`imagens`: arquivo em /static/samuh-pecas/ ou, nos antigos, PNG
      // embutido), a do slot do jogo quando não — e um ícone por linha de atributo.
      const comImagem=slotsOrdem.filter(slot=>{
        const peca=copia.pecas.find(peca=>peca.slot===slot);
        const url=peca?.imagem&&snapshot.imagens?.[peca.imagem];
        return typeof url==='string'&&(url.startsWith('data:image/png;base64,')||url.startsWith('/static/samuh-pecas/'));
      }).length;
      assert.equal(await p.locator('.samuh-slot .samuh-item-icone').count(),comImagem);
      assert.equal(await p.locator('.samuh-slot .samuh-slot-arte').count(),6-comImagem);
      assert.equal(await p.locator('.samuh-ficha-linha .samuh-stat-icone').count(),ficha.length);
      // O laranja é referência menos base: some quando o equipamento não somou
      // nada naquele atributo, então nunca deve aparecer em todas as linhas.
      const ganhos=await p.locator('.samuh-ficha-ganho').count();
      assert(ganhos>0&&ganhos<ficha.length,`ganhos fora de faixa: ${ganhos}`);
      assert.equal(await p.locator('#samuh-peca-dialogo').evaluate(d=>d.open),false);
      await p.locator('.samuh-slot').first().click();
      await p.locator('#samuh-peca-dialogo .samuh-ficha').waitFor();
      assert.equal(await p.locator('.samuh-ficha-principal strong').innerText(),valorStat(copia.pecas.find(peca=>peca.slot==='Weapon').main_stat));
      // A janela do jogo traz botão de equipar e modificar; aqui é um retrato.
      const texto=await p.locator('#samuh-peca-dialogo').innerText();
      for(const proibido of ['Desequipar','Modificar','Substituir','Equipar'])
        assert(!texto.includes(proibido),`ficha não deveria oferecer ${proibido}`);
      await p.keyboard.press('Escape');
      assert.equal(await p.locator('#samuh-peca-dialogo').evaluate(d=>d.open),false);
      // O foco volta para o slot que abriu, senão iria parar no topo da página.
      assert((await p.evaluate(()=>document.activeElement?.className||'')).includes('samuh-slot'));
      // Sair do personagem com a peça aberta (o Voltar do navegador) não pode
      // deixar a ficha da peça anterior na tela.
      await p.locator('#samuh-voltar').click();await p.locator('#samuh-grade-view').waitFor();
      await p.locator(selector('Ran')).click();await detail(p,'Ran');
      await p.locator('.samuh-slot').first().click();
      await p.locator('#samuh-peca-dialogo .samuh-ficha').waitFor();
      await p.goBack();await p.locator('#samuh-grade-view').waitFor();
      assert.equal(await p.locator('#samuh-peca-dialogo').evaluate(d=>d.open),false);
      assert.equal(await p.locator('#samuh-detalhe canvas').count(),0);
    });
    await test('mouse no slot mostra o cartão da peça e o clique ainda abre a janela',async p=>{
      const copia=heroiDoArquivo('Ran').copias[0];
      const arma=copia.pecas.find(peca=>peca.slot==='Weapon');
      await open(p);await p.locator(selector('Ran')).click();await detail(p,'Ran');
      const slot=p.locator('button.samuh-slot').first();
      // O mouse ainda está onde estava o card do herói clicado na grade.
      await p.mouse.move(2,2);
      await passarMouse(slot);
      const dica=p.locator('#samuh-dica.visivel .samuh-ficha');
      await dica.waitFor();
      assert.equal(await dica.locator('.samuh-ficha-principal strong').innerText(),valorStat(arma.main_stat));
      assert.equal(await dica.locator('.samuh-substat').count(),arma.substats.length);
      assert.match(await dica.locator('.samuh-ficha-pontuacao strong').innerText(),/^\d+$/);
      // O nome do conjunto já começa com "Conj.": nada de "Conjunto Conj.".
      assert(!(await dica.innerText()).includes('Conjunto Conj'));
      // Slot da coluna esquerda: o cartão abre para a direita, dentro da tela.
      const [s,d,vp]=await Promise.all([slot.boundingBox(),p.locator('#samuh-dica').boundingBox(),p.viewportSize()]);
      assert(d.x>=s.x+s.width,`cartão sobre o slot: ${d.x} < ${s.x+s.width}`);
      assert(d.y>=0&&d.y+d.height<=vp.height,'cartão saiu da tela');
      await p.mouse.move(2,2);
      await p.waitForFunction(()=>!document.querySelector('#samuh-dica.visivel'));
      await passarMouse(slot);await dica.waitFor();
      await slot.click();
      await p.locator('#samuh-peca-dialogo .samuh-historico').waitFor();
      assert.equal(await p.locator('#samuh-dica .samuh-ficha').count(),0);
      await p.keyboard.press('Escape');
      // Peça com atributo modificado também mostra os pontos: os aumentos do
      // atributo trocado passam para o novo, e a soma fecha com o +15.
      const comModificado=Object.values(snapshot.personagens).find(h=>{
        const peca=h.copias[0]?.pecas.find(x=>x.slot==='Weapon');
        return peca?.substats.some(s=>s.modified)&&peca.historico?.aprimoramentos?.some(a=>a.indisponivel);
      });
      if(!comModificado){console.log('  (nenhuma arma com aumento em atributo modificado, pulando)');return;}
      const pecaMod=comModificado.copias[0].pecas.find(x=>x.slot==='Weapon');
      await p.locator('#samuh-voltar').click();await p.locator('#samuh-grade-view').waitFor();
      await p.locator(selector(comModificado.nome)).click();await detail(p,comModificado.nome);
      await p.mouse.move(2,2);
      await passarMouse(p.locator('button.samuh-slot').first());await dica.waitFor();
      const pontos=(await dica.locator('.samuh-substat .samuh-ficha-aumentos').allTextContents()).join('').length;
      assert.equal(pontos,Math.floor(pecaMod.enhance/3));
      const linhaMod=dica.locator('.samuh-substat').filter({has:p.locator('.samuh-mod')});
      assert.equal(await linhaMod.locator('.samuh-ficha-aumentos').count(),1);
      // A legenda explica os pontos sempre que eles aparecem.
      assert.match(await dica.locator('.samuh-ficha-legenda').innerText(),/Cada bolinha é um aumento/);
    });
    await test('animação idle sobe do espelho local e some ao sair do personagem',async p=>{
      const manifesto=await (await fetch(base+'/static/animations.json')).json();
      const rig=manifesto.por_heroi[(snapshot.personagens&&Object.keys(snapshot.personagens)[0])]||null;
      await open(p,'#samuh/Ran');await detail(p,'Ran');
      const codigo=await p.evaluate(()=>window.herois.find(h=>h.nome==='Ran')?.codigo);
      if(!manifesto.por_heroi[codigo]){console.log('  (Ran sem rig espelhado, pulando)');return;}
      // O runtime e o rig são servidos por este site; a página não fala com o
      // e7codex (que não manda CORS) nem com nenhum outro domínio.
      const externos=[];
      p.on('request',r=>{if(!r.url().startsWith(base))externos.push(r.url());});
      await p.locator('#samuh-detalhe canvas').waitFor({timeout:20000});
      await p.waitForFunction(()=>document.querySelector('.samuh-palco-vivo'),null,{timeout:20000});
      assert.deepEqual(externos.filter(u=>u.includes('spine')||u.includes('e7codex')),[]);
      await p.locator('#samuh-voltar').click();await p.locator('#samuh-grade-view').waitFor();
      assert.equal(await p.locator('#samuh-detalhe canvas').count(),0);
      assert(rig!==undefined);
    });
    await test('carregamento lento não exibe retrato nem zoom; F5 reutiliza o enquadramento',async p=>{
      await observarRuntime(p);
      await p.addInitScript(()=>{
        window.leiturasDePixels=0;
        const original=CanvasRenderingContext2D.prototype.getImageData;
        CanvasRenderingContext2D.prototype.getImageData=function(...args){
          window.leiturasDePixels++;return original.apply(this,args);
        };
      });
      let release;
      const delay=new Promise(resolve=>release=resolve);
      await p.route(/\/assets\/spine\/.*\.(png|webp)(\?|$)/,async r=>{await delay;await r.continue();});
      await open(p,'#samuh/Achates');
      await p.locator('.samuh-palco canvas').waitFor({state:'attached'});
      const antes=await retangulo(p);
      assert.equal(await p.locator('.samuh-palco').getAttribute('data-estado'),'carregando');
      assert.equal(await p.locator('.samuh-palco-arte').count(),0);
      assert.equal(await p.locator('.samuh-palco-tela').evaluate(e=>getComputedStyle(e).opacity),'0');
      release();await animacao(p);
      assert.deepEqual(await retangulo(p),antes,'o palco mudou de tamanho durante o carregamento');
      assert.equal(await p.locator('.samuh-palco').getAttribute('data-enquadramento'),'medido');
      assert.equal(await p.locator('.samuh-palco-tela').evaluate(e=>getComputedStyle(e).opacity),'1');
      const quadro=await p.evaluate(()=>playersDeTeste.at(-1).currentViewport);
      assert(await p.evaluate(()=>JSON.parse(localStorage.getItem('palco-enquadramentos-v1')).itens
        .some(([key])=>key.includes(':inteiro:'))),'o modo sem cortes deve ter cache separado');
      assert(await p.evaluate(()=>leiturasDePixels>=4));
      await pausa(750);
      assert.deepEqual(await p.evaluate(()=>playersDeTeste.at(-1).currentViewport),quadro,'a câmera mudou depois de aparecer');
      await p.reload({waitUntil:'domcontentloaded'});await animacao(p);
      assert.equal(await p.locator('.samuh-palco').getAttribute('data-enquadramento'),'cache');
      assert.equal(await p.evaluate(()=>leiturasDePixels),0,'F5 voltou a fazer leituras de pixels');
      assert.deepEqual(await p.evaluate(()=>playersDeTeste.at(-1).currentViewport),quadro);
      assert.deepEqual(await retangulo(p),antes);
      assert.equal(await p.locator('.samuh-palco-arte').count(),0);
    });
    await test('CSS atrasado mantém a área reservada antes de criar o canvas',async p=>{
      let release;
      const delay=new Promise(resolve=>release=resolve);
      await p.route('**/static/spine-player.css?*',async r=>{await delay;await r.continue();});
      await open(p,'#samuh/Achates');
      const antes=await retangulo(p);
      assert.equal(await p.locator('.samuh-palco canvas, .samuh-palco-arte').count(),0);
      assert(await p.locator('.samuh-palco-carregando').isVisible());
      release();await animacao(p);
      assert.deepEqual(await retangulo(p),antes);
    });
    await test('cache corrompido ou armazenamento bloqueado não impede a animação',async p=>{
      await p.addInitScript(()=>{
        localStorage.setItem('palco-enquadramentos-v1','{inválido');
        const original=Storage.prototype.setItem;
        Storage.prototype.setItem=function(key,value){
          if(key==='palco-enquadramentos-v1')throw new DOMException('Quota','QuotaExceededError');
          return original.call(this,key,value);
        };
      });
      await open(p,'#samuh/Achates');await animacao(p);
      assert.equal(await p.locator('.samuh-palco').getAttribute('data-enquadramento'),'medido');
      assert.equal(await p.locator('.samuh-palco-arte').count(),0);
    });
    await test('falha no rig usa arte estática; a próxima abertura tenta a animação novamente',async p=>{
      await p.route(/\/assets\/spine\/.*\.json(\?|$)/,r=>json(r,{erro:'temporário'},503));
      await open(p,'#samuh/Achates');
      const antes=await retangulo(p);
      await p.locator('.samuh-palco-arte').waitFor({timeout:25000});
      assert.equal(await p.locator('.samuh-palco').getAttribute('data-estado'),'estatico');
      assert.equal(await p.locator('.samuh-palco canvas, .samuh-palco-carregando').count(),0);
      assert.deepEqual(await retangulo(p),antes);
      // A arte do catálogo é a faixa de 189x89 do jogo. Esticada até encher o
      // palco virava um borrão de três vezes o tamanho; ela para no dobro.
      const arte=await p.locator('.samuh-palco-arte').evaluate(e=>{
        const r=e.getBoundingClientRect();return [r.width,e.naturalWidth];
      });
      assert(arte[1]>0&&arte[0]<=arte[1]*2.2,`arte esticada: ${arte[0]} px de ${arte[1]} px nativos`);
      await p.unroute(/\/assets\/spine\/.*\.json(\?|$)/);
      await p.locator('#samuh-voltar').click();
      await p.locator(selector('Achates')).click();await animacao(p);
    });
    await test('animação pausa fora da tela e retoma sem trocar o enquadramento',async p=>{
      await observarRuntime(p);
      await p.setViewportSize({width:1440,height:600});
      await open(p,'#samuh/Achates');await animacao(p);
      const quadro=await p.evaluate(()=>playersDeTeste.at(-1).currentViewport);
      await lista(p);
      await p.evaluate(()=>{const main=document.querySelector('main');main.scrollTop=main.scrollHeight;});
      await p.waitForFunction(()=>playersDeTeste.at(-1).stopRequestAnimationFrame);
      const pausado=await p.evaluate(()=>playersDeTeste.at(-1).playTime);
      await pausa(250);
      assert.equal(await p.evaluate(()=>playersDeTeste.at(-1).playTime),pausado);
      await p.evaluate(()=>document.querySelector('main').scrollTo(0,0));
      await p.waitForFunction(t=>playersDeTeste.at(-1).playTime!==t,pausado);
      assert.equal(await p.evaluate(()=>playersDeTeste.at(-1).stopRequestAnimationFrame),false);
      assert.deepEqual(await p.evaluate(()=>playersDeTeste.at(-1).currentViewport),quadro);
    });
    await test('trocar de personagem cancela o anterior mesmo com o rig ainda carregando',async p=>{
      await observarRuntime(p);
      let release;
      const delay=new Promise(resolve=>release=resolve);
      let primeira=true;
      await p.route(/\/assets\/spine\/.*\.json(\?|$)/,async r=>{
        if(!primeira){await r.continue();return;}
        primeira=false;await delay;await json(r,{erro:'atrasado'},503);
      });
      await open(p,'#samuh/Achates');
      await p.locator('.samuh-palco canvas').waitFor({state:'attached'});
      await p.locator('#samuh-voltar').click();
      await p.locator(selector('Ran')).click();await animacao(p);
      release();await pausa(300);
      assert.equal(await p.locator('#samuh-heroi-titulo').textContent(),await p.evaluate(()=>window.nomeHeroi('Ran')));
      assert.equal(await p.locator('.samuh-palco').getAttribute('data-estado'),'pronto');
      assert.equal(await p.locator('.samuh-palco canvas').count(),1);
      assert(await p.evaluate(()=>playersDeTeste[0].stopRequestAnimationFrame));
      assert(await p.evaluate(()=>playersDeTeste[0].context.gl.isContextLost()));
      assert.equal(await p.evaluate(()=>playersDeTeste.at(-1).stopRequestAnimationFrame),false);
    });
    await test('personagens mantêm o tamanho do palco dentro da moldura fixa',async p=>{
      for(const viewport of [{width:1440,height:1000},{width:1440,height:768},{width:1100,height:900}]){
        await p.setViewportSize(viewport);
        const medidas=[];
        for(const nome of ['Ran','Belian','Conqueror Lilias']){
          await open(p,'#samuh/'+encodeURIComponent(nome));await detail(p,nome);
          const medida=await p.locator('.samuh-palco').evaluate(e=>{
            const r=e.getBoundingClientRect(),cartao=e.closest('.samuh-tela').getBoundingClientRect();
            return {tamanho:[Math.round(r.width),Math.round(r.height),Math.round(r.left)],
              acima:r.top-cartao.top,abaixo:cartao.bottom-r.bottom};
          });
          assert(medida.acima>=-1&&medida.abaixo>=-1,`${nome}: palco fora do painel em ${viewport.width}x${viewport.height}: ${JSON.stringify(medida)}`);
          medidas.push(medida.tamanho);
        }
        for(const m of medidas.slice(1)) assert.deepEqual(m,medidas[0],`palco mudou de tamanho ou eixo: ${JSON.stringify(medidas)}`);
        assert(medidas[0][0]>0&&medidas[0][1]>0);
      }
    });
    await test('canvas reserva espaço lateral sem aumentar a moldura do novo painel',async p=>{
      await observarRuntime(p);
      for(const nome of ['Ainz Ooal Gown','Belian']){
        await open(p,'#samuh/'+encodeURIComponent(nome));await animacao(p);
        const antes=await p.locator('.samuh-tela').boundingBox();
        const tamanho=await retangulo(p);
        const canvas=await p.locator('.samuh-palco canvas').boundingBox();
        assert(canvas.width>=tamanho.width,`${nome}: canvas menor que o palco`);
        assert(canvas.height>0,`${nome}: canvas sem altura`);
        await pausa(350);
        assert.deepEqual(await p.locator('.samuh-tela').boundingBox(),antes);
      }
    });
    await test('armas e silhueta ficam dentro das laterais ao longo do idle',async p=>{
      // Renderiza com uma câmera duas vezes mais aberta e procura desenho
      // fora das laterais originais. Só inspecionar os pixels da borda não pegaria
      // uma arma ou mecha que já ficou completamente fora do canvas.
      await observarRuntime(p);
      for(const nome of ['Ainz Ooal Gown','Belian','Dragon Bride Senya','Hellion Lua','Adventurer Ras','Abyssal Yufine']){
        await open(p,'#samuh/'+encodeURIComponent(nome));await detail(p,nome);await animacao(p);
        const medir=()=>p.evaluate(()=>{
          const player=playersDeTeste.at(-1),cv=player.canvas,v=player.currentViewport;
          const zoom=Math.max(v.width/cv.width,v.height/cv.height);
          const largura=cv.width*zoom,altura=cv.height*zoom;
          const faixa=player.animationState.getCurrent(0);
          const duracao=faixa.animation.duration,tempo=faixa.trackTime,pausado=player.paused;
          const fora=document.createElement('canvas');fora.width=cv.width;fora.height=cv.height;
          const ctx=fora.getContext('2d',{willReadFrequently:true});
          let cortados=0;
          player.paused=true;
          player.previousViewport=player.currentViewport={x:v.x+v.width/2-largura,y:v.y+v.height/2-altura,
            width:largura*2,height:altura*2,padLeft:0,padRight:0,padTop:0,padBottom:0};
          try {
            // Instantes entre as amostras usadas pela calibração.
            for(let i=0;i<48;i++){
              faixa.trackTime=duracao*(i+.5)/48;
              player.skeleton.setToSetupPose();player.animationState.apply(player.skeleton);
              player.drawFrame(false);
              ctx.clearRect(0,0,cv.width,cv.height);ctx.drawImage(cv,0,0);
              const d=ctx.getImageData(0,0,cv.width,cv.height).data;
              for(let y=0;y<cv.height;y++)for(let x=0;x<cv.width;x++){
                const foraDoQuadro=x<cv.width*.25-1||x>cv.width*.75+1;
                if(foraDoQuadro&&d[(y*cv.width+x)*4+3]>64)cortados++;
              }
            }
          } finally {
            player.previousViewport=player.currentViewport=v;faixa.trackTime=tempo;player.paused=pausado;
            player.skeleton.setToSetupPose();player.animationState.apply(player.skeleton);player.drawFrame(false);
          }
          return cortados;
        });
        assert.equal(await medir(),0,`${nome}: desenho ficou fora do quadro`);
        // No celular a regra mudou em 06/12/2026 (pedido do Taka): o corpo dá a
        // escala, como na aba Personagens, e a arma que passa da largura da
        // tela é cortada na borda em vez de encolher o personagem. A foice do
        // Ainz em 390 px é o caso típico, então aqui não se cobra mais "nada
        // fora do quadro"; o tamanho do corpo é que não pode mudar.
        if(nome==='Ainz Ooal Gown'){
          // fração da altura do canvas ocupada pelo corpo (linhas com pelo
          // menos 6% da mais cheia, o mesmo corte do palco)
          const corpo=()=>p.evaluate(()=>{
            const cv=playersDeTeste.at(-1).canvas,f=document.createElement('canvas');
            f.width=200;f.height=Math.round(200*cv.height/cv.width);
            const x=f.getContext('2d');x.drawImage(cv,0,0,f.width,f.height);
            const d=x.getImageData(0,0,f.width,f.height).data,lin=new Array(f.height).fill(0);
            for(let y=0;y<f.height;y++)for(let c=0;c<f.width;c++)if(d[(y*f.width+c)*4+3]>128)lin[y]++;
            const lim=Math.max(...lin)*.06;let a=0,z=f.height-1;
            while(a<z&&lin[a]<lim)a++;while(z>a&&lin[z]<lim)z--;
            return (z+1-a)/f.height;
          });
          const antes=await corpo();
          await open(p,'#samuh/'+encodeURIComponent('Belian'));await detail(p,'Belian');
          await p.setViewportSize({width:390,height:900});
          await open(p,'#samuh/'+encodeURIComponent(nome));await detail(p,nome);await animacao(p);
          const depois=await corpo();
          await p.setViewportSize({width:1440,height:1000});
          assert(antes>.8,`corpo ocupa ${antes} do palco no PC`);
          assert(Math.abs(depois-antes)<.05,`Ainz não encolhe no celular (${antes} → ${depois})`);
        }
      }
    });
    await test('layout e menu funcionam em desktop, tablet e celular nos dois idiomas',async p=>{
      await open(p,'#samuh/Ran');
      for(const lang of ['pt','en']){
        await p.evaluate(lang=>trocarIdioma(lang),lang);
        for(const width of [1440,1280,1241,1240,1200,1180,1100,981,768,390,320]){
          await p.setViewportSize({width,height:900});
          assert(await p.evaluate(()=>document.body.scrollWidth<=innerWidth),`overflow em ${width}, ${lang}`);
          assert(await p.evaluate(()=>document.querySelector('main').scrollWidth<=innerWidth),`conteúdo em ${width}, ${lang}`);
          if(width<=1240){
            await p.locator('#menu').click();assert(await p.locator('#btn-samuh-menu').isVisible());
            await p.locator('#menu').click();
          }
        }
      }
    });
    console.log(`${passed} testes de navegador das builds do Samuh passaram.`);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
