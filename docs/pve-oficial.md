# PvE oficial e histórico local

As telas Caçadas, Abismo, Expedições e Fenda consultam somente o arquivo local
`data/pve.sqlite3`. A origem pública é o guia da Stove:
https://epic7.onstove.com/pt/guide/abyss

O menu segue os mesmos controles de mouse, teclado e toque dos menus Samuh e
Ferramentas. Caçadas inclui Wyvern, Golem, Banshee, Azimanak e Caídes nos estágios
9, 11 e 13 (Normal, Hard e Hell no guia). Abismo normal inclui os andares 1 a 120. A subaba Desafio (Challenge Mode)
inclui os andares 1 a 20, armazenados separadamente como `abismo-desafio` e
coletados em `abyss-challenge/hero-ranking/all` e `hero-team-ranking`.
Expedições inclui os cinco chefes do guia (Brutal Pherus, Blooming Snag Lich,
Hopeless Symaqus, Destructive Gigantes e Pain Pursuer Moroi; o guia não tem
versão em português) nas fases 1 a 3. Seus elementos, na mesma ordem, são Fogo, Terra, Gelo,
Trevas e Luz, confirmados no módulo público `expedition/ranking` da Stove. A Fenda registra o identificador da
temporada da origem.

## Coleta

Execute `python -m scripts.collect_pve --max-requests 800`. A manutenção existente
em `windows/atualizar_dados.py` faz essa chamada por último, respeitando intervalo
mínimo de 7 horas (a tarefa roda às 05h, 13h e 21h). Não foi criada tarefa do Windows nem houve publicação em produção.
O período é descoberto na fonte (`last-update-time`), sem supor que a atualização
aconteça na terça ou quinta. A Expedição não tem esse endpoint (404) e usa o
ciclo das Caçadas, que publicam na mesma data. A coleta faz poucas consultas por segundo e para em 429/503.

O primeiro passo percorre todos os rankings de fases/dificuldades dos cinco
servidores: Global, Europa, Ásia, Coreia e Japão. `world_steam` (Foundry) saiu:
o Abismo responde "Invalid world code" e a Expedição "Invalid parameter". Só os
mais usados de cada ranking geram tarefa de times (`TEAM_TOP`: 10 em Caçadas,
Expedição e Fenda, 5 no Abismo normal e Desafio), com paginação completa. Times de todos os
heróis davam 176 mil consultas por publicação, o que a rotina nunca venceria.
A fila prioriza rankings, depois times de Caçadas/Expedição e por fim o Abismo,
sempre do herói mais usado para o menos usado. Quando a fonte publica um ciclo
novo, as tarefas do ciclo anterior são apagadas: a Stove só serve a publicação
atual. O orçamento limita cada execução; a fila fica no SQLite e é retomada na
próxima. Isso não significa que todos os times já foram coletados. A interface distingue
a fila pendente dos recortes já arquivados. Use `--rankings-only` para preencher
os rankings antes dos times; aumente o orçamento explicitamente se necessário.

Para preencher apenas o Desafio, use
`python -m scripts.collect_pve --modes abismo-desafio --max-requests 800`.
O filtro é opcional; a manutenção padrão continua percorrendo todas as modalidades.

O banco guarda só os campos que a tela lê (código, nome, posição e
percentual de cada herói ou time); cargo, elemento e raridade vêm do catálogo.
Nunca são gravadas páginas parciais no lugar de uma publicação completa. Falhas
mantêm os dados anteriores. O SQLite guarda a publicação, servidor, modalidade,
fase, dificuldade, herói e temporada. Recoletar a mesma publicação substitui
aquele recorte; uma publicação nova acrescenta histórico. Composições iguais
obtidas por consultas de heróis diferentes são contadas uma vez por recorte.
O banco e seu marcador operacional são ignorados pelo git e precisam de backup
junto com os demais dados persistentes quando esta função for publicada.

## Leitura dos números

A interface usa `periodo=latest`: a publicação mais recente arquivada da
modalidade. Times pendentes não são substituídos silenciosamente por times
de uma publicação anterior. A API mantém `periodo=all` e datas explícitas para
consultas históricas. A Fenda também separa as temporadas.

Os endpoints de ranking não fornecem a quantidade total de batalhas de cada
servidor. A visão conjunta mostra a média dos percentuais publicados, com o
mesmo peso por servidor/publicação nos recortes em que o personagem/time aparece,
sem exibir a lista de percentuais por servidor nos cartões de times. Isso não é uma taxa global ponderada ou uma contagem acumulada de usos.
Também não se somam percentuais de períodos sobrepostos: o Abismo consultado
retornou um intervalo de meses, enquanto Caçadas retornou uma semana.

Só é possível preservar os dados efetivamente capturados. Não se recuperam
semanas antigas que a fonte já não oferece. Como o volume de consultas de times
é grande, um orçamento finito pode deixar a cobertura de uma publicação
incompleta antes da próxima atualização da fonte; isso deve ser monitorado.

Em 01/11/2026 a Fenda não oferecia rankings em nenhum servidor (o próprio
guia mostra "There is no available data"). São mostrados
estados vazios, nunca times inventados. Nenhum registro de conta/jogador é
capturado: apenas composições e percentuais públicos.

## Interface e idiomas

A UI usa as variáveis de cor do site (cinza e violeta). O menu superior abre páginas independentes
para Caçadas, Abismo, Expedições e Fenda, sem abas internas para trocar de
modalidade. Abismo contém as opções Normal e Desafio.
Chefes, dificuldade/fase e servidor continuam acessíveis na tela de times.
Essa tela mostra o herói selecionado no cabeçalho, sem seletor lateral de heróis.
O ranking exibe inicialmente 20 heróis e permite expandir, com busca em todo
o ranking. Abas funcionam com setas, Home e End. Os ícones de elemento são locais.

