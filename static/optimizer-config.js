"use strict";

// Bônus são editáveis porque gear.txt bruto não inclui artefato, EE ou
// passivas consolidadas. Exportações completas do Fribbels preenchem o que têm.
const OTIM_BONUS = [
  ['atk','Ataque adicional','Additional attack','bonus_atk'],
  ['hp','Vida adicional','Additional health','bonus_hp'],
  ['def','Defesa adicional','Additional defense','bonus_def'],
  ['spd','Velocidade adicional','Additional speed','bonus_spd'],
  ['chc','Chance crítica adicional (%)','Additional crit chance (%)','bonus_cri'],
  ['chd','Dano crítico adicional (%)','Additional crit damage (%)','bonus_cri_dmg'],
  ['eff','Eficácia adicional (%)','Additional effectiveness (%)','bonus_acc'],
  ['efr','Resistência adicional (%)','Additional resistance (%)','bonus_res'],
  ['atk_pct','Ataque sobre a base (%)','Base attack bonus (%)','atk_pct'],
  ['hp_pct','Vida sobre a base (%)','Base health bonus (%)','hp_pct'],
  ['def_pct','Defesa sobre a base (%)','Base defense bonus (%)','def_pct'],
  ['atk_final_pct','Ataque final (%)','Final attack multiplier (%)','atk_final_pct'],
  ['hp_final_pct','Vida final (%)','Final health multiplier (%)','hp_final_pct'],
  ['def_final_pct','Defesa final (%)','Final defense multiplier (%)','def_final_pct'],
];
let otimChaveConfiguracao='';
const OTIM_CONFIG_IDS=['otim-ordenar','otim-conjunto-1','otim-conjunto-2','otim-conjunto-3',
  'otim-main-necklace','otim-main-ring','otim-main-boot','otim-check-maximo','otim-check-travados',
  'otim-check-equipados','otim-check-manter','otim-proteger-herois'];

function otimCopiaAtual() {
  const h=feEstado.heroisImportados?.[feEstado.heroiSelecionado];
  if(!h) return null;
  const id=$('otim-copia')?.value;
  return h.copias?.find(c=>c.id===id) || h.copias?.[0] || h;
}

function otimLerBonus() {
  const dados={};
  for(const [key] of OTIM_BONUS) {
    const valor=Number($('otim-bonus-'+key)?.value || 0);
    if(Number.isFinite(valor)) dados[key]=valor;
  }
  return dados;
}

function otimSalvarConfiguracao() {
  if(!otimChaveConfiguracao) return;
  const campos={};
  document.querySelectorAll('.otim-filtro-input').forEach(e=>campos[e.id]=e.value);
  for(const id of OTIM_CONFIG_IDS) {
    const e=$(id); if(!e) continue;
    campos[id]=e.type==='checkbox'?e.checked:e.multiple?Array.from(e.selectedOptions).map(o=>o.value):e.value;
  }
  // `editados` diz quais bônus o jogador mexeu com a mão. Só esses vencem o que
  // vem do arquivo importado: gravar os 14 valores como se fossem todos escolha
  // dele fazia um export novo do Fribbels nunca atualizar o herói.
  const editados=OTIM_BONUS.map(b=>b[0]).filter(k=>$('otim-bonus-'+k)?.dataset.editado==='1');
  try {localStorage.setItem(otimChaveConfiguracao,JSON.stringify({campos,bonus:otimLerBonus(),editados}));} catch {}
}

// Valor inicial de um bônus: o editado à mão, senão o do arquivo importado.
// Configuração gravada antes de existir `editados` não sabe o que foi manual;
// ali só se mantém o gravado onde o arquivo não traz nada (0), que é o caso de
// quem colou um gear.txt e digitou os bônus.
function otimValorBonus(salvo,k,campoArquivo) {
  const doArquivo=Number(campoArquivo ?? 0)||0;
  const gravado=salvo?.bonus?.[k];
  if(gravado===undefined || gravado===null) return {valor:doArquivo,editado:false};
  const manual=Array.isArray(salvo.editados) ? salvo.editados.includes(k) : doArquivo===0 && Number(gravado)!==0;
  return manual ? {valor:gravado,editado:true} : {valor:doArquivo,editado:false};
}

