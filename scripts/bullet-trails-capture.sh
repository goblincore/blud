#!/usr/bin/env bash
# Bullet-time air trails in the arena: proof of the frame copy, looks and cost. PNGs (gitignored) + metrics.json.
# Starts its own vite + headless Chrome (scripts/lab-servers.sh). Env: GAME_OUT, ONLY (see the .mjs).
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5393}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9393}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/bullet-trails-capture.mjs
