# Blood sheets: baked fluid flipbooks, first slice (2026-12-07)

Spec [`2026-12-07-blood-sheet-flipbooks-design.md`](../../superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md),
plan [`2026-12-07-blood-sheet-flipbooks.md`](../../superpowers/plans/2026-12-07-blood-sheet-flipbooks.md).

**Status: built and measured in the lab; the look is the owner's call and is NOT claimed.** Three of the nine
gates fail (too small in the frame at both gated cameras; dearer than the procedural sprites). The sheet is one
connected torn piece where the other two looks are fragments, and that is all the numbers show.

## What was built

A headless Blender script (`scripts/blood-sheet-bake.py`) simulates one burst of liquid and packs two views of it
(side, front) into 32-frame atlases of normal, thickness and coverage (`public/assets/lab/blood-sheets/`). In the
lab, a hit plays that flipbook on one large lit card (two for an explosion-style hit) in place of the impact
splash's procedural sprite cards; the rest of the splash layer (droplets and mist; the strand sheet and membranes were already hidden) still draws. It is a
second sprite mode of the splash layer, built only when first asked for. Lab only: the game is untouched.

To see it: `npx vite`, open `/sdf-blood-compare.html`, shape `Impact splash`, sprites `Baked sheets`.
To re-shoot everything here: `node scripts/blood-sheet-capture.mjs --slowmo` (headless Chrome; exits 1 today
because of the failing gates).

**The images linked below are not in the repo.** `.gitignore` keeps capture output under `docs/dev-notes/` local
(evidence goes on the pull request). The capture script re-creates the shots, `sheet.png`, `sheet-close.png` and
`sheet-slowmo.png` in this folder; the bake strips, the probe strip, the diagnostic sheet and `seeds-side.png`
exist only in the worktree that made them, until they are attached to the pull request.

## The bake

Kept recipe (`RECIPES.impact` in the bake script): Mantaflow liquid, resolution 120, 3 particles per cell, mesh
radius 2.5, time scale 0.21, a fan of eleven sources (two opposed rows of three that run into each other, four
small fast slugs, a tail), sim frames 4 to 70 sampled evenly into 32 flipbook frames at 40 fps (0.8 s). Bake
time about 90 s. Atlases: side 687 KB, front 367 KB (2048 x 1024, 8 x 4 cells of 256).

What was tried:

- **Probe** (before the plan; `fluid_probe.py`, [strip](fluid-probe-sheet.png)): resolution 80, three sources. One
  connected mass that grows fingers and tears at the end; too lumpy and too narrow.
- **Bake 7, the first one committed** ([side](bake7-side-lit.png), [front](bake7-front-lit.png)): a connected torn
  mass, but from about frame 14 it thinned into a regular chain-link net, and the second half of the flipbook was
  nearly still.
- **Retune, 16 more bakes** ([side](tuned-side-lit.png), [front](tuned-front-lit.png); lit by a throwaway script,
  brighter than the bake 7 strips, so do not compare their brightness):
  - more particles per cell (2 to 3) is what killed the net;
  - surface tension 0.3 and mesh smoothing did not;
  - resolution is touchy: 112 gives a sheet, 120 with 3 particles is best, at 128 the lace returns;
  - `velocity_random` had no visible effect;
  - three attempts to grow long fingers produced a rounder head instead.

  Result: a solid membrane to frame 32 with a few late holes, steady motion to the end, a tongue that fans at the
  top. **Still missing: long fingers and ropes, a real tail (it is short), and the first six frames are a smooth
  lump.**

## Captures

`scripts/blood-sheet-capture.mjs` shoots the lab at 0.15, 0.30 and 0.55 s from three cameras for three looks:
`current` (the shipped droplet sim, burst), `procedural` (the impact splash with its procedural sprite cards),
`sheets`. 800 x 600, source grid 400 x 300, seed 12345, preset `spurt`.

- [`sheet.png`](sheet.png): rows are side, three-quarter, front, each at the three times; columns are current,
  procedural, sheets. Half size; the full-size frames are beside it (`<look>-<camera>-t<sec>.png`).
- [`sheet-close.png`](sheet-close.png): the sheets alone, a 2x crop. Rows are the cameras, columns the times.
- [`captures.json`](captures.json): every number below.

### Shape numbers

Blood is found by colour (a saturated red). `coverage` is its share of the frame; `largest` is the biggest
connected piece's share of all the blood; `ragged` is that piece's outline squared over 4 pi its area (a disc is 1).

