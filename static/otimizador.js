"use strict";

/**
 * Tela do otimizador de builds.
 *
 * Tudo roda no aparelho de quem usa: o arquivo de equipamentos é lido e a busca
 * é feita por trabalhadores (otimizador-trab.js), com as contas do
 * otimizador-motor.js. O servidor só entrega o catálogo (heróis, conjuntos e
 * ícones); as peças ficam neste navegador.
 *
 * Carrega antes do tools.js e usa dele, na hora de rodar, o que as ferramentas
 * dividem: idioma, nomes de herói e a lista de heróis.
 */
(function () {

const M = window.MotorOtim;
const TRABALHADOR = "/static/otimizador-trab.js" + (document.currentScript?.src.match(/\?[^#]*/) || [""])[0];
const MAX_BUILDS = 1000;
const CHAVE_ITENS = "e7_meu_inventario_local", CHAVE_HEROIS = "e7_meus_herois_local";
const CHAVE_SALVAS = "e7-otim-builds-salvas", CHAVE_TEMPO = "e7-otim-tempo";

const el = id => document.getElementById(id);
const t = (pt, en) => ehIngles() ? en : pt;
const esc = v => escaparFerramentas(v);
const FORMATO = { pt: new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }), en: new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }) };
const num = v => FORMATO[ehIngles() ? "en" : "pt"].format(v);
const estreita = matchMedia("(max-width: 700px)");

// ---------------------------------------------------------------------------
// Rótulos: [ícone, nome, nome em inglês, curto, curto em inglês]
// ---------------------------------------------------------------------------
const ATRIBUTOS = {
  atk: ["att", "Ataque", "Attack", "Ataque", "Attack"],
  def: ["def", "Defesa", "Defense", "Defesa", "Defense"],
  hp: ["max_hp", "Vida", "Health", "Vida", "Health"],
  spd: ["speed", "Velocidade", "Speed", "Veloc.", "Speed"],
  chc: ["cri", "Chance crítica", "Crit chance", "Ch. crít.", "Crit %"],
  chd: ["cri_dmg", "Dano crítico", "Crit damage", "D. crít.", "Crit dmg"],
  eff: ["acc", "Eficácia", "Effectiveness", "Eficácia", "Effect."],
  efr: ["res", "Resistência", "Effect resistance", "Resist.", "Resist."],
};
const PONTUACOES = {
  cp: ["Poder de combate", "Combat power", "Poder", "CP"],
  ehp: ["Vida efetiva", "Effective HP", "Vida efet.", "Eff. HP"],
  hpps: ["Vida por velocidade", "HP / speed", "Vida/vel.", "HP/spd"],
  ehpps: ["Vida efetiva por velocidade", "Effective HP / speed", "V. ef./vel.", "EHP/spd"],
  dmg: ["Dano médio", "Average damage", "Dano", "Damage"],
  dmgps: ["Dano por velocidade", "Damage / speed", "Dano/vel.", "Dmg/spd"],
  mcdmg: ["Dano crítico máximo", "Max crit damage", "Crít. máx.", "Max crit"],
  mcdmgps: ["Dano crítico por velocidade", "Crit damage / speed", "Crít./vel.", "Crit/spd"],
  dmgh: ["Dano que escala com Vida", "HP-scaling damage", "Dano (vida)", "Dmg (HP)"],
  dmgd: ["Dano que escala com Defesa", "Defense-scaling damage", "Dano (def.)", "Dmg (def)"],
};
// Só coluna da tabela: soma dos pontos das seis peças; a busca não procura por ela.
const SCORE = ["Score: soma dos pontos das peças", "Score: sum of the gear scores", "Score", "Score"];
// O que cada habilidade faz (campos s1, s2 e s3): [nome, inglês, curto, curto em inglês]
const HABILIDADES = ["s1", "s2", "s3"];
const EFEITOS = {
  dano: ["dano", "damage", "dano", "dmg"], cura: ["cura", "healing", "cura", "heal"], barreira: ["barreira", "barrier", "barr.", "barr."],
  cura_alma: ["cura com Queima de Alma", "healing with Soulburn", "cura", "heal"], barreira_alma: ["barreira com Queima de Alma", "barrier with Soulburn", "barr.", "barr."],
};
const TIPOS = {   // atributo de peça: [nome, nome em inglês, é porcentagem]
  att: ["Ataque", "Attack"], att_rate: ["Ataque", "Attack", true], def: ["Defesa", "Defense"], def_rate: ["Defesa", "Defense", true],
  max_hp: ["Vida", "Health"], max_hp_rate: ["Vida", "Health", true], speed: ["Velocidade", "Speed"], cri: ["Ch. crítica", "Crit chance", true],
  cri_dmg: ["Dano crítico", "Crit damage", true], acc: ["Eficácia", "Effectiveness", true], res: ["Resistência", "Resistance", true],
};
const SLOTS = {
  Weapon: ["Arma", "Weapon", "Armas", "Weapons"], Helm: ["Elmo", "Helmet", "Elmos", "Helmets"], Armor: ["Armadura", "Armor", "Armaduras", "Armors"],
  Necklace: ["Colar", "Necklace", "Colares", "Necklaces"], Ring: ["Anel", "Ring", "Anéis", "Rings"], Boot: ["Bota", "Boots", "Botas", "Boots"],
};
const EM_PCT = new Set(["chc", "chd", "eff", "efr"]);
const nomeDaHabilidade = (c, i) => { const e = EFEITOS[efeitoDaHabilidade(c)?.tipo] || EFEITOS.dano; return `${c.toUpperCase()} ${t(e[i], e[i + 1])}`; };
const nomeAtributo = c => HABILIDADES.includes(c) ? nomeDaHabilidade(c, 0) : ATRIBUTOS[c] ? t(ATRIBUTOS[c][1], ATRIBUTOS[c][2]) : t(...(PONTUACOES[c] || SCORE).slice(0, 2));
const curtoAtributo = c => HABILIDADES.includes(c) ? nomeDaHabilidade(c, 2) : ATRIBUTOS[c] ? t(ATRIBUTOS[c][3], ATRIBUTOS[c][4]) : t(...(PONTUACOES[c] || SCORE).slice(2));
const nomeDoSlot = (s, plural) => t(SLOTS[s][plural ? 2 : 0], SLOTS[s][plural ? 3 : 1]);
const nomeDoTipo = tipo => TIPOS[tipo] ? t(TIPOS[tipo][0], TIPOS[tipo][1]) : tipo;
const nomeDoSet = chave => traduzirSet(chave, est.conjuntos.get(chave)?.nome);

// [campo, português, inglês, campo do arquivo importado]
const BONUS = [
  ["atk", "Ataque adicional", "Additional attack"], ["hp", "Vida adicional", "Additional health"],
  ["def", "Defesa adicional", "Additional defense"], ["spd", "Velocidade adicional", "Additional speed"],
  ["chc", "Chance crítica adicional (%)", "Additional crit chance (%)"], ["chd", "Dano crítico adicional (%)", "Additional crit damage (%)"],
  ["eff", "Eficácia adicional (%)", "Additional effectiveness (%)"], ["efr", "Resistência adicional (%)", "Additional resistance (%)"],
  ["atk_pct", "Ataque sobre a base (%)", "Base attack bonus (%)"], ["hp_pct", "Vida sobre a base (%)", "Base health bonus (%)"],
  ["def_pct", "Defesa sobre a base (%)", "Base defense bonus (%)"], ["atk_final_pct", "Ataque final (%)", "Final attack multiplier (%)"],
  ["hp_final_pct", "Vida final (%)", "Final health multiplier (%)"], ["def_final_pct", "Defesa final (%)", "Final defense multiplier (%)"],
];
// nomes que o leitor de arquivos antigo gravava no navegador de quem já importou
const BONUS_ANTIGO = { atk: "bonus_atk", hp: "bonus_hp", def: "bonus_def", spd: "bonus_spd", chc: "bonus_cri", chd: "bonus_cri_dmg", eff: "bonus_acc", efr: "bonus_res" };

// ---------------------------------------------------------------------------
// Estado
// ---------------------------------------------------------------------------
const est = {
  pronto: null, conjuntos: new Map(), artefatos: new Map(), opcoes: null, bases: null, icones: { conjuntos: {}, slots: {}, atributos: {} },
  itens: null, herois: null, soMemoria: false,
  exemplo: false,               // as peças são as inventadas: valem só nesta visita
  intocado: null,               // como estavam os campos de quem ainda não tem nada escolhido
  media: null, daMedia: undefined,   // a média que está vindo; quantas builds deram as metas à vista (0: a pessoa mexeu ou tirou)
  heroi: null, chave: "", excluidas: new Set(),
  montagem: null, busca: null,
  lista: [], visiveis: [], ordem: { campo: "dmg", desc: true }, filtro: null,
  escolhida: null, referencia: null, desfazer: null, faixas: {},
  mexidosSemPecas: new Set(),   // heróis com escolha feita enquanto não havia peças
};

const iconeAtributo = tipo => est.icones.atributos?.[tipo] ? `<img src="${esc(est.icones.atributos[tipo])}" alt="" width="16" height="16">` : "";
function iconeSet(chave) {
  const i = est.icones.conjuntos?.[chave];
  const nome = esc(nomeDoSet(chave));
  return i ? `<img src="${esc(i.icone)}" data-reserva="${esc(i.icone_alt || "")}" alt="${nome}" title="${nome}" width="20" height="20">` : `<span>${nome}</span>`;
}

/** Opção de conjunto com o emblema ao lado. O navegador que não desenha imagem na lista mostra só o nome. */
function opcaoDeConjunto(c) {
  const o = opcao(c.chave, `${c.rotulo} (${c.pecas})`), i = est.icones.conjuntos?.[c.chave];
  if (i) {
    const img = Object.assign(new Image(20, 20), { alt: "", loading: "lazy" });
    img.dataset.reserva = i.icone_alt || "";
    img.src = i.icone;
    o.prepend(img);
  }
  return o;
}

/** Troca o conteúdo só quando ele mudou: na busca a lista chega várias vezes por segundo. */
function porHtml(alvo, html) {
  if (alvo._html === html) return;
  alvo._html = html;
  alvo.innerHTML = html;
}
// Trocar o texto de um botão enquanto ele está apertado, mesmo por outro igual,
// faz o Safari perder o clique.
function porTexto(alvo, texto) { if (alvo.textContent !== texto) alvo.textContent = texto; }

async function pegarJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}

/** Primeira abertura da aba: catálogo, campos e o que estava salvo no navegador. */
async function carregarOtimizador() {
  if (!est.pronto) {
    est.pronto = (async () => {
      const [opcoes, bases, icones] = await Promise.all([
        pegarJson("/api/otimizador/opcoes"), pegarJson("/api/herois/base"),
        pegarJson("/api/icones/equipamento").catch(() => null), obterListaHerois(),
      ]);
      est.opcoes = opcoes;
      est.bases = bases;
      if (icones) est.icones = icones;
      est.conjuntos = new Map(opcoes.conjuntos.map(c => [c.chave, c]));
      est.artefatos = new Map((opcoes.artefatos || []).map(a => [a.codigo, a]));
      ligarEventos();
      montarCampos();
      porCampos({});
      lerInventarioSalvo();
    })();
    est.pronto.catch(() => { est.pronto = null; });
  }
  await est.pronto;
  mostrarTudo();
}

function mostrarTudo() {
  mostrarHeroi();
  mostrarInventario();
  mostrarSalvasQtd();
  mostrarBotoes();
  mostrarMedia();
  atualizarPrevia();
}

/** Troca de idioma: refaz o que foi montado aqui, sem perder o que está escolhido. */
function redesenharIdioma() {
  if (!est.opcoes) return;
  const campos = lerCampos(), bonus = lerBonus(), editados = bonusEditados();
  montarCampos();
  montarCopias();
  montarArtefatos(campos["otim-artefato"]);
  montarImprint(campos["otim-imprint"]);
  montarExclusivo(campos["otim-exclusivo"]);
  montarProtegidos(campos["otim-proteger-herois"]);
  porCampos(campos);
  for (const [k] of BONUS) {
    el("otim-bonus-" + k).value = bonus[k];
    if (editados.includes(k)) el("otim-bonus-" + k).dataset.editado = "1";
  }
  depoisDeCarregar();
  mostrarTudo();
  if (el("otim-dialogo-salvas").open) desenharSalvas();
  if (el("otim-dialogo-varios").open) desenharVarios();
}

// ---------------------------------------------------------------------------
// Montagem dos campos
// ---------------------------------------------------------------------------
function opcao(valor, texto) { return new Option(texto, valor); }
function grupoDeOpcoes(rotulo, campos) {
  const g = document.createElement("optgroup");
  g.label = rotulo;
  g.append(...campos.map(c => opcao(c, nomeAtributo(c))));
  return g;
}
function linhasDeFiltro(campos) {
  return campos.map(c => {
    const nome = esc(nomeAtributo(c));
    const icone = ATRIBUTOS[c] ? iconeAtributo(ATRIBUTOS[c][0]) : "";
    const campo = (lado, texto) => `<input type="number" min="0" inputmode="numeric" placeholder=" " class="otim-filtro-input" id="filtro-${c}-${lado}" aria-label="${nome}, ${texto}">`;
    return `<div class="ot-filtro">${campo("min", t("mínimo", "minimum"))}<span title="${nome}">${icone}${esc(curtoAtributo(c))}</span>${campo("max", t("máximo", "maximum"))}</div>`;
  }).join("");
}

function montarCampos() {
  const linhas = linhasDeFiltro;
  const cabeca = `<div class="ot-filtro ot-filtro-cab" aria-hidden="true"><span>${t("mín.", "min")}</span><span></span><span>${t("máx.", "max")}</span></div>`;
  el("otim-filtros-grid").innerHTML = cabeca + linhas([...Object.keys(ATRIBUTOS), "cp"]);
  el("otim-metricas-grid").innerHTML = cabeca + linhas(Object.keys(PONTUACOES).filter(c => c !== "cp"));

  el("otim-prioridades").innerHTML = Object.keys(ATRIBUTOS).map(c => `<label class="ot-prio" title="${esc(nomeAtributo(c))}">${iconeAtributo(ATRIBUTOS[c][0])}<input type="range" min="-1" max="3" step="1" value="0" id="otim-prio-${c}" aria-label="${esc(nomeAtributo(c))}"><output for="otim-prio-${c}">0</output></label>`).join("");
  el("otim-prio-dica").textContent = t("Com “Melhores” abaixo de 100%, a busca usa só as peças com mais pontos nesses substats. Fica bem mais rápida.",
    "With “Top” below 100%, the search only uses the gear with the most points in these substats. Much faster.");

  el("otim-gema-preservar").replaceChildren(...Object.keys(TIPOS).map(tipo => opcao(tipo, traduzirStat(tipo))));
  montarHabilidades();
  montarArtefatos(el("otim-artefato").value);
  montarImprint(el("otim-imprint").value);
  montarExclusivo(el("otim-exclusivo").value);

  const conjuntos = [...est.conjuntos.values()].map(c => ({ ...c, rotulo: nomeDoSet(c.chave) })).sort((a, b) => a.rotulo.localeCompare(b.rotulo));
  for (const n of [1, 2, 3]) {
    el("otim-conjunto-" + n).replaceChildren(opcao("", t("Qualquer conjunto", "Any set")),
      ...conjuntos.filter(c => n < 3 || c.pecas === 2).map(opcaoDeConjunto));
  }
  el("otim-banidos").replaceChildren(...conjuntos.map(c => opcao(c.chave, c.rotulo)));
  for (const [id, slot] of [["otim-main-necklace", "Necklace"], ["otim-main-ring", "Ring"], ["otim-main-boot", "Boot"]]) {
    el(id).replaceChildren(...est.opcoes.main_por_slot[slot].map(o => opcao(o.chave, traduzirStat(o.chave))));
  }
  document.querySelectorAll("#painel-otimizador .ot-multi").forEach(montarMulti);

  el("otim-bonus-grid").innerHTML = BONUS.map(([k, pt, en]) => `<label>${esc(t(pt, en))}<input type="number" step="any" value="0" id="otim-bonus-${k}"></label>`).join("");
  el("otim-nucleos").innerHTML = t(`Roda <b>no seu aparelho</b> · ${nucleos()} núcleo${nucleos() === 1 ? "" : "s"}`, `Runs <b>on your device</b> · ${nucleos()} core${nucleos() === 1 ? "" : "s"}`);
  porTexto(el("otim-equipar-texto"), podeDesfazer() ? t("Desfazer", "Undo") : t("Equipar", "Equip"));
}

// ---------------------------------------------------------------------------
// Dano por habilidade: o que cada uma faz, contra que alvo e com que buffs
// ---------------------------------------------------------------------------
const maiuscula = texto => texto.charAt(0).toUpperCase() + texto.slice(1);
const habilidadesDe = heroi => est.opcoes?.habilidades?.[heroi?.codigo] || [null, null, null];
const camposDeHabilidade = heroi => HABILIDADES.filter((_, i) => habilidadesDe(heroi)[i]);
/** O efeito à vista de uma habilidade do personagem escolhido (algumas batem e também curam). */
function efeitoDaHabilidade(c) {
  const n = HABILIDADES.indexOf(c), lista = habilidadesDe(est.heroi)[n], tipo = el("otim-efeito-" + (n + 1)).value;
  return lista?.find(e => e.tipo === tipo) || lista?.[0] || null;
}

/** Os campos que dependem do personagem: o que as habilidades dele têm para medir. */
function montarHabilidades() {
  const lista = habilidadesDe(est.heroi);
  lista.forEach((efeitos, i) => {
    const sel = el("otim-efeito-" + (i + 1)), antes = sel.value;
    sel.replaceChildren(...(efeitos || []).map(e => opcao(e.tipo, maiuscula(t(EFEITOS[e.tipo][0], EFEITOS[e.tipo][1])))));
    if (efeitos?.some(e => e.tipo === antes)) sel.value = antes;
    sel.hidden = !(efeitos?.length > 1);
  });
  nomearHabilidades();
}
/** Refaz o que mostra o nome das habilidades, sem perder o que está escrito nos campos. */
function nomearHabilidades() {
  const campos = camposDeHabilidade(est.heroi), caixa = el("otim-habilidades-grid"), ordenar = el("otim-ordenar"), melhorEm = ordenar.value;
  const valores = [...caixa.querySelectorAll("input")].map(e => [e.id, e.value]);
  caixa.innerHTML = linhasDeFiltro(campos);
  for (const [id, v] of valores) if (el(id)) el(id).value = v;
  ordenar.replaceChildren(...(campos.length ? [grupoDeOpcoes(t("Habilidades", "Skills"), campos)] : []),
    grupoDeOpcoes(t("Pontuação", "Rating"), Object.keys(PONTUACOES)), grupoDeOpcoes(t("Atributos", "Stats"), Object.keys(ATRIBUTOS)));
  ordenar.value = melhorEm;
  if (ordenar.selectedIndex < 0) ordenar.value = PADRAO["otim-ordenar"];
  el("otim-btn-alvo").hidden = !campos.length;
  HABILIDADES.forEach((c, i) => {
    const e = efeitoDaHabilidade(c);
    el("otim-habilidade-" + (i + 1)).hidden = !e;
    el("otim-efeito-texto-" + (i + 1)).textContent = e ? maiuscula(textoDoEfeito(e)) : "";
  });
}
/** "90% do Ataque, +0,075% por ponto de Velocidade, ignora 20% da Defesa, 1 alvo" */
function textoDoEfeito(e) {
  const pct = v => `${fino.format(v * 100)}%`, fino = new Intl.NumberFormat(ehIngles() ? "en-US" : "pt-BR", { maximumFractionDigits: 3 });
  const vida = e.de_quem_recebe ? ["da Vida de quem recebe", "of the receiver's Health"] : ["da Vida", "Health"];
  const de = (atk, hp, def) => [[atk, "do Ataque", "Attack"], [hp, ...vida], [def, "da Defesa", "Defense"]].filter(x => x[0]).map(([v, pt, en]) => `${pct(v)} ${t(pt, en)}`).join(" + ");
  if (e.tipo !== "dano") return `${t(EFEITOS[e.tipo][0], EFEITOS[e.tipo][1])}: ${de(e.atk, e.hp, e.def)}`;
  const extra = de(e.extra_atk, e.extra_hp, e.extra_def);
  return [e.do_s1 && t("ataque extra do S1", "extra attack from S1"), de(e.rate, e.hp, e.def), extra && t(`dano adicional de ${extra}`, `additional damage of ${extra}`), e.spd && t(`+${pct(e.spd)} por ponto de Velocidade`, `+${pct(e.spd)} per Speed point`),
    e.penetra && t(`ignora ${pct(e.penetra)} da Defesa`, `ignores ${pct(e.penetra)} of Defense`), e.dano_critico && t(`+${pct(e.dano_critico)} de dano crítico`, `+${pct(e.dano_critico)} crit damage`),
    !e.critico && t("não dá crítico", "can't crit"), e.critico === "sempre" && t("sempre dá crítico", "always crits"), e.alvos === 1 ? t("1 alvo", "1 target") : e.alvos === 2 ? t("2 alvos", "2 targets") : t("todos os inimigos", "all enemies")].filter(Boolean).join(", ");
}

