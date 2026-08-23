#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [[ ! -d "$PROJECT_DIR/.venv" ]]; then
  python3 -m venv "$PROJECT_DIR/.venv"
fi

"$PROJECT_DIR/.venv/bin/python" -m pip install \
  --disable-pip-version-check \
  -r "$PROJECT_DIR/requirements.txt"

npm install --prefix "$PROJECT_DIR"

echo "依赖安装完成。运行 scripts/start-local.sh 启动仿真平台。"
