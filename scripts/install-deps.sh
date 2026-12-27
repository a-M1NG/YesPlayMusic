# 安装仓库依赖、应用补丁、安装 Playwright 浏览器。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$PROJECT_ROOT/scripts/env.sh"
cd "$PROJECT_ROOT"

node -v
yarn --version

yarn install --ignore-scripts

node tools/amll/ensure-core-patch.cjs
npx patch-package --error-on-fail

npx playwright install chromium

node -e "console.log('playwright chromium ready')"