/** Lista de marcar: o `<select multiple>` escondido guarda o valor, aqui vai o botão com o resumo. */
function montarMulti(caixa) {
  const slot = caixa.dataset.peca;
  caixa.innerHTML = `<button type="button" class="ot-multi-botao" aria-haspopup="true" aria-expanded="false">${slot && est.icones.slots?.[slot] ? `<img src="${esc(est.icones.slots[slot])}" alt="" width="18" height="18">` : ""}<span></span></button><div class="ot-multi-lista" hidden></div>`;
  resumirMulti(caixa);
}
function resumirMulti(caixa) {
  const sel = el(caixa.dataset.para), marcados = [...sel.selectedOptions].map(o => o.textContent), botao = caixa.firstElementChild;
  const slot = caixa.dataset.peca, vazio = slot ? t("qualquer", "any") : t("nenhum", "none");
  porTexto(botao.lastElementChild, (slot ? nomeDoSlot(slot) + ": " : "") + (!marcados.length ? vazio : marcados.length === 1 ? marcados[0] : `${marcados[0]} +${marcados.length - 1}`));
  botao.classList.toggle("marcado", marcados.length > 0);
  botao.title = marcados.join(", ");
  const rotulo = caixa.dataset.rotulo && el(caixa.dataset.rotulo)?.textContent;
  if (rotulo) botao.setAttribute("aria-label", `${rotulo}: ${botao.lastElementChild.textContent}`);
}
function abrirMulti(caixa, abrir) {
  document.querySelectorAll("#painel-otimizador .ot-multi").forEach(c => {
    const aberta = abrir && c === caixa;
    c.lastElementChild.hidden = !aberta;
    c.firstElementChild.setAttribute("aria-expanded", String(aberta));
  });
  if (!abrir) return;
  const lista = caixa.lastElementChild, sel = el(caixa.dataset.para);
  const linhas = [...sel.options].map(o => `<label><input type="checkbox" value="${esc(o.value)}"${o.selected ? " checked" : ""}>${caixa.dataset.para === "otim-banidos" ? iconeSet(o.value) : ""}<span>${esc(o.textContent)}</span></label>`).join("");
  lista.innerHTML = (caixa.dataset.busca !== undefined && sel.options.length > 8 ? `<input type="text" class="ot-multi-busca" placeholder="${esc(t("Procurar", "Search"))}" aria-label="${esc(t("Procurar", "Search"))}">` : "")
    + (linhas || `<p>${esc(t("Nenhuma peça importada diz com quem está.", "No imported gear says who wears it."))}</p>`);
  lista.querySelector("input")?.focus({ preventScroll: true });
  // no celular a lista abre perto do pé da tela: rola até ela caber
  lista.scrollIntoView({ block: "nearest" });
}

// ---------------------------------------------------------------------------
// Escolhas: ler, escrever e salvar por personagem (e por cópia dele)
// ---------------------------------------------------------------------------
const CAMPOS_SIMPLES = ["otim-ordenar", "otim-conjunto-1", "otim-conjunto-2", "otim-conjunto-3", "otim-main-necklace", "otim-main-ring", "otim-main-boot",
  "otim-check-travados", "otim-check-equipados", "otim-check-manter", "otim-check-reforjar", "otim-aprimoramento", "otim-proteger-herois", "otim-banidos",
  "otim-gemas", "otim-gema-tipo", "otim-gema-valor", "otim-gema-preservar", "otim-efeito-1", "otim-efeito-2", "otim-efeito-3",
  "otim-alvo-defesa", "otim-alvo-golpe", "otim-alvo-ataque", "otim-alvo-critico", "otim-alvo-quebrada", "otim-alvo-elemento", "otim-alvo-marcado",
  "otim-artefato", "otim-artefato-nivel", "otim-imprint", "otim-exclusivo", "otim-melhores", ...Object.keys(ATRIBUTOS).map(c => "otim-prio-" + c)];
const PADRAO = { "otim-artefato-nivel": "30", "otim-ordenar": "dmg", "otim-check-travados": true, "otim-check-equipados": true, "otim-check-reforjar": true, "otim-aprimoramento": "15", "otim-melhores": "100",
  "otim-gemas": "0", "otim-gema-tipo": "maior", "otim-gema-valor": "0.5", "otim-gema-preservar": ["speed"], "otim-alvo-defesa": "1250", "otim-alvo-golpe": "medio" };
const camposDeFiltro = () => [...document.querySelectorAll("#painel-otimizador .otim-filtro-input")];

function lerCampos() {
  const campos = {};
  for (const e of camposDeFiltro()) if (e.value) campos[e.id] = e.value;
  for (const id of CAMPOS_SIMPLES) {
    const e = el(id);
    campos[id] = e.type === "checkbox" ? e.checked : e.multiple ? [...e.selectedOptions].map(o => o.value).sort() : e.value;   // a ordem das opções muda com o idioma
  }
  return campos;
}
function porCampos(campos) {
  for (const e of camposDeFiltro()) e.value = campos[e.id] ?? "";
  for (const id of CAMPOS_SIMPLES) {
    const e = el(id), valor = campos[id] ?? PADRAO[id];
    if (e.type === "checkbox") e.checked = !!valor;
    // atributo principal salvo antes de virar lista vem como texto solto
    else if (e.multiple) for (const o of e.options) o.selected = [].concat(valor ?? []).includes(o.value);
    else {
      e.value = valor ?? (e.type === "range" ? "0" : "");
      if (e.selectedIndex === -1) e.value = PADRAO[id] ?? "";   // opção que não existe mais
      if (e.selectedIndex === -1) e.selectedIndex = 0;
    }
  }
  nomearHabilidades();
}
const lerBonus = () => Object.fromEntries(BONUS.map(([k]) => [k, Number(el("otim-bonus-" + k).value) || 0]));
const bonusEditados = () => [...BONUS.map(b => b[0]).filter(k => el("otim-bonus-" + k).dataset.editado), ...EXTRAS.filter(k => el("otim-" + k).dataset.editado)];

// ---------------------------------------------------------------------------
// Artefato, imprint e exclusivo: somam nos atributos, como no jogo. O efeito escrito do
// artefato não entra, e do imprint só conta o que fica no próprio personagem.
// ---------------------------------------------------------------------------
const EXTRAS = ["artefato", "imprint", "exclusivo"], CAMPOS_EXTRAS = ["otim-artefato", "otim-artefato-nivel", "otim-imprint", "otim-exclusivo"];
/** ["atk_pct", 21] do grau escolhido. */
function valorDoImprint(campos, heroi) {
  const [campo, graus] = est.opcoes?.imprints?.[heroi?.codigo] || [];
  const grau = graus?.find(g => g[0] === campos["otim-imprint"]);
  return grau && [campo, grau[1]];
}
function montarImprint(guardar) {
  const sel = el("otim-imprint"), [campo, graus] = est.opcoes?.imprints?.[est.heroi?.codigo] || [];
  const atributo = campo?.replace("_pct", ""), pct = campo?.endsWith("_pct") || EM_PCT.has(atributo) ? "%" : "";
  sel.replaceChildren(opcao("", t("Sem imprint", "No imprint")), ...(graus || []).map(([g, v]) => opcao(g, `${g}: +${num(v)}${pct} ${curtoAtributo(atributo)}`)));
  sel.disabled = !graus;
  sel.value = guardar || "";
  if (sel.selectedIndex < 0) sel.value = "";
}
/** ["spd", 10]: cada personagem tem um atributo só, sorteado do mínimo ao dobro dele. */
function valorDoExclusivo(campos, heroi) {
  const [campo, minimo] = est.opcoes?.exclusivos?.[heroi?.codigo] || [], v = Number(campos["otim-exclusivo"]);
  return v >= minimo && v <= minimo * 2 ? [campo, v] : null;
}
function montarExclusivo(guardar) {
  const sel = el("otim-exclusivo"), [campo, minimo] = est.opcoes?.exclusivos?.[est.heroi?.codigo] || [];
  const atributo = campo?.replace("_pct", ""), pct = campo?.endsWith("_pct") || EM_PCT.has(atributo) ? "%" : "";
  const valores = campo ? Array.from({ length: minimo + 1 }, (_, i) => minimo * 2 - i) : [];
  sel.replaceChildren(opcao("", campo || !est.heroi ? t("Sem exclusivo", "No exclusive") : t("Não tem", "Has none")), ...valores.map(v => opcao(String(v), `+${v}${pct} ${curtoAtributo(atributo)}`)));
  sel.disabled = !campo;
  sel.value = guardar || "";
  if (sel.selectedIndex < 0) sel.value = "";
}
const nivelDoArtefato = v => Math.max(0, Math.min(30, Math.trunc(Number(v)) || 0));
/** {atk: 208, hp: 182}: no jogo cada nível soma 40% do valor inicial (13 vezes no +30). */
function statsDoArtefato(campos) {
  const a = est.artefatos.get(campos["otim-artefato"]), nivel = nivelDoArtefato(campos["otim-artefato-nivel"] ?? PADRAO["otim-artefato-nivel"]);
  return a ? Object.fromEntries(Object.entries(a.base).map(([k, v]) => [k, Math.round(v * (10 + 4 * nivel)) / 10])) : {};
}
function comExtras(bonus, campos, heroi) {
  const soma = { ...bonus }, extras = [valorDoImprint(campos, heroi), valorDoExclusivo(campos, heroi)].filter(Boolean);
  for (const [k, v] of [...Object.entries(statsDoArtefato(campos)), ...extras]) soma[k] = (Number(soma[k]) || 0) + v;
  return soma;
}
/** Os que o personagem pode usar (os da classe dele e os comuns), dos mais raros para os outros. */
const nomeDoArtefato = a => a ? t(a.nome_pt || a.nome, a.nome) : "";
function montarArtefatos(guardar) {
  const sel = el("otim-artefato"), classe = est.heroi?.classe, nome = nomeDoArtefato;
  const servem = [...est.artefatos.values()].filter(a => a.codigo === guardar || !classe || !a.classe || a.classe === "common" || a.classe === classe)
    .sort((a, b) => nome(a).localeCompare(nome(b)));
  sel.replaceChildren(opcao("", t("Sem artefato", "No artifact")), ...[5, 4, 3].flatMap(r => {
    const grupo = document.createElement("optgroup"), desta = servem.filter(a => a.raridade === r);
    grupo.label = `${r}★`;
    grupo.append(...desta.map(a => opcao(a.codigo, nome(a))));
    return desta.length ? [grupo] : [];
  }));
  sel.value = guardar || "";
  if (sel.selectedIndex < 0) sel.value = "";
}
/** Os que casam com o texto, em português ou inglês: nome exato, depois quem começa por ele, depois o resto. */
function artefatosDaBusca(termo) {
  const lista = [...el("otim-artefato").options].flatMap(o => est.artefatos.get(o.value) || []), q = normalizarTexto(termo);
  if (!q) return lista;
  const grau = a => Math.min(...[a.nome, a.nome_pt].filter(Boolean).map(n => { const x = normalizarTexto(n); return x === q ? 0 : x.startsWith(q) ? 1 : x.includes(q) ? 2 : 9; }));
  return lista.map(a => [grau(a), a]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}
/** O `<select>` escondido guarda o valor, como nas listas de marcar; aqui vai o campo de digitar. */
function ligarCampoDeArtefato() {
  const campo = el("otim-artefato-busca"), caixa = el("otim-artefato-lista"), sel = el("otim-artefato");
  const aberta = () => !caixa.classList.contains("oculto"), escolhido = () => nomeDoArtefato(est.artefatos.get(sel.value));
  const fechar = () => { caixa.classList.add("oculto"); campo.setAttribute("aria-expanded", "false"); campo.removeAttribute("aria-activedescendant"); };
  const abrir = () => {
    const termo = campo.value === escolhido() ? "" : campo.value, achados = artefatosDaBusca(termo);
    const linha = (codigo, i, dentro) => `<div class="ot-lista-item" role="option" id="otim-art-${i}" data-codigo="${esc(codigo)}" aria-selected="${codigo === sel.value}">${dentro}</div>`;
    caixa.innerHTML = (termo ? "" : linha("", "nenhum", `<span>${esc(t("Sem artefato", "No artifact"))}</span>`)) + achados.map((a, i) => {
      const mostrado = nomeDoArtefato(a), outro = mostrado === a.nome ? a.nome_pt : a.nome;
      return linha(a.codigo, i, `${a.icone ? `<img src="${esc(a.icone)}" data-ao-falhar="remover" alt="" width="34" height="34" loading="lazy" decoding="async">` : ""}<span>${esc(mostrado)}${outro && outro !== mostrado ? `<small>${esc(outro)}</small>` : ""}</span><i>${a.raridade}★</i>`);
    }).join("") + (termo && !achados.length ? `<p>${esc(t(`Nenhum artefato desta classe com “${termo}”.`, `No artifact for this class matches “${termo}”.`))}</p>` : "");
    caixa.classList.remove("oculto");
    caixa.scrollTop = 0;
    campo.setAttribute("aria-expanded", "true");
    if (!termo) caixa.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const escolher = codigo => {
    if (codigo !== sel.value) { sel.value = codigo; sel.dispatchEvent(new Event("input", { bubbles: true })); }
    campo.value = escolhido();
  };
  const andar = passo => {
    const linhas = [...caixa.querySelectorAll(".ot-lista-item")], agora = linhas.findIndex(l => l.classList.contains("foco"));
    const alvo = linhas[Math.max(0, Math.min(linhas.length - 1, agora + passo))];
    linhas[agora]?.classList.remove("foco");
    if (!alvo) return;
    alvo.classList.add("foco");
    alvo.scrollIntoView({ block: "nearest" });
    campo.setAttribute("aria-activedescendant", alvo.id);
  };
  campo.addEventListener("focus", () => { campo.select(); abrir(); });
  campo.addEventListener("click", () => { if (!aberta()) abrir(); });
  campo.addEventListener("input", abrir);
  campo.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!aberta()) abrir();
      andar(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const foco = aberta() && caixa.querySelector(".foco"), texto = campo.value.trim();
      escolher(foco ? foco.dataset.codigo : !texto ? "" : texto === escolhido() ? sel.value : artefatosDaBusca(texto)[0]?.codigo ?? sel.value);
      fechar();
    } else if (e.key === "Escape") { campo.value = escolhido(); fechar(); }
  });
  // sair do campo só troca com o nome inteiro ou o campo vazio; texto pela metade volta ao que valia
  campo.addEventListener("blur", () => {
    const q = normalizarTexto(campo.value), a = q && artefatosDaBusca(campo.value)[0];
    escolher(!q ? "" : a && [a.nome, a.nome_pt].some(n => n && normalizarTexto(n) === q) && campo.value !== escolhido() ? a.codigo : sel.value);
    fechar();
  });
  caixa.addEventListener("mousedown", e => e.preventDefault());   // a lista não tira o foco do campo
  caixa.addEventListener("click", e => {
    const linha = e.target.closest(".ot-lista-item");
    if (!linha) return;
    escolher(linha.dataset.codigo);
    fechar();
  });
}
function mostrarArtefato() {
  const a = est.artefatos.get(el("otim-artefato").value), img = el("otim-artefato-icone"), dica = el("otim-artefato-dica");
  img.hidden = !a?.icone;
  if (a?.icone && img.getAttribute("src") !== a.icone) img.src = a.icone;
  el("otim-artefato-nivel").disabled = !a;
  const campo = el("otim-artefato-busca");
  if (document.activeElement !== campo) campo.value = nomeDoArtefato(a);
  campo.title = nomeDoArtefato(a);
  porTexto(dica, a ? Object.entries(statsDoArtefato(lerCampos())).map(([k, v]) => `+${num(v)} ${curtoAtributo(k)}`).join(" · ")
    + (copiaAtual()?.artefatoNoBonus ? t(" · O arquivo já soma o artefato em “Bônus do herói”: assim ele conta duas vezes.", " · Your file already adds the artifact in “Hero bonuses”: this counts it twice.") : "") : "");
  dica.hidden = !a;
  const imprint = el("otim-imprint").value, copia = copiaAtual(), aviso = el("otim-imprint-dica"), doArquivo = !el("otim-imprint").dataset.editado;
  porTexto(aviso, !imprint ? copia?.imprint?.noTime && doArquivo ? t("No arquivo o imprint está no time: não muda os atributos dele.", "In your file the imprint is set to the team: it doesn't change this hero's stats.") : ""
    : copia?.artefatoNoBonus ? t("O arquivo já soma o imprint em “Bônus do herói”: assim ele conta duas vezes.", "Your file already adds the imprint in “Hero bonuses”: this counts it twice.")
      : copia?.imprint && doArquivo && !copia.imprint.certo ? t("Se estiver no time, escolha “Sem imprint”.", "If it's set to the team, choose “No imprint”.") : "");
  aviso.hidden = !aviso.textContent;
  const avisoExc = el("otim-exclusivo-dica");
  porTexto(avisoExc, el("otim-exclusivo").value && copia?.artefatoNoBonus ? t("O arquivo já soma o exclusivo em “Bônus do herói”: assim ele conta duas vezes.", "Your file already adds the exclusive equipment in “Hero bonuses”: this counts it twice.") : "");
  avisoExc.hidden = !avisoExc.textContent;
}

function copiaAtual() {
  const copias = est.herois?.[est.heroi?.nome]?.copias || [];
  return copias.find(c => c.id === el("otim-copia").value) || copias[0] || null;
}

// Escolhas que o navegador não deixou gravar (sem espaço ou com o armazenamento bloqueado): valem nesta visita.
const naMemoria = new Map();
function guardarEscolhas(chave, dados) {
  const texto = JSON.stringify(dados);
  try { localStorage.setItem(chave, texto); naMemoria.delete(chave); } catch { naMemoria.set(chave, texto); }
}
const escolhasNaTela = () => ({ campos: lerCampos(), bonus: lerBonus(), editados: bonusEditados(), excluidos: [...est.excluidas], media: est.daMedia });
function salvarEscolhas() {
  if (!est.chave) return;
  const dados = escolhasNaTela();
  // quem só passou por aqui não escolheu nada: na próxima vez ainda ganha as metas da média
  if (est.intocado === JSON.stringify(dados)) return;
  est.intocado = null;
  guardarEscolhas(est.chave, dados);
}

function montarCopias() {
  const copias = est.herois?.[est.heroi?.nome]?.copias || [], seletor = el("otim-copia"), anterior = seletor.value;
  seletor.replaceChildren(...copias.map((c, i) => opcao(c.id, `${t("Cópia", "Copy")} ${i + 1} · ${c.equipados?.length || 0}/6`)));
  if (copias.some(c => c.id === anterior)) seletor.value = anterior;
  seletor.hidden = copias.length < 2;
}

