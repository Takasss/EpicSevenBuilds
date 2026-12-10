' Sobe o bot e o painel sem abrir janela nenhuma.
' Usado pela tarefa agendada que roda no logon do Windows.
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)

Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = base

' Bot e painel tem tarefas independentes, acompanhadas pelo Windows.
botTask = "EpicSevenBuilds-Bot"
botConfigured = sh.Run("schtasks.exe /Query /TN """ & botTask & """", 0, True)
If botConfigured = 0 Then
    sh.Run "schtasks.exe /Run /TN """ & botTask & """", 0, False
Else
    sh.Run "pyw.exe -3 """ & base & "\windows\bot_supervisionado.py""", 0, False
End If
' A tarefa do painel acompanha o supervisor ate ele terminar. O launcher nao
' cria uma instancia avulsa quando a tarefa de recuperacao ja esta instalada.
panelTask = "EpicSevenBuilds-Painel"
panelConfigured = sh.Run("schtasks.exe /Query /TN """ & panelTask & """", 0, True)
If panelConfigured = 0 Then
    sh.Run "schtasks.exe /Run /TN """ & panelTask & """", 0, False
Else
    ' pythonw nao cria console. O launcher pyw seleciona o mesmo Python 3 do bot.
    sh.Run "pyw.exe -3 """ & base & "\windows\painel_supervisionado.py""", 0, False
End If
