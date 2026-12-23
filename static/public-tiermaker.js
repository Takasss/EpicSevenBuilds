"use strict";
/* Tier Maker: parte do public.js carregada só quando a aba abre
   (`garantirParte` no public.js). Divide o mesmo escopo global dele: nome
   declarado aqui não pode repetir um de lá nem de outra parte. */

/* ==========================================================================
   TIER MAKER (Estilo CeciliaBot: Linhas e Gráfico de Alinhamento XY)
   ========================================================================== */

// Foto reserva de herói sem ícone (lançamento anunciado antes da arte, falha
// de rede). Vai embutida: a reserva antiga era um arquivo que não existia, e o
// onerror que a punha no lugar disparava de novo a cada falha, num laço de
// centenas de pedidos por segundo enquanto a aba ficava aberta.
const TM_RESERVA = "data:image/svg+xml," + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
  '<rect width="64" height="64" rx="10" fill="#232730"/>' +
  '<circle cx="32" cy="32" r="20" fill="none" stroke="#6b7280" stroke-width="4"/>' +
  '<text x="32" y="41" text-anchor="middle" font-family="sans-serif" font-size="26" font-weight="700" fill="#9ca3af">?</text></svg>');

const TM_CORES = [
  "#ff7f7f", // S - Vermelho coral
  "#ffbf7f", // A - Laranja âmbar
  "#ffff7f", // B - Amarelo ouro
  "#7fff7f", // C - Verde claro
  "#7fbfff", // D - Azul céu
  "#bf7fff", // E - Roxo
  "#ff7fbf", // F - Rosa
  "#a0aec0", // Cinza neutro
  "#e2e8f0", // Branco
  "#4a5568", // Grafite escuro
];

const TM_MODELOS = {
  padrao: {
    nome: "Padrão (S, A, B, C, D)",
    tiers: [
      { id: "t_s", nome: "S", cor: "#ff7f7f", itens: [] },
      { id: "t_a", nome: "A", cor: "#ffbf7f", itens: [] },
      { id: "t_b", nome: "B", cor: "#ffff7f", itens: [] },
      { id: "t_c", nome: "C", cor: "#7fff7f", itens: [] },
      { id: "t_d", nome: "D", cor: "#7fbfff", itens: [] },
    ]
  },
  rta: {
    nome: "PvP / RTA Meta",
    tiers: [
      { id: "t_meta", nome: "Meta / First Pick", cor: "#ff7f7f", itens: [] },
      { id: "t_splus", nome: "Tier S+", cor: "#ff9f7f", itens: [] },
      { id: "t_s", nome: "Tier S", cor: "#ffbf7f", itens: [] },
      { id: "t_a", nome: "Tier A", cor: "#ffff7f", itens: [] },
      { id: "t_b", nome: "Tier B", cor: "#7fff7f", itens: [] },
      { id: "t_counter", nome: "Counter Específico", cor: "#7fbfff", itens: [] },
    ]
  },
  pve: {
    nome: "PvE / Caçadas",
    tiers: [
      { id: "t_wyvern", nome: "Wyvern", cor: "#7fbfff", itens: [] },
      { id: "t_banshee", nome: "Banshee", cor: "#7fff7f", itens: [] },
      { id: "t_azimanak", nome: "Azimanak", cor: "#bf7fff", itens: [] },
      { id: "t_caides", nome: "Caides", cor: "#ffbf7f", itens: [] },
      { id: "t_golem", nome: "Golem", cor: "#ff7f7f", itens: [] },
      { id: "t_lab", nome: "Abismo / Lab", cor: "#ffff7f", itens: [] },
    ]
  },
  simples: {
    nome: "Simples (Top / Bom / Ruim)",
    tiers: [
      { id: "t_top", nome: "Excelente", cor: "#ff7f7f", itens: [] },
      { id: "t_bom", nome: "Bom", cor: "#ffff7f", itens: [] },
      { id: "t_ok", nome: "Médio", cor: "#7fff7f", itens: [] },
      { id: "t_ruim", nome: "Ruim", cor: "#a0aec0", itens: [] },
    ]
  }
};

let tmEstado = {
  titulo: "Epic Seven — Tier List",
  modo: "linhas", // "linhas" | "xy"
  tiers: [
    { id: "t_s", nome: "S", cor: "#ff7f7f", itens: [] },
    { id: "t_a", nome: "A", cor: "#ffbf7f", itens: [] },
    { id: "t_b", nome: "B", cor: "#ffff7f", itens: [] },
    { id: "t_c", nome: "C", cor: "#7fff7f", itens: [] },
    { id: "t_d", nome: "D", cor: "#7fbfff", itens: [] },
  ],
  xy: {
    rotulos: {
      esq: "Lento",
      dir: "Rápido",
      topo: "Bom",
      fundo: "Ruim",
    },
    itens: [] // { heroi: string, x: number (%), y: number (%) }
  },
  comentarios: {}, // heroName: string
  configs: {
    tamanhoIcone: "medio", // "pequeno" | "medio" | "grande"
    mostrarNomes: false,
    mostrarBadges: true,
    larguraRotulo: 110,
  }
};

let tmBusca = "";
let tmFiltroElemento = "todos";
let tmFiltroRaridade = "todos";
let tmLinhaEmEdicao = null;
let tmCorPendente = null; // cor escolhida no modal da linha, ainda não confirmada
let tmHeroiEmEdicao = null;
let tmIniciado = false;
let tmDragHeroi = null; // { tipo: 'heroi', nome: string, origem: 'pool'|'tier'|'xy', tierId: string, index: number }

function tmSanitizarDuplicatas() {
  const vistos = new Set();
  for (const t of tmEstado.tiers) {
    t.itens = t.itens.filter(n => {
      if (vistos.has(n)) return false;
      vistos.add(n);
      return true;
    });
  }
  tmEstado.xy.itens = tmEstado.xy.itens.filter(it => !vistos.has(it.heroi));
}

