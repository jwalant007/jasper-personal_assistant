# J.A.S.P.E.R. OS 3.0 - PowerShell Launcher
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $RootDir

Write-Host "===============================================================================" -ForegroundColor Cyan
Write-Host "               J.A.S.P.E.R. OS 3.0 - PERSONAL AI OPERATING ENVIRONMENT         " -ForegroundColor Cyan
Write-Host "          JASPER CORE  |  AUTOMATION  |  INTELLIGENCE  |  SENTINEL             " -ForegroundColor Cyan
Write-Host "===============================================================================" -ForegroundColor Cyan
Write-Host ""

$Port = 3001

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[ERROR] Node.js is not installed or not in PATH." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path "server\node_modules")) {
    Write-Host "[*] Installing server dependencies..." -ForegroundColor Yellow
    npm install --prefix server --omit=dev --no-audit --no-fund
}

if (-not (Test-Path "client\dist\index.html")) {
    Write-Host "[*] Building J.A.S.P.E.R. OS 3.0 client bundle..." -ForegroundColor Yellow
    npm run build:client
}

Write-Host "[*] Starting J.A.S.P.E.R. OS 3.0 Core Server on http://localhost:$Port..." -ForegroundColor Green
Start-Process -FilePath "powershell.exe" -ArgumentList "-NoExit", "-Command", "Set-Location '$RootDir'; npm run start:prod"

Start-Sleep -Seconds 3
Write-Host "[*] Launching J.A.S.P.E.R. OS 3.0 Interface..." -ForegroundColor Yellow
Start-Process "http://localhost:$Port"

Write-Host ""
Write-Host "[OK] J.A.S.P.E.R. OS 3.0 is running at http://localhost:$Port" -ForegroundColor Green
Write-Host "     JASPER CORE  : Central Orchestrator (/api/os3)"
Write-Host "     AUTOMATION   : Engineering, Devices, Files, Workflows & Comms"
Write-Host "     INTELLIGENCE : Chat, Voice, Knowledge, Creative & 3D Studios"
Write-Host "     SENTINEL     : Cybersecurity, OSINT, ARGOS ATLAS & Authorized Cameras"
