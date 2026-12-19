# The chainsaw, milestone 1: the saw in hand

> **Historical record of milestones 1–2c.** See the [merged chainsaw and cut balance](../2026-12-19-chainsaw/NOTES.md)
> for the current weapon, bisection rules and playtest. The limitations below describe each early build.

2026-12-06. Branch `claude/chainsaw-weapon-impl-d62596`. [Spec](../../superpowers/specs/2026-12-06-chainsaw-design.md) ·
[plan](../../superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md) · gate `scripts/chainsaw-gate.mjs`.

## What is built

Slot 9. Hold fire: the saw revs, rolls flat and pushes out; in reach of a body it bites (a harder shake) and reports the
contact. It wounds nothing. The model is `public/assets/lab/chainsaw.glb` (408 triangles, built by
`scripts/model_chainsaw.py`), held in both goblin hands.

## The gate (third run, after the fixes below)

`24 checks, 0 failed`. Headless, the bare ring page, frozen zombies. The photos are in `gate/` (ignored by git, as every
gate's are): `R-rest.png`, `V-rev.png`, `B-bite.png`.

| Measure | At rest | Revved in air | Biting |
| --- | --- | --- | --- |
| Rear grip (px) | 998, 979 (below the 800 px frame) | 951, 887 | 1105, 892 |
| Bar's nose (px) | 683, 558 | 638, 456 (reticle 640, 400) | 908, 343 (reticle 960, 256) |
| Grip to nose (px) | 526 | 533 | 583 |
| Stations on the bar in frame, of 56 | 32 | 46 | 48 |
| Clipped share | 0 | 0 | 0.125 |
| Mean luma | 84.7 | 106 | 93.2 |

The bite, with the reticle set off-centre (`setAimPoint(0.5, 0.3)`): the contact is 351.8 px from the screen centre and the
bar is 22.05 degrees off the camera's forward, so the saw follows the reticle. The body's wound count did not change.

**What the gate does not prove.** It passed 24 of 24 on its first run too, when the saw at rest was almost wholly hidden
behind the left hand: the exposure measure samples the brightest pixel near the bar's line and was reading the hand. The
photos were judged by eye. It does not exercise the canvas mousedown (headless Chrome cannot take pointer lock), and it
checks that the chain's counter advances, not that the texture is seen to move.

## The look pass

- **The carry.** First, the bar lay along the eye's own aim line, so it was seen end-on and read as a 70 px stub. Now the
  saw is low on the right and the bar converges on the aim: `SAW_POSE.rest` grip (0.19, -0.26, -0.28) rot (0.15, 0.20,
  0.10); `out` grip (0.22, -0.30, -0.40) rot (0.44, 0.35, 1.40). The contact trace still runs from the eye along the
  reticle, so only the drawing moved.
- Nothing else was tuned. The model's colours are the script's first values.

## What the review found, and what was done

- **The shake's phase** was `rate x elapsed time` with the rate changing during a rev: after ten minutes the grip got
  per-frame noise through every rev change. The phase is now carried in the state (`SawState.phase`), with a test.
- **A flickering contact** counted a bite every other tick. A bite now survives `SAW.biteGrace` (0.15 s) without contact.
- **A blur or lost pointer lock** let go outside the recorded input. It now queues the recorded release (`x0`).
- **`press()`** returned a stale true. Fixed.
- **Left for later:** `dispose()` does not cancel the two async loads or free the rig; a third identical PMREM room
  environment is built at boot (the flail and the axe each build one); the stand-in is hidden, not removed. No
  `pointerlockchange` test, and no unit cover of the GLB path (the gate is its only check).

## Reach against the drawn bar (open, for the owner)

`SAW.reach` is 0.9 m from the eye, the spec's number. Pushed out, the drawn nose is about 0.9 m out, so a body at 0.9 m
is touched by the nose alone, and a body at 0.5 m has most of the bar drawn inside it. Milestone 2's cut depth is the
natural place to settle this: the depth the bar has gone in is what the wound should read.

## Not measured

Cold boot against the base branch. The plan asked for it; it was not done. The saw adds one 20 KB GLB, four standard
materials, one 16 x 4 texture and a third PMREM environment, and no shader of its own.

## For the owner's look

- The saw's shape, colour and carry are first guesses. The body is flat boxes with no normal map.
- The left hand lies open on the top handle; it is not closed round it. The right fist is mostly below the frame.
- Revved, the bar is a plain grey plate seen from above; the chain's teeth show only along its edge.
- Rolled flat when pushed out, because a saw held still cuts level (spec section 2).

## Milestone 2a: the growing cut (2026-12-06)

Gate `scripts/chainsaw-gate.mjs`: **59 of 59**, scenarios R, V, B, X and the new C (still bite), D (dragged bite),
P (pull), H (body held). Spec section 10 has what differs from the design.

| Scenario | Measured |
| --- | --- |
| C still bite | one wound, kerf 0.035, slot 0.24 m; bite depth 0.02 → 0.099 → 0.15 m over 0.83 s, the wound's the same; plane normal y 0.91 (bar pitched 24° down); one bleed emitter |
| D dragged up | one wound, 0.240 → 0.376 m long, plane normal [1, 0, 0], depth 0.15 m |
| H held | root moved 0.052 m (first 0.3 s), 0.071 m (next 0.6 s), 0.020 m (last 0.6 s); meter 0 → 0.40 (0.9 s) → 0.70 (1.5 s); standing, mind in stagger throughout; 10 of 90 ticks off the body |
| P pull | player drawn 0.128 m (gap 0.965 → 0.837 m), no retreat |

**The first gate run failed the look and one check.** A still bite's 0.10 m slot was clamped to kerf 0.015 and
0.07 m deep (`stampCut`'s per-half-length limits; the unit tests stub `stampCut`, so only the gate saw it), and the
chest was under one glossy blob of blood: every rewrite registered a new bleed emitter and a gout fell every 0.2 s.
Fixed: slot 0.24 m, one emitter a cut, gouts every 0.5 s. A code review of the six commits found the rest (the cut
shrinking on a drag back, the normal flipping with drag direction, a cut a tick when the aim flickers between two
bodies, the last cut deepening away from the bar, phantom cuts on a melting body, the wound's age resetting).

**Photos** (`gate/`, git-ignored; `-dry` are bites with bleed off from the start):

- `C-still-bite-dry`: a wide level gash across the upper chest with swollen lips, about half the chest wide. It
  reads as an open wound, more a mouth than a sawn slot. A pale pink shape shows inside it (bone or an artefact; not
  chased). **The bar does not visibly reach the gash**: the saw sits low and only the engine and a hand show.
- `D-dragged-bite-dry`: a vertical slot down the midline, dark inside, ragged edges, the toothed bar entering its
  lower end. This one reads as a saw cut. A small pale flap sits under the reticle.
- Wet: drops and streaks down the belly now, but a glossy red mass still sits over the wound and hides the slot.

**Open after 2a**

- The look is the plain cut's. The sawn lips, the mulched interior, flesh bits and blood on the bar are 2b.
- On a still bite at the chest the bar is not seen entering the wound (the milestone 1 carry).
- The blood still pools as a blob over the cut instead of throwing along the chain.
- The pull has 0.13 m of travel at `pullStop` 0.75 (spec section 10): the owner's call.
- No frame-time number under a bite; soldiers and cultists unchecked.

## Milestone 2b: the sawn walls (2026-12-06)

A saw cut wears splayed lips (`march/saw-walls.ts`). Spec section 11 has what differs from the design and the final
`SAW_WALL` values; [plan](../../superpowers/plans/2026-12-06-chainsaw-m2b-sawn-walls.md).

**The gate.** `64 checks, 0 failed` with the walls (`sawage=0.6`), and `64 checks, 0 failed` under `SAW_PLAIN=1`
(`?saw=plain`, photos written as `<name>-plain.png`). Run again after the review fixes below; both runs boot with zero
console or device errors. The WGSL compiled on its first GPU boot. Boots with `?crown`, `?pom=wound`, both,
`?saw=plain` and the normal-gradient probe page were clean.

```bash
export LAB_VITE_PORT=5247 LAB_CDP_PORT=9247; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
node scripts/chainsaw-gate.mjs 5247 9247              # the walls
SAW_PLAIN=1 node scripts/chainsaw-gate.mjs 5247 9247  # the control
```

`SAW_AGE=<s>` pins another wall age for the stills; `MID=1` adds two photos inside D's dry drag; `ONLY=C,D` runs just
those scenarios.

**Frame time** (`timeDraws(60)` medians at 1280 x 800, scenario C, the chest filling the view):

| | Walls | `?saw=plain` |
| --- | --- | --- |
| Idle | 10.8 to 11.0 ms | 10.9 to 11.3 ms |
| In a bite | 14.1 to 14.2 ms | 13.6 to 13.9 ms |

Idle is not measurable; a bite costs about +0.4 ms. Taken one tuning constant before the final values, by alternating
`ONLY=C` runs in one Chrome: the first run after the servers start reads 3 to 5 ms high (the rerun after the review
fixes printed 16.7 / 20.5 ms for the walls, run first, and 12.5 / 14.6 ms plain, run second; those are not a
comparison). A sawn wound in view with no bite in progress was not measured.

**Photos** (`gate/`, git-ignored), as rerun after the review fixes:

- `C-still-bite-dry`: the level gash across the upper chest now has a dark red scalloped wall along both lips, a few
  broad points a side, with wet glints; the pale pink shape inside is still there. The upper wall runs up into
  the shadow under the chin.
- `C-walls-side-dry`: from 60 degrees round, the walls stand proud of the chest as a ragged dark red collar round the
  slot, a few centimetres high.
- `D-dragged-bite-dry`: the vertical slot down the belly has ragged dark walls along its lower two thirds, the bar
  entering at the bottom. **The upper third of the slot is bare**: the walls stand on the cut's chord plane, and with
  the bar pitched down the skin there is proud of the plane and buries them.
- Wet shots: the blood mass from 2a still sits over the wound and hides slot and walls.

**Tuning after the first GPU look.** The plan's walls were thick and few-fingered. thickBase / thickTip 0.30 / 0.12 →
0.20 / 0.07, fingerFreq 2.4 → 4.2, lobeFreq 0.9 → 1.4, petalLo 0.35 → 0.25, lipschitz 0.7 → 0.6, entrySide 1.5 → 2.4,
otherPart 0.8 → 1.2. `otherPart` was raised to lift the dragged cut's buried walls and is capped there: past it the
wall climbs neighbouring parts (the chin, on a chest cut), and `sawWallReach` now counts its slack against the cut's
2 half-lengths of reach.

**What the review found, and what was done**

- **The fingers were re-dealt on every rewrite of a dragged cut.** Their noise was seeded with the half-length, which
  grows 30 times a second. Now seeded by the owning part's primitive span and the kerf. With `MID=1`, the three dry
  drag frames (after the fifth, sixth and last aim step) show the same large pointed flap on the left wall and the
  same pair of glints under it; the same three frames with the old seed line put back show a different set of flaps
  in each. The view moves between the frames (the aim is the drag), so this is by eye. The along coordinate still
  runs from the slot's midpoint: on a growing cut the fingers slide at half the drag's speed. Not measured.
- **The field was not pinned.** `sawWallField` mirrors `sawWall` on the CPU for the tests: over flat skin and a 6 cm
  limb, at the still and a dragged half-length, risen and settled, the early-out bound never exceeds the distance, the
  wall's surface stays inside 2 half-lengths, and the blended field's slope is under 1.3 at the 99th percentile where
  the wall is the nearer surface (a probe over the same cases read about 1.0 to 1.2). Single samples on the wall's seams (the centre line, the end
  clip) read far steeper.
- **`live` could stick** when a body left the world mid-bite. The flag now comes off the wound object first.
- **The throw end swapped for one write at the drag's latch**: the ends were ordered by the contact's chain, which is
  traced with the previous write's plane and is square to the new segment on that write. The order is now decided
  from the segment's own plane, once for the level slot and once at the latch, and kept for the bite.
- **`?saw=plain&crown` was not the old `?crown` text** (a reworded comment). It is again, to the byte.

**Open after 2b**

- The walls follow the chord plane, not the skin (the dragged cut's bare upper third). A design change, not tuning.
- The fingers slide along a growing cut; the record has no bit for which end holds still.
- Settled walls stand about 2 to 4 cm (7 cm is the transient peak), and read as a few broad flaps a side.
- `entrySide` 2.4 (8.4 cm) is near an arm's thickness: a cut on an arm may grow a wall on the far skin. Untested.
- The rise, settle and flutter have never been watched in motion; only their arithmetic is tested.
- Soldiers and cultists unchecked. Everything listed open after 2a still is.
- 2c: the mulched interior, blood on the bar, flesh bits.

## Milestone 2c: the mulched interior, blood on the bar, flesh off the cut (2026-12-07)

Spec section 12 has what was built, every number that moved and the faults;
[plan](../../superpowers/plans/2026-12-07-chainsaw-m2c-mulch-blood-bits.md). `origin/main` was merged first
(`16931b656`): crowns and the crater-wall relief are on by default under the walls now.

**The gate.** `78 checks, 0 failed` with the walls, and `78 checks, 0 failed` under `SAW_PLAIN=1`; zero console
errors in both. Run as in 2b (above). New scenarios and switches:

- **K, blood on the saw** (after B, before the wet scenarios). `sawSetBlood(1)` reddens the bar, photographed at
  rest and revved, clean and soaked (`K-saw-clean`, `K-saw-soaked`, `K-rev-clean`, `K-chain-a`, `K-chain-b`); then a
  2 s bite from a level of 0 (`K-ground`) and 10 s let go. `ONLY=K` runs it alone. K leaves the saw clean, a cut on a
  spare zombie of another room and its chunks in the saw's meat pool, and steps the room on by 12 s.
- **F, flesh off the cut** (after D, before the pull). Waits for `meat-chunks.glb` and for the meat pool's warm to
  go quiet, then a 3 s bite on a spare zombie: `F-flesh-mid` (stepped until a flying chunk is well inside the frame),
  `F-flesh-after`, `F-flesh-floor`. The bleed is off for it, as booted. `FLESH_WET=1` turns the bleed on (the bite as
  played); `FLESH_OFF=1` switches the throws off through `sawSetFlesh(false)` and is the control for F's frame
  times (its flesh checks are then printed, not counted); `FLESH_TRACE=1` prints each flying chunk's screen position
  and adds three photos after the mid one.
- **The interior photos.** C and D also take `C-interior-dry` and `D-interior-dry` (and their `-plain` twins, the
  control: the page's `layered` relief) with the page's capture camera (`setCaptureView`), 0.4 m from the wound on
  its outward normal, tilted 20 degrees along the slot. That camera leaves the saw's model out of the draw.
- **At boot** the gate counts the meat pool before and after slot 9 is selected (the saw's pool is warmed from the
  first equip) and checks the saw boots clean.

**The boot now waits for both background compiles** (the gib's and the crowd's). 2b's "the first run after the
servers start reads 3 to 5 ms high" was a race with the crowd pipeline's compile: until it is ready the bodies draw
down another path. Measured on the same still frame: 14.4 ms idle and 17.8 ms in the bite with the crowd compiling,
11.0 and 14.2 ms ready, and a sawn cut's walls are lit darker on the slow path. Photos and numbers from before this
change (`gate-pre-merge/`, and the 2b tables above) may be of either path.

**Measured**

| What | Number |
| --- | --- |
| Bite, frame median, walls and mulch (`timeDraws(60)`, 1280 x 800, scenario C) | 14.1 ms; 14.0 ms at the post-merge baseline; 13.6 ms under `?saw=plain` |
| Bar's red minus green, revved (K) | 0.63 clean, 33.68 soaked |
| Bar's red minus green, at rest (K) | -9.83 clean, -0.28 soaked |
| Soaked revved bar on screen | about RGB 107,55,55 (92,70,70 before the review round's albedo 3.0 and envKeep 0.12) |
| Blood after a scripted 2 s grind | 0.561 |
| Drying over 10 s | ratio 0.9200 = exp(-10/120) |
| Flesh throws in F's bite | 13 in 2.88 s on the body |
| Saw's meat pool warm, ring page | 0 meshes before the equip, 192 after, one a step, about 3.2 s |
| Bite with the flesh, as played (`FLESH_WET=1`) | 19.6 to 20.0 ms; 19.4 to 19.6 ms with `FLESH_OFF=1`: about 0.2 ms, near the timer's noise |
| Cold boot `drawOnce` | about 1000 ms before and after the flesh pool |

**What the photos showed**

- `C-interior-dry`, `D-interior-dry`: the plan's preset gave black hard-edged blotches; after the one tuning round
  the relief is softer and far less black. The walls are brown-orange, not wet red, worst on the dragged cut (the base colour is 2b's wall colour and
  the relief barely moves it). They read as wet and folded more than as chewed. A pale bone or organ shape at the
  slot's floor is the brightest thing in the wound; it was there in 2a.
- `K-chain-a`, `K-chain-b`: revved and soaked the bar's face is red. No wet glint shows, and the engine's spatter
  dots do not show even at a full soak. `K-saw-soaked`: at rest the bar is edge-on and the change is subtle.
- `F-flesh-mid`: the chunks are near-black as they leave the cut. `F-flesh-floor`: pale pink on the floor. Probably
  the mesh torch's cone missing the screen centre at 0.6 m (inferred, not confirmed). Each chunk is in view for
  about 0.15 s. With `FLESH_WET=1` the cut's gouts hide them entirely.

**Not looked at, not measured**

- Nothing has been watched in motion: the photos are stills.
- Non-sawn wounds were not photographed (unchanged by construction and by the `?saw=plain` golden).
- Blood riding with the chain's links is arithmetic (`chainBloodScroll`'s test), not seen.
- The saw's blood under a strong direct light (only the dim ring page was used), and the stand-in bar's blood.
- A sawn cut on an opened head-split half (the frame was checked by reading; spec section 12).
- A bite inside the 3.2 s after the first equip, while the saw's pool is still warming.
- Arm cuts, soldiers and cultists. CI on these commits (not pushed).

**Open after 2c**

- The interior's colour (brown-orange, not red) and the pale shape at the slot's floor.
- The chunks' lighting (a near fill light), and that the bleed hides them in normal play.
- Demo replay can diverge with the saw: `throwSawFlesh` throws nothing before `meat-chunks.glb` is ready, and a
  flying chunk's blood trail draws from `rngStreams.bleed`. `main` has the same hole for gun-crater meat. Fix for
  both: hold demo record and replay start until the meat is ready.
- The pure pool helpers in `game-meat-gib.ts` and `game-mesh-gibs.ts` sit beside three imports; move them before
  the Rust port.
- Everything listed open after 2b still is: the dragged cut's bare upper third, the sliding fingers, the pull's
  `pullStop`.
