"use strict";
/* aba Jogador (RTA): parte do public.js carregada só quando a aba abre
   (`garantirParte` no public.js). Divide o mesmo escopo global dele: nome
   declarado aqui não pode repetir um de lá nem de outra parte. */

/* ---------------- guia Jogador (RTA) ---------------- */
let jogOrdem = "jogos";
let jogPoolVisiveis = 0;
let banVisiveis = new WeakMap();

let jogHeroiAberto = null;    // herói do pool com o raio-x aberto
let jogDeepMinimo = 2;        // mínimo de partidas nos confrontos do raio-x
let wraOrdem = "freq";
let wraVisiveis = 0;

const HIST_POR_PAGINA = 20;
let histPagina = 1;
let histFiltros = { busca: "", chips: new Set() };


function classeWr(pct) { return pct >= 55 ? "bom" : (pct <= 45 ? "ruim" : "neutro"); }
function jogHeroi(cod) { return (jog && jog.catalogo.herois[cod]) || { nome: cod, icone: "", elemento: "", emoji: "" }; }
/* O catálogo que vem com a análise só traz o nome em inglês. A tradução sai do
   catálogo de Personagens; herói que não está lá (os que saíram do herodata)
   fica com o nome da análise. */
function jogNomeHeroi(cod) { return nomeHeroiPorCodigo(cod, jogHeroi(cod).nome); }
/* Tudo pelo que as buscas do RTA acham um herói: inglês, pt oficial e
   apelidos, qualquer que seja o idioma da tela. O pt vinha do catálogo do
   Explorador, que fica vazio até alguém abrir aquela aba — e aí procurar
   "Rhan" no pool não achava o Ran. */
function jogTermosHeroi(cod) {
  const h = heroiPorCodigo(cod) || {};
  return [jogHeroi(cod).nome, h.nome, h.nome_pt || (typeof expNomePt === "function" ? expNomePt(cod) : ""), h.apelidos];
}

function mmss(segundos) {
  const s = Math.round(segundos || 0);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const MESES_PT = ["janeiro","fevereiro","março","abril","maio","junho","julho","agosto","setembro","outubro","novembro","dezembro"];
const MESES_EN = ["January","February","March","April","May","June","July","August","September","October","November","December"];

function rotuloDia(iso) {
  const [a, m, d] = (iso || "").split("-").map(Number);
  if (!d) return iso || "—";
  // "hoje" também é o de São Paulo, não o do relógio de quem abre a página
  const [ha, hm, hd] = _formatoDiaSP.format(new Date()).split("-").map(Number);
  const diffDias = Math.round((Date.UTC(ha, hm - 1, hd) - Date.UTC(a, m - 1, d)) / 86400000);
  if (diffDias === 0) return T("Hoje");
  if (diffDias === 1) return T("Ontem");
  return idioma === "en" ? `${MESES_EN[m - 1]} ${d}` : `${d} de ${MESES_PT[m - 1]}`;
}

function seloRank(rank) {
  const el = document.createElement("span");
  el.className = "rank-selo " + (rank || "");
  el.textContent = RANKS_PT[rank] || rank || "—";
  return el;
}

function imgComReserva(info, opcoes = {}) {
  const img = imagem(info.icone, opcoes.alt || "", opcoes.lado, opcoes.classe);
  img.onerror = () => {
    if (info.icone_alt && img.src !== info.icone_alt) { img.src = info.icone_alt; return; }
    img.onerror = null;
    if (opcoes.textoSeFalhar && info.nome) {
      const txt = document.createElement("span");
      txt.className = "texto";
      txt.textContent = info.nome;
      img.replaceWith(txt);
    } else {
      img.remove();
    }
  };
  return img;
}

function retratoHeroi(cod, opcoes = {}) {
  const h = jogHeroi(cod);
  const nome = jogNomeHeroi(cod);
  const img = imagem(h.icone, nome, opcoes.lado || 30, opcoes.classe);
  img.title = opcoes.dica || nome;
  return img;
}

function jogErro(msg, tentar = null) {
  jogErroMsg = typeof msg === "function" ? msg : () => msg;
  jogErroTentar = tentar;
  jogMostrarEspera(false);
  $("jog-carregando").classList.add("oculto");
  $("jog-conteudo").classList.add("oculto");
  if (tentar) avisoComRetry($("jog-erro"), jogErroMsg(), tentar);
  else $("jog-erro").textContent = jogErroMsg();
  $("jog-erro").classList.remove("oculto");
}

function jogLimparErro() {
  jogErroMsg = null;
  jogErroTentar = null;
  $("jog-erro").classList.add("oculto");
}

/* Aviso extra no "Carregando…" enquanto o servidor responde 202. Fica num
   <span> à parte em vez de trocar o texto do #jog-carregando: aquele nó é
   traduzido pela passada do HTML (aplicarIdiomaNoHtml), e reescrevê-lo em
   inglês deixava o "Loading…" preso ao voltar para o português. Com o painel
   já mostrando um recorte (filtro trocado, recarga de 6 h), o aviso aparece
   acima dele — sem isso a espera de minutos parecia clique ignorado. */
function jogMostrarEspera(ativo) {
  let aviso = $("jog-espera");
  if (!ativo) { aviso?.remove(); return; }
  if (!aviso) {
    aviso = document.createElement("span");
    aviso.id = "jog-espera";
    $("jog-carregando").append(aviso);
  }
  aviso.textContent = " " + (idioma === "en" ? "Fetching from the game server…" : "Buscando no servidor do jogo…");
  $("jog-carregando").classList.remove("oculto");
}
window.addEventListener("idiomaTrocado", () => { if ($("jog-espera")) jogMostrarEspera(true); });

/* ---- cabeçalho de perfil ---- */
function desenharPerfil() {
  const perfil = jog.perfil || {};
  const arquivo = jog.arquivo || {};

  $("jog-titulo").textContent = jog.player_name;
  $("jog-mundo").textContent = perfil.world || "";

  const retrato = $("jog-retrato");
  const heroiPerfil = perfil.hero_code ? jogHeroi(perfil.hero_code) : null;
  if (heroiPerfil && heroiPerfil.icone) {
    retrato.src = heroiPerfil.icone;
    retrato.hidden = false;
  } else {
    retrato.hidden = true;
  }

  const sub = $("jog-sub");
  sub.textContent = "";
  const partes = [];
  if (perfil.ranking) partes.push(`Rank ${numero(perfil.ranking)}`);
  if (perfil.clan) partes.push(perfil.clan);
  if (perfil.season_record) {
    const r = perfil.season_record;
    partes.push(idioma === "en" ? `season: ${r.wins}W ${r.losses}L (${pct(r.win_rate)})` : `temporada: ${r.wins}V ${r.losses}D (${pct(r.win_rate)})`);
  }
  for (const t of partes) {
    const s = document.createElement("span");
    s.textContent = t;
    sub.appendChild(s);
  }

  const historico = jog.match_history || [];
  const meuRank = perfil.grade_code || (historico.length ? historico[0].myRank : "");
  const selo = $("jog-selo-rank");
  selo.className = "rank-selo " + (meuRank || "");
  selo.textContent = RANKS_PT[meuRank] || meuRank || "";
  selo.classList.toggle("oculto", !meuRank);

  $("jog-temporada-nome").textContent = historico.length ? (historico[0].season_name || "") : "";

  const pontos = [];
  if (perfil.points != null) pontos.push(`${numero(perfil.points)} ${idioma === "en" ? "points" : "pontos"}`);
  if (perfil.top_percent != null) pontos.push(`top ${perfil.top_percent}%`);
  $("jog-pontos").textContent = pontos.join(" · ");
}

/* ---- tiles ---- */
function desenharTiles() {
  const o = jog.overall, fp = jog.pick_position.first_pick, sp = jog.pick_position.second_pick;
  const seq = jog.sequencia || {};
  const box = $("jog-tiles");
  box.textContent = "";

  box.append(
    tile("Partidas", numero(o.total_matches), "no período escolhido"),
    tile("Taxa de vitória", pct(o.win_rate), idioma === "en" ? `${o.wins}W · ${o.losses}L` : `${o.wins}V · ${o.losses}D`, "wr " + classeWr(o.win_rate)),
    tile("1º pick", fp.total ? pct(fp.win_rate) : "—",
         fp.total ? (idioma === "en" ? `${fp.wins}W in ${fp.total}` : `${fp.wins}V em ${fp.total}`) : "sem partidas",
         fp.total ? "wr " + classeWr(fp.win_rate) : ""),
    tile("2º pick", sp.total ? pct(sp.win_rate) : "—",
         sp.total ? (idioma === "en" ? `${sp.wins}W in ${sp.total}` : `${sp.wins}V em ${sp.total}`) : "sem partidas",
         sp.total ? "wr " + classeWr(sp.win_rate) : ""),
    tile("Duração média", mmss(jog.duration.avg_duration_seconds),
         `${(jog.duration.avg_turns || 0).toFixed(1)} ${idioma === "en" ? ((jog.duration.avg_turns || 0) === 1 ? "turn" : "turns") : T("turnos")}`),
    tile("Sequência", seq.atual ? `${seq.atual}${seq.tipo === "win" ? (idioma === "en" ? "W" : "V") : (idioma === "en" ? "L" : "D")}` : "—",
         idioma === "en" ? `best: ${seq.melhor_vitorias || 0}W · worst: ${seq.pior_derrotas || 0}L` : `melhor: ${seq.melhor_vitorias || 0}V · pior: ${seq.pior_derrotas || 0}D`,
         seq.atual ? "wr " + (seq.tipo === "win" ? "bom" : "ruim") : ""),
  );
}

/* ---- pool de heróis ---- */
const POOL_INICIAL = 26;

function poolFiltrado() {
  const minimo = Math.max(1, Number($("jog-min").value) || 1);
  const termo = ($("jog-pool-busca").value || "").trim();
  const itens = Object.entries(jog.hero_stats || {})
    .map(([cod, s]) => ({ cod, ...s }))
    .filter(h => h.played >= minimo)
    .filter(h => !termo || correspondeBusca(termo, ...jogTermosHeroi(h.cod)));

  itens.sort((a, b) => jogOrdem === "wr"
    ? (b.win_rate - a.win_rate) || (b.played - a.played)
    : (b.played - a.played) || (b.win_rate - a.win_rate));
  return itens;
}

function desenharPool() {
  const box = $("jog-pool");
  const boxMais = $("jog-pool-mais");
  const itens = poolFiltrado();

  $("jog-pool-sub").textContent = idioma === "en"
    ? `${itens.length} hero${itens.length === 1 ? "" : "es"} · click for deep dive`
    : `${itens.length} herói${itens.length === 1 ? "" : "s"} · clique para o raio-x`;
  boxMais.textContent = "";
  if (!itens.length) { vazio(box, "Nenhum herói com esse mínimo de partidas."); return; }

  const maior = Math.max(...itens.map(h => h.played));
  if (jogPoolVisiveis < 1) jogPoolVisiveis = Math.min(POOL_INICIAL, itens.length);
  const visiveis = itens.slice(0, jogPoolVisiveis);
  const frag = document.createDocumentFragment();

  for (const h of visiveis) {
    const heroi = jogHeroi(h.cod);
    const nome = jogNomeHeroi(h.cod);
    const card = document.createElement("div");
    card.dataset.cod = h.cod;
    card.className = "pool-card" + (h.played < 3 ? " pouco" : "") + (h.cod === jogHeroiAberto ? " sel" : "");
    card.setAttribute("role", "button");
    card.setAttribute("tabindex", "0");
    card.title = (idioma === "en"
      ? `${nome} · ${h.played} match(es) · ${pct(h.win_rate)}`
        + (h.banned ? ` · banned ${h.banned}x` : "")
        + `\ndmg ${numero(h.avg_damage)} · taken ${numero(h.avg_damage_taken)} · heal ${numero(h.avg_healing)}`
      : `${nome} · ${h.played} partida(s) · ${pct(h.win_rate)}`
        + (h.banned ? ` · banido ${h.banned}x` : "")
        + `\ndano ${numero(h.avg_damage)} · recebido ${numero(h.avg_damage_taken)} · cura ${numero(h.avg_healing)}`);

    const img = imagem(heroi.icone, nome, 48);
    if (heroi.elemento) img.classList.add("el-" + heroi.elemento);

    const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = nome;
    const wr = document.createElement("span"); wr.className = "wr " + classeWr(h.win_rate); wr.textContent = pct(h.win_rate);
    const qt = document.createElement("div"); qt.className = "qt";
    qt.textContent = idioma === "en"
      ? `${h.played} match${h.played === 1 ? "" : "es"}`
      : `${h.played} partida${h.played === 1 ? "" : "s"}`;

    const barra = document.createElement("div");
    barra.className = "barra-wr" + (h.win_rate < 50 ? " ruim" : "");
    const i = document.createElement("i");
    i.style.width = Math.max(4, Math.round((h.played / maior) * 100)) + "%";
    barra.appendChild(i);

    card.append(img, nm, wr, qt, barra);

    const abrir = () => abrirRaioX(h.cod);
    card.onclick = abrir;
    card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } };
    frag.appendChild(card);
  }

  box.textContent = "";
  box.appendChild(frag);

  if (jogPoolVisiveis < itens.length) {
    const restantes = itens.length - jogPoolVisiveis;
    const botao = document.createElement("button");
    botao.textContent = idioma === "en"
      ? `See more heroes (${restantes} remaining)`
      : `Ver mais heróis (${restantes} restante${restantes === 1 ? "" : "s"})`;
    botao.onclick = () => { jogPoolVisiveis = itens.length; desenharPool(); };
    boxMais.appendChild(botao);
  }
}