| camera | t (s) | current: cov / largest / ragged | procedural: cov / largest / ragged | sheets: cov / largest / ragged |
| --- | --- | --- | --- | --- |
| side | 0.15 | 0.06% / 67% / 4.5 | 0.07% / 34% / 9.9 | 0.34% / 100% / 3.9 |
| side | 0.30 | 0.13% / 71% / 5.7 | 0.06% / 22% / 7.7 | 0.66% / 99% / 4.9 |
| side | 0.55 | 1.35% / 55% / 13.6 | 0.01% / 20% / 2.0 | 1.22% / 100% / 7.4 |
| three-quarter | 0.15 | 0.09% / 43% / 3.8 | 0.12% / 39% / 11.9 | 0.40% / 100% / 6.2 |
| three-quarter | 0.30 | 0.35% / 100% / 8.6 | 0.07% / 46% / 11.9 | 0.83% / 100% / 11.7 |
| three-quarter | 0.55 | 0.98% / 53% / 5.6 | 0.01% / 15% / 1.6 | 1.73% / 100% / 20.0 |
| front | 0.15 | 0.17% / 64% / 7.8 | 0.06% / 32% / 4.0 | 0.19% / 97% / 6.3 |
| front | 0.30 | 0.65% / 100% / 5.0 | 0.05% / 40% / 7.7 | 0.45% / 97% / 7.9 |
| front | 0.55 | 0.90% / 56% / 11.7 | 0.01% / 15% / 2.6 | 0.94% / 99% / 11.8 |

How far to trust them:

- `largest` is the solid result: the sheet is one piece at every camera and time (97 to 100%); the procedural
  sprites never are (15 to 46%); the current spray is one piece only when it is still a single clump.
- `ragged` is weak evidence. The colour test drops the sheet's white highlights and the half-transparent parts,
  which cuts holes in the mask and lengthens the outline: the three-quarter 20.0 is partly that, not twenty
  discs' worth of tearing. The procedural numbers are of a largest piece a few dozen pixels big and mean nothing.
  And the current spray's 100% / 8.6 at three-quarter 0.30 s is a blocky clump of big pixels (the 400 x 300 source
  grid), which no one would call a torn sheet. The number separates "not a disc" from "a disc" and no more.
- `coverage`: the sheet covers 5 to 10 times the procedural sprites' area and, until the current spray lands and
  spreads on the floor at 0.55 s, more than the current spray. It is still under 2% of the frame at every shot.

### Gates

| gate | result | number |
| --- | --- | --- |
| sheets side 0.30 s is mostly one piece (>= 60%) | PASS | 99% (current 71%) |
| sheets side 0.30 s is ragged, not a blob (>= 3) | PASS | 4.94 |
| sheets side 0.30 s is big enough to read (>= 1.5% of the frame) | **FAIL** | 0.66% |
| sheets three-quarter 0.30 s is mostly one piece | PASS | 100% (current 100%) |
| sheets three-quarter 0.30 s is ragged, not a blob | PASS | 11.65 (inflated, see above) |
| sheets three-quarter 0.30 s is big enough to read | **FAIL** | 0.83% |
| sheets differ from procedural sprites (side 0.30 s, > 0.4% of pixels) | PASS | 0.70% |
| a sheet frame repeats exactly | PASS | 0.000% changed |
| sheets cost no more than procedural sprites (within 10%, GPU pass) | **FAIL** | 1.386 ms against 0.957 ms |

The thresholds were left as the plan wrote them. The size failure is real, not a wrong threshold: the sheet is
small (below). The cost failure is real too (below).

## Cost

Eight live events fanned from the wound, posed at the crown moment, side camera at the lab's nearest distance
(1.2 m), 800 x 600. Three modes interleaved over 5 rounds of 120 frames each: the splash layer hidden (baseline),
procedural sprites, sheets (8 cards).

The plan's clock, the fenced wall time of a frame, cannot see the cards in headless Chrome: a frame is about 41 ms
whatever is drawn, because the fence is the timestamp readback's own latency. `benchSplash` now also returns the
scene pass's GPU timestamp pair, and takes `layer: false` for the baseline. That clock resolves all three:

| mode | GPU pass, median of 5 round medians | range over rounds | fenced wall time |
| --- | --- | --- | --- |
| layer hidden | 0.479 ms | 0.478 to 0.480 | 40.5 ms (40.3 to 40.5) |
| procedural sprites | 0.957 ms | 0.955 to 0.958 | 41.0 ms (41.0 to 41.2) |
| sheets | 1.386 ms | 1.380 to 1.415 | 41.1 ms (41.1 to 41.4) |

- The splash layer with procedural sprites costs 0.48 ms over the empty scene; with sheets 0.91 ms.
- **Sheets cost 0.43 ms more than procedural sprites for eight events**, 12 times the round-to-round noise
  (0.035 ms, the widest range of any one mode). Within a round the sheets' quartiles are 1.35 to 1.42 ms.
