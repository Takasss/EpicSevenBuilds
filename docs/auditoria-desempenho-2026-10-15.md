# Auditoria de desempenho — 15/10/2026

Cinco frentes: entrega e cache, primeira carga, imagens e mídia, desempenho
dentro das abas, e back-end. Os achados de back-end passaram por um agente
cético. Os principais de imagens foram conferidos no código por mim. Medições
em produção com "monitor" no User-Agent, para o contador de visitas ignorar,
e no servidor isolado da porta 18711. **Nada foi alterado no código nem no
servidor.**

Resposta curta: **não, o site não está todo otimizado.** A base está boa, mas
há desperdício grande em imagens e alguns gargalos em abas específicas.

## Já está bom

- Arquivos com `?v=` ficam 30 dias no navegador e agora também no cache da
  borda. A visita repetida ao `#inicio` faz 4 pedidos e baixa 31 KB.
- Compressão: Brotli no HTML; gzip no JS, CSS e JSON (`public.js`
  361 → 102 KB). JSON grande do Spine já sai comprimido do disco.
- Nenhum script bloqueia a pintura; os CSS das abas ficam fora do caminho
  crítico; `tools.js` e o Spine só descem quando a aba é aberta.
- Fontes próprias em woff2 com `font-display: swap`. CLS ≤ 0,07 no desktop e
  ≤ 0,002 no celular.
- TBT 0 ms no desktop, LCP do `#inicio` ~1 s no desktop e ~1,7 s no celular
  em produção.
- Navegar pelas abas não vaza memória. A aba Equipamentos do Samuh já tem
  paginação e cache.
- Servidor ocioso: o `admin.py` usou ~51 s de CPU em 47 h. TTFB de 20 a 50 ms
  nas rotas comuns.

## Feito em 15/10/2026 (em produção)

As quatro correções mais baratas, testadas na 18711 (323 testes Python e as
suítes de navegador) e conferidas em produção:

- **Notas:** a capa da lista pede `&mini=1`, e o servidor gera uma vez e
  devolve um WebP de 640 px (`_miniatura_nota` em `admin.py`). Cada capa caiu
  de ~450 KB para ~27 KB; as 18–26 capas somam ~450 KB em vez de 8–11 MB. A
  imagem dentro da nota segue a original.
- **Explorador → Builds:** `_nomes_de_artefatos` usa
  `icone_artefato_local`, que prefere o WebP. Em produção são 96 de 96
  ícones em WebP. `melhorar_icone_artefato_url` também prefere o WebP, e
  `warm_cache` passa a chamar `gerar_icones_leves()` no fim; os 4 que
  faltavam foram gerados no servidor.
- **Link direto ou F5:** um script no `<head>` marca `html.rota-direta` e
  esconde `#boas-vindas`; a arte, o troféu e os avatares da home ficaram
  `loading=lazy` (na home a arte é pré-carregada pelo mesmo script). A live
  só é pedida com a home à vista. Resultado: a home não aparece e a arte
  grande não desce em `#samuh`, `#explorador` e na ficha.
- **Linha do Tempo:**
  - `Intl.DateTimeFormat` reaproveitado (`tlFormato`): o desenho do "Tudo"
    caiu de ~120 ms para 62 ms no desktop;
  - a volta à aba sem mudança não redesenha (`tlChaveLinha`): de ~185 ms
    para 1 ms, e a rolagem fica onde estava.
- Versões: `public.js` e `tools.js` em `?v=20261015-desempenho1`.

## Feito em 15/10/2026, segunda leva (em produção)

Testes: 343 Python e as 16 suítes de navegador, contra a 18711.

- **Grades sem rajada de imagens.** `imagemDeGrade()` em `public.js`
  (IntersectionObserver com raiz no `<main>`, margem de 600 px) no catálogo
  de Personagens, no Explorador e em Artefatos. Imagens no 1º segundo:
  162 → 109, 93 → 31 e 61 → 41. O Tier Maker ficou de fora (rola dentro de
  um painel próprio).
- **Catálogo reaproveita os cartões** (`cartoesCatalogo`, por idioma e
  catálogo). Com CPU 4×: limpar a busca de 327 → ~10 ms, favoritar de
  ~100 → ~22 ms.
- **Explorador:**
  - busca no catálogo de heróis pelo mapa (`heroisPorNome`) em vez de
    `find`;
  - voltar pelo histórico não baixa o índice de novo.
- **Troca de idioma sem vazamento:** chaves de nó num `WeakMap`
  (`_ptOriginalNos`).
- **Ícones de set, atributo e equipamento** em WebP sem perda (545 → 114 KB).
  `local_icon_url` prefere o `.webp` ao lado do `.png`, e o Pillow segue
  lendo o PNG.
