"use strict";
/* aba Notas de Atualizações: parte do public.js carregada só quando a aba abre
   (`garantirParte` no public.js). Divide o mesmo escopo global dele: nome
   declarado aqui não pode repetir um de lá nem de outra parte. */

/* ---------------- eventos das guias (Personagens / Jogador) ---------------- */
/* ---------------- guia Notas de Atualizações ---------------- */
// O conteúdo vem do fórum oficial da Stove já higienizado no servidor
// (e7_patch_notes.limpar_html): sem script, sem handler inline, sem largura fixa e
// com as cores do post remapeadas para o fundo escuro do painel.
let notasPagina = 1;
let notasTemMais = false;
let notasCarregando = false;
let notaPedido = 0;         // desempata cliques rápidos em notas diferentes
let notasRolagem = 0;       // onde a lista estava quando a nota abriu
const notasCache = new Map();
let notasAvisoDados = null; // total e idade da última lista, para reescrever o aviso na troca de idioma

const NOTA_ROTULO_CLASSE = {
  Update: "update", Maintenance: "maintenance",
  "Balance Adjustment": "balanceamento", "Developer Note": "dev",
};


function dataBR(iso) {
  return (iso || "").slice(0, 10).split("-").reverse().join("/");
}

function notasErro(msg, tentarDeNovo) {
  $("notas-carregando").classList.add("oculto");
  const caixa = $("notas-erro");
  caixa.textContent = msg;
  if (tentarDeNovo) {
    const botao = document.createElement("button");
    botao.textContent = T("Tentar de novo");
    botao.className = "nota-retry";
    botao.onclick = tentarDeNovo;
    caixa.append(" ", botao);
  }
  caixa.classList.remove("oculto");
}

function notasFiltradas() {
  const tipo = $("notas-filtro").value;
  const termo = ($("notas-busca").value || "").trim().toLowerCase();
  return notas.filter(n => {
    if (tipo && n.rotulo !== tipo) return false;
    if (!termo) return true;
    // o título original entra na busca porque muita gente procura pelo termo
    // em inglês que viu no fórum ou no Discord
    return (n.titulo + " " + n.resumo + " " + (n.titulo_original || ""))
      .toLowerCase().includes(termo);
  });
}

function cardDeNota(n) {
  const card = document.createElement("article");
  card.className = "nota-card";
  card.setAttribute("role", "button");
  card.setAttribute("tabindex", "0");

  if (n.miniatura) {
    let mini = n.miniatura;
    if (mini.startsWith("http")) {
      if (mini.includes("image.onstove.com/") && mini.includes("//d2x8kymwjom7h7.cloudfront.net")) {
        mini = "https://d2x8kymwjom7h7.cloudfront.net" + mini.split("//d2x8kymwjom7h7.cloudfront.net").pop();
      }
      mini = `/api/notas/imagem?url=${encodeURIComponent(mini)}`;
    }
    // a capa pede a versão leve (WebP de 640 px); listas guardadas antes da
    // mudança ainda trazem a URL sem o parâmetro
    if (mini.startsWith("/api/notas/imagem?") && !/[?&]mini=1\b/.test(mini)) mini += "&mini=1";
    const capa = imagem(mini, "", null, "capa");
    capa.removeAttribute("width"); capa.removeAttribute("height");
    capa.onerror = () => capa.remove();
    card.appendChild(capa);
  }

  const corpo = document.createElement("div"); corpo.className = "corpo-card";
  const tit = (idioma === "en" && n.titulo_original) ? n.titulo_original : n.titulo;
  const res = (idioma === "en" && n.resumo_original) ? n.resumo_original : n.resumo;
  const titulo = document.createElement("div"); titulo.className = "titulo"; titulo.textContent = tit;
  if (idioma !== "en" && n.titulo_original && n.titulo_original !== n.titulo) titulo.title = n.titulo_original;
  const resumo = document.createElement("div"); resumo.className = "resumo"; resumo.textContent = res;

  const rodape = document.createElement("div"); rodape.className = "rodape";
  const rotulo = document.createElement("span");
  rotulo.className = "nota-rotulo " + (NOTA_ROTULO_CLASSE[n.rotulo] || "");
  rotulo.textContent = idioma === "en" ? n.rotulo : (n.rotulo_pt || n.rotulo);
  const data = document.createElement("span"); data.textContent = idioma === "en" ? (n.data || "").slice(0, 10) : dataBR(n.data);
  rodape.append(rotulo, data);

  corpo.append(titulo, resumo, rodape);
  card.appendChild(corpo);

  const abrir = () => abrirNota(n.id);
  card.onclick = abrir;
  card.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); abrir(); } };
  return card;
}

