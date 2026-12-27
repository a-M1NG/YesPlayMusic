# 构建 Web 产物，同步进 Android 工程，产出 debug APK。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$PROJECT_ROOT/scripts/env.sh"
cd "$PROJECT_ROOT"
node tools/mobile/check-fonts.cjs

# Gradle 只打包 assets，不会报告应用内的 Node 依赖缺失。
NODE_ASSETS=android/app/src/main/assets/nodejs
if [[ -f "$NODE_ASSETS/main.js" ]]; then
  for asset in node_modules/express/package.json node_modules/@neteaseapireborn/api/package.json; do
    if [[ ! -s "$NODE_ASSETS/$asset" ]]; then
      echo "缺少内置接口依赖 $asset，请参阅 docs/mobile-adaptation.md 的依赖与兼容补丁章节。" >&2
      exit 1
    fi
  done
  if [[ ! -s "$NODE_ASSETS/node_modules/@neteasecloudmusicapienhanced/api/module/song_download_url_v1.js" &&
        ! -s "$NODE_ASSETS/node_modules/@neteaseapireborn/api/module/song_download_url_v1.js" ]]; then
    echo "内置接口服务缺少 /song/download/url/v1 模块。" >&2
    exit 1
  fi
  node scripts/build-mobile-downloads.cjs
fi
VUE_APP_EMBEDDED_API="${VUE_APP_EMBEDDED_API:-1}" yarn build
npx cap sync android

cd android
./gradlew assembleDebug

APK="$PROJECT_ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
ls -lh "$APK"