// Aceita "#rrggbb", "#rgb" e "rgb(r, g, b)" / "rgba(...)" (é assim que o
// navegador devolve style.backgroundColor). Devolve [r, g, b] ou null.
function tmRgbDeCor(cor) {
  const s = String(cor || "").trim().toLowerCase();
  let m = s.match(/^#([0-9a-f]{6})$/);
  if (m) return [0, 2, 4].map(i => parseInt(m[1].substr(i, 2), 16));
  m = s.match(/^#([0-9a-f]{3})$/);
  if (m) return [0, 1, 2].map(i => parseInt(m[1][i] + m[1][i], 16));
  m = s.match(/^rgba?\(\s*(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)[\s,]+(\d+(?:\.\d+)?)/);
  if (m) return [m[1], m[2], m[3]].map(v => Math.max(0, Math.min(255, Math.round(Number(v)))));
  return null;
}

function tmCorContraste(cor) {
  const rgb = tmRgbDeCor(cor);
  if (!rgb) return "#ffffff";
  const yiq = (rgb[0] * 299 + rgb[1] * 587 + rgb[2] * 114) / 1000;
  return yiq >= 135 ? "#111827" : "#ffffff";
}

// "Tier S+" já traz o prefixo (modelos de RTA); "S" e "A" não trazem.
function tmRotuloTier(nome) {
  const n = String(nome == null ? "" : nome).trim();
  return /^tier(\s|$)/i.test(n) ? n : `${T("Tier")} ${n}`.trim();
}

const TM_CONFIGS_PADRAO = { tamanhoIcone: "medio", mostrarNomes: false, mostrarBadges: true, larguraRotulo: 110 };
const TM_ROTULOS_XY_PADRAO = { esq: "Lento", dir: "Rápido", topo: "Bom", fundo: "Ruim" };

function tmTiersPadrao() {
  return [
    { id: "t_s", nome: "S", cor: "#ff7f7f", itens: [] },
    { id: "t_a", nome: "A", cor: "#ffbf7f", itens: [] },
    { id: "t_b", nome: "B", cor: "#ffff7f", itens: [] },
    { id: "t_c", nome: "C", cor: "#7fff7f", itens: [] },
    { id: "t_d", nome: "D", cor: "#7fbfff", itens: [] },
  ];
}

// Completa o que faltar: listas salvas por versões antigas não têm xy,
// configs nem comentarios. `tiers: []` é uma lista válida e fica como está.
function tmNormalizarEstado(bruto) {
  const e = bruto && typeof bruto === "object" ? bruto : {};
  const usados = new Set();
  const tiers = Array.isArray(e.tiers)
    ? e.tiers.filter(t => t && typeof t === "object").map((t, i) => {
        let id = String(t.id || "tier_" + i);
        while (usados.has(id)) id += "_";
        usados.add(id);
        return {
          id,
          nome: String(t.nome == null ? "" : t.nome),
          cor: tmRgbDeCor(t.cor) ? String(t.cor) : "#8b5cf6",
          itens: Array.isArray(t.itens) ? t.itens.filter(n => typeof n === "string") : [],
        };
      })
    : tmTiersPadrao();
  const xyBruto = e.xy && typeof e.xy === "object" ? e.xy : {};
  const rotulos = Object.assign({}, TM_ROTULOS_XY_PADRAO,
    xyBruto.rotulos && typeof xyBruto.rotulos === "object" ? xyBruto.rotulos : {});
  if (rotulos.esq === "Ordem") rotulos.esq = "Lento";
  if (rotulos.dir === "Caos") rotulos.dir = "Rápido";
  if (rotulos.fundo === "Mau") rotulos.fundo = "Ruim";
  const num = (v, pad) => v !== null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : pad;
  const itensXY = (Array.isArray(xyBruto.itens) ? xyBruto.itens : [])
    .filter(it => it && typeof it.heroi === "string")
    .map(it => ({ heroi: it.heroi, x: num(it.x, 50), y: num(it.y, 50) }));
  const coments = e.comentarios && typeof e.comentarios === "object" && !Array.isArray(e.comentarios)
    ? e.comentarios : {};
  return {
    titulo: typeof e.titulo === "string" && e.titulo.trim() ? e.titulo : "Epic Seven — Tier List",
    modo: e.modo === "xy" ? "xy" : "linhas",
    tiers,
    xy: { rotulos, itens: itensXY },
    comentarios: coments,
    configs: Object.assign({}, TM_CONFIGS_PADRAO, e.configs && typeof e.configs === "object" ? e.configs : {}),
  };
}

// Troca a lista inteira (rascunho ou lista salva) e leva o título ao campo:
// a exportação em PNG lê o campo, não o estado.
function tmAplicarEstado(bruto) {
  tmEstado = tmNormalizarEstado(bruto);
  tmSanitizarDuplicatas();
  const campo = $("tm-titulo-input");
  if (campo) campo.value = tmEstado.titulo;
}

function tmObterHeroi(nome) {
  return heroisPorNome.get(nome) || herois.find(h => h.nome === nome) || null;
}

function tmSalvarRascunho() {
  try {
    localStorage.setItem("e7_tiermaker_draft", JSON.stringify(tmEstado));
  } catch (_) {}
}

function tmCarregarRascunho() {
  try {
    const raw = localStorage.getItem("e7_tiermaker_draft");
    if (raw) {
      const parsed = JSON.parse(raw);
      // uma lista de 0 linhas é válida: só descarta o que nem tem `tiers`
      if (parsed && Array.isArray(parsed.tiers)) tmAplicarEstado(parsed);
    }
  } catch (_) {}
}

function tmInicializar() {
  if (!tmIniciado) {
    tmIniciado = true;
    tmCarregarRascunho();
    tmMontarEventosFixos();
  }
  tmRenderizar();
}

function tmMontarEventosFixos() {
  const btnExportarImg = $("tm-btn-exportar-img");
  if (btnExportarImg) {
    btnExportarImg.onclick = tmExportarImagem;
  }

  // Título
  const tituloInput = $("tm-titulo-input");
  if (tituloInput) {
    tituloInput.value = tmEstado.titulo || "Epic Seven — Tier List";
    tituloInput.oninput = () => {
      tmEstado.titulo = tituloInput.value.trim() || "Epic Seven — Tier List";
      tmSalvarRascunho();
    };
  }

  // Alternar modo Linhas vs XY
  $("tm-btn-modo-linhas").onclick = () => {
    tmEstado.modo = "linhas";
    tmSalvarRascunho();
    tmRenderizar();
  };
  $("tm-btn-modo-xy").onclick = () => {
    tmEstado.modo = "xy";
    tmSalvarRascunho();
    tmRenderizar();
  };

  // Botão Adicionar Novo Tier
  $("tm-btn-add-tier").onclick = () => {
    const novoIdx = tmEstado.tiers.length;
    const cor = TM_CORES[novoIdx % TM_CORES.length];
    const nomesPadrao = ["S", "A", "B", "C", "D", "E", "F", "G", "H", "I"];
    const nome = nomesPadrao[novoIdx] || `Tier ${novoIdx + 1}`;
    tmEstado.tiers.push({
      id: "tier_" + Date.now() + "_" + Math.random().toString(36).substr(2, 4),
      nome: nome,
      cor: cor,
      itens: []
    });
    tmSalvarRascunho();
    // tier novo chega vazio: a bandeja continua igual, não precisa refazer
    tmRenderizarLinhas();
  };

  // Dropdown Modelos
  const btnModelos = $("tm-btn-modelos");
  const menuModelos = $("tm-menu-modelos");
  btnModelos.onclick = (e) => {
    e.stopPropagation();
    menuModelos.classList.toggle("oculto");
  };
  for (const item of menuModelos.querySelectorAll("[data-modelo]")) {
    item.onclick = () => {
      const mod = TM_MODELOS[item.dataset.modelo];
      // o rascunho é regravado na hora: sem perguntar, um clique para "ver" o
      // modelo apagava a lista montada, e nem o F5 a trazia de volta
      const temHeroi = tmEstado.tiers.some(t => (t.itens || []).length);
      if (mod && (!temHeroi || confirm(T("Trocar de modelo tira das linhas os heróis que você já colocou. Continuar?")))) {
        tmEstado.tiers = JSON.parse(JSON.stringify(mod.tiers));
        tmSalvarRascunho();
        tmRenderizar();
      }
      menuModelos.classList.add("oculto");
    };
  }

  // Fechar menus e popups ao clicar fora
  document.addEventListener("click", () => {
    menuModelos.classList.add("oculto");
    $("tm-popup-rapido").classList.add("oculto");
  });

  // Fechar modais (edição de linha, opções de herói, configurações, etc) ao clicar fora da caixa
  for (const modal of document.querySelectorAll(".tm-modal-fundo")) {
    modal.addEventListener("click", (e) => {
      if (e.target === modal) {
        modal.classList.add("oculto");
      }
    });
  }

  // Tecla Esc fecha qualquer modal ou popup aberto
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      for (const m of document.querySelectorAll(".tm-modal-fundo")) m.classList.add("oculto");
      $("tm-popup-rapido").classList.add("oculto");
      menuModelos.classList.add("oculto");
    }
  });

  // Limpar lista
  $("tm-btn-limpar").onclick = () => {
    if (confirm(T("Deseja realmente limpar todos os heróis da lista?"))) {
      for (const t of tmEstado.tiers) t.itens = [];
      tmEstado.xy.itens = [];
      tmSalvarRascunho();
      tmRenderizar();
    }
  };

  // Salvar Rápido & Modal Minhas Listas
  $("tm-btn-salvar").onclick = () => {
    alert(tmSalvarLista(tmEstado.titulo || "Epic Seven Tier List")
      ? T("Lista salva com sucesso!")
      : T("Não foi possível salvar a lista: o armazenamento do navegador está cheio ou bloqueado."));
  };
  $("tm-btn-gerenciar-salvas").onclick = () => tmAbrirModalSalvas();
  $("tm-salvas-fechar").onclick = () => $("tm-modal-salvas").classList.add("oculto");
  $("tm-salvas-concluir").onclick = () => $("tm-modal-salvas").classList.add("oculto");
  $("tm-btn-salvar-nova").onclick = () => {
    const campo = $("tm-input-salvar-nome");
    const nome = campo.value.trim() || tmEstado.titulo || "Tier List";
    if (!tmSalvarLista(nome)) {
      // o nome digitado fica no campo para tentar de novo
      alert(T("Não foi possível salvar a lista: o armazenamento do navegador está cheio ou bloqueado."));
      return;
    }
    campo.value = "";
    tmAtualizarListaSalvasUI();
  };

  // Modal de Configurações Visuais
  $("tm-btn-config").onclick = () => {
    $("tm-check-mostrar-nomes").checked = !!tmEstado.configs.mostrarNomes;
    $("tm-check-mostrar-badges").checked = !!tmEstado.configs.mostrarBadges;
    $("tm-tam-pequeno").classList.toggle("ativo", tmEstado.configs.tamanhoIcone === "pequeno");
    $("tm-tam-medio").classList.toggle("ativo", tmEstado.configs.tamanhoIcone === "medio");
    $("tm-tam-grande").classList.toggle("ativo", tmEstado.configs.tamanhoIcone === "grande");
    $("tm-w-compacta").classList.toggle("ativo", tmEstado.configs.larguraRotulo === 85);
    $("tm-w-normal").classList.toggle("ativo", tmEstado.configs.larguraRotulo === 110);
    $("tm-w-larga").classList.toggle("ativo", tmEstado.configs.larguraRotulo === 140);
    $("tm-modal-config").classList.remove("oculto");
  };
  $("tm-config-fechar").onclick = () => $("tm-modal-config").classList.add("oculto");
  $("tm-config-salvar").onclick = () => $("tm-modal-config").classList.add("oculto");
  $("tm-tam-pequeno").onclick = () => { tmEstado.configs.tamanhoIcone = "pequeno"; tmSalvarRascunho(); tmRenderizar(); $("tm-btn-config").click(); };
  $("tm-tam-medio").onclick   = () => { tmEstado.configs.tamanhoIcone = "medio";   tmSalvarRascunho(); tmRenderizar(); $("tm-btn-config").click(); };
  $("tm-tam-grande").onclick  = () => { tmEstado.configs.tamanhoIcone = "grande";  tmSalvarRascunho(); tmRenderizar(); $("tm-btn-config").click(); };
  $("tm-w-compacta").onclick  = () => { tmEstado.configs.larguraRotulo = 85;  tmSalvarRascunho(); tmRenderizarLinhas(); $("tm-btn-config").click(); };
  $("tm-w-normal").onclick    = () => { tmEstado.configs.larguraRotulo = 110; tmSalvarRascunho(); tmRenderizarLinhas(); $("tm-btn-config").click(); };
  $("tm-w-larga").onclick     = () => { tmEstado.configs.larguraRotulo = 140; tmSalvarRascunho(); tmRenderizarLinhas(); $("tm-btn-config").click(); };
  $("tm-check-mostrar-nomes").onchange = (e) => {
    tmEstado.configs.mostrarNomes = e.target.checked;
    tmSalvarRascunho();
    tmRenderizar();
  };
  $("tm-check-mostrar-badges").onchange = (e) => {
    tmEstado.configs.mostrarBadges = e.target.checked;
    tmSalvarRascunho();
    tmRenderizar();
  };

  // Modal de Linha (Tier Row Settings)
  // fechar (✕, Esc, clique fora) descarta nome e cor: só "Salvar" grava
  $("tm-linha-fechar").onclick = () => $("tm-modal-linha").classList.add("oculto");
  $("tm-linha-salvar").onclick = () => {
    if (tmLinhaEmEdicao) {
      tmLinhaEmEdicao.nome = $("tm-input-nome-linha").value.trim() || tmLinhaEmEdicao.nome;
      if (tmCorPendente && tmRgbDeCor(tmCorPendente)) tmLinhaEmEdicao.cor = tmCorPendente;
      tmSalvarRascunho();
      tmRenderizarLinhas();
    }
    tmCorPendente = null;
    $("tm-modal-linha").classList.add("oculto");
  };
  $("tm-btn-subir-linha").onclick = () => {
    if (!tmLinhaEmEdicao) return;
    const idx = tmEstado.tiers.findIndex(t => t.id === tmLinhaEmEdicao.id);
    if (idx > 0) {
      const temp = tmEstado.tiers[idx];
      tmEstado.tiers[idx] = tmEstado.tiers[idx - 1];
      tmEstado.tiers[idx - 1] = temp;
      tmSalvarRascunho();
      tmRenderizarLinhas();
    }
  };
  $("tm-btn-descer-linha").onclick = () => {
    if (!tmLinhaEmEdicao) return;
    const idx = tmEstado.tiers.findIndex(t => t.id === tmLinhaEmEdicao.id);
    if (idx >= 0 && idx < tmEstado.tiers.length - 1) {
      const temp = tmEstado.tiers[idx];
      tmEstado.tiers[idx] = tmEstado.tiers[idx + 1];
      tmEstado.tiers[idx + 1] = temp;
      tmSalvarRascunho();
      tmRenderizarLinhas();
    }
  };
  $("tm-btn-add-acima").onclick = () => {
    if (!tmLinhaEmEdicao) return;
    const idx = tmEstado.tiers.findIndex(t => t.id === tmLinhaEmEdicao.id);
    const cor = TM_CORES[(idx + 1) % TM_CORES.length];
    tmEstado.tiers.splice(idx, 0, {
      id: "tier_" + Date.now() + "_" + Math.random().toString(36).substr(2, 4),
      nome: "Novo",
      cor: cor,
      itens: []
    });
    tmSalvarRascunho();
    tmRenderizarLinhas();
    $("tm-modal-linha").classList.add("oculto");
  };
  $("tm-btn-add-abaixo").onclick = () => {
    if (!tmLinhaEmEdicao) return;
    const idx = tmEstado.tiers.findIndex(t => t.id === tmLinhaEmEdicao.id);
    const cor = TM_CORES[(idx + 2) % TM_CORES.length];
    tmEstado.tiers.splice(idx + 1, 0, {
      id: "tier_" + Date.now() + "_" + Math.random().toString(36).substr(2, 4),
      nome: "Novo",
      cor: cor,
      itens: []
    });
    tmSalvarRascunho();
    tmRenderizarLinhas();
    $("tm-modal-linha").classList.add("oculto");
  };
  $("tm-btn-limpar-linha").onclick = () => {
    if (!tmLinhaEmEdicao) return;
    tmLinhaEmEdicao.itens = [];
    tmSalvarRascunho();
    tmRenderizarLinhas();
    tmRenderizarPool();
  };
  $("tm-btn-excluir-linha").onclick = () => {
    if (!tmLinhaEmEdicao) return;
    tmEstado.tiers = tmEstado.tiers.filter(t => t.id !== tmLinhaEmEdicao.id);
    tmSalvarRascunho();
    tmRenderizarLinhas();
    tmRenderizarPool();
    $("tm-modal-linha").classList.add("oculto");
  };

  // Modal do Herói
  $("tm-heroi-fechar").onclick = () => $("tm-modal-heroi").classList.add("oculto");
  $("tm-heroi-salvar").onclick = () => {
    if (tmHeroiEmEdicao) {
      const nota = $("tm-input-heroi-nota").value.trim();
      if (nota) tmEstado.comentarios[tmHeroiEmEdicao.nome] = nota;
      else delete tmEstado.comentarios[tmHeroiEmEdicao.nome];

      const novoTierId = $("tm-select-mover-tier").value;
      if (tmHeroiEmEdicao.tierId && novoTierId && novoTierId !== tmHeroiEmEdicao.tierId) {
        const tAntigo = tmEstado.tiers.find(t => t.id === tmHeroiEmEdicao.tierId);
        const tNovo = tmEstado.tiers.find(t => t.id === novoTierId);
        if (tAntigo) tAntigo.itens = tAntigo.itens.filter(n => n !== tmHeroiEmEdicao.nome);
        if (tNovo && !tNovo.itens.includes(tmHeroiEmEdicao.nome)) tNovo.itens.push(tmHeroiEmEdicao.nome);
      }
      tmSalvarRascunho();
      // o herói editado já está na lista (tier ou gráfico), fora da bandeja:
      // nota e troca de tier só mudam o quadro
      tmRenderizarQuadro();
    }
    $("tm-modal-heroi").classList.add("oculto");
  };
  $("tm-btn-remover-heroi").onclick = () => {
    if (tmHeroiEmEdicao) {
      if (tmHeroiEmEdicao.origem === "tier") {
        const t = tmEstado.tiers.find(x => x.id === tmHeroiEmEdicao.tierId);
        if (t) t.itens = t.itens.filter(n => n !== tmHeroiEmEdicao.nome);
      } else if (tmHeroiEmEdicao.origem === "xy") {
        tmEstado.xy.itens = tmEstado.xy.itens.filter(it => it.heroi !== tmHeroiEmEdicao.nome);
      }
      tmSalvarRascunho();
      tmRenderizar();
    }
    $("tm-modal-heroi").classList.add("oculto");
  };

  // Inputs do Gráfico XY
  $("tm-xy-label-esq").oninput = (e) => {
    tmEstado.xy.rotulos.esq = e.target.value.trim() || "Lento";
    $("tm-tag-esq").textContent = tmEstado.xy.rotulos.esq;
    tmSalvarRascunho();
  };
  $("tm-xy-label-dir").oninput = (e) => {
    tmEstado.xy.rotulos.dir = e.target.value.trim() || "Rápido";
    $("tm-tag-dir").textContent = tmEstado.xy.rotulos.dir;
    tmSalvarRascunho();
  };
  $("tm-xy-label-topo").oninput = (e) => {
    tmEstado.xy.rotulos.topo = e.target.value.trim() || "Bom";
    $("tm-tag-topo").textContent = tmEstado.xy.rotulos.topo;
    tmSalvarRascunho();
  };
  $("tm-xy-label-fundo").oninput = (e) => {
    tmEstado.xy.rotulos.fundo = e.target.value.trim() || "Ruim";
    $("tm-tag-fundo").textContent = tmEstado.xy.rotulos.fundo;
    tmSalvarRascunho();
  };

  // Drop no Tabuleiro XY
  const xyBoard = $("tm-xy-board");
  xyBoard.ondragover = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    xyBoard.classList.add("tm-drop-hover");
  };
  xyBoard.ondragleave = () => xyBoard.classList.remove("tm-drop-hover");
  xyBoard.ondrop = (e) => {
    e.preventDefault();
    xyBoard.classList.remove("tm-drop-hover");
    if (!tmDragHeroi) return;

    const rect = xyBoard.getBoundingClientRect();
    const x = Math.max(5, Math.min(95, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const y = Math.max(5, Math.min(95, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
    const heroNome = tmDragHeroi.nome;

    // Remove de todos os tiers para garantir herói único
    for (const t of tmEstado.tiers) t.itens = t.itens.filter(n => n !== heroNome);

    const existente = tmEstado.xy.itens.find(it => it.heroi === heroNome);
    if (existente) {
      existente.x = x;
      existente.y = y;
    } else {
      tmEstado.xy.itens.push({ heroi: heroNome, x, y });
    }
    tmSalvarRascunho();
    tmRenderizarQuadro();
    tmTirarDaBandeja(heroNome);
  };

  // Drop no Pool / Bandeja (para remover da lista ao arrastar de volta)
  const pool = $("tm-grade-pool");
  const bandeja = $("tm-bandeja");
  const onDragVoltaOver = (e) => {
    if (tmDragHeroi && tmDragHeroi.origem !== "pool") {
      e.preventDefault();
      pool.classList.add("tm-drop-hover");
    }
  };
  const onDragVoltaLeave = () => pool.classList.remove("tm-drop-hover");
  const onDropVolta = (e) => {
    if (!tmDragHeroi || tmDragHeroi.origem === "pool") return;
    e.preventDefault();
    pool.classList.remove("tm-drop-hover");
    const heroNome = tmDragHeroi.nome;
    for (const t of tmEstado.tiers) t.itens = t.itens.filter(n => n !== heroNome);
    tmEstado.xy.itens = tmEstado.xy.itens.filter(it => it.heroi !== heroNome);
    tmSalvarRascunho();
    tmRenderizar();
  };

  pool.ondragover = onDragVoltaOver;
  pool.ondragleave = onDragVoltaLeave;
  pool.ondrop = onDropVolta;
  if (bandeja) {
    bandeja.ondragover = onDragVoltaOver;
    bandeja.ondrop = onDropVolta;
  }

  // Busca na bandeja
  let buscaTimer = null;
  const inputBusca = $("tm-busca");
  inputBusca.oninput = () => {
    clearTimeout(buscaTimer);
    buscaTimer = setTimeout(() => {
      tmBusca = inputBusca.value.trim();
      $("tm-limpar-busca").style.display = tmBusca ? "block" : "none";
      tmRenderizarPool();
    }, 100);
  };
  $("tm-limpar-busca").onclick = () => {
    inputBusca.value = "";
    tmBusca = "";
    $("tm-limpar-busca").style.display = "none";
    inputBusca.focus();
    tmRenderizarPool();
  };

  // Filtros de Elemento
  for (const chip of $("tm-filtros-elemento").querySelectorAll("[data-f-el]")) {
    chip.onclick = () => {
      for (const c of $("tm-filtros-elemento").querySelectorAll("[data-f-el]")) c.classList.remove("ativo");
      chip.classList.add("ativo");
      tmFiltroElemento = chip.dataset.fEl;
      tmRenderizarPool();
    };
  }

  // Filtros de Raridade
  for (const chip of $("tm-filtros-raridade").querySelectorAll("[data-f-rar]")) {
    chip.onclick = () => {
      for (const c of $("tm-filtros-raridade").querySelectorAll("[data-f-rar]")) c.classList.remove("ativo");
      chip.classList.add("ativo");
      tmFiltroRaridade = chip.dataset.fRar;
      tmRenderizarPool();
    };
  }

  // Alternar catálogo lateral de heróis (botão ícone da marca)
  const btnToggleBandeja = $("tm-btn-toggle-bandeja");
  if (btnToggleBandeja && bandeja) {
    btnToggleBandeja.onclick = () => {
      const recolhida = bandeja.classList.toggle("recolhida");
      btnToggleBandeja.classList.toggle("ativo", recolhida);
      btnToggleBandeja.title = recolhida 
        ? T("Mostrar catálogo lateral de heróis") 
        : T("Ocultar catálogo lateral (Tela cheia)");
    };
  }
}

function tmRenderizar() {
  tmRenderizarQuadro();
  tmRenderizarPool();
}

// Tudo menos a bandeja: o modo, o título e as linhas ou o gráfico.
function tmRenderizarQuadro() {
  tmSanitizarDuplicatas();
  const ehLinhas = tmEstado.modo === "linhas";
  $("tm-btn-modo-linhas").classList.toggle("ativo", ehLinhas);
  $("tm-btn-modo-xy").classList.toggle("ativo", !ehLinhas);
  $("tm-modo-linhas").classList.toggle("oculto", !ehLinhas);
  $("tm-modo-xy").classList.toggle("oculto", ehLinhas);
  $("tm-subtitulo").textContent = ehLinhas ? T("Modo Tiers em Linha") : T("Modo Gráfico XY (Alinhamento)");

  if (ehLinhas) tmRenderizarLinhas();
  else tmRenderizarXY();
}

let tmDragTierIdx = null;
let tmArrastouTier = false;

function tmRenderizarLinhas() {
  const container = $("tm-tabela-tiers");
  if (!container) return;
  container.innerHTML = "";
  container.style.setProperty("--tm-label-w", `${tmEstado.configs.larguraRotulo || 110}px`);

  tmEstado.tiers.forEach((tier, tIdx) => {
    const linha = document.createElement("div");
    linha.className = "tm-linha-tier";
    linha.dataset.tierId = tier.id;

    // Rótulo da linha (arrastável para reordenar a linha)
    const rotulo = document.createElement("div");
    rotulo.className = "tm-rotulo-tier";
    rotulo.style.backgroundColor = tier.cor || "#ff7f7f";
    rotulo.style.color = tmCorContraste(tier.cor);
    rotulo.draggable = true;
    rotulo.title = T("Clique para editar ou arraste para reordenar a linha");

    // Texto do nome limpo e centralizado
    const txtNome = document.createElement("span");
    txtNome.className = "tm-rotulo-texto";
    txtNome.textContent = tier.nome;
    rotulo.appendChild(txtNome);

    // Função unificada de arraste da linha inteira (mostrando os personagens junto)
    const iniciarArrastoLinha = (e) => {
      tmDragTierIdx = tIdx;
      tmArrastouTier = true;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", "tier:" + tier.id);

      // Captura a linha inteira como drag image (rótulo + personagens)
      const rect = linha.getBoundingClientRect();
      const clickX = Math.max(15, Math.min(e.clientX - rect.left, rect.width - 15));
      const clickY = Math.max(15, Math.min(e.clientY - rect.top, rect.height - 15));

      if (e.dataTransfer.setDragImage) {
        e.dataTransfer.setDragImage(linha, clickX, clickY);
      }

      setTimeout(() => {
        linha.classList.add("arrastando-linha");
      }, 0);
    };

    const finalizarArrastoLinha = () => {
      tmDragTierIdx = null;
      setTimeout(() => { tmArrastouTier = false; }, 150);
      for (const l of container.querySelectorAll(".tm-linha-tier")) {
        l.classList.remove("arrastando-linha", "tm-linha-over-cima", "tm-linha-over-baixo");
      }
    };

    rotulo.ondragstart = iniciarArrastoLinha;
    rotulo.ondragend = finalizarArrastoLinha;
    rotulo.onclick = () => {
      if (tmArrastouTier) return;
      tmAbrirModalLinha(tier.id);
    };

    // Dragover e Drop na linha inteira para suportar reordenação de tiers
    linha.ondragover = (e) => {
      if (tmDragTierIdx !== null) {
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (tmDragTierIdx === tIdx) {
          linha.classList.remove("tm-linha-over-cima", "tm-linha-over-baixo");
          return;
        }
        const rect = linha.getBoundingClientRect();
        const midY = rect.top + (rect.height / 2);
        if (e.clientY < midY) {
          linha.classList.add("tm-linha-over-cima");
          linha.classList.remove("tm-linha-over-baixo");
        } else {
          linha.classList.add("tm-linha-over-baixo");
          linha.classList.remove("tm-linha-over-cima");
        }
      }
    };

    linha.ondragleave = (e) => {
      if (tmDragTierIdx !== null) {
        linha.classList.remove("tm-linha-over-cima", "tm-linha-over-baixo");
      }
    };

    linha.ondrop = (e) => {
      if (tmDragTierIdx !== null) {
        e.preventDefault();
        e.stopPropagation();
        linha.classList.remove("tm-linha-over-cima", "tm-linha-over-baixo", "arrastando-linha");

        const rect = linha.getBoundingClientRect();
        const inserirAbaixo = e.clientY > (rect.top + (rect.height / 2));
        let novoIdx = tIdx + (inserirAbaixo ? 1 : 0);
        if (tmDragTierIdx < novoIdx) novoIdx--;

        if (novoIdx !== tmDragTierIdx && novoIdx >= 0 && novoIdx < tmEstado.tiers.length) {
          const [movido] = tmEstado.tiers.splice(tmDragTierIdx, 1);
          tmEstado.tiers.splice(novoIdx, 0, movido);
          tmSalvarRascunho();
          tmRenderizarLinhas();
        }
        tmDragTierIdx = null;
      }
    };

    // Contêiner de heróis colocados neste tier
    const itensBox = document.createElement("div");
    itensBox.className = "tm-itens-tier";
    itensBox.dataset.tierId = tier.id;

    // Eventos de Drop na linha
    itensBox.ondragover = (e) => {
      if (tmDragTierIdx !== null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      itensBox.classList.add("tm-drop-hover");
      linha.classList.add("tm-drop-hover");
    };
    itensBox.ondragleave = () => {
      itensBox.classList.remove("tm-drop-hover");
      linha.classList.remove("tm-drop-hover");
    };
    itensBox.ondrop = (e) => {
      if (tmDragTierIdx !== null) return;
      e.preventDefault();
      e.stopPropagation();
      itensBox.classList.remove("tm-drop-hover");
      linha.classList.remove("tm-drop-hover");
      if (!tmDragHeroi) return;

      const heroNome = tmDragHeroi.nome;
      // Remove de qualquer outro tier e do XY para garantir herói único na lista
      for (const t of tmEstado.tiers) {
        t.itens = t.itens.filter(n => n !== heroNome);
      }
      tmEstado.xy.itens = tmEstado.xy.itens.filter(it => it.heroi !== heroNome);

      // Adiciona neste tier
      tier.itens.push(heroNome);
      tmSalvarRascunho();
      tmRenderizarLinhas();
      tmTirarDaBandeja(heroNome);
    };

    // Renderiza cada herói colocado no tier
    tier.itens.forEach((hNome, iIdx) => {
      const h = tmObterHeroi(hNome);
      if (!h) return;
      const card = tmCriarCardHeroi(h, "tier", tier.id, iIdx);
      itensBox.appendChild(card);
    });

    // Ações da linha à direita: alça discreta "=" de arraste (estilo imagem 3)
    const acoes = document.createElement("div");
    acoes.className = "tm-acoes-linha";

    const gripLinha = document.createElement("div");
    gripLinha.className = "tm-grip-linha";
    gripLinha.draggable = true;
    gripLinha.title = T("Arraste para reordenar a linha");
    gripLinha.innerHTML = `<span class="tm-grip-linha-barra"></span><span class="tm-grip-linha-barra"></span>`;
    gripLinha.ondragstart = iniciarArrastoLinha;
    gripLinha.ondragend = finalizarArrastoLinha;

    acoes.appendChild(gripLinha);
    linha.append(rotulo, itensBox, acoes);
    container.appendChild(linha);
  });
}

function tmRenderizarXY() {
  const board = $("tm-xy-board");
  if (!board) return;

  // Atualiza tags de eixos
  $("tm-tag-topo").textContent = tmEstado.xy.rotulos.topo || "Bom";
  $("tm-tag-fundo").textContent = tmEstado.xy.rotulos.fundo || "Ruim";
  $("tm-tag-esq").textContent = tmEstado.xy.rotulos.esq || "Lento";
  $("tm-tag-dir").textContent = tmEstado.xy.rotulos.dir || "Rápido";
  $("tm-xy-label-topo").value = tmEstado.xy.rotulos.topo || "Bom";
  $("tm-xy-label-fundo").value = tmEstado.xy.rotulos.fundo || "Ruim";
  $("tm-xy-label-esq").value = tmEstado.xy.rotulos.esq || "Lento";
  $("tm-xy-label-dir").value = tmEstado.xy.rotulos.dir || "Rápido";

  // Remove itens antigos, mantendo as linhas centrais e tags
  const itensAntigos = board.querySelectorAll(".tm-xy-item");
  for (const el of itensAntigos) el.remove();

  tmEstado.xy.itens.forEach((it) => {
    const h = tmObterHeroi(it.heroi);
    if (!h) return;
    const itemWrapper = document.createElement("div");
    itemWrapper.className = "tm-xy-item";
    itemWrapper.style.left = `${it.x}%`;
    itemWrapper.style.top = `${it.y}%`;

    const card = tmCriarCardHeroi(h, "xy", null, null);
    itemWrapper.appendChild(card);
    board.appendChild(itemWrapper);
    tmLigarArrastoPorToque(card, itemWrapper, it);
  });
}

// O arrastar nativo (HTML5) não existe no toque. Com Pointer Events, dedo e
// caneta movem o ponto pelo tabuleiro; o mouse segue no arrastar nativo, que
// também serve para levar o herói de volta à bandeja.
function tmLigarArrastoPorToque(card, wrapper, item) {
  card.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType === "mouse" || ev.isPrimary === false) return;
    const board = $("tm-xy-board");
    if (!board) return;
    const id = ev.pointerId;
    const x0 = ev.clientX, y0 = ev.clientY;
    let moveu = false;
    card.draggable = false;
    try { card.setPointerCapture(id); } catch (_) {}

    const mover = (e) => {
      if (e.pointerId !== id) return;
      if (!moveu && Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
      moveu = true;
      card._tmMoveu = true;
      e.preventDefault();
      const r = board.getBoundingClientRect();
      const x = Math.max(5, Math.min(95, Math.round(((e.clientX - r.left) / r.width) * 100)));
      const y = Math.max(5, Math.min(95, Math.round(((e.clientY - r.top) / r.height) * 100)));
      item.x = x;
      item.y = y;
      wrapper.style.left = `${x}%`;
      wrapper.style.top = `${y}%`;
      card.classList.add("arrastando");
    };
    const fim = (e) => {
      if (e.pointerId !== id) return;
      card.removeEventListener("pointermove", mover);
      card.removeEventListener("pointerup", fim);
      card.removeEventListener("pointercancel", fim);
      try { card.releasePointerCapture(id); } catch (_) {}
      card.draggable = true;
      card.classList.remove("arrastando");
      if (moveu) {
        tmSalvarRascunho();
        // o click que vem depois do arrasto não deve abrir o modal do herói
        setTimeout(() => { card._tmMoveu = false; }, 0);
      }
    };
    card.addEventListener("pointermove", mover);
    card.addEventListener("pointerup", fim);
    card.addEventListener("pointercancel", fim);
  });
}

function tmCriarCardHeroi(h, origem, tierId, index) {
  const card = document.createElement("div");
  card.className = `tm-card-heroi tam-${tmEstado.configs.tamanhoIcone || "medio"}`;
  card.draggable = true;
  card.dataset.heroi = h.nome;

  // Dragstart
  card.ondragstart = (e) => {
    tmDragHeroi = { tipo: "heroi", nome: h.nome, origem, tierId, index };
    e.dataTransfer.setData("text/plain", JSON.stringify(tmDragHeroi));
    card.classList.add("arrastando");
  };
  card.ondragend = () => {
    card.classList.remove("arrastando");
    tmDragHeroi = null;
  };

  // Imagem do herói. Na bandeja (até 391 heróis) ela só desce perto da área
  // visível da própria bandeja: o lazy nativo pedia ~150 de uma vez.
  const fonte = h.icone || h.arte || TM_RESERVA;
  const img = origem === "pool"
    ? imagemDeGrade(fonte, nomeHeroi(h.nome), null, "tm-card-foto", $("tm-grade-pool"))
    : imagem(fonte, nomeHeroi(h.nome), null, "tm-card-foto");
  // uma troca só: se até a reserva falhar, fica como está
  img.onerror = () => { img.onerror = null; img.src = TM_RESERVA; };
  card.appendChild(img);

  // Elemento e Raridade
  if (tmEstado.configs.mostrarBadges !== false) {
    if (ELEMENTO_ICONE && ELEMENTO_ICONE[h.elemento]) {
      const elBadge = document.createElement("img");
      elBadge.className = "tm-card-el-badge";
      elBadge.src = ELEMENTO_ICONE[h.elemento];
      elBadge.alt = h.elemento;
      card.appendChild(elBadge);
    } else if (ELEMENTO_COR[h.elemento]) {
      const elDot = document.createElement("span");
      elDot.className = "tm-card-el-badge";
      elDot.style.backgroundColor = ELEMENTO_COR[h.elemento];
      card.appendChild(elDot);
    }
    if (h.raridade) {
      const rar = document.createElement("span");
      rar.className = "tm-card-rar-badge";
      rar.textContent = `${h.raridade}★`;
      card.appendChild(rar);
    }
  }

  // Nota / Comentário (badge)
  const nota = tmEstado.comentarios[h.nome];
  if (nota) {
    const badge = document.createElement("span");
    badge.className = "tm-card-nota-badge";
    badge.textContent = "✎";
    badge.title = nota;
    card.appendChild(badge);
  }

  // Nome nos cards se habilitado
  if (tmEstado.configs.mostrarNomes) {
    const nomeSpan = document.createElement("span");
    nomeSpan.className = "tm-card-nome";
    nomeSpan.textContent = nomeHeroi(h.nome);
    card.appendChild(nomeSpan);
  }

  card.title = `${nomeHeroi(h.nome)} • ${ELEMENTO_ROTULO[h.elemento] || h.elemento}${nota ? "\n" + T("Nota:") + " " + nota : ""}`;

  // Cliques
  if (origem === "pool") {
    card.onclick = (e) => {
      e.stopPropagation();
      tmAbrirPopupRapido(h, e);
    };
  } else {
    // Clique ou botão direito em card colocado abre opções do herói
    card.onclick = (e) => {
      e.stopPropagation();
      if (card._tmMoveu) return;
      tmAbrirModalHeroi(h.nome, tierId, origem);
    };
    card.oncontextmenu = (e) => {
      e.preventDefault();
      e.stopPropagation();
      tmAbrirModalHeroi(h.nome, tierId, origem);
    };
  }

  return card;
}

/* Um herói acabou de entrar num tier ou no gráfico. Em vez de refazer a
   bandeja inteira (~390 cartões a cada colocação), sai só o cartão dele e o
   contador acompanha. Dá o mesmo resultado de `tmRenderizarPool`: busca,
   filtros e ordem não mudaram, só a lista de ranqueados ganhou este nome. Se
   ele já não estava na bandeja (veio de outro tier, ou o filtro o escondia),
   não há o que tirar. Devolver herói à bandeja segue pelo desenho completo. */
function tmTirarDaBandeja(nome) {
  const pool = $("tm-grade-pool");
  if (!pool) return;
  let card = null;
  for (const c of pool.children) {
    if (c.dataset.heroi === nome) { card = c; break; }
  }
  if (!card) return;
  largarImagensDeGrade(card);
  card.remove();
  const restam = pool.children.length;
  $("tm-contador-herois").textContent = `${restam} ${restam === 1 ? T("herói") : T("heróis")}`;
}

function tmRenderizarPool() {
  const pool = $("tm-grade-pool");
  if (!pool) return;
  largarImagensDeGrade(pool);
  pool.innerHTML = "";

  // Conjunto de heróis já ranqueados
  const ranqueados = new Set();
  for (const t of tmEstado.tiers) {
    for (const n of t.itens) ranqueados.add(n);
  }
  for (const it of tmEstado.xy.itens) ranqueados.add(it.heroi);

  const termo = (tmBusca || "").trim();

  const filtrados = herois.filter(h => {
    // Heroi já posicionado na tela (tier ou XY) some imediatamente do catálogo lateral
    if (ranqueados.has(h.nome)) return false;

    // Filtro por Elemento
    if (tmFiltroElemento !== "todos" && h.elemento !== tmFiltroElemento) return false;

    // Filtro por Raridade
    if (tmFiltroRaridade !== "todos" && String(h.raridade) !== tmFiltroRaridade) return false;

    // Busca textual bilíngue (EN, PT, apelidos, ML) independente do idioma da página
    if (termo) {
      let extra = (h.elemento === "light" || h.elemento === "dark") ? "ml moonlight" : "";
      if (!correspondeBusca(termo, h.nome, h.nome_pt, h.apelidos, extra)) return false;
    }

    return true;
  });
  // o catálogo chega em ordem do nome em inglês; em pt, com o nome exibido
  // abaixo do avatar, a bandeja parecia fora de ordem
  filtrados.sort((a, b) => nomeHeroi(a.nome).localeCompare(nomeHeroi(b.nome), "pt-BR"));

  $("tm-contador-herois").textContent = `${filtrados.length} ${filtrados.length === 1 ? T("herói") : T("heróis")}`;

  const frag = document.createDocumentFragment();
  filtrados.forEach(h => {
    const card = tmCriarCardHeroi(h, "pool", null, null);
    frag.appendChild(card);
  });
  pool.appendChild(frag);
}

function tmAbrirPopupRapido(h, e) {
  const popup = $("tm-popup-rapido");
  const botoes = $("tm-popup-rapido-botoes");
  $("tm-popup-rapido-titulo").textContent = `${nomeHeroi(h.nome)}:`;
  botoes.innerHTML = "";

  if (tmEstado.modo === "linhas") {
    tmEstado.tiers.forEach(tier => {
      const btn = document.createElement("button");
      btn.className = "tm-popup-btn";
      btn.type = "button";
      const badge = document.createElement("span");
      badge.className = "tm-popup-badge";
      badge.style.background = tier.cor;
      btn.append(badge, " " + tmRotuloTier(tier.nome));
      btn.onclick = () => {
        // Remove de qualquer outro tier e do XY para garantir herói único
        for (const t of tmEstado.tiers) t.itens = t.itens.filter(n => n !== h.nome);
        tmEstado.xy.itens = tmEstado.xy.itens.filter(it => it.heroi !== h.nome);
        tier.itens.push(h.nome);
        tmSalvarRascunho();
        tmRenderizarLinhas();
        tmTirarDaBandeja(h.nome);
        popup.classList.add("oculto");
      };
      botoes.appendChild(btn);
    });
  } else {
    const btn = document.createElement("button");
    btn.className = "tm-popup-btn";
    btn.type = "button";
    btn.textContent = T("+ Adicionar ao Gráfico XY");
    btn.onclick = () => {
      for (const t of tmEstado.tiers) t.itens = t.itens.filter(n => n !== h.nome);
      if (!tmEstado.xy.itens.some(it => it.heroi === h.nome)) {
        tmEstado.xy.itens.push({ heroi: h.nome, x: 50, y: 50 });
      }
      tmSalvarRascunho();
      tmRenderizarXY();
      tmTirarDaBandeja(h.nome);
      popup.classList.add("oculto");
    };
    botoes.appendChild(btn);
  }

  // Posiciona o popup próximo ao cursor
  const x = Math.min(window.innerWidth - 180, Math.max(10, e.clientX - 60));
  const y = Math.min(window.innerHeight - 240, Math.max(10, e.clientY + 10));
  popup.style.left = `${x}px`;
  popup.style.top = `${y}px`;
  popup.classList.remove("oculto");
}

function tmAbrirModalLinha(tierId) {
  const tier = tmEstado.tiers.find(t => t.id === tierId);
  if (!tier) return;
  tmLinhaEmEdicao = tier;

  $("tm-input-nome-linha").value = tier.nome;

  // O seletor de cor personalizada mora dentro da paleta e é criado uma vez só
  // (no HTML): refazer a paleta com innerHTML o destruía. Só os círculos se
  // recriam, sempre antes dele.
  const paleta = $("tm-paleta-cores");
  const inputCor = $("tm-input-cor-custom");
  for (const c of paleta.querySelectorAll(".tm-cor-circulo")) c.remove();
  const corAtual = tmRgbDeCor(tier.cor) ? tier.cor : "#ff7f7f";
  tmCorPendente = corAtual;
  const marcar = (cor) => {
    const c = String(cor || "").toLowerCase();
    for (const el of paleta.querySelectorAll(".tm-cor-circulo")) {
      el.classList.toggle("selecionada", el.dataset.cor === c);
    }
  };
  TM_CORES.forEach(cor => {
    const circulo = document.createElement("span");
    circulo.className = "tm-cor-circulo";
    circulo.dataset.cor = cor.toLowerCase();
    circulo.style.backgroundColor = cor;
    circulo.onclick = () => {
      tmCorPendente = cor;
      marcar(cor);
      inputCor.value = cor;
    };
    paleta.insertBefore(circulo, inputCor);
  });
  marcar(corAtual);
  inputCor.value = /^#[0-9a-f]{6}$/i.test(corAtual) ? corAtual : "#ff7f7f";
  inputCor.title = T("Cor personalizada");
  inputCor.oninput = inputCor.onchange = (e) => {
    tmCorPendente = e.target.value;
    marcar(e.target.value);
  };

  $("tm-modal-linha").classList.remove("oculto");
  $("tm-input-nome-linha").focus();
  $("tm-input-nome-linha").select();
}

function tmAbrirModalHeroi(nome, tierId, origem) {
  const h = tmObterHeroi(nome);
  if (!h) return;
  tmHeroiEmEdicao = { nome, tierId, origem };

  $("tm-modal-heroi-nome").textContent = nomeHeroi(h.nome);
  $("tm-modal-heroi-titulo").textContent = nomeHeroi(h.nome);
  $("tm-modal-heroi-sub").textContent = `${h.raridade}★ • ${ELEMENTO_ROTULO[h.elemento] || h.elemento} • ${(h.classe || '').toUpperCase()}`;
  const fotoModal = $("tm-modal-heroi-img");
  fotoModal.onerror = () => { fotoModal.onerror = null; fotoModal.src = TM_RESERVA; };
  fotoModal.src = h.icone || h.arte || TM_RESERVA;

  $("tm-input-heroi-nota").value = tmEstado.comentarios[nome] || "";

  const boxMover = $("tm-box-mover-tier");
  const selTier = $("tm-select-mover-tier");
  selTier.innerHTML = "";

  if (origem === "tier") {
    boxMover.style.display = "block";
    tmEstado.tiers.forEach(t => {
      const opt = document.createElement("option");
      opt.value = t.id;
      opt.textContent = tmRotuloTier(t.nome);
      if (t.id === tierId) opt.selected = true;
      selTier.appendChild(opt);
    });
  } else {
    boxMover.style.display = "none";
  }

  $("tm-modal-heroi").classList.remove("oculto");
  $("tm-input-heroi-nota").focus();
}

/* Devolve se gravou: cota estourada ou armazenamento bloqueado (aba anônima,
   site sem permissão) não pode virar "Lista salva com sucesso!". */
function tmSalvarLista(nome) {
  try {
    const raw = localStorage.getItem("e7_tiermaker_salvas");
    const salvas = raw ? JSON.parse(raw) : [];
    const nova = {
      id: "save_" + Date.now(),
      nome: nome || tmEstado.titulo || "Tier List",
      data: new Date().toLocaleDateString() + " " + new Date().toLocaleTimeString().slice(0, 5),
      estado: JSON.parse(JSON.stringify(tmEstado))
    };
    salvas.unshift(nova);
    localStorage.setItem("e7_tiermaker_salvas", JSON.stringify(salvas));
    return true;
  } catch (_) {
    return false;
  }
}

function tmAbrirModalSalvas() {
  $("tm-modal-salvas").classList.remove("oculto");
  tmAtualizarListaSalvasUI();
}

function tmAtualizarListaSalvasUI() {
  const container = $("tm-lista-salvas-container");
  if (!container) return;
  container.innerHTML = "";

  let salvas = [];
  try {
    const raw = localStorage.getItem("e7_tiermaker_salvas");
    if (raw) salvas = JSON.parse(raw);
  } catch (_) {}

  if (!salvas.length) {
    container.innerHTML = `<p style="color:var(--ink-3); text-align:center; padding:16px;">${T("Nenhuma lista salva ainda.")}</p>`;
    return;
  }

  salvas.forEach(salva => {
    const item = document.createElement("div");
    item.style.cssText = "display:flex; align-items:center; justify-content:space-between; padding:10px 14px; background:var(--painel-2); border:1px solid var(--borda); border-radius:8px;";

    const info = document.createElement("div");
    const infoNome = document.createElement("b");
    infoNome.style.cssText = "color:#fff; display:block; font-size:14px;";
    infoNome.textContent = salva.nome;
    const infoMeta = document.createElement("span");
    infoMeta.style.cssText = "font-size:11px; color:var(--ink-3);";
    const nTiers = salva.estado && Array.isArray(salva.estado.tiers) ? salva.estado.tiers.length : 0;
    infoMeta.textContent = `${salva.data} • ${nTiers} tiers`;
    info.append(infoNome, infoMeta);

    const acoes = document.createElement("div");
    acoes.style.cssText = "display:flex; gap:6px;";

    const btnCarregar = document.createElement("button");
    btnCarregar.className = "tm-btn tm-btn-destaque";
    btnCarregar.style.padding = "4px 10px";
    btnCarregar.textContent = T("Carregar");
    btnCarregar.onclick = () => {
      tmAplicarEstado(JSON.parse(JSON.stringify(salva.estado)));
      tmSalvarRascunho();
      tmRenderizar();
      $("tm-modal-salvas").classList.add("oculto");
      alert(T("Lista carregada!"));
    };

    const btnExcluir = document.createElement("button");
    btnExcluir.className = "tm-btn tm-btn-perigo";
    btnExcluir.style.padding = "4px 8px";
    btnExcluir.textContent = "✕";
    btnExcluir.title = T("Excluir");
    btnExcluir.onclick = () => {
      const restantes = salvas.filter(s => s.id !== salva.id);
      try {
        localStorage.setItem("e7_tiermaker_salvas", JSON.stringify(restantes));
      } catch (_) {
        alert(T("Não foi possível excluir a lista: o armazenamento do navegador está bloqueado."));
        return;
      }
      salvas = restantes;
      tmAtualizarListaSalvasUI();
    };

    acoes.append(btnCarregar, btnExcluir);
    item.append(info, acoes);
    container.appendChild(item);
  });
}


/* --- Exportar Tier List como Imagem PNG --- */
// Lê o estado (tmEstado), não o DOM: cor do rótulo vem em hex, os heróis vêm
// do catálogo e o modo XY desenha o gráfico de verdade, não a tabela de linhas.
const TM_TAM_ICONE_PNG = { pequeno: 48, medio: 60, grande: 76 };

function tmCarregarImagem(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function tmFotoHeroi(h) {
  return (h && (h.icone || h.arte)) || TM_RESERVA;
}

function tmDesenharTagEixo(ctx, texto, cx, cy) {
  ctx.font = "bold 14px 'Chakra Petch', sans-serif";
  const larg = ctx.measureText(texto).width + 20;
  ctx.fillStyle = "rgba(28, 31, 38, 0.92)";
  ctx.beginPath();
  ctx.roundRect(cx - larg / 2, cy - 14, larg, 28, 6);
  ctx.fill();
  ctx.strokeStyle = "#2f353f";
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = "#c5ccd6";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(texto, cx, cy + 1);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
}

async function tmExportarImagem() {
  mostrarToast(idioma === "en" ? "Generating Tier List image..." : "Gerando imagem da Tier List...", 2000);
  try {
    const tituloInput = $("tm-titulo-input");
    const titulo = (tituloInput && tituloInput.value.trim()) || tmEstado.titulo || "Epic Seven — Tier List";
    const subtitulo = $("tm-subtitulo") ? $("tm-subtitulo").textContent : "";
    const ehXY = tmEstado.modo === "xy";

    if (!ehXY && tmEstado.tiers.length === 0) {
      mostrarToast(idioma === "en" ? "No tiers to export." : "Nenhum tier para exportar.");
      return;
    }

    const dpr = 2; // Alta resolução (2x)
    const largura = 1060;
    const padding = 24;
    const altCabecalho = 80;
    const altLinhaMin = 96;
    const largRotulo = 120;
    const tamCard = 74;
    const gapCards = 8;
    const altBoardXY = 640;

    const cacheImg = new Map();
    const imagem = (src) => {
      if (!cacheImg.has(src)) cacheImg.set(src, tmCarregarImagem(src));
      return cacheImg.get(src);
    };

    let alturaCorpo = 0;
    const dadosLinhas = [];
    if (ehXY) {
      alturaCorpo = altBoardXY + 12;
    } else {
      for (const tier of tmEstado.tiers) {
        const herois = tier.itens.map(tmObterHeroi).filter(Boolean);
        const largDisponivel = largura - (padding * 2) - largRotulo - 20;
        const cardsPorLinha = Math.max(1, Math.floor(largDisponivel / (tamCard + gapCards)));
        const numLinhasCards = Math.max(1, Math.ceil(herois.length / cardsPorLinha));
        const altLinhaCalc = Math.max(altLinhaMin, (numLinhasCards * (tamCard + gapCards)) + 16);
        alturaCorpo += altLinhaCalc + 12;
        dadosLinhas.push({ nome: tier.nome, cor: tier.cor || "#8b5cf6", altura: altLinhaCalc, herois, cardsPorLinha });
      }
    }

    const alturaTotal = padding + altCabecalho + alturaCorpo + 40 + padding;

    const canvas = document.createElement("canvas");
    canvas.width = largura * dpr;
    canvas.height = alturaTotal * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    // Fundo sólido
    ctx.fillStyle = "#15171c";
    ctx.fillRect(0, 0, largura, alturaTotal);

    // Efeito de brilho sutil no topo
    const gradTopo = ctx.createLinearGradient(0, 0, largura, 120);
    gradTopo.addColorStop(0, "rgba(139, 92, 246, 0.12)");
    gradTopo.addColorStop(1, "rgba(56, 189, 248, 0.04)");
    ctx.fillStyle = gradTopo;
    ctx.fillRect(0, 0, largura, 120);

    // Título Principal
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 26px 'Russo One', 'Chakra Petch', sans-serif";
    ctx.fillText(titulo, padding, padding + 34);

    // Subtítulo e marca d'água
    ctx.fillStyle = "#aab2be";
    ctx.font = "500 13px 'Chakra Petch', sans-serif";
    ctx.fillText(subtitulo, padding, padding + 56);

    ctx.fillStyle = "#8b5cf6";
    ctx.font = "bold 13px 'Chakra Petch', sans-serif";
    ctx.textAlign = "right";
    ctx.fillText("EpicSevenBuilds", largura - padding, padding + 34);
    ctx.fillStyle = "#79828f";
    ctx.font = "500 11px sans-serif";
    ctx.fillText(new Date().toLocaleDateString(idioma === "en" ? "en-US" : "pt-BR"), largura - padding, padding + 52);
    ctx.textAlign = "left";

    // Linha divisória
    ctx.strokeStyle = "#2f353f";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding + altCabecalho - 10);
    ctx.lineTo(largura - padding, padding + altCabecalho - 10);
    ctx.stroke();

    let yAtual = padding + altCabecalho;

    if (ehXY) {
      const bx = padding, by = yAtual, bw = largura - padding * 2, bh = altBoardXY;
      ctx.fillStyle = "#1c1f26";
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 12);
      ctx.fill();
      ctx.strokeStyle = "#2f353f";
      ctx.lineWidth = 1;
      ctx.stroke();

      // eixos
      ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx + bw / 2, by + 1);
      ctx.lineTo(bx + bw / 2, by + bh - 1);
      ctx.moveTo(bx + 1, by + bh / 2);
      ctx.lineTo(bx + bw - 1, by + bh / 2);
      ctx.stroke();

      // pontos (a imagem de cada herói, recortada em círculo)
      const tam = TM_TAM_ICONE_PNG[tmEstado.configs.tamanhoIcone] || TM_TAM_ICONE_PNG.medio;
      for (const it of tmEstado.xy.itens) {
        const h = tmObterHeroi(it.heroi);
        if (!h) continue;
        const cx = bx + bw * (it.x / 100);
        const cy = by + bh * (it.y / 100);
        ctx.fillStyle = "#232730";
        ctx.beginPath();
        ctx.arc(cx, cy, tam / 2, 0, Math.PI * 2);
        ctx.fill();
        const img = await imagem(tmFotoHeroi(h)) || await imagem(TM_RESERVA);
        if (img) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(cx, cy, tam / 2, 0, Math.PI * 2);
          ctx.clip();
          ctx.drawImage(img, cx - tam / 2, cy - tam / 2, tam, tam);
          ctx.restore();
        }
        ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, tam / 2, 0, Math.PI * 2);
        ctx.stroke();
        if (tmEstado.configs.mostrarNomes) {
          ctx.fillStyle = "#e7ebf1";
          ctx.font = "600 11px 'Chakra Petch', sans-serif";
          ctx.textAlign = "center";
          ctx.fillText(nomeHeroi(h.nome), cx, cy + tam / 2 + 13);
          ctx.textAlign = "left";
        }
      }

      // rótulos dos eixos por cima dos pontos, como na tela
      const r = tmEstado.xy.rotulos;
      tmDesenharTagEixo(ctx, r.topo || "Bom", bx + bw / 2, by + 26);
      tmDesenharTagEixo(ctx, r.fundo || "Ruim", bx + bw / 2, by + bh - 26);
      ctx.font = "bold 14px 'Chakra Petch', sans-serif";
      tmDesenharTagEixo(ctx, r.esq || "Lento", bx + 12 + (ctx.measureText(r.esq || "Lento").width + 20) / 2, by + bh / 2);
      tmDesenharTagEixo(ctx, r.dir || "Rápido", bx + bw - 12 - (ctx.measureText(r.dir || "Rápido").width + 20) / 2, by + bh / 2);

      yAtual += bh + 12;
    }

    for (const dLinha of dadosLinhas) {
      ctx.fillStyle = "#1c1f26";
      ctx.beginPath();
      ctx.roundRect(padding, yAtual, largura - (padding * 2), dLinha.altura, 8);
      ctx.fill();
      ctx.strokeStyle = "#2f353f";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = dLinha.cor;
      ctx.beginPath();
      ctx.roundRect(padding, yAtual, largRotulo, dLinha.altura, [8, 0, 0, 8]);
      ctx.fill();

      ctx.fillStyle = tmCorContraste(dLinha.cor);
      ctx.font = "bold 18px 'Russo One', 'Chakra Petch', sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(dLinha.nome, padding + (largRotulo / 2), yAtual + (dLinha.altura / 2), largRotulo - 12);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";

      let cX = padding + largRotulo + 12;
      let cY = yAtual + 10;
      let colIdx = 0;

      for (const h of dLinha.herois) {
        if (colIdx >= dLinha.cardsPorLinha) {
          colIdx = 0;
          cX = padding + largRotulo + 12;
          cY += tamCard + gapCards;
        }

        ctx.fillStyle = "#232730";
        ctx.beginPath();
        ctx.roundRect(cX, cY, tamCard, tamCard, 8);
        ctx.fill();

        const img = await imagem(tmFotoHeroi(h));
        if (img) {
          ctx.save();
          ctx.beginPath();
          ctx.roundRect(cX, cY, tamCard, tamCard, 8);
          ctx.clip();
          ctx.drawImage(img, cX, cY, tamCard, tamCard);
          ctx.restore();
        }

        ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
        ctx.beginPath();
        ctx.roundRect(cX, cY, tamCard, tamCard, 8);
        ctx.stroke();

        cX += tamCard + gapCards;
        colIdx++;
      }

      yAtual += dLinha.altura + 12;
    }

    ctx.fillStyle = "#79828f";
    ctx.font = "500 12px 'Chakra Petch', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(idioma === "en" ? "Created with EpicSevenBuilds Tier Maker" : "Criado com o Tier Maker do EpicSevenBuilds", largura / 2, yAtual + 20);

    canvas.toBlob(async (blob) => {
      if (!blob) {
        mostrarToast(idioma === "en" ? "Error generating PNG blob" : "Erro ao gerar arquivo PNG.");
        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `epic7-tierlist-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      if (navigator.clipboard && window.ClipboardItem) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
          mostrarToast(idioma === "en" ? "✅ Tier list saved and copied to clipboard!" : "✅ Tier list salva e copiada para a área de transferência!");
          return;
        } catch (clipErr) {
          console.log("Clipboard write fallback:", clipErr);
        }
      }
      mostrarToast(idioma === "en" ? "✅ Tier list downloaded successfully!" : "✅ Download da Tier List concluído com sucesso!");
    }, "image/png");

  } catch (err) {
    console.error("Erro ao exportar tier list:", err);
    mostrarToast(idioma === "en" ? "❌ Failed to export image." : "❌ Falha ao exportar imagem.");
  }
}
