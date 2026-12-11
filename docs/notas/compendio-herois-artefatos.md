# Compêndio de heróis e artefatos

> "De onde vem o texto de habilidade, exclusivo, despertar e artefato — e as três convenções de dado que não são adivinháveis."

O `e7_codex.py` (criado em 2026-09-04) alimenta a aba Artefatos e os blocos de
habilidade / exclusivo / despertar / status-imprint da aba Builds.

**Por que a fonte é de terceiro.** Nenhuma API oficial publica texto de
habilidade. Os catálogos da Smilegate em `static-pubcomm.onstove.com/gameRecord/
epic7/` (`epic7_hero.json`, `epic7_artifact.json`) trazem só nome e código, em
dez idiomas; `epic7_skill.json` responde 403 e a página de gameinfo saiu do ar.
O texto vem do CeciliaBot (`cecilia-bot-api.vercel.app/api/v1`, endpoints
`getList?list=` e `getItem?list=&id=`) e é **espelhado em `cache/codex/`** — o
painel lê disco, nunca a API deles, então serviço fora do ar não derruba a aba.
Mesma postura do acervo de RTA em [explorador-acervo-proprio](explorador-acervo-proprio.md).

**Três convenções que custaram a achar** (todas conferidas contra a tela deles):

1. **Fração vem dividida por dez.** `0.035` é 35%, `0.12` é 120%. Multiplicar
   por 100 dá o número errado por um fator de dez. Valor acima de 1 já é cheio.
2. **Qual ponta da lista de `values` ler muda por tipo.** Artefato mostra o
   rank máximo (última entrada); habilidade mostra o valor base (primeira) e o
   que cada aprimoramento soma aparece à parte.
3. **Marcadores no texto:** `**assim**` é efeito, `++assim++` é buff,
   `--assim--` é debuff. Renderizar como nó de texto, nunca como HTML.

**A tradução oficial em pt não é confiável para artefato.** Item ainda sem nome
traduzido herda o nome de outro, então dois códigos apontam para o mesmo texto
("3F" aparecia como "A Coroa da Pequena Rainha"). `_nomes_oficiais` descarta
nome repetido — sobram 272 de 288 artefatos e 385 de 388 heróis. Nome de herói
é confiável.

**Tabelas derivadas** (despertar por classe×signo, custo por raridade, grade de
imprint) foram extraídas do bundle deles e ficam no topo do `e7_codex.py`. Não
mudam com patch: são regra de jogo. Conferência que vale repetir se mexer na
calculadora — Abigail, nível 60, 6★, desperta, sem mais nada: **984 / 6266 /
637 / 117**, os mesmos números do `herodata`.

**Tradução para pt-BR.** Não existe fonte com o texto do jogo traduzido — nem
a Smilegate, nem `CeciliaBot/E7Tools` (o `locales/pt` de lá só tem nomes, e
mal traduzidos: "Ravi apocalipsis"). Então a tradução é escrita à mão e mora
em `cache/codex/traducoes.json`, casando **texto original -> português**, fora
do espelho para refazer o espelho não apagar nada. `traduzir_codex.py` separa o
que falta em baldes (skills / exclusivo / artefatos / historias) e junta os
lotes prontos, conferindo que cada `{{variable}}` reaparece na tradução — se
sumir um, a frase perde um número e ninguém nota lendo em português. Os 274
termos fechados (nome de buff, debuff, efeito e rótulo de aprimoramento) já
estão 100% traduzidos; o texto corrido são ~368 mil caracteres e vai por lote.

Detalhe que custou tempo: o texto vinha com **espaço inquebrável** (U+00A0) no
fim de algumas frases, o que criava chave diferente da mesma frase sem ele.
`e7_codex._limpo()` normaliza na entrada do espelho.

**Como o número muda com o aprimoramento** (a regra é diferente nos dois):
habilidade soma **cumulativamente** os degraus de `values[i]` até o nível
ligado — sem aprimoramento é só `values[i][0]`, no máximo é a soma toda;
artefato guarda `[valor no rank 1, valor no rank máximo]` e a tela alterna
entre os dois. Confundir os dois dá número errado sem parecer errado.

