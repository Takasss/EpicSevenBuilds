/* Galeria de Builds. O manifesto local é compartilhado entre personagens;
   arquivos animados só entram no DOM após uma ação explícita do visitante. */
(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const remoto = arquivo => arquivo ? `https://e7codex.com/assets/${arquivo}` : "";
  let promessaIndice, geracao = 0, estado = null, midiaAberta = null, origemFoco = null;
  let vigiaMidia = null, vigiaCartao = null;
  const tr = (pt, en) => estado?.idioma === "en" ? en : pt;
  // Nome do herói para MOSTRAR, no idioma da tela. `estado.nome` fica em inglês
  // porque é a chave que o public.js confere em `renderizar`. Este arquivo
  // carrega antes do public.js, então `window.nomeHeroi` é lido na hora.
  const nomeMostrado = () => (window.nomeHeroi || (n => n || ""))(estado?.nome);
  const criar = (tag, classe, texto) => {
    const node = document.createElement(tag);
    if (classe) node.className = classe;
    if (texto != null) node.textContent = texto;
    return node;
  };
  function indice() {
    // com ?v= (a página traz a data do arquivo) vale o cache; sem, revalida
    const url = window.DADOS_URL?.midias || "/static/builds-media.json";
    if (!promessaIndice) promessaIndice = fetch(url, { cache: url.includes("?v=") ? "default" : "no-cache", signal: AbortSignal.timeout(8000) })
      .then(r => { if (!r.ok) throw new Error("mídias indisponíveis"); return r.json(); })
      .catch(() => { promessaIndice = null; return { herois: {} }; });
    return promessaIndice;
  }
  function limparPalco() {
    vigiaMidia?.disconnect(); vigiaMidia = null;
    const palco = el("builds-midia-palco");
    const cena = palco.querySelector(".builds-midia-cena-palco");
    if (cena) window.PalcoSpine?.destruir(cena);
    // Remove também src para interromper decodificação de WebP animado.
    for (const img of palco.querySelectorAll("img")) {
      img.onload = img.onerror = null; img.removeAttribute("src");
    }
    for (const video of palco.querySelectorAll("video")) {
      video.onloadeddata = video.onerror = null;
      video.pause(); video.removeAttribute("src"); video.load();
    }
    palco.replaceChildren(); palco.setAttribute("aria-busy", "false");
  }
  function fechar() {
    el("builds-visualizador").close();
    limparPalco(); midiaAberta = null;
  }
  function carregarMidia() {
    if (!midiaAberta) return;
    limparPalco();
    const midia = midiaAberta;
    const palco = el("builds-midia-palco");
    palco.setAttribute("aria-busy", "true");
    el("builds-midia-repetir").hidden = true;
    el("builds-midia-estado").textContent = tr("Carregando mídia…", "Loading media…");
    // Ampliar usa o mesmo idle do cartão. O palco principal permanece pausado
    // enquanto o visualizador está aberto e retoma sem reenquadrar ao fechar.
    const personagemAnimado = midia.codigo && window.PalcoSpine?.rigDe(midia.codigo);
    el("builds-visualizador").querySelector("[data-pausar-animacoes]").hidden = !personagemAnimado;
    if (personagemAnimado) {
      const cena = window.PalcoSpine.montar({codigo: midia.codigo, rig: midia.rig,
                                             prefixo: "builds-midia-cena-palco",
                                             arte: midia.url, nome: nomeMostrado()});
      palco.appendChild(cena);
      const atualizarEstado = () => {
        if (midiaAberta !== midia || !cena.isConnected) return;
        if (!cena.dataset.estado || cena.dataset.estado === "carregando") return;
        palco.setAttribute("aria-busy", "false");
        el("builds-midia-estado").textContent = cena.dataset.estado === "pronto"
          ? tr("Animação de espera do personagem", "Hero idle animation")
          : (midia.legenda || tr("Arte do personagem", "Hero artwork"));
        vigiaMidia?.disconnect(); vigiaMidia = null;
      };
      vigiaMidia = new MutationObserver(atualizarEstado);
      vigiaMidia.observe(cena, {attributes: true, attributeFilter: ["data-estado"]});
      atualizarEstado();
      return;
    }
    // WebM/MP4 precisam de um vídeo: apontá-los para <img> deixa a ilustração
    // invisível. A reprodução só começa neste visualizador, após o clique.
    if (midia.tipo === "video" || /\.(webm|mp4)(?:\?|$)/i.test(midia.url)) {
      const video = criar("video");
      video.controls = true; video.playsInline = true; video.loop = true; video.muted = true;
      video.autoplay = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      video.preload = "metadata";
      video.setAttribute("aria-label", `${nomeMostrado()} · ${midia.titulo}`);
      if (midia.poster) video.poster = midia.poster;
      video.onloadeddata = () => {
        if (midiaAberta !== midia || !video.isConnected) return;
        palco.setAttribute("aria-busy", "false");
        el("builds-midia-estado").textContent = tr("Ilustração animada · use os controles para pausar", "Animated illustration · use the controls to pause");
      };
      let alternativa = midia.alternativa;
      video.onerror = () => {
        if (midiaAberta !== midia || !video.isConnected) return;
        if (alternativa) { video.src = alternativa; alternativa = null; video.load(); return; }
        video.pause(); video.remove(); palco.setAttribute("aria-busy", "false");
        el("builds-midia-estado").textContent = tr("Não foi possível carregar esta mídia.", "Could not load this media.");
        el("builds-midia-repetir").hidden = false;
      };
      palco.appendChild(video); video.src = midia.url;
      // Respeita movimento reduzido; nesse caso o visitante inicia pelo controle.
      if (video.autoplay) video.play().catch(() => {});
      return;
    }
    const img = criar("img"); img.alt = `${nomeMostrado()} · ${midia.titulo}`;
    img.decoding = "async";
    img.onload = () => {
      if (midiaAberta !== midia || !img.isConnected) return;
      palco.setAttribute("aria-busy", "false");
      el("builds-midia-estado").textContent = midia.animada
        ? tr("Animação em reprodução · feche para parar", "Animation playing · close to stop")
        : midia.legenda || tr("Arte do personagem", "Hero artwork");
    };
    img.onerror = () => {
      if (!img.isConnected) return;
      img.remove(); palco.setAttribute("aria-busy", "false");
      el("builds-midia-estado").textContent = tr("Não foi possível carregar esta mídia.", "Could not load this media.");
      el("builds-midia-repetir").hidden = false;
    };
    palco.appendChild(img); img.src = midia.url;
  }
  function abrir(midia, botao) {
    if (!midia?.url) return;
    // O palco do cartão congela em vez de sair de cena. O canvas guarda o
    // último quadro, então o personagem continua exatamente do mesmo tamanho e
    // no mesmo lugar — trocar pelo retrato parado mudava os dois e ainda dava
    // uma transição na volta. Congelado, também não gasta quadro atrás do
    // visualizador.
    congelarAnimacao(true);
    midiaAberta = midia; origemFoco = botao || document.activeElement;
    el("builds-midia-heroi").textContent = nomeMostrado();
    el("builds-midia-titulo").textContent = midia.titulo;
    el("builds-visualizador").dataset.tipo = midia.animada ? "cena" : "arte";
    el("builds-visualizador").showModal();
    carregarMidia();
  }
  // Cartão de cena. Nenhuma animação é pré-carregada: a capa é um quadro parado
  // de 480 px guardado em disco, ou a pose do personagem, que a ficha já baixou.
  // Só o clique traz o arquivo animado completo.
  function botaoMidia(midia, imagem, subtitulo, fundo, quadro, quadroPequeno) {
    const b = criar("button", "builds-midia-card"); b.type = "button";
    const cena = criar("span", "builds-midia-cena");
    // Com o quadro da própria animação, ele é o assunto do cartão e o ícone
    // recua para o canto. Sem ele, a pose do herói entra como atmosfera.
    if (quadro) { cena.dataset.quadro = "1"; fundo = quadro; }
    if (fundo) {
      const arte = criar("img", "builds-midia-fundo");
      if (quadro && quadroPequeno) arte.srcset = `${quadroPequeno} 1x, ${quadro} 2x`;
      arte.src = fundo; arte.alt = ""; arte.loading = "lazy"; arte.decoding = "async";
      arte.onerror = () => { arte.remove(); delete cena.dataset.quadro; };
      cena.appendChild(arte);
    }
    cena.appendChild(criar("span", "builds-midia-play", midia.animada ? "▶" : "⤢"));
    if (imagem) {
      const selo = criar("span", "builds-midia-selo");
      const img = criar("img"); img.src = imagem; img.alt = ""; img.loading = "lazy";
      img.onerror = () => selo.remove(); selo.appendChild(img); cena.appendChild(selo);
    }
    const texto = criar("span", "builds-midia-texto");
    texto.append(criar("b", "", midia.titulo), criar("small", "", subtitulo));
    b.append(cena, texto); b.onclick = () => abrir(midia, b);
    return b;
  }
  function habilidades() {
    const cards = el("hab-lista").querySelectorAll(".cx-skill");
    for (const [i, card] of Array.from(cards).entries()) {
      card.querySelectorAll(".builds-skill-video, .builds-skill-num").forEach(n => n.remove());
      card.prepend(criar("span", "builds-skill-num", `S${i + 1}`));
      const midias = estado?.midias?.habilidades?.filter(m => m.numero === i + 1) || [];
      for (const [n, midia] of midias.entries()) {
        const b = criar("button", "builds-skill-video", `${tr("Ver animação", "Watch animation")} ${midias.length > 1 ? n + 1 : ""} ↗`);
        b.type = "button";
        const parte = midias.length > 1 ? ` · ${tr("Parte", "Part")} ${n + 1}/${midias.length}` : "";
        b.onclick = () => abrir({ url: remoto(midia.arquivo), titulo: (card.querySelector("h4")?.textContent || `S${i + 1}`) + parte, animada: true }, b);
        card.appendChild(b);
      }
    }
  }
  function atalhos() {
    const nav = el("builds-atalhos"); nav.replaceChildren();
    const nomes = [["ficha", "Status e imprint", "Stats & imprint"], ["habilidades", "Habilidades", "Skills"],
      ["exclusivo", "Equipamento exclusivo", "Exclusive equipment"], ["despertar", "Despertar", "Awakening"]];
    for (const [id, pt, en] of nomes) {
      if (el(id).classList.contains("oculto")) continue;
      const b = criar("button", "", tr(pt, en)); b.type = "button";
      b.onclick = () => el(id).scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "start" });
      nav.appendChild(b);
    }
    nav.hidden = !nav.childElementCount;
  }
  function identidade(ficha) {
    const box = el("builds-identidade"); box.replaceChildren();
    // Reutiliza traduções e ícones que a ficha já calculou.
    if (ficha && !el("ficha").classList.contains("oculto")) {
      for (const selo of el("ficha-selos").children) box.appendChild(selo.cloneNode(true));
    }
    // Ainda sem anúncio: o nome é nosso, não oficial.
    if (ficha?.nao_anunciado) {
      const aviso = criar("span", "selo-ficha selo-nao-anunciado",
        tr("Não anunciado · nome provisório", "Unannounced · placeholder name"));
      aviso.title = tr("Ainda sem anúncio oficial: só o rosto e a animação. Nome, elemento, classe e habilidades ainda não saíram.",
        "No official announcement yet: only the portrait and animation. Name, element, class and skills are not out yet.");
      box.appendChild(aviso);
    } else if (ficha?.anunciado) {
      const aviso = criar("span", "selo-ficha selo-nao-anunciado",
        tr("Anunciado · ainda não saiu no jogo", "Announced · not in the game yet"));
      aviso.title = tr("Revelado pela Smilegate. Status, habilidades e o nome em português chegam quando ele sair.",
        "Revealed by Smilegate. Stats and skills arrive when the hero is released.");
      box.appendChild(aviso);
    }
    const cor = { fire: "#f69781", ice: "#8ebee7", wind: "#88c9a6", light: "#e4ca85", dark: "#b798e6", aether: "#d3b0ee" }[ficha?.elemento] || "#a998df";
    el("detalhe").style.setProperty("--heroi-cor", cor);
  }
  // Marca na moldura que a pose está na tela. Enquanto o rig carrega, é ela que
  // segura o lugar, e o aviso de carregamento sai da frente (ver builds.css).
  function poseNaTela(sim) {
    document.querySelector("#detalhe .card-arte")?.classList.toggle("builds-arte-com-pose", sim);
  }
  // A pose é um quadro do próprio rig, mas cada um vinha enquadrado do seu
  // jeito: a pose por `object-fit: contain` na caixa da imagem (que tem margem
  // transparente variável — a Maid Chloe ocupa menos da metade dela), o animado
  // pela altura do corpo medida no idle. Na hora da fusão o personagem "se
  // transformava": crescia ou encolhia (Maid Chloe 2,1×, Ainz +18%), andava
  // para o lado (até 50 px) e, no celular, o animado saía 11% menor que a
  // pose, com os pés 28 px acima — a margem de baixo da pose e a da tela do
  // palco não são as mesmas (60 px contra 84 px). Aqui a pose é
  // medida do mesmo jeito que o `spine-stage.js` mede o rig — pixel opaco,
  // linha ou coluna rala descartada, centro de massa como eixo — e posta na
  // caixa onde o corpo animado vai aparecer.
  let corpoPose = null;
  // Caixa do corpo em frações da imagem (ou do canvas) de origem.
  function medirCorpo(fonte, nw, nh) {
    if (!nw || !nh) return null;
    const largura = Math.min(240, nw), altura = Math.max(1, Math.round(nh * largura / nw));
    let dados;
    try {
      const fora = document.createElement("canvas"); fora.width = largura; fora.height = altura;
      const ctx = fora.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(fonte, 0, 0, largura, altura);
      dados = ctx.getImageData(0, 0, largura, altura).data;
    } catch { return null; }  // arte de outro domínio contamina o canvas: fica o enquadramento padrão
    const porLinha = new Array(altura).fill(0), porColuna = new Array(largura).fill(0);
    let massa = 0, massaX = 0;
    for (let y = 0; y < altura; y++) {
      for (let x = 0; x < largura; x++) {
        const alfa = dados[(y * largura + x) * 4 + 3];
        if (alfa > 128) { porLinha[y]++; porColuna[x]++; massa += alfa; massaX += alfa * x; }
      }
    }
    if (!massa) return null;
    // Mesmo corte do palco: o que não chega a 6% da linha mais cheia é rastro.
    const faixa = v => {
      const limite = Math.max(2, Math.max(...v) * .06);
      let a = 0, z = v.length - 1;
      while (a < v.length && v[a] < limite) a++;
      while (z >= a && v[z] < limite) z--;
      return z < a ? null : [a, z + 1];
    };
    const vertical = faixa(porLinha), horizontal = faixa(porColuna);
    if (!vertical || !horizontal) return null;
    const [x0, x1] = horizontal, w = x1 - x0;
    const eixo = Math.min(x0 + w * .75, Math.max(x0 + w * .25, massaX / massa));
    return { topo: vertical[0] / altura, base: vertical[1] / altura, eixo: eixo / largura };
  }
  function soltarPose(img) {
    img.classList.remove("builds-arte-alinhada");
    for (const p of ["left", "top", "width", "height", "transform", "transform-origin"]) img.style.removeProperty(p);
  }
  // Põe a pose onde o corpo animado vai ficar. A conta é a de `aplicarQuadro`
  // no spine-stage.js: o corpo mais 2% de margem em cima e embaixo ocupa a
  // altura inteira da tela do palco, com o centro de massa no meio dela.
  function alinharPose() {
    const img = el("card-portrait"), moldura = img.closest(".card-arte");
    const tela = moldura?.querySelector(".builds-palco-tela");
    if (!corpoPose || !tela || img.classList.contains("builds-arte-recortada")) { soltarPose(img); return; }
    const m = moldura.getBoundingClientRect(), t = tela.getBoundingClientRect();
    if (!t.width || !t.height) return;  // painel escondido: o vigia refaz quando aparecer
    const folga = t.height * .02 / 1.04;
    const altura = (t.height - 2 * folga) / (corpoPose.base - corpoPose.topo);
    const largura = altura * img.naturalWidth / img.naturalHeight;
    // Trava de sanidade para uma medida que deu errado. Nas 388 poses o zoom
    // em relação à moldura fica entre 0,72 e 2,1 (a Choux é pequena no meio de
    // uma aura enorme); fora disso fica o enquadramento padrão.
    const zoom = Math.max(largura / m.width, altura / m.height);
    if (!(zoom > .5 && zoom < 2.5)) { soltarPose(img); return; }
    img.classList.add("builds-arte-alinhada");
    for (const p of ["transform", "transform-origin"]) img.style.removeProperty(p);
    img.style.width = `${largura}px`; img.style.height = `${altura}px`;
    img.style.left = `${t.left - m.left - moldura.clientLeft + t.width / 2 - corpoPose.eixo * largura}px`;
    img.style.top = `${t.top - m.top - moldura.clientTop + folga - corpoPose.topo * altura}px`;
  }
  // A moldura muda de tamanho com a janela e com o painel aparecendo: a pose
  // acompanha, senão ficava no lugar calculado para a largura antiga.
  const molduraArte = document.querySelector("#detalhe .card-arte");
  if (molduraArte && window.ResizeObserver) new ResizeObserver(() => { if (corpoPose) alinharPose(); }).observe(molduraArte);
  // `pequena` é a mesma arte em metade da resolução. A grande existe para tela
  // de densidade dupla; num monitor comum ela é o dobro do necessário e vira só
  // peso, então o `srcset` deixa a escolha com o navegador.
  function mostrarArte(url, fallback, token, alternativa, pequena) {
    const img = el("card-portrait");
    el("builds-arte-estado").textContent = tr("Carregando arte…", "Loading artwork…");
    const carregar = (src, recortado) => {
      if (token !== geracao) return;
      if (!src) { el("builds-arte-estado").textContent = tr("Arte indisponível", "Artwork unavailable"); return; }
      img.style.display = "none"; poseNaTela(false); img.classList.toggle("builds-arte-recortada", recortado);
      corpoPose = null; soltarPose(img);
      // Com personagem animado a pose é só reserva (rig que falhar) e não
      // disputa banda com ele; sem animado é ela que vai para a tela.
      img.fetchPriority = estado?.rig ? "low" : "high";
      // Só na arte de origem: numa alternativa ou no retrato de reserva o par
      // não existe, e um candidato quebrado no srcset apaga a imagem inteira.
      if (pequena && src === url) img.srcset = `${pequena} 1x, ${src} 2x`;
      else img.removeAttribute("srcset");
      img.onload = () => {
        if (token !== geracao) return;
        // Medida e posta no lugar ANTES de aparecer: mexer depois seria o
        // pulo de tamanho que se quer evitar.
        corpoPose = recortado ? null : medirCorpo(img, img.naturalWidth, img.naturalHeight); alinharPose();
        img.style.display = "block"; poseNaTela(true); el("builds-arte-estado").textContent = "";
        const b = el("builds-ampliar"); b.hidden = false;
        b.onclick = () => {
          const animado = estado?.codigo && window.PalcoSpine?.rigDe(estado.codigo);
          abrir({url: src, codigo: estado?.codigo, rig: estado?.rig,
            titulo: animado ? tr("Personagem animado", "Animated hero") : tr("Arte do personagem", "Hero artwork"),
            legenda: tr("Pose oficial do personagem", "Official hero pose")}, b);
        };
      };
      img.onerror = () => {
        if (token !== geracao) return;
        img.onload = img.onerror = null;
        if (!recortado && alternativa && alternativa !== src) {
          const proxima = alternativa; alternativa = null; carregar(proxima, false);
        }
        else if (!recortado && fallback && fallback !== src) carregar(fallback, true);
        else { img.style.display = "none"; el("builds-arte-estado").textContent = tr("Arte indisponível", "Artwork unavailable"); }
      };
      img.src = src;
    };
    carregar(url || fallback, !url);
  }
  // O personagem animado entra sozinho, já no lugar final. A pose fica
  // escondida embaixo: é ela que fica nos heróis sem rig e a que volta se o
  // rig falhar. A fusão pose -> animado saiu a pedido do Taka (31/10/2026): o
  // idle não para no quadro da pose e o personagem parecia trocar de lugar.
  function animar(codigo, rig) {
    vigiaCartao?.disconnect(); vigiaCartao = null;
    const moldura = document.querySelector("#detalhe .card-arte");
    if (!moldura || !window.PalcoSpine) return;
    const antigo = moldura.querySelector(".builds-palco");
    if (antigo) { window.PalcoSpine.destruir(antigo); antigo.remove(); }
    moldura.classList.remove("builds-arte-animada", "builds-arte-esperando", "builds-arte-sem-pose");
    const padrao = window.PalcoSpine.rigDe(codigo);
    if (!codigo || !(rig || padrao)) return;
    // Enquanto o rig carrega fica o aviso de carregamento; se ele falhar, a
    // pose aparece no lugar.
    moldura.classList.add("builds-arte-esperando", "builds-arte-sem-pose");
    const palco = window.PalcoSpine.montar({codigo, rig, prefixo: "builds-palco", semArte: true});
    moldura.appendChild(palco);
    const atualizarEstado = () => {
      if (!palco.isConnected) return;
      if (palco.dataset.estado === "pronto") {
        moldura.classList.add("builds-arte-animada");
        moldura.classList.remove("builds-arte-esperando", "builds-arte-sem-pose"); vigiaCartao?.disconnect(); vigiaCartao = null;
      } else if (palco.dataset.estado === "estatico") {
        moldura.classList.remove("builds-arte-esperando", "builds-arte-sem-pose"); vigiaCartao?.disconnect(); vigiaCartao = null;
      }
    };
    vigiaCartao = new MutationObserver(atualizarEstado);
    vigiaCartao.observe(palco, {attributes: true, attributeFilter: ["data-estado"]});
    atualizarEstado();
  }

  function palcoDoCartao() { return document.querySelector("#detalhe .card-arte .builds-palco"); }

  function congelarAnimacao(sim) {
    const palco = palcoDoCartao();
    if (!palco) return;
    sim ? window.PalcoSpine?.pausar(palco) : window.PalcoSpine?.retomar(palco);
  }

  // Barra de trajes. Só aparece para os 63 heróis que têm traje alternativo
  // publicado; o "Padrão" é o rig normal do herói.
  function trajes(codigo) {
    const moldura = document.querySelector("#detalhe .card-arte");
    moldura?.querySelector(".builds-trajes")?.remove();
    const lista = window.PalcoSpine?.skinsDe(codigo) || [];
    if (!moldura || !lista.length || !window.PalcoSpine.rigDe(codigo)) return;
    const barra = criar("div", "builds-trajes");
    barra.setAttribute("role", "group");
    barra.setAttribute("aria-label", tr("Trajes do personagem", "Hero outfits"));
    const opcoes = [{rig: window.PalcoSpine.rigDe(codigo), nome: tr("Padrão", "Default")}, ...lista];
    for (const opcao of opcoes) {
      const rotulo = opcao.numero && !opcao.nome
        ? tr(`Traje ${opcao.numero}`, `Outfit ${opcao.numero}`)
        : opcao.nome_pt ? tr(opcao.nome_pt, opcao.nome) : opcao.nome;
      const b = criar("button", "builds-traje", rotulo); b.type = "button";
      b.setAttribute("aria-pressed", String(opcao.rig === estado.rig));
      b.onclick = () => {
        if (opcao.rig === estado.rig) return;
        estado.rig = opcao.rig;
        for (const outro of barra.children) outro.setAttribute("aria-pressed", String(outro === b));
        animar(codigo, opcao.rig);
      };
      barra.appendChild(b);
    }
    moldura.appendChild(barra);
  }

  function pararAnimacao() {
    vigiaCartao?.disconnect(); vigiaCartao = null;
    const moldura = document.querySelector("#detalhe .card-arte");
    const palco = moldura?.querySelector(".builds-palco");
    if (palco) window.PalcoSpine?.destruir(palco);
    if (!moldura) return;
    palco?.remove();
    moldura.classList.remove("builds-arte-animada", "builds-arte-esperando", "builds-arte-sem-pose");
  }

  function galeria(dados) {
    const midias = estado.midias;
    const box = el("builds-midias"); box.replaceChildren();
    // As prévias reutilizam ícones pequenos; nenhuma animação é pré-carregada.
    const iconeHeroi = dados.ficha?.codigo ? `/assets/icons/arte_${dados.ficha.codigo}.webp` : dados.portrait_url;
    const cena = midias.pose_local || remoto(midias.pose) || dados.portrait_url;
    const quadros = midias.miniaturas || {}, quadrosPequenos = midias.miniaturas_1x || {};
    const grupo = (titulo, tipo) => {
      const grupo = criar("div", `builds-grupo-midia builds-grupo-${tipo}`);
      grupo.appendChild(criar("h4", "builds-grupo-titulo", titulo));
      const grade = criar("div", "builds-grade-cenas"); grupo.appendChild(grade); box.appendChild(grupo);
      return grade;
    };
    const cenas = midias.habilidades?.length ? grupo(tr("Animações de habilidades", "Skill animations"), "habilidades") : null;
    // Trinta e dois heróis têm a mesma habilidade em dois ou três arquivos
    // (`_3_1`, `_3_2`): sem numerar, a galeria repetia o mesmo rótulo e não dava
    // para saber qual é qual.
    const quantos = {}, vistos = {};
    for (const m of midias.habilidades || []) quantos[m.numero] = (quantos[m.numero] || 0) + 1;
    for (const [i, m] of (midias.habilidades || []).entries()) {
      const skill = dados.ficha?.habilidades?.[m.numero - 1];
      let subtitulo = m.numero ? `${tr("Habilidade", "Skill")} ${m.numero}` : `${tr("Animação", "Animation")} ${i + 1}`;
      if (quantos[m.numero] > 1) {
        vistos[m.numero] = (vistos[m.numero] || 0) + 1;
        subtitulo += ` · ${tr("Parte", "Part")} ${vistos[m.numero]}/${quantos[m.numero]}`;
      }
      const parte = quantos[m.numero] > 1 ? ` · ${tr("Parte", "Part")} ${vistos[m.numero]}/${quantos[m.numero]}` : "";
      cenas.appendChild(botaoMidia({ url: remoto(m.arquivo), titulo: (skill?.nome || `${tr("Habilidade", "Skill")} ${m.numero || i + 1}`) + parte, animada: true },
        skill?.icone || iconeHeroi, subtitulo, cena, quadros[m.arquivo], quadrosPequenos[m.arquivo]));
    }
    if (midias.ilustracao) {
      const ilustracoes = grupo(tr("Ilustrações", "Illustrations"), "ilustracoes");
      ilustracoes.appendChild(botaoMidia({ url: midias.ilustracao_local || remoto(midias.ilustracao),
        alternativa: midias.ilustracao_local ? remoto(midias.ilustracao) : null,
        tipo: midias.ilustracao_tipo, poster: quadros[midias.ilustracao],
        titulo: tr("Ilustração especial", "Special illustration"), animada: true },
        null, tr("Papel de parede de intimidade · ampliar", "Intimacy wallpaper · enlarge"), cena,
        quadros[midias.ilustracao], quadrosPequenos[midias.ilustracao]));
    }
    el("builds-galeria").hidden = !box.childElementCount;
    const arts = el("builds-artefatos-associados"); arts.replaceChildren();
    const associados = midias.artefatos || [];
    if (associados.length) {
      const header = criar("header"); const titulo = criar("div");
      titulo.append(criar("span", "builds-eyebrow", tr("VÍNCULO DO PERSONAGEM", "HERO CONNECTION")), criar("h3", "", tr("Artefato associado", "Associated artifact")));
      header.appendChild(titulo); arts.appendChild(header);
      for (const art of associados) {
        const nome = estado.idioma === "en" ? art.nome : art.nome_pt || art.nome;
        const card = criar("div", "builds-artefato");
        const b = criar("button", "builds-artefato-imagem"); b.type = "button"; b.setAttribute("aria-label", tr("Ampliar ", "Enlarge ") + nome);
        const img = criar("img"); img.alt = nome; img.loading = "lazy"; img.decoding = "async";
        img.src = art.arte_local || remoto(art.arte);
        img.onerror = () => { if (art.arte_local && img.getAttribute("src") === art.arte_local) img.src = remoto(art.arte); else { img.remove(); b.textContent = "⤢"; } };
        b.appendChild(img); b.onclick = () => abrir({ url: img.getAttribute("src") || remoto(art.arte), titulo: nome,
          legenda: tr("Carta do artefato", "Artifact card") }, b);
        const info = criar("div"); info.append(criar("span", "builds-estrelas", "★".repeat(Math.min(5, art.raridade || 0))), criar("h4", "", nome));
        info.appendChild(criar("p", "", tr("Vinculado ao personagem. Consulte acima os artefatos mais usados nas builds.", "Associated with this hero. See the popular build artifacts above.")));
        if (art.codigo) {
          const link = criar("a", "builds-art-link", tr("Ver efeitos do artefato ↗", "View artifact effects ↗"));
          link.href = `#artefato/${encodeURIComponent(art.codigo)}`; info.appendChild(link);
        }
        card.append(b, info); arts.appendChild(card);
      }
    }
    arts.hidden = !associados.length;
    el("builds-colecao").hidden = arts.hidden && el("builds-galeria").hidden;
  }
  function iniciar(nome, idioma) {
    // Mesma ficha redesenhada (troca de idioma) com o personagem na tela: o
    // palco animado e o traje escolhido ficam. Desmontar aqui fazia o
    // personagem sumir, remontava o WebGL e voltava para o traje padrão. Os
    // textos são refeitos em `renderizar`.
    if (estado && estado.nome === nome && palcoDoCartao()) {
      geracao++; fechar();
      estado.idioma = idioma; estado.mantido = true;
      indice(); window.PalcoSpine?.preparar();
      return;
    }
    geracao++; fechar(); pararAnimacao();
    document.querySelector("#detalhe .card-arte .builds-trajes")?.remove();
    estado = { nome, idioma, midias: {}, codigo: "", rig: "" };
    const img = el("card-portrait"); img.onload = img.onerror = null;
    img.removeAttribute("src"); img.removeAttribute("srcset"); img.style.display = "none"; poseNaTela(false);
    corpoPose = null; soltarPose(img);
    el("builds-ampliar").hidden = true;
    el("builds-identidade").replaceChildren();
    el("builds-arte-estado").textContent = tr("Carregando arte…", "Loading artwork…");
    el("builds-colecao").hidden = true; el("builds-atalhos").hidden = true;
    indice();
    // Runtime (90 KB comprimido) e manifesto do personagem animado descem
    // enquanto a ficha ainda vem da API, com a rede quase parada, em vez de
    // disputar banda com a pose depois dela.
    window.PalcoSpine?.preparar();
  }
  async function renderizar(dados, nome, idioma) {
    if (!estado || estado.nome !== nome) return;
    const token = geracao;
    identidade(dados.ficha); atalhos();
    const [catalogo] = await Promise.all([indice(), window.PalcoSpine?.carregarManifesto()]);
    if (token !== geracao || el("detalhe").classList.contains("oculto")) return;
    // `mantido` vem de `iniciar`: o palco deste mesmo herói continua montado
    const manter = !!estado.mantido && estado.codigo === (dados.ficha?.codigo || "") && !!palcoDoCartao();
    estado.mantido = false;
    estado.midias = catalogo.herois?.[dados.ficha?.codigo] || {};
    estado.idioma = idioma;
    estado.codigo = dados.ficha?.codigo || "";
    if (!manter) estado.rig = window.PalcoSpine?.rigDe(estado.codigo) || "";
    // a pose que já está carregada fica; a que ainda vinha (ou falhou) é pedida
    // de novo, porque `iniciar` invalidou os avisos de chegada dela
    if (!manter || el("card-portrait").style.display !== "block") {
      mostrarArte(estado.midias.pose_local || remoto(estado.midias.pose), dados.portrait_url, token,
        estado.midias.pose_local ? remoto(estado.midias.pose) : null, estado.midias.pose_local_1x);
    }
    galeria(dados); habilidades();
    if (!manter) animar(estado.codigo, estado.rig);
    trajes(estado.codigo);
  }
  el("builds-midia-fechar").onclick = fechar;
  el("builds-midia-repetir").onclick = carregarMidia;
  el("builds-visualizador").addEventListener("cancel", e => { e.preventDefault(); fechar(); });
  el("builds-visualizador").addEventListener("close", () => {
    limparPalco(); midiaAberta = null;
    congelarAnimacao(false);
    if (origemFoco?.isConnected && origemFoco.getClientRects().length) origemFoco.focus({ preventScroll: true });
    origemFoco = null;
  });
  el("builds-visualizador").addEventListener("click", e => { if (e.target === el("builds-visualizador")) fechar(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) fechar(); });
  window.buildsPremium = { iniciar, renderizar, habilidades, sair() { geracao++; fechar(); pararAnimacao(); } };
})();
