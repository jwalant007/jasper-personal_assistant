#!/usr/bin/env bash
# J.A.S.P.E.R. OS - Personal AI Operating Environment Launcher
set -e

PORT=${PORT:-8000}
HOST=${HOST:-"0.0.0.0"}

echo "==============================================================================="
echo "               J.A.S.P.E.R. OS - PERSONAL AI OPERATING ENVIRONMENT"
echo "                       Version 2.0.0-PROD | Modular Rebuild"
echo "==============================================================================="

if [ -f ".venv/bin/python" ]; then
    PYTHON_EXE=".venv/bin/python"
else
    PYTHON_EXE="python3"
fi

echo "[*] Starting FastAPI Core Engine on http://${HOST}:${PORT}..."
$PYTHON_EXE -m uvicorn backend.main:app --host $HOST --port $PORT
