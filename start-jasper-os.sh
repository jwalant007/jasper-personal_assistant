#!/usr/bin/env bash
# J.A.S.P.E.R. OS 3.0 - Personal AI Operating Environment Launcher
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

PORT=${PORT:-3001}

echo "==============================================================================="
echo "               J.A.S.P.E.R. OS 3.0 - PERSONAL AI OPERATING ENVIRONMENT"
echo "          JASPER CORE  |  AUTOMATION  |  INTELLIGENCE  |  SENTINEL"
echo "==============================================================================="

if ! command -v node >/dev/null 2>&1; then
    echo "[ERROR] Node.js 20+ is required."
    exit 1
fi

if [ ! -d "server/node_modules" ]; then
    echo "[*] Installing server dependencies..."
    npm install --prefix server --omit=dev --no-audit --no-fund
fi

if [ ! -f "client/dist/index.html" ]; then
    echo "[*] Building J.A.S.P.E.R. OS 3.0 client bundle..."
    npm run build:client
fi

echo "[*] Starting J.A.S.P.E.R. OS 3.0 Core Server on http://localhost:${PORT}..."
exec npm run start:prod