PT/EN troca títulos, estados vazios, filtros, datas, percentuais, classes,
elementos e nomes dos heróis pelo tradutor já existente do catálogo. Os nomes
dos chefes de expedição em PT seguem o texto oficial do jogo e ficam em
`translations/stove_pt.json` (`chefes_expedicao`); em EN são preservados os
nomes do guia.

O servidor inicial é Todos os servidores. Abismo normal e Desafio começam no
andar 1 e salvam o último andar separadamente no localStorage do navegador,
sem compartilhar essa preferência entre visitantes.

Fontes verificadas em 02/11/2026:
- https://epic7.onstove.com/en/guide/abyssChallenge
- https://epic7.onstove.com/en/guide/expedition/ranking
- https://api.onstove.com/pub-meta/v1.0/epic7/guide/abyss-challenge/last-update-time

## Desempenho e tamanho do banco (02/11/2026)

Medido no site no ar e repetido na 18711 com o mesmo banco. O pior caso é o
Abismo, andar 1, primeiro herói: 708 times numa só tela.

**Listas em blocos (`static/pve.js`, constante `PAGE = 20`).**
- Lista de heróis: antes criava as ~390 linhas e escondia as que passavam
  de 20 (~5,6 mil elementos no DOM). Agora `heroList` guarda um índice
  (`entries`, com o texto de busca já normalizado) e só cria as linhas do
  bloco visível. A busca filtra esse índice, não o DOM. O `#` de cada linha
  continua sendo a posição no ranking completo, mesmo durante a busca.
- Tela de times: antes desenhava todos (708 → ~28 mil elementos, 565 ms no
  computador e 1,3 s com a CPU do celular simulada a 4×). Agora `teamView`
  desenha 20, mostra "N de M times" e o botão "Mostrar mais times" acrescenta
  o próximo bloco ao fim, sem refazer o que já está na tela. A ordem (mais
  usados primeiro) e os números não mudaram; a API continua mandando a lista
  inteira (comprimida, é pequena), só o desenho é em blocos.

**Link direto com cache frio (corrigido no mesmo dia).** Ao publicar o
`?v=` novo, o primeiro acesso a `#pve-abismo` no ar abriu o painel vazio. O
`public.js` restaura o endereço assim que o catálogo de heróis chega e chama
`window.Pve?.mostrar`; se o `pve.js` (defer, baixado depois) ainda não rodou,
a chamada se perde. Já existia antes destas mudanças, só aparecia com cache
frio. O fim do `pve.js` agora confere `guia` (o `let` global do `public.js`):
se a aba aberta é do PvE e o painel está vazio, desenha. O teste de navegador
reproduz atrasando o `pve.js` em 1,5 s.

**Times antigos saem do banco (`e7/e7_pve.py`, `TEAM_PUBLICATIONS_KEPT = 2`).**
- Os times do Abismo ocupam ~87 MB por publicação. Como a tela usa
  `periodo=latest`, times de publicações antigas nunca aparecem; guardá-los
  levaria o banco a gigabytes em um ano se o Abismo republicar toda semana.
- `prune_teams(mode)` apaga `kind='teams'` das publicações mais velhas que as
  duas mais recentes daquela modalidade. A segunda fica de margem enquanto a
  publicação nova ainda está sendo coletada. Cada modalidade conta as
  próprias publicações.
- Rankings de heróis (`kind='heroes'`) nunca são apagados: são leves (~15 MB
  por publicação no Abismo) e são o histórico que interessa.
- `scripts/collect_pve.py` chama `prune_teams` para cada modalidade no início
  de toda coleta, depois do `seed` e antes de consultar a Stove, e roda
  `compact()` (VACUUM) só se algo saiu. O resultado da coleta informa
  `pruned_team_snapshots`.
- Consequência aceita: não existe histórico de times de semanas antigas. Se um
  dia ele for necessário, aumentar `TEAM_PUBLICATIONS_KEPT` antes de a
  publicação sair; o que já foi apagado não volta, a Stove só serve a atual.
- VACUUM reescreve o arquivo (segundos em ~130 MB) e bloqueia escrita enquanto
  roda; o painel só lê e espera até 15 s pelo lock.

## Validação

`python -m unittest tests.test_pve -v` cobre histórico, idempotência, deduplicação
de times, paginação, recusa de respostas incompletas e parâmetros inválidos.
`node tests/test_pve_browser.cjs` valida o fluxo contra o servidor de teste na
18711 com dados públicos já arquivados, incluindo PT/EN e menu móvel.

Revisão de 02/11/2026:
- 18 testes de PvE e tradução passaram.
- 35 rankings do servidor Global foram comparados novamente com a API oficial,
  sem divergências: todas as dificuldades de Caçadas e Expedições, os extremos
  do Abismo normal e Desafio, além do estado vazio da Fenda.
- O banco local contém os 100 rankings do Desafio (20 andares × 5 servidores)
  e 500 recortes de times, referentes aos cinco heróis mais usados por ranking.
- A validação no navegador cobriu PT/EN, seleção de times, todos os servidores,
  navegação por teclado, acesso direto ao Desafio, menu móvel e larguras de
  320/390 px, sem transbordamento horizontal. Não houve erros no console.
- A suíte ampla executou 60 testes: 59 passaram; o teste de manifesto de
  animações falhou pela ausência de `c2071_s01_1.json.gz`, fora do escopo de PvE.
  O roteiro Playwright acima foi atualizado e teve a sintaxe verificada; nesta
  revisão, os fluxos foram exercitados pelo navegador integrado.
