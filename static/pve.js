/* PvE: navegação e estatísticas oficiais servidas pelo arquivo local. */
(()=>{'use strict';
 const root=()=>document.getElementById('pve-conteudo');
 const en=()=>window.idioma==='en',tr=(pt,eng)=>en()?eng:pt;
 const MODES=[['cacadas','Caçadas','Hunts'],['abismo','Abismo','Abyss'],['expedicoes','Expedições','Expeditions'],['rift','Fenda','Rift']];
 const LEVELS={cacadas:[['9','Normal','Normal'],['11','Difícil','Hard'],['13','Infernal','Hell']],expedicoes:[['1','Fase 1','Stage 1'],['2','Fase 2','Stage 2'],['3','Fase 3','Stage 3']]};
 const ELEMENTS={fire:['Fogo','Fire'],ice:['Gelo','Ice'],wind:['Terra','Earth'],light:['Luz','Light'],dark:['Trevas','Dark']};
 const JOBS={knight:['Cavaleiro','Knight'],warrior:['Guerreiro','Warrior'],assassin:['Ladrão','Thief'],ranger:['Atirador','Ranger'],mage:['Mago','Mage'],manauser:['Tecelão de Almas','Soul Weaver']};
 const WORLDS={world_global:['Global','Global'],world_eu:['Europa','Europe'],world_asia:['Ásia','Asia'],world_kor:['Coreia','Korea'],world_jpn:['Japão','Japan'],all:['Todos os servidores','All servers']};
 const ICONS={cacadas:'M14 3l7 7-4 4-3-3-7 7 2 2-2 2-5-5 2-2 2 2 7-7-3-3 4-4Z',abismo:'M5 4h14M7 4v5h10v5H7v6m0 0h10m-5-6v6',expedicoes:'m12 3 8 5v8l-8 5-8-5V8l8-5Zm0 5v8m-4-6 8 4m0-4-8 4',rift:'m13 2-6 9 5 2-1 9 6-10-5-2 1-8Z',search:'m21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0'};
 let mode='',target='1',level='13',world='all',hero='',section='1',metadata=null,token=0,search='';
 const saved=new Map();
 // Tamanho do bloco das listas longas (heróis e times): só isso entra no DOM por vez.
 const PAGE=20;
 // Preferências locais: cada navegador começa no andar 1.
 function storedFloor(m){try{const v=localStorage.getItem('pve-floor-'+m);return /^\d+$/.test(v||'')&&Number(v)>=1&&Number(v)<=(m==='abismo'?120:20)?String(Number(v)):'1'}catch{return '1'}}
 function bossName(id,fallback){if(mode==='expedicoes'&&!en())return metadata.expedition_bosses_pt?.[id]||fallback;return en()&&fallback==='Caídes'?'Caides':fallback}

 const node=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
 const button=(cls,text,click)=>{const b=node('button',cls,text);b.type='button';b.onclick=click;return b};
 const label=(map,key)=>map[key]?.[en()?1:0]||key;
 const family=()=>mode==='abismo-desafio'?'abismo':mode;
 const isAbyss=()=>family()==='abismo';
 const pct=x=>x==null?'—':new Intl.NumberFormat(en()?'en-US':'pt-BR',{maximumFractionDigits:2}).format(x)+'%';
 const date=x=>{const s=String(x||'').replace(/-/g,'');if(!/^\d{8}$/.test(s))return '—';return new Intl.DateTimeFormat(en()?'en-US':'pt-BR',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(new Date(`${s.slice(0,4)}-${s.slice(4,6)}-${s.slice(6,8)}T12:00:00Z`))};
 const fold=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 let heroIndex=[null,new Map()];
 const heroInfo=code=>{const list=window.herois||[];if(heroIndex[0]!==list)heroIndex=[list,new Map(list.map(h=>[h.codigo,h]))];return heroIndex[1].get(code)};
 function name(code,fallback){const h=heroInfo(code);return h?(window.nomeHeroi?window.nomeHeroi(h.nome):h.nome):(fallback||code)}
 function icon(key){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');const p=document.createElementNS(svg.namespaceURI,'path');p.setAttribute('d',ICONS[key]);svg.append(p);return svg}
 function elementIcon(key){const img=node('img','pve-elemento');img.src=`/static/element-${key}.png`;img.alt=label(ELEMENTS,key);img.title=img.alt;img.width=22;img.height=22;return img}
 function portrait(code,size=''){
  const h=heroInfo(code),wrap=node('span','pve-retrato '+(size?'pve-retrato-'+size:'')),box=node('span','pve-face');
  const img=node('img');img.alt='';img.loading='lazy';img.decoding='async';
  const src=h?.icone||h?.retrato;if(src)img.src=src;else img.hidden=true;img.onerror=()=>img.hidden=true;box.append(img);
  if(h?.elemento){const el=elementIcon(h.elemento);el.classList.add('pve-face-el');box.append(el)}wrap.append(box);
  if(h?.raridade){const stars=node('span','pve-stars','★'.repeat(h.raridade));stars.setAttribute('aria-label',`${h.raridade} ${tr('estrelas','stars')}`);wrap.append(stars)}return wrap;
 }
 async function json(url){const r=await fetch(url);if(!r.ok)throw Error(tr('Não foi possível carregar as estatísticas.','Could not load the statistics.'));return r.json()}
 function tabs(cls,values,current,change,title){
  const bar=node('div',cls);bar.setAttribute('role','tablist');bar.setAttribute('aria-label',title);
  for(const [value,text]of values){const b=button('pve-tab',text,()=>{if(value!==current)change(value)});b.dataset.value=value;b.dataset.focus=cls+'-'+value;b.setAttribute('role','tab');b.setAttribute('aria-selected',String(value===current));b.setAttribute('aria-controls','pve-resultados');b.tabIndex=value===current?0:-1;if(value===current)b.classList.add('ativo');bar.append(b)}
  bar.onkeydown=e=>{const all=[...bar.children],i=all.indexOf(document.activeElement);if(i<0)return;let next;
   if(e.key==='ArrowRight'||e.key==='ArrowDown')next=(i+1)%all.length;else if(e.key==='ArrowLeft'||e.key==='ArrowUp')next=(i+all.length-1)%all.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=all.length-1;else return;e.preventDefault();all[next].focus();all[next].click()};return bar;
 }
 const modeTitle=()=>MODES.find(x=>x[0]===family())?.[en()?2:1]||'PvE';
 function header(data){
  const top=node('div','pve-topo'),title=node('div','pve-titulo');title.append(node('span','pve-eyebrow',tr('GUIA DE ESTRATÉGIA / PVE','STRATEGY GUIDE / PVE')),node('h1',null,modeTitle()));
  const subs={cacadas:tr('Encontre os heróis e as composições para cada chefe.','Explore heroes and team compositions for each boss.'),abismo:tr('Explore os andares do Abismo e do modo Desafio.','Explore the Abyss floors and Challenge Mode.'),expedicoes:tr('Compare os heróis e times de cada expedição.','Compare heroes and teams for each expedition.'),rift:tr('Consulte os heróis e times da temporada da Fenda.','Explore heroes and teams for the current Rift season.')};title.append(node('p','pve-sub',subs[family()]));
  const side=node('div','pve-topo-lado');side.append(node('span','pve-fonte',tr('Estatísticas oficiais','Official statistics')));const link=node('a','pve-link',tr('Consultar na Stove ↗','View on Stove ↗'));
  const url=new URL(data.source_url);url.searchParams.set('world',world==='all'?'world_global':world);url.searchParams.set('lang','en');url.searchParams.set('ingame','n');if(isAbyss())url.searchParams.set('floor',target);
  if(mode==='cacadas'){url.searchParams.set('dungeon',target);url.searchParams.set('stage',level)}if(mode==='expedicoes'){url.searchParams.set('bosstype',target);url.searchParams.set('bosslevel',level)}
  link.href=url;link.target='_blank';link.rel='noopener noreferrer';side.append(link);top.append(title,side);return top;
 }
 function changeTarget(v){target=v;if(isAbyss())try{localStorage.setItem('pve-floor-'+mode,v)}catch{}hero='';search='';load()}
 function filters(){
  const wrap=node('div','pve-filtros');if(metadata.bosses[mode]){const values=metadata.bosses[mode].map(([v,n])=>[v,bossName(v,n)]);const bar=tabs('pve-chefes',values,target,changeTarget,tr('Chefe','Boss'));for(const b of bar.children){const el=metadata.boss_elements?.[mode]?.[b.dataset.value];if(el)b.prepend(elementIcon(el))}wrap.append(bar)}
  if(isAbyss())wrap.append(tabs('pve-abismo-modos',[['abismo',tr('Normal · 120 andares','Normal · 120 floors')],['abismo-desafio',tr('Desafio · 20 andares','Challenge · 20 floors')]],mode,v=>window.trocarGuia('pve-'+v),tr('Modo do Abismo','Abyss mode')));
  const toolbar=node('div','pve-toolbar'),left=node('div','pve-selecao');
  if(LEVELS[mode])left.append(node('span','pve-label',mode==='expedicoes'?tr('FASE','STAGE'):tr('DIFICULDADE','DIFFICULTY')),tabs('pve-niveis',LEVELS[mode].map(([v,pt,eng])=>[v,en()?eng:pt]),level,v=>{level=v;hero='';search='';load()},tr('Dificuldade','Difficulty')));
  if(isAbyss()){
   left.classList.add('pve-andar');const floor=Number(target),max=mode==='abismo-desafio'?20:120;
   const prev=button('pve-seta','‹',()=>changeTarget(String(floor-1)));prev.disabled=floor===1;prev.setAttribute('aria-label',tr('Andar anterior','Previous floor'));prev.dataset.focus='floor-prev';const next=button('pve-seta','›',()=>changeTarget(String(floor+1)));next.disabled=floor===max;next.setAttribute('aria-label',tr('Próximo andar','Next floor'));next.dataset.focus='floor-next';
   const sel=node('select');sel.setAttribute('aria-label',tr('Andar','Floor'));sel.dataset.focus='floor';for(let i=1;i<=max;i++){const o=node('option',null,`${tr('Andar','Floor')} ${i}`);o.value=i;o.selected=i===floor;sel.append(o)}sel.onchange=()=>changeTarget(sel.value);left.append(node('span','pve-label',tr('ANDAR','FLOOR')),prev,sel,next,node('span','pve-limite',tr(`de ${max}`,`of ${max}`)));
  }
  if(mode==='rift')left.append(node('span','pve-label',riftEnded()?tr('ÚLTIMA TEMPORADA','LAST SEASON'):tr('TEMPORADA ATUAL','CURRENT SEASON')));
  const server=node('label','pve-servidor'),sel=node('select');sel.setAttribute('aria-label',tr('Servidor','Server'));sel.dataset.focus='server';for(const key of Object.keys(WORLDS)){if(key!=='all'&&!metadata.worlds[key])continue;const o=node('option',null,label(WORLDS,key));o.value=key;o.selected=key===world;sel.append(o)}sel.onchange=()=>{world=sel.value;load()};server.append(node('span','pve-label',tr('SERVIDOR','SERVER')),sel);toolbar.append(left,server);wrap.append(toolbar);return wrap;
 }
 function subject(){if(isAbyss())return `${tr('Andar','Floor')} ${target}`;if(mode==='rift')return riftInfo().titulo||tr('Temporada da Fenda','Rift season');const n=metadata.bosses[mode]?.find(x=>x[0]===target)?.[1];return bossName(target,n)}
 const metric=()=>mode==='expedicoes'?tr('Taxa de sucesso','Success rate'):tr('Taxa de uso','Usage rate');
 function infoStrip(data){
  const info=node('div','pve-info'),text=node('div','pve-info-titulo');text.append(node('span','pve-label',isAbyss()?(mode==='abismo-desafio'?tr('ABISMO · DESAFIO','ABYSS · CHALLENGE'):tr('ABISMO · NORMAL','ABYSS · NORMAL')):modeTitle().toUpperCase()));const title=node('h2'),el=metadata.boss_elements?.[mode]?.[target];if(el)title.append(elementIcon(el));title.append(subject());const lvl=LEVELS[mode]?.find(x=>x[0]===level);if(lvl)title.append(node('span','pve-dificuldade',lvl[en()?2:1]));text.append(title);
  const meta=node('div','pve-info-meta'),latest=(data.sources||[]).reduce((a,b)=>!a||b.period>a.period?b:a,null);meta.append(node('span','pve-label',tr('PERÍODO DOS DADOS','DATA PERIOD')),node('span',null,latest?`${latest.start?date(latest.start)+' – ':''}${date(latest.period)}`:'—'),node('small',null,label(WORLDS,world)));info.append(text,meta);return info;
 }
 // crack/info da Stove, guardado pela coleta: nome, regra e datas da temporada
 function riftInfo(){const r=metadata?.rift||{};return (en()&&r.en)||r.pt||r.en||{}}
 function riftEnded(){const r=riftInfo();return !!r.fim&&r.fim<new Date().toISOString().slice(0,10)}
 function emptyState(data){
  let title=tr('Estatísticas indisponíveis','Statistics unavailable'),text;
  if(mode==='rift'&&!hero&&riftEnded()){const r=riftInfo(),nome=r.titulo?` (${r.titulo})`:'';title=tr('Fenda sem temporada','No Rift season');text=tr(`A última temporada${nome} terminou em ${date(r.fim)}; a Stove ainda não publicou dados da próxima.`,`The last season${nome} ended on ${date(r.fim)}; Stove has not published data for the next one yet.`)}
  else if(data.pending){title=tr('Dados em atualização','Updating statistics');text=tr('As estatísticas desta seleção ainda estão sendo coletadas. Consulte novamente mais tarde.','Statistics for this selection are still being collected. Please check again later.')}
  else if(data.unavailable||(!hero&&data.sources?.length))text=tr('A Stove não disponibilizou estatísticas para esta seleção. Você pode consultar outro servidor.','Stove has not provided statistics for this selection. You can try another server.');
  else if(hero){title=tr('Times ainda não disponíveis','Teams not available yet');text=tr('Não há composições arquivadas para este herói nesta publicação. Selecione outro herói do ranking.','No team compositions are archived for this hero in this publication. Select another ranked hero.')}
  else text=tr('Ainda não há uma publicação arquivada para esta seleção.','No publication is archived for this selection yet.');
  const box=node('div','pve-vazio');box.setAttribute('role','status');box.append(icon(family()),node('h3',null,title),node('p',null,text));return box;
 }
 function rankBadge(i){return node('span','pve-rank'+(i<3?' pve-rank-top':''),String(i+1).padStart(2,'0'))}
 function measure(value){const wrap=node('span','pve-medida'),bar=node('span','pve-barra'),fill=node('span');bar.setAttribute('aria-hidden','true');fill.style.width=Math.max(0,Math.min(100,value||0))+'%';bar.append(fill);wrap.append(bar,node('strong',null,pct(value)));return wrap}
 function heroRow(item,i){const row=button('pve-linha',null,()=>{hero=item.hero_code;load()});row.dataset.focus='hero-'+item.hero_code;const h=heroInfo(item.hero_code),who=node('span','pve-quem');who.append(node('strong',null,name(item.hero_code,item.hero_name)));if(h)who.append(node('small',null,[h.elemento&&label(ELEMENTS,h.elemento),h.classe&&label(JOBS,h.classe)].filter(Boolean).join(' · ')));row.append(rankBadge(i),portrait(item.hero_code),who,measure(item.mean),node('span','pve-acao',tr('Ver times →','View teams →')));row.dataset.busca=fold(name(item.hero_code,item.hero_name)+' '+(item.hero_name||''));return row}
 function heroList(data){
  const panel=node('div','pve-lista'),head=node('div','pve-lista-topo'),title=node('div');title.append(node('h3',null,tr('Heróis mais usados','Most used heroes')),node('p',null,tr('Escolha um herói para explorar suas composições.','Select a hero to explore their team compositions.')));
  const searchBox=node('label','pve-busca-wrap'),input=node('input','pve-busca');input.type='search';input.value=search;input.placeholder=tr('Buscar herói…','Search heroes…');input.setAttribute('aria-label',input.placeholder);input.dataset.focus='search';searchBox.append(icon('search'),input);head.append(title,searchBox);panel.append(head);if(!data.items.length){panel.append(emptyState(data));return panel}
  const columns=node('div','pve-colunas');columns.setAttribute('aria-hidden','true');columns.append(node('span',null,'#'),node('span',null,tr('HERÓI','HERO')),node('span',null,metric().toUpperCase()),node('span',null,tr('COMPOSIÇÕES','TEAMS')));panel.append(columns);const rows=node('div','pve-linhas');
  // Só as linhas visíveis existem no DOM. Antes as ~390 linhas eram criadas e
  // escondidas (~5,6 mil elementos); a busca agora filtra este índice e não o DOM.
  // A posição (#) é a do ranking completo, mesmo durante a busca.
  const entries=data.items.map((item,i)=>({item,i,busca:fold(name(item.hero_code,item.hero_name)+' '+(item.hero_name||''))}));
  const noResults=node('p','pve-sem-resultados',tr('Nenhum herói encontrado. Tente outro nome.','No heroes found. Try another name.'));noResults.setAttribute('role','status');
  const footer=node('div','pve-paginacao'),count=node('span'),more=button('pve-voltar',tr('Mostrar mais heróis','Show more heroes'),()=>{limit+=PAGE;filter()});count.setAttribute('role','status');footer.append(count,more);let limit=PAGE;
  const filter=()=>{const q=fold(search),found=q?entries.filter(e=>e.busca.includes(q)):entries,total=found.length;rows.replaceChildren(...found.slice(0,limit).map(e=>heroRow(e.item,e.i)));noResults.hidden=total>0;footer.hidden=total===0;more.hidden=total<=limit;count.textContent=tr(`${Math.min(limit,total)} de ${total} heróis`,`${Math.min(limit,total)} of ${total} heroes`)};
  input.oninput=()=>{search=input.value;limit=PAGE;filter()};filter();panel.append(rows,noResults,footer);return panel;
 }
 function teamCard(item,i){
  const card=node('article','pve-time'),lead=node('div','pve-time-topo'),title=node('div','pve-time-titulo');title.append(rankBadge(i),node('span',null,tr('Composição','Team composition')));const val=node('div','pve-time-medida');val.append(node('small',null,metric()),measure(item.mean));lead.append(title,val);
  const members=node('div','pve-membros');for(const m of item.hero_list){const c=node('div','pve-membro'+(m.hero_code===hero?' foco':''));c.append(portrait(m.hero_code,'g'),node('span','pve-membro-nome',name(m.hero_code,m.hero_name)));members.append(c)}card.append(lead,members);return card;
 }
 function teamView(data,heroes){
  const wrap=node('div','pve-times'),selected=heroes.items.find(x=>x.hero_code===hero);
  const main=node('div','pve-lista'),head=node('div','pve-times-cab'),back=button('pve-voltar',tr('← Todos os heróis','← All heroes'),()=>{hero='';load()});back.dataset.focus='back';const title=node('div');title.append(node('h3',null,name(hero,selected?.hero_name)),node('p',null,tr('Composições com este herói','Team compositions with this hero')));const selectedHero=node('div','pve-heroi-selecionado');selectedHero.append(portrait(hero,'p'),title);head.append(back,selectedHero);main.append(head);
  if(mode==='rift')main.append(tabs('pve-controle',['1','2–8','9–15','16–20','21'].map((v,i)=>[String(i+1),`${tr('Controle','Control')} ${v}`]),section,v=>{section=v;load()},tr('Controle da Fenda','Rift control')));
  if(!data.items.length)main.append(emptyState(data));else{
   // Times em blocos de PAGE, como a lista de heróis. Um herói do Abismo chegou
   // a 708 times (~28 mil elementos, 1,3 s no celular); os mais usados vêm primeiro.
   const cards=node('div','pve-times-grid'),total=data.items.length,footer=node('div','pve-paginacao'),count=node('span');count.setAttribute('role','status');
   let shown=0;const more=button('pve-voltar',tr('Mostrar mais times','Show more teams'),()=>{show(shown+PAGE);more.focus({preventScroll:true})});more.dataset.focus='more-teams';
   const show=n=>{const next=Math.min(n,total);cards.append(...data.items.slice(shown,next).map((item,i)=>teamCard(item,shown+i)));shown=next;more.hidden=shown>=total;count.textContent=tr(`${shown} de ${total} times`,`${shown} of ${total} teams`)};
   footer.append(count,more);show(PAGE);main.append(cards,footer)}
  wrap.append(main);return wrap;
 }
 function notes(data){const wrap=node('div','pve-rodape');if(data.pending&&data.items.length)wrap.append(node('p','pve-nota',tr('Atualização em andamento: mais estatísticas desta seleção estão sendo coletadas.','Update in progress: more statistics for this selection are being collected.')));if(world==='all')wrap.append(node('p','pve-nota',tr('Todos os servidores: média dos percentuais dos servidores em que o herói ou time aparece, com o mesmo peso por servidor.','All servers: mean of the percentages from servers where the hero or team appears, with equal weight per server.')));
  const details=node('details','pve-metodologia');details.append(node('summary',null,tr('Sobre estas estatísticas','About these statistics')),node('p',null,tr('Os números correspondem à publicação mais recente arquivada da Stove. O período pode variar entre modalidades. Os percentuais indicam uso ou sucesso conforme a modalidade; não representam uma contagem de batalhas.','These figures come from the latest archived Stove publication. Reporting periods may vary between modes. Percentages indicate usage or success depending on the mode; they are not battle counts.')),node('p',null,tr('As composições são coletadas para os heróis do topo de cada ranking. Alguns heróis podem ainda não ter times disponíveis.','Team compositions are collected for the top heroes in each ranking. Some heroes may not have team data available yet.')));wrap.append(details);return wrap;
 }
 async function load(){
  const mine=++token,container=root();if(!container)return;const focus=container.contains(document.activeElement)?document.activeElement.dataset.focus:null;
  const scrolls=['.pve-chefes','.pve-controle'].map(s=>[s,container.querySelector(s)?.scrollLeft||0]);
  container.setAttribute('aria-busy','true');container.classList.add('carregando');if(!container.children.length){const loading=node('p','pve-carregando',tr('Carregando estatísticas…','Loading statistics…'));loading.setAttribute('role','status');container.append(loading)}
  try{const params=lvl=>new URLSearchParams({alvo:target,nivel:lvl,servidor:world,periodo:'latest'}),requests=[metadata?Promise.resolve(metadata):json('/api/pve/catalogo'),json('/api/pve/'+mode+'?'+params(level))];if(hero){const q=params(mode==='rift'?section:level);q.set('heroi',hero);requests.push(json('/api/pve/'+mode+'?'+q))}
   const [meta,heroes,teams]=await Promise.all(requests);if(mine!==token)return;metadata=meta;const data=teams||heroes,page=node('div','pve-pagina');page.append(header(heroes));const box=node('div','pve-caixa');box.append(filters());const results=node('div','pve-resultados');results.id='pve-resultados';results.setAttribute('role','tabpanel');results.setAttribute('aria-label',modeTitle());results.append(infoStrip(heroes),hero?teamView(data,heroes):heroList(data));box.append(results);page.append(box,notes(data));container.replaceChildren(page);for(const [s,left]of scrolls){const el=container.querySelector(s);if(el)el.scrollLeft=left}if(focus){const el=[...container.querySelectorAll('[data-focus]')].find(e=>e.dataset.focus===focus);if(el&&!el.disabled)el.focus({preventScroll:true})}
  }catch(error){if(mine===token){const box=node('div','pve-vazio');box.setAttribute('role','alert');box.append(node('h3',null,tr('Não foi possível carregar','Unable to load')),node('p',null,error.message),button('pve-voltar',tr('Tentar novamente','Try again'),load));container.replaceChildren(box)}}finally{if(mine===token){container.classList.remove('carregando');container.setAttribute('aria-busy','false')}}
 }
 window.Pve={mostrar(guide){const next=guide.replace('pve-','');if(!MODES.some(x=>x[0]===next)&&next!=='abismo-desafio')return;if(mode!==next){if(mode)saved.set(mode,{target,level,hero,section,search});mode=next;const s=saved.get(mode)||{target:mode==='rift'?'0':isAbyss()?storedFloor(mode):'1',level:mode==='cacadas'?'13':mode==='expedicoes'?'3':'0',hero:'',section:'1',search:''};({target,level,hero,section,search}=s)}load()}};
 // Link direto para #pve-* com o cache frio: o public.js restaura o endereço
 // assim que o catálogo chega e pode chamar window.Pve?.mostrar antes de este
 // arquivo (defer, baixado depois) rodar; a chamada se perdia e o painel ficava
 // vazio. Se a aba já está aberta e ninguém desenhou, desenha agora.
 // `guia` é o `let` global do public.js (scripts clássicos dividem esse escopo).
 const aberta=typeof guia==='string'?guia:'';
 if(aberta.startsWith('pve-')&&!document.getElementById('painel-pve')?.classList.contains('oculto')&&!root()?.children.length)window.Pve.mostrar(aberta);
})();
