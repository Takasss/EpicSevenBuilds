"use strict";
/* aba Artefatos: parte do public.js carregada só quando a aba abre
   (`garantirParte` no public.js). Divide o mesmo escopo global dele: nome
   declarado aqui não pode repetir um de lá nem de outra parte. */

/* ================= guia Artefatos =================
   Mesma estrutura da aba Explorador: uma grade que abre a página do item, com
   a URL guardando qual está aberto (#artefato/efw31) para o link poder ser
   compartilhado. A carta é a arte inteira com a moldura do jogo por cima, que
   é como o artefato aparece no inventário. */
let artPedidoLista = 0;
let artPedidoItem = 0;
// índice e idioma com que a grade foi desenhada por último
let artDesenhadoIndice = null;
let artDesenhadoIdioma = "";


/* `nomeEn` escolhe o artigo — a lista acima é por nome em inglês —, e
   `nomeTela` é o que aparece escrito. */
function bannerDoHeroiTexto(nomeEn, nomeTela = nomeEn) {
  if (idioma === "en") {
    const s = nomeTela.endsWith("s") ? "'" : "'s";
    return { prefixo: "Available in ", destaque: `${nomeTela}${s} Banner` };
  }
  const prep = HEROIS_MASCULINOS.has(nomeEn) ? "do" : "da";
  return { prefixo: `É possível adquirir no Banner ${prep} `, destaque: nomeTela };
}

const artBusca = a => chaveDeBusca(a.nome, a.nome_pt, a.heroi);

function artCartao(a, moldura, clicavel = true) {
  const c = document.createElement("div");
  c.className = "carta";
  if (clicavel) {
    c.tabIndex = 0;
    c.setAttribute("role", "button");
    c.onclick = () => artAbrir(a.codigo);
    c.onkeydown = e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); artAbrir(a.codigo); }
    };
  }

  // Três fontes, em ordem: a carta inteira, o ícone quadrado da Smilegate e o
  // espelho do analyzer. A Smilegate responde 403 no ícone de artefato
  // recém-lançado, e sem o espelho a carta ficava em branco.
  // na grade, tela de densidade comum leva a carta de 190 px (a de 378 px é
  // para densidade dupla e para a ficha aberta, que a mostra maior)
  const carta = (clicavel && a.arte_1x && devicePixelRatio <= 1.25) ? a.arte_1x : a.arte;
  const fontes = [carta, a.icone, a.icone_alt].filter(Boolean);
  // na grade (centenas de cartas) a imagem só desce perto da tela; na ficha
  // aberta, na hora
  const criar = clicavel ? imagemDeGrade : imagem;
  if (fontes.length) {
    const arte = criar(fontes[0], artNome(a), null, "arte");
    if (!a.arte) arte.style.objectFit = "contain";
    let n = 0;
    arte.onerror = () => {
      if (++n >= fontes.length) { arte.remove(); c.classList.add("sem-arte"); return; }
      arte.style.objectFit = "contain";
      arte.src = fontes[n];
    };
    c.appendChild(arte);
  } else {
    c.classList.add("sem-arte");
  }

  if (moldura) {
    const m = criar(moldura, "", null, "moldura");
    m.onerror = () => m.remove();
    c.appendChild(m);
  }

  if (ehNovoArt(a) || ehArtAnunciado(a)) {
    const selo = document.createElement("span");
    const anunciado = ehArtAnunciado(a);
    selo.className = "selo-novo" + (anunciado ? " anunciado" : "");
    selo.textContent = anunciado ? T("Anunciado") : T("Novo");
    if (anunciado) {
      selo.title = idioma === "en"
        ? "Announced — not released in the game yet"
        : "Anunciado — ainda não lançado no jogo";
    }
    c.appendChild(selo);
  }

  if (a.com_texto === false) {
    const s = document.createElement("span");
    s.className = "semtexto";
    s.textContent = T("sem texto");
    s.title = T("Este artefato ainda não entrou no compêndio — só nome e status.");
    c.appendChild(s);
  }

  const nm = document.createElement("div");
  nm.className = "nome";
  const tit = document.createElement("span");
  tit.className = "tit";
  tit.textContent = artNome(a);
  nm.appendChild(tit);

  const sub = document.createElement("span");
  sub.className = "sub-art";
  const clsTexto = semClasse(a.classe) ? "" : (idioma === "en" ? (CLASSE_EN[a.classe] || a.classe) : (CLASSE_PT[a.classe] || a.classe));
  sub.textContent = [a.raridade ? `${a.raridade}★` : "", clsTexto].filter(Boolean).join(" · ");
  if (sub.textContent) nm.appendChild(sub);

  c.appendChild(nm);
  return c;
}

