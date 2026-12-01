#!/usr/bin/env bash
# Builds the Studio theme's font: Instrument Sans (SIL Open Font License 1.1), variable on width and weight,
# subset to Latin, Latin Extended, punctuation, currency signs (₹ among them), arrows and the few glyphs the
# panel draws, as one woff2 in the panel's assets. Needs fonttools and brotli (PYFTSUBSET names the tool when
# it is not on PATH, e.g. a virtual environment's bin/pyftsubset).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/android/app/src/main/assets/www/fonts"
src="https://github.com/google/fonts/raw/main/ofl/instrumentsans"
subset="${PYFTSUBSET:-pyftsubset}"
python="$(dirname "$(command -v "$subset")")/python3"
[ -x "$python" ] || python=python3

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/InstrumentSans.ttf" "$src/InstrumentSans%5Bwdth,wght%5D.ttf"
curl -fsSL -o "$tmp/OFL.txt" "$src/OFL.txt"

mkdir -p "$out"
"$subset" "$tmp/InstrumentSans.ttf" \
  --unicodes="U+0000-024F,U+2000-206F,U+20A0-20C0,U+2190-21FF,U+2212,U+25B2-25BC,U+2022,U+00B7" \
  --layout-features='tnum,kern,liga,calt' \
  --flavor=woff2 \
  --output-file="$out/InstrumentSans.woff2"
cp "$tmp/OFL.txt" "$out/OFL.txt"

size=$(wc -c < "$out/InstrumentSans.woff2")
rupee=$("$python" -c "import sys; from fontTools.ttLib import TTFont; print(0x20B9 in TTFont(sys.argv[1]).getBestCmap())" "$out/InstrumentSans.woff2")
echo "InstrumentSans.woff2: $size bytes; has the rupee sign: $rupee"
