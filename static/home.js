/* Home presentation uses the shared catalog, language and hash navigation. */
(() => {
  'use strict';
  const root = document.querySelector('#boas-vindas.home');
  if (!root) return;
  const input = root.querySelector('#home-hero-search');
  const results = root.querySelector('#home-search-results');
  const grid = root.querySelector('#home-hero-grid');
  const random = root.querySelector('#home-random-hero');
  const tr = (pt, en) => window.idioma === 'en' ? en : pt;
  const elementNames = () => window.idioma === 'en'
    ? {light:'Light',dark:'Dark',ice:'Ice',fire:'Fire',wind:'Earth',aether:'Aether'}
    : {light:'Luz',dark:'Trevas',ice:'Gelo',fire:'Fogo',wind:'Terra',aether:'Éter'};
  let heroes = window.herois || [], state = heroes.length ? 'ready' : 'loading';
  let loading = null, observers = [];
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(svg.namespaceURI, 'use');
    use.setAttribute('href', '#home-i-' + name); svg.append(use);
    return svg;
  }
  function heroLink(hero, cls) {
    const a = el('a', cls);
    a.href = '/personagem/' + encodeURIComponent(hero.nome);
    a.dataset.homeDestination = 'personagem/' + hero.nome;
    return a;
  }
  function closeSearch() {
    results.hidden = true; input.setAttribute('aria-expanded', 'false');
  }
  function retryMessage(box) {
    const message = el('p', 'home-catalog-error', tr('Não foi possível carregar os personagens.', 'Could not load heroes.'));
    const retry = el('button', '', tr('Tentar novamente', 'Try again'));
    retry.type = 'button'; retry.addEventListener('click', loadCatalog);
    message.append(retry); box.append(message);
  }
  function search() {
    const query = input.value.trim(); results.replaceChildren();
    if (!query) { closeSearch(); return; }
    results.hidden = false; input.setAttribute('aria-expanded', 'true');
    if (state === 'loading') {
      results.append(el('p', 'search-empty', tr('Carregando personagens…', 'Loading heroes…'))); return;
    }
    if (state === 'error') { retryMessage(results); return; }
    // Nome exato primeiro, depois quem começa pelo termo; o resto vai pelo nome
    // que aparece na tela (o catálogo vem no alfabeto do inglês). O Enter abre o
    // primeiro, então a ordem decide para onde ele leva.
    const matches = heroes.filter(h => correspondeBusca(query, h.nome, h.nome_pt, h.apelidos))
      .sort((a, b) => (pesoNaBuscaDeHeroi(query, b) - pesoNaBuscaDeHeroi(query, a))
        || nomeHeroi(a.nome).localeCompare(nomeHeroi(b.nome), 'pt-BR')).slice(0, 7);
    if (!matches.length) {
      results.append(el('p', 'search-empty', tr('Nenhum personagem encontrado. Tente outro nome.', 'No heroes found. Try another name.'))); return;
    }
    results.append(el('p', 'search-count', tr('PERSONAGENS', 'HEROES')));
    for (const hero of matches) {
      const a = heroLink(hero, 'search-result'), image = el('img');
      image.src = hero.icone; image.alt = ''; image.width = image.height = 34;
      const shown = nomeHeroi(hero.nome), body = el('span', '', shown);
      // Com o nome traduzido, o original em inglês vai na linha de baixo: é ele
      // que explica por que digitar "ran" trouxe a "Rhan".
      const detail = [shown !== hero.nome ? hero.nome : '', elementNames()[hero.elemento], tr('Ver build', 'View build')];
      body.append(el('small', '', detail.filter(Boolean).join(' · ')));
      a.append(image, body, icon('arrow')); results.append(a);
    }
  }
  function drawCatalog() {
    observers.forEach(o => o.disconnect()); observers = [];
    grid.replaceChildren(); random.disabled = state !== 'ready';
    input.setAttribute('aria-label', tr('Buscar personagem', 'Search a hero'));
    // A legenda do destaque vem do HTML com o nome em inglês, que é a chave do
    // link; o texto segue o idioma como os cartões. Sem catálogo, `nomeHeroi`
    // devolve o próprio inglês.
    for (const caption of root.querySelectorAll('.hero-caption[data-home-destination^="personagem/"] strong')) {
      caption.textContent = nomeHeroi(caption.closest('[data-home-destination]').dataset.homeDestination.slice(11));
    }
    if (state === 'loading') {
      grid.append(el('p', 'home-catalog-loading', tr('Carregando personagens…', 'Loading heroes…'))); return;
    }
    if (state === 'error') { retryMessage(grid); return; }
    // Face anchors use the same local pose images as the Builds catalog.
    const selection = [
      ['c1117', '#6d624240', 49.85, 15.51], ['c1118', '#354f7945', 60.92, 26.13],
      ['c2089', '#70425545', 44.62, 34.11], ['c1153', '#62497945', 44.62, 22.2],
    ];
    for (const [code, glow, faceX, faceY] of selection) {
      const hero = heroes.find(h => h.codigo === code); if (!hero) continue;
      const a = heroLink(hero, 'hero-tile'); a.style.setProperty('--tile-glow', glow);
      const portrait = el('img', 'tile-portrait');
      portrait.alt = ''; portrait.loading = 'lazy'; portrait.decoding = 'async';
      // Invisível até o recorte em px: no tamanho do CSS o retrato aparecia
      // por um instante maior/menor e pulava para o enquadramento certo.
      portrait.style.opacity = '0';
      portrait.src = '/assets/icons/builds_pose_' + code + '_1x.webp';
      const frame = () => {
        if (!portrait.naturalWidth || !a.clientWidth) return;
        const w = Math.max(a.clientWidth * 1.35, 290), h = w * portrait.naturalHeight / portrait.naturalWidth;
        Object.assign(portrait.style, {width:w+'px', height:h+'px',
          left:(a.clientWidth*.57 - w*(1-faceX/100))+'px', top:(a.clientHeight*.38 - h*faceY/100)+'px', opacity:''});
      };
      portrait.addEventListener('load', frame);
      portrait.addEventListener('error', () => {
        if (portrait.dataset.fallback) return;
        portrait.dataset.fallback = 'true'; portrait.src = hero.icone;
        portrait.style.cssText = 'width:100%;height:100%;inset:0;object-fit:cover;transform:none';   // sem opacity: aparece
        portrait.removeEventListener('load', frame);
      }, {once:true});
      const observer = new ResizeObserver(() => { if (!portrait.dataset.fallback) frame(); });
      observer.observe(a); observers.push(observer);
      const element = el('span', 'tile-element'), image = el('img');
      image.src = '/static/element-' + hero.elemento + '.png'; image.alt = elementNames()[hero.elemento];
      element.append(image);
      const text = el('div', 'tile-text'), stars = el('div', 'tile-stars', '★'.repeat(hero.raridade));
      stars.setAttribute('aria-label', hero.raridade + tr(' estrelas', ' stars'));
      const title = el('div', 'tile-name', nomeHeroi(hero.nome)); title.append(icon('arrow'));
      text.append(stars, title, el('div', 'tile-type', tr('Conhecer a build', 'Explore the build')));
      a.append(portrait, element, text); grid.append(a);
    }
  }
  async function loadCatalog() {
    if (loading) return loading;
    state = 'loading'; drawCatalog(); search();
    loading = carregarCatalogoHerois().then(data => {
      heroes = data; state = data.length ? 'ready' : 'error';
      drawCatalog(); search();
    }).finally(() => { loading = null; });
    return loading;
  }
  root.addEventListener('click', event => {
    const a = event.target.closest('[data-home-destination]');
    if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault(); closeSearch();
    const destination = a.dataset.homeDestination;
    if (destination.startsWith('personagem/')) abrirHeroi(destination.slice(11));
    else trocarGuia(destination);
    document.querySelector('main').scrollTo(0, 0);
  });
  input.addEventListener('input', search);
  input.addEventListener('focus', () => { if (input.value.trim()) search(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); results.querySelector('a,button')?.focus(); }
    if (event.key === 'Enter') { const first = results.querySelector('a'); if (first) { event.preventDefault(); first.click(); } }
  });
  results.addEventListener('keydown', event => {
    const links = [...results.querySelectorAll('a,button')], i = links.indexOf(document.activeElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); links[Math.min(i+1,links.length-1)]?.focus(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); if (i <= 0) input.focus(); else links[i-1].focus(); }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !results.hidden) {
      const inside = results.contains(document.activeElement);
      closeSearch(); if (inside) input.focus(); closeSearch();
    }
  });
  document.addEventListener('click', event => { if (!event.target.closest('#boas-vindas .search-area')) closeSearch(); });
  window.addEventListener('idiomaTrocado', () => { drawCatalog(); if (!results.hidden) search(); });
  window.addEventListener('heroisCarregados', event => {
    heroes = event.detail; state = 'ready'; drawCatalog(); if (!results.hidden) search();
  });
  window.Inicio = {focarBusca() { input.focus(); input.scrollIntoView({block:'center'}); }};
  if (heroes.length) drawCatalog(); else loadCatalog();
})();