function artDesenharLista() {
  const box = $("art-lista");
  const vazio = $("art-vazio");
  largarImagensDeGrade(box);
  box.textContent = "";
  if (!artIndice) { artDesenhadoIndice = null; vazio.textContent = T("carregando…"); return; }
  artDesenhadoIndice = artIndice;
  artDesenhadoIdioma = idioma;

  const busca = ($("art-busca").value || "").trim();
  const rar = $("art-raridade").value;
  const cls = $("art-classe").value;
  const ordem = $("art-ordem").value;
  $("art-limpar").hidden = !busca;

  let itens = artIndice.itens.filter(a => {
    if (rar && String(a.raridade) !== rar) return false;
    if (cls === "_geral" && !semClasse(a.classe)) return false;
    if (cls && cls !== "_geral" && a.classe !== cls) return false;
    if (busca) {
      // acha pelos dois nomes, não importa o idioma que estiver na tela — os do
      // herói dono também, já que em pt é o nome traduzido que ela vê no site
      const dono = a.heroi && heroisPorNome.get(a.heroi);
      if (!correspondeBusca(busca, a.nome, a.nome_pt, a.heroi, dono && dono.nome_pt)) return false;
    }
    return true;
  });

  itens.sort((a, b) => {
    // Mesma regra dos heróis: anunciados em bloco, depois os novos.
    const novA = ehArtAnunciado(a) ? 2 : ehNovoArt(a) ? 1 : 0;
    const novB = ehArtAnunciado(b) ? 2 : ehNovoArt(b) ? 1 : 0;
    if (novA !== novB) return novB - novA;
    if (ordem === "raridade") {
      return (b.raridade - a.raridade) || artNome(a).localeCompare(artNome(b), "pt-BR");
    }
    return artNome(a).localeCompare(artNome(b), "pt-BR");
  });

  // a contagem vem antes da saída do "nenhum": senão ficava "267 de 267"
  // ao lado do aviso de que nada bateu com o filtro
  $("art-fonte").textContent = idioma === "en"
    ? `${itens.length} of ${artIndice.itens.length} artifacts`
    : `${itens.length} de ${artIndice.itens.length} artefatos`;

  if (!itens.length) {
    vazio.textContent = T("Nenhum artefato com esses filtros.");
    return;
  }
  vazio.textContent = "";
  const frag = document.createDocumentFragment();
  for (const a of itens) frag.appendChild(artCartao(a, artIndice.moldura));
  box.appendChild(frag);
}

async function artCarregarIndice() {
  if (artIndiceCache[idioma]) {
    artIndice = artIndiceCache[idioma];
    // Voltar à aba, ou o "voltar" do navegador (que passa aqui duas vezes),
    // com a grade já desenhada neste índice e idioma: os cartões que estão lá
    // são os mesmos. Busca e filtros redesenham por conta própria.
    if (artDesenhadoIndice !== artIndice || artDesenhadoIdioma !== idioma) artDesenharLista();
    return;
  }
  const meu = ++artPedidoLista;
  try {
    const d = await buscarJSON("/api/codex/artefatos" + paramIdioma(false));
    if (!Array.isArray(d.itens)) throw new Error("catálogo inválido");
    if (meu !== artPedidoLista) return;
    artIndiceCache[idioma] = d;
    artIndice = d;
  } catch {
    if (meu !== artPedidoLista) return;
    avisoComRetry($("art-vazio"), T("Não deu para carregar o catálogo de artefatos."), () => artCarregarIndice());
    return;
  }
  artDesenharLista();
}

