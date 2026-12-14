"use strict";
/* aba Explorador: parte do public.js carregada só quando a aba abre
   (`garantirParte` no public.js). Divide o mesmo escopo global dele: nome
   declarado aqui não pode repetir um de lá nem de outra parte. */

/* ================= aba Explorador =================
   Tudo aqui vem de /api/explorador, que serve arquivos pré-calculados pelo
   e7_explorer a partir do acervo próprio de partidas (e7_corpus). Nada é
   agregado no navegador: o servidor entrega os painéis prontos e esta camada
   só desenha. A liga e a temporada trocam de arquivo, não recalculam nada. */
let expDados = null;       // painéis do herói aberto
let expCat = {};           // código -> {nome, icone} de tudo que aparece na tela
let expLiga = "todas";
let expTemporada = "";
let expPeriodo = "temporada";
/* Guarda contra resposta atrasada. Trocar de filtro duas vezes rápido dispara
   duas buscas; se a primeira responder por último, ela sobrescreve a segunda e
   a tela passa a mostrar o recorte errado com o seletor certo — medido: três
   trocas em rajada deixavam "Emperor+" no seletor e os 204 heróis de "todas"
   na grade. Cada carga leva um número; a resposta só vale se ainda for a
   última pedida. */
let expPedidoIndice = 0;
let expPedidoHeroi = 0;
let expChaveNaTela = "";   // herói + recorte do detalhe desenhado por último
const expEstado = { contra: "geral", colegas: "geral", pilotos: "geral", ordem: "freq", ordemLista: "nome", minimo: 20, serie: "wr", expandido: {} };

/* Ícone que tenta a reserva antes de desistir: artefato e set lançados há
   pouco respondem 403 no CDN oficial, e o espelho do analyzer cobre. */
function expImagem(src, alt, lado, reserva) {
  const img = imagem(src || reserva || "", alt, lado);
  img.onerror = () => {
    if (reserva && img.src !== reserva) img.src = reserva;
    else img.remove();
  };
  return img;
}

const expNome = c => (expCat[c] || {}).nome || c;
// nome oficial em pt: entra sempre na busca, para ela aceitar os dois idiomas
const expNomePt = c => (expCat[c] || {}).nome_pt || "";
// o que vai para a tela. `expNome` segue em inglês porque é ele que acha o
// herói no catálogo de Personagens; herói sem tradução fica no inglês
const expNomeTela = c => (idioma !== "en" && expNomePt(c)) || expNome(c);
const expIcone = c => (expCat[c] || {}).icone || "";
// mesmo separador decimal do expNum ao lado: "49,3%" com "12.463" em pt
const expPct = v => (v == null ? "—" : (idioma === "en" ? v.toFixed(1) : v.toFixed(1).replace(".", ",")) + "%");
const expNum = v => (v || 0).toLocaleString(idioma === "en" ? "en-US" : "pt-BR");

/* Verde acima de 50%, vermelho abaixo: é a leitura que o olho faz primeiro
   numa lista de winrate, antes mesmo de ler o número. */
function expClasseWr(v, referencia) {
  const base = referencia == null ? 50 : referencia;
  if (v >= base + 1.5) return "bom";
  if (v <= base - 1.5) return "ruim";
  return "";
}

function expLinha(codigo, opcoes) {
  const o = opcoes || {};
  const div = document.createElement("div");
  div.className = "exp-linha";

  if (codigo) {
    const img = imagem(expIcone(codigo), expNomeTela(codigo), 30);
    img.onerror = () => img.remove();
    div.append(img);
  }
  const nm = document.createElement("span");
  nm.className = "nm";
  nm.textContent = o.rotulo != null ? o.rotulo : expNomeTela(codigo);
  nm.title = nm.textContent;
  div.append(nm);

  if (o.delta != null) {
    const d = document.createElement("span");
    d.className = "delta " + (o.delta > 0 ? "bom" : o.delta < 0 ? "ruim" : "");
    d.textContent = (o.delta > 0 ? "+" : "") + o.delta.toFixed(1);
    div.append(d);
  }
  if (o.wr != null) {
    const wr = document.createElement("span");
    wr.className = "wr " + expClasseWr(o.wr, o.referencia);
    wr.textContent = expPct(o.wr);
    div.append(wr);
  }
  if (o.n != null) {
    const n = document.createElement("span");
    n.className = "n";
    n.textContent = o.sufixo ? expNum(o.n) + o.sufixo : expNum(o.n);
    div.append(n);
  }
  return div;
}

function expCard(titulo, nota, opcoes) {
  const o = opcoes || {};
  const card = document.createElement("div");
  card.className = "exp-card" + (o.largo ? " largo" : "");
  const h = document.createElement("h3");
  h.append(document.createTextNode(T(titulo)));
  if (o.controle) h.append(o.controle);
  card.append(h);
  if (nota) {
    const p = document.createElement("p");
    p.className = "nota";
    p.textContent = T(nota);
    card.append(p);
  }
  return card;
}

/* Lista longa não cabe inteira: mostra as primeiras e deixa expandir. A chave
   guarda o estado por painel, senão trocar de aba de "contra" recolhe tudo. */
function expPreencher(card, linhas, monta, chave, teto) {
  if (!linhas.length) {
    const v = document.createElement("div");
    v.className = "vazio";
    v.textContent = T("Ainda sem partidas suficientes.");
    card.append(v);
    return;
  }
  const limite = expEstado.expandido[chave] ? linhas.length : (teto || 12);
  // as linhas moram num container proprio para que o cartao largo possa
  // distribui-las em colunas: numa tela de 1440px uma lista de coluna unica
  // deixa meio palmo de vazio entre o nome e o numero
  const caixa = document.createElement("div");
  caixa.className = "exp-rows";
  for (const linha of linhas.slice(0, limite)) caixa.append(monta(linha));
  card.append(caixa);
  if (linhas.length > limite) {
    const btn = document.createElement("button");
    btn.className = "exp-mais";
    btn.textContent = (idioma === "en" ? "Show more " : "Mostrar mais ") + (linhas.length - limite);
    btn.onclick = () => { expEstado.expandido[chave] = true; expDesenhar(); };
    card.append(btn);
  }
}

/* ---------------- os painéis ---------------- */
function expPainelPosicao(d) {
  const card = expCard("Posição no draft",
    "Em que ordem o time escolhe este herói, e como ele se sai em cada uma.",
    { largo: true });
  const grade = document.createElement("div");
  grade.className = "exp-posicoes";
  // aqui a proporção não é uma barra, é a intensidade do fundo de cada caixa
  const maior = Math.max(...d.posicao_draft.map(p => p.share), 1);
  for (const p of d.posicao_draft) {
    const box = document.createElement("div");
    box.className = "exp-pos";
    box.style.background =
      "linear-gradient(to top, rgba(139,92,246," + (0.05 + 0.22 * p.share / maior).toFixed(3) +
      ") 0%, var(--painel-2) 100%)";
    const ordTexto = idioma === "en"
      ? (p.posicao === 1 ? "1st pick" : p.posicao === 2 ? "2nd pick" : p.posicao === 3 ? "3rd pick" : p.posicao + "th pick")
      : p.posicao + "ª escolha";
    const jogosTexto = idioma === "en" ? " matches" : " jogos";
    box.innerHTML =
      '<div class="ord">' + ordTexto + '</div>' +
      '<div class="pct">' + expPct(p.share) + '</div>' +
      '<div class="wr2 ' + expClasseWr(p.win_rate, d.win_rate) + '">' + expPct(p.win_rate) + ' WR</div>' +
      '<div class="n2">' + expNum(p.total) + jogosTexto + '</div>';
    grade.append(box);
  }
  card.append(grade);
  return card;
}

/* O botão de 1º/2º pick aparece em mais de um painel, então vira peça. */
function expSeletorLado(chave) {
  const grupo = document.createElement("span");
  grupo.className = "exp-abas";
  for (const [valor, rot] of [["geral", T("Geral")], ["fp", T("1º pick")], ["sp", T("2º pick")]]) {
    const b = document.createElement("button");
    b.textContent = rot;
    b.setAttribute("aria-pressed", String(expEstado[chave] === valor));
    b.onclick = () => { expEstado[chave] = valor; expDesenhar(); };
    grupo.append(b);
  }
  return grupo;
}

/* Lê {total, win_rate} do recorte escolhido — os painéis guardam `fp`/`sp`
   como sub-objetos e o geral no próprio nível. */
function expLado(linha, lado) {
  return lado === "geral" ? linha : (linha[lado] || { total: 0, win_rate: 0 });
}

function expPainelColegas(d) {
  const card = expCard("Aliados mais frequentes",
    "Com quem ele costuma dividir o draft, e como a dupla se sai.",
    { controle: expSeletorLado("colegas") });
  const lado = expEstado.colegas;
  const ref = lado === "geral" ? d.win_rate : d[lado].win_rate;
  const linhas = d.colegas
    .map(c => Object.assign({ codigo: c.codigo }, expLado(c, lado)))
    .filter(c => c.total >= 3)
    .sort((a, b) => b.total - a.total);
  expPreencher(card, linhas, c => expLinha(c.codigo, {
    wr: c.win_rate, referencia: ref, n: c.total,
  }), "colegas-" + lado);
  return card;
}

/* Quem mais pilota o herói. Só aparece gente identificada: o lado adversário
   sempre vem nomeado pela API, e o lado varrido só desde que o e7_corpus
   passou a gravar o dono da partida. */
