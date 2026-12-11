# Reiniciar o painel

> O painel e o bot rodam sob o windows\supervisor.bat, que os sobe de novo 15 s depois de qualquer encerramento; um painel aberto à mão por fora duplicava o processo.

**Desde 13/10/2026 a produção está num servidor dedicado, não no PC de
desenvolvimento. O texto abaixo é o esquema antigo do PC; a lição (o
supervisor cuida de subir o processo de novo) continua valendo.**

O bot (`teste.py`) e o painel (`admin.py`) rodam sob `windows\supervisor.bat` (desde 01/10/2026; antes ficava na raiz), que é um
laço: roda o script, e se ele encerrar por qualquer motivo espera 15 segundos e
sobe de novo. O `iniciar.vbs` da raiz (tarefa agendada EpicSevenBuilds, no logon)
sobe os dois supervisores em segundo plano.

Por isso, quando o processo do painel morre, o supervisor sobe outro em ~15
segundos. O bot do Discord é processo separado e não é afetado.

**Why:** em 27/08/2026 eu reiniciei três vezes encerrando o processo *e*
abrindo o painel numa janela de cmd à parte. O supervisor subia um painel e a
minha janela subia outro; o perdedor da corrida pela porta batia na proteção
`_porta_livre` do `admin.py` e encerrava, mas a janela ficava aberta e morta na
tela do Taka. Ele reparou e perguntou por que tinha cmd sobrando no PC.

**How to apply:** o painel só sobe pelo supervisor. As variáveis de ambiente
(`EPIC7_*`, login do admin) vinham do `iniciar.bat` (script antigo; hoje elas
ficam no `.env`) e o supervisor já as herdava da janela original — um painel
subido por fora perdia esse ambiente além de duplicar o processo. O Flask lê o
`templates/public_page.html` do disco a cada pedido, então mudança só nele
aparece sem reinício; mudança em `.py` só vale depois que o painel reinicia.
Ver [guia-jogador-rta-painel](guia-jogador-rta-painel.md).
