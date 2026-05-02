#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
OUT="${OUT:-$ROOT/demo/demo.mp4}"
DISPLAY_NUM="${DISPLAY_NUM:-:88}"
SCREEN_SIZE="${SCREEN_SIZE:-1280x760}"
RECORD_SECONDS="${RECORD_SECONDS:-31}"

need() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "missing required command: $1" >&2
    exit 1
  fi
}

type_text() {
  DISPLAY="$DISPLAY_NUM" xdotool windowfocus "$WINDOW_ID" || true
  DISPLAY="$DISPLAY_NUM" xdotool type --delay 55 -- "$1"
}

key() {
  DISPLAY="$DISPLAY_NUM" xdotool windowfocus "$WINDOW_ID" || true
  DISPLAY="$DISPLAY_NUM" xdotool key "$@"
}

click() {
  local x="$1"
  local y="$2"
  DISPLAY="$DISPLAY_NUM" xdotool windowfocus "$WINDOW_ID" || true
  DISPLAY="$DISPLAY_NUM" xdotool mousemove "$x" "$y"
  sleep 0.6
  DISPLAY="$DISPLAY_NUM" xdotool mousedown 1
  sleep 0.12
  DISPLAY="$DISPLAY_NUM" xdotool mouseup 1
}

move_mouse() {
  local x="$1"
  local y="$2"
  DISPLAY="$DISPLAY_NUM" xdotool windowfocus "$WINDOW_ID" || true
  DISPLAY="$DISPLAY_NUM" xdotool mousemove "$x" "$y"
}

need Xvfb
need dbus-run-session
need ffmpeg
need ghostty
need xdotool
need go

cd "$ROOT"
mkdir -p demo dist
go build -o dist/term-browser ./cmd/term-browser

PROFILE_DIR="$(mktemp -d /tmp/term-browser-demo-profile.XXXXXX)"
LOG_DIR="$(mktemp -d /tmp/term-browser-demo-log.XXXXXX)"

cleanup() {
  local code=$?
  kill "${FFMPEG_PID:-}" "${GHOSTTY_PID:-}" "${XVFB_PID:-}" 2>/dev/null || true
  wait "${FFMPEG_PID:-}" "${GHOSTTY_PID:-}" "${XVFB_PID:-}" 2>/dev/null || true
  rm -rf "$PROFILE_DIR" "$LOG_DIR"
  exit "$code"
}
trap cleanup EXIT

Xvfb "$DISPLAY_NUM" -screen 0 "${SCREEN_SIZE}x24" +extension GLX +render -noreset \
  >"$LOG_DIR/xvfb.log" 2>&1 &
XVFB_PID=$!
sleep 1

env -u TMUX -u PROMPT_COMMAND -u BASH_ENV DISPLAY="$DISPLAY_NUM" dbus-run-session -- env -u TMUX -u PROMPT_COMMAND -u BASH_ENV \
  GDK_BACKEND=x11 \
  LIBGL_ALWAYS_SOFTWARE=1 \
  MESA_LOADER_DRIVER_OVERRIDE=llvmpipe \
  PATH="$ROOT/dist:$PATH" \
  PS1='$ ' \
  TERM_BROWSER_PROFILE_DIR="$PROFILE_DIR" \
  ghostty \
    --config-default-files=false \
    --font-size=14 \
    --window-decoration=false \
    --window-padding-x=8 \
    --window-padding-y=8 \
    --gtk-single-instance=false \
    --command="bash --noprofile --norc -i" \
  >"$LOG_DIR/ghostty.log" 2>&1 &
GHOSTTY_PID=$!

sleep 2
WINDOW_ID="$(
  DISPLAY="$DISPLAY_NUM" xdotool search --sync --onlyvisible --class ghostty | tail -n 1
)"
DISPLAY="$DISPLAY_NUM" xdotool windowmove "$WINDOW_ID" 16 16
DISPLAY="$DISPLAY_NUM" xdotool windowsize "$WINDOW_ID" 1248 712
DISPLAY="$DISPLAY_NUM" xdotool windowfocus "$WINDOW_ID" || true
sleep 0.5

ffmpeg -y \
  -video_size "$SCREEN_SIZE" \
  -framerate 30 \
  -f x11grab \
  -i "$DISPLAY_NUM" \
  -t "$RECORD_SECONDS" \
  -pix_fmt yuv420p \
  "$OUT" \
  >"$LOG_DIR/ffmpeg.log" 2>&1 &
FFMPEG_PID=$!

sleep 1
type_text "term-browser demo/demo-start.html"
sleep 0.4
key Return

sleep 3
click 360 358
sleep 0.5
type_text "term browser"
sleep 1.6
key Escape
sleep 0.3
key ctrl+f
sleep 1
click 230 610
sleep 0.7
click 230 610
sleep 0.7
click 230 610
sleep 1.2
key ctrl+shift+o
sleep 1
type_text "term-browser open https://www.google.com"
sleep 0.3
key Return

sleep 5
sleep 4
wait "$FFMPEG_PID"
FFMPEG_PID=""

echo "wrote $OUT"
