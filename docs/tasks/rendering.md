# Rendering and performance

The march, temporal work, the upscaler, post, perf sessions. Part of the task wiki: [TASKS.md](../../TASKS.md) is the front page. Sections are newest-first where dated; each keeps its own history.

**Renderer status** — Development targets the default WebGPU forward path
(`legacy` in switches). Deferred rendering was an experiment. Its notes and
open ideas below are historical, and the opt-in path remains available.

## Old camera: motion and light artefacts as a filter — 2027-01-01 (off by default, a menu option)

- [~] **`?camera=tube|ccd|field|mix|broken`**, or single artefacts (`?camera=comb,lag:0.3`). In play `.` steps through the looks and
  `,` switches the VHS tape on or off, so camera only, tape only and both can be compared. Esc → Debug → **Old camera** has a switch
  and slider for each: lag, comet tails, ghost, interlace comb, lean on quick turns, column smear, bloom, slow iris.
  [Notes, pictures, cost](../dev-notes/2027-01-01-old-camera/README.md)
- [x] Owner, 2027-01-02, after trying it: fine as a menu option for now. VHS stays as it is.

## Idle buffers are no longer re-uploaded — 2027-01-01

- [x] three uploads a buffer with the `DynamicDrawUsage` hint at every draw, changed or not. The hint is off all game buffers but the
  disco stars; writers use `markLive`. Upload CPU with 24 gibs 0.82 → 0.06 ms, idle 0.16 → 0.02. Frame time: no change above the
  noise. [Table](../dev-notes/2027-01-01-idle-uploads/NOTES.md)
- [ ] The outer shell hull uploads 512 KB a frame for a few live rows (`shell-hull-outer.ts`).

## Dead bodies are meshes — 2026-12-31 (on by default)