/* ---- raio-x de um herói (mesmas leituras do deep dive do analyzer) ---- */
function partidasComHeroi(cod) {
  return (jog.match_history || []).filter(p => (p.myPicks || []).includes(cod) && p.enemyBan !== cod);
}

function agrupar(pares) {
  const mapa = new Map();
  for (const [chave, venceu] of pares) {
    const item = mapa.get(chave) || { total: 0, wins: 0 };
    item.total++; if (venceu) item.wins++;
    mapa.set(chave, item);
  }
  for (const v of mapa.values()) v.win_rate = taxa(v.wins, v.total);
  return mapa;
}

function tabelaDePosicao(partidas, primeiro) {
  const doLado = partidas.filter(p => !!p.myFirstPick === primeiro);
  const linhas = [];
  for (let slot = 0; slot < 5; slot++) {
    const naPosicao = doLado.filter(p => p.__slot === slot);
    const vitorias = naPosicao.filter(p => p.result === "win").length;
    linhas.push({
      slot: slot + 1,
      total: naPosicao.length,
      parte: doLado.length ? (naPosicao.length / doLado.length) * 100 : 0,
      win_rate: naPosicao.length ? taxa(vitorias, naPosicao.length) : null
    });
  }
  return { doLado, linhas };
}

function caixaDePosicao(partidas, primeiro) {
  const { doLado, linhas } = tabelaDePosicao(partidas, primeiro);
  const vitorias = doLado.filter(p => p.result === "win").length;

  const caixa = document.createElement("div"); caixa.className = "deep-caixa";
  const h4 = document.createElement("h4");
  h4.textContent = primeiro
    ? (idioma === "en" ? "Draft position (1st pick)" : "Posição no draft (1º pick)")
    : (idioma === "en" ? "Draft position (2nd pick)" : "Posição no draft (2º pick)");
  const obs = document.createElement("div"); obs.className = "obs";
  obs.textContent = doLado.length
    ? (idioma === "en"
        ? `Overall: ${pct(taxa(vitorias, doLado.length))} (${doLado.length} match${doLado.length === 1 ? "" : "es"})`
        : `Geral: ${pct(taxa(vitorias, doLado.length))} (${doLado.length} partida${doLado.length === 1 ? "" : "s"})`)
    : (idioma === "en" ? "No matches on this side." : "Sem partidas desse lado.");
  caixa.append(h4, obs);

  if (doLado.length) {
    const tabela = document.createElement("table"); tabela.className = "deep-tabela";
    const thead = document.createElement("thead");
    const trh = document.createElement("tr");
    const colunas = idioma === "en"
      ? ["Pick", "Matches", "% of matches", "Win rate"]
      : ["Escolha", "Partidas", "% das partidas", "Taxa de vitória"];
    for (const t of colunas) {
      const th = document.createElement("th"); th.textContent = t; trh.appendChild(th);
    }
    thead.appendChild(trh);
    const tbody = document.createElement("tbody");
    for (const l of linhas) {
      const tr = document.createElement("tr");
      const c1 = document.createElement("td");
      c1.textContent = idioma === "en"
        ? (l.slot === 1 ? "1st" : l.slot === 2 ? "2nd" : l.slot === 3 ? "3rd" : `${l.slot}th`)
        : `${l.slot}º`;
      const c2 = document.createElement("td"); c2.textContent = l.total;
      const c3 = document.createElement("td"); c3.textContent = pct(l.parte);
      const c4 = document.createElement("td");
      if (l.win_rate == null) { c4.textContent = "—"; }
      else { c4.className = "wr " + classeWr(l.win_rate); c4.textContent = pct(l.win_rate); }
      tr.append(c1, c2, c3, c4);
      tbody.appendChild(tr);
    }
    tabela.append(thead, tbody);
    caixa.appendChild(tabela);
  }
  return caixa;
}

function caixaMini(titulo, itens, textoVazio) {
  const caixa = document.createElement("div"); caixa.className = "deep-caixa";
  const h4 = document.createElement("h4"); h4.textContent = T(titulo);
  caixa.appendChild(h4);

  if (!itens.length) { vazio(caixa, textoVazio); return caixa; }

  const grade = document.createElement("div"); grade.className = "mini-grade";
  for (const item of itens) {
    const heroi = jogHeroi(item.cod);
    const nome = jogNomeHeroi(item.cod);
    const el = document.createElement("div"); el.className = "mini-heroi";
    el.title = idioma === "en"
      ? `${nome} · ${item.total} match(es) · ${pct(item.win_rate)}`
      : `${nome} · ${item.total} partida(s) · ${pct(item.win_rate)}`;
    const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = nome;
    const wr = document.createElement("span"); wr.className = "wr " + classeWr(item.win_rate); wr.textContent = pct(item.win_rate);
    const qt = document.createElement("div"); qt.className = "qt";
    qt.textContent = `${item.total} ${idioma === "en" ? "games" : "jogos"}`;
    el.append(imagem(heroi.icone, nome, 38), nm, wr, qt);
    grade.appendChild(el);
  }
  caixa.appendChild(grade);
  return caixa;
}