**Armadilha do Flask:** `jsonify` ordena as chaves de objeto em ordem
alfabética, e isso embaralhava a escada de imprint (A vinha antes de B). Onde
a ordem é informação, mandar **lista de pares**, não dicionário.

**Idioma da página (BR/EN).** O botão fica no topo e **não recarrega** — a
primeira versão recarregava e o Taka reclamou (04/09/2026) de ser jogado para a
tela inicial. Agora `trocarIdioma()` desfaz a troca de texto do HTML (o
português original de cada nó fica guardado em `_ptOriginal`) e redesenha só a
aba aberta, mantendo o hash. Três camadas: texto do jogo vem do
servidor (`?idioma=en` devolve o original em inglês, sem passar pela tradução);
texto do HTML é trocado por nó de texto contra o dicionário `ESTATICO_EN`; e o
que o JavaScript escreve passa por `T()`. Os filtros de busca aceitam o nome
nos dois idiomas — `nome_pt` viaja junto no catálogo só para isso.

**Nome de artefato: as três fontes erram, cada uma do seu jeito.** O catálogo
oficial da Smilegate herda nome de outro item nos códigos `ef5xx` (o ef510
aparece como "Elbris Ritual Sword", que é o efk02). O do fribbels guarda grafia
velha ("Succubus Mirror" para o ef427) e indexa **por nome**, então o mesmo
código entra duas vezes com grafias diferentes ("Fullmetal's" e "Fullmetals") —
foi isso que punha artefato repetido na grade. O compêndio erra o código de uns
poucos ("Pipette Lance" gravado no efw36, que é o Ruyi Jingu Bang).

`e7_codex._resolver_en()` cruza os três: quando oficial e fribbels **concordam**,
são duas fontes independentes e isso basta; quando divergem, o compêndio
desempata, e sem ele o fribbels. A grade é chaveada por **código**, nunca por
nome. Resultado: 267 artefatos na grade, nenhum repetido.

Nome em pt repetido tem duas causas e só uma é erro: o mesmo item sob dois
códigos (relançamento — o inglês também é igual, o nome vale para os dois) ou
item sem tradução que herdou o do vizinho (o inglês diverge). Os quatro casos
ambíguos vão declarados em `NOME_PT_DONO`, conferidos contra o coreano, e o mapa
fica inerte no dia em que a tradução sair.

O `identifier` do compêndio também erra: a "Pipette Lance" vem marcada como
efw36 (que é o Ruyi Jingu Bang) e a "Midnight Pizza Delivery" como "art4_39",
que nem é código de jogo. `_chave_artefato()` só aceita o identifier se ele
tiver a cara de código (`^ef[a-z0-9]{3}$`, verdade para os 279) **e** se o
catálogo não disser que aquele código pertence a outro nome; senão vale a busca
pelo nome. Isso recuperou a carta de três artefatos.

**Imagem: tudo local, nada remoto.** A aba serve 100% de `cache/assets/`. Os
artefatos de **1★ e 2★ estão fora da grade** (`RARIDADE_MINIMA_ARTEFATO = 3` no
`admin.py`) — são os doze iniciais, e eram justamente os únicos sem carta
espelhada, aparecendo como ícone quadrado servido pela Smilegate.

**Três fontes de arte de carta**, tentadas nesta ordem pelo `--imagens`: o
repositório do CeciliaBot (indexado pelo id interno deles), o **epic7db**
(`epic7db.com/images/artifacts/<slug>.webp`, casado por nome porque eles não
expõem o código do jogo) e, por último, o ícone quadrado da Smilegate. Os dois
sites dataminam em ritmos diferentes, então um cobre o que o outro não tem.

Sobram **três sem imagem em fonte nenhuma** (ef437, ef511, efr34): a Smilegate
responde 403 e o espelho do analyzer 404. O aquecimento tenta as duas a cada
passada e escreve quem falhou em `cache/codex/sem_imagem.json`; a API então nem
manda a URL, senão o navegador espera o 403 lento com a imagem quebrada na
tela — a carta ganha um marcador tracejado na hora. A lista é reescrita inteira
toda vez, então o código sai dela sozinho quando a imagem aparecer.