function expPainelPilotos(d) {
  if (!d.pilotos || !d.pilotos.length) return null;
  const card = expCard("Jogadores que mais usam",
    "Quem mais jogou com este herói no recorte selecionado.",
    { controle: expSeletorLado("pilotos") });
  const lado = expEstado.pilotos;
  const ref = lado === "geral" ? d.win_rate : d[lado].win_rate;
  const linhas = d.pilotos
    .map(p => Object.assign({ nome: p.nome, servidor: p.servidor }, expLado(p, lado)))
    .filter(p => p.total >= 3)
    .sort((a, b) => b.total - a.total);
  expPreencher(card, linhas, p => {
    const linha = expLinha(null, {
      rotulo: p.nome, wr: p.win_rate, referencia: ref, n: p.total
    });
    if (p.servidor) {
      const srv = document.createElement("span");
      srv.className = "srv";
      srv.textContent = p.servidor;
      linha.querySelector(".wr").before(srv);
    }
    return linha;
  }, "pilotos-" + lado, 12);
  return card;
}

/* Histórico: as partidas mais recentes em que ele entrou, no mesmo desenho da
   aba de RTA — linha fechada com prebans, os dois times e a data; clique abre
   o draft inteiro. As classes são as mesmas de lá (.hist-linha, .det-heroi...)
   de propósito: são a mesma informação, e duas aparências para a mesma coisa
   no mesmo site é ruído. */
function expFilaDeRetratos(codigos, opcoes) {
  const o = opcoes || {};
  const fila = document.createElement("div");
  fila.className = "hist-fila" + (o.dir ? " dir" : "") + (o.preban ? " preban" : "");
  (codigos || []).forEach((cod, idx) => {
    const wrap = document.createElement("span");
    wrap.className = "hist-slot" + (o.preban ? " preban" : "");
    const img = imagem(expIcone(cod), expNomeTela(cod), o.preban ? 24 : 30);
    img.onerror = () => img.remove();
    wrap.appendChild(img);

    const isProtegido = !o.preban && ((codigos || []).length === 5) && (idx === 2);
    const isBanido = (cod === o.banido);

    if (isBanido) {
      img.className = "apagado";
      wrap.classList.add("slot-banido");
      img.title = expNomeTela(cod) + (idioma === "en" ? " (banned)" : " (banido)");
      const x = document.createElement("span");
      x.className = "badge-ban";
      x.textContent = "✕";
      wrap.appendChild(x);
    } else if (isProtegido) {
      img.classList.add("protegido");
      wrap.classList.add("slot-protegido");
      img.title = expNomeTela(cod) + (idioma === "en" ? " · protected pick" : " · herói protegido");
      const esc = document.createElement("span");
      esc.className = "badge-prot";
      esc.title = idioma === "en" ? "Protected hero" : "Herói protegido";
      esc.innerHTML = `<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>`;
      wrap.appendChild(esc);
    } else {
      img.title = expNomeTela(cod) + (o.preban ? " (preban)" : "");
    }
    fila.appendChild(wrap);
  });
  return fila;
}

function expBlocoQuem(nome, liga, dir, isFirstPick) {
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
  rk.textContent = (typeof RANKS_PT !== "undefined" && RANKS_PT[liga]) || liga || "";
  box.append(topo, rk);
  return box;
}

function expCartaoDeHeroi(item, abriu, protegido) {
  const card = document.createElement("div");
  card.className = "det-heroi" + (item.b ? " banido" : "") + (protegido ? " protegido" : "");
  card.title = expNomeTela(item.c)
    + (item.b ? (idioma === "en" ? " · banned in draft" : " · banido no draft") : "")
    + (protegido ? (idioma === "en" ? " · protected hero" : " · herói protegido") : "");

  const rosto = imagem(expIcone(item.c), expNomeTela(item.c), 54, "rosto");
  rosto.onerror = () => rosto.remove();

  const meio = document.createElement("div");
  meio.className = "meio";
  const linhaNome = document.createElement("div");
  linhaNome.className = "linha-nome";
  const nm = document.createElement("div");
  nm.className = "nm";
  nm.textContent = expNomeTela(item.c);
  linhaNome.append(nm);
  if (abriu === item.c) {
    const fp = document.createElement("span");
    fp.className = "fp";
    fp.textContent = T("1º pick");
    fp.title = T("primeiro herói escolhido no draft");
    linhaNome.append(fp);
  }
  if (protegido) {
    const prot = document.createElement("span");
    prot.className = "fp protegido";
    prot.innerHTML = `<svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>${idioma === "en" ? "Protected" : "Protegido"}`;
    prot.title = T("Herói protegido no draft (não pode ser banido)");
    linhaNome.append(prot);
  }
  meio.append(linhaNome);

  if (item.b) {
    const marca = document.createElement("span");
    marca.className = "x";
    marca.textContent = "✕";
    card.append(rosto, meio, marca);
    return card;
  }

  const itens = document.createElement("div");
  itens.className = "itens";
  const arts = expDados.artefatos_nomes || {};
  const sets = expDados.sets_nomes || {};
  if (item.a && arts[item.a]) {
    const a = arts[item.a];
    const img = expImagem(a.icone, a.nome, 48, a.icone_alt);
    img.className = "item arte";
    img.title = a.nome;
    itens.append(img);
  }
  for (const cod of item.s || []) {
    const st = sets[cod];
    if (!st) continue;
    const img = expImagem(st.icone, st.nome, 42, st.icone_alt);
    img.className = "item";
    img.title = st.nome;
    itens.append(img);
  }
  if (itens.children.length) meio.append(itens);

  const placar = document.createElement("div");
  placar.className = "placar";
  const rotulosPlacar = idioma === "en"
    ? [["dmg", item.dano], ["taken", item.recebido], ["heal", item.cura], ["kills", item.abates]]
    : [["dano", item.dano], ["recebido", item.recebido], ["cura", item.cura], ["abates", item.abates]];
  for (const [rot, valor] of rotulosPlacar) {
    if (!valor) continue;
    const span = document.createElement("span");
    const b = document.createElement("b");
    b.textContent = expNum(valor);
    span.append(b, " " + rot);
    placar.append(span);
  }
  if (placar.children.length) meio.append(placar);

  const marcas = document.createElement("div");
  marcas.className = "marcas";
  if (protegido) {
    const esc = document.createElement("span");
    esc.className = "escudo-marca";
    esc.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z"/></svg>`;
    esc.title = T("Herói protegido no draft (não pode ser banido)");
    marcas.append(esc);
  }
  if (item.reviveu) {
    const r = document.createElement("span");
    r.className = "reviveu";
    r.textContent = "⟳";
    r.title = T("Reviveu na partida");
    marcas.append(r);
  }
  card.append(rosto, meio, marcas);
  return card;
}

/* Formação em campo, no losango do registro oficial: slot 1 à esquerda, 2 em
   cima, 3 embaixo, 4 à direita — o time adversário espelha. Partida arquivada
   antes de o slot existir simplesmente não desenha o bloco. */
function expFormacaoDoTime(lista, meu) {
  const time = document.createElement("div");
  time.className = "form-time" + (meu ? "" : " dir");
  const emCampo = (lista || []).filter(h => (h.slot || 0) > 0)
                               .sort((a, b) => a.slot - b.slot);
  for (const h of emCampo) {
    const info = expCat[h.c] || {};
    const box = document.createElement("div");
    box.className = "form-heroi " + (meu ? "meu" : "inimigo");
    box.title = expNomeTela(h.c) + " · " + (idioma === "en" ? `level ${h.nivel || "?"}` : `nível ${h.nivel || "?"}`) + " · " + (h.estrelas || 0) + "★";
    const rosto = imagem(expIcone(h.c), expNomeTela(h.c), 56, "rosto");
    rosto.onerror = () => rosto.remove();
    box.append(rosto);

    if (h.job && typeof CLASSE_ICONE !== "undefined") {
      const cl = imagem(CLASSE_ICONE.replace("{job}", h.job), h.job, 22, "classe");
      cl.onerror = () => cl.remove();
      box.append(cl);
    }
    if (h.nivel) {
      const nv = document.createElement("span");
      nv.className = "nivel";
      nv.textContent = h.nivel;
      nv.style.background = ELEMENTO_COR[info.elemento] || "var(--ouro)";
      box.append(nv);
    }
    if (h.estrelas) {
      const st = document.createElement("span");
      st.className = "estrelas";
      st.textContent = "\u2605".repeat(h.estrelas);
      box.append(st);
    }
    time.append(box);
  }
  return time;
}

function expLinhaDePrebans(codigos, dir) {
  const box = document.createElement("div");
  box.className = "det-prebans" + (dir ? " dir" : "");
  const rot = document.createElement("span");
  rot.className = "rot";
  rot.textContent = "Ban";
  const fila = document.createElement("div");
  fila.className = "fila";
  for (const cod of codigos || []) {
    const img = imagem(expIcone(cod), expNomeTela(cod), 30);
    img.title = expNomeTela(cod);
    img.onerror = () => img.remove();
    fila.append(img);
  }
  box.append(...(dir ? [fila, rot] : [rot, fila]));
  return box;
}

/* Trilho de prontidão: cada avatar na posição do seu CR, com o mesmo desempate
   do RTA — quem se sobrepõe é empurrado para a direita, e uma passada de volta
   puxa a fila para dentro da régua quando ela estoura os 100%. */
