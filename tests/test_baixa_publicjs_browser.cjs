// Regressões de prioridade baixa do public.js: teclado no favorito, foco do
// raio-x, estado preservado na troca de idioma, corridas de filtro, cache de
// builds, marcação aninhada, i18n, contagem de artefatos, cartão de live,
// falha ao salvar Tier List e downloads duplicados no link frio.
// SITE_TEST_URL deve apontar para um servidor de testes. Rode da raiz:
//   node tests/test_baixa_publicjs_browser.cjs
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const {passarMouse} = require('./passar_mouse.cjs');
const base = process.env.SITE_TEST_URL || 'http://127.0.0.1:18711';
const json = (route, data, status=200) => route.fulfill({status, contentType:'application/json', body:JSON.stringify(data)});
const esperar = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({headless:true, channel:process.env.TEST_BROWSER || 'msedge'});
  let passed = 0;
  const falhas = [];
  async function test(name, run) {
    const context = await browser.newContext({viewport:{width:1280, height:900}});
    const p = await context.newPage();
    p.setDefaultTimeout(30000);
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/api/status', r => json(r, {online:false}));
    await p.route('**/api/live', r => json(r, {online:null}));
    await p.route(/\/api\/notas\?/, r => json(r, {itens:[], notas:[], tem_mais:false}));
    try {
      await run(p);
      assert.deepEqual(errors, [], `erros de JavaScript em ${name}`);
      console.log('OK', name); passed++;
    } catch (e) {
      console.log('FALHOU', name, '\n ', e.message);
      falhas.push(name);
    } finally { await context.close(); }
  }
  const abrir = async (p, hash) => {
    await p.goto(base + '/?t=' + Date.now() + hash, {waitUntil:'domcontentloaded'});
    await p.waitForFunction(() => window.herois?.length > 0);
  };
  const abrirHeroiPronto = async (p, nome) => {
    await abrir(p, '#personagem/' + encodeURIComponent(nome));
    await p.waitForFunction(() => typeof chipsSetEls !== 'undefined' && chipsSetEls.length > 0 && !!fichaAtual);
  };

  try {
    await test('1. Enter no ⭐ do cartão favorita em vez de abrir o herói', async p => {
      await abrir(p, '#personagens');
      await p.waitForSelector('#lista .item .btn-fav');
      const nome = await p.evaluate(() => {
        const b = document.querySelector('#lista .item .btn-fav');
        b.focus();
        return b.closest('.item').querySelector('.nome').textContent;
      });
      await p.keyboard.press('Enter');
      await p.waitForTimeout(300);
      const r = await p.evaluate(() => ({atual, favs: [...favoritos], detalhe: !document.querySelector('#detalhe').classList.contains('oculto')}));
      assert.equal(r.atual, null, 'Enter no ⭐ abriu o herói ' + r.atual);
      assert.equal(r.detalhe, false);
      assert.equal(r.favs.length, 1, 'o herói ' + nome + ' deveria ter virado favorito');
      // Enter no próprio cartão continua abrindo
      await p.evaluate(() => document.querySelector('#lista .item').focus());
      await p.keyboard.press('Enter');
      await p.waitForFunction(() => !!atual);
    });

    await test('2. Mínimo de partidas do raio-x mantém o foco entre dígitos', async p => {
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      await p.locator('.arena-favorite').first().click();   // abre o pool e o raio-x
      const campo = p.locator('#jog-deep .deep-ferramentas input[type="number"]');
      await campo.waitFor();
      await campo.focus();
      await p.keyboard.press('End');
      await p.keyboard.type('1');           // "2" vira "21"
      await p.waitForTimeout(450);          // passa o debounce de 250 ms
      assert(await p.evaluate(() => document.activeElement?.matches('#jog-deep input[type="number"]')),
             'o foco saiu do campo depois do debounce: ' + await p.evaluate(() => document.activeElement?.tagName));
      await p.keyboard.type('0');           // "21" vira "210"
      await p.waitForTimeout(450);
      assert.equal(await p.evaluate(() => jogDeepMinimo), 210);
      assert.equal(await p.locator('#jog-deep .deep-ferramentas input[type="number"]').inputValue(), '210');
      assert.equal(await p.locator('#jog-deep .deep-quatro').count(), 1);
    });

    await test('3. troca de idioma preserva nível, interruptores e filtro de set', async p => {
      await abrirHeroiPronto(p, 'Abigail');
      await p.evaluate(() => {
        const r = document.querySelector('#ficha-nivel input[type="range"]');
        r.value = '30'; r.dispatchEvent(new Event('input', {bubbles:true}));
      });
      await p.evaluate(() => [...document.querySelectorAll('#ficha-chaves .cx-chave')].find(b => /Imprint/.test(b.textContent)).click());
      const fp = await p.evaluate(() => {
        const combo = chipsSetEls[0].item;
        alternarFiltroSet(combo);
        return fingerprintPares(combo.pieces_by_set);
      });
      await p.waitForFunction(() => /com esse filtro|nenhuma build/.test(document.querySelector('#amostra').textContent));
      await p.evaluate(() => trocarIdioma('en'));
      await p.waitForFunction(() => /with this filter|No real build/i.test(document.querySelector('#amostra').textContent));
      const r = await p.evaluate(() => ({
        nivel: chavesStatus.nivel, imprint: chavesStatus.imprint,
        range: document.querySelector('#ficha-nivel input[type="range"]').value,
        fp: filtroSet && fingerprintPares(filtroSet.pieces_by_set),
        selecionado: chipsSetEls.some(c => c.el.getAttribute('aria-pressed') === 'true'),
      }));
      assert.equal(r.nivel, 30, 'o nível voltou para ' + r.nivel);
      assert.equal(r.range, '30');
      assert.equal(r.imprint, true, 'o interruptor de imprint foi desligado');
      assert.equal(r.fp, fp, 'o filtro de set se perdeu na troca de idioma');
      assert(r.selecionado, 'o chip do filtro deveria seguir marcado');
      // abrir outro herói recomeça do padrão
      await p.evaluate(() => abrirHeroi('Achates'));
      await p.waitForFunction(() => atual === 'Achates' && chavesStatus.nivel === 60 && !filtroSet);
    });

    await test('4. erro do recorte no RTA continua erro (e traduzido) na troca de idioma', async p => {
      await abrir(p, '#jogador/world_eu/Samuhrado');
      await p.locator('#arena-rta-tab-overview').waitFor({timeout:60000});
      await p.evaluate(() => { const c = document.querySelector('#jog-de'); c.value = '2031-01-01'; c.dispatchEvent(new Event('change')); });
      await p.waitForFunction(() => !document.querySelector('#jog-erro').classList.contains('oculto'));
      assert.match(await p.locator('#jog-erro').innerText(), /Nenhuma partida/);
      await p.evaluate(() => trocarIdioma('en'));
      const r = await p.evaluate(() => ({
        erro: !document.querySelector('#jog-erro').classList.contains('oculto'),
        texto: document.querySelector('#jog-erro').textContent,
        conteudo: !document.querySelector('#jog-conteudo').classList.contains('oculto'),
      }));
      assert(r.erro, 'o erro sumiu na troca de idioma');
      assert.match(r.texto, /^No matches/, 'o erro ficou em português: ' + r.texto);
      assert.equal(r.conteudo, false, 'o conteúdo do recorte anterior voltou junto com o erro');
      // limpar o período volta ao conteúdo e some com o erro
      await p.evaluate(() => { const c = document.querySelector('#jog-de'); c.value = ''; c.dispatchEvent(new Event('change')); });
      await p.waitForFunction(() => document.querySelector('#jog-erro').classList.contains('oculto')
        && !document.querySelector('#jog-conteudo').classList.contains('oculto'));
    });

    await test('5. resposta de builds que chega depois de desligar o filtro é ignorada', async p => {
      await p.route('**/api/heroi/Abigail/builds', async r => { await esperar(1500); await r.continue(); });
      await abrirHeroiPronto(p, 'Abigail');
      const original = await p.evaluate(() => amostraOriginal);
      await p.evaluate(() => { const c = chipsSetEls[0].item; alternarFiltroSet(c); alternarFiltroSet(c); });
      await p.waitForTimeout(2500);
      const r = await p.evaluate(() => ({amostra: document.querySelector('#amostra').textContent, filtroSet}));
      assert.equal(r.filtroSet, null);
      assert.equal(r.amostra, original, 'a resposta velha sobrescreveu o #amostra: ' + r.amostra);
    });

    await test('6. um 503 nas builds não envenena o filtro até recarregar', async p => {
      let chamadas = 0;
      await p.route('**/api/heroi/Abigail/builds', r => (++chamadas === 1 ? json(r, {erro:'x'}, 503) : r.continue()));
      await abrirHeroiPronto(p, 'Abigail');
      await p.evaluate(() => alternarFiltroSet(chipsSetEls[0].item));
      await p.waitForFunction(() => /sem builds suficientes/.test(document.querySelector('#amostra').textContent));
      await p.evaluate(() => { const c = chipsSetEls[0].item; alternarFiltroSet(c); alternarFiltroSet(c); });
      await p.waitForFunction(() => /com esse filtro|nenhuma build/.test(document.querySelector('#amostra').textContent));
      assert.equal(chamadas, 2);
    });

    await test('7. marcação aninhada no texto do jogo (Champion Zerato, Iron Will)', async p => {
      for (const idioma of ['pt', 'en']) {
        await abrir(p, '#personagem/' + encodeURIComponent('Champion Zerato'));
        if (idioma === 'en') await p.evaluate(() => trocarIdioma('en'));
        await p.waitForFunction(() => !document.querySelector('#habilidades').classList.contains('oculto')
          && document.querySelector('#habilidades').textContent.length > 50);
        const r = await p.evaluate(() => ({
          literal: /--|\*\*|\+\+/.test(document.querySelector('#habilidades').textContent),
          aninhado: document.querySelectorAll('#habilidades .cx-comum .cx-debuff').length,
        }));
        assert.equal(r.literal, false, `marcação literal na tela (${idioma})`);
        assert(r.aninhado > 0, `o debuff dentro do trecho comum não virou span (${idioma})`);
      }
      // e a função isolada, para não depender do texto do compêndio
      const r = await p.evaluate(() => {
        const d = document.createElement('div');
        d.append(textoDoJogo('**Imune a --atordoamento--, --sono-- e ++x++**. fim', [], false));
        return {t: d.textContent, html: d.innerHTML};
      });
      assert.equal(r.t, 'Imune a atordoamento, sono e x. fim');
      assert.match(r.html, /<span class="cx-comum">Imune a <span class="cx-debuff">atordoamento<\/span>/);
    });

    await test('8. i18n: T() cai no dicionário do HTML, título, aria-label e % da ficha', async p => {
      await abrirHeroiPronto(p, 'Abigail');
      await p.evaluate(() => trocarIdioma('en'));
      const r = await p.evaluate(() => ({
        t: [T('Partidas'), T('Vitórias'), T('Derrotas'), T('Carregando…')],
        titulo: document.title,
        otim: document.querySelector('.otim-sidebar')?.getAttribute('aria-label'),
        periodo: document.querySelector('.tl-janela-btns')?.getAttribute('aria-label'),
        hall: ESTATICO_EN['Hall da fama'],
        pct: [...document.querySelectorAll('#ficha-status .vl')].map(v => v.textContent).filter(v => v.endsWith('%')),
      }));
      assert.deepEqual(r.t, ['Matches', 'Wins', 'Losses', 'Loading…']);
      assert.equal(r.titulo, 'EpicSevenBuilds — builds, stats and RTA');
      assert.equal(r.otim, 'Search settings');
      assert.equal(r.periodo, 'Period shown');
      assert.equal(r.hall, 'Hall of Fame');
      assert(r.pct.length && r.pct.every(v => /^\d+\.\d%$/.test(v)), 'percentual com vírgula em EN: ' + r.pct.join(' '));
      await p.evaluate(() => trocarIdioma('pt'));
      const pt = await p.evaluate(() => ({titulo: document.title, otim: document.querySelector('.otim-sidebar')?.getAttribute('aria-label'),
        pct: [...document.querySelectorAll('#ficha-status .vl')].map(v => v.textContent).filter(v => v.endsWith('%'))}));
      assert.equal(pt.titulo, 'EpicSevenBuilds — builds, estatísticas e RTA');
      assert.equal(pt.otim, 'Configuração da busca');
      assert(pt.pct.every(v => /^\d+,\d%$/.test(v)), pt.pct.join(' '));
    });

    await test('8b. aria-label vindo de data-en não apaga o conteúdo do elemento', async p => {
      await abrir(p, '#inicio');
      const r = await p.evaluate(async () => {
        const d = document.querySelector('#samuh-peca-dialogo');
        d.innerHTML = '<p>conteúdo</p>';
        await trocarIdioma('en');
        const en = {aria: d.getAttribute('aria-label'), html: d.innerHTML};
        await trocarIdioma('pt');
        return {en, pt: {aria: d.getAttribute('aria-label'), html: d.innerHTML}};
      });
      assert.equal(r.en.aria, 'Item details');
      assert.equal(r.en.html, '<p>conteúdo</p>');
      assert.equal(r.pt.aria, 'Detalhes da peça');
      assert.equal(r.pt.html, '<p>conteúdo</p>');
    });

    await test('9. expPct e expNum usam o mesmo separador do idioma', async p => {
      await abrir(p, '#inicio');
      const r = await p.evaluate(async () => {
        // o Explorador é uma parte do public.js carregada sob demanda
        await garantirParte('explorador');
        const pt = [expPct(49.25), expNum(12463)];
        await trocarIdioma('en');
        return {pt, en: [expPct(49.25), expNum(12463)]};
      });
      assert.match(r.pt[0], /^49,\d%$/);
      assert.equal(r.pt[1], '12.463');
      assert.match(r.en[0], /^49\.\d%$/);
      assert.equal(r.en[1], '12,463');
    });

    await test('10. contagem de artefatos acompanha o filtro sem resultado', async p => {
      await abrir(p, '#artefatos');
      await p.waitForFunction(() => /de \d+ artefatos/.test(document.querySelector('#art-fonte').textContent));
      await p.fill('#art-busca', 'zzqqxxnadaassim');
      await p.dispatchEvent('#art-busca', 'input');
      await p.waitForFunction(() => /Nenhum artefato/.test(document.querySelector('#art-vazio').textContent));
      await p.waitForTimeout(300);
      assert.match(await p.locator('#art-fonte').innerText(), /^0 de \d+ artefatos$/);
    });

    await test('11. cartão de live redesenha na troca de idioma', async p => {
      await p.route('**/api/live', r => json(r, {online:true, canal:'samuh', jogo:'Epic Seven', espectadores:1234,
                                                  segundos:60, url:'https://www.twitch.tv/samuh'}));
      await abrir(p, '#inicio');
      await p.waitForFunction(() => /assistindo/.test(document.querySelector('#bv-live-espec').textContent));
      await p.evaluate(() => trocarIdioma('en'));
      const r = await p.evaluate(() => ({
        espec: document.querySelector('#bv-live-espec').textContent,
        jogo: document.querySelector('#bv-live-jogo').textContent,
        titulo: document.querySelector('#bv-live-titulo').textContent,
      }));
      assert.equal(r.espec, '1,234 watching');
      assert.equal(r.jogo, 'Playing Epic Seven');
      assert.equal(r.titulo, 'samuh is live');
    });

    await test('12. Tier Maker mostra a falha real ao salvar e ao excluir', async p => {
      await abrir(p, '#tiermaker');
      await p.locator('#tm-btn-salvar').waitFor({state:'visible'});
      const avisos = [];
      p.on('dialog', d => { avisos.push(d.message()); d.accept(); });
      await p.evaluate(() => {
        window.__setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k, v) {
          if (k === 'e7_tiermaker_salvas') throw new DOMException('cheio', 'QuotaExceededError');
          return window.__setItem.call(this, k, v);
        };
      });
      await p.click('#tm-btn-salvar');
      await p.waitForTimeout(200);
      assert.equal(avisos.length, 1);
      assert.match(avisos[0], /Não foi possível salvar/, 'mostrou: ' + avisos[0]);
      // excluir: grava uma lista com o armazenamento normal e falha ao apagar
      await p.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
      await p.click('#tm-btn-salvar');
      await p.waitForTimeout(200);
      assert.match(avisos[1], /salva com sucesso/);
      await p.click('#tm-btn-gerenciar-salvas');
      await p.evaluate(() => {
        Storage.prototype.setItem = function (k, v) {
          if (k === 'e7_tiermaker_salvas') throw new DOMException('bloqueado', 'SecurityError');
          return window.__setItem.call(this, k, v);
        };
      });
      await p.locator('#tm-lista-salvas-container .tm-btn-perigo').first().click();
      await p.waitForTimeout(200);
      assert.match(avisos[2] || '', /Não foi possível excluir/);
      assert.equal(await p.locator('#tm-lista-salvas-container .tm-btn-perigo').count(), 1, 'a lista sumiu da tela sem ter sido apagada');
    });

    // guarda: trocarGuia e _restaurar pedem o índice em sequência; quem impede a
    // segunda ida à rede é o buscarJSON, que compartilha o pedido em voo
    await test('13a. link frio baixa o índice do Explorador e dos Artefatos uma vez só', async p => {
      const conta = {exp: 0, art: 0};
      p.on('request', r => {
        const u = r.url();
        if (/\/api\/explorador\?/.test(u)) conta.exp++;
        if (/\/api\/codex\/artefatos(\?|$)/.test(u)) conta.art++;
      });
      await abrir(p, '#explorador');
      await p.waitForFunction(() => !!expIndice);
      await p.waitForTimeout(500);
      assert.equal(conta.exp, 1, 'índice do Explorador baixado ' + conta.exp + ' vezes');
      await abrir(p, '#artefatos');
      await p.waitForFunction(() => !!artIndice);
      await p.waitForTimeout(500);
      assert.equal(conta.art, 1, 'catálogo de artefatos baixado ' + conta.art + ' vezes');
    });

    await test('13b. trocar o recorte e voltar para a grade não reabre o herói', async p => {
      await abrir(p, '#explorador/c1144');
      await p.waitForFunction(() => expHeroi === 'c1144' && !!expDados);
      await p.route(/\/api\/explorador\?/, async r => { await esperar(1200); await r.continue(); });
      await p.evaluate(() => {
        const s = document.querySelector('#exp-periodo');
        const outro = [...s.options].find(o => o.value !== s.value);
        s.value = outro.value; s.dispatchEvent(new Event('change'));
      });
      await p.waitForTimeout(100);
      await p.evaluate(() => expMostrarGrade());
      await p.waitForTimeout(2000);
      assert.equal(await p.evaluate(() => expHeroi), null, 'o herói foi reaberto depois do Voltar');
    });

    await test('14. ficha sem status ainda desenha habilidades, exclusivo e despertar', async p => {
      await p.route('**/api/heroi/Abigail', async r => {
        const resp = await r.fetch();
        const d = await resp.json();
        d.ficha.status = {}; d.ficha.acampamento = {};
        await json(r, d);
      });
      await abrir(p, '#personagem/Abigail');
      await p.waitForFunction(() => atual === 'Abigail' && !!fichaAtual);
      const r = await p.evaluate(() => ({
        ficha: !document.querySelector('#ficha').classList.contains('oculto'),
        hab: !document.querySelector('#habilidades').classList.contains('oculto'),
        desp: !document.querySelector('#despertar').classList.contains('oculto'),
      }));
      assert.equal(r.ficha, false, 'o quadro de status vazio deveria ficar escondido');
      assert(r.hab, 'habilidades não foram desenhadas');
      assert(r.desp, 'despertar não foi desenhado');
    });

    await test('15. ícone do efeito ao lado do buff/debuff destacado (Aube, PT e EN)', async p => {
      // a arte vem do GitHub; aqui um PNG de 1 px para o teste não depender de rede
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
      await p.route('**/assets/buff/**', r => r.fulfill({status:200, contentType:'image/png', body:png}));
      const esperado = {
        pt: [['imobilização', 'stic_danger_4', 'Imobilização'], ['restrição', 'stic_ab_up_block', 'Restrição'],
             ['ocultamento', 'stic_stealth_keep', 'Ocultação']],
        en: [['immobilize', 'stic_danger_4', 'Immobilize'], ['restrict', 'stic_ab_up_block', 'Restrict'],
             ['Concealment', 'stic_stealth_keep', 'Concealment']],
      };
      await abrir(p, '#personagem/Aube');
      for (const idioma of ['pt', 'en']) {
        if (idioma === 'en') await p.evaluate(() => trocarIdioma('en'));
        await p.waitForFunction(i => window.idioma === i && document.querySelectorAll('#habilidades .cx-efeito-ic').length >= 3, idioma);
        // Os ícones vêm do public.js; a galeria (#builds-colecao, acima das
        // habilidades) vem depois, do builds.js, e empurra os termos para
        // baixo. O builds.js numera as habilidades (S1, S2...) logo depois de
        // montar a galeria: com os números na tela, nada mais entra acima.
        await p.waitForFunction(() => document.querySelector('#hab-lista .builds-skill-num'));
        const r = await p.evaluate(() => [...document.querySelectorAll('#habilidades .cx-com-icone')].map(s => ({
          termo: s.textContent, classe: s.classList.contains('cx-debuff') ? 'debuff' : 'buff',
          src: s.querySelector('img').getAttribute('src'),
          antes: s.firstChild.nodeName === 'IMG',
        })));
        for (const [termo, id, nome] of esperado[idioma]) {
          const achado = r.find(x => x.termo === termo);
          assert(achado, `"${termo}" sem ícone em ${idioma}: ${JSON.stringify(r.map(x => x.termo))}`);
          assert(achado.src.endsWith(`/buff/${id}.png`), `ícone errado em "${termo}": ${achado.src}`);
          assert(achado.antes, `o ícone de "${termo}" deveria vir antes do termo`);
          // o cartão abre no hover, com ícone, nome, tipo e descrição
          const alvo = p.locator('#habilidades .cx-com-icone', {hasText: termo}).first();
          await alvo.scrollIntoViewIfNeeded();
          await passarMouse(alvo);
          await p.waitForSelector('#efeito-previa:not([hidden])');
          const c = await p.evaluate(() => {
            const el = document.getElementById('efeito-previa'), r = el.getBoundingClientRect();
            return {nome: el.querySelector('b').textContent, tipo: el.querySelector('.efeito-previa-titulos span').textContent,
                    debuff: el.classList.contains('debuff'), corpo: el.querySelector('.efeito-previa-corpo')?.textContent || '',
                    ic: el.querySelector('img')?.getAttribute('src') || '',
                    dentro: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
                    descrito: document.querySelector('[aria-describedby="efeito-previa"]')?.textContent};
          });
          assert(c.nome.startsWith(nome), `cartão de "${termo}" com nome ${c.nome}`);
          assert.equal(c.debuff, achado.classe === 'debuff');
          assert.equal(c.tipo, achado.classe === 'debuff' ? 'Debuff' : 'Buff');
          assert(c.corpo.length > 10, `cartão de "${termo}" sem descrição`);
          assert(c.ic.endsWith(`/buff/${id}.png`));
          assert(c.dentro, `cartão de "${termo}" saiu da tela`);
          assert.equal(c.descrito, termo);
          await p.mouse.move(2, 2);
          await p.waitForSelector('#efeito-previa[hidden]', {state: 'attached'});
        }
      }
      // teclado: Tab chega ao termo e o cartão abre pelo foco; Esc fecha
      await p.evaluate(() => document.querySelector('#habilidades .cx-com-icone').focus());
      await p.waitForSelector('#efeito-previa:not([hidden])');
      await p.keyboard.press('Escape');
      await p.waitForSelector('#efeito-previa[hidden]', {state: 'attached'});
      // a função isolada: contagem que não bate não arrisca ícone em termo
      // errado, entrada nula fica sem ícone e imagem que falha some
      const r = await p.evaluate(async () => {
        const ok = {tipo:'debuff', nome:'Sono', texto:'Não age.', icone:'https://raw.githubusercontent.com/x/assets/buff/stic_sleep.png'};
        const montar = (txt, ef) => { const d = document.createElement('div'); d.append(textoDoJogo(txt, [], false, ef)); document.body.append(d); return d; };
        const descasado = montar('--a-- e ++b++', [ok]);
        const tipoErrado = montar('++a++', [ok]);
        const nulo = montar('--a-- e --b--', [null, ok]);
        const quebrado = montar('--a--', [{...ok, icone:'data:image/png;base64,AAAA'}]);
        await new Promise(res => setTimeout(res, 300));
        const r = {
          descasado: descasado.querySelectorAll('img').length,
          tipoErrado: tipoErrado.querySelectorAll('img').length,
          nulo: [...nulo.querySelectorAll('.cx-debuff')].map(s => !!s.querySelector('img')),
          quebrado: quebrado.querySelectorAll('img').length + quebrado.querySelectorAll('.cx-com-icone').length,
          texto: nulo.textContent,
        };
        for (const d of [descasado, tipoErrado, nulo, quebrado]) d.remove();
        return r;
      });
      assert.equal(r.descasado, 0, 'contagem diferente não deveria pôr ícone');
      assert.equal(r.tipoErrado, 0, 'ícone de debuff em termo de buff');
      assert.deepEqual(r.nulo, [false, true]);
      assert.equal(r.quebrado, 0, 'imagem quebrada deveria sumir com a marca de ícone');
      assert.equal(r.texto, 'a e b');
    });

    await test('16. texto oficial da Stove volta com a cor e o ícone dos efeitos (Zeno, Elvira)', async p => {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
      await p.route('**/assets/buff/**', r => r.fulfill({status:200, contentType:'image/png', body:png}));
      for (const [heroi, termo, classe, id] of [['Zeno', 'ruptura', 'cx-debuff', 'stic_rupture'],
                                                ['Elvira', 'imortalidade', 'cx-buff', 'stic_immortality'],
                                                // "raiva" é o nome que a Stove dá à Fúria
                                                ['Fenne', 'raiva', 'cx-buff', 'stic_madness']]) {
        await abrir(p, '#personagem/' + encodeURIComponent(heroi));
        await p.waitForFunction(() => window.idioma === 'pt' && document.querySelectorAll('#habilidades .cx-efeito-ic').length > 0);
        const r = await p.evaluate(t => {
          const s = [...document.querySelectorAll('#habilidades .cx-buff, #habilidades .cx-debuff')].find(x => x.textContent.toLowerCase() === t);
          return s && {classe: s.className, ic: s.querySelector('img')?.getAttribute('src') || '',
                       branco: [...document.querySelectorAll('#habilidades .texto .cx-comum')].some(x => x.textContent.toLowerCase() === t)};
        }, termo);
        assert(r, `"${termo}" sem cor em ${heroi}`);
        assert(r.classe.includes(classe), `"${termo}" com a cor errada em ${heroi}: ${r.classe}`);
        assert(r.ic.endsWith(`/buff/${id}.png`), `"${termo}" sem o ícone certo em ${heroi}: ${r.ic}`);
        assert.equal(r.branco, false);
      }
      // efeito comum com arte: continua em negrito branco, ganha ícone e o
      // cartão diz "Efeito"
      await abrir(p, '#personagem/Amiki');
      await p.waitForFunction(() => document.querySelectorAll('#habilidades .cx-comum.cx-com-icone').length > 0);
      const alvo = p.locator('#habilidades .cx-comum.cx-com-icone', {hasText: /^penetra$/i}).first();
      assert((await alvo.locator('img').getAttribute('src')).endsWith('/buff/custom/cmn_penetration.png'));
      await alvo.scrollIntoViewIfNeeded();
      await passarMouse(alvo);
      await p.waitForSelector('#efeito-previa.comum:not([hidden])');
      assert.equal(await p.locator('#efeito-previa .efeito-previa-titulos span').textContent(), 'Efeito');
      assert.equal(await p.locator('#efeito-previa b').textContent(), 'Penetração');
    });
  } finally {
    await browser.close();
  }
  console.log(`${passed} passaram, ${falhas.length} falharam`);
  if (falhas.length) process.exit(1);
})();
