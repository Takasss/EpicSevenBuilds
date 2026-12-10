@echo off
REM Sobe o bot e o painel de edicao juntos, cada um na sua janela.
REM As configuracoes e senhas ficam no arquivo .env (veja o .env.example).

cd /d "%~dp0.."

if not exist ".env" (
    echo.
    echo  [AVISO] Arquivo .env nao encontrado!
    echo  Criando .env a partir do .env.example...
    copy .env.example .env
    echo  Edite o arquivo .env com seu token e configuracoes antes de iniciar.
    echo.
    pause
    exit /b 1
)

echo Subindo o bot...
start "EpicSevenBuilds - bot" cmd /k "py -3 -u bot.py"

echo Subindo o painel em http://127.0.0.1:8711 ...
start "EpicSevenBuilds - painel" cmd /k "py -3 -u admin.py"

echo.
echo  Bot e painel iniciados em janelas separadas.
echo  Painel local: http://127.0.0.1:8711
echo.