function expTrilhoDeCR(p) {
  const bloco = document.createElement("div");
  bloco.className = "det-cr";

  const cab = document.createElement("div");
  cab.className = "det-cr-cab";
  const h4 = document.createElement("h4");
  h4.textContent = T("Prontidão de combate inicial");
  const legenda = document.createElement("div");
  legenda.className = "det-cr-legenda";
  for (const [classe, texto] of [["meu", p.piloto || (idioma === "en" ? "his team" : "time dele")],
                                 ["inimigo", p.adv || (idioma === "en" ? "opponent" : "adversário")]]) {
    const item = document.createElement("span");
    item.className = "item " + classe;
    item.append(document.createElement("i"), texto);
    legenda.append(item);
  }
  cab.append(h4, legenda);
  bloco.append(cab);

  const linhas = [...(p.ordem || [])].sort((a, b) => a.cr - b.cr);
  if (!linhas.length) {
    const v = document.createElement("div");
    v.className = "vazio";
    v.textContent = T("Sem dados de prontidão nesta partida.");
    bloco.append(v);
    return bloco;
  }

  const espaco = typeof CR_ESPACO !== "undefined" ? CR_ESPACO : 6;
  const posicoes = [];
  let anterior = -Infinity;
  for (const l of linhas) {
    anterior = Math.max(l.cr, anterior + espaco);
    posicoes.push(anterior);
  }
  for (let i = posicoes.length - 1; i >= 0; i--) {
    const teto = i === posicoes.length - 1 ? 100 : posicoes[i + 1] - espaco;
    posicoes[i] = Math.min(posicoes[i], teto);
  }

  const trilho = document.createElement("div");
  trilho.className = "det-cr-trilho";
  const regua = document.createElement("div");
  regua.className = "regua";
  trilho.append(regua);

  linhas.forEach((l, i) => {
    const marca = document.createElement("div");
    marca.className = "marca " + (l.meu ? "meu" : "inimigo");
    marca.style.left = Math.max(0, Math.min(100, posicoes[i])) + "%";
    marca.title = expNomeTela(l.c) + " — " + l.cr + "% " +
      (idioma === "en" ? "readiness (" : "de prontidão (") +
      (l.meu ? (p.piloto || (idioma === "en" ? "his team" : "time dele")) : (p.adv || (idioma === "en" ? "opponent" : "adversário"))) + ")";
    const img = imagem(expIcone(l.c), expNomeTela(l.c), 38);
    img.onerror = () => img.remove();
    const val = document.createElement("span");
    val.className = "val";
    val.textContent = l.cr + "%";
    marca.append(img, val);
    trilho.append(marca);
  });

  bloco.append(trilho);
  return bloco;
}

function expDetalheDaPartida(p) {
  const detalhe = document.createElement("div");
  detalhe.className = "hist-detalhe";
  const venceu = p.res === "win";

  const topo = document.createElement("div");
  topo.className = "det-topo";
  const lado = (nome, primeiro, dir) => {
    const box = document.createElement("div");
    box.className = "det-lado" + (dir ? " dir" : "");
    const nm = document.createElement("span");
    nm.className = "nome";
    nm.textContent = nome || "—";
    const pk = document.createElement("span");
    pk.className = "pick";
    pk.textContent = primeiro ? T("1º pick") : T("2º pick");
    box.append(nm, pk);
    return box;
  };
  const centro = document.createElement("div");
  centro.className = "det-centro";
  const res = document.createElement("div");
  res.className = "res " + (venceu ? "v" : "d");
  res.textContent = venceu ? T("Vitória") : T("Derrota");
  const info = document.createElement("div");
  info.className = "info";
  info.textContent = (p.dur || "—") + " · " + (p.turnos || 0) + (idioma === "en" ? ((p.turnos || 0) === 1 ? " turn" : " turns") : " turnos");
  centro.append(res, info);
  topo.append(lado(p.piloto, p.fp, false), centro, lado(p.adv, !p.fp, true));
  detalhe.append(topo);

  const bans = document.createElement("div");
  bans.className = "det-linha-bans";
  bans.append(expLinhaDePrebans(p.meus_prebans, false),
              expLinhaDePrebans(p.prebans_inimigo, true));
  detalhe.append(bans);

  const meuTime = expFormacaoDoTime(p.meu_time, true);
  const timeDele = expFormacaoDoTime(p.time_inimigo, false);
  if (meuTime.children.length && timeDele.children.length) {
    const formacao = document.createElement("div");
    formacao.className = "det-formacao";
    const vs = document.createElement("span");
    vs.className = "vs";
    vs.textContent = "VS";
    formacao.append(meuTime, vs, timeDele);
    detalhe.append(formacao);
  }

  const times = document.createElement("div");
  times.className = "det-times";
  const listaMeuTime = p.meu_time || [];
  const listaTimeInimigo = p.time_inimigo || [];
  listaMeuTime.forEach((item, idx) => times.append(expCartaoDeHeroi(item, p.abriu, listaMeuTime.length === 5 && idx === 2)));
  listaTimeInimigo.forEach((item, idx) => times.append(expCartaoDeHeroi(item, p.abriu_inimigo, listaTimeInimigo.length === 5 && idx === 2)));
  detalhe.append(times);

  detalhe.append(expTrilhoDeCR(p));

  const rodape = document.createElement("div");
  rodape.className = "det-rodape";
  const hora = horaLocal(p.quando);
  const rankNome = (typeof RANKS_PT !== "undefined" && RANKS_PT[p.liga]) || p.liga;
  rodape.textContent = [p.servidor, hora && hora + " UTC-3",
                        p.liga && (idioma === "en" ? "rank " + rankNome : "liga " + rankNome)].filter(Boolean).join(" · ");
  detalhe.append(rodape);

  return detalhe;
}

function expPainelHistorico(d) {
  if (!d.recentes || !d.recentes.length) return null;
  const descHist = idioma === "en"
    ? `The ${d.recentes.length} most recent matches in the archive with this hero. Click one to open the full draft.`
    : `As ${d.recentes.length} partidas mais recentes do acervo com este herói. Clique em uma para abrir o draft inteiro.`;
  const card = expCard("Histórico de partidas", descHist, { largo: true });

  const caixa = document.createElement("div");
  // mais recente primeiro, seja qual for a ordem em que o arquivo (ou um
  // cache gerado antes desta correção) trouxe as partidas
  const chaveQuando = p => String(p.quando || `${p.dia || ""} ${p.hora || ""}`);
  const cronologico = [...d.recentes].sort((a, b) => chaveQuando(b).localeCompare(chaveQuando(a)));
  for (const p of cronologico) {
    const linha = document.createElement("div");
    linha.className = "hist-linha" + (p.res === "win" ? "" : " perdeu");
    linha.style.marginBottom = "6px";
    linha.setAttribute("role", "button");
    linha.setAttribute("tabindex", "0");

    const vs = document.createElement("span");
    vs.className = "hist-vs";
    vs.textContent = "VS";

    const data = document.createElement("div");
    data.className = "hist-data";
    const dia = document.createElement("b");
    // o dia do acervo é UTC; a hora ao lado já é a de São Paulo
    const [, mes, d2] = diaDaPartida({ datetime: p.quando, date: p.dia }).split("-");
    dia.textContent = d2 ? (idioma === "en" ? mes + "/" + d2 : d2 + "/" + mes) : "—";
    const sob = document.createElement("span");
    sob.textContent = p.dur || p.hora || "";
    data.append(dia, sob);

    const banidoMeu = (p.meu_time || []).find(x => x.b);
    const banidoDele = (p.time_inimigo || []).find(x => x.b);

    const pilotoFP = p.fp === true;
    const advFP = p.fp === false;

    linha.append(
      expBlocoQuem(p.piloto, p.liga, false, pilotoFP),
      expFilaDeRetratos(p.meus_prebans, { preban: true }),
      expFilaDeRetratos((p.meu_time || []).map(x => x.c),
                        { banido: banidoMeu && banidoMeu.c }),
      vs,
      expFilaDeRetratos((p.time_inimigo || []).map(x => x.c),
                        { dir: true, banido: banidoDele && banidoDele.c }),
      expFilaDeRetratos(p.prebans_inimigo, { dir: true, preban: true }),
      expBlocoQuem(p.adv, p.liga_adv, true, advFP),
      data,
    );

    const abrir = () => {
      const prox = linha.nextElementSibling;
      if (prox && prox.classList.contains("hist-detalhe")) { prox.remove(); return; }
      linha.after(expDetalheDaPartida(p));
    };
    linha.onclick = abrir;
    linha.onkeydown = e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); }
    };
    caixa.append(linha);
  }
  card.append(caixa);
  return card;
}

function expPainelComposicoes(d) {
  const card = expCard("Composições de time",
    "Os três companheiros que mais aparecem juntos com ele.");
  expPreencher(card, d.composicoes, c => {
    const linha = expLinha(null, {
      rotulo: "", wr: c.win_rate, referencia: d.win_rate, n: c.total
    });
    const trio = document.createElement("span");
    trio.className = "exp-trio";
    trio.title = c.trio.map(expNomeTela).join(" + ");
    for (const cod of c.trio) {
      const img = imagem(expIcone(cod), expNomeTela(cod), 26);
      img.onerror = () => img.remove();
      trio.append(img);
    }
    linha.querySelector(".nm").replaceWith(trio);
    return linha;
  }, "composicoes", 12);
  return card;
}

