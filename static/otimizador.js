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
const nomeAtributo = c => ATRIBUTOS[c] ? t(ATRIBUTOS[c][1], ATRIBUTOS[c][2]) : t(PONTUACOES[c][0], PONTUACOES[c][1]);
const curtoAtributo = c => ATRIBUTOS[c] ? t(ATRIBUTOS[c][3], ATRIBUTOS[c][4]) : t(PONTUACOES[c][2], PONTUACOES[c][3]);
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
  pronto: null, conjuntos: new Map(), opcoes: null, bases: null, icones: { conjuntos: {}, slots: {}, atributos: {} },
  itens: null, herois: null, soMemoria: false,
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
  atualizarPrevia();
}

/** Troca de idioma: refaz o que foi montado aqui, sem perder o que está escolhido. */
function redesenharIdioma() {
  if (!est.opcoes) return;
  const campos = lerCampos(), bonus = lerBonus(), editados = bonusEditados();
  montarCampos();
  montarCopias();
  montarProtegidos(campos["otim-proteger-herois"]);
  porCampos(campos);
  for (const [k] of BONUS) {
    el("otim-bonus-" + k).value = bonus[k];
    if (editados.includes(k)) el("otim-bonus-" + k).dataset.editado = "1";
  }
  depoisDeCarregar();
  mostrarTudo();
  if (el("otim-dialogo-salvas").open) desenharSalvas();
}

// ---------------------------------------------------------------------------
// Montagem dos campos
// ---------------------------------------------------------------------------
function opcao(valor, texto) { return new Option(texto, valor); }

function montarCampos() {
  const linhas = campos => campos.map(c => {
    const nome = esc(nomeAtributo(c));
    const icone = ATRIBUTOS[c] ? iconeAtributo(ATRIBUTOS[c][0]) : "";
    const campo = (lado, texto) => `<input type="number" min="0" inputmode="numeric" placeholder=" " class="otim-filtro-input" id="filtro-${c}-${lado}" aria-label="${nome}, ${texto}">`;
    return `<div class="ot-filtro">${campo("min", t("mínimo", "minimum"))}<span title="${nome}">${icone}${esc(curtoAtributo(c))}</span>${campo("max", t("máximo", "maximum"))}</div>`;
  }).join("");
  const cabeca = `<div class="ot-filtro ot-filtro-cab" aria-hidden="true"><span>${t("mín.", "min")}</span><span></span><span>${t("máx.", "max")}</span></div>`;
  el("otim-filtros-grid").innerHTML = cabeca + linhas([...Object.keys(ATRIBUTOS), "cp"]);
  el("otim-metricas-grid").innerHTML = cabeca + linhas(Object.keys(PONTUACOES).filter(c => c !== "cp"));

  el("otim-prioridades").innerHTML = Object.keys(ATRIBUTOS).map(c => `<label class="ot-prio" title="${esc(nomeAtributo(c))}">${iconeAtributo(ATRIBUTOS[c][0])}<input type="range" min="-1" max="3" step="1" value="0" id="otim-prio-${c}" aria-label="${esc(nomeAtributo(c))}"><output for="otim-prio-${c}">0</output></label>`).join("");
  el("otim-prio-dica").textContent = t("Com “Melhores” abaixo de 100%, a busca usa só as peças com mais pontos nesses substats. Fica bem mais rápida.",
    "With “Top” below 100%, the search only uses the gear with the most points in these substats. Much faster.");

  const grupo = (rotulo, campos) => {
    const g = document.createElement("optgroup");
    g.label = rotulo;
    g.append(...campos.map(c => opcao(c, nomeAtributo(c))));
    return g;
  };
  el("otim-ordenar").replaceChildren(grupo(t("Pontuação", "Rating"), Object.keys(PONTUACOES)), grupo(t("Atributos", "Stats"), Object.keys(ATRIBUTOS)));

  const conjuntos = [...est.conjuntos.values()].map(c => ({ ...c, rotulo: nomeDoSet(c.chave) })).sort((a, b) => a.rotulo.localeCompare(b.rotulo));
  for (const n of [1, 2, 3]) {
    el("otim-conjunto-" + n).replaceChildren(opcao("", t("Qualquer conjunto", "Any set")),
      ...conjuntos.filter(c => n < 3 || c.pecas === 2).map(c => opcao(c.chave, `${c.rotulo} (${c.pecas})`)));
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
  "otim-melhores", ...Object.keys(ATRIBUTOS).map(c => "otim-prio-" + c)];
const PADRAO = { "otim-ordenar": "dmg", "otim-check-travados": true, "otim-check-equipados": true, "otim-check-reforjar": true, "otim-aprimoramento": "15", "otim-melhores": "100" };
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
    }
  }
}
const lerBonus = () => Object.fromEntries(BONUS.map(([k]) => [k, Number(el("otim-bonus-" + k).value) || 0]));
const bonusEditados = () => BONUS.map(b => b[0]).filter(k => el("otim-bonus-" + k).dataset.editado);

