"use strict";

// Read-only equipment browser. It shares Samuh's snapshot and embedded images.
window.SamuhEquipamentos = (() => {
  const $ = id => document.getElementById(id);
  const active = () => guia === "samuh-equipamentos";
  const en = () => window.idioma === "en";
  const normalize = value => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const ranks = {Normal:0,Good:1,Rare:2,Heroic:3,Epic:4};
  const statNames = {
    att:["Ataque fixo","Flat attack"], att_rate:["Ataque %","Attack %"],
    max_hp:["Vida fixa","Flat health"], max_hp_rate:["Vida %","Health %"],
    def:["Defesa fixa","Flat defense"], def_rate:["Defesa %","Defense %"],
    speed:["Velocidade","Speed"], cri:["Chance crítica","Crit chance"],
    cri_dmg:["Dano crítico","Crit damage"], acc:["Eficácia","Effectiveness"], res:["Resistência","Effect resistance"],
  };
  const itemOrders = {level:["Nível","Level"],enhance:["Aprimoramento","Enhancement"],quality:["Raridade","Rarity"],recent:["Mais recentes","Most recent"]};
  const DAY = 86400000;
  // Stat filters: one main stat and up to four substats, in any roll position.
  const STAT_FILTERS = ["inventario-atributo-principal","inventario-subatributo-1","inventario-subatributo-2","inventario-subatributo-3","inventario-subatributo-4"];
  let api, snapshot, items = [], filtered = [], selected = "", type = "", limit = 56, request = 0, timer;
  let sets = new Map();
  let ordered = new Map(), byKey = new Map(), cards = new Map(), visible = [];
  let modelLanguage, filterSignature = "", detailKey = null, generation = 0;
  let setKeys = [], grades = [], viewInitialized = false;
  // "Recentes" uses the day each item was obtained (`obtido_em`, from the game's
  // creation stamp). Older snapshots have no dates: the sort and filter hide.
  let hasDates = false, importDay = 0;
  const t = (pt, english) => api.ui.texto(pt, english);
  const node = (tag, cls, text) => api.ui.el(tag, cls, text);
  function allIcon(className) {
    const icon = node("img", className);
    icon.src = "/static/inventory-all.svg"; icon.alt = "";
    icon.width = 27; icon.height = 27; icon.decoding = "async";
    return icon;
  }
  const setName = key => {
    const set = sets.get(key);
    return set ? (en() ? set.nome_en : window.nomeConjuntoPT?.(key, set.nome) || set.nome) : key;
  };

  function index(data) {
    sets = new Map();
    for (const set of data.conjuntos_equipamentos || []) sets.set(set.chave,set);
    const assigned = [];
    for (const [code, hero] of Object.entries(data.personagens)) {
      for (const [copyIndex, copy] of (hero.copias || []).entries()) {
        for (const set of copy.conjuntos || []) sets.set(set.chave, set);
        for (const [i, piece] of (copy.pecas || []).entries()) assigned.push({...piece,
          key:`${code}:${copyIndex}:${i}`, owner:hero.nome, copy:copyIndex+1});
      }
    }
    // New imports can include free items. Older public snapshots keep their
    // complete list of linked gear without inventing missing inventory entries.
    const list = Array.isArray(data.equipamentos) ? data.equipamentos.map((p,i) => ({...p,
      key:`item:${i}`, position:i, owner:p.portador?.nome || "", copy:p.portador?.copia || 0})) : assigned;
    return list.filter(p => api.ui.slots.includes(p.slot) && p.main_stat && Array.isArray(p.substats));
  }

  function prepareModel(dataChanged) {
    if (dataChanged) {
      snapshot = api.dados; items = index(snapshot);
      byKey = new Map(items.map(piece => [piece.key, piece]));
      for (const piece of items) {
        piece.subTypes = new Set(piece.substats.map(stat => stat.type));
        piece.equipped = !!(piece.equipado ?? piece.owner);
        const obtained = /^\d{4}-\d{2}-\d{2}$/.test(piece.obtido_em || "") ? Date.parse(piece.obtido_em + "T00:00:00Z") / DAY : NaN;
        piece.obtainedDay = Number.isFinite(obtained) ? obtained : null;
      }
      const days = items.map(piece => piece.obtainedDay).filter(day => day !== null);
      hasDates = days.length > 0;
      // The window counts back from the import, not from today: the snapshot
      // is a still picture, and "last 7 days" must not empty out over time.
      const imported = Date.parse(snapshot.importado_em || "");
      importDay = Number.isFinite(imported) ? Math.floor(imported / DAY) : hasDates ? Math.max(...days) : 0;
      ordered.clear();
    }
    // Search text and translated labels belong to the snapshot and language,
    // not to each keystroke. Sorting is independent of the current filters.
    const owners = new Map();
    for (const piece of items) {
      if (!owners.has(piece.owner)) owners.set(piece.owner, api.ui.nomeTela(piece.owner));
      piece.ownerLabel = owners.get(piece.owner);
      // A stat typed in the search matches substats only; the main stat has its own filter.
      piece.search = normalize([piece.owner, piece.ownerLabel, setName(piece.set),
        api.ui.nomesSlot[piece.slot].join(" "), piece.nome || "",
        ...piece.substats.map(stat => api.ui.nomeStat(stat.type))].join(" "));
    }
    setKeys = [...new Set(items.map(piece => piece.set))].sort((a,b) => setName(a).localeCompare(setName(b)));
    const availableGrades = new Set(items.map(piece => piece.grade));
    grades = Object.keys(ranks).reverse().filter(rank => availableGrades.has(rank));
    modelLanguage = en(); generation++; cards.clear(); visible = []; filterSignature = ""; detailKey = null;
  }

  function options(select, values, label) {
    const previous = select.value;
    select.replaceChildren(node("option", "", t("Todos", "All")));
    select.firstChild.value = "";
    for (const key of values) {
      const option = node("option", "", label(key)); option.value = key; select.append(option);
    }
    select.value = values.includes(previous) ? previous : "";
  }

  function sortOptions() {
    const select = $("inventario-ordem"), previous = select.value;
    select.replaceChildren(...Object.entries(itemOrders).filter(([key]) => key !== "recent" || hasDates).map(([key,names]) => {
      const option = node("option","",names[en()?1:0]); option.value = key; return option;
    }));
    select.value = [...select.options].some(option => option.value === previous) ? previous : "level";
  }

  function statOptions() {
    for (const id of STAT_FILTERS) {
      const select = $(id), previous = select.value;
      select.replaceChildren(node("option","",t("Qualquer","Any")), ...Object.entries(statNames).map(([key,names]) => {
        const option = node("option","",names[en()?1:0]); option.value = key; return option;
      }));
      select.firstChild.value = "";
      select.value = Object.hasOwn(statNames,previous) ? previous : "";
    }
    lockStats();
  }

  // The game never repeats a stat on one item, main stat included, so a stat
  // picked in one box is unavailable in the others instead of emptying the grid.
  function lockStats() {
    const chosen = STAT_FILTERS.map(id => $(id).value);
    STAT_FILTERS.forEach((id,i) => {
      for (const option of $(id).options) option.disabled = !!option.value && chosen.some((value,j) => j !== i && value === option.value);
    });
  }

  function closeSetPicker(focus = false) {
    $("inventario-conjunto-lista").hidden = true;
    $("inventario-conjunto-botao").setAttribute("aria-expanded", "false");
    if (focus) $("inventario-conjunto-botao").focus();
  }

  function updateSetPicker() {
    const key = $("inventario-conjunto").value;
    const caption = $("inventario-conjunto-valor");
    caption.replaceChildren();
    const icon = key ? api.ui.iconeConjunto(key, "inventario-conjunto-icone") : allIcon("inventario-conjunto-icone inventario-conjunto-todos");
    if (icon) caption.append(icon);
    caption.append(node("span", "", key ? setName(key) : t("Todos", "All")));
    for (const option of $("inventario-conjunto-lista").children) option.setAttribute("aria-selected", String(option.dataset.set === key));
  }

  function setPicker() {
    options($("inventario-conjunto"), setKeys, setName);
    const choices = ["", ...setKeys].map(key => {
      const option = api.ui.botao("", "inventario-conjunto-opcao", () => {
        $("inventario-conjunto").value = key;
        updateSetPicker(); closeSetPicker(true); filter();
      });
      option.dataset.set = key; option.setAttribute("role", "option"); option.tabIndex = -1;
      const icon = key ? api.ui.iconeConjunto(key, "inventario-conjunto-icone") : allIcon("inventario-conjunto-icone inventario-conjunto-todos");
      if (icon) option.append(icon);
      option.append(node("span", "", key ? setName(key) : t("Todos", "All")));
      return option;
    });
    $("inventario-conjunto-lista").replaceChildren(...choices);
    closeSetPicker(); updateSetPicker();
  }

  function openSetPicker() {
    $("inventario-conjunto-lista").hidden = false;
    $("inventario-conjunto-botao").setAttribute("aria-expanded", "true");
    $("inventario-conjunto-lista").querySelector('[aria-selected="true"]')?.focus();
  }

  function toolbar() {
    const buttons = ["", ...api.ui.slots].map(slot => {
      const label = slot ? api.ui.nomesSlot[slot][en()?1:0] : t("Todos", "All");
      const button = api.ui.botao("", "inventario-tipo", () => {
        if (type === slot) return;
        type = slot;
        for (const tab of $("inventario-tipos").children) tab.setAttribute("aria-pressed", String(tab.dataset.slot === type));
        filter();
      });
      button.dataset.slot = slot; button.title = label; button.setAttribute("aria-label", label);
      button.setAttribute("aria-pressed", String(type === slot));
      if (slot) button.append(api.ui.marcaSlot(slot, "inventario-tipo-icone"));
      else button.append(allIcon("inventario-todos"));
      button.append(node("span", "inventario-tipo-nome", label));
      return button;
    });
    $("inventario-tipos").replaceChildren(...buttons);
  }

  function sortedItems(order) {
    if (!Object.hasOwn(itemOrders,order) || (order === "recent" && !hasDates)) order = "level";
    if (order === "recent" && !ordered.has(order)) {
      // Same day: the later entry in the export came later (the extractor
      // lists items by in-game id, which grows with every new item).
      ordered.set(order,[...items].sort((a,b) => (b.obtainedDay ?? -1)-(a.obtainedDay ?? -1) || (b.position ?? 0)-(a.position ?? 0) || a.key.localeCompare(b.key)));
    }
    // Sort on first use, then reuse across slots and filters. A fresh snapshot
    // invalidates this cache; changing language does not change numeric order.
    if (!ordered.has(order)) {
      const metric = piece => order === "quality" ? ranks[piece.grade] ?? -1 : Number(piece[order]);
      ordered.set(order,[...items].sort((a,b) => metric(b)-metric(a) || Number(b.enhance)-Number(a.enhance) || a.key.localeCompare(b.key)));
    }
    return ordered.get(order);
  }

  const dateLabel = day => new Date(day * DAY).toLocaleDateString(en() ? "en-US" : "pt-BR", {timeZone:"UTC", day:"2-digit", month:"2-digit", year:"numeric"});

  function sortSummary(order, recent) {
    const hint = $("inventario-criterio");
    if (!hint) return;
    const parts = [];
    if (recent) parts.push(t(`Obtidas nos ${recent} dias até a importação de ${dateLabel(importDay)}.`,`Obtained in the ${recent} days up to the ${dateLabel(importDay)} import.`));
    else if (order === "recent") parts.push(t(`Mais recentes primeiro, pela data de obtenção · importação de ${dateLabel(importDay)}.`,`Most recent first, by date obtained · imported ${dateLabel(importDay)}.`));
    hint.hidden = !parts.length;
    hint.textContent = parts.join(" ");
  }

  function filter(preserveView = false) {
    clearTimeout(timer);
    if (!api || !active()) return;
    const tokens = normalize($("inventario-busca").value).trim().split(/\s+/).filter(Boolean);
    const set = $("inventario-conjunto").value, rank = $("inventario-grau").value, location = $("inventario-local").value;
    const order = $("inventario-ordem").value;
    const recent = hasDates ? Number($("inventario-recentes").value) || 0 : 0, since = importDay - recent + 1;
    const [main, ...subs] = STAT_FILTERS.map(id => $(id).value);
    const wanted = subs.filter(Boolean);
    const signature = JSON.stringify([type, set, rank, location, order, recent, main, wanted, tokens]);
    if (signature === filterSignature) return;
    filterSignature = signature;
    sortSummary(order, recent);
    filtered = sortedItems(order).filter(piece => {
      return (!type || piece.slot === type) && (!set || piece.set === set) && (!rank || piece.grade === rank)
        && (!location || (location === "equipped" ? piece.equipped : !piece.equipped))
        && (!recent || (piece.obtainedDay !== null && piece.obtainedDay >= since))
        && (!main || piece.main_stat.type === main) && wanted.every(stat => piece.subTypes.has(stat))
        && tokens.every(token => piece.search.includes(token));
    });
    if (!preserveView) limit = 56;
    if (!filtered.slice(0,limit).some(piece => piece.key === selected)) selected = filtered[0]?.key || "";
    const scroll = preserveView ? $("inventario-grade").scrollTop : 0;
    grid(); detail(); $("inventario-grade").scrollTop = scroll;
  }

  function card(piece, cache = true) {
    if (cache && cards.has(piece.key)) {
      const button = cards.get(piece.key);
      button.setAttribute("aria-pressed", String(piece.key === selected));
      // Refresh insertion order so revisited cards survive the cache trim.
      cards.delete(piece.key); cards.set(piece.key,button);
      return button;
    }
    const button = api.ui.botao("", "inventario-item inventario-item-" + (Object.hasOwn(ranks,piece.grade) ? piece.grade.toLowerCase() : "normal"), () => choose(piece.key));
    button.dataset.key = piece.key;
    button.setAttribute("aria-pressed", String(piece.key === selected));
    button.setAttribute("aria-label", `${api.ui.nomesSlot[piece.slot][en()?1:0]}, ${api.ui.grauRotulo(piece.grade)}, ${t("nível","level")} ${piece.level}, +${piece.enhance}, ${setName(piece.set)}, ${api.ui.nomeStat(piece.main_stat.type)} ${api.ui.valorStat(piece.main_stat)}, ${piece.owner ? piece.ownerLabel : t("não equipado","unequipped")}`);
    button.append(api.ui.marcaPeca(piece.slot, piece, "inventario-item-arte"), node("span","inventario-item-nivel",String(piece.level)), node("span","inventario-item-enhance","+" + piece.enhance));
    const set = api.ui.iconeConjunto(piece.set, "inventario-item-set"); if (set) button.append(set);
    if (piece.locked === true) button.append(node("span","inventario-item-lock","🔒"));
    const footer = node("span","inventario-item-stat"), value = api.ui.valorStat(piece.main_stat);
    footer.title = `${api.ui.nomeStat(piece.main_stat.type)}: ${value}`;
    const icon = api.ui.iconeAtributo(piece.main_stat.type,"inventario-stat-icone"); if (icon) footer.append(icon);
    footer.append(node("strong","",value)); button.append(footer);
    if (piece.owner) { const owner = node("span","inventario-item-owner","●"); owner.title = piece.ownerLabel; button.append(owner); }
    if (cache) cards.set(piece.key,button);
    return button;
  }

  function trimCards() {
    const kept = new Set(visible.map(piece => piece.key));
    const maximum = Math.max(224,visible.length);
    for (const key of cards.keys()) {
      if (cards.size <= maximum) break;
      if (!kept.has(key)) cards.delete(key);
    }
  }

  function moreButton() {
    const remaining = filtered.length - visible.length;
    $("inventario-mais").hidden = remaining <= 0;
    $("inventario-mais").textContent = `${t("Carregar mais","Load more")} (${Math.min(56,Math.max(0,remaining))})`;
  }

  function grid() {
    const container = $("inventario-grade");
    const next = filtered.slice(0,limit);
    if (!next.length || next.length !== visible.length || next.some((piece,i) => piece !== visible[i])) {
      const focusKey = container.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      container.replaceChildren(...next.map(piece => card(piece)));
      if (!filtered.length) container.append(node("p","inventario-vazio",t("Nenhuma peça corresponde aos filtros.","No items match these filters.")));
      visible = next; trimCards();
      if (focusKey) cards.get(focusKey)?.isConnected && cards.get(focusKey).focus({preventScroll:true});
    }
    // A retained selection may change even if the visible result is identical.
    const pressed = container.querySelector('[aria-pressed="true"]');
    if (pressed && pressed.dataset.key !== selected) pressed.setAttribute("aria-pressed","false");
    const chosen = cards.get(selected); if (chosen?.isConnected && chosen.getAttribute("aria-pressed") !== "true") chosen.setAttribute("aria-pressed","true");
    moreButton();
    $("inventario-contagem").textContent = `${api.ui.numero(filtered.length)} / ${api.ui.numero(items.length)} ${t("peças","items")}`;
  }

  function choose(key) {
    if (selected === key || !byKey.has(key)) return;
    cards.get(selected)?.setAttribute("aria-pressed", "false");
    selected = key;
    cards.get(selected)?.setAttribute("aria-pressed", "true");
    detail();
  }

  function detail() {
    const stamp = `${generation}:${selected}`;
    if (detailKey === stamp) return;
    detailKey = stamp;
    const container = $("inventario-detalhe"); container.replaceChildren();
    const piece = byKey.get(selected);
    if (!piece) { delete container.dataset.key; container.append(node("p","inventario-vazio",t("Selecione uma peça para conferir os atributos.","Select an item to inspect its stats."))); return; }
    container.dataset.key = piece.key;
    const header = node("header","inventario-ficha-cab");
    const thumbnail = card(piece,false); thumbnail.tabIndex = -1; thumbnail.onclick = null; thumbnail.removeAttribute("aria-pressed");
    thumbnail.setAttribute("aria-hidden","true"); header.append(thumbnail);
    const titles = node("div","inventario-ficha-titulos");
    titles.append(node("span","inventario-ficha-grau",api.ui.grauRotulo(piece.grade)), node("h3","",piece.nome || api.ui.nomesSlot[piece.slot][en()?1:0]), node("p","",`${t("Nv.","Lv.")} ${piece.level} · +${piece.enhance}`));
    if (piece.obtainedDay !== null) titles.append(node("p","inventario-ficha-obtida",`${t("Obtida em","Obtained on")} ${dateLabel(piece.obtainedDay)}`));
    header.append(titles); container.append(header);
    const primary = node("div","inventario-principal"); primary.append(node("span","",api.ui.nomeStat(piece.main_stat.type)),node("strong","",api.ui.valorStat(piece.main_stat))); container.append(primary);
    const subs = node("dl","inventario-substats"); for (const sub of piece.substats) subs.append(api.ui.linhaAtributo(sub)); container.append(subs);
    container.append(api.ui.historicoPeca(piece));
    if (Number.isFinite(piece.pontuacao)) { const score = node("div","inventario-score"); score.append(node("span","",t("Pontos de Equipamento","Equipment score")),node("strong","",api.ui.numero(piece.pontuacao))); container.append(score); }
    const set = node("div","inventario-ficha-set"); const icon = api.ui.iconeConjunto(piece.set,"inventario-ficha-set-icone"); if (icon) set.append(icon);
    set.append(node("strong","",`${t("Conjunto de","Set:")} ${setName(piece.set)}`)); container.append(set);
    const owner = node("div","inventario-ficha-owner");
    owner.append(node("span","",t("Equipado em","Equipped on")));
    const identity = node("div", "inventario-portador");
    const portrait = piece.owner ? api.ui.retratoHeroi(piece.owner, "inventario-portador-retrato") : null;
    if (portrait) identity.append(portrait);
    identity.append(node("strong","",piece.owner ? `${piece.ownerLabel}${piece.copy > 1 ? " · " + t("Cópia","Copy") + " " + piece.copy : ""}` : piece.equipado ? t("Portador não identificado","Unidentified owner") : t("Não equipado","Unequipped")));
    owner.append(identity);
    container.append(owner);
    container.append(node("p","inventario-ficha-nota",t("Consulte os atributos e compare as peças usando os filtros.","Inspect stats and compare items using the filters.")));
  }

  async function mostrar() {
    clearTimeout(timer); closeSetPicker();
    const current = ++request;
    $("inventario-estado").hidden = viewInitialized; $("inventario-estado").textContent = en() ? "Loading equipment…" : "Carregando equipamentos…";
    $("inventario-conteudo").hidden = !viewInitialized;
    try {
      api = await window.Samuh.inventario();
      if (current !== request || !active()) return;
      const dataChanged = snapshot !== api.dados;
      if (dataChanged || modelLanguage !== en()) {
        prepareModel(dataChanged); toolbar(); setPicker(); sortOptions(); statOptions(); options($("inventario-grau"),grades,api.ui.grauRotulo);
        $("inventario-recentes-campo").hidden = !hasDates; if (!hasDates) $("inventario-recentes").value = "";
      }
      filter(viewInitialized && !dataChanged);
      $("inventario-cobertura").textContent = Array.isArray(snapshot.equipamentos)
        ? t("Equipamentos presentes no arquivo importado do Samuh.","Equipment present in Samuh's imported file.")
        : t("Este arquivo contém apenas peças vinculadas aos personagens. Itens livres não estão disponíveis.","This file contains only gear linked to heroes. Unequipped items are unavailable.");
      viewInitialized = true; $("inventario-estado").hidden = true; $("inventario-conteudo").hidden = false;
    } catch {
      if (current !== request || !active()) return;
      $("inventario-estado").hidden = false;
      $("inventario-estado").replaceChildren(document.createTextNode(en()?"Could not load equipment. ":"Não foi possível carregar os equipamentos. "));
      const retry = document.createElement("button"); retry.type="button"; retry.textContent=en()?"Try again":"Tentar novamente"; retry.onclick=mostrar; $("inventario-estado").append(retry);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    for (const id of ["inventario-ordem","inventario-grau","inventario-local","inventario-recentes"]) $(id).addEventListener("change",()=>filter());
    for (const id of STAT_FILTERS) $(id).addEventListener("change",()=>{lockStats();filter();});
    $("inventario-conjunto").addEventListener("change",()=>{updateSetPicker();filter();});
    $("inventario-conjunto-botao").onclick=()=>$("inventario-conjunto-lista").hidden ? openSetPicker() : closeSetPicker();
    $("inventario-conjunto-botao").addEventListener("keydown",event=>{
      if (["ArrowDown","ArrowUp"].includes(event.key)) { event.preventDefault(); openSetPicker(); }
    });
    $("inventario-conjunto-lista").addEventListener("keydown",event=>{
      if (event.key === "Escape") { event.preventDefault(); closeSetPicker(true); return; }
      if (event.key === "Tab") { closeSetPicker(true); return; }
      const choices = [...$("inventario-conjunto-lista").children];
      const position = choices.indexOf(document.activeElement);
      const next = {ArrowDown:Math.min(position+1,choices.length-1),ArrowUp:Math.max(position-1,0),Home:0,End:choices.length-1}[event.key];
      if (next !== undefined) { event.preventDefault(); choices[next]?.focus(); }
    });
    document.addEventListener("pointerdown",event=>{if(!$("inventario-conjunto-picker").contains(event.target))closeSetPicker();});
    $("inventario-conjunto-picker").addEventListener("focusout",event=>{if(!$("inventario-conjunto-picker").contains(event.relatedTarget))closeSetPicker();});
    $("inventario-busca").addEventListener("input",()=>{clearTimeout(timer);timer=setTimeout(()=>filter(),120);});
    $("inventario-limpar").onclick=()=>{type="";$("inventario-busca").value="";for(const id of ["inventario-conjunto","inventario-grau","inventario-local","inventario-recentes",...STAT_FILTERS])$(id).value="";lockStats();toolbar();updateSetPicker();closeSetPicker();filter();};
    $("inventario-mais").onclick=()=>{
      if (!api || !active()) return;
      const next = filtered.slice(visible.length,limit+56); limit+=56;
      $("inventario-grade").append(...next.map(piece=>card(piece))); visible.push(...next); trimCards(); moreButton();
    };
    $("inventario-grade").addEventListener("keydown",event=>{
      const button=event.target.closest("button[data-key]"); if(!button)return;
      const buttons=[...$("inventario-grade").querySelectorAll("button")];
      const columns=getComputedStyle($("inventario-grade")).gridTemplateColumns.split(" ").length;
      const delta={ArrowRight:1,ArrowLeft:-1,ArrowDown:columns,ArrowUp:-columns}[event.key];
      if(delta===undefined)return;event.preventDefault();const next=buttons[Math.max(0,Math.min(buttons.length-1,buttons.indexOf(button)+delta))];next.focus();choose(next.dataset.key);
    });
  });
  return {mostrar};
})();
