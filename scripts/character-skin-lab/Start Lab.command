#!/bin/bash
# Local Blud development launcher. The model and browser communicate on loopback only.
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../.."
primary="$(git worktree list --porcelain | head -1 | cut -d' ' -f2-)"
models="${BLUD_DREAM_STUDY:-$primary/.lab-tmp/character-skin-lab}"
if [ -z "${BLUD_DREAM_STUDY:-}" ] && [ ! -x "$models/.venv/bin/python" ]; then
  models="$primary/.lab-tmp/dream-look-20261221"
fi
export BLUD_SKIN_PORT="${BLUD_SKIN_PORT:-5581}"
worker_port=$((BLUD_SKIN_PORT+1))
url="http://127.0.0.1:$BLUD_SKIN_PORT/dream-looks.html#archive"
if [ ! -x "$models/.venv/bin/python" ] || [ ! -x node_modules/.bin/vite ]; then
  echo "Install the lab dependencies first. See scripts/character-skin-lab/README.md"
  exit 1
fi
for port in "$BLUD_SKIN_PORT" "$worker_port"; do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null; then
    echo "Port $port is already occupied. If this is your existing session, open $url"
    exit 1
  fi
done
cleanup() {
  for pid in "${vite:-}" "${worker:-}"; do
    if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; fi
  done
}
trap cleanup EXIT
trap 'exit 0' INT TERM
node_modules/.bin/vite --host 127.0.0.1 --port "$BLUD_SKIN_PORT" --strictPort &
vite=$!
(cd "$models" && exec .venv/bin/python -u "$here/worker.py") &
worker=$!
until curl -fsS "$url" >/dev/null 2>&1 && lsof -nP -a -p "$worker" -iTCP:"$worker_port" -sTCP:LISTEN >/dev/null; do
  kill -0 "$vite" "$worker" || exit 1
  sleep 1
done
echo "Ready. Press Control-C here to stop both servers."
echo "$url"
if [ "${1:-}" != '--no-open' ]; then open -a 'Google Chrome' "$url"; fi
while kill -0 "$vite" "$worker" 2>/dev/null; do sleep 2; done
