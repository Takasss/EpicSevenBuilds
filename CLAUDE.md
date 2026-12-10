# EpicSevenBuilds: contexto para IA

Este arquivo é lido automaticamente pelo Claude Code em qualquer conversa aberta
nesta pasta. Para outro assistente, cole este arquivo e `docs/ENTREGA.md`.

Site e bot de Discord de **Epic Seven** em português (pt-BR): builds médias,
meta de RTA a partir de partidas oficiais, compêndio de heróis e artefatos
traduzido, otimizador de equipamentos, PvE oficial da Stove, notas de
atualização traduzidas. Projeto de fã, sem fins lucrativos. Dono: Taka.

## Leia antes de mexer

1. **`docs/ENTREGA.md`**: o guia completo. Diz onde roda, como publicar, a
   rotina diária, o que não está no git, as regras de negócio e as armadilhas.
2. **`docs/notas/`**: notas de trabalho com o porquê de decisões e bugs
   passados (índice em `docs/notas/README.md`). Procure ali antes de "corrigir"
   algo que parece estranho: muitas vezes é de propósito.
3. Os outros documentos de `docs/` aprofundam cada área (otimizador, PvE,
   operação do painel e do bot). Falhas de segurança: `SECURITY.md` na raiz.

## Mapa rápido

- `admin.py`: servidor Flask (waitress, porta 8711). Página pública, painel de
  ADM e todas as rotas `/api/*`.
- `bot.py` (entrada pelo `teste.py`): bot do Discord.
- `e7/`: toda a lógica em Python (`from e7 import e7_api`). Módulos que também
  são rotina rodam com `py -3 -m e7.<modulo>`.
- `templates/public_page.html` + `static/public.js` (núcleo) +
  `static/public-<aba>.js` (partes carregadas sob demanda) + `static/*.js` de
  cada aba + `static/public.css`.
- `scripts/`: manutenção e coleta (`publicar.py`, `collect_pve.py`, …).
- `windows/`: supervisores e a rotina `atualizar_dados.py` (5h, 13h e 21h).
- `tests/`: `test_*.py` (unittest) e `test_*_browser.cjs` (Playwright).
- `app_desktop/`: cliente do extrator de conta (captura e envio). Foi feito por
  outra IA: não mexer sem pedido. O decodificador do extrator não faz parte do
  repositório público: fica no PC do dono e no servidor, fora do git.

## Comandos

```powershell
py -3 admin.py                                      # site local em http://127.0.0.1:8711
py -3 tests/test_site.py --serve                    # servidor isolado de testes na 18711
py -3 -m unittest discover -s tests -p "test_*.py"  # testes Python
py -3 scripts/publicar.py                           # mostra o que iria para produção
py -3 scripts/publicar.py --enviar                  # publica o commit atual
```

Os testes de navegador rodam contra a 18711, nunca contra o site no ar.

## Regras de trabalho

- **O repositório é público:** nada de dado do servidor, nome real ou segredo
  em arquivo rastreado.
- **Publicar só com o OK explícito do Taka.** Fluxo: commit, depois
  `publicar.py --enviar`, depois `git push origin main`. O script envia o que
  está no commit, não a cópia de trabalho. O `origin` é o repositório público,
  cujo histórico começa em dezembro de 2026; o histórico anterior fica num
  repositório privado de arquivo e nunca vai para o público.
- Arquivo que sai do git e entra no `.gitignore` ou no `.git/info/exclude`
  continua no servidor: o `publicar.py` mostra `só fora` e não o apaga.
- **Versão do site no arquivo `VERSION`** (aparece na aba Sobre). Correção
  sobe o último número (1.0.1), novidade sobe o do meio (1.1.0).
- **`?v=` dos estáticos só no fim.** `/static` tem cache de 30 dias. Troque a
  versão em `templates/public_page.html` só quando o arquivo estiver pronto.
- **Histórico de partidas nunca é podado nem limitado.** A API oficial só guarda
  as 100 últimas por jogador; o acervo próprio é insubstituível.
- **Nome de herói em PT é só exibição.** O nome em inglês continua sendo a chave
  de URL, API e dado salvo.
- **Endereços sem `#`** (`/personagens`, `/pve`…). Aba nova precisa entrar nas
  duas listas de rotas (veja `docs/notas/painel-navegacao-e-carga.md`).
- **Scripts do painel dividem o escopo global.** Um nome declarado duas vezes
  derruba o `.js` inteiro sem erro visível.
- **CSS global vaza:** `section > header` do `public.css` reestiliza markup de
  aba nova.
- **`jsonify` com `Infinity`/`NaN` gera JSON que o navegador recusa.** Teste com
  `allow_nan=False`.
- **Não truncar arquivo ao editar** (um `open('w')` com erro de codificação já
  zerou o `admin.py`).
- Windows, Cloudflare e configurações de segurança do servidor são decisão do
  Taka. Antes de mexer em regra de cache, leia `privado/servidor.md` (veja
  "Produção").
- Nunca commitar `.env`, `.flask_secret`, `.publicar.json` nem dados de `cache/`
  ou `data/` que estejam fora do git.
- Textos para o usuário em português do Brasil, linguagem simples.

## Produção

Servidor Windows próprio, exposto por túnel da Cloudflare. Lá não há git: o
commit no ar fica no arquivo `.publicado`. Painel e bot sobem por tarefas
agendadas com supervisor; matar o processo basta para reiniciar.

Os detalhes do servidor ficam na pasta `privado/`, fora do git. Ela só existe
no PC do dono; quem clonou o repositório pode ignorar as menções a ela. Se a
pasta existir, leia `privado/servidor.md` antes de publicar ou mexer no
servidor.