**Atualização de 12/09/2026, a pedido do Taka: conferido, e a lista já não bate
com o disco.** `sem_imagem.json` ainda cita `ef437` (código que nem existe mais
no compêndio atual) e nunca chegou a registrar `ef511`, mas a checagem direta
contra `cache/assets/` mostrou os 265 artefatos elegíveis (raridade ≥ 3) **todos
com `arte` em disco** — inclusive `ef511` e `efr34`, que já têm `arti_{id}.webp`
salvo (só falta o ícone quadrado auxiliar de `ef511`, que a tela nunca usa
porque `arte` vem primeiro no `artCartao()` do `public.js`). Conferido também ao
vivo: nem o site do CeciliaBot (277 imagens de carta, todas HTTP 200) nem o
compêndio local têm artefato faltando imagem hoje. `sem_imagem.json` é só
reescrito na próxima passada do aquecimento — por ora está desatualizado, não
errado.

**Quarta fonte de arte, descoberta nesta conferência: e7codex.com.** Site
brasileiro (menu PT/EN), 295/295 artefatos e 387 heróis cobertos na hora da
conferência. Arte de artefato em
`https://e7codex.com/assets/_artifacts/{art_id}_fu.png` (mesmo `art####` do
CeciliaBot/nosso cache — dá para tentar direto pelo `id` do compêndio); arte de
herói em `https://e7codex.com/assets/{codigo}_{forma}/thumb.png` (miniatura) ou
`/pose.png` (versões maiores, ao menos para os destaques da home). Vale como
quarto fallback se um artefato ou herói recém-lançado não tiver imagem em
nenhuma das três fontes de cima — mas não foi integrado ao `--imagens` ainda,
é só uma fonte mapeada para quando fizer falta.

## Herói novo não aparecia: três causas somadas (17/09/2026)

O Taka reportou ver personagens novos no e7codex e não no painel. Eram **Haru
(c1192, lançado naquele dia) e Renoa (c1193)**. Três problemas empilhados:

1. **O `herodata` do fribbels está atrasado, e é dele que sai o índice.**
   `e7-optimizer-game-data.s3-accelerate.amazonaws.com/herodata.json` estava
   **parado desde 03/09** (conferido pelo `Last-Modified`) com 388 heróis. É a
   fonte de `indice.herois`, ou seja, de quem existe na aba Builds. Enquanto
   isso o catálogo oficial da Smilegate (`epic7_hero.json`) tinha sido
   atualizado **naquele mesmo dia**, com 390 e os dois heróis novos. Lição:
   **para saber quem existe, a Smilegate é a fonte atual; o fribbels é o que
   tem status numérico, e ele atrasa dias — ou para de vez.**

2. **O compêndio do CeciliaBot cadastra o herói com `id` vazio.** A API deles
   já tinha os dois (388 entradas), mas ambos com `"id": ""` — o código do jogo
   ainda não preenchido. Como `_espelhar` chaveava por esse campo, os dois
   caíam na **mesma chave vazia** e eram descartados: o espelho ficava com 386.
   Corrigido com `_chave_heroi()`, que cai para o nome contra o
   `nomes_pt.json` (que vem do catálogo oficial e já traz c1192/c1193). Mesmo
   padrão do `_chave_artefato`, que já fazia isso.

3. **Sem imagem.** `warm_cache.baixar_rostos_do_catalogo` tira as imagens do
   `assets` de cada entrada do herodata, então herói que só o compêndio conhece
   nasce sem nada. Agora `_retratos_do_e7codex()` (no `--imagens`) busca as
   **três** no e7codex: `face_<cod>_s.png` -> `rosto_` (retrato da lista),
   `face_<cod>_l.png` -> `arte_` (faixa do cartão) e `face_<cod>_su.png` ->
   `portrait_<cod>_su.png` (a arte grande do topo da ficha — sem ela a página
   escrevia "Arte indisponível"). **O caminho não é dedutível do código** (Haru
   em `assets/c1192/`, Renoa em `assets/c1193_1/`), por isso o `units.json`
   deles é consultado. Precisa de User-Agent de navegador, senão é 403.

   O `portrait_` vai **sem converter** (`_baixar_bruto`): a ficha acha o
   arquivo pelo nome do endereço remoto, que termina em `.png`, então gravar
   WebP com nome `.png` seria mentira no Content-Type. O lado do `admin.py`
   também precisou de remendo: `e7_api.get_hero_portrait_url` procura o código
   no catálogo do fribbels e voltava vazio, então a rota monta o endereço
   padrão a partir do código do índice quando isso acontece.