- On the fenced clock the same difference reads 0.1 ms against 0.3 ms of noise: not resolved. That is the clock,
  not the cards.

Caveats: this is one machine's headless Chrome on an Apple GPU, where the timestamp pair is schedule-to-completion
of the pass (see `gpu-pass-timing.ts`), so the absolute figures are small and the lab scene is nearly empty; the
ratio between the modes is the finding. It is the worst case for count (the 8-event cap, all overlapping) and not
for size: the cards are small on screen here, and a sheet's cost is its card's pixels, most of them empty. Bigger
cards (which the size failure asks for) will cost more. The obvious savings are known and not taken: the shader
takes four texture samples per fragment where two would do, and the card is a full quad round a shape that fills
a fraction of it.

**Boot.** The sheet view (material, atlases) is created only on the first switch to sheets (the first sprite-mode
test in `impact-splash.test.ts`), so a game boot builds no new material and loads no atlas. The cold-boot
comparison the spec asks for belongs with the game switch and was not run.

## What it looks like (my reading of the shots; the owner judges)

Against the target (viscous, ragged, torn sheets with strings and holes, thrown wide):

- **It is one connected, folded piece of liquid with a torn, pointed outline**, lit as a surface: darker in the
  folds, small white highlights on the faces turned to the light, a few holes opening by 0.55 s. That is a
  different kind of thing from the other two looks, and closer in kind to the reference than either.
- **It is small.** About a third of the capsule's height at 0.30 s, under 1% of the frame. The reference throws
  blood on the scale of the body. Card size is an open tuning number (`BLOOD_SHEET_TUNING.sizeMul` 2.2, the
  profile's scale, the sidecar's `worldSize` 0.9); it was not turned up here, because the right size is a look
  call and the cost rises with it.
- **It reads as a lump of folded cloth or a petal more than as thrown liquid.** No strings, ropes or long fingers;
  the outline has points but not strands; nothing trails back to the wound. This is the bake's known gap.
- **It is a flat, bright, even red.** Brighter and more saturated than anything else in the lab's dim scene, with
  little of the dark thick core the reference has. Thickness darkens it only a little. It looks somewhat like
  plastic or wax.
