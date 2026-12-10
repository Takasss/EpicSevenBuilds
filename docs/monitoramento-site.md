# Monitoramento do EpicSevenBuilds

**Status em 12/10/2026:** a checagem agendada foi removida a pedido do dono.
Não há mais checagens agendadas nem avisos automáticos. O script continua
disponível para execução manual.

Quando estava agendado, o monitor rodava a cada 6 horas e só avisava quando
surgia uma falha nova ou quando uma falha se recuperava. Resultados saudáveis e
incidentes que continuavam iguais não geravam avisos repetidos.

Este monitor não é uma sonda externa independente: roda no computador de quem
o executa e não detecta nada durante queda de energia, perda de conexão ou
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

## Relatórios e execução manual

`logs/site-monitor/latest.json` contém a execução mais recente, duração,
tentativas, falhas novas, incidentes em andamento e recuperações.
`logs/site-monitor/incidents.json` conserva as últimas 100 mudanças de estado.
Uma checagem impedida por falha do navegador não encerra um incidente anterior.

Na raiz do projeto, em PowerShell:

```powershell
$env:NODE_PATH='<pasta node_modules com o playwright>'
# opcional: quem clonou o projeto aponta para o próprio servidor
# $env:EPIC7_SITE_URL='https://seu-site'; $env:EPIC7_PAINEL_URL='http://127.0.0.1:8711'
node scripts/monitor_site.cjs
node tests/test_site_monitor.cjs
```

Saídas: 0 = verificações aprovadas; 1 = falha confirmada; 2 = falha de execução
do monitor. O agendamento deve verificar a data do relatório e não interpretar
um relatório antigo como resultado da execução atual. Falhas do próprio monitor
também devem ser comunicadas, sem afirmar que o site está saudável.

O monitor cobre estes fluxos, não todas as funções do site. Se voltar a agendar
o monitor, use um agendamento só; não crie tarefas duplicadas.
