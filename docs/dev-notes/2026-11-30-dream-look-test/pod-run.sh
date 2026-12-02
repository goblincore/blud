#!/usr/bin/env bash
# docs/dev-notes/2026-11-30-dream-look-test/pod-run.sh
#
# THE SMALL DREAM NETWORK ON A RENTED GPU (RunPod, 2026-11-30). Run ON the pod, in /workspace, beside dream-pack.tar.gz
# (the training frames and these scripts, packed on the dev machine). Downloads the teacher's models, teaches every
# frame with one look, trains the small network with and without the critic, and packs the answers and the networks
# into dream-results.tar.gz. Writes DONE or FAILED when it stops, so the dev machine can tell.
#
#   nohup bash pod-run.sh flesh > pod-run.log 2>&1 &
set -uo pipefail
LOOK=${1:-flesh}
STEPS=${2:-6000}
cd /workspace
rm -f DONE FAILED
run() {
  tar xzf dream-pack.tar.gz --no-same-owner &&
  python -m venv --system-site-packages /tmp/dream-venv && . /tmp/dream-venv/bin/activate &&
  pip install -q diffusers transformers accelerate safetensors peft pillow numpy huggingface_hub &&
  python -c "import torch; print('torch', torch.__version__, 'cuda', torch.cuda.is_available(), torch.cuda.get_device_name(0))" &&
  python scripts/look_test.py download dream &&
  python scripts/teach.py dream "$LOOK" &&
  python scripts/train_student.py dream "$LOOK" "$STEPS" &&
  python scripts/train_student.py dream "$LOOK" "$STEPS" --plain &&
  tar czf dream-results.tar.gz dream/train/"$LOOK" dream/student
}
if run; then date > DONE; else date > FAILED; fi