## Quatro lugares filtravam pelo herodata, não um

Vale a regra geral, porque cada um apareceu como um "bug" separado e o Taka
teve de reportar quatro vezes: **qualquer lista que começa em
`herodata.json` e decide "quais heróis existem" está atrasada.** Todas
precisam da mesma união (herodata ∪ compêndio ∪ anunciados). Os quatro:

| onde | o que faltava |
|---|---|
| `admin._completar_com_o_compendio` | o herói na aba Builds |
| `download_animations.py` | o visualizador Spine ao vivo |
| `update_builds_media.py` | a galeria e o artefato associado |
| `e7_codex.baixar_imagens` (`conhecidos_herois`) | retrato, arte e a arte grande |
| `admin.api_codex_artefatos` | o artefato novo na aba Artefatos |

Ao mexer em algo que liste heróis **ou artefatos**, conferir se a origem é o
catálogo do fribbels puro.

## Artefato novo: a mesma história, um arquivo adiante (17/09/2026)

Idêntico ao dos heróis, e pelo mesmo motivo:

* `artifactdata.json` do fribbels: 279 códigos, sem `efw42` (Custom-Made Power
  Anchor, da Haru) nem `efr35` (Sorrow of the Rose, da Renoa). Oficial da
  Smilegate: **290**, com os dois.
* A API do CeciliaBot tinha os dois, com **`id` e `identifier` vazios** — então
  `_chave_artefato` caía em `item.get("id")`, os dois colidiam na chave vazia e
  o espelho ficava em 277 de 279. Resolvido somando
  `_codigo_oficial_de_artefato_por_nome()` (lê `nomes_pt.json`) na cadeia de
  saída, ao lado do `_codigo_por_nome()` que lê o fribbels.
* A aba itera o catálogo do fribbels, então precisou da mesma costura do índice
  de heróis. **Em cópia** (`dict(catalogo)`): `get_artifact_catalog` devolve o
  dicionário em cache, compartilhado entre requisições.

**O cartão "Artefato associado" casava por `id`**, e o artefato novo tem `id`
vazio no compêndio — então `codigo` saía `None`, e o `builds.js` só desenha o
link *"Ver efeitos do artefato ↗"* e o nome em pt quando há código. Agora o
`gerar()` cai para o **nome** quando o id não resolve. Isso não consertou só os
dois novos: os 143 artefatos associados do manifesto passaram a ter código
(antes alguns ficavam sem). A carta local também passou a aceitar o slot
`arti_db_<codigo>.webp` além do `arti_<id>.webp`.

**A arte da carta** vem do `artifacts.json` do e7codex (arquivo separado do
`units.json`), gravada em `arti_db_<codigo>.webp` — a casa de reserva que o
`arte_por_codigo` já consultava para o epic7db. Escolhida de propósito: ela é
indexada pelo **código**, e não pelo `id` interno, que nesses artefatos vem
vazio do compêndio. Zero mudança na rota.

O `artifacts.json` deles traz `new`/`new_since` e `announced`, então o selo de
artefato passou a sair daí também (`_estado_de_artefato`), com a mesma regra e
as mesmas cores dos heróis. Saiu o `ARTEFATOS_NOVOS_PADRAO` escrito à mão do
`public.js`.

## O visualizador ao vivo (Spine) também filtrava pelo herodata

Terceiro lugar com o mesmo defeito, achado quando o Taka notou que Haru e Renoa
ficavam com **arte parada** enquanto o resto do elenco tem o boneco animado.

O `download_animations.py` espelha os rigs do e7codex (mesma fonte) e monta o
`static/animations.json`, mas montava o alvo assim:
`codigos = {info["code"] for info in get_herodata().values()}` — o herodata
congelado de novo. Herói fora dele não entrava no manifesto e a ficha caía na
imagem estática. Agora soma `e7_codex.herois()` e os anunciados, igual ao
`admin._completar_com_o_compendio`.

