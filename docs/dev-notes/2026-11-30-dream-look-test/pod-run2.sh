#!/usr/bin/env bash
# docs/dev-notes/2026-11-30-dream-look-test/pod-run2.sh
#
# THE SECOND TRY ON A RENTED GPU (2026-11-30): thousands of frames, the 1-step Hyper-SD teacher, one look, and two
# sizes of the small network trained side by side. Run ON the pod, in /workspace, beside dream-pack.tar.gz (the frames
# as 512 x 384 JPEGs and these scripts). Packs the teacher's answers and both networks into dream-results.tar.gz and
# writes DONE or FAILED.
#
#   nohup bash pod-run2.sh filth 30000 > pod-run.log 2>&1 &
set -uo pipefail
LOOK=${1:-filth}
STEPS=${2:-30000}
cd /workspace
rm -f DONE FAILED
run() {
  tar xzf dream-pack.tar.gz --no-same-owner &&
  python -m venv --system-site-packages /tmp/dream-venv && . /tmp/dream-venv/bin/activate &&
  pip install -q diffusers transformers accelerate safetensors peft pillow numpy huggingface_hub &&
  python scripts/look_test.py download dream &&
  python scripts/teach.py dream "$LOOK" --hyper1 &&
  { python scripts/train_student.py dream "$LOOK" "$STEPS" > train-w32.log 2>&1 & A=$!
    python scripts/train_student.py dream "$LOOK" "$STEPS" --width 16 > train-w16.log 2>&1 & B=$!
    wait $A && wait $B; } &&
  tar czf dream-results.tar.gz dream/train/"$LOOK" dream/student train-w32.log train-w16.log
}
if run; then date > DONE; else date > FAILED; fi
