@echo off
REM Executa a verificação diária de paridade de idiomas (PT <-> EN)
REM Pode ser executado manualmente ou pelo Agendador de Tarefas do Windows.

cd /d "%~dp0.."

echo ======================================================
echo  Verificando paridade de idiomas no EpicSevenBuilds...
echo ======================================================
echo.

py -3 -u scripts\check_languages.py

echo.
echo Relatorio salvo em:
echo   - logs\verificacao_idiomas.log
echo   - logs\verificacao_idiomas.json
echo.
pause
