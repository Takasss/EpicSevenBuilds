# Infinity mata a tela

> "O jsonify do Flask escreve Infinity cru, que é JSON inválido; a resposta chega inteira e a tela morre ao ler, e nenhum teste em Python vê."

Achado em 10/09/2026 no otimizador, testando na tela.

`float("inf")` numa resposta de rota sai do `jsonify` como o literal
`Infinity`. Isso **não é JSON válido**: o `json.loads` do Python aceita, o
`JSON.parse` do navegador recusa com `SyntaxError: Unexpected token 'I'`.

**Por que dói tanto:** a requisição responde **200**, o corpo chega **inteiro**,
o `curl` mostra tudo certo, e o teste em Python passa. Quem quebra é só o
navegador, no `await r.json()` — então a tela fica inerte com um erro no
console, exatamente o sintoma de arquivo morto, mas a causa é o servidor.

Foi o que acontecia no `/api/otimizador/buscar`: o filtro sem máximo guardava
`float("inf")` e devolvia isso em `filtros`. Ponta aberta agora vai como
`None` — que é o que ela é ("sem máximo"), e é JSON válido.

**Como um teste sem navegador enxerga:** `json.dumps(resposta, allow_nan=False)`
levanta em vez de emitir o literal. É o que o teste do
`teste_ferramentas.py` faz agora. `allow_nan=False` é a única forma de um
teste em Python enxergar essa classe de bug.

**Onde mais pode estar:** qualquer rota que devolva média, divisão ou
`float("inf")` de sentinela pode emitir `Infinity` ou `NaN` do mesmo jeito.
Não foi varrido o painel todo — só o otimizador foi corrigido.

Relacionado: [scripts-do-painel-escopo-global](scripts-do-painel-escopo-global.md), [aba-ferramentas-e-gvg](aba-ferramentas-e-gvg.md).
