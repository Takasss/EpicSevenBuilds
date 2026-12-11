# Notas de atualização da Stove

> "A aba \"Notas de Atualizações\" puxa o fórum oficial da Stove; traduz para PT sem chave (Google), e o post vem com cores de fundo branco que precisam ser remapeadas"

Criada em 26/08/2026 (`e7_notas.py` + terceira guia nas duas páginas). Puxa
**dois quadros** do fórum global do Epic Seven pela API pública de comunidade
da Stove — `https://api.onstove.com/cwms/v3.0/...`, sem login:

* **986 "Game Maintenance"** — atualização semanal, patch, manutenção;
* **987 "Developer Notes"** — o "Balance Adjustment Preview" (04/09/2026, a
  pedido do Taka) e infográfico de temporada. ~130 posts desde 2019.

**Como os dois viram uma lista só.** O quadro do dev cabe inteiro em duas
requisições, então ele vem completo e é **encaixado por data** na página que o
986 devolveu: a faixa vai da data do primeiro item à do último, com o teto
aberto na página 1 e o piso aberto na última. Como as faixas de páginas
vizinhas se encostam sem se sobrepor, nada aparece duas vezes nem some nas
pontas — e a paginação do front continua sendo só um número de página.

**O quadro 987 não tem etiqueta**: `headline_info` vem vazio em todo post de
lá. A etiqueta sai do título (`_rotulo_dev`): título com "balance adjustment"
vira `Balance Adjustment`, o resto vira `Developer Note`. Na tela do post
quem decide é o `board_seq`, que a resposta do artigo traz.

**Why:** o Taka quis replicar a página de "Update Content" no site, em
português.

**Quando a nota sai (conferido nas datas reais, não no que se supõe):** a nota
"(Thu) Update Content" é publicada na **quarta-feira**, entre 17h e 19h30 no
horário da Coreia — 08h a 10h30 UTC, 05h a 07h30 em Brasília. O que acontece na
quinta de manhã é a manutenção que aplica o update.

**O agendador confere duas vezes por dia, em horário fixo:** 11h e 23h UTC
(08h e 20h em Brasília), `HORARIOS_UTC` no `e7_notas.py`. Até 04/09/2026 era
uma janela concentrada na quarta (30 em 30 min) e 6 em 6 horas no resto da
semana; o Taka pediu cadência plana. A hora é ancorada no **relógio**, não em
"faz doze horas desde a última" — o painel reinicia e um contador relativo iria
escorregando para longe do horário em que a nota sai. As 11h UTC pegam a nota
da semana com ~30 min de atraso; as 23h cobrem o que sai em qualquer dia.

**How to apply — tradução.** A Stove só publica em ko/en/ja/zh-TW; não há
português para pedir a ela (`translation_yn=Y` devolve o original). O que
funciona **sem chave** é `https://clients5.google.com/translate_a/t?client=
dict-chrome-ex`, que aceita vários `q=` e devolve um array na mesma ordem —
esse é o tradutor padrão (variável `EPIC7_TRADUTOR`). O `translate_a/single`
do `translate.googleapis.com` responde 429 e não serve. `deepl` e
`anthropic` continuam como opções por chave.

**How to apply — o post vem escrito para fundo branco.** O editor da Stove
grava `background-color: var(--fr-grayscale7, #FFFFFF)` em quase todo trecho, e
no painel escuro isso virava tarja branca por cima do texto (26/08/2026). Quem
resolve é `_tratar_estilo` em `e7_notas.py`: resolve o `var(...)`, joga fora
fundo branco, converte cinza claro no tom do painel e clareia cor de texto
escura até dar contraste. Mexeu nessa regra? **Sobe `VERSAO_CACHE`** — ela entra
no nome do arquivo em `cache/notas/`, senão o post tratado pela regra antiga
fica no disco até o TTL vencer e a correção não aparece.

Detalhe que não é óbvio: **nome de herói/artefato tem que ser blindado** antes
de traduzir, senão "Conqueror Lilias" volta "Conquistadora Lilias". A troca é
por marcador `%%n%%`, que atravessa o tradutor intacto (`[[n]]` também passa;
`n` não). Os ~650 nomes saem do catálogo que o bot já baixa. A tradução
é nó de texto por nó (bs4), para não destruir imagens e tabelas, e cada post é
traduzido uma vez só — uma nota de 42 KB leva ~2,5 s.

**TTL do artigo: 12 h, não uma semana.** `TTL_ARTIGO = 43200` em `e7_notas.py`
(04/09/2026, a pedido do Taka: "2x verificação por dia"). A Stove **edita o post
depois de publicar** — corrige horário de manutenção, acrescenta compensação —
e com uma semana de cache o painel mostrava a versão errada por dias. Rechecar
sai barato: o cache de tradução é por segmento, então um post que não mudou
volta do disco sem chamar o tradutor.

**Glossário: termo que o tradutor erra sempre, e sempre igual.** Além de
blindar nome próprio, `GLOSSARIO_PT` blinda termo de jogo e devolve **já em
português** — o mesmo caminho do `%%n%%`, só que o que volta é a tradução, não
o original. Sem isso "Balance Adjustment" virava **"ajuste de saldo"** (saldo
de banco) e a origem do herói virava "Luar" e "Pacto". As variantes em
minúscula e no plural entram como chaves separadas: o casamento é exato, com
limite de palavra dos dois lados, então "balance adjustments" não é pego pela
chave no singular.
