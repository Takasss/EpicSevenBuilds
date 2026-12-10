# Operação do painel no Windows

## Incidente de 01/10/2026

O site apresentou HTTP 502 enquanto o serviço Cloudflared permanecia ativo.
Na máquina, não existiam o servidor `admin.py`, seu supervisor nem o listener
de `127.0.0.1:8711`. O último lançamento registrado do painel foi às 17:50;
o log não registrou um encerramento posterior do supervisor. Não houve reboot
no período e a consulta aos eventos de falha de aplicação não identificou a
origem do encerramento. Não é possível afirmar quem terminou esses processos.

A falha de recuperação estava na tarefa de logon: ela executava `iniciar.vbs`,
criava processos independentes e terminava com sucesso. O Windows não ficava
acompanhando o painel nem reiniciava o supervisor quando ele desaparecia.
Os avisos `waitress.queue` indicam fila de requisições; não comprovam a causa
do encerramento. Após a recuperação, a lista de personagens respondeu em
0,04 s localmente e 0,52 s pelo endereço público.

## Supervisão instalada

- `windows/configurar_painel.ps1` registra `EpicSevenBuilds-Painel` usando o
  usuário da tarefa de logon existente, com sessão interativa e privilégios
  normais. Não usa SYSTEM nem solicita senha.
- A tarefa inicia no logon, repete sua tentativa a cada minuto, ignora novas
  execuções enquanto já está ativa e não tem limite de duração. Também tenta
  reiniciar em caso de falha.
- `windows/painel_supervisionado.py` executa com `pythonw.exe`, que não cria
  console. Inicia o Python do painel diretamente com `CREATE_NO_WINDOW`,
  redireciona a saída para `logs/admin.log`, aguarda seu término e recupera
  após 15 segundos. Não executa CMD, PowerShell ou o launcher `py` nas
  tentativas periódicas e nos reinícios.
- Um mutex impede supervisores simultâneos. Se a porta já estiver ocupada,
  acompanha o painel existente sem iniciar outra instância. Quando esse
  painel externo encerra, aguarda 45 segundos para permitir que um supervisor
  antigo/manual o recupere antes de assumir a inicialização.
- `windows/supervisor.bat` continua disponível para a inicialização separada
  do bot e operação manual; não é mais usado pela tarefa do painel.
- `iniciar.vbs` delega a inicialização do painel à tarefa instalada. O bot
  continua separado.

A recuperação depende do Windows, do computador ligado e da sessão do usuário
aberta. A tarefa não substitui a supervisão do túnel Cloudflared e não faz
checagem HTTP de travamentos de um processo que continua vivo.

## Validação realizada

Em 01/10/2026, foram feitos dois testes na instância do painel:

- Encerramento da árvore completa: às 21:05:26, foram terminados somente o
  supervisor do painel e seus filhos. O Agendador iniciou um novo wrapper às
  21:05:45, e um novo Python às 21:05:52, sem partida manual.
- Encerramento somente do Python: às 21:07:16, o processo da porta 8711 foi
  terminado. O batch registrou código de saída `-1`, aguardou 15 segundos e
  iniciou outro Python às 21:07:32. O listener foi detectado novamente em
  aproximadamente 30 segundos, incluindo a inicialização da aplicação.

Após os testes, `/`, `/api/auth` e `/api/herois` responderam HTTP 200 tanto
localmente quanto publicamente. Havia somente um painel na porta 8711 e a
tarefa permanecia em execução. Esses testes iniciais usaram a supervisão em
PowerShell/batch, posteriormente substituída pela execução sem console acima.
Não foi realizado reboot nem logoff para teste.

Às 21:15, a tarefa passou a executar diretamente `pythonw.exe`. Às 21:19:43,
o Python do painel foi encerrado para testar a nova supervisão; ela iniciou
outro às 21:19:59, mantendo o mesmo supervisor ativo. A API do Windows
confirmou ausência de janela de console tanto no supervisor quanto no worker
inicial e no worker recuperado (`GetConsoleWindow` igual a zero). As três
rotas públicas voltaram a responder HTTP 200.

## Consultas e recuperação manual

Na raiz do projeto, em PowerShell:

```powershell
Get-ScheduledTask -TaskName EpicSevenBuilds-Painel
Get-ScheduledTaskInfo -TaskName EpicSevenBuilds-Painel
Get-NetTCPConnection -State Listen -LocalPort 8711
Get-Service cloudflared
Get-Content logs/painel-supervisor.log -Tail 30
Get-Content logs/admin.log -Tail 30
Start-ScheduledTask -TaskName EpicSevenBuilds-Painel
```

Com a tarefa em execução, a tentativa periódica pode registrar um resultado
de instância já ativa; confira também o estado `Running`, a porta e o HTTP.
Não inicie outro `python admin.py` para tentar corrigir a mesma instância.

`Stop-ScheduledTask` pode deixar processos filhos ativos. O wrapper acompanha
esses processos na próxima tentativa. Para um reinício do Python, identifique
o PID que escuta na porta 8711 e encerre somente esse processo; o supervisor
deve recuperá-lo. Não encerre o bot `teste.py` nem o serviço Cloudflared.

Confirme HTTP 200 em `/`, `/api/auth` e `/api/herois`, localmente e no domínio
público. Não coloque tokens, conteúdo de `.env` ou dados privados nos logs de
diagnóstico.
