#!/usr/bin/env bash
# scripts/sdf-game-cannon-gate.sh
set -euo pipefail
export LAB_VITE_PORT="${LAB_VITE_PORT:-5296}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9296}"
export GAME_OUT="${GAME_OUT:-docs/dev-notes/2026-11-22-hand-cannon/runtime}"
. "$(dirname "$0")/lab-servers.sh"
trap lab_servers_down EXIT
lab_servers_up
node scripts/sdf-game-cannon-gate.mjs "$LAB_VITE_PORT" "$LAB_CDP_PORT"