function otimCarregarConfiguracao() {
  const seletor=$('otim-copia');
  const h=feEstado.heroisImportados?.[feEstado.heroiSelecionado];
  const copias=h?.copias || (h?[h]:[]);
  if(seletor) {
    const anterior=seletor.value;
    seletor.replaceChildren(...copias.map((c,i)=>new Option(`${ehIngles()?'Copy':'Cópia'} ${i+1} · ${c.equipados?.length||0}/6`,c.id)));
    if(copias.some(c=>c.id===anterior)) seletor.value=anterior;
    seletor.closest('.otim-copia-campo').hidden=copias.length<2;
    seletor.onchange=()=>{otimSalvarConfiguracao();otimCancelarBusca(false);otimCarregarConfiguracao();};
  }
  const copia=otimCopiaAtual();
  const key=feEstado.heroiSelecionado?`e7-otim-config-v2:${feEstado.heroiSelecionado}:${copia?.id || ''}`:'';
  const mudou=key!==otimChaveConfiguracao;
  otimChaveConfiguracao=key;
  let salvo=null;
  try {salvo=JSON.parse(localStorage.getItem(key)||'null');} catch {}
  const bonus=$('otim-bonus-grid');
  if(bonus) {
    // os campos são refeitos: quem acabou de clicar num deles continua nele
    const focado=bonus.contains(document.activeElement)?document.activeElement.id:'';
    bonus.replaceChildren(...OTIM_BONUS.map(([k,pt,en,campo])=>{
      const label=document.createElement('label');label.textContent=ehIngles()?en:pt;
      const input=document.createElement('input');input.id='otim-bonus-'+k;input.type='number';input.step='any';
      const inicial=otimValorBonus(salvo,k,copia?.[campo]);
      input.value=inicial.valor;
      if(inicial.editado) input.dataset.editado='1';
      input.onchange=()=>{input.dataset.editado='1';otimAgendarBusca();};
      label.append(input);return label;
    }));
    if(focado) { $(focado)?.focus(); $(focado)?.select(); }
  }
  const proteger=$('otim-proteger-herois');
  if(proteger) {
    const selecionados=salvo?.campos?.['otim-proteger-herois'] || Array.from(proteger.selectedOptions).map(o=>o.value);
    // O value continua o nome em inglês: é ele que vai salvo na configuração e
    // no pedido ao servidor. Só o texto da opção segue o idioma da tela.
    const mostrar=window.nomeHeroi||(n=>n);
    const nomes=[...new Set((feEstado.inventarioLocal||[]).map(i=>i.equipadoPor).filter(Boolean))]
      .sort((a,b)=>mostrar(a).localeCompare(mostrar(b),'pt-BR'));
    proteger.replaceChildren(...nomes.map(n=>new Option(mostrar(n),n,false,selecionados.includes(n))));
  }
  if(mudou) {
    document.querySelectorAll('.otim-filtro-input').forEach(e=>e.value='');
    for(const id of OTIM_CONFIG_IDS) {
      const e=$(id);if(!e)continue;
      if(e.type==='checkbox')e.checked=['otim-check-maximo','otim-check-equipados'].includes(id);
      else if(e.multiple)Array.from(e.options).forEach(o=>o.selected=false);
      else e.value=id==='otim-ordenar'?'dmg':'';
    }
    for(const [id,valor] of Object.entries(salvo?.campos || {})) {
      if(!OTIM_CONFIG_IDS.includes(id) && !/^filtro-[a-z]+-(min|max)$/.test(id)) continue;
      const e=$(id);if(!e)continue;
      if(e.type==='checkbox')e.checked=!!valor;
      // Atributo principal salvo antes de virar lista vem como texto solto.
      else if(e.multiple)Array.from(e.options).forEach(o=>o.selected=(Array.isArray(valor)?valor:[valor]).includes(o.value));
      else e.value=valor;
    }
    atualizarVisibilidadeTerceiroConjunto();
    if(typeof otimMultiSincronizar==='function') otimMultiSincronizar();
  }
  for(const id of ['otim-check-equipados','otim-check-manter','otim-proteger-herois']) {
    const e=$(id);if(e)e.onchange=()=>{estimarEspacoDeBusca();otimAgendarBusca();};
  }
}
