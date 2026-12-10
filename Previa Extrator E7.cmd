@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0app_desktop\run_extractor.ps1" -Preview
if errorlevel 1 pause
