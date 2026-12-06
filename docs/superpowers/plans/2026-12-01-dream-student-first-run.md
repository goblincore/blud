# Dream student, first training run: plan

> **For agentic workers:** implement task-by-task. Steps use checkbox (`- [ ]`) syntax. Nothing is rented until
> the owner approves the pod plan in Task 5.

**Goal:** find out, for about $15 of rented GPU, whether a cut-down Stable Diffusion 1.5 can be taught to paint
the dream look over a game frame in ONE step, inventing (not recolouring), at 13 or more pictures a second on the
dev M3.

**Background:** `docs/tasks/rendering.md`, the entries "Dream look" and "A distilled SD 1.5 for a playable dream".
This is step one of two: this student starts from SD 1.5's own weights; a half-as-wide student (about 25 pictures a
second) would later be distilled from THIS one.

**Shape of the work:** Python research scripts under `docs/dev-notes/2026-11-30-dream-look-test/` (dev tools, nothing
ships, no model is tracked); frames from `scripts/sdf-demo-views.mjs` and `capture-level.mjs`; a rented GPU for
the teacher's pictures and the training; the live preview (`live.html`) to play the result.

## Rules for every task

- Nothing here ships. Models, pictures and weights stay out of git (`.lab-tmp/`).
- **Pods cost money:** no pod without the owner's go-ahead on the exact plan and price (Task 5); never print or
  enter API keys; delete the pod when its results are home.
- **Downloads need the owner's OK**, naming file, source and size, whether to the Mac or (as a courtesy) the pod.
- Frames from `doom-e1m1` are allowed for THIS experiment (owner, 2026-12-01). A student that ships is retrained
  on the owner's own levels. Hyper-SD is not used (no stated licence).
- Time things on the M3 only with nothing else on the GPU; another session's work made earlier timings wrong by
  up to three times.
- Do not edit `src/` while a capture script runs. Do not run the full test suite locally.

## What is being trained

**The student.** `nota-ai/bk-sdm-tiny`'s U-Net (licence CreativeML OpenRAIL-M, the same as SD 1.5; 0.33 thousand
million weights, 647 MB at half precision): SD 1.5's U-Net with one block a level, no middle block and its
deepest level removed, already taught by its authors to imitate SD 1.5 over many steps (50,000 steps at batch 256
on one A100). Changed for this job:

- **Input:** 8 channels, the noise (4) and the frame's latent (4) side by side, the new 4 starting at zero so the
  first step behaves as the published model does. No ControlNet. (The game's own depth as a ninth channel is left
  for later: it needs a depth capture the game does not have yet.)
- **Look:** the text encoder's answer for each look's prompt, worked out once and stored (77 x 768 numbers a
  look). No text encoder when it runs.
- **One step**, at 256 x 192 (latent 32 x 24), in and out through the tiny autoencoder (TAESD), as it will run.
- **Where the one step starts** (found in the prep, 2026-12-01): the student is handed what the teacher is handed,
  the frame drowned in the kept noise to the level the teacher's image-to-image starts from (noise level 562 of
  999 for these looks), with the clean frame beside it. Checked on SD 1.5's own U-Net before any training: one
  step from there already gives the frame's layout and colours with odd detail (latent difference from the
  teacher 0.45 to 0.55), where one step from PURE noise, the published one-step recipe's way, gives a soft colour
  field (0.8 to 1.4). `train_distill.py --param start` is the default; `eps999` is the other.

Two arms, trained one after the other on the same pod and data:

| Arm | Shape | Starts from | Clean M3 time at 256 x 192 |
| --- | --- | --- | --- |
| A | BK-SDM-Tiny as published | every weight | not yet measured cleanly (expect about 80 ms a picture) |
| B | the same without top-level attention | every weight but those attention blocks | 67 ms a picture (15 a second) |