- **Cartas de artefato 1x** (190 px): campo `arte_1x` no índice. Rolando o
  catálogo inteiro em tela comum: 15,9 → 5,1 MB.
- **Texturas do Spine em WebP sem perda** (`scripts/converter_spine_webp.py`,
  pixels conferidos): 433 → 284 MB nos 456 rigs; atlas e JSON com `?v=` por
  rig. A pose fica visível até a animação ficar pronta (transição suave).
- **Vídeos de ilustração** recodificados para 1280 px (VP9), gerados pelo
  `update_builds_media --miniaturas --ffmpeg`. O índice aponta para a
  versão leve quando ela existe.
- **Busca de jogador** (`e7_gg`, `tests/test_jogador_swr.py`):
  - com arquivo local, responde na hora e sincroniza em segundo plano
    (uma tarefa por jogador);
  - jogador novo sem vaga recebe 503 na hora;
  - campo novo `atualizando`.
- **Pré-carregamento de `/api/herois`** no `<head>`.
- **Ponto "ao vivo"** anima `transform`/`opacity` em vez de `box-shadow`.
- **Tipos corretos:** `.woff2` como `font/woff2`; `.atlas` como `text/plain`,
  agora comprimido em gzip.
- Versões: `public.js`, `public.css`, `builds.js`, `builds.css` e
  `spine-stage.js` em `?v=20261015-desempenho2`.

## Feito em 16/10/2026, terceira leva (em produção)

348 testes Python e as 16 suítes de navegador.

- **Tier Maker:** a bandeja carrega os retratos conforme rola (raiz do
  observador = a própria bandeja). Primeiros 3,5 s: ~150 → 95 imagens.
- **Animação nítida no celular:** o runtime igualava o canvas ao tamanho em
  CSS a cada quadro. Agora usa CSS × devicePixelRatio (teto 2×): 680×600 em
  vez de 340×300 num celular 2×, com a mesma caixa na tela. A medição da
  moldura continua em pixel de CSS, para o enquadramento não mudar.
- **Busca de jogador por servidor** (`e7_player_search`):
  - índice do mundo vencido sai na hora e renova em segundo plano, um
    download por mundo;
  - sem índice nenhum, quem pede junto compartilha o download;
  - parse, índice e gravação de até 26 MB rodam fora do laço. A maior
    pausa do laço caiu de 445 para 140 ms.

## Feito em 16/10/2026, quarta leva (em produção)

349 testes Python e as 16 suítes de navegador. Scripts em
`?v=20261016-desempenho4`.

- **Imagens dentro das notas:** WebP q85 do mesmo tamanho, gerado uma vez ao
  lado da cópia guardada (`<hash>_leve.webp`). Só é servido quando sai menor
  que a original. Banners de ~360 KB saem com ~21 KB (−94%).
- **Explorador:** o detalhe do herói monta só a seção aberta; as outras são
  montadas no primeiro clique na aba. "Mostrar mais" e troca de lado também
  refazem só ela. Com a CPU 4× mais lenta: 104 → 11 ms, 3.568 → 326 nós e
  787 → 3 imagens ao abrir.
- **GvG:** a última resposta de cada torre fica guardada por 60 s. A revisita
  desenha na hora, sem "Buscando...", e depois de um relato a busca vai ao
  servidor de novo.
- **Manifestos** (`samuh-builds.json`, `builds-media.json`,
  `animations.json`): o template passa `?v=<data do arquivo>`. Valem 30 dias
  no navegador e no cache da borda, e a rotina que regrava o arquivo troca o
  endereço.
- **JSON com ETag:** o gzip é guardado por (endereço, ETag) e não é refeito a
  cada pedido (8 a 25 ms nas respostas grandes). A serialização continua a
  cada pedido.
- **`admin.log`:** avisos do waitress saem com data e hora.

## Achados da auditoria e o que virou

Os achados de 15/10/2026, com os números medidos na época, e o que foi feito
com cada um nas levas acima.

### Alto

1. **Notas: miniaturas PNG de 420 KB.** O `#notas` baixava de 19 a 26 banners
   de 940×320 para desenhar em 120 px: 7,8 a 10,9 MB por visitante novo no
   desktop, com só 5 imagens diferentes. As imagens dentro das notas também
   eram PNG de até 1,6 MB (3 a 9 MB por nota aberta).
   - Feito: capa em WebP de 640 px (1ª leva) e imagens das notas em WebP q85
     (4ª leva).
2. **Explorador → Builds: ícone de artefato em PNG de 512–717 px desenhado
   em 30 px.** Eram 1,0 a 1,7 MB por herói.
   - Feito (1ª leva): `e7_image.icone_artefato_local(c)`, que prefere o WebP
     de 256 px (−90%); idem `melhorar_icone_artefato_url`.