- **It hangs in the air beside the proxy.** The near end sits at the wound origin at all three cameras, but the
  lab's origin is 0.23 m off the capsule's surface (the fixture's, the same for all three looks), and the sheet has
  no root, so from the side there is a clear gap between blood and body.
- **Three-quarter view shows two shapes at once.** Between the side card and the front card the two cross-fade,
  and at this camera both are visible: a broad half-transparent side sheet with the brighter front shape over its
  right end (`sheet-close.png`, middle row). It reads as a layered mass at a glance, but they are two different
  silhouettes and it is a doubled pair, which the plan asked not to see.
- From the side it stands along the spray direction; from the front it is the head-on view, a compact splat on
  the proxy. No card edge shows anywhere: nothing is cut off at a border.
- Mirrored and unmirrored seeds ([`seeds-side.png`](seeds-side.png): seeds 12345, 1, 2, 3, 4, 5; the second, fifth
  and sixth are mirrored) are both lit from above. The mirror flips the sheet about the spray axis, so in a level
  side-on shot it turns the shape upside down.
- It grows for its whole life (the card does not; the liquid spreads in the cell) and is biggest, and best, at 0.55 s.

Against the other two looks:

- Better than the **procedural sprites**, which at these times are a few small specks and thin streaks (0.05 to
  0.12% of the frame, gone by 0.55 s). They looked the same before this branch: the 18 current and procedural shots
  taken at the base commit `67c89dcfa` are byte-identical to this branch's.
- Better than the **current spray** at being one shaped piece in the air; the current spray in this lab setup is a
  small clump of big square pixels that falls and spreads on the floor. The current spray still does what the sheet
  does not: it travels, falls, and lands (1.35% of the frame on the floor at 0.55 s). The sheet stays where it was
  thrown and fades.

### Slow motion

Five sheet frames 1/60 s apart at one fifth speed, 0.300 to 0.3133 s, side camera
([`sheet-slowmo.png`](sheet-slowmo.png), 2x crop; frames `sheets-side-slow-0..4.png`). At 40 flipbook frames a
second this runs from exactly on frame 12 to just past half-way to frame 13, so the last shot is the worst blend.
I see no doubled outline: the edge moves a little each step (0.11 to 0.17% of pixels change per step) and stays
single. This bake moves slowly at 0.30 s; a faster burst or a faster-moving part could still ghost, and the
two-frame cross-fade has no motion vectors. Not a proof for other bursts.

## Other findings

- A GPU readback showed Chrome keeps the atlas's red and green where alpha is 0 through the ordinary image
  upload. The loader decodes with explicit straight-alpha options anyway.
- Known leftovers in the shader and view: four texture samples per fragment where two would do; no mips (a distant
  sheet may shimmer; not shot here, the lab's far camera frame was too flat to pass the capture's own check);
  every weapon's sheet plays the full 0.8 s whatever the profile's duration; the two-frame cross-fade may ghost
  fast features.

## Not done

The game switch (`__sdfGame.setImpactSplash({ sprites: 'sheets' })`), more bursts (`fountain`, `fling`), arcing
ropes, stains where a sheet lands, motion-vector blending, the cold-boot comparison.

## The call

The look is the owner's to judge. What the evidence supports: the method gives one connected torn piece per hit,
which neither existing look does. What it does not support: that this bake at this size is the reference look. It
is too small, too even a red, has no strings, doubles at three-quarter view, and costs 0.43 ms more than the
sprites it replaces at eight hits.

## Update, same day: authored ropes with webbing replace the fluid sheet (commit 1444e3647)

The owner's read of the captures above: the sheet looks like a sheet, but a sizable hit should throw ropes and
strings, not one solid sheet. That is also the physics (film, then holes and rims, then ropes that bead and break),
and Mantaflow cannot do it at this resolution (surface tension had no effect). So the `impact` burst is now
AUTHORED geometry, generated per frame in `scripts/blood-sheet-bake.py` and rendered through the same passes into
the same atlas; the Mantaflow recipe stays as `impact-fluid`. Nothing downstream changed.

- Strands: nine loci of emitted liquid with drag and gravity, speed falling toward the root so they stretch.
- Radius follows the stretch, with a tip blob and beads that grow; parts under a rising cutoff are deleted (breaks).
- Films between strand pairs closer than 38 degrees, retreating, opened by noise holes, with a thick rim at every edge.
- A lump of spheres at the wound for the first 0.3 s.
- Fused in Geometry Nodes: Points to SDF Grid (0.008 voxel), fillet, Grid to Mesh.

Eight bakes; about 175 s each. Side 664 KB, front 513 KB. Images (local): `ropes-side-lit.png`,
`ropes-front-lit.png`, `ropes-lab.png`.

What it gives: round glossy ropes that hold from all three lab cameras, a rimmed membrane between the two main
ropes in frames 9 to 18, beads and a few breaks from frame 18. What is still wrong: frames 1 to 2 are a ball
appearing; the root is a crowded pile of overlapping films late on; no single clear tail; the expansion is close
to self-similar scaling; most tips are blunt caps; the front view shows some straight film edges. The numbers,
gates and cost above were measured on the FLUID sheet and have not been re-run for this burst.

## Update, same day: falling and landing

The owner's read of the ropes in motion: good in general, but the burst hung at the wound and faded in the air.
It now falls, reaches the floor and leaves blood there. Lab only; the game does not select sheets and is not wired.

What was built:

- **The card falls.** `sheetFallDrop(age)` in `blood-sheet-cards.ts`: 0 for the first `fallDelay` (0.06 s), then
  free fall along world -Y at `fallGravity` (5.0 m/s2, the blood sim's droplet gravity). Side, front and second
  cards alike; a heavy hit's second card falls by its own later age. About 5 cm at 0.2 s, 1.0 m at 0.7 s.
- **It does not fade in the air.** An event with a `floorY` plays its flipbook, holds the last frame and keeps
  falling for the event's whole lifetime (1.15 s); a card wholly under the floor is dropped; `landFadeFrom`
  (0.88 of the lifetime) is a fade for a sheet that is still in the air then (a wound more than about 2.3 m above its floor).
  With no `floorY` the old fade over the last 20% of the flipbook stays.
- **Contact.** The shader fades the liquid out over the last 7 cm above the floor (`bloodSheetFloorFade` in
  `blood-sheet.wgsl.ts`, twin `bloodSheetFloorFadeCpu`, `BLOOD_SHEET_SHADE.floorBand`), by world height against
  the event's floor. Without it the depth test cut the card on a straight line and it read as a picture sinking
  into the floor. The floor height rides in the w of the `sheetRight` instance attribute: a ninth vertex buffer is
  over WebGPU's limit of eight (the first try failed pipeline creation on exactly that).
- **Landings.** The bake writes `impact-shed.json`: 54 pieces (27 rope points: the tip and two points behind it on
  each of nine ropes; the 22 largest drops that enter the frame; the 4 largest scraps; the wound lump), each with a
  radius, a first frame and its position in every frame it exists in, in cells (1 = the card's edge) from the
  wound. `--shed-only` writes it without rendering (about a second); the atlases and sidecars are untouched.
  `buildBloodSheetLandings(event, shed, meta)` places each piece with a camera-free basis (spray axis, the other
  two axes rolled by a seeded angle, the first card's size and mirroring), drops it by the same fall, and returns
  the time and place it crosses `floorY`; after the last frame a piece holds its place and keeps falling. A piece
  that is gone before it reaches the floor (16 of the 54 break up or leave the cell) leaves nothing. Marks are 10
  times the piece's radius across, kept in 0.045 to 0.30 m, times a seeded 0.8 to 1.25.
- **Layer.** `emit(..., { floorY })`; `sheetLandings()` (the marks every live event has made up to its own
  clock, stateless, so right under stepping and scrubbing) and `sheetLandingsOf(event)` (all of one event's, for a
  host that schedules stains at emit time). The shed file loads with the atlases on the first switch to
  `'sheets'`; without it the sheets draw and the landings are empty. In sheets mode the layer's small droplets and
  mist fall with the sheet and stop at the floor; before that they hung at the wound after the sheet had landed.
- **Lab.** The splash event carries `floorY: 0`, and each draw copies `sheetLandings()` into the blood view's floor
  splats, so scrubbing back removes them and they stay while the event sits at its end.

Motion check (`fall-motion.mp4`, 1920 x 640, 13.3 s: real speed three times, quarter speed twice;
`fall-motion.gif`, 1200 x 400, 6.1 s; both local, not committed). Headless Chrome, event time stepped at 240 per
second to 1.2 s, side, three-quarter and front cameras framed to include the floor; frames read at 1/30 s spacing.
No shader, pipeline or console errors in the final run.

- The burst leaves the wound, opens while it drops, and is on the floor between 0.73 and 0.87 s (the wound is
  1.35 m up). The flipbook is still changing shape until 0.8 s, so for all but the last few frames the fall is not
  a still picture moving; from 0.8 s to the floor it is a held frame.
- Marks start at about 0.73 s under the lowest ropes and fill in over the next 0.12 s as the rest arrives. The
  patch is about as wide as the burst was and lies out along the spray.
- Nothing is left in the air after 0.87 s.

What is still wrong:

- **The marks are round discs.** The existing splat is a soft dark disc, so thirty-eight of them read as a patch
  of spots, not as ropes that hit a floor: no streaks along the direction of travel, no pooled mass. Their
  smaller sizes (down to 4.5 cm) are below the blood sim's own 10 to 30 cm; at the sim's range they fused into
  what looked like a bunch of grapes. They are also much darker than the liquid that made them.
- **From the front the marks and the picture disagree.** The front card is flat at the wound's depth, but the
  pieces land out along the spray, toward a camera on the axis. So marks appear on the floor nearer the camera
  than (on screen, below) the falling picture.
- **The side card turns to face the camera; the marks do not.** The marks use a fixed seeded roll about the spray
  axis, so which side of the axis a given rope's mark lies on does not follow the picture.
- **It all falls as one rigid picture** once the flipbook has ended, and every part lands at the height the card
  says, not at its own speed. The baked sag (the bake's own weak gravity, along the spray axis toward the wound)
  is still in the frames and for a horizontal spray points sideways.
- `fallDelay` was judged on stills only; 0.06 s keeps the root within 5 cm of the wound until 0.2 s. In the lab the
  wound is 23 cm in front of the capsule anyway, so "attached" could not really be judged there.
- A heavy hit's second card leaves no marks of its own. About 38 marks a hit would churn the game's 256-splat cap
  under pellets: the game wiring should cap or thin them.
- Not re-measured: cost (one more smoothstep per fragment, and up to 54 landings solved once per event).

## Update, 2026-12-07: mixing layers

The owner, after watching the baked burst in motion: "I guess we would mix this with a more 'mist' effect and maybe
some of our existing ones ... figuring out what combination looks good for what situation." So the lab can now
play several looks on the one hit, and has a starting combination per situation.

What was built:

- **Recipes** (`src/lab/sdf-zombie/blood-mix.ts`, pure). A `BloodMix` is
  `{ sheets: { kind: off | single | heavy, size }, spray: { kind: off | pellet | slug | stump, amount }, mist, droplets, marks }`.
  `size` multiplies the baked card's edge (0.25 to 3), `amount` the gout's droplet count (0 to 2, through the sim's
  existing `DensityPack.countMul`), `mist` is 0 to 2. `resolveBloodMix` clamps and fills from a base,
  `parseBloodMix` takes a name, a partial object (with an optional `base`) or either as JSON.

  | recipe | baked burst | particle spray | mist | small droplets | burst floor marks |
  | --- | --- | --- | --- | --- | --- |
  | `pellet` | single x0.45 | pellet gout x0.6 | 0.5 | on | off |
  | `slug` | single x1.0 | pellet gout x1.0 | 0.9 | on | on |
  | `stump` | heavy (doubled) x1.8 | stump gout x0.6 | 1.8 | on | on |
  | `sheets-only` | single x1.0 | off | 0 | on | on |

- **Mist** (new: `impact-mist.ts`, `webgpu/impact-mist.wgsl.ts`, `webgpu/impact-mist-view.ts`). Nothing existing
  was a cloud: the sim's `mist` droplets are small cutout sprites riding wound-bleed beads (an impact gout spawns
  none), and the splash layer's mist is a 0.10-opacity dark unlit quad on each small droplet. The new one is eight
  large soft camera-facing puffs per event, closed-form in event time and seeded. Six "back" puffs are thrown into a
  0.6 rad cone about the spray axis, travel up to 0.28 m against drag (time constant 0.14 s), swell from 0.20 to
  0.62 m (time constant 0.2 s), reach full opacity (0.30 each) in 0.03 s, hold to 0.16 s and are gone by 0.62 s,
  sinking at 0.9 m/s2. They are drawn BEFORE the baked sheets (render order 1.5), so they frame the burst and do
  not veil it. Two "front" puffs sit on the wound, are drawn AFTER the sheets (order 3.5) at opacity 0.40, and are
  gone by 0.24 s: they cover the burst's first tenth of a second. Strength scales opacity directly (capped at 0.8)
  and size by 0.5 + 0.55 x strength. Shading is hand-written WGSL: a density that is 1 in the middle and 0 at a rim
  wobbled by three sines, colour between the sheet's thin and deep reds, lit as a soft ball with a wrapped key and
  the sheet's ambient, all multiplied by the key colour (not self-luminous), and soft-faded over 0.18 m against the
  scene depth. The view is created by the first event that asks for mist.
- **Splash layer.** An event may carry `layers` (`bloodMixSplashLayers(mix)`): sheets off / single / heavy and
  their size, droplets on or off, mist strength, marks on or off. An event without the key is exactly what it was.
- **Lab.** Mix is a MODE of the `splash` shape, not a third shape (the shape axis and its tests stay two-valued;
  `mix` off is the old splash shape untouched). Panel: `mix (splash shape)` select (off, the four recipes, custom)
  and rows for the burst (kind + size), the spray (kind + amount), the mist slider and the droplets / marks boxes.
  API: `__bloodCompare.setMix(nameOrRecipe | 'off' | null)` and `mixState()` (also `state().mix`). One hit drives
  every layer from the same origin, direction, seed and event time. The baked burst, droplets, mist and marks are
  closed-form in the event's time. The particle spray is a stepped sim, so each change of the event time rebuilds
  it from the hit: clear, reseed from the page seed, fire the one gout, whole 1/60 s steps and one last partial
  step to the exact time. The floor shows both kinds of mark: each draw builds a separate list (the sim's own
  splats, then the burst's landings; over the view's 256 the sim's oldest go), so neither wipes the other. With a
  spray the frame is drawn as the Current shape draws it (goo surface over the fixture scene); without one, as the
  splash shape does. A mix always uses the slug splash profile and the baked sheets, whatever the panel's preset
  and sprite mode say; both come back when the mix is switched off.

Look check (`mix-motion.mp4`, 1920 x 480, 12.7 s: real speed three times, quarter speed twice; `mix-motion.gif`,
1280 x 320; `mix-sheet.png`, rows = recipes, columns 0.05 / 0.15 / 0.30 / 0.55 / 0.90 s; all local, not
committed). Headless Chrome, three-quarter camera (yaw 0.70, pitch 0.18, distance 2.5), event time stepped at 240
per second to 1.15 s, 400 x 300 goo source grid (the page default); frames read at 1/30 s spacing. No shader,
pipeline or console errors or warnings in any recipe.

Tuning made from the frames:

- The mist first drifted 0.4 m out and hung up and to the side of the falling burst as a second object. Reach
  0.42 -> 0.28 m, sink 0.55 -> 0.9, life 0.75 -> 0.62 s: it now stays round the burst and thins as the burst drops
  out of it.
- `slug` first used the slug gout. That gout is nearly stationary by design (0.2 to 0.5 m/s), so it sat on the
  wound as a dark blocky clump over the burst's root, then died in the air and stamped a pile of splats exactly
  where the burst's own marks land 0.3 s later: a doubled floor mark. The slug recipe now fires the PELLET gout
  (14 fast drops): flecks that leave the burst and scatter their splats wide of it.
- `pellet` first had no baked burst: a red ball of mist with a few specks. A small card (x0.45) gives it a centre.
- `stump` spray 1.0 -> 0.6: at 1.0 the goo covered the burst and the mist for the first 0.1 s and left 233 splats.

Reading of each recipe:

- **pellet** reads as a light hit: a puff, a small knot, a few flecks. Its burst leaves no marks; the spray leaves
  about a dozen.
- **slug** reads as one event up to about 0.4 s: the mist frames the burst and hides its first frames.
- **stump** is plainly the heaviest: twice the card, a haze behind it, a wide spray, a carpet of marks.
- **sheets-only** is the baseline: no cloud, a hard-edged knot for the first 0.1 s.

What is wrong:

- **The spray and the burst are different materials.** The goo surface is drawn on the 400 x 300 grid: flat-red
  pixel blocks with white single-pixel highlights. The baked burst is full resolution, smooth and shaded. Side by
  side (stump, 0.05 to 0.15 s) they do not read as the same liquid. The goo is also always drawn over the sheets
  and the mist, whatever is in front (the cards write no depth).
- **The spray's splats appear too early.** Gout droplets live 0.35 to 1.0 s and stamp a splat on the floor under
  them when they expire in the air. So spray marks appear from about 0.4 s, while the burst is still falling, and
  nothing is seen to land there. The burst's own marks arrive at 0.73 to 0.87 s.
- **Two kinds of floor mark.** The sim's splats are 0.10 to 0.30 m discs with bright speckle; the burst's marks
  are smaller darker discs. On the stump they overlap into one carpet (141 + 39).
- **The mist is round.** Eight puffs with wobbled rims still read as a soft ball, most of all on the pellet where
  there is little in front of it. It has no texture and does not shear. On the stump it is mostly behind the
  burst and adds little after 0.3 s.
- **The front veil hides the first frames only in part** (opacity 0.4 x strength): on sheets-heavy recipes the
  knot is still visible through it at 0.05 s.
- Not done: a pixel comparison of `sheets-only` against the plain splash shape in sheets mode (same code path,
  same options apart from the event's `layers`); cost of the mist (16 more alpha-blended quads per event at most)
  and of re-simulating the spray per frame was not measured; the game is not wired to any of this.

## Update: in the game, behind a switch (2026-12-07)

The blood mix is wired into the game, OFF by default. Nothing is on unless asked for.

**How to look.** `npm run dev:blood` opens `/sdf-game.html?level=arena&spawn=zombie&bloodmix=1&surfaceblood=1` (the
arena, the mix and the blood decals both on). The flags combine with any level. Live, while playing:
`__sdfGame.setBloodMix(true)` (a recipe per hit), `setBloodMix('stump')` or a partial recipe object (that one recipe
for every hit), `setBloodMix(false)`; `__sdfGame.bloodMixState()` reads it back (bursts played by recipe, marks
laid). Decals: `__sdfGame.setSurfaceBlood(true | false)`, `clearSurfaceBlood()`.

**What a hit does with the switch on** (`blood-mix-hit.ts`, pure; `webgpu/game-blood-mix.ts`, the wiring):

- The game's bleed path already names three kinds: `pellet` (a shotgun pellet), `slug` (a slug, a blade), `stump` (a
  sever: a limb shot or cut off, a popped head). They map to the `pellet`, `slug` and `stump` recipes. A body blown
  apart whole (game-gib-actor.ts) does not come through that path, so it plays the stump burst once from the torso.
- The hit goes through the impact splash layer in sheets mode with the recipe's layers: baked burst kind and size,
  mist, small droplets. One burst per shotgun shot per body, as the crown already did. The mix replaces the
  `?impactsplash` crown for that hit.
- The particle spray: the recipe's spray layer decides that hit's impact gout (kind and droplet count) INSTEAD of
  the usual one, so it is not doubled. The slug recipe therefore fires the pellet gout. Left alone: the wound's
  trickle, a cut's extra gouts, the gut spill, and the whole-body gib's own gout (the recipe's spray is not added
  there).
- Floor: y = 0 on a room level, the sector floor under the hit on a sector level.
- Landings: each baked piece that lands is a mark. With decals on, a ray from the wound to the landing (so a wall
  in the way takes it), else a ray straight down, finds the surface, and the piece is deposited as a stain with a
  velocity from its flight. With decals off it is a floor splat in the sim's list. Thinned to the largest 3 (a small
  burst) / 8 (slug) / 16 (stump) per hit, never more than 48 waiting over all hits; the shipped pellet recipe has
  marks off, so 0. The schedule runs on game time: nothing lands while paused, and bullet time slows it.

**Off means off.** With both flags off a network log of the arena shows no request under `/assets/lab/blood-sheets/`
(on: the two atlases, their two sidecars and the shed file, 5 requests), no splash layer exists
(`bloodMixState().available` false) and the bleed code takes the same branch as before. The three small new source
modules are imported, as every module of the game is.

**Headless check** (Chrome headless, 1280 x 800, the arena, post-processing as shipped; hand-stepped 1/30 s frames).
`game-mix.mp4` (real speed, then quarter speed) and `game-mix-sheet.png`. Hits: one barrel of pellets at 4.5 m (which
also took an arm off: a pellet burst and a stump burst), a slug at 3 m, a head taken off (`decapitate`), dynamite at
the feet (the whole body gibbed). No shader, pipeline or console errors beyond the page's usual warnings.

- The burst shows at the wound, falls and fades at the floor; the mist shows as a red glow round the wound for the
  first third of a second. Nothing was drawn at the origin and nothing stayed hanging after its life.
- It reads brighter and sharper than everything round it (full-resolution card against the low-resolution goo), and
  it falls slowly as one rigid shape: at 5 m/s2 a burst from head height is still at waist height when it fades.
- In the player's own view at close range the gun covers most of a torso hit; the burst faces the shooter.
- The explosion's burst stays where the torso was while the pieces fly off, then drops through the fire.
- A point-blank double barrel missed in the rig (the aim helper refused the range), so there is no capture of it.
- Frame time: rAF 16.7 ms idle, 16.5 to 17.2 ms during hits, 17.1 to 25 ms over 1.5 s of an explosion (three runs:
  17.1, 20.1, 25.2), with both on; with both off 16.6 / 17.2 / 17.1. Headless Chrome on this machine is vsync-bound
  at 60, so this shows no collapse and cannot show a cost under about a millisecond. The game's own frame EMA read
  33 ms in every case, on and off.

**The blood decals, seen in game for the first time.** The system is `blood-surface.ts` +
`webgpu/surface-blood-view.ts` (commit 24fe95e06, "add opt-in persistent surface blood decals").

(a) From the game's own spray (mix off, decals on, one slug):
- Every droplet that lands is a stain, and a stain is never smaller than about 17 cm across (radius floor 0.075 m,
  ceiling 0.34 m). One slug left 53 stains that merged into ONE pool about 1.5 m by 0.8 m under and in front of the
  body. A pellet volley left about a hundred.
- It is a flat, even, saturated red with a blobby stepped edge and a few round satellite blots. No darker centre, no
  thin streaks, no drips, no dry edge: poured paint, not spatter. It hides the floor's relief completely.
- All of them were the 'wet' look on the floor (192 of 192): no smear was ever chosen, and none reached a wall in
  the arena (walls and props are untested).
- The pool grows in blobs as drops land, each at full strength at once (no fade in). No flicker or z-fighting in the
  frames. They are lit: they dim with the room and brighten in the blast.
- The cap (192) is reached after about three hits and an explosion, after which the oldest stains vanish.
- They survive an arena respawn, so the floor only ever gets redder.

(b) From the baked burst's landings (stump burst, recipe spray off):
- 8 to 16 marks land within about half a metre of each other under the wound, each raised to the same 17 cm floor,
  and merge into one blot about 0.8 m across. Same material as (a): indistinguishable from the spray's pool, and
  nothing of the burst's ropes is left in its shape.
- They arrive as the card reaches the floor (0.7 to 0.9 s), so the timing reads; the shape does not.
- With the slug recipe the whole hit left 15 stains against 53 for the shipped slug, because the recipe's spray is
  the lighter pellet gout.

**What I would fix in the decals** (not done; the wiring did not need it):
1. Size: drop the 0.075 m floor to about 0.02 m and scale by the droplet, so a spray reads as spatter.
2. Count: do not stain per droplet. Stain a share of them, or merge harder, so one hit does not spend a quarter of
   the cap.
3. Look: thickness variation inside a stain (dark centre, thin edge), satellite drops, elongation along the
   velocity (the smear rule never fired here), and a quick grow-in instead of a pop.
4. Let the floor's normal show through at the thin parts.
5. Fade or dry before eviction, so a stain does not vanish at full strength.
6. Give the burst's landings their own shape (a streak along the flight) instead of the round blot.
7. Test walls, props and a sector level: none of that has been looked at.

**Limits of this pass.** Captured in the arena only (a room level); the sector floor path is unit-tested, not
seen. The splash layer takes its lighting uniforms from the first actor alive when it is made (as `?impactsplash`
always did); whether they go stale after that actor is retired was not checked. The frames were hand-stepped, so
the video is exact game time, not a recording of the live loop.