const chaveDasEscolhas = (nome, copia) => `e7-otim-config-v2:${nome}:${copia?.id || ""}`;
/** O que está guardado para um personagem (e a cópia dele): campos, bônus de cada um e peças que ele não usa. */
function escolhasDe(nome, copia) {
  let salvo = null;
  try {
    const ler = chave => {
      let texto = naMemoria.get(chave);
      try { texto ||= localStorage.getItem(chave); } catch { /* bloqueado: só o desta visita */ }
      return JSON.parse(texto || "null");
    };
    salvo = nome && ler(chaveDasEscolhas(nome, copia));
    // O que se escolhe sem ter peças fica guardado sem cópia, e vale para a cópia
    // que chega na importação: sempre, se ela é nova; se já tinha escolhas próprias
    // (quem limpou as peças e importou de novo), só quando algo foi mexido agora.
    if (copia && (!salvo || est.mexidosSemPecas.has(nome))) {
      const livre = ler(chaveDasEscolhas(nome));
      if (livre) {
        const antes = salvo?.campos, trocou = EXTRAS.filter(k => livre.editados?.includes(k));
        salvo = { ...(salvo || { bonus: livre.bonus }), campos: { ...livre.campos }, media: livre.media };
        if (trocou.length) salvo.editados = [...new Set([...(salvo.editados || livre.editados), ...trocou])];
        for (const id of CAMPOS_EXTRAS) if (!trocou.some(k => id.startsWith("otim-" + k))) salvo.campos[id] = antes?.[id];
      }
    }
  } catch { /* registro ilegível: começa do padrão */ }
  const campos = { ...salvo?.campos };
  if (salvo?.campos && !("otim-aprimoramento" in campos)) {
    // Salvo na tela antiga: "só nível máximo" virou o aprimoramento mínimo, e
    // peça travada, que lá ficava de fora por padrão, aqui entra (a maioria
    // trava justamente as boas).
    campos["otim-aprimoramento"] = campos["otim-check-maximo"] === false ? "0" : "15";
    delete campos["otim-check-travados"];
  }
  const bonus = {}, editados = [];
  for (const [k] of BONUS) {
    // Só o que foi mexido à mão vence o arquivo importado: senão um export novo
    // nunca atualizaria o personagem. Registro sem `editados` é de quando isso
    // não era guardado; ali vale o gravado onde o arquivo não traz nada.
    const doArquivo = Number(copia?.bonus?.[k] ?? copia?.[BONUS_ANTIGO[k] || k]) || 0, gravado = Number(salvo?.bonus?.[k]) || 0;
    const manual = Array.isArray(salvo?.editados) ? salvo.editados.includes(k) : !doArquivo && !!gravado;
    bonus[k] = manual ? gravado : doArquivo;
    if (manual) editados.push(k);
  }
  // O artefato segue a mesma regra: o do arquivo, até a pessoa trocar.
  if (salvo?.editados?.includes("artefato")) editados.push("artefato");
  else {
    campos["otim-artefato"] = copia?.artefato?.codigo || "";
    campos["otim-artefato-nivel"] = String(copia?.artefato?.nivel ?? PADRAO["otim-artefato-nivel"]);
  }
  if (salvo?.editados?.includes("imprint")) editados.push("imprint");
  else campos["otim-imprint"] = copia?.imprint && !copia.imprint.noTime ? copia.imprint.grau : "";
  if (salvo?.editados?.includes("exclusivo")) editados.push("exclusivo");
  else campos["otim-exclusivo"] = copia?.exclusivo ? String(copia.exclusivo) : "";
  // peça do exemplo só existe enquanto ele está aberto
  const excluidas = (salvo?.excluidos || []).filter(id => est.exemplo || !String(id).startsWith("exemplo-"));
  return { campos, bonus, editados, excluidas, media: salvo?.media, novo: !salvo };
}

/** Traz as escolhas do personagem (e da cópia) à vista. */
function carregarEscolhas() {
  montarCopias();
  const copia = copiaAtual(), nome = est.heroi?.nome, e = escolhasDe(nome, copia);
  est.chave = nome ? chaveDasEscolhas(nome, copia) : "";
  montarHabilidades();
  montarArtefatos(e.campos["otim-artefato"]);
  montarImprint(e.campos["otim-imprint"]);
  montarExclusivo(e.campos["otim-exclusivo"]);
  montarProtegidos(e.campos["otim-proteger-herois"] || []);
  porCampos(e.campos);
  // a coluna que ordenava a tabela pode ser de uma habilidade que este não tem
  if (!camposDaTabela().includes(est.ordem.campo)) est.ordem = { campo: el("otim-ordenar").value, desc: true };
  est.excluidas = new Set(e.excluidas);
  for (const [k] of BONUS) {
    const campo = el("otim-bonus-" + k);
    campo.value = e.bonus[k];
    if (e.editados.includes(k)) campo.dataset.editado = "1"; else delete campo.dataset.editado;
  }
  for (const k of EXTRAS) if (e.editados.includes(k)) el("otim-" + k).dataset.editado = "1"; else delete el("otim-" + k).dataset.editado;
  est.daMedia = e.media;
  est.intocado = nome && e.novo ? JSON.stringify(escolhasNaTela()) : null;
  depoisDeCarregar();
  // o que se escolheu sem peças passa a ser desta cópia: guarda, para a fila ler o mesmo que a tela mostra
  if (copia && est.mexidosSemPecas.delete(nome)) salvarEscolhas();
  metasDePrimeira();
}

function montarProtegidos(marcados) {
  // quem já estava protegido continua na lista mesmo sem peças: elas podem voltar com Desfazer
  const nomes = [...new Set([...marcados, ...(est.itens || []).map(i => i.equipadoPor)].filter(Boolean))].map(n => [n, ferNomeHeroi(n)]).sort((a, b) => a[1].localeCompare(b[1]));
  el("otim-proteger-herois").replaceChildren(...nomes.map(([n, rotulo]) => new Option(rotulo, n, false, marcados.includes(n))));
}

// De que atributos sai cada pontuação. As de dano ficam sem máximo: conjuntos e penetração passam da conta.
const SAI_DE = {
  ehp: ["hp", "def"], hpps: ["hp", "spd"], ehpps: ["hp", "def", "spd"], dmg: ["atk", "chc", "chd"], dmgps: ["atk", "chc", "chd", "spd"],
  mcdmg: ["atk", "chd"], mcdmgps: ["atk", "chd", "spd"], dmgh: ["hp", "chd"], dmgd: ["def", "chd"],
};
/** Em cinza, no filtro de pontuação vazio: quanto dão os atributos digitados ao lado. Não filtra nada. */
function mostrarContas() {
  for (const lado of ["min", "max"]) {
    const v = M.STATS.map(s => Number(el(`filtro-${s}-${lado}`).value) || 0);
    const m = M.metricas(v, 0, false, []);
    for (const [c, usa] of Object.entries(SAI_DE)) {
      const campo = el(`filtro-${c}-${lado}`), da = !(lado === "max" && usa.includes("chd")) && usa.every(s => v[M.STATS.indexOf(s)] > 0);
      campo.placeholder = da ? String(m[M.METRICAS.indexOf(c)]) : " ";
      campo.title = da ? t(`Conta com ${usa.map(curtoAtributo).join(", ")} do filtro ao lado. Só mostra: para filtrar, digite um valor.`,
        `Worked out from ${usa.map(curtoAtributo).join(", ")} in the stat filter. For reference only: type a value to filter.`) : "";
    }
  }
}

/** Pedaços da tela que acompanham os campos (resumos, contadores, ícones). */
function depoisDeCarregar() {
  document.querySelectorAll("#painel-otimizador .ot-multi").forEach(resumirMulti);
  mostrarArtefato();
  mostrarContas();
  const pecas = n => est.conjuntos.get(el("otim-conjunto-" + n).value)?.pecas || 0;
  // o terceiro conjunto só cabe quando os dois primeiros são de duas peças
  const terceiro = el("otim-conjunto-3");
  terceiro.parentElement.hidden = !(pecas(1) === 2 && pecas(2) === 2);
  if (terceiro.parentElement.hidden) terceiro.value = "";
  for (const n of [1, 2, 3]) {
    const sel = el("otim-conjunto-" + n), img = sel.previousElementSibling, icone = est.icones.conjuntos?.[sel.value];
    img.hidden = !icone;
    if (icone) { img.dataset.reserva = icone.icone_alt || ""; img.src = icone.icone; }
  }
  for (const c of Object.keys(ATRIBUTOS)) {
    const e = el("otim-prio-" + c);
    e.nextElementSibling.textContent = num(Number(e.value));
    e.parentElement.classList.toggle("ligada", e.value !== "0");
  }
  el("otim-melhores-valor").textContent = el("otim-melhores").value + "%";
  document.querySelectorAll('#otim-config input[type="range"]').forEach(e => e.style.setProperty("--cheio", (e.value - e.min) / (e.max - e.min) * 100 + "%"));
  const contar = caixa => [...el(caixa).querySelectorAll("input")].filter(e => e.value).length || "";
  el("otim-qtd-atributos").textContent = contar("otim-filtros-grid");
  el("otim-qtd-metricas").textContent = (contar("otim-metricas-grid") || 0) + (contar("otim-habilidades-grid") || 0) || "";
  el("otim-bonus-qtd").textContent = BONUS.filter(([k]) => Number(el("otim-bonus-" + k).value)).length || "";
  el("otim-alvo-qtd").textContent = document.querySelectorAll("#otim-dialogo-alvo input:checked").length || "";
  const comGemas = el("otim-gemas").value !== "0";
  el("otim-gemas-mais").hidden = !comGemas;
  el("otim-gema-valor").disabled = el("otim-gema-tipo").value === "epica";   // a épica dá sempre o maior valor
  const fora = el("otim-excluidas"), n = est.excluidas.size;
  fora.hidden = !n;
  fora.textContent = !n ? "" : t(`${n} ${n === 1 ? "peça excluída" : "peças excluídas"} · ver`, `${n} ${n === 1 ? "piece" : "pieces"} excluded · view`);
}

function filtrosDe(campos, heroi) {
  const filtros = {}, dele = camposDeHabilidade(heroi);
  for (const id in campos) {
    const [filtro, campo, lado] = id.split("-"), v = Number(campos[id]);
    if (filtro !== "filtro" || campos[id] === "" || !(v >= 0) || (HABILIDADES.includes(campo) && !dele.includes(campo))) continue;
    (filtros[campo] ||= { min: null, max: null })[lado] = v;
  }
  return filtros;
}
const lerFiltros = () => filtrosDe(lerCampos(), est.heroi);

const baseDoHeroi = () => est.bases?.[est.heroi?.codigo] || null;
// Peças que a cópia usa hoje. Sem nenhuma listada nela vale o nome escrito nas
// peças (nulo), a não ser que haja outra cópia com quem confundir.
const atuaisDe = (copia, copias) => copia && (copia.equipados?.length || copias.length > 1) ? copia.equipados || [] : null;

/** O que o motor precisa saber (veja `montar` nele), a partir das escolhas de um personagem. */
function pedidoDe({ heroi, copia, campos, bonus, excluidas }, itens, herois) {
  const c = id => campos[id] ?? PADRAO[id], lista = id => [].concat(c(id) || []), ordenar = c("otim-ordenar");
  return {
    base: est.bases?.[heroi.codigo] || null, conjuntos: est.opcoes.conjuntos, bonus: comExtras(bonus, campos, heroi), itens, heroi: heroi.nome,
    atuais: atuaisDe(copia, herois?.[heroi.nome]?.copias || []), filtros: filtrosDe(campos, heroi),
    ordenar: HABILIDADES.includes(ordenar) && !camposDeHabilidade(heroi).includes(ordenar) ? PADRAO["otim-ordenar"] : ordenar,
    exigidos: [1, 2, 3].map(n => c("otim-conjunto-" + n)).filter(Boolean), banidos: lista("otim-banidos"),
    mains: { Necklace: lista("otim-main-necklace"), Ring: lista("otim-main-ring"), Boot: lista("otim-main-boot") },
    excluidos: [...excluidas], travados: !!c("otim-check-travados"), aprimoramento: c("otim-aprimoramento"),
    outros: !!c("otim-check-equipados"), manter: !!c("otim-check-manter"), protegidos: lista("otim-proteger-herois"),
    reforjar: !!c("otim-check-reforjar"), melhores: Number(c("otim-melhores")),
    prioridade: Object.fromEntries(Object.keys(ATRIBUTOS).map(a => [a, Number(c("otim-prio-" + a)) || 0])),
    gemas: { max: Number(c("otim-gemas")), tipo: c("otim-gema-tipo"), valor: Number(c("otim-gema-valor")), preservar: lista("otim-gema-preservar") },
    // na Defesa ficam só os algarismos: colado no campo, "1.250" valeria 1,25
    habilidades: M.danoDasHabilidades(habilidadesDe(heroi), {
      defesa: Number(String(c("otim-alvo-defesa") || PADRAO["otim-alvo-defesa"]).replace(/\D/g, "")), golpe: c("otim-alvo-golpe"), quebrada: c("otim-alvo-quebrada"),
      elemento: c("otim-alvo-elemento"), marcado: c("otim-alvo-marcado"), ataque: c("otim-alvo-ataque") ? 0.5 : 0, critico: c("otim-alvo-critico") ? 0.7 : 0,
    }, [1, 2, 3].map(n => c("otim-efeito-" + n))),
  };
}
const lerPedido = () => pedidoDe({ heroi: est.heroi, copia: copiaAtual(), campos: lerCampos(), bonus: lerBonus(), excluidas: est.excluidas }, est.itens || [], est.herois);
/** Atributos de uma lista de peças no personagem escolhido, com os bônus e o alvo dele. */
function statsNoHeroi(itens, reforjar) {
  const p = lerPedido();
  return M.statsDaBuild(M.contexto(p.base, p.conjuntos, p.bonus, p.habilidades), itens, reforjar);
}

// ---------------------------------------------------------------------------
// Personagem
// ---------------------------------------------------------------------------

/** Heróis que casam com o texto: nome exato, depois quem começa por ele, depois o resto. */
function heroisDaBusca(termo) {
  const lista = window.herois || [], q = normalizarTexto(termo);
  if (!q) return [...lista].sort(ferOrdemPorNome);
  const peso = h => {
    const nomes = [normalizarTexto(h.nome), normalizarTexto(h.nome_pt)];
    return nomes.includes(q) ? 2 : nomes.some(n => n.startsWith(q)) ? 1 : 0;
  };
  return lista.filter(h => ferHeroiCasaBusca(h, termo)).sort((a, b) => peso(b) - peso(a) || ferOrdemPorNome(a, b));
}

/** Herói indicado pelo texto do campo. O já escolhido ganha empate de nome. */
function heroiDoTexto(texto) {
  const q = normalizarTexto(texto);
  if (!q) return null;
  const exato = h => normalizarTexto(h.nome) === q || normalizarTexto(h.nome_pt) === q;
  if (est.heroi && exato(est.heroi)) return est.heroi;
  const achados = heroisDaBusca(texto);
  return achados.find(exato) || achados[0] || null;
}

function escolherHeroi(h, manterTexto) {
  const mudou = est.heroi?.nome !== h?.nome;
  if (mudou) {
    salvarEscolhas();
    cancelarBusca(false);
    est.heroi = h || null;
    est.montagem = null;
    limparResultado();
    carregarEscolhas();
    atualizarPrevia();
  }
  mostrarHeroi(manterTexto);
}

let agendaLista = null;
function mostrarHeroi(manterTexto) {
  const h = est.heroi, campo = el("otim-heroi-busca"), img = el("otim-heroi-portrait"), arte = el("otim-arte");
  if (h && !manterTexto) campo.value = ferNomeHeroi(h.nome);
  el("otim-heroi-limpar").hidden = !h && !campo.value;
  arte.dataset.heroi = h?.nome || "";
  arte.style.setProperty("--elemento", h ? `var(--el-${h.elemento}, #8b5cf6)` : "transparent");
  const retrato = h && est.opcoes?.retratos?.[h.codigo], src = retrato?.url || h?.arte || h?.icone || "";
  if (img.dataset.src !== src) {
    img.dataset.src = src;
    img.hidden = true;
    // o rosto fica no meio da moldura: a imagem anda até ele, medido em cada arte
    img.style.setProperty("--x", retrato?.x ?? 0.5);
    img.onload = () => { img.hidden = false; };
    img.dataset.reserva = h?.icone || "";
    if (src) img.src = src; else img.removeAttribute("src");
  }
  img.alt = h ? ferNomeHeroi(h.nome) : "";
  el("otim-heroi-tags").innerHTML = !h ? `<span class="ot-sem-heroi">${esc(t("Escolha um personagem", "Choose a hero"))}</span>`
    : (ELEMENTO_ICONE[h.elemento] ? `<img src="${esc(ELEMENTO_ICONE[h.elemento])}" alt="${esc(rotuloElemento(h.elemento))}" title="${esc(rotuloElemento(h.elemento))}" width="22" height="22">` : "")
      + (est.opcoes?.classes?.[h.classe] ? `<img src="${esc(est.opcoes.classes[h.classe])}" data-ao-falhar="remover" alt="" width="22" height="22">` : "") + `<b>${h.raridade || 5}★</b>`;
}

function largarAgenda() { clearTimeout(agendaLista); agendaLista = null; }
function fecharLista() {
  largarAgenda();
  el("otim-heroi-dropdown").classList.add("oculto");
  el("otim-heroi-busca").setAttribute("aria-expanded", "false");
  el("otim-heroi-busca").removeAttribute("aria-activedescendant");
}
function abrirLista() {
  largarAgenda();
  const caixa = el("otim-heroi-dropdown"), termo = el("otim-heroi-busca").value, igual = est.heroi && termo === ferNomeHeroi(est.heroi.nome);
  const achados = heroisDaBusca(igual ? "" : termo);
  caixa.innerHTML = achados.map((h, i) => {
    const mostrado = ferNomeHeroi(h.nome), outro = mostrado === h.nome ? h.nome_pt : h.nome;
    return `<div class="ot-lista-item" role="option" id="otim-op-${i}" data-heroi="${esc(h.nome)}" aria-selected="${h.nome === est.heroi?.nome}"><img src="${esc(h.icone || HEROI_FALLBACK_SVG)}" data-reserva="${HEROI_FALLBACK_SVG}" alt="" width="34" height="34" loading="lazy" decoding="async"><span>${esc(mostrado)}${outro && outro !== mostrado ? `<small>${esc(outro)}</small>` : ""}</span><i style="--elemento:var(--el-${esc(h.elemento)})">${h.raridade || 5}★</i></div>`;
  }).join("") || `<p>${esc(t(`Nenhum personagem com “${termo}”.`, `No hero matches “${termo}”.`))}</p>`;
  if (!(window.herois || []).length) semCatalogo(caixa);
  caixa.classList.remove("oculto");
  caixa.scrollTop = 0;
  el("otim-heroi-busca").setAttribute("aria-expanded", "true");
  if (igual) caixa.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}
/** O catálogo de personagens não veio: diz isso e deixa tentar de novo ali mesmo. */
function semCatalogo(caixa) {
  const tentar = async () => {
    caixa.replaceChildren(document.createTextNode(t("Carregando personagens…", "Loading heroes…")));
    if ((await obterListaHerois()).length) abrirLista(); else semCatalogo(caixa);
  };
  avisoComRetry(caixa, t("Não deu para carregar os personagens.", "Could not load the heroes."), tentar);
}
function andarNaLista(passo) {
  const linhas = [...document.querySelectorAll("#otim-heroi-dropdown .ot-lista-item")], agora = linhas.findIndex(l => l.classList.contains("foco"));
  const alvo = linhas[Math.max(0, Math.min(linhas.length - 1, agora + passo))];
  linhas[agora]?.classList.remove("foco");
  if (!alvo) return;
  alvo.classList.add("foco");
  alvo.scrollIntoView({ block: "nearest" });
  el("otim-heroi-busca").setAttribute("aria-activedescendant", alvo.id);
}

