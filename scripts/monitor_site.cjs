// Read-only production smoke checks. Favorites live in a disposable browser.
//
// Ferramenta do dono: confere o site no ar e o painel local. Quem clonar o
// repositório deve apontar para o próprio servidor, nunca para o site do
// projeto, com estas variáveis de ambiente:
//   EPIC7_SITE_URL    site público  (padrão: https://epicseven.takinhaflix.com)
//   EPIC7_PAINEL_URL  painel local  (padrão: http://127.0.0.1:8711)
// Como rodar e o que é verificado: docs/monitoramento-site.md.
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const slug = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const SITE_PADRAO = 'https://epicseven.takinhaflix.com';
const PAINEL_PADRAO = 'http://127.0.0.1:8711';

// Endereço vindo do ambiente. Vazio usa o padrão; valor inválido para o monitor
// (saída 2) em vez de cair calado no site do projeto.
function urlBase(nome, padrao) {
  const valor = String(process.env[nome] || '').trim();
  if (!valor) return padrao;
  let url;
  try { url = new URL(valor); } catch { throw new Error(`${nome} inválida: ${valor}`); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error(`${nome} precisa começar com http:// ou https://`);
  return valor.replace(/\/+$/, '');
}

function timelineGaps(data, catalog, now = Date.now()) {
  const byName = new Map();
  for (const [code, item] of Object.entries(catalog)) {
    const key = slug(item.nome || item.name);
    if (!key) continue;
    if (!byName.has(key)) byName.set(key, new Set());
    byName.get(key).add(code);
  }
  const gaps = new Set();
  for (const event of data.itens) {
    if (event.fim < now || event.inicio > now + 14 * 86400000) continue;
    for (const artifact of event.artefatos || []) {
      const candidates = byName.get(slug(artifact.id));
      const actual = data.artefatos?.[artifact.id];
      if (candidates?.size === 1) {
        const expected = [...candidates][0];
        if (actual?.codigo !== expected || !actual?.icone) gaps.add(`${artifact.id}: esperado ${expected}, código ou imagem ausente/incorreto`);
      }
    }
  }
  return [...gaps];
}

function transition(previous, checks) {
  const before = new Map((previous?.checks || []).filter(c => !c.ok).map(c => [c.id, c]));
  const failed = checks.filter(c => !c.ok);
  const now = new Set(failed.map(c => c.id));
  return {
    newIssues: failed.filter(c => !before.has(c.id)).map(c => c.id),
    recovered: [...before.keys()].filter(id => checks.some(c => c.id === id && c.ok) && !now.has(id)),
    ongoing: failed.filter(c => before.has(c.id)).map(c => c.id),
  };
}

function preserveUnverified(previous, checks) {
  const executed = new Set(checks.map(c => c.id));
  return [...checks, ...(previous?.checks || []).filter(c => !c.ok && !executed.has(c.id))
    .map(c => ({...c, skipped:true}))];
}

async function readJson(file) { return JSON.parse(await fs.readFile(file, 'utf8')); }
async function atomicJson(file, data) {
  await fs.mkdir(path.dirname(file), {recursive:true});
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    await fs.writeFile(temporary, JSON.stringify(data, null, 2)+'\n', 'utf8');
    for (let i=0;;i++) {
      try { await fs.rename(temporary, file); break; }
      catch(e) { if(i>=5 || !['EPERM','EACCES','EBUSY'].includes(e.code)) throw e; await new Promise(r=>setTimeout(r,100)); }
    }
  } finally { await fs.rm(temporary, {force:true}); }
}

