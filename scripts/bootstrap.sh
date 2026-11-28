# 下载并解压项目内工具链，全部放在 .tooling 下。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLING="$PROJECT_ROOT/.tooling"
DOWNLOADS="$TOOLING/downloads"
mkdir -p "$TOOLING" "$DOWNLOADS"

fetch() {
  local url="$1"
  local dest="$2"
  if [ -s "$dest" ]; then
    echo "已存在，跳过下载: $dest"
    return 0
  fi
  echo "下载: $url"
  curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 --progress-bar -o "$dest.part" "$url"
  mv "$dest.part" "$dest"
}

NODE_VERSION=v22.12.0
NODE_DIR="$TOOLING/node"
if [ ! -x "$NODE_DIR/bin/node" ]; then
  fetch "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" "$DOWNLOADS/node.tar.xz"
  mkdir -p "$NODE_DIR"
  tar -xJf "$DOWNLOADS/node.tar.xz" -C "$NODE_DIR" --strip-components=1
else
  echo "Node 已就绪: $("$NODE_DIR/bin/node" -v)"
fi
export PATH="$NODE_DIR/bin:$PATH"

YARN_DIR="$TOOLING/yarn"
if [ ! -x "$YARN_DIR/node_modules/.bin/yarn" ]; then
  npm install --prefix "$YARN_DIR" --no-audit --no-fund yarn@1.22.22
else
  echo "Yarn 已就绪"
fi

JDK_DIR="$TOOLING/jdk17"
if [ ! -x "$JDK_DIR/bin/java" ]; then
  fetch "https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.13%2B11/OpenJDK17U-jdk_x64_linux_hotspot_17.0.13_11.tar.gz" "$DOWNLOADS/jdk17.tar.gz"
  mkdir -p "$JDK_DIR"
  tar -xzf "$DOWNLOADS/jdk17.tar.gz" -C "$JDK_DIR" --strip-components=1
else
  echo "JDK 已就绪"
fi

source "$PROJECT_ROOT/scripts/env.sh"

SDK_MANAGER="$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager"
if [ ! -x "$SDK_MANAGER" ]; then
  mkdir -p "$ANDROID_HOME/cmdline-tools"
  fetch "https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip" "$DOWNLOADS/cmdline-tools.zip"
  unzip -q -o "$DOWNLOADS/cmdline-tools.zip" -d "$ANDROID_HOME/cmdline-tools"
  if [ -d "$ANDROID_HOME/cmdline-tools/cmdline-tools" ]; then
    mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"
  fi
fi

set +o pipefail
yes | "$SDK_MANAGER" --sdk_root="$ANDROID_HOME" --licenses > /dev/null 2>&1 || true
set -o pipefail

"$SDK_MANAGER" --sdk_root="$ANDROID_HOME" --install "platform-tools" "platforms;android-34" "build-tools;34.0.0"

echo "工具链就绪"
"$TOOLING/node/bin/node" -v
"$TOOLING/node/bin/node" "$TOOLING/yarn/node_modules/yarn/bin/yarn.js" --version
"$JDK_DIR/bin/java" -version
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --list_installed | head -20
