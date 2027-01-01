#!/usr/bin/env bash
# تثبيت حزمة Steam Deck: ينسخها إلى ~/three-kingdoms-steam-deck ويثبّت
# ملف .desktop بمسارات جهازك الفعلية، جاهز للإضافة لمكتبة Steam كغير Steam.
set -eu
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${1:-$HOME/three-kingdoms-steam-deck}"
mkdir -p "$DEST" "$HOME/.local/share/applications"
cp "$SRC/launch.sh" "$SRC/config.txt" "$SRC/icon.png" "$SRC/README.txt" "$DEST/"
chmod +x "$DEST/launch.sh"
sed -e "s|^Exec=.*|Exec=$DEST/launch.sh|" -e "s|^Icon=.*|Icon=$DEST/icon.png|" \
  "$SRC/three-kingdoms.desktop" > "$HOME/.local/share/applications/three-kingdoms.desktop"
chmod +x "$HOME/.local/share/applications/three-kingdoms.desktop"
command -v update-desktop-database >/dev/null 2>&1 && \
  update-desktop-database "$HOME/.local/share/applications" || true
echo "✅ ثُبّتت اللعبة في: $DEST"
echo "1) عدّل عنوان السيرفر في: $DEST/config.txt"
echo "2) بوضع سطح المكتب: افتح Steam ← Games ← Add a Non-Steam Game ← اختر «الممالك الثلاث»"
echo "   (أو تصفح إلى $DEST/launch.sh مباشرة)"
echo "3) ارجع لوضع اللعب وبتظهر اللعبة بمكتبتك."