function abrirRaioX(cod) {
  jogHeroiAberto = jogHeroiAberto === cod ? null : cod;
  for (const c of document.querySelectorAll("#jog-pool .pool-card")) {
    c.classList.toggle("sel", c.dataset.cod === jogHeroiAberto);
  }
  desenharRaioX();
  if (jogHeroiAberto) $("jog-deep").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

/* Atalho "escolhas mais frequentes": só abre. `abrirRaioX` alterna, e o
   segundo clique no mesmo herói fechava o painel em vez de levar até ele. */
function mostrarRaioX(cod) {
  if (jogHeroiAberto !== cod) { abrirRaioX(cod); return; }
  $("jog-deep").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function desenharRaioX() {
  const box = $("jog-deep");
  box.textContent = "";
  box.classList.toggle("oculto", !jogHeroiAberto);
  if (!jogHeroiAberto) return;

  const cod = jogHeroiAberto;
  const heroi = jogHeroi(cod);
  const stats = (jog.hero_stats || {})[cod] || { played: 0, win_rate: 0, ban_rate: 0 };
  const partidas = partidasComHeroi(cod);
  // guardamos a posição em que ele foi escolhido para não recalcular na tabela
  for (const p of partidas) p.__slot = (p.myPicks || []).indexOf(cod);

  const painel = document.createElement("div"); painel.className = "deep";

  const cab = document.createElement("div"); cab.className = "deep-cab";
  const nomeBloco = document.createElement("div");
  const nomeHeroiAberto = jogNomeHeroi(cod);
  const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = nomeHeroiAberto;
  const resumo = document.createElement("div"); resumo.className = "resumo";
  resumo.textContent = idioma === "en"
    ? `${stats.played} matches · ${pct(stats.win_rate)} win rate · banned in ${pct(stats.ban_rate)} of picks`
    : `${stats.played} partidas · ${pct(stats.win_rate)} de vitórias · banido em ${pct(stats.ban_rate)} das escolhas`;
  nomeBloco.append(nm, resumo);
  const espaco = document.createElement("span"); espaco.className = "espaco";
  const fechar = document.createElement("button"); fechar.textContent = "✕";
  fechar.title = T("Fechar");
  fechar.onclick = () => abrirRaioX(cod);
  cab.append(imagem(heroi.icone, nomeHeroiAberto, 52), nomeBloco, espaco, fechar);
  painel.appendChild(cab);

  const media = document.createElement("div"); media.className = "deep-ferramentas";
  const rotMedia = document.createElement("span");
  rotMedia.textContent = idioma === "en"
    ? `Match averages: ${numero(stats.avg_damage)} dmg · ${numero(stats.avg_damage_taken)} taken · ${numero(stats.avg_healing)} heal · ${stats.avg_kills} kills`
    : `Médias por partida: ${numero(stats.avg_damage)} de dano · ${numero(stats.avg_damage_taken)} recebido · ${numero(stats.avg_healing)} de cura · ${stats.avg_kills} abates`;
  media.appendChild(rotMedia);
  painel.appendChild(media);

  const ferramentas = document.createElement("div"); ferramentas.className = "deep-ferramentas";
  let quatro = null;   // os quadros de confronto, montados mais abaixo
  const rot = document.createElement("span"); rot.textContent = T("Mínimo de partidas nos confrontos");
  const campo = document.createElement("input");
  campo.type = "number"; campo.min = "1"; campo.value = String(jogDeepMinimo); campo.style.width = "62px";
  // só os quatro quadros de confronto dependem do mínimo: refazer o painel
  // inteiro recriaria este input e mandaria o foco para o <body> no meio da
  // digitação (o 2º dígito, depois da pausa do debounce, se perdia)
  campo.oninput = debounce(() => {
    jogDeepMinimo = Math.max(1, Number(campo.value) || 1);
    if (jogHeroiAberto !== cod || !quatro.isConnected) return;
    const novo = montarQuatro();
    quatro.replaceWith(novo);
    quatro = novo;
  }, 250);
  ferramentas.append(rot, campo);
  painel.appendChild(ferramentas);

  const grid = document.createElement("div"); grid.className = "deep-grid";
  grid.append(caixaDePosicao(partidas, true), caixaDePosicao(partidas, false));
  painel.appendChild(grid);

  // parceiros: quem mais entrou junto no mesmo time
  const paresParceiros = [];
  const paresContra = [];
  for (const p of partidas) {
    const venceu = p.result === "win";
    for (const outro of p.myPicks || []) {
      if (outro !== cod && outro !== p.enemyBan) paresParceiros.push([outro, venceu]);
    }
    for (const inimigo of p.enemyPicks || []) {
      if (inimigo !== p.myBan) paresContra.push([inimigo, venceu]);
    }
  }

  const ordenar = (mapa, melhores) => [...mapa.entries()]
    .map(([cod, v]) => ({ cod, ...v }))
    .filter(v => v.total >= jogDeepMinimo)
    .sort((a, b) => melhores
      ? (b.win_rate - a.win_rate) || (b.total - a.total)
      : (a.win_rate - b.win_rate) || (b.total - a.total))
    .slice(0, 8);

  const parceiros = agrupar(paresParceiros);
  const contra = agrupar(paresContra);

  function montarQuatro() {
    const q = document.createElement("div"); q.className = "deep-quatro";
    q.append(
      caixaMini("🤝 Melhores parceiros", ordenar(parceiros, true), "Sem parceiro com esse mínimo."),
      caixaMini("💔 Piores parceiros", ordenar(parceiros, false), "Sem parceiro com esse mínimo."),
      caixaMini("✅ Bom contra", ordenar(contra, true), "Sem adversário com esse mínimo."),
      caixaMini("❌ Ruim contra", ordenar(contra, false), "Sem adversário com esse mínimo."),
    );
    return q;
  }
  quatro = montarQuatro();
  painel.appendChild(quatro);

  box.appendChild(painel);
}

/* ---- win rate contra cada herói inimigo ---- */
const WRA_INICIAL = 26;

function matchupsInimigos() {
  const pares = [];
  for (const p of jog.match_history || []) {
    const venceu = p.result === "win";
    for (const cod of p.enemyPicks || []) {
      if (cod !== p.myBan) pares.push([cod, venceu]);   // banido não chegou a jogar
    }
  }
  return agrupar(pares);
}

function desenharWra() {
  const box = $("jog-wra");
  const boxMais = $("jog-wra-mais");
  const minimo = Math.max(1, Number($("jog-wra-min").value) || 1);
  const termo = ($("jog-wra-busca").value || "").trim();
  const geral = jog.overall.win_rate;

  let itens = [...matchupsInimigos().entries()]
    .map(([cod, v]) => ({ cod, ...v, dif: v.win_rate - geral }))
    .filter(v => v.total >= minimo)
    .filter(v => !termo || correspondeBusca(termo, ...jogTermosHeroi(v.cod)));

  itens.sort((a, b) => wraOrdem === "wr" ? (b.win_rate - a.win_rate) || (b.total - a.total)
    : wraOrdem === "dif" ? (b.dif - a.dif) || (b.total - a.total)
    : (b.total - a.total) || (b.win_rate - a.win_rate));

  $("jog-wra-sub").textContent = idioma === "en"
    ? `${itens.length} hero${itens.length === 1 ? "" : "es"} · compared to overall win rate (${pct(geral)})`
    : `${itens.length} herói${itens.length === 1 ? "" : "s"} · comparado com a taxa de vitória geral (${pct(geral)})`;
  boxMais.textContent = "";
  if (!itens.length) { vazio(box, "Nenhum adversário com esse mínimo de partidas."); return; }

  if (wraVisiveis < 1) wraVisiveis = Math.min(WRA_INICIAL, itens.length);
  const frag = document.createDocumentFragment();

  for (const item of itens.slice(0, wraVisiveis)) {
    const heroi = jogHeroi(item.cod);
    const nome = jogNomeHeroi(item.cod);
    const card = document.createElement("div"); card.className = "wra-card";
    card.title = idioma === "en"
      ? `${nome} · ${item.total} match(es) · ${pct(item.win_rate)}`
      : `${nome} · ${item.total} partida(s) · ${pct(item.win_rate)}`;

    const img = imagem(heroi.icone, nome, 42);
    if (heroi.elemento) img.classList.add("el-" + heroi.elemento);
    const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = nome;
    const wr = document.createElement("span"); wr.className = "wr " + classeWr(item.win_rate); wr.textContent = pct(item.win_rate);
    const dif = document.createElement("span");
    dif.className = "dif " + (item.dif >= 0 ? "bom" : "ruim");
    dif.textContent = `${item.dif >= 0 ? "+" : ""}${item.dif.toFixed(1)} ${idioma === "en" ? "pp vs. average" : "p.p. vs. média"}`;
    const qt = document.createElement("span"); qt.className = "qt"; qt.textContent = `${item.total} ` + (idioma === "en" ? "games" : "jogos");

    card.append(img, nm, wr, dif, qt);
    const meter = document.createElement("span"); meter.className = "arena-matchup-meter";
    meter.setAttribute("aria-hidden", "true");
    const fill = document.createElement("i"); fill.style.width = Math.min(100, Math.max(0, item.win_rate)) + "%";
    meter.append(fill); card.append(meter);
    frag.appendChild(card);
  }

  box.textContent = "";
  box.appendChild(frag);

  if (wraVisiveis < itens.length) {
    const restantes = itens.length - wraVisiveis;
    const botao = document.createElement("button");
    botao.textContent = idioma === "en"
      ? `See more (${restantes} remaining)`
      : `Ver mais (${restantes} restante${restantes === 1 ? "" : "s"})`;
    botao.onclick = () => { wraVisiveis = itens.length; desenharWra(); };
    boxMais.appendChild(botao);
  }
}

/* ---- prebans, bans e quebras por categoria ---- */
const BANS_INICIAL = 12;

function listaBans(box, mapa, textoVazio) {
  const itens = Object.entries(mapa || {}).sort((a, b) => b[1].count - a[1].count);
  if (window.ArenaUI?.bans) {
    window.ArenaUI.bans(box, itens, jogHeroi, T(textoVazio), (banVisiveis.get(box) || 0) > 5,
      aberto => banVisiveis.set(box, aberto ? itens.length : 5));
    return;
  }
  if (!itens.length) { vazio(box, textoVazio); banVisiveis.delete(box); return; }

  let visto = banVisiveis.get(box);
  if (!visto) { visto = Math.min(BANS_INICIAL, itens.length); banVisiveis.set(box, visto); }

  box.textContent = "";
  for (const [cod, info] of itens.slice(0, visto)) {
    const heroi = jogHeroi(cod);
    const nome = jogNomeHeroi(cod);
    const el = document.createElement("span");
    el.className = "ban";
    el.title = idioma === "en"
      ? `${nome} · ${info.count}x (${pct(info.rate)} of matches) · ${pct(info.win_rate)} win rate`
      : `${nome} · ${info.count}x (${pct(info.rate)} das partidas) · ${pct(info.win_rate)} de vitórias`;
    const nm = document.createElement("span"); nm.textContent = nome;
    const qt = document.createElement("span"); qt.className = "qt"; qt.textContent = `${info.count}x`;
    el.append(imagem(heroi.icone, "", 26), nm, qt);
    box.appendChild(el);
  }

  if (visto < itens.length) {
    const restantes = itens.length - visto;
    const botao = document.createElement("button");
    botao.className = "ban-mais";
    botao.textContent = `+${restantes} ` + (idioma === "en" ? "more" : "mais");
    botao.onclick = () => { banVisiveis.set(box, itens.length); listaBans(box, mapa, textoVazio); };
    box.appendChild(botao);
  }
}

/* Os painéis de quebra (rank, servidor, horário, adversários) mostram 5 linhas
   e escondem o resto atrás de um botão — a lista de adversários chega a 20 e
   empurrava o histórico para muito longe. */
const LIMITE_QUEBRA = 5;

function limitarLinhas(box, limite = LIMITE_QUEBRA) {
  const linhas = [...box.querySelectorAll(".rank-linha")];
  if (linhas.length <= limite) return;

  let aberto = false;
  const rodape = document.createElement("div"); rodape.className = "mais-partidas";
  const botao = document.createElement("button");
  const aplicar = () => {
    linhas.forEach((l, i) => l.classList.toggle("oculto", !aberto && i >= limite));
    botao.textContent = aberto ? T("Mostrar menos") : (idioma === "en" ? `Show more ${linhas.length - limite}` : `Mostrar mais ${linhas.length - limite}`);
    botao.setAttribute("aria-expanded", String(aberto));
  };
  botao.onclick = () => { aberto = !aberto; aplicar(); };
  aplicar();
  rodape.appendChild(botao);
  box.appendChild(rodape);
}

function quebraPor(box, mapa, rotulos) {
  const itens = Object.entries(mapa || {}).sort((a, b) => b[1].total - a[1].total);
  if (!itens.length) { vazio(box, "Sem partidas no período."); return; }

  const maior = Math.max(...itens.map(i => i[1].total));
  box.textContent = "";
  for (const [chave, v] of itens) {
    const linha = document.createElement("div");
    linha.className = "rank-linha";
    const nm = document.createElement("span"); nm.className = "nm"; nm.textContent = (rotulos && rotulos[chave]) || chave;
    const bar = document.createElement("span"); bar.className = "rank-bar"; bar.style.width = Math.max(3, Math.round((v.total / maior) * 90)) + "px";
    const qt = document.createElement("span"); qt.className = "qt"; qt.textContent = `${v.total} · `;
    const wr = document.createElement("span"); wr.className = "wr " + classeWr(v.win_rate); wr.style.fontSize = "13px"; wr.textContent = pct(v.win_rate);
    linha.append(nm, bar, qt, wr);
    box.appendChild(linha);
  }
  limitarLinhas(box);
}

function desenharAdversarios() {
  const box = $("jog-adversarios");
  const itens = jog.adversarios_frequentes || [];
  if (!itens.length) { vazio(box, "Ninguém apareceu duas vezes no período."); return; }

  const maior = Math.max(...itens.map(i => i.total));
  box.textContent = "";
  for (const adv of itens) {
    const linha = document.createElement("div"); linha.className = "rank-linha";
    const nm = document.createElement("span"); nm.className = "nm";
    nm.textContent = adv.name;
    nm.title = `${adv.name} · ${RANKS_PT[adv.rank] || adv.rank} · ${adv.server}`;
    const bar = document.createElement("span"); bar.className = "rank-bar"; bar.style.width = Math.max(3, Math.round((adv.total / maior) * 70)) + "px";
    const qt = document.createElement("span"); qt.className = "qt"; qt.textContent = `${adv.total}x · `;
    const wr = document.createElement("span"); wr.className = "wr " + classeWr(adv.win_rate); wr.style.fontSize = "13px"; wr.textContent = pct(adv.win_rate);
    linha.append(nm, bar, qt, wr);
    box.appendChild(linha);
  }
  limitarLinhas(box);
}

/* ---- histórico de partidas ---- */
function historicoFiltrado() {
  const chips = histFiltros.chips;
  const termo = histFiltros.busca.trim().toLowerCase();
  // O mesmo herói aparece em centenas de partidas; o veredito sai uma vez por
  // código em vez de normalizar o nome dele de novo a cada linha do arquivo.
  const veredito = new Map();
  const bate = c => {
    if (!veredito.has(c)) veredito.set(c, correspondeBusca(termo, ...jogTermosHeroi(c)));
    return veredito.get(c);
  };

  return (jog.match_history || []).filter(p => {
    if (chips.has("fp") && !p.myFirstPick) return false;
    if (chips.has("sp") && p.myFirstPick) return false;
    if (chips.has("win") && p.result !== "win") return false;
    if (chips.has("loss") && p.result === "win") return false;

    if (termo) {
      const adversario = (p.opponent || {}).name || "";
      if (adversario.toLowerCase().includes(termo)) return true;
      const codigos = [...(p.myPicks || []), ...(p.enemyPicks || []),
                       ...(p.myPrebans || []), ...(p.enemyPrebans || [])];
      return codigos.some(bate);
    }
    return true;
  });
}

function filaDeRetratos(codigos, opcoes = {}) {
  const fila = document.createElement("div");
  fila.className = "hist-fila" + (opcoes.dir ? " dir" : "") + (opcoes.preban ? " preban" : "");
  (codigos || []).forEach((cod, idx) => {
    const wrap = document.createElement("span");
    wrap.className = "hist-slot" + (opcoes.preban ? " preban" : "");
    const img = retratoHeroi(cod, { lado: opcoes.preban ? 24 : 30 });
    wrap.appendChild(img);

    const isProtegido = !opcoes.preban && ((codigos || []).length === 5) && (idx === 2);
    const isBanido = (opcoes.banido === cod);

    if (isBanido) {
      img.classList.add("apagado");
      wrap.classList.add("slot-banido");
      img.title += idioma === "en" ? " · banned in draft" : " · banido no draft";
      const x = document.createElement("span");
      x.className = "badge-ban";
      x.textContent = "✕";
      wrap.appendChild(x);
    } else if (isProtegido) {
      img.classList.add("protegido");
      wrap.classList.add("slot-protegido");
      img.title += idioma === "en" ? " · protected pick" : " · herói protegido";
      const esc = document.createElement("span");
      esc.className = "badge-prot";
      esc.title = idioma === "en" ? "Protected hero" : "Herói protegido";
      esc.innerHTML = `<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>`;
      wrap.appendChild(esc);
    }
    fila.appendChild(wrap);
  });
  return fila;
}

function blocoQuem(nome, rank, dir, isFirstPick) {
  const box = document.createElement("div");
  box.className = "hist-quem" + (dir ? " dir" : "");
  const topo = document.createElement("div");
  topo.className = "hist-quem-topo";
  const nm = document.createElement("div");
  nm.className = "nm";
  nm.textContent = nome || "—";
  nm.title = nome || "";
  if (isFirstPick) {
    const fp = document.createElement("span");
    fp.className = "hist-fp";
    fp.textContent = "FP";
    fp.title = typeof T === "function" ? T("Escolheu primeiro") : "Escolheu primeiro";
    topo.append(dir ? fp : nm, dir ? nm : fp);
  } else {
    topo.append(nm);
  }
  const rk = document.createElement("div");
  rk.className = "rk";
  rk.textContent = (typeof RANKS_PT !== "undefined" && RANKS_PT[rank]) || rank || "";
  box.append(topo, rk);
  return box;
}

function linhaDePartida(p) {
  const venceu = p.result === "win";
  const linha = document.createElement("div");
  linha.className = "hist-linha" + (venceu ? "" : " perdeu");
  linha.setAttribute("role", "button");
  linha.setAttribute("tabindex", "0");
  linha.setAttribute("aria-expanded", "false");

  const vs = document.createElement("span");
  vs.className = "hist-vs";
  vs.textContent = "VS";

  const data = document.createElement("div"); data.className = "hist-data";
  const dia = document.createElement("b");
  const [ano, mes, d] = diaDaPartida(p).split("-");
  dia.textContent = d ? `${d}/${mes}` : "—";
  const pontos = document.createElement("span");
  if (typeof p.pointChange === "number") {
    pontos.textContent = `${p.pointChange > 0 ? "+" : ""}${p.pointChange}`;
    pontos.className = "wr " + (p.pointChange >= 0 ? "bom" : "ruim");
  } else {
    pontos.textContent = `${p.duration || "—"}`;
  }
  const resultado = document.createElement("span"); resultado.className = "arena-match-result";
  resultado.textContent = venceu ? (idioma === "en" ? "Victory" : "Vitória") : (idioma === "en" ? "Defeat" : "Derrota");
  data.append(resultado, dia, pontos);

  const meuFP = p.myFirstPick === true;
  const advFP = p.myFirstPick === false;

  linha.append(
    blocoQuem(jog.player_name, p.myRank, false, meuFP),
    filaDeRetratos(p.myPrebans, { preban: true }),
    filaDeRetratos(p.myPicks, { banido: p.enemyBan }),
    vs,
    filaDeRetratos(p.enemyPicks, { dir: true, banido: p.myBan }),
    filaDeRetratos(p.enemyPrebans, { dir: true, preban: true }),
    blocoQuem((p.opponent || {}).name, (p.opponent || {}).rank, true, advFP),
    data,
  );

  const abrir = () => {
    const aberto = linha.nextElementSibling && linha.nextElementSibling.classList.contains("hist-detalhe");
    linha.setAttribute("aria-expanded", String(!aberto));
    if (aberto) { linha.nextElementSibling.remove(); return; }
    linha.after(montarDetalhe(p));
  };
  linha.onclick = abrir;
  linha.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } };
  return linha;
}

