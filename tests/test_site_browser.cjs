// Regressões de interface. SITE_TEST_URL deve apontar para um servidor de testes.
// Requer Playwright. Rode da raiz do projeto: node tests/test_site_browser.cjs
// Escritas no painel são interceptadas; nenhum override é salvo.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const hero = stats => ({automatico:{avg_atk:1000}, edicao:{stats:{avg_atk:stats}}, efetivo:null, card:{}, ficha:null});

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  async function test(name, run) {
    const context = await browser.newContext({viewport:{width:1280,height:900}});
    const p = await context.newPage();
    p.setDefaultTimeout(10000);
    const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/api/status',r=>json(r,{online:false}));
    // o pulso de presença também traz o status e chega antes do GET de reserva
    await p.route('**/api/presenca',r=>json(r,{online:false}));
    await p.route('**/api/live',r=>json(r,{online:null}));
    await p.route(/\/api\/notas\?/,r=>json(r,{itens:[],notas:[],tem_mais:false}));
    try {
      await run(p);
      assert.deepEqual(errors,[],`erros de JavaScript em ${name}`);
      console.log('OK',name); passed++;
    } finally { await context.close(); }
  }
  async function home(p,hash='') {
    await p.goto(base+'/'+hash,{waitUntil:'domcontentloaded'});
    await p.waitForFunction(()=>window.herois?.length>0);
  }
  try {
    await test('hash malformado mantém o site utilizável',async p=>{
      await home(p,'#personagem/%E0%A4%A');
      assert(await p.locator('#boas-vindas').isVisible());
    });
    await test('catálogo indisponível oferece nova tentativa',async p=>{
      let count=0;
      await p.route('**/api/herois',r=>++count===1?json(r,{erro:'offline'},503):r.continue());
      await p.goto(base+'/#personagens');
      await p.locator('#lista .nota-retry').click();
      await p.waitForFunction(()=>window.herois?.length>0);
      assert.equal(count,2);
      assert(await p.locator('#lista .item').count()>300);
    });
    await test('classe e estrelas somam com o elemento e desligam no segundo clique',async p=>{
      await p.goto(base+'/personagens',{waitUntil:'domcontentloaded'});
      await p.waitForFunction(()=>window.herois?.length>0 && document.querySelectorAll('#lista .item').length>0);
      const visiveis=()=>p.evaluate(()=>[...document.querySelectorAll('#lista .item')].length);
      const conta=f=>p.evaluate(f);
      const total=await visiveis();
      await p.locator('#filtros-classe [data-classe="mage"]').click();
      assert.equal(await visiveis(), await conta(()=>herois.filter(h=>h.classe==='mage').length));
      await p.locator('#filtros-estrelas [data-estrelas="5"]').focus();
      await p.keyboard.press('Enter');
      assert.equal(await visiveis(), await conta(()=>herois.filter(h=>h.classe==='mage'&&h.raridade===5).length));
      await p.locator('#filtros [data-f="light"]').click();
      const esperado=await conta(()=>herois.filter(h=>h.classe==='mage'&&h.raridade===5&&h.elemento==='light').length);
      assert(esperado>0,'o recorte de teste precisa ter alguém');
      assert.equal(await visiveis(), esperado);
      assert.equal(await p.locator('#filtros-classe [aria-pressed="true"]').count(),1);
      // trocar de classe troca o chip ligado; clicar no ligado desliga
      await p.locator('#filtros-classe [data-classe="knight"]').click();
      assert.equal(await p.locator('#filtros-classe [data-classe="mage"]').getAttribute('aria-pressed'),'false');
      await p.locator('#filtros-classe [data-classe="knight"]').click();
      await p.locator('#filtros-estrelas [data-estrelas="5"]').click();
      await p.locator('#filtros [data-f="todos"]').click();
      assert.equal(await p.locator('#filtros-extra [aria-pressed="true"]').count(),0);
      assert.equal(await visiveis(), total);
    });
    await test('filtros vão para o endereço, voltam da ficha e o Limpar zera tudo',async p=>{
      const pronta=()=>p.waitForFunction(()=>window.herois?.length>0 && document.querySelectorAll('#lista .item, #lista .sem-resultado').length>0);
      const visiveis=()=>p.evaluate(()=>document.querySelectorAll('#lista .item').length);
      await p.goto(base+'/personagens?elemento=light&classe=mage&estrelas=5',{waitUntil:'domcontentloaded'});
      await pronta();
      const esperado=await p.evaluate(()=>herois.filter(h=>h.classe==='mage'&&h.raridade===5&&h.elemento==='light').length);
      assert(esperado>0);
      assert.equal(await visiveis(), esperado);
      assert.equal(await p.locator('#filtros [data-f="light"]').getAttribute('aria-pressed'),'true');
      assert.equal(await p.locator('#filtros-classe [data-classe="mage"]').getAttribute('aria-pressed'),'true');
      assert(await p.locator('#limpar-filtros').isVisible());
      // trocar filtro reescreve o endereço sem empilhar histórico
      const passos=await p.evaluate(()=>history.length);
      await p.locator('#filtros-estrelas [data-estrelas="5"]').click();
      assert.equal(new URL(p.url()).search,'?elemento=light&classe=mage');
      assert.equal(await p.evaluate(()=>history.length),passos);
      // ficha e voltar: o recorte continua
      await p.locator('#lista .item').first().click();
      await p.waitForURL(/\/personagem\//);
      await p.goBack();
      await p.waitForURL(/\/personagens\?/);
      await pronta();
      assert.equal(new URL(p.url()).search,'?elemento=light&classe=mage');
      assert.equal(await visiveis(), await p.evaluate(()=>herois.filter(h=>h.classe==='mage'&&h.elemento==='light').length));
      // Limpar zera filtros, busca e endereço
      await p.locator('#limpar-filtros').click();
      assert.equal(new URL(p.url()).search,'');
      assert.equal(await visiveis(), await p.evaluate(()=>herois.length));
      assert(!(await p.locator('#limpar-filtros').isVisible()));
      // recorte sem ninguém mostra o botão de limpar na lista vazia
      const vazio=await p.evaluate(()=>{
        for (const e of ['fire','ice','wind','light','dark']) for (const c of ['warrior','knight','assassin','ranger','mage','manauser']) for (const r of [3,4,5])
          if (!herois.some(h=>h.elemento===e&&h.classe===c&&h.raridade===r)) return {e,c,r};
        return null;
      });
      if (vazio) {
        await p.goto(base+`/personagens?elemento=${vazio.e}&classe=${vazio.c}&estrelas=${vazio.r}`,{waitUntil:'domcontentloaded'});
        await pronta();
        await p.locator('#lista .sem-resultado-limpar').click();
        assert.equal(await visiveis(), await p.evaluate(()=>herois.length));
      }
      // valor estranho no endereço é ignorado
      await p.goto(base+'/personagens?classe=xyz&estrelas=9&elemento=agua',{waitUntil:'domcontentloaded'});
      await pronta();
      assert.equal(await p.locator('#filtros-extra [aria-pressed="true"]').count(),0);
      assert.equal(await p.locator('#filtros [data-f="todos"]').getAttribute('aria-pressed'),'true');
    });
    await test('Em alta fica com filtro ligado e só sai com busca de texto',async p=>{
      await p.route('**/api/herois/em-alta',r=>json(r,{herois:['Abigail','Achates']}));
      await p.goto(base+'/personagens?classe=mage&estrelas=3',{waitUntil:'domcontentloaded'});
      await p.waitForFunction(()=>window.herois?.length>0 && document.querySelectorAll('#atalhos-alta-lista a').length===2);
      assert(await p.locator('#atalhos-herois').isVisible());
      await p.locator('#busca').fill('abi');
      await p.waitForFunction(()=>document.getElementById('atalhos-herois').hidden);
      await p.locator('#limpar-busca').click();
      assert(await p.locator('#atalhos-herois').isVisible());
    });
    await test('herói indisponível recupera sem guardar erro no cache',async p=>{
      let count=0;
      await p.route('**/api/heroi/Ran',r=>++count===1?json(r,{erro:'offline'},503):json(r,hero(123)));
      await home(p);
      await p.evaluate(()=>abrirHeroi('Ran'));
      await p.locator('#card-linhas .nota-retry').click();
      await p.waitForFunction(()=>document.getElementById('amostra').textContent==='sem dados de build');
      assert.equal(count,2);
    });
    await test('abrir herói a partir de outra aba esconde o painel anterior',async p=>{
      await p.route('**/api/heroi/Ran',r=>json(r,hero(123)));
      await home(p);
      await p.evaluate(()=>trocarGuia('tiermaker'));
      await p.evaluate(()=>abrirHeroi('Ran'));
      assert(await p.locator('#detalhe').isVisible());
      assert(!(await p.locator('#painel-tiermaker').isVisible()));
    });
    await test('artefatos recuperam depois de HTTP 503',async p=>{
      let count=0;
      await p.route('**/api/codex/artefatos',r=>++count===1?json(r,{erro:'offline'},503):r.continue());
      await home(p);
      await p.evaluate(()=>trocarGuia('artefatos'));
      await p.locator('#art-vazio .nota-retry').click();
      await p.waitForFunction(()=>artIndice?.itens?.length>0);
      assert.equal(count,2);
    });
    await test('explorador recupera depois de falha de rede',async p=>{
      let count=0;
      await p.route(/\/api\/explorador\?/,r=>++count===1?r.abort('failed'):r.continue());
      await home(p);
      await p.evaluate(()=>trocarGuia('explorador'));
      await p.locator('#exp-vazio .nota-retry').click();
      await p.waitForFunction(()=>expIndice!==null);
      assert.equal(count,2);
    });
    await test('links diretos de notas e navegação voltar/avançar',async p=>{
      await p.route('**/api/notas/123',r=>json(r,{titulo:'Nota de teste',conteudo:'<p>Conteúdo de teste</p>',data:'2026-09-11',link:'https://page.onstove.com/',rotulo:'Update'}));
      await home(p,'#nota-123');
      await p.locator('#notas-artigo h3').waitFor();
      assert.equal(await p.locator('#notas-artigo h3').textContent(),'Nota de teste');
      await p.evaluate(()=>trocarGuia('personagens'));
      await p.goBack();
      await p.locator('#notas-artigo h3').waitFor();
      await p.goForward();
      await p.locator('#painel-personagens').waitFor();
    });
    await test('busca do otimizador exibe HTML como texto',async p=>{
      await home(p);
      await p.evaluate(()=>trocarGuia('otimizador'));
      await p.waitForFunction(()=>document.querySelector('#painel-otimizador').getAttribute('aria-busy')==='false');
      await p.locator('#otim-heroi-busca').fill('<img src=x onerror="window.injected=1">');
      await p.waitForTimeout(350);
      assert.equal(await p.locator('#otim-heroi-dropdown img').count(),0);
      assert.equal(await p.evaluate(()=>window.injected),undefined);
      assert((await p.locator('#otim-heroi-dropdown').textContent()).includes('<img'));
    });
    await test('equipamentos importados não inserem marcação',async p=>{
      await home(p,'#otimizador');
      await p.locator('#filtro-spd-min').waitFor();
      const result = await p.evaluate(()=>{
        const text='<img src=x onerror="window.injected=1">';
        const box=document.createElement('div');
        box.innerHTML=otimDetalheBuildHTML({items:[{name:text,equipadoPor:text,slot:'Weapon',set:'set_speed',level:90,mainStat:{type:'att',value:500},substats:[]}]},null);
        return {injected:!!box.querySelector('img[src="x"]'),text:box.textContent};
      });
      assert.equal(result.injected,false);
      assert(result.text.includes('<img'));
    });
    await test('armazenamento bloqueado não derruba ferramentas',async p=>{
      await p.addInitScript(()=>{for(const name of ['getItem','setItem','removeItem']) Storage.prototype[name]=()=>{throw new DOMException('blocked','SecurityError');};});
      await home(p);
      await p.evaluate(()=>trocarGuia('otimizador'));
      await p.waitForTimeout(250);
      assert(await p.locator('#otim-heroi-busca').isVisible());
    });
    await test('menu de ferramentas responde ao teclado',async p=>{
      await home(p);
      await p.locator('#btn-ferramentas-menu').focus();
      await p.keyboard.press('ArrowDown');
      assert.equal(await p.evaluate(()=>document.activeElement.getAttribute('role')),'menuitem');
      await p.keyboard.press('Escape');
      assert.equal(await p.locator('#btn-ferramentas-menu').getAttribute('aria-expanded'),'false');
    });
    await test('datas do explorador em inglês não contêm valores indefinidos',async p=>{
      await p.addInitScript(()=>localStorage.setItem('idioma','en'));
      await home(p,'#explorador');
      await p.waitForFunction(()=>expIndice!==null);
      const fonte=await p.locator('#exp-fonte').textContent();
      assert(!fonte.includes('undefined'));
      assert(fonte.includes('matches'));
    });
    await test('catálogo vazio não causa repetição infinita no otimizador',async p=>{
      let count=0;
      await p.route('**/api/herois',r=>{count++;return json(r,{erro:'offline'},503);});
      await p.goto(base+'/#otimizador');
      await p.waitForFunction(()=>typeof window.inicializarModuloFerramentas==='function'&&!document.querySelector('#painel-otimizador').inert);
      await p.locator('#otim-heroi-busca').focus();
      await p.waitForTimeout(500);
      assert(count<6,`foram disparadas ${count} buscas`);
      await p.locator('#otim-heroi-dropdown .nota-retry').waitFor();
    });
    async function adminPage(p) {
      await p.route('**/api/auth',r=>json(r,{logado:true,usuario:'audit'}));
      await p.route('**/api/estatisticas',r=>json(r,{total:0,top_servidores:[],top_personagens:[]}));
      await p.route('**/api/visitas',r=>json(r,{hoje:{unicos:0,visitas:0},unicos_7d_media:0,por_dia:[]}));
      // Keep the simulated session consistent across authenticated endpoints.
      await p.route('**/api/online',r=>json(r,{agora:0}));
      await p.route('**/api/preview/**',r=>json(r,{},404));
      await p.goto(base+'/admin');
      await p.waitForFunction(()=>herois.length>0 && !!optsSet);
    }
    await test('admin: menu lateral com ícones pequenos e rodapé estilizado',async p=>{
      // o CSS do menu já morou no bloco de uma guia removida e saiu junto:
      // os ícones viraram SVG do tamanho da coluna sem nenhum erro no console
      await adminPage(p);
      const m = await p.evaluate(()=>{
        const icone = document.querySelector('.guia svg').getBoundingClientRect();
        const guia = document.querySelector('.guia').getBoundingClientRect();
        const rodape = getComputedStyle(document.querySelector('.rodape-lateral'));
        const link = getComputedStyle(document.querySelector('.rodape-lateral a'));
        return {icone: [icone.width, icone.height], alturaGuia: guia.height, rodape: rodape.display, sublinhado: link.textDecorationLine};
      });
      assert.deepEqual(m.icone, [18, 18]);
      assert(m.alturaGuia < 60, `guia com ${m.alturaGuia}px de altura`);
      assert.equal(m.rodape, 'flex');
      assert.equal(m.sublinhado, 'none');
    });
    await test('admin: lateral se oculta, volta e lembra a escolha',async p=>{
      await adminPage(p);
      const estado = () => p.evaluate(()=>({
        lateral: getComputedStyle(document.querySelector('aside')).display,
        reabrir: getComputedStyle(document.querySelector('#mostrar-lateral')).display,
        largura: document.querySelector('main').getBoundingClientRect().width,
      }));
      const aberta = await estado();
      assert.equal(aberta.lateral, 'flex');
      assert.equal(aberta.reabrir, 'none');
      await p.locator('#recolher-lateral').click();
      const fechada = await estado();
      assert.equal(fechada.lateral, 'none');
      assert.notEqual(fechada.reabrir, 'none');
      assert(fechada.largura > aberta.largura, 'o conteúdo ocupa o espaço da lateral');
      // a escolha sobrevive à recarga
      await p.reload();
      await p.waitForFunction(()=>herois.length>0);
      assert.equal((await estado()).lateral, 'none');
      // atalho "[" reabre; digitando num campo, não mexe
      await p.keyboard.press('[');
      assert.equal((await estado()).lateral, 'flex');
      await p.locator('.guia[data-g="personagens"]').click();
      await p.locator('#busca').focus();
      await p.keyboard.press('[');
      assert.equal((await estado()).lateral, 'flex');
      assert.equal(await p.locator('#busca').inputValue(), '[');
    });
    await test('admin: voltar à aba do painel atualiza os números na hora',async p=>{
      await adminPage(p);
      let pedidos = 0;
      p.on('request', r => { if (r.url().includes('/api/visitas')) pedidos++; });
      // alt-tab logo depois de atualizar não pede de novo
      await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
      await p.waitForTimeout(200);
      assert.equal(pedidos, 0);
      // voltando depois de um tempo fora, pede na hora
      await p.evaluate(()=>{ ultimaAtualizacaoGeral = Date.now() - 60000; document.dispatchEvent(new Event('visibilitychange')); });
      await p.waitForTimeout(300);
      assert.equal(pedidos, 1);
    });
    await test('admin ignora resposta atrasada de outro herói',async p=>{
      await p.route('**/api/heroi/Ran',async r=>{await new Promise(resolve=>setTimeout(resolve,250));await json(r,hero(111));});
      await p.route('**/api/heroi/Choux',r=>json(r,hero(222)));
      await adminPage(p);
      await p.evaluate(()=>{abrir('Ran');abrir('Choux');});
      await p.waitForTimeout(450);
      assert.equal(await p.locator('#titulo').textContent(),'Choux');
      assert.equal(await p.locator('#f_avg_atk').inputValue(),'222');
    });
    await test('admin mantém alterações quando a conexão falha ao salvar',async p=>{
      await p.route('**/api/heroi/Ran',r=>r.request().method()==='POST'?r.abort('failed'):json(r,hero(111)));
      await adminPage(p);
      await p.evaluate(()=>abrir('Ran'));
      await p.locator('#f_avg_atk').fill('333');
      await p.evaluate(()=>salvar());
      assert.equal(await p.evaluate(()=>sujo),true);
      assert.equal(await p.locator('#f_avg_atk').inputValue(),'333');
    });
    await test('admin mantém novas edições feitas durante o salvamento',async p=>{
      await p.route('**/api/heroi/Ran',async r=>{
        if(r.request().method()==='POST'){await new Promise(resolve=>setTimeout(resolve,250));await json(r,{ok:true});}
        else await json(r,hero(111));
      });
      await adminPage(p);
      await p.evaluate(()=>abrir('Ran'));
      await p.locator('#f_avg_atk').fill('333');
      await p.evaluate(()=>{salvar();});
      await p.locator('#f_avg_atk').fill('444');
      await p.waitForTimeout(350);
      assert.equal(await p.evaluate(()=>sujo),true);
      assert.equal(await p.locator('#f_avg_atk').inputValue(),'444');
      assert(await p.locator('#salvar').isEnabled());
    });
    await test('admin não anuncia reset bem-sucedido quando o servidor falha',async p=>{
      await p.route('**/api/heroi/Ran',r=>r.request().method()==='DELETE'?json(r,{erro:'falha'},500):json(r,hero(111)));
      await adminPage(p);
      await p.evaluate(()=>abrir('Ran'));
      p.on('dialog',d=>d.accept());
      await p.locator('#resetar').click();
      await p.waitForTimeout(150);
      assert((await p.locator('#toasts').textContent()).includes('Não foi possível'));
      assert.equal(await p.locator('#f_avg_atk').inputValue(),'111');
    });
    await test('fallback de imagem do herói funciona pelo data-reserva (sem onerror inline, barrado pela CSP)',async p=>{
      await home(p,'#gvg');
      await p.waitForFunction(()=>typeof window.inicializarModuloFerramentas==='function');
      const ok = await p.evaluate(async()=>{
        const caixa=document.createElement('div');
        caixa.innerHTML=`<img src="/assets/icons/nao-existe-404.webp" alt="" data-reserva="${HEROI_FALLBACK_SVG}">`;
        document.body.appendChild(caixa);
        const img=caixa.firstChild;
        await new Promise(r=>{ if(img.complete && img.src.startsWith('data:')) r(); else { img.addEventListener('load',()=>{ if(img.src.startsWith('data:')) r(); }); setTimeout(r,4000); } });
        return img.src.startsWith('data:image/svg+xml') && img.naturalWidth>0;
      });
      assert.equal(ok,true);
    });
    await test('quem abre com inglês salvo volta ao português idêntico a uma carga limpa',async p=>{
      const ctx=p.context();
      const puxar=async pagina=>{
        await pagina.route('**/api/status',r=>json(r,{online:false}));
        await pagina.route('**/api/live',r=>json(r,{online:null}));
        await pagina.route(/\/api\/notas\?/,r=>json(r,{itens:[],notas:[],tem_mais:false}));
        await pagina.route('**/api/presenca',r=>json(r,{ok:true}));
        await pagina.route('**/api/online',r=>json(r,{online:0}));
      };
      const limpa=await ctx.newPage(); await puxar(limpa);
      await limpa.goto(base+'/#ferramentas',{waitUntil:'domcontentloaded'});
      await limpa.waitForFunction(()=>window.herois?.length>0);
      await limpa.locator('#filtro-spd-min').waitFor();
      const textos=pg=>pg.evaluate(()=>{
        const out=[];
        for(const el of document.querySelectorAll('body *')){
          for(const a of ['placeholder','aria-label','title']){ const v=el.getAttribute(a); if(v && el.id!=='status') out.push(el.tagName+'@'+(el.id||el.className)+'['+a+']='+v); }
        }
        const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
        for(let n=w.nextNode();n;n=w.nextNode()){ const t=n.nodeValue.trim().replace(/\s+/g,' '); if(t && n.parentElement && !['SCRIPT','STYLE'].includes(n.parentElement.tagName)) out.push((n.parentElement.id||n.parentElement.className||n.parentElement.tagName)+'='+t); }
        return out;
      });
      const referencia=(await textos(limpa)).filter(l=>!/status|live|visit|online|agora|atualizado/i.test(l));
      await limpa.close();
      await p.addInitScript(()=>{ try{ localStorage.setItem('idioma','en'); }catch{} });
      await home(p,'#ferramentas');
      await p.locator('#filtro-spd-min').waitFor();
      assert.equal(await p.evaluate(()=>window.idioma),'en');
      await p.evaluate(()=>trocarIdioma('pt'));
      const depois=(await textos(p)).filter(l=>!/status|live|visit|online|agora|atualizado/i.test(l));
      const so=(a,b)=>a.filter(x=>!b.includes(x));
      assert.deepEqual(so(depois,referencia).slice(0,15),[],'texto que ficou diferente do português de uma carga limpa');
      assert.deepEqual(so(referencia,depois).slice(0,15),[],'texto português que não voltou');
    });
    const PARTES=['jogador','notas','explorador','artefatos','tiermaker'];
    const contarPartes=p=>{
      const vistos=[];
      p.on('request',r=>{const m=/\/static\/public-(\w+)\.js/.exec(r.url()); if(m) vistos.push(m[1]);});
      return vistos;
    };
    await test('tela inicial não baixa as partes; cada aba pede a sua uma vez só',async p=>{
      const vistos=contarPartes(p);
      await home(p);
      await p.waitForTimeout(300);
      assert.deepEqual(vistos,[],'a tela inicial não precisa de nenhuma parte');
      for(const g of PARTES){
        await p.evaluate(g=>trocarGuia(g),g);
        await p.waitForFunction(g=>parteCarregada(g),g);
        assert(await p.locator('#painel-'+g).isVisible(),'painel de '+g);
        // ida e volta não baixa de novo
        await p.evaluate(()=>trocarGuia('inicio'));
        await p.evaluate(g=>trocarGuia(g),g);
      }
      assert.deepEqual([...vistos].sort(),[...PARTES].sort());
      const prontas=await p.evaluate(()=>[typeof carregarJogador,typeof carregarNotas,typeof expAbrir,typeof artAbrir,typeof tmInicializar]);
      assert.deepEqual(prontas,Array(5).fill('function'));
    });
    await test('link direto abre a aba sob demanda já com o código dela',async p=>{
      for(const g of PARTES){
        await p.goto('about:blank');
        await p.goto(base+'/#'+g,{waitUntil:'domcontentloaded'});
        await p.waitForFunction(g=>window.herois?.length>0&&parteCarregada(g)&&!document.getElementById('painel-'+g).classList.contains('oculto'),g);
        assert.equal(await p.evaluate(()=>rotaDoEndereco()),'#'+g);
      }
    });
    await test('passar o ponteiro no botão da aba adianta a parte dela',async p=>{
      const vistos=contarPartes(p);
      await home(p);
      await p.locator('.guia[data-g="artefatos"], [data-g="artefatos"]').first().dispatchEvent('pointerover');
      await p.waitForFunction(()=>parteCarregada('artefatos'));
      assert.deepEqual(vistos,['artefatos']);
      assert(await p.locator('#boas-vindas').isVisible(),'adiantar não troca de aba');
    });
    await test('parte que não chega avisa e a abertura seguinte tenta de novo',async p=>{
      let pedidos=0;
      await p.route('**/static/public-notas.js*',r=>++pedidos===1?r.abort():r.continue());
      await home(p);
      await p.evaluate(()=>trocarGuia('notas'));
      await p.locator('#app-toast.visivel').waitFor();
      assert.match(await p.locator('#app-toast').innerText(),/Não foi possível carregar esta aba/);
      assert.equal(await p.evaluate(()=>parteCarregada('notas')),false);
      // a tela continua utilizável sem a parte
      await p.evaluate(()=>trocarIdioma('en'));
      await p.evaluate(()=>trocarIdioma('pt'));
      await p.evaluate(()=>trocarGuia('inicio'));
      await p.evaluate(()=>trocarGuia('notas'));
      await p.waitForFunction(()=>parteCarregada('notas'));
      assert.equal(pedidos,2);
    });
    await test('arte mais larga que a caixa do cartão preenche a altura',async p=>{
      // a arte da Psyche tem 222x89; a caixa é de 190x89. Com `contain` ela
      // encolhia e deixava faixa vazia embaixo do cartão.
      const svg=(w)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="89"><rect width="${w}" height="89" fill="#c33"/></svg>`;
      await p.route(/arte_c1144\.webp/,r=>r.fulfill({status:200,contentType:'image/svg+xml',body:svg(222)}));
      await p.goto(base+'/personagens',{waitUntil:'domcontentloaded'});
      const larga=p.locator('.grade-herois .item',{hasText:'Abigail'}).first();
      await larga.scrollIntoViewIfNeeded();
      await larga.locator('img.arte.larga').waitFor({state:'attached'});
      assert.equal(await larga.locator('img.arte').evaluate(i=>getComputedStyle(i).objectFit),'cover');
      // arte que cabe continua inteira, centrada na caixa
      const comum=await p.locator('.grade-herois .item img.arte').evaluateAll(l=>l
        .filter(i=>i.complete&&i.naturalWidth&&i.naturalWidth*89<=i.naturalHeight*190)
        .map(i=>[i.classList.contains('larga'),getComputedStyle(i).objectFit]));
      assert(comum.length>0,'nenhuma arte comum carregou');
      assert(comum.every(([l,f])=>!l&&f==='contain'),JSON.stringify(comum.slice(0,5)));
    });
    await test('arte com ajuste anda só se ainda for a arte medida',async p=>{
      // Ravi e Sigret novas têm o rosto mais à direita que os outros; o
      // ajuste do data/ajuste_arte_catalogo.json só vale para a largura anotada
      const svg=(w)=>`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="89"><rect width="${w}" height="89" fill="#3c3"/></svg>`;
      await p.route(/arte_c1144\.webp/,r=>r.fulfill({status:200,contentType:'image/svg+xml',body:svg(150)}));
      await p.route(/arte_c1003\.webp/,r=>r.fulfill({status:200,contentType:'image/svg+xml',body:svg(150)}));
      await p.route(/\/api\/herois(\?|$)/,async r=>{
        const res=await r.fetch(); const lista=await res.json();
        for(const h of lista){
          if(h.codigo==='c1144')h.arte_ajuste={largura:150,deslocamento:-0.1};
          if(h.codigo==='c1003')h.arte_ajuste={largura:160,deslocamento:-0.1};
        }
        await r.fulfill({response:res,json:lista});
      });
      await p.goto(base+'/personagens',{waitUntil:'domcontentloaded'});
      const medida=p.locator('.grade-herois .item',{hasText:'Abigail'}).first();
      await medida.scrollIntoViewIfNeeded();
      await p.waitForFunction(()=>[...document.querySelectorAll('.grade-herois .item')]
        .find(c=>c.querySelector('.nome')?.textContent==='Abigail')?.querySelector('img.arte')?.style.translate);
      assert.equal(await medida.locator('img.arte').evaluate(i=>getComputedStyle(i).translate),'-10%');
      // arte de outra largura (o arquivo foi trocado): fica onde está
      const outra=p.locator('.grade-herois .item img.arte[data-src*="arte_c1003"], .grade-herois .item img.arte[src*="arte_c1003"]').first();
      await outra.scrollIntoViewIfNeeded();
      await outra.evaluate(i=>i.complete&&i.naturalWidth?0:new Promise(ok=>i.addEventListener('load',ok,{once:true})));
      assert.equal(await outra.evaluate(i=>i.naturalWidth),150);
      assert.equal(await outra.evaluate(i=>i.style.translate),'');
    });
    console.log(`${passed} regressões de interface passaram.`);
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
