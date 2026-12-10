# Operação do bot do Discord

Em 01/10/2026, o bot estava offline e não existiam nem seu processo Python
nem o batch supervisor. A última escrita de `logs/teste.log` era de 15:49.
As falhas de conexão anteriores tinham sido recuperadas pelo Discord; não
havia um encerramento final registrado que identificasse a causa da ausência
dos processos. A antiga tarefa de logon iniciava processos separados e
terminava, sem recuperar um supervisor que desaparecesse.

Foi instalada `EpicSevenBuilds-Bot`, independente de `EpicSevenBuilds-Painel`:

- Usa o mesmo usuário de logon, com privilégios normais.
- Inicia no logon, verifica recuperação a cada minuto, ignora uma segunda
  execução enquanto ativa e não possui limite de duração.
- Executa `windows/bot_supervisionado.py` com `pythonw.exe`. Reutiliza o
  controlador de `windows/painel_supervisionado.py` com alvo Bot, mutex
  exclusivo e logs separados.
- Inicia `teste.py` diretamente com `CREATE_NO_WINDOW`, aguarda o processo
  encerrar e o recupera após 15 segundos, sem CMD/PowerShell intermediário.
- Registra o controlador em `logs/bot-supervisor.log` e o bot em
  `logs/teste.log`. `iniciar.vbs` delega à tarefa instalada.

Às 21:51:12, o novo controlador iniciou o bot. Às 21:51:16, o log confirmou
a conexão ao Gateway e o login de EpicSevenBuilds#0964, seguido da sincronização
global de `/personagem`. A tarefa do painel continuou em execução.

Comandos de operação em PowerShell, a partir da raiz:

```powershell
Get-ScheduledTask -TaskName EpicSevenBuilds-Bot
Get-ScheduledTaskInfo -TaskName EpicSevenBuilds-Bot
Get-Content logs/bot-supervisor.log -Tail 20
Get-Content logs/teste.log -Tail 30
Start-ScheduledTask -TaskName EpicSevenBuilds-Bot
```

Não inicie outro `python bot.py` ou `python teste.py` quando a tarefa já estiver
ativa. Para reiniciar, identifique o Python filho do controlador do bot e
encerre somente esse worker, aguardando a recuperação. O mutex impede outro
controlador, mas uma execução manual direta do bot não usa esse mutex.

A supervisão exige o computador ligado e a sessão do usuário aberta. Ela
recupera processos encerrados; reconexões de rede ficam a cargo do cliente
Discord. Não foram feitos logoff ou reboot para testar o gatilho de logon.
