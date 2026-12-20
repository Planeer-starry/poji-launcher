#!/usr/bin/env bash
# Poji launcher · macOS / Linux launcher
# Windows users: double-click start.bat instead.
set -euo pipefail
cd "$(dirname "$0")"

PYTHON_BIN="${PYTHON_BIN:-}"
if [ -z "$PYTHON_BIN" ]; then
  if command -v python3 >/dev/null 2>&1; then PYTHON_BIN=python3
  elif command -v python >/dev/null 2>&1; then PYTHON_BIN=python
  else
    echo "[ERROR] Python 3.10+ was not found. Install Python and try again."
    exit 1
  fi
fi

echo "Starting Poji launcher..."
exec "$PYTHON_BIN" app.py