function ligarCampoDeHeroi() {
  const campo = el("otim-heroi-busca"), caixa = el("otim-heroi-dropdown");
  const aberta = () => !caixa.classList.contains("oculto");
  campo.addEventListener("focus", () => { campo.select(); abrirLista(); });
  campo.addEventListener("click", () => { if (!aberta()) abrirLista(); });
  campo.addEventListener("input", () => {
    largarAgenda();
    agendaLista = setTimeout(abrirLista, 100);
    // Só troca de personagem no meio da digitação quando não casa com ninguém:
    // o anterior não pode seguir valendo embaixo de outro nome. Quem escolhe é
    // o Enter, o clique ou a saída do campo ("Ras" ainda pode virar outro).
    if (!heroisDaBusca(campo.value).length || !campo.value.trim()) escolherHeroi(null, true);
    el("otim-heroi-limpar").hidden = !campo.value;
  });
  campo.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!aberta() || agendaLista) abrirLista();   // a lista à vista pode ser a do texto anterior
      andarNaLista(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const foco = aberta() && !agendaLista && caixa.querySelector(".foco");
      escolherHeroi(foco ? heroisPorNomeOtim(foco.dataset.heroi) : heroiDoTexto(campo.value), !campo.value.trim());
      fecharLista();
    } else if (e.key === "Escape") fecharLista();
  });
  // Resolve já na saída do campo, antes do clique cair. Com o botão ainda apertado
  // a página não pode encurtar: ela subiria, e o clique cairia fora do alvo.
  campo.addEventListener("blur", () => {
    const painel = el("painel-otimizador");
    if (performance.now() < apertadoAte) painel.style.minHeight = painel.offsetHeight + "px";
    escolherHeroi(heroiDoTexto(campo.value), !heroiDoTexto(campo.value));
    fecharLista();
  });
  caixa.addEventListener("mousedown", e => e.preventDefault());   // a lista não tira o foco do campo
  caixa.addEventListener("click", e => {
    const linha = e.target.closest(".ot-lista-item");
    if (!linha) return;
    escolherHeroi(heroisPorNomeOtim(linha.dataset.heroi));
    fecharLista();
  });
  el("otim-heroi-limpar").addEventListener("click", () => { campo.value = ""; escolherHeroi(null, true); campo.focus(); });
  el("otim-arte").addEventListener("click", e => { if (e.target.id !== "otim-copia") campo.focus(); });
}
const heroisPorNomeOtim = nome => (window.herois || []).find(h => h.nome === nome) || null;

// ---------------------------------------------------------------------------
// Inventário: arquivo lido por um trabalhador e guardado neste navegador
// ---------------------------------------------------------------------------
function lerInventarioSalvo() {
  try {
    const itens = JSON.parse(localStorage.getItem(CHAVE_ITENS) || "null");
    if (Array.isArray(itens) && itens.length) {
      est.itens = itens;
      est.herois = JSON.parse(localStorage.getItem(CHAVE_HEROIS) || "null");
    }
  } catch { /* armazenamento bloqueado ou registro ilegível: fica sem peças */ }
  montarProtegidos([]);
}

/** Grava peças e personagens juntos, tudo ou nada: herói antigo não pode ficar com peça nova. */
function gravarInventario() {
  if (est.exemplo) return true;   // peça inventada não vai para o lugar das de verdade
  let antes = [null, null];
  try {
    antes = [localStorage.getItem(CHAVE_ITENS), localStorage.getItem(CHAVE_HEROIS)];
    localStorage.setItem(CHAVE_ITENS, JSON.stringify(est.itens));
    if (est.herois) localStorage.setItem(CHAVE_HEROIS, JSON.stringify(est.herois)); else localStorage.removeItem(CHAVE_HEROIS);
    est.soMemoria = false;
  } catch {
    est.soMemoria = true;
    try {
      [CHAVE_ITENS, CHAVE_HEROIS].forEach((c, i) => antes[i] === null ? localStorage.removeItem(c) : localStorage.setItem(c, antes[i]));
    } catch { /* sem armazenamento: nada a desfazer */ }
  }
  return !est.soMemoria;
}

function mostrarInventario() {
  const n = est.itens?.length || 0, nh = est.herois ? Object.keys(est.herois).length : 0, selo = el("otim-inv-badge");
  selo.innerHTML = est.exemplo ? t(`<b>Exemplo</b> · ${num(n)} peças inventadas`, `<b>Example</b> · ${num(n)} made-up pieces`) : n ? t(`<b>${num(n)}</b> ${n === 1 ? "peça" : "peças"}${nh ? ` · <b>${num(nh)}</b> personagens` : ""}`, `<b>${num(n)}</b> ${n === 1 ? "piece" : "pieces"}${nh ? ` · <b>${num(nh)}</b> heroes` : ""}`)
    : esc(t("Nenhuma peça importada", "No gear imported"));
  selo.classList.toggle("ot-aviso", est.soMemoria || est.exemplo);
  selo.title = !n ? "" : est.exemplo ? t("Clique em Importar para usar as suas peças. As do exemplo somem ao fechar a página.", "Click Import to use your own gear. The example's goes away when you close the page.") : est.soMemoria ? t("Não coube no armazenamento do navegador: vale só enquanto esta aba estiver aberta.", "It did not fit in the browser's storage: it only lasts while this tab is open.")
    : t("Salvas neste navegador.", "Saved in this browser.") + (nh ? "" : t(" O arquivo não trouxe personagens: confira os bônus de cada um.", " The file had no heroes: check each one's bonuses."));
  el("otim-btn-limpar-inv").hidden = !n;
  // sem peças, a área de importar abre a página (o public.js já põe a classe antes de este arquivo chegar)
  el("painel-otimizador").classList.toggle("ot-com-pecas", n > 0);
}

function trocarInventario(itens, herois, exemplo = false) {
  salvarEscolhas();
  pararVarios();
  cancelarBusca(false);
  Object.assign(est, { itens, herois, exemplo, desfazer: null });
  if (varios.fila) { arrumarFila(); mudouFila(); }
  limparResultado();
  carregarEscolhas();
  mostrarInventario();
  atualizarPrevia();
}

function importar(arquivo) {
  if (!arquivo) return;
  const botoes = ["otim-btn-importar", "otim-dropzone", "otim-btn-exemplo"].map(el);
  botoes.forEach(b => { b.disabled = true; });
  el("otim-estimativa").textContent = t(`Lendo ${arquivo.name}…`, `Reading ${arquivo.name}…`);
  const w = new Worker(TRABALHADOR);
  const fim = () => { w.terminate(); botoes.forEach(b => { b.disabled = false; }); };
  const falhou = () => {
    fim();
    atualizarPrevia();
    mostrarToast(t("Não consegui ler esse arquivo. Confira se é o export do Fribbels (.json) ou o gear.txt do extrator.", "Could not read that file. Check that it is the Fribbels export (.json) or the extractor's gear.txt."), 6000);
  };
  w.onerror = falhou;
  w.onmessage = ({ data }) => {
    if (data.t !== "importado" || !data.itens.length) { falhou(); return; }
    fim();
    trocarInventario(data.itens, data.herois);
    const n = num(data.itens.length);
    if (gravarInventario()) mostrarToast(t(`${n} peças importadas de ${arquivo.name}.`, `${n} pieces imported from ${arquivo.name}.`), 4500);
    else mostrarToast(t(`${n} peças importadas, mas não couberam no navegador: valem só até fechar esta aba.`, `${n} pieces imported, but they did not fit in the browser: they last until this tab closes.`), 8000);
    mostrarInventario();
  };
  w.postMessage({ t: "importar", arquivo });
}

/** Peças inventadas para experimentar: abre com um personagem, as metas dele e a busca já andando. */
function abrirExemplo() {
  const botao = el("otim-btn-exemplo"), w = new Worker(TRABALHADOR), nome = est.heroi?.nome || "Ran";
  botao.disabled = true;
  const fim = () => { w.terminate(); botao.disabled = false; };
  w.onerror = () => { fim(); mostrarToast(t("O exemplo não abriu. Tente de novo.", "The example did not open. Try again."), 4500); };
  w.onmessage = ({ data }) => {
    if (data.t !== "importado") { w.onerror(); return; }
    fim();
    if (est.itens?.length) return;   // importou as suas enquanto o exemplo vinha
    trocarInventario(data.itens, data.herois, true);
    if (!est.heroi) escolherHeroi(heroisPorNomeOtim(nome));
    mostrarToast(t("Estas peças são inventadas, só para você ver como funciona. Para usar as suas, clique em Importar.", "This gear is made up, just to show how it works. To use your own, click Import."), 7000);
    if (est.heroi) buscar();
  };
  w.postMessage({ t: "exemplo", heroi: nome });
}

function ligarInventario() {
  const entrada = el("otim-input-arquivo"), painel = el("painel-otimizador");
  const abrir = () => { entrada.value = ""; entrada.click(); };
  el("otim-btn-importar").addEventListener("click", abrir);
  el("otim-dropzone").addEventListener("click", abrir);
  el("otim-btn-exemplo").addEventListener("click", abrirExemplo);
  entrada.addEventListener("change", () => importar(entrada.files[0]));
  // o arquivo pode ser solto em qualquer lugar da página
  const temArquivo = e => [...(e.dataTransfer?.types || [])].includes("Files");
  painel.addEventListener("dragover", e => { if (temArquivo(e)) { e.preventDefault(); painel.classList.add("ot-soltando"); } });
  painel.addEventListener("dragleave", e => { if (!painel.contains(e.relatedTarget)) painel.classList.remove("ot-soltando"); });
  painel.addEventListener("drop", e => {
    painel.classList.remove("ot-soltando");
    if (temArquivo(e)) { e.preventDefault(); importar(e.dataTransfer.files[0]); }
  });
  el("otim-btn-limpar-inv").addEventListener("click", () => {
    if (est.exemplo) { trocarInventario(null, null); return; }
    try { localStorage.removeItem(CHAVE_ITENS); localStorage.removeItem(CHAVE_HEROIS); } catch { /* bloqueado: só a memória */ }
    est.soMemoria = false;
    trocarInventario(null, null);
    mostrarToast(t("Suas peças foram tiradas deste navegador.", "Your gear was removed from this browser."));
  });
}

// ---------------------------------------------------------------------------
// Busca
// ---------------------------------------------------------------------------
function nucleos() {
  const n = navigator.hardwareConcurrency || 4;
  // sobra gente para a página e para o resto do aparelho; celular esquenta
  return matchMedia("(pointer: coarse)").matches ? Math.max(1, Math.min(4, n - 2)) : n <= 2 ? 1 : Math.max(2, Math.min(8, n - 2));
}

const grupo = { lista: [], id: 0 };
function trabalhadores() {
  while (grupo.lista.length < nucleos()) grupo.lista.push(new Worker(TRABALHADOR));
  return grupo.lista;
}
function dispensar() {
  grupo.lista.forEach(w => w.terminate());
  grupo.lista = [];
}

const buscando = () => est.busca?.estado === "rodando";

/** Numa busca longa o celular apagaria a tela e pararia tudo: pede para ela ficar acesa. */
let telaAcesa = null;
function segurarTela(segurar, segundos = Number(el("otim-tempo").value)) {
  const antes = telaAcesa;
  telaAcesa = null;
  antes?.then(trava => trava?.release()).catch(() => { });
  if (segurar && segundos >= 60) telaAcesa = navigator.wakeLock?.request("screen").catch(() => null) || null;
}

/** Tudo o que muda o resultado de uma busca, para saber se a lista à vista ainda vale. */
const assinatura = () => JSON.stringify([est.heroi?.nome, el("otim-copia").value, lerCampos(), lerBonus(), [...est.excluidas]]);

/** Confere as escolhas sem buscar: quantas peças entram, quantas combinações e a build atual. */
function atualizarPrevia() {
  if (!est.opcoes) return;
  est.montagem = est.heroi && baseDoHeroi() ? M.montar(lerPedido()) : null;
  mostrarDicaDeGemas();
  mostrarEstado();
  mostrarDetalhes();
  desenharTabela();
  mostrarEscolhida();
}

/**
 * Alvo, buff, efeito da habilidade ou bônus novo muda os números de todas as builds à
 * mostra, e não só os da atual: refaz as da lista, a escolhida e a comparada.
 */
function refazerNumeros() {
  if (!est.opcoes || !est.heroi || !baseDoHeroi()) return;
  const p = lerPedido(), conta = JSON.stringify([p.bonus, [...p.habilidades]]);
  if (conta === est.conta) return;
  est.conta = conta;
  const ctx = M.contexto(p.base, p.conjuntos, p.bonus, p.habilidades);
  if (est.busca) est.busca.m.ctx = ctx;   // as builds que ainda vão chegar
  const builds = new Set([...est.lista, ...(est.busca?.cache.values() || []), est.escolhida?.build, est.referencia].filter(Boolean));
  for (const b of builds) b.stats = M.statsDaBuild(ctx, b.itens, b.reforjar);
  if (est.montagem?.atual) est.montagem.atual.stats = M.statsDaBuild(ctx, est.montagem.atual.itens, el("otim-check-reforjar").checked);
  if (builds.size) arrumarLista();
}

/** Quantas peças podem receber gema, ou por que nenhuma pode. */
function mostrarDicaDeGemas() {
  const n = est.montagem?.comTroca, dica = el("otim-gemas-dica");
  dica.hidden = n === undefined;
  if (n === undefined) return;
  dica.classList.toggle("ruim", !n);
  porTexto(dica, n === 1 ? t("1 peça pode melhorar com gema.", "1 piece can improve with a gem.") : n ? t(`${num(n)} peças podem melhorar com gema.`, `${num(n)} pieces can improve with a gem.`)
    : t("Nenhuma peça da busca melhora com gema. Ela precisa ser +15, e o arquivo tem de dizer quantas vezes cada substat subiu.", "No gear in the search improves with a gem. It has to be +15, and the file must say how many times each substat rolled."));
}

function buscar() {
  const campo = el("otim-heroi-busca");
  if (!est.heroi) escolherHeroi(heroiDoTexto(campo.value), true);
  if (!est.heroi) { mostrarEstado(); campo.focus(); return; }
  if (!est.itens?.length) { mostrarEstado(); el("otim-dropzone").focus(); return; }
  if (est.media) {   // as metas da média ainda estão vindo: começa assim que chegarem
    est.media.buscar = true;
    mostrarBotoes();
    mostrarEstado();
    return;
  }
  salvarEscolhas();
  if (varios.rodando) { pararVarios(); mostrarToast(t("A fila de vários personagens parou para dar lugar a esta busca.", "The hero queue stopped to make room for this search."), 5000); }
  cancelarBusca(false);
  limparResultado();
  atualizarPrevia();
  const m = est.montagem;
  if (!m || m.erro) {
    // no celular e no notebook a linha que explica fica longe do botão, fora da tela
    if (listaForaDaVista()) mostrarToast(el("otim-estimativa").textContent, 6000);
    return;
  }
  let ws;
  try { ws = trabalhadores(); } catch { falharBusca(); return; }
  const ms = Number(el("otim-tempo").value) * 1000;
  const b = est.busca = { id: ++grupo.id, m, estado: "rodando", partes: ws.map(() => null), abertos: ws.length, corte: -Infinity,
                          comeco: performance.now(), gasto: 0, cache: new Map(), reforjar: el("otim-check-reforjar").checked, assinatura: assinatura() };
  est.ordem = { campo: m.ordenar, desc: true };
  ws.forEach((w, eu) => {
    w.onmessage = ({ data }) => receber(b, eu, data);
    w.onerror = () => { if (est.busca === b) falharBusca(); };
    w.postMessage({ t: "buscar", id: b.id, problema: m.problema, k: MAX_BUILDS, eu, n: ws.length, ms });
  });
  b.relogio = setInterval(mostrarDetalhes, 200);
  segurarTela(true);
  mostrarBotoes();
  mostrarEstado();
  desenharTabela();
  irParaLista();
}

/** Em tela baixa ou estreita a lista fica longe das escolhas: sem isto, Buscar pareceria não responder. */
function listaForaDaVista() {
  const linha = el("otim-estimativa").getBoundingClientRect(), area = document.querySelector("main").getBoundingClientRect();
  return estreita.matches || linha.top < area.top || linha.bottom > Math.min(area.bottom, innerHeight);
}
/** Leva a página até a lista e as peças da build aparecerem juntas, sem esconder o começo da lista. */
function irParaLista() {
  const area = document.querySelector("main"), { top, bottom } = area.getBoundingClientRect(), barra = document.querySelector("#painel-otimizador .ot-barra");
  const lista = el("otim-resultados").getBoundingClientRect().top - top - 8, pecas = el("otim-pecas").getBoundingClientRect().bottom + 8 - Math.min(bottom, innerHeight) + barra.offsetHeight;
  const anda = lista < 0 || estreita.matches ? lista : Math.min(lista, pecas);
  if (anda < 0 && lista >= 0) return;   // já cabe tudo
  area.scrollBy({ top: anda, behavior: "smooth" });
}

function falharBusca() {
  dispensar();
  segurarTela(false);
  if (est.busca) { clearInterval(est.busca.relogio); est.busca = null; }
  mostrarBotoes();
  mostrarEstado(t("A busca não abriu neste navegador. Recarregue a página e tente de novo.", "The search did not start in this browser. Reload the page and try again."), "ruim");
}

function receber(b, eu, d) {
  if (b !== est.busca || d.id !== b.id) return;
  if (d.t === "corte") {
    // a nota de corte que um achou poupa trabalho de todos
    if (d.v <= b.corte) return;
    b.corte = d.v;
    grupo.lista.forEach((w, i) => { if (i !== eu) w.postMessage({ t: "corte", id: b.id, v: d.v }); });
    return;
  }
  if (d.t !== "parte") return;
  b.partes[eu] = d;
  if (d.fim || d.pausa) b.abertos--;
  if (!b.abertos) terminar(b);
  else if (!b.junta) juntarEm(b, 300);
}

function terminar(b) {
  if (b !== est.busca || !buscando()) return;
  if (performance.now() < apertadoAte) { setTimeout(terminar, 60, b); return; }
  clearInterval(b.relogio);
  b.gasto += performance.now() - b.comeco;
  b.estado = b.partes.every(p => p.fim) ? "pronta" : "pausada";
  segurarTela(false);
  juntar(b);
  mostrarBotoes();
  atualizarPrevia();   // o que mudou durante a busca ficou esperando ela acabar
}

// Até quando o botão do mouse (ou o dedo) conta como apertado. Mudar a página entre
// apertar e soltar engoliria o clique, então o que puder espera soltar.
let apertadoAte = 0;
function juntarEm(b, ms) {
  b.junta = setTimeout(() => {
    b.junta = 0;
    if (b !== est.busca || !buscando()) return;
    if (performance.now() < apertadoAte) juntarEm(b, 60);
    else if (adiantar(b)) juntarEm(b, 0);
    else juntar(b);
  }, ms);
}
/** Monta um pouco das builds novas. Mil de uma vez travavam a rolagem num celular lento; true: ainda falta. */
function adiantar(b) {
  b.faltam ||= melhores(b).filter(x => !b.cache.has(x.chave));
  for (const fim = performance.now() + 6; b.faltam.length && performance.now() < fim;) buildDe(b, b.faltam.pop());
  if (b.faltam.length) return true;
  b.faltam = null;
  return false;
}
function buildDe(b, { chave, codigos }) {
  if (!b.cache.has(chave)) b.cache.set(chave, montarBuild(b.m, codigos, b.reforjar));
  return b.cache.get(chave);
}

/** Junta as listas dos trabalhadores e mostra o resultado. */
function juntar(b) {
  clearTimeout(b.junta);
  b.junta = 0;
  est.lista = melhores(b).map(x => buildDe(b, x));
  arrumarLista();
}
/** As melhores respostas de todos os trabalhadores, em ordem e sem repetir nenhuma build. */
function melhores(b) {
  const N = M.NIVEIS, linhas = [];
  b.partes.forEach((p, i) => { if (p) for (let q = 0; q < p.s.length; q++) if (p.s[q] >= b.corte) linhas.push([p.s[q], i, q]); });
  linhas.sort((x, y) => y[0] - x[0]);
  const lista = new Map();
  const gemasEm = codigos => codigos.reduce((a, c) => a + (M.lerPeca(c)[1] >= 0), 0);
  for (const [nota, i, q] of linhas) {
    const codigos = b.partes[i].c.subarray(q * N, q * N + N), chave = codigos.map(c => M.lerPeca(c)[0]).join();
    const antes = lista.get(chave);
    // as mesmas peças com outras trocas são a mesma build: no empate, a que gasta menos gemas
    if (antes && !(antes.nota === nota && gemasEm(codigos) < antes.gemas)) continue;
    if (!antes && lista.size >= MAX_BUILDS) break;
    lista.set(chave, { nota, gemas: gemasEm(codigos), codigos });
  }
  return Array.from(lista.values(), ({ codigos }) => ({ codigos, chave: codigos.join() }));
}
/** As peças (já com as trocas de gema) e os atributos de uma resposta dos trabalhadores. */
function montarBuild(m, codigos, reforjar) {
  const itens = Array.from(codigos, (c, n) => {
    const [pos, troca] = M.lerPeca(c), peca = m.pecas[n][pos];
    return troca < 0 ? peca : M.comTroca(peca, m.trocas[n][pos][troca]);
  }).sort((x, y) => M.SLOTS.indexOf(x.slot) - M.SLOTS.indexOf(y.slot));
  return { itens, stats: M.statsDaBuild(m.ctx, itens, reforjar), reforjar };
}

