# Como contribuir

Obrigado por querer ajudar! O EpicSevenBuilds é um projeto de fã, sem fins
lucrativos, feito para a comunidade de Epic Seven em português.

## Encontrou um problema ou tem uma ideia?

- **Problema no site ou no bot:** abra uma [issue](../../issues) dizendo o que
  aconteceu, em que página, e o que você esperava. Se puder, coloque um print
  e a versão que aparece no fim da aba **Sobre** do site (por exemplo, `v1.0.0`).
- **Ideia de melhoria:** abra uma issue explicando a ideia e por que ela
  ajudaria quem usa o site.
- **Falha de segurança:** não abra issue pública. Veja o [SECURITY.md](SECURITY.md).

## Quer mandar código (pull request)?

1. Para mudança grande, abra uma issue antes e combine a ideia. Assim ninguém
   perde tempo com algo que não vai entrar.
2. Faça um fork, crie um branch a partir do `main` e mande a PR.
3. Uma PR por assunto, com uma descrição do que mudou e de como testou.
4. Este repositório é uma cópia automática do repositório de trabalho, que é
   privado. Uma PR aceita aqui é levada para lá pelos mantenedores e volta
   para cá na próxima cópia.

### Testes

A pasta `tests/` tem testes em Python (`test_*.py`, com unittest) e testes de
navegador (`test_*_browser.cjs`, com o Playwright).

- Os testes em Python passam sem internet e sem nenhum dado baixado. Uns
  poucos conferem dados que ficam fora do git, na pasta `cache/` (catálogo de
  heróis, arte, compêndio, animações). Sem esses dados eles aparecem como
  **pulados** (`skipped`), o que não é erro.
- Os testes do otimizador não dependem desses dados. Sem o catálogo, eles usam
  uma ficha pequena com três heróis (`tests/test_fixtures/herodata-mini.json`).
- Os testes de navegador abrem o site num navegador de verdade e rodam contra
  o **servidor isolado de testes** (`tests/test_site.py`, porta 18711), nunca
  contra o site no ar nem contra o painel da porta 8711.
- O servidor de testes não liga o bot nem as rotinas agendadas. O que os testes
  gravam (edições, GvG, inventário) vai para uma pasta temporária, que some
  quando o servidor fecha.
- O decodificador do extrator de conta não faz parte do repositório público, e
  os testes dele também não estão aqui. O cliente do extrator (`app_desktop/`)
  continua público.

### Regras do projeto que pegam quem chega

As regras completas estão em [CLAUDE.md](CLAUDE.md) e em
[docs/ENTREGA.md](docs/ENTREGA.md). As principais:

- Textos para o usuário em **português do Brasil**, linguagem simples. Textos
  novos da página pública também precisam da versão em inglês (`data-en`).
- O nome em inglês do herói é a chave de URL, API e dado salvo. O nome em
  português é só exibição.
- Não troque o `?v=` dos arquivos de `static/` na PR: isso é feito na
  publicação.
- Os scripts do painel dividem o escopo global: um nome declarado duas vezes
  derruba o `.js` inteiro sem erro visível.
- O histórico de partidas nunca é podado nem limitado.
- Não mexa em `app_desktop/` sem combinar antes.

## Direitos

O código é distribuído sob a licença MIT (veja [LICENSE](LICENSE)). Artes,
textos e demais materiais do jogo pertencem à Smilegate e à Super Creative e
não entram nessa licença: não mande PR com material do jogo que o projeto
ainda não use.
