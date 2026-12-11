// Roda contra o servidor isolado de testes (tests/test_site.py).
// Usa o runtime e os rigs reais. TEST_BROWSER: msedge, chrome, brave, firefox, chromium ou webkit.
const {chromium, firefox, webkit} = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const output = path.resolve('scratch/animation-performance');
const preference = 'personagens-animacoes-pausadas';
fs.mkdirSync(output, {recursive:true});

// Firefox antigo bloqueia o eval interno de waitForFunction pela CSP. Consulta
// pelo protocolo de testes sem desativar a política de segurança da página.
async function until(page, predicate, arg) {
  const deadline=Date.now()+30000;
  while (Date.now()<deadline) {
    if (await page.evaluate(predicate,arg)) return;
    await page.waitForTimeout(50);
  }
  assert.fail('Estado esperado não chegou: '+predicate.toString());
}

async function observe(page) {
  await page.route('**/api/status',r=>r.fulfill({json:{online:false}}));
  await page.route('**/api/live',r=>r.fulfill({json:{online:false}}));
  await page.route('**/static/spine-player.js?*',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,body:(await response.text())+`\n;(()=>{
      const Original=spine.SpinePlayer, draw=Original.prototype.drawFrame;
      window.playersDeTeste=[];
      Original.prototype.drawFrame=function(next){
        this.testFrames=(this.testFrames||0)+1;
        return draw.call(this,next);
      };
      spine.SpinePlayer=function(node,config){const player=new Original(node,config);playersDeTeste.push(player);return player;};
      spine.SpinePlayer.prototype=Original.prototype;
    })();`});
  });
}
const button = p=>p.locator('#detalhe [data-pausar-animacoes]');
const ready = p=>p.locator('.builds-palco-vivo').waitFor({timeout:30000});
const sample = p=>p.evaluate(()=>playersDeTeste.map(p=>({
  frames:p.testFrames, time:p.animationState?.getCurrent(0)?.trackTime,
  stopped:p.stopRequestAnimationFrame, pending:p.animationFrameId,
  width:p.canvas.width, height:p.canvas.height, cssWidth:p.canvas.clientWidth, cssHeight:p.canvas.clientHeight,
  lost:p.context.gl.isContextLost(), connected:p.canvas.isConnected,
})));
async function frozen(p) {
  await p.waitForTimeout(200); // observer/resize e transição da entrada
  const a=await sample(p);
  assert(a.every(p=>p.stopped && p.pending===null),'Pausa cancela todos os loops, inclusive o cartão atrás do modal');
  await p.waitForTimeout(500);
  const b=await sample(p);
  assert.deepEqual(b.map(p=>[p.frames,p.time]),a.map(p=>[p.frames,p.time]),'Pausado não calcula nem desenha quadros');
}