3. **Link direto ou F5 numa aba qualquer mostrava e baixava a home antes.** A
   arte da home (153–356 KB, `fetchpriority=high`, sem lazy), o troféu e os
   avatares desciam em toda rota, e a home aparecia por ~0,9 s antes da aba
   pedida.
   - Feito (1ª leva): script no `<head>` que marca a rota direta e esconde
     `#boas-vindas`; `loading=lazy` na arte; `carregarLive()` só na home.
     `#samuh` caiu de 642 para 472 KB.
4. **Linha do Tempo em "Tudo": cada clique travava ~1 s em aparelho fraco.**
   São 917 barras e 2.417 retratos num `innerHTML`, e `tlData` criava um
   formatador de data em cada uma das ~1.900 chamadas.
   - Feito (1ª leva): reaproveitar `Intl.DateTimeFormat` e não redesenhar na
     volta à aba sem mudança.
   - Ideia para depois: virtualizar a lista.

### Médio

5. **Rajadas de imagens nas grades.** Personagens, Tier Maker, Explorador e
   Samuh pediam de 80 a 160 imagens no primeiro segundo; o lazy nativo baixa
   até 2.500 px fora da tela.
   - Feito: IntersectionObserver com margem (2ª leva; Tier Maker na 3ª).
6. **Texturas do Spine em PNG** (~1–1,6 MB por herói), com a arte da ficha
   vazia por ~2,8 s no celular.
   - Feito (2ª leva): WebP sem perda reescrevendo o `.atlas`, e a pose fica
     visível até o rig ficar pronto.
7. **Ícones PNG pesados:** `stat*_dt.png` com 30 KB cada para 19 px; 4
   artefatos sem WebP; `warm_cache.gerar_icones_leves()` fora da rotina
   diária.
   - Feito (1ª e 2ª levas).
8. **Catálogo de Artefatos: ~15 MB ao rolar**, com cartas de 378 px exibidas
   em 179 px.
   - Feito (2ª leva): variante 1x de 190 px (`arte_1x`).
9. **Vídeos `.webm` de 7 a 23 MB em 2366 px.**
   - Feito (2ª leva): recodificados para 1280 px (VP9).
10. **Catálogo de Personagens e Explorador recriavam todos os cartões a cada
    tecla ou filtro.** INP de 336 ms no celular.
    - Feito (2ª leva): os cartões são reaproveitados num `Map`.
11. **Busca de jogador esperava a API da Stove** (até 180 s) antes de
    responder.
    - Feito (2ª e 3ª levas): com arquivo local responde na hora e sincroniza
      em segundo plano; o índice de cada mundo renova em segundo plano.
12. **`/api/herois` só era pedido depois que o `public.js` executava.**
    - Feito (2ª leva): `<link rel=preload>` no `<head>` (~250 ms a menos).
13. **Ponto "ao vivo" animava `box-shadow`** e repintava a cada quadro.
    - Feito (2ª leva): anima `transform` e `opacity`.
14. **`.woff2` e `.atlas` saíam como `octet-stream`** (o `.atlas` sem
    compressão).
    - Feito (2ª leva): `mimetypes` para os dois.

### Baixo (situação em 09/12/2026)

- Feito:
  - manifestos com `?v=<data do arquivo>` (4ª leva);
  - troca de idioma sem vazar nós, com `WeakMap` (2ª leva);
  - Explorador monta só a seção aberta e o GvG guarda a última resposta
    (4ª leva);
  - `admin.log` com data e hora (4ª leva);
  - `/api/gvg/counters` de ~165 ms para ~13 ms (02/11; veja
    `otimizacao-consultas-2026-11-02.md`);
  - o núcleo `public.js` foi dividido e as abas grandes descem sob demanda
    (`public-<aba>.js`, nov/2026);
  - cache de builds em memória com teto (`BUILDS_MEMORIA_MAX`).
- Arquivos sem `?v=` (arte, rigs, `bba-cup.webp`) também podem ficar até 30
  dias em cache. Ao trocar algum deles mantendo o nome, a versão antiga pode
  demorar a sair; o que fazer depende da configuração do proxy (nota privada
  do dono).
- Ideias que ficaram para depois:
  - no boot, `aplicarIdiomaNoHtml` roda em PT à toa e `scrollTo` força layout
    (~70 ms no celular);
  - poses e retratos maiores que o espaço em telas DPR1;
  - avatar da Twitch de 300 px exibido em 58 px.

### Descartado pela verificação

- Fila do waitress: vinha das rajadas de estáticos, que o cache da borda já
  tirou da origem.
- Rodar a rotina em prioridade abaixo do normal: já roda em BelowNormal.