function expPainelContra(d) {
  const abas = document.createElement("span");
  abas.className = "exp-ctrl";
  const grupo = document.createElement("span");
  grupo.className = "exp-abas";
  for (const [chave, rot] of [["geral", T("Geral")], ["fp", T("1º pick")], ["sp", T("2º pick")]]) {
    const b = document.createElement("button");
    b.textContent = rot;
    b.setAttribute("aria-pressed", String(expEstado.contra === chave));
    b.onclick = () => { expEstado.contra = chave; expDesenhar(); };
    grupo.append(b);
  }
  const ordem = document.createElement("select");
  for (const [v, rot] of [["freq", T("Mais enfrentados")], ["wr", T("Maior taxa de vitória")],
                          ["pior", T("Menor taxa de vitória")], ["derrotas", T("Mais presentes nas derrotas")]]) {
    const op = document.createElement("option");
    op.value = v; op.textContent = rot;
    op.selected = expEstado.ordem === v;
    ordem.append(op);
  }
  ordem.onchange = () => { expEstado.ordem = ordem.value; expDesenhar(); };
  const minimo = document.createElement("input");
  minimo.type = "number"; minimo.min = "1"; minimo.step = "5"; minimo.value = expEstado.minimo;
  minimo.title = T("Mínimo de partidas para a linha aparecer");
  minimo.onchange = () => { expEstado.minimo = Math.max(1, +minimo.value || 1); expDesenhar(); };
  abas.append(grupo, document.createTextNode(idioma === "en" ? "min " : "mín. "), minimo, ordem);

  const card = expCard("Taxa de vitória contra cada herói",
    "O número à esquerda é a diferença para o aproveitamento normal dele: é o " +
    "que diz se o confronto é bom, não a taxa de vitória sozinha.",
    { largo: true, controle: abas });

  const campo = expEstado.contra;
  let linhas = d.contra
    .map(c => {
      const bloco = campo === "geral" ? c : c[campo];
      return { codigo: c.codigo, total: bloco.total, win_rate: bloco.win_rate,
               vs_media: bloco.vs_media, derrotas: c.derrotas };
    })
    .filter(c => c.total >= expEstado.minimo);
  const ordens = {
    freq: (a, b) => b.total - a.total,
    wr: (a, b) => b.win_rate - a.win_rate,
    pior: (a, b) => a.win_rate - b.win_rate,
    derrotas: (a, b) => b.derrotas - a.derrotas,
  };
  linhas.sort(ordens[expEstado.ordem]);

  const referencia = campo === "geral" ? d.win_rate : d[campo].win_rate;
  expPreencher(card, linhas, c => expLinha(c.codigo, {
    wr: c.win_rate, referencia, delta: c.vs_media, n: c.total,
  }), "contra-" + campo, 20);
  return card;
}

function expPainelPrebans(d) {
  const card = expCard("Prebans do time dele",
    "O que o time tira do adversário antes de começar o draft.");
  expPreencher(card, d.prebans, p => expLinha(p.codigo, {
    wr: p.win_rate, referencia: d.win_rate, n: p.total,
  }), "prebans", 12);

  return card;
}

/* Antes isto era um bloco dentro do cartão de prebans, e os dois pareciam uma
   coisa só partida no meio. Cartão separado. */
function expPainelPrebanDuplas(d) {
  if (!d.preban_duplas || !d.preban_duplas.length) return null;
  const card = expCard("Duplas de preban",
    "Os dois prebans que mais aparecem juntos.");
  expPreencher(card, d.preban_duplas, p => {
    const rotulo = p.dupla.map(expNomeTela).join(" + ");
    // a dupla mostra os dois rostos: sem eles a linha virava só um texto
    // comprido, e é pelo rosto que se reconhece o herói no meio da lista
    const linha = expLinha(null, {
      rotulo, wr: p.win_rate, referencia: d.win_rate, n: p.total
    });
    const par = document.createElement("span");
    par.className = "exp-par";
    for (const cod of p.dupla) {
      const img = imagem(expIcone(cod), expNomeTela(cod), 26);
      img.title = expNomeTela(cod);
      img.onerror = () => img.remove();
      par.append(img);
    }
    linha.prepend(par);
    linha.querySelector(".nm").title = rotulo;
    return linha;
  }, "preban-duplas", 14);
  return card;
}

function expPainelBans(d) {
  const card = expCard("Bans depois do draft",
    "Quem o time dele tira do adversário com o draft já fechado.");
  expPreencher(card, d.bans_pos_draft, b => expLinha(b.codigo, {
    wr: b.win_rate, referencia: d.win_rate, n: b.total, sufixo: "",
  }), "bans", 12);
  return card;
}

function expPainelArtefatos(d) {
  const card = expCard("Artefatos", "Uso e aproveitamento de cada artefato equipado nele.");
  const nomes = d.artefatos_nomes || {};
  expPreencher(card, d.artefatos, a => {
    const info = nomes[a.codigo] || {};
    const linha = expLinha(null, {
      rotulo: info.nome || a.codigo, wr: a.win_rate, referencia: d.win_rate,
      n: a.total
    });
    if (info.icone) linha.prepend(expImagem(info.icone, info.nome || a.codigo, 30,
                                            info.icone_alt));
    const uso = document.createElement("span");
    uso.className = "delta";
    uso.textContent = expPct(a.share);
    uso.title = T("fatia de uso");
    linha.querySelector(".wr").before(uso);
    return linha;
  }, "artefatos", 12);
  return card;
}

function expPainelSets(d) {
  const card = expCard("Conjuntos de equipamento", "Sets mais montados nele.");
  const nomes = d.sets_nomes || {};
  expPreencher(card, d.sets, x => {
    const info = nomes[x.codigo] || {};
    const linha = expLinha(null, {
      rotulo: info.nome || x.codigo, wr: x.win_rate, referencia: d.win_rate,
      n: x.total
    });
    if (info.icone) linha.prepend(expImagem(info.icone, info.nome || x.codigo, 30,
                                            info.icone_alt));
    const uso = document.createElement("span");
    uso.className = "delta";
    uso.textContent = expPct(x.share);
    uso.title = T("fatia de uso");
    linha.querySelector(".wr").before(uso);
    return linha;
  }, "sets", 12);
  return card;
}

/* Fora da tela a pedido: a regra de guerra mal muda o winrate (a diferença
   ficava em menos de um ponto e meio para quase todo herói), então ocupava um
   painel para dizer pouca coisa. O dado continua no arquivo do herói — voltar
   a mostrar é só recolocar esta função na lista de painéis. */
function expPainelRegras(d) {
  const card = expCard("Regra de guerra",
    "Cada partida de RTA sorteia uma regra; esta é a diferença que ela faz para ele.");
  for (const r of d.regras) {
    card.append(expLinha(null, {
      rotulo: r.nome, wr: r.win_rate, referencia: d.win_rate, delta: r.vs_media,
      n: r.total
    }));
  }
  if (!d.regras.length) card.append(Object.assign(document.createElement("div"),
    { className: "vazio", textContent: T("Ainda sem partidas suficientes.") }));
  return card;
}

function expPainelColunas(d) {
  const card = expCard("Aliados por posição de draft",
    "O que o time escolhe em cada posição quando ele entra no draft.", { largo: true });
  const grade = document.createElement("div");
  grade.className = "exp-colunas";
  for (const pos of Object.keys(d.colegas_por_posicao).sort()) {
    const lista = d.colegas_por_posicao[pos];
    if (!lista.length) continue;
    const col = document.createElement("div");
    const h = document.createElement("h4");
    const suf = idioma === "en"
      ? (pos === "1" ? "1st pick" : pos === "2" ? "2nd pick" : pos === "3" ? "3rd pick" : pos + "th pick")
      : pos + "ª escolha";
    h.textContent = suf;
    col.append(h);
    for (const c of lista.slice(0, 8)) {
      col.append(expLinha(c.codigo, {
        wr: c.win_rate, referencia: d.win_rate, n: c.total,
      }));
    }
    grade.append(col);
  }
  card.append(grade);
  return card;
}

function expPainelDraftInimigo(d) {
  const descInimigo = idioma === "en"
    ? `In the ${expNum(d.losses)} losses, what the enemy drafted in each position.`
    : `Nas ${expNum(d.losses)} derrotas, o que o outro lado escolheu em cada posição.`;
  const card = expCard("O que o inimigo escolheu nas derrotas", descInimigo, { largo: true });
  const grade = document.createElement("div");
  grade.className = "exp-colunas";
  for (const pos of Object.keys(d.draft_inimigo_vencedor).sort()) {
    const lista = d.draft_inimigo_vencedor[pos];
    if (!lista.length) continue;
    const col = document.createElement("div");
    const h = document.createElement("h4");
    const suf = idioma === "en"
      ? (pos === "1" ? "1st pick" : pos === "2" ? "2nd pick" : pos === "3" ? "3rd pick" : pos + "th pick")
      : pos + "ª escolha";
    h.textContent = suf;
    col.append(h);
    for (const c of lista.slice(0, 8)) {
      col.append(expLinha(c.codigo, {
        n: c.total,
      }));
    }
    grade.append(col);
  }
  card.append(grade);
  return card;
}

/* Série diária em SVG: winrate como linha, volume como barras ao fundo. Sem
   biblioteca — são poucos pontos e o desenho é direto. */
/* Série diária em SVG: winrate como linha, volume como barras ao fundo.
   Reformulação completa: curvas suaves (Bézier), escala dupla com eixo de pick rate,
   KPIs de resumo, toggles de métricas e tooltip interativo com crosshair. */
