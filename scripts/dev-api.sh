# 启动本地接口服务。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$PROJECT_ROOT/scripts/env.sh"
cd "$PROJECT_ROOT"

# 系统 DNS 在部分网络环境下不可达，默认改用公共 DNS 解析上游域名
export FALLBACK_DNS_SERVERS="${FALLBACK_DNS_SERVERS:-223.5.5.5,119.29.29.29}"

# 上游偶发超时，开发环境缓存成功响应，避免测试被网络抖动打断
export API_CACHE_TTL_MS="${API_CACHE_TTL_MS:-600000}"

exec node scripts/api-server.js
