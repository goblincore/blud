#!/usr/bin/env bash
# Blood paint phase A look check (plan docs/superpowers/plans/2026-12-09-blood-paint-phase-a.md, tasks 8 and R1).
# Starts its own vite + headless Chrome (scripts/lab-servers.sh), runs scripts/blood-paint-capture.mjs, stops them.
# Env passes through: GAME_OUT, SPATTER (a scratch retune as JSON), ONLY (runs,checks,wall,grow).
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5369}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9369}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/blood-paint-capture.mjs