function expPainelSerie(d) {
  const todosDias = (d.diario || []).filter(x => x && x.total >= 1);
  const diasFiltrados = todosDias.filter(x => x.total >= 3);
  const dias = diasFiltrados.length >= 2 ? diasFiltrados : todosDias;

  const descSerie = idioma === "en"
    ? "Daily performance tracking with 7-day moving average and match volume."
    : "Acompanhamento de desempenho diário com média móvel de 7 dias e volume de partidas.";
  const card = expCard(
    idioma === "en" ? "Win rate and pick rate across season" : "Taxas de vitória e escolha ao longo da temporada",
    descSerie,
    { largo: true }
  );

  if (dias.length < 2) {
    const v = document.createElement("div");
    v.className = "vazio";
    v.textContent = T("Ainda há poucos dias com partidas suficientes para gerar tendência.");
    card.append(v);
    return card;
  }

  // --- 1. KPIs de Resumo ---
  // o volume soma todos os dias do recorte (o cabeçalho também): só o gráfico
  // descarta os dias com menos de 3 partidas, onde a taxa não diz nada
  const totalPartidas = todosDias.reduce((s, x) => s + (x.total || 0), 0);
  const ult = dias[dias.length - 1];
  // O primeiro dia costuma ter 15 partidas e uma média móvel de um dia só: um
  // 0% ali vira "+49 pp" sem dizer nada. A base é o primeiro dia cuja janela de
  // 7 dias já junta pelo menos 30 partidas.
  let iBase = dias.findIndex((_, i) =>
    dias.slice(Math.max(0, i - 6), i + 1).reduce((s, x) => s + (x.total || 0), 0) >= 30);
  if (iBase < 0 || iBase >= dias.length - 1) iBase = 0;
  const prim = dias[iBase];
  const [, pmes, pdia] = (prim.dia || "").split("-");
  const rotBase = iBase > 0 && pdia ? (idioma === "en" ? `${pmes}/${pdia}` : `${pdia}/${pmes}`) : "";
  const wrAtual = ult.win_rate_movel != null ? ult.win_rate_movel : ult.win_rate;
  const wrInicio = prim.win_rate_movel != null ? prim.win_rate_movel : prim.win_rate;
  const difWr = (wrAtual - wrInicio).toFixed(1);

  let picoWr = dias[0];
  dias.forEach(x => { if ((x.win_rate || 0) > (picoWr.win_rate || 0)) picoWr = x; });

  const maiorPick = Math.max(...dias.map(p => p.pick_rate || 0), 0.1);
  const pickMedio = (dias.reduce((s, x) => s + (x.pick_rate || 0), 0) / dias.length).toFixed(1);

  const kpis = document.createElement("div");
  kpis.className = "exp-serie-kpis";

  const kpiWr = document.createElement("div");
  kpiWr.className = "kpi-item";
  kpiWr.innerHTML = `
    <span class="kpi-rot">${idioma === "en" ? "Win Rate (7d avg)" : "Taxa de vitória (média de 7 dias)"}</span>
    <span class="kpi-val win">${expPct(wrAtual)}</span>
    <span class="kpi-sub">${parseFloat(difWr) >= 0 ? "+" + difWr : difWr} pp ${rotBase ? "vs " + rotBase : (idioma === "en" ? "vs start" : "vs início")}</span>
  `;

  const kpiPico = document.createElement("div");
  kpiPico.className = "kpi-item";
  const [, pMes, pDia] = (picoWr.dia || "").split("-");
  const dataPico = pDia ? `${pDia}/${pMes}` : picoWr.dia;
  kpiPico.innerHTML = `
    <span class="kpi-rot">${idioma === "en" ? "Peak Win Rate" : "Maior taxa de vitória"}</span>
    <span class="kpi-val">${expPct(picoWr.win_rate)}</span>
    <span class="kpi-sub">${dataPico} · ${expNum(picoWr.total)} ${idioma === "en" ? "matches" : "jogos"}</span>
  `;

  const kpiPick = document.createElement("div");
  kpiPick.className = "kpi-item";
  kpiPick.innerHTML = `
    <span class="kpi-rot">${idioma === "en" ? "Avg Pick Rate" : "Taxa média de escolha"}</span>
    <span class="kpi-val pick">${pickMedio}%</span>
    <span class="kpi-sub">${idioma === "en" ? "Peak" : "Pico"}: ${expPct(maiorPick)}</span>
  `;

  const kpiVol = document.createElement("div");
  kpiVol.className = "kpi-item";
  kpiVol.innerHTML = `
    <span class="kpi-rot">${idioma === "en" ? "Total Matches" : "Volume no Período"}</span>
    <span class="kpi-val">${expNum(totalPartidas)}</span>
    <span class="kpi-sub">${todosDias.length} ${idioma === "en" ? "recorded days" : "dias registrados"}${dias.length < todosDias.length
      ? (idioma === "en" ? ` · ${dias.length} with 3+ matches in the chart` : ` · ${dias.length} com 3+ partidas no gráfico`) : ""}</span>
  `;

  kpis.append(kpiWr, kpiPico, kpiPick, kpiVol);
  card.append(kpis);

  // --- 2. Controles de Visibilidade (Toggles) ---
  const controles = document.createElement("div");
  controles.className = "exp-serie-controles";
  const estadoVisivel = {
    wrMovel: true,
    wrCru: false,
    pickRate: true,
    volume: true,
  };

  const botoes = [
    { id: "wrMovel", rot: idioma === "en" ? "Win Rate (7d avg)" : "Taxa de vitória (média de 7 dias)", cor: "#10b981" },
    { id: "pickRate", rot: idioma === "en" ? "Pick Rate" : "Taxa de escolha", cor: "#38bdf8" },
    { id: "volume", rot: idioma === "en" ? "Daily Volume" : "Volume Diário", cor: "#a78bfa" },
    { id: "wrCru", rot: idioma === "en" ? "Raw Daily WR" : "WR Diário (Cru)", cor: "#f59e0b" },
  ];

  // Container para SVG + Tooltip
  const wrap = document.createElement("div");
  wrap.className = "exp-serie-wrap";

  // Dimensões do gráfico
  const L = 46, R = 44, Top = 16, B = 28, W = 920, H = 210;
  const innerW = W - L - R;
  const innerH = H - Top - B;

  const x = i => L + innerW * (dias.length === 1 ? 0.5 : i / (dias.length - 1));

  // Escala dinâmica de Win Rate (múltiplos de 5%), calculada sobre os dados
  // reais: 0% é 0%, não 50, e um dia de 0–100% não pode sair do desenho.
  const valoresWR = [];
  for (const p of dias) {
    for (const v of [p.win_rate, p.win_rate_movel]) {
      if (v != null && Number.isFinite(Number(v))) valoresWR.push(Number(v));
    }
  }
  const minWRBruto = valoresWR.length ? Math.min(...valoresWR) : 45;
  const maxWRBruto = valoresWR.length ? Math.max(...valoresWR) : 55;
  let minWR = Math.max(0, Math.floor((minWRBruto - 3) / 5) * 5);
  let maxWR = Math.min(100, Math.ceil((maxWRBruto + 3) / 5) * 5);
  if (maxWR - minWR < 15) {
    maxWR = Math.min(100, minWR + 15);
    minWR = Math.max(0, maxWR - 15);
  }
  const rangeWR = maxWR - minWR;

  const yWR = wr => Top + innerH * (1 - (wr - minWR) / rangeWR);

  // Escala dinâmica de Pick Rate
  const tetoPick = Math.max(0.5, Math.ceil(maiorPick * 1.35 * 10) / 10);
  const yPR = pr => Top + innerH * (1 - pr / tetoPick);

  // Escala de Volume (barras discretas na base)
  const maxVol = Math.max(...dias.map(x => x.total || 0), 1);
  const barMaxH = innerH * 0.38;
  const yVol = total => (H - B) - (barMaxH * (total / maxVol));
  const barLarg = Math.max(4, Math.min(18, (innerW / dias.length) * 0.55));

  // Criação do SVG
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "exp-serie");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("preserveAspectRatio", "none");

  const cria = (tag, attrs) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  };

  // Defs de gradientes
  const gradId = "grad-wr-" + Math.random().toString(36).substring(2, 8);
  const barGradId = "grad-bar-" + Math.random().toString(36).substring(2, 8);
  const defs = cria("defs");
  defs.innerHTML = `
    <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#10b981" stop-opacity="0.25"/>
      <stop offset="65%" stop-color="#10b981" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#10b981" stop-opacity="0.0"/>
    </linearGradient>
    <linearGradient id="${barGradId}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#8b5cf6" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#8b5cf6" stop-opacity="0.10"/>
    </linearGradient>
  `;
  svg.append(defs);

  // Linhas horizontais de grade e rótulos do eixo Y duplo
  const passosWR = [];
  const passoVal = rangeWR <= 20 ? 5 : 10;
  for (let val = Math.ceil(minWR / passoVal) * passoVal; val <= maxWR; val += passoVal) {
    passosWR.push(val);
  }

  passosWR.forEach(marca => {
    const yPos = yWR(marca);
    const is50 = marca === 50;

    svg.append(cria("line", {
      x1: L, x2: W - R, y1: yPos, y2: yPos,
      stroke: is50 ? "rgba(139,92,246,0.4)" : "var(--borda)",
      "stroke-width": is50 ? 1.2 : 0.7,
      "stroke-dasharray": is50 ? "4 4" : "2 4"
    }));

    // Rótulo Win Rate (esquerda)
    const rotWR = cria("text", {
      x: L - 6, y: yPos + 3.5, fill: is50 ? "var(--acc)" : "var(--ink-3)",
      "font-size": 9.5, "font-weight": is50 ? "700" : "500", "text-anchor": "end"
    });
    rotWR.textContent = marca + "%";
    svg.append(rotWR);

    // Rótulo Pick Rate (direita)
    const prValor = ((1 - (yPos - Top) / innerH) * tetoPick).toFixed(1);
    if (parseFloat(prValor) >= 0) {
      const rotPR = cria("text", {
        x: W - R + 6, y: yPos + 3.5, fill: "#38bdf8", opacity: 0.85,
        "font-size": 9.5, "font-weight": "600", "text-anchor": "start"
      });
      rotPR.textContent = prValor + "%";
      svg.append(rotPR);
    }
  });

  // Marcadores de datas no eixo X
  const numLabels = Math.min(dias.length, 6);
  const passoIdx = (dias.length - 1) / (numLabels - 1);
  for (let step = 0; step < numLabels; step++) {
    const i = Math.round(step * passoIdx);
    const p = dias[i];
    if (!p) continue;
    const xPos = x(i);
    const [, mes, diaNum] = (p.dia || "").split("-");
    const txtData = diaNum ? `${diaNum}/${mes}` : p.dia;

    svg.append(cria("line", {
      x1: xPos, x2: xPos, y1: H - B, y2: H - B + 4,
      stroke: "var(--borda-forte)", "stroke-width": 1
    }));

    const rotData = cria("text", {
      x: xPos, y: H - B + 16, fill: "var(--ink-3)",
      "font-size": 9.5, "text-anchor": "middle"
    });
    rotData.textContent = txtData;
    svg.append(rotData);
  }

  // Grupo Volume (Barras)
  const gVolume = cria("g", { class: "serie-g-volume" });
  dias.forEach((p, i) => {
    const barTop = yVol(p.total);
    const hBar = Math.max(2, (H - B) - barTop);
    const rect = cria("rect", {
      x: x(i) - barLarg / 2, y: barTop, width: barLarg, height: hBar,
      fill: `url(#${barGradId})`, rx: 2.5, class: "vol-bar"
    });
    gVolume.append(rect);
  });
  svg.append(gVolume);

  // Caminho suave (Curva Bézier Catmull-Rom)
  function caminhoSuave(pontos) {
    if (!pontos.length) return "";
    if (pontos.length === 1) return `M ${pontos[0].x} ${pontos[0].y}`;
    let d = `M ${pontos[0].x.toFixed(1)} ${pontos[0].y.toFixed(1)}`;
    for (let i = 0; i < pontos.length - 1; i++) {
      const p0 = pontos[i === 0 ? 0 : i - 1];
      const p1 = pontos[i];
      const p2 = pontos[i + 1];
      const p3 = pontos[i + 2] || p2;
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
  }

  const ptsWRMovel = dias.map((p, i) => ({
    x: x(i),
    y: yWR(p.win_rate_movel != null ? p.win_rate_movel : p.win_rate)
  }));
  const ptsWRCru = dias.map((p, i) => ({
    x: x(i),
    y: yWR(p.win_rate)
  }));
  const ptsPRMovel = dias.map((p, i) => ({
    x: x(i),
    y: yPR(p.pick_rate_movel != null ? p.pick_rate_movel : p.pick_rate || 0)
  }));

  // Área preenchida sob a média móvel de Win Rate
  const dCurvaWR = caminhoSuave(ptsWRMovel);
  const dAreaWR = dCurvaWR + ` L ${ptsWRMovel[ptsWRMovel.length - 1].x.toFixed(1)} ${H - B} L ${ptsWRMovel[0].x.toFixed(1)} ${H - B} Z`;
  const pathAreaWR = cria("path", {
    d: dAreaWR, fill: `url(#${gradId})`, class: "serie-area-wr"
  });
  svg.append(pathAreaWR);

  // Linha WR Cru (opcional, toggle)
  const gWRCru = cria("g", { class: "serie-g-wrcru", style: "display: none" });
  gWRCru.append(cria("polyline", {
    points: ptsWRCru.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
    fill: "none", stroke: "#f59e0b", "stroke-width": 1.2, opacity: 0.7,
    "stroke-linejoin": "round", "stroke-dasharray": "3 3"
  }));
  ptsWRCru.forEach(p => {
    gWRCru.append(cria("circle", {
      cx: p.x, cy: p.y, r: 2.2, fill: "#f59e0b"
    }));
  });
  svg.append(gWRCru);

  // Linha Pick Rate (azul celeste suave)
  const gPickRate = cria("g", { class: "serie-g-pickrate" });
  gPickRate.append(cria("path", {
    d: caminhoSuave(ptsPRMovel),
    fill: "none", stroke: "#38bdf8", "stroke-width": 2.2,
    "stroke-linecap": "round", "stroke-linejoin": "round",
    "stroke-dasharray": "5 4"
  }));
  svg.append(gPickRate);

  // Linha Win Rate Média 7d (verde esmeralda suave com linha expressiva)
  const gWRMovel = cria("g", { class: "serie-g-wrmovel" });
  gWRMovel.append(cria("path", {
    d: dCurvaWR,
    fill: "none", stroke: "#10b981", "stroke-width": 2.6,
    "stroke-linecap": "round", "stroke-linejoin": "round"
  }));
  svg.append(gWRMovel);

  // Crosshair e pontos interativos
  const gInterativo = cria("g", { class: "serie-interativo", style: "display: none" });
  const linhaGuia = cria("line", {
    x1: 0, x2: 0, y1: Top, y2: H - B,
    stroke: "rgba(255, 255, 255, 0.3)", "stroke-width": 1, "stroke-dasharray": "3 3"
  });
  const dotWR = cria("circle", { cx: 0, cy: 0, r: 4.5, fill: "#10b981", stroke: "#fff", "stroke-width": 1.5 });
  const dotPR = cria("circle", { cx: 0, cy: 0, r: 4, fill: "#38bdf8", stroke: "#fff", "stroke-width": 1.5 });
  const dotWRCru = cria("circle", { cx: 0, cy: 0, r: 3.5, fill: "#f59e0b", stroke: "#fff", "stroke-width": 1.2, style: "display: none" });
  gInterativo.append(linhaGuia, dotWR, dotPR, dotWRCru);
  svg.append(gInterativo);

  // Tooltip HTML flutuante
  const tooltip = document.createElement("div");
  tooltip.className = "exp-chart-tooltip";
  wrap.append(svg, tooltip);

  // Interação do mouse / toque
  const atualizarInteracao = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    if (relX < L || relX > W - R) {
      gInterativo.style.display = "none";
      tooltip.classList.remove("visivel");
      return;
    }

    let menorDist = Infinity;
    let idxPerto = 0;
    dias.forEach((p, i) => {
      const dist = Math.abs(x(i) - relX);
      if (dist < menorDist) {
        menorDist = dist;
        idxPerto = i;
      }
    });

    const p = dias[idxPerto];
    const xP = x(idxPerto);
    const yWrP = yWR(p.win_rate_movel != null ? p.win_rate_movel : p.win_rate);
    const yPrP = yPR(p.pick_rate_movel != null ? p.pick_rate_movel : p.pick_rate || 0);
    const yCruP = yWR(p.win_rate);

    linhaGuia.setAttribute("x1", xP);
    linhaGuia.setAttribute("x2", xP);
    dotWR.setAttribute("cx", xP);
    dotWR.setAttribute("cy", yWrP);
    dotPR.setAttribute("cx", xP);
    dotPR.setAttribute("cy", yPrP);
    dotWRCru.setAttribute("cx", xP);
    dotWRCru.setAttribute("cy", yCruP);
    dotWRCru.style.display = estadoVisivel.wrCru ? "block" : "none";
    dotPR.style.display = estadoVisivel.pickRate ? "block" : "none";
    dotWR.style.display = estadoVisivel.wrMovel ? "block" : "none";

    gInterativo.style.display = "block";

    const [, mesT, diaT] = (p.dia || "").split("-");
    const derrotas = (p.total || 0) - (p.wins || 0);

    tooltip.innerHTML = `
      <div class="tt-data">📅 ${diaT}/${mesT}</div>
      <div class="tt-item" style="color: #10b981">
        <span class="dot" style="background: #10b981"></span>
        <span>${idioma === "en" ? "Win Rate (7d)" : "Taxa de vitória (7 dias)"}:</span>
        <b>${expPct(p.win_rate_movel != null ? p.win_rate_movel : p.win_rate)}</b>
        <span class="sub">(${idioma === "en" ? "raw" : "cru"}: ${expPct(p.win_rate)})</span>
      </div>
      <div class="tt-item" style="color: #38bdf8">
        <span class="dot" style="background: #38bdf8"></span>
        <span>${idioma === "en" ? "Pick Rate" : "Taxa de escolha"}:</span>
        <b>${expPct(p.pick_rate)}</b>
      </div>
      <div class="tt-item" style="color: #c4b5fd">
        <span class="dot" style="background: #8b5cf6"></span>
        <span>${idioma === "en" ? "Volume" : "Partidas"}:</span>
        <b>${expNum(p.total)} ${idioma === "en" ? "matches" : "jogos"}</b>
        <span class="sub">(${p.wins || 0}V · ${derrotas}D)</span>
      </div>
    `;

    const leftPct = ((xP / W) * 100);
    // Evitar que o tooltip saia das bordas
    const clampedLeft = Math.max(12, Math.min(88, leftPct));
    tooltip.style.left = `${clampedLeft}%`;
    tooltip.classList.add("visivel");
  };

  svg.addEventListener("mousemove", e => atualizarInteracao(e.clientX));
  svg.addEventListener("mouseleave", () => {
    gInterativo.style.display = "none";
    tooltip.classList.remove("visivel");
  });
  svg.addEventListener("touchstart", e => {
    if (e.touches && e.touches[0]) atualizarInteracao(e.touches[0].clientX);
  }, { passive: true });
  svg.addEventListener("touchmove", e => {
    if (e.touches && e.touches[0]) atualizarInteracao(e.touches[0].clientX);
  }, { passive: true });

  // Botões de alternância (Toggles)
  botoes.forEach(bInfo => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "exp-serie-btn" + (estadoVisivel[bInfo.id] ? " ativo" : "");
    btn.style.setProperty("--btn-cor", bInfo.cor);
    btn.innerHTML = `<span class="dot"></span>${bInfo.rot}`;

    btn.onclick = () => {
      estadoVisivel[bInfo.id] = !estadoVisivel[bInfo.id];
      btn.classList.toggle("ativo", estadoVisivel[bInfo.id]);

      if (bInfo.id === "wrMovel") {
        gWRMovel.style.display = estadoVisivel.wrMovel ? "block" : "none";
        pathAreaWR.style.display = estadoVisivel.wrMovel ? "block" : "none";
      } else if (bInfo.id === "pickRate") {
        gPickRate.style.display = estadoVisivel.pickRate ? "block" : "none";
      } else if (bInfo.id === "volume") {
        gVolume.style.display = estadoVisivel.volume ? "block" : "none";
      } else if (bInfo.id === "wrCru") {
        gWRCru.style.display = estadoVisivel.wrCru ? "block" : "none";
      }
    };
    controles.append(btn);
  });

  // Legenda inferior com período
  const leg = document.createElement("div");
  leg.className = "exp-legenda";
  const p1 = dias[0].dia;
  const p2 = dias[dias.length - 1].dia;
  leg.innerHTML = `
    <span><i style="background:#10b981"></i>${idioma === "en" ? "win rate (7-day avg)" : "taxa de vitória (média de 7 dias)"}</span>
    <span><i style="background:#38bdf8"></i>${idioma === "en" ? "pick rate" : "taxa de escolha"}</span>
    <span><i style="background:rgba(139,92,246,.5)"></i>${idioma === "en" ? "matches / day" : "partidas no dia"}</span>
    <span class="periodo">${p1} ${idioma === "en" ? "to" : "a"} ${p2}</span>
  `;

  // Hierarquia visual: KPIs já adicionados acima -> Controles -> Canvas Gráfico -> Legenda
  card.append(controles);
  card.append(wrap);
  card.append(leg);

  return card;
}