async function run() {
  const {chromium} = require('playwright');
  const base = urlBase('EPIC7_SITE_URL', SITE_PADRAO);
  const painel = urlBase('EPIC7_PAINEL_URL', PAINEL_PADRAO);
  const output = path.join(root, 'logs', 'site-monitor', 'latest.json');
  let previous = null;
  try { previous = await readJson(output); } catch(e) { if(e.code !== 'ENOENT') throw e; }
  const checks = [];
  async function check(id, task) {
    const started = Date.now();
    for (let attempt=1; attempt<=2; attempt++) {
      try {
        const detail = await task();
        checks.push({id, ok:true, attempts:attempt, durationMs:Date.now()-started, detail:detail || 'OK'});
        return;
      } catch(e) {
        if (attempt === 2) checks.push({id, ok:false, attempts:attempt, durationMs:Date.now()-started, detail:String(e.message).slice(0,1800)});
        else await new Promise(resolve=>setTimeout(resolve,1500));
      }
    }
  }
  await check('painel-local', async () => {
    for (const route of ['/', '/api/auth', '/api/herois']) {
      const r = await fetch(painel+route, {signal:AbortSignal.timeout(15000)});
      assert.equal(r.status,200,`${route}: HTTP ${r.status}`);
      if (route === '/') assert((await r.text()).includes('id="rta-favoritos"'), 'HTML antigo sem favoritos');
      if (route === '/api/auth') assert.equal((await r.json()).logado,false, 'Resposta de autenticação inesperada');
      if (route === '/api/herois') assert((await r.json()).length > 0, 'Catálogo de personagens vazio');
    }
  });
  await check('atualizacao-catalogos', async () => {
    for (const name of ['timeline','lancamentos','nomes_pt']) {
      const stat = await fs.stat(path.join(root,'cache','codex',name+'.json'));
      assert(Date.now()-stat.mtimeMs < 36*3600000, `${name}.json sem atualização há mais de 36 horas`);
    }
  });
  let browser;
  await check('navegador', async () => { browser = await chromium.launch({headless:true,channel:'msedge'}); });
  if (browser) {
    async function visit(hash, task) {
      const context = await browser.newContext({viewport:{width:1280,height:900}});
      const errors = [];
      // No login, writes to APIs, account uploads, or changes to user storage.
      await context.route('**/*', r => ['GET','HEAD'].includes(r.request().method()) ? r.continue() : r.abort());
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      page.on('pageerror', e => errors.push(e.message));
      try {
        const response = await page.goto(base+'/'+hash,{waitUntil:'domcontentloaded',timeout:25000});
        assert.equal(response.status(),200,`Site público: HTTP ${response.status()}`);
        const detail = await task(page);
        assert.deepEqual(errors,[], 'Erros JavaScript na página');
        return detail;
      } finally { await context.close(); }
    }
    try {
      await check('rta-favoritos-publico', () => visit('#jogador', async page => {
        await page.locator('#rta-favoritos').waitFor();
        await page.locator('#rta-busca-nome').fill('Samuhrado');
        const star = page.locator('#rta-busca-resultados .rta-favorito-toggle').first();
        await star.waitFor({timeout:30000}); await star.click();
        assert.equal(await page.locator('#rta-favoritos-lista .rta-perfil-atalho').count(),1);
        await page.reload({waitUntil:'domcontentloaded'});
        await page.locator('#rta-favoritos-lista .rta-perfil-abrir').click();
        await page.locator('#jog-conteudo:not(.oculto)').waitFor({timeout:40000});
        assert.equal(await page.locator('#rta-perfil-favorito').getAttribute('aria-pressed'),'true');
        await page.locator('#rta-perfil-favorito').click();
        assert.equal(await page.locator('#rta-favoritos-lista .rta-perfil-atalho').count(),0);
        return 'Busca real, favorito, recarga, análise pelo atalho e remoção';
      }));
      await check('timeline-publica', () => visit('#timeline', async page => {
        const data = await page.evaluate(async () => {
          const r=await fetch('/api/codex/timeline');if(!r.ok)throw new Error('Timeline HTTP '+r.status);return r.json();
        });
        assert(Array.isArray(data.itens) && data.itens.length, 'Timeline vazia ou inválida');
        const recent = await readJson(path.join(root,'cache','codex','lancamentos.json'));
        const names = await readJson(path.join(root,'cache','codex','nomes_pt.json'));
        const catalog = {...recent.artefatos};
        for(const [code,name] of Object.entries(names.artefatos_en || {})) catalog[code] ||= {nome:name};
        assert.deepEqual(timelineGaps(data,catalog),[], 'Artefatos conhecidos sem associação na timeline');
        await page.locator('#tl-agora:not(.oculto)').waitFor();
        const images = page.locator('#tl-agora .tl-chip[data-art="1"] img');
        const total = await images.count();
        for(let i=0;i<Math.min(total,20);i++) {
          await images.nth(i).scrollIntoViewIfNeeded();
          await images.nth(i).evaluate(img => Promise.race([img.decode(), new Promise((_,reject)=>setTimeout(()=>reject(new Error('Imagem do artefato não carregou')),10000))]));
        }
        return `${data.itens.length} eventos; associação dos artefatos dos próximos 14 dias; ${Math.min(total,20)} imagens verificadas`;
      }));
    } finally { await browser.close(); }
  }
  const complete = preserveUnverified(previous,checks);
  const report = {checkedAt:new Date().toISOString(), base, ok:complete.every(c=>c.ok), checks:complete, ...transition(previous,complete)};
  report.notify = report.newIssues.length > 0 || report.recovered.length > 0;
  await atomicJson(output,report);
  if(report.notify) {
    const historyFile=path.join(root,'logs','site-monitor','incidents.json');
    let history=[];try{history=await readJson(historyFile);}catch(e){if(e.code!=='ENOENT')throw e;}
    await atomicJson(historyFile,[...history,report].slice(-100));
  }
  console.log(JSON.stringify(report,null,2));
  process.exitCode = report.ok ? 0 : 1;
}
module.exports = {timelineGaps,transition,preserveUnverified};
if(require.main === module)run().catch(e=>{console.error('MONITOR_ERROR:',e.stack);process.exitCode=2;});
