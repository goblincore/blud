#!/bin/sh
# docs/dev-notes/2026-11-28-flesh-reference-still/run-netset.sh
#
# The flesh net's training set, game half, one wound set at a time: capture it, build its material, delete its raw
# buffers (61 MB a frame) before the next. Then render the teacher.
#   docs/dev-notes/2026-11-28-flesh-reference-still/run-netset.sh [out=.lab-tmp/neural/netset] [samples=192]
set -e
D=docs/dev-notes/2026-11-28-flesh-reference-still
OUT=${1:-.lab-tmp/neural/netset}
for w in 0 1 2 3 4 5 6 7; do
  SET_ONLY=$w LAB_TMP=.lab-tmp LAB_VITE_PORT=5397 LAB_CDP_PORT=9397 scripts/native-spike/servers.sh node $D/capture-net.mjs 5397 9397 "$OUT" 2>&1 | tail -2
  python3 $D/make_net_pairs.py "$OUT" $w --prune | tail -1
done
blender --background --python $D/render_net_teacher.py -- "$OUT" ${2:-192} 2>&1 | grep -E "CALIB|TEACHER|Error|Traceback"