/* ---------------- montagem da tela ---------------- */
function expDesenhar() {
  const alvo = $("exp-conteudo");
  alvo.textContent = "";
  if (!expDados) return;
  const d = expDados;

  const info = expCat[d.codigo] || {};
  const topo = document.createElement("div");
  topo.className = "exp-topo";
  if (ELEMENTO_COR[info.elemento]) topo.style.setProperty("--cor-el", ELEMENTO_COR[info.elemento]);

  const meta = (herois || []).find(h => h.nome === expNome(d.codigo));
  if (meta && meta.arte) {
    const arte = imagem(meta.arte, "", null, "arte");
    arte.onerror = () => arte.remove();
    topo.append(arte);
  }
  const rosto = imagem(expIcone(d.codigo), expNomeTela(d.codigo), 84, "rosto");
  rosto.onerror = () => rosto.remove();

  const quem = document.createElement("div");
  quem.className = "quem";
  if (ELEMENTO_ICONE[info.elemento]) {
    const selo = document.createElement("span");
    selo.className = "selo-el";
    const el = imagem(ELEMENTO_ICONE[info.elemento], "", 17);
    el.onerror = () => el.remove();
    selo.append(el, document.createTextNode(idioma === "en" ? (ELEMENTO_EN[info.elemento] || "") : (ELEMENTO_ROTULO[info.elemento] || "")));
    quem.append(selo);
  }
  const h2 = document.createElement("h2");
  h2.textContent = expNomeTela(d.codigo);
  const sub = document.createElement("span");
  sub.className = "sub";
  sub.textContent = idioma === "en"
    ? `${expNum(d.partidas)} drafts · ${expNum(d.jogadores)} players · ` +
      (expIndice && expIndice.dias ? expIndice.dias + " days recorded" : "")
    : `${expNum(d.partidas)} drafts · ${expNum(d.jogadores)} jogadores · ` +
      (expIndice && expIndice.dias ? expIndice.dias + " dias de registro" : "");
  quem.append(h2, sub);
  topo.append(rosto, quem);
  alvo.append(topo);

  const numeros = document.createElement("div");
  numeros.className = "exp-numeros";
  const cartoes = idioma === "en" ? [
    ["Drafts", expNum(d.partidas), expPct(d.pick_rate) + " of teams pick them"],
    ["Win rate", expPct(d.win_rate), expNum(d.wins) + "W / " + expNum(d.losses) + "L"],
    ["1st pick", expPct(d.fp.win_rate), expNum(d.fp.total) + " matches"],
    ["2nd pick", expPct(d.sp.win_rate), expNum(d.sp.total) + " matches"],
    ["Players", expNum(d.jogadores), "used this hero"],
  ] : [
    ["Drafts", expNum(d.partidas), expPct(d.pick_rate) + " dos times o escolhem"],
    ["Taxa de vitória", expPct(d.win_rate), expNum(d.wins) + "V / " + expNum(d.losses) + "D"],
    ["1º pick", expPct(d.fp.win_rate), expNum(d.fp.total) + " jogos"],
    ["2º pick", expPct(d.sp.win_rate), expNum(d.sp.total) + " jogos"],
    ["Jogadores", expNum(d.jogadores), "usaram este herói"],
  ];
  for (const [rot, val, pe] of cartoes) {
    const box = document.createElement("div");
    box.className = "exp-num";
    box.innerHTML = "<div class='rot'></div><div class='val'></div><div class='pe'></div>";
    box.querySelector(".rot").textContent = rot;
    box.querySelector(".val").textContent = val;
    box.querySelector(".pe").textContent = pe;
    if (rot === "Taxa de vitória" || rot === "Win rate") box.querySelector(".val").className = "val " + expClasseWr(d.win_rate);
    numeros.append(box);
  }
  alvo.append(numeros);

  const grade = document.createElement("div");
  grade.className = "exp-grade";
  // Uma seção só é montada quando a aba dela abre (ArenaUI.detail). Montar as
  // seis de uma vez deixava 93% do DOM escondido, e cada "Mostrar mais" ou
  // troca de lado refazia tudo. `tem` diz, sem montar, se a seção tem dado:
  // painel sem dado devolve null e a aba dele nem aparece.
  const montar = paineis => () => paineis.flatMap(monta => {
    try { return monta(d) || []; }
    catch (e) { console.warn("painel falhou:", monta.name, e); return []; }
  });
  const secoes = [
    { id: "overview", montar: montar([expPainelPosicao, expPainelSerie]) },
    { id: "allies", montar: montar([expPainelColegas, expPainelComposicoes, expPainelColunas]) },
    { id: "counters", montar: montar([expPainelContra, expPainelPrebans, expPainelPrebanDuplas,
                                      expPainelBans, expPainelDraftInimigo]) },
    { id: "builds", montar: montar([expPainelArtefatos, expPainelSets]) },
    { id: "players", montar: montar([expPainelPilotos]), tem: !!(d.pilotos && d.pilotos.length) },
    { id: "matches", montar: montar([expPainelHistorico]), tem: !!(d.recentes && d.recentes.length) },
  ].filter(s => s.tem !== false);
  alvo.append(grade);
  if (window.ArenaUI) window.ArenaUI.detail(d.codigo, grade, secoes);
  else for (const s of secoes) grade.append(...s.montar());
}

