# 统一环境入口：其他脚本先 source 本文件，再执行命令。
# 所有工具链都放在仓库内的 .tooling 下，不写用户主目录与系统路径。
PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLING="$PROJECT_ROOT/.tooling"

export JAVA_HOME="$TOOLING/jdk17"
export ANDROID_HOME="$TOOLING/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME="$TOOLING/gradle-home"
export PLAYWRIGHT_BROWSERS_PATH="$TOOLING/ms-playwright"
export ELECTRON_SKIP_BINARY_DOWNLOAD=1
# 移动构建只需要加载 Vue CLI 的 Electron 插件。跳过依赖安装脚本时没有 path.txt。
if [[ ! -f "$PROJECT_ROOT/node_modules/electron/path.txt" ]]; then
  export ELECTRON_OVERRIDE_DIST_PATH="${ELECTRON_OVERRIDE_DIST_PATH:-$PROJECT_ROOT/node_modules/electron/dist}"
fi
export PATH="$TOOLING/node/bin:$TOOLING/yarn/node_modules/.bin:$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
# 系统 DNS 不可达时，Node 工具链也需要公共 DNS 兜底
export FALLBACK_DNS_SERVERS="${FALLBACK_DNS_SERVERS:-223.5.5.5,119.29.29.29}"
export NODE_OPTIONS="${NODE_OPTIONS:-} --openssl-legacy-provider --require $PROJECT_ROOT/scripts/dns-patch.js"
