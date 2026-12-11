# Operação do bot do Discord

Em 01/10/2026, o bot estava offline e não existiam nem seu processo Python
nem o batch supervisor. A última escrita de `logs/teste.log` era de 15:49.
As falhas de conexão anteriores tinham sido recuperadas pelo Discord; não
havia um encerramento final registrado que identificasse a causa da ausência
dos processos. A antiga tarefa de logon iniciava processos separados e
terminava, sem recuperar um supervisor que desaparecesse.

Desde então o bot tem a tarefa `EpicSevenBuilds-Bot`, independente de
`EpicSevenBuilds-Painel`:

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

Às 21:51:12 daquele dia, o novo controlador iniciou o bot. Às 21:51:16, o log
confirmou a conexão ao Gateway e o login do bot, seguido da sincronização
global de `/personagem`. A tarefa do painel continuou em execução.

Quando só o Python do bot é encerrado, o controlador o recupera sozinho. O
mutex impede um segundo controlador, mas não alcança um bot iniciado fora da
tarefa: nesse caso haveria dois bots com o mesmo token, e cada comando seria
respondido duas vezes.

A supervisão exige o computador ligado e a sessão do usuário aberta. Ela
recupera processos encerrados; reconexões de rede ficam a cargo do cliente
Discord. Não foram feitos logoff ou reboot para testar o gatilho de logon.