/* A grade usa o mesmo cartão do catálogo de Personagens (.grade-herois .item):
   mesma arte encostada na direita, mesmo retrato, mesmo ícone de elemento. O
   que muda é o rodapé, que troca as estrelas de raridade pelos números do
   acervo — é o dado que faz alguém escolher um herói para explorar. */
function expDesenharLista(termo) {
  const caixa = $("exp-lista");
  const aviso = $("exp-vazio");
  largarImagensDeGrade(caixa);
  caixa.textContent = "";
  aviso.textContent = "";
  if (!expIndice) return;

  const busca = (termo || "").trim();
  const itens = expIndice.herois.filter(
    h => {
    const cat = expIndice && expIndice.catalogo && expIndice.catalogo[h.codigo];
    const apelidos = (cat && cat.apelidos) || "";
    return !busca || correspondeBusca(busca, expNome(h.codigo), expNomePt(h.codigo), apelidos);
  });

  // alfabética é o padrão: procurar um herói específico é o que se faz aqui,
  // e para isso a ordem por volume só atrapalha. `localeCompare` para os
  // acentos não jogarem nomes para o fim da lista, e pelo nome mostrado —
  // em pt, "Árbitro Vildred" pela letra A, não pelo "Arbiter" que não aparece.
  const ordens = {
    nome: (a, b) => expNomeTela(a.codigo).localeCompare(expNomeTela(b.codigo), "pt-BR"),
    drafts: (a, b) => b.partidas - a.partidas,
    wr: (a, b) => b.win_rate - a.win_rate,
    pick: (a, b) => b.pick_rate - a.pick_rate,
  };
  itens.sort(ordens[expEstado.ordemLista] || ordens.nome);
  window.ArenaUI?.index(expIndice, itens, expCat, herois || [], expAbrir, busca);

  if (!itens.length) {
    aviso.textContent = busca
      ? T("Nenhum herói com esse nome tem amostra suficiente neste recorte.")
      : T("O acervo ainda não tem partidas neste recorte.");
    return;
  }

  const frag = document.createDocumentFragment();
  for (const h of itens) {
    const info = expCat[h.codigo] || {};
    const meta = (heroisPorNome && heroisPorNome.get(info.nome))
      || (herois || []).find(x => x.nome === info.nome) || {};

    const div = document.createElement("div");
    div.className = "item";
    div.setAttribute("role", "button");
    div.setAttribute("tabindex", "0");
    if (ELEMENTO_COR[info.elemento]) div.style.setProperty("--cor-el", ELEMENTO_COR[info.elemento]);

    if (meta.arte) {
      const arte = imagemDeGrade(meta.arte, "", null, "arte");
      arte.onerror = () => arte.remove();
      div.append(arte);
    }

    const face = document.createElement("span");
    face.className = "face";
    if (info.icone) {
      const rosto = imagemDeGrade(info.icone, "", 60, "rosto");
      rosto.onerror = () => rosto.remove();
      face.append(rosto);
    }
    if (ELEMENTO_ICONE[info.elemento]) {
      const el = imagemDeGrade(ELEMENTO_ICONE[info.elemento], ELEMENTO_ROTULO[info.elemento], 19, "el");
      el.title = ELEMENTO_ROTULO[info.elemento];
      face.append(el);
    }

    const txt = document.createElement("span");
    txt.className = "txt";
    const nome = document.createElement("span");
    nome.className = "nome";
    nome.textContent = expNomeTela(h.codigo);
    const stats = document.createElement("span");
    stats.className = "exp-stats";
    stats.innerHTML = "<b></b><span class='dr'></span>" +
      "<span class='sep'>&middot;</span><span class='pr'></span>";
    const b = stats.querySelector("b");
    b.textContent = expPct(h.win_rate);
    b.className = expClasseWr(h.win_rate);
    stats.querySelector(".dr").textContent = expNum(h.partidas) + " drafts";
    stats.querySelector(".pr").textContent = expPct(h.pick_rate) + " pick";
    txt.append(nome, stats);

    div.append(face, txt);
    div.onclick = () => expAbrir(h.codigo);
    div.onkeydown = e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); expAbrir(h.codigo); }
    };
    frag.append(div);
  }
  caixa.append(frag);
}