function copiaAtual() {
  const copias = est.herois?.[est.heroi?.nome]?.copias || [];
  return copias.find(c => c.id === el("otim-copia").value) || copias[0] || null;
}

function salvarEscolhas() {
  if (!est.chave) return;
  try {
    localStorage.setItem(est.chave, JSON.stringify({ campos: lerCampos(), bonus: lerBonus(), editados: bonusEditados(), excluidos: [...est.excluidas] }));
  } catch { /* navegador sem espaço ou com o armazenamento bloqueado */ }
}

function montarCopias() {
  const copias = est.herois?.[est.heroi?.nome]?.copias || [], seletor = el("otim-copia"), anterior = seletor.value;
  seletor.replaceChildren(...copias.map((c, i) => opcao(c.id, `${t("Cópia", "Copy")} ${i + 1} · ${c.equipados?.length || 0}/6`)));
  if (copias.some(c => c.id === anterior)) seletor.value = anterior;
  seletor.hidden = copias.length < 2;
}

/** Traz as escolhas do personagem (e da cópia) à vista. */
function carregarEscolhas() {
  montarCopias();
  const copia = copiaAtual();
  est.chave = est.heroi ? `e7-otim-config-v2:${est.heroi.nome}:${copia?.id || ""}` : "";
  let salvo = null;
  try {
    const ler = chave => JSON.parse(localStorage.getItem(chave) || "null");
    salvo = est.chave && ler(est.chave);
    // O que se escolhe sem ter peças fica guardado sem cópia, e vale para a cópia
    // que chega na importação: sempre, se ela é nova; se já tinha escolhas próprias
    // (quem limpou as peças e importou de novo), só quando algo foi mexido agora.
    if (copia && (!salvo || est.mexidosSemPecas.has(est.heroi.nome))) {
      const livre = ler(`e7-otim-config-v2:${est.heroi.nome}:`);
      if (livre) salvo = { ...(salvo || { bonus: livre.bonus }), campos: livre.campos };
    }
    if (copia) est.mexidosSemPecas.delete(est.heroi.nome);
  } catch { /* registro ilegível: começa do padrão */ }
  const campos = { ...salvo?.campos };
  if (salvo?.campos && !("otim-aprimoramento" in campos)) {
    // Salvo na tela antiga: "só nível máximo" virou o aprimoramento mínimo, e
    // peça travada, que lá ficava de fora por padrão, aqui entra (a maioria
    // trava justamente as boas).
    campos["otim-aprimoramento"] = campos["otim-check-maximo"] === false ? "0" : "15";
    delete campos["otim-check-travados"];
  }
  montarProtegidos(campos["otim-proteger-herois"] || []);
  porCampos(campos);
  est.excluidas = new Set(salvo?.excluidos || []);
  for (const [k] of BONUS) {
    // Só o que foi mexido à mão vence o arquivo importado: senão um export novo
    // nunca atualizaria o personagem. Registro sem `editados` é de quando isso
    // não era guardado; ali vale o gravado onde o arquivo não traz nada.
    const doArquivo = Number(copia?.bonus?.[k] ?? copia?.[BONUS_ANTIGO[k] || k]) || 0, gravado = Number(salvo?.bonus?.[k]) || 0;
    const manual = Array.isArray(salvo?.editados) ? salvo.editados.includes(k) : !doArquivo && !!gravado;
    const e = el("otim-bonus-" + k);
    e.value = manual ? gravado : doArquivo;
    if (manual) e.dataset.editado = "1"; else delete e.dataset.editado;
  }
  depoisDeCarregar();
}

function montarProtegidos(marcados) {
  const nomes = [...new Set((est.itens || []).map(i => i.equipadoPor).filter(Boolean))].map(n => [n, ferNomeHeroi(n)]).sort((a, b) => a[1].localeCompare(b[1]));
  el("otim-proteger-herois").replaceChildren(...nomes.map(([n, rotulo]) => new Option(rotulo, n, false, marcados.includes(n))));
}

