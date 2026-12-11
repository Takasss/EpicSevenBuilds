@echo off
REM Mantem um script rodando: se ele encerrar por qualquer motivo, sobe de novo.
REM Recebe o script que deve manter rodando (ex.: teste.py).
setlocal
cd /d "%~dp0.."

if not exist logs mkdir logs

set "SCRIPT=%~1"
set "LOG=logs\%~n1.log"
if not exist "%SCRIPT%" (
    echo Script nao encontrado: %SCRIPT% >> "%LOG%"
    exit /b 2
)

:loop
echo. >> "%LOG%"
echo ===== iniciando %SCRIPT% em %date% %time% >> "%LOG%"
py -3 -u "%SCRIPT%" >> "%LOG%" 2>&1
set "EXIT_CODE=%ERRORLEVEL%"
echo ===== %SCRIPT% encerrou em %date% %time% com codigo %EXIT_CODE%, subindo de novo em 15s >> "%LOG%"
REM timeout falha quando nao existe stdin/console e pode criar um loop rapido.
powershell.exe -NoProfile -NonInteractive -Command "Start-Sleep -Seconds 15"
goto loop