function cartaoDeHeroi(cod, eq, banido, primeiroPick, protegido) {
  const heroi = jogHeroi(cod);
  const nome = jogNomeHeroi(cod);
  const card = document.createElement("div");
  card.className = "det-heroi" + (banido ? " banido" : "") + (protegido ? " protegido" : "");
  card.title = nome
    + (banido ? (idioma === "en" ? " · banned in draft" : " · banido no draft") : "")
    + (protegido ? (idioma === "en" ? " · protected hero" : " · herói protegido") : "");

  const rosto = imagem(heroi.icone, nome, 54, "rosto");
  if (heroi.elemento) rosto.classList.add("el-" + heroi.elemento);

  const meio = document.createElement("div"); meio.className = "meio";
  const linhaNome = document.createElement("div"); linhaNome.className = "linha-nome";
  const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = nome;
  linhaNome.appendChild(nm);
  // o selo fica antes do retorno do banido de propósito: o herói escolhido
  // primeiro é justamente um alvo comum do banimento pós-draft
  if (primeiroPick) {
    const fp = document.createElement("span"); fp.className = "fp";
    fp.textContent = idioma === "en" ? "1st pick" : "1º pick";
    fp.title = T("primeiro herói escolhido no draft");
    linhaNome.appendChild(fp);
  }
  if (protegido) {
    const prot = document.createElement("span"); prot.className = "fp protegido";
    prot.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>${idioma === "en" ? "Protected" : "Protegido"}`;
    prot.title = T("Herói protegido no draft (não pode ser banido)");
    linhaNome.appendChild(prot);
  }
  meio.appendChild(linhaNome);

  if (banido) {
    const marca = document.createElement("span"); marca.className = "x"; marca.textContent = "✕";
    card.append(rosto, meio, marca);
    return card;
  }

  const itens = document.createElement("div"); itens.className = "itens";
  const artefato = (jog.catalogo.artefatos || {})[eq.artifact];
  if (artefato) {
    const img = imgComReserva(artefato, { lado: 48, classe: "item arte" });
    img.title = artefato.nome;
    itens.appendChild(img);
  }
  for (const chave of eq.gearSets || []) {
    const info = (jog.catalogo.sets || {})[chave] || { nome: chave, icone: "" };
    const img = imgComReserva(info, { lado: 42, alt: info.nome, classe: "item", textoSeFalhar: true });
    img.title = info.nome;
    itens.appendChild(img);
  }
  if (itens.children.length) meio.appendChild(itens);

  const placar = document.createElement("div"); placar.className = "placar";
  for (const [rot, valor] of [[idioma === "en" ? "dmg" : "dano", eq.damage],
                              [idioma === "en" ? "taken" : "recebido", eq.damageTaken],
                              [idioma === "en" ? "heal" : "cura", eq.healing],
                              [idioma === "en" ? "kills" : "abates", eq.kills]]) {
    if (!valor) continue;
    const s = document.createElement("span");
    const b = document.createElement("b"); b.textContent = numero(valor);
    s.append(b, ` ${rot}`);
    placar.appendChild(s);
  }
  if (placar.children.length) meio.appendChild(placar);

  const marcas = document.createElement("div"); marcas.className = "marcas";
  if (protegido) {
    const esc = document.createElement("span"); esc.className = "escudo-marca";
    esc.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>`;
    esc.title = T("Herói protegido no draft (não pode ser banido)");
    marcas.appendChild(esc);
  }
  if (eq.revived) {
    const r = document.createElement("span"); r.className = "reviveu"; r.textContent = "⟳";
    r.title = T("Reviveu na partida"); marcas.appendChild(r);
  }

  card.append(rosto, meio, marcas);
  return card;
}