function artMostrarGrade(substituir) {
  artPedidoItem++;
  artAtual = "";
  $("art-conteudo").textContent = "";
  $("art-grade").classList.remove("oculto");
  sincronizarImagensDeGrade();
  $("lateral-artefatos").classList.remove("oculto");
  $("art-detalhe").classList.add("oculto");
  // o idioma pode ter mudado com o artefato aberto: a grade não foi
  // redesenhada lá. Sem mudança, `artCarregarIndice` não refaz nada.
  artCarregarIndice();
  gravarEndereco(substituir === true);
  voltarPosicaoDaLista("artefatos");
}

async function artAbrir(codigo, semGravar) {
  const meu = ++artPedidoItem;
  // saindo da grade à vista: guarda onde a pessoa estava nela
  if (!artAtual && !$("art-grade").classList.contains("oculto")) guardarPosicaoDaLista("artefatos");
  artAtual = codigo;
  $("art-grade").classList.add("oculto");
  sincronizarImagensDeGrade();
  $("lateral-artefatos").classList.add("oculto");
  $("art-detalhe").classList.remove("oculto");
  $("art-conteudo").textContent = "";
  expAoTopo();
  if (!semGravar) gravarEndereco();

  const chaveArt = `${codigo}_${idioma}`;
  let d;
  if (cacheArtefatoItem.has(chaveArt)) {
    d = cacheArtefatoItem.get(chaveArt);
  } else {
    try {
      const r = await fetch(`/api/codex/artefato/${encodeURIComponent(codigo)}${paramIdioma(false)}`);
      d = await r.json();
      if (meu !== artPedidoItem) return;
      if (!r.ok) throw new Error(d.erro || "falhou");
      cacheArtefatoItem.set(chaveArt, d);
    } catch {
      if (meu !== artPedidoItem) return;
      const p = document.createElement("p");
      p.className = "aviso";
      p.textContent = T("Não deu para carregar este artefato.");
      $("art-conteudo").appendChild(p);
      return;
    }
  }
  artDesenharDetalhe(d);
}

