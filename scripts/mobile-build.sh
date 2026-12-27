# 构建 Web 产物，同步进 Android 工程，产出 debug APK。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$PROJECT_ROOT/scripts/env.sh"
cd "$PROJECT_ROOT"

node scripts/build-mobile-downloads.cjs
VUE_APP_EMBEDDED_API="${VUE_APP_EMBEDDED_API:-1}" yarn build
npx cap sync android

cd android
./gradlew assembleDebug

APK="$PROJECT_ROOT/android/app/build/outputs/apk/debug/app-debug.apk"
ls -lh "$APK"