/* Devolve os cartões soltos: quem posiciona em coluna é a grade .det-times,
   para as duas colunas dividirem a altura de cada linha. */
function cartoesDoTime(p, meu) {
  const picks = (meu ? p.myPicks : p.enemyPicks) || [];
  const gear = (meu ? p.myGear : p.enemyGear) || {};
  const banido = meu ? p.enemyBan : p.myBan;
  const primeiro = meu ? p.myFirstPickHero : p.enemyFirstPickHero;
  // a ordem é a do draft — é assim que o registro oficial lista
  return picks.map((cod, idx) =>
    cartaoDeHeroi(cod, gear[cod] || {}, cod === banido, !!primeiro && cod === primeiro, picks.length === 5 && idx === 2));
}

/* A formação em campo, como o registro oficial mostra: retrato com anel do
   time, ícone de classe, nível na cor do elemento e as estrelas. O `slot` do
   equipamento é a posição em campo — 0 é o herói banido depois do draft, que
   por isso fica de fora. */

function formacaoDoTime(p, meu) {
  const gear = (meu ? p.myGear : p.enemyGear) || {};
  const time = document.createElement("div");
  time.className = "form-time" + (meu ? "" : " dir");

  const emCampo = Object.entries(gear)
    .filter(([, eq]) => (eq.slot || 0) > 0)
    .sort((a, b) => a[1].slot - b[1].slot);

  for (const [cod, eq] of emCampo) {
    const heroi = jogHeroi(cod);
    const nome = jogNomeHeroi(cod);
    const box = document.createElement("div");
    box.className = "form-heroi " + (meu ? "meu" : "inimigo");
    box.title = `${nome} · ` + (idioma === "en" ? `level ${eq.level || "?"}` : `nível ${eq.level || "?"}`) + ` · ${eq.stars || 0}★`;
    box.appendChild(imagem(heroi.icone, nome, 56, "rosto"));

    if (eq.job) {
      const cl = imagem(CLASSE_ICONE.replace("{job}", eq.job), eq.job, 22, "classe");
      cl.onerror = () => cl.remove();
      box.appendChild(cl);
    }
    if (eq.level) {
      const nv = document.createElement("span"); nv.className = "nivel";
      nv.textContent = eq.level;
      nv.style.background = ELEMENTO_COR[heroi.elemento] || "var(--ouro)";
      box.appendChild(nv);
    }
    if (eq.stars) {
      const st = document.createElement("span"); st.className = "estrelas";
      st.textContent = "★".repeat(eq.stars);
      box.appendChild(st);
    }
    time.appendChild(box);
  }
  return time;
}

function linhaDePrebans(codigos, dir) {
  const box = document.createElement("div");
  box.className = "det-prebans" + (dir ? " dir" : "");
  const rot = document.createElement("span"); rot.className = "rot"; rot.textContent = "Ban";
  const fila = document.createElement("div"); fila.className = "fila";
  for (const cod of codigos || []) {
    const nome = jogNomeHeroi(cod);
    const img = imagem(jogHeroi(cod).icone, nome, 30);
    img.title = `${nome} · preban`;
    fila.appendChild(img);
  }
  if (dir) box.append(fila, rot); else box.append(rot, fila);
  return box;
}


function trilhoDeCR(p) {
  const bloco = document.createElement("div"); bloco.className = "det-cr";

  const cab = document.createElement("div"); cab.className = "det-cr-cab";
  const h4 = document.createElement("h4"); h4.textContent = T("Prontidão de combate inicial");
  const legenda = document.createElement("div"); legenda.className = "det-cr-legenda";
  for (const [classe, texto] of [["meu", jog.player_name], ["inimigo", (p.opponent || {}).name || (idioma === "en" ? "opponent" : "adversário")]]) {
    const item = document.createElement("span"); item.className = "item " + classe;
    const bola = document.createElement("i");
    item.append(bola, texto);
    legenda.appendChild(item);
  }
  cab.append(h4, legenda);
  bloco.appendChild(cab);

  const linhas = [...(p.combat_readiness || [])].sort((a, b) => a.cr - b.cr);
  if (!linhas.length) {
    vazio(bloco, "Sem dados de prontidão nesta partida.");
    return bloco;
  }

  // Cada avatar fica na posição do seu CR. Quando dois se sobrepõem, o segundo
  // é empurrado para a direita; se a fila estourar os 100%, uma passada de
  // volta puxa todo mundo para dentro da régua. Assim os extremos (o mais
  // lento e o de 100%) continuam nas pontas, como no registro oficial.
  const posicoes = [];
  let anterior = -Infinity;
  for (const l of linhas) {
    anterior = Math.max(l.cr, anterior + CR_ESPACO);
    posicoes.push(anterior);
  }
  for (let i = posicoes.length - 1; i >= 0; i--) {
    const teto = i === posicoes.length - 1 ? 100 : posicoes[i + 1] - CR_ESPACO;
    posicoes[i] = Math.min(posicoes[i], teto);
  }

  const trilho = document.createElement("div"); trilho.className = "det-cr-trilho";
  const regua = document.createElement("div"); regua.className = "regua";
  trilho.appendChild(regua);

  linhas.forEach((l, i) => {
    const heroi = jogHeroi(l.hero);
    const nome = jogNomeHeroi(l.hero);
    const marca = document.createElement("div");
    marca.className = "marca " + (l.isMyTeam ? "meu" : "inimigo");
    marca.style.left = Math.max(0, Math.min(100, posicoes[i])) + "%";
    marca.title = `${nome} — ${l.cr}% ` + (idioma === "en" ? `readiness (${l.isMyTeam ? jog.player_name : "opponent"})` : `de prontidão (${l.isMyTeam ? jog.player_name : "adversário"})`);

    const img = imagem(heroi.icone, nome, 38);
    const val = document.createElement("span"); val.className = "val"; val.textContent = l.cr + "%";
    marca.append(img, val);
    trilho.appendChild(marca);
  });

  bloco.appendChild(trilho);
  return bloco;
}

