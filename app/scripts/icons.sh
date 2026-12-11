#!/bin/sh
# Renders every icon from the two vector sources, build/icon.svg and build/tray.svg (macOS: Google Chrome,
# sips and python3). Run from app/: sh scripts/icons.sh
#   build/icon-1024.png, icon@2x.png (512), icon.png (256)   app icon (macOS, Linux; electron-builder makes the .icns)
#   build/icon.ico                                           Windows, 16 to 256 px, edge to edge
#   build/tray.png                                           Windows / Linux tray (32 px)
#   build/trayTemplate.png, trayTemplate@2x.png              macOS menu bar (black glyph, the system tints it)
#   docs/logo.png                                            README
set -e
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# render <svg> <size> <out.png>: transparent background, exact pixels.
render() {
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --force-device-scale-factor=1 --window-size="$2,$2" --screenshot="$3" "file://$PWD/$1" >/dev/null 2>&1
}

# The app icon on the macOS grid (margins and shadow), and edge to edge for Windows and the tray.
render build/icon.svg 1024 build/icon-1024.png
sed 's/viewBox="0 0 1024 1024"/viewBox="96 96 832 832"/; s/<g filter="url(#shadow)">/<g>/' build/icon.svg > "$TMP/full.svg"
cp "$TMP/full.svg" build/.icon-full.svg
for size in 512 256; do
  name=$([ "$size" = 512 ] && echo icon@2x.png || echo icon.png)
  sips -z "$size" "$size" build/icon-1024.png --out "build/$name" >/dev/null
done
render build/.icon-full.svg 1024 "$TMP/full-1024.png"
rm build/.icon-full.svg
for size in 16 24 32 48 64 128 256; do sips -z "$size" "$size" "$TMP/full-1024.png" --out "$TMP/ico-$size.png" >/dev/null; done
cp "$TMP/ico-32.png" build/tray.png

python3 - "$TMP" build/icon.ico <<'PY'
import struct, sys
tmp, out = sys.argv[1], sys.argv[2]
sizes = [16, 24, 32, 48, 64, 128, 256]
blobs = [open(f"{tmp}/ico-{s}.png", "rb").read() for s in sizes]
header = struct.pack("<HHH", 0, 1, len(sizes))
offset = 6 + 16 * len(sizes)
entries = b""
for s, blob in zip(sizes, blobs):
    entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(blob), offset)
    offset += len(blob)
open(out, "wb").write(header + entries + b"".join(blobs))
PY

render build/tray.svg 36 build/trayTemplate@2x.png
sed 's/width="36" height="36"/width="18" height="18"/' build/tray.svg > "$TMP/tray18.svg"
cp "$TMP/tray18.svg" build/.tray18.svg
render build/.tray18.svg 18 build/trayTemplate.png
rm build/.tray18.svg

mkdir -p ../docs
sips -z 256 256 build/icon-1024.png --out ../docs/logo.png >/dev/null
echo "icons: build/icon-1024.png icon@2x.png icon.png icon.ico tray.png trayTemplate.png trayTemplate@2x.png ../docs/logo.png"