/** Pedaços da tela que acompanham os campos (resumos, contadores, ícones). */
function depoisDeCarregar() {
  document.querySelectorAll("#painel-otimizador .ot-multi").forEach(resumirMulti);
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
  el("otim-qtd-metricas").textContent = contar("otim-metricas-grid");
  el("otim-bonus-qtd").textContent = BONUS.filter(([k]) => Number(el("otim-bonus-" + k).value)).length || "";
  const fora = el("otim-excluidas"), n = est.excluidas.size;
  fora.hidden = !n;
  fora.textContent = !n ? "" : t(`${n} ${n === 1 ? "peça excluída" : "peças excluídas"} · desfazer`, `${n} ${n === 1 ? "piece" : "pieces"} excluded · undo`);
}

function lerFiltros() {
  const filtros = {};
  for (const e of camposDeFiltro()) {
    const [, campo, lado] = e.id.split("-"), v = Number(e.value);
    if (e.value !== "" && v >= 0) (filtros[campo] ||= { min: null, max: null })[lado] = v;
  }
  return filtros;
}

const baseDoHeroi = () => est.bases?.[est.heroi?.codigo] || null;

function lerPedido() {
  const copia = copiaAtual(), copias = est.herois?.[est.heroi.nome]?.copias || [];
  const marcados = id => [...el(id).selectedOptions].map(o => o.value);
  return {
    base: baseDoHeroi(), conjuntos: est.opcoes.conjuntos, bonus: lerBonus(), itens: est.itens || [], heroi: est.heroi.nome,
    // sem peças listadas na cópia vale o nome escrito nelas, a não ser que haja outra cópia com quem confundir
    atuais: copia && (copia.equipados?.length || copias.length > 1) ? copia.equipados || [] : null,
    filtros: lerFiltros(), ordenar: el("otim-ordenar").value,
    exigidos: [1, 2, 3].map(n => el("otim-conjunto-" + n).value).filter(Boolean), banidos: marcados("otim-banidos"),
    mains: { Necklace: marcados("otim-main-necklace"), Ring: marcados("otim-main-ring"), Boot: marcados("otim-main-boot") },
    excluidos: [...est.excluidas], travados: el("otim-check-travados").checked, aprimoramento: el("otim-aprimoramento").value,
    outros: el("otim-check-equipados").checked, manter: el("otim-check-manter").checked, protegidos: marcados("otim-proteger-herois"),
    reforjar: el("otim-check-reforjar").checked, melhores: Number(el("otim-melhores").value),
    prioridade: Object.fromEntries(Object.keys(ATRIBUTOS).map(c => [c, Number(el("otim-prio-" + c).value)])),
  };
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
  selo.innerHTML = n ? t(`<b>${num(n)}</b> ${n === 1 ? "peça" : "peças"}${nh ? ` · <b>${num(nh)}</b> personagens` : ""}`, `<b>${num(n)}</b> ${n === 1 ? "piece" : "pieces"}${nh ? ` · <b>${num(nh)}</b> heroes` : ""}`)
    : esc(t("Nenhuma peça importada", "No gear imported"));
  selo.classList.toggle("ot-aviso", est.soMemoria);
  selo.title = !n ? "" : est.soMemoria ? t("Não coube no armazenamento do navegador: vale só enquanto esta aba estiver aberta.", "It did not fit in the browser's storage: it only lasts while this tab is open.")
    : t("Salvas neste navegador.", "Saved in this browser.") + (nh ? "" : t(" O arquivo não trouxe personagens: confira os bônus de cada um.", " The file had no heroes: check each one's bonuses."));
  el("otim-btn-limpar-inv").hidden = !n;
  el("otim-dropzone").hidden = n > 0;
}

function trocarInventario(itens, herois) {
  salvarEscolhas();
  cancelarBusca(false);
  Object.assign(est, { itens, herois, desfazer: null });
  limparResultado();
  carregarEscolhas();
  mostrarInventario();
  atualizarPrevia();
}