function montarDetalhe(p) {
  const detalhe = document.createElement("div"); detalhe.className = "hist-detalhe";
  const venceu = p.result === "win";
  const adversario = (p.opponent || {}).name || (idioma === "en" ? "opponent" : "adversário");

  const topo = document.createElement("div"); topo.className = "det-topo";
  const lado = (nome, primeiro, dir) => {
    const box = document.createElement("div");
    box.className = "det-lado" + (dir ? " dir" : "");
    const nm = document.createElement("span"); nm.className = "nome"; nm.textContent = nome;
    const pk = document.createElement("span"); pk.className = "pick";
    pk.textContent = primeiro ? (idioma === "en" ? "1st pick" : "1º pick") : (idioma === "en" ? "2nd pick" : "2º pick");
    box.append(nm, pk);
    return box;
  };
  const centro = document.createElement("div"); centro.className = "det-centro";
  const res = document.createElement("div");
  res.className = "res " + (venceu ? "v" : "d");
  res.textContent = venceu ? (idioma === "en" ? "Victory" : "Vitória") : (idioma === "en" ? "Defeat" : "Derrota");
  const info = document.createElement("div"); info.className = "info";
  info.textContent = `${p.duration || "—"} · ${p.turns || 0} ` + (idioma === "en" ? ((p.turns || 0) === 1 ? "turn" : "turns") : "turnos")
    + (typeof p.pointChange === "number" ? ` · ${p.pointChange > 0 ? "+" : ""}${p.pointChange} pts` : "");
  centro.append(res, info);

  topo.append(lado(jog.player_name, p.myFirstPick, false), centro,
              lado(adversario, !p.myFirstPick, true));
  detalhe.appendChild(topo);

  const bans = document.createElement("div"); bans.className = "det-linha-bans";
  bans.append(linhaDePrebans(p.myPrebans, false), linhaDePrebans(p.enemyPrebans, true));
  detalhe.appendChild(bans);

  // partida antiga, gravada antes de o `slot` existir, não tem formação
  const meuTime = formacaoDoTime(p, true), timeDele = formacaoDoTime(p, false);
  if (meuTime.children.length && timeDele.children.length) {
    const formacao = document.createElement("div"); formacao.className = "det-formacao";
    const vs = document.createElement("span"); vs.className = "vs"; vs.textContent = "VS";
    formacao.append(meuTime, vs, timeDele);
    detalhe.appendChild(formacao);
  }

  const times = document.createElement("div"); times.className = "det-times";
  times.append(...cartoesDoTime(p, true), ...cartoesDoTime(p, false));
  detalhe.appendChild(times);

  detalhe.appendChild(trilhoDeCR(p));

  const rodape = document.createElement("div"); rodape.className = "det-rodape";
  const hora = horaLocal(p.datetime);
  rodape.textContent = `${(p.opponent || {}).server || ""}${hora ? ` · ${hora} UTC-3` : ""}`
    + (typeof p.points === "number" ? (idioma === "en" ? ` · ${numero(p.points)} points after match` : ` · ${numero(p.points)} pontos após a partida`) : "");
  detalhe.appendChild(rodape);

  return detalhe;
}

function preencherNavegacao(nav, paginas) {
  nav.textContent = "";
  const botao = (rot, alvo, ativo) => {
    const b = document.createElement("button");
    b.textContent = rot;
    b.disabled = !ativo;
    b.onclick = () => { histPagina = alvo; desenharPartidas(); };
    return b;
  };
  const texto = document.createElement("span");
  texto.textContent = idioma === "en" ? `Page ${histPagina} of ${paginas}` : `Página ${histPagina} de ${paginas}`;
  nav.append(
    botao(idioma === "en" ? "« First" : "« Primeira", 1, histPagina > 1),
    botao(idioma === "en" ? "‹ Previous" : "‹ Anterior", histPagina - 1, histPagina > 1),
    texto,
    botao(idioma === "en" ? "Next ›" : "Próxima ›", histPagina + 1, histPagina < paginas),
    botao(idioma === "en" ? "Last »" : "Última »", paginas, histPagina < paginas),
  );
}

function desenharPartidas() {
  const box = $("jog-partidas");
  const partidas = historicoFiltrado();
  const vitorias = partidas.filter(p => p.result === "win").length;

  const resumo = $("jog-hist-resumo");
  resumo.textContent = "";
  for (const [rot, num, classe] of [
    ["Partidas", numero(partidas.length), ""],
    ["Taxa de vitória", pct(taxa(vitorias, partidas.length)), "wr " + classeWr(taxa(vitorias, partidas.length))],
    ["Vitórias", numero(vitorias), "wr bom"],
    ["Derrotas", numero(partidas.length - vitorias), "wr ruim"],
  ]) {
    const bloco = document.createElement("div");
    const r = document.createElement("div"); r.className = "rot"; r.textContent = T(rot);
    const n = document.createElement("div"); n.className = "num " + classe; n.textContent = num;
    bloco.append(r, n);
    resumo.appendChild(bloco);
  }

  $("jog-hist-nav-topo").textContent = "";
  $("jog-hist-nav-baixo").textContent = "";

  if (!partidas.length) {
    vazio(box, "Nenhuma partida com esses filtros.");
    $("jog-hist-sub").textContent = T("ajuste os filtros para ver partidas");
    return;
  }

  const paginas = Math.max(1, Math.ceil(partidas.length / HIST_POR_PAGINA));
  if (histPagina > paginas) histPagina = paginas;
  if (histPagina < 1) histPagina = 1;

  const inicio = (histPagina - 1) * HIST_POR_PAGINA;
  const pagina = partidas.slice(inicio, inicio + HIST_POR_PAGINA);

  // placar de cada dia calculado uma vez só — varrer a lista inteira dentro do
  // laço custa caro quando o arquivo passa de alguns milhares de partidas
  const porDia = new Map();
  for (const p of partidas) {
    const chaveDia = diaDaPartida(p);
    const dia = porDia.get(chaveDia) || { total: 0, vitorias: 0 };
    dia.total++;
    if (p.result === "win") dia.vitorias++;
    porDia.set(chaveDia, dia);
  }

  const frag = document.createDocumentFragment();
  let diaAtual = null;
  for (const p of pagina) {
    if (diaDaPartida(p) !== diaAtual) {
      diaAtual = diaDaPartida(p);
      const resumoDia = porDia.get(diaAtual) || { total: 0, vitorias: 0 };
      const doDia = { length: resumoDia.total };
      const vits = resumoDia.vitorias;

      const cab = document.createElement("div"); cab.className = "dia-cab";
      const titulo = document.createElement("span"); titulo.className = "dia-titulo"; titulo.textContent = rotuloDia(diaAtual);
      const res = document.createElement("span"); res.className = "dia-resumo";
      const barra = document.createElement("span"); barra.className = "dia-barra";
      const i = document.createElement("i"); i.style.width = `${doDia.length ? Math.round((vits / doDia.length) * 100) : 0}%`;
      barra.appendChild(i);
      const texto = document.createElement("span");
      texto.textContent = idioma === "en" ? `${doDia.length} match${doDia.length === 1 ? "" : "es"} · ${vits}W ${doDia.length - vits}L` : `${doDia.length} partida${doDia.length === 1 ? "" : "s"} · ${vits}V ${doDia.length - vits}D`;
      res.append(barra, texto);
      cab.append(titulo, res);
      frag.appendChild(cab);
    }
    frag.appendChild(linhaDePartida(p));
  }

  box.textContent = "";
  box.appendChild(frag);

  if (paginas > 1) {
    preencherNavegacao($("jog-hist-nav-topo"), paginas);
    preencherNavegacao($("jog-hist-nav-baixo"), paginas);
  }

  $("jog-hist-sub").textContent = idioma === "en"
    ? `${numero(partidas.length)} match${partidas.length === 1 ? "" : "es"} · click a match to see gear, damage and CR`
    : `${numero(partidas.length)} partida${partidas.length === 1 ? "" : "s"} · clique numa linha para ver equipamento, dano e CR`;
}

/* ---- desenho completo ---- */
function desenharJogador() {
  // os rótulos do seletor de temporada são texto montado: refeitos a cada
  // desenho, a troca de idioma também os alcança
  preencherTemporadas();
  desenharPerfil();

  const de = $("jog-de").value, ate = $("jog-ate").value, rank = $("jog-rank").value;
  const arquivo = jog.arquivo || {};
  const partes = [];
  if (de || ate) {
    partes.push(idioma === "en" ? `Period: ${de || "start"} → ${ate || "today"}` : `Período: ${de || "início"} → ${ate || "hoje"}`);
  }
  if (rank) partes.push(idioma === "en" ? `only against ${RANKS_PT[rank] || rank}` : `só contra ${RANKS_PT[rank] || rank}`);
  const elPeriodo = $("jog-periodo");
  if (elPeriodo) {
    if (partes.length) {
      elPeriodo.textContent = partes.join(" · ") + ".";
      elPeriodo.style.display = "";
    } else {
      elPeriodo.textContent = "";
      elPeriodo.style.display = "none";
    }
  }

  desenharTiles();
  desenharPool();
  desenharRaioX();
  desenharWra();
  listaBans($("jog-preban-meu"), jog.my_prebans, "Nenhum preban registrado.");
  listaBans($("jog-preban-inimigo"), jog.enemy_prebans, "Ninguém prebanou contra ele.");
  listaBans($("jog-ban-meu"), (jog.post_draft_bans || {}).my_bans, "Nenhum banimento registrado.");
  listaBans($("jog-ban-inimigo"), (jog.post_draft_bans || {}).enemy_bans, "Nenhum banimento sofrido.");
  quebraPor($("jog-ranks"), jog.opponent_ranks, RANKS_PT);
  quebraPor($("jog-servidores"), jog.opponent_servers, null);
  quebraPor($("jog-horarios"), jog.por_horario, null);
  desenharAdversarios();
  desenharPartidas();

  $("jog-conteudo").classList.remove("oculto");
  window.ArenaUI?.player(jog, mostrarRaioX);
}

