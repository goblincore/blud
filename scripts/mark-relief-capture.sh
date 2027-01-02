#!/usr/bin/env bash
# Deep bullet holes against flat ones, by material: looks and cost. PNGs (gitignored) + metrics.
# Starts its own vite + headless Chrome (scripts/lab-servers.sh). Env: GAME_OUT, ONLY (see the .mjs).
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5396}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9396}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/mark-relief-capture.mjs
