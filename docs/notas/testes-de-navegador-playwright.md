# Testes de navegador (Playwright)

> Onde está o Playwright desta máquina e como rodar os tests/*_browser.cjs sem mexer no site no ar.

O Playwright **não** está no npm global nem no projeto: no PC de
desenvolvimento o pacote mora no `node_modules` do runtime de outra ferramenta,
dentro de `%USERPROFILE%\.cache\` (os navegadores em
`%LOCALAPPDATA%\ms-playwright`). Sem apontar o `NODE_PATH` para o
`node_modules` que tem o `playwright`, `require('playwright')` falha e parece
que não dá para rodar. Quem clonou o projeto pode instalar o `playwright` numa
pasta à parte (`npm install playwright` e `npx playwright install chromium`) e
apontar o `NODE_PATH` para o `node_modules` dela.

Rodar contra o servidor isolado, não contra o painel da 8711 (que é o site
público):

1. `py -3 tests/test_site.py --serve` (sobe na 18711, sem bot nem agendador)
2. `NODE_PATH=<pasta node_modules com o playwright> SITE_TEST_URL=http://127.0.0.1:18711 node tests/test_<nome>_browser.cjs`
   para `site`, `builds`, `home`, `optimizer`, `arena`, `samuh`.
3. Encerrar o processo da 18711 no fim.

Em 24/09/2026 eram 83 testes nas seis suítes. Os que conferem nome de herói
exibido usam `window.nomeHeroi(nome)` no esperado, porque o site mostra o nome
no idioma da tela (ver [nomes-de-heroi-em-pt](nomes-de-heroi-em-pt.md)).