function pausar() {
  if (est.media?.buscar) { est.media.buscar = false; mostrarBotoes(); mostrarEstado(); return; }
  if (buscando() && est.busca.abertos) grupo.lista.forEach(w => w.postMessage({ t: "pausar", id: est.busca.id }));
}
function continuar() {
  const b = est.busca;
  if (b?.estado !== "pausada") return;
  b.estado = "rodando";
  b.comeco = performance.now();
  b.abertos = b.partes.filter(p => !p.fim).length;
  const ms = Number(el("otim-tempo").value) * 1000;
  grupo.lista.forEach(w => w.postMessage({ t: "continuar", id: b.id, ms }));
  b.relogio = setInterval(mostrarDetalhes, 200);
  segurarTela(true);
  mostrarBotoes();
  mostrarEstado();
}

/** Larga a busca de vez. O public.js chama ao sair da aba, e aí os trabalhadores também saem. */
function cancelarBusca(sair = true) {
  const b = est.busca;
  if (est.media) est.media.buscar = false;
  if (b) {
    if (!varios.rodando) segurarTela(false);
    clearInterval(b.relogio);
    clearTimeout(b.junta);
    if (buscando()) { b.gasto += performance.now() - b.comeco; b.estado = "largada"; }
    else if (b.estado === "pausada" && sair) b.estado = "largada";
  }
  // com a fila de vários personagens andando, os trabalhadores são dela
  if (sair) dispensar(); else if (!varios.rodando) grupo.lista.forEach(w => w.postMessage({ t: "parar" }));
  if (b) { mostrarBotoes(); mostrarEstado(); }
}

function limparResultado() {
  Object.assign(est, { busca: null, lista: [], visiveis: [], filtro: null, escolhida: null, referencia: null, desfazer: null, conta: null });
  el("otim-rolagem").scrollTop = 0;   // a próxima lista começa pela primeira
  mostrarBotoes();
}

// ---------------------------------------------------------------------------
// Avisos, detalhes e botões
// ---------------------------------------------------------------------------
function mostrarBotoes() {
  const rodando = buscando() || !!est.media?.buscar;
  for (const id of ["otim-btn-calcular", "otim-btn-barra"]) {
    const b = el(id);
    porTexto(b, rodando && id === "otim-btn-barra" ? t("Parar", "Stop") : rodando ? t("Buscando…", "Searching…") : t("Buscar", "Search"));
    b.classList.toggle("rodando", rodando);
  }
  el("otim-btn-calcular").disabled = rodando;
  el("otim-btn-cancelar").disabled = !rodando;
  el("otim-btn-filtrar").setAttribute("aria-pressed", String(!!est.filtro));
  el("painel-otimizador").classList.toggle("ot-buscou", !!est.busca);
}

function textoDoErro(m, nomear = nomeAtributo) {
  if (m.erro === "bonus") return t("Algum bônus do herói está com um valor que não dá para usar. Confira em “Bônus do herói”.", "One of the hero bonuses has a value that can't be used. Check “Hero bonuses”.");
  if (m.erro === "limites") return t(`Em ${nomear(m.campo)}, o mínimo está maior que o máximo.`, `For ${nomear(m.campo)}, the minimum is higher than the maximum.`);
  if (m.erro === "conjuntos") return t(`Os conjuntos pedidos somam ${m.pecas} peças, e a build tem 6.`, `The sets you asked for take ${m.pecas} pieces, and a build has 6.`);
  if (m.erro === "repetidos") return t("O arquivo tem peças repetidas. Exporte de novo e importe outra vez.", "The file has repeated gear. Export it again and import it once more.");
  if (m.erro === "vazio") {
    const nomes = m.slots.map(s => nomeDoSlot(s).toLowerCase()).join(", "), [motivo, n] = Object.entries(m.descartes).sort((a, b) => b[1] - a[1])[0];
    return t(`Não sobrou nenhuma peça para: ${nomes}.`, `No gear left for: ${nomes}.`) + (n ? " " + t(`O que mais tirou peças: ${MOTIVOS[motivo][0]} (${num(n)}).`, `What removed the most: ${MOTIVOS[motivo][1]} (${num(n)}).`) : "");
  }
  const partes = m.impossivel.map(i => {
    const nome = nomear(i.campo), pct = EM_PCT.has(i.campo) ? "%" : "";
    return i.maximo ? t(`${nome} não passa de ${num(i.alcanca)}${pct} (você pediu ${num(i.pedido)}${pct})`, `${nome} can't go above ${num(i.alcanca)}${pct} (you asked for ${num(i.pedido)}${pct})`)
      : t(`${nome} não fica abaixo de ${num(i.alcanca)}${pct} (você pediu até ${num(i.pedido)}${pct})`, `${nome} can't go below ${num(i.alcanca)}${pct} (you asked for up to ${num(i.pedido)}${pct})`);
  });
  return partes.length ? t("Com essas peças, ", "With this gear, ") + partes.join("; ") + "."
    : t("Nenhuma combinação dessas peças cumpre todas as metas juntas.", "No combination of this gear meets all the goals together.");
}
const MOTIVOS = {
  dono: ["peças de outros heróis", "gear on other heroes"], manter: ["manter as atuais", "keep current gear"], excluido: ["peças excluídas", "excluded gear"],
  travado: ["peças travadas", "locked gear"], aprimoramento: ["aprimoramento", "enhancement"], conjunto: ["conjuntos", "sets"], principal: ["atributo principal", "main stat"],
  invalido: ["valor ilegível no arquivo", "unreadable value in the file"], prioridade: ["melhores % da prioridade", "top % by priority"], limites: ["não alcança as metas", "can't reach the goals"],
};

function mostrarEstado(texto, tipo) {
  const b = est.busca, m = est.montagem, linha = el("otim-estimativa"), n = est.lista.length;
  let continuarVisivel = false;
  // sem nenhuma build que sirva, há uma saída a um clique
  el("otim-btn-afrouxar").hidden = texto !== undefined || !est.itens?.length || buscando() || n > 0 || !(m?.erro === "impossivel" || b && b.assinatura === assinatura()) || !camposDeFiltro().some(e => e.value);
  if (texto === undefined) {
    tipo = "";
    if (!est.itens?.length) texto = t("Comece importando as suas peças.", "Start by importing your gear.");
    else if (!est.heroi) texto = t("Escolha um personagem para começar.", "Choose a hero to start.");
    else if (!baseDoHeroi()) { texto = t("Ainda não temos os atributos deste personagem.", "We don't have this hero's stats yet."); tipo = "ruim"; }
    else if (est.media?.buscar) texto = t("Trazendo as metas da média dos jogadores…", "Getting the goals from the players' average…");
    else if (est.filtro) {
      texto = t(`${num(est.visiveis.length)} de ${num(n)} builds da lista passam nos filtros.`, `${num(est.visiveis.length)} of the ${num(n)} listed builds pass the filters.`);
      continuarVisivel = b?.estado === "pausada" && b.assinatura === assinatura();
    }
    else if (buscando()) texto = t("Procurando as melhores builds…", "Looking for the best builds…");
    else if (m?.erro) { texto = textoDoErro(m); tipo = "ruim"; }
    else if (b && b.assinatura !== assinatura()) texto = t("Você mudou as escolhas. Busque de novo ou, para só apertar metas, use Filtrar.", "You changed the choices. Search again or, to only tighten goals, use Filter.");
    else if (b?.estado === "pronta") {
      if (n) { texto = t(`Busca completa: ${n >= MAX_BUILDS ? `as ${num(n)} melhores builds` : n === 1 ? "só esta build cumpre as metas" : `estas ${num(n)} builds são todas as que cumprem as metas`}.`, `Search complete: ${n >= MAX_BUILDS ? `the ${num(n)} best builds` : n === 1 ? "only this build meets the goals" : `these ${num(n)} builds are all that meet the goals`}.`); tipo = "bom"; }
      else { texto = t("Nenhuma combinação dessas peças cumpre todas as metas juntas. Afrouxe alguma.", "No combination of this gear meets all the goals together. Loosen one of them."); tipo = "ruim"; }
    } else if (b) {
      continuarVisivel = b.estado === "pausada";
      texto = !n ? t("Ainda não apareceu nenhuma build com essas metas. Procure por mais tempo ou afrouxe alguma.", "No build with these goals so far. Search longer or loosen one.")
        : continuarVisivel ? t("Lista com o melhor achado até aqui. Continuar pode achar builds melhores.", "List with the best found so far. Keep searching to maybe find better ones.")
        : t("Lista com o melhor achado até aqui.", "List with the best found so far.");
    } else texto = t("Tudo pronto. Clique em Buscar.", "All set. Click Search.");
  }
  if (linha.textContent !== texto) linha.textContent = texto;
  linha.className = tipo || "";
  el("otim-btn-continuar").hidden = !continuarVisivel;
}

function grandeza(n) {
  for (const [valor, um, varios, en] of [[1e15, "quatrilhão", "quatrilhões", "quadrillion"], [1e12, "trilhão", "trilhões", "trillion"], [1e9, "bilhão", "bilhões", "billion"], [1e6, "milhão", "milhões", "million"]]) {
    if (n >= valor) { const v = n / valor; return `${num(v)} ${t(v < 2 ? um : varios, en)}`; }
  }
  return num(Math.round(n));
}

