@echo off
chcp 65001 > nul
title Compilador do EpicSevenBuilds Companion

echo ========================================================
echo    ⚔️  Compilando EpicSevenBuilds Companion (.exe)
echo ========================================================
echo.

cd /d "%~dp0"

echo [1/3] Verificando ambiente Python...
py -3 --version > nul 2>&1
if %errorlevel% equ 0 (
    set PY_CMD=py -3
) else (
    python --version > nul 2>&1
    if %errorlevel% equ 0 (
        set PY_CMD=python
    ) else (
        echo [ERRO] Python não foi encontrado no sistema! Instale o Python 3.10+ e marque "Add Python to PATH".
        pause
        exit /b 1
    )
)

echo [2/3] Instalando PyInstaller se necessário...
%PY_CMD% -m pip install --quiet pyinstaller

echo [3/3] Gerando executável único (E7-Companion.exe)...
%PY_CMD% -m PyInstaller --clean --noconsole --onefile --name "E7-Companion" main.py

if exist "dist\E7-Companion.exe" (
    echo.
    echo ========================================================
    echo  ✅ SUCESSO! Executável gerado com sucesso em:
    echo     %~dp0dist\E7-Companion.exe
    echo ========================================================
) else (
    echo.
    echo [ERRO] Falha ao compilar o executável.
)

echo.
pause
