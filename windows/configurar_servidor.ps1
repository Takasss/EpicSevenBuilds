param(
    [Parameter(Mandatory=$true)][string]$Python,
    [Parameter(Mandatory=$true)][string]$User,
    [switch]$Activate
)
$ErrorActionPreference='Stop'
$serverRoot=Split-Path -Parent $PSScriptRoot
$serverPython=(Resolve-Path -LiteralPath $Python).Path
$serverPythonw=Join-Path (Split-Path -Parent $serverPython) 'pythonw.exe'
if(-not(Test-Path -LiteralPath $serverPythonw)){throw 'pythonw.exe ausente'}
$serverPrincipal=New-ScheduledTaskPrincipal -UserId $User -LogonType S4U -RunLevel Limited
foreach($target in @('Painel','Bot','Explorador')) {
    $taskName='EpicSevenBuilds-'+$target
    if(Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue){throw "Tarefa existente: $taskName; nao sera sobrescrita"}
}
foreach($target in @('Painel','Bot','Explorador')) {
    $taskName='EpicSevenBuilds-'+$target
    if($target -eq 'Explorador') {
        $script=Join-Path $PSScriptRoot 'atualizar_dados.py'
        $triggers=@(New-ScheduledTaskTrigger -Daily -At '05:00'; New-ScheduledTaskTrigger -Daily -At '13:00'; New-ScheduledTaskTrigger -Daily -At '21:00')
        $limit=New-TimeSpan -Hours 12
    } else {
        $script=Join-Path $PSScriptRoot ($target.ToLower()+'_supervisionado.py')
        $triggers=@(New-ScheduledTaskTrigger -AtStartup; New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 1))
        $limit=[TimeSpan]::Zero
    }
    $action=New-ScheduledTaskAction -Execute $serverPythonw -Argument ('"'+$script+'"') -WorkingDirectory $serverRoot
    $settings=New-ScheduledTaskSettingsSet -ExecutionTimeLimit $limit -MultipleInstances IgnoreNew -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $definition=New-ScheduledTask -Action $action -Trigger $triggers -Settings $settings -Principal $serverPrincipal
    $definition.Settings.Enabled=[bool]$Activate
    Register-ScheduledTask -TaskName $taskName -InputObject $definition|Out-Null
}
if($Activate){Start-ScheduledTask -TaskName 'EpicSevenBuilds-Painel';Start-ScheduledTask -TaskName 'EpicSevenBuilds-Bot'}
Get-ScheduledTask -TaskName 'EpicSevenBuilds-*'|Select-Object TaskName,State
