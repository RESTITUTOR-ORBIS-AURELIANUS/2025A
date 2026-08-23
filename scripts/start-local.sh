#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_PID=""

cleanup() {
  if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID"
    wait "$BACKEND_PID" 2>/dev/null || true
  fi
}

trap cleanup EXIT INT TERM

if [[ ! -x "$PROJECT_DIR/.venv/bin/uvicorn" ]] || [[ ! -d "$PROJECT_DIR/node_modules" ]]; then
  echo "缺少本地依赖，请先运行：$PROJECT_DIR/scripts/setup-local.sh" >&2
  exit 1
fi

cd "$PROJECT_DIR"
"$PROJECT_DIR/.venv/bin/uvicorn" backend.main:app \
  --host 127.0.0.1 \
  --port 8000 &
BACKEND_PID=$!

echo "后端：http://127.0.0.1:8000"
echo "前端启动后请打开：http://localhost:3000"
npm run dev
