# Otimização de consultas PvE e GvG — 02/11/2026

O GvG recalculava a sinergia dos mesmos pares dentro de 9.880 combinações
e montava os detalhes completos de todas elas para mostrar até seis trios.
Agora calcula cada par uma vez e monta os detalhes somente das alternativas
selecionadas. Fórmulas, arredondamento, desempate e diversidade são preservados.

No PvE, novos índices atendem a busca de recortes, a publicação mais recente
e os contadores de tarefas pendentes/indisponíveis. A ordem das observações
fica explícita para preservar a deduplicação quando um time aparece em
consultas de diferentes membros. Nenhuma tabela ou informação foi removida.

## Comparação no servidor de produção

Medianas de sete execuções por caso, mesmo banco e matriz, em processos novos.
O cache de resultados PvE é limpo entre execuções. São tempos internos das
funções, sem rede, navegador ou serialização HTTP. Não representam LCP/INP.

| Consulta | Antes | Depois |
| --- | ---: | ---: |
| Abismo 100, ranking | 6,157 ms | 3,258 ms |
| Abismo 100, times | 15,289 ms | 13,199 ms |
| Abismo Desafio 20 | 5,384 ms | 2,989 ms |
| Expedição 1, fase 3 | 3,265 ms | 0,951 ms |
| Caçada 5, nível 13, Ásia | 3,988 ms | 1,626 ms |
| GvG, primeira defesa | 164,845 ms | 12,986 ms |
| GvG, segunda defesa | 172,110 ms | 13,120 ms |
| GvG, terceira defesa | 165,014 ms | 13,271 ms |
| GvG com roster restrito | 18,472 ms | 1,820 ms |

A primeira execução após criar os índices levou 416 ms: o custo de migração
aconteceu no preparo, antes de recarregar o painel, e não está oculto na
mediana. As nove respostas completas tiveram SHA-256 idêntico antes/depois.

## Validação e publicação

- 21 testes: `python -m unittest tests.test_pve tests.test_gvg_rta`.
- Casos de empate, diversidade, limites, roster e mutação de nomes no GvG.
- Contadores PvE ao passar por pendente, falha temporária, indisponível e
  concluído; uso do índice parcial confirmado pelo plano de execução.
- Publicados somente `e7/e7_pve.py` e `e7/e7_gvg_rta.py`, após conferir os hashes
  da versão anterior no servidor. Alterações locais de outras tarefas ficaram fora.
- Backup dos módulos anteriores numa pasta de backups no servidor.
- O worker do painel foi recarregado pelo supervisor existente; nenhuma
  instância manual ou alteração no bot foi solicitada pelo procedimento.
- O processo que escuta a porta do painel foi trocado por um novo, recriado
  pelo supervisor.
- `/`, `/api/herois`, os counters/defesas GvG e catálogo/ranking PvE responderam
  HTTP 200 depois da recarga. As quatro respostas JSON públicas comparadas
  permaneceram idênticas, incluindo o feedback existente de GvG e os
  5.855 recortes PvE com zero tarefas pendentes.

Resultados locais em `scratch/query-performance-before.json` e
`scratch/query-performance-after.json`; os resultados do servidor ficam nos
arquivos de mesmo nome em sua pasta scratch. A matriz RTA do servidor é
mais recente que a local; as comparações usam cada ambiente separadamente.
