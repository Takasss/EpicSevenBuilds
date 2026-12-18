"use strict";

// Aba pública de um snapshot importado. Cada cópia mantém suas próprias seis peças.
window.Samuh = (() => {
  const $s = id => document.getElementById(id);
  const painel = $s("painel-samuh");
  const dono = painel.dataset.owner || "Samuh";
  const fonteSnapshot = painel.dataset.snapshotUrl || "/static/samuh-builds.json";
  const en = () => window.idioma === "en";
  const texto = (pt, ingles) => en() ? ingles : pt;
  const norm = v => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const slots = ["Weapon", "Helm", "Armor", "Necklace", "Ring", "Boot"];
  const nomesSlot = {Weapon:["Arma","Weapon"],Helm:["Elmo","Helmet"],Armor:["Armadura","Armor"],Necklace:["Colar","Necklace"],Ring:["Anel","Ring"],Boot:["Botas","Boots"]};
  const simbolos = {Weapon:"⚔",Helm:"♜",Armor:"◇",Necklace:"♧",Ring:"◉",Boot:"➤"};
  const nomesStat = {
    att:["Ataque","Attack"],att_rate:["Ataque","Attack"],def:["Defesa","Defense"],def_rate:["Defesa","Defense"],
    max_hp:["Vida","Health"],max_hp_rate:["Vida","Health"],speed:["Velocidade","Speed"],
    cri:["Chance crítica","Crit chance"],cri_dmg:["Dano crítico","Crit damage"],acc:["Eficácia","Effectiveness"],res:["Resistência","Effect resistance"],
    coop:["Chance Atq em Dupla","Dual attack chance"],
  };
  const percentual = new Set(["att_rate","def_rate","max_hp_rate","cri","cri_dmg","acc","res","coop"]);
  const cores = {fire:"#e2705f",ice:"#69b6ee",wind:"#72bc8d",light:"#e3c967",dark:"#bf9aef",aether:"#d3b0ee"};
  const elementos = {fire:["Fogo","Fire"],ice:["Gelo","Ice"],wind:["Terra","Earth"],light:["Luz","Light"],dark:["Trevas","Dark"],aether:["Éter","Aether"]};
  const classes = {warrior:["Guerreiro","Warrior"],knight:["Cavaleiro","Knight"],assassin:["Ladrão","Thief"],ranger:["Atirador","Ranger"],mage:["Mago","Mage"],manauser:["Tecelão de Almas","Soul Weaver"]};
  const graus = {Epic:["Épico","Epic"],Heroic:["Heroico","Heroic"],Rare:["Raro","Rare"],Good:["Bom","Good"],Normal:["Comum","Normal"]};
  const signos = {ram:["Áries","Aries"],bull:["Touro","Taurus"],twins:["Gêmeos","Gemini"],crab:["Câncer","Cancer"],
    lion:["Leão","Leo"],maiden:["Virgem","Virgo"],scales:["Libra","Libra"],scorpion:["Escorpião","Scorpio"],
    archer:["Sagitário","Sagittarius"],goat:["Capricórnio","Capricorn"],waterbearer:["Aquário","Aquarius"],fish:["Peixes","Pisces"]};
  const iconeJogo = nome => `/assets/icons/img_${nome}.webp`;
  // Ordem da ficha do jogo, e a tradução de cada campo do snapshot para o tipo
  // de atributo que `nomeStat` conhece.
  const ordemFicha = [["atk","att"],["def","def"],["hp","max_hp"],["spd","speed"],["chc","cri"],["chd","cri_dmg"],["eff","acc"],["efr","res"]];
  const fichaPercentual = new Set(["chc","chd","eff","efr"]);
  let dados = null, porNome = new Map(), carga = null, carregadoEm = 0;
  let porCodigo = new Map();
  let buscaElenco = "", elencoCache = null;
  let gradeCache = null, scrollGrade = 0, focoGrade = "";
  let selecionado = "", copiaAtual = 0, pedido = 0, filtroTimer;
  let bases = null, icones = null, abriuPeca = null;

  function el(tag, classe, conteudo) {
    const node = document.createElement(tag);
    if (classe) node.className = classe;
    if (conteudo !== undefined) node.textContent = conteudo;
    return node;
  }
  function botao(rotulo, classe, acao) {
    const b = el("button", classe, rotulo); b.type = "button"; b.onclick = acao; return b;
  }
  const formatos = Object.fromEntries(["pt-BR","en-US"].map(locale => [locale,new Intl.NumberFormat(locale,{maximumFractionDigits:2})]));
  function numero(v) { return formatos[en()?"en-US":"pt-BR"].format(Number(v)); }
  function valorStat(stat) { return numero(stat.value) + (percentual.has(stat.type) ? "%" : ""); }
  function nomeStat(tipo) { return (nomesStat[tipo] || [tipo,tipo])[en()?1:0]; }
  function heroi(nome) { return (window.herois || []).find(h => h.nome === nome); }
  // Nome para MOSTRAR no idioma da tela. O inglês (`h.nome`) segue como chave de
  // tudo — endereço, `data-nome`, `porNome`, `selecionado` —; só o texto muda.
  // Lido na hora da chamada: este arquivo carrega antes do public.js, que é quem
  // define `window.nomeHeroi`.
  function nomeTela(nome) { return (window.nomeHeroi || (n => n || ""))(nome); }
  // Mesmo critério da lista de Builds (`correspondeBusca`, do public.js): acha
  // pelo nome em inglês, em português ou por apelido, sem acento e em qualquer
  // ordem de palavras, seja qual for o idioma da tela.
  function casaBusca(termo, h) {
    if (typeof window.correspondeBusca === "function") return window.correspondeBusca(termo, h.nome, h.nome_pt, h.apelidos);
    const q = norm(termo).trim();
    return !q || norm([h.nome, h.nome_pt, h.apelidos].join(" ")).includes(q);
  }
  function foto(meta, classe) {
    const img = el("img", classe);
    img.src = meta.icone; img.alt = ""; img.width = 96; img.height = 96;
    img.loading = "lazy"; img.decoding = "async";
    img.onerror = () => { img.style.visibility = "hidden"; };
    return img;
  }
  function retratoHeroi(nome, classe) {
    const meta = heroi(nome);
    return meta?.icone ? foto(meta, classe) : null;
  }

  async function carregarDados() {
    // Endereço com ?v= aponta sempre para o mesmo arquivo: pedir de novo a cada
    // minuto só refazia a leitura dos 4 MB e trocava o objeto, o que derrubava
    // a grade montada e devolvia a lista de Equipamentos à primeira página.
    if (dados && (fonteSnapshot.includes("?v=") || Date.now() - carregadoEm < 60000)) return dados;
    if (carga) return carga;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    carga = (async () => {
      // Com ?v= (data do arquivo, posta pela página) vale o cache: uma nova
      // importação muda a data e aparece na próxima abertura da página. Sem
      // versão, revalida, como antes.
      const r = await fetch(fonteSnapshot, {cache: fonteSnapshot.includes("?v=") ? "default" : "no-cache", signal:controller.signal});
      if (!r.ok) throw new Error("snapshot indisponível");
      const d = await r.json();
      if (d.versao !== 1 || !d.personagens || !d.resumo) throw new Error("snapshot inválido");
      dados = d;
      porNome = new Map(Object.values(d.personagens).map(h => [h.nome,h]));
      porCodigo = new Map(Object.entries(d.personagens).map(([codigo,h]) => [h.nome,codigo]));
      carregadoEm = Date.now();
      return dados;
    })().finally(() => { clearTimeout(timer); carga = null; });
    return carga;
  }

  function cabecalho() {
    const r = dados.resumo;
    $s("samuh-resumo").replaceChildren(
      el("span","samuh-metrica",`${r.personagens_com_build} ${texto("personagens com build","heroes with gear")}`),
      el("span","samuh-metrica",`${r.builds_completas} ${texto("builds completas","complete builds")}`),
      el("span","samuh-metrica",`${numero(r.equipamentos_equipados)} ${texto("peças equipadas","equipped items")}`)
    );
    const data = new Date(dados.importado_em);
    $s("samuh-data").textContent = texto("Arquivo importado em ","File imported on ") + data.toLocaleDateString(en()?"en-US":"pt-BR");
  }

  async function mostrar() {
    clearTimeout(filtroTimer);
    window.PalcoSpine.destruir();
    const meu = ++pedido;
    $s("samuh-grade-view").hidden = true;
    $s("samuh-detalhe").hidden = true;
    $s("samuh-estado").textContent = texto(`Carregando as builds do ${dono}…`,`Loading ${dono}'s builds…`);
    $s("samuh-estado").hidden = false;
    // No link direto, dados da ficha e runtime começam junto com o catálogo.
    const extras = selecionado ? carregarExtras() : null;
    if (selecionado) window.PalcoSpine.preparar();
    try {
      await Promise.all([carregarDados(), window.herois?.length ? Promise.resolve() : carregarCatalogoHerois()]);
      if (meu !== pedido || guia !== "samuh") return;
      if (!window.herois?.length) throw new Error("catálogo indisponível");
      cabecalho();
      if (selecionado && heroi(selecionado)) {
        // A ficha precisa da base de atributos, dos ícones de conjunto e do
        // manifesto de animações; a grade não precisa de nenhum dos três.
        await (extras || carregarExtras());
        if (meu !== pedido || guia !== "samuh") return;
        $s("samuh-estado").hidden = true;
        detalhe();
      } else {
        selecionado = "";
        // Os cartões mostram os ícones dos conjuntos: o JSON de ícones é
        // pequeno e, se falhar, o cartão sai só com a velocidade.
        await buscarUmaVez(fonteIcones, "/api/icones/equipamento").then(d => { icones = d; }).catch(() => {});
        if (meu !== pedido || guia !== "samuh") return;
        $s("samuh-estado").hidden = true; grade();
      }
    } catch {
      if (meu !== pedido || guia !== "samuh") return;
      $s("samuh-estado").hidden = false;
      $s("samuh-estado").replaceChildren(
        el("span","",texto("Não foi possível carregar as builds. ","Could not load the builds. ")),
        botao(texto("Tentar novamente","Try again"),"nota-retry",mostrar)
      );
    }
  }

  function grade() {
    if (!dados || !window.herois?.length || selecionado || guia !== "samuh") return;
    painel.classList.remove("samuh-ficha-aberta");
    window.PalcoSpine.destruir(); fecharPeca();
    $s("samuh-grade-view").hidden = false;
    // Esvazia a ficha: sem isso o <canvas> do personagem anterior fica guardado
    // no painel escondido e reaparece por um quadro na próxima abertura.
    $s("samuh-detalhe").replaceChildren();
    $s("samuh-detalhe").hidden = true;
    $s("samuh-voltar").hidden = true;
    $s("samuh-ir-builds").hidden = true;
    const busca = $s("samuh-busca").value;
    const elemento = $s("samuh-elemento").value;
    const disponibilidade = $s("samuh-disponibilidade").value;
    const cache = indiceDaGrade();
    const lista = cache.itens.filter(({h,equipada,completa}) =>
      casaBusca(busca,h) && (!elemento || h.elemento === elemento)
        && (!disponibilidade || (disponibilidade === "com" && equipada)
          || (disponibilidade === "completa" && completa) || (disponibilidade === "sem" && !equipada)));
    // "Ordenar por": maior primeiro; quem não tem o atributo (sem build) vai
    // para o fim, na ordem de sempre. Sem atributo escolhido, fica a ordem do
    // índice: build completa, incompleta, sem build.
    const campo = $s("samuh-ordem").value;
    if (campo) {
      const valor = item => typeof item.stats?.[campo] === "number" ? item.stats[campo] : -Infinity;
      lista.sort((a,b) => valor(b) - valor(a) || cache.itens.indexOf(a) - cache.itens.indexOf(b));
    }
    $s("samuh-contador").textContent = `${lista.length} ${texto("de","of")} ${window.herois.length} ${texto("personagens","heroes")}`;
    // Filtering moves existing cards; portraits and event handlers survive.
    // No DOM work at all when the query resolves to the same ordered list.
    const selo = campo || "spd";
    if (cache.visiveis && lista.length === cache.visiveis.length && lista.every((item,i) => item === cache.visiveis[i])) {
      for (const item of lista) atualizarSelo(item, selo);
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of lista) {
      if (!item.node) item.node = cartaoDaGrade(item);
      atualizarSelo(item, selo);
      fragment.append(item.node);
    }
    if (!lista.length) fragment.append(el("p","samuh-vazio",texto("Nenhum personagem corresponde aos filtros.","No heroes match your filters.")));
    $s("samuh-grade").replaceChildren(fragment);
    cache.visiveis = lista;
  }

  function indiceDaGrade() {
    if (gradeCache?.dados === dados && gradeCache.catalogo === window.herois && gradeCache.ingles === en()) return gradeCache;
    const itens = (window.herois || []).map(h => {
      const registro = porNome.get(h.nome);
      const copia = registro?.copias.find(c => c.pecas.length);
      return {h,registro,rotulo:nomeTela(h.nome),equipada:!!copia,
        completa:!!registro?.copias.some(c => c.completa),stats:copia?.atributos_referencia || null,node:null};
    });
    const collator = new Intl.Collator(en()?"en-US":"pt-BR");
    // Quem tem build vem primeiro: build completa, depois incompleta, e os
    // "Sem build no arquivo" no fim. Antes a ordem era só alfabética e a
    // primeira tela misturava metade de cartões vazios. A busca e o filtro
    // de disponibilidade continuam enxergando todo mundo.
    const peso = i => i.completa ? 0 : i.equipada ? 1 : 2;
    itens.sort((a,b) => peso(a) - peso(b) || collator.compare(a.rotulo,b.rotulo));
    return gradeCache = {dados,catalogo:window.herois,ingles:en(),itens,visiveis:null};
  }

  function cartaoDaGrade({h,registro,rotulo,equipada,completa}) {
      const b = botao("","samuh-heroi",() => abrir(h.nome));
      b.style.setProperty("--samuh-elemento",cores[h.elemento] || "#a78bfa");
      b.dataset.nome = h.nome;
      b.append(foto(h,"samuh-retrato"));
      if (h.elemento && cores[h.elemento]) {
        const elem = el("img","samuh-elemento-icone");
        elem.src = `/static/element-${h.elemento}.png`; elem.alt = ""; elem.width = 18; elem.height = 18;
        b.append(elem);
      }
      b.append(el("strong","samuh-heroi-nome",rotulo));
      // Resumo da build no próprio cartão: conjuntos ativos e velocidade,
      // para comparar sem abrir um por um. Usa a primeira cópia com peças.
      const copia = equipada && registro.copias.find(c => c.pecas.length);
      if (copia) b.append(resumoDoCartao(copia));
      if (!completa) {
        const disponibilidade = equipada ? texto("Build incompleta","Partial build") : texto("Sem build no arquivo","No build in file");
        b.append(el("span",`samuh-disponivel ${equipada ? "parcial" : ""}`,disponibilidade));
      }
      if (registro?.copias.length > 1) b.append(el("span","samuh-num-copias",`${registro.copias.length} ${texto("cópias","copies")}`));
      return b;
  }

  function resumoDoCartao(copia) {
    const resumo = el("span","samuh-heroi-resumo");
    const conjuntos = el("span","samuh-heroi-conjuntos");
    const nomes = [];
    for (const set of copia.conjuntos || []) {
      if (!set.ativos) continue;
      const nome = en() ? set.nome_en : (window.nomeConjuntoPT?.(set.chave,set.nome) || set.nome);
      for (let i = 0; i < set.ativos; i++) {
        nomes.push(nome);
        const icone = iconeConjunto(set.chave,"samuh-heroi-conjunto");
        if (icone) conjuntos.append(icone);
      }
    }
    if (conjuntos.childElementCount) { conjuntos.title = nomes.join(" + "); resumo.append(conjuntos); }
    const selo = el("span","samuh-heroi-vel");
    selo.hidden = true;
    resumo.append(selo);
    return resumo;
  }

  // O selo do cartão mostra o atributo pelo qual a lista está ordenada;
  // sem ordem por atributo, a velocidade. Os cartões são reaproveitados entre
  // um filtro e outro, então só o selo é refeito quando a ordem muda.
  function atualizarSelo(item, campo) {
    const selo = item.node?.querySelector(".samuh-heroi-vel");
    if (!selo || selo.dataset.campo === campo) return;
    selo.dataset.campo = campo;
    const valor = item.stats?.[campo];
    selo.hidden = typeof valor !== "number";
    if (selo.hidden) return;
    const tipo = (ordemFicha.find(([c]) => c === campo) || [campo, campo])[1];
    selo.title = nomeStat(tipo);
    const icone = iconeAtributo(tipo,"samuh-heroi-vel-icone");
    selo.replaceChildren(...(icone ? [icone] : []),
      el("strong","",fichaPercentual.has(campo) ? Number(valor).toFixed(1) + "%" : String(Math.round(valor))));
  }

  function topo() { document.querySelector("main").scrollTo({top:0,behavior:"instant"}); }
  // Para o "personagens mais procurados" do painel; a contagem e o envio são
  // do public.js, que divide o escopo global com este arquivo.
  function contarHeroi(nome) {
    if (typeof contarAberturaDeHeroi === "function") contarAberturaDeHeroi("samuh", nome);
  }
  async function abrir(nome, gravar = true) {
    if (!selecionado) { scrollGrade = document.querySelector("main").scrollTop; focoGrade = nome; }
    selecionado = nome; copiaAtual = 0;
    contarHeroi(nome);
    if (gravar) gravarEndereco();
    topo();
    await mostrar();
    if (guia !== "samuh" || selecionado !== nome) return;
    topo();
    $s("samuh-heroi-titulo")?.focus({preventScroll:true});
  }
  function voltar() {
    clearTimeout(filtroTimer);
    window.PalcoSpine.destruir(); fecharPeca();
    pedido++; selecionado = ""; copiaAtual = 0;
    $s("samuh-estado").hidden = true;
    grade(); gravarEndereco();
    document.querySelector("main").scrollTo({top:scrollGrade,behavior:"instant"});
    const cartao = gradeCache?.itens.find(item => item.h.nome === focoGrade)?.node;
    (cartao?.isConnected ? cartao : $s("samuh-busca")).focus({preventScroll:true});
  }

  // --- Recursos que só a ficha do personagem usa, buscados na primeira abertura ---
  // Nenhum deles entra no caminho da grade: quem só navega pela lista não paga
  // por nada disto.
  function buscarUmaVez(guardado, url) {
    if (guardado.valor) return Promise.resolve(guardado.valor);
    if (!guardado.carga) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      guardado.carga = fetch(url, {cache:"default", signal:controller.signal})
        .then(r => { if (!r.ok) throw new Error(url); return r.json(); })
        .then(d => { guardado.valor = d; return d; })
        .catch(() => guardado.vazio)
        .finally(() => { clearTimeout(timer); guardado.carga = null; });
    }
    return guardado.carga;
  }
  const fonteBases = {valor:null, carga:null, vazio:{}};
  const fonteIcones = {valor:null, carga:null, vazio:{conjuntos:{}, slots:{}, atributos:{}}};

  function carregarExtras() {
    return Promise.all([
      buscarUmaVez(fonteBases, "/api/herois/base").then(d => { bases = d; }),
      buscarUmaVez(fonteIcones, "/api/icones/equipamento").then(d => { icones = d; }),
      window.PalcoSpine.carregarManifesto(),
    ]);
  }


  // O diálogo vive fora de #samuh-detalhe (precisa do topo da pilha), então não
  // some sozinho quando a ficha é redesenhada: fechar é responsabilidade de quem
  // troca de tela.
  function fecharPeca() { esconderDica(); const d = $s("samuh-peca-dialogo"); if (d?.open) d.close(); }

  function abrirDialogo(corpo, rotulo) {
    const dialogo = $s("samuh-peca-dialogo");
    const fechar = botao(texto("Fechar","Close"),"samuh-ficha-fechar",() => dialogo.close());
    corpo.append(fechar);
    dialogo.setAttribute("aria-label", rotulo);
    dialogo.replaceChildren(corpo);
    abriuPeca = document.activeElement;
    esconderDica();
    window.PalcoSpine.pausar($s("samuh-detalhe").querySelector(".samuh-palco"));
    dialogo.showModal();
    fechar.focus();
  }


  function codigoDoHeroi(meta) { return meta.codigo || porCodigo.get(meta.nome) || ""; }

  // O palco em si mora no `spine-stage.js`, dividido com a aba de Builds. Aqui
  // fica só o que é desta tela: o nome das classes e a arte de reserva.
  function palcoDoHeroi(meta) {
    return window.PalcoSpine.montar({
      codigo: codigoDoHeroi(meta), arte: meta.arte || meta.icone,
      nome: nomeTela(meta.nome), prefixo: "samuh-palco", inteiro: true, expandir: ".samuh-tela",
    });
  }


  // --- Peças ---
  function grauRotulo(grau) { return (graus[grau] || [grau,grau])[en()?1:0]; }
  function nomeConjunto(chave, conjuntos) {
    const achado = (conjuntos || []).find(c => c.chave === chave);
    return achado ? (en() ? achado.nome_en : window.nomeConjuntoPT?.(chave, achado.nome) || achado.nome) : chave;
  }
  // Arte do jogo para conjunto, slot e atributo. Some sem deixar buraco quando
  // não carrega: o rótulo em texto ao lado já diz o que é.
  function imagemIcone(url, classe, reserva) {
    if (!url) return null;
    const img = el("img", classe);
    img.src = url; img.alt = ""; img.width = 28; img.height = 28;
    img.loading = "lazy"; img.decoding = "async";
    img.onerror = () => {
      if (img.dataset.tentou || !reserva) { img.style.visibility = "hidden"; return; }
      img.dataset.tentou = "1"; img.src = reserva;
    };
    return img;
  }
  function iconeConjunto(chave, classe) {
    // O espelho remoto cobre conjunto recém-lançado que ainda não tem arquivo
    // local.
    const fonte = icones && icones.conjuntos && icones.conjuntos[chave];
    return fonte ? imagemIcone(fonte.icone, classe, fonte.icone_alt) : null;
  }
  function iconeSlot(slot, classe) {
    return imagemIcone(icones && icones.slots && icones.slots[slot], classe);
  }
  function iconeAtributo(tipo, classe) {
    return imagemIcone(icones && icones.atributos && icones.atributos[tipo], classe);
  }
  // Marca do slot: a arte do jogo quando existe, o símbolo como reserva.
  function marcaSlot(slot, classe) {
    const icone = iconeSlot(slot, classe + " samuh-slot-arte");
    if (icone) return icone;
    const simbolo = el("span", classe, simbolos[slot]);
    simbolo.setAttribute("aria-hidden", "true");
    return simbolo;
  }
  function imagemPeca(peca, classe) {
    // Snapshots novos apontam para um arquivo por ícone em /static/samuh-pecas/
    // (cache de 30 dias, só baixa o que aparece); os antigos trazem o PNG embutido.
    const url = peca?.imagem && dados?.imagens?.[peca.imagem];
    return typeof url === "string" && (url.startsWith("data:image/png;base64,") || /^\/static\/samuh-pecas\/[A-Za-z0-9_]{1,128}\.png\?v=[0-9a-f]{6,64}$/.test(url))
      ? imagemIcone(url, classe + " samuh-item-icone", icones?.slots?.[peca.slot]) : null;
  }
  function marcaPeca(slot, peca, classe) {
    return imagemPeca(peca, classe) || marcaSlot(slot, classe);
  }
  // Linha de atributo com o ícone do jogo e a marca de atributo modificado.
  function linhaAtributo(stat, classe) {
    const linha = el("div", classe || "samuh-substat");
    const rotulo = el("dt", "");
    const icone = iconeAtributo(stat.type, "samuh-stat-icone");
    if (icone) rotulo.append(icone);
    rotulo.append(el("span", "", nomeStat(stat.type)));
    if (stat.modified) {
      const marca = el("span", "samuh-mod", "↻");
      marca.title = texto("Atributo modificado", "Modified stat");
      marca.setAttribute("aria-label", marca.title);
      rotulo.append(marca);
    }
    linha.append(rotulo, el("dd", "", valorStat(stat)));
    return linha;
  }

  // The same read-only history appears in inventory and character item details.
  // Older snapshots contain totals only: never split those into invented rolls.
  function historicoPeca(peca) {
    const box = el("details", "samuh-historico");
    const history = peca.historico;
    const available = history && ["reconstructed", "partial"].includes(history.estado);
    const levels = Array.isArray(history?.aprimoramentos) ? history.aprimoramentos : [];
    const summary = el("summary", "samuh-historico-cab");
    const icon = el("span", "samuh-historico-relogio"); icon.setAttribute("aria-hidden", "true");
    const heading = el("span", "samuh-historico-titulos");
    heading.append(el("span", "samuh-historico-titulo", texto("Histórico de aprimoramento", "Enhancement history")));
    heading.append(el("span", "samuh-historico-resumo", available
      ? `${levels.length} ${texto(levels.length === 1 ? "aumento registrado" : "aumentos registrados", levels.length === 1 ? "recorded increase" : "recorded increases")}`
      : texto("Aumentos não informados", "Increases not provided")));
    summary.append(icon, heading);
    const arrow = el("span", "samuh-historico-seta"); arrow.setAttribute("aria-hidden", "true");
    summary.append(arrow); box.append(summary);
    const content = el("div", "samuh-historico-conteudo");
    box.append(content);
    function group(title, entries, variant, stages = false, increases = false) {
      if (!Array.isArray(entries) || !entries.length) return;
      const section = el("section", `samuh-historico-grupo samuh-historico-grupo-${variant}`);
      section.append(el("h5", "", title));
      const list = el("ul", "samuh-historico-lista");
      for (const entry of entries) {
        const row = el("li", "samuh-historico-linha");
        if (stages) row.append(el("span", "samuh-historico-nivel", `+${entry.nivel}`));
        const stat = el("span", "samuh-historico-atributo");
        if (entry.indisponivel) {
          row.classList.add("samuh-historico-indisponivel");
          stat.textContent = texto("Atributo anterior", "Previous stat");
          row.append(stat, el("span", "samuh-historico-valor", texto("Não recuperável", "Not recoverable")));
        } else {
          const icon = iconeAtributo(entry.type, "samuh-stat-icone");
          if (icon) stat.append(icon);
          stat.append(el("span", "", nomeStat(entry.type)));
          row.append(stat, el("strong", "samuh-historico-valor", `${increases ? "+" : ""}${valorStat(entry)}`));
        }
        list.append(row);
      }
      section.append(list); content.append(section);
    }
    if (available) {
      group(texto("Atributos iniciais", "Initial substats"), history.iniciais, "iniciais");
      group(texto("Aumentos por nível", "Increases by level"), levels, "aprimoramentos", true, true);
      if (!history.aprimoramentos?.length) content.append(el("p", "samuh-historico-nota", texto(
        "Nenhum aumento de subatributo até este aprimoramento.", "No substat increases at this enhancement yet.")));
      group(texto("Bônus de reforja · subatributos", "Reforge bonuses · substats"), history.reforja, "reforja", false, true);
    } else {
      content.append(el("p", "samuh-historico-nota", history && history.motivo !== "missing_options" ? texto(
        "Os dados disponíveis não permitem reconstruir os aumentos deste equipamento com segurança.",
        "The available data cannot reliably reconstruct this item's increases.") : texto(
        "O arquivo importado não contém o histórico dos rolls deste equipamento.",
        "The imported file does not contain this item's roll history.")));
    }
    return box;
  }

  function botaoSlot(slot, peca, conjuntos) {
    const rotulo = nomesSlot[slot][en()?1:0];
    if (!peca) {
      const vazio = el("div","samuh-slot samuh-slot-vazio");
      vazio.append(marcaSlot(slot,"samuh-slot-simbolo"));
      vazio.title = rotulo + " · " + texto("sem peça no arquivo","no item in the file");
      vazio.setAttribute("aria-label",vazio.title);
      return vazio;
    }
    const b = botao("","samuh-slot samuh-slot-" + String(peca.grade || "").toLowerCase(),() => abrirPeca(slot));
    b.setAttribute("aria-label",`${rotulo} · ${grauRotulo(peca.grade)} +${peca.enhance} · ${nomeConjunto(peca.set,conjuntos)}`);
    b.append(el("span","samuh-slot-nivel",String(peca.level)));
    b.append(el("span","samuh-slot-enhance","+" + peca.enhance));
    b.append(marcaPeca(slot,peca,"samuh-slot-simbolo"));
    const icone = iconeConjunto(peca.set,"samuh-slot-set");
    if (icone) b.append(icone);
    return comDica(b,() => {
      const corpo = cartaoDaPeca(slot,peca,conjuntos);
      corpo.append(el("p","samuh-dica-rodape",texto("Clique para ver o histórico de aprimoramento","Click for the enhancement history")));
      return corpo;
    });
  }

  // Pontuação da peça no padrão que a comunidade usa (otimizador do Fribbels):
  // porcentagens e Eficácia/Resistência valem 1 por ponto, Velocidade 2,
  // Chance crítica 1,6 e Dano crítico 8/7. Os fixos entram convertidos pelo
  // tamanho médio de um aumento, para não pesarem como se fossem porcentagem.
  const pesosPontuacao = {att_rate:1,def_rate:1,max_hp_rate:1,acc:1,res:1,speed:2,cri:1.6,cri_dmg:8/7,
    att:3.46/39,def:4.99/31,max_hp:3.09/174};
  function pontuacaoPeca(peca) {
    return Math.round((peca.substats || []).reduce((soma, sub) => soma + (pesosPontuacao[sub.type] || 0) * (Number(sub.value) || 0), 0));
  }
  // Quantos aumentos de +3/+6/+9/+12/+15 caíram em cada subatributo.
  // Peça com atributo modificado vem "partial": o jogo zera os aumentos do
  // atributo trocado e o novo herda as mesmas posições, então cada aumento
  // marcado como indisponível é, exatamente, um aumento do atributo modificado
  // (é assim que e7_equipment_history.py os separa). O valor some; a contagem
  // não.
  function aumentosPorAtributo(peca) {
    const historico = peca.historico;
    if (!["reconstructed","partial"].includes(historico?.estado) || !Array.isArray(historico.aprimoramentos)) return null;
    const modificado = (peca.substats || []).find(sub => sub.modified)?.type;
    const conta = new Map();
    for (const aumento of historico.aprimoramentos) {
      const tipo = aumento.indisponivel ? modificado : aumento.type;
      if (!tipo) return null;
      conta.set(tipo, (conta.get(tipo) || 0) + 1);
    }
    return conta;
  }
  function estadoDoConjunto(chave, conjuntos) {
    const set = (conjuntos || []).find(c => c.chave === chave);
    if (!set) return null;
    if (set.ativos > 1) return {ativo:true, texto:texto(`${set.ativos} conjuntos ativos`, `${set.ativos} sets active`)};
    if (set.ativos) return {ativo:true, texto:texto("Conjunto ativo", "Set active")};
    return {ativo:false, texto:texto(`${set.pecas}/${set.necessarias} · incompleto`, `${set.pecas}/${set.necessarias} · incomplete`)};
  }

  // Cartão da peça, no mesmo espírito da janela do jogo — sem os botões de
  // ação, que aqui não teriam o que fazer: isto é um retrato, não a conta do
  // Samuh. Serve à janela do clique e ao cartão que aparece com o mouse.
  function cartaoDaPeca(slot, peca, conjuntos) {
    const corpo = el("div","samuh-ficha samuh-ficha-" + String(peca.grade || "").toLowerCase());
    const cab = el("header","samuh-ficha-cab");
    const moldura = el("span","samuh-ficha-moldura");
    moldura.append(imagemPeca(peca,"samuh-ficha-icone") || marcaSlot(slot,"samuh-ficha-icone"));
    cab.append(moldura);
    const titulos = el("div","samuh-ficha-titulos");
    titulos.append(el("span","samuh-ficha-grau",
      `${nomesSlot[slot][en()?1:0]} · ${grauRotulo(peca.grade)} · ${texto("Nv.","Lv.")} ${peca.level}`));
    const nomeSet = el("strong","samuh-ficha-set");
    const iconeSet = iconeConjunto(peca.set,"samuh-ficha-set-icone");
    if (iconeSet) { iconeSet.width = 20; iconeSet.height = 20; nomeSet.append(iconeSet); }
    nomeSet.append(el("span","",nomeConjunto(peca.set,conjuntos)));
    titulos.append(nomeSet);
    const estado = estadoDoConjunto(peca.set,conjuntos);
    if (estado) titulos.append(el("span","samuh-ficha-set-estado" + (estado.ativo ? " ativo" : ""),estado.texto));
    cab.append(titulos);
    cab.append(el("span","samuh-ficha-enhance","+" + peca.enhance));
    corpo.append(cab);
    if (!peca.imagem) corpo.append(el("p","samuh-ficha-aviso",texto(
      "O arquivo exportado não traz o nome nem a arte da peça, só o conjunto e os atributos.",
      "The exported file carries no item name or art, only the set and the stats.")));
    const principal = el("div","samuh-ficha-principal");
    const marcaPrincipal = el("span","samuh-ficha-principal-nome");
    const iconePrincipal = iconeAtributo(peca.main_stat.type,"samuh-stat-icone");
    if (iconePrincipal) marcaPrincipal.append(iconePrincipal);
    marcaPrincipal.append(el("span","",nomeStat(peca.main_stat.type)));
    principal.append(marcaPrincipal,el("strong","",valorStat(peca.main_stat)));
    corpo.append(principal);
    const subs = el("dl","samuh-ficha-subs");
    const aumentos = aumentosPorAtributo(peca);
    for (const sub of peca.substats) {
      const linha = linhaAtributo(sub);
      const vezes = aumentos?.get(sub.type) || 0;
      if (vezes) {
        // Um ponto por aumento, como os otimizadores mostram os "rolls".
        const pontos = el("span","samuh-ficha-aumentos","•".repeat(vezes));
        pontos.title = texto(vezes === 1 ? "1 aumento" : `${vezes} aumentos`, vezes === 1 ? "1 increase" : `${vezes} increases`);
        pontos.setAttribute("aria-label", pontos.title);
        // Antes do ↻ de atributo modificado: o ponto fica colado ao nome.
        const rotulo = linha.querySelector("dt");
        rotulo.insertBefore(pontos, rotulo.querySelector(".samuh-mod"));
      }
      subs.append(linha);
    }
    corpo.append(subs);
    // Sem legenda ninguém adivinha o que os pontos querem dizer.
    if (aumentos?.size) {
      const legenda = el("p","samuh-ficha-legenda");
      const ponto = el("span","samuh-ficha-aumentos","•");
      ponto.setAttribute("aria-hidden","true");
      legenda.append(ponto,el("span","",texto(
        "Cada bolinha é um aumento que o atributo ganhou ao aprimorar a peça (+3, +6, +9, +12 e +15).",
        "Each dot is one increase the stat got while the item was enhanced (+3, +6, +9, +12 and +15).")));
      corpo.append(legenda);
    }
    const pontuacao = el("div","samuh-ficha-pontuacao");
    const rotulo = el("span","",texto("Pontuação","Gear score"));
    rotulo.title = texto(
      "Soma dos subatributos no padrão da comunidade: % e Eficácia/Resistência ×1, Velocidade ×2, Chance crítica ×1,6, Dano crítico ×1,14; fixos convertidos.",
      "Community-standard sum of substats: % and Effectiveness/Resistance ×1, Speed ×2, Crit chance ×1.6, Crit damage ×1.14; flat stats converted.");
    pontuacao.append(rotulo,el("strong","",String(pontuacaoPeca(peca))));
    corpo.append(pontuacao);
    return corpo;
  }

  function pecaDoSlot(slot) {
    const registro = porNome.get(selecionado);
    const copia = registro && registro.copias[copiaAtual];
    const peca = copia && copia.pecas.find(p => p.slot === slot);
    return peca ? {copia, peca} : null;
  }

  function abrirPeca(slot) {
    const achado = pecaDoSlot(slot);
    if (!achado) return;
    const corpo = cartaoDaPeca(slot, achado.peca, achado.copia.conjuntos);
    corpo.append(historicoPeca(achado.peca));
    abrirDialogo(corpo, texto("Detalhes da peça", "Item details"));
  }

  // --- Cartão ao passar o mouse ---
  // Só em aparelho com mouse de verdade: no toque o primeiro toque já abre a
  // janela, e um cartão flutuante ficaria preso na tela. O cartão não recebe
  // clique nem foco; o clique continua abrindo a janela com o histórico.
  let dicaTimer = 0;
  function dicaNo() {
    let dica = $s("samuh-dica");
    if (!dica) {
      dica = el("div","samuh-dica");
      dica.id = "samuh-dica";
      dica.setAttribute("aria-hidden","true");
      document.body.append(dica);
    }
    return dica;
  }
  function esconderDica() {
    clearTimeout(dicaTimer);
    const dica = $s("samuh-dica");
    if (dica) { dica.classList.remove("visivel"); dica.replaceChildren(); }
  }
  function mostrarDica(alvo, montar) {
    if ($s("samuh-peca-dialogo")?.open || !alvo.isConnected) return;
    const corpo = montar();
    if (!corpo) return;
    const dica = dicaNo();
    dica.replaceChildren(corpo);
    // Ao lado do slot, virado para o meio da tela: os da esquerda abrem para a
    // direita e vice-versa, sem cobrir a coluna de onde saíram.
    const r = alvo.getBoundingClientRect(), largura = dica.offsetWidth, altura = dica.offsetHeight;
    const margem = 8, folga = 14;
    let x = r.left + r.width / 2 < innerWidth / 2 ? r.right + folga : r.left - folga - largura;
    x = Math.min(Math.max(x, margem), innerWidth - largura - margem);
    const y = Math.min(Math.max(r.top + r.height / 2 - altura / 2, margem), innerHeight - altura - margem);
    dica.style.left = Math.round(x) + "px"; dica.style.top = Math.round(y) + "px";
    dica.classList.add("visivel");
  }
  function comDica(alvo, montar) {
    alvo.addEventListener("pointerenter", e => {
      if (e.pointerType !== "mouse" || !matchMedia("(hover:hover)").matches) return;
      clearTimeout(dicaTimer);
      dicaTimer = setTimeout(() => mostrarDica(alvo, montar), 140);
    });
    alvo.addEventListener("pointerleave", esconderDica);
    alvo.addEventListener("pointerdown", esconderDica);
    return alvo;
  }

  function cardPeca(slot, peca, conjuntos) {
    const nome = nomesSlot[slot][en()?1:0];
    const card = el("article","samuh-peca" + (peca ? "" : " samuh-peca-ausente"));
    const cab = el("div","samuh-peca-cab");
    cab.append(marcaPeca(slot,peca,"samuh-slot-simbolo"),el("h4","",nome));
    if (peca) cab.append(el("span","samuh-nivel",`${texto("Nv.","Lv.")} ${peca.level}  +${peca.enhance}`));
    card.append(cab);
    if (!peca) {
      card.append(el("p","samuh-ausente-texto",texto("Nenhuma peça vinculada a este slot no arquivo.","No item is assigned to this slot in the file.")));
      return card;
    }
    card.append(el("span","samuh-peca-set",nomeConjunto(peca.set,conjuntos)));
    const principal = el("div","samuh-principal");
    const marcaPrincipal = el("span","samuh-principal-nome");
    const iconePrincipal = iconeAtributo(peca.main_stat.type,"samuh-stat-icone");
    if (iconePrincipal) marcaPrincipal.append(iconePrincipal);
    marcaPrincipal.append(el("span","",nomeStat(peca.main_stat.type)));
    principal.append(marcaPrincipal,el("strong","",valorStat(peca.main_stat)));
    card.append(principal);
    const subs = el("dl","samuh-substats");
    for (const sub of peca.substats) subs.append(linhaAtributo(sub));
    card.append(subs);
    card.append(historicoPeca(peca));
    return card;
  }

  // --- Coluna de atributos ---
  // Usa a base desta cópia quando informada; arquivos antigos mantêm
  // a referência de nível 60, sem substituir ou inventar dados da conta.
  function colunaFicha(meta, copia) {
    const bloco = el("aside","samuh-ficha-stats");
    const referencia = copia && copia.atributos_referencia;
    if (!referencia) {
      bloco.append(el("p","samuh-stats-vazio",texto(
        "Sem atributos: o arquivo não traz equipamento deste personagem.",
        "No stats: the file has no gear for this hero.")));
      return bloco;
    }
    const referenciaBase = (bases && bases[codigoDoHeroi(meta)]) || null;
    const base = copia.atributos_base ? {...referenciaBase,...copia.atributos_base} : referenciaBase;
    const lista = el("dl","samuh-ficha-lista");
    // Formato da ficha do jogo: inteiro sem separador de milhar, porcentagem
    // com uma casa ("26730", "53.0%"), nos dois idiomas.
    const formato = (v, pct) => pct ? Number(v).toFixed(1) + "%" : String(Math.round(v));
    const linhas = ordemFicha.map(([campo,tipo]) => [campo,tipo,referencia[campo]]);
    if (base && typeof base.dac === "number") linhas.push(["dac","coop",base.dac + (copia.bonus_imprint?.dac || 0) + (copia.bonus_exclusivo?.dac || 0)]);
    for (const [campo,tipo,total] of linhas) {
      const linha = el("div","samuh-ficha-linha");
      const rotulo = el("dt","");
      const icone = tipo === "coop" ? imagemIcone(iconeJogo("cm_icon_stat_coop"),"samuh-stat-icone")
        : iconeAtributo(tipo,"samuh-stat-icone");
      if (icone) rotulo.append(icone);
      rotulo.append(el("span","",nomeStat(tipo)));
      linha.append(rotulo);
      const valor = el("dd","");
      const pct = fichaPercentual.has(campo) || campo === "dac";
      valor.append(el("span","samuh-ficha-total",formato(total,pct)));
      if (base && base[campo] !== undefined) {
        const ganho = Math.round((total - base[campo]) * 10) / 10;
        if (ganho > 0) valor.append(el("span","samuh-ficha-ganho","▲" + formato(ganho,pct)));
      }
      linha.append(valor);
      lista.append(linha);
    }
    bloco.append(lista);
    const notas = el("details", "samuh-notas-atributos");
    notas.append(el("summary", "", texto("Sobre os atributos", "About these stats")));
    bloco.append(notas);
    notas.append(el("p","samuh-ficha-nota",copia.base_status ? texto(
      (copia.base_status === "capturada" ? "Nível, estrelas e despertar desta cópia, lidos do JSON." : "Referência de nível 60: progressão incompleta no arquivo.") + " Inclui equipamentos, conjuntos, atributos do artefato e do exclusivo, além do imprint próprio confirmado. Efeitos de habilidades e passivas não são somados.",
      (copia.base_status === "capturada" ? "This copy's level, stars and awakening, read from the JSON." : "Level 60 reference: incomplete progression in the file.") + " Includes gear, sets, artifact and exclusive equipment stats, plus confirmed self imprint. Skill effects and passive bonuses are not included.") : texto(
      "Base de nível 60 desperta mais equipamento e conjuntos. Faltam artefato, exclusivo, imprint e passivas — não é o número final do jogo.",
      "Level 60 awakened base plus gear and active sets. Artifact, exclusive equipment, imprint and passives are missing — these are not the in-game totals.")));
    if (Object.keys(copia.bonus_catalogo || {}).length) notas.append(el("p", "samuh-ficha-nota", texto(
      "Bônus adicionais do catálogo foram mantidos. A árvore de especialização desta cópia ainda não foi verificada.",
      "Additional catalog bonuses were retained. This copy's Specialty Change tree has not been verified yet.")));
    if (copia.artefato_contabilizado === false) notas.append(el("p", "samuh-ficha-nota", texto(
      "Os atributos deste artefato estão incompletos no arquivo; a soma pode ficar abaixo do jogo.",
      "This artifact's stats are incomplete in the file; totals may be lower than in game.")));
    if (copia.exclusivo?.contabilizado === false) notas.append(el("p", "samuh-ficha-nota", texto(
      "O atributo do equipamento exclusivo está incompleto no arquivo; nenhum bônus dele foi somado.",
      "The exclusive equipment stat is incomplete in the file; its bonus was not added.")));
    if (copia.imprint?.grau && !copia.imprint.modo) notas.append(el("p", "samuh-ficha-nota", texto(
      "O modo de imprint desta cópia ainda não foi confirmado; nenhum bônus de imprint foi somado.",
      "This copy's imprint mode has not been confirmed; no imprint bonus was added.")));
    return bloco;
  }

  // Conjuntos ativos empilhados no canto da cena, como o rodapé da ficha do
  // jogo. O que não fecha conjunto aparece igual, marcado como incompleto —
  // saber que sobrou uma peça solta importa mais do que esconder.
  function resumoConjuntos(copia) {
    const bloco = el("div","samuh-tela-conjuntos");
    bloco.append(el("span","samuh-conjuntos-titulo",
      `${copia.pecas.length}/6 · ${copia.completa?texto("Build completa","Complete build"):texto("Build incompleta","Partial build")}`));
    // Como no rodapé do jogo, cada conjunto ativo ocupa uma linha: três de Vida
    // são três linhas, não "Vida 3×".
    for (const set of copia.conjuntos) {
      for (let i = 0; i < Math.max(1, set.ativos); i++) {
        const linha = el("div","samuh-conjunto " + (set.ativos?"ativo":"inativo"));
        const icone = iconeConjunto(set.chave,"samuh-conjunto-icone");
        if (icone) linha.append(icone);
        linha.append(el("strong","",en()?set.nome_en:(window.nomeConjuntoPT?.(set.chave,set.nome)||set.nome)));
        if (!set.ativos) linha.append(el("span","",`${set.pecas}/${set.necessarias}`));
        bloco.append(linha);
      }
    }
    return bloco;
  }

  // Selo do imprint logo abaixo do nível, onde o jogo mostra o dele.
  function seloImprint(copia) {
    const imprint = copia.imprint || {};
    const grau = imprint.grau;
    const selo = el("div", "samuh-tela-imprint" + (grau ? "" : " samuh-imprint-desconhecido"));
    const icone = grau && imagemIcone(iconeJogo("hero_dedi_a_" + grau.toLowerCase()), "samuh-imprint-icone");
    // Altura fixa, largura livre: as letras do jogo têm todas 44 px de altura,
    // mas o A tem 40 de largura e o SSS 77. Numa caixa quadrada com contain o A
    // saía quase o dobro do SSS.
    if (icone) { icone.height = 44; selo.append(icone); }
    const textos = el("div", "samuh-imprint-textos");
    // Com o selo do jogo, as letras já estão na imagem: o texto fica só para
    // leitor de tela, e volta a aparecer se a imagem falhar.
    const letras = el("strong", "samuh-imprint-grau" + (icone ? " samuh-so-leitor" : ""), grau || texto("Não informado", "Not reported"));
    if (icone) icone.addEventListener("error", () => letras.classList.remove("samuh-so-leitor"));
    const modo = imprint.modo === "proprio" ? texto("Imprint próprio", "Self imprint")
      : imprint.modo === "time" ? texto("Imprint para o time", "Team imprint") : "Imprint";
    textos.append(el("span", "samuh-extra-rotulo", modo), letras);
    // "Modo não confirmado" saía embaixo de quase todo imprint (o arquivo não
    // traz o modo na maioria) e virava ruído. Sem modo e sem bônus, o selo
    // fica só com a letra; a ressalva continua nas notas dos atributos.
    if (grau && (imprint.atributo || imprint.modo)) {
      const atributo = imprint.atributo;
      textos.append(el("span", "samuh-imprint-bonus", atributo
        ? `${nomeStat(atributo.type)} +${valorStat(atributo)}`
        : texto("Bônus não informado", "Bonus not reported")));
    }
    selo.dataset.modo = imprint.modo || "desconhecido";
    selo.append(textos);
    return selo;
  }

  // O artefato fica acima da coluna direita de slots, como no jogo.
  function slotArtefato(copia) {
    const artefato = copia.artefatos?.[0];
    if (!artefato) {
      const vazio = el("div", "samuh-slot-artefato samuh-slot-artefato-ausente", texto("Artefato não informado", "Artifact not reported"));
      return vazio;
    }
    const nome = (!en() && artefato.nome_pt) || artefato.nome;
    const tile = botao("", "samuh-slot-artefato", () => abrirArtefato(copia));
    tile.setAttribute("aria-haspopup", "dialog");
    tile.setAttribute("aria-label", `${texto("Artefato","Artifact")} · ${nome}`);
    const imagem = imagemIcone(artefato.icone, "samuh-slot-artefato-icone");
    if (imagem) {
      imagem.width = 72; imagem.height = 72;
      // Ícone de artefato recém-lançado pode não existir ainda: fica o nome.
      imagem.onerror = () => imagem.replaceWith(el("span", "samuh-artefato-sem-icone", nome));
      tile.append(imagem);
    } else tile.append(el("span", "samuh-artefato-sem-icone", nome));
    if (artefato.nivel !== null) tile.append(el("span", "samuh-slot-enhance", "+" + artefato.nivel));
    return comDica(tile, () => fichaArtefato(copia));
  }

  function fichaArtefato(copia) {
    const corpo = el("div", "samuh-ficha samuh-ficha-artefato");
    corpo.append(extrasDaConta(copia));
    return corpo;
  }
  function abrirArtefato(copia) {
    abrirDialogo(fichaArtefato(copia), texto("Artefato equipado", "Equipped artifact"));
  }

  function slotExclusivo(copia) {
    const exclusivo = copia.exclusivo;
    if (!exclusivo) return null;
    const rotulo = texto("Equipamento exclusivo", "Exclusive equipment");
    const tile = botao("", "samuh-slot-exclusivo", () => abrirExclusivo(exclusivo));
    tile.setAttribute("aria-haspopup", "dialog");
    tile.setAttribute("aria-label", rotulo);
    const imagem = imagemIcone(exclusivo.icone, "samuh-exclusivo-icone");
    if (imagem) tile.append(imagem);
    else tile.append(el("span", "", texto("Exclusivo", "Exclusive")));
    return comDica(tile, () => fichaExclusivo(exclusivo));
  }

  function abrirExclusivo(exclusivo) {
    abrirDialogo(fichaExclusivo(exclusivo), texto("Equipamento exclusivo", "Exclusive equipment"));
  }
  function fichaExclusivo(exclusivo) {
    const corpo = el("div", "samuh-ficha samuh-ficha-exclusivo");
    const card = el("article", "samuh-artefato");
    const imagem = imagemIcone(exclusivo.icone, "samuh-artefato-icone");
    if (imagem) card.append(imagem);
    const nome = (!en() && exclusivo.nome_pt) || exclusivo.nome || texto("Equipamento exclusivo", "Exclusive equipment");
    card.append(el("strong", "samuh-artefato-nome", nome));
    const stats = el("dl", "samuh-artefato-atributos");
    for (const stat of exclusivo.atributos || []) stats.append(linhaAtributo(stat));
    card.append(stats);
    if (exclusivo.opcao_habilidade) card.append(el("p", "samuh-exclusivo-opcao",
      `${texto("Opção de habilidade", "Skill option")} ${exclusivo.opcao_habilidade}`));
    if (!exclusivo.contabilizado) card.append(el("p", "samuh-ficha-nota", texto("Atributo não informado.", "Stat not reported.")));
    corpo.append(card);
    return corpo;
  }

  function extrasDaConta(copia) {
    const bloco = el("aside", "samuh-tela-vao samuh-conta-extras");
    bloco.setAttribute("aria-label", texto("Artefato equipado", "Equipped artifact"));
    bloco.tabIndex = -1;
    const cards = el("div", "samuh-artefatos");
    cards.append(el("h4", "samuh-extra-rotulo", texto("Artefato equipado", "Equipped artifact")));
    if (!copia.artefatos?.length) cards.append(el("p", "samuh-extra-vazio", texto("Artefato não informado no arquivo.", "Artifact not reported in the file.")));
    for (const artefato of copia.artefatos || []) {
      const card = el("article", "samuh-artefato");
      const imagem = imagemIcone(artefato.icone, "samuh-artefato-icone");
      if (imagem) card.append(imagem);
      const nome = el("div", "samuh-artefato-nome");
      nome.append(el("strong", "", (!en() && artefato.nome_pt) || artefato.nome));
      if (artefato.nivel !== null) nome.append(el("span", "samuh-artefato-nivel", "+" + artefato.nivel));
      card.append(nome);
      const stats = el("dl", "samuh-artefato-atributos");
      for (const stat of artefato.atributos || []) {
        const tipo = {Attack:"att", Health:"max_hp"}[stat.type];
        if (tipo) stats.append(linhaAtributo({type:tipo, value:stat.value}));
      }
      if (stats.childElementCount) card.append(stats);
      cards.append(card);
    }
    bloco.append(cards);
    return bloco;
  }


  // Navegação entre builds sem sair da ficha; mostra somente heróis com peças.
  function elencoDaConta() {
    if (elencoCache?.dados === dados && elencoCache.catalogo === window.herois && elencoCache.ingles === en()) {
      atualizarElenco();
      return elencoCache.nav;
    }
    const nav = el("nav", "samuh-elenco");
    nav.setAttribute("aria-label", texto("Personagens da conta", "Account heroes"));
    const lista = (window.herois || []).filter(h => porNome.get(h.nome)?.copias.some(c => c.pecas.length));
    const rotulos = new Map(lista.map(h => [h.nome,nomeTela(h.nome)]));
    lista.sort((a,b) => rotulos.get(a.nome).localeCompare(rotulos.get(b.nome), en()?"en":"pt-BR"));
    const cab = el("div", "samuh-elenco-cab");
    cab.append(el("strong", "", texto("Personagens", "Heroes")), el("span", "", String(lista.length)));
    const busca = el("input", "samuh-elenco-busca");
    busca.type = "search"; busca.placeholder = texto("Buscar personagem", "Search heroes");
    busca.setAttribute("aria-label", busca.placeholder); busca.value = buscaElenco;
    const linhas = el("div", "samuh-elenco-lista");
    const botoes = lista.map(h => {
      const b = botao("", "samuh-elenco-heroi", () => { if (selecionado !== h.nome) abrir(h.nome); });
      b.dataset.nome = h.nome;
      const copias = porNome.get(h.nome).copias;
      const copia = copias.find(c => c.pecas.length);
      b.append(foto(h, "samuh-elenco-retrato"), el("strong", "", rotulos.get(h.nome)),
        el("span", "", copia.pecas.length + "/6 · " + texto("Equipamentos", "Equipment")));
      linhas.append(b);
      return [h,b];
    });
    const vazio = el("p", "samuh-elenco-vazio", texto("Nenhum personagem encontrado.", "No heroes found."));
    linhas.append(vazio);
    function filtrar() {
      buscaElenco = busca.value;
      let visiveis = 0;
      for (const [h,b] of botoes) { b.hidden = !casaBusca(buscaElenco,h); if (!b.hidden) visiveis++; }
      vazio.hidden = visiveis > 0;
    }
    busca.addEventListener("input",filtrar); filtrar();
    nav.append(cab,busca,linhas);
    // Uma única lista por snapshot/idioma: trocar a ficha não recria retratos,
    // campo de busca ou todos os botões de navegação.
    elencoCache = {dados, catalogo:window.herois, ingles:en(), nav, linhas,
      botoes:new Map(botoes.map(([h,b]) => [h.nome,b])), atual:null};
    atualizarElenco();
    return nav;
  }

  function atualizarElenco() {
    const cache = elencoCache;
    if (cache.atual) {
      cache.atual.removeAttribute("aria-current");
      const copia = porNome.get(cache.atual.dataset.nome).copias.find(c => c.pecas.length);
      cache.atual.lastElementChild.textContent = copia.pecas.length + "/6 · " + texto("Equipamentos", "Equipment");
    }
    const atual = cache.botoes.get(selecionado);
    cache.atual = atual;
    if (!atual) return;
    atual.setAttribute("aria-current", "true");
    const copia = porNome.get(selecionado).copias[copiaAtual];
    atual.lastElementChild.textContent = copia.pecas.length + "/6 · " + texto("Equipamentos", "Equipment");
    // Mantém a rolagem quando o herói já está visível. Fora da janela, move
    // somente a lista, no eixo usado pelo layout desktop ou celular.
    requestAnimationFrame(() => {
      if (cache !== elencoCache || !cache.nav.isConnected || atual.hidden || cache.atual !== atual) return;
      const area = cache.linhas.getBoundingClientRect(), item = atual.getBoundingClientRect();
      if (item.top < area.top) cache.linhas.scrollTop += item.top - area.top;
      else if (item.bottom > area.bottom) cache.linhas.scrollTop += item.bottom - area.bottom;
      if (item.left < area.left) cache.linhas.scrollLeft += item.left - area.left;
      else if (item.right > area.right) cache.linhas.scrollLeft += item.right - area.right;
    });
  }

  function detalhe(preservarPalco = false) {
    painel.classList.add("samuh-ficha-aberta");
    const meta = heroi(selecionado), registro = porNome.get(selecionado);
    // Copies change gear and stats, not the hero rig. Reuse the current canvas
    // during this synchronous redraw, avoiding a new WebGL context and upload.
    const palcoAnterior = preservarPalco && $s("samuh-detalhe").querySelector(".samuh-palco");
    const palco = palcoAnterior && palcoAnterior.dataset.estado !== "estatico" ? palcoAnterior : null;
    if (!palco) window.PalcoSpine.destruir();
    fecharPeca();
    $s("samuh-grade-view").hidden = true;
    $s("samuh-detalhe").hidden = false;
    $s("samuh-voltar").hidden = false;
    // ponte para as builds da comunidade do mesmo herói, na aba Personagens
    const ponte = $s("samuh-ir-builds");
    ponte.href = urlDaRota("#personagem/" + encodeURIComponent(selecionado));
    ponte.hidden = false;
    const box = $s("samuh-detalhe"); box.replaceChildren();

    const copias = (registro && registro.copias) || [];
    copiaAtual = Math.min(copiaAtual, Math.max(0, copias.length - 1));
    const copia = copias[copiaAtual] || null;

    const tela = el("section","samuh-tela");
    tela.style.setProperty("--samuh-elemento",cores[meta.elemento] || "#a78bfa");
    // Céu estrelado azul da ficha do jogo, todo em CSS.
    tela.append(el("div","samuh-cena-fundo"));

    // Cabeçalho: elemento, classe e signo com os ícones do jogo, e o nome com
    // as estrelas na mesma linha, como a faixa de cima da ficha.
    const cab = el("header","samuh-tela-cab");
    const tags = el("div","samuh-tela-tags");
    const base = (bases && bases[codigoDoHeroi(meta)]) || null;
    const tag = (url, rotulo) => {
      const item = el("span","samuh-tela-tag");
      const icone = url && imagemIcone(url,"samuh-tela-tag-icone");
      if (icone) { icone.width = 20; icone.height = 20; item.append(icone); }
      item.append(el("span","",rotulo));
      tags.append(item);
    };
    if (meta.elemento) tag(cores[meta.elemento] && "/static/element-" + meta.elemento + ".png",
      (elementos[meta.elemento] || [meta.elemento,meta.elemento])[en()?1:0]);
    if (meta.classe) tag(classes[meta.classe] && iconeJogo("cm_icon_role_" + meta.classe),
      (classes[meta.classe] || [meta.classe,meta.classe])[en()?1:0]);
    if (base?.zodiaco && signos[base.zodiaco]) tag(iconeJogo("cm_icon_zodiac_" + base.zodiaco), signos[base.zodiaco][en()?1:0]);
    cab.append(tags);
    const linhaNome = el("div","samuh-tela-nome");
    const titulo = nomeTela(meta.nome);
    const h3 = el("h3","",titulo); h3.id = "samuh-heroi-titulo"; h3.tabIndex = -1;
    linhaNome.append(h3);
    const estrelas = Math.max(0, Math.min(6, Number(copia?.estrelas ?? meta.raridade) || 0));
    const despertares = Math.max(0, Math.min(estrelas, Number(copia?.despertar) || 0));
    if (estrelas) {
      const linhaEstrelas = el("span","samuh-tela-estrelas");
      linhaEstrelas.setAttribute("role","img");
      linhaEstrelas.setAttribute("aria-label",`${estrelas} ${texto("estrelas","stars")} · ${copia?.despertar != null ? despertares + " " + texto("despertadas","awakened") : texto("despertar não informado", "awakening not reported")}`);
      for (let i = 0; i < estrelas; i++) {
        const desperta = i < despertares;
        const estrela = imagemIcone(iconeJogo(desperta ? "cm_icon_star_j" : "cm_icon_star"),"samuh-estrela");
        if (estrela) estrela.dataset.desperta = String(desperta);
        if (estrela) { estrela.width = 22; estrela.height = 22; linhaEstrelas.append(estrela); }
      }
      linhaNome.append(linhaEstrelas);
    }
    cab.append(linhaNome);
    const nivel = el("p","samuh-tela-nivel");
    const nivelCapturado = copia?.base_status === "capturada";
    const rotuloNivel = nivelCapturado
      ? (copia.nivel === copia.nivel_maximo ? texto("Nv. Máx.","Lv. Max") : `${texto("Nv.","Lv.")} ${copia.nivel}`) + `/${copia.nivel_maximo}`
      : texto("Base Nv.","Base Lv.") + " 60";
    nivel.append(el("strong","",rotuloNivel));
    if (copia && copia.despertar) nivel.append(el("span","",`${texto("Despertar","Awakening")} ${copia.despertar}`));
    cab.append(nivel);
    if (copia) cab.append(seloImprint(copia));
    tela.append(cab);

    // Corpo: atributos encostados à esquerda; personagem e os seis slots num
    // bloco só, centralizado, para os slots ladearem o personagem em vez de
    // ficarem grudados na borda do painel.
    const corpo = el("div","samuh-tela-corpo");
    const coluna = el("div","samuh-tela-coluna");
    // As cópias ficam na coluna, não no cabeçalho: lá elas empurrariam o palco
    // para baixo só nos poucos heróis repetidos.
    if (copias.length > 1) {
      const grupo = el("div","samuh-copias"); grupo.setAttribute("role","group");
      grupo.setAttribute("aria-label",texto("Cópias deste personagem","Copies of this hero"));
      copias.forEach((c,i) => {
        const b = botao(`${texto("Cópia","Copy")} ${c.copia} · ${c.pecas.length}/6`,"samuh-copia",() => {
          if (copiaAtual === i) return;
          copiaAtual=i; detalhe(true);
          $s("samuh-detalhe").querySelector('.samuh-copia[aria-pressed="true"]')?.focus({preventScroll:true});
        });
        b.setAttribute("aria-pressed",String(i===copiaAtual)); grupo.append(b);
      });
      coluna.append(grupo);
    }
    coluna.append(colunaFicha(meta,copia));
    if (copia) coluna.append(resumoConjuntos(copia));
    const cena = el("div","samuh-cena");
    const esquerda = el("div","samuh-slots");
    const direita = el("div","samuh-slots");
    const pecaDo = slot => (copia ? copia.pecas.find(p => p.slot === slot) : null);
    for (const slot of ["Weapon","Helm","Armor"]) esquerda.append(botaoSlot(slot,pecaDo(slot),copia && copia.conjuntos));
    for (const slot of ["Necklace","Ring","Boot"]) direita.append(botaoSlot(slot,pecaDo(slot),copia && copia.conjuntos));
    const artefato = copia && slotArtefato(copia);
    if (artefato) direita.prepend(artefato);
    const exclusivo = copia && slotExclusivo(copia);
    if (exclusivo) direita.prepend(exclusivo);
    cena.append(esquerda, palco || palcoDoHeroi(meta), direita);
    corpo.append(coluna,cena);
    tela.append(corpo);
    const ficha = el("div","samuh-ficha-jogo");
    ficha.append(tela, elencoDaConta());
    box.append(ficha);

    if (!copia) {
      const vazio = el("div","samuh-sem-build");
      vazio.append(el("h4","",texto("Ainda não há build deste personagem","No build for this hero yet")),
        el("p","",texto(`O arquivo do ${dono} não contém equipamentos vinculados a este personagem.`,`${dono}'s file has no gear assigned to this hero.`)),
        botao(texto("Escolher outro personagem","Choose another hero"),"samuh-botao",voltar));
      box.append(vazio);
      return;
    }

    // A lista completa continua à mão para quem quer comparar as seis de uma
    // vez, em vez de abrir peça por peça.
    const lista = el("details","samuh-lista-pecas");
    lista.append(el("summary","",texto("Ver as seis peças em lista","View all six items as a list")));
    function montarLista() {
      const gear = el("div","samuh-equipamentos");
      for (const slot of slots) gear.append(cardPeca(slot,pecaDo(slot),copia.conjuntos));
      lista.append(gear);
    }
    lista.addEventListener("toggle", function abrirLista() {
      if (!lista.open) return;
      montarLista(); lista.removeEventListener("toggle", abrirLista);
    });
    box.append(lista);

    box.append(el("p","samuh-nota-arquivo",copia.base_status ? texto(
      "Equipamentos, artefatos, exclusivo e imprint da cópia selecionada no arquivo importado. Os atributos capturados e o imprint próprio confirmado entram no cálculo. Imprint para o time, efeitos de habilidades e passivas não são somados ao personagem.",
      "Gear, artifacts, exclusive equipment and imprint of the selected copy in the imported file. Captured stats and confirmed active self imprint are included. Team imprint, skill effects and passive bonuses are not added to the hero.") : texto(
      "Estas são as peças vinculadas no arquivo importado. Artefato, equipamento exclusivo e bônus de imprint não estão informados.",
      "These are the items assigned in the imported file. Artifact, exclusive equipment and imprint bonuses are not provided.")));
  }

  document.addEventListener("DOMContentLoaded",() => {
    $s("samuh-busca").addEventListener("input",()=>{clearTimeout(filtroTimer);filtroTimer=setTimeout(grade,120);});
    $s("samuh-elemento").addEventListener("change",grade);
    $s("samuh-disponibilidade").addEventListener("change",grade);
    $s("samuh-ordem").addEventListener("change",grade);
    $s("samuh-voltar").onclick=voltar;
    $s("samuh-ir-builds").addEventListener("click",e=>{
      if (!selecionado || typeof irParaRota !== "function" || !cliqueSimples(e)) return;
      e.preventDefault();
      irParaRota("#personagem/" + encodeURIComponent(selecionado));
    });
    // O cartão do mouse fica preso à posição do slot: rolar a página ou mudar
    // o tamanho da janela o deixaria flutuando longe da peça.
    addEventListener("scroll", esconderDica, {capture:true, passive:true});
    addEventListener("resize", esconderDica, {passive:true});
    const dialogo = $s("samuh-peca-dialogo");
    // O Esc do <dialog> depende do gerenciador de fechamento do navegador, que
    // nem toda versão entrega; fechar na mão custa uma linha e não depende disso.
    dialogo.addEventListener("keydown", e => { if (e.key === "Escape") { e.preventDefault(); dialogo.close(); } });
    // Clique no escuro em volta: o alvo é o próprio <dialog>, não a ficha.
    dialogo.addEventListener("click", e => { if (e.target === dialogo) dialogo.close(); });
    // Devolve o foco ao slot que abriu, senão ele volta pro início da página.
    dialogo.addEventListener("close", () => {
      if (!painel.classList.contains("oculto")) window.PalcoSpine.retomar($s("samuh-detalhe").querySelector(".samuh-palco"));
      if (abriuPeca?.isConnected) abriuPeca.focus({preventScroll:true});
      abriuPeca = null;
    });
    // The dialog lives outside the panel. Leaving the tab must close it and
    // release this page's GPU resources, including requests still in flight.
    new MutationObserver(() => {
      if (!painel.classList.contains("oculto")) return;
      clearTimeout(filtroTimer); pedido++; fecharPeca();
      const palco = $s("samuh-detalhe").querySelector(".samuh-palco");
      if (palco) window.PalcoSpine.destruir(palco);
    }).observe(painel,{attributes:true,attributeFilter:["class"]});
  });
  // Start the snapshot alongside the hero catalog, not after it.
  // The shared pending promise is also used by mostrar(), including retries.
  const rotaInicial = rotaDoEndereco();
  if (/^#samuh(?:\/|$)/.test(rotaInicial)) {
    carregarDados().catch(() => {});
    if (rotaInicial.startsWith("#samuh/") && rotaInicial !== "#samuh/equipamentos") {
      carregarExtras(); window.PalcoSpine.preparar();
    }
  }
  async function inventario() {
    await Promise.all([carregarDados(), window.herois?.length ? Promise.resolve() : carregarCatalogoHerois(),
      buscarUmaVez(fonteIcones, "/api/icones/equipamento").then(d => { icones = d; })]);
    return {dados, ui:{el, botao, texto, numero, valorStat, nomeStat, nomeTela, grauRotulo,
      nomesSlot, slots, imagemPeca, marcaPeca, marcaSlot, iconeConjunto, iconeAtributo, linhaAtributo, historicoPeca, retratoHeroi}};
  }
  return {mostrar, inventario, endereco:()=>selecionado?`#samuh/${encodeURIComponent(selecionado)}`:"#samuh",
    // link direto ou voltar/avançar do navegador também abrem a ficha
    // voltar/avançar do navegador: a mesma memória de rolagem do `abrir`/`voltar`
    restaurar:async nome=>{
      const saindoDaFicha=!nome&&!!selecionado;
      if(nome&&!selecionado){scrollGrade=document.querySelector("main").scrollTop;focoGrade=nome;}
      if(nome&&nome!==selecionado)contarHeroi(nome);selecionado=nome||"";copiaAtual=0;
      await mostrar();
      if(saindoDaFicha&&!selecionado)document.querySelector("main").scrollTo({top:scrollGrade,behavior:"instant"});
    }};
})();
