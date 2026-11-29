#!/usr/bin/env bash
# exit on error
set -o errexit

echo "============================================="
echo "   J.A.S.P.E.R. RENDER CLOUD BUILD SCRIPT    "
echo "============================================="

# Ensure Vite and frontend build toolchains are available
export NODE_ENV=development

echo "[1/3] Installing root and server dependencies..."
npm install --include=dev --no-audit --no-fund
npm install --prefix server --omit=dev --no-audit --no-fund

echo "[2/3] Installing client dependencies (Vite + Tailwind)..."
npm install --prefix client --include=dev --no-audit --no-fund

echo "[3/3] Building client production bundle with Vite..."
npm run build:client

echo "============================================="
echo "   J.A.S.P.E.R. BUILD COMPLETED SUCCESSFULLY "
echo "============================================="