function importar(arquivo) {
  if (!arquivo) return;
  const botao = el("otim-btn-importar"), estado = texto => { el("otim-estimativa").textContent = texto; };
  botao.disabled = true;
  estado(t(`Lendo ${arquivo.name}…`, `Reading ${arquivo.name}…`));
  const w = new Worker(TRABALHADOR);
  const fim = () => { w.terminate(); botao.disabled = false; };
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

function ligarInventario() {
  const entrada = el("otim-input-arquivo"), painel = el("painel-otimizador");
  const abrir = () => { entrada.value = ""; entrada.click(); };
  el("otim-btn-importar").addEventListener("click", abrir);
  el("otim-dropzone").addEventListener("click", abrir);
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
function segurarTela(segurar) {
  const antes = telaAcesa;
  telaAcesa = null;
  antes?.then(trava => trava?.release()).catch(() => { });
  if (segurar && Number(el("otim-tempo").value) >= 60) telaAcesa = navigator.wakeLock?.request("screen").catch(() => null) || null;
}

/** Tudo o que muda o resultado de uma busca, para saber se a lista à vista ainda vale. */
const assinatura = () => JSON.stringify([est.heroi?.nome, el("otim-copia").value, lerCampos(), lerBonus(), [...est.excluidas]]);

/** Confere as escolhas sem buscar: quantas peças entram, quantas combinações e a build atual. */
function atualizarPrevia() {
  if (!est.opcoes) return;
  est.montagem = est.heroi && baseDoHeroi() ? M.montar(lerPedido()) : null;
  mostrarEstado();
  mostrarDetalhes();
  desenharTabela();
  mostrarEscolhida();
}

function buscar() {
  const campo = el("otim-heroi-busca");
  if (!est.heroi) escolherHeroi(heroiDoTexto(campo.value), true);
  if (!est.heroi) { mostrarEstado(); campo.focus(); return; }
  if (!est.itens?.length) { mostrarEstado(); el("otim-dropzone").focus(); return; }
  salvarEscolhas();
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
function irParaLista() {
  if (listaForaDaVista()) el("otim-resultados").scrollIntoView({ block: "start", behavior: "smooth" });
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
    if (performance.now() < apertadoAte) juntarEm(b, 60); else juntar(b);
  }, ms);
}

/** Junta as listas dos trabalhadores nas melhores builds, sem repetir nenhuma. */
function juntar(b) {
  clearTimeout(b.junta);
  b.junta = 0;
  const N = M.NIVEIS, linhas = [];
  b.partes.forEach((p, i) => { if (p) for (let q = 0; q < p.s.length; q++) if (p.s[q] >= b.corte) linhas.push([p.s[q], i, q]); });
  linhas.sort((x, y) => y[0] - x[0]);
  const lista = new Map();
  for (const [, i, q] of linhas) {
    const chave = b.partes[i].c.subarray(q * N, q * N + N).join();
    if (lista.has(chave)) continue;
    let build = b.cache.get(chave);
    if (!build) {
      const pos = chave.split(","), itens = pos.map((p, n) => b.m.pecas[n][p]).sort((x, y) => M.SLOTS.indexOf(x.slot) - M.SLOTS.indexOf(y.slot));
      b.cache.set(chave, build = { itens, stats: M.statsDaBuild(b.m.ctx, itens, b.reforjar), reforjar: b.reforjar });
    }
    lista.set(chave, build);
    if (lista.size >= MAX_BUILDS) break;
  }
  est.lista = [...lista.values()];
  arrumarLista();
}

function pausar() { if (buscando() && est.busca.abertos) grupo.lista.forEach(w => w.postMessage({ t: "pausar", id: est.busca.id })); }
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
  if (b) {
    segurarTela(false);
    clearInterval(b.relogio);
    clearTimeout(b.junta);
    if (buscando()) { b.gasto += performance.now() - b.comeco; b.estado = "largada"; }
    else if (b.estado === "pausada" && sair) b.estado = "largada";
  }
  if (sair) dispensar(); else grupo.lista.forEach(w => w.postMessage({ t: "parar" }));
  if (b) { mostrarBotoes(); mostrarEstado(); }
}

function limparResultado() {
  Object.assign(est, { busca: null, lista: [], visiveis: [], filtro: null, escolhida: null, referencia: null, desfazer: null });
  el("otim-rolagem").scrollTop = 0;   // a próxima lista começa pela primeira
  mostrarBotoes();
}

// ---------------------------------------------------------------------------
// Avisos, detalhes e botões
// ---------------------------------------------------------------------------
function mostrarBotoes() {
  const rodando = buscando();
  for (const id of ["otim-btn-calcular", "otim-btn-barra"]) {
    const b = el(id);
    porTexto(b, rodando && id === "otim-btn-barra" ? t("Parar", "Stop") : rodando ? t("Buscando…", "Searching…") : t("Buscar", "Search"));
    b.classList.toggle("rodando", rodando);
  }
  el("otim-btn-calcular").disabled = rodando;
  el("otim-btn-cancelar").disabled = !rodando;
  el("otim-btn-filtrar").setAttribute("aria-pressed", String(!!est.filtro));
}