**The teacher.** SD 1.5 over 16 steps with the depth ControlNet held to Depth-Anything's estimate of the frame,
as `teach.py` runs it with `look_tables.py`'s looks: the setting recorded as "the look", and the pictures the
owner likes best. It paints at 512 x 384
(latent 64 x 48, exactly twice the student's each way) and its picture is scaled down to 256 x 192 for the lesson.

**The pairing, which is what should stop the smear.** The three earlier networks averaged the teacher's inventions
because nothing told them WHICH invention to make. Here the teacher's starting noise is kept for every picture
(by seed), and the student is handed the same noise (averaged 2 x 2 and rescaled to its size). The lesson is then
"this frame, this look, THIS noise gives this picture": one answer per question.

**The grading** (the closest published recipe, pix2pix-turbo, uses the same three; its weights are the starting
point): the difference from the teacher's latent (weight 1); the difference as a pretrained network sees the two
pictures, LPIPS (weight 5); a critic that tells teacher pictures from student ones (weight 0.5; the patch critic
already in `train_student.py`, spectrally normalised). Learning rate 2e-5 with a warm-up, batch 64, 30,000 steps,
an averaged copy of the weights kept for the result, gradients clipped.

**The lessons.** About 8,000 frames x 3 looks (flesh, filth, rot), with a second seed on a quarter of them: about
30,000 pairs. Frames: the 1,885 views already captured from the E1M1 recording, the 4,915 seeded standing places
already on disk, and views from two or three more recordings (Task 1). One whole recording is held out, never
trained on.

## What would count as working

- **G1, it invents:** two seeds on the same frame give pictures at least half as different from each other as the
  teacher's two are.
- **G2, it is sharp:** fine detail (the measure used for the third small network) at 80% of the teacher's or more
  on held-out frames.
- **G3, it is fast:** 13 pictures a second or more on the M3 alone at 256 x 192 (arm B's shape measures 15).
- **G4, the owner's eye:** played in the live preview, it reads as hallucination, not a paint filter.

If G1 or G2 fails (the known risk: BK-SDM-Tiny was taught to paint over MANY steps, and one step from pure noise
is a harder lesson than the published one-step recipes start from), the next tries in order are: two steps instead
of one (half the speed); a score-distillation term from the full SD 1.5 beside the critic; and, only with the
owner's say since he set that model aside, starting arm B from SDXS's weights, which are this same shape already
taught to answer in one step.

## Tasks

### Task 1: more recordings (owner)

- [ ] Record two or three more runs with `?level=<level>&seed=<n>&demo=record` (F7 stops): a slow one that visits
  every room of E1M1 and looks around, one that stays in fights with different weapons, and Night Train if wanted.

### Task 2: the frame pack (free, local)

- [ ] `scripts/sdf-demo-views.mjs` on each new recording (4 passes).
- [x] `pack_frames.py`: one folder at 512 x 384, each frame named by its source, frames of nothing and near copies
  dropped. From what is on disk (all E1M1): **6,134 frames, 281 MB** in `.lab-tmp/dream2/pack-student/`
  (1,861 views of the recorded run, 2,831 standing places, 1,442 frames of an earlier run capture).
- [ ] Add the new recordings' views; name the held-out recording. Until there is a second recording, the held-out
  set is one turned pass of the first (`--hold e1views-p3-`): views never trained on, of places that were.

### Task 3: the three scripts, proved small before anything is rented (free, local)

- [x] `teach_pairs.py`: the 16-step teacher over a frame folder; for each (frame, look, seed) saves the teacher's
  picture, the student's copy of the noise, and the noise level it started from. Batched; can stop and resume;
  `--shard i/n` for two pods. Smoke-tested: 16 lessons on 6 frames.
- [x] `train_distill.py`: builds arm A or B, widens the input, trains with the three grades, writes sheets and
  the G1 and G2 numbers on the held-out frames, saves the averaged student. Smoke-tested on both arms with
  UNTRAINED weights (`--init none`); the published weights are first loaded on the pod.
- [x] `student_server.py`: serves a trained student to `live.html` as `teacher_server.py` serves the teacher.
  Smoke-tested: frames in, pictures out, 86 ms a picture for arm B's shape with other work on the GPU.
- [ ] A clean M3 timing of arm A's exact shape (`bench_students.py` has the row; every run so far was disturbed
  by other sessions' GPU work).
- Not exercised locally: the `lpips` grade (the package is not installed here; the trainer says so and skips it),
  loading BK-SDM-Tiny's weights, and 16-bit training on a CUDA card. The pod's 200-pair trial (Task 6) is where
  those are first run.

### Task 4: licences, read before the pod

- [ ] BK-SDM-Tiny's licence text (the model page says CreativeML OpenRAIL-M) and SD 1.5's, for what a student
  derived from them may be used for. Only matters when something ships; record the answer.

### Task 5: the pod plan, for the owner's go-ahead

- [ ] Read live prices (`runpodctl gpu list`) and bring the owner one plan with a total. As of 2026-12-01:

| Part | Hours on one RTX 4090 | At $0.89 an hour (secure) |
| --- | --- | --- |
| Set-up, model downloads, a 200-pair trial | 1 | $0.90 |
| Teacher: 30,000 pairs at 512 x 384 (this teacher measured 1 s a frame on a 4090, one at a time); 23,000 if only the 6,134 frames on disk are used (6 to 7 hours, about $6) | 8 to 9 | $7 to $8 |
| Training: two arms, about 2 hours each | 4 | $3.60 |
| Slack for a re-run | 2 | $1.80 |
| **Total** | **15 to 16** | **about $14** |

  A community 4090 is $0.34 an hour (about $5 in all) but was not available last time. Two pods for the teacher
  halve the wait for the same money. Bigger cards do not pay here: a 5090 is 1.6 times the price for less than
  that in speed, and the job is too small for an A100. The balance was $13.26, so a top-up of $10 to $20 first.
- [ ] Downloads on the pod (not the Mac): SD 1.5 half precision (about 2 GB), the depth ControlNet (0.7 GB),
  Depth-Anything-V2-Small (0.1 GB), BK-SDM-Tiny's U-Net (647 MB), LPIPS's VGG (0.5 GB). A 40 GB disk.
- [ ] Home afterwards: both students (about 650 MB each), the sheets and logs, and 500 pairs to look at. The
  30,000 pairs (2 to 3 GB) stay on the pod and go with it unless the owner wants them kept.

### Task 6: the run

- [ ] Trial first: 200 pairs and 300 training steps on the pod, sheet looked at, before the long jobs start.
- [ ] Teacher pairs, then arm A, then arm B; sheets pulled and looked at while it trains.
- [ ] Results home; pod deleted; cost recorded.

### Task 7: judge it

- [ ] G1 to G3 as numbers; a held-out sheet for the owner (frame, teacher, arm A, arm B, two seeds).
- [ ] The better arm in the live preview for the owner to play (G4).
- [ ] Record the result and the decision (go on to the half-wide student, try a fallback, or stop) in
  `docs/tasks/rendering.md` and `TASKS.md`.

## Not in this run

The game's own depth as an input; the previous dream picture fed back in for steadiness; the half-wide second
student; the "moves with the world" re-projection pass in the game; running any of it outside the dev machine.

## After the first play: the steady clip (planned and run 2026-12-02; results at the end)

**What the owner saw (arm A, one step, 256 x 192, about 9 pictures a second in the live preview):** it feels
dreamlike and the invented flesh looks really good, but the picture shifts between every two frames, so detail
cannot be read, nothing stays put, and faces are wrecked. He does not want perfect steadiness: a little
instability is part of the dream.

**His idea:** paint a recorded run with something that holds together over time, then teach a small network to
paint that. **The other idea:** the student's noise is pinned to the screen (the same draw every frame), so its
detail swims as soon as the view moves; noise carried along with the picture ("stuck noise") may hold the same
student's detail in place with no retraining. The two combine: lessons whose detail stays put, and a student
whose noise stays put.

**The test, before any second training run:** one ten-second stretch of the E1M1 recording painted several ways,
for the owner to watch. It answers three things: is a steadier picture what he wants, which way of getting it is
worth teaching from, and how much drift to leave in.

- **Stretch:** frames 1300 to 1900 of `docs/dev-notes/demos/2026-11-30T19-50-28-942Z-room5.dem.json` (a brick
  room, several enemies near and far, a turn, the shotgun), every 4th frame: 150 frames, 15 a second. An exact
  replay: `VIEW_QUERY=vhs=off VIEW_PASSES=0 VIEW_FRAMES=4 VIEW_METRES=1e9 VIEW_DEGREES=1e9 VIEW_FROM=1300
  VIEW_TO=1900 node scripts/sdf-demo-views.mjs ...`.
- **Every arm is Stable Diffusion 1.5, the flesh look, the lessons' prompt and strength, 512 x 384:**
  1. the game;
  2. the teacher a frame at a time on the same noise every frame (the lessons played as a film: the flicker to
     beat);
  3. the teacher a frame at a time on noise carried along with the picture's motion, at two settings: locked
     (no new noise) and loose (about a quarter new noise a frame). No new model. The motion is optical flow
     between frames for this test (RAFT, torchvision's weights); live, the game's own depth and camera give it
     exactly;
  4. the teacher with AnimateDiff's motion module beside the same SD 1.5 weights, video-to-video under the depth
     ControlNet, in sliding windows of 16 frames (diffusers' `AnimateDiffVideoToVideoControlNetPipeline`; check
     on the pod that it takes `enable_free_noise`, else overlap the windows by hand);
  5. student arm A on the same noise every frame (what he played) and on the carried noise of arm 3, locked and
     loose. No retraining.
- **Left out:** the large video models (Wan 2.1 VACE and the like). They are not SD 1.5's look, they are 19 GB
  and up, they paint a few seconds at a time so a run is many clips strung together, and the owner does not need
  that much steadiness. A fallback if nothing above holds together.
- **What he gets:** two films at 15 frames a second, the arms side by side: the teachers (1 to 4) and the
  student (1 and 5).
- **What it decides:**
  - arm 5 already steady enough: no second run for steadiness; the work is the game supplying carried noise;
  - arm 3 steady enough but arm 5 not: the second run's lessons are arm 3's (no new teacher), in runs of
    consecutive frames, and the student is fed carried noise;
  - only arm 4: the second run's lessons come from AnimateDiff over recorded runs, window by window;
  - none: the large video models, or the watched dream.
- **Cost:** the pod stays up after arm B. About 600 teacher frames (three minutes), AnimateDiff over 150 frames
  (ten minutes or so), the student (seconds); the time is in getting the scripts right, so they are written and
  tried on a few frames on the dev machine first. Estimate one to one and a half hours of pod, $1 to $1.50.
  Downloads on the pod: AnimateDiff's motion adapter (about 1.8 GB), RAFT's weights (about 20 MB). Home: the
  films, a few MB.

## Results (2026-12-02)

### The two students

Both arms trained 30,000 steps at batch 32 on 21,233 lessons (1,717 held out), one after the other on one RTX
4090. Batch 64 does not fit a 24 GB card, and the two arms do not fit side by side.

| | Arm A (as published) | Arm B (no top-level attention) | Gate |
| --- | --- | --- | --- |
| Held-out latent difference | 0.292 | 0.299 | lower is better |
| G1: two seeds differ, share of the teacher's | 0.84 | 0.84 | at least 0.5 |
| G2: fine detail, share of the teacher's | 0.81 | 0.79 | at least 0.8 |
| Training time | 12,054 s | 11,314 s | |

- **G3 is not met yet as played:** arm A in the live preview, with the game on the same GPU, gave 9 pictures a
  second at 256 x 192 (106 ms a round trip, 77 ms of it in the student). A timing of both arms on a quiet GPU is
  still owed.
- **G4, the owner's eye on arm A live:** dreamlike, and the invented flesh looks really good; but the picture
  shifts every frame, nothing holds, and faces are wrecked. The teacher's small faces are good; the loss is the
  student's.
- Arm B's held-out sheet looks the same as arm A's to me (not yet played live).

### The steady clip

150 frames (1300 to 1900 of the room-5 recording, every fourth, 15 a second). The view moves 22.7 pixels a frame
on average and 279 at most, so this is a hard stretch. The number is the mean change between a picture and the
last picture moved by the estimated motion (0 to 1): what the motion does not explain. The game's own number is
the floor, and it is high here, so the number is blunt; the films are the evidence.

| Arm | Changed beyond the motion |
| --- | --- |
| The game | 0.0531 |
| Teacher, the same noise every frame | 0.0735 |
| Teacher, carried noise, locked | 0.0687 |
| Teacher, carried noise, loose (a quarter new a frame) | 0.0712 |
| Teacher with AnimateDiff's motion module | 0.0692 |
| Student A, the same noise every frame | 0.0690 |
| Student A, carried noise, locked | 0.0655 |
| Student A, carried noise, loose | 0.0685 |

- **Carried noise helps a little by the number, for both:** locked takes off about a quarter of the teacher's
  change above the floor and about a fifth of the student's. Loose gives most of that back.
- **In the frames I looked at (the view nearly still), carried noise is not steadier than fixed noise:** with a
  still view fixed noise already repeats itself, and the estimated motion is noisy in the dark, so the carried
  noise drifts where nothing moved. The exact motion the game can supply would not have that fault; this test
  cannot show how much that is worth.
- **AnimateDiff holds things together best in those frames:** the figure, the heap on the floor and the gun stay
  the same things from frame to frame, and the bricks stay bricks. It is also tamer: closer to the game, less
  invented.
- **Not judged yet by the owner.** Films (gitignored): `.lab-tmp/clip/home/teacher-film.mp4`,
  `.lab-tmp/clip/home/student-film.mp4`.
- **AnimateDiff on the pod, for next time:** diffusers 0.43's `enable_free_noise_split_inference()` fails on the
  mid block ("list index out of range"), and 150 frames at once do not fit 24 GB without splitting, so
  `steady_clip.py` applies the same splitting by hand to the down and up blocks only. 0.85 s a frame; the
  pipeline paints 512 x 512 unless given the size.

### Cost

The pod ran from about 01:11 to 10:31 UTC and is deleted: 9.3 hours at $0.89, about $8.30 plus storage, of the
$12 approved. The account showed $14.79 left afterwards, spending nothing.
