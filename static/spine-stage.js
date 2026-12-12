/* Palco de animação Spine, compartilhado pelas abas de Builds.
 *
 * Nasceu dentro do `samuh.js` e saiu daqui quando a ficha da aba Builds passou
 * a mostrar o personagem animado também. As duas abas dividem o mesmo runtime,
 * o mesmo espelho de rigs e o mesmo cache de enquadramento. O visualizador pode
 * coexistir com o cartão pausado, com limite de três contextos WebGL; fechar
 * ou falhar um palco libera somente o contexto dele.
 *
 * Quem chama entrega o código do herói e o nome das classes; o resto — baixar o
 * runtime, escolher a pele, medir o desenho, enquadrar, pausar fora da tela e
 * soltar o contexto — é daqui.
 */
(() => {
  "use strict";
  const VERSAO = "20261127-palco12";
  let manifesto = null, spineCarga = null;
  // Mais de um palco pode viver ao mesmo tempo — o do cartão e o do
  // visualizador em cima dele. O que não pode é acumular: cada contexto WebGL
  // vivo conta contra o limite da aba, e o navegador derruba o mais antigo sem
  // avisar. Três é o teto; o mais velho sai para dar lugar ao novo.
  const palcos = new Set();
  const TETO_PALCOS = 3;
  const fonteManifesto = {valor:null, carga:null, vazio:{rigs:{}, por_heroi:{}}};
  const CHAVE_PAUSA = "personagens-animacoes-pausadas";
  const movimentoReduzido = window.matchMedia("(prefers-reduced-motion: reduce)");
  function lerPausa() {
    try {
      const valor = localStorage.getItem(CHAVE_PAUSA);
      if (valor === "1" || valor === "0") return valor === "1";
    } catch {}
    return movimentoReduzido.matches;
  }
  let pausaGlobal = lerPausa();

  const en = () => window.idioma === "en";
  const texto = (pt, ingles) => en() ? ingles : pt;
  function el(tag, classe, conteudo) {
    const node = document.createElement(tag);
    if (classe) node.className = classe;
    if (conteudo != null) node.textContent = conteudo;
    return node;
  }

  function atualizarControles() {
    for (const botao of document.querySelectorAll("[data-pausar-animacoes]")) {
      botao.textContent = pausaGlobal ? texto("Retomar animações", "Resume animations")
        : texto("Pausar animações", "Pause animations");
      botao.setAttribute("aria-pressed", String(pausaGlobal));
      botao.setAttribute("aria-label", pausaGlobal
        ? texto("Retomar animações de todos os personagens", "Resume animations for all heroes")
        : texto("Pausar animações de todos os personagens", "Pause animations for all heroes"));
      botao.title = texto("Vale para todos os personagens e fica salvo neste navegador.",
        "Applies to all heroes and is saved in this browser.");
    }
  }
  function aplicarPausaGlobal() {
    atualizarControles();
    for (const dono of palcos) dono.visibilidade?.();
  }
  function pausarTodas(pausar = true) {
    pausaGlobal = !!pausar;
    try { localStorage.setItem(CHAVE_PAUSA, pausaGlobal ? "1" : "0"); } catch {}
    aplicarPausaGlobal();
  }
  document.addEventListener("click", evento => {
    if (evento.target.closest?.("[data-pausar-animacoes]")) pausarTodas(!pausaGlobal);
  });
  document.addEventListener("DOMContentLoaded", atualizarControles);
  window.addEventListener("idiomaTrocado", atualizarControles);
  window.addEventListener("storage", evento => {
    if (evento.key === CHAVE_PAUSA || evento.key === null) {
      pausaGlobal = lerPausa(); aplicarPausaGlobal();
    }
  });
  movimentoReduzido.addEventListener("change", () => {
    pausaGlobal = lerPausa(); aplicarPausaGlobal();
  });

  // Segundo plano para: outra aba, janela minimizada (os dois chegam pelo
  // visibilitychange de cada palco) e janela sem foco, ainda visível atrás de
  // outro programa ou em outro monitor — este o navegador não marca como
  // `hidden`. Foco dentro de um iframe da própria página (o player da live)
  // tira o foco da janela mas o visitante continua aqui.
  const emPrimeiroPlano = () => !document.hidden
    && (document.hasFocus() || document.activeElement?.tagName === "IFRAME");
  const revisarPalcos = () => { for (const dono of palcos) dono.visibilidade?.(); };
  // No blur o foco ainda não chegou ao iframe: espera ele assentar.
  window.addEventListener("blur", () => setTimeout(revisarPalcos, 0));
  window.addEventListener("focus", revisarPalcos);

  function buscarUmaVez(guardado, url) {
    if (guardado.valor) return Promise.resolve(guardado.valor);
    if (!guardado.carga) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      // com ?v= (a página traz a data do arquivo) vale o cache; sem, revalida
      guardado.carga = fetch(url, {cache: url.includes("?v=") ? "default" : "no-cache", signal:controller.signal})
        .then(r => { if (!r.ok) throw new Error(url); return r.json(); })
        .then(d => { guardado.valor = d; return d; })
        .catch(() => guardado.vazio)
        .finally(() => { clearTimeout(timer); guardado.carga = null; });
    }
    return guardado.carga;
  }

  // O manifesto diz qual rig serve cada herói e o que cada rig tem dentro.
  function carregarManifesto() {
    return buscarUmaVez(fonteManifesto, window.DADOS_URL?.animacoes || "/static/animations.json")
      .then(d => { manifesto = d; return d; });
  }

  function rigDe(codigo) {
    return codigo && manifesto && manifesto.por_heroi ? (manifesto.por_heroi[codigo] || "") : "";
  }

  // Trajes alternativos do herói. Cada um é um esqueleto próprio — atlas,
  // textura e até caixa de exportação diferentes —, então trocar de traje é
  // montar outro palco, não chamar um `setSkin` no runtime.
  function skinsDe(codigo) {
    return (codigo && manifesto && manifesto.skins && manifesto.skins[codigo]) || [];
  }

  // O runtime da animação são ~490 KB: só desce quando alguém abre um
  // personagem, e uma vez só por visita.
  function carregarSpine() {
    if (spineCarga) return spineCarga;
    function recurso(tag, url) {
      return new Promise(resolve => {
        const node = document.createElement(tag);
        if (tag === "link") { node.rel="stylesheet"; node.href=url; }
        else node.src=url;
        const fim = ok => {
          clearTimeout(timer); node.onload=null; node.onerror=null;
          if (!ok) node.remove(); resolve(ok);
        };
        const timer = setTimeout(() => fim(false),15000);
        node.onload=() => fim(true); node.onerror=() => fim(false);
        document.head.append(node);
      });
    }
    spineCarga = Promise.all([
      recurso("link","/static/spine-player.css?v=" + VERSAO),
      window.spine?.SpinePlayer ? true : recurso("script","/static/spine-player.js?v=" + VERSAO),
    ]).then(resultados => {
      const pronto = resultados.every(Boolean) && !!window.spine?.SpinePlayer;
      if (!pronto) spineCarga=null; // Uma falha de rede não fica guardada.
      return pronto;
    });
    return spineCarga;
  }

  // Sem alvo, desmonta tudo. Com um elemento de palco, só aquele.
  function destruir(alvo) {
    if (alvo === undefined) { for (const dono of [...palcos]) desmontar(dono); return; }
    const dono = typeof alvo === "object" && alvo ? donoDe(alvo) : null;
    if (dono) desmontar(dono);
  }

  function donoDe(caixa) {
    for (const dono of palcos) if (dono.caixa === caixa) return dono;
    return null;
  }

  function desmontar(antigo) {
    palcos.delete(antigo);
    const player = antigo.player;
    antigo.observador?.disconnect();
    antigo.cancelar?.(); clearTimeout(antigo.timeout);
    if (antigo.prazo) document.removeEventListener("visibilitychange",antigo.prazo);
    cancelAnimationFrame(antigo.frameResize);
    antigo.resize?.disconnect();
    if (antigo.visibilidade) document.removeEventListener("visibilitychange",antigo.visibilidade);
    if (!player) return;
    try { player.stopRendering(); } catch {}
    // Solta o contexto WebGL na hora. O navegador limita quantos contextos uma
    // aba mantém vivos e derruba o mais antigo em silêncio quando estoura;
    // esperar o coletor de lixo deixaria personagens abrindo em branco depois
    // de algumas trocas.
    try {
      const gl = player.context && player.context.gl;
      const ext = gl && gl.getExtension("WEBGL_lose_context");
      if (ext) ext.loseContext();
    } catch {}
  }

  // A moldura medida não muda no F5. Guarda só números (até 80 molduras),
  // separados por versão do espelho e proporção da tela, sem guardar imagens.
  const CACHE_QUADROS = "palco-enquadramentos-v1";
  let quadros = null, assinaturaQuadros = "";
  function caixaValida(c) {
    return c && [c.x,c.y,c.width,c.height].every(v => Number.isFinite(v) && Math.abs(v)<1e7)
      && c.width>0 && c.height>0;
  }
  function cacheQuadros() {
    const assinatura = `${VERSAO}:${manifesto?.gerado_em || ""}`;
    if (quadros && assinaturaQuadros === assinatura) return quadros;
    assinaturaQuadros=assinatura; quadros=new Map();
    try {
      const salvo=JSON.parse(localStorage.getItem(CACHE_QUADROS) || "null");
      if (salvo?.assinatura === assinatura && Array.isArray(salvo.itens)) {
        for (const item of salvo.itens.slice(-80)) {
          if (Array.isArray(item) && typeof item[0]==="string" && caixaValida(item[1])) quadros.set(item[0],item[1]);
        }
      }
    } catch {}
    return quadros;
  }
  function chaveQuadro(rig, node, inteiro = false, expandir = false) {
    const rect=node.getBoundingClientRect();
    return `${rig}:${inteiro ? "inteiro" : "altura"}${expandir ? ":original" : ""}:${(rect.width / Math.max(1,rect.height)).toFixed(2)}`;
  }
  function guardarQuadro(chave, caixa) {
    if (!caixaValida(caixa)) return;
    const cache=cacheQuadros(); cache.delete(chave); cache.set(chave,caixa);
    while (cache.size>80) cache.delete(cache.keys().next().value);
    try { localStorage.setItem(CACHE_QUADROS,JSON.stringify({assinatura:assinaturaQuadros,itens:[...cache]})); } catch {}
  }

  // Mede o que o rig REALMENTE desenhou, lendo os pixels do canvas.
  //
  // É o único jeito de enquadrar todo mundo igual. Nenhuma medida do próprio
  // esqueleto serve: a caixa da animação conta anexos invisíveis (alpha zero,
  // escala zero) que ficam longe do corpo, e a caixa da exportação inclui
  // efeito que às vezes nem aparece no idle. Pixel desenhado não mente.
  //
  // O `spine-player` liga `preserveDrawingBuffer`, então dá para copiar o
  // último quadro para um canvas 2D pequeno e achar a moldura do que tem alfa.
  //
  // Só conta pixel opaco. O corpo do personagem é desenhado cheio; sombra no
  // chão, aura e partícula saem translúcidas, e contá-las encolhia quem tem
  // muito efeito (a Yufine Abissal caía para 74% da altura por causa de um
  // brilho acima da cabeça). O que fica de fora é véu, e some na borda sem
  // ninguém notar; o que não pode faltar é o corpo.
  const LIMIAR = 128;
  // Inclui tecidos translúcidos e armas finas; deixa de fora apenas o véu de
  // partículas muito tênues que pode ocupar várias vezes o tamanho do corpo.
  const LIMIAR_INTEIRO = 64;
  // Fração da linha (ou coluna) mais cheia abaixo da qual o conteúdo é rastro,
  // não corpo.
  const DENSIDADE = 0.06;
  function perfilDesenho(player, inteiro = false) {
    const cv = player.canvas, atual = player.currentViewport;
    if (!cv || !atual || !cv.width || !cv.height) return null;
    // Mesma conta do drawFrame: a caixa mais as margens, encaixada no canvas.
    const vp = {
      x: atual.x - atual.padLeft, y: atual.y - atual.padBottom,
      width: atual.width + atual.padLeft + atual.padRight,
      height: atual.height + atual.padBottom + atual.padTop,
    };
    if (!(vp.width > 0) || !(vp.height > 0)) return null;
    const zoom = Math.max(vp.width / cv.width, vp.height / cv.height);
    const centroX = vp.x + vp.width / 2, centroY = vp.y + vp.height / 2;
    // Amostra reduzida: 240 px de largura bastam para achar a moldura e custam
    // um getImageData de nada.
    const largura = Math.min(240, cv.width), escala = largura / cv.width;
    const altura = Math.max(1, Math.round(cv.height * escala));
    let dados;
    try {
      const fora = document.createElement("canvas");
      fora.width = largura; fora.height = altura;
      const ctx = fora.getContext("2d", {willReadFrequently: true});
      ctx.drawImage(cv, 0, 0, largura, altura);
      dados = ctx.getImageData(0, 0, largura, altura).data;
    } catch { return null; }
    // Conta por linha e por coluna em vez de marcar o extremo bruto. Um pixel
    // solto — a ponta de uma espada, uma faísca — esticava a moldura e encolhia
    // o personagem inteiro para caber nele: na Yufine Abissal o topo da caixa
    // vinha de uma linha de UM pixel de largura. Linha ou coluna que não chega
    // a uma fração da mais cheia não entra na conta.
    const porLinha = new Array(altura).fill(0), porColuna = new Array(largura).fill(0);
    let massa = 0, massaX = 0;
    for (let y = 0; y < altura; y++) {
      for (let x = 0; x < largura; x++) {
        const alfa = dados[(y * largura + x) * 4 + 3];
        if (alfa > (inteiro ? LIMIAR_INTEIRO : LIMIAR)) { porLinha[y]++; porColuna[x]++; massa += alfa; massaX += alfa * x; }
      }
    }
    if (!massa) return null;
    return {porLinha, porColuna, massa, massaX,
            paraX: px => centroX + (px / escala - cv.width / 2) * zoom,
            paraY: py => centroY - (py / escala - cv.height / 2) * zoom};
  }

  // Transforma um perfil (de uma pose ou somado ao longo do ciclo) na moldura em
  // coordenadas do mundo. `poses` é quantas poses entraram na soma: o piso de
  // duas colunas acesas cresce junto, e o corte por densidade é uma razão, que
  // não muda de escala.
  function caixaDoPerfil(perfil, poses, inteiro = false) {
    if (!perfil) return null;
    // No modo inteiro, até uma ponta fina ou um efeito presente em uma única
    // pose precisa entrar na moldura. A soma passa a representar a união.
    const corte = v => inteiro ? 1 : Math.max(2 * poses, Math.max(...v) * DENSIDADE);
    const faixa = (v, lim) => {
      let a = 0, z = v.length - 1;
      while (a < v.length && v[a] < lim) a++;
      while (z >= a && v[z] < lim) z--;
      return z < a ? null : [a, z];
    };
    const vertical = faixa(perfil.porLinha, corte(perfil.porLinha));
    const horizontal = faixa(perfil.porColuna, corte(perfil.porColuna));
    if (!vertical || !horizontal) return null;
    const [y0, y1] = vertical, [x0, x1] = horizontal;
    const esquerda = perfil.paraX(x0), direita = perfil.paraX(x1 + 1);
    const topo = perfil.paraY(y0), base = perfil.paraY(y1 + 1);
    // O centro de massa é o centro do CORPO. O centro da moldura é o centro da
    // silhueta, e numa silhueta assimétrica — o Ainz tem uma foice fina de um
    // lado e o cajado com o manto do outro — eles não são o mesmo ponto: o
    // personagem ficava visivelmente jogado para a direita.
    return {x: esquerda, y: base, width: direita - esquerda, height: topo - base,
            tocouBorda: x0 === 0 || y0 === 0 || x1 === perfil.porColuna.length - 1 || y1 === perfil.porLinha.length - 1,
            massaX: perfil.paraX(perfil.massa ? perfil.massaX / perfil.massa : (x0 + x1 + 1) / 2)};
  }

  function medirDesenho(player, inteiro = false) {
    return caixaDoPerfil(perfilDesenho(player, inteiro), 1, inteiro);
  }

  function aplicarQuadro(player, caixa, inteiro = false, expansao = null) {
    if (expansao && caixaValida(caixa.corpo)) {
      // A escala é a do corpo. A arma ganha pixels nas laterais do canvas até
      // a borda da moldura; dali para fora é cortada, nunca encolhe o corpo.
      const {palco, tela, limite} = expansao, corpo = caixa.corpo;
      const rect = palco.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const centro = Number.isFinite(corpo.massaX)
        ? Math.min(corpo.x + corpo.width * .75, Math.max(corpo.x + corpo.width * .25, corpo.massaX))
        : corpo.x + corpo.width / 2;
      // Mesma régua da aba Personagens: o CORPO decide a escala, e todo mundo
      // sai do mesmo tamanho. Antes a arma ou o efeito largo (Ras Aventureiro,
      // Lilias) fazia o personagem encolher para caber, e ele ficava menor que
      // os outros com um vão em cima. Agora o que não cabe na largura da tela
      // é cortado na borda, como em Personagens. O corpo ocupa 88% da altura
      // do palco: 4% de folga em cima (a cabeça não encosta na moldura) e os
      // pés a 8% do chão.
      const altura = corpo.height / .88;
      const margem = Math.max(caixa.width, caixa.height) * .04;
      const larguraNecessaria = 2 * Math.max(centro - caixa.x, caixa.x + caixa.width - centro) + margem * 2;
      const moldura = palco.closest(limite)?.getBoundingClientRect();
      const eixo = rect.left + rect.width / 2;
      const disponivel = moldura
        ? Math.max(rect.width, 2 * Math.min(eixo - moldura.left - 8, moldura.right - eixo - 8))
        : rect.width;
      const larguraCanvas = Math.min(disponivel, Math.max(rect.width, Math.ceil(larguraNecessaria * rect.height / altura)));
      tela.style.width = larguraCanvas + "px";
      tela.style.left = "50%"; tela.style.right = "auto"; tela.style.transform = "translateX(-50%)";
      const largura = altura * larguraCanvas / rect.height;
      const quadro = {x:centro - largura / 2, y:corpo.y - altura * .08,
        width:largura, height:altura, padLeft:0, padRight:0, padTop:0, padBottom:0};
      player.previousViewport = quadro; player.currentViewport = quadro;
      return;
    }
    if (inteiro) {
      // O runtime encaixa a caixa nas duas dimensões. Centralizar a silhueta
      // inteira evita que o centro de massa corte a arma do lado mais leve.
      const margem = Math.max(caixa.width, caixa.height) * .04;
      const quadro = {x:caixa.x - margem, y:caixa.y - margem,
        width:caixa.width + margem * 2, height:caixa.height + margem * 2,
        padLeft:0, padRight:0, padTop:0, padBottom:0};
      player.previousViewport = quadro; player.currentViewport = quadro;
      return;
    }
    // O corte sai no formato exato do palco e com a ALTURA do desenho mandando.
    // Assim o personagem enche o palco de cima a baixo em vez de encolher para
    // caber num cajado que se estica para o lado — e o que sobra de largura fica
    // de fora, que é efeito e ponta de arma, não o corpo.
    const cv = player.canvas;
    const aspecto = cv && cv.clientWidth && cv.clientHeight ? cv.clientWidth / cv.clientHeight
                                                : caixa.width / Math.max(1, caixa.height);
    const margem = caixa.height * 0.02;
    const altura = caixa.height + margem * 2;
    const largura = altura * aspecto;
    // Preso ao corpo, com limite: se o centro de massa cair fora da moldura
    // medida, a silhueta manda, senão um efeito pesado de um lado só arrastaria
    // o personagem para fora do palco.
    const meio = caixa.x + caixa.width / 2;
    const centro = Number.isFinite(caixa.massaX)
      ? Math.min(caixa.x + caixa.width * .75, Math.max(caixa.x + caixa.width * .25, caixa.massaX))
      : meio;
    const quadro = {x: centro - largura / 2, y: caixa.y - margem, width: largura, height: altura,
                    padLeft: 0, padRight: 0, padTop: 0, padBottom: 0};
    // Os dois iguais: o runtime interpola do anterior para o atual, e com eles
    // idênticos o corte novo entra sem deslizar na tela.
    player.previousViewport = quadro;
    player.currentViewport = quadro;
  }

  // Varre o idle INTEIRO e une o que ele desenha em cada pose.
  //
  // Amostrar ao vivo, de 180 em 180 ms, só enxergava o primeiro meio segundo do
  // ciclo: o resto passava depois de a câmera já estar fixa, e quem descia mais
  // do que isso ficava com o pé cortado na borda de baixo (a Hellion Lua tinha
  // 200 px acesos na última linha do canvas). Aqui a animação é posta à força em
  // N instantes do ciclo e desenhada em cada um, tudo dentro do mesmo quadro: a
  // união é o alcance real do idle, não uma amostra dele. A margem em volta
  // deixou de ser chute e virou só o arredondamento entre uma pose e a
  // seguinte: 2% seguram a mecha de cabelo que sobe no meio de dois instantes.
  const POSES = 24;
  // A moldura sai da MÉDIA dos perfis do ciclo, não da união das molduras. É a
  // mesma ideia do corte por densidade, aplicada na dimensão do tempo: um flare
  // de tela cheia que aparece em 2 dos 24 instantes entra na média com um
  // doze avos da largura e cai abaixo do corte; uma perna, presente nos 24,
  // sobrevive inteira. Unir as molduras reservava espaço para o transitório e
  // encolhia o personagem o ciclo todo — a New Moon Luna aproveitava 85% da
  // moldura, a Ravi Apocalíptica 82%. O preço é que o transitório passa a ser
  // cortado: na amostra de 40 heróis o corte médio ficou em 0,4% da altura.
  function varrerIdle(player, inteiro = false) {
    const faixa = player.animationState && player.animationState.getCurrent(0);
    const duracao = faixa && faixa.animation ? faixa.animation.duration : 0;
    if (!faixa || !(duracao > 0)) return medirDesenho(player, inteiro);  // pose única
    const tempo = faixa.trackTime, pausado = player.paused;
    let soma = null, contadas = 0; const centros = [];
    // Pausado, o `drawFrame` não adianta o relógio sozinho: desenha a pose que
    // eu acabei de montar, e só ela.
    player.paused = true;
    try {
      for (let i = 0; i < POSES; i++) {
        faixa.trackTime = duracao * i / POSES;
        player.skeleton.setToSetupPose();
        player.animationState.apply(player.skeleton);
        player.drawFrame(false);
        const perfil = perfilDesenho(player, inteiro);
        if (perfil) {
          const caixa = caixaDoPerfil(perfil, 1, inteiro);
          if (caixa) centros.push(caixa.massaX);
          if (!soma) soma = perfil;
          else {
            for (let i = 0; i < soma.porLinha.length; i++) soma.porLinha[i] += perfil.porLinha[i];
            for (let i = 0; i < soma.porColuna.length; i++) soma.porColuna[i] += perfil.porColuna[i];
            soma.massa += perfil.massa; soma.massaX += perfil.massaX;
          }
          contadas++;
        }
      }
    } catch { /* runtime diferente do esperado: fica valendo o que já uniu */ }
    faixa.trackTime = tempo;
    // Volta também a pose, não só o relógio. Com pausa global não haverá um
    // próximo quadro animado para desfazer a última amostra da calibração.
    player.skeleton.setToSetupPose();
    player.animationState.apply(player.skeleton);
    player.paused = pausado;
    // Zera o relógio: sem isto o primeiro quadro depois da varredura saltaria
    // todo o tempo que ela levou.
    try { player.time.update(); } catch {}
    const caixa = caixaDoPerfil(soma, contadas || 1, inteiro);
    // Mediana e não média: uma pose isolada em que o personagem se estica para
    // um lado não deve mover o eixo do ciclo inteiro.
    if (caixa && centros.length) {
      centros.sort((a, b) => a - b);
      caixa.massaX = centros[centros.length >> 1];
    }
    return caixa;
  }

  // Resolução do canvas. O runtime chama `SceneRenderer.resize(Expand)` em todo
  // `drawFrame` e iguala `canvas.width` ao `clientWidth` — pixel de CSS, sem
  // `devicePixelRatio`. Num celular 2× o personagem saía desenhado em 340×300 e
  // esticado para 680×600 físicos: serrilhado. Aqui o backing store e a câmera
  // passam a ter CSS × densidade; o recorte é em coordenadas do mundo e o zoom
  // sai de `canvas.width`, então o enquadramento não muda — só ganha pixels.
  // O teto de 2× segura memória e preenchimento em celular 3× (o ganho
  // visível de 2 para 3 é pequeno; o custo de pixels, 2,25×). Uma troca de
  // densidade (zoom da janela, outro monitor) entra no quadro seguinte, no
  // mesmo contexto, sem criar outro.
  // A MEDIÇÃO continua em pixel de CSS (`medindo`): ela lê os pixels do canvas
  // com limiar de alfa, e numa resolução maior o mesmo rig dava outra moldura
  // (1,7% maior na New Moon Luna). Medida como antes, a moldura — e a guardada
  // no navegador — é a mesma em qualquer tela; o canvas, escondido até ficar
  // pronto, volta à densidade cheia no primeiro quadro visível.
  const TETO_DENSIDADE = 2;
  function densidade(player) {
    if (player && player.medindo) return 1;
    const dpr = Number(window.devicePixelRatio) || 1;
    // Segue a tela: forçar 2× em monitor 1× preenchia quatro vezes mais pixels
    // em cada quadro. Os mipmaps continuam suavizando a redução da textura.
    return Math.min(TETO_DENSIDADE, Math.max(1, dpr));
  }

  // Fixo em 60 quadros por segundo: monitor de 144/165 Hz desenhava 2,4 a 2,75
  // vezes mais que um de 60, e a CPU subia junto. O movimento usa tempo real
  // (time.update no drawFrame), então pular atualizações da tela não muda a
  // velocidade, só quantas poses são desenhadas. Reutiliza o ID do runtime:
  // a pausa cancela o único rAF pendente, seja de desenho ou de espera.
  const INTERVALO_QUADRO = 1000 / 60;
  // O rAF de um monitor de 60 Hz oscila em volta de 16,7 ms; um corte exato
  // pularia quadros ao acaso e cairia para 30 na hora.
  const FOLGA_QUADRO = 2;
  function renderizarAte60(player, dono) {
    const original = player.drawFrame;
    if (typeof original !== "function") return;
    let ultimo = -Infinity;
    const proximoQuadro = agora => {
      const passou = agora - ultimo;
      if (passou < INTERVALO_QUADRO - FOLGA_QUADRO) {
        if (!player.stopRequestAnimationFrame) player.animationFrameId = requestAnimationFrame(proximoQuadro);
        return;
      }
      // Avança em passo fixo, preso à grade de 16,7 ms: a média fecha em 60
      // também em 144 Hz, que alterna 2 e 3 atualizações, e nunca passa disso.
      // Depois de pausa ou engasgo, recomeça a grade daqui.
      ultimo = passou > INTERVALO_QUADRO * 2 ? agora : ultimo + INTERVALO_QUADRO;
      player.drawFrame();
    };
    player.drawFrame = function (proximo = true) {
      if (!proximo) return original.call(this, false);
      if (this.stopRequestAnimationFrame) return;
      if (!dono.caixa.isConnected) { desmontar(dono); return; }
      this.animationFrameId = requestAnimationFrame(proximoQuadro);
      return original.call(this, false);
    };
  }

  // O Spine 3.8 consulta os mesmos atributos/uniformes na GPU a cada desenho.
  // Eles só mudam quando o programa é recompilado, inclusive após restaurar
  // o contexto WebGL. O cache pertence à instância, sem alterar o fornecedor.
  function cacheShader(shader) {
    if (!shader) return;
    for (const metodo of ["getUniformLocation", "getAttributeLocation"]) {
      const original = shader[metodo];
      if (typeof original !== "function") continue;
      let programa = null;
      const locais = new Map();
      shader[metodo] = function (nome) {
        if (programa !== this.program) { programa = this.program; locais.clear(); }
        if (locais.has(nome)) return locais.get(nome);
        const local = original.call(this, nome);
        if (local != null && local !== -1) locais.set(nome, local);
        return local;
      };
    }
  }

  // WebGL2 guarda a configuração dos vértices em um VAO. Evita configurar e
  // desconfigurar todos os atributos para cada lote em cada quadro. WebGL1
  // segue pelo caminho original. Buffers/programa novos invalidam o VAO.
  function cacheVertices(mesh) {
    const gl = mesh?.context?.gl;
    if (!gl?.createVertexArray || !mesh.bind) return;
    const bind = mesh.bind, unbind = mesh.unbind, dispose = mesh.dispose;
    let vao = null, programa = null, vertices = null, indices = null, recuperado = false;
    // Objetos da geração perdida não podem sequer ser deletados depois da
    // restauração: o WebGL os rejeita como inválidos. O contexto já os liberou.
    const perdeuContexto = () => {
      vao = null; programa = vertices = indices = null;
      // Alguns drivers WebKit rejeitam VAOs recriados logo na restauração.
      // Só esta instância recuperada passa a usar a configuração original;
      // o funcionamento normal continua com cache, sem depender do navegador.
      recuperado = true;
    };
    mesh.context.canvas.addEventListener("webglcontextlost", perdeuContexto);
    mesh.bind = function (shader) {
      if (recuperado) return bind.call(this, shader);
      if (!vao || programa !== shader.program || vertices !== this.verticesBuffer || indices !== this.indicesBuffer) {
        if (vao) gl.deleteVertexArray(vao);
        vao = gl.createVertexArray();
        programa = shader.program; vertices = this.verticesBuffer; indices = this.indicesBuffer;
        gl.bindVertexArray(vao); bind.call(this, shader);
      } else gl.bindVertexArray(vao);
    };
    mesh.unbind = function (shader) {
      if (recuperado) return unbind.call(this, shader);
      gl.bindVertexArray(null);
    };
    mesh.dispose = function () {
      mesh.context.canvas.removeEventListener("webglcontextlost", perdeuContexto);
      if (vao) gl.deleteVertexArray(vao);
      vao = null;
      return dispose.call(this);
    };
  }

  // Rigs que trazem o cenário inteiro da ilustração (sala, pilares, piso).
  // O enquadramento mede o que está desenhado, então o cenário opaco fazia a
  // personagem encolher para ele caber: a Cecília Coelhinha Maid saía bem
  // menor que os outros. O próprio jogo pendura esse cenário em ossos
  // `hide_*`. Ele some só na MEDIÇÃO: o tamanho sai da personagem, como em
  // todo herói, e o cenário continua desenhado em volta dela (o Taka quer a
  // arte inteira, não só o boneco). Só para os rigs desta lista: em outros 86
  // há `hide_*` também, mas é efeito translúcido que não atrapalha a medida
  // (e num deles é parte do braço).
  const MEDIR_SEM_CENARIO = new Set(["c5002"]);
  function slotsDeCenario(skeleton) {
    const saida = new Set();
    for (const slot of skeleton.slots) {
      for (let osso = slot.bone; osso; osso = osso.parent) {
        if (/^hide/i.test(osso.data?.name || "")) { saida.add(slot); break; }
      }
    }
    return saida;
  }

  function otimizarRenderizador(player, rig = "") {
    const cena = player.sceneRenderer;
    if (!cena) return;
    cacheShader(cena.batcherShader); cacheShader(cena.shapesShader);
    cacheVertices(cena.batcher?.mesh); cacheVertices(cena.shapes?.mesh);
    // A linha de tempo está escondida. Alterar sua largura a cada quadro
    // invalidava estilos/layout sem oferecer nenhum controle ao visitante.
    if (!player.config.showControls && player.timelineSlider) player.timelineSlider.setValue = () => {};
    const debug = cena.drawSkeletonDebug;
    cena.drawSkeletonDebug = function (...args) {
      if (Object.values(player.config.debug || {}).some(Boolean)) return debug.apply(this, args);
    };
    const renderer = cena.skeletonRenderer;
    if (!renderer?.draw) return;
    const draw = renderer.draw, ocultos = [];
    const separaCenario = MEDIR_SEM_CENARIO.has(rig);
    let cenario = null;
    renderer.draw = function (batcher, skeleton, ...args) {
      const semCenario = separaCenario && player.medindo;
      if (semCenario && (!cenario || cenario.dono !== skeleton)) {
        cenario = slotsDeCenario(skeleton); cenario.dono = skeleton;
      }
      // Rigs trazem dezenas de efeitos com alfa ZERO. O runtime calculava e
      // enviava todos os seus vértices. Omite só as imagens totalmente
      // transparentes durante o desenho; clipping e slots de fim permanecem.
      // Não usa setAttachment: ele apagaria a deformação da malha. A animação
      // continua atualizando todos os anexos normalmente, fora desta chamada.
      ocultos.length = 0;
      for (const slot of skeleton.drawOrder) {
        const a = slot.attachment;
        if (a && semCenario && cenario.has(slot)) { ocultos.push(slot, a); slot.attachment = null; continue; }
        if (a && (slot.color.a === 0 || a.color?.a === 0)
            && (a instanceof window.spine.RegionAttachment || a instanceof window.spine.MeshAttachment)) {
          ocultos.push(slot, a); slot.attachment = null;
        }
      }
      try { return draw.call(this, batcher, skeleton, ...args); }
      finally {
        for (let i = 0; i < ocultos.length; i += 2) ocultos[i].attachment = ocultos[i + 1];
        ocultos.length = 0;
      }
    };
  }
  function nitidez(player) {
    const cena = player && player.sceneRenderer;
    const expandir = window.spine?.webgl?.ResizeMode?.Expand;
    if (!cena || typeof cena.resize !== "function" || cena.resize.nitido || expandir === undefined) return;
    const original = cena.resize;
    const resize = function (modo) {
      if (modo !== expandir) return original.call(this, modo);  // o player só usa Expand
      const canvas = this.canvas, escala = densidade(player);
      // Painel escondido mede 0: fica 0, como no runtime, para a medição
      // recusar em vez de enquadrar um canvas de 1 pixel.
      const largura = Math.round(canvas.clientWidth * escala), altura = Math.round(canvas.clientHeight * escala);
      const mudou = canvas.width !== largura || canvas.height !== altura;
      if (mudou) { canvas.width = largura; canvas.height = altura; }
      // A câmera já é atualizada por SceneRenderer.begin. Só muda o viewport
      // quando necessário; não envia o mesmo comando WebGL a cada quadro.
      if (mudou || this.camera.viewportWidth !== largura || this.camera.viewportHeight !== altura) {
        this.context.gl.viewport(0, 0, largura, altura);
        this.camera.setViewport(largura, altura);
      }
    };
    resize.nitido = true;
    cena.resize = resize;
  }

  // Mipmaps nas texturas do rig. O `.atlas` pede `Linear,Linear`, e o palco
  // desenha o personagem ~3x menor que a textura (Haru: 2036x1476 num cartão
  // de 530 px): sem mipmap cada pixel da tela pula vários da textura, e o
  // contorno e o cabelo saíam serrilhados e cintilando — o motivo de a pose
  // parada do e7codex, que o navegador reduz com filtro bom, parecer mais
  // bonita (31/10/2026). Só no WebGL2, que aceita mipmap em textura de
  // tamanho qualquer; no WebGL1 o `generateMipmap` falharia nessas texturas.
  // Com `useMipMaps` ligado, uma perda de contexto refaz os mipmaps sozinha.
  function mipmaps() {
    const Textura = window.spine?.webgl?.GLTexture;
    if (!Textura || Textura.prototype.setFilters.comMipmap) return;
    const original = Textura.prototype.setFilters;
    const setFilters = function (min, mag) {
      const gl = this.context.gl;
      if (min === gl.LINEAR && window.WebGL2RenderingContext && gl instanceof WebGL2RenderingContext) {
        this.bind(); gl.generateMipmap(gl.TEXTURE_2D);
        this.useMipMaps = true; min = gl.LINEAR_MIPMAP_LINEAR;
      }
      return original.call(this, min, mag);
    };
    setFilters.comMipmap = true;
    Textura.prototype.setFilters = setFilters;
  }

  // Câmera de medição: o recorte de partida é a caixa da exportação, e o que o
  // rig desenha fora dela — a sombra no chão, que fica abaixo do zero, onde
  // ficam os pés — o canvas já corta antes de eu medir. Medindo assim, o corte
  // final herdava o corte do canvas e o pé continuava raspado na borda. Afasta
  // a câmera antes de varrer para que nada fique de fora da conta.
  const FOLGA_MEDICAO = 1.5;
  function afastar(player) {
    const v = player.currentViewport;
    const largura = (v.width + v.padLeft + v.padRight) * FOLGA_MEDICAO;
    const altura = (v.height + v.padBottom + v.padTop) * FOLGA_MEDICAO;
    const centroX = v.x - v.padLeft + (v.width + v.padLeft + v.padRight) / 2;
    const centroY = v.y - v.padBottom + (v.height + v.padBottom + v.padTop) / 2;
    const quadro = {x: centroX - largura / 2, y: centroY - altura / 2, width: largura, height: altura,
                    padLeft: 0, padRight: 0, padTop: 0, padBottom: 0};
    player.previousViewport = quadro;
    player.currentViewport = quadro;
  }

  // Primeira visita: mede sem mostrar o canvas. Cancelar ao trocar de herói
  // também cancela o quadro pendente, para nenhuma resposta antiga alterar o
  // novo palco.
  function reenquadrar(player, aoTerminar, inteiro = false, quadroAmplo = null) {
    let frame = requestAnimationFrame(() => {
      // A tela de carregamento do runtime se despede com um retângulo preto por
      // cima do canvas inteiro. Encerrada à força, a medição enxerga só o rig —
      // e ninguém perde nada, porque o canvas fica escondido até ficar pronto.
      try { player.loadingScreen.fadeOut = 1e3; } catch {}
      frame = requestAnimationFrame(() => {
        if (![...palcos].some(d => d.player === player)) return;
        let caixa = null, corpo = null;
        player.medindo = true;  // pixel de CSS na medição; ver `densidade`
        try {
          afastar(player);
          // Mede primeiro com a câmera anterior para preservar exatamente a
          // referência de tamanho; depois mede a extensão completa das armas.
          corpo = quadroAmplo ? varrerIdle(player) : null;
          if (quadroAmplo) {
            player.previousViewport = player.currentViewport = {...quadroAmplo,
              padLeft:0, padRight:0, padTop:0, padBottom:0};
            afastar(player);
          }
          caixa = varrerIdle(player, inteiro);
          // Uma medição já recortada nunca pode determinar a câmera final.
          // Afasta de novo se o desenho ainda encostar na borda da amostra.
          for (let tentativa = 0; inteiro && caixa?.tocouBorda && tentativa < 4; tentativa++) {
            afastar(player); caixa = varrerIdle(player, true);
          }
        } finally { player.medindo = false; }
        if (caixa && caixaValida(corpo)) caixa.corpo = corpo;
        aoTerminar(caixa);
      });
    });
    return () => cancelAnimationFrame(frame);
  }

  // Recorte do rig que vai para a tela.
  //
  // Deixar o runtime medir sozinho dá a caixa da ANIMAÇÃO, e estes rigs têm
  // dezenas de slots de efeito longe do corpo (a Yufine Abissal tem 152 slots,
  // com "fx/" e "egoParticle" espalhados): o personagem sairia do tamanho de um
  // polegar no meio do vazio. A caixa gravada na exportação enquadra bem melhor.
  //
  // Dois ajustes em cima dela. O canto vem zerado nos 453 rigs, então o `x`
  // gravado não diz onde a caixa começa — mas a raiz destes esqueletos fica nos
  // pés, no meio, então ela vai de -largura/2 a +largura/2; com o zero cru o
  // personagem renderiza encostado na borda esquerda. E quando a caixa é muito
  // mais larga que alta (a Senya Noiva do Dragão exporta 4975×1435, por causa
  // das asas), aperta-se a largura em volta do centro: o que fica de fora é
  // efeito, e sem isso o personagem encolhe para caber numa tarja.
  const ASPECTO_MAXIMO = 0.8;
  function enquadrar(dados, inteiro = false) {
    if (!dados.largura || !dados.altura) return null;
    const altura = dados.altura;
    const largura = inteiro ? dados.largura : Math.min(dados.largura, altura * ASPECTO_MAXIMO);
    return {x: -largura / 2, y: 0, width: largura, height: altura};
  }

  // `prefixo` nomeia as classes do palco para cada aba manter o próprio CSS:
  // a de Samuh usa `samuh-palco`, a de Builds usa `builds-palco`.
  // `aoPrimeiroQuadro(caixa)` roda com o primeiro quadro já desenhado na câmera
  // definitiva e o canvas ainda invisível: é a hora de quem está por baixo (a
  // pose da ficha) se acertar com ele antes de os dois se fundirem.
  // `aguardar` é uma promessa que segura o download do rig (esqueleto e
  // textura, de 0,5 a 1,5 MB). A ficha entrega a da pose: num celular a pose
  // dividia a banda com ele e chegava 2 s mais tarde. O runtime não espera.
  function montar({codigo, arte: urlArte, nome, prefixo, semArte, rig: rigPedido, inteiro = false, expandir = null,
                   aoPrimeiroQuadro = null, aguardar = null}) {
    const caixa = el("div", prefixo);
    const rig = rigPedido || rigDe(codigo);
    if (rig) caixa.dataset.rig = rig;
    // `semArte` é para quem já desenha o próprio retrato atrás do palco — a
    // ficha da aba Builds mostra a pose com zoom e reserva própria, e uma
    // segunda cópia aqui só taparia aquela.
    function arteEstatica() {
      caixa.replaceChildren(); caixa.dataset.estado="estatico";
      caixa.setAttribute("aria-busy","false");
      if (semArte) return;
      const arte=el("img", prefixo + "-arte");
      arte.src=urlArte || ""; arte.alt=nome || ""; arte.decoding="async";
      arte.onerror=() => { arte.style.visibility="hidden"; };
      caixa.append(arte);
    }
    // Retrato apenas se não existe animação, ou se o carregamento falhou.
    // Não é mais um pôster provisório com outro tamanho e outra pose.
    if (!rig) { arteEstatica(); return caixa; }
    caixa.dataset.estado="carregando"; caixa.setAttribute("aria-busy","true");
    const estado=el("span", prefixo + "-carregando", texto("Carregando animação…","Loading animation…"));
    estado.setAttribute("role","status");
    const tela = el("div", prefixo + "-tela");
    const expansao = inteiro && expandir ? {palco:caixa, tela, limite:expandir} : null;
    tela.setAttribute("aria-hidden","true");
    caixa.append(estado,tela);
    const dados = manifesto.rigs[rig] || {};
    // O palco tem o mesmo formato para todo mundo: é o que faz cada personagem
    // aparecer no mesmo lugar da tela, em vez de subir e descer conforme o rig.
    const quadro = enquadrar(dados, inteiro && !expansao);
    const dono={player:null,rig,caixa,pronto:false,intersectando:true,pausado:false,arteEstatica};
    // O palco que sai pelo teto perde o contexto WebGL: sem trocar pela arte
    // estática ele ficava em branco, ou preso em "Carregando animação…" se
    // ainda não tinha terminado. É o mesmo retrato de quando o rig falha.
    while (palcos.size >= TETO_PALCOS) {
      const velho = palcos.values().next().value;
      desmontar(velho);
      velho.arteEstatica?.();
    }
    palcos.add(dono);
    const atual=() => palcos.has(dono) && caixa.isConnected;
    const falhou=() => {
      if (!atual()) return;
      // Uma falha no visualizador não pode destruir o palco do cartão atrás.
      destruir(caixa); arteEstatica();
    };
    // O prazo de 20 s só corre com a aba à vista. Em segundo plano o navegador
    // segura o requestAnimationFrame, e é dentro dele que o rig termina de
    // carregar: contar o tempo ali trocava o personagem pela arte parada, para
    // sempre, em toda ficha aberta numa aba de fundo. Escondida, a aba não
    // desenha nada (o custo continua zero); ao voltar, o prazo recomeça.
    dono.prazo=() => {
      clearTimeout(dono.timeout);
      dono.timeout=document.hidden ? null : setTimeout(falhou,20000);
    };
    document.addEventListener("visibilitychange",dono.prazo);
    dono.prazo();
    Promise.all([carregarSpine(), Promise.resolve(aguardar).catch(() => {})]).then(([pronto]) => {
      if (!atual()) return;
      if (!pronto) { falhou(); return; }
      const anims = dados.animacoes || [];
      const idle = anims.find(a => a === "idle") || anims.find(a => a.indexOf("idle") === 0) || anims[0];
      if (!idle) { falhou(); return; }
      const enquadramento = quadro || {};
      const chave=chaveQuadro(rig,caixa,inteiro,!!expansao), salvo=cacheQuadros().get(chave);
      const exibir=caixaMedida => {
        if (!atual()) return;
        if (!caixaValida(caixaMedida)) { falhou(); return; }
        dono.quadro=caixaMedida;
        aplicarQuadro(dono.player,caixaMedida,inteiro,expansao);
        // Desenha com a câmera definitiva ANTES de tornar o canvas visível.
        // Mudar só a classe neste ponto mostrava um quadro ainda pequeno.
        const frame=requestAnimationFrame(() => {
          if (!atual()) return;
          dono.player.drawFrame(false);
          try { aoPrimeiroQuadro?.(caixa); } catch {}
          dono.pronto=true; caixa.dataset.estado="pronto";
          caixa.dataset.enquadramento=salvo ? "cache" : "medido";
          caixa.setAttribute("aria-busy","false"); estado.remove();
          caixa.classList.add(prefixo + "-vivo");
          if (!salvo) guardarQuadro(chaveQuadro(rig,caixa,inteiro,!!expansao),caixaMedida);
          dono.visibilidade();
          dono.resize=new ResizeObserver(() => {
            if (!atual() || dono.frameResize) return;
            // Escreve fora da entrega do observer: mudar canvas/expansão dentro
            // dela pode gerar "ResizeObserver loop" no WebKit. Agrupa eventos.
            dono.frameResize=requestAnimationFrame(() => {
              dono.frameResize=null;
              if (!atual()) return;
              aplicarQuadro(dono.player,dono.quadro,inteiro,expansao);
              // Um único redesenho da mesma pose, sem reiniciar o loop pausado.
              if (player.stopRequestAnimationFrame && !document.hidden && dono.intersectando
                  && tela.clientWidth && tela.clientHeight) player.drawFrame(false);
            });
          });
          dono.resize.observe(caixa);
          const limite = expansao && caixa.closest(expansao.limite);
          if (limite) dono.resize.observe(limite);
        });
        dono.cancelar=() => cancelAnimationFrame(frame);
      };
      // `v` é a versão do rig em disco, gravada no manifesto pelo conversor de
      // textura. O /assets fica 30 dias em cache, no navegador e na borda, pela
      // URL: sem ela o .atlas reescrito no mesmo endereço (apontando para o
      // .webp) continuaria velho até lá. A textura não precisa disto — o
      // próprio atlas a cita com `?v=`.
      const endereco = "/assets/spine/" + rig + "/" + rig;
      const versao = dados.v ? "?v=" + encodeURIComponent(dados.v) : "";
      let player;
      try {
        mipmaps();
        player = new window.spine.SpinePlayer(tela, {
          jsonUrl: endereco + ".json" + versao,
          atlasUrl: endereco + ".atlas" + versao,
          animation: idle,
          // A pele "default" destes rigs traz o corpo mas não o rosto: olhos,
          // sobrancelha e boca ficam nas peles de expressão (`normal` é a
          // neutra, presente em 378 dos 384 heróis). Sem escolher uma, o
          // personagem aparece sem olhos. O que a pele não tem, o runtime
          // busca na `default`, então o corpo continua completo.
          skin: (dados.peles || []).indexOf("normal") >= 0 ? "normal" : undefined,
          backgroundColor: "#00000000",
          alpha: true,
          premultipliedAlpha: true,
          showControls: false,
          viewport: Object.assign({padLeft:"3%", padRight:"3%", padTop:"3%", padBottom:"3%",
                                   debugRender:false, transitionTime:0}, enquadramento),
          success: p => {
            if (!atual()) { p.stopRendering(); return; }
            clearTimeout(dono.timeout);
            document.removeEventListener("visibilitychange",dono.prazo);
            dono.player=p;
            // Também no cache: sem o loop, a tela de loading não iria sumir.
            try { p.loadingScreen.fadeOut = 1e3; } catch {}
            p.paused = pausaGlobal || dono.pausado;
            // Com moldura em cache e pausa salva, drawFrame não aplica o idle
            // sozinho. Evita mostrar a pose de montagem do esqueleto.
            if (p.paused) p.animationState?.apply?.(p.skeleton);
            if (salvo) exibir(salvo);
            else dono.cancelar=reenquadrar(p,exibir,inteiro,expansao ? enquadrar(dados,true) : null);
          },
          error: falhou,
        });
      } catch { falhou(); return; }
      // Antes do primeiro quadro, que o runtime só pede no próximo rAF.
      nitidez(player);
      otimizarRenderizador(player, rig);
      renderizarAte60(player, dono);
      if (!atual()) { player.stopRendering(); return; }
      dono.player=player;
      dono.visibilidade=() => {
        if (!atual()) return;
        // Termina a calibração mesmo se a ficha estiver abaixo da dobra.
        const visivel=!document.hidden && (!dono.pronto
          || (emPrimeiroPlano() && !pausaGlobal && !dono.pausado && dono.intersectando));
        if (dono.pronto) player.paused = !visivel;
        visivel ? player.startRendering() : player.stopRendering();
      };
      document.addEventListener("visibilitychange",dono.visibilidade);
      // Painel escondido (outra aba) ou rolado para fora: parar de desenhar. O
      // observador pega os dois casos, `display:none` inclusive.
      dono.observador = new IntersectionObserver(entradas => {
        for (const entrada of entradas) {
          dono.intersectando=entrada.isIntersecting; dono.visibilidade();
        }
      }, {threshold:0});
      dono.observador.observe(tela);
    });
    return caixa;
  }

  // Adianta manifesto e runtime enquanto o visitante ainda lê a lista: quando
  // ele abre um personagem, só falta o rig.
  function preparar() {
    return Promise.all([carregarManifesto(), carregarSpine()]).then(([, ok]) => !!ok);
  }

  // Congela o palco sem desmontar. O canvas guarda o último quadro desenhado
  // (`preserveDrawingBuffer`), então o personagem continua no lugar e no tamanho
  // em que estava — nada de trocar por um retrato de outro tamanho e voltar.
  function pausar(caixa) { const dono = donoDe(caixa); if (dono) { dono.pausado = true; dono.visibilidade?.(); } }
  function retomar(caixa) { const dono = donoDe(caixa); if (dono) { dono.pausado = false; dono.visibilidade?.(); } }

  window.PalcoSpine = {preparar, carregarManifesto, rigDe, skinsDe, montar, destruir, pausar, retomar,
    pausarTodas, animacoesPausadas: () => pausaGlobal, VERSAO};
})();
