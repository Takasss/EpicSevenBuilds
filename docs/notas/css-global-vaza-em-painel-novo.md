# CSS global vaza em painel novo

> "O public.css estiliza `section` e `section > header` no global; markup novo herda caixa-alta dourada sem ninguém pedir."

O `estatico/public.css` tem regras de **elemento**, não de classe, para os
cartões do painel:

```css
section { background: var(--painel); border: 1px solid var(--borda); border-radius: var(--r); overflow: hidden; }
section > header { padding: 13px 16px; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid var(--borda); }
section > header h3 { margin: 0; font-size: 13px; text-transform: uppercase; letter-spacing: .09em; color: var(--ouro); }
```

Elas valem para o documento inteiro, não só para dentro de `.conteudo`. Qualquer
aba nova que use `<section><header><h3>` — mesmo com CSS próprio em outro
arquivo — herda tudo isso.

**O sintoma engana.** Na ficha de personagem da aba de builds (12/09/2026), o
`<header>` virou `display:flex` e pôs elemento, classe, nome, estrelas e nível
numa linha só. No desktop isso até parecia intencional (lembra a faixa de cima
do jogo); no celular o nome quebrou letra por letra, na vertical. E o `h3` saiu
em caixa-alta dourada de 13px porque a regra de `font-size` foi vencida pela
classe, mas `text-transform` e `color` não tinham equivalente na classe nova.

**Regra:** classe ganha de elemento só nas propriedades que a classe declara. Ao
escrever markup semântico em painel novo, ou anula explícito
(`display:block; padding:0; border-bottom:none; text-transform:none; color:var(--ink)`),
ou usa `<div>` e não pega carona na cascata. Vale conferir também `.samuh-*` e
afins contra `section > .corpo` e `.topo`.

Testar em 390 px de largura pega isso na hora; em 1440 px passa batido.

Relacionado: [scripts-do-painel-escopo-global](scripts-do-painel-escopo-global.md), [painel-navegacao-e-carga](painel-navegacao-e-carga.md).

**Painel de ADM, 04/11/2026:** o inverso também morde. As regras do menu
lateral (`.guias`, `.guia`, `.rodape-lateral`) estavam dentro do bloco de CSS
da guia Jogador; apagar o bloco inteiro da guia levou o menu junto (ícones SVG
de 145 px em produção, sem erro no console). Antes de cortar um bloco de CSS
por comentário, conferir que seletor dele ainda casa com a página. O teste
"admin: menu lateral..." em `tests/test_site_browser.cjs` mede isso.