/* ---- carga ---- */
function preencherTemporadas() {
  const select = $("jog-temporada");
  if (!select) return;
  const arquivo = jog.arquivo || {};
  const atual = select.value;
  select.textContent = "";

  const opcoes = [["", T("Temporada atual")], ...(arquivo.temporadas || [])
    .map(t => [t, nomeDaTemporada(t)]), ["todas", T("Todas as temporadas")]];

  const vistos = new Set();
  for (const [valor, rotulo] of opcoes) {
    if (vistos.has(valor)) continue;
    vistos.add(valor);
    const op = document.createElement("option");
    op.value = valor; op.textContent = rotulo;
    select.appendChild(op);
  }
  select.value = atual;
}

function nomeDaTemporada(codigo) {
  const achado = /ss(\d+)(f?)$/.exec(codigo || "");
  if (!achado) return codigo;
  return (idioma === "en" ? "Season " : "Temporada ") + achado[1] + (achado[2] ? (idioma === "en" ? " (post)" : " (pós)") : "");
}

const jogCache = new Map();
const JOG_CACHE_TTL = 5 * 60 * 1000;
let jogRequisicao = null;
let jogPedido = 0;
/* `jogEsperando` fica preenchido ({forcar}) enquanto a busca está parada num
   202 do servidor. Quem sai da aba Jogador nesse meio corta as repetições
   (`jogPausarEspera`) e a busca fica em `jogRetomar`, para recomeçar ao voltar
   — sem isso a volta mostrava o recorte velho com os filtros novos. */
let jogEsperando = null;
function jogPausarEspera() {
  if (!jogEsperando) return;
  jogRetomar = jogEsperando;
  jogEsperando = null;
  ++jogPedido;
  jogRequisicao?.abort();
  jogMostrarEspera(false);
}
async function carregarJogador(forcar = false) {
  const nome = jogNome;
  if (!nome) return;
  const meu = ++jogPedido;
  jogRequisicao?.abort();
  jogEsperando = null;
  jogRetomar = null;
  jogMostrarEspera(false);

  const q = new URLSearchParams();
  if ($("jog-rank").value) q.set("rank", $("jog-rank").value);
  if ($("jog-de").value) q.set("de", $("jog-de").value);
  if ($("jog-ate").value) q.set("ate", $("jog-ate").value);
  if ($("jog-temporada") && $("jog-temporada").value) q.set("temporada", $("jog-temporada").value);

  if (jogServidor) q.set("servidor", jogServidor);
  const chaveCache = `${nome}?${q}`;
  if (forcar) jogCache.delete(chaveCache);

  const entrada = !forcar ? jogCache.get(chaveCache) : null;
  const cacheado = entrada && Date.now() - entrada.ts < JOG_CACHE_TTL ? entrada.dados : null;
  if (cacheado) {
    jogCache.delete(chaveCache);
    jogCache.set(chaveCache, entrada);
    jog = cacheado;
    jogPoolVisiveis = 0;
    wraVisiveis = 0;
    histPagina = 1;
    jogHeroiAberto = null;
    banVisiveis = new WeakMap();
    jogLimparErro();
    $("jog-carregando").classList.add("oculto");
    desenharJogador();
    return;
  }

  if (!jog) {
    jogLimparErro();
    $("jog-conteudo").classList.add("oculto");
    $("jog-carregando").classList.remove("oculto");
  }

  // mesmo cuidado do Explorador: mexer em rank, período e temporada em
  // sequência dispara várias buscas, e sem isto a mais lenta ganha. O mesmo
  // `jogPedido` corta as repetições do 202: outro jogador, outro filtro ou
  // `rtaLimpar` incrementam o contador e abortam a espera em curso.
  let r, d;
  const tentarDeNovo = () => carregarJogador(forcar);
  try {
    // o `forcar=1` vai em todas as repetições: é a mesma URL que o servidor
    // pôs para processar, e um GET sem ele poderia devolver o recorte antigo
    if (forcar) q.set("forcar", "1");
    jogRequisicao = new AbortController();
    r = await buscarProcessando(`/api/jogador/${encodeURIComponent(nome)}?${q}`, {
      signal: jogRequisicao.signal,
      vivo: () => meu === jogPedido,
      aoEsperar: () => {
        jogEsperando = {forcar};
        jogMostrarEspera(true);
      },
    });
    if (!r) return;
    d = await r.json();
  } catch (e) {
    if (meu !== jogPedido) return;
    jogEsperando = null;
    jogErro(e && e.esgotado
      ? () => T("O registro oficial do jogo não respondeu.")
      : () => T("Não consegui falar com o servidor."), tentarDeNovo);
    return;
  }
  if (meu !== jogPedido) return;
  jogEsperando = null;
  jogMostrarEspera(false);

  $("jog-carregando").classList.add("oculto");
  if (!r.ok) {
    const erroServidor = d && d.erro;
    jogErro(r.status === 404
      ? () => (idioma === "en" ? `No matches for ${nome} with these filters. Clear filters or expand the period.` : `Nenhuma partida de ${nome} nesse recorte. Limpe os filtros ou amplie o período.`)
      : () => erroServidor || T("O registro oficial do jogo não respondeu."),
      r.status === 404 ? null : tentarDeNovo);
    return;
  }

  jogLimparErro();
  jog = d;
  jogCache.delete(chaveCache);
  jogCache.set(chaveCache, {ts: Date.now(), dados: d});
  while (jogCache.size > 8) jogCache.delete(jogCache.keys().next().value);
  jogPoolVisiveis = 0;
  wraVisiveis = 0;
  histPagina = 1;
  jogHeroiAberto = null;
  banVisiveis = new WeakMap();
  desenharJogador();
}

const RTA_FAVORITOS_CHAVE = "e7_rta_favoritos_v1";
const RTA_MUNDOS = {world_global: "Global", world_asia: "Asia", world_eu: "Europe", world_kor: "Korea", world_jpn: "Japan"};
function rtaFavoritoId(u) { return `${u.world_code}:${u.nome.toLowerCase()}`; }
function rtaLerFavoritos() {
  try {
    const dados = JSON.parse(localStorage.getItem(RTA_FAVORITOS_CHAVE) || "[]");
    if (!Array.isArray(dados)) return [];
    const unicos = new Map();
    for (const u of dados.slice(0, 100)) {
      if (!u || typeof u.nome !== "string" || u.nome.trim().length < 2 || u.nome.length > 64 || !Object.hasOwn(RTA_MUNDOS, u.world_code)) continue;
      const perfil = {nome: u.nome.trim(), world_code: u.world_code};
      unicos.set(rtaFavoritoId(perfil), perfil);
    }
    return [...unicos.values()];
  } catch { return []; }
}
let rtaFavoritos = rtaLerFavoritos();
function rtaEhFavorito(u) { return rtaFavoritos.some(f => rtaFavoritoId(f) === rtaFavoritoId(u)); }
function rtaAtualizarEstrela(b, u) {
  const salvo = rtaEhFavorito(u);
  const acao = idioma === "en" ? (salvo ? "Remove favorite" : "Add favorite") : (salvo ? "Remover favorito" : "Favoritar perfil");
  b.textContent = salvo ? "★" : "☆";
  b.setAttribute("aria-pressed", String(salvo));
  b.setAttribute("aria-label", `${acao}: ${u.nome} · ${RTA_MUNDOS[u.world_code]}`);
  b.title = b.getAttribute("aria-label");
}
function rtaAlternarFavorito(u) {
  if (!$("rta-favoritos-status") || !u.nome || !Object.hasOwn(RTA_MUNDOS, u.world_code)) return;
  const salvo = rtaEhFavorito(u);
  if (!salvo && rtaFavoritos.length >= 100) {
    $("rta-favoritos-status").textContent = idioma === "en" ? "Limit of 100 favorites. Remove one to add another." : "Limite de 100 favoritos. Remova um para adicionar outro.";
    return;
  }
  rtaFavoritos = salvo ? rtaFavoritos.filter(f => rtaFavoritoId(f) !== rtaFavoritoId(u)) : [...rtaFavoritos, {nome: u.nome, world_code: u.world_code}];
  try {
    localStorage.setItem(RTA_FAVORITOS_CHAVE, JSON.stringify(rtaFavoritos));
    $("rta-favoritos-status").textContent = idioma === "en" ? (salvo ? "Favorite removed." : "Profile saved to favorites.") : (salvo ? "Favorito removido." : "Perfil salvo nos favoritos.");
  } catch {
    $("rta-favoritos-status").textContent = idioma === "en" ? "Browser storage unavailable. Favorites will only last for this session." : "Armazenamento do navegador indisponível. Os favoritos durarão apenas nesta sessão.";
  }
  const focado = document.activeElement;
  const indice = [...$("rta-favoritos-lista").children].findIndex(el => el.contains(focado));
  rtaDesenharFavoritos();
  if (indice >= 0) {
    const lista = $("rta-favoritos-lista").children;
    (lista[Math.min(indice, lista.length - 1)]?.querySelector("button") || $("rta-busca-nome")).focus();
  }
}
function rtaCartaoPerfil(u) {
  const card = document.createElement("div"); card.className = "rta-perfil-atalho";
  const abrir = document.createElement("button"); abrir.type = "button"; abrir.className = "rta-perfil-abrir";
  const nome = document.createElement("strong"); nome.textContent = u.nome;
  const mundo = document.createElement("span"); mundo.textContent = RTA_MUNDOS[u.world_code] || u.servidor;
  abrir.append(nome, mundo);
  abrir.onclick = () => rtaSelecionar(u);
  const estrela = document.createElement("button"); estrela.type = "button"; estrela.className = "rta-favorito-toggle";
  estrela.dataset.nome = u.nome; estrela.dataset.world = u.world_code;
  rtaAtualizarEstrela(estrela, u);
  estrela.onclick = () => rtaAlternarFavorito(u);
  card.append(abrir);
  if ($("rta-favoritos-lista")) card.append(estrela);
  return card;
}
function rtaDesenharFavoritos() {
  // An already-open page may still have the previous version of the HTML.
  if (!$("rta-favoritos-lista") || !$("rta-perfil-favorito")) return;
  $("rta-favoritos-lista").replaceChildren(...rtaFavoritos.map(rtaCartaoPerfil));
  for (const b of document.querySelectorAll("#rta-busca-resultados .rta-favorito-toggle")) {
    rtaAtualizarEstrela(b, {nome: b.dataset.nome, world_code: b.dataset.world});
  }
  const perfil = $("rta-perfil-favorito");
  perfil.hidden = !jogNome;
  if (jogNome) rtaAtualizarEstrela(perfil, {nome: jogNome, world_code: jogServidor});
}
if ($("rta-perfil-favorito")) $("rta-perfil-favorito").onclick = () => rtaAlternarFavorito({nome: jogNome, world_code: jogServidor});
window.addEventListener("idiomaTrocado", () => {
  if ($("rta-favoritos-status")) $("rta-favoritos-status").textContent = "";
  rtaDesenharFavoritos();
});
window.addEventListener("storage", e => {
  if (e.key === RTA_FAVORITOS_CHAVE || e.key === null) {
    rtaFavoritos = rtaLerFavoritos();
    rtaDesenharFavoritos();
  }
});
rtaDesenharFavoritos();

