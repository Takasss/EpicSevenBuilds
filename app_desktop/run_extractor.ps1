param([switch]$Classic, [switch]$Preview)
$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
$extractorCandidates = @()
if ($env:EPIC7_PYTHON) { $extractorCandidates += $env:EPIC7_PYTHON }
$pythonCommand = Get-Command python.exe -ErrorAction SilentlyContinue
if ($pythonCommand -and $pythonCommand.Source -notmatch 'WindowsApps') { $extractorCandidates += $pythonCommand.Source }
$extractorCandidates += "$env:USERPROFILE\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
$extractorCandidates += @(Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python*\python.exe" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)
foreach ($extractorPython in $extractorCandidates) {
    if (Test-Path -LiteralPath $extractorPython) {
        & $extractorPython -c 'import sys,tkinter; assert sys.version_info >= (3,10) and sys.maxsize > 2**32' 2>$null
        if ($LASTEXITCODE -eq 0) {
            $extractorModule = if ($Classic) { 'app_desktop.extractor_gui' } else { 'app_desktop.extractor_dashboard' }
            $extractorArguments = @('-m', $extractorModule)
            if ($Preview -and -not $Classic) { $extractorArguments += '--preview' }
            & $extractorPython @extractorArguments
            exit $LASTEXITCODE
        }
    }
}
Write-Host 'Python 3.10+ de 64 bits com Tkinter nao encontrado. Instale Python de 64 bits ou configure EPIC7_PYTHON com o caminho do python.exe.'
exit 1
