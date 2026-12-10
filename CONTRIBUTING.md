# Como contribuir

Obrigado por querer ajudar! O EpicSevenBuilds é um projeto de fã, sem fins
lucrativos, feito para a comunidade de Epic Seven em português.

## Encontrou um problema ou tem uma ideia?

- **Problema no site ou no bot:** abra uma [issue](../../issues) dizendo o que
  aconteceu, em que página, e o que você esperava. Se puder, coloque um print
  e a versão que aparece no rodapé da aba **Sobre** do site.
- **Ideia de melhoria:** abra uma issue explicando a ideia e por que ela
  ajudaria quem usa o site.
- **Falha de segurança:** não abra issue pública. Veja o [SECURITY.md](SECURITY.md).

Também dá para relatar direto pelo site, no formulário "Encontrou um problema?"
da aba Sobre.

## Quer mandar código (pull request)?

1. Para mudança grande, abra uma issue antes e combine a ideia. Assim ninguém
   perde tempo com algo que não vai entrar.
2. Faça um fork, crie um branch a partir do `main` e mande a PR.
3. Uma PR por assunto, com uma descrição do que mudou e de como testou.
4. Só o dono do projeto faz merge e publica. Toda PR passa por revisão.

### Rodar na sua máquina

```powershell
py -3 -m pip install -r requirements.txt
copy .env.example .env            # preencha o que for usar
py -3 admin.py                    # site em http://127.0.0.1:8711
```

### Rodar os testes

Os testes em Python rodam da raiz do projeto:

```powershell
py -3 -m unittest discover -s tests -p "test_*.py"
```

Numa cópia nova do repositório eles passam sem internet e sem nenhum dado
baixado. Uns poucos aparecem como **pulados** (`skipped`): eles conferem dados
que ficam fora do git, na pasta `cache/`. Pulo não é erro. A mensagem de cada
pulo diz o que rodar para gerar o dado que falta:

| O que falta | Como gerar (precisa de internet) |
|---|---|
| Catálogo de heróis (`cache/herodata.json`) e arte do jogo (`cache/assets/`) | `py -3 scripts/warm_cache.py` |
| Compêndio de heróis e artefatos (`cache/codex/`) | `py -3 -m e7.e7_codex` |
| Animações dos heróis (`cache/assets/spine/`) | `py -3 scripts/download_animations.py` |

Rode nessa ordem: as animações usam o catálogo de heróis. O `warm_cache.py`
demora, porque baixa a arte devagar de propósito para não ser bloqueado. Se
ele parar no meio, rode de novo: o que já foi baixado não é baixado outra vez.

Os testes do otimizador não dependem desses dados. Sem o catálogo, eles usam
uma ficha pequena com três heróis (`tests/test_fixtures/herodata-mini.json`).

Se aparecer `FAIL` ou `ERROR` numa cópia nova, é problema de verdade: abra uma
issue.

O decodificador do extrator de conta não faz parte do repositório público, e
os testes dele também não estão aqui. O cliente do extrator (`app_desktop/`)
continua público.

### Testes de navegador

Os `tests/test_*_browser.cjs` abrem o site num navegador de verdade, com o
Playwright. Eles rodam contra o **servidor isolado de testes**, na porta 18711.
Nunca rode esses testes contra o site no ar nem contra o painel da porta 8711.

1. Gere os dados da tabela acima. Sem o catálogo de heróis o servidor de
   testes nem sobe. Sem a arte, o compêndio e as animações, algumas telas
   ficam incompletas e os testes delas podem falhar.
2. Instale o Playwright numa pasta qualquer: `npm install playwright` e
   depois `npx playwright install chromium`.
3. Num terminal, suba o servidor de testes e deixe aberto:
   `py -3 tests/test_site.py --serve`
4. Em outro terminal, na raiz do projeto, rode o teste que quiser:

```powershell
$env:NODE_PATH = "C:\caminho\da\pasta\node_modules"   # onde o Playwright foi instalado
$env:TEST_BROWSER = "chromium"
node tests/test_site_browser.cjs
```

- `TEST_BROWSER` escolhe o navegador. Sem ele, os testes usam o Microsoft
  Edge instalado na máquina (`msedge`). Com `chromium`, usam o Chromium que o
  `npx playwright install chromium` baixou. Com `chrome`, usam o Google Chrome
  instalado. Fora do Windows, use `chromium`.
- `SITE_TEST_URL` troca o endereço do servidor. O padrão é
  `http://127.0.0.1:18711`.
- Os prints que alguns testes tiram vão para a pasta `scratch/`, que fica fora
  do git.
- Algumas telas, como a do Jogador, buscam dados na API oficial do jogo pelo
  servidor de testes. Esses testes precisam de internet.

O servidor de testes não liga o bot nem as rotinas agendadas. O que os testes
gravam (edições, GvG, relatos, inventário) vai para uma pasta temporária, que
some quando o servidor fecha.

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
