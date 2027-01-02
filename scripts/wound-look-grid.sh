#!/bin/bash
# wound-look-grid.sh <dir> <out.jpg> <cell px> "<looks>" <shot> [shot ...]: one row per shot, one column per look.
d=$1; out=$2; cell=$3; read -ra looks <<< "$4"; shift 4; items=()
for s in "$@"; do for l in "${looks[@]}"; do items+=("$s $l=$d/$s--$l.png"); done; done
python3 "$(dirname "$0")/wound-look-sheet.py" "$out" ${#looks[@]} "$cell" "${items[@]}"
