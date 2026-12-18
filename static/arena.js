/* Presentation for the player and meta workspaces. Data and requests stay in public.js. */
window.ArenaUI = (() => {
  const $ = id => document.getElementById(id);
  const tr = (pt, en) => window.idioma === "en" ? en : pt;
  const number = value => Number(value || 0).toLocaleString(window.idioma === "en" ? "en-US" : "pt-BR");
  const percent = value => Number.isFinite(Number(value)) ? Number(value).toLocaleString(window.idioma === "en" ? "en-US" : "pt-BR", {minimumFractionDigits:1,maximumFractionDigits:1}) + "%" : "—";
  // Nome para exibir, no idioma do site. O catálogo que chega com o jogador e
  // com o meta traz só o nome em inglês; a tradução mora no catálogo do Builds,
  // via `nomeHeroiPorCodigo` do public.js. Este arquivo carrega antes dele, por
  // isso a busca é feita na hora de desenhar, com o nome em inglês de reserva.
  const heroName = (code, fallback) =>
    (window.nomeHeroiPorCodigo ? window.nomeHeroiPorCodigo(code, fallback) : fallback) || code || "";
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function icon(name) {
    const paths = {
      overview: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
      heroes: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 4a4 4 0 0 1 0 8M22 21v-2a4 4 0 0 0-3-3.87M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
      draft: 'M12 3 3 7v5c0 5 9 10 9 10s9-5 9-10V7zM8 16l8-8',
      matches: 'M7 3h10v4H7zM7 5H4v16h16V5h-3M8 12h8M8 16h5',
      allies: 'M8 12h8M12 8v8M7 3h10l4 9-4 9H7l-4-9z',
      counters: 'm4 3 16 17M3 3l1 5 4-4zM3 18l3 3M5 16l3 3M20 3 4 19M21 3l-1 5-4-4zM21 18l-3 3M19 16l-3 3',
      builds: 'm12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5'
    };
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor'); svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', paths[name] || paths.heroes); svg.append(path);
    return svg;
  }
  const photo = (url, cls) => {
    const img = el("img", cls);
    img.alt = "";
    img.src = url;
    img.loading = "lazy";
    img.onerror = () => img.remove();
    return img;
  };
  const state = {player: "", hero: "", rta: "overview", explorer: "overview"};
  // These poses need extra lift in the short spotlight cards; other heroes
  // keep their existing framing, including Perfumer Byblis.
  const centroVerticalDestaque = {c2185: .34, c1183: .37, c2131: .42, c2188: .42};
  // Ajuste de tamanho para a figura ficar como as outras no cartão (a Yufina
  // Coelhinha Mafiosa é a referência). A pose da Psyche tem asas enormes e a
  // figura sai pequena; a da Yul Ha Enfermeira é uma ilustração com a sala
  // atrás, e mais perto que 1,5 o rosto estourava o cartão.
  const escalaDestaque = {c2131: 1.5, c2188: 1.6};
  let mediaRequest, focusRequest;
  // Sucesso fica em cache; falha não. Guardar o `null` de uma queda de rede
  // deixava as artes sem pose/enquadramento até recarregar a página — agora a
  // próxima arte que precisar do arquivo tenta de novo.
  function jsonSemGuardarFalha(url, esquecer) {
    return fetch(url).then(r => r.ok ? r.json() : null).catch(() => null).then(dados => {
      if (dados == null) esquecer();
      return dados;
    });
  }

  /* Anchor the visible face, not the edges of the exported canvas. A clipped
     frame allows positive headroom for poses that start at the image's top.
     The inspected coordinates refer to the local pose, never the small icon. */
  const enquadrados = new Set();
  function limparFoco(img) {
    for (const item of enquadrados) {
      if (item.img === img || !item.img.isConnected) {
        item.observer.disconnect(); item.img.removeEventListener("load", item.aplicar);
        enquadrados.delete(item);
      }
    }
  }
  function enquadrarArte(img, rosto, alvo) {
    const destaque = img.closest(".arena-spotlight");
    if (destaque) {
      const w = destaque.clientWidth, h = destaque.clientHeight;
      if (!w || !h || !img.naturalWidth || !img.naturalHeight) return;
      const foco = typeof rosto === "number" ? {x:50,y:rosto} : rosto;
      // Keep the face centered in the artwork area. Exported poses have
      // different headroom (ears, hair, scenery), so their top edge is not an anchor.
      const height = h * 1.95 * (escalaDestaque[destaque.dataset.code] ?? 1);
      const width = height * img.naturalWidth / img.naturalHeight;
      img.style.width = width + "px"; img.style.height = height + "px";
      img.style.left = (w * .78 - width * foco.x / 100) + "px";
      const centroY = centroVerticalDestaque[destaque.dataset.code] ?? .48;
      img.style.top = (h * centroY - height * foco.y / 100) + "px";
      img.style.right = "auto";
      img.style.transformOrigin = `${foco.x}% ${foco.y}%`;
      img.dataset.framed = "true";
      img.classList.remove("arena-art-loading");
      return;
    }
    const frame = img.closest(".arena-hero-art");
    if (frame) {
      const w = frame.clientWidth, h = frame.clientHeight;
      if (!w || !h || !img.naturalWidth || !img.naturalHeight) return;
      const focus = typeof rosto === "number" ? {x:50,y:rosto,zoom:1} : rosto;
      // A close portrait, like the Builds cards, with the face kept in the frame.
      const scale = (Math.min(h, 196) / 196) * (700 / img.naturalWidth) * (focus.zoom || 1);
      const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
      img.style.width = width + "px"; img.style.height = height + "px";
      img.style.left = (w * .60 - width * focus.x / 100) + "px";
      img.style.top = (h * .48 - height * focus.y / 100) + "px";
      img.style.objectPosition = "";
      img.dataset.framed = "true";
      img.classList.remove("arena-art-loading");
      return;
    }
    const caixa = img.getBoundingClientRect();
    const [lg, at] = [img.naturalWidth, img.naturalHeight];
    if (!caixa.width || !caixa.height || !lg || !at) return;
    img.classList.remove("arena-art-loading");
    const escala = Math.max(caixa.width / lg, caixa.height / at);
    const sobra = at * escala - caixa.height;
    if (sobra <= 0.5) { img.style.objectPosition = ""; return; }
    const faixa = caixa.height / escala;          // fatia visível da arte, em px da imagem
    const topo = (rosto / 100) * at - alvo * faixa;
    const y = Math.min(1, Math.max(0, topo * escala / sobra));
    img.style.objectPosition = "50% " + (y * 100).toFixed(1) + "%";
  }
  function focarArte(img, code) {
    // Cabeçalhos e destaques usam a posição do rosto da pose local.
    const rta = img.classList.contains("arena-character");
    if (!rta && !img.classList.contains("arte") && !img.classList.contains("arena-spotlight-art")) return;
    const alvo = rta ? 0.26 : 0.30;
    const source = img.src;
    focusRequest ||= jsonSemGuardarFalha("/static/art-focus.json?v=20261218-psyche", () => { focusRequest = null; });
    focusRequest.then(dados => {
      if (img.src !== source || !img.isConnected) return;
      const rosto = (!rta && dados?.enquadramentos?.[code]) || dados?.rostos?.[code];
      if (rosto == null) { img.classList.remove("arena-art-loading"); return; }
      limparFoco(img);
      const aplicar = () => {
        if (img.src === source && img.complete && img.naturalWidth) enquadrarArte(img, rosto, alvo);
      };
      img.addEventListener("load", aplicar, {once: true}); aplicar();
      const observer = new ResizeObserver(aplicar);
      observer.observe(img.closest(".arena-hero-art, .arena-spotlight") || img);
      enquadrados.add({img, aplicar, observer});
    });
  }
  let reenquadre;
  addEventListener("resize", () => {
    clearTimeout(reenquadre);
    reenquadre = setTimeout(() => {
      limparFoco();
      for (const item of enquadrados) item.aplicar();
    }, 150);
  });

  function enhanceArt(img, code) {
    if (!code) return;
    limparFoco();
    const frame = img.closest(".arena-hero-art");
    // Escondida até o enquadramento final: a arte do catálogo, a pose que
    // entra no lugar e o recorte no rosto têm tamanhos diferentes, e a troca
    // aparecia como um pulo de imagem a cada abertura do Explorador.
    img.classList.add("arena-art-loading");
    setTimeout(() => img.classList.remove("arena-art-loading"), 2500);   // nunca some de vez
    // The catalog art is a tiny face crop. Reuse the locally mirrored full poses.
    mediaRequest ||= jsonSemGuardarFalha(window.DADOS_URL?.midias || "/static/builds-media.json", () => { mediaRequest = null; });
    mediaRequest.then(media => {
      const pose = media?.herois?.[code];
      const source = frame ? pose?.pose_local || pose?.pose_local_1x : pose?.pose_local_1x || pose?.pose_local;
      if (!source) { img.classList.remove("arena-art-loading"); if (frame) frame.hidden = true; return; }
      const fallback = img.src;
      // The catalog fallback is already a face crop, so it must not keep the pose framing.
      img.onerror = () => {
        img.onerror = () => img.remove();
        limparFoco(img);
        if (frame) frame.hidden = true;
        for (const property of ["objectPosition", "width", "height", "left", "top", "right", "transformOrigin"]) img.style[property] = "";
        delete img.dataset.framed; img.classList.remove("arena-art-loading"); img.src = fallback;
      };
      img.src = source;
      focarArte(img, code);
    });
  }
  let rtaPanels;
  let selectRta;

  function navigation(parent, groups, key, prefix) {
    parent.querySelector(":scope > .arena-tabs")?.remove();
    const nav = el("div", "arena-tabs");
    nav.setAttribute("role", "tablist");
    nav.setAttribute("aria-label", tr("Seções da análise", "Analysis sections"));
    const activate = (id, focus = false) => {
      state[key] = id;
      for (const group of groups) {
        const selected = group.id === id;
        if (selected && group.build) {
          const cards = group.build(); group.build = null;
          if (cards.length) group.panel.append(...cards);
          else group.panel.append(el("p", "arena-muted", tr("Sem dados nesta seção para o recorte atual.", "No data in this section for the current filter.")));
        }
        group.panel.classList.toggle("arena-hidden", !selected);
        group.button.setAttribute("aria-selected", String(selected));
        group.button.tabIndex = selected ? 0 : -1;
        if (focus && selected) group.button.focus();
      }
    };
    groups.forEach((group, i) => {
      const button = el("button", "arena-tab");
      const glyph = el("span", "arena-tab-icon"); glyph.append(icon(group.id));
      const text = el("span", "arena-tab-copy");
      const descriptions = key === "rta" ? {
        overview: tr("Resumo do desempenho", "Performance at a glance"), heroes: tr("Pool e adversários", "Your pool & opponents"),
        draft: tr("Prebans e banimentos", "Prebans & final bans"), matches: tr("Histórico e detalhes", "History & match details")
      } : {
        overview: tr("Picks e evolução", "Picks & trends"), allies: tr("Aliados e composições", "Allies & team comps"),
        counters: tr("Respostas ao draft", "Draft responses"), builds: tr("Equipamentos usados", "Gear in use"),
        players: tr("Quem utiliza", "Who plays this hero"), matches: tr("Histórico de uso", "Match history")
      };
      text.append(el("strong", "arena-tab-label", group.label), el("small", "arena-tab-description", descriptions[group.id]));
      button.append(glyph, text);
      button.type = "button";
      button.id = prefix + "-tab-" + group.id;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-controls", prefix + "-panel-" + group.id);
      group.panel.id = prefix + "-panel-" + group.id;
      group.panel.setAttribute("role", "tabpanel");
      group.panel.setAttribute("aria-labelledby", button.id);
      group.panel.tabIndex = 0;
      group.button = button;
      button.onclick = () => activate(group.id);
      button.onkeydown = e => {
        let next;
        if (e.key === "ArrowRight") next = (i + 1) % groups.length;
        if (e.key === "ArrowLeft") next = (i + groups.length - 1) % groups.length;
        if (e.key === "Home") next = 0;
        if (e.key === "End") next = groups.length - 1;
        if (next != null) { e.preventDefault(); activate(groups[next].id, true); }
      };
      nav.append(button);
    });
    parent.insertBefore(nav, groups[0].panel);
    activate(groups.some(g => g.id === state[key]) ? state[key] : groups[0].id);
    return activate;
  }

  function playerState(selected, catalog = []) {
    $("painel-jogador").classList.toggle("arena-player-open", selected);
    $("arena-rta-welcome").classList.toggle("oculto", selected);
    const art = document.querySelector(".arena-rta-art");
    if (!art.querySelector("img") && catalog.length) {
      const hero = catalog.find(h => h.nome === "Conqueror Lilias") || catalog.find(h => h.arte);
      if (hero?.arte) {
        const img = photo(hero.arte, "arena-character");
        art.prepend(img); enhanceArt(img, hero.codigo);
      }
    }
  }

  function player(data, openHero) {
    if (state.player !== data.player_name) { state.rta = "overview"; state.player = data.player_name; }
    const root = $("jog-conteudo");
    if (!rtaPanels) {
      const section = id => $(id).closest("section");
      rtaPanels = {};
      const members = {
        overview: [$("jog-ranks").closest(".duas"), $("jog-horarios").closest(".duas")],
        heroes: [section("jog-pool"), $("jog-deep"), section("jog-wra")],
        draft: [$("jog-preban-meu").closest(".duas"), $("jog-ban-meu").closest(".duas")],
        matches: [section("jog-partidas")]
      };
      for (const [id, children] of Object.entries(members)) {
        const panel = el("div", "arena-rta-panel");
        panel.append(...children);
        root.append(panel);
        rtaPanels[id] = panel;
      }
    }
    const labels = {
      overview: tr("Visão geral", "Overview"), heroes: tr("Heróis e confrontos", "Heroes & matchups"),
      draft: "Draft & bans", matches: tr("Partidas", "Matches")
    };
    selectRta = navigation(root, Object.entries(rtaPanels).map(([id, panel]) => ({id, panel, label: labels[id]})), "rta", "arena-rta");
    const phases = [
      ["01", tr("Antes do draft", "Before the draft"), tr("Prebans", "Prebans"), tr("Heróis removidos antes das escolhas dos times.", "Heroes removed before either team makes its picks.")],
      ["02", tr("Depois das escolhas", "After the picks"), tr("Banimentos finais", "Final bans"), tr("Heróis retirados dos times antes do combate.", "Heroes removed from the teams before the battle.")]
    ];
    [...rtaPanels.draft.children].forEach((pair, i) => {
      pair.classList.add("arena-draft-stage");
      pair.querySelector(":scope > .arena-phase-heading")?.remove();
      const [n, step, label, description] = phases[i];
      const heading = el("div", "arena-phase-heading");
      const copy = el("div", ""); copy.append(el("span", "arena-kicker", step), el("h3", "", label));
      heading.append(el("span", "arena-phase-number", n), copy, el("p", "", description));
      pair.prepend(heading);
    });
    rtaPanels.overview.querySelector(".arena-player-insights")?.remove();
    const insights = el("div", "arena-player-insights");
    const favorites = el("article", "arena-insight");
    const title = el("div", "arena-insight-title");
    title.append(el("h3", "", tr("Suas escolhas mais frequentes", "Your most frequent picks")), el("span", "", tr("NO RECORTE", "IN THIS SAMPLE")));
    favorites.append(title);
    const top = Object.entries(data.hero_stats || {}).sort((a,b) => b[1].played-a[1].played).slice(0,4);
    for (const [code, stats] of top) {
      const hero = data.catalogo?.herois?.[code] || {nome: code};
      const row = el("button", "arena-favorite");
      row.type = "button";
      if (hero.icone) row.append(photo(hero.icone, ""));
      const name = el("span", "arena-favorite-name");
      name.append(el("strong", "", heroName(code, hero.nome)), el("small", "", number(stats.played) + tr(" partidas", " matches")));
      const rate = el("span", "arena-favorite-rate");
      rate.append(el("strong", "", percent(stats.win_rate)), el("small", "", tr("vitórias", "win rate")));
      row.append(name, rate, el("span", "arena-arrow", "↗"));
      row.onclick = () => { selectRta("heroes"); openHero(code); };
      favorites.append(row);
    }
    if (!top.length) favorites.append(el("p", "arena-muted", tr("Sem escolhas registradas neste recorte.", "No picks recorded in this sample.")));
    insights.append(favorites, recentForm(data.match_history || [], () => selectRta("matches")));
    rtaPanels.overview.prepend(insights);
  }

  const SVG = "http://www.w3.org/2000/svg";
  const svg = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    return node;
  };
  const signed = v => (v > 0 ? "+" : v < 0 ? "−" : "±") + number(Math.abs(v));

  /**
   * "Ritmo recente": as últimas partidas como a curva de pontos da ladder.
   *
   * A versão anterior era uma fileira de letras V/D, da mais recente para a
   * mais antiga, que quebrava em 9 + 1 no cartão e não dizia nem o placar nem
   * para onde o jogador estava indo. Aqui o tempo corre da esquerda para a
   * direita, como em qualquer gráfico, e cada partida é um trecho da curva:
   * sobe em verde quando ganhou, desce em vermelho quando perdeu. Placar, saldo
   * de pontos e sequência atual ficam escritos em cima, para quem não quer ler
   * gráfico nenhum; cada partida embaixo tem a dica de contra quem foi.
   */
  function recentForm(history, openMatches) {
    const card = el("article", "arena-insight arena-recent");
    // `match_history` chega da mais recente para a mais antiga.
    const shown = history.slice(0, 10).reverse();
    const n = shown.length;

    const head = el("div", "arena-recent-head");
    const titles = el("div", "");
    titles.append(el("span", "arena-kicker", tr("RITMO RECENTE", "RECENT FORM")),
      el("h3", "", n ? tr(`Últimas ${n} partidas`, `Last ${n} matches`) : tr("Sem partidas", "No matches")));
    head.append(titles);
    card.append(head);
    if (!n) {
      card.append(el("p", "arena-muted", tr("Nenhuma partida neste recorte.", "No matches in this sample.")));
      return card;
    }

    // A sequência conta no recorte inteiro, não só nas dez da janela: doze
    // vitórias seguidas continuam sendo doze.
    const lastResult = history[0].result;
    let streak = 0;
    for (const m of history) { if (m.result !== lastResult) break; streak++; }
    const wonLast = lastResult === "win";
    const badge = el("span", "arena-recent-streak " + (wonLast ? "is-win" : "is-loss"),
      streak > 1
        ? (wonLast ? tr(`${streak} vitórias seguidas`, `${streak} wins in a row`)
                   : tr(`${streak} derrotas seguidas`, `${streak} losses in a row`))
        : (wonLast ? tr("Venceu a última", "Won the last one") : tr("Perdeu a última", "Lost the last one")));
    head.append(badge);

    const wins = shown.filter(m => m.result === "win").length;
    const net = shown.reduce((s, m) => s + (Number(m.pointChange) || 0), 0);
    // Pontos de antes da primeira partida da janela: é o ponto de partida da
    // curva, e o que torna visível o quanto a primeira delas rendeu.
    const first = shown[0];
    const start = Number(first.points) - (Number(first.pointChange) || 0);
    const end = Number(shown[n - 1].points);
    const hasPoints = Number.isFinite(start) && Number.isFinite(end);

    const score = el("div", "arena-recent-score");
    const wl = el("span", "arena-recent-wl");
    wl.append(el("b", "is-win", number(wins)), el("small", "", tr("V", "W")),
              el("b", "is-loss", number(n - wins)), el("small", "", tr("D", "L")));
    score.append(wl);
    if (hasPoints) {
      const netBox = el("span", "arena-recent-net " + (net > 0 ? "is-win" : net < 0 ? "is-loss" : ""));
      netBox.append(el("b", "", signed(net)), el("small", "", tr(" pontos", " points")));
      netBox.append(el("em", "", `${number(start)} → ${number(end)}`));
      score.append(netBox);
    }
    card.append(score);

    // A curva. Largura lógica fixa e altura proporcional: escala junto com o
    // cartão sem deformar os pontos. Cada partida ocupa uma coluna de mesma
    // largura, e o ponto fica no centro dela — o mesmo centro da pastilha de
    // resultado embaixo, que usa uma grade de n colunas iguais.
    if (hasPoints) {
      const W = 300, H = 86, top = 10, bottom = 10;
      const step = W / n;
      const values = [start, ...shown.map(m => Number(m.points))];
      const lo = Math.min(...values), hi = Math.max(...values);
      const y = v => hi === lo ? H / 2 : top + (hi - v) / (hi - lo) * (H - top - bottom);
      const x = i => i < 0 ? 0 : (i + 0.5) * step;   // -1 é o ponto de partida

      const chart = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "arena-recent-chart", role: "img",
        "aria-label": tr(`Pontos de ${start} para ${end} nas últimas ${n} partidas`,
                         `Points from ${start} to ${end} over the last ${n} matches`) });
      // Linha de referência no ponto de partida: acima dela, o jogador ganhou
      // pontos na janela; abaixo, perdeu.
      chart.append(svg("line", { x1: 0, x2: W, y1: y(start), y2: y(start), class: "arena-recent-base" }));
      shown.forEach((m, i) => {
        chart.append(svg("line", { x1: x(i - 1), y1: y(values[i]), x2: x(i), y2: y(values[i + 1]),
          class: "arena-recent-seg " + (m.result === "win" ? "is-win" : "is-loss") }));
      });
      shown.forEach((m, i) => {
        const dot = svg("circle", { cx: x(i), cy: y(values[i + 1]), r: i === n - 1 ? 5.5 : 3.8,
          class: "arena-recent-dot " + (m.result === "win" ? "is-win" : "is-loss") + (i === n - 1 ? " is-last" : "") });
        const t = svg("title"); t.textContent = matchLabel(m); dot.append(t);
        chart.append(dot);
      });
      card.append(chart);
    }

    const strip = el("div", "arena-recent-strip");
    strip.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
    shown.forEach((m, i) => {
      const win = m.result === "win";
      const pill = el("button", "arena-recent-pill " + (win ? "is-win" : "is-loss") + (i === n - 1 ? " is-last" : ""));
      pill.type = "button";
      pill.title = matchLabel(m);
      pill.setAttribute("aria-label", matchLabel(m));
      pill.append(el("b", "", win ? tr("V", "W") : tr("D", "L")));
      if (Number.isFinite(Number(m.pointChange))) pill.append(el("small", "", signed(Number(m.pointChange))));
      pill.onclick = openMatches;
      strip.append(pill);
    });
    const axis = el("div", "arena-recent-axis");
    axis.append(el("span", "", tr("← mais antiga", "← oldest")), el("span", "", tr("mais recente →", "newest →")));
    card.append(strip, axis);

    const view = el("button", "arena-text-button", tr("Abrir histórico completo →", "Open match history →"));
    view.type = "button"; view.onclick = openMatches;
    card.append(view);
    return card;
  }

  /** "22/09 18:05 · Derrota vs trithduril (Legend) · −8 → 2848". */
  /* O registro oficial manda a hora em UTC ("2026-08-22 19:52:25.0"); a guia
     Jogador e o detalhe da partida mostram em America/Sao_Paulo, e o rótulo
     daqui tem de bater com eles (inclusive o dia: 22h em São Paulo já é o dia
     seguinte em UTC). Sem hora legível, vale o texto cru, como antes. */
  const formatoPartidaSP = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  function partidaEmSaoPaulo(texto) {
    const limpo = texto.trim().replace(" ", "T").replace(/\.\d+$/, "");
    const quando = new Date(/(?:Z|[+-]\d\d:?\d\d)$/i.test(limpo) ? limpo : limpo + "Z");
    if (isNaN(quando)) return null;
    return Object.fromEntries(formatoPartidaSP.formatToParts(quando).map(p => [p.type, p.value]));
  }
  function matchLabel(m) {
    const d = String(m.datetime || m.date || "");
    const sp = d.length >= 16 ? partidaEmSaoPaulo(d) : null;
    const [mes, dia] = sp ? [sp.month, sp.day] : [d.slice(5, 7), d.slice(8, 10)];
    const day = d.length >= 10 ? (window.idioma === "en" ? `${mes}/${dia}` : `${dia}/${mes}`) : d;
    const hour = sp ? ` ${sp.hour}:${sp.minute}` : d.length >= 16 ? " " + d.slice(11, 16) : "";
    const rank = m.opponent?.rank ? ` (${m.opponent.rank.charAt(0).toUpperCase()}${m.opponent.rank.slice(1)})` : "";
    const who = m.opponent?.name ? ` ${tr("vs", "vs")} ${m.opponent.name}${rank}` : "";
    const pts = Number.isFinite(Number(m.pointChange))
      ? ` · ${signed(Number(m.pointChange))}${Number.isFinite(Number(m.points)) ? " → " + number(m.points) : ""}` : "";
    return `${day}${hour} · ${m.result === "win" ? tr("Vitória", "Victory") : tr("Derrota", "Defeat")}${who}${pts}`;
  }

  function bans(box, items, heroFor, emptyText, expanded, onExpanded) {
    box.replaceChildren(); box.classList.add("arena-bans");
    const section = box.closest("section"); section.classList.add("arena-ban-section");
    const enemy = box.id.endsWith("inimigo"); section.classList.toggle("arena-ban-enemy", enemy);
    const header = section.querySelector("header");
    const title = header.querySelector("h3");
    title.textContent = enemy ? tr("Escolhas dos adversários", "Opponent bans") : tr("Escolhas do jogador", "Player bans");
    let glyph = header.querySelector(".arena-ban-emblem");
    if (!glyph) { glyph = el("span", "arena-ban-emblem"); glyph.append(icon(enemy ? "counters" : "draft")); header.prepend(glyph); }
    header.querySelector(".sub").textContent = number(items.length) + tr(" heróis", " heroes");
    if (!items.length) { box.append(el("p", "arena-ban-empty", emptyText)); return; }
    const list = el("ol", "arena-ban-ranking"); list.id = box.id + "-ranking";
    for (const [index, [code, info]] of items.entries()) {
      const hero = heroFor(code);
      const row = el("li", "arena-ban-row" + (index === 0 ? " arena-ban-leader" : ""));
      row.dataset.code = code;
      row.title = tr("Taxa de vitória do jogador com este banimento: ", "Player win rate with this ban: ") + percent(info.win_rate);
      const rank = el("span", "arena-ban-rank", String(index+1).padStart(2,"0")); rank.setAttribute("aria-hidden", "true");
      const portrait = el("span", "arena-ban-portrait");
      const shown = heroName(code, hero.nome);
      portrait.append(hero.icone ? photo(hero.icone, "") : el("span", "", shown.slice(0,1)));
      const identity = el("div", "arena-ban-identity");
      if (index === 0) identity.append(el("span", "arena-ban-top-label", tr("MAIS BANIDO", "MOST BANNED")));
      identity.append(el("strong", "arena-ban-name", shown));
      const bar = el("span", "arena-ban-meter"); bar.setAttribute("aria-hidden", "true");
      const fill = el("i", ""); fill.style.width = Math.min(100,Math.max(0,Number(info.rate)||0)) + "%";
      bar.append(fill); identity.append(bar);
      const count = el("div", "arena-ban-count"); count.append(el("b", "", number(info.count)), el("small", "", tr("vezes", "times")));
      const rate = el("div", "arena-ban-rate"); rate.append(el("b", "", percent(info.rate)), el("small", "", tr("das partidas", "of matches")));
      row.append(rank, portrait, identity, count, rate); list.append(row);
    }
    box.append(list);
    const footer = el("div", "arena-ban-footer");
    footer.append(el("span", "", tr("Frequência nas partidas do recorte", "Frequency in the selected matches")));
    if (items.length > 5) {
      const toggle = el("button", "arena-ban-more"); toggle.type = "button";
      toggle.setAttribute("aria-controls", list.id);
      const apply = () => {
        [...list.children].forEach((row,i)=>{row.hidden=!expanded && i>=5;});
        list.classList.toggle("is-expanded", expanded);
        toggle.textContent = expanded ? tr("Mostrar menos ↑", "Show fewer ↑") : tr("Mostrar todos", "Show all") + ` (${items.length}) ↓`;
        toggle.setAttribute("aria-expanded",String(expanded));
      };
      toggle.onclick = () => { expanded = !expanded; onExpanded(expanded); apply(); if (!expanded) list.scrollTop=0; };
      apply(); footer.append(toggle);
    }
    box.append(footer);
  }

  function index(data, items, catalog, heroes, openHero, query) {
    const metrics = $("arena-exp-metrics"), spotlight = $("arena-exp-spotlight");
    metrics.replaceChildren(); spotlight.replaceChildren();
    $("arena-exp-count").textContent = "";
    if (!data) return;
    for (const [value, label] of [[number(data.partidas), tr("partidas analisadas", "matches analyzed")], [number(data.herois.length), tr("heróis no recorte", "heroes in sample")], [number(data.dias), tr("dias de registro", "days recorded")]]) {
      const metric = el("div", ""); metric.append(el("strong", "", value), el("span", "", label)); metrics.append(metric);
    }
    $("arena-exp-count").textContent = number(items.length) + tr(" heróis", " heroes");
    spotlight.classList.toggle("oculto", Boolean(query?.trim()));
    if (!data.herois.length || query?.trim()) return;
    const heading = el("div", "arena-section-title");
    heading.append(el("h3", "", tr("No centro do meta", "At the heart of the meta")), el("span", "", tr("Os 3 heróis mais escolhidos neste recorte", "The 3 most picked heroes in this sample")));
    const cards = el("div", "arena-spotlight-grid");
    [...data.herois].sort((a,b)=>b.partidas-a.partidas).slice(0,3).forEach((h,i) => {
      const info = catalog[h.codigo] || {};
      const meta = heroes.find(x=>x.codigo===h.codigo) || {};
      const card = el("button", "arena-spotlight"); card.type = "button";
      card.dataset.code = h.codigo;
      if (meta.arte || info.icone) {
        const img = photo(meta.arte || info.icone, "arena-spotlight-art");
        card.append(img); enhanceArt(img, h.codigo);
      }
      const content = el("span", "arena-spotlight-content");
      content.append(el("span", "arena-kicker", "0" + (i+1) + tr(" / MAIS ESCOLHIDO", " / MOST PICKED")), el("strong", "arena-spotlight-name", heroName(h.codigo, info.nome)));
      const stats = el("span", "arena-spotlight-stats");
      for (const [value,label] of [[number(h.partidas),tr("drafts", "drafts")],[percent(h.pick_rate),tr("escolhas", "pick rate")],[percent(h.win_rate),tr("vitórias", "win rate")]]) {
        const stat = el("span", ""); stat.append(el("b", "", value), el("small", "", label)); stats.append(stat);
      }
      content.append(stats); card.append(content, el("span", "arena-spotlight-arrow", "↗"));
      card.onclick = () => openHero(h.codigo);
      cards.append(card);
    });
    spotlight.append(heading,cards);
  }

  function detail(code, grid, sections) {
    const portrait = $("exp-conteudo").querySelector(".exp-topo .arte");
    if (portrait) {
      const frame = el("div", "arena-hero-art"); frame.setAttribute("aria-hidden", "true");
      portrait.replaceWith(frame); frame.append(portrait);
      enhanceArt(portrait, code);
    }
    if (state.hero !== code) { state.explorer = "overview"; state.hero = code; }
    const labels = {
      overview: tr("Visão geral", "Overview"), allies: tr("Sinergias", "Synergies"),
      counters: tr("Confrontos e bans", "Matchups & bans"), builds: "Builds",
      players: tr("Jogadores", "Players"), matches: tr("Partidas", "Matches")
    };
    const groups = [];
    grid.className = "arena-detail-panels";
    for (const [id, label] of Object.entries(labels)) {
      const section = sections.find(s => s.id === id);
      if (!section) continue;
      const panel = el("div", "exp-grade"); grid.append(panel);
      groups.push({id, label, panel, build: section.montar});   // montado na primeira ativação
    }
    if (groups.length) navigation(grid, groups, "explorer", "arena-exp");
    detailState(true);
  }
  function detailState(open) {
    const page = $("painel-explorador"), filters = $("lateral-explorador");
    if (open && !page.classList.contains("arena-hero-open")) filters.classList.add("arena-filter-collapsed");
    if (!open) filters.classList.remove("arena-filter-collapsed");
    page.classList.toggle("arena-hero-open", open);
    let toggle = filters.querySelector(".arena-filter-toggle");
    if (!toggle) {
      toggle = el("button", "arena-filter-toggle"); toggle.type = "button";
      filters.querySelector(".exp-filtros-grid").id = "arena-exp-filter-fields";
      toggle.setAttribute("aria-controls", "arena-exp-filter-fields");
      toggle.onclick = () => {
        filters.classList.toggle("arena-filter-collapsed");
        toggle.setAttribute("aria-expanded", String(!filters.classList.contains("arena-filter-collapsed")));
      };
      filters.prepend(toggle);
    }
    toggle.setAttribute("aria-expanded", String(!filters.classList.contains("arena-filter-collapsed")));
    const sample = ["exp-liga", "exp-temporada", "exp-periodo"].map(id => $(id).selectedOptions[0]?.textContent).filter(Boolean).join(" · ");
    toggle.replaceChildren(el("strong", "", tr("Filtros", "Filters")), el("span", "arena-filter-sample", sample), el("span", "arena-filter-chevron", "⌄"));
  }

  let pending = 0;
  function loading() {
    const page = $("painel-explorador");
    let status = $("arena-exp-loading");
    if (!status) {
      status = el("div", "arena-loading"); status.id = "arena-exp-loading";
      status.setAttribute("role", "status");
      $("lateral-explorador").after(status);
    }
    status.replaceChildren(el("span", "spin"), el("span", "", tr("Carregando análise…", "Loading analysis…")));
    status.hidden = false; pending++;
    page.setAttribute("aria-busy", "true");
    return () => { if (--pending === 0) { status.hidden = true; page.setAttribute("aria-busy", "false"); } };
  }
  return {player, playerState, index, detail, detailState, loading, bans};
})();