function mostrarDetalhes() {
  const b = est.busca, m = est.montagem, vistas = b ? b.partes.reduce((a, p) => a + (p?.vistas || 0), 0) : 0;
  const testadas = b ? b.partes.reduce((a, p) => a + (p?.testadas || 0), 0) : 0;
  const linha = (nome, valor, classe, dica) => `<div${classe ? ` class="${classe}"` : ""}${dica ? ` title="${esc(dica)}"` : ""}><dt>${esc(nome)}</dt><dd>${esc(valor)}</dd></div>`;
  const fora = m?.descartes ? Object.entries(m.descartes).filter(d => d[1]) : [];
  porHtml(el("otim-detalhes"), M.SLOTS.map(s => linha(nomeDoSlot(s, true), m?.porSlot ? num(m.porSlot[s]) : "–", m?.porSlot && !m.porSlot[s] ? "zero" : "")).join("")
    + linha(t("Fora da busca", "Left out"), fora.length ? num(fora.reduce((a, d) => a + d[1], 0)) : "–", "", fora.map(([k, n]) => `${t(...MOTIVOS[k])}: ${num(n)}`).join("\n"))
    + linha(t("Possíveis", "Possible"), m?.combinacoes ? grandeza(m.combinacoes) : "–")
    + linha(t("Testadas", "Tested"), testadas ? grandeza(testadas) : "–")
    + linha(t("Na lista", "Listed"), est.lista.length ? num(est.lista.length) : "–"));
  const gasto = b ? b.gasto + (buscando() ? performance.now() - b.comeco : 0) : 0;
  const pct = b ? b.estado === "pronta" ? 100 : Math.min(99.9, vistas / b.m.problema.S.reduce((a, s) => a * s.length, 1) * 100) : 0;
  const barra = el("otim-progresso");
  barra.classList.toggle("rodando", buscando());
  barra.setAttribute("aria-valuenow", pct.toFixed(1));
  barra.firstElementChild.style.width = pct + "%";
  el("otim-ritmo").textContent = !b ? "" : [`${num(Math.max(0.1, gasto / 1000))} s`, b.estado === "pronta" ? t("todas resolvidas", "all settled") : pct >= 0.1 ? t(`${num(pct)}% resolvidas`, `${num(pct)}% settled`) : "",
    testadas > 1e6 && gasto > 400 ? t(`${grandeza(testadas / gasto * 1000)} por segundo`, `${grandeza(testadas / gasto * 1000)} per second`) : ""].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------
// Tabela: só as linhas à vista existem na página
// ---------------------------------------------------------------------------
// Fora da tabela a pedido do Taka (27/12/2026); seguem em "Melhor em", nos filtros e no quadro de atributos.
const SEM_COLUNA = ["cp", "hpps", "ehpps", "dmg"];
const camposDaTabela = () => [...Object.keys(ATRIBUTOS), "score", ...camposDeHabilidade(est.heroi), ...Object.keys(PONTUACOES).filter(c => !SEM_COLUNA.includes(c))];
const passa = (stats, filtro) => Object.entries(filtro).every(([c, f]) => (f.min === null || stats[c] >= f.min) && (f.max === null || stats[c] <= f.max));

/** Refaz o que está à vista: tira o que não passa, põe na ordem e escolhe a primeira. */
function arrumarLista() {
  const { campo, desc } = est.ordem;
  est.visiveis = est.lista.filter(b => (!est.filtro || passa(b.stats, est.filtro)) && !b.itens.some(i => est.excluidas.has(String(i.id))))
    .sort((a, b) => desc ? b.stats[campo] - a.stats[campo] : a.stats[campo] - b.stats[campo]);
  est.faixas = {};
  for (const c of camposDaTabela()) {
    let menor = Infinity, maior = -Infinity;
    for (const { stats } of est.visiveis) { if (stats[c] < menor) menor = stats[c]; if (stats[c] > maior) maior = stats[c]; }
    est.faixas[c] = [menor, maior];
  }
  // a build em que a pessoa clicou fica à mostra mesmo quando chegam mil melhores
  if (est.escolhida?.fixa && est.escolhida.daLista && !est.lista.includes(est.escolhida.build)) est.escolhida.daLista = false;
  // enquanto a pessoa não escolhe, a build à mostra é a primeira da lista
  if (!est.escolhida?.fixa || (est.escolhida.daLista && !est.visiveis.includes(est.escolhida.build))) {
    est.escolhida = est.visiveis[0] ? { build: est.visiveis[0], daLista: true } : null;
  }
  mostrarEstado();
  mostrarDetalhes();
  desenharTabela();
  mostrarEscolhida();
}

const alturaDaLinha = () => estreita.matches ? 36 : 26;
function colunas() {
  const campos = camposDaTabela();
  return estreita.matches && campos.includes(est.ordem.campo) ? [est.ordem.campo, ...campos.filter(c => c !== est.ordem.campo)] : campos;
}
/** "◆2": quantas peças da build precisam de gema. */
function marcaDeGemas(itens) {
  const n = itens.filter(i => i.troca).length, dica = t(`${n} ${n === 1 ? "troca" : "trocas"} com gema`, `${n} gem ${n === 1 ? "swap" : "swaps"}`);
  return n ? `<i class="ot-gemas" title="${esc(dica)}">◆${n}</i>` : "";
}

function desenharTabela() {
  const area = el("otim-rolagem"), atual = est.montagem?.atual;
  const temAlgo = est.visiveis.length || atual;
  area.hidden = !temAlgo || !est.itens?.length;
  if (area.hidden) { porHtml(el("otim-linhas"), ""); return; }
  const cols = colunas(), { campo, desc } = est.ordem;
  // sem coluna para a ordem da busca, o "#" é quem mostra e devolve essa ordem
  const daBusca = est.busca?.m.ordenar || el("otim-ordenar").value, dica = esc(t("Ordenar por ", "Sort by ") + nomeAtributo(daBusca));
  const posicao = !SEM_COLUNA.includes(daBusca) ? `<th scope="col">#</th>`
    : `<th scope="col"${daBusca === campo ? ` class="ordem" aria-sort="${desc ? "descending" : "ascending"}"` : ""}><button type="button" data-campo="${daBusca}" title="${dica}" aria-label="${dica}">#</button></th>`;
  porHtml(el("otim-cabeca"), `<tr>${posicao}<th scope="col">${esc(t("Conj.", "Sets"))}</th>${cols.map(c => {
    const nome = esc(nomeAtributo(c)), dentro = ATRIBUTOS[c] && iconeAtributo(ATRIBUTOS[c][0]) || esc(HABILIDADES.includes(c) ? c.toUpperCase() : curtoAtributo(c));
    return `<th scope="col"${c === campo ? ` class="ordem" aria-sort="${desc ? "descending" : "ascending"}"` : ""}><button type="button" data-campo="${c}" title="${nome}" aria-label="${nome}">${dentro}</button></th>`;
  }).join("")}</tr>${atual ? `<tr class="ot-atual otim-linha-atual"><td>${esc(t("Atual", "Now"))}</td><td>${atual.stats.conjuntos.map(iconeSet).join("")}</td>${cols.map(c => `<td>${num(atual.stats[c])}</td>`).join("")}</tr>` : ""}`);
  desenharLinhas();
}

// Só as linhas à vista vão para a página, em blocos de oito: assim rolar quase
// sempre só move o que já está desenhado, e o celular lento acompanha o dedo.
const BLOCO = 8;
let pedidoDeQuadro = 0, primeiraLinha = 0;
const inicioDaJanela = () => Math.max(0, Math.floor((el("otim-rolagem").scrollTop / alturaDaLinha() - 4) / BLOCO) * BLOCO);
function aoRolar() {
  pedidoDeQuadro = 0;
  if (inicioDaJanela() !== primeiraLinha) desenharLinhas();
}
function desenharLinhas() {
  const area = el("otim-rolagem"), h = alturaDaLinha(), total = est.visiveis.length;
  // a altura vem do limite no CSS: antes da primeira linha a área ainda está baixa
  const altura = parseFloat(getComputedStyle(area).maxHeight) || 500;
  const de = primeiraLinha = inicioDaJanela(), ate = Math.min(total, de + Math.ceil(altura / h) + BLOCO + 10);
  const cols = colunas(), largura = cols.length + 2, daBusca = est.busca?.m.ordenar;
  const dica = s => SEM_COLUNA.includes(daBusca) ? ` title="${esc(nomeAtributo(daBusca))}: ${num(s[daBusca])}"` : "";
  const vao = (n, lugar) => n > 0 ? `<tr class="ot-vao" aria-hidden="true"><td colspan="${largura}" style="height:${n * h}px" data-vao="${lugar}"></td></tr>` : "";
  let html = vao(de, "antes");
  for (let i = de; i < ate; i++) {
    const { stats, itens } = est.visiveis[i], eu = est.escolhida?.build === est.visiveis[i];
    html += `<tr class="otim-linha-build${eu ? " escolhida" : ""}" data-i="${i}" aria-selected="${eu}"><td${dica(stats)}>${i + 1}</td><td>${stats.conjuntos.map(iconeSet).join("")}${marcaDeGemas(itens)}</td>`;
    for (const c of cols) html += `<td${corDaCelula(c, stats[c])}>${num(stats[c])}</td>`;
    html += "</tr>";
  }
  porHtml(el("otim-linhas"), html + vao(total - ate, "depois"));
}
/** Verde para o alto e vermelho para o baixo de cada coluna, sempre dentro da lista à vista. */
function corDaCelula(c, v) {
  const [menor, maior] = est.faixas[c] || [];
  if (!(maior > menor)) return "";
  const x = (v - menor) / (maior - menor) * 2 - 1;
  return ` style="background:${x > 0 ? `rgba(70,170,115,${(x * 0.42).toFixed(2)})` : `rgba(205,90,75,${(-x * 0.36).toFixed(2)})`}"`;
}

function escolherLinha(i) {
  const build = est.visiveis[i];
  if (!build) return;
  est.escolhida = { build, daLista: true, fixa: true };
  const area = el("otim-rolagem"), h = alturaDaLinha(), topo = el("otim-cabeca").offsetHeight;
  if (i * h < area.scrollTop) area.scrollTop = i * h;
  else if ((i + 1) * h > area.scrollTop + area.clientHeight - topo) area.scrollTop = (i + 1) * h - area.clientHeight + topo;
  desenharLinhas();
  mostrarEscolhida();
}

function ligarTabela() {
  const area = el("otim-rolagem");
  area.addEventListener("scroll", () => { pedidoDeQuadro ||= requestAnimationFrame(aoRolar); }, { passive: true });
  area.addEventListener("click", e => {
    const campo = e.target.closest("button[data-campo]")?.dataset.campo;
    if (campo) {
      est.ordem = { campo, desc: est.ordem.campo === campo ? !est.ordem.desc : true };
      area.scrollTop = 0;
      if (estreita.matches) area.scrollLeft = 0;   // no celular a coluna escolhida vai para a frente
      arrumarLista();
      area.querySelector(`button[data-campo="${campo}"]`)?.focus({ preventScroll: true });
      return;
    }
    const linha = e.target.closest("tr[data-i]");
    if (linha) escolherLinha(Number(linha.dataset.i));
  });
  area.addEventListener("keydown", e => {
    if (e.target !== area || !est.visiveis.length) return;
    const agora = est.visiveis.indexOf(est.escolhida?.build), pagina = Math.floor(area.clientHeight / alturaDaLinha()) - 2;
    const alvo = { ArrowDown: agora + 1, ArrowUp: agora - 1, PageDown: agora + pagina, PageUp: agora - pagina, Home: 0, End: est.visiveis.length - 1 }[e.key];
    if (alvo === undefined) return;
    e.preventDefault();
    escolherLinha(Math.max(0, Math.min(est.visiveis.length - 1, alvo)));
  });
  estreita.addEventListener("change", () => { ajustarDobras(); desenharTabela(); });
  window.addEventListener("resize", () => { if (!area.hidden && !pedidoDeQuadro) pedidoDeQuadro = requestAnimationFrame(() => { pedidoDeQuadro = 0; desenharLinhas(); }); });
}

// ---------------------------------------------------------------------------
// Build escolhida: atributos, peças e ações
// ---------------------------------------------------------------------------
function mostrarAtributos() {
  const base = baseDoHeroi(), caixa = el("otim-atributos"), rotulo = el("otim-atributos-rotulo");
  const equipadas = Object.values(est.montagem?.equipadas || {});
  const reforjar = el("otim-check-reforjar").checked;
  let antes = est.referencia?.stats || est.montagem?.atual?.stats;
  if (!antes && base) antes = statsNoHeroi(equipadas, reforjar);
  const nova = est.escolhida?.build.stats;
  rotulo.textContent = `${est.referencia ? t("comparada", "compared") : equipadas.length ? t("atual", "current") : t("sem peças", "no gear")} ➤ ${t("nova", "new")}`;
  const campos = [...Object.keys(ATRIBUTOS), "cp"], objetivo = est.busca?.m.ordenar || el("otim-ordenar").value;
  if (!ATRIBUTOS[objetivo] && objetivo !== "cp") campos.push(objetivo);
  const conjuntos = s => s?.conjuntos.length ? s.conjuntos.map(iconeSet).join("") : `<span class="ot-nada">${esc(t("nenhum", "none"))}</span>`;
  porHtml(caixa, campos.map(c => {
    const pct = EM_PCT.has(c) ? "%" : "", d = antes && nova ? nova[c] - antes[c] : 0, nome = esc(nomeAtributo(c));
    const era = antes ? num(antes[c]) + pct : "–", fica = nova ? num(nova[c]) + pct : "–";
    const diferenca = `<i class="${d > 0 ? "mais" : d < 0 ? "menos" : ""}">${d ? (d > 0 ? "+" : "−") + num(Math.abs(d)) : ""}</i>`;
    // pontuação tem números de seis dígitos: mostra a nova (ou a de agora, sem build) e a diferença
    if (!ATRIBUTOS[c]) return `<div class="ot-atributo ot-nota" title="${nome}: ${era} ➤ ${fica}"><small>${esc(curtoAtributo(c))}</small>${nova ? `<b>${fica}</b>` : `<span>${era}</span>`}${diferenca}</div>`;
    return `<div class="ot-atributo" title="${nome}">${iconeAtributo(ATRIBUTOS[c][0]) || `<span>${esc(curtoAtributo(c))}</span>`}<span>${era}</span><em aria-hidden="true">➤</em><b>${fica}</b>${diferenca}</div>`;
  }).join("") + (base ? `<div class="ot-atributo-sets"><span>${conjuntos(antes)}</span><em aria-hidden="true">➤</em><span>${nova ? conjuntos(nova) : "–"}</span></div>` : ""));
}

function mostrarEscolhida() {
  const build = est.escolhida?.build;
  mostrarAtributos();
  for (const id of ["otim-btn-salvar", "otim-btn-comparar", "otim-btn-excluir"]) el(id).disabled = !build;
  el("otim-btn-equipar").disabled = !build;
  el("otim-btn-comparar").setAttribute("aria-pressed", String(!!est.referencia));
  porTexto(el("otim-equipar-texto"), podeDesfazer() ? t("Desfazer", "Undo") : t("Equipar", "Equip"));
  const pecas = build?.itens || Object.values(est.montagem?.equipadas || {}).sort((a, b) => M.SLOTS.indexOf(a.slot) - M.SLOTS.indexOf(b.slot));
  porHtml(el("otim-pecas"), pecas.map(p => cartaoDaPeca(p, build ? build.reforjar : el("otim-check-reforjar").checked, !!build)).join(""));
}

function cartaoDaPeca(p, reforjar, comAcoes) {
  const v = M.valoresDaPeca(p, reforjar), n = M.aumentos(p), pct = tipo => TIPOS[tipo]?.[2] ? "%" : "";
  // a peça com troca é uma cópia: quem está com ela hoje se vê na do inventário
  const { equipadoPor } = p.troca && est.itens?.find(i => String(i.id) === String(p.id)) || p;
  const dono = equipadoPor && heroisPorNomeOtim(equipadoPor), donoNome = equipadoPor && ferNomeHeroi(equipadoPor);
  const minha = equipadoPor && equipadoPor === est.heroi?.nome;
  const nivel = `${v.reforjada ? 90 : p.level || "?"}${p.enhance === null || p.enhance === undefined ? "" : ` +${p.enhance}`}`;
  const comValor = s => `${nomeDoTipo(s.type)} ${num(Number(s.value) || 0)}${pct(s.type)}`;
  // o que sai na troca aparece com o valor que teria nesta mesma peça, reforjada ou não
  const sai = p.troca && M.valoresDaPeca({ ...p, substats: p.substats.map((s, i) => i === p.troca.i ? p.troca.de : s) }, reforjar).substats[p.troca.i];
  return `<article class="ot-peca ot-${esc(String(p.grade || "epic").toLowerCase())}" data-id="${esc(p.id)}">
    <div class="ot-peca-topo"><span class="ot-peca-icone">${est.icones.slots?.[p.slot] ? `<img src="${esc(est.icones.slots[p.slot])}" alt="${esc(nomeDoSlot(p.slot))}" width="30" height="30">` : esc(nomeDoSlot(p.slot))}<em${v.reforjada ? ` class="reforjada" title="${esc(t("Valores de depois da reforja", "Values after reforging"))}"` : ""}>${esc(nivel)}</em></span>
    <span class="ot-peca-principal"><b>${num(Number(v.principal.value) || 0)}${pct(v.principal.type)}</b><small>${esc(nomeDoTipo(v.principal.type))}</small></span><span class="ot-peca-lado">${iconeSet(p.set)}<b title="${esc(t("Pontos da peça", "Gear score"))}">${Math.round(M.pontosDaPeca(p, reforjar))} pts</b></span></div>
    ${v.substats.map((s, i) => `${p.troca?.i === i ? `<div class="ot-troca"><b>◆ <span>${esc(t("Trocar com gema", "Swap with a gem"))}</span></b><s>${esc(comValor(sai))}</s></div>` : ""}<div class="ot-sub${p.troca?.i === i ? " entra" : ""}">${iconeAtributo(s.type)}<span>${esc(nomeDoTipo(s.type))}</span><b>${num(Number(s.value) || 0)}${pct(s.type)}</b><i${s.gema ? ` class="gema" title="${esc(t("Trocado com gema", "Changed with a gem"))}"` : ""} aria-hidden="true">${s.gema ? "↻" : ""}${"●".repeat(Math.max(0, Math.min(6, n[i] || 0) - 1))}</i></div>`).join("")}
    <div class="ot-peca-dono">${dono?.icone ? `<img src="${esc(dono.icone)}" alt="" width="20" height="20" loading="lazy">` : ""}<span>${esc(minha ? t("já está com ele", "already worn") : donoNome || t("livre", "free"))}</span>${comAcoes ? `<button type="button" data-excluir="${esc(p.id)}" title="${esc(t("Não usar esta peça neste personagem", "Don't use this piece on this hero"))}">${esc(t("não usar", "exclude"))}</button>` : ""}</div>
  </article>`;
}

/** As peças que a pessoa tirou, cada uma com o botão que a traz de volta. */
function desenharExcluidas() {
  const reforjar = el("otim-check-reforjar").checked;
  el("otim-excluidas-lista").innerHTML = [...est.excluidas].map(id => {
    const p = est.itens?.find(i => String(i.id) === id);
    return `<div class="ot-fora">${p ? cartaoDaPeca(p, reforjar, false) : `<p class="ot-dica">${esc(t("Esta peça não está mais no seu inventário.", "This piece is no longer in your inventory."))}</p>`}
      <button type="button" data-voltar="${esc(id)}">${esc(t("Voltar a usar", "Use again"))}</button></div>`;
  }).join("");
}
/** Volta a usar uma peça, ou todas quando não vem o id. */
function voltarPeca(id) {
  if (id === undefined) est.excluidas.clear(); else est.excluidas.delete(id);
  if (est.lista.length) arrumarLista();
  mudouAlgo();
  const janela = el("otim-dialogo-excluidas"), resta = est.excluidas.size;
  if (!resta) janela.close();
  else if (janela.open) {
    desenharExcluidas();
    janela.querySelector("[data-voltar]").focus({ preventScroll: true });
  }
}

function excluirPeca(id) {
  est.excluidas.add(String(id));
  depoisDeCarregar();
  salvarEscolhas();
  if (est.escolhida && !est.escolhida.daLista) est.escolhida = null;
  arrumarLista();
  atualizarPrevia();
  mostrarToast(t("Peça fora da busca. A lista já não mostra builds com ela; busque de novo para achar outras.", "Piece excluded. The list no longer shows builds with it; search again to find others."), 4500);
}

/** Só dá para desfazer com a build equipada à mostra; com outra, o botão equipa essa outra. */
function podeDesfazer() { return !!est.desfazer && est.desfazer.build === est.escolhida?.build; }

/** Marca as peças como deste personagem no inventário deste navegador; o jogo não muda. */
function equipar() {
  const valia = est.busca?.assinatura === assinatura();
  if (podeDesfazer()) {
    desfazerTrocas(est.desfazer.antes);
    est.desfazer = null;
    mostrarToast(t("Desfeito: as peças voltaram para quem estava com elas.", "Undone: the gear went back to whoever had it."), 4000);
  } else {
    const build = est.escolhida.build, vivas = new Set((est.itens || []).map(i => String(i.id))), ids = build.itens.map(i => String(i.id)), antes = [];
    if (ids.some(id => !vivas.has(id))) { mostrarToast(t("Esta build tem peças que não estão mais no seu inventário.", "This build has gear that is no longer in your inventory."), 5000); return; }
    vestir(est.itens, est.herois, est.heroi.nome, copiaAtual(), ids, antes);
    est.desfazer = { build, antes };
    varios.desfazer = null;
    mostrarToast(t("Peças marcadas como deste personagem aqui no site. No jogo você ainda precisa trocar.", "Gear marked as worn by this hero here on the site. You still need to change it in the game.")
      + avisoDeGemas(build.itens), 6500);
  }
  depoisDeVestir(valia);
}
/** Marcar a peça não aplica a gema: a conta da tela volta ao substat que ela tem hoje. */
function avisoDeGemas(itens) {
  const n = itens.filter(i => i.troca).length;
  return !n ? "" : " " + t(`Falta aplicar ${n === 1 ? "a gema" : `as ${n} gemas`} no jogo: até lá, a build atual aparece sem ${n === 1 ? "a troca" : "as trocas"}.`,
    `You still need to use the ${n === 1 ? "gem" : `${n} gems`} in the game: until then, the current build shows without the ${n === 1 ? "swap" : "swaps"}.`);
}

/**
 * Põe as peças `ids` no personagem: quem as usava fica sem elas, e as que ele tira
 * ficam livres. `antes`, se vier, anota como estava cada coisa mudada.
 */
function vestir(itens, herois, nome, copia, ids, antes) {
  const entram = new Set(ids), copias = herois?.[nome]?.copias || [];
  const mudar = (obj, campos) => { antes?.push([obj, Object.fromEntries(Object.keys(campos).map(k => [k, obj[k]]))]); Object.assign(obj, campos); };
  for (const p of Object.values(M.vestidas({ itens, heroi: nome, atuais: atuaisDe(copia, copias) }).equipadas)) if (!entram.has(String(p.id))) mudar(p, { equipadoPor: null, equippedById: "" });
  for (const p of itens) if (entram.has(String(p.id))) mudar(p, { equipadoPor: nome, equippedById: copia?.id || "" });
  for (const h of Object.values(herois || {})) for (const c of h.copias || []) {
    if (c === copia) mudar(c, { equipados: ids });
    else if (c.equipados?.some(id => entram.has(String(id)))) mudar(c, { equipados: c.equipados.filter(id => !entram.has(String(id))) });
  }
}
function desfazerTrocas(antes) { for (const [obj, campos] of antes.reverse()) Object.assign(obj, campos); }

/** As peças mudaram de dono: grava e refaz o que mostra quem veste o quê. */
function depoisDeVestir(valia) {
  gravarInventario();
  mostrarInventario();
  montarCopias();
  montarProtegidos([...el("otim-proteger-herois").selectedOptions].map(o => o.value));
  depoisDeCarregar();
  if (valia) est.busca.assinatura = assinatura();   // a lista continua valendo: só mudou quem veste o quê
  atualizarPrevia();
}

// As builds dos jogadores usam a chave interna do jogo nos quatro conjuntos mais novos.
const CONJUNTO_DO_JOGO = { set_opener: "set_warfare", set_chase: "set_pursuit", set_weak: "set_weakening", set_might: "set_fervor" };

/**
 * Metas e conjuntos a partir da média das builds dos jogadores, com folga para caber
 * no inventário. `ordenar` é o objetivo que combina com elas.
 */
function metasDaMedia(linhas, base) {
  const media = c => linhas.reduce((a, l) => a + (l[c] || 0), 0) / linhas.length, campos = {};
  // Só vira meta o atributo em que os jogadores investem: a arma, o elmo e a
  // armadura já dão um tanto fixo que não diz nada sobre a build.
  const investe = {
    atk: m => (m - 525) / base.atk >= 1.7, hp: m => (m - 2835) / base.hp >= 1.7, def: m => (m - 310) / base.def >= 1.7, spd: m => m >= base.spd + 50,
    chc: m => m >= 70, chd: m => m >= 230, eff: m => m >= base.eff + 45, efr: m => m >= base.efr + 80,
  };
  for (const c of Object.keys(investe)) {
    const m = c === "chc" ? Math.min(100, media(c)) : media(c), passo = c === "hp" ? 500 : c === "atk" || c === "def" ? 50 : 5;
    if (investe[c](m)) campos[`filtro-${c}-min`] = String(Math.floor(m * (c === "spd" ? 0.95 : 0.9) / passo) * passo);
  }
  const combos = new Map();
  for (const l of linhas) {
    const sets = (l.sets || []).map(s => ({ ...s, key: CONJUNTO_DO_JOGO[s.key] || s.key })).filter(s => est.conjuntos.has(s.key)).flatMap(s => Array(Math.floor(s.pieces / est.conjuntos.get(s.key).pecas)).fill(s.key)).sort((a, b) => est.conjuntos.get(b).pecas - est.conjuntos.get(a).pecas || a.localeCompare(b));
    if (sets.length) combos.set(sets.join(), (combos.get(sets.join()) || 0) + 1);
  }
  const usado = [...combos].sort((a, b) => b[1] - a[1])[0]?.[0].split(",") || [];
  [1, 2, 3].forEach(n => { campos["otim-conjunto-" + n] = usado[n - 1] || ""; });
  return { campos, ordenar: campos["filtro-chc-min"] || campos["filtro-chd-min"] ? "dmg" : "ehpps" };
}

/** Põe na tela as metas e os conjuntos da média de `linhas`. */
function porMetasDaMedia({ campos }, quantas) {
  for (const e of camposDeFiltro()) e.value = campos[e.id] ?? "";
  for (const n of [1, 2, 3]) el("otim-conjunto-" + n).value = campos["otim-conjunto-" + n];
  est.daMedia = quantas;
  mostrarMedia();
}
const semMetas = () => !camposDeFiltro().some(e => e.value) && ![1, 2, 3].some(n => el("otim-conjunto-" + n).value);

/**
 * Personagem (ou cópia) que abre pela primeira vez já vem com as metas da média: sem
 * nenhuma, a busca monta só dano, com a Velocidade no chão. Quem tira as metas fica sem.
 */
async function metasDePrimeira() {
  const h = est.heroi, base = baseDoHeroi(), eu = est.media = h && base && est.intocado ? { buscar: false } : null;
  mostrarMedia();
  mostrarBotoes();
  if (!eu) return;
  // a busca espera por isto, então há um limite: passou dele, segue sem metas
  const linhas = await Promise.race([carregarBuildsSeNecessario(h.nome), new Promise(r => setTimeout(r, 6000, null))]);
  if (est.media !== eu) return;   // já está em outro personagem
  est.media = null;
  const vazio = est.daMedia === undefined && semMetas();   // enquanto isso a pessoa pode ter escolhido as dela
  if (linhas?.length && vazio) {
    const metas = metasDaMedia(linhas, base);
    porMetasDaMedia(metas, linhas.length);
    if (el("otim-ordenar").value === PADRAO["otim-ordenar"]) el("otim-ordenar").value = metas.ordenar;
    depoisDeCarregar();
    salvarEscolhas();
    atualizarPrevia();
  } else mostrarMedia(vazio && (linhas ? "nenhuma" : "falhou"));
  mostrarBotoes();
  if (eu.buscar) buscar();
}

/** A linha que diz de onde vieram as metas, com o botão que as tira. */
function mostrarMedia(problema) {
  const linha = el("otim-media"), n = est.daMedia;
  linha.hidden = !est.media && !n && !problema;
  porTexto(el("otim-media-texto"), est.media ? t("Buscando a média dos jogadores…", "Getting the players' average…")
    : n ? t(`Metas e conjuntos da média de ${num(n)} builds dos jogadores, com folga.`, `Goals and sets from the average of ${num(n)} player builds, with some slack.`)
    : problema === "nenhuma" ? t("Ainda não há média deste personagem. Escolha as metas que quiser.", "There is no average for this hero yet. Choose the goals you want.")
    : problema ? t("A média dos jogadores não veio agora. Clique em Médias para tentar de novo.", "The players' average did not load. Click Averages to try again.") : "");
  el("otim-media-tirar").hidden = !n;
}
/** A pessoa mexeu nas metas da média: elas passam a ser dela, e a média não volta sozinha. */
function metasDaPessoa() {
  if (est.daMedia) est.daMedia = 0;
  mostrarMedia();
}

/** Baixa os mínimos e sobe os máximos em 10% e busca de novo. Se uma meta sozinha já não cabe nas peças, só ela muda. */
function afrouxar() {
  const alcance = new Map((est.montagem?.impossivel || []).map(i => [`filtro-${i.campo}-${i.maximo ? "min" : "max"}`, i.alcanca]));
  for (const e of camposDeFiltro()) {
    if (!e.value || alcance.size && !alcance.has(e.id)) continue;
    const v = alcance.get(e.id) ?? Number(e.value);
    e.value = e.id.endsWith("-min") ? Math.floor(v * 0.9) : Math.ceil(v * 1.1);
  }
  mudouAlgo();
  buscar();
}

async function preencherMedias() {
  if (!est.heroi) { el("otim-heroi-busca").focus(); return; }
  const h = est.heroi, chave = est.chave, base = baseDoHeroi(), botao = el("otim-btn-medias");
  botao.disabled = true;
  const linhas = await carregarBuildsSeNecessario(h.nome);
  botao.disabled = false;
  if (est.chave !== chave || !base) return;   // trocou de personagem ou de cópia enquanto carregava
  if (!linhas) { mostrarToast(t("Não deu para carregar as builds médias agora. Tente de novo.", "Could not load the average builds now. Try again."), 4500); return; }
  if (!linhas.length) { mostrarToast(t("Ainda não há builds médias deste personagem.", "There are no average builds for this hero yet."), 4500); return; }
  porMetasDaMedia(metasDaMedia(linhas, base), linhas.length);
  mudouAlgo();
  mostrarToast(t(`Metas e conjuntos preenchidos com a média de ${num(linhas.length)} builds, com uma folga de 10%. Ajuste como quiser.`, `Goals and sets filled from the average of ${num(linhas.length)} builds, with 10% slack. Adjust as you like.`), 5500);
}

// ---------------------------------------------------------------------------
// Builds salvas (neste navegador)
// ---------------------------------------------------------------------------
function lerSalvas() {
  try { const l = JSON.parse(localStorage.getItem(CHAVE_SALVAS) || "[]"); return Array.isArray(l) ? l : []; } catch { return []; }
}
function gravarSalvas(lista) {
  try { localStorage.setItem(CHAVE_SALVAS, JSON.stringify(lista)); } catch {
    mostrarToast(t("O navegador está sem espaço para guardar mais builds.", "The browser has no room left for more builds."), 5000);
    return false;
  }
  mostrarSalvasQtd();
  return true;
}
function mostrarSalvasQtd() { el("otim-salvas-qtd").textContent = lerSalvas().length || ""; }

const pecasDaSalva = itens => itens.map(i => `${i.id}${i.troca ? `>${i.troca.i}:${i.troca.para.type}:${i.troca.para.value}` : ""}`).join();
/** Guarda builds [{ heroi, copia, build }] que ainda não estão salvas e diz quantas entraram (-1 se não coube). */
function guardarSalvas(novas) {
  const lista = lerSalvas();
  const entram = novas.filter(({ heroi, copia, build }) => !lista.some(s => s.heroi === heroi && (s.copia ?? copia) === copia && pecasDaSalva(s.itens) === pecasDaSalva(build.itens)));
  // guarda as peças inteiras: a build continua legível mesmo com outro inventário
  const prontas = entram.map(({ heroi, copia, build }) => ({ heroi, copia, quando: Date.now(), itens: build.itens, stats: build.stats, reforjar: build.reforjar }));
  return !entram.length ? 0 : gravarSalvas([...prontas, ...lista]) ? entram.length : -1;
}
function salvarBuild() {
  const n = guardarSalvas([{ heroi: est.heroi.nome, copia: copiaAtual()?.id || "", build: est.escolhida.build }]);
  if (n === 0) mostrarToast(t("Essa build já está salva.", "That build is already saved."));
  if (n > 0) mostrarToast(t("Build salva neste navegador.", "Build saved in this browser."));
}
function desenharSalvas() {
  const lista = lerSalvas(), meu = est.heroi?.nome;
  const linhas = lista.map((s, i) => ({ s, i })).sort((a, b) => (b.s.heroi === meu) - (a.s.heroi === meu) || a.i - b.i);
  el("otim-salvas-lista").innerHTML = linhas.map(({ s, i }) => {
    const h = heroisPorNomeOtim(s.heroi);
    return `<div class="ot-salva"><img src="${esc(h?.icone || HEROI_FALLBACK_SVG)}" data-reserva="${HEROI_FALLBACK_SVG}" alt="" width="42" height="42"><div><strong>${esc(ferNomeHeroi(s.heroi))}</strong> <span>${(s.stats?.conjuntos || []).map(iconeSet).join("")}${marcaDeGemas(s.itens)}</span><small>${Object.keys(ATRIBUTOS).map(c => `${iconeAtributo(ATRIBUTOS[c][0])}${num(s.stats?.[c] || 0)}`).join(" ")}</small><small>${esc(new Date(s.quando).toLocaleDateString(ehIngles() ? "en-US" : "pt-BR"))}</small></div><button type="button" data-ver="${i}">${esc(t("Ver", "View"))}</button><button type="button" data-apagar="${i}">${esc(t("Apagar", "Delete"))}</button></div>`;
  }).join("") || `<p class="ot-dica">${esc(t("Nenhuma ainda. Escolha uma build da lista e clique em Salvar.", "None yet. Pick a build from the list and click Save."))}</p>`;
}
/** A peça guardada, com os dados de hoje. A troca só volta se o substat que ia sair ainda está lá. */
function comoEstaHoje(guardada, viva) {
  const { troca } = guardada, sub = troca && viva?.substats?.[troca.i];
  if (!viva || !sub) return viva || guardada;
  // reforjada no jogo depois de salva: o que ia sair e o que ia entrar também subiram
  const subiu = viva.level === 90 && guardada.level !== 90;
  const hoje = s => !subiu ? s : M.valoresDaPeca({ ...guardada, substats: guardada.substats.map((x, i) => i === troca.i ? s : x) }, true).substats[troca.i];
  return sub.type === troca.de.type && sub.value === hoje(troca.de).value ? M.comTroca(viva, { i: troca.i, para: hoje(troca.para) }) : viva;
}
function verSalva(s) {
  const h = heroisPorNomeOtim(s.heroi);
  if (!h) return;
  escolherHeroi(h);
  irParaCopia(s.copia);   // os bônus são de cada cópia: abre na mesma em que a build foi salva
  const vivas = new Map((est.itens || []).map(i => [String(i.id), i])), itens = s.itens.map(i => comoEstaHoje(i, vivas.get(String(i.id))));
  est.escolhida = { build: { itens, stats: statsNoHeroi(itens, s.reforjar), reforjar: s.reforjar }, fixa: true };
  desenharTabela();
  mostrarEscolhida();
  el("otim-dialogo-salvas").close();
  el("otim-dialogo-varios").close();
}

// ---------------------------------------------------------------------------
// Vários personagens de uma vez: um por um, na ordem da fila, sem repetir peça
// ---------------------------------------------------------------------------
const CHAVE_FILA = "e7-otim-fila";
// cada um da fila: { heroi, copia, estado: "" | "rodando" | "pronta" | "falhou", texto, build, antes, metas, media, escolhas }
// `texto` é uma função, para sair no idioma da hora; `metas` é a promessa das metas que ainda
// vêm; `media`, as cópias que já passaram por ela; `escolhas` é o que valia quando a build foi montada.
const varios = { fila: null, rodando: false, vez: 0, relogio: 0, desfazer: null };

async function abrirVarios() {
  if (!varios.fila) {
    // sem a lista de personagens a fila guardada pareceria vazia, e seria apagada na próxima mudança
    if (!(await obterListaHerois()).length) { mostrarToast(t("Não deu para carregar os personagens. Tente de novo.", "Couldn't load the heroes. Try again."), 4500); return; }
    // dois cliques seguidos, ou saiu da aba enquanto esperava: a janela abriria escondida e travaria o site
    if (varios.fila || el("painel-otimizador").classList.contains("oculto")) return;
    let salvo = null;
    try { salvo = JSON.parse(localStorage.getItem(CHAVE_FILA) || "null"); } catch { /* bloqueado: começa vazia */ }
    varios.fila = (Array.isArray(salvo?.fila) ? salvo.fila : []).filter(f => heroisPorNomeOtim(f.heroi)).map(f => ({ heroi: f.heroi, copia: f.copia || "", media: Array.isArray(f.media) ? f.media : [], estado: "" }));
    if (salvo?.tempo) el("otim-varios-tempo").value = salvo.tempo;
    if (el("otim-varios-tempo").selectedIndex < 0) el("otim-varios-tempo").value = "15";
  }
  const nomes = est.herois ? Object.keys(est.herois) : (window.herois || []).map(h => h.nome);
  el("otim-varios-nomes").replaceChildren(...[...new Set(nomes.map(ferNomeHeroi))].sort((a, b) => a.localeCompare(b)).map(n => opcao(n, n)));
  const naFila = est.heroi && varios.fila.some(f => f.heroi === est.heroi.nome);
  el("otim-varios-nome").value = est.heroi && !naFila ? ferNomeHeroi(est.heroi.nome) : "";
  salvarEscolhas();   // a fila lê o que está guardado de cada um
  arrumarFila();
  desenharVarios();
  el("otim-dialogo-varios").showModal();
}
function guardarFila() {
  // metas que não couberam no navegador somem no F5: aí a média tem de vir de novo
  const vistas = f => f.media.filter(id => !naMemoria.has(chaveDasEscolhas(f.heroi, { id })));
  try { localStorage.setItem(CHAVE_FILA, JSON.stringify({ fila: varios.fila.map(f => ({ heroi: f.heroi, copia: f.copia, media: vistas(f) })), tempo: el("otim-varios-tempo").value })); } catch { /* só nesta visita */ }
}
const copiasDe = nome => est.herois?.[nome]?.copias || [];
const copiaDaFila = f => copiasDe(f.heroi).find(c => c.id === f.copia) || copiasDe(f.heroi)[0] || null;
const pedidoDaFila = (f, copia = copiaDaFila(f)) => pedidoDe({ heroi: heroisPorNomeOtim(f.heroi), copia, ...escolhasDe(f.heroi, copia) }, [], null);
/**
 * O pedido de um da fila em texto, sem as peças: elas mudam de dono sem que as escolhas
 * mudem. As listas vão em ordem, porque abrir o personagem as guarda de novo na ordem da tela.
 */
function escolhasNaFila(f) {
  const pedido = pedidoDaFila(f);
  return JSON.stringify({ ...pedido, base: 0, conjuntos: 0, atuais: 0, filtros: Object.entries(pedido.filtros), habilidades: pedido.habilidades.join() },
    (_, v) => Array.isArray(v) ? [...v].sort() : v);
}
/** Depois de trocar as peças as cópias podem ser outras: cada um da fila fica com uma que existe, sem repetir. */
function arrumarFila() {
  if (!est.itens?.length) return;   // tirou as peças: as cópias voltam quando importar de novo
  const tomadas = new Set();
  varios.fila = varios.fila.filter(f => {
    const ids = copiasDe(f.heroi).map(c => c.id), livre = id => !tomadas.has(`${f.heroi}:${id}`);
    const copia = !ids.length ? "" : ids.includes(f.copia) && livre(f.copia) ? f.copia : ids.find(livre);
    if (copia === undefined || !livre(copia)) return false;
    f.copia = copia;
    return tomadas.add(`${f.heroi}:${copia}`);
  });
}
/** Mexeu na fila: quem escolhe antes mudou, então nenhum resultado vale mais. */
function mudouFila() {
  for (const f of varios.fila) Object.assign(f, { estado: "", texto: null, build: null });
  varios.desfazer = null;
  guardarFila();
  desenharVarios();
}
function porNaFila() {
  const campo = el("otim-varios-nome"), h = heroiDoTexto(campo.value);
  if (!h) { mostrarToast(t("Não achei esse personagem.", "Couldn't find that hero."), 3500); return; }
  const usadas = varios.fila.filter(f => f.heroi === h.nome).map(f => f.copia), copias = copiasDe(h.nome).map(c => c.id);
  const copia = copias.length ? copias.find(c => !usadas.includes(c)) : usadas.length ? undefined : "";
  if (copia === undefined) { mostrarToast(t(`${ferNomeHeroi(h.nome)} já está na fila.`, `${ferNomeHeroi(h.nome)} is already in the queue.`), 3500); return; }
  const f = { heroi: h.nome, copia, media: [], estado: "" };
  varios.fila.push(f);
  f.metas = verMetas(f);
  campo.value = "";
  campo.focus();
  mudouFila();
}
/**
 * Quem entra na fila sem nada escolhido ganha as metas da média dos jogadores: sem elas, até
 * curandeiro seria montado para dano. Devolve false se precisava da média e ela não veio.
 */
async function metasParaQuemNaoTem(h, copia) {
  const semNada = () => { const { campos, media } = escolhasDe(h.nome, copia); return media !== 0 && !Object.keys(filtrosDe(campos, h)).length && ![1, 2, 3].some(n => campos["otim-conjunto-" + n]) && (campos["otim-ordenar"] || "dmg") === "dmg"; };
  const base = est.bases?.[h.codigo];
  if (!base || !semNada()) return true;
  const linhas = await carregarBuildsSeNecessario(h.nome), chave = chaveDasEscolhas(h.nome, copia);
  if (est.chave === chave) salvarEscolhas();   // aberto atrás da janela: pode ter mudado enquanto a média vinha
  if (!linhas?.length || !semNada()) return !!linhas;
  const e = escolhasDe(h.nome, copia), { campos, ordenar } = metasDaMedia(linhas, base);
  guardarEscolhas(chave, { campos: { ...PADRAO, ...e.campos, ...campos, "otim-ordenar": ordenar }, bonus: e.bonus, editados: e.editados, excluidos: e.excluidas, media: linhas.length });
  if (copia) est.mexidosSemPecas.delete(h.nome);   // senão o que ficou guardado sem cópia esconderia a média
  if (est.chave === chave) { carregarEscolhas(); atualizarPrevia(); }
  if (!varios.rodando) desenharVarios();
  return true;
}

/** O mesmo para um da fila, uma vez só em cada cópia: quem apagou as metas depois quis ficar sem. */
async function verMetas(f) {
  const { copia } = f;
  if (f.media.includes(copia)) return true;
  const veio = await metasParaQuemNaoTem(heroisPorNomeOtim(f.heroi), copiaDaFila(f));
  if (veio) { f.media.push(copia); guardarFila(); }
  return veio;
}

/** "Melhor em Dano · Veloc. 250+": o que está guardado para o personagem. */
function resumoDasEscolhas(campos, heroi) {
  const curto = c => HABILIDADES.includes(c) ? c.toUpperCase() : curtoAtributo(c), ordenar = campos["otim-ordenar"] || PADRAO["otim-ordenar"];
  const metas = Object.entries(filtrosDe(campos, heroi)).map(([c, f]) => `${curto(c)} ${f.max === null ? `${num(f.min)}+` : f.min === null ? t(`até ${num(f.max)}`, `up to ${num(f.max)}`) : `${num(f.min)}–${num(f.max)}`}`);
  const conjuntos = [1, 2, 3].map(n => campos["otim-conjunto-" + n]).filter(c => est.conjuntos.has(c));
  return esc([t(`Melhor em ${curto(ordenar)}`, `Best at ${curto(ordenar)}`), ...metas].join(" · ") + (metas.length || conjuntos.length ? "" : " · " + t("sem metas", "no goals"))) + conjuntos.map(iconeSet).join("");
}

function desenharVarios() {
  for (const f of varios.fila) if ((f.build || f.estado === "falhou") && f.escolhas !== escolhasNaFila(f)) {
    Object.assign(f, { estado: "", build: null, texto: () => t("As escolhas mudaram: monte de novo.", "The choices changed: build again.") });
  }
  const { fila, rodando } = varios, prontas = fila.filter(f => f.build), parado = rodando ? " disabled" : "";
  porHtml(el("otim-varios-fila"), fila.map((f, i) => {
    const h = heroisPorNomeOtim(f.heroi), copias = copiasDe(f.heroi), copia = copias.find(c => c.id === f.copia) || copias[0];
    const nome = esc(ferNomeHeroi(f.heroi)), botao = (acao, sinal, rotulo, fora) => `<button type="button" data-${acao}="${i}" title="${esc(rotulo)}" aria-label="${esc(rotulo)}: ${nome}"${fora ? " disabled" : parado}>${sinal}</button>`;
    const s = f.build?.stats, valor = c => {
      const d = f.antes ? s[c] - f.antes[c] : 0;
      return `<span title="${esc(nomeAtributo(c))}">${iconeAtributo(ATRIBUTOS[c][0]) || esc(curtoAtributo(c))}${num(s[c])}${d ? `<i class="${d > 0 ? "mais" : "menos"}">${d > 0 ? "+" : "−"}${num(Math.abs(d))}</i>` : ""}</span>`;
    };
    return `<li class="ot-fila ${f.estado}"><b>${i + 1}</b><img src="${esc(h?.icone || HEROI_FALLBACK_SVG)}" data-reserva="${HEROI_FALLBACK_SVG}" alt="" width="42" height="42">
      <div class="ot-fila-quem"><strong>${nome}</strong>${copias.length > 1 ? `<select data-copia="${i}" aria-label="${esc(t("Cópia", "Copy"))}: ${nome}"${parado}>${copias.map((c, n) => `<option value="${esc(c.id)}"${c === copia ? " selected" : ""}>${esc(t("Cópia", "Copy"))} ${n + 1}</option>`).join("")}</select>` : ""}<small>${resumoDasEscolhas(escolhasDe(f.heroi, copia).campos, h)}</small></div>
      <div class="ot-fila-botoes">${botao("metas", esc(t("Metas", "Goals")), t("Abrir as escolhas deste personagem", "Open this hero's choices"))}${botao("sobe", "↑", t("Escolhe antes", "Move up"), !i)}${botao("desce", "↓", t("Escolhe depois", "Move down"), i === fila.length - 1)}${botao("tira", "✕", t("Tirar da fila", "Remove"))}</div>
      ${f.texto ? `<p>${esc(f.texto())}</p>` : ""}${s ? `<div class="ot-fila-build"><span>${s.conjuntos.map(iconeSet).join("")}${marcaDeGemas(f.build.itens)}</span>${Object.keys(ATRIBUTOS).map(valor).join("")}<button type="button" data-ver="${i}"${parado}>${esc(t("Ver", "View"))}</button></div>` : ""}</li>`;
  }).join("") || `<li class="ot-dica">${esc(t("Fila vazia. Adicione quem você quer montar, começando por quem mais importa.", "Empty queue. Add the heroes to build, starting with the most important."))}</li>`);
  for (const id of ["otim-varios-nome", "otim-varios-por", "otim-varios-tempo"]) el(id).disabled = rodando;
  const buscarTodos = el("otim-varios-buscar");
  porTexto(buscarTodos, rodando ? t("Parar", "Stop") : t("Montar todos", "Build all"));
  buscarTodos.classList.toggle("rodando", rodando);
  buscarTodos.disabled = !rodando && (!fila.length || !est.itens?.length);
  el("otim-varios-salvar").disabled = rodando || !prontas.length;
  el("otim-varios-equipar").disabled = rodando || !prontas.length && !varios.desfazer;
  porTexto(el("otim-varios-equipar"), varios.desfazer ? t("Desfazer", "Undo") : t("Equipar todos", "Equip all"));
  porTexto(el("otim-varios-estado"), !est.itens?.length ? t("Importe as suas peças primeiro.", "Import your gear first.")
    : rodando ? t(`${prontas.length} de ${fila.length} prontos.`, `${prontas.length} of ${fila.length} done.`)
    : prontas.length ? t(`${prontas.length} de ${fila.length} com build. Nenhuma peça se repete.`, `${prontas.length} of ${fila.length} have a build. No gear is repeated.`) : "");
  porTexto(el("otim-varios-qtd"), rodando ? `${prontas.length}/${fila.length}` : "");
}

/** Procura só a melhor build de uma montagem. Devolve null se nada passou, com `fim` dizendo se viu tudo. */
function procurarMelhor(m, ms) {
  return new Promise((pronto, falhou) => {
    const id = ++grupo.id, ws = trabalhadores(), partes = ws.map(() => null);
    let abertos = ws.length, corte = -Infinity;
    ws.forEach((w, eu) => {
      w.onerror = () => falhou(new Error("trabalhador"));
      w.onmessage = ({ data: d }) => {
        if (d.id !== id) return;
        if (d.t === "corte" && d.v > corte) {
          corte = d.v;
          ws.forEach((outro, i) => { if (i !== eu) outro.postMessage({ t: "corte", id, v: d.v }); });
        }
        if (d.t !== "parte") return;
        partes[eu] = d;
        if ((!d.fim && !d.pausa) || --abertos) return;
        let nota = -Infinity, codigos = null;
        for (const p of partes) p.s.forEach((v, q) => { if (v > nota) { nota = v; codigos = p.c.subarray(q * M.NIVEIS, (q + 1) * M.NIVEIS); } });
        pronto({ codigos, fim: partes.every(p => p.fim) });
      };
      w.postMessage({ t: "buscar", id, problema: m.problema, k: 1, eu, n: ws.length, ms });
    });
  });
}

async function montarTodos() {
  if (varios.rodando) { pararVarios(); return; }
  guardarFila();
  mudouFila();
  cancelarBusca(true);
  mostrarEstado();
  const vez = ++varios.vez, segundos = Number(el("otim-varios-tempo").value), tomadas = new Set();
  varios.rodando = true;
  desenharVarios();
  segurarTela(true, segundos * varios.fila.length);
  // Um inventário de mentira anda junto com a fila: quem já escolheu fica com as
  // peças dele, e as que largou ficam livres para os seguintes.
  const itens = est.itens.map(i => ({ ...i })), reais = new Map(est.itens.map(i => [String(i.id), i]));
  const herois = est.herois && Object.fromEntries(Object.entries(est.herois).map(([n, h]) => [n, { ...h, copias: (h.copias || []).map(c => ({ ...c })) }]));
  for (const f of varios.fila) {
    f.estado = "rodando";
    f.texto = () => t("Vendo as metas…", "Checking the goals…");
    desenharVarios();
    await f.metas;
    // tenta de novo: a média pode ter falhado antes, ou a cópia ser outra
    const comMetas = await verMetas(f);
    if (vez !== varios.vez) return;
    const aviso = () => comMetas ? "" : " " + t("A média dos jogadores não veio, então foi sem metas.", "The players' average didn't load, so it ran without goals.");
    f.escolhas = escolhasNaFila(f);
    const heroi = heroisPorNomeOtim(f.heroi), copias = herois?.[f.heroi]?.copias || [], copia = copias.find(c => c.id === f.copia) || copias[0] || null;
    const pedido = pedidoDe({ heroi, copia, ...escolhasDe(f.heroi, copia) }, itens.filter(i => !tomadas.has(String(i.id))), herois);
    const m = pedido.base ? M.montar(pedido) : null, comeco = performance.now();
    if (m && !m.erro) {
      f.texto = () => t(`Procurando… ${num(Math.round((performance.now() - comeco) / 1000))} s`, `Searching… ${num(Math.round((performance.now() - comeco) / 1000))} s`);
      desenharVarios();
      varios.relogio = setInterval(desenharVarios, 500);
      let r;
      try { r = await procurarMelhor(m, segundos * 1000); } catch { r = null; }
      if (vez !== varios.vez) return;
      clearInterval(varios.relogio);
      f.estado = r?.codigos ? "pronta" : "falhou";
      f.texto = () => !r ? t("A busca não abriu neste navegador. Recarregue a página e tente de novo.", "The search did not start in this browser. Reload the page and try again.")
        : (r.codigos ? r.fim ? t("Melhor build possível com as peças que sobraram.", "Best possible build with the gear left.") : t("Melhor achada no tempo dado.", "Best found in the time given.")
        : r.fim ? t("Nenhuma combinação das peças que sobraram cumpre as metas.", "No combination of the gear left meets the goals.") : t("Não achou nenhuma build com essas metas no tempo dado.", "Found no build with these goals in the time given.")) + aviso();
      if (!r) { dispensar(); break; }
      if (r.codigos) {
        const achada = montarBuild(m, r.codigos, pedido.reforjar), ids = achada.itens.map(i => String(i.id));
        vestir(itens, herois, f.heroi, copia, ids);
        ids.forEach(id => tomadas.add(id));
        // a tela mostra com quem cada peça está de verdade, não no inventário de mentira
        f.build = { ...achada, itens: achada.itens.map(i => i.troca ? M.comTroca(reais.get(String(i.id)), i.troca) : reais.get(String(i.id))) };
        const usa = Object.values(M.vestidas({ itens: est.itens, heroi: f.heroi, atuais: atuaisDe(copiaDaFila(f), copiasDe(f.heroi)) }).equipadas);
        f.antes = usa.length === M.NIVEIS ? M.statsDaBuild(m.ctx, usa, pedido.reforjar) : null;
      }
    } else {
      f.estado = "falhou";
      // a tela pode estar em outro personagem: a habilidade vai só pelo número
      f.texto = () => m ? textoDoErro(m, c => HABILIDADES.includes(c) ? c.toUpperCase() : nomeAtributo(c)) : t("Ainda não temos os atributos deste personagem.", "We don't have this hero's stats yet.");
    }
    desenharVarios();
  }
  pararVarios();
}
/** Para a fila. Quem já ficou pronto continua à mostra. */
function pararVarios() {
  if (!varios.rodando) return;
  varios.vez++;
  varios.rodando = false;
  clearInterval(varios.relogio);
  segurarTela(false);
  grupo.lista.forEach(w => w.postMessage({ t: "parar" }));
  for (const f of varios.fila) if (f.estado === "rodando") Object.assign(f, { estado: "", texto: null });
  desenharVarios();
}

/** A build tem peça que agora está com alguém de quem este não pode tirar? Acontece quando se equipa ou se mudam metas depois de montar. */
function pecaProibida(f) {
  const { outros, protegidos } = pedidoDaFila(f), copia = copiaDaFila(f);
  const { doHeroi } = M.vestidas({ itens: [], heroi: f.heroi, atuais: atuaisDe(copia, copiasDe(f.heroi)) });
  const ids = new Set(f.build.itens.map(i => String(i.id)));
  return est.itens.some(p => ids.has(String(p.id)) && p.equipadoPor && !doHeroi(p) && (!outros || protegidos.includes(p.equipadoPor)));
}
function equiparTodos() {
  if (varios.desfazer) {
    desfazerTrocas(varios.desfazer);
    varios.desfazer = null;
    mostrarToast(t("Desfeito: as peças voltaram para quem estava com elas.", "Undone: the gear went back to whoever had it."), 4000);
  } else {
    const prontas = [], antes = [];
    for (const f of varios.fila.filter(f => f.build)) {
      if (pecaProibida(f)) {
        Object.assign(f, { estado: "", build: null, texto: () => t("As peças mudaram de dono: monte de novo.", "The gear changed hands: build again.") });
        continue;
      }
      vestir(est.itens, est.herois, f.heroi, copiaDaFila(f), f.build.itens.map(i => String(i.id)), antes);
      prontas.push(f);
    }
    if (!prontas.length) {
      mostrarToast(t("Nada foi equipado: as peças mudaram de dono. Monte de novo.", "Nothing was equipped: the gear changed hands. Build again."), 5000);
      desenharVarios();
      return;
    }
    varios.desfazer = antes;
    est.desfazer = null;
    mostrarToast(t(`Peças marcadas para ${num(prontas.length)} ${prontas.length === 1 ? "personagem" : "personagens"} aqui no site. No jogo você ainda precisa trocar.`,
      `Gear marked for ${num(prontas.length)} ${prontas.length === 1 ? "hero" : "heroes"} here on the site. You still need to change it in the game.`) + avisoDeGemas(prontas.flatMap(f => f.build.itens)), 6500);
  }
  depoisDeVestir(false);
  desenharVarios();
}
function salvarTodas() {
  const n = guardarSalvas(varios.fila.filter(f => f.build).map(f => ({ heroi: f.heroi, copia: f.copia, build: f.build })));
  if (n >= 0) mostrarToast(n ? t(`${num(n)} ${n === 1 ? "build salva" : "builds salvas"} neste navegador.`, `${num(n)} ${n === 1 ? "build" : "builds"} saved in this browser.`) : t("Essas builds já estão salvas.", "Those builds are already saved."));
}

function ligarVarios() {
  const janela = el("otim-dialogo-varios"), nome = el("otim-varios-nome");
  el("otim-btn-varios").addEventListener("click", abrirVarios);
  el("otim-varios-por").addEventListener("click", porNaFila);
  nome.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); porNaFila(); } });
  el("otim-varios-buscar").addEventListener("click", montarTodos);
  el("otim-varios-equipar").addEventListener("click", equiparTodos);
  el("otim-varios-salvar").addEventListener("click", salvarTodas);
  el("otim-varios-tempo").addEventListener("change", guardarFila);
  el("otim-varios-fila").addEventListener("change", e => {
    const f = varios.fila[e.target.dataset.copia];
    if (!f) return;
    if (varios.fila.some(o => o !== f && o.heroi === f.heroi && o.copia === e.target.value)) { mostrarToast(t("Essa cópia já está na fila.", "That copy is already in the queue."), 3500); el("otim-varios-fila")._html = ""; desenharVarios(); return; }
    f.copia = e.target.value;
    f.metas = verMetas(f);
    mudouFila();
  });
  el("otim-varios-fila").addEventListener("click", e => {
    const botao = e.target.closest("button"), { fila } = varios;
    if (!botao) return;
    const { sobe, desce, tira, metas, ver } = botao.dataset;
    if (ver !== undefined) { const f = fila[ver]; verSalva({ heroi: f.heroi, copia: f.copia, itens: f.build.itens, reforjar: f.build.reforjar }); return; }
    if (metas !== undefined) {
      const f = fila[metas];
      escolherHeroi(heroisPorNomeOtim(f.heroi));
      irParaCopia(f.copia);
      janela.close();
      return;
    }
    const i = Number(sobe ?? desce ?? tira), para = sobe !== undefined ? i - 1 : i + 1;
    if (tira !== undefined) fila.splice(i, 1); else [fila[i], fila[para]] = [fila[para], fila[i]];
    mudouFila();
    // o foco acompanha quem andou, para dar para apertar de novo pelo teclado
    if (tira === undefined) {
      const linha = el("otim-varios-fila").children[para], mesmo = linha.querySelector(sobe !== undefined ? "[data-sobe]" : "[data-desce]");
      (mesmo.disabled ? linha.querySelector("[data-metas]") : mesmo).focus();
    }
  });
}

// ---------------------------------------------------------------------------
// Ligações
// ---------------------------------------------------------------------------
let agendaMudanca = null;
/** Alguma escolha mudou: salva e refaz a conferência. Não busca sozinho, que gasta bateria. */
function mudouAlgo() {
  // a lista filtrada era a das escolhas de antes: volta inteira, com os avisos dela
  if (est.filtro) { est.filtro = null; arrumarLista(); mostrarBotoes(); }
  if (est.heroi && !est.itens?.length) est.mexidosSemPecas.add(est.heroi.nome);
  depoisDeCarregar();
  clearTimeout(agendaMudanca);
  agendaMudanca = setTimeout(() => { salvarEscolhas(); refazerNumeros(); if (!buscando()) atualizarPrevia(); }, 150);
}

/** Outra cópia do mesmo personagem. A chave ainda é a da anterior: guarda antes de trocar. */
function mudouCopia() {
  salvarEscolhas();
  cancelarBusca(false);
  limparResultado();
  carregarEscolhas();
  atualizarPrevia();
}

function irParaCopia(id) {
  const seletor = el("otim-copia");
  if (id && id !== seletor.value && [...seletor.options].some(o => o.value === id)) { seletor.value = id; mudouCopia(); }
}

/** No celular cada bloco abre e fecha; no computador todos ficam abertos. */
function ajustarDobras() {
  document.querySelectorAll("#painel-otimizador .ot-abre").forEach(b => {
    b.disabled = !estreita.matches;
    b.setAttribute("aria-expanded", String(!estreita.matches || b.closest(".ot-bloco").classList.contains("aberto")));
  });
}

function ligarEventos() {
  ligarCampoDeHeroi();
  ligarCampoDeArtefato();
  ligarInventario();
  ligarTabela();
  ajustarDobras();

  const painel = el("painel-otimizador"), config = el("otim-config");
  config.addEventListener("input", e => {
    const alvo = e.target;
    if (alvo.classList.contains("ot-multi-busca")) {
      const q = normalizarTexto(alvo.value);
      alvo.parentElement.querySelectorAll("label").forEach(l => { l.hidden = !normalizarTexto(l.textContent).includes(q); });
    } else if (alvo.closest(".ot-multi-lista")) {
      const caixa = alvo.closest(".ot-multi");
      for (const o of el(caixa.dataset.para).options) if (o.value === alvo.value) o.selected = alvo.checked;
      mudouAlgo();
    } else if (alvo.id === "otim-copia") mudouCopia();
    else if (alvo.id !== "otim-heroi-busca" && alvo.id !== "otim-artefato-busca") {
      if (alvo.matches(".otim-filtro-input, .ot-conjunto select")) metasDaPessoa();
      if (alvo.matches("#otim-artefato, #otim-artefato-nivel")) el("otim-artefato").dataset.editado = "1";
      if (alvo.matches("#otim-imprint, #otim-exclusivo")) alvo.dataset.editado = "1";
      mudouAlgo();
    }
  });
  config.addEventListener("keydown", e => {
    // nenhum atributo é negativo, "1e3" não é um jeito de escrever meta, e
    // "15.000" num campo de número valeria 15
    if (e.target.classList.contains("otim-filtro-input")) {
      if (["-", "+", "e", "E", ".", ","].includes(e.key)) e.preventDefault();
      if (e.key === "Enter") buscar();
    }
  });
  config.addEventListener("click", e => {
    const multi = e.target.closest(".ot-multi-botao"), dobra = e.target.closest(".ot-abre");
    if (multi) abrirMulti(multi.parentElement, multi.getAttribute("aria-expanded") !== "true");
    if (dobra) { dobra.setAttribute("aria-expanded", String(dobra.closest(".ot-bloco").classList.toggle("aberto"))); }
  });
  document.addEventListener("click", e => { if (!e.target.closest?.("#painel-otimizador .ot-multi")) abrirMulti(null, false); });
  // sair da lista com Tab também fecha: aberta, ela cobriria o campo seguinte
  config.addEventListener("focusout", e => {
    const multi = e.target.closest(".ot-multi");
    if (multi && e.relatedTarget && !multi.contains(e.relatedTarget)) abrirMulti(null, false);
  });
  // Rolar a página com o dedo começando em cima de um controle deslizante mexe
  // nele antes de o navegador entender que era rolagem: o valor volta.
  let deslizante = null;
  painel.addEventListener("pointerdown", e => {
    apertadoAte = performance.now() + 1500;
    deslizante = e.target.type === "range" ? [e.target, e.target.value] : null;
  });
  window.addEventListener("pointercancel", () => {
    const [campo, valor] = deslizante || [];
    if (campo && campo.value !== valor) { campo.value = valor; campo.dispatchEvent(new Event("input", { bubbles: true })); }
    deslizante = null;
  });
  for (const fim of ["pointerup", "pointercancel"]) window.addEventListener(fim, () => {
    setTimeout(() => { apertadoAte = 0; painel.style.minHeight = ""; });   // o clique vem depois do soltar
  });
  painel.addEventListener("keydown", e => {
    const aberta = e.key === "Escape" && painel.querySelector('.ot-multi-botao[aria-expanded="true"]');
    if (aberta) { abrirMulti(null, false); aberta.focus(); }
  });

  const limpar = (id, seletor) => el(id).addEventListener("click", () => { seletor(); metasDaPessoa(); mudouAlgo(); });
  const vazios = caixa => el(caixa).querySelectorAll("input").forEach(e => { e.value = ""; });
  limpar("otim-limpar-filtros", () => vazios("otim-filtros-grid"));
  limpar("otim-limpar-metricas", () => { vazios("otim-metricas-grid"); vazios("otim-habilidades-grid"); });
  limpar("otim-limpar-mains", () => {
    for (const id of ["otim-main-necklace", "otim-main-ring", "otim-main-boot", "otim-banidos"]) for (const o of el(id).options) o.selected = false;
    [1, 2, 3].forEach(n => { el("otim-conjunto-" + n).value = ""; });
    el("otim-gemas").value = "0";
  });
  limpar("otim-media-tirar", () => {
    vazios("otim-filtros-grid");
    [1, 2, 3].forEach(n => { el("otim-conjunto-" + n).value = ""; });
    el("otim-ordenar").value = PADRAO["otim-ordenar"];
  });
  limpar("otim-btn-limpar", () => { const c = lerCampos(); porCampos(Object.fromEntries(CAMPOS_EXTRAS.map(id => [id, c[id]]))); est.excluidas.clear(); est.filtro = null; if (est.lista.length) arrumarLista(); mostrarBotoes(); });
  const fora = el("otim-dialogo-excluidas");
  el("otim-excluidas").addEventListener("click", () => { desenharExcluidas(); fora.showModal(); });
  fora.addEventListener("close", () => { el("otim-excluidas-lista").replaceChildren(); });
  el("otim-excluidas-todas").addEventListener("click", () => voltarPeca());
  fora.addEventListener("click", e => { const id = e.target.closest("[data-voltar]")?.dataset.voltar; if (id !== undefined) voltarPeca(id); });

  el("otim-btn-calcular").addEventListener("click", buscar);
  el("otim-btn-barra").addEventListener("click", () => buscando() || est.media?.buscar ? pausar() : buscar());
  el("otim-btn-cancelar").addEventListener("click", pausar);
  el("otim-btn-continuar").addEventListener("click", continuar);
  el("otim-btn-afrouxar").addEventListener("click", afrouxar);
  el("otim-btn-medias").addEventListener("click", preencherMedias);
  el("otim-btn-filtrar").addEventListener("click", () => {
    const filtro = lerFiltros();
    if (!est.lista.length) { mostrarToast(t("Filtrar aperta a lista que já está na tela. Busque primeiro.", "Filter tightens the list already on the screen. Search first."), 4500); return; }
    // apertar de novo com os mesmos valores volta a mostrar a lista inteira
    est.filtro = !Object.keys(filtro).length || JSON.stringify(filtro) === JSON.stringify(est.filtro) ? null : filtro;
    el("otim-rolagem").scrollTop = 0;
    arrumarLista();
    mostrarBotoes();
    irParaLista();
  });

  el("otim-btn-salvar").addEventListener("click", salvarBuild);
  el("otim-btn-comparar").addEventListener("click", () => { est.referencia = est.referencia ? null : est.escolhida.build; mostrarEscolhida(); });
  el("otim-btn-equipar").addEventListener("click", equipar);
  el("otim-btn-excluir").addEventListener("click", () => {
    const pecas = el("otim-pecas");
    pecas.scrollIntoView({ block: "nearest", behavior: "smooth" });
    pecas.classList.remove("ot-pisca");
    requestAnimationFrame(() => pecas.classList.add("ot-pisca"));
  });
  el("otim-pecas").addEventListener("click", e => { const id = e.target.closest("[data-excluir]")?.dataset.excluir; if (id) excluirPeca(id); });

  const tempo = el("otim-tempo");
  try { tempo.value = localStorage.getItem(CHAVE_TEMPO) || "15"; } catch { /* bloqueado: fica o padrão */ }
  if (tempo.selectedIndex < 0) tempo.value = "15";
  tempo.addEventListener("change", () => { try { localStorage.setItem(CHAVE_TEMPO, tempo.value); } catch { /* só nesta visita */ } });

  const bonus = el("otim-dialogo-bonus"), salvas = el("otim-dialogo-salvas"), alvo = el("otim-dialogo-alvo");
  el("otim-btn-alvo").addEventListener("click", () => alvo.showModal());
  alvo.addEventListener("keydown", e => { if (e.target.id === "otim-alvo-defesa" && ["-", "+", "e", "E", ".", ","].includes(e.key)) e.preventDefault(); });
  alvo.addEventListener("input", e => {
    if (e.target.id.startsWith("otim-efeito-")) { nomearHabilidades(); desenharTabela(); }
    mudouAlgo();
  });
  ligarVarios();
  el("otim-btn-bonus").addEventListener("click", () => bonus.showModal());
  bonus.addEventListener("input", e => { e.target.dataset.editado = "1"; mudouAlgo(); });
  el("otim-btn-salvas").addEventListener("click", () => { desenharSalvas(); salvas.showModal(); });
  salvas.addEventListener("click", e => {
    const ver = e.target.closest("[data-ver]"), apagar = e.target.closest("[data-apagar]"), lista = lerSalvas();
    if (ver) verSalva(lista[ver.dataset.ver]);
    if (apagar) { lista.splice(Number(apagar.dataset.apagar), 1); gravarSalvas(lista); desenharSalvas(); }
  });
  for (const d of [bonus, salvas, alvo, el("otim-dialogo-varios"), el("otim-dialogo-excluidas")]) d.addEventListener("click", e => { if (e.target === d || e.target.closest(".ot-fechar")) d.close(); });
}

window.carregarOtimizador = carregarOtimizador;
window.otimRedesenharIdioma = redesenharIdioma;
window.otimCancelarBusca = () => {
  // sair pelo Voltar do navegador com uma janela aberta deixaria o site todo travado atrás dela
  document.querySelectorAll("#painel-otimizador dialog[open]").forEach(d => d.close());
  salvarEscolhas();
  pararVarios();
  cancelarBusca(true);
};
})();
