// Benchmark opcional: servidor tests/test_site.py --serve e SPINE_BASELINE
// apontando para uma cópia anterior de spine-stage.js. Não altera a aplicação.
const {chromium,firefox,webkit}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs=require('node:fs');
const path=require('node:path');
const channel=process.env.TEST_BROWSER || 'msedge';
const base=process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const out=path.resolve('scratch/animation-performance');
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await ({firefox,webkit}[channel]||chromium).launch({headless:true,
  ...(['chrome','msedge'].includes(channel)?{channel}:{}),
  ...(process.env.TEST_BROWSER_EXECUTABLE?{executablePath:process.env.TEST_BROWSER_EXECUTABLE}:{}),
 });
 const results=[];
 try{
  const root=['firefox','webkit'].includes(channel)?null:await browser.newBrowserCDPSession();
  for(const variant of (process.env.SPINE_BASELINE?['before','native']:['native'])){
   for(const hero of ['Ran','Abyssal Yufine']){
    const ctx=await browser.newContext({viewport:{width:1440,height:1000},deviceScaleFactor:1}),p=await ctx.newPage();
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/api/status',r=>r.fulfill({json:{online:false}}));
    await p.route('**/api/live',r=>r.fulfill({json:{online:false}}));
    if(variant==='before')await p.route('**/static/spine-stage.js?*',r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync(process.env.SPINE_BASELINE,'utf8')}));
    if(variant==='before' && process.env.PUBLIC_BASELINE)await p.route('**/static/public.js?*',r=>r.fulfill({contentType:'text/javascript',body:fs.readFileSync(process.env.PUBLIC_BASELINE,'utf8')}));
    await p.route('**/static/spine-player.js?*',async r=>{
     const response=await r.fetch();await r.fulfill({response,body:(await response.text())+`\n;(()=>{
      const Original=spine.SpinePlayer,draw=Original.prototype.drawFrame;window.playersDeTeste=[];
      Original.prototype.drawFrame=function(next){const start=performance.now();const result=draw.call(this,next);this.drawCount=(this.drawCount||0)+1;this.drawMs=(this.drawMs||0)+performance.now()-start;return result;};
      spine.SpinePlayer=function(node,config){const p=new Original(node,config);playersDeTeste.push(p);return p;};spine.SpinePlayer.prototype=Original.prototype;
     })();`});
    });
    await p.goto(base+'/#personagem/'+encodeURIComponent(hero),{waitUntil:'domcontentloaded'});
    await p.locator('.builds-palco-vivo').waitFor({timeout:45000});await p.waitForTimeout(1500);
    const cdp=root?await ctx.newCDPSession(p):null;if(cdp)await cdp.send('Performance.enable');
    const metrics=async()=>cdp?Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value])):null;
    const processes=async()=>root?(await root.send('SystemInfo.getProcessInfo')).processInfo:null;
    const sample=()=>p.evaluate(()=>{const p=playersDeTeste.at(-1);return{frames:p.drawCount,drawMs:p.drawMs,at:performance.now(),width:p.canvas.width,height:p.canvas.height,stopped:p.stopRequestAnimationFrame};});
    for(const mode of (variant==='native'?['playing','paused']:['playing'])){
     if(mode==='paused'){await p.locator('#detalhe [data-pausar-animacoes]').click();await p.waitForTimeout(250);}
     const a=await sample(),ma=await metrics(),pa=await processes();await p.waitForTimeout(6000);
     const b=await sample(),mb=await metrics(),pb=await processes(),seconds=(b.at-a.at)/1000;
     const prior=new Map(pa?.map(p=>[p.id,p.cpuTime]));
     const cpu=pb?.filter(p=>prior.has(p.id)).reduce((sum,p)=>sum+p.cpuTime-prior.get(p.id),0);
     const result={browser:channel,version:browser.version(),variant,hero,mode,fps:(b.frames-a.frames)/seconds,
      drawMsPerSecond:(b.drawMs-a.drawMs)/seconds,
      mainThreadMsPerSecond:ma?(mb.TaskDuration-ma.TaskDuration)*1000/seconds:null,
      browserCpuMsPerSecond:cpu==null?null:cpu*1000/seconds,canvas:[b.width,b.height],stopped:b.stopped};
     results.push(result);console.log(JSON.stringify(result));
    }
    if(errors.length)throw new Error(errors.join('\n'));
    await ctx.close();
   }
  }
  fs.writeFileSync(path.join(out,'native-'+channel+'.json'),JSON.stringify(results,null,2));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
