# Explorador e acervo próprio

> "O Explorador de Heróis depende de uma varredura diária que precisa rodar todo dia, senão o dado é perdido para sempre."

A aba Explorador (`e7_corpus.py` + `e7_explorador.py`, criada em 2026-09-03) roda
sobre um acervo próprio de partidas de RTA, não sobre estatística pronta da API.

**Por que a varredura diária é obrigatória:** a API oficial da Smilegate guarda
só as **100 últimas partidas** de cada jogador. O que passa dessa janela some e
não volta por nenhum caminho. O jogador mais ativo medido fez 60 partidas/dia,
então em 8 horas ele acumula ~20 — bem dentro da janela. Pular passadas = buraco
permanente no acervo.

**Estado em 2026-09-03:** 171 mil partidas (120 mil na temporada corrente),
3.000 jogadores acompanhados (o teto). A tarefa `EpicSevenBuilds-Explorador`
roda o `explorador_diario.bat` **3x por dia — 05:00, 13:00 e 21:00** —, com
WakeToRun e StartWhenAvailable ligados. O acervo (`cache/corpus.db`) guarda cada partida em JSON comprimido
com zlib — 73% menor; se algum código novo ler a coluna `dados` direto, use
`e7_corpus.desempacotar()`, nunca `json.loads`.

**Teto proposital:** `TETO_ACOMPANHADOS = 3000` em `e7_corpus.py`. Não é
economia — se o roster passar do que a varredura diária alcança, cada jogador
demora dias para ser revisitado e a janela de 100 partidas estoura. Ao mexer no
teto, mexa junto no `--limite` do `.bat`.

**Armadilha do agendador (custou um dia de dado):** `schtasks /create /tr` come
as aspas do caminho. Como o projeto pode ficar numa pasta com espaços no nome,
a tarefa nasce com `Execute` cortado no primeiro espaço e o resto virando
argumento — falha silenciosa com `0x80070002`. Pior: `schtasks /query` imprime
`Execute + Arguments` concatenados, então a conferência parece correta.

Criar e verificar sempre pelo módulo do PowerShell:
`New-ScheduledTaskAction -Execute "<caminho>" -WorkingDirectory "<pasta>"`, e
conferir `(Get-ScheduledTask -TaskName X).Actions[0].Execute` isolado, mais
`LastTaskResult` (0 = ok).

**Tarefas agendadas do projeto (2026-09-03):** só duas. `EpicSevenBuilds` sobe
bot e painel no logon via `iniciar_oculto.vbs`, e `EpicSevenBuilds-Explorador`
roda a varredura 3x por dia. As duas do `E7CalcWatch` foram removidas a
pedido do Taka — o e7calc.xyz parou de funcionar e os scripts
(`e7calc_watch.py`/`.bat`) ficaram no repositório sem agendamento.

**Pré-temporada (visto em 23/11/2026):** quando uma temporada acaba, o jogo
marca as partidas como `pvp_rta_ssNNf` (a ss21 fechou ~13/11 e a ss21f
começou em 14/11); o `getSeasonList` não lista o "f". Passando de 5.000
partidas (`MINIMO_TEMPORADA_ATUAL`), o Explorador abre nela por padrão e a
contagem "zera" na tela. Não é perda: a temporada cheia continua no seletor.
Desde 23/11 o rótulo diz "Pré-temporada 21".

Relacionado: [fontes-dados-pvp-e7](fontes-dados-pvp-e7.md), [reiniciar-painel-supervisor](reiniciar-painel-supervisor.md).
