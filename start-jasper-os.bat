@echo off
title J.A.S.P.E.R. OS 3.0 - Personal AI Operating Environment
color 0b

echo ===============================================================================
echo                J.A.S.P.E.R. OS 3.0 - PERSONAL AI OPERATING ENVIRONMENT
echo           JASPER CORE  ^|  AUTOMATION  ^|  INTELLIGENCE  ^|  SENTINEL
echo ===============================================================================
echo.

cd /d "%~dp0"
set PORT=3001

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed or not in system PATH.
    echo Please install Node.js 20+ from https://nodejs.org/ and try again.
    pause
    exit /b 1
)

if not exist "server\node_modules" (
    echo [*] Installing server dependencies...
    call npm install --prefix server --omit=dev --no-audit --no-fund
)

if not exist "client\dist\index.html" (
    echo [*] Building J.A.S.P.E.R. OS 3.0 client bundle...
    call npm run build:client
    if %errorlevel% neq 0 (
        echo [ERROR] Client build failed.
        pause
        exit /b 1
    )
)

echo [*] Starting J.A.S.P.E.R. OS 3.0 Core Server on http://localhost:%PORT%...
start "JASPER OS 3.0 Core Server" cmd /k "cd /d ""%~dp0"" && npm run start:prod"

timeout /t 3 >nul
echo [*] Opening J.A.S.P.E.R. OS 3.0 Interface...
start http://localhost:%PORT%

echo.
echo [OK] J.A.S.P.E.R. OS 3.0 is running at http://localhost:%PORT%
echo      JASPER CORE  : Central Orchestrator (/api/os3)
echo      AUTOMATION   : Engineering, Devices, Files, Workflows & Comms
echo      INTELLIGENCE : Chat, Voice, Knowledge, Creative & 3D Studios
echo      SENTINEL     : Cybersecurity, OSINT, ARGOS ATLAS & Authorized Cameras
echo.
pause