// O aviso acima da lista é texto montado: guarda os números da última resposta
// e reescreve aqui, senão ele ficava no idioma de quando a lista chegou.
// Idade da lista em palavras: minutos até 1 h, horas até 2 dias, depois dias.
// Só em minutos, uma lista de 4 dias aparecia como "5912 min atrás".
function notasIdadeTexto(segundos) {
  const min = Math.round((segundos || 0) / 60);
  const en = idioma === "en";
  if (min < 1) return en ? "just now" : "agora";
  if (min < 60) return en ? `${min} min ago` : `${min} min atrás`;
  const horas = Math.round(min / 60);
  if (horas < 48) return en ? `${horas} h ago` : `${horas} h atrás`;
  const dias = Math.round(horas / 24);
  return en ? `${dias} days ago` : `${dias} dias atrás`;
}

function notasDesenharAviso() {
  const d = notasAvisoDados;
  if (!d) return;
  const idade = notasIdadeTexto(d.cache_idade);
  $("notas-aviso").textContent = d.cache_idade < 0
    ? (idioma === "en" ? "Forum unavailable — showing last saved list." : "Fórum fora do ar — mostrando a última lista salva.")
    : (idioma === "en"
        ? `${numero(d.total)} forum posts. List updated ${idade}.`
        : `${numero(d.total)} publicações no fórum. Lista de ${idade}.`);
}

function desenharNotas() {
  notasDesenharAviso();
  const box = $("notas-lista");
  const itens = notasFiltradas();
  box.textContent = "";

  // lista por padrão: cabe mais título por tela do que a grade de cards
  box.classList.add("lista");

  if (!itens.length) {
    vazio(box, notas.length ? "Nenhuma nota com esse filtro." : "Nada por aqui ainda.");
  } else {
    const frag = document.createDocumentFragment();
    for (const n of itens) frag.appendChild(cardDeNota(n));
    box.appendChild(frag);
  }

  const mais = $("notas-mais");
  mais.textContent = "";
  if (notasTemMais) {
    const botao = document.createElement("button");
    botao.textContent = notasCarregando ? T("Carregando…") : T("Carregar mais notas");
    botao.disabled = notasCarregando;
    botao.onclick = () => carregarNotas(notasPagina + 1);
    mais.appendChild(botao);
  }
}

async function carregarNotas(pagina = 1) {
  if (notasCarregando) return;
  notasCarregando = true;
  $("notas-erro").classList.add("oculto");
  if (pagina === 1) $("notas-carregando").classList.remove("oculto");
  else desenharNotas();                      // botão vira "Carregando…"

  // "carregar mais" redesenha a lista inteira; sem isso a tela pula pro topo
  const rolagem = areaPrincipal().scrollTop;

  let r, d;
  try {
    r = await fetch(`/api/notas?pagina=${pagina}`);
    // a lista nunca responde 404 de propósito: se veio, a aba está fora do ar
    if (r.status === 404) throw new Error("indisponível");
    d = await r.json();
  } catch (e) {
    notasCarregando = false;
    notasErro(e && e.message === "indisponível"
      ? T("As notas não estão disponíveis agora.")
      : T("Não consegui falar com o servidor."), () => carregarNotas(pagina));
    desenharNotas();
    return;
  }

  notasCarregando = false;
  $("notas-carregando").classList.add("oculto");
  if (!r.ok) {
    notasErro((d && d.erro) || T("O fórum oficial não respondeu."), () => carregarNotas(pagina));
    desenharNotas();
    return;
  }

  const chegando = d.itens || [];
  if (pagina === 1) {
    notas = chegando;
  } else {
    // se uma nota nova entrou no fórum entre uma página e outra, a lista
    // escorrega e o mesmo post vem duas vezes
    const vistos = new Set(notas.map(n => n.id));
    notas = notas.concat(chegando.filter(n => !vistos.has(n.id)));
  }
  notasPagina = d.pagina || pagina;
  notasTemMais = !!d.tem_mais;

  notasAvisoDados = { total: d.total, cache_idade: d.cache_idade };

  desenharNotas();
  // a resposta pode chegar com outra aba (ou uma nota) na tela: aí a rolagem
  // guardada era da lista e não vale para o que está aberto agora
  if (pagina > 1 && guia === "notas" && notaAberta === null) areaPrincipal().scrollTop = rolagem;
}

