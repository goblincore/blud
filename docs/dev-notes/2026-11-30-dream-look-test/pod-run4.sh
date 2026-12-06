#!/usr/bin/env bash
# docs/dev-notes/2026-11-30-dream-look-test/pod-run4.sh
#
# THE DISTILLED STUDENT'S FIRST RUN ON A RENTED GPU (2026-12-01; plan:
# docs/superpowers/plans/2026-12-01-dream-student-first-run.md). Run ON the pod, in /workspace, beside
# student-pack.tar.gz (frames/ = pack_frames.py's folder, scripts/ = this folder's Python).
#
#   bash pod-run4.sh setup > setup.log 2>&1     unpack, install, fetch the models by making 8 lessons (SETUP_DONE / SETUP_FAILED)
#   bash pod-run4.sh trial > trial.log 2>&1     about 250 lessons and 300 steps of each arm with the published weights:
#                                               the first time those weights, the lpips grade and 16-bit training
#                                               are run at all (TRIAL_DONE / TRIAL_FAILED; trial-*.log has the speed)
#   nohup bash pod-run4.sh full [steps] [batch] > full.log 2>&1 &     every lesson, then arm A, then arm B (DONE / FAILED),
#                                               results in student-A.tar.gz, student-B.tar.gz, student-logs.tar.gz
#   nohup bash pod-run4.sh train [steps] [batch] > full.log 2>&1 &    the two arms only, on lessons already made
#   bash pod-run4.sh cap <hours>                stop this pod after that long whatever is running (a spend limit)
set -uo pipefail
STAGE=${1:-setup}
cd /workspace
PY=/tmp/dream-venv/bin/python
HOLD=e1views-p3-
LOOKS=flesh,filth,rot
case "$STAGE" in
setup)
  rm -f SETUP_DONE SETUP_FAILED
  setup() {
    tar xzf student-pack.tar.gz --no-same-owner &&
    python -m venv --system-site-packages /tmp/dream-venv &&
    /tmp/dream-venv/bin/pip install -q 'diffusers>=0.31' transformers accelerate safetensors pillow numpy lpips &&
    mkdir -p setup-frames && ls frames/*.jpg | sed -n 1,4p | xargs -I{} cp {} setup-frames/ &&      # (sed, not head: under pipefail a closed pipe fails the line)
    $PY scripts/teach_pairs.py dream setup-frames --out setup-pairs --looks flesh --batch 4
  }
  if setup; then date > SETUP_DONE; else date > SETUP_FAILED; fi
  ;;
trial)
  rm -f TRIAL_DONE TRIAL_FAILED
  trial() {
    mkdir -p trial-frames && ls frames/*.jpg | awk 'NR % 88 == 1' | xargs -I{} cp {} trial-frames/ &&
    $PY scripts/teach_pairs.py dream trial-frames --out trial-pairs --looks $LOOKS --batch 8 > trial-teach.log 2>&1 &&
    for arm in A B; do
      $PY scripts/train_distill.py dream trial-pairs --out trial-student-$arm --arm $arm --steps 300 --batch 32 --sheet 100 > trial-$arm.log 2>&1 || return 1
    done
  }
  if trial; then date > TRIAL_DONE; else date > TRIAL_FAILED; fi
  ;;
full|train)
  # full: every lesson, then the students. train: the students only (the lessons are already made).
  STEPS=${2:-30000}
  BATCH=${3:-32}                 # 64 does not fit a 24 GB card: one arm alone asked for over 23 GB (2026-12-02)
  rm -f DONE FAILED
  full() {
    if [ "$STAGE" = full ]; then
      $PY scripts/teach_pairs.py dream frames --out pairs --looks $LOOKS --batch 8 > teach.log 2>&1 || return 1
    fi
    # One arm after the other: the card has no room for two (side by side they failed on the first step).
    for arm in A B; do
      PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True $PY scripts/train_distill.py dream pairs --out student-$arm --arm $arm \
        --steps "$STEPS" --batch "$BATCH" --hold $HOLD > train-$arm.log 2>&1 || return 1
      tar czf student-$arm.tar.gz student-$arm train-$arm.log
    done
  }
  if full; then date > DONE; else date > FAILED; fi
  tar czf student-logs.tar.gz *.log pairs/pairs.jsonl pairs/full 2>/dev/null
  ;;
cap)
  nohup bash -c "sleep $(( ${2:-17} * 3600 )); runpodctl stop pod \$RUNPOD_POD_ID" > cap.log 2>&1 &
  echo "this pod stops itself in ${2:-17} hours"
  ;;
esac
