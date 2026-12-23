# Navegação e carga do painel

> Como o painel guarda a tela no histórico do navegador e o que faz a segunda visita ser barata.

Feito em 04/09/2026 a pedido do Taka: voltar no navegador tem que voltar a tela
anterior, trocar de idioma não pode jogar para o início, e o site tem que
carregar rápido.

**Histórico: `pushState`, não `replaceState`.** Cada tela (aba, personagem,
artefato) grava um endereço. A armadilha: `trocarGuia()` sai cedo quando já
está na aba pedida, então voltar de `#personagem/Abigail` para `#personagens`
não desfazia nada — a ficha continuava aberta. Quem restaura precisa chamar
`mostrarCatalogo()` / `expMostrarGrade()` **explicitamente**, não confiar na
troca de aba. E o restaurador liga `restaurando = true` para não empilhar um
estado novo enquanto desfaz o anterior.

**Segunda visita: ETag, não max-age.** `_revalidavel()` no `admin.py` põe
`must-revalidate` + ETag em `/api/herois`, `/api/codex/artefatos` e
`/api/explorador` — os três respondem 304 sem corpo quando nada mudou (28 KB a
menos por revisita). `max-age` seria errado aqui: o catálogo muda quando sai
herói novo, e o painel refaz o índice sozinho a cada 5 min; com cache cego o
navegador não veria.

**O que mais pesava era desenho, não rede.** O boot montava os 388 cartões do
catálogo mesmo quando a página abria no Início. Tirar isso levou o `load` de
57 ms para 26 ms na revisita; o catálogo desenha quando alguém entra na aba.
As chamadas de boot vão em `Promise.all`. O `/api/live` demora ~450 ms mas está
fora do caminho crítico — não segura a pintura.

**Idioma em aba escondida (22/09/2026).** Trocar idioma não recarrega: só
`redesenharAbaAtual()` roda, para a aba à vista. As escondidas ficavam com o
texto velho (Explorador, GvG, Notas, filtros da Linha do Tempo). Agora
`trocarGuia` compara `idiomaDesenhadoPorAba[g]` (padrão: idioma da carga) com o
atual e redesenha na volta. Aba nova: basta ter o ramo dela em
`redesenharAbaAtual` — **não** pôr ouvinte próprio de `idiomaTrocado` no
tools.js (o antigo duplicava buscas do GvG e foi removido).

**Cache vencido sai na hora (22/09/2026).** Builds do fribbels (TTL 24 h) e a
lista de notas (15 min) entregam a cópia do disco e renovam por trás no loop de
fundo; falha na renovação segura a cópia velha por 30 min
(`BUILDS_ESPERA_APOS_FALHA`), para não martelar a API que já está recusando.
Desde 23/12/2026 os catálogos de heróis e de artefatos fazem o mesmo. Quem
precisa da lista nova na hora (a rotina diária e o bot) pede `esperar=True`.

**Nada lento no laço (23/12/2026).** Um laço asyncio só atende todas as rotas
que passam por `rodar()`: um arquivo lido nele com o disco lento parava junto a
ficha de outros heróis e a prévia de artefato. Leitura, gravação e conta pesada
do `e7_api` vão por `_fora_do_laco`; herói em dia na memória responde na thread
do pedido (`builds_em_dia`), sem passar pelo laço. Rota nova que use `rodar()`
precisa tratar o `TimeoutError`, senão vira 500 quando ele para. Quando o laço
não responde em 2 s, o `e7/e7_vigia.py` escreve no log do painel onde cada
thread estava: é por ali que se procura a causa de uma travada.

**Endereço sem # (24/11/2026, a pedido do Taka).** A aba vive no caminho
(`/personagens`, `/personagem/Belian`, `/nota-123`), não mais no hash. Os scripts
continuam pensando em `"#rota"`; a ponte são `rotaDoEndereco()` e `urlDaRota()`,
definidas no `<script>` do `<head>` do `public_page.html`, que também converte
link antigo com `#` antes de qualquer script ler. `ROTA_DO_SITE` (JS) e
`ABAS_DO_SITE`/`ABAS_COM_ITEM` + conversor `aba` (admin.py) listam as abas:
**aba nova precisa entrar nas duas listas**, senão o F5 nela dá 404. Voltar/avançar
chega por `popstate`; o `hashchange` só converte `<a href="#artefato/...">`.
O conversor existe porque um `<path:>` genérico trocava 404 por 405 em POST.

Relacionado: [compendio-herois-artefatos](compendio-herois-artefatos.md), [notas-atualizacao-stove](notas-atualizacao-stove.md).