// `daLista`: a lista de notas era a tela à vista. Vindo de outra aba, a rolagem
// do momento não é a da lista e não pode apagar a que estava guardada.
async function abrirNota(id, doHistorico = false, daLista = true) {
  const artigo = $("notas-artigo");
  const pedido = ++notaPedido;
  if (notaAberta === null && daLista) notasRolagem = areaPrincipal().scrollTop;
  notaAberta = id;

  $("notas-lista").classList.add("oculto");
  $("notas-mais").classList.add("oculto");
  $("notas-erro").classList.add("oculto");
  artigo.classList.remove("oculto");

  if (!doHistorico) {
    artigo.textContent = "";
    areaPrincipal().scrollTo({ top: 0, behavior: "smooth" });
    history.pushState({ nota: id }, "", "/nota-" + id);
  }

  let d;
  if (notasCache.has(id)) {
    d = notasCache.get(id);
  } else {
    artigo.textContent = "";
    const carregando = document.createElement("div");
    carregando.className = "jog-vazio";
    const spin = document.createElement("span"); spin.className = "spin";
    carregando.append(spin, idioma === "en" ? " Loading note…" : " Carregando a nota…");
    artigo.appendChild(carregando);

    let r;
    try {
      // `notaPedido` já é a guarda contra resposta atrasada; serve também para
      // cortar as repetições do 202 quando o visitante abre outra nota, volta
      // à lista ou troca de aba (trocarGuia → fecharNota incrementa)
      r = await buscarProcessando(`/api/notas/${id}`, {
        vivo: () => pedido === notaPedido,
        aoEsperar: () => {
          carregando.lastChild.nodeValue = idioma === "en"
            ? " The server is still preparing this note…"
            : " O servidor ainda está preparando a nota…";
        },
      });
      if (!r) return;
      if (r.status === 404) {
        // 404 é resposta de verdade: o endereço aponta para uma publicação que
        // não é nota do jogo (ou que não existe). Repetir o pedido não muda nada.
        const recusa = await r.json().catch(() => null);
        if (pedido !== notaPedido) return;
        notaFalhou(artigo, recusa && recusa.erro
          ? T("Essa publicação não faz parte das notas do Epic Seven.")
          : T("Não encontrei essa nota."), id, false);
        return;
      }
      d = await r.json();
      if (r.ok && d) notasCache.set(id, d);
    } catch (e) {
      if (pedido !== notaPedido) return;
      notaFalhou(artigo, e && e.esgotado
        ? (idioma === "en" ? "Could not load this note." : "Não consegui carregar essa nota.")
        : T("Não consegui falar com o servidor."), id);
      return;
    }
    if (pedido !== notaPedido) return;

    if (!r.ok) {
      notaFalhou(artigo, (d && d.erro) || (idioma === "en" ? "Could not load this note." : "Não consegui carregar essa nota."), id);
      return;
    }
  }

  artigo.textContent = "";

  const cab = document.createElement("div"); cab.className = "cab";
  const tit = (idioma === "en" && d.titulo_original) ? d.titulo_original : d.titulo;
  const h3 = document.createElement("h3"); h3.textContent = tit;
  if (idioma !== "en" && d.titulo_original && d.titulo_original !== d.titulo) h3.title = d.titulo_original;
  const rotulo = document.createElement("span");
  rotulo.className = "nota-rotulo " + (NOTA_ROTULO_CLASSE[d.rotulo] || "");
  rotulo.textContent = idioma === "en" ? d.rotulo : (d.rotulo_pt || d.rotulo);
  const meta = document.createElement("span"); meta.className = "meta";
  meta.textContent = [d.autor, idioma === "en" ? (d.data || "").slice(0, 10) : dataBR(d.data)].filter(Boolean).join(" · ");
  const original = document.createElement("a");
  original.href = d.link; original.target = "_blank"; original.rel = "noopener";
  original.className = "meta"; original.textContent = idioma === "en" ? "view on forum ↗" : "ver no fórum ↗";
  cab.append(botaoVoltar(), h3, rotulo, meta, original);
  artigo.appendChild(cab);

  const aviso = document.createElement("div"); aviso.className = "aviso-idioma";
  if (idioma === "en") {
    aviso.textContent = "Official English post from Stove forums.";
  } else {
    aviso.textContent = d.traduzido
      ? "Tradução automática do texto oficial. Nomes de heróis, artefatos e conjuntos ficam em inglês."
      : "Esta nota está no inglês original do fórum oficial: a tradução não está disponível agora.";
  }
  artigo.appendChild(aviso);

  const corpo = document.createElement("div");
  corpo.className = "nota-conteudo";
  corpo.innerHTML = (idioma === "en" && d.conteudo_original) ? d.conteudo_original : d.conteudo;      // já higienizado no servidor
  for (const img of corpo.querySelectorAll("img")) {
    img.loading = "lazy";
    img.decoding = "async";
    let src = img.getAttribute("src") || "";
    if (src.startsWith("http")) {
      if (src.includes("image.onstove.com/") && src.includes("//d2x8kymwjom7h7.cloudfront.net")) {
        src = "https://d2x8kymwjom7h7.cloudfront.net" + src.split("//d2x8kymwjom7h7.cloudfront.net").pop();
      }
      img.src = `/api/notas/imagem?url=${encodeURIComponent(src)}`;
    }
  }
  artigo.appendChild(corpo);
}

