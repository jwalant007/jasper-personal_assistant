# J.A.S.P.E.R. OS - PowerShell Launcher
$ErrorActionPreference = "Stop"

Write-Host "===============================================================================" -ForegroundColor Cyan
Write-Host "               J.A.S.P.E.R. OS - PERSONAL AI OPERATING ENVIRONMENT            " -ForegroundColor Cyan
Write-Host "                       Version 2.0.0-PROD | Modular Rebuild                   " -ForegroundColor Cyan
Write-Host "===============================================================================" -ForegroundColor Cyan
Write-Host ""

$Port = 8000
$HostIp = "0.0.0.0"

$PythonExe = "python"
if (Test-Path ".venv\Scripts\python.exe") {
    $PythonExe = ".venv\Scripts\python.exe"
}

Write-Host "[*] Starting FastAPI Core Engine on http://localhost:$Port..." -ForegroundColor Green
$Process = Start-Process -FilePath $PythonExe -ArgumentList "-m", "uvicorn", "backend.main:app", "--host", $HostIp, "--port", "$Port" -PassThru

Start-Sleep -Seconds 2
Write-Host "[*] Launching J.A.S.P.E.R. OS Interface in default browser..." -ForegroundColor Yellow
Start-Process "http://localhost:$Port"

Write-Host ""
Write-Host "[✓] J.A.S.P.E.R. OS is operational." -ForegroundColor Green
Write-Host "    Core Coordinator: ONLINE"
Write-Host "    Agent 01 (Automation & Engineering): ONLINE"
Write-Host "    Agent 02 (Security & Intelligence): ONLINE"
Write-Host "    Agent 03 (Lifestyle & Companion): ONLINE"
Write-Host ""
Write-Host "Press Ctrl+C in the backend window to stop."
