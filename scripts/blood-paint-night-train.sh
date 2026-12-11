#!/usr/bin/env bash
# Blood paint on Night Train: boots with paint on, no GPU errors, test blood bakes (final review).
# Starts its own vite + headless Chrome (scripts/lab-servers.sh), runs scripts/blood-paint-night-train.mjs, stops them.
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5369}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9369}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/blood-paint-night-train.mjs
