# Testes de navegador (Playwright)

> Os tests/*_browser.cjs usam o Playwright, que não faz parte do projeto, e rodam contra um servidor isolado, nunca contra o site no ar.

O Playwright **não** faz parte do projeto: no PC de desenvolvimento o pacote
vem de fora da pasta do projeto, de outra ferramenta. Por isso um
`require('playwright')` que não acha esse pacote falha e parece que os testes
não rodam.

Os testes de navegador rodam contra um servidor isolado na porta 18711, que o
`tests/test_site.py` sobe sem bot nem agendador; o painel da 8711 é o site
público e não entra nos testes. Em setembro de 2026 as suítes eram `site`, `builds`,
`home`, `optimizer`, `arena` e `samuh`.

Em 24/09/2026 eram 83 testes nas seis suítes. Os que conferem nome de herói
exibido usam `window.nomeHeroi(nome)` no esperado, porque o site mostra o nome
no idioma da tela (ver [nomes-de-heroi-em-pt](nomes-de-heroi-em-pt.md)).
