# Monitoramento do EpicSevenBuilds

**Status em 12/10/2026:** a checagem agendada foi removida a pedido do dono.
Não há mais checagens agendadas nem avisos automáticos. O script
(`scripts/monitor_site.cjs`) continua no repositório, sem agendamento; o teste
dele fica em `tests/test_site_monitor.cjs`.

Quando estava agendado, o monitor rodava a cada 6 horas e só avisava quando
surgia uma falha nova ou quando uma falha se recuperava. Resultados saudáveis e
incidentes que continuavam iguais não geravam avisos repetidos.

Este monitor não é uma sonda externa independente: roda num computador comum
e não detecta nada durante queda de energia, perda de conexão ou
indisponibilidade desse computador.

## O que é verificado

- Painel local: página, HTML dos favoritos, autenticação anônima e catálogo.
- Site público em Edge sem janela: pesquisa real por Samuhrado, favoritar,
  recarregar, abrir análise pelo atalho e remover o favorito.
- Timeline: API e interface, associação de artefatos conhecidos nos eventos
  atuais e nos próximos 14 dias, e carregamento de até 20 imagens de artefatos
  na seção atual. Artefatos ainda desconhecidos por todas as fontes não são
  tratados como regressão, nem são adivinhadas associações ambíguas.
- Atualização dos arquivos timeline, lançamentos e nomes: alerta após 36 horas
  sem atualização. O compêndio não entra nesse prazo, pois pode permanecer
  inalterado mesmo quando sua consulta diária funciona.
- Erros JavaScript durante os fluxos visitados.

Uma checagem falha é repetida após 1,5 segundo. Duas falhas na mesma execução
geram incidente. O monitor não reinicia serviços nem corrige o site sozinho.
O teste usa armazenamento de um navegador descartável e bloqueia métodos HTTP
diferentes de GET/HEAD. Nenhum inventário ou favorito do usuário é modificado.

## Relatórios

`logs/site-monitor/latest.json` contém a execução mais recente, duração,
tentativas, falhas novas, incidentes em andamento e recuperações.
`logs/site-monitor/incidents.json` conserva as últimas 100 mudanças de estado.
Uma checagem impedida por falha do navegador não encerra um incidente anterior.

O código de saída do script diz o resultado: 0 = verificações aprovadas;
1 = falha confirmada; 2 = falha de execução do próprio monitor. Uma falha do
monitor não é tratada como sinal de site saudável, e um relatório antigo não
vale como resultado da execução atual.

O monitor cobre estes fluxos, não todas as funções do site.
