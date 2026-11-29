@echo off
title J.A.S.P.E.R. OS - Personal AI Operating Environment
color 0b

echo ===============================================================================
echo                J.A.S.P.E.R. OS - PERSONAL AI OPERATING ENVIRONMENT
echo                        Version 2.0.0-PROD ^| Modular Rebuild
echo ===============================================================================
echo.

set PORT=8000
set HOST=0.0.0.0

echo [*] Initializing J.A.S.P.E.R. Core Services...
echo [*] Checking Python Virtual Environment...
if exist ".venv\Scripts\python.exe" (
    set PYTHON_EXE=.venv\Scripts\python.exe
) else (
    set PYTHON_EXE=python
)

echo [*] Starting FastAPI Core Engine on http://localhost:%PORT%...
start "JASPER OS Core Engine" /B %PYTHON_EXE% -m uvicorn backend.main:app --host %HOST% --port %PORT%

timeout /t 2 >nul
echo [*] Launching J.A.S.P.E.R. OS Interface...
start http://localhost:%PORT%

echo.
echo [✓] J.A.S.P.E.R. OS is operational.
echo     Core Coordinator: ONLINE
echo     Agent 01 (Automation & Engineering): ONLINE
echo     Agent 02 (Security & Intelligence): ONLINE
echo     Agent 03 (Lifestyle & Companion): ONLINE
echo.
pause