function rtaEstado() {
  window.ArenaUI?.playerState(Boolean(jogNome), herois || []);
  document.querySelector("#painel-jogador .jog-perfil").classList.toggle("oculto", !jogNome);
  $("lateral-jogador").classList.toggle("oculto", !jogNome || guia !== "jogador");
  rtaDesenharFavoritos();
}

function rtaLimpar() {
  ++jogPedido;
  jogRequisicao?.abort();
  jogEsperando = null;
  jogRetomar = null;
  jogMostrarEspera(false);
  rtaBuscaRequisicao?.abort();
  clearTimeout(rtaBuscaTimer);
  ++rtaBuscaPedido;
  jogNome = "";
  jogServidor = "";
  jog = null;
  $("rta-busca-resultados").replaceChildren();
  $("rta-busca-status").textContent = "";
  for (const id of ["jog-conteudo", "jog-erro", "jog-carregando"]) $(id).classList.add("oculto");
  jogErroMsg = null;
  jogErroTentar = null;
  rtaEstado();
}

async function rtaSelecionar(usuario, gravar = true) {
  rtaLimpar();
  jogNome = usuario.nome;
  jogServidor = usuario.world_code;
  $("rta-busca-nome").value = jogNome;
  $("rta-busca-resultados").replaceChildren();
  $("rta-busca-status").textContent = "";
  for (const id of ["jog-rank", "jog-de", "jog-ate"]) $(id).value = "";
  $("jog-temporada").replaceChildren(new Option(idioma === "en" ? "Current season" : "Temporada atual", ""));
  $("jog-titulo").textContent = jogNome;
  $("jog-mundo").textContent = usuario.servidor || jogServidor.replace("world_", "");
  for (const id of ["jog-sub", "jog-pontos", "jog-temporada-nome"]) $(id).textContent = "";
  $("jog-retrato").hidden = true;
  $("jog-selo-rank").classList.add("oculto");
  rtaEstado();
  if (gravar) gravarEndereco();
  await carregarJogador();
}

let rtaBuscaPedido = 0;
let rtaBuscaRequisicao = null;
let rtaBuscaTimer = null;
async function rtaBuscar() {
  clearTimeout(rtaBuscaTimer);
  rtaBuscaRequisicao?.abort();
  const pedido = ++rtaBuscaPedido;
  const nome = $("rta-busca-nome").value.trim();
  const estado = $("rta-busca-status");
  $("rta-busca-resultados").replaceChildren();
  if (nome.length < 2) { estado.textContent = ""; return; }
  estado.textContent = idioma === "en" ? "Searching official servers…" : "Buscando nos servidores oficiais…";
  try {
    const q = new URLSearchParams({q: nome, servidor: $("rta-busca-servidor").value});
    rtaBuscaRequisicao = new AbortController();
    const r = await fetch(`/api/jogadores/busca?${q}`, {signal: rtaBuscaRequisicao.signal});
    const d = await r.json();
    if (pedido !== rtaBuscaPedido) return;
    if (!r.ok) throw new Error();
    estado.textContent = d.total
      ? (idioma === "en" ? `${d.total} results. Select your account.` : `${d.total} resultados. Selecione sua conta.`)
      : (idioma === "en" ? "No player found. Check the name or server." : "Nenhum jogador encontrado. Confira o nome ou servidor.");
    if (d.total > 30) estado.textContent += idioma === "en" ? " Showing the first 30; refine your search." : " Mostrando os primeiros 30; refine sua busca.";
    if (d.servidores_indisponiveis.length) estado.textContent += idioma === "en" ? " Some servers could not be updated. Try again later." : " Alguns servidores não puderam ser atualizados. Tente novamente mais tarde.";
    for (const u of d.jogadores) {
      $("rta-busca-resultados").append(rtaCartaoPerfil(u));
    }
  } catch {
    if (pedido === rtaBuscaPedido) estado.textContent = idioma === "en" ? "Search unavailable. Please try again." : "Busca indisponível. Tente novamente.";
  }
}
$("rta-busca-form").onsubmit = e => { e.preventDefault(); rtaBuscar(); };
$("rta-busca-nome").oninput = () => {
  ++rtaBuscaPedido;
  rtaBuscaRequisicao?.abort();
  clearTimeout(rtaBuscaTimer);
  $("rta-busca-resultados").replaceChildren();
  rtaBuscaTimer = setTimeout(rtaBuscar, 450);
};
$("rta-busca-servidor").onchange = () => { ++rtaBuscaPedido; rtaBuscar(); };

/* ---- eventos da guia Jogador ---- */
function ligarChips(seletor, aoMudar) {
  for (const chip of document.querySelectorAll(seletor)) {
    const aplicar = () => aoMudar(chip);
    chip.onclick = aplicar;
    chip.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); aplicar(); } };
  }
}

if ($("jog-atualizar")) $("jog-atualizar").onclick = () => carregarJogador(true);

$("jog-rank").onchange = () => carregarJogador();
$("jog-de").onchange = () => carregarJogador();
$("jog-ate").onchange = () => carregarJogador();
if ($("jog-temporada")) $("jog-temporada").onchange = () => carregarJogador();

$("jog-min").oninput = debounce(() => { jogPoolVisiveis = 0; if (jog) desenharPool(); }, 250);
$("jog-pool-busca").oninput = debounce(() => { jogPoolVisiveis = 0; if (jog) desenharPool(); }, 200);
$("jog-wra-min").oninput = debounce(() => { wraVisiveis = 0; if (jog) desenharWra(); }, 250);
$("jog-wra-busca").oninput = debounce(() => { wraVisiveis = 0; if (jog) desenharWra(); }, 200);
$("jog-hist-busca").oninput = debounce(() => {
  histFiltros.busca = $("jog-hist-busca").value;
  histPagina = 1;
  if (jog) desenharPartidas();
}, 200);

ligarChips("[data-ord]", chip => {
  jogOrdem = chip.dataset.ord;
  for (const c of document.querySelectorAll("[data-ord]")) {
    c.setAttribute("aria-pressed", String(c.dataset.ord === jogOrdem));
  }
  jogPoolVisiveis = 0;
  if (jog) desenharPool();
});

ligarChips("[data-wra]", chip => {
  wraOrdem = chip.dataset.wra;
  for (const c of document.querySelectorAll("[data-wra]")) {
    c.setAttribute("aria-pressed", String(c.dataset.wra === wraOrdem));
  }
  wraVisiveis = 0;
  if (jog) desenharWra();
});

ligarChips("[data-hf]", chip => {
  const chave = chip.dataset.hf;
  // 1º/2º pick e vitória/derrota são pares que se excluem
  const oposto = { fp: "sp", sp: "fp", win: "loss", loss: "win" }[chave];
  if (histFiltros.chips.has(chave)) {
    histFiltros.chips.delete(chave);
  } else {
    histFiltros.chips.add(chave);
    if (oposto) histFiltros.chips.delete(oposto);
  }
  for (const c of document.querySelectorAll("[data-hf]")) {
    c.setAttribute("aria-pressed", String(histFiltros.chips.has(c.dataset.hf)));
  }
  histPagina = 1;
  if (jog) desenharPartidas();
});

$("jog-hist-limpar").onclick = () => {
  histFiltros = { busca: "", chips: new Set() };
  $("jog-hist-busca").value = "";
  for (const c of document.querySelectorAll("[data-hf]")) c.setAttribute("aria-pressed", "false");
  histPagina = 1;
  if (jog) desenharPartidas();
};
