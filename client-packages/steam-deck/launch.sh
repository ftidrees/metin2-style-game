#!/usr/bin/env bash
# الممالك الثلاث — مشغّل Steam Deck / لينكس
# يفتح عميل الويب كنافذة تطبيق كاملة الشاشة 1280x800 (شاشة Deck الأصلية).
# الاستخدام: ./launch.sh [عنوان-السيرفر]
set -u
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="http://127.0.0.1:8080"
HOST_LOCAL=0
if [ -f "$DIR/config.txt" ]; then
  # shellcheck disable=SC1091
  while IFS='=' read -r k v; do
    case "$k" in
      SERVER_URL) URL="$(printf '%s' "$v" | tr -d ' \r')" ;;
      HOST_LOCAL) HOST_LOCAL="$(printf '%s' "$v" | tr -d ' \r')" ;;
    esac
  done < "$DIR/config.txt"
fi
[ "${1:-}" != "" ] && URL="$1"
# علّم العميل أن هذا Steam Deck حتى لو اختلفت الدقة (شاشة خارجية/تلفزيون)
case "$URL" in
  *\?*) URL="${URL}&deck=1" ;;
  *)    URL="${URL}?deck=1" ;;
esac

# استضافة محلية اختيارية: شغّل سيرفر المشروع إن وُجد بجانب الحزمة
if [ "$HOST_LOCAL" = "1" ] && command -v node >/dev/null 2>&1 && [ -f "$DIR/../../server/server.js" ]; then
  if ! (exec 3<>"/dev/tcp/127.0.0.1/8080") 2>/dev/null; then
    (cd "$DIR/../.." && PORT=8080 nohup node server/server.js >/tmp/three-kingdoms-server.log 2>&1 &)
    sleep 1
  fi
fi

# متصفحات كروميوم: وضع تطبيق + كشك. على Deck غالبًا Flatpak.
CHROME_FLAGS=(--kiosk --window-size=1280,800 --force-device-scale-factor=1
  --disable-features=Translate --no-first-run "--app=$URL")
for cmd in chromium chromium-browser google-chrome google-chrome-stable brave-browser; do
  if command -v "$cmd" >/dev/null 2>&1; then
    exec "$cmd" "${CHROME_FLAGS[@]}"
  fi
done
if command -v flatpak >/dev/null 2>&1; then
  for app in org.chromium.Chromium com.google.Chrome com.brave.Browser; do
    if flatpak info "$app" >/dev/null 2>&1; then
      exec flatpak run "$app" "${CHROME_FLAGS[@]}"
    fi
  done
fi
# فايرفوكس (الافتراضي بوضع سطح مكتب Deck): كشك كامل الشاشة
if command -v firefox >/dev/null 2>&1; then
  exec firefox --kiosk "$URL"
fi
if command -v flatpak >/dev/null 2>&1 && flatpak info org.mozilla.firefox >/dev/null 2>&1; then
  exec flatpak run org.mozilla.firefox --kiosk "$URL"
fi
echo "ما لقيت متصفحًا مدعومًا. ثبّت Chromium من Discover أو افتح العنوان يدويًا: $URL" >&2
command -v xdg-open >/dev/null 2>&1 && xdg-open "$URL"
exit 1
