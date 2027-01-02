#!/usr/bin/env bash
# Damage marks (bullet holes, slug craters, blast soot) in the arena, Night Train and a sector level: PNGs + metrics.
# Starts its own vite + headless Chrome (scripts/lab-servers.sh). Env: GAME_OUT (default the dev note), ONLY (sections, see the .mjs).
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5391}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9391}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/damage-marks-capture.mjs
