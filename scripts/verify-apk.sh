# 校验 APK 的包名、SDK 版本、签名与 Web 资源是否齐全。
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$PROJECT_ROOT/scripts/env.sh"

APK="${1:-$PROJECT_ROOT/android/app/build/outputs/apk/debug/app-debug.apk}"
BUILD_TOOLS="$ANDROID_HOME/build-tools/34.0.0"
AAPT2="$BUILD_TOOLS/aapt2"
APKSIGNER="$BUILD_TOOLS/apksigner"

if [ ! -f "$APK" ]; then
  echo "APK 不存在: $APK" >&2
  exit 1
fi

echo "== badging =="
BADGING="$("$AAPT2" dump badging "$APK")"
echo "$BADGING" | grep -E "^package:|^sdkVersion:|^targetSdkVersion:|^application-label:"

case "$BADGING" in
*"package: name='com.yesplaymusic.mobile'"*) ;;
*)
  echo "包名与 capacitor.config.ts 不一致" >&2
  exit 1
  ;;
esac

case "$BADGING" in
*"sdkVersion:'23'"*) ;;
*)
  echo "minSdkVersion 不是 23" >&2
  exit 1
  ;;
esac

case "$BADGING" in
*"targetSdkVersion:'34'"*) ;;
*)
  echo "targetSdkVersion 不是 34" >&2
  exit 1
  ;;
esac

echo "== signature =="
SIGNATURE="$("$APKSIGNER" verify --print-certs "$APK" 2>&1)" || {
  echo "$SIGNATURE" >&2
  echo "APK 签名校验失败" >&2
  exit 1
}
echo "$SIGNATURE" | grep -E "^(Verifies|Number of signers|Signer #1 certificate DN|Signer #1 certificate SHA-256 digest)"

echo "== assets =="
node "$PROJECT_ROOT/tools/mobile/check-fonts.cjs" "$APK"
ASSETS="$(unzip -l "$APK")"
echo "$ASSETS" | grep -E "assets/public/index.html|assets/public/js/.*[.]js$|assets/public/css/.*[.]css$"

case "$ASSETS" in
*"assets/public/index.html"*) ;;
*)
  echo "APK 内缺少 assets/public/index.html" >&2
  exit 1
  ;;
esac

if [[ ! "$ASSETS" =~ assets/public/js/.*[.]js ]]; then
  echo "APK 内缺少 assets/public/js 下的 JavaScript 资源" >&2
  exit 1
fi

echo "APK 校验通过: $APK"