**Dois scripts não estavam na rotina diária**, e era por isso que o problema
voltaria a cada lançamento. Entraram no `daily_explorer.bat` depois do
`warm_cache.py`:

* `download_animations.py` — rigs Spine. Passada sem novidade ~7 s; 0,49 GB em
  `cache/assets/spine`.
* `update_builds_media.py --artes --miniaturas` — galeria e artefato associado.
  Ganhou o argumento `indice` opcional: sem caminho ele baixa o `units.json`
  sozinho (com User-Agent de navegador, senão 403), que é o que permite rodar
  sem ninguém por perto. Passada sem novidade < 1 s.

  **As duas flags importam.** Sem elas sai só o índice, apontando para a fonte
  remota, e a prévia da galeria do herói novo fica diferente da dos outros —
  foi exatamente o que o Taka viu. `--artes` gera a pose local otimizada
  (`builds_pose_<cod>.webp`, 1400x1700) e `--miniaturas` extrai um quadro
  parado de cada animação para servir de capa (`builds_frame_*`), escolhendo
  o quadro pelo desvio padrão do brilho porque o primeiro costuma ser preto.
  Depois `preparar_reduzidas` faz as versões `_1x` para tela de densidade
  simples — **mas só quando a arte passa de 700px de largura**: a pose da
  Renoa tem 620 e fica sem `_1x` de propósito, com o `srcset` de fora.
  Precisa de Pillow; o ffmpeg só entra em ilustração em vídeo (`.webm`), e as
  recentes vêm em WebP animado, que o Pillow lê.

Detalhe do casamento de código: o rig quase sempre é `<codigo>`, mas lançamento
recente costuma vir só como `<codigo>_1` — o `escolher_rigs` já tentava os
dois, e é por isso que Renoa (c1193_1) e Mei Lin (c1191_1) funcionaram sem
mexer nele, enquanto Haru veio como `c1192` seco.

## O selo "Novo" agora sai da data, não da ordem do arquivo

Era `_ultimos_herois_novos()` = as duas últimas chaves do herodata. Dois
defeitos: dependia da ordem de inserção de arquivo de terceiro e, com o arquivo
parado, ficou grudado em Lisette/Politis enquanto a Haru saía sem selo. Havia
ainda um `HEROIS_NOVOS_PADRAO` escrito à mão no `public.js` com os mesmos dois
nomes.

Agora `_espelhar_lancamentos()` guarda em `cache/codex/lancamentos.json` (do
`units.json` do e7codex) a data de lançamento, o campo `announced`, e ainda
nome/raridade/elemento/classe. `_estado_de_lancamento()` devolve dois conjuntos:

* **novo** — só quem tem a **data máxima**, não uma janela de dias. O Taka foi
  explícito: "como entrou novos chars, os últimos têm que deixar de ser novos".
  Uma janela de 21 dias deixava Haru, Lisette e Politis com selo ao mesmo
  tempo. Com a data máxima, entrar herói novo tira o selo do anterior na hora,
  e dois que saiam no mesmo dia ficam os dois.
* **anunciado** — vem do campo **`announced`** do e7codex, e **não** de "está
  sem data de lançamento". Essa distinção importa: o `Support Model Brinus`
  (c1098) também não tem data e não é lançamento nenhum, é unidade antiga que
  nunca saiu — o próprio e7codex não põe selo nele. Selo azul vazado em vez do
  dourado, com dica explicando; os dois lidos como a mesma coisa fariam o
  herói indisponível parecer recém-saído.

Em 17/09/2026: Haru sozinha como nova, Mei Lin e Renoa anunciadas.

