' Roda a verificacao diaria do icone do artefato sem abrir janela de console.
' Usado pela tarefa agendada temporaria EpicSevenBuilds-ArtifactIcon.
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))

Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = base

sh.Run """" & base & "\windows\check_artifact_icon.bat""", 0, True
