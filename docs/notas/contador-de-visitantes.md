# Contador de visitantes

> "e7_visitas.py conta único por dia sem guardar IP — e não conta tráfego local, incluindo o navegador do Claude testando a própria página."

Achado e corrigido em 05/09/2026, a pedido do Taka: no dia com mais testes no
navegador (04/09/2026), o painel marcou **75 visitantes únicos** contra uma
média normal de 20-30. A causa era o próprio processo de desenvolvimento sendo
contado como visita.

**Como a contagem funciona** (`e7/e7_visits.py`, antes `e7_visitas.py`): só `GET /`
registra (não cada chamada de API), o identificador é um hash de
sal-do-dia + IP + navegador — o IP em si nunca é escrito em disco, e o sal
troca todo dia, então o hash de ontem não dá pra religar a nenhum IP.

**O buraco:** `_chave_cliente()` no `admin.py` pega o IP real de quem está do
outro lado do túnel Cloudflare pelo header `CF-Connecting-IP`; sem esse header
(porque a conexão nunca passou pelo túnel — é local), ela cai em
`request.remote_addr`, que para qualquer acesso direto a `127.0.0.1:8711` é
sempre `127.0.0.1`. Isso incluía: eu testando uma mudança no navegador do
Claude, o próprio Taka abrindo `localhost:8711` para conferir algo, um script
batendo na API local. Nenhum desses é visitante — é o painel sendo mexido.

**A correção:** `eh_local()` em `e7_visitas.py` recusa `127.0.0.1`, `::1`,
`localhost` e `desconhecido` antes mesmo de calcular o hash — mesma posição do
`eh_robo()` que já existia para User-Agent de rastreador. Testado ao vivo:
navegar pelo `mcp__Claude_Browser` para `http://127.0.0.1:8711/` manteve a
contagem do dia parada em 315 visitas / 23 únicos, sem incrementar nada.

**Abas mais acessadas (04/11/2026):** o pulso `/api/presenca` do `public.js`
passou a levar `{aba, abas, saindo}`; `e7/e7_visits.py` soma aberturas e
únicos por aba e dia (lista fixa `ABAS_DO_SITE`, teto de 30 por pulso) e, dos
dias passados, guarda só o número de únicos. `online()` devolve `por_aba`. O
painel de ADM foi refeito com menu de seções (Visão geral / Personagens do bot /
Jogador / Notas). Aba nova no site precisa entrar em `ABAS_DO_SITE` e em
`NOMES_ABAS` do `admin_page.html`, senão não é contada. Testes em
`tests/test_abas_mais_acessadas.py`.

**Período "Todos" (14/12/2026):** as tabelas de abas e de personagens mais
procurados do painel ganharam o botão "Todos", além de Hoje, 7 e 30 dias. O
arquivo de visitas guarda só os últimos 60 dias (`RETENCAO_DIAS`); antes de um
dia sair, `_podar` soma as aberturas dele em `acumulado` (aberturas, soma dos
únicos de cada dia e quantos dias entraram, por aba e por herói). "Todos" é o
acumulado mais os dias ainda no disco, e "Pessoas/dia" segue sendo média por
dia, porque únicos de dias diferentes não se somam. O acumulado começa a
crescer a partir desta versão: os dias já podados antes dela não voltam.

**O que isso significa para quem lê o dashboard:** a partir de 05/09/2026 o
número reflete só tráfego que veio de fora pelo túnel — comando meu (Claude)
batendo na página local, teste seu no `localhost`, nada disso conta. O
histórico anterior a essa data (inclusive o pico de 75 em 04/09) fica torto e
não deve ser usado como referência de crescimento real.
