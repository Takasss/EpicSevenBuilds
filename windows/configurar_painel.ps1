param([ValidateSet('Painel', 'Bot')][string]$Target = 'Painel')

$ErrorActionPreference = 'Stop'
$panelRoot = Split-Path -Parent $PSScriptRoot
$panelTaskName = 'EpicSevenBuilds-' + $Target
$panelLegacy = Get-ScheduledTask -TaskName 'EpicSevenBuilds' -ErrorAction Stop
$panelUser = $panelLegacy.Principal.UserId
if (-not $panelUser -or $panelUser -match '^(SYSTEM|S-1-5-18)$') {
    throw 'A tarefa deve usar o usuario de logon existente, nunca SYSTEM.'
}

$panelOldTask = Get-ScheduledTask -TaskName $panelTaskName -ErrorAction SilentlyContinue
if ($panelOldTask) {
    if ($panelOldTask.State -eq 'Running') { throw 'A tarefa ja esta em execucao; nao sera substituida.' }
    $panelBackup = Join-Path $panelRoot ('logs/{0}-task-before-{1}.xml' -f $Target.ToLower(), (Get-Date -Format 'yyyyMMdd-HHmmss'))
    Export-ScheduledTask -TaskName $panelTaskName | Set-Content -LiteralPath $panelBackup -Encoding UTF8
}

$panelPython = (& py.exe -3 -c 'import sys; print(sys.executable)').Trim()
if ($LASTEXITCODE -ne 0) { throw 'Python 3 nao encontrado.' }
$panelPythonw = Join-Path (Split-Path -Parent $panelPython) 'pythonw.exe'
if (-not (Test-Path -LiteralPath $panelPythonw)) { throw 'pythonw.exe nao encontrado.' }
$panelScript = Join-Path $PSScriptRoot ($Target.ToLower() + '_supervisionado.py')
$panelAction = New-ScheduledTaskAction -Execute $panelPythonw `
    -Argument ('"' + $panelScript + '"') `
    -WorkingDirectory $panelRoot
$panelLogin = New-ScheduledTaskTrigger -AtLogOn -User $panelUser
# IgnoreNew makes this a recovery trigger: no duplicate while healthy, and a
# new tracked supervisor within a minute if the whole previous task disappears.
$panelRetry = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(5) `
    -RepetitionInterval (New-TimeSpan -Minutes 1)
$panelSettings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -DontStopOnIdleEnd
$panelPrincipal = New-ScheduledTaskPrincipal -UserId $panelUser -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $panelTaskName -Action $panelAction -Trigger @($panelLogin, $panelRetry) `
    -Settings $panelSettings -Principal $panelPrincipal `
    -Description ('Mantem o {0} EpicSevenBuilds ativo sem console e recupera seu supervisor sem criar instancias duplicadas.' -f $Target) `
    -Force | Out-Null
Start-ScheduledTask -TaskName $panelTaskName
Write-Output ('Tarefa {0} configurada para {1}, com privilegios normais e recuperacao a cada minuto.' -f $panelTaskName, $panelUser)
