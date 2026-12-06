# Dream student, second run (the steady student): plan

> **For agentic workers:** implement task-by-task. Steps use checkbox (`- [ ]`) syntax. Nothing is rented until
> the owner approves the pod plan in Task 4.

**Goal:** a student the owner can PLAY that holds together better than the first run's and gives near enemies
faces, by reteaching the first run's arm B from a teacher that is itself steady: AnimateDiff, with each type of
enemy's head steered by its own portrait. One pod session, about $3.50 to $5.

**Background:** `docs/superpowers/plans/2026-12-01-dream-student-first-run.md`, "Results (2026-12-02)". The first
run's students invent and are in the look, but played live the picture shifts every frame, nothing holds, and
faces are wrecked. The steady clip test said AnimateDiff's motion module beside the same SD 1.5 weights holds
things together best. The reference tests below found what gives its enemies one face.

**Shape of the work:** Python research scripts under `docs/dev-notes/2026-11-30-dream-look-test/` (dev tools,
nothing ships, no model is tracked); frames from `scripts/sdf-demo-views.mjs`; one pod session; the live preview
(`live.html` with `student_server.py`) to play the result.

## Rules for every task

- Nothing here ships. Models, pictures and weights stay out of git (`.lab-tmp/`).
- **Pods cost money:** no pod without the owner's go-ahead on the exact plan and price (Task 4); never print or
  enter API keys; delete the pod when its results are home. The account held $23.43 on 2026-12-02.
- **Downloads need the owner's OK**, naming file, source and size. The Mac had about 20 GB free on 2026-12-02.
  Not approved on the Mac: the AnimateDiff motion adapter and torchvision (local checks use
  `--motion-adapter untrained --flow none`).
- Frames from `doom-e1m1` are allowed for THIS experiment (owner, 2026-12-01); the level file is never committed.
  A student that ships is retrained on the owner's own levels.
- Do not edit `src/` while a capture script runs. Do not run the full test suite locally.
- Report a first step before saying a long job is running.

## What the reference tests found (2026-12-02, two pod sessions, $1.45)

A reference picture is fed to SD 1.5 beside the prompt (IP-Adapter plus) and reaches only inside an outline: the
capture now writes each drawn enemy's outline, its head's outline and its type on every frame
(`__sdfGame.bodyDiscsById()`: `{id, kind, seen, headSeen, discs, head}`).

| Version | What the owner and the stills say |
| --- | --- |
| Frame-by-frame teacher | A different creature on every frame |
| Frame-by-frame teacher + pictures | The sharpest faces, but a different person each frame |
| AnimateDiff | The look the owner prefers; steady torsos; no readable face, a different head each time |
| AnimateDiff + a body picture (0.6) | The most consistent (owner); a red flayed figure; faces readable in about half the samples |
| The same at full strength, or over the whole frame | "Way overcooked": soft, the room tinted (owner). Dropped |
| **AnimateDiff + a head picture only (0.6)** | **AnimateDiff's own look, and every head the same gaunt face. Chosen (owner: "fine")** |

- **Close (a head over about 110 of 384 pixels tall):** a clear face with eyes and teeth. **Medium (55 to 90):** a
  face or skull mask in about half the samples, a pale blob in the rest. Far faces need not read (owner).
