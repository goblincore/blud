#!/usr/bin/env bash
# docs/dev-notes/2026-11-30-dream-look-test/pod-run5.sh
#
# THE STUDENT'S SECOND RUN ON A RENTED GPU (2026-12-02; plan:
# docs/superpowers/plans/2026-12-02-dream-student-second-run.md): the first run's arm B retaught from a teacher
# that holds together, AnimateDiff with each type of enemy's head steered by its own portrait. Run ON the pod, in
# /workspace, beside steady-pack.tar.gz:
#
#   scripts/      this folder's Python
#   heads/        <kind>.png, a head portrait a type of enemy (enemy_portrait.py --part head --kind)
#   check-close/, check-group/   two short clips with their views.jsonl, painted first and looked at
#   frames/       the lessons' footage: p<pass>-f<frame>.jpg, consecutive frames of each pass, and views.jsonl
#   student-B/    the student to reteach
#
#   bash pod-run5.sh setup > setup.log 2>&1     unpack, install (SETUP_DONE / SETUP_FAILED)
#   bash pod-run5.sh check > check.log 2>&1     the two short clips, plain and with the heads' portraits; fetches
#                                               the models (CHECK_DONE / CHECK_FAILED; check.tar.gz to look at)
#   nohup bash pod-run5.sh lessons > lessons.log 2>&1 &        every pass painted and laid out as lessons (LESSONS_DONE / LESSONS_FAILED)
#   nohup bash pod-run5.sh train [steps] > train.log 2>&1 &    the student (DONE / FAILED; student-C.tar.gz)
#   bash pod-run5.sh cap <hours>                stop this pod after that long whatever is running (a spend limit)
set -uo pipefail
STAGE=${1:-setup}
cd /workspace
PY=/tmp/dream-venv/bin/python
export PYTORCH_ALLOC_CONF=expandable_segments:True
HOLD=e1c-p3-f002                 # held out: frames 2000 to 2999 of the last cameraman's pass
PAINT="--look flesh --arms motion-head --ref-heads heads --ref-scale 0.6 --flow none --segment 96"
case "$STAGE" in
setup)
  rm -f SETUP_DONE SETUP_FAILED
  setup() {
    tar xzf steady-pack.tar.gz --no-same-owner &&
    python -m venv --system-site-packages /tmp/dream-venv &&
    # lpips WITHOUT its dependencies: with them pip fetches the newest torchvision, and with that a newer torch than
    # the image's (2026-12-02: 2.15 over 2.9.1), which the torchvision pinned below does not match.
    /tmp/dream-venv/bin/pip install -q diffusers==0.43.0 transformers accelerate safetensors pillow numpy scipy tqdm &&
    /tmp/dream-venv/bin/pip install -q --no-deps lpips &&
    /tmp/dream-venv/bin/pip install -q --no-deps torchvision==0.24.1 --index-url https://download.pytorch.org/whl/cu128 &&
    for p in 0 1 2 3; do mkdir -p frames-p$p && mv frames/p$p-*.jpg frames-p$p/ || return 1; done
  }
  if setup; then date > SETUP_DONE; else date > SETUP_FAILED; fi
  ;;
check)
  rm -f CHECK_DONE CHECK_FAILED
  check() {
    for c in close group; do
      $PY scripts/steady_clip.py dream check-$c --out check-out-$c --look flesh --arms motion,motion-head --ref-heads heads --ref-scale 0.6 \
        --flow none --segment 96 > check-$c.log 2>&1 || return 1
    done
  }
  if check; then date > CHECK_DONE; else date > CHECK_FAILED; fi
  tar czf check.tar.gz check-out-* check-*.log 2>/dev/null
  ;;
lessons)
  rm -f LESSONS_DONE LESSONS_FAILED
  T=$($PY -c "import json; print(json.load(open('student-B/student.json'))['t']['flesh'])")
  lessons() {
    for p in 0 1 2 3; do
      [ -f clip-p$p/PACKED ] && continue
      $PY scripts/steady_clip.py dream frames-p$p --out clip-p$p --views frames/views.jsonl $PAINT > paint-p$p.log 2>&1 || return 1
      $PY scripts/pack_lessons.py clip-p$p motion-head --out lessons --views frames/views.jsonl --prefix e1c- --t "$T" >> paint-p$p.log 2>&1 || return 1
      date > clip-p$p/PACKED
    done
  }
  if lessons; then date > LESSONS_DONE; else date > LESSONS_FAILED; fi
  ;;
train)
  STEPS=${2:-10000}
  rm -f DONE FAILED
  train() {
    $PY scripts/train_distill.py dream lessons --out student-C --from student-B --steps "$STEPS" --batch 32 --hold $HOLD \
      --body 3 --head 4 > train-C.log 2>&1 || return 1
    tar czf student-C.tar.gz student-C train-C.log
  }
  if train; then date > DONE; else date > FAILED; fi
  ;;
cap)
  nohup bash -c "sleep $(( ${2:-5} * 3600 )); runpodctl stop pod \$RUNPOD_POD_ID" > cap.log 2>&1 &
  echo "this pod stops itself in ${2:-5} hours"
  ;;
esac
