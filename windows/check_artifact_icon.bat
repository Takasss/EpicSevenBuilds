@echo off
REM Confere uma vez por dia se a Smilegate ja libera o icone de um artefato
REM recem-anunciado (ainda leva 403 pra item de poucos dias) e baixa assim que
REM disponivel. Tarefa temporaria: apague junto com a tarefa agendada
REM "EpicSevenBuilds-ArtifactIcon" quando check_artifact_icon.py disser
REM "ja em cache" pela primeira vez.
cd /d "%~dp0.."

if not exist logs mkdir logs
set "LOG=logs\check_artifact_icon.log"

echo. >> "%LOG%"
echo ===== verificacao em %date% %time% >> "%LOG%"
py -3 -u scripts\check_artifact_icon.py efw42 >> "%LOG%" 2>&1