- Head strength 0.9 against 0.6 changes almost nothing.
- All enemies shared ONE head picture (a soldier's, so every head had his green cap and pale skin). The owner
  wants one a type: Task 1.
- The numbers do not measure this. Inside the enemies' outlines the steadiness number goes UP with a picture
  (more detail is more change). Identity is judged by eye. The tables are in `docs/tasks/rendering.md`.

## What changes from the first run

### The teacher: AnimateDiff, each head steered by its type's portrait

`steady_clip.py`'s `motion-head` arm with `--ref-heads <dir>` (`<dir>/<kind>.png`): SD 1.5 with the depth
ControlNet, AnimateDiff's motion module (`guoyww/animatediff-motion-adapter-v1-5-3`), video-to-video in sliding
windows of 16 frames on its own shared noise (FreeNoise), 25 steps at the look's strength, in pieces of 96
frames. Each portrait reaches only the heads of its own type; the bodies and the room have the prompt alone. On
a piece, only the portraits with a head on screen are handed over (each costs a pass of every attention layer:
0.64 s a frame with one picture and 0.87 with two, on an L40S).

- The recording has seven types: soldier (10 bodies on screen), flayer (5), zombie (3), butcher, deadeye and
  teratoma (2 each), imp (1). The teratoma is a blob with no head to speak of and gets no portrait.
- **Flesh only.** The owner's films have all been flesh. Arm B's filth and rot stay in the file as they were and
  will have drifted.

### The lessons: consecutive frames, and a noise that decides nothing

`scripts/sdf-demo-views.mjs` with the picker's thresholds off and one frame in four, all four passes (the
player's view and three turned cameramen on the same run): 957 consecutive frames a pass at 15 a second, 3,828
in all. `pack_lessons.py` lays each painted pass out as `train_distill.py` reads lessons.

- **The student's noise is no longer the teacher's.** AnimateDiff shares its noise across windows, so no one
  noise made a picture. Each lesson gets a noise of its own: the student is taught that the frame decides the
  picture. Live, the page's one seed is then one steady picture. The cost: two seeds will differ less (the first
  run's G1); recorded, not a gate.
- **Only enemies the camera can see.** The four passes are captured with the culls off (so every pass is the
  same run), and then every body in the level has an outline, walls or no walls: 8.3 a frame against 2.5 on the
  exact replay. A portrait would paint faces onto walls. The seam now says whether the camera has a clear line
  to each body and to its head (`seen`, `headSeen`: the march cull's own test, which errs toward seen), and
  `steady_clip.py` and `pack_lessons.py` drop the rest.
- **Held out:** frames 2000 to 2999 of pass 3 (250 lessons), a stretch and not every 20th frame, because a
  frame's neighbours are nearly the frame.

### The student: arm B, retaught

`train_distill.py --from <arm B>`: the same network, the same one step at 256 x 192 through TAESD, the same
three grades, learning rate 2e-5, batch 32, 10,000 steps.

- **Bodies count 4 times and heads 8 times** in the two picture grades (`--body 3 --head 4`, through the
  outlines `pack_lessons.py` writes, feathered). The critic is unchanged. Faces were the first run's worst fault
  and are a few hundred pixels of 49,152.
- **No memory of its last picture yet** (the earlier plan's arm D). If this student still swims, that is next.

## Decisions for the owner

| # | Decision | My recommendation |
| --- | --- | --- |
| 1 | The pod: one L40S for about 3.2 hours | Yes; $3.50 to $5 (the last session ran to double its estimate) |
| 2 | The portraits (Task 1's sheets) | My picks unless he prefers another seed |
| 3 | Flesh only | Yes for this run: a third of the teacher's time |

## What would count as working

- **The owner's eye, live:** it holds together better than arm B, and near enemies have faces.
- **A film** of the close clip: the game, arm B, the new student, the teacher, side by side.
- **Detail:** fine detail on the held-out stretch at 80% of the teacher's or more (the first run's G2).
- **Speed:** no slower than arm B (it is the same network).

## Tasks

### Task 1: a head portrait a type of enemy (free, local)

**Files:** `enemy_portrait.py` (`--kind`, `--strength`), `game-seams-body-discs.ts` (`kind`),
`scripts/sdf-demo-views.mjs`.

- [x] The capture writes each body's type. The whole recording captured once (`.lab-tmp/clip/all`, 957 frames).
- [x] For each type, the frame where its head is largest and faces the camera, chosen from a sheet
  (`.lab-tmp/clip/head-candidates.jpg`).
- [x] Four portraits a type at the look's strength and at 0.75; one picked a type into
  `.lab-tmp/clip/heads/pick/<kind>.png` (all six from the 0.75 set: further from the game's own pale heads and
  the soldier's green cap); the owner shown the sheet (`picks.jpg`, `all-candidates.jpg`). The butcher's is soft:
  its largest head facing the camera is 62 pixels tall.

### Task 2: the clip script takes a portrait a type (free, local)

**Files:** `steady_clip.py` (`--ref-heads`, `files.json`).

- [x] `--ref-heads <dir>`; only the portraits at work on a piece are handed to the pipeline.
- [x] Checked on the Mac with untrained motion weights (`--motion-adapter untrained --flow none`, 16 frames of
  the group clip, two portraits): it runs. The picture is meaningless there, so that each type's heads take
  their own portrait is first seen on the pod (Task 4's check).

### Task 3: lessons and the retaught student (free, local)

**Files:** create `pack_lessons.py`, `pod-run5.sh`; modify `train_distill.py` (`--from`, `--body`, `--head`).

- [x] `pack_lessons.py`, and the trainer's three switches. Checked on the Mac: 40 frames of the close clip packed,
  arm B retaught for three steps with both weights, a sheet and a report written. Not exercised locally, as
  before: the lpips grade (its per-pixel form is new here) and 16-bit CUDA.
- [x] Capture all four passes, one frame in four, with the script's default flags (culls off, god mode on); check
  its same-run check passed, and that the bodies left after the sight test are about as many as the exact replay's.
  Done: 3,828 frames, every pass ends in the same state; on pass 0, 2.71 bodies a frame seen of 8.28 listed
  (the exact replay: 2.47 of 2.52).
- [x] The pack: scripts, portraits, the two check clips, the four passes at 512 x 384, arm B
  (`.lab-tmp/clip/steady-pack.tar.gz`, 801 MB).

### Task 4: the run (one pod session; needs the owner's go-ahead)

Prices as of 2026-12-02: L40S, secure cloud, $1.09 an hour.

| Part | Time on one L40S |
| --- | --- |
| Set-up, about 1 GB up, installs | 15 min |
| The two check clips (230 frames, plain and with portraits), models fetched | 12 min |
| Lessons: 3,828 frames at about 0.75 s, with depth and saving | 65 min |
| Student: 10,000 steps at about 0.45 s | 75 min |
| Results home, slack for a fault | 25 min |
| **Total** | **about 3.2 hours, $3.50; allow $5** |

- [x] `pod-run5.sh setup`, then `cap 5`.
- [x] `check`: look at the heads on both clips before the long job. Each type's heads should be its own
  portrait's. If they are wrong or wrecked, stop and bring the owner the sheet; do not paint lessons on a bad
  teacher.
- [x] `lessons`: confirm the first pass's first piece is painted, and its speed, before leaving it.
- [x] `train`: confirm a first step; pull and look at the 2,000-step sheet.
- [x] Home: the student (about 600 MB), the check clips, sheets, report, logs (`.lab-tmp/pod5/home`). The
  lessons went with the pod; the teacher's painted frames came home (125 MB), so `pack_lessons.py` can rebuild them.
- [x] Pod deleted; cost recorded: 5.5 hours, about $6 (see Results).

### Task 5: playing it

- [x] `student_server.py .lab-tmp/dream <student-C>` behind `live.html?look=flesh`, for the owner to play.
- [ ] Arm B on the same port after it, to compare.
- [x] The film of the close clip (`steady_clip.py --arms student` for each student, `clip_film.py`):
  `.lab-tmp/clip/student-C/close-film.mp4`, and its largest heads cropped, `close-heads.jpg`.

### Task 6: judge it and write it down

- [ ] The owner's verdict, the film, the report's numbers.
- [ ] Record the result in `docs/tasks/rendering.md`, `TASKS.md`, this plan, dualmem and the Obsidian note
  (`Claude Notes/Blud/2026-11-30-dream-look-test.md`, a new `## Update`).

## Results (2026-12-02)

- **The session:** one L40S, 15:38 to 21:07, about $6 against a plan of $3.50 and an allowance of $5 (the owner
  agreed the overrun at 19:53). The lessons took 100 minutes against 65 planned (the first pass spent 23 minutes
  on outlines before the bounding-box fix; painting ran at 0.81 to 0.90 s a frame, not 0.75). Then the pod sat
  idle for two hours: the waiter listed two marker files, and `ls` fails while either is missing, so its test
  never passed. Waiters now end the remote command with `; true` and carry a deadline.
- **The teacher with a portrait a type** (the check clips): each type's heads take their own portrait; the pale
  skin and green cap on every head are gone. Medium range (60 to 75 pixels) stays hit and miss.
- **The student:** 10,000 steps at 0.42 s. Held-out fine detail 0.0116 against the teacher's 0.0147: 79%, a
  hair under the 80% bar. Two noises give nearly the same picture, as taught. Live on the M3: 64 ms a picture,
  about 10 a second, as arm B.
- **By eye, stills of the close clip:** the rooms are the teacher's. Heads are head-shaped flesh with a hint of
  sockets; they do not read as faces, and are little better than arm B's. On the same frames the teacher's own
  heads are mostly mangled meat, with one clear skull in five.
- **Not measured:** steadiness. The Mac has no torchvision, so the number is not corrected for the camera's
  motion and says nothing (arm B .0682, the new student .0678, the game .0669).
- **Owner's verdict (2026-12-02, played live):** not clearly better or worse than arm B. Faces are definitely not working; detail is still lacking; temporal stability is fairly decent. It does feel dreamlike, but a shader with a slowed frame rate and smeared render buffers could get something similar without a network. Paused while he thinks about where the experiment goes.
- `train_distill.py` now saves the student at every sheet, so a run cut short leaves one.
- **Owner's diagnosis (2026-12-03):** the teacher's own faces shift from frame to frame, so there is no one face for a frame to teach; a small network graded on likeness to shifting pictures learns their average, a blur of flesh. A face the student could keep would have to be in the game's frame (or be the same in every lesson).
- **Cleared 2026-12-03:** the working files are deleted (the models, captured frames, packs, lessons, and the older `.lab-tmp/neural`); every `.lab-tmp` path named here is gone. What was made is in five archive files in the owner's Google Drive, folder "Blud dream-look experiment archive 2026-12-03" (1.9 GB, with a README: both students, the teacher's painted frames, portraits, films, sheets, logs; sizes checked byte for byte), and nowhere on the Mac. Running anything again means fetching the models again (about 6 GB).

## What each outcome decides

- **It holds together and faces read:** the way is found; next is more footage (the owner's own levels), the
  other looks, and speed.
- **Faces read but the picture still swims:** the steady teacher was not enough alone; next is the student
  seeing its own last picture (the earlier plan's arm D: 5 more input channels, the last picture slid by the
  camera's turn, trained to survive its own mistakes).
- **It holds together but faces do not read:** the head weight, a larger size (320 x 240), or a crop round each
  near head painted apart.
- **Neither:** the playable dream is as steady as a one-step student gets; the choices are a second step, or the
  watched dream (painted ahead of time by the teacher itself).

## Not in this run

The student's memory (arm D) and its looseness dial; the teacher on our own carried noise; filth and rot; the
game writing depth, motion and body-id buffers; training at 320 x 240; a second step; a body portrait a type;
anything that ships.
