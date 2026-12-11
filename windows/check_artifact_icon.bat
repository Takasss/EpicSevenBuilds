@echo off
REM Confere uma vez por dia se a Smilegate ja libera o icone de um artefato
REM recem-anunciado (ainda leva 403 pra item de poucos dias) e baixa assim que
REM disponivel. Tarefa temporaria ("EpicSevenBuilds-ArtifactIcon"): deixa de
REM ser necessaria quando check_artifact_icon.py disser "ja em cache".
cd /d "%~dp0.."

if not exist logs mkdir logs
set "LOG=logs\check_artifact_icon.log"

echo. >> "%LOG%"
echo ===== verificacao em %date% %time% >> "%LOG%"
py -3 -u scripts\check_artifact_icon.py efw42 >> "%LOG%" 2>&1
