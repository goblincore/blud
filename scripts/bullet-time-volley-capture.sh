#!/usr/bin/env bash
# Bullet time with every environment effect on together: looks, cost, spikes, boot. PNGs (gitignored) + metrics.
# Starts its own vite + headless Chrome (scripts/lab-servers.sh). Env: GAME_OUT, ONLY (see the .mjs).
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5397}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9397}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/bullet-time-volley-capture.mjs