function artDesenharDetalhe(d) {
  const box = $("art-conteudo");
  box.textContent = "";

  const sec = document.createElement("section");
  const cab = document.createElement("header");
  const h3 = document.createElement("h3");
  h3.textContent = artNome(d);
  const sub = document.createElement("span");
  sub.className = "sub";
  const classeTexto = semClasse(d.classe)
    ? (idioma === "en" ? "any hero" : "qualquer herói")
    : (idioma === "en" ? `exclusive to ${CLASSE_EN[d.classe] || d.classe}` : `exclusivo de ${CLASSE_PT[d.classe] || d.classe}`);
  sub.textContent = [d.raridade ? `${d.raridade}★` : "", classeTexto].filter(Boolean).join(" · ");
  cab.append(h3, sub);

  const corpo = document.createElement("div");
  corpo.className = "corpo";
  const topo = document.createElement("div");
  topo.className = "art-topo";
  topo.appendChild(artCartao(d, d.moldura, false));

  const ficha = document.createElement("div");
  ficha.className = "art-ficha";

  // o nome em português virou o título da página quando a aba está em PT, então
  // não há mais o que dizer num selo à parte

  // Duas caixas iguais, uma por rank: cada uma leva o status daquele rank e o
  // efeito com os números daquele rank. O status base e o do +30 (treze vezes
  // o base) ficam junto do texto a que pertencem em vez de numa linha solta em
  // cima, que obrigava a cruzar "9 → 117" com o parágrafo certo.
  const base = d.status.base || {}, n30 = d.status.nivel30 || {};
  const rotStat = { att: T("Ataque"), max_hp: T("Vida"), def: T("Defesa") };

  const caixaDoRank = (rotulo, valores, pegar) => {
    const ef = document.createElement("div");
    ef.className = "art-efeito";
    const rot = document.createElement("div");
    rot.className = "rot";
    rot.textContent = rotulo;
    ef.appendChild(rot);

    const linha = document.createElement("div");
    linha.className = "art-stats";
    for (const k of ["att", "max_hp", "def"]) {
      if (!base[k]) continue;
      const un = document.createElement("span");
      const n = document.createElement("b");
      n.textContent = numero(valores[k] || 0);
      un.append(rotStat[k] + " ", n);
      linha.appendChild(un);
    }
    if (linha.children.length) ef.appendChild(linha);

    if (d.efeito) {
      const txt = document.createElement("div");
      const nums = (d.valores || []).map(v => Array.isArray(v) ? pegar(v) : v);
      txt.append(textoDoJogo(d.efeito, nums));
      ef.appendChild(txt);
    }
    ficha.appendChild(ef);
  };

  if (d.efeito || base.att || base.max_hp || base.def) {
    caixaDoRank(T("Efeito no rank base"), base, v => v[0]);
    caixaDoRank(T("Efeito no rank máximo"), n30, v => v[v.length - 1]);
  } else {
    const p = document.createElement("p");
    p.className = "aviso curto";
    p.textContent = T("O efeito deste artefato ainda não está no compêndio — é lançamento recente.");
    ficha.appendChild(p);
  }

  const marcas = [...(d.selos.efeitos || []), ...(d.selos.buff || []), ...(d.selos.debuff || [])];
  if (marcas.length) {
    const ic = document.createElement("div");
    ic.className = "cx-icones";
    for (const s of marcas) {
      if (s.icone) {
        const im = imagem(s.icone, s.nome, 25);
        im.title = s.texto ? `${s.nome} — ${s.texto}` : s.nome;
        im.onerror = () => im.remove();
        ic.appendChild(im);
      } else {
        const t = document.createElement("span");
        t.className = "txt";
        t.textContent = s.nome;
        t.title = s.texto || "";
        ic.appendChild(t);
      }
    }
    ficha.appendChild(ic);
  }

  if (d.heroi && d.heroi.nome) {
    // `d.heroi.nome` é o inglês e é o que abre a ficha; na tela vai o do idioma
    const nomeTela = nomeHeroiPorCodigo(d.heroi.codigo, nomeHeroi(d.heroi.nome));
    const h = document.createElement("div");
    h.className = "art-heroi";
    h.style.cursor = "pointer";
    h.title = idioma === "en" ? `View ${nomeTela}` : `Ver ficha de ${nomeTela}`;
    h.onclick = () => {
      trocarGuia("personagens");
      abrirHeroi(d.heroi.nome);
    };
    if (d.heroi.icone) {
      const im = imagem(d.heroi.icone, nomeTela, 32);
      im.onerror = () => im.remove();
      h.appendChild(im);
    }
    const infoBanner = bannerDoHeroiTexto(d.heroi.nome, nomeTela);
    const t = document.createElement("span");
    t.append(infoBanner.prefixo);
    const b = document.createElement("b");
    b.textContent = infoBanner.destaque;
    t.appendChild(b);
    h.appendChild(t);
    ficha.appendChild(h);
  }

  if (d.historia) {
    const hi = document.createElement("div");
    hi.className = "art-historia";
    hi.textContent = d.historia;
    ficha.appendChild(hi);
  }

  topo.appendChild(ficha);
  corpo.appendChild(topo);
  sec.append(cab, corpo);
  box.appendChild(sec);
}

$("art-voltar").onclick = artMostrarGrade;
for (const id of ["art-raridade", "art-classe", "art-ordem"]) {
  $(id).onchange = artDesenharLista;
}
// mesma espera da busca do catálogo: sem ela a grade inteira era refeita a cada tecla
$("art-busca").oninput = debounce(artDesenharLista, 120);
