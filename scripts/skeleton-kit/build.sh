#!/usr/bin/env bash
# Rebuild public/assets/lab/skeleton-kit.glb from the zombie's rig as it now is, then hold it to the body.
# Pass 'soldier' to build the upright variant with both stock and studio necks.
# Needs Blender (BLENDER=/path/to/blender to say where). Run from the repository root.
set -euo pipefail
BLENDER="${BLENDER:-/Applications/Blender.app/Contents/MacOS/Blender}"
TMP="${TMPDIR:-/tmp}/skeleton-kit-rig.json"
npx tsx scripts/skeleton-kit/export-rig.ts zombie "$TMP"
if [[ "${1:-}" == soldier ]]; then
  npx tsx scripts/skeleton-kit/export-rig.ts soldier "$TMP.soldier"
  npx tsx scripts/skeleton-kit/export-rig.ts soldier "$TMP.studio" --studio
  "$BLENDER" -b --python-exit-code 1 --python scripts/skeleton-kit/build_kit.py -- \
    "$TMP" public/assets/lab/soldier-skeleton.glb "$TMP.soldier" "$TMP.studio"
  # Both neck revisions share this file. Test each against its matching body.
  npx vitest run src/lab/sdf-zombie/webgpu/skeleton-spike/skeleton-kit.test.ts
  exit
fi
"$BLENDER" -b --python scripts/skeleton-kit/build_kit.py -- "$TMP" public/assets/lab/skeleton-kit.glb | tee "$TMP.log" | grep -E '^\{|Error|error' || true
grep -q '^{' "$TMP.log" || { echo 'build_kit.py did not finish: no kit written' >&2; exit 1; }
npx tsx scripts/skeleton-kit/check-kit.ts zombie public/assets/lab/skeleton-kit.glb
