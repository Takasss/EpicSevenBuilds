# Scripts do painel e escopo global

> Os JS do painel dividem um escopo global só; declarar o mesmo nome duas vezes mata um arquivo inteiro em silêncio.

O `public_page.html` carrega `public.js` e `ferramentas.js` como scripts
clássicos (`<script src>` com `defer`, sem `type="module"`). Os dois dividem
**um único escopo léxico global**: um `const`/`let`/`class` no topo de um
arquivo colide com o mesmo nome no topo do outro.

**A colisão não dá erro em runtime — dá `SyntaxError` no parse.** O arquivo
inteiro é descartado antes da primeira linha rodar. Foi o que aconteceu em
09/09/2026: `ferramentas.js` redeclarava `const $` (já declarado em
`public.js:3`) e as três abas dele — Otimizador, GvG e Loja do Garo — ficavam
sem nenhum comportamento. Pintavam o HTML estático e nada respondia.

**Por que ninguém percebeu:** o `public.js` chama as funções do outro arquivo
com guarda (`if (typeof carregarOtimizador === "function")`). Com o arquivo
morto, a guarda simplesmente não dispara — sem erro visível, sem aba quebrada
na cara, só uma tela inerte. O único sinal fica no console do navegador.

**Como declarar coisa nova em arquivo secundário:** ou usa um nome com prefixo
próprio do módulo, ou publica sem declarar (`window.X = window.X || ...`), que
não conflita com o `const` léxico do `public.js` e ainda funciona se o arquivo
for carregado sozinho. Antes de adicionar um terceiro `.js`, vale varrer os
nomes de topo em comum entre ele e os já carregados.

## A irmã da colisão: zona morta temporal (10/09/2026)

O mesmo escopo compartilhado tem uma segunda armadilha, e ela não é colisão de
nome — é **ordem de execução dentro do próprio arquivo**. O `ferramentas.js`
tinha a auto-inicialização (`inicializarModuloFerramentas()`) no meio do
arquivo, e um `let otimOpcoes` declarado depois. `let`/`const` são içados mas
não inicializados: chamar a função antes daquela linha executar levanta
`ReferenceError: Cannot access 'otimOpcoes' before initialization` **no boot**,
e o painel de filtros inteiro nascia vazio.

O sintoma é igual ao da colisão (tela inerte, erro só no console), mas a causa
não: o arquivo carregou inteiro, e é a chamada que veio cedo demais.

**Regra:** o bloco que dispara a inicialização é a **última coisa** do arquivo.
Assim toda declaração de topo já rodou quando ele chama qualquer função.

## A terceira armadilha: a corrida do link direto (13/09/2026)

Achada montando a aba Linha do Tempo. O `public.js` restaura o endereço na
subida e chama a função da aba atrás de `if (typeof tlCarregar === "function")`
— mas quem **define** essa função é o `ferramentas.js`, que roda depois. Entrar
direto em `#timeline` (recarregar com o hash, ou abrir o link) é uma corrida:
perdendo, a guarda não dispara e a aba fica no "Carregando…" para sempre.

**Sintoma idêntico ao da colisão e da TDZ** — tela inerte —, mas aqui o console
fica **limpo**, porque `typeof` de nome indefinido não levanta nada. Nem o
`catch` da função de carga ajuda: ela nunca foi chamada.

Piorou quando uma outra sessão inseriu um `otimizador-config.js` entre os dois
no HTML: antes eu vinha ganhando a corrida por sorte de timing.

**O conserto fecha os dois lados.** No fim de `tlLigarEventos()` (que roda pelo
`inicializarModuloFerramentas`, no fim do arquivo):

```js
if (!painel.classList.contains("oculto")) tlCarregar();
```

Conferir a **classe do painel**, não a variável `guia` — `guia` mora no
`public.js` e pode não estar pronta. Assim as duas ordens funcionam: se a
restauração veio primeiro, o painel já está à vista e carregamos aqui; se vier
depois, a função já existe e a guarda dela dispara.

## Cache: o `?v=` e duas sessões mexendo no mesmo HTML

O `?v=N` na tag é manual. Mexeu no arquivo, sobe o número — senão o navegador
serve o antigo e parece que a correção não pegou.

**Armadilha nova (13/09/2026):** trocar a versão com `str.replace("v=antiga",
"v=nova")` **falha em silêncio** quando outra sessão já trocou aquele token no
meio do caminho — o replace não casa, o arquivo não muda, e você fica testando
JS velho achando que é bug do seu código. Foi o que me fez caçar uma
sobreposição de barra que eu já tinha corrigido. Depois de subir a versão,
**conferir no navegador** qual URL a tag realmente tem
(`document.querySelector('script[src*="ferramentas"]').src`) antes de concluir
qualquer coisa sobre o comportamento.

Relacionado: [painel-navegacao-e-carga](painel-navegacao-e-carga.md), [aba-ferramentas-e-gvg](aba-ferramentas-e-gvg.md).