function notaFalhou(artigo, msg, id, repetir = true) {
  artigo.textContent = "";
  artigo.appendChild(botaoVoltar());
  const caixa = document.createElement("div");
  caixa.className = "jog-vazio";
  caixa.textContent = msg + " ";
  artigo.appendChild(caixa);
  if (!repetir) return;
  const botao = document.createElement("button");
  botao.className = "nota-retry";
  botao.textContent = T("Tentar de novo");
  botao.onclick = () => abrirNota(id, true);
  caixa.appendChild(botao);
}

function botaoVoltar() {
  const voltar = document.createElement("button");
  voltar.className = "nota-voltar";
  voltar.textContent = T("← Voltar");
  voltar.title = T("Voltar à lista (Esc)");
  voltar.onclick = () => fecharNota();
  return voltar;
}

function fecharNota(doHistorico = false) {
  if (notaAberta === null) return;
  const tinhaHistorico = !doHistorico && history.state && history.state.nota;
  notaAberta = null;
  notaPedido++;
  $("notas-artigo").classList.add("oculto");
  $("notas-artigo").textContent = "";
  $("notas-lista").classList.remove("oculto");
  $("notas-mais").classList.remove("oculto");
  areaPrincipal().scrollTop = notasRolagem;
  if (tinhaHistorico) history.back();
  else if (!doHistorico && rotaDoEndereco()) history.replaceState(null, "", "/notas");
}

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && notaAberta !== null) { e.preventDefault(); fecharNota(); }
});

// mexer no filtro ou na busca com uma nota aberta não fazia nada visível:
// a lista redesenhava atrás do artigo
function refiltrarNotas() {
  fecharNota();
  desenharNotas();
}
$("notas-filtro").onchange = refiltrarNotas;
$("notas-busca").oninput = debounce(refiltrarNotas, 200);

// Links de notas são restaurados depois da inicialização, junto das outras abas.
