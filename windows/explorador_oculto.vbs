' LEGADO: a tarefa EpicSevenBuilds-Explorador hoje roda windows\atualizar_dados.py
' (veja o README). Este arquivo fica so como referencia.
' Roda a rotina diaria do Explorador sem abrir janela de console.
' Usado pela tarefa agendada EpicSevenBuilds-Explorador (05:00, 13:00, 21:00) --
' antes ela chamava o .bat direto e isso abria um prompt visivel na tela.
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))

Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = base

' 0 = janela escondida; True = espera terminar (a tarefa so conta como
' concluida quando os quatro passos do .bat realmente acabarem)
sh.Run """" & base & "\windows\daily_explorer.bat""", 0, True