/* Sair do detalhe é voltar para a grade — o mesmo par de telas que a aba de
   Personagens usa, para as duas se comportarem igual. */

// `substituir === true`: quem chama está normalizando um link inválido (já
// dentro do histórico). Vale `=== true` porque o clique de "voltar" passa o
// evento como primeiro argumento.
function expMostrarGrade(substituir) {
  window.ArenaUI?.detailState(false);
  expPedidoHeroi++;
  expHeroi = null;
  expDados = null;
  $("exp-grade").classList.remove("oculto");
  sincronizarImagensDeGrade();
  $("exp-detalhe").classList.add("oculto");
  $("exp-conteudo").textContent = "";
  gravarEndereco(substituir === true);
  voltarPosicaoDaLista("explorador");
}

/* Textos montados a partir do índice: as temporadas do seletor e a linha da
   fonte. Separado da carga porque a troca de idioma refaz só estes rótulos,
   sem pedir o índice de novo. */
function expDesenharRotulos() {
  const d = expIndice;
  if (!d) return;
  const sel = $("exp-temporada");
  if (sel.options.length !== (d.temporadas || []).length) {
    sel.textContent = "";
    for (const t of d.temporadas || []) {
      const op = document.createElement("option");
      op.value = t;
      sel.append(op);
    }
  }
  for (const op of sel.options) {
    const t = op.value;
    // `pvp_rta_ss21f` é a pré-temporada que o jogo abre quando a 21 acaba:
    // o "f" solto na tela parecia temporada nova e contagem zerada.
    const pre = /^pvp_rta_ss(\d+)f$/.exec(t);
    op.textContent = pre ? (idioma === "en" ? "Pre-season " : "Pré-temporada ") + pre[1]
                         : t.replace("pvp_rta_ss", idioma === "en" ? "Season " : "Temporada ");
  }
  const formatoData = iso => {
    if (!iso) return "";
    const [m, d] = iso.slice(5, 10).split("-");
    return idioma === "en" ? `${m}/${d}` : `${d}/${m}`;
  };
  $("exp-fonte").textContent = idioma === "en"
    ? `${expNum(d.partidas)} matches` +
      (d.desde ? ` from ${formatoData(d.desde)} to ${formatoData(d.ate)}` : "") +
      " · official game record"
    : `${expNum(d.partidas)} partidas` +
      (d.desde ? " de " + d.desde.slice(5).split("-").reverse().join("/") +
                 " a " + (d.ate || "").slice(5).split("-").reverse().join("/") : "") +
      " · registro oficial do jogo";
}

async function expCarregarIndice() {
  const params = new URLSearchParams({ liga: expLiga, periodo: expPeriodo });
  if (expTemporada) params.set("temporada", expTemporada);
  const meu = ++expPedidoIndice;
  let d;
  const fimDaCarga = window.ArenaUI?.loading();
  try { d = await buscarJSON("/api/explorador?" + params); }
  catch {
    if (meu !== expPedidoIndice) return;
    expIndice = null;
    window.ArenaUI?.index(null);
    $("exp-lista").textContent = "";
    avisoComRetry($("exp-vazio"), T("acervo indisponível"), () => expCarregarIndice());
    $("exp-fonte").textContent = "";
    return;
  } finally { fimDaCarga?.(); }
  if (meu !== expPedidoIndice) return;
  expIndice = d;
  expCat = Object.assign({}, expCat, d.catalogo || {});

  expDesenharRotulos();
  $("exp-temporada").value = d.temporada;
  expTemporada = d.temporada;
  expDesenharLista($("exp-busca").value);
}

async function expAbrir(codigo, semGravar) {
  // saindo da grade à vista: guarda onde a pessoa estava nela
  if (!expHeroi && !$("exp-grade").classList.contains("oculto")) guardarPosicaoDaLista("explorador");
  const params = new URLSearchParams({ liga: expLiga, periodo: expPeriodo });
  if (expTemporada) params.set("temporada", expTemporada);
  const meu = ++expPedidoHeroi;
  // sem o idioma: a rota devolve o mesmo JSON nos dois, e com ele na chave a
  // troca de idioma pedia tudo de novo
  const chaveExp = `${codigo}_${expLiga}_${expPeriodo}_${expTemporada}`;
  let d;
  const cache = cacheExploradorHeroi.get(chaveExp);
  if (cache && Date.now() - cache.timestamp < CACHE_TTL_MS) {
    d = cache.dados;
  } else {
    const fimDaCarga = window.ArenaUI?.loading();
    try {
      d = await buscarJSON("/api/explorador/" + encodeURIComponent(codigo) + "?" + params);
    } catch {
      if (meu !== expPedidoHeroi) return;
      expDados = null;
      expMostrarGrade(semGravar === true);
      avisoComRetry($("exp-vazio"), T("herói indisponível neste recorte"), () => expAbrir(codigo));
      return;
    } finally { fimDaCarga?.(); }
    if (meu !== expPedidoHeroi) return;
    cacheExploradorHeroi.set(chaveExp, { dados: d, timestamp: Date.now() });
  }
  if (meu !== expPedidoHeroi || guia !== "explorador") return;
  // o mesmo herói no mesmo recorte (troca de idioma): só o texto muda, então
  // as listas abertas e a rolagem ficam onde estavam
  const mesmaTela = expHeroi === codigo && !!expDados && expChaveNaTela === chaveExp;
  expHeroi = codigo;
  expDados = d;
  expChaveNaTela = chaveExp;
  expCat = Object.assign({}, expCat, d.catalogo || {});
  if (!mesmaTela) expEstado.expandido = {};
  $("exp-grade").classList.add("oculto");
  sincronizarImagensDeGrade();
  $("exp-detalhe").classList.remove("oculto");
  expDesenhar();
  if (!semGravar) gravarEndereco();
  if (!mesmaTela) expAoTopo();
}

function expBuscar(valor) {
  // digitar volta para a grade: buscar com o detalhe aberto não teria efeito
  if (expHeroi) expMostrarGrade();
  $("exp-limpar").hidden = !valor;
  expDesenharLista(valor);
}
$("exp-busca").addEventListener("input", debounce(e => expBuscar(e.target.value), 120));
$("exp-limpar").addEventListener("click", () => {
  $("exp-busca").value = "";
  expBuscar("");
  $("exp-busca").focus();
});
$("exp-ordem").addEventListener("change", e => {
  expEstado.ordemLista = e.target.value;
  expDesenharLista($("exp-busca").value);
});
$("exp-voltar").addEventListener("click", expMostrarGrade);
const EXP_CAMPOS = { "exp-liga": v => expLiga = v, "exp-temporada": v => expTemporada = v,
                     "exp-periodo": v => expPeriodo = v };
for (const [campo, aplicar] of Object.entries(EXP_CAMPOS)) {
  $(campo).addEventListener("change", async e => {
    aplicar(e.target.value);
    expPedidoHeroi++;
    const aberto = expHeroi;
    const carga = expCarregarIndice();
    const pedido = expPedidoIndice;
    await carga;
    if (pedido !== expPedidoIndice || guia !== "explorador") return;
    // trocar de recorte mantém o herói aberto, se ele tiver amostra lá — e se
    // ele ainda estiver aberto: quem voltou para a grade (ou abriu outro)
    // durante a carga não pode ser puxado de volta
    if (aberto && expHeroi === aberto) await expAbrir(aberto, true);
  });
}
