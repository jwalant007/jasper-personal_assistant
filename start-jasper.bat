@echo off
title J.A.S.P.E.R. OS 3.0 - DEV MODE LAUNCHER
color 0B
echo =================================================================
echo             J.A.S.P.E.R. OS 3.0 DEVELOPMENT CORE
echo        JASPER CORE ^| AUTOMATION ^| INTELLIGENCE ^| SENTINEL
echo =================================================================
echo.

cd /d "%~dp0"

:: Check for Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed or not in system PATH.
    echo Please install Node.js 20+ from https://nodejs.org/ and try again.
    pause
    exit /b 1
)

:: Check if node_modules exists
if not exist node_modules (
    echo [SYSTEM] Initializing dependencies for J.A.S.P.E.R. OS 3.0...
    call npm run install-all
) else if not exist server\node_modules (
    echo [SYSTEM] Restoring server dependencies...
    call npm install --prefix server
) else if not exist client\node_modules (
    echo [SYSTEM] Restoring client dependencies...
    call npm install --prefix client
)

echo.
echo [SYSTEM] Starting J.A.S.P.E.R. OS 3.0 Services...
echo [SYSTEM] Launching Backend (Port 3001) and Vite Client (Port 5173)...
echo.
call npm start
pause
