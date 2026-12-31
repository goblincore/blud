#!/usr/bin/env bash
# Convert the curated Doom sequence (owner's picks, 2026-12-30) into chained Blud sector levels and check each is finishable.
#
#   scripts/levels/doom_sequence.sh
#
# Every map comes from the PSX Doom CE pack (PSXDOOM.CE.ipk3): the console layouts, smaller than the PC ones, with the
# console's coloured sector light, and Hell Gate, which only the console has. PSX_DOOM overrides the pack's path. Writes
# public/assets/levels/doom-seq-*.level.json (generated from id's data: gitignored dev placeholders, never committed).
# Medium skill, every lift moves. The order is SEQUENCE below: each exit leads to the next line's map, the last to the first.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
PSX="${PSX_DOOM:-$HOME/Downloads/PSXDOOM.CE-4.0.0/PSXDOOM.CE.ipk3}"
UNITS="${UNITS_PER_M:-33}"
WADS=.lab-tmp/doom/psx
# level id suffix | the pack's map | name | look (doom_tables.py LOOKS; empty: the plain families)
SEQUENCE=(
  "e1m2|MAP02|Nuclear Plant"
  "e1m3|MAP03|Toxin Refinery"
  "e1m7|MAP07|Computer Station"
  "e1m6|MAP06|Central Processing"
  "map07|MAP37|Dead Simple"
  "e2m1|MAP09|Deimos Anomaly"
  "e2m2|MAP10|Containment Area"
  "e2m6|MAP14|Halls of the Damned"
  "hellgate|MAP16|Hell Gate|hell"
  "e3m1|MAP17|Hell Keep"
  "e4m1|MAP24|Hell Beneath"
  "e3m3|MAP18|Pandemonium"
)
lower() { echo "$1" | tr '[:upper:]' '[:lower:]'; }
out="public/assets/levels"; n=${#SEQUENCE[@]}
one() {  # convert and check SEQUENCE[$1]
  local id map name look next
  IFS='|' read -r id map name look <<< "${SEQUENCE[$1]}"
  next="${SEQUENCE[$(( ($1 + 1) % n ))]%%|*}"
  echo "== $id $name"
  python3 scripts/levels/doom_map.py "$WADS/maps/$(lower "$map").wad" "$map" --skill 3 --units-per-m "$UNITS" --all-lifts --fit-openings --demon mix --lost-souls --guide ${look:+--look "$look"} \
    --id "doom-seq-$id" --name "$name" --next "doom-seq-$next" --svg .lab-tmp/doom/sequence | cut -c1-420 | sed -n 1,2p || return 1
  python3 scripts/levels/doom_route.py "$out/doom-seq-$id.level.json" | grep -E '^(start|unlocked|dead ends|exit)' | cut -c1-420
}
if [ $# -gt 0 ]; then one "$1"; exit; fi
mkdir -p "$WADS" && unzip -oq "$PSX" "maps/map*.wad" -d "$WADS" || exit 1
# Four maps at a time, each into its own log, printed in order.
logs="$(mktemp -d)"; trap 'rm -rf "$logs"' EXIT
seq 0 $((n - 1)) | xargs -P 4 -I{} bash -c '"$0" "$1" > "$2/$1" 2>&1 || touch "$2/failed"' "$0" {} "$logs"
for i in $(seq 0 $((n - 1))); do cat "$logs/$i"; done
[ ! -e "$logs/failed" ]