**Herói anunciado entra na aba mesmo sem catálogo nenhum.** A Mei Lin (c1191)
só existe no e7codex — nem Smilegate, nem fribbels, nem compêndio. Foi pedido
explícito do Taka ("tem mais um char anunciado mei lin, porque ela não tá no
site"). Por isso o espelho de lançamentos carrega nome/raridade/elemento/classe:
é o que permite desenhar o cartão dela. A ficha dela nasce sem habilidade e sem
status, e **é honesto que nasça** — o herói ainda não existe no jogo. O
`_completar_com_o_compendio` soma as duas origens (compêndio + anunciados) e o
`_mtime_compendio` vigia os dois arquivos.

**A costura no painel:** `_completar_com_o_compendio()` no `admin.py` soma ao
catálogo do fribbels os heróis que só o compêndio tem (nome, raridade, classe,
elemento). O `_indice_em_dia()` agora vigia o **mtime dos dois** arquivos —
vigiando só o herodata, herói novo esperava um reinício. Resultado: 390 na aba,
igual ao catálogo oficial.

**O que esses heróis não têm, e está certo:** o bloco numérico de status médio,
que só existe no herodata. A ficha mostra "—" e esconde o resto. Habilidades,
despertar e o Status/Imprint calculado **funcionam**, porque saem do compêndio.
O `test_site.test_base_de_atributos_cobre_o_catalogo` foi afrouxado para exigir
base só de quem tem herodata — ele pegava exatamente isso.

**Cobertura:** 384 de 388 heróis e 265 de 265 artefatos elegíveis da grade (ver
conferência de 12/09/2026 acima). O que falta é lançamento recente; a tela
mostra os números e esconde os blocos de texto em vez de quebrar.
`explorador_diario.bat` roda `e7_codex.py` e `--imagens` no fim de cada passada
(3x/dia) — quando nada mudou são duas chamadas e acabou.

**O que atualiza sozinho.** `explorador_diario.bat` (3x/dia) faz quatro coisas:
varre partidas, reagrega o Explorador, renova os catálogos + espelha o compêndio
e as imagens, e roda o `aquecer_cache` para a arte de quem entrou no catálogo.
O painel refaz o índice de heróis quando o `herodata.json` muda de mtime
(confere a cada 5 min) — antes o índice era montado só na subida do processo e
**herói novo só aparecia depois de reiniciar**, o que na prática só acontecia
quando a máquina reiniciava. O que **não** é automático: a tradução do texto
novo, que chega em inglês até alguém traduzir.

**O que saiu:** o bloco "Desempenho no RTA" da página do personagem, a pedido
do Taka. Com ele saíram `_rta_do_heroi` e `_tem_na_liga` do `admin.py`; a
`e7_gg.analise_de_herois` continua no módulo mas **ficou sem nenhum chamador**.

Relacionado: [fontes-dados-pvp-e7](fontes-dados-pvp-e7.md), [explorador-acervo-proprio](explorador-acervo-proprio.md).

## Lançado sem `released` e artefato sem nome (31/10/2026)

O Taka viu a Moro Coelhinha Detetive (c2187) e o artefato da Yufine Coelhinha
Mafiosa no e7codex e não no site. Duas falhas no `_espelhar_lancamentos`:

* O e7codex marcou a Moro só com `new`/`new_since`, **sem `released` e sem
  `announced`**. Ficava sem data (sem selo) e o `_completar_com_o_compendio`
  só somava anunciados, então sem compêndio ela nem existia. Agora `data` cai
  para `new_since` e entra no índice quem tem data **ou** anúncio.
* O `art0251` veio **sem nome** (há outros 15 sem nome, itens velhos). O
  casamento é por nome, então era descartado. `_casar_artefatos_sem_nome`
  pareia quando sobra exatamente um novo/anunciado sem nome lá e um código
  oficial com prefixo de classe que ninguém reclama (aqui o efk26, "A Boss's
  Dignity"). Raridade assumida 5, classe pelo prefixo (`CLASSE_POR_PREFIXO`).

**Trajes e exclusivo (01/11/2026):** nome de traje só existe em inglês (e7codex); a versão PT é
tradução minha em `TRAJES_PT` no `scripts/download_animations.py` — traje novo sai em inglês até
entrar lá. O manifesto do servidor é mais novo que o do PC, porque o servidor regenera o
`static/animations.json` (por isso a publicação nunca o envia). Exclusivo de efeito único vem do CeciliaBot com
duas vagas vazias (a nota oficial confirma: exclusivo novo tem efeito único); o `admin.py` filtra
efeito sem texto. Nome de exclusivo que falta no CeciliaBot sai da nota da Stove que o lançou — a
tabela costuma ser IMAGEM (cloudfront), então o nome é lido na imagem e escrito em `NOMES_DE_EXCLUSIVO` no admin.py.
As notas não trazem nome PT de nada (fórum só em inglês; o PT da aba é Google).
