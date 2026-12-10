# Reiniciar o painel

> Para reiniciar o painel basta matar o processo Python — o windows\supervisor.bat sobe de novo em 15s; nunca abrir janela de cmd nova

**Desde 13/10/2026 a produção está num servidor dedicado, não no PC de
desenvolvimento. O texto abaixo é o esquema antigo do PC; a lição (matar o
processo basta) continua valendo.**

O bot (`teste.py`) e o painel (`admin.py`) rodam sob `windows\supervisor.bat` (desde 01/10/2026; antes ficava na raiz), que é um
laço: roda o script, e se ele encerrar por qualquer motivo espera 15 segundos e
sobe de novo. O `iniciar.vbs` da raiz (tarefa agendada EpicSevenBuilds, no logon)
sobe os dois supervisores em segundo plano. Se o supervisor tiver morrido, subir
de novo com `wscript iniciar.vbs`, nunca com cmd.

**Para reiniciar o painel:** encerrar o processo Python que escuta em 8711 e
esperar ~15 segundos. Só isso. O bot do Discord é processo separado e não é
afetado.

**Why:** em 27/08/2026 eu reiniciei três vezes matando o processo *e* abrindo
`cmd /k py -3 -u admin.py`. O supervisor subia um painel e a minha janela subia
outro; o perdedor da corrida pela porta batia na proteção `_porta_livre` do
`admin.py` e encerrava, mas o `/k` deixava a janela aberta e morta na tela do
Taka. Ele reparou e perguntou por que tinha cmd sobrando no PC.

**How to apply:** nunca usar `Start-Process cmd` para subir o painel. As
variáveis de ambiente (`EPIC7_*`, login do admin) vinham do `iniciar.bat`
(script antigo; hoje elas ficam no `.env`) e o supervisor já as herdava da janela original — subir por fora perde esse ambiente
além de duplicar o processo. Mudança só em `templates/public_page.html` nem precisa de
reinício: o Flask serve o arquivo do disco a cada pedido, basta Ctrl+F5.
Mudança em `.py` precisa. Ver [guia-jogador-rta-painel](guia-jogador-rta-painel.md).
