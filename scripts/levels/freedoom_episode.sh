#!/usr/bin/env bash
# Convert Freedoom Phase 1's first maps into Blud sector levels and check each is finishable.
#
#   scripts/levels/freedoom_episode.sh [path/to/freedoom1.wad]   (default ~/Downloads/freedoom-0.13.0/freedoom1.wad)
#
# Writes public/assets/levels/freedoom1-e1m<N>.level.json (generated, gitignored like the Doom conversions; Freedoom is
# BSD-licensed, but the files are big and regenerate in a second). One scale for the whole run, 33 units/m: Freedoom's
# 64-unit corridors are 1.83 m at the default 35, under SECTOR_HEADROOM_M 1.9. Medium skill (Doom skill 3: E1M1 29,
# E1M2 93, E1M3 97 enemies). Every lift special moves (--all-lifts): E1M2's red key is up a walk-over lift.
set -euo pipefail
wad="${1:-$HOME/Downloads/freedoom-0.13.0/freedoom1.wad}"
cd "$(git rev-parse --show-toplevel)"
# Chained: each exit leads to the next map (level-chain.ts); the last back to the first.
for n in 1 2 3; do
  python3 scripts/levels/doom_map.py "$wad" "E1M$n" --skill 3 --units-per-m 33 --all-lifts \
    --id "freedoom1-e1m$n" --name "Freedoom E1M$n" --next "freedoom1-e1m$(( n % 3 + 1 ))" --svg .lab-tmp/doom/freedoom1 | head -1
  python3 scripts/levels/doom_route.py "public/assets/levels/freedoom1-e1m$n.level.json" | grep -E '^(unlocked|exit)'
done
