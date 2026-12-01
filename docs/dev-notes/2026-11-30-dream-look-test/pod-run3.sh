#!/usr/bin/env bash
# docs/dev-notes/2026-11-30-dream-look-test/pod-run3.sh
#
# THE THIRD TRY ON A RENTED GPU (2026-11-30): the same 4,913 frames and the teacher's answers from the second try
# (both in dream-pack3.tar.gz, so no teaching here), trained for DETAIL: graded on what the picture looks like
# (--percep), kept from falling over (--steady), and one variant answering at 512 x 384 (--shuffle).
# Run ON the pod, in /workspace, beside dream-pack3.tar.gz.
#
#   bash pod-run3.sh setup > setup.log 2>&1          unpack, install, and 100 steps of each variant on 300 pairs
#                                                     (writes PRE_DONE or PRE_FAILED; pre-*.log has the speed)
#   nohup bash pod-run3.sh train 30000 > pod-run.log 2>&1 &     the variants side by side; DONE or FAILED
set -uo pipefail
STAGE=${1:-setup}
STEPS=${2:-30000}
LOOK=filth
cd /workspace
A="--width 16 --percep --steady --tag p"
B="--percep --steady --tag p"
C="--size 512x384 --shuffle --percep --steady --tag hi"
D="--width 16 --size 512x384 --shuffle --percep --steady --tag hi"
VARIANTS=${VARIANTS:-"A B C D"}
if [ "$STAGE" = setup ]; then
  rm -f PRE_DONE PRE_FAILED
  setup() {
    tar xzf dream-pack3.tar.gz --no-same-owner &&
    python -m venv --system-site-packages /tmp/dream-venv && . /tmp/dream-venv/bin/activate &&
    pip install -q pillow numpy lpips &&
    for v in $VARIANTS; do
      PAIRS_MAX=300 SHEET_MIN=50 python scripts/train_student.py dream "$LOOK" 100 ${!v} > "pre-$v.log" 2>&1 || return 1
    done
  }
  if setup; then date > PRE_DONE; else date > PRE_FAILED; fi
else
  rm -f DONE FAILED
  . /tmp/dream-venv/bin/activate
  rm -rf dream/student
  pids=""
  for v in $VARIANTS; do
    python scripts/train_student.py dream "$LOOK" "$STEPS" ${!v} > "train-$v.log" 2>&1 & pids="$pids $!"
  done
  ok=1
  for p in $pids; do wait "$p" || ok=0; done
  tar czf dream-results.tar.gz dream/student train-*.log pre-*.log
  if [ $ok = 1 ]; then date > DONE; else date > FAILED; fi
fi