[#200](https://github.com/goblincore/blud/pull/200), on top of [#199](https://github.com/goblincore/blud/pull/199). Run `npm run context -- body-meshes`;
[how it works](../architecture/repository-map.md#trace-a-body-mesh).

- [x] **The dead.** A dead body that lies still becomes a mesh made on the GPU, with its wounds, SD skin and flesh shader: about
  0.2 to 1 ms instead of 1.2 to 3.5. Conversion is spread over frames and adds no hitch. Off with `?corpsemesh=0`; `?meshcorpse=1`
  shows the count and **M** compares. [Notes](../dev-notes/2026-12-31-gpu-corpse-mesh/NOTES.md)
- [~] **The living, on by default (`?livemesh=0` off).** The mesh bends with the enemy. One that is being sawn, or is wounded and near,
  keeps its true shape. A frozen mob of 26 saves 4.9 ms of 18.7, or 3.0 with its six badly wounded bodies marched up close. Owner:
  good enough for a PR. [Notes](../dev-notes/2026-12-31-bending-mesh/NOTES.md)
- [~] **Living meshes only in a crowd, and only switched while unwatched** ([#201](https://github.com/goblincore/blud/pull/201)), because the change was
  visible one on one. From 2 in view (`?livecrowd=N`). The frozen mob still saves 3.2 ms of 17.7. Owner: did not really notice the changes at 2.
- [x] **A real fight, timed.** With 7 or more living meshes in view a frame is about 3 ms cheaper; over a whole fight 0.3 to 0.9, since
  the wounded up close are still marched. On by default by the owner's choice after playing it. [Numbers](../dev-notes/2026-12-31-bending-mesh/NOTES.md#a-real-fight)
- [ ] Flesh shaders on living meshes. They are refused now: the stored flesh normals have to turn with the body.

## Freezes in a fight, and dead bodies that sleep — 2026-12-30

- [x] Weapon swaps and looking away from the last enemy no longer rebuild materials (70–93 ms down to 11–17), the dynamite
  blast is 87 → 52 ms and a 64-piece gib burst 179 → 100. Settled corpses sleep until hit, 5.2 → 2.6 ms a frame late in the
  fight. [Notes](../dev-notes/2026-12-30-fight-freezes/NOTES.md)
- [x] **The gib burst no longer freezes** (2026-12-31): a blast's bodies come apart over a few frames, nearest first. Eight bodies in a
  crowd: 99-116 ms down to 47-49. [Notes](../dev-notes/2026-12-30-fight-freezes/NOTES.md#the-gib-burst-2026-12-31)
- [x] The dynamite blast is cheaper (2027-01-01), same wounds: in a crowd 43 → 37 ms as it goes off and 45 → 33 the frame
  after; in the plain fight 32 → 24. [Notes](../dev-notes/2026-12-30-fight-freezes/NOTES.md#the-blast-itself-2027-01-01)
- [x] Dead soldiers in an SD skin are no longer baked to a plain mesh: it lost the skin and kept a CPU core busy for tens of
  seconds a body. Meshes for all the dead were tried and dropped; drawing them costs 2-3 ms of GPU in the busiest frames.

## A hidden mesh to start the march: tried and dropped — 2026-12-30

- [x] The shell hull told each pixel which body is in front, so the walk folded that one alone until the next body's hull. 1.4 ms of
  GPU time in a crowd of 22, nothing close up, outline pixels lost. Not worth it, code removed.
  [Notes](../dev-notes/2026-12-30-raster-seed-ceiling/NOTES.md)

## The bound across bodies: skip what cannot win — 2026-12-29 (on by default, accepted by the owner 2026-12-30)

- [x] In a crowd the march folded every body in a pixel's tile at every step. It now skips a body that is further than the
  nearest answer so far, plus how far that body's own wounds stand proud. 22 bodies, six badly wounded: about 3 ms a
  frame, same hits and depths to the bit. `?crossbound=0` turns it off. Detailed center is off by default too (it cost
  about 28 ms of frame in the same scene). [Notes, and seven ideas that did not pay](../dev-notes/2026-12-29-cross-body-bound/NOTES.md)
- [x] Owner played it and accepted the look (2026-12-30, [#189](https://github.com/goblincore/blud/pull/189)).
- [ ] The temporal start costs 0.3 ms in a crowd and gains nothing close up (`?tstart=0`). Try more scenes, then drop it.

## POM spike: parallax for body detail, crater-wall relief, crown wounds — 2026-12-03 (merged 2026-12-06, flagged)

Findings, scripts and stills: [`docs/dev-notes/2026-12-03-pom-spike/`](../dev-notes/2026-12-03-pom-spike/README.md).
Flag `?pom` (outline-aware carve) / `?pom=flat` (classic POM), off by default, shader byte-identical off.

- [x] **Can the body normal atlas be parallax-traced after the hit? Yes**, in its own cylinder coordinates, in rest
  space, with the TRUE detail height (`bake-height.ts`: the bake's plain and detailed skins along one ray, 4 s on the
  GPU) in the atlas's unused alpha. Zombie relief p99 5.5 mm, p99.9 9.6 mm.
- [x] **Does it give the outline detail? No.** Flat POM cannot touch the outline; it gives the interior real depth up
  close, and that only reads on bold relief (the painted rot skin, ±10 mm, at 0.7 m). The outline-aware carve can only
  REMOVE pixels: the body shrinks by the relief's height, a drop cannot show the flesh behind (it needs a 16-step field
  probe past the exit), and the drop is binary, so the outline goes ragged and speckled rather than detailed. At 4 m it
  is under one march texel.
  Cost: +1 to +3.5 ms of march for one close zombie (1.4 to 2.7 times the pass), +0.75 ms at 4 m.
- [x] **POM inside crater wounds (`?pom=wound&wpom=layered|fibre|pulp|shred`): yes, it pays.** The real crater keeps its
  shape and outline; a 16-step trace adds procedural torn-meat relief to its walls (no texture, no binding), only below
  the pre-wound skin. Four presets read as different wounds; organs stay clean. About +0.3 ms at 1.2 m, +2 to +4 ms
  with a crater filling a large part of the screen. Next if wanted: distance fade, a preset per wound kind, owner's eye.
- [x] **Crown wounds spike (`?crown`, `?crown=all`; owner idea 2026-12-03):** flesh thrown up and out round a crater,
  like a drop's crown. A revolved, flared wall with finger spikes, unioned into `applyWounds`, clipped to the entry
  side, in the wound's colour; the hit on it takes finite-difference normals (the analytic normal knows nothing of it).
  On a head shot it projects: red flaps past the skull, the head's outline changed. About +2 ms at 0.9 m, +7.5 ms with
  the head filling the screen. Spike README section 6.
- [x] **The splash round (owner: smaller than the slug, bigger than a pellet):** with `?crown` the slug (E) fires a 9 cm
  crowned crater (`game-weapon.ts` SPLASH, `Wound.crown`, flags bit 6). It reads as a splash on the chest, but it is
  too big for the face: its ring is wider than the face and leaves horn-like flaps. So on the head it now stamps
  pellet-sized (`SPLASH.headRadius`), and with `?crown` the head-shot rules (split, opening, pop) leave the slug alone:
  three head splashes distort the face past its outline.
- [x] **Crown refinement pass (owner: the pale square, wet look, animation, optimisation):** the pale square is the
  zombie's skull showing through the craters, now stained with the crown's blood. The cream flaps were back-facing
  normals on a thin sheet (the normal's taps straddle it), now lit two-sided, with every crown pixel recognised by a
  post-hit test on the walls themselves (`?crowndebug`, `?crowndebug=n` show it). Wet: crown hits are wound (wet boost,
  torn-lip glints), and `?fleshshader` makes them gorier for free. Animation: a damped spring, up in 0.07 s to 1.8x, a
  dip below rest at 0.23 s, a rebound, settled by about 1 s, petals folding out (`?crownage=<s>` pins it for stills). Cost census: the exact early-out did not change step
  counts; a 0.8 bound scale (from 0.6) cut the crown's extra walk steps by 35 to 40%. Spike README section 6.
- [x] **After the owner's playthrough:** E cycles pellet -> slug -> splash (the slug is the plain slug again); `?crownrule=
  always|chance|logic` (`?crownchance=`) decides per round whether a splash crowns (logic: square, near, into fresh
  flesh); the wall's height is floored above the crater's own tangent plane so another part (an arm, a jaw) cannot
  bend it (the likeliest cause of the overlap glitches; not confirmed, nothing was captured); and `?pom=wound` relief
  now runs on the flaps too (shred and pulp read best).
- [x] **Flaps over the arm, second pass:** reproduced (two splash rounds where the flank meets the upper arm); the
  entry-side clip sliced wrapping walls flat (now a soft height fade, `CROWN.entryFade`), the stain reached the arm
  (now gated to the wound's own part), the torn-lip glints glared gold (halved).
- [x] **Merged to main (2026-12-06, PR goblincore/blud#144), all behind flags.** Owner: "looks good enough", still
  wants polish. What was learned, traps included: spike README "Learned, for later".
- [x] **Crater-wall relief on by default (owner, 2026-12-06):** `?pom=wound` with the `layered` preset is the default,
  `?pom=off` drops it (the march golden re-recorded on the owner's call; the old text held by a `?pom=off` test). The
  crown rule defaults to `logic`; crowns still need `?crown`. Not done: a distance fade (the relief costs up to +2 to
  +4 ms with a crater filling the screen).
- [x] **Crowns on by default (owner, 2026-12-06):** the splash round crowns with no flag (`?crown=off` drops it; the
  march golden re-recorded on the owner's call, the old text held by a `crown=off` test). Two reach gaps that cut
  crowns off were fixed on the way: the crater grid listed wounds only within the lip's reach (flaps cut at cell faces:
  the likeliest arm glitch), and the per-ray wound list's preload used the lip's reach too.
- [ ] **Crown wounds polish, when picked up:** the flap-over-arm glitch that still shows in play (F9 capture first),
  gold highlights facing warm lights, size per weapon, a crowned-only age-aware reach, a tighter proven bound, a
  distance fade for the crater-wall relief. On by default is the owner's call (march golden re-record).
- [ ] **Owner's call, if outline detail is still wanted:** the atlas height inside the walk's silhouette-noise shell
  band (true displacement, distance-limited, region cached per ray), a march golden re-record when it ships. Or:
  use the baked height for a cavity/AO darkening term (no trace); untried.

## The dream look: a full-frame teacher, and the first small network — 2026-11-30

Scripts: [`docs/dev-notes/2026-11-30-dream-look-test/`](../dev-notes/2026-11-30-dream-look-test/). No game code yet.
After the per-pixel work the owner's conclusion was that a network on a SURFACE is a roundabout shader or texture, and
that the full-frame kind (what the upscaler is) is the one to think about. Owner's direction for it: flesh, rot,
horror, decadence, filth; flicker is fine ("it's a dream"); low resolution is fine.

- [x] **The look test: does an image model over the game's frames make what a shader or texture cannot? Yes.**
  22 presented frames (`capture-frames.mjs`: Night Train, the ring, a mob, a wounded zombie, the arena) through
  Stable Diffusion 1.5 image-to-image under a depth ControlNet (`look_test.py`; depth estimated from the frame),
  looks `flesh`, `eyes`, `rot`, `fever` (`look_tables.py`). It invents: a second room with a bed behind a doorway,
  flayed anatomical figures, sinew on floors, a face pushing out of a wall. Owner: "the hallucinated ones look
  awesome". It pulls everything toward a photographed derelict building, and it will not tile a wall with eyes while
  held to the room's depth (loosened to 0.45, it invents faces and heads instead).
  50 s a picture on the dev M3 at 640 x 480 (half precision; full precision ran out of memory).
- [x] **Faster teachers, same model** (`teach.py`, `try_hyper.py`; 512 x 384, seconds a frame on the M3):
  16 steps 20 s (the look); LCM-LoRA at 4 steps 5 s but bland (a zombie comes out a smooth pink mannequin), at 8 steps
  with guidance 2.5 12 s and lurid; **Hyper-SD 1 step 1.4 s and most of the look kept**, 4 steps 3.2 s (crisper, like
  an anatomical drawing), 8 steps with guidance 10.5 s (closest to the slow teacher). On a rented RTX 4090 the
  16-step teacher is 1 s a frame. Hyper-SD's page states no licence for its SD 1.5 files; owner's reading is that
  they inherit SD 1.5's. Get that in writing before it teaches anything that ships.
- [x] **Could a fast model run live? No** (research pass, late 2026; figures from sources unless marked): the
  fastest suitable one (SDXS, one step) is 44 ms a frame on an M3 Ultra using its whole GPU; a base M3 beside the
  march is an ESTIMATE of 2 to 4 pictures a second. About one a second in a browser is plausible and unproven.
  Several newer fast models are non-commercial.
- [x] **The first small network does NOT keep the look** (`train_student.py`; 334 pairs from `capture-train.mjs`,
  33 held out; a 3.2 M-weight U-Net at 320 x 240; 6,000 steps; RunPod RTX 4090, 26 minutes, about $0.36,
  `pod-run.sh`). On frames it never saw it gives the game's frame smeared and streaked: no flayed muscle, nothing
  invented. Trained plain (difference from the teacher only) it is a blur with 53 % of the teacher's fine detail;
  with a critic 80 %, but as streaks. Its difference from the teacher (0.034) is barely under leaving the frame
  untouched (0.038). And it costs 20.4 thousand million multiply-adds a frame at 400 x 300, eleven times the
  shipped upscaler.
- [ ] **Why, and what would have to change:** 301 pairs is far too few to learn invention; the teacher's answer is a
  different invention for every frame. Next try if the owner wants it: thousands of frames (the teacher is now 1 s a
  frame or less), a longer run, a stronger critic or a perceptual loss, and a narrower target (surface flesh, rot
  and filth, which is texture-sized, not "a bed behind a door"). A much smaller network is needed for the game
  whatever the look.
- [x] **The second small network DOES carry the look** (2026-11-30; `pod-run2.sh`, RunPod RTX 4090, one hour,
  $0.89). 4,913 frames of the Doom E1M1 experiment: 3,000 seeded standing places (`capture-level.mjs`) and every
  second frame of the owner's recorded 3,826-frame run (`capture-demo.mjs`, which steps the replay of
  [engineering](engineering.md) "Recording and replaying a run"; all 3,826 frames stayed on the recording). Teacher:
  Hyper-SD 1 step, look `filth` (about 5 frames a second on the 4090). 30,000 steps, 491 frames held out (every
  tenth place, the run's last tenth).
  - **Width 16** (0.80 M weights, 5.1 thousand million multiply-adds at 400 x 300, 3.3 at 320 x 240): on held-out
    frames its difference from the teacher is 0.033 against 0.039 for the untouched frame, with 86 % of the
    teacher's fine detail. By eye it has learnt what the teacher does EVERY time: the shotgun becomes a grey hand
    with fingers, enemies go flayed and yellowed, walls darken with grime and stains. It still invents no rooms.
  - **Width 32 collapsed** between steps 15,000 and 19,000 (output went flat; detail 0). Its sheet at step 12,000 is
    the sharper of the two, but only final weights were saved. Next run: save a checkpoint with every sheet, and
    lower the critic's learning rate.
- [x] **The third run is sharp: graded on what the picture looks like, answering at 512 x 384** (2026-11-30;
  `pod-run3.sh`, RunPod RTX 4090, 68 minutes, $1.02; same 4,913 frames and teacher answers). The owner called the
  second network "a Monet". Three changes to `train_student.py`: `--percep` (LPIPS, a pretrained VGG's view of edges
  and texture, weight 10, with the plain difference down from 40 to 10); `--shuffle --size 512x384` (the frame folded
  2 x 2, the U-Net at 256 x 192, the answer unfolded to 512 x 384); `--steady` (clipped gradients, a spectrally
  normalised critic, a falling learning rate, rollback to the last checkpoint; neither run fell over). 15,000 steps,
  two networks side by side (5.6 steps a second each; the perceptual loss halves the speed).
  - **Width 32** (3.2 M weights, 8.7 thousand million multiply-adds at 512 x 384): held-out difference from the
    teacher 0.032 (untouched frame 0.040), LPIPS 0.355 (untouched 0.419), 92 % of the teacher's fine detail. Crisp
    bricks, the hand with knuckles and nails, the soldier flayed yellow. 9.9 ms a frame on the dev M3 (PyTorch, half
    precision, game throttled).
  - **Width 16** (0.80 M weights, 2.3 thousand million multiply-adds, LESS than the second run's network at
    320 x 240): 0.035, LPIPS 0.376, 92 % detail, a little grainier and a little less changed. 6.0 ms a frame.
  - Not run: the two 320 x 240 variants (so the gain is not split between the loss and the resolution), and the
    30,000 steps planned. Still no invented rooms. Frame-to-frame behaviour not looked at.
- [x] **Owner on the third network: sharper and steadier, but "still reads as a smeary paint filter rather than
  hallucinations".** Agreed, and not a tuning problem: a 1 to 3 M-weight network learns what the teacher does EVERY
  time (gun to hand, flayed soldier, grime); an invention that differs on every frame is averaged away, and the
  network has no notion of what things are. Hallucination has to come from the large model itself: run it live at a
  low rate and cross-fade, bake its pictures into content offline, or train a game-specific generative model.
- [x] **The 1-step teacher made 2 to 7 times faster on the dev M3** (`profile_teacher.py`; milliseconds a picture,
  PyTorch half precision, game throttled). At 512 x 384 held to depth it was 1,596: VAE out 547, U-Net 453, VAE in
  299, ControlNet 185, depth estimate 69, text encoder 13. **Over half was the VAE.** With the tiny autoencoder
  (`--tiny`, `madebyollin/taesd`, 10 MB) the VAE is 73 and the whole picture:

  | | held to depth | free (no ControlNet, no depth estimate) |
  | --- | --- | --- |
  | 512 x 384 | 769 | 534 |
  | 384 x 288 | 432 | 287 |
  | 320 x 240 | not run | 209 |

  (SD's own VAE: 1,596 / 1,241, 800 / 673, - / 472.) Pictures with the tiny one are not visibly softer, a little
  greener. **Free of the depth hold it invents far more** (a carved door, a chair with antlers, a skeletal green
  figure, a screaming pale head where the gun was) and loses the room's layout; at 320 x 240 nothing of the room is
  left. Not tried: Core ML or MLX in place of PyTorch, a smaller distilled U-Net, the game's own depth in place of
  the estimate. All slower beside the running game.
- [x] **The large model live over the game, with one dial** (2026-11-30; `teacher_server.py` + `live.html`, a dev
  toy). The page cross-fades from one of the teacher's pictures to the next. Dial `j`/`l`, 9 levels: held to depth
  0.9 at noise 300, 450, 550 (the teacher of the small networks), held 0.5 at 600, then free at 500, 600, 700, 850,
  950. "Noise" is the timestep the single step starts from, set outright on the scheduler (image-to-image's
  `strength` leaves a 1-step model only 1/2, 1/3, 1/4 ...). Size is its own key (`y`: 384 x 288, 320 x 240,
  256 x 192, 512 x 384), look `v`, amount `z`/`x`. Server alone, 384 x 288: 0.39 s held, 0.26 s free; 320 x 240 free
  0.18 s; 256 x 192 free 0.12 s. **Beside the running game (headless Chrome, `check-live.mjs`): 0.4 to 1.6 s a
  picture, 1 to 2 pictures a second, the game at about 50 display frames a second.** By eye: level 3 keeps the room
  and makes the gun a ragged hand; 5 puts a draped table in it; 7 is another green room. Below 384 x 288 the top of
  the dial turns into tiled glyphs. A grey input is no faster (the model works on 4-channel latents either way).
  Not done: Core ML or a smaller U-Net.
  - **Owner: "still too slow"; his idea, not rendering the game fully before it goes in, measured: no gain.** At the
    E1M1 start, free at 384 x 288, the model beside the game is 275 ms a picture (3.3 a second) against 265 alone;
    with the march at quarter resolution it was 285, and with a third of the march steps and no FXAA as well, 300.
    The game is not what the model waits for at a quiet spot (not measured in a fight). The earlier "1 to 2 a
    second" was read while the game was still warming up.
  - **The camera carry** (`;`, on by default): each picture remembers the camera's facing (`__sdfGame.pose()`) and is
    slid on every display frame by how far the camera has turned since: 1.167 screen heights a radian at screen
    centre, left for a right turn, down for a look up (measured by matching the game's own frames). Looking round is
    then immediate and the model only repaints. Walking is not carried, and the weapon slides with the picture
    until the next repaint. Checked in headless Chrome (a 0.15 rad turn slid the picture 132 px of 750); the owner
    has not played it.
- [x] **A smaller one-step model, SDXS-512-DreamShaper: 2.3 times faster, but it does not follow the frame**
  (2026-11-30; `IDKiro/sdxs-512-dreamshaper`, OpenRAIL++, 1.77 GB; U-Net 316 M weights, three levels,
  no middle block, no attention at the largest size). On the dev M3: its one step 62 ms at 384 x 288 (SD 1.5's is
  200), a whole picture with its tiny autoencoder **117 ms** (265), 88 ms at 320 x 240, 178 ms at 512 x 384. Its
  pictures from text alone are good (a filthy corridor, things hanging, viscera on the floor). It was only trained
  to start from pure noise at timestep 999, and making it follow the game's frame failed three ways: the frame
  noised to a lower timestep and the step run there gives brown fog; the frame's latent mixed raw into its noise
  goes black from 0.3; mixed in WHITENED (each channel zero mean, unit spread) it stays a picture, but the same
  corridor every time with only the frame's light and dark and a tint showing through from about 0.45.
  **Its sketch ControlNet does hold it to the frame** (`IDKiro/sdxs-512-dreamshaper-sketch`,
  746 MB, 187 M weights; black lines on white): fed the frame's edges (Sobel, thresholded, thickened) the two
  soldiers become two hanging shapes where they stood and the gun a knot of flesh at the bottom, 126 ms a picture at
  384 x 288. It follows only the edges it is given, and a dark frame gives few: walls and floor are still its own.
  The game's own depth and normals would give exact, steady edges (not done). A depth ControlNet for it does not
  exist and would have to be trained.
  **Owner on the look (2026-11-30): not sure he likes anything SDXS makes; "original SD 1.5 still looked best" for
  the kind of pictures.** So SDXS is a speed reference, not the model, and **the owner had it deleted** (2026-11-30:
  both models, 2.5 GB, the two `try_sdxs*.py` scripts and their sheets; this entry is the record). Other small
  models looked at: BK-SDM-tiny (1.65 times less work a step, not one-step); NanoSD (January 2026 paper, no weights
  found); SD-Turbo is full size.
- [x] **Token merging on SD 1.5's own step: 11 to 15% quicker, no more** (2026-11-30; `try_tome.py`; the `tomesd`
  package 0.1.3 in the dream venv, no new weights). It folds similar patches together before the U-Net's attention
  and unfolds them after. On the dev M3 at 384 x 288, ms a picture (the U-Net's part): off 237 (190) free, 363
  (185) held; half the patches merged at the top level **202 (156) free, 322 (156) held**; three quarters merged
  two levels deep 198 / 317; merging for the cross-attention and the MLP as well gives the gain back (232 / 366:
  the folding and unfolding cost what they save on this GPU). The gain is small because at this size the top level
  has only 1,728 patches and the step's time is mostly convolutions. The look: held to depth, half merging is
  hard to tell from off; free, the inventions change (a face where there was a man, a door where there was a
  figure) but are of the same kind; three quarters at every level washes out to fog. In the live preview as
  `teacher_server.py`'s `merge` and `live.html`'s `'` key, off to begin with (the server's switch checked: 234 ->
  204 ms free, 364 -> 324 held, and off again returns the same picture; the key itself not pressed in a browser).
  **What is left for SD 1.5's speed is a different runtime (Apple's) or distilling its look into a smaller U-Net.**
- [x] **The split: the dream on the bodies only, or on the room only** (2026-11-30, the owner's idea; `live.html`'s
  `/` key, to begin with on everything). The half that is not dreamed is the game's own frame, live at the game's
  rate, drawn back over the dream through a mask of the bodies. The mask needs no readback and no renderer change:
  a new seam, `__sdfGame.bodyDiscs()` (`webgpu/body-discs.ts`, pure, tested; `game-seams-body-discs.ts`), projects
  each drawn body's outer hull spheres to the screen through the fisheye lens as discs, and the page fills and
  feathers them on every game frame (0.05 ms a call for one zombie's 92 spheres). Nothing in the game calls the
  seam. Checked in headless Chrome on the test arena (`check-split.mjs`): the mask sits on the enemy, the cut-out
  never blanks between the game's frames (0 of 120), and both directions read at a held and a free dial level.
  Seen in the stills, not fixed: (1) **room only shows a ghost of the body**: the model still paints the whole
  frame, so its picture of the room has its own picture of the enemy in it, where the enemy was a third of a
  second ago, and that peeks out round the real one (an arm, a club); (2) a halo of real room round the real body,
  since the discs are fatter than the flesh; (3) the mask knows only bodies, so the weapon in the hand is dreamed
  with whatever body is behind it, and gibs and blood go with the room; (4) no hole where a wall hides part of a
  body. The model is not faster for it (it paints everything). **The owner has not played it.** Next if he likes
  it: for bodies only, send the model just the box round each body (a smaller picture, so quicker); for room only,
  keep the body out of what the model is sent.
- [x] **A face painted by the model ONCE and worn as an ordinary face** (2026-11-30, the owner's idea: generate a
  texture fitted to the body at the start of a dream, so the enemy is a normal, consistent enemy; "would work good
  for face in particular"). The slot already exists: a character's face is a picture projected on the front of its
  head (the `.blob`'s `sheet` block; the soldier's is `faces/soldier-face.png`, 512 x 512, colours as the skin in
  `decal` mode, the same values as relief). `dream_face.py` has plain Stable Diffusion 1.5 (24 steps, about 38 s a
  face on the dev M3; nobody waits for a frame) repaint that sheet from 80% noise, held to the old face's
  estimated depth and kept inside the old head's outline, so eyes, mouth and outline stay where the projection
  expects them. Twelve faces from six prompts (flayed, rot, filth, eyes, wax, maw). A new seam,
  `__sdfGame.setFaceImage(character, url | null)` (`game-seams-face.ts`; nothing calls it), puts a picture into
  the ONE texture every body of a character shares, so it changes them all with no uniform touched.
  **Seen on the soldier in the arena** (`check-face.mjs`, headless Chrome, close and from 2.6 m): all seven tried
  sit on the head with eyes and mouth in place, and each is a different creature at no cost a frame. Also seen:
  (1) the soldier's sheet makes bright RED texels glow (for his eyes), so a flayed face's red muscle lights up
  like neon; (2) his own green hair tints most results green (the repaint starts from his sheet); (3) the head's
  own nose prim and the helmet's visor stay his; (4) "maw" and "eyes" mostly came out as ordinary men (the depth
  hold keeps a normal face's layout; a lower hold or a prompt per region is the lever); (5) only the face: the
  rest of the head and body are unchanged. Not done: a body skin (the body normal map atlas takes relief with no
  engine change, colour needs a new march block), generating at level start in the game, the zombie's 64 x 64
  mask sheet. **The owner has seen the stills, not played it.**
- [x] **Generated faces, second round: wilder, and only the eyes glow** (2026-12-01; owner: "its supposed to be
  just the eyes like red eyes glow"). All in `dream_face.py`, no engine change. (1) **Glow:** a sheet with
  `eyeGlowRedOnly` lights every texel whose red dominates (`march/body/face.wgsl.ts`:
  `smoothstep(cut, 1, (r - max(g, b)) / r) * smoothstep(0.35, 0.7, r)`, the sheet read as raw sRGB, nearest
  filtered), so the painter raises green and blue just far enough that no texel passes (`--glowcut`, default the
  soldier's 0.55; dark reds never glow and are left), then pastes the sheet's OWN strongly red texels back (417 of
  them, the two irises; `--eyes`). (2) **Tint:** the repaint starts from a grey copy of the sheet (`--grey`).
  (3) **Wilder:** depth hold 0.45 (was 1.0), 95% noise (was 80%), harder prompts, two new looks (tumour,
  stitched). An outline-only hold (`--shape dome`: a smooth mound the shape of the sheet's alpha) frees the
  features entirely: it gave the one real "maw" (a head that is a mouth), but also once the BACK of a head, and
  the pasted eyes no longer sit in sockets, so it is run with `--eyes 0`. (4) **A fault of the first round found
  and fixed:** the stock sheet has an alpha cut-out and the first faces were saved without it (opaque everywhere,
  so the white ground was part of the face and shielded the gore); the new ones keep the sheet's alpha.
  **Seen on the soldier in the arena** (ten faces, close and from 2.6 m; `.lab-tmp/dream2/face2-game/`): skulls,
  rot, a half-purple wax face, a stitched half-mask, the maw; in every one the red eyes glow and nothing else
  does. Still his: the nose prim, the visor, and the SIDES of the head, which stay his own beige skin round a
  green or grey face (the sheet covers the front of the head only). "Many eyes" still fails (plain SD 1.5 paints a
  scarred man). About 40 to 60 s a face beside the live teacher server. **The owner has seen stills only.**
- [x] **The head's skin goes with a swapped face** (2026-12-01, owner: "Match head to face"). The face sheet
  covers the front of the head and fades out toward the sides, where the character's flesh `baseColor` takes
  over. `setFaceImage(name, url, { matchSkin: true })` (off unless asked) measures the colour at the RIM of the
  face window on the character's own sheet and on the new one (`face-skin.ts`, pure, tested: the window is the
  sheet's projection, centre +/- scale, its inner 55% left out so eyes and mouth do not count) and moves
  `baseColor` and `mottleColor` by that ratio, a channel at a time. The shift is kept by character name
  (`ctx.vfx.skinShift`, empty by default) and applied in `game-spawn.ts`'s one flesh path (`fleshNow`), so live
  bodies (`reapplyFlesh`, the loop `setFleshLook` already had) and later spawns both get it; uniforms only, no
  shader edit. **Seen on the soldier in the arena from 55 degrees to the side** (six faces, with and without;
  `.lab-tmp/dream2/face3-game/side-pairs.jpg`): the head, neck and nose go grey-green, yellow, lilac or pink
  with the face instead of beige. Limits: the match is to the rim's MEAN, so it is paler than a strongly
  coloured face and a two-colour face (the half-purple wax) gets one in-between colour; the edge where the
  painted detail stops is still visible from the side; painted parts (his green hair cap) keep their paint; his
  bare arms change too (wanted: they are the same skin). **The owner has seen stills only.**
- [~] **Generated skins are an AUTHORING tool; the game ships predefined skins** (owner, 2026-12-01: "run it on my
  machine for dev purposes and have a predefined skins for now", "more interested in this a part of the character
  authoring flow"). The model runs on the dev machine only: nothing is generated at level start, no model ships.
  Each stage ends in an asset the character declares where the hand-made ones live (a face sheet under
  `public/assets/lab/faces/` named in the `.blob`'s `sheet` and the registry's `face`, with `mean: 0.5`; a body
  normal atlas beside the baked one, named in the registry's `bodyNormal`), copied there and printed as
  declaration lines by `install_skin.py` (it edits neither file). The console seams are the preview. Stages against
  the skill's default pipeline, and what it would need to gain: in the
  [README](../dev-notes/2026-12-01-generated-skins/README.md). Only SD 1.5 and its depth ControlNet paint anything
  committed (Hyper-SD has no stated licence). **No generated skin is declared yet: the owner picks which.**
- [x] **Generated skins, step 1: faces for the rest of the cast** (2026-12-01; scripts in
  [`docs/dev-notes/2026-12-01-generated-skins/`](../dev-notes/2026-12-01-generated-skins/)). The soldier's sheet is a
  whole picture of a face pasted on (`decal 1`); the butcher, deadeye and flayer wear a soft stain MULTIPLIER
  (`decal 0`: rgb times the flesh where the alpha is set, its luminance the relief), the tallow the same by
  luminance only (`blendLuma` on by default), and the zombie a shared 64 x 64 luminance mask whose bright texels
  glow. None has a picture of the face to repaint, so the model paints over a RENDER of the head:
  `skin-views.ts` marches the rest body through the body-normal bake's own GPU field (`scripts/lib/dawn-field.ts`,
  a lockstep sphere trace, about 1 s) straight into the sheet's own coordinates (each texel the head point the face
  layer samples it at: `headShape()`, the sheet's projection), with its depth and a plain lit render.
  `skin_face.py` paints over that (SD 1.5, depth ControlNet held at 0.8 to the head's own depth, so the SDF's
  sockets, nose and mouth stay the character's; about 50 s a face with nothing else on the GPU) and turns the
  painting into a multiplier: painting / (flesh colour x shading), stored at HALF so it can lighten as well as
  darken. The game side: `setFaceImage(name, url, { mean: 0.5 })` (`mean`, new, the level the sheet is divided by:
  `ctx.vfx.faceMean`, default empty, read by the spawn), and `matchSkin` for a multiply sheet moves the skin by the
  rim's MULTIPLIER and wears the sheet divided by the same ratio, so the face stays as painted (`face-skin.ts`
  `rimMultiplier`, `dividedSheet`, pure, tested). The zombie: the multiplier's luminance x 0.406 (its mean), kept
  under the 0.88 glow cut, shrunk to 64 x 64, its own bright eye texels pasted back, so only the eyes glow, where
  the per-eye glow switch expects them. **Seen in the arena** (four looks: rot, flayed, filth, burnt; near, 55
  degrees round, 2.6 m; `.lab-tmp/skins/stills/step1-faces-*.jpg`): every one sits on its own head. Limits: the
  butcher's respirator and the flayer's helmet hide most of their faces; the skin match makes rot faces' bodies
  pale grey-green to near white in the arena's bright key (the match is to the rim, which the painting keeps
  light); a luminance sheet (tallow, zombie) carries no colour, so its skin never moves; nothing glows that the
  stock did not. **The owner saw stills: "those look quite good".**
- [x] **Generated skins, step 2: body relief** (2026-12-01). The baked body normal atlas (rest-space cylinder regions,
  `body-normal-bake/regions.ts`) takes a new picture of the same size and header with no engine change:
  `__sdfGame.setBodyNormalImage(name, url | null)` (`game-seams-face.ts`, off unless called) puts it into the ONE
  texture every body of the character shares. **How the model is held to the body:** NOT in atlas space (an unrolled
  cylinder is a strip the model has never seen, and wallpaper is what it paints there): `skin-views.ts` renders four
  orthographic views of the rest body (front, right, back, left, one scale) and `skin_body.py` paints each held to
  its own depth, from a plain lit render in the character's flesh colour. It sees a body: on the butcher's rot
  skin it painted a ribcage and sternum on the chest, a spine and ribs on the back, a sunken belly. The relief is
  each painting's luminance band-passed (about 3 to 30 mm; the painted lighting goes, folds and creases stay),
  dark sinks. **Seams:** `skin-views.ts` also marches every atlas texel's own ray (the bake's `frame.ts`, its
  region's limb only), so each texel knows its rest skin point; it reads each view that SEES that point (within 12
  mm, the painting's own white ground left out) weighted by cos^2 of its facing. Two regions that meet on the body
  read the same paint there, so region seams are continuous by construction; what remains is where two views'
  paintings disagree (softened by the weights) and the 24% of skin no view sees (armpits, inner arms, filled from
  atlas neighbours). Normals from the height's metric gradient in the bake's tangent frame; `--keep` folds the
  baked `.detail` muscles back in (whiteout blend). **Seen on the butcher** (`.lab-tmp/skins/stills/step2-*.jpg`):
  at 6 mm a unit of luminance nothing showed; at 30 mm the ribcage stands in ridges across the chest and the back
  is ribbed; 60 mm is crinkly. With the rot face and matched skin together it is one pale ribbed ghoul (owner had
  asked to see a fully skinned character). Limits: about 1.5 min a view with the GPU free (7 min while the other
  session's teacher server was resident and the machine swapped), so 6 min a body; the butcher's kit covers his
  legs, back plate and mouth; the relief is fine-grained, a little noisy at 60 mm; the matched skin does not carry
  the painting's colour (green, dark), which is step 3. **Owner look pending.** Next: step 3, the body colour (the
  same projection already writes a colour atlas, `-body-c.png`; it needs a march block), and step 4, shape.
- [x] **Generated skins, step 3: body colour, behind `?bodycolour`** (2026-12-01). Step 2 read as more than a
  texture (a ribcage where the chest is), so the painting's colour goes on the body too. **No new binding, uniform
  or block:** the colour rides in the SAME texture as the body normals, a second band of the same layout below
  them (twice the height), the header's version byte 3 saying it is there; each texel the painting as a multiplier
  of the plain flesh (painting / (flesh x shading), per view, carried onto the atlas like the relief), stored at
  half, alpha its weight. The body-normal block reads it with its own four taps' coordinates, under its own mask
  (off the face sheet, gloss, metal, painted prims, wounds, cut faces): `albedo *= rgb x 2`. **Behind a compile-time
  flag, off by default** (`march/body-colour-flag.ts`, `?bodycolour`, the `shade-bound-flag.ts` contract): off, the
  shader text is byte-identical (the march golden passes unchanged, no recompile); on, four more texture loads per
  lit body pixel on an atlas with a band and one compare on any other, and a cold compile of the changed shader
  (the usual 80 to 100 s). Tests: `body-colour.wgsl.test.ts` (the switch, the band's rows, the mask). One fault on
  the way: three keeps a GPU texture at its first size, so the taller picture was cut to the old height and the
  shader read the middle of the normals (magenta bodies); `setBodyNormalImage` now disposes the texture when the
  height changes. **Seen in the arena with `?bodycolour`** (`.lab-tmp/skins/stills/step3-*.jpg`): the zombie's rot
  body a dark open ribcage over greenish rot front and back, flayed red muscle all over, filth a raw belly; the
  butcher fully skinned (rot face, matched skin, green ribbed body, relief). Limits: the arena's key light washes
  pale flesh out, so colour shows mostly in the dark parts; 24 to 40% of the skin no view sees takes its
  neighbours' colour; shipping a colour skin needs the flag made a default (a march golden re-record, the owner's
  call). **Owner look pending.**
- [x] **Generated skins, step 4: shape, as `.blob` suggestions** (2026-12-01). `skin-shape.ts` takes the relief a
  body skin painted (`skin_body.py`'s `-height.npy`) and turns its strongest SWELLINGS (positive peaks of the height
  band-passed at about 1 to 5 cm, at least 6 cm apart, up to 14 on the torso and 3 a limb region, none where another
  part covers the region's skin) into ordinary `.blob` lines: `blob <limb> on <bone> at= offset= r= blend= [side=]`,
  a sphere sunk so 4 mm (weakest) to `--proud` (strongest) stands out, on the nearest bone of its own limb, the
  offset in rest metres as the `.detail` generators write it. It folds them into the body block, BUILDS the variant
  and measures each lump against the stock skin along the same normal (all within 2 mm of what was asked) and the
  cluster budget (64), and writes the lines (to keep, edit or drop) and a whole variant `.blob`. Preview:
  `__sdfGame.setCharacterSource(name, text)` (new, off unless called: puts a source in place of the registry's
  for bodies spawned after; the body cache keys on the whole source) and `__sdfGame.arena(0)`. **Seen on the zombie
  and the butcher with their rot skins** (`.lab-tmp/skins/stills/step4-*.jpg`): at 14 mm the outline is only a
  little lumpier; at 30 mm (`--proud 0.03`) the shoulders, arms and torso outline swell into knobs, a lumpy,
  diseased body, and with the rot skin a swollen corpse. The lumps follow the painting's bright peaks, not anatomy:
  a suggestion, not a fit. **Cost:** the zombie goes from 29 prims to 68 (torso cluster 6 to 20), the butcher 43
  to 69: no shader change and no compile, ordinary march rules (no march-safety change), but a close-up body folds
  that many more prims (not measured). **Displacement in the march instead, not built:** reading the atlas height in
  the FIELD means the region lookup (five taps a region) and four taps at every walk step of every body near the
  ray, a Lipschitz bound raised by the displacement's slope (shorter steps, more of them), a change to the field
  text that recompiles every march variant (80 to 100 s) and re-records the march golden; a post-hit refine
  against the displaced field would only move the outline within its band. Prims are the feasible route.
  **For the authoring flow:** yes, the lines are `.blob` text in the skill's own conventions, so the author keeps
  what reads. Next on the same route (owner, 2026-12-01): the base zombie's face scarier, the nose gone and the
  mouth and nasal cavity open, as `carve` lines (the painting's deep places are the carve suggestions). **Owner look
  pending.** **Owner (2026-12-01): "the added bumps aren't worth it", fine as a toggle, off by default:** they stay a
  preview-only suggestion (nothing loads one unless `setCharacterSource` is called), not part of a declared skin.
- [x] **The base zombie's face, scarier, painted** (2026-12-01; owner: "missing nose and exposed mouth/nasal area",
  "the generated zombie face textures ... rather than the base sdf"). No shape change: the zombie's sheet is worn by
  luminance, so a dark hole in it is both paint and relief (it sinks). Three new looks (`noseless`, `skullface`,
  `ghoul`), painted at **512** instead of the sheet's 64 (its crop is the whole picture, so the projection is in
  uv and any size fits: `setFaceImage` now accepts another size for a whole-picture sheet and rebuilds the texture
  on a size change), starting from the zombie's OWN sheet on the head (`--from-sheet`, the zombie's default) so
  the painted sockets land where its glowing eyes are pasted back (from the plain head they floated on the brow),
  depth hold 0.6. **Seen in the arena** (`.lab-tmp/skins/stills/zombie-face-scarier*.jpg`): the skullfaces and the
  ghoul have the nose gone to a skull's nasal cavity and a lipless grin of teeth, sunk by the sheet's relief, and
  only the red eyes glow. An SDF carve of the nose and mouth was tried first and dropped on the owner's word; one
  thing learnt there: every carve applies after all the additive prims, so SDF teeth inside a carved mouth are
  cut away with it (the twinhead's teeth are kit mesh for that reason). Owner: "much better than the original ...
  mostly the higher res and details". **Declared (owner, 2026-12-01: "use skullface-1 for the zombie"):**
  `public/assets/lab/zombie-skullface-face.png` (`install_skin.py`), the zombie's registry `face` (512 rect, mean
  0.406), and the game's zombie path (its face texture in game-main, the spawn's level, the preview hook) now reads
  its face from that entry instead of game-zombie-face.ts's ZOMBIE_FLAT. Every other body with no sheet keeps the old
  64 x 64 sheet (checked on the goblin). The first generated skin the game ships.
- [~] **A distilled SD 1.5 for a playable dream: plan, and what is measured so far** (2026-12-01). The owner wants the
  dream PLAYABLE (a watched dream over a demo replay is parked) and is interested in distilling SD 1.5 into a model
  built for this look and purpose, on rented GPU. The three small networks smeared because they were trained from
  nothing and had no noise input; a distilled student starts from SD 1.5's weights and keeps the noise. Shape
  wanted: the frame and the game's own depth joined to the noise at the input (no ControlNet), fixed looks (no text
  encoder), one step, the tiny autoencoder. Nothing is rented or trained yet.
  - **How fast could a student be here** (`bench_students.py`: untrained cut-down U-Nets built from SD 1.5's
    configuration, one step, dev M3, quickest of 30, nothing else on the GPU; U-Net ms at 384x288 / 320x240 /
    256x192, whole picture with the tiny autoencoder in brackets): SD 1.5 as it is 197 / 148 / 102 (234 / 175 /
    120); one block a level 126 / 103 / 69; and no middle block 131 / 106 / 69; and no attention at the top level
    79 / 78 / 56 (117 / 105 / 75); attention only at the deepest two levels 77 / 73 / 54 (114 / 100 / 72); three
    levels 87 / 69 / 49 (125 / 96 / 67). All of those can start from SD 1.5's own weights. A network half as wide
    cannot: 34 / 28 / 21 (71 / 55 / 39). So weight-keeping shapes are about 2x at the same size and about 3.4x with
    the smaller picture (14 to 15 pictures a second at 256x192); top-level attention is the expensive part; the
    autoencoder (19 to 38 ms) is then a third of the picture. Two earlier runs beside another session's GPU work
    were wrong by up to 3x and are not to be quoted; even clean runs move by about 20%.
  - **Training frames from a recorded run** (`scripts/sdf-demo-views.mjs`, `capture-views.ts` pure and tested,
    `game-seams-capture-views.ts`: `__sdfGame.captureViewStep`, `setViewTurn`, `viewShot`). A recording replayed
    frame by frame is mostly one picture repeated and only looks where the player looked, so the tool replays it
    several times: pass 0 is the player's view, each later pass a second cameraman's (a head turn of the VIEW
    only: behind, right, left, wandering), and a frame is kept only when the camera has moved 0.75 m, turned 20
    degrees or 45 frames have passed. Found on the way: (1) the sim reads the camera (a shot leaves from the weapon
    model, which hangs off it), so the turn is applied for the draw alone and taken off at the start of the next
    tick; without that a turned replay left its recording at the first shot. (2) The march cull's verdict follows
    the camera and feeds the sim's LOD, and the draw set is the PLAYER's view cone, so with the game as shipped a
    turned replay still drifts (frames 614 and 3131 of the 3,826-frame E1M1 run) and leaves out bodies behind the
    player. (3) With the culls off (`cull=0&visualcull=0`) every pass is the same run, but not the recorded one:
    the player dies a third of the way in. So the tool's default is culls off AND `god=1`: the recorded walk
    through the level with its shots, in a world whose fights go differently, identical on every pass (the script
    checks that every pass ends in the same sim state). **On the E1M1 run: 1,885 views from 4 passes in about 9
    minutes, 160 MB as JPEG at 800 x 600**; by thumbnail difference (`count_views.py`) 1,738 / 1,179 / 450 of them
    are distinct at a loose / middle / strict threshold, and each turned pass adds 250 to 440 at the middle one.
    Many turned views are a wall under the torch with the weapon in front. Not built: depth for each view (the
    student's second input; the same seed and pass give the same views again, so it can be added in a later run),
    replay on a pod. Pass 0 alone with `VIEW_QUERY=vhs=off` replays the recording
    exactly (0 mismatched frames of 3,826).
  - **A free camera with the culls on (2026-12-01).** The second cameraman no longer changes the run: what the
    simulation reads (the march cull's verdict and dwell, the portal flood under it, the visual set the LOD reads,
    the camera itself) is taken from the player's own camera, and only what is drawn follows the capture camera (its
    own march pass, and the per-body visual upkeep from its own cone: hull, view upload, view time). So the tool's
    default is back to the shipped flags, and it gained SHIFTED passes (`s1`, `s2`, ...: the camera 1.2 to 2.6 m from
    the player, behind, behind right, behind left, in front, a little above the eye, watching the point 5 m ahead of
    the player's eye; `capture-views.ts` `shiftedViewAt`), kept out of walls by one rule (`keepInOpen`: along the
    line from the eye, 0.3 m short of the first wall, floor or ceiling the game's sight test meets). Away from the
    eye the first-person weapon model's geometry is taken off the draw; in every capture view the torch and the
    muzzle light stay where the PLAYER aims (before, they turned with the camera: turned views were lit by a torch
    that was not there). On the 3,826-frame E1M1 run with the shipped flags, passes 0, 1, 2, 3 (turned) and s1, s2
    (shifted) each matched the recording on every frame and ended in the same state: 2,874 views, 217 MB, 2 to 3
    minutes a pass ([shifted views](../dev-notes/2026-12-01-free-camera/shifted-views.jpg)). Bodies behind the player are now drawn in a view that looks behind
    ([sheet](../dev-notes/2026-12-01-free-camera/behind-before-after.png): before, bare bones and a smear where the
    flesh should be, because the per-body upkeep followed the player's cone). Couplings table and limits:
    [engineering](engineering.md) "A camera that is not the player's". Still not possible: a visible player body
    (not built; what it would take, with the goblin as the stand-in:
    [third-person-player.md](../dev-notes/2026-12-01-free-camera/third-person-player.md)).
- [x] **The live preview** (`live.html` over the running game + `dream_server.py`, a local PyTorch server; a dev
  toy, nothing ships): the first width-32 network at 320 x 240 ran at 24 to 30 dream frames a second, 25 ms round
  trip, beside the game at 60 on the dev M3 with nothing else on the GPU. The owner's bar is 15. (Measure with the
  Browser pane shown: hidden, its page gets about 4 frames a second.) The game draws on every other display
  frame and its canvas reads back cleared in between: the page skips those (sending them flashed the dream black).
  The page takes its frame size from the server, which reads `student.json` beside the weights.
- [ ] **Not done:** the game's own depth and normals as the guide (the test estimates depth from the picture); any
  game code; frame-to-frame behaviour; a low-rate live teacher blended over the game's frames.
- RunPod: `runpodctl` upgraded 2.1.9 to 3.1.1 (the old one's pod commands pointed at a retired address);
  community-cloud 4090 and 3090 were unavailable, secure-cloud 4090 is $0.89 an hour. A pod is reached with plain
  `ssh`/`scp` using `runpodctl pod get <id>`'s address and the key in `~/.runpod/ssh` (`runpodctl ssh info` kept
  saying "not ready" on a running pod). The pod is deleted.

## Nightmare teachers, and the learnt texture tried and stopped — 2026-11-30

Owner, 2026-11-30: the wound comparison is settled enough; the interest now is the research, in this order: nightmare
teachers, a learnt texture on the body (the most interesting, "opens up more possibilities"), then levels.
**Later the same day the owner stopped the learnt texture** ("it just looks like a texture"): most of these
per-pixel effects could be a shader or a texture, and the network is not much of an advantage. The owner does like
the nightmare looks below. Do not take up surface-network work again unasked; levels were not started.

- [x] **Nightmare teachers: three more networks, picked by name** (`?fleshnet=wax | porcelain | carapace`;
  `flesh-nets.ts`, `FLESH_NET_LOOKS` in `march/flesh-net-flag.ts`). The teacher's material does not have to be flesh:
  each look in [`net_looks.py`](../dev-notes/2026-11-28-flesh-reference-still/net_looks.py) is another material over
  the SAME stored inputs (no new capture), path-traced and trained by the same scripts (`--look <name>`). The shader
  text round the network is unchanged; only the 2,851 weights differ, so the cost is the flesh network's.
  - `wax`: pale tallow with a net of violet veins, black inside, black ichor for blood.
  - `porcelain`: a white glazed shell crazed with cracks over ordinary meat.
  - `carapace`: dark metal under an oil film that changes colour with the angle, yellow-green blood.
  - Each took about 7 minutes from nothing: 5 to render 96 frames at every second texel (`--stride 2`), 70 s to train.
  - Against its own teacher (unseen views / unseen wounds): wax 19.8 / 19.2 dB, porcelain 18.8 / 18.0, carapace
    21.2 / 20.5 (the flesh network: 20.3 / 19.7).
  - **In the game:** wax reads best (the vein net and the black wounds hold at every distance). Porcelain is mostly
    "white" under the torch: its crazing is finer than the beam leaves visible. Carapace changes the creature most but
    its sheen breaks into coloured speckle.
- [x] **What a teacher cannot do:** a look can only draw with what the network is
  given, and on whole skin that is two noise patterns. So every look is a texture of noise: a net of veins, never
  THIS vein; no eye, no mouth, no scar in a place. That needs inputs that say where on the body the pixel is.
- [x] **The learnt texture: tried with eyes on the zombie's torso, stopped, code deleted (never committed).** What
  was built: the march gave each flesh pixel its place on the body normal map's atlas (the same rest-space
  cylinders, a new block behind a switch) and the view direction along the map's axes; a teacher placed nine eyes
  on the chest and belly whose irises turn toward the viewer; the trainer (plain numpy, about 6 minutes) learnt an
  eight-value texture at half the atlas's resolution together with the network, the error flowing back through the
  first layer into the four texels a lesson read; the texture went into the game as rows appended under the atlas
  in the same PNG, so no new binding. 160 frames at 800 x 600, 96 samples.
  - **Worked:** placement. The eyes sat where the teacher put them, fixed to the body from every side, a wound
    destroyed the eye under it, and the shader's read of the texture matched the trainer's exactly (checked on
    three views).
  - **Did not work:** the one thing a painted texture cannot do. The texture's channels were plain pictures of the
    eyes with the pupils stored STILL: the turning was averaged into the texture, not worked out from the view
    direction (32x3 and 48x3). So the result was a texture, made the slow way.
  - **Also seen:** stepping each texel by its own error size (per-texel Adam) fills the texture with the path
    tracer's grain, because a texel of plain skin walks as far as a texel of an eye; a step measured against the
    error over all texels, plus a little neighbour smoothing, was written for it and not run to the end.
  - **If anyone returns to it:** view dependence needs help the first layer cannot give by itself, e.g. a second
    read of the texture at a position shifted along the view direction (learnt parallax). And judge it against a
    painted texture plus the plain shader first.
- [ ] **Not done:** a dial that blends two networks at run time (the dream's use of this); the looks on any body but
  the zombie; lying to the network's inputs live (set aside, the owner's interest is elsewhere).

## The flesh net: a small network shades wounded flesh, prototype — 2026-11-28

Scripts and method: [`docs/dev-notes/2026-11-28-flesh-reference-still/`](../dev-notes/2026-11-28-flesh-reference-still/).
Off by default; `?fleshnet` turns it on (`march/flesh-net-flag.ts`), march debug mode 46 shows the old shading in the same boot.
The same look without a network is `?fleshshader` (below); the colours alone are `?fleshlook=pale`.

- [x] **Built:** a 2,851-weight per-pixel network (`flesh-net.wgsl.ts`, generated `flesh-net-weights.ts`) answers for one
  light at a time, so the game's own key and ambient drive it. It is taught from path-traced pictures of the game's
  own frames (96 frames, one zombie, each light's share kept apart).
- [x] **Built with it: a blood layer on the body** (`fleshBlood`): a pool low in each crater, a run below seven craters
  in ten, a bead at its end, spatter nearby. Worked out per pixel from the wound list; no new data.
- [x] The network in the game answers what the trainer's copy answers (difference under 0.001 on every flesh pixel).
- [x] **Fixed 2026-11-29: the zombie's face paint was gone under the network** (owner's report). The network never
  reads the albedo, and the face sheet is multiplied into the albedo. What the face layer did to the albedo is now
  kept as a factor (`nfPaint`) and multiplied over the network's answer; a pool or run of blood covers it.
- [x] **Fixed 2026-11-29: painted parts turned to bare skin** (owner's report: the soldier's green thighs, his
  trousers). Intact paint keeps the old shading; the hole a wound tears in it goes to the network.
- [ ] **Same cause, still open:** every other layer that lives in the albedo is dropped on flesh the network shades:
  the skin mottle and body grain, the torn-meat gore of a severed piece, burn soot, the melt's colours, char.
- [ ] **Look: the owner likes the direction (2026-11-29, "it does have a big effect"); not tuned.** Reads well at 2 m under the torch; murky close up under a coloured side
  light (the blood is near black with one light at the eye). The teacher's material is the lever.
- [x] **The shader-settings answer, 2026-11-29: the `pale` flesh look** (`webgpu/flesh-look.ts`; `?fleshlook=pale`,
  `__sdfGame.setFleshLook('pale' | null)` live; off by default). Material values only, no shader text: a matte
  paler skin, dark muscle, orange fat. Fitted region by region to the network's frames (`fit_look.py`): against the
  network over the flesh the old shading scores 10.1 dB and the look 16.1 dB; skin, fat and muscle means land within
  0.05. It costs nothing at run time.
  **What settings cannot reach:** the blood layer (runs, pools, spatter: shader code, though not the network), the
  bruise ring round a crater, a cavity darker than its muscle, and skin matte while the wound stays wet (one wetness
  knob drives both). Those are a plain-shader job, the comparison still owed.
- [x] **The plain-shader answer, 2026-11-29: `?fleshshader`** (`flesh-shader.wgsl.ts`, switch in
  `march/flesh-net-flag.ts`; off by default; mode 46 is the old shading). The same wound look written by hand, no
  network: it reads the blood layer and the wound features the network reads and follows the teacher's material.
  On the ALBEDO: a bruise ring and flush round the crater, muscle grain, fat seams, a blood stain, the blood itself.
  In the compose: the cavity's shadow over the whole sum, blood lit by its diffuse alone, and a wet coat (a soft
  highlight, a pinpoint and a grazing reflection on the liquid's own normal) that does not ride the skin's wetness.
  Values in `FLESH_SHADER_TUNE`, two tuning passes against the network's frames.
  - Because it works on the albedo, nothing under it is lost: face paint, mottle, grain, soot. No special handling.
  - `?fleshnet=1&fleshshader=1` holds all three in one program: mode 0 the network, 50 the plain shader, 46 the old
    shading. The capture, fit and screenshot scripts use that (`capture-look.mjs`, `fit_look.py`, `shot-net.mjs`
    with `SHOT_HAND=1`).
  - **Against the network** (seed 79, two eyes, sqrt domain; over the flesh / over the wounded part): old shading
    10.1 / 8.9 dB, `pale` look 16.1 / 13.6, plain shader 12.9 / 16.4, **plain shader + `pale` 19.9 / 19.3**. The
    network's own error against its path-traced teacher is about 20 dB, so the two are as close as the network is to
    its teacher.
  - **What the network still has that this does not:** yellow fat showing at some crater lips, redder and less black
    blood close up, soft scattering in the skin. What this has that the network does not: glints on the pools with
    the torch at the eye, every albedo layer, any character without retraining.
- [x] **The corpse skin, an option of the plain shader, 2026-11-30** (`?fleshshader=corpse`, off by default; owner:
  wants the shader version as close to the network as it can get, because the network "gives them a more corpse like
  appearance"). Three things, all in `flesh-shader.wgsl.ts` (`FLESH_SHADER_TUNE.corpse*`), all from the body's OWN
  albedo, so it is not one skin colour for every character the way the `pale` look is:
  whole skin goes 60 % toward its own grey, takes a sallow tint and livid blotches on the network's mottle pattern;
  70 % of the skin's highlight, rim and scatter is taken away; open fat and muscle are tinted darker and more orange.
  March debug mode 55 is the plain shader without it (alone or beside the network), for an A/B in one boot.
  - **Against the network** (`capture-look.mjs` with `LOOK_CORPSE=1`, `fit_look.py`; seeds 79 and 977, two eyes each,
    sqrt domain): plain shader 12.8 dB over the flesh and 16.4 over the wounded part; with the corpse skin 19.8 and
    18.5. The skin's mean colour is the network's to three decimals (0.497, 0.223, 0.207 against 0.498, 0.222, 0.208).
    The network is itself about 20 dB from its teacher.
  - **Still the network's alone:** a yellow fat ring at crater lips, redder skin at the limbs' edges, blood with no
    grey in it (the shader's wet coat reflects the surround). Fat is still too pale and blue (0.317, 0.089, 0.069
    against 0.277, 0.054, 0.016).
  - **Tried and wrong:** giving open flesh the key light back past the occlusion probe. The network's open flesh is
    darker than the shader's, not brighter; it made fat and muscle two to four times too bright.
  - Checked on the zombie and, by eye only, on the butcher. Not checked: other characters, painted parts, char.
- [x] **Cost, measured 2026-11-29** (`cost-modes.mjs`: one boot with both switches, the three shadings timed in turn
  for 40 rounds, 240 frames each; the wounded zombie filling the frame at 0.7 m, ship path). Median `compute:sdf-march`:
  old 7.00, plain shader 6.98, network 7.57 ms; a second run 10.08, 10.00, 10.65 ms. So **the network adds about
  0.6 ms (6 to 8 %) over the plain shader, and the plain shader's own work adds nothing that shows.** A boot with no
  switch read the same in all three modes (8.37, 8.39, 8.35 ms), so the method does not invent a difference.
- [ ] **Not resolved: what the shared blood layer costs** (the loop over the wound list and four noise patterns, paid
  by both switches and by mode 46 in those boots). That needs a comparison across boots, and boots differ by more
  than a millisecond on this machine (7.0, 8.4 and 10.1 ms for the same old shading above). The replay ladder of the
  march research is the tool for it.
- [ ] **Owner, 2026-11-29:** likes the paler flesh and darker wounds; keep the network as an option; it "works pretty
  good" as a proof of concept of neural rendering in the game. Deciding what is next from the plain-shader
  comparison; interested in pushing the network toward a dream or nightmare look, and in the same approach on levels.
- [ ] Not done: the plain shader on any body but the zombie (it should just work; not looked at), blood on painted
  parts and cloth (both shadings leave intact paint alone); for the network, any body but the zombie, any pose but
  standing, char and cavity wounds (it never saw them); runs follow world down, not the body.

## The march's ceiling: research and the cost ladder — 2026-11-09

Notes: [`NOTES.md`](../dev-notes/2026-11-09-sdf-perf-research/NOTES.md) (research: what has been tried, the literature,
the upscaler as an algorithm) and [`LADDER.md`](../dev-notes/2026-11-09-sdf-perf-research/LADDER.md) (the measurement).
Driver: `scripts/native-spike/ladder.mjs` (a captured `sdf:march` pass replayed with its shader text edited rung by rung).

- [x] **Measured, clean zombie close-up (0.6 m, 73 % cover):** the field itself is about a seventh of the walk-only
  frame. A field call costs 11 ns through `mapBody` and 3.6 ns through a stripped `mapLean` (the tile-list fold and
  the carves), with the same picture to the bit. The wound, re-fold and bone code is never taken on this body and
  its presence costs 26 to 30 % of the walk. The shipped pass with the walk on `mapLean`: 20.6 → 14.6 ms (−24 to
  −29 % over three runs); with the call chosen per pixel inside the loop, −16 to −22 %.
- [x] Rays that walk and miss: 15 % of the walked pixels, 60 % of the steps, 48 % of the folds (24 steps a ray).
- [x] The per-pixel setup without the temporal start's probe is 0.2 ms.
- [x] **Corrected the same day:** the capture harness's `applyShipDefaults` switches the hull exit bound OFF; the
  game ships it ON. On the shipped setting the stripped walk is −11 to −20 % of the pass on a clean close-up, and
  missed rays are a third of the walk (22 % of walked pixels, 7 steps a ray, 97 % of them never within 1 cm of
  the body: rays in the hull's slack). `march-hash` and `march-parity` use the same helper: their pins are the
  bound-off setting.
- [x] **Wounded bodies** ([`WOUNDS.md`](../dev-notes/2026-11-09-sdf-perf-research/WOUNDS.md)): 20 pellet and slug
  wounds add 4.9 ms to a 16.4 ms close-up and none of it is the walk. It is the finite-difference normal: the
  analytic one gives up on about 90 % of a wounded body's hit pixels (an owned wound within reach, and the reach
  still carries the old fixed 0.25 m). The AO and scatter probes are 2 to 3 ms on every body. The split head's
  walk costs 67 % more per pixel.
- [x] **Every hit pixel of a wounded body takes the four-tap normal today** (reason code 1, exact count). With
  `ngWounds` on the exact reach, analytic near owned wounds, and a cut bounded by its slab: 85 % of a pellet body's
  pixels and 68 % of a chopped one's go back to the analytic normal, −13 % and −8 % of the pass. The skin's
  mottling shifts over the wounded area ([sheet](../dev-notes/2026-11-09-sdf-perf-research/look/pelship-ng-both.png));
  owner 2026-11-09: not a big deal. **Not built in the game yet** (ladder rungs only).
- [x] **The soldier's grey mottling was its skin detail layer, not the analytic normal** (2026-11-10). The layer
  restored the 20 cm shell lumps only on analytic pixels, so the skin changed with the normal path and went smooth
  at the first wounds. Soldier k is now 0; no character uses the layer.
  [Note](../dev-notes/2026-11-10-soldier-skin-detail/NOTES.md).
- [ ] The open head's region sphere keeps half of a split frame's pixels on the taps (no analytic normal there by
  design). The probes on the stripped call for clean pixels. The hull's fit, for the missed rays.
- [x] **The walk's time is a fixed cost per fragment, not its steps**
  ([`ONE-CALL.md`](../dev-notes/2026-11-09-sdf-perf-research/ONE-CALL.md)). The first field call of a pixel is
  about 7 ms of a 9.5 ms clean walk; every later step together about 2 ms. The cost is the seven private arrays
  of 64 that hold a copy of the pixel's tile list (3.3 KB a fragment): sized to 16, the shipped pass is 37 to
  40 % faster on a clean close-up and 13 to 16 % on wounded ones with the picture identical, and a 12-body crowd
  pass is 26 % faster at 32 (207 px move) and 53 % at 16 (wrong: its tiles list more).
- [x] **Built: the tile reference list** (on by default since 2026-11-10, next item; `?tileref=0` is off)
  ([`TILE-REF.md`](../dev-notes/2026-11-09-sdf-perf-research/TILE-REF.md)). A pixel keeps one `u32` a tile entry
  (slot and the group's index in its body) and the fold reads the group's bound and range from the body's data
  rows; no slot table. 3.3 KB a fragment becomes 256 bytes. Same picture to the bit: `march-hash` in its three
  modes, clean and wounded, and a 12-body frame with one wounded body (0 texels differ). The `sdf:march` pass,
  flag on against off (replayed, exit bound on, lean walk on in both): clean close-up 10.6 ms, −5.4 ms (−51 %);
  20 wounds −31 %; chop and split head −40 %; 12-body crowd −25 % (the last three on a busy machine: the sign
  held in every repeat, the sizes are loose).
- [x] **The tile reference list is on by default** (owner, 2026-11-10, after a playtest: a dense close mob on
  `doom-map28`, 22 bodies drawn, went from 104.6 ms a frame to about 70 at worst). `?tileref=0` is the arrays,
  byte for byte (the golden test holds that text). The lab page's tile-list check now compares the body index and
  not the raw meta lane.
- [ ] **Next to try (owner, 2026-11-10): the march as a compute pass, one tile a workgroup**
  ([`NOTES.md` §3 D](../dev-notes/2026-11-09-sdf-perf-research/NOTES.md)). A tile's pixels share one copy of its
  list; empty tiles are never dispatched. Nothing measured. First step is a spike in the replay harness, timed
  against the fragment pass on the close-up and crowd captures; no game code. Goal behind it: dense close mobs at
  30 FPS on an M3 (the playtest mob is at about 70 ms).
  - **Spike done, 2026-11-10: faster** ([`NOTES.md`](../dev-notes/2026-11-10-compute-march-spike/NOTES.md)). The
    replayed `sdf:march` pass as a compute pass from the same shader text: clean close-up 5.1 to 4.2 ms (−17 to
    −19 %), 12-body crowd 13.6 to 7.8 (−43 to −45 %), a 22-body close mob 37.7 to 27.8 (−26 to −27 %); in 8 × 8
    workgroups −24 to −26 %, −50 to −55 % and −33 to −35 % (the mob at about 25 ms). The gain is the stage and the
    workgroup's size, not the shared list (skipping empty tiles, a workgroup copy of the list and a per-pixel mask add
    0 to 2 points), and it needs the reference list (on the old arrays the port is no faster on the close-up). Not
    to the bit: 48 to 143 texels of 120,000 over 1e-4 on shipped frames, no hit/miss change. Not built in the game;
    why it is faster is not established. A wounded 22-body mob holds the same gain (61.1 ms to 45.0, and 40.5 in
    8 × 8). All on three r186. Driver: `scripts/native-spike/compute-march.mjs`.
  - **Built behind `?marchcompute`, 2026-11-10** (`march-compute.ts`; quad-dispatch crowd types only, off by
    default, the flag-off shader text unchanged). In the game it draws the fragment march's picture but for the
    replay's stage difference (145 texels of 120,000 over 1e-4 on a pinned mob). Whole frames, two busy-machine
    runs: clean mob 51 to 52 ms, −5 to −10 %; wounded mob 71 ms, −12 to −15 %. Owed: a quiet-machine timing, the
    compile moved into the background warm-up, a look in motion, the paths it does not cover.
  - **On by default, 2026-11-10** (owner's call after the MAP28 playtest; `?marchcompute=0` is off). The PR for it (116) was merged into a stacked branch and never reached `main`; landed on `main` 2026-11-11. With the baked wound volume on (the heavily shot mob of `prelude-mob-heavy.js`, whole frames, a noisy machine): fragment 83 ms, compute 56 ms, −30 ms (−11 to −33; the control ranged −21 to +11), and the same picture, baked craters included. The default
    page on the clean 22-body mob, headless, whole frames: 37.5 ms off, 29.5 ms on (−21 %). The replay harness's
    captures turn it off themselves. Owed: the compile in the background warm-up, the uncovered paths.
- [x] **Silhouettes from the field (research note §3 B), spiked 2026-11-10: no, as a speed lever**
  ([`NOTES.md`](../dev-notes/2026-11-10-silhouette-spike/NOTES.md)). Edge rays at output resolution fix the
  edges (band error 0.40 to 0.06 on a close-up from 400 × 300, 300 × 225 and 200 × 150 alike; 0.24 to 0.11 on a
  22-body mob at 400 × 300, worse below), but as masked fragment rays at the production walk's cost they are dearer
  than the lower resolution saves: every combination is slower than the shipped pass (close-up +21 to +54 %, mob +84
  to +121 %). The edge texels are 7 to 24 % of the frame and hold the costly rays; the inside of surfaces gets 30 to
  50 % worse at 300 × 225 whatever the edges do. Not tried: the edge rays as a compute pass over a packed list, or a
  lean kernel. Driver: `scripts/native-spike/silhouette.mjs`.
  - **Census by pixel, 2026-11-10** ([`CENSUS.md`](../dev-notes/2026-11-10-silhouette-spike/CENSUS.md)): on the
    22-body mob the hit pixels alone cost the whole pass (34.3 of 34.9 ms); the misses beside the silhouettes are
    5.5 ms alone but about 0.6 ms in the pass. Of a hit pixel's 421 ns, the walk is 225 and the shading after the hit
    the rest (15 ms of 35). Wounded: 1,009 ns a hit pixel. Next: take the post-hit chain apart on the mob.
  - **Shading after the hit, 2026-11-10** ([`SHADING.md`](../dev-notes/2026-11-10-silhouette-spike/SHADING.md)): 19 of the
    clean mob's 32 ms. The AO and scatter probes 5.6 ms, the finite-difference normal 5.0 (on a clean mob), the
    analytic normal's stage 4.5; materials, lights and ambient about 1 ms together. Wounding the mob adds 15.5 ms
    to the WALK: a wounded slot in a pixel's table takes the pixel off the lean walk. Leads are in the note.
  - **Fast walk for wounded bodies, and looser shading, 2026-11-10** ([`LOOSEN.md`](../dev-notes/2026-11-10-silhouette-spike/LOOSEN.md)):
    the lean walk per sample does not pay (wounds are 10 cm wide, 8 to a body; no sample near one is outside them).
    Dropping the finite-difference normal is −6 ms (−17 %) on the clean mob, edges only; with the probes on `mapLean`
    −9 ms (−25 %), a visible change. Replay only; pictures in the note for the owner to judge.
    **The cheaper fallback normal is ON BY DEFAULT** (owner, 2026-11-10, after playing its second form:
    "looks right now"). `?ngloose=0` is the old text. About 5 to 7 ms off a clean 22-body mob's march, nothing
    on a wounded one. Not checked: an open head split with it, live frame time.
  - **What wounds cost on the mob, 2026-11-11** ([`WOUNDS-WALK.md`](../dev-notes/2026-11-10-silhouette-spike/WOUNDS-WALK.md)):
    about 26 ms of a 65 ms pass, spread (walk 15, shading 12, near flag 7, re-fold 5; they overlap). A lean field
    with wounds would save 4 to 7 ms at most: not the next build. The crater maths is not the cost (cut by 59 %,
    nothing saved); 34 wound rows are read a step. Lead: bake a body's wounds into a volume. Noisy machine.
  - **A baked wound volume, replay spike, 2026-11-11** ([`WOUND-VOLUME.md`](../dev-notes/2026-11-10-silhouette-spike/WOUND-VOLUME.md)):
    wounds read from a 3D texture: −16 ms (−27 %) on the wounded mob, 57.9 to 42.4, of a −23 ms ceiling; 1 cm and
    2 cm cost the same. 10 of the 16 is the re-fold going away. A voxel needs four values (the bump refills the
    carve). Not shown: per-limb rest-frame volumes, the stamp on a hit, memory. Next: a design for the game.
  - **The in-game design, 2026-11-11** ([spec](../superpowers/specs/2026-11-11-baked-wound-volume-design.md)): not built.
    Stage 1 is the re-fold off behind `?woundfold=0`; stage 2 is a per-body rest-pose volume behind `?woundvol`.
    Each ends at an owner playtest.
    Stage 1 shipped: the owner re-fold is off by default since 2026-11-11 (owner played it; `?woundfold=1` restores it), 10.8 ms off the wounded mob's 59.3 ms march pass (replayed capture).
    Stage 2 is back on for a different reason (owner, 2026-11-11): 32 wounds a body is too few. The rest-pose layout tears at primitive boundaries (measured), so it is built per wounded primitive: the baked wound volume (**on by default since 2026-11-11, owner's call after playing E1M1 and MAP28**; `?woundvol=0` restores the old text and the merge; it costs about 5.5 ms a frame on a mob with six overflowing bodies) stamps the crater that overflows the list into a box on its primitive. Runs in the arena; not timed, not played.
  - **The crater grid and two after-hit shortcuts, 2026-11-11/12, the default since 2026-11-12; owner played them on MAP28's closet mob
    2026-11-12: "significant improvement ... not a steady 30 but much smoother overall, worth the changes".**
    ([spec](../superpowers/specs/2026-11-11-wound-crater-grid-design.md),
    [notes](../dev-notes/2026-11-11-frame-breakdown/NOTES.md); PR 122 draft, stacked on 121.)
    `?woundgrid`: 128 exact wounds a body, each sample reads only its cell's wounds; 52.6 to 45.7 ms on the heavy mob
    (22 bodies, six shot 70 times). Replaces the baked volume while on.
    `?ngwound=2`: no four-tap normal near wounds; march 38 to 30.5 ms on that mob. Crater lips a little softer (owner:
    noticeable, acceptable for the trade, keep the switch). `=1` saves nothing; `=3`/`=4` are sizing rules.
    `?probelean`: the AO and scatter probes read the bodies without their wounds; about 3 ms; craters darker (owner:
    fine, from stills).
    `?afterhit`: nine stops for timing the shading after the hit by stage (heavy mob: walk 19 ms, analytic normal 4,
    four taps 9, probes 7, all else under 2).
    **All three are the default since 2026-11-12 (owner's call), with `?ngwound=8`** (as `=2`, and the analytic
    normal follows a soldier's ragged craters). `?woundgrid=0&ngwound=0&probelean=0` is the old text to the byte;
    the baked volume runs only with `?woundgrid=0`. Whole frame on the heavy mob: 61 to 78 ms before, 49 to 53 after
    (one noisy run). Open: the owner saw wounds vanish once on a soldier under `?woundgrid` (not reproduced); a
    faint body-part outline inside list wounds that baked wounds lack (not investigated); the twinhead's authored
    scars read as red marks (owner: ignore for now); the analytic normal itself (4 to 6 ms) not looked into; no GPU
    gate re-taken.
- [ ] Still owed on the reference list: the cold compile on a quiet machine (about +1 s on the loader's program in
  two noisy pairs; the crowd program not resolved), and the split head shown exact (a pinned capture found no sign
  of a difference, and could not prove identity).
- [x] The one-call walk (predict a pixel's hit from last frame, verify with one field call): a third fewer
  steps, no time, not sound for a limb that moves in front of another surface. Closed.
- [ ] The temporal start no longer pays: off, a still frame (its best case) is 2 to 7 % faster and 500 to 800
  pixels shift slightly. `?tstart=0` exists; needs a look in motion before any default change.
- [x] **The clean-body fast path (the lean walk) is on by default, walk only** (owner's call 2026-11-09;
  [notes](../dev-notes/2026-11-09-march-lean-walk/NOTES.md),
  [spec](../superpowers/specs/2026-11-09-march-lean-walk-design.md)). `mapLean` beside `mapBody`, chosen once per
  pixel when every body in the pixel's tile is clean; the walk calls it. `?leanwalk=0` is the march without it,
  `?leanwalk` moves the temporal start's probe too, `__sdfGame.setLeanWalk(on)` is the runtime A/B, debug mode 23 the
  census. The march golden snapshot was re-recorded for it (seven entries; the `?leanwalk=0` text is held to the old
  values by a second snapshot).
  - Same picture to the bit: `march-hash` in its three modes, clean and wounded, default page against `?leanwalk=0`
    against the base commit; a 12-body frame with one wounded body (62 % of its pixels on the fast path), hull exit
    bound off and on.
  - The `sdf:march` pass on the default boot (exit bound on), paired differences over 6 repeats against
    `?leanwalk=0` on the same frame: clean close-up 16.9 ms, −2.44 ms (−14.5 %); 12-zombie crowd 16.8 ms, −2.55 ms
    (−15.2 %); **wounded close-up 21.9 ms, +0.43 ms (+1.9 %)**. With the exit bound off the close-up read −19 % (the
    ladder's frame; its captures had the bound off).
  - Cold compile of the program the loader waits for: 42.0 s → 44.9 s (the default). With the probe too
    (`?leanwalk`): 46.8 to 48.0 s, for −16.1 % on the close-up and no more on the crowd.
  - Measured on three r186: this worktree links the primary checkout's `node_modules`, which is behind
    `package.json`'s r187.
- [ ] **`march-hash` pins are stale** (Chrome 154 → 157; base `3f0c65eb` gives `07f628a3…` / `e0a128e7…` /
  `565aaad4…`). Not re-pinned, not bisected. `MARCH_HASH_NOPIN=1` reports and carries on.
- [x] **Per sample on wounded bodies: measured, and it skips nothing up close** (WOUNDS.md). Outside a body's
  wound bound a sample is `mapLean`'s exactly (bit-identical on 5- and 20-wound frames), but the bound is one
  sphere round all the wounds and at close range every walk sample is inside it.
- [ ] Not measured: the live game's frame, other bodies (cloth, kits, the bare-bones bypass), the capture gates with
  the flag on, why the flag-on program costs 2 % on the `mapBody` path, and why untaken code costs.

## Late-fight draw cost — 2026-12-30

- [x] **Room levels draw their walls, floors and boxes merged** (`level-surface-merge.ts`, `?surfacemerge=0` off): 531 → 390
  draw calls and 1.0–2.3 ms less draw CPU in the worst ring view, 0.2–1.4 ms elsewhere. Same simulation and picture, minus
  z-fighting patches on the doorway lintels. [Notes](../dev-notes/2026-12-30-late-fight-draws/notes.md)

## three r188 — 2026-12-30

- [x] **Upgraded from r187.** Same recorded fight with SD skins, three alternating runs each: identical simulation, matching
  picture, GPU time unchanged within noise (17.4 → 17.1 ms). CPU time was too noisy to compare.
  [Notes](../dev-notes/2026-12-30-threejs-r188/notes.md)
- [x] **Two things r188 broke without an error:** `resolveTimestampsAsync()` returns at once, so `resolveGpu()` now waits on
  the queue (`gpu-fence.ts`), and per-pass GPU timing was rebuilt on r188's timers (`gpu-pass-timing.ts`).
- [ ] **Try:** drop `serial-compile.ts` (r188 handles overlapping compiles itself).

## three r187 — 2026-10-30

- [x] **Upgraded from r186.** Cold boot, r186 → r187, three alternating runs each: the warm 4211 → 3155 ms, the first
  draw 3036 → 2579 ms (`scripts/boot-time.mjs`; `compileAsync` compiles pipelines in parallel). Frame time did not
  move beyond noise (`sdf-game-bench`, rooms 1 and 4, two runs each): room 1 51.5, 56.2 → 51.4, 56.2 ms; room 4 33.3,
  36.0 → 31.1, 35.6 ms. Room 1's soldier stood further off on r187 (2.6 m → 3.9 m), so that room's load was not the same.
- [x] **Two breaks only the GPU gates saw:** overlapping `compileAsync` calls throw (`serial-compile.ts` queues them),
  and `renderer.compute(node, size)` throws on a node with its own count or dispatch size (`computeKernel` now).
- [ ] **Gates red on r186 and r187 alike:** crowd ("zombies stayed alert with the player out of the room") and shorty
  ("muzzle flash still visible past the envelope"). Each stops at that failure, so its later checks did not run.
- [ ] **Try:** depth-only render targets for `deferred-shadows.ts` (it writes an R32F colour beside a real depth);
  live `castShadow` toggling (`ShadowNode.updateShadow` no longer reads the map's `depthTexture`; the crash is untested
  on r187); a look at kit and held-prop lighting (PMREM moved to cube render targets).

## The whole frame: attribution and ranking, toward a stable 30 fps in the heavy scenes — 2026-10-08

Notes, tables and the ranking: [`docs/dev-notes/2026-10-08-frame-cost/NOTES.md`](../dev-notes/2026-10-08-frame-cost/NOTES.md).
Driver: `scripts/frame-cost.mjs` (per scene: the bench's passes mode live, counters, ablations by alternation; it
refuses to run beside a stray game page and retakes a run when a fixed loop in the page reads slow).

- [x] **Measured** on six scenes (Night Train's guards' van, third class and Boiler Room; the bare page's room 4 and
  arena; a wounded, chopped, split close-up). Over 33.3 ms: the Boiler Room after a fight (39.3 ms), the arena after
  a fight (37.4 ms), the close-up (36 ms). The post chain is about 1 ms; shadow maps and the skull meshes are under
  the floor.
- [x] **The held weapons and the arms shade the lights near the eye** (`near-light-pick.ts`, `near-lights.ts`,
  `viewmodel-lights.ts`; `?nearlights=0` puts the old lists back). They shaded every light of the level: 69 on Night
  Train. Night Train frames −2.5 to −6.1 ms; the first frame in a carriage 159 to 202 ms → 51 to 84 ms; no change on
  the bare page. `march-hash` unmoved, flail gate 47 / 0, axe gate 29 / 0. **Owner look pending**
  ([sheet](../dev-notes/2026-10-08-frame-cost/near-lights-look.jpg)).
- [x] **The exact wound reach is the default** (`zombie-gpu.ts` `SHIP_COUNTS2_Z`; `__sdfGame.setWoundExact(false)` is
  the old fixed 0.25 m). It shipped off since 2026-09-22 ("~0 gain" on bodies with 3 or 4 wounds). With 32 wounds on
  a body: the walk folds 1.88M wound rows where it folded 7.79M; close-ups −3.1 ms (32 pellets), −3.1 ms (+ a torso
  chop), −5.9 ms (+ the head split wide); the Boiler Room's march after a fight −1.9 ms. The float march target is
  the same to the bit on every wound stage tried and no `march-hash` pin moved; cut-wound gate 33 / 0, head-split
  111 / 0, axe 29 / 0, head-burst 130 / 0 on its second run (one flaky failure on its first, see the notes).
- [x] **Re-measured after PR 43 (the quad dispatch as the default), merged into the branch:** Boiler Room after a
  fight 28.5 ms, the bare arena after a fight 24.8 ms, the chopped and split close-up 23.3 ms (on boxes the same
  branch reads 31.7, 36.8, 32.4). The goal's three scenes are under 33.3 ms with 5 to 10 ms to spare. The exact
  wound reach still pays on the quad (+3.7 to +4.3 ms when switched back off); the owner re-fold is no lever there.
- [ ] The props (fixtures, pickups, spent shells) and the soldiers' kit still shade the whole level's lights: about
  1 to 1.5 ms on Night Train. They do not change rooms, so a fixed list per room is enough.
- [ ] PR 35 (the open head's and the cuts' bounds) holds on current `main` by its counters (−23 to −29% primitive
  folds on a chopped or split body). Re-run its gates on the skull stack, then merge.
- [ ] Wounds up close are what is left: one zombie at 0.8 m read 25 ms untouched, 34 ms with 32 pellet wounds, 51
  ms with a torso chop on top, 64 ms with the head split wide (per-frame fenced, before the exact reach). After it,
  the owner re-fold is the largest part of a chopped or split body's extra cost (switching it off, a wrong frame,
  returns 8 ms of the split close-up). Further out: a wound index per region, and baking craters into a rest-space
  volume so the cost stops growing with the count.
- [ ] Draw only the rooms the doorways show: standing in third class, 165 to 192 of 425 draw calls are other
  carriages behind the end wall (about 3 ms there, 2 of it CPU; about 1 ms in the Boiler Room).
- [ ] CPU: every actor of the level is posed, packed and uploaded each tick, in view or not (about 0.12 ms a body,
  3.5 ms on Night Train). The visual set gates the upkeep around a body, not the body.
- [ ] Hitches: the first shot of a boot builds 28 to 37 pipelines (worst frame 70 to 150 ms).
- [ ] The light gate's "skull glows in the dark" check fails on `main` since the sculpted skull merged (1.56x against
  1.5x); its own task.

## Native wgpu + ray tracing spikes — done 2026-10-08, answer: not faster

- [x] The captured `sdf:march` pass replayed through wgpu 30 / Metal against the same pass in Chrome: 27.8 ms vs
  25.5 ms median (close-up, interleaved; inside the spread). No browser tax on the march, and naga's runtime checks are
  worth ~0.5 ms. Tools `scripts/native-spike/`, `native/march-replay/`.
  [Notes](../dev-notes/2026-10-08-native-wgpu-spike/NOTES.md).
- [x] Hardware ray tracing tried (wgpu ray queries over a BVH of prim boxes, clean-room tracer on real prims): the BVH
  lost to a plain slab-test loop in every scene (zombie x24: 2.10 ms vs 1.39 ms). The per-ray primitive list itself
  beat group culling 2.5-4x there (4.37 -> 1.39 ms) and needs no ray tracing hardware.
- [x] Per-ray primitive masks tried in the real march (`?raymask=apply`, flag-gated, text byte-identical without it): on
  the tile-list path the zombie close-up got 0.6 ms SLOWER (13.3 -> 14.0 ms) and a 12-body crowd moved about -3 %, inside
  the noise. The tile lists already leave only 10 % of the close-up's folds for a mask to skip. Picture parity not
  established. Not worth pursuing as built.
- [x] Owner's call 2026-10-08: the `apply` path and mode 22 removed, the `?raymask` counting probe (mode 21) kept.
- [x] **Crowd dispatch default is `quad` again (owner's call, 2026-10-08).** Live `timeDraws`, bench distance scene,
  boxes vs quad by spawned bodies: 0: 12.7 / 13.0 ms; 2: 15.8 / 19.0; 4: 31.0 / 16.6; 8: 69.1 / 23.8; 12: 109.5 / 23.8;
  24: 236.9 / 38.3. Boxes cost about 10 ms a body in view (overlapping proxy boxes each re-march the pixel's whole tile
  list; `frag_depth` defeats early-Z). The quad pays about 3 ms at 2 bodies, the range the 2026-09-15 recording that
  chose boxes measured. `?crowddispatch=boxes` keeps the boxes. `march-hash`: the no-flag boot is now the quad canonical
  `0c71e712…`; `MARCH_HASH_BOXES=1` pins boxes at `d7392d52…`; both run green. Sweep: `scripts/native-spike/crowd-dispatch.mjs`.
- [x] Owner's calls after the playtest (2026-10-08): early-Z stays OFF and no per-frame dispatch. `?earlyz=1` does
  nothing for the quad (a quad type never draws its front-face twin): doorway 23-25 ms with or without it, against
  boxes 69-73 -> 54-55; pack 26-28 either way. A per-frame dispatch needs both programs warmed (a runtime switch
  compiles the other one synchronously on first draw; cold crowd-ready time would roughly double) for about 3 ms at one
  or two bodies of a type. If that 3 ms matters, aim at the quad's own low-count footprint instead.
- [ ] For the Rust + wgpu release port: naga rejects the `ptr<storage, …>` parameters `wgslFn` emits (nine march
  functions). `scripts/native-spike/naga-compat.mjs` is the mechanical rewrite.

## Early-Z for the SDF march (conservative depth), stage 1 — built behind `?earlyz=1`, owner look pending 2026-10-02

- [x] Spec `docs/superpowers/specs/2026-10-01-sdf-march-early-z-design.md`, plan `docs/superpowers/plans/2026-10-01-sdf-march-early-z-stage-1.md`.
- [x] Behind `?earlyz=1` (default OFF): front-face crowd proxies + `frag_depth, greater`, camera-inside back batch,
  level-depth seed, near-to-far order. Results: `docs/dev-notes/2026-10-01-earlyz-stage-1/NOTES.md`.
  Flag off is byte-identical (golden, `march-hash` room1 `d7392d52…`, boot `drawOnce` ~1.75 s as before). Flag on: smoke
  22/22; doorway march -14.8 ms / frame -13.5 ms, 16 bodies behind each other -21 ms (both real); no saving in the demo
  recording (+0.26 ms march per frame, suggestive); no established cost in the cast rooms, but where nothing is culled it
  leans slower. Front program cold compile ~22-30 s, in the background crowd job after `ready`.
- [ ] Owner look at `look/*.png` (doorway edge fringe) and the default decision. The plan's numeric parity gate is red on
  `pack` (1071 px) and `far` (1118 px) against 1024; by the evidence it is a 1-3 px upscaler fringe at polygon occluders
  (shotgun, door jambs, the mesh skeleton's eyes), with no body culled. Options in the notes: accept / keep the viewmodel
  and eyes out of the seed / leave red. The default stays OFF until then.
- [ ] Stage 2 (built-once hull): NOT OPENED per the verdict. After stage 1 the march is still 93-99 % of the labelled GPU
  time in the crowd scenes, `sdf:shell-hull` is small (0.1-0.3 ms; its label trades with `sdf:polys`), and empty-box pixels
  are unmeasured. Open it only after the occupancy reader is fixed (post-discard hit flag, PASSOFF-2 section 2.1) and shows
  a large empty-box share.
- [x] 2026-10-02 Spun off and fixed: the page-side `setUpscale()` loop race (its un-awaited `finally` resumed the rAF loop
  after `bench()` paused it). The stage precompile now suspends the loop through `loopControl` and `setUpscale({ trained })`
  awaits it (`7be4785d`, test `game-render-leaves.test.ts`); the harness wait is removed. `game-context-coverage` bindings (`actorFill`, `fleshSpawnRng`) are fixed on
  main (`d24a953d`); they clear when main is merged into this branch.

- [ ] **Before any default flip** (final review 2026-10-02; none blocks merging with the flag OFF):
  - N1: `earlyz/flag-off-node-ids.test.ts` is order-dependent; fold it into one sequential `it`, or `vi.resetModules()` and assert deltas.
  - N2: three's synchronous pipeline path opens only a validation scope, so a GPU internal error (e.g. a Metal compile
    failure) on a front pipeline created at first draw (`?warm=0`, a runtime `setDispatch('boxes')`, crowd types created
    after the background job) is invisible to `pipeline-watch`. Treat `gpuErrors` growth after a front mesh's first draw
    as a failure, or background-compile runtime-created types.
  - N3: `scripts/sdf-game-bench.mjs` `checkEarlyzState` must fail a leg with any `batches[*].frontDisabled`.
  - N4: read the pipeline from `getForRender`'s return value, not `renderObject.pipeline`.
  - N5: install the watch after the deferred, accum and crowd-off guards.
  - N6: fix the stale mock comment in `earlyz-boot.test.ts`.

## Shared light list, Part 3 plan 1 — done, pending owner sign-off 2026-09-27

- [x] Spec written: [`docs/superpowers/specs/2026-09-26-shared-light-list-design.md`](../superpowers/specs/2026-09-26-shared-light-list-design.md);
  plan 1 (bodies, crowd, bones, gibs): [`docs/superpowers/plans/2026-09-26-shared-light-list-plan-1.md`](../superpowers/plans/2026-09-26-shared-light-list-plan-1.md).
  **Dev note of record: [`docs/dev-notes/2026-09-27-shared-light-list/notes.md`](../dev-notes/2026-09-27-shared-light-list/notes.md)**
  (what shipped, numbers, A/B pairs, deviations, known gaps).
- [x] **Task 1 (owner look gate): SDF self-shadow on the dominant key — REJECTED by the owner, 2026-09-27**
  ("it honestly is so subtle ... i dont think its worth it at all"). Invisible under the tube key,
  modest under lightning, and +1.3 ms of march GPU even at the plan's cost fallback (8 steps, 0.4 m
  reach). The code stays in, off by default; `?selfshadow=1` opts in for experiments.
  [Dev note with the numbers and images](../dev-notes/2026-09-27-self-shadow-spike.md).
- [x] Kept from the spike: window-light shadow maps dropped from 1024 to 512² (spec §6); `reach`/`steps`
  parameters added to `woundShadow`.
- [x] Tasks 2-9: presentation profiles (3 vec4 each, not 2), the list (32 lights, 4 vec4, one
  buffer, one writer), the per-body 4-light pick, per-light `gain`/`tint` in level JSON,
  `REC_LIGHTS` in crowd records, the `bodyLights` WGSL loop and its CPU twin, the march reading the
  list behind `lightListCfg`.
- [x] Task 10: bodies and crowds lit by their own 4 picks, calibrated to today's pale look at a
  front-lit pose (owner approved that baseline). Tasks 11/11b: bones and bone meshes read their
  owner's picks, and the bone fill follows the owner's room. Task 12: every gib picks at its own
  position; gibs lose the fresnel / edge rim on both paths (owner). The arm-gib bone showing through
  motion blur (pre-existing) is fixed.
- [x] Task 13: **cost +0.0..0.4 ms** frame and +0.0..0.3 ms GPU in third class and the Boiler Room,
  refine off and on (budget +1.5 ms, spec §7), measured at load < 4 with the live switch
  (`__sdfGame.setLightList`). Task 10's +1.6-1.9 ms was pass residency on a loaded machine, not cost.
  The light gate's section 10 enforces the budget, with a load guard (a WARN, not a fail, at load
  > 4). The owner A/B pairs are in the dev note.
- [ ] **Owner sign-off on the A/B pairs.** Two open questions: (1) away from a front-lit pose the list
  is darker than today's presented key (Boiler Room bodies 0.55-0.68x at a strobe peak); (2) tube
  shadow maps at 256² look the same as 512² and cost below the noise: adopt them? (512 stays until
  the owner says so.)
- [ ] After sign-off: delete the old key path (`applyWindowKey`, `presentingLamp`, `strongestLamp`,
  the `spotCfg2.w` rim block, `?lightlist=0`), then update the golden and the gates.
- [ ] **Next: plan 2** — level materials on the list (a custom `LightingNode`, 4 strongest per
  carriage) and one 1024² shadow atlas read by the level and the bodies (level-to-body shadows).
  That is where the tube cones' ~4-9 ms per carriage is won back. The plan is not written yet.

## Selective shutter blur — owner accepted and merged 2026-09-17

- [x] Blood + rotating gibs default ON at 44.44 ms / 120 px; lab comparison and in-game controls shipped.
  [Wrap-up, controls, evidence and limits](../../docs/dev-notes/2026-09-17-shutter-blur-game/WRAP-UP.md).
- [x] Hidden blur-panel bug fixed: **BLOOD + GIB BLUR** docks bottom-right, clear of Dynamite / Gib; H toggles visibility.
- [ ] Quiet-machine combined blur cost measurement; prior loaded-machine marginal timings are inconclusive.
- [ ] Investigate first-use gib-material compile hitch and in-app-browser GPU loss during warm-up; Chrome boots successfully.
- [x] **Boot stuck on "compiling pipelines" then WebGPU device lost — root-caused and fixed 2026-09-18** (uncommitted on
  `claude/webgpu-shader-compile-timeout-a59a9d`). NOT machine state: the march pipelines cost 75-100 s to compile whenever the
  OS-level Metal shader cache is cold, which is after ANY march WGSL edit (measured by changing one `smin` constant: `drawOnce`
  1.8 s cached -> 80-101 s cold, main thread blocked in `createShaderModule`). The warm-up built them SYNCHRONOUSLY in
  `drawOnce`; headed Chrome's GPU watchdog killed the GPU process mid-stall (Crashpad: gpu-process, `gpu_watchdog_thread.cc`),
  so the compile never finished, never cached, and every reload failed until a headless run filled the cache. Fix: the warm-up
  awaits `sdfLayer.precompilePasses` (async pipeline creation, `PRECOMPILE_COLD_PASS_TIMEOUT_MS` = 180 s per pass) BEFORE
  `drawOnce`. Headed A/B, cold cache: unfixed = `device-lost` after a 73.8 s blocked `drawOnce`; fixed = 75.8 s idle wait,
  `drawOnce` 1.1 s, gate `ready`. Cached boot unchanged (~2.3 s warm). The in-app-browser GPU loss above is likely the same.
- [x] **Mid-game "freeze after switching slug/pellets" — root-caused and fixed 2026-09-18.** Not the ammo switch: the first
  DISMEMBERMENT of a session (the slug is just what severs first) drew the shared gib/chunk march material — its own ~240 KB
  shader variant that no boot object uses — and three built it SYNCHRONOUSLY mid-game, once per context (gib shutter
  half-float layer, then the march MRT). Measured on a cold Metal cache: a 47.8 s no-frames stall, then a second one. The
  warm-up now adds a throwaway chunk view on the shared material before the async march compile, and
  `gibShutter.precompileSubject` compiles the shutter context. Probe after: zero large sync pipeline creations in play, worst
  frame 187 ms. This is also the old "first-use gib-material compile hitch" item above.
- [ ] Residual 100-190 ms hitches remain on the first slug hit / a later pellet hit (one small pipeline created each) — not
  yet attributed.
- [x] **Cold march compile attributed + cut (2026-09-21):** cost scales with `mapBody` CALL SITES (Metal inlines each). Merged 3
  groups bit-exact (180 s -> ~28 s), then calcNormal taps via one site (-> ~17 s; owner-approved march-hash re-pin, max RGB diff 6e-6).
  [Notes](../../docs/dev-notes/2026-09-21-march-cold-compile/NOTES.md). Rule: never add a `mapBody(` call site.

## Neural upscale (ESPCN family) — flesh 400×300 → 800×600 — 2026-09-11

- [x] Spec approved: `docs/superpowers/specs/2026-09-11-neural-upscale-espcn-design.md`.
  Reopens the 09-08 idea (that pilot was 1.4k params). Stage contract, `sp`/`dc` layouts.
- [x] P1+P2 built (plan `docs/superpowers/plans/2026-09-11-neural-upscale-p1p2.md`): stage, both layouts,
  G1-parity and the G2 capture pipeline — verdicts in `docs/dev-notes/2026-09-11-neural-upscale/`.
- [x] G2 pairs PASS (re-run r4): gate re-scoped to linear-depth registration — marches aligned at (0.0002, 0.003) px;
  colour and centroid checks were misreading aliasing. 60 pairs, 559 MB in /tmp (regenerable) — `g2-pairs.md`.
- [-] G1 cost bench (plan Task 6) DEFERRED 2026-09-11 (owner: machine under load; quality first, optimize after).
- [x] P3 spec `docs/superpowers/specs/2026-09-11-neural-upscale-p3-training-design.md`; plans p3a–p3d + contracts in `docs/superpowers/plans/`.
- [x] P3a capture v2 built — smoke 24 pairs OK (`p3a-capture.md`). Owner: run the full ~1,000-pair capture (runbook in the plan).
- [x] P3c in-game loader: `?upscale=trained&upscalemodel=<name>`, U key A/B, G3 parity script — smoke **PASS** (`sp 1.71e-3` ≤ `2e-3`) once the fixture moved to seed 1, the G1-reference seed. The twin's `f16round` now rounds half-to-even (a correctness fix; it moved no number — this workload hits no ties). G1 parity re-run PASS on all 7 configs. `p3c-ingame.md`.
- [x] P3d pre-flight PASS on the 60 smoke pairs: train, G3, pull round trip, dashboard, in-game smoke (`p3-preflight.md`).
- [x] OWNER VERDICT 2026-09-12: **worth it** — playtested in-game, stable 30 fps, "smooth and details are not bad".
  All six runs passed G4 (best s32-rgbd 0.0233 vs bicubic 0.0284, nearest 0.0314, native 0.0141) for $2.21 of pod time.
- [x] LOCAL GRID 2026-09-12 (MacBook Air, 20k steps each): s32-rgbd best **0.02289** (G3 PASS, staged in
  `.upscale-models/s32-rgbd-best`; `?upscale=trained&upscalemodel=s32-rgbd-best`). Steps are spent (every run
  peaked by 16k); width is not (s8→s16→s32 = 0.0248→0.0238→0.0232); depth input buys nothing. Pod deleted.
  Assessment + next steps: `docs/dev-notes/2026-09-12-upscaler-next-steps.md` (Obsidian copy in Research/).
- [x] S64 GRID WITH NORMALS + FLIPS + 9-CHARACTER ROSTER (2026-09-12) — DONE, best **s64d-rgbn 0.0145** vs bicubic 0.0191 on v3
  (normals + width stack; 3rd layer > 2× width; depth useless; edge band is where normals pay). Results §6 of the
  next-steps note. **Runtime normals LANDED same day** (renderer-level MRT around the march, second attachment
  for `?upscale` boots only; `dc` layout refused at 64 wide — 17 sampled textures): `v3-s64d-rgbn-best` loads
  in-game (`?upscale=trained&upscalemodel=v3-s64d-rgbn-best`), compile smoke PASS on all configs, G3 PASS 6e-7.
  Trained-smoke GPU-vs-twin sits at 3–5e-3 vs the 2e-3 bar for EVERY s64 model incl. the no-normals one — f16
  accumulation at 64 wide, bar unchanged, owner's call (p3c-ingame.md). Fields + stage stack was tried and
  REVERTED the same evening (owner: "looks bad" — comb artifacts sharpened; needs a fields-on retrain first). Built: `s64`/`s64d` ladder in py+ts;
  `rgbn`/`rgbdn` input sets (Python side; TS twin + runtime MRT normals still TODO before an rgbn model can ship
  in-game); flip augmentation in `CropSampler` (vector-aware); march debug mode 9 = world normals,
  `__sdfGameDebug.readMarchNormals()`, capture writes view-space `normal.npy` (contracts §1). Smoke v3 6 pairs OK
  (unit normals, hit mask identical, 7.7 s/pair). Roster: zombie goblin soldier + bonewalker clown cyberdemon
  female gnasher minotaur (the other lab bodies fail to spawn: no motion joints). Launch: `.lab-tmp/grid-s64.sh`.
- [x] COST BENCH (the deferred P1 Task 6): upscale legs added to `scripts/sdf-game-bench.mjs`
  (`march-half`, `upscale-s8`, `upscale-s32`, `upscale-s32-rgbd`); clean 3-repeat run in `/tmp/sdf-game-bench-upscale-clean`.
- [x] **SHIPPED 2026-09-12: s32-rgbd + CAS sharpen 0.5 is the default boot** (`public/assets/lab/upscale/
  s32-rgbd-best.json`; `?upscale=0` = native). s64 REJECTED (6x compute, no visible gain). VHS 'blud' retuned
  (intensity 0.81, blur 0.17). Unsharp mode tried, left off. Decisions: next-steps note §8.
  FOLLOW-UP: `scripts/sdf-game-bench.mjs` `baseline` leg pins `setUpscale(null)` and is no longer ship truth —
  add a ship leg that loads the tracked asset before trusting any new baseline number.
- [x] RUN 3 DONE (2026-09-12): t24/t16 dilated ladder, reparam, gradient weight 1.0 — ALL within ±1 % of s32-rgbn
  (0.0157–0.0164). The s32 cost class is saturated on L1; t16-rgbn (half cost, −3 %) is the cheap-tier candidate.
  Next quality step = full-res procedural detail channels (demodulation) + a look metric, not net shape. Note §12.
- [x] WOUND MEAT DETAIL (2026-09-12): soldier wound band gets clots / striation / crevice / shattered glints
  (march.wgsl.ts soldierWound block), uniform `meatCfg` + wound-panel MEAT group (4 sliders); march param count
  re-pinned 99 → 100. Owner look pending (Chrome lost WebGPU under the training load — relaunch).
- [x] **RUN 4 — FULL-RES RELIEF (radiance demodulation) — DONE 2026-09-13, head KEPT.** Controlled pair on v3.1
  (652/57 pairs): s32-rgbn-head-int2 **0.01443** vs control 0.01474 (2–3 % on every region, inside noise); t16-head
  0.01505. Owner look: "subtle, not a regression" → keep. G3 PASS 7e-7; trained-smoke head 3.0e-3 (control 1.5e-3),
  the head's f16 pass, bar unchanged. Staged `.upscale-models/r4-*` (`?upscale=trained&upscalemodel=r4-s32-rgbn-head-int2`).
  Results + reading: next-steps note §13. NEXT CANDIDATES (Obsidian `Research/2026-09-13-upscaler-sample-the-surface-
  not-the-march.md`): one-step SDF refinement at output res → same head; meat/albedo through the anchor channel;
  temporal via anchor MVs (shared with shutter motion blur — build blur conventionally first).
- [x] **RUN 5 — ONE-STEP SDF REFINEMENT AT OUTPUT RES — DONE 2026-09-13; QUALITY WIN, COST TOO HIGH AS BUILT.**
  Spec `docs/superpowers/specs/2026-09-13-neural-upscale-run5-sdf-refine-design.md`, plan + log
  `docs/superpowers/plans/2026-09-13-neural-upscale-run5-sdf-refine.md`. Controlled pair on v3.2 (748 pairs):
  refine head **0.01112** vs control 0.01455 (−24 % overall, −32 % face; native 0.00905). Gate 2 (owner): "definitely
  the best looking, especially at medium distance" — but frame +23 % (room 1) / +45 % (room 2); `sdf:refine` 6–11 ms.
  Staged `.upscale-models/r5-*` (`?upscale=trained&upscalemodel=r5-s32-rgbn-headr-int2`). Results §14 of the
  next-steps note. Gates: refine-smoke, refine-check, march-hash (fields-off canonical a8ab4efa), G3 9e-7.
- [x] **RUN 5b — refine gating + graceful degradation + slim twin tail — DONE 2026-09-13, GATE MET.** refine_drop
  retrain 0.01118 (refine on) / 0.01511 (off); slim tail −7…14 % of the pass; band gating (standing bodies, 1.5–3.5 m,
  hysteresis; dead never refines in either cull mode; corpse bake hides the twin); body-ownership early-out (key in
  the normal attachment'"'"'s alpha). Clean bench: 5b slim+band 21.3/24.3 ms vs control 21.9/22.2 (−3 %/+9 %); open band
  30 ms. §15. Owner: "at medium lgtm" → ships as the **high** graphics setting.
- [x] **DEFAULT-MODEL BENCH — DONE:** t16-rgb (v3.2, 0.0154; no normals, no head) 19.0/18.7 ms vs ship s32-rgbd 19.5/20.4
  vs r5-head 21.9/22.2. Owner: **t16-rgb is the new default**.
- [~] **SHIP: t16-rgb default + `graphics=high` (5b refine head) — in flight.** Track both exports under
  `public/assets/lab/upscale/`, boot by setting (`?graphics=high` / `__sdfGame.setGraphics`), keep CAS 0.5; bench
  `upscale-ship` leg points at the new default. Then merge to main.
- [x] **BOOT/MID-GAME FREEZE — FIXED 2026-09-13** (e71cee3d…3c1480f1): `SdfLayer.precompilePasses` compiles every
  twin layer in its own target+MRT (gated on the pass's own enable flag; 8 s race per compile) plus the private
  fullscreen passes, `UpscaleStage.precompile` every net pass incl. sharpen; `[warm]` log now counts them. First
  refined frame 21 → 6 ms in the headless check. `flashAge`/`bounceSpotGain` hoisted; a `drawReady` gate closes the
  rest of the TDZ class (the draw callback was armed ~4700 lines before boot finished). Boot warm-up 1.0 → 1.9 s.
- [ ] **SHELL-HULL TWIN SHADER IS BROKEN** (pre-existing, found by the warm-up work): `unresolved value 'woundBound'`
  in its `mapBody` call — turning the shell pass on yields a failed pipeline (and hung `compileAsync` before the
  race). Own ticket; until fixed, off-at-boot passes are not warmed and would stall once if switched on mid-session.
- [ ] **MERGED CROWD MARCH — HIGH PRIORITY AFTER RUN 5b (owner 2026-09-13: crowds are the game; gibs would
  otherwise be an explosion of marched instances).** One union field, one ray per pixel. Split by what varies:
  per TYPE (shared by all zombies): face sheet, segment-volume atlas, rest prim template, material/lighting knobs;
  per INSTANCE (a record in a storage buffer): pose/bone transforms, wounds + severed flags, melt/flash, variant,
  placement. Prim rows: first keep CPU posing and share one tall atlas with per-instance row ranges; later pose on
  the GPU from the type template. Tile list (`?tiles-playtest`) becomes the per-pixel instance/cluster index. One
  material per type; gibs become instances; the refine becomes a fullscreen pass (no twins, no Task E).
  Hand-off brief for a fresh session: `docs/superpowers/specs/2026-09-13-merged-crowd-march-brief.md` (Obsidian
  copy in Planning/). Design + stage (a) plan written 2026-09-13 (autonomous session; decisions D1–D10 need owner
  ratification): spec `docs/superpowers/specs/2026-09-13-merged-crowd-march-design.md`, plan
  `docs/superpowers/plans/2026-09-13-merged-crowd-march-stage-a.md` (8 tasks: baselines → records → one-slot
  kernel [hash gate] → CrowdType → `?crowd=1` → parity + crowd bench → default flip). D1–D10 ratified by owner
  2026-09-13. D1–D10 ratified by owner 2026-09-13. **Stage (a) 0–7f + stage a-2 landed** (a-1 records/one-slot kernel,
  a-2 CrowdType/`?crowd=1`, 7b parity gate, 7d slot table + frame guard, 7f spread spawns; a-2 quad dispatch
  `b3ee7742`: one full-screen quad per type, tile-sphere entry, empty-tile discard, `?crowddispatch=quad|boxes`,
  default quad). Canonical per-body hash `a8ab4e…` unchanged; quad/boxes parity PASS. **Stage a-2 (2) knee
  (2026-09-14, `## Stage a-2 (2)`):** the quad removes the duplicate-trace growth (cost per visible body flat
  ~7–8.5 ms over 5→17 visible; 2.18x total 2→8 vs the boxes' 13.68x in 7f) but paid a fixed full-screen cost —
  at 2 bodies the boxes' walk (12.26 ms) beat the quad's (41.12 ms, 3.4x). **Stage a-2 (3) — union screen-rect
  quad (2026-09-14, `## Stage a-2 (3)`, code `1c68162f`):** each type's quad now rasterises the CPU-computed
  union NDC rect of its visible instances (`crowdScreenRect`, one LIT tile of margin; full screen if an inflated
  corner is behind the eye; meshes hidden if none visible), shared by the lit material and its depth-pre twin;
  `info()` reports `rect`/`rectFrac`. Parity quad+boxes PASS with every gated line identical to a-2 (1). The
  low-`n` fixed cost is **gone**: n=2 walk quad 0.99–1.23× boxes (was 3.4×), quad ≤ per-body in rooms 1–2, n=8
  overall 69.64 ≤ the a-2 (2) 92.99, 16 completes at 132.38. But `rectFrac` is already 1.00 from n=8 up (the
  rect has nothing left to give at high `n` — the cost is the flat per-body slope over a screen-bound quad),
  **n=20 aborts the frame guard (probe never answered in 60 s) and 24 was not attempted.**
  **Distance-crowd bench (2026-09-14, `## Distance crowd` in the dev note):** the a-3 bar was re-measured on the
  scene the game actually shows — the player in room 1's near corner down the 11 m diagonal, a 0.9 m grid of
  bodies in the far-half 3.5 x 7 m strip (~6.3 m mean camera distance), camera pinned (`holdPlayer`) and
  wanderers frozen. Sweep 8/12/16/20/24 at scales 1.0 and 0.5: **every row completed, including 24 at ship
  scale** (`sdf:march` 30.20 ms overall / 30.33 walk, fenced 36.42 ms; `rectFrac` 0.50, `clampedTiles` 0),
  and **crowd-quad beat per-body at every completed n at both scales** (total march 0.35–0.63x at 1.0, 0.79–0.84x
  at 0.5; per-visible-body 0.54–0.68x at 1.0, tie at n=8 0.5). **RECOMMENDATION: FLIP THE DEFAULT (Task 8) —
  quad dispatch on, per-body behind a flag.** Both flip conditions hold. Remaining non-blocking gap: the 48-body
  `tile-binning-submit < 1 ms` bar is untested (48 bodies at 0.9 m fit no region in this level; a
  longer-sightline space is future work). Plan
  `docs/superpowers/plans/2026-09-14-merged-crowd-march-stage-a2-tile-quads.md`.
  **DEFAULT = CROWD MARCH, BOXES DISPATCH (2026-09-15).** The revert below rested on a bench whose legs
  fought different fights (`setCrowd` mid-session respawns the cast; fixed in `sdf-game-bench.mjs`). On matched
  fights the crowd march with the instanced-box dispatch beats per-body on the owner's real room-1 recording
  (frame p50 17.3/15.4 vs 19.8/19.2 ms) and keeps the 8..24-body wins; the one-screen quad does not (20.3/20.2)
  because of raster footprint no exact lever removed (`docs/dev-notes/2026-09-14-crowd-firefight-cost.md`).
  `?crowd=0` opts out; `?crowddispatch=quad` keeps the quad reachable. Canonical hashes: default (boxes)
  `0b84c119…`, `MARCH_HASH_CROWD=1` quad `a350361d…`, `MARCH_HASH_PERBODY=1` `a8ab4efa…`. Next test of the
  crowd: the owner's WIP branch with dynamite and an 8–10 zombie room.

  **DEFAULT REVERTED TO PER-BODY (2026-09-14 evening).** The equal-workload bench on the owner's 56 s
  room-1 recording (`BENCH_DEMO`, both legs replay the same fight) is a wash overall and the crowd quad
  loses the fire-heavy third by ~15 ms (three overlapping type quads cover 45–81 % of the screen each);
  its wins are 8..24-body scenes that ordinary rooms do not hold yet. `?crowd=1` opts in; canonical
  hashes: default per-body `a8ab4efa…`, `MARCH_HASH_CROWD=1` crowd `a350361d…`. Two crowd bugs fixed on
  the way (baked corpses kept marching, 87ca510c; full-screen quad for a near-plane-straddling body,
  dc4a7a4c). Next lever: per-instance rects / a shared union quad. See `## Flip decision bench` in
  `docs/dev-notes/2026-09-13-merged-crowd-march-stage-a.md`.

  **TASK 8 DEFAULT FLIP LANDED (2026-09-14, task-8 commit `the merged crowd march is the default; ?crowd=0
  opts out`):** the merged crowd march (quad
  dispatch, tile list on) is the SHIPPED default — a flagless boot attaches every actor to its character type
  and draws one union field per type. `?crowd=0` (or `__sdfGame.setCrowd(false)`) opts out to the per-body
  path; `?crowd=1` is accepted as a no-op. `crowdInfo()` reports `{ on, default: true, flag: 'crowd=0' | null,
  fallbackReason, tilesOn, dispatch, types }`. New canonical march hash (crowd quad, tiles on)
  `a350361d6a223946a4cb8aac9bc2a3a70ee15bfd` (wounded `07f60ecf…`); the per-body hash
  `a8ab4efac15fc0376c3e4e05420f13e34d1511bd` is unchanged and reachable in one self-checking command via
  `MARCH_HASH_PERBODY=1 node scripts/march-hash.mjs`. **Crowd tiles are mandatory:** the per-type
  `ComputeTileBinding` always bins and the draw fn stamps `tileCfg.x = 1`, independent of the per-body
  `?tiles-playtest` switch (the old cross-coupling let a ship-defaults `setTiles(false)` silently pin the
  crowd to the slow cluster walk). **Compatibility rule:** `?refine=1` or the cone pass forces the boot
  per-body (the refine twins/cone read per-body state the instance record does not carry), warns once
  (`[crowd] refine/cone twins are not supported under the crowd march (stage 3); falling back to per-body for
  this boot`), and records the reason in `crowdInfo().fallbackReason`. Flip bench rooms 1–2
  (`BENCH_LEGS=baseline,crowd-off`, `BENCH_PASSES=1`, `BENCH_REPEATS=1`): `sdf:march` room1 13.41 (crowd) vs
  66.61 (per-body); room2 33.59 vs 37.63 — crowd ≤ per-body in both. **What remains:** stage 3 (refine as one
  fullscreen record-reading pass; delete the REFINE_LAYER twins), stage 4 (gibs as a chunk/slot type, corpse
  bake for every character), the 48-body `tile-binning-submit < 1 ms` bar (needs a longer-sightline scene; no
  region in this level holds 48 at 0.9 m), and the per-instance `segVolumeMeta` gap (bone-cull 'segment'
  falls back to 'cluster' for attached views).

  **Determinism gate PASSES (2026-09-14, demo-recorder stage 1)** — the reason the fire/gib
  crowd-vs-per-body verdict was held ("the two legs shot different fights") is fixed.
  `BENCH_QUERY='seed=4242'` + the bench's `?simidle=1` boot make the scripted scenario play
  the same fight every run: `census-diff.mjs` exit 0 across 3 repeats with the census AND the
  frame hash identical, on a loaded machine. Re-run the flip's fire/gib legs with that query
  before merging the flip. See `docs/dev-notes/2026-09-14-demo-recorder.md`.
- [ ] **BAKED MESH LOD (plan 2026-09-14):** `docs/superpowers/plans/2026-09-14-baked-mesh-lod.md` — L1 textured bake (rest-anchor + aux vertex attrs, per-pixel detail/mottle/meat/gloss; the "untextured smooth corpse" fix), L2 corpse bake for every character, L3 distance LOD (per-type segment bake shared by all instances, posed per frame, hysteretic band; removes far bodies from the march). Owner 2026-09-14: distant crowds are the real crowd case.
- [ ] **CORPSE BAKE FOR EVERY CHARACTER:** `corpseBakeEligible` is soldier-only (`profile.name === 'soldier'` +
  collapse settled), so dead zombies keep marching at full cost. Extending eligibility to any settled actor is
  mostly the flag (the bake rejects on overflow and falls back). Independent of the upscaler.
- [ ] P4 (brainstormed, spec pending) — **read `docs/dev-notes/2026-09-12-visual-direction-handoff.md` first**:
  upscaler as an AESTHETIC tool (90s pre-rendered CG, soft ray-traced, characters only, normals + adversarial loss),
  blood overhaul (conventional rendering FIRST — narrow-range filter, refraction, volume — then learn it cheap),
  gibs parked pending the prebaked-mesh rework. Cost bench (P1 Task 6) still deferred.
- [ ] P3 plain-language overview for the owner: `docs/superpowers/plans/2026-09-11-neural-upscale-p3-overview.md`
  (copy into Obsidian `Claude Notes/Research/` once macOS stops blocking writes to ~/Documents). Nothing executed yet; dispatch order: p3a/p3b/p3c parallel, then p3d.

## Raymarch — Claybook cheap wins — 2026-09-09

- [x] Last-step SECANT accept in `MARCH_BODY` (Claybook GDC slide 25), behind
  `perfCfg.w` — 0 = off, bit-identical to the old march. `?laststep=K` on the game and
  bench pages, `__sdfGame.setLastStep(K)`. A/B (`BENCH_LEGS=baseline` + prelude):
  room 1 11.92 → 10.17 ms; rooms 2-4 inside repeat spread. Close-up pair looked identical.
- [x] Wound soft shadow uses iq's TRIANGULATED coverage (slide 39), same 14 samples.
- [x] Ships ON: `GAME_LAST_STEP = 4` in `game-main.ts`; `?laststep=0` restores the old march.
- [-] Per-frame narrow-band VOLUME bake of heavy bodies (their core trick) judged not
  worth a spike. Notes: `Claude Notes/Research/2026-09-09-claybook-gdc-sdf-techniques.md`.

## Current focus

> **Session start: read
> [docs/dev-notes/2026-09-10-PASSOFF-3.md](../../docs/dev-notes/2026-09-10-PASSOFF-3.md) first**
> (latest: R1 shipped, then TWO temporal ideas built and killed — held-row
> reprojection and accumulation-as-reconstruction — plus the per-object motion-blur
> idea that was then unspecced (blood/gib shutter blur is now accepted and merged;
> see the [wrap-up](../../docs/dev-notes/2026-09-17-shutter-blur-game/WRAP-UP.md)), and the open items). Then
> [docs/dev-notes/2026-09-10-PASSOFF-2.md](../../docs/dev-notes/2026-09-10-PASSOFF-2.md)**
> (R1 and what it unlocked). Then
> [docs/dev-notes/2026-09-10-PASSOFF.md](../../docs/dev-notes/2026-09-10-PASSOFF.md) —
> the earlier session's, still correct except that its NEXT-ACTION ORDER is done
> (its item 1 was R1). Both carry the CURRENT vs HISTORICAL doc map and the traps.
> Everything below is the detail behind them.

> **THE MARCH'S CHEAP TEMPORAL LEVER IS ALREADY BANKED — DO NOT REBUILD IT.**
> Temporal START (start the ray from last frame's reprojected hit depth, margin
> 0.25 m) SHIPS, owner-passed, `?tstart=0` to disable: room-4 march p50 17.4 → 7.3
> ms pre-gate, 14.9 → 11.3 with the own-body gate. C2's half-rate per-pixel
> reprojection is built and VERIFIED (raw hold lags dx=+21 px, reproject dx=0) and
> retired to a toggle. What remains is ONE thing: the held rows of a DEEPER
> interlace get no reprojection. Scoped experiment, first change and the numeric
> acceptance test (dx ≈ 0 at nf=3) are in
> [docs/dev-notes/2026-09-10-temporal-reprojection-NEXT-SESSION.md](../../docs/dev-notes/2026-09-10-temporal-reprojection-NEXT-SESSION.md)
> §"SCOPED — 2026-09-10, session 2".

> **HELD-ROW REPROJECTION: BUILT, MEASURED, AND REJECTED — DO NOT RE-DERIVE IT.**
> Worse, the close-up that sold it: at the owner's REAL viewing range (body at
> 4 m, walking-speed strafe) the reprojection does not move h/3 toward h/2 AT ALL
> (h/2-vs-h/3 is 6.00 levels with it off, 6.17 with it on). It works only when a
> body fills the frame (at 0.7 m, h/3 vs a same-pose ground truth: 15.53 → 9.25,
> −40%), because parallax scales as 1/distance and the reprojection is
> HORIZONTAL-only by design. The owner's verdict: "it looks exactly the same."
> The residual at range is the ROW STRUCTURE (two rows in three are other
> INSTANTS), which is also what "the lines are way too distracting at 3 and 4"
> meant all along. CONSEQUENCE: the motion-vector follow-up inherits the same
> ceiling — do not build it expecting deeper interlace. Code: `main` @ fc7c70c7
> (inert, OFF), branch `held-row-reproj` @ 81a87262 (wiring + rig), unmerged.
> **TEMPORAL ACCUMULATION — PROCEEDING (owner: "some ghosting is not a big deal
> since it adds to the degraded CRT look").** The cost side is measured: a
> **half-scale march (`setSdfScale(0.5)`, a quarter of the marched pixels) is
> worth `sdf:march` 8.18 → 4.12 ms and the fenced frame 16.64 → 8.51 ms — ~8 ms of
> a 16.6 ms frame**, the best single lever measured this session. Below 0.5 there
> is nothing left (0.35 buys 0.2 ms of frame). Bench legs `sdfscale-0.75/0.5/0.35`.
> THE OWNER LOOKED: **`setSdfScale(0.5)` alone is "too pixelated and aliased"**, so
> the RECONSTRUCTION is the point of the exercise, not a nicety. PLAN:
> [docs/superpowers/plans/2026-09-10-temporal-accumulation.md](../../docs/superpowers/plans/2026-09-10-temporal-accumulation.md).
> Its design rests on three verified facts — the march target IS `sdfScale`'d; the
> composite ALREADY nearest-upsamples it at output res; and the level must stay
> CRISP (so the accumulation is FLESH-ONLY, before the composite, never of the
> composited result). The accumulation must be at OUTPUT resolution: into the
> low-res grid it is only a blur, and the JITTER — which changes which low-res
> texel each output pixel reads — is what turns it into supersampling.
> **GATE 1 PASSED (2026-09-10).** Implemented (OFF by default; turning it on turns
> the field weave off). Still-camera convergence against a converged FULL-SCALE
> accumulation: **5.818 → 0.347 mean |Δ| levels, settling inside the 17-frame window
> α=0.25 predicts** — the reconstruction works. The metric matters: against the
> UNJITTERED scale-1.0 render it reads as a catastrophic regression, because that
> render is one aliased sample and removing aliasing must look "further away"; a
> converged accumulation is the fair reference. A nearest reconstruction cannot work
> (a sub-pixel jitter becomes a two-pixel texel flip; the tell was that sharpness was
> UNCHANGED) — it is bilinear now. Resolve cost 0.05 ms against the 4.06 ms the
> march gives up. **NEXT: a clean cost run on an idle machine, then the owner's eyes
> in MOTION for shimmer** (ghosting is pre-accepted; shimmer is the unshippable one).
> Camera reprojection only, no validity/clamping/object vectors in v1 (ghosting
> pre-accepted by the owner). Frame-hash question DECIDED in
> [docs/dev-notes/2026-09-10-temporal-accumulation-frame-hash-DECISION.md](../../docs/dev-notes/2026-09-10-temporal-accumulation-frame-hash-DECISION.md)
> (keep every layer and ADD the accumulated one; the accumulator must be
> resettable and epoch-labelled; the gate is a sequence comparison from an epoch;
> the jitter must NOT be frozen by demoHold).

> **THE MARCH'S PIXEL-WASTE METRIC IS BROKEN, AND THAT IS THE FIRST THING TO
> FIX.** `__sdfGame.occupancy()` returns BEFORE the discard, so inside overlapping
> proxy boxes the giving-up fragment wins the depth test and reports "no flesh":
> room 4 read 29,588 marched pixels and ZERO hits, with 1.0 mean steps on the miss
> rays. Rooms with 3 bodies therefore price nothing. Rig:
> `scripts/sdf-march-occupancy.sh`; write-up in PASSOFF-2 §2.1. Fix the reader
> (post-discard hit flag) before trusting any pixel-waste number.

> **THE MARCH'S STEP AXIS IS EXHAUSTED — measure before levering.** Every step
> lever is banked (plain sphere tracing at omega 1.0, wound step 1.0, the secant
> last step, footprint AA) or owner-observed dead (over-relaxation → box washes;
> the quarter-res depth prepass → visible geometry deletion, reverted the same
> day; the cone pre-pass; deeper interlace). The missing measurement is a
> per-pixel STEP-COUNT HISTOGRAM. See PASSOFF-2 §2.1.


### 2026-09-10 — R1 SHIPPED: the gather is 10–32× faster

**DONE, VERIFIED, BENCHED.** `compute:probe-gather` **4.00 → 0.18 ms** (room 4)
and **4.87 → 0.15 ms** (room 3). The pass used to run one thread per PROBE (400
threads = ~7 workgroups of 64, ~35% of one wave, no latency hiding) and measured
near-perfectly LINEAR in ray count, i.e. unshareable per-ray work executed
serially. It now runs one thread per (probe, ray) — 200 workgroups at 32 rays —
with a workgroup-local reduction folded by each probe's lane 0. Labelled GPU
total **−2.1 to −2.5 ms/frame**. Evidence, tables and the full trail:
[docs/dev-notes/2026-09-10-r1-gather-dispatch-implemented/](../../docs/dev-notes/2026-09-10-r1-gather-dispatch-implemented/README.md).

**EQUIVALENCE IS PROVEN, NOT ASSERTED.** Against the pre-R1 build (`49fb77ee`,
worktree) in identical conditions: the dynamic probe layer differs by **at most
one ulp (5.96e-8) at every ray count**, the hit structure is identical
(non-zero float counts equal at all 11 sweep points), and **`rays=1` is
BIT-IDENTICAL** — which, because that output depends on the whole capsule/box/
light set, also certifies the two boots fed the gather byte-identical inputs.

**READ BEFORE ACTING ON THE OLD ORDER.** R2's target was ~56% of 4 ms; the pass
is 0.18 ms now, so R2 is worth ~0.1 ms — a poor trade, exactly as the design
predicted. Cadence 2→4 was −5.2% at 4 ms and is ~0.2% of the frame now; the
owner's look call should be made on the LOOK alone.

**OPEN AND UNEXPLAINED: `sdf:march` reads 1.2–1.5 ms HIGHER** in four R1 runs
across two rooms. Most of it is a pass-boundary move (the frame's unlabelled gap
shrinks by about the same amount), but the residual is not explained, and the
control that would settle it must gate the gather at the SOURCE: `setProbeRays(0)`
does NOT work as a gather-off control (with no rays the march row collapses to
~0 ms and the gap balloons to 11–12 ms).

**NEW SEAMS — `?dynblend` / `?dynfall`** (+ `__sdfGame.setProbeBlend` /
`setProbeFall`), both pinned in the bench reset block. Set BOTH to 1 for a
history-free gather: without them no cross-run A/B of the gather is a measurement
at all (two boots of ONE build disagree, because the afterglow depends on how many
frames the run dispatched before the read). `?dynblend=1` alone is not enough —
the rate is `lumNew > lumPrev ? blend : fall`.

**GATES.** `scripts/sdf-gather-dispatch-check.sh` measures it (in-page FNV over
the f32 bit patterns + the raw buffer; `--diff A B` compares two saved runs with
NO browser). vitest pins the barrier shape (exactly one, top-level, unreachable
behind any guard), the ABSENCE of a count guard in the kernel, the power-of-two
`threadsPerProbe` that keeps a probe's ray group inside one workgroup, and the
module-scope workgroup declarations in the GENERATED WGSL, not just the source.

### 2026-09-10 — R1's consequence: the gather is now a QUALITY knob

**THE GATHER IS NO LONGER A BUDGET LINE.** At 0.15–0.39 ms, the light count
(1/2/4 caps) and the ray count (16/32/64) are inside the instrument's own
resolution: six bench legs came back non-monotonic and all stayed under 0.39 ms
(new legs `probe-lights1/2/4`, `probe-rays16/64` in `scripts/sdf-game-bench.mjs`).
The defensible claim is the BOUND, not a slope. **Consequence: more lights, more
rays and more frequent gathers are now affordable, and R2 is not.**

**TRACERS: MEASURED, RAISED TO gain 6 / slots 4, THEN REVERTED TO 2 / 2 — same
day, 2026-09-10.** The raise was on a real measurement (one boot, one frozen
volley, noise floor 284 px with ZERO above 2 levels: the shipped defaults changed
1,796 pixels by >2 levels, gain 6/slots 4 changed 369,088 = 76.9%); the REVERT is
on the owner's look, and its reason is a limitation of the rig rather than of the
plumbing — **the rig freezes the volley, i.e. it measures the STEADY STATE**, while
in play the light moves and the afterglow ramps over ~4 frames; and **in the room
you shoot FROM the muzzle flash is already lighting it**, so a faint second light
is not what you would notice. The plumbing is proven (the light reaches the
probes; the layer responds exactly linearly, 0.5338/gain-unit per 2 tracers; the
light count is exactly what the cap implies). **Tracer lights would earn their
keep in a room you are NOT in, where nothing competes with them** — revisit
alongside the multi-room work below, and turn the SLOT CAP first (the bigger of
the two levers: 1,796 → 207,929 pixels at shipped gain).
[docs/dev-notes/2026-09-10-tracer-light-visibility/](../../docs/dev-notes/2026-09-10-tracer-light-visibility/README.md)
(evidence, before/after images in `shots/`, and the three rig traps).
Rig: `scripts/sdf-game-tracer-light-check.sh`.

**NEXT (sketched, NOT scheduled): LIGHT ANOTHER ROOM.** Owner wants it "at some
point... maybe some kind of basic is it in the line of sight algorithm". Sketch
with what already exists (the `TUNNELS` room graph via `accentRoomsFor`, the
per-room light list `levelSceneLights`, per-room grids, `segmentHitsBox` as the
LOS primitive) and the one hard constraint — **a `probeDyn` storage node is bound
at material creation and CANNOT be rebound**, so each receiving room needs its own
node at build time:
[docs/dev-notes/2026-09-10-multi-room-dynamic-light-SKETCH.md](../../docs/dev-notes/2026-09-10-multi-room-dynamic-light-SKETCH.md).
Cost is no longer the obstacle (0.18 ms per room per gather, after R1).

**AND THE LIMIT THAT MATTERS: the dynamic light is SINGLE-ROOM BY CONSTRUCTION.**
Shooting INTO another room lights nothing, and no gain value changes that: the
tracer is dropped from the light list outside the gather's room + 1.5 m
(`tracer-lights.ts`), the probes being lit are the PLAYER'S room's
(`dynRoom = enclosureKeyAt(player.pos)`), and there is exactly ONE 400-probe
dynamic layer bound into the level lighting (`game-main.ts` ~2107, ~2255). The
muzzle flash has the same gate — which is the giveaway that this is the
architecture, not the tracer feature. Doing it for real needs a layer per lit
room, a gather per room with a light, and per-room material binding; the GPU time
is small (0.18 ms/room) and the bookkeeping is the work. Also note the rig above
measures an UPPER BOUND (frozen volley = the steady state); in play the light
moves and the afterglow ramps over ~4 frames.


### 2026-09-10 — perf session: gather −33%, a measured split, two levers closed

**BOTH BRANCHES ARE MERGED INTO `main`** — `claude/sdf-march-perf-518bcc`
(`a76978fa`) and `claude/determinism-stage1` (`d3a8cdb7`). Nothing is left to
merge; continue on `main` rather than resurrecting a branch. Working tree clean.
Cadence follow-up `f845c71b`: `probeGatherRate` 2→4 is worth **~5% (room 3)**,
superseding the handoff's "VOID, needs one re-run". Handoff:
[docs/dev-notes/2026-09-10-perf-session-handoff.md](../../docs/dev-notes/2026-09-10-perf-session-handoff.md).

**SHIPPED AND MEASURED — probe gather −33%.** `compute:probe-gather` went
**7.19 → 4.85 ms** (room 3) and **6.02 → 3.99** (room 4), with non-overlapping
per-leg ranges and 19%/23% repeat spread. Three exact optimisations: a
bounding-sphere cull with a `tMax` bound in `kdHitCapsule`, an any-hit
`kdCapsuleBlocks` bounded by the light distance replacing the full nearest search
the shadow path ran per light per ray, and testing the ≤16 boxes before the ~200
capsules in `kdShadowed`. Equivalence is PROVEN against an independent reference
in `probe-dynamic-cull.test.ts`, not asserted.

**MEASURED — the gather's cost split, which was previously a model.** With
diagnostic seams (`?dynrays=0` = no ray work, `?dynlights=0` = primary rays
only): primary **2.15 / 1.82 ms**, per-light shadow **2.84 / 2.26 ms** =
**57% / 55%**. So the shadow share is real, and R2 (sample the shadow map the
frame already rasterises instead of sweeping analytically) targets ~56% of it.

**READ THIS BEFORE QUOTING THE GATHER.** It runs every OTHER frame
(`probeGatherRate = 2`), so its amortised cost is **~2 ms/frame**, not the 4–5 ms
the pass row shows. The pass row prices ONE gather and is invariant to cadence by
construction. Only `sdf:march` (6.7–9.7 ms, no cadence) is a true per-frame row.

**CLOSED — do not re-open:**
- **Cone pre-pass: DO NOT SHIP.** The documented −22% does not reproduce
  (`sdf:march` is *higher* with it on); `TASKS.md` X1.14 already measured 0.4%
  and X1.15 says the occluder hull supersedes it. Enabling it also reproduces a
  CPU submission stall (`gpu:idle` 15–20 ms, negative harness gap) in two
  independent runs.
- **Step budget / miss-pixel 96-step tail: DEAD.** A 6× cut produces NO
  monotonic trend in `sdf:march`, reproducing the 2026-08-31 finding on the
  interlace config. Per-step is not the axis.
- **The cone's −22% in `sdf-layer.ts:220-238` is stale doc-rot** (predates the
  occluder hull).

**FIXED + GATED (both were MY bugs, both owner-visible):**
- Harness legs reset: new probe seams were not pinned in the ship-defaults
  block, so a leg leaked into the next rep's baseline. Rule: **any new seam a leg
  can set MUST be pinned in the reset block.**
- `?dynrays` / `?dynlights` booted every unparameterised page with ZERO rays and
  an empty light list (`Number(null) === 0` passed a `>= 0` guard), zeroing the
  dynamic probe layer — characters in the player's room rendered as black
  silhouettes. Fixed and made structural in `webgpu/boot-params.ts`
  (`parseIntParam` reads the RAW string) with `boot-params.test.ts` as the gate.
- **`?tracerlightslots` defaulted to 0, not 2** — the same `Number(null)` class,
  PRE-EXISTING (not from this session), found by auditing all 18 `URLSearchParams`
  reads after the regression rather than by another playtest. Tracer /
  muzzle-streak lights therefore never fed the gather's dynamic light list on a
  bare page, so gunfire contributed no indirect light. The other numeric params
  are safe and were checked individually: `?shadowmap` uses `> 0`, and
  `?laststep` checks `raw === null` — which is the correct pattern, and the one
  `boot-params.ts` generalises. **Lesson: audit the bug CLASS, not the
  instance.** All three wrong-default bugs this session had the same signature —
  a wrong value that reads as a design choice rather than as an error.

**[~] FRAME HASH — BUILT, AND IT ALREADY FAILS USEFULLY (`0ca65f62`, `b04d36e5`).**
`frame-hash.ts` (pure, 22 tests) + `demo-hash.ts` (in-page, 13 tests) +
`frameHash()` / `setDemoHold()` / `demoScenario()` + `scripts/sdf-demo-hash.sh`
(`ab` | `record` | `verify` | `negative`); the bench reports frame-hash drift
beside census drift. Hashes `marchTarget` + the gather's dynamic layer
(target-level), NOT the composited screen.
**Proven:** the readback is bit-stable across no-step re-reads (a mismatch is
never an artefact); **the render sequence IS deterministic** — 24 consecutive
positions aligned across two boots match **23/23 at a one-position offset**, all
digests distinct; the interlaced field's two-value parity alternation is real, so
mixed-parity recordings are REFUSED; and both boots dispatched **exactly 36
gathers**, so the schedule is not the problem.
**Falsified, do not retry:** pinning `frameSeed` during recordings, and anchoring
the dispatch phase (that reset also corrupted the `seedIdle` diagnostic into
negative values — both the reset and the diagnostic are gone).
**[!] LOCALISED: THE ENGINE BOOTS INTO ONE OF TWO STATES.** Per-tile digests over
the 800×300 march target: tiles 0-3, 8, 11 are **BIT-IDENTICAL in every run and
boot** (`1109108741`); only 4,5,6,7,9,10 — the central band where the BODIES are —
vary. The LEVEL renders identically every time. The max stat takes one of exactly
two values (13.3995 or 0.981266, a 13.7× difference: a body lit or not). Two boots
in ONE stored run reuse digests from EARLIER runs, so this is a discrete branch
chosen at boot, not noise — find the BRANCH, not another clock to freeze.
**Excluded, each by measurement:** readback, sim state, field parity, gather seed,
dispatch schedule (36/35/18), gather inputs (byte-identical), camera (identical to
6 dp), VHS (`setVhs(null)` over 4 boots → same 2 digests, same branch-B hash
`3035244172`; VHS runs downstream of the march target and cannot touch it), and the
room-probe worker bake (now gated by a new `roomProbesReady` seam — still
diverges).
**[x] THE PRESENTED FRAME IS HASHED (owner request).** `__sdfGame.presentedShot()`
returns the canvas as base64 PNG; `scripts/lib/demo-presented.mjs` decodes and
digests it; the recorder hashes it every sampled frame and compares it across runs.
New failure path: **"GPU layers MATCH but the presented frame does NOT"** — which
localises a difference to the post chain by elimination. Verified live (800x600,
same nonZeroBytes, different digests `3654678759` vs `465050184`). **8-BIT by
construction**, so sub-LSB differences do not exist here — use it for what the
owner SEES, `frameHash` for what the renderer COMPUTED. **VHS's temporal blend
still blocks a green screen hash** even with `setTimeFrozen` (which fixes the
clock half only).
**Method guards:** the recorder's duplicated FNV-1a is GATED by `frame-hash.test.ts`
against canonical vectors (a tool-side digest skew would fake every divergence),
and `demo-presented.test.mjs` (7 tests) covers the PNG decoder through all five
filter types plus both false-pass cases.
**[x] VHS time pinned anyway** via a new `postAa.setTimeFrozen(on)` driven by
`setDemoHold`. The owner's instinct was right even though it was not this bug: VHS
OWNS temporal blending (reads the previous frame's output) AND drives 60/24 Hz
row-noise hashes off `performance.now()`. Freezing the time removes the clock
dependence but NOT the history — which is the standing reason the hash measures the
march target and not the presented image, and it must be dealt with before the hash
can ever cover the composited frame.
**The branch is CHARACTERISED (4 boots, 1 vs 3):** at one body pixel, R −3.3%,
G −6.6%, B −12.1%, **ALPHA BIT-IDENTICAL** — so not coverage, not a missing body,
not vertex position; a UNEQUAL RGB scale is lighting/colour rather than exposure.
A control pixel in tile 0 reads identical in all four boots, so the level really is
stable. A minority branch (1 in 4) means a two-run A/B has ~5-in-8 odds of drawing
two different branches — which is why "record twice and compare" failed so
reliably. **Next: the body's lighting path, blue-weighted, not geometry.**

**Open — and the obvious hypothesis is FALSIFIED.** A third layer now hashes the
gather's INPUTS (packed bone capsule instances). Result: **`instances` IDENTICAL
across two boots** (hash `3080687726`, count 35, every sample) while `probeDyn`
and `marchTarget` still differ. So the inputs are excluded, as are the seed
(pinned), the schedule (36 dispatches both boots), the sim state (render-locked)
and the readback (bit-stable). What is left is state these layers do not cover:
the gather's own GPU-side accumulation, the **room probe grid baked in a WORKER
at boot** (async, lands whenever it finishes — best next candidate), or the
march's own per-frame state. Separately, a gather-independent period-2 mechanism
remains (field jitter phase is the candidate). **Dispatch count is excluded too**
(rate 4 → 18 dispatches: `instances` still identical, `probeDyn` still 0 shared,
march still a two-value alternation; one run went fully stable on `probeDyn` while
its march kept alternating, so the two layers vary independently). **Cheapest next
pin: the room-probe grid's WORKER bake completion frame** — async, lands whenever
it finishes, and nothing in a recording pins WHEN (the same fix the plan already
wants for the chunk-bake worker). Full evidence: handoff, "IT IS BUILT".
**[x] AND IT ALREADY FIRES ON THE BENCH.** `endHash` is wired into the page's
bench, so the harness reports frame-level drift beside census drift. A
`baseline,occluder-off` × 3 × 2 run reports **all four leg-runs drifting on BOTH
layers** (baseline march rep0→rep1 `2990198133`→`1661108024`, max 11.13→12.55;
probeDyn drifted too). **Stage 1 fixed the census-visible part of the drift; this
is the part it could not see — two repeats of one leg do not just COUNT different
things, they RENDER different frames.**

**[x] DEEPER FIELDS (h/3, h/4) — MEASURED AND REJECTED ON LOOK (owner, 2026-09-10).**
*"when it's still it's not that bad but it's when moving the lines are just way too
distracting at 3 and 4. 2 is fine."* The still-frame softness WAS my build (steps 1-2
shipped without step 3) and the **history ring (`8e57c278`) fixed that half**. The
**motion tearing is structural**: at h/3 a held row reads a real sample taken 1-2
frames ago, which is a stale image at a different camera position once you move, so
the weave interleaves three instants down the screen. Fixing it needs temporal
REPROJECTION on held rows — a real feature that would eat much of the saving and
carries the desync risk that retired half-rate C2. **h/2 stays; `?fields` is an
opt-in diagnostic, NOT a pending look decision.** The generalisation and the ring stay
(tested, inert at 2, a prerequisite for any future temporal work).

**[x] FLESH BUG RESOLVED (`43779459`) — it was ONE COMMENT, and it was mine.**
`b1da21d1` put a `//` comment inside `COMPOSITE_WGSL`'s parameter list; three's WGSL
parser sweeps the parameter text with `/name\s*:\s*type/` INCLUDING comments, so
`"deliberately: these"` became a phantom input, the call gained an argument and the
composite never compiled — no flesh on ANY page, default included. Pinned now by a
test that runs the real parser and requires parsed inputs == declared params, plus a
152-fn scan. **The console said it at load** (`THREE.TSL: Input 'deliberately' not
found`); nobody read it. Second instance of the class (see `march.wgsl.test.ts`), and
"inputs bind positionally" — which the offending comment claimed — is false: they
bind BY NAME. **`?fieldsdemo=1` IS GONE** (removed after the fix): `?fields=N` alone now does what
it says. Verified live — `?fields=3` → 800x200, `?fields=4` → 800x150, no errors.
**Next: the owner's look pass at h/3 and h/4, then the history ring.**

**[!] DEEPER INTERLACE — historical brief (SUPERSEDED, kept for the lesson):
[docs/dev-notes/2026-09-10-interlace-handoff-START-HERE.md](../../docs/dev-notes/2026-09-10-interlace-handoff-START-HERE.md).**
**✅ MISSING FLESH RESOLVED 2026-09-10:** a `//` comment inside `COMPOSITE_WGSL`'s
parameter list became a phantom wgslFn input (`deliberately: these`), so the composite
never compiled at ANY divisor. The comment moved out of the signature and the shader is
pinned by `sdf-layer.test.ts` "no comment phantoms". The flesh is verified on screen at
h/2, h/3 and h/4. Open: the owner's look pass at h/3 and h/4, then drop the
`?fieldsdemo=1` gate. The history below predates the fix. The ACTUAL bug is NOT the fields: the flesh is missing on a DEFAULT page (no
`?fields`, standing still) — a regression in the shipped config. The divisor work is
a red herring until that is fixed, and the first action is a five-minute checkout of
`b1da21d1~1` to see whether the default was already broken before it. **The
output-target readback in `sdf-field-count-diag.mjs` is BROKEN** (returns `[8781,
8992, 9230, 15360]` on an rgba32f target — impossible), so every "output lost the
surfaces" conclusion is void; the march numbers stand. GATED OFF (`?fields=3|4` also needs `?fieldsdemo=1`);
the flesh does not render and the ASSEMBLY is the open bug (2026-09-10).**
Two of the three two-field constants are fixed (the bone weave's `outRow / 2`, and
`fieldParity` defaulting to 2 fields — which made a third of the fresh rows
unreachable), and the third (the jitter's two-field centering) with them.
**Measured in ONE boot at held parity:** the flesh IS marched at every divisor —
surface texels cover **3.90% / 3.91% / 3.91%** at h/2, h/3, h/4, with 0
non-finite and 100% RGB non-zero — so culling, sizing and the march parity are
EXONERATED. The flesh is lost between the march target and the composited frame.
**Tool left for the next agent (committed):** `node scripts/sdf-field-count-diag.mjs`
— reads the march AND output targets at every divisor in one boot, counting surface
texels over every texel. **Its output verdict is not yet trustworthy:** the output
target reads 0% surfaces at h/2 TOO, and h/2 works, so `alpha < 1` is the wrong
marker for the output (it is full-height and publishes a different alpha). Re-base
that side on COLOUR before trusting it. New seam for the job:
`__sdfGame.readOutputTarget()`. **Do NOT instrument the march target again — it is
exonerated (3.90%/3.91%/3.91%).**

**[~] DEEPER INTERLACE — steps 1+2 DONE, measurement DEFERRED (2026-09-10).**
`fieldCount` is a live uniform (LAST input, shader-clamped so a bad binding
degrades to no-interlace rather than dividing by zero in the composite);
`setFieldCount(n)` / `?fields=N` / `__sdfGame.setFieldCount` land with it; both
target heights follow the divisor; `'frame'` REFUSES >2 rather than no-opping.
**Proven live:** h/2 → 800x300 (shipped), h/3 → **800x200**, h/4 → **800x150**,
all `nonFinite 0` and non-empty; the round trip genuinely changes the target.
**NOT proven: the `fields = 2` bit-identity check could not run** — its control
failed (two reads with NO field change, two steps apart, render-locked, return
different digests), so the claim is still open. **Measurement deferred:** one
contaminated attempt gave `sdf:march` 1.13 ms (r3) beside 8.75 (r4) — the census
drift again; no number is quoteable. Re-measure on a QUIET machine against
`fields=2`, reading `sdf:march`.

## NEXT SESSION — full temporal reprojection on held rows (owner-deferred 2026-09-10)

**Deferred by the owner, not started.** Spec:
[docs/dev-notes/2026-09-10-temporal-reprojection-NEXT-SESSION.md](../../docs/dev-notes/2026-09-10-temporal-reprojection-NEXT-SESSION.md).

Why it is on the list: the deeper fields were rejected on look for MOTION tearing
(the history ring fixed the still half). Scope it as a general capability, not as
"fix h/3" — if held rows reproject correctly under motion, that unlocks deep fields
AND revisits the retired half-rate C2 path, which failed for the same reason.

**The trap to read first:** `holdMode 2` already does a per-pixel reprojection, but
it is CAMERA-ONLY — it assumes the held row is the same scene from an older camera.
True for walls, FALSE for a body that has moved, and the bodies are what the owner
was looking at. C2 died on exactly this axis. It needs PER-VERTEX motion vectors,
a motion-vector target, a disocclusion validity test, and depth added to the history
ring first (the ring stores colour only today). Order: ring depth -> motion vectors
-> validity -> composite. Acceptance is the owner's eyes IN MOTION; a still-frame
comparison cannot see this defect.