function textoDoErro(m) {
  if (m.erro === "bonus") return t("Algum bônus do herói está com um valor que não dá para usar. Confira em “Bônus do herói”.", "One of the hero bonuses has a value that can't be used. Check “Hero bonuses”.");
  if (m.erro === "limites") return t(`Em ${nomeAtributo(m.campo)}, o mínimo está maior que o máximo.`, `For ${nomeAtributo(m.campo)}, the minimum is higher than the maximum.`);
  if (m.erro === "conjuntos") return t(`Os conjuntos pedidos somam ${m.pecas} peças, e a build tem 6.`, `The sets you asked for take ${m.pecas} pieces, and a build has 6.`);
  if (m.erro === "repetidos") return t("O arquivo tem peças repetidas. Exporte de novo e importe outra vez.", "The file has repeated gear. Export it again and import it once more.");
  if (m.erro === "vazio") {
    const nomes = m.slots.map(s => nomeDoSlot(s).toLowerCase()).join(", "), [motivo, n] = Object.entries(m.descartes).sort((a, b) => b[1] - a[1])[0];
    return t(`Não sobrou nenhuma peça para: ${nomes}.`, `No gear left for: ${nomes}.`) + (n ? " " + t(`O que mais tirou peças: ${MOTIVOS[motivo][0]} (${num(n)}).`, `What removed the most: ${MOTIVOS[motivo][1]} (${num(n)}).`) : "");
  }
  const partes = m.impossivel.map(i => {
    const nome = nomeAtributo(i.campo), pct = EM_PCT.has(i.campo) ? "%" : "";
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
  if (texto === undefined) {
    tipo = "";
    if (!est.itens?.length) texto = t("Comece importando as suas peças.", "Start by importing your gear.");
    else if (!est.heroi) texto = t("Escolha um personagem para começar.", "Choose a hero to start.");
    else if (!baseDoHeroi()) { texto = t("Ainda não temos os atributos deste personagem.", "We don't have this hero's stats yet."); tipo = "ruim"; }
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
const CAMPOS_TABELA = [...Object.keys(ATRIBUTOS), ...Object.keys(PONTUACOES)];
const passa = (stats, filtro) => Object.entries(filtro).every(([c, f]) => (f.min === null || stats[c] >= f.min) && (f.max === null || stats[c] <= f.max));

/** Refaz o que está à vista: tira o que não passa, põe na ordem e escolhe a primeira. */
function arrumarLista() {
  const { campo, desc } = est.ordem;
  est.visiveis = est.lista.filter(b => (!est.filtro || passa(b.stats, est.filtro)) && !b.itens.some(i => est.excluidas.has(String(i.id))))
    .sort((a, b) => desc ? b.stats[campo] - a.stats[campo] : a.stats[campo] - b.stats[campo]);
  est.faixas = {};
  for (const c of CAMPOS_TABELA) {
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
const colunas = () => estreita.matches ? [est.ordem.campo, ...CAMPOS_TABELA.filter(c => c !== est.ordem.campo)] : CAMPOS_TABELA;

function desenharTabela() {
  const area = el("otim-rolagem"), atual = est.montagem?.atual;
  const temAlgo = est.visiveis.length || atual;
  area.hidden = !temAlgo || !est.itens?.length;
  if (area.hidden) { porHtml(el("otim-linhas"), ""); return; }
  const cols = colunas(), { campo, desc } = est.ordem;
  porHtml(el("otim-cabeca"), `<tr><th scope="col">#</th><th scope="col">${esc(t("Conj.", "Sets"))}</th>${cols.map(c => {
    const nome = esc(nomeAtributo(c)), dentro = ATRIBUTOS[c] ? iconeAtributo(ATRIBUTOS[c][0]) || esc(curtoAtributo(c)) : esc(curtoAtributo(c));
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
  const cols = colunas(), largura = cols.length + 2;
  const vao = (n, lugar) => n > 0 ? `<tr class="ot-vao" aria-hidden="true"><td colspan="${largura}" style="height:${n * h}px" data-vao="${lugar}"></td></tr>` : "";
  let html = vao(de, "antes");
  for (let i = de; i < ate; i++) {
    const { stats } = est.visiveis[i], eu = est.escolhida?.build === est.visiveis[i];
    html += `<tr class="otim-linha-build${eu ? " escolhida" : ""}" data-i="${i}" aria-selected="${eu}"><td>${i + 1}</td><td>${stats.conjuntos.map(iconeSet).join("")}</td>`;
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
  if (!antes && base) antes = M.statsDaBuild(M.contexto(base, est.opcoes.conjuntos, lerBonus()), equipadas, reforjar);
  const nova = est.escolhida?.build.stats;
  rotulo.textContent = `${est.referencia ? t("comparada", "compared") : equipadas.length ? t("atual", "current") : t("sem peças", "no gear")} ➤ ${t("nova", "new")}`;
  const campos = [...Object.keys(ATRIBUTOS), "cp"], objetivo = est.busca?.m.ordenar || el("otim-ordenar").value;
  if (PONTUACOES[objetivo] && objetivo !== "cp") campos.push(objetivo);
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
  const dono = p.equipadoPor && heroisPorNomeOtim(p.equipadoPor), donoNome = p.equipadoPor && ferNomeHeroi(p.equipadoPor);
  const minha = p.equipadoPor && p.equipadoPor === est.heroi?.nome;
  const nivel = `${v.reforjada ? 90 : p.level || "?"}${p.enhance === null || p.enhance === undefined ? "" : ` +${p.enhance}`}`;
  return `<article class="ot-peca ot-${esc(String(p.grade || "epic").toLowerCase())}" data-id="${esc(p.id)}">
    <div class="ot-peca-topo"><span class="ot-peca-icone">${est.icones.slots?.[p.slot] ? `<img src="${esc(est.icones.slots[p.slot])}" alt="${esc(nomeDoSlot(p.slot))}" width="30" height="30">` : esc(nomeDoSlot(p.slot))}<em${v.reforjada ? ` class="reforjada" title="${esc(t("Valores de depois da reforja", "Values after reforging"))}"` : ""}>${esc(nivel)}</em></span>
    <span class="ot-peca-principal"><b>${num(Number(v.principal.value) || 0)}${pct(v.principal.type)}</b><small>${esc(nomeDoTipo(v.principal.type))}</small></span>${iconeSet(p.set)}</div>
    ${v.substats.map((s, i) => `<div class="ot-sub">${iconeAtributo(s.type)}<span>${esc(nomeDoTipo(s.type))}</span><b>${num(Number(s.value) || 0)}${pct(s.type)}</b><i${s.gema ? ` class="gema" title="${esc(t("Trocado com gema", "Changed with a gem"))}"` : ""} aria-hidden="true">${"●".repeat(Math.min(6, n[i] || 0))}</i></div>`).join("")}
    <div class="ot-peca-pe"><span>${esc(t("Pontos da peça", "Gear score"))}</span><b>${Math.round(M.pontosDaPeca(p, reforjar))}</b></div>
    <div class="ot-peca-dono">${dono?.icone ? `<img src="${esc(dono.icone)}" alt="" width="20" height="20" loading="lazy">` : ""}<span>${esc(minha ? t("já está com ele", "already worn") : donoNome || t("livre", "free"))}</span>${comAcoes ? `<button type="button" data-excluir="${esc(p.id)}" title="${esc(t("Não usar esta peça neste personagem", "Don't use this piece on this hero"))}">${esc(t("não usar", "exclude"))}</button>` : ""}</div>
  </article>`;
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
    for (const [obj, campos] of est.desfazer.antes.reverse()) Object.assign(obj, campos);
    est.desfazer = null;
    mostrarToast(t("Desfeito: as peças voltaram para quem estava com elas.", "Undone: the gear went back to whoever had it."), 4000);
  } else {
    const build = est.escolhida.build, vivas = new Map((est.itens || []).map(i => [String(i.id), i])), novas = build.itens.map(i => vivas.get(String(i.id)));
    if (novas.some(i => !i)) { mostrarToast(t("Esta build tem peças que não estão mais no seu inventário.", "This build has gear that is no longer in your inventory."), 5000); return; }
    const copia = copiaAtual(), antes = [], ids = novas.map(i => String(i.id)), entram = new Set(ids);
    const mudar = (obj, campos) => { antes.push([obj, Object.fromEntries(Object.keys(campos).map(k => [k, obj[k]]))]); Object.assign(obj, campos); };
    for (const p of Object.values(M.vestidas(lerPedido()).equipadas)) if (!entram.has(String(p.id))) mudar(p, { equipadoPor: null, equippedById: "" });
    for (const p of novas) mudar(p, { equipadoPor: est.heroi.nome, equippedById: copia?.id || "" });
    for (const h of Object.values(est.herois || {})) for (const c of h.copias || []) {
      if (c === copia) mudar(c, { equipados: ids });
      else if (c.equipados?.some(id => entram.has(String(id)))) mudar(c, { equipados: c.equipados.filter(id => !entram.has(String(id))) });
    }
    est.desfazer = { build, antes };
    mostrarToast(t("Peças marcadas como deste personagem aqui no site. No jogo você ainda precisa trocar.", "Gear marked as worn by this hero here on the site. You still need to change it in the game."), 5500);
  }
  gravarInventario();
  mostrarInventario();
  montarCopias();
  montarProtegidos([...el("otim-proteger-herois").selectedOptions].map(o => o.value));
  depoisDeCarregar();
  if (valia) est.busca.assinatura = assinatura();   // a lista continua valendo: só mudou quem veste o quê
  atualizarPrevia();
}

/** Metas a partir da média das builds dos jogadores, com folga para caber no inventário. */
async function preencherMedias() {
  if (!est.heroi) { el("otim-heroi-busca").focus(); return; }
  const h = est.heroi, chave = est.chave, base = baseDoHeroi(), botao = el("otim-btn-medias");
  botao.disabled = true;
  const linhas = await carregarBuildsSeNecessario(h.nome);
  botao.disabled = false;
  if (est.chave !== chave || !base) return;   // trocou de personagem ou de cópia enquanto carregava
  if (!linhas) { mostrarToast(t("Não deu para carregar as builds médias agora. Tente de novo.", "Could not load the average builds now. Try again."), 4500); return; }
  if (!linhas.length) { mostrarToast(t("Ainda não há builds médias deste personagem.", "There are no average builds for this hero yet."), 4500); return; }
  const media = c => linhas.reduce((a, l) => a + (l[c] || 0), 0) / linhas.length;
  // Só vira meta o atributo em que os jogadores investem: a arma, o elmo e a
  // armadura já dão um tanto fixo que não diz nada sobre a build.
  const investe = {
    atk: m => (m - 525) / base.atk >= 1.7, hp: m => (m - 2835) / base.hp >= 1.7, def: m => (m - 310) / base.def >= 1.7, spd: m => m >= base.spd + 50,
    chc: m => m >= 70, chd: m => m >= 230, eff: m => m >= base.eff + 45, efr: m => m >= base.efr + 80,
  };
  for (const e of camposDeFiltro()) e.value = "";
  for (const c of Object.keys(investe)) {
    const m = c === "chc" ? Math.min(100, media(c)) : media(c), passo = c === "hp" ? 500 : c === "atk" || c === "def" ? 50 : 5;
    if (investe[c](m)) el(`filtro-${c}-min`).value = Math.floor(m * (c === "spd" ? 0.95 : 0.9) / passo) * passo;
  }
  const combos = new Map();
  for (const l of linhas) {
    const sets = (l.sets || []).filter(s => est.conjuntos.has(s.key)).flatMap(s => Array(Math.floor(s.pieces / est.conjuntos.get(s.key).pecas)).fill(s.key)).sort((a, b) => est.conjuntos.get(b).pecas - est.conjuntos.get(a).pecas || a.localeCompare(b));
    if (sets.length) combos.set(sets.join(), (combos.get(sets.join()) || 0) + 1);
  }
  const usado = [...combos].sort((a, b) => b[1] - a[1])[0]?.[0].split(",") || [];
  [1, 2, 3].forEach(n => { el("otim-conjunto-" + n).value = usado[n - 1] || ""; });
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

function salvarBuild() {
  const build = est.escolhida.build, pecas = build.itens.map(i => String(i.id)).join(), lista = lerSalvas(), copia = copiaAtual()?.id || "";
  if (lista.some(s => s.heroi === est.heroi.nome && (s.copia ?? copia) === copia && s.itens.map(i => String(i.id)).join() === pecas)) { mostrarToast(t("Essa build já está salva.", "That build is already saved.")); return; }
  // guarda as peças inteiras: a build continua legível mesmo com outro inventário
  if (gravarSalvas([{ heroi: est.heroi.nome, copia, quando: Date.now(), itens: build.itens, stats: build.stats, reforjar: build.reforjar }, ...lista])) {
    mostrarToast(t("Build salva neste navegador.", "Build saved in this browser."));
  }
}
function desenharSalvas() {
  const lista = lerSalvas(), meu = est.heroi?.nome;
  const linhas = lista.map((s, i) => ({ s, i })).sort((a, b) => (b.s.heroi === meu) - (a.s.heroi === meu) || a.i - b.i);
  el("otim-salvas-lista").innerHTML = linhas.map(({ s, i }) => {
    const h = heroisPorNomeOtim(s.heroi);
    return `<div class="ot-salva"><img src="${esc(h?.icone || HEROI_FALLBACK_SVG)}" data-reserva="${HEROI_FALLBACK_SVG}" alt="" width="42" height="42"><div><strong>${esc(ferNomeHeroi(s.heroi))}</strong> <span>${(s.stats?.conjuntos || []).map(iconeSet).join("")}</span><small>${Object.keys(ATRIBUTOS).map(c => `${iconeAtributo(ATRIBUTOS[c][0])}${num(s.stats?.[c] || 0)}`).join(" ")}</small><small>${esc(new Date(s.quando).toLocaleDateString(ehIngles() ? "en-US" : "pt-BR"))}</small></div><button type="button" data-ver="${i}">${esc(t("Ver", "View"))}</button><button type="button" data-apagar="${i}">${esc(t("Apagar", "Delete"))}</button></div>`;
  }).join("") || `<p class="ot-dica">${esc(t("Nenhuma ainda. Escolha uma build da lista e clique em Salvar.", "None yet. Pick a build from the list and click Save."))}</p>`;
}
function verSalva(s) {
  const h = heroisPorNomeOtim(s.heroi);
  if (!h) return;
  escolherHeroi(h);
  // os bônus são de cada cópia: abre na mesma em que a build foi salva
  const seletor = el("otim-copia");
  if (s.copia && s.copia !== seletor.value && [...seletor.options].some(o => o.value === s.copia)) { seletor.value = s.copia; mudouCopia(); }
  const vivas = new Map((est.itens || []).map(i => [String(i.id), i])), itens = s.itens.map(i => vivas.get(String(i.id)) || i);
  const stats = M.statsDaBuild(M.contexto(baseDoHeroi(), est.opcoes.conjuntos, lerBonus()), itens, s.reforjar);
  est.escolhida = { build: { itens, stats, reforjar: s.reforjar }, fixa: true };
  desenharTabela();
  mostrarEscolhida();
  el("otim-dialogo-salvas").close();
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
  agendaMudanca = setTimeout(() => { salvarEscolhas(); if (!buscando()) atualizarPrevia(); }, 150);
}

/** Outra cópia do mesmo personagem. A chave ainda é a da anterior: guarda antes de trocar. */
function mudouCopia() {
  salvarEscolhas();
  cancelarBusca(false);
  limparResultado();
  carregarEscolhas();
  atualizarPrevia();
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
    else if (alvo.id !== "otim-heroi-busca") mudouAlgo();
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

  const limpar = (id, seletor) => el(id).addEventListener("click", () => { seletor(); mudouAlgo(); });
  const vazios = caixa => el(caixa).querySelectorAll("input").forEach(e => { e.value = ""; });
  limpar("otim-limpar-filtros", () => vazios("otim-filtros-grid"));
  limpar("otim-limpar-metricas", () => vazios("otim-metricas-grid"));
  limpar("otim-limpar-mains", () => {
    for (const id of ["otim-main-necklace", "otim-main-ring", "otim-main-boot", "otim-banidos"]) for (const o of el(id).options) o.selected = false;
    [1, 2, 3].forEach(n => { el("otim-conjunto-" + n).value = ""; });
  });
  limpar("otim-btn-limpar", () => { porCampos({}); est.excluidas.clear(); est.filtro = null; if (est.lista.length) arrumarLista(); mostrarBotoes(); });
  limpar("otim-excluidas", () => { est.excluidas.clear(); if (est.lista.length) arrumarLista(); });

  el("otim-btn-calcular").addEventListener("click", buscar);
  el("otim-btn-barra").addEventListener("click", () => buscando() ? pausar() : buscar());
  el("otim-btn-cancelar").addEventListener("click", pausar);
  el("otim-btn-continuar").addEventListener("click", continuar);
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

  const bonus = el("otim-dialogo-bonus"), salvas = el("otim-dialogo-salvas");
  el("otim-btn-bonus").addEventListener("click", () => bonus.showModal());
  bonus.addEventListener("input", e => { e.target.dataset.editado = "1"; mudouAlgo(); });
  el("otim-btn-salvas").addEventListener("click", () => { desenharSalvas(); salvas.showModal(); });
  salvas.addEventListener("click", e => {
    const ver = e.target.closest("[data-ver]"), apagar = e.target.closest("[data-apagar]"), lista = lerSalvas();
    if (ver) verSalva(lista[ver.dataset.ver]);
    if (apagar) { lista.splice(Number(apagar.dataset.apagar), 1); gravarSalvas(lista); desenharSalvas(); }
  });
  for (const d of [bonus, salvas]) d.addEventListener("click", e => { if (e.target === d || e.target.closest(".ot-fechar")) d.close(); });
}

window.carregarOtimizador = carregarOtimizador;
window.otimRedesenharIdioma = redesenharIdioma;
window.otimCancelarBusca = () => { salvarEscolhas(); cancelarBusca(true); };
})();
