#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
IN="${IN:-$ROOT/demo/demo.mp4}"
OUT="${OUT:-$ROOT/demo/demo.gif}"
WIDTH="${WIDTH:-960}"
FPS="${FPS:-12}"

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "missing required command: ffmpeg" >&2
  exit 1
fi

if [ ! -f "$IN" ]; then
  echo "missing input video: $IN" >&2
  exit 1
fi

palette="$(mktemp /tmp/term-browser-demo-palette.XXXXXX.png)"
cleanup() {
  rm -f "$palette"
}
trap cleanup EXIT

ffmpeg -y \
  -i "$IN" \
  -vf "fps=$FPS,scale=$WIDTH:-1:flags=lanczos,palettegen=stats_mode=diff" \
  -frames:v 1 \
  -update 1 \
  "$palette"

ffmpeg -y \
  -i "$IN" \
  -i "$palette" \
  -filter_complex "fps=$FPS,scale=$WIDTH:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" \
  "$OUT"

echo "wrote $OUT"
