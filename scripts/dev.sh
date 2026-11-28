# 启动本地接口服务与 Vue 开发服务器。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$PROJECT_ROOT/scripts/env.sh"
cd "$PROJECT_ROOT"

node scripts/api-server.js &
API_PID=$!
trap 'kill "$API_PID" 2>/dev/null || true' EXIT INT TERM

yarn serve