(async()=>{
  const channel=process.env.TEST_BROWSER || 'msedge';
  const browser=await ({firefox,webkit}[channel] || chromium).launch({headless:true,
    ...(['chrome','msedge'].includes(channel)?{channel}:{}),
    ...(process.env.TEST_BROWSER_EXECUTABLE?{executablePath:process.env.TEST_BROWSER_EXECUTABLE}:{}),
  });
  let passed=0;
  async function test(name,run,options={}) {
    const ctx=await browser.newContext({viewport:{width:1440,height:1000},...options});
    const p=await ctx.newPage();const errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await observe(p);
    try {await run(p,ctx);assert.deepEqual(errors,[]);passed++;console.log('OK',name);}
    finally {await ctx.close();}
  }
  async function open(p,hero='Ran') {
    await p.goto(base+'/#personagem/'+encodeURIComponent(hero),{waitUntil:'domcontentloaded'});
    await ready(p);
  }
  try {
    await test('FPS acompanha o monitor, densidade nativa, pausa real e retomada',async p=>{
      await open(p);await p.waitForTimeout(500);
      const a=(await sample(p))[0];
      const rate=await p.evaluate(()=>new Promise(resolve=>{
        const start=performance.now(),frames=playersDeTeste[0].testFrames;let refreshes=0;
        const tick=now=>{
          refreshes++;
          if(now-start<1600)requestAnimationFrame(tick);
          else resolve({frames:playersDeTeste[0].testFrames-frames,refreshes,seconds:(now-start)/1000});
        };
        requestAnimationFrame(tick);
      }));
      const fps=rate.frames/rate.seconds,tela=rate.refreshes/rate.seconds;
      assert(fps<=61,`Fixo em 60 FPS: ${JSON.stringify(rate)}`);
      // Tela até 60 Hz: um desenho por atualização. Acima, a média fecha perto de 60.
      assert(tela<=62 ? Math.abs(rate.frames-rate.refreshes)<=3 : fps>=56,`Fluido até o teto: ${JSON.stringify(rate)}`);
      console.log('FPS',channel,fps.toFixed(1),'tela',tela.toFixed(1));
      const b=(await sample(p))[0];
      assert(b.time-a.time>1 && b.time-a.time<2,'O movimento acompanha o tempo real');
      assert.equal(b.width,b.cssWidth);assert.equal(b.height,b.cssHeight);
      await button(p).click();await frozen(p);
      const pose=await p.evaluate(()=>playersDeTeste[0].canvas.toDataURL());
      await p.waitForTimeout(200);
      assert.equal(await p.evaluate(()=>playersDeTeste[0].canvas.toDataURL()),pose,'Mantém a mesma imagem visível');
      assert(pose.length>10000,'Quadro congelado contém o personagem');
      assert.equal(await p.evaluate(key=>localStorage.getItem(key),preference),'1');
      await p.locator('#detalhe .card-heroi').screenshot({path:path.join(output,channel+'-pausado-desktop.png')});
      await button(p).click();
      await until(p,t=>playersDeTeste[0].animationState.getCurrent(0).trackTime>t,b.time);
      assert.equal(await p.evaluate(key=>localStorage.getItem(key),preference),'0');
    });
    await test('preferência global sobrevive a modal, outro herói, Samuh, reload e idioma',async p=>{
      await open(p);await button(p).click();await frozen(p);
      await p.locator('#builds-ampliar').click();
      await p.locator('.builds-midia-cena-palco-vivo').waitFor();await frozen(p);
      assert.equal((await sample(p)).length,2);
      await p.locator('#builds-visualizador [data-pausar-animacoes]').click();
      await until(p,()=>!playersDeTeste[1].stopRequestAnimationFrame);
      assert((await sample(p))[0].stopped,'Retomada global respeita pausa local do cartão coberto');
      await p.locator('#builds-visualizador [data-pausar-animacoes]').click();await frozen(p);
      await p.keyboard.press('Escape');await frozen(p);
      await p.evaluate(()=>{location.hash='#personagem/Abyssal%20Yufine';});
      await until(p,()=>playersDeTeste.length===3 && playersDeTeste.at(-1).loaded);
      await ready(p);await frozen(p);
      await p.reload();await ready(p);await frozen(p);
      assert.equal(await p.locator('.builds-palco').getAttribute('data-enquadramento'),'cache');
      await p.evaluate(()=>trocarIdioma('en'));await ready(p);
      assert.equal(await button(p).innerText(),'Resume animations');await frozen(p);
      await p.evaluate(()=>{location.hash='#samuh/Ran';});
      await p.locator('.samuh-palco-vivo').waitFor({timeout:30000});await frozen(p);
      assert.equal(await p.locator('#painel-samuh [data-pausar-animacoes]').innerText(),'Resume animations');
      await p.locator('#painel-samuh [data-pausar-animacoes]').click();
      await until(p,()=>!playersDeTeste.at(-1).stopRequestAnimationFrame);
    });
    await test('outro separador recebe pausa e retomada; remontagem não restaura loop antigo',async(p,ctx)=>{
      await open(p);
      const other=await ctx.newPage();await observe(other);await open(other,'Achates');
      await button(other).click();await frozen(other);await frozen(p);
      await button(other).click();
      await until(p,()=>!playersDeTeste[0].stopRequestAnimationFrame);
      await p.evaluate(()=>{location.hash='#personagem/Achates';});await ready(p);
      await until(p,()=>playersDeTeste.length===2 && playersDeTeste[0].context.gl.isContextLost());
      assert((await sample(p))[0].stopped);
      await other.close();
    });
    await test('fora da tela e aba oculta param; voltar não ignora pausa global',async p=>{
      await open(p);
      await p.evaluate(()=>{document.querySelector('main').scrollTop=1e6;});
      await until(p,()=>playersDeTeste[0].stopRequestAnimationFrame);await frozen(p);
      await p.evaluate(()=>document.querySelector('main').scrollTo(0,0));
      await until(p,()=>!playersDeTeste[0].stopRequestAnimationFrame);
      await p.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
      await frozen(p);
      await p.evaluate(()=>{PalcoSpine.pausarTodas();delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
      await frozen(p);
    });
    await test('janela sem foco para; voltar o foco retoma',async p=>{
      await open(p);
      await p.evaluate(()=>{document.hasFocus=()=>false;window.dispatchEvent(new Event('blur'));});
      await until(p,()=>playersDeTeste[0].stopRequestAnimationFrame);await frozen(p);
      const t=(await sample(p))[0].time;
      await p.evaluate(()=>{delete document.hasFocus;window.dispatchEvent(new Event('focus'));});
      await until(p,t=>playersDeTeste[0].animationState.getCurrent(0).trackTime>t,t);
    });
    await test('mobile 2x: pausa salva, resize mantém pose e botões cabem',async p=>{
      await p.addInitScript(key=>localStorage.setItem(key,'1'),preference);
      await open(p);await frozen(p);
      const bones=()=>p.evaluate(()=>playersDeTeste[0].skeleton.bones.map(b=>[b.x,b.y,b.rotation,b.scaleX,b.scaleY]));
      const initialPose=await bones();
      await p.reload();await ready(p);await frozen(p);
      assert.deepEqual(await bones(),initialPose,'Cache e primeira visita exibem a mesma pose do idle pausado');
      const a=(await sample(p))[0];assert.equal(a.width,a.cssWidth*2);
      assert.equal(a.height,a.cssHeight*2);
      await p.setViewportSize({width:430,height:900});
      await p.waitForTimeout(300);await frozen(p);
      const b=(await sample(p))[0];assert.equal(a.time,b.time);assert.notEqual(a.width,b.width);
      assert.equal(b.width,b.cssWidth*2);assert.equal(b.height,b.cssHeight*2);
      assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
      const box=await button(p).boundingBox();assert(box.x>=0 && box.x+box.width<=430);
      await p.screenshot({path:path.join(output,channel+'-pausado-mobile.png')});
      await p.locator('#builds-ampliar').click();await p.locator('.builds-midia-cena-palco-vivo').waitFor();await frozen(p);
      const controls=await p.locator('#builds-visualizador [data-pausar-animacoes]').boundingBox();
      assert(controls.x>=0 && controls.x+controls.width<=430);
    },{viewport:{width:390,height:844},deviceScaleFactor:2});
    await test('movimento reduzido é padrão até a escolha explícita do visitante',async p=>{
      await open(p);await frozen(p);
      assert.equal(await button(p).innerText(),'Retomar animações');
      await button(p).click();await until(p,()=>!playersDeTeste[0].stopRequestAnimationFrame);
      await p.reload();await ready(p);assert.equal(await button(p).innerText(),'Pausar animações');
      assert.equal((await sample(p))[0].stopped,false);
    },{reducedMotion:'reduce'});
    await test('storage indisponível não impede a pausa na visita atual',async p=>{
      await p.addInitScript(()=>{
        Storage.prototype.getItem=function(){throw new DOMException('blocked','SecurityError');};
        Storage.prototype.setItem=function(){throw new DOMException('blocked','SecurityError');};
      });
      await open(p);await button(p).click();await frozen(p);
      await button(p).click();await until(p,()=>!playersDeTeste[0].stopRequestAnimationFrame);
    });
    await test('catálogo escondido não observa imagens; voltar retoma o carregamento',async p=>{
      await p.addInitScript(()=>{
        const Original=IntersectionObserver;window.testObservers=new Map();
        window.IntersectionObserver=class extends Original {
          constructor(...args){super(...args);testObservers.set(this,new Set());}
          observe(node){testObservers.get(this).add(node);super.observe(node);}
          unobserve(node){testObservers.get(this).delete(node);super.unobserve(node);}
          disconnect(){testObservers.get(this).clear();super.disconnect();}
        };
      });
      await open(p);
      const pending=()=>p.evaluate(()=>[...testObservers.values()].flatMap(s=>[...s]).filter(n=>n.matches('img[data-src]')).length);
      assert.equal(await pending(),0,'Não mantém centenas de alvos do catálogo oculto');
      await p.locator('#voltar').click();await p.locator('#painel-personagens').waitFor();
      await until(p,()=>[...testObservers.values()].some(s=>[...s].some(n=>n.matches('img[data-src]'))));
      await p.evaluate(()=>{
        window.testPendingImage=[...document.querySelectorAll('#painel-personagens img[data-src]')].at(-1);
        window.testPendingSource=testPendingImage.dataset.src;testPendingImage.scrollIntoView();
      });
      await until(p,()=>!testPendingImage.dataset.src && testPendingImage.getAttribute('src')===testPendingSource);
      await p.evaluate(()=>abrirHeroi('Ran'));await ready(p);
      assert.equal(await pending(),0);
    });
    await test('restauração do contexto refaz os caches gráficos e permite retomar',async p=>{
      await open(p);await button(p).click();await frozen(p);
      const result=await p.evaluate(()=>new Promise((resolve,reject)=>{
        const p=playersDeTeste[0],gl=p.context.gl,ext=gl.getExtension('WEBGL_lose_context');
        if(!ext){resolve({unsupported:true});return;}
        const timer=setTimeout(()=>reject(new Error('Contexto não restaurou')),10000);
        p.canvas.addEventListener('webglcontextrestored',()=>{
          clearTimeout(timer);gl.getError();p.drawFrame(false);
          resolve({error:gl.getError(),image:p.canvas.toDataURL().length});
        },{once:true});
        p.canvas.addEventListener('webglcontextlost',()=>setTimeout(()=>ext.restoreContext(),100),{once:true});
        ext.loseContext();
      }));
      assert(!result.unsupported,'Navegador de teste deve oferecer WEBGL_lose_context');
      assert.equal(result.error,0);assert(result.image>10000);
      await button(p).click();await until(p,()=>!playersDeTeste[0].stopRequestAnimationFrame);
    });
    if(channel==='msedge') {
      await test('equivalência visual ao renderizador original em seis rigs e oito poses',async p=>{
        const referenceContext=await browser.newContext({viewport:{width:1440,height:1000}});
        try {
          const reference=await referenceContext.newPage();await observe(reference);
          const source=fs.readFileSync('static/spine-stage.js','utf8').replace('otimizarRenderizador(player);','/* renderer original para comparação */');
          await reference.route('**/static/spine-stage.js?*',r=>r.fulfill({contentType:'text/javascript',body:source}));
          for(const page of [p,reference])await page.addInitScript(key=>localStorage.setItem(key,'1'),preference);
          const poses=page=>page.evaluate(()=>{
            const p=playersDeTeste.at(-1),track=p.animationState.getCurrent(0);
            const result=[];
            for(let i=0;i<8;i++){
              track.trackTime=track.animation.duration*i/8;p.skeleton.setToSetupPose();p.animationState.apply(p.skeleton);p.drawFrame(false);
              result.push(p.canvas.toDataURL());
            }
            return result;
          });
          for(const hero of ['Ran','Abyssal Yufine','Ainz Ooal Gown','Belian','Dragon Bride Senya','Hellion Lua']){
            await open(p,hero);await open(reference,hero);await p.waitForTimeout(150);
            const images=await poses(reference);
            const differences=await p.evaluate(async refs=>{
              const p=playersDeTeste.at(-1),track=p.animationState.getCurrent(0),canvas=document.createElement('canvas');
              canvas.width=p.canvas.width;canvas.height=p.canvas.height;const ctx=canvas.getContext('2d',{willReadFrequently:true}),results=[];
              for(let i=0;i<refs.length;i++){
                track.trackTime=track.animation.duration*i/8;p.skeleton.setToSetupPose();p.animationState.apply(p.skeleton);p.drawFrame(false);
                ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(p.canvas,0,0);
                const actual=ctx.getImageData(0,0,canvas.width,canvas.height).data;
                const img=new Image();img.src=refs[i];await img.decode();
                ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0);
                const expected=ctx.getImageData(0,0,canvas.width,canvas.height).data;
                let max=0,pixels=0,sum=0,squares=0;
                // Trocar lotes pode arredondar bordas MSAA. O erro agregado
                // deve ser minúsculo; a comparação exata de hashes é instável.
                // Compara cor premultiplicada: RGB em alfa quase zero não deve
                // transformar um arredondamento invisível em falso erro grande.
                for(let j=0;j<actual.length;j+=4){
                  let delta=Math.abs(actual[j+3]-expected[j+3]);
                  sum+=delta;squares+=delta*delta;
                  for(let c=0;c<3;c++){
                    const d=Math.abs(actual[j+c]*actual[j+3]-expected[j+c]*expected[j+3])/255;
                    delta=Math.max(delta,d);sum+=d;squares+=d*d;
                  }
                  if(delta>0)pixels++;max=Math.max(max,delta);
                }
                results.push({max,pixels,total:canvas.width*canvas.height,mean:sum/actual.length,rms:Math.sqrt(squares/actual.length)});
              }
              return results;
            },images);
            assert(differences.every(d=>d.mean<=.005 && d.rms<=.1 && d.pixels<=d.total*.005),hero+': '+JSON.stringify(differences));
          }
        } finally {await referenceContext.close();}
      });
      await test('WebGL1 mantém o caminho compatível sem VAO nem mipmaps NPOT',async p=>{
        await p.addInitScript(()=>{
          const original=HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext=function(type,...args){return type==='webgl2'?null:original.call(this,type,...args);};
        });
        await open(p);assert(await p.evaluate(()=>!(playersDeTeste[0].context.gl instanceof WebGL2RenderingContext)));
        await button(p).click();await frozen(p);await button(p).click();
        await until(p,()=>!playersDeTeste[0].stopRequestAnimationFrame);
      });
    }
    console.log(`${passed} testes de animação passaram (${channel}).`);
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
