# Combat, weapons and gore

Weapons, gibs, blood, burning, decapitation, shot visuals, the viewmodel. Part of the task wiki: [TASKS.md](../../TASKS.md) is the front page. Sections are newest-first where dated; each keeps its own history.

## Organic wounds: gun wounds torn like the saw's — 2027-01-02

Built to choose from, **off by default**, not merged. `/sdf-game.html?level=arena&spawn=zombie&woundlook=mixed`
(or `torn`, `burst`, `gash`, `calm`, `today`); `;` cycles them on the wounds already there, `__sdfGame.setWoundLook(name)` from a script.

- Why today's look the same: the crown and hole noise is seeded by the radius, so wounds of one size are one shape.
- Each ripped wound has a seed, a long axis, splits, strands and fine flaps of fixed size. Shape in `wound-rip.ts`,
  WGSL in `march/rip-walls.ts` (empty without the switch), derived at upload from the same wound record.
- Owner (2027-01-02) likes `mixed` and wants the old looks kept for weapons with a defined pattern:
  `?woundlook=mixed,pellet:today` or `__sdfGame.setWoundLook('today', 'pellet')` (pellet, slug, splash, flail, blast).
  `mixed` leaves about one splash in four as the shipped crown; `calm` is `mixed` with lower pellets. More playtests to come.
- Fixed after the first playtest: pale patches that came and went as a limb moved or the player stepped back.
- Fixed for every look, defaults included (2027-01-02): white rings round plain bullet holes on SD-skinned enemies.
- Fixed for every look, defaults included (2027-01-02): the crown bleaching white between its flaps from about 2 m.
- Open: cost in ms on a quiet machine, red specks on an arm beside a torso wound.
- [Findings, cost and how to retake the pictures](../dev-notes/2027-01-02-organic-wounds/README.md)

## Bullet-time environment: air trails, wall debris, deeper holes — 2027-01-01

Owner's direction: F.E.A.R. and The Matrix. Design accepted in outline.
[Spec](../superpowers/specs/2027-01-01-bullet-time-environment-design.md).

All on by default since 2027-01-02, by the owner's word. Not yet merged.

- [x] 1 Air trails (`?bullettrails=0` off); 0.7 ms at the 48-trail cap
  on a quiet machine, 1.4 on a busy one (target 1). [Notes](../dev-notes/2027-01-01-bullet-trails/NOTES.md) ·
  [x] 2 Stone chunks and dust (`?walldebris=0` off); 0.5 ms with the caps full,
  0.9 ms in a cloud 1.5 m away. [Notes](../dev-notes/2027-01-01-wall-debris/NOTES.md) ·
  [x] 3 Sparks, metal, wood, soft, under the same switch ·
  [x] 4 Deeper holes (`?markrelief=0` off); 0.3 to 0.4 ms over the flat holes, cheaper
  close up. [Notes](../dev-notes/2027-01-02-mark-relief/NOTES.md) ·
  [x] 5 Full-volley tuning; 0.4 to 0.5 ms a frame for all together.
  [Notes](../dev-notes/2027-01-02-volley-tuning/NOTES.md)

## Damage marks: bullet holes, slug craters, blast soot — 2027-01-01

Rounds (the player's and enemies') and blasts leave lasting marks on walls, floors, ceilings and doors, in room and
sector levels. Clipped to the drawn level triangles and multiplied over the lit wall, in one draw. On by default;
`?damagemarks=0` or `__sdfGame.setDamageMarks(false)`. [Notes, cost and captures](../dev-notes/2027-01-01-damage-marks/NOTES.md)
· `npm run context -- damage-marks`. Branch `claude/damage-decals-b95318`.

- [x] Pellet holes, slug craters with cracks, enemy rounds, soot from dynamite, barrels and rockets. Marks ride door
  leaves and lifts. Caps: 384 holes, 40 scorches, oldest dropped first.
- [x] Owner's look (2027-01-01): good enough for now.
- [ ] Iterate on the look later: overlapping soot goes very dark. Sizes and blast reach are `MARKS` in `damage-marks.ts`; the drawing is `webgpu/damage-marks.wgsl.ts`.
- [ ] A breathing flesh wall swells over its marks and hides them (`?breathe=0` shows them).
- [ ] Not asked for: one look for every material (metal, flesh and stone walls all chip alike: step 4 above answers this), and imp fireballs leave no soot.

## Blood paint: baked floor blood — 2026-12-09

Owner's direction: hits leave spatter that stays for the whole level. Floor landings are baked once into
world-space paint tiles (0.5 m, 128 px, 8-bit RG `DataArrayTexture` that grows) instead of being geometry drawn every
frame, so nothing has to be capped and dropped. Spec
[`2026-12-09-blood-paint-design.md`](../superpowers/specs/2026-12-09-blood-paint-design.md) (final state: its
"Revision 2026-12-10" section), plan [`2026-12-09-blood-paint-phase-a.md`](../superpowers/plans/2026-12-09-blood-paint-phase-a.md),
[notes and captures](../dev-notes/2026-12-09-blood-paint/NOTES.md). Branch `claude/blood-decals-rework`.

- [x] **Phase A, the arena floor: done, look accepted by the owner (2026-12-11).** The first look (small rosettes,
  one drop in five, drying to matte) lost to the old stains, so revision 1 bakes the old stain look: the old `sbMask`
  ported to TypeScript and rasterised into a 32-sprite bank, the old sizes (15 to 35 cm, every drop stamps, the old
  smear rule), the old wet colour and finish, and **nothing dries**, on floors or on walls (the old stains' clock
  drying and crack striation are off; `'dry'` stays as a dev look). After the review: coverage `R / 0.55` (the smear
  halo stays translucent), the world-aligned waves removed (they tiled), `warmPaint()` at precompile (the first-stamp
  hitch went from 5 to 19 ms to under 1 ms), and a stamp queue that keeps to 1 ms a frame but catches up past 48
  queued, up to 4 ms. Final numbers (2026-12-11): worst stamp frame 0.4 to 1.0 ms; coverage 0.89x to 1.0x the old
  stains; 60 s later identical; cold `drawOnce` median 274 ms. Flat, merged pools (one sheet where the old stains
  layered) are accepted as they are. Walls and props keep the old geometry stains; ceilings are dropped.
  `?bloodpaint=0` for the old stains everywhere, `?bloodpaintlayers=N` for the starting layers,
  `__sdfGame.setBloodPaint(bool)`, `__sdfGame.bloodPaint()` for stats.
- [ ] **Phase B: fading, reuse and the budget across a level.** At `maxTiles` (1,024, clamped to the device) phase A
  drops new tiles and counts them; B fades the least recently painted tile and reuses its layer, plus a long-fight
  test that fills the budget. Wall tiles (also listed under the spec's phase B) only if the old wall stains
  stop being good enough.
- [ ] Phase C, later: GPU compute stamping if CPU stamping shows in a real level; "other" surfaces and sector
  levels (E1M1: floors at several heights, props, moving doors).
- [ ] Next spec: pools that spread under dead bodies, painted into the same tiles.

## Blood sheets: baked fluid flipbooks — 2026-12-07

Owner's reference: viscous, ragged sheets of blood thrown into the air (the Gears of War series). Spec
[`2026-12-07-blood-sheet-flipbooks-design.md`](../superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md), plan
[`2026-12-07-blood-sheet-flipbooks.md`](../superpowers/plans/2026-12-07-blood-sheet-flipbooks.md),
[notes and sheet](../dev-notes/2026-12-07-blood-sheets/NOTES.md).

- [x] First slice, lab only: one baked `impact` burst played on a lit card, a sprite mode of the impact splash layer
  (`/sdf-blood-compare.html`, sprites `Baked sheets`). Measured at 0.30 s: one connected piece (99 to 100% of the
  blood, against 22 to 46% for the procedural sprites) with a torn outline, but small (0.66 to 0.83% of the frame; the
  1.5% gate fails) and 0.43 ms dearer on the GPU than the procedural sprites at eight hits (1.39 against 0.96 ms; that
  gate fails too). No strings or ropes, an even bright red, and a doubled pair at three-quarter view.
- [ ] **Owner's call on the look.** Then, each on his word: the game switch
  (`__sdfGame.setImpactSplash({ sprites: 'sheets' })`), a `fountain` burst for stumps, a `fling` burst.
- [ ] Open before the game switch: card size (`BLOOD_SHEET_TUNING.sizeMul`), the bake's missing fingers and tail, the
  side/front cross-fade at three-quarter view, the shader's four samples where two would do, no mips.
- [ ] Later specs: arcing ropes; stains where a sheet lands.
- [x] **In the game behind a switch (2026-12-07), then ON BY DEFAULT and merged (2026-12-08, PR
  goblincore/blud#150).** `npm run dev:blood` opens the arena as shipped; `?bloodmix=0` and `?surfaceblood=0` turn
  the mix and the decals off; live: `__sdfGame.setBloodMix(true | false | 'pellet' | 'slug' | 'stump' |
  'sheets-only' | {...})`, `bloodMixState()`, `setSurfaceBlood(bool)`. Each hit plays a recipe by hit kind
  (`blood-mix-hit.ts`), the recipe's spray replaces that hit's usual gout, the burst falls to the floor and its
  landings become blood decals (or floor splats with decals off), at most 3 / 8 / 16 per hit and 48 in flight.
  Wiring in `webgpu/game-blood-mix.ts`.
- [x] **Burst behind the body (2026-12-08): draw order, not depth.** The splash layer now draws in the SDF layer's
  `lateScene` after the bodies are composited (`webgpu/game-wound-vfx.ts`), plus a small camera slide
  (`?sheetslide=<m>`).
- [x] **Variety (2026-12-08).** Four baked bursts (`impact`, `impact-b/c/d`, `BLOOD_SHEET_BURSTS`), one per hit by
  seed, and per-hit rate, start offset, stretch and axis tilt (`variationOf`); the landings follow the same numbers.
- [x] **Multi-angle and 128 px (2026-12-08).** Four side views per burst, picked by where the camera stands around
  the burst (`burstFrame`, `sheetAngleOf`, cross-faded), packed into 128 px atlases (the default; `?sheetres=256`
  for the old single-angle set). The front card turns with the burst frame, so marks land under the picture.
  How to add a burst, the angle convention and the salts in use: the
  [handoff](../dev-notes/2026-12-07-blood-sheets/HANDOFF.md) ("What will bite you next").
- [x] **Decals: reworked as blood paint (2026-12-09..11).** Floor blood is now baked paint with the old stain look;
  see [Blood paint](#blood-paint-baked-floor-blood--2026-12-09) above. Was: every droplet a stain at least ~17 cm,
  one slug a flat red pool ~1.5 m across, popping in at full strength, the 192 cap full after about three hits.
- [ ] Rigid fall: the burst drops as one picture, and an explosion's burst stays where the torso was.
- [ ] Cost of the whole mix (rope burst, mist, four bursts, the angle cross-fade) never measured; use
  `benchSplash`'s GPU pass time, not frame time.
- [ ] Bake polish: knobbly first two frames, crowded root late on, no clear tail.

## Melt death in the game — 2026-11-14

Branch `claude/melting-dying-animation-6cffdd`. The lab's zombie melt (X5.melt, 2026-09-03) checked, repaired and brought
into the game.

- [x] **Still worked only on the origin.** The melt spread from the WORLD axis and pooled at the world's y = 0.09: a body
  that had wandered (or any body in the game) was thrown sideways. `melt.ts` now takes a `MeltFrame` (axis + floor).
- [x] **The pool was the render proxy's outline.** The march's smin compounds across ~60 prims crushed onto one plane, so
  the field ran out past a metre and the visible puddle was a square (the proxy box). `meltBlendK`: the fuse peaks while
  a prim sags and relaxes to `pooledK` as it pools; `remeltClusters` pads for what bulge is left. Pool retuned thinner,
  wider, uneven edge (`ragged`, `swell`); the skeleton now lies in it.
- [x] **In the game:** `ZombieActor.beginMelt / stepMelt / melting / meltProgress` (game-actor.ts), `game-melter.ts`
  (`meltActor`, `stepMelts`, bone groups as bone-only chunk pieces). A melting body is a corpse to every reader, takes no
  hits, and a set puddle does no per-frame work. Test: `game-actor-melt.test.ts`.
- [x] **Slot 8, the melter:** placeholder primitive prop, one verb (melt what it hits). Console: `__sdfGame.meltActor(id?)`,
  `fireMelter()`, `melts()`. Foot bones now group with the shins (they rode in the cage, which then never fell).
- [~] **Too white, not fleshy (owner, 2026-11-14, in the game).** Measured with a headless arena capture
  (`.lab-tmp/melt-probe.sh`, scratch) and debug stop 34 (`?afterhit=1`): the albedo was right (80% red by a third of
  the melt) and the lit frame was tan and white. Cause: highlights. The melt set an absolute wetness of 1.6 on all
  flesh, and under the torch the white specular sat on top of the red. Now: wetness rides the point's own red
  (`meltRed`) and goes DOWN on it (`wet.wgsl.ts`), the list lights' highlight drops on the same factor
  (`light-list.wgsl.ts`), and the red is purer (`MELT_RED_DEPTH` 0.75, `MELT_RED_PURITY` 0.12) so the per-channel
  highlight shoulder cannot drain it. `MELT_SKIN_KEEP` 1.08, `MELT_SKIN_RED` 0.92. March goldens re-recorded. Owner
  to judge; the lab melt was not re-shot after this.
- [~] **The red follows the melt, in streaks** (owner, 2026-11-14: the patches came all at once, "shimmery pixely",
  before anything melted, and the pattern swam). The red ramp of a point is now its own prim's melt (read in the shader
  off the radius the rest row still has) plus a slow capped creep (`MELT_RED_FULL_U` 0.3, `MELT_RED_CREEP` 0.5); the
  patch field is bigger, softer and stretched along the body (`MELT_SKIN_PATCH_FREQ` 3.2, `SOFT` 0.3, `STREAK` 0.22);
  the rest rows are uploaded UNMELTED so the pattern is pinned to the flesh. Judged on stills only: the swimming fix
  is not confirmed in motion, and the lab was not re-shot. Open: the chest stays pale late; "more melty" flesh
  (drips, warp) is geometry work not started.
- [~] **Meltier shape** (owner, 2026-11-14): `MeltBodyTuning` `stagger` 0.18 (each prim runs ahead of the front by
  its own amount), `stretch` 0.12 (a prim's lower end leads), `neck` 0.25 (cross-section thins mid-melt, on scale x/z;
  the radius is left for the shader's melt read). Rate 0.625 to 0.5 (2 s). Arm and torso flesh now sloughs down in
  hanging runs. Stills only. The gate's "never grows taller" now checks the top and the floor (the lowest bottom
  wobbles by millimetres as prims pool at different moments).
- [~] **Playtest round 2 (owner, 2026-11-14/15).** (1) Blotches too fast: the cause was the bare-bone fold, on from
  the first frame, which re-shades the whole body at once (dark bands on the arms, the skull through the face). It now
  starts at `MELT_BARE_AT` 0.3; the red ramp's soft edge sits above the threshold and the creep is slower
  (`MELT_RED_CREEP` 0.35, `MELT_RED_FULL_U` 0.45). The shader's melt read uses the posed radius on the rest row (pose
  stretch read as melt). (2) Paused before melting: the body now walks into its melt, slowing to a quarter speed, and
  holds from `MELT_MOTION_UNTIL` 0.3; it reads as a corpse only from there; the melt frame follows it. (3) Flesh ran
  along the arm: the outward spread starts only past 60% of a point's own melt (down first, out later); six small
  flesh bits drop early (`MELT_GOB_AT`, `spawnMeltGob`). (4) Kit and prop: handed to `kitRemains` on a gentle launch
  at progress 0.22 (`dropKit`) instead of retired. Stills only for all four; the kit drop was not seen (the arena
  soldier showed no kit pieces in the capture), the gobs were not seen in a still, and the skull still pops through
  the face at 30%. `boneShow` (thin bones until their flesh melts) is in but did not remove the bare-fold bands.
- [~] **Four additions (owner said yes to all, 2026-11-15).** Stills only, none seen in motion.
  (a) Melts from the hit: `beginMelt(hitWorld)`; a point's front height is the lesser of its own and
  `MELT_HIT_LEAD` 0.15 + distance x `MELT_HIT_SPREAD` 2.5 (about 0.4 m round the hit goes early). The melter passes
  its trace's hit. (b) Drips: `onMeltDrip` to `spawnMeltDrip`, a slowed half-count pellet gout straight down
  (the full gout sprayed streaks all round). (c) Slump: at `MELT_SLUMP_AT` 0.42 the body is let go as its ragdoll
  (forced collapse) and steps to progress 1, so what is left sags as one thing while its bone groups drop out.
  (d) Pool afterlife: `MELT_AFTER`, 2.5 s of 30% more spread easing out; `meltDone()` is the new "nothing left to
  do". No bubbling. Not checked: the slump on a sector level or against walls, and a non-zombie's authored fall.
- [~] **Owner's recording, 2026-11-15 (three notes).** (1) Drips too big: now a short pulse of the wound bleed's
  droplets (`spawnWoundDroplets`, tight and slow), not a gout. (2) "Weird double animation": not pinned down. Best
  guess from the recording: the flesh pools and THEN the skeleton comes apart as a separate event (the ragdoll slump
  plus the bone chunks' clatter). `__sdfGame.setMeltSlump(false)` turns the slump off for an A/B; the owner offered a
  clearer capture. (3) Mesh skull and eyeballs: a melting body now shows its MESH skeleton (`MELT_SDF_BONES` false;
  game-main keeps its segment sources, each group leaving as it is released, organs with the cage), which also ends
  the skull popping through the face; two eyeballs (`eyeballPrims`, tag 'eye') tumble out when the skull group goes.
  The eyeballs were not seen in a still. The lab still uses the SDF bone path.
- [~] **Bones fall as the mesh** (owner, 2026-11-15: the skeleton started as the textured mesh and turned into the
  SDF bones as it dropped). `SegmentMeshRenderer.dropSegments(owner, sources, vel)`: each segment of a released group
  leaves as a loose mesh (same geometry and material, its drawn pose) on the mesh-gib physics, in the skull-plate pool
  (cap 32; a full skeleton is most of it). `spawnMeltBone` falls back to the SDF bone chunk only with no mesh
  skeleton. Seen in a still: ribs and long bones lie in the pool textured. Not checked: two bodies melting at once
  against the pool cap; the support (box corners) makes long bones rest a little high.
- [~] **Starts where it was shot, and varies** (owner, 2026-11-15). `hitHeight`: the front's height for a point
  blends its own height with its eased distance from the hit, weighted by how high the hit is (feet: the plain
  feet-up melt; head: from the head down; the skull, cage and pelvis then hold until the slump). `rollMelt`: each
  melt rolls its rate (0.8 to 1.25), stagger, stretch, spread, a lean direction (up to 0.22 m), its slump time (one
  in five slumps late) and which early gobs drop, from the actor's seed and a page-wide melt count. Head shot seen on
  stills: skull bared first, flesh slides to the belly by 30%, a bare skeleton stands from about 45% to the slump
  (long). The variance was not seen (each capture is a fresh page, so the same roll).
- [~] **Flesh lets go instead of drawing into a tube** (owner, 2026-11-15, bullet time: "the arms slough off in one
  big long tube"). `MeltBodyTuning.maxStretch` 1.5: once a prim's ends are pulled apart past 1.5 times its own length
  (or width), the upper end follows the lower one down, so the flesh draws out a little and then drops as a lump.
  Seen on stills (feet-up melt): the forearm flesh comes away at the wrist and the arm bones stand bare. Not seen in motion.
- [~] **Long flesh gathers into drops** (owner, 2026-11-16, playtest shots: the arm flesh still hung off the bone as
  straight sleeves; "avoid any long linear tube objects"). `MeltBodyTuning.gather` 0.3 by `gatherBy` 0.4: a prim
  longer than twice its width draws its upper end down into its lower one as it melts and fattens on its
  cross-section scale (radius untouched: the shader reads melt off it). Stills (feet and head shots): no sleeves, the
  arm bones bare early with a lump at the wrist. Not seen in motion. Merged with main the same day (new skeleton kit).
- [~] **The melt wave** (owner, 2026-11-16: the gathered drops were "still tubes just shorter"; asked for a sine
  distortion). `mapBody` reads a melting instance at a point pushed about by three sines of its position
  (`march/melt.ts` `MELT_WAVE_*`: 2.2 cm, a 31 cm wave, full by progress 0.3) and scales its distance by 0.6 so the
  march does not tunnel. `mapLean` has no wave, so the lean walk stands down for a pixel with a melting slot. Stills:
  every limb and the trunk come out lumpy and bent, no straight edges, no holes; the unmelted head is bent too (the
  wave is per body, not per part). Not seen in motion; frame cost with a melting body on screen not measured.
- [~] **Wave retuned, limbs curl instead** (owner, 2026-11-16: liked the wave but "too intense", the melt "falls
  through" it (swimming), and wanted more on the arms, less on the body). The field wave is down to 0.8 cm and its
  phase reads x and z only, so flesh falling straight down keeps its place in it. Limb prims get a per-prim BEND
  (`Primitive.bend`, `curlArm` 0.9 / `curlLeg` 0.45 of the prim's length, in mid-melt only), which belongs to the
  prim and rides it down; trunk and head get none. `gather` relaxed to 0.5. Stills: a curled rope at the wrist, calm
  trunk. Not seen in motion.
- [~] **Turned prims pool flat** (owner, 2026-11-16, melting a tallow: the puddle was red discs standing on edge with
  gaps). The crush is on a prim's own y and a rig-turned prim's y points where the limb did. `meltOrient` eases a
  prim's orientation to upright by 70% of its own melt. Still of a standing tallow: one flat pool. A tallow melted
  mid-fall or lying down was not shot. Frame cost of a melting body is not measured (owner: later).
- [x] **Mesh skeleton reads wrong up close** (owner, 2026-11-15; done in its own branch, merged as PR 127): with the flesh gone its parts float (no clavicles,
  gaps at the joints). Wants a more anatomically correct mesh skeleton; proposed as its own task.
- [x] **Keeps moving while it melts** (owner, 2026-11-14): a melting body's motion still steps until progress
  `MELT_MOTION_UNTIL` 0.45 (doomed, so no agenda: it finishes its swing and stands), then holds its last pose.
- [ ] Not done: kit and held prop vanish at the first frame (no melt for rigid gear); wounds close at the start; `?crowd=1`
  path untested; the melt of an already-fallen corpse is untested; `npm run melt:shot` (pixel gate) not re-run.
- [ ] A real weapon that melts: calls `meltActor`; slot 8 then goes.

## Bullet-time hit freakout, thrown bodies through walls — 2026-11-12

Branch `claude/ragdoll-contact-fixes` (draft PR); not played in game, headless actor tests only. Owner look pending.

- [x] **A standing body shot in bullet time whipped about and stretched** (owner clip `jiggle.mov`). Not the jiggle's size:
  a runaway in the arm keep-outs (`rig.ts` KEEP-OUTS ADD NO SPEED). Each keep-out push moved `prev` with the point even
  where the bones then undid the push, which left speed INTO the keep-out every pass; a 1/60 s step's rest pull bled it,
  a bullet-time step's did not, and about a quarter second after a volley a shoulder's speed doubled each step. One
  10-pellet volley: bones 31-38% out of length at a 1/300 s step before, 2-5% after; 3-10% at 1/60 s, unchanged. Standing
  bodies only: a corpse keeps the old push (with the settle a lying corpse never fell asleep).
  Tests: `rig-timestep.test.ts`, `game-actor-bullet-time-hit.test.ts`.
- [x] **The cultist's throw-back picked its left arm's way round on a hair** (0.0016 rad from a tie; the fix above moved
  his resting hand 2 cm and flipped it). A tie now goes round the arm's own side (`motion.ts` A TOSS-UP GOES OUTWARD).
- [x] **A blown-away body went through wall boxes** (`corpse-contact.ts`). A joint the contact had left on a wall's face
  was not counted as entering it, sank a step in every other step, and from past the middle left by the far face; the
  body followed (an authored 'blown' fall: 1.5 m past a 30 cm wall). Also a body that died touching a wall, and thin
  walls. The entry at the face now counts, and a joint goes back out toward where it was last clear
  (`game-actor.ts` corpseSafe). 27 probe deaths (ragdoll and authored, 10 and 30 cm walls, 1x and 0.2x): no joint past
  the face; flesh at most 10 cm into it mid-fall, 5 cm at rest. Tests: `corpse-contact.test.ts`, `game-actor-contact.test.ts`.
- [x] **Sector levels: a corpse now meets the walls** (2026-11-14). A sector level's walls are lines
  (`LevelGround.blockingNear`), which the corpse contact never read. Each joint is now kept on its side of the lines
  that block at its own height (`corpse-contact.ts` SECTOR WALLS, `game-actor.ts` corpseContacts): an arm over a ledge
  hangs down its face, a body thrown onto a ledge lands on it, a shut door's leaves block. 24 probe deaths against a
  line wall: no joint past it, the same numbers as a box wall.
- [x] **An authored fall stopped by a wall thrashed for good** (found probing the above; box walls too). The fall
  carries its pose 1.6-2.4 m along the shot whatever is in the way: every joint ended flat against the wall, the
  corpse re-anchored to that crushed shape and its bones fought the hold (shoulders at 12-15 m/s nine seconds after
  the death, never asleep). The fall now lets go when a wall or a body stops it and the body drops as a ragdoll
  (`game-actor.ts` THE FALL GOES LIMP, `motion.ts` releaseFall): 6 of 6 probe deaths lying down asleep in 2-4 s.
  This also ends an authored corpse leaning on a standing body. Tests: `corpse-contact.test.ts`,
  `game-actor-contact.test.ts`.
- [x] **A quarter of ragdoll corpses never fell asleep** (2026-11-14; 45 of 180 shotgun deaths awake at 10 s, the
  same on `main`). Two causes. Most went nowhere: a toe, a head or the pelvis lifted a centimetre a step by one pass
  and dropped by gravity, a leg swung 10 cm to and fro, each faster than the sleep's speed limit. A corpse now also
  sleeps when every joint has stayed within 12 cm of where it was for 0.75 s (`game-actor.ts` GOING NOWHERE). And two
  went round on the floor for good (feet tracing 2 m arcs at 1 m/s): the neck's cone turned the head its full 2 cm
  into the floor every step. A cone now stops where the point it moves meets its floor (`collapse.ts` THE FLOOR
  STOPS A CONE). After: 1 of 180 awake at 10 s; median asleep 2.6 s after the death, as before.
  Tests: `game-actor-contact.test.ts`.
- [ ] **One corpse in 180 still travels** (seed 126, open floor: 90 cm in 4 s, never asleep). Cause not found. The
  small cycles themselves are still there until the body sleeps (the passes disagree: ankle springs and braces
  against the rig step's bones, 0.7-1.8 cm a step each way); the sleep ends them, it does not remove them.
- [x] **A thrown body knocks the standing body it hits, and no longer passes through it** (owner: "a thrown body cant
  like knock or displace another body"). The body contact is swept (`corpse-contact.ts` SWEPT): a joint stops where its
  path first meets a standing body's cylinder or a corpse's trunk sphere, instead of leaving by the far side from past
  the middle. A joint arriving at 3 m/s or more gives the standing body the blast stagger and a root knock along the
  blow (`game-actor.ts` BODY_KNOCK, wired in `game-tick.ts`): 1-2.4 m/s in the probe, 15-35 cm of travel, one a throw,
  the same at 60 Hz and in bullet time. No wound, no meter. An authored fall that keeps pulling at a body in its way
  strikes it once, on arrival. Tests: `corpse-contact.test.ts`, `game-actor-contact.test.ts`.
- [ ] **Bodies against bodies, what is left.** Limbs are not obstacles (a standing body is one cylinder from the knees
  up, a corpse three trunk spheres). The knock is one size for every kind (a warbull takes a zombie's corpse as a zombie does): owner's call on the feel
  and on a per-kind weight.

## Limb toughness, corpse integrity, the neck stub — 2026-11-02

Branch `claude/character-damage-ragdoll-9ca95f` · [spec](../superpowers/specs/2026-11-02-limb-toughness-corpse-integrity-design.md) ·
[plan](../superpowers/plans/2026-11-02-limb-toughness-corpse-integrity.md). Owner look pending.

- [x] **Arms and legs come off at the elbow or knee; the shoulder and hip resist** (owner: a whole arm "is a long tube").
  `connectivity.ts JOINT_TOUGHNESS`, read from bone names: shoulder/hip 0.6, elbow/knee 1.7, others 1. Measured (zombie,
  synthetic hits): a shoulder now survives 12 pellets and 31 of 32 first slugs (was ~1 hit); elbow and knee come off in 1-2 hits
  as before; half of all mid-upper-arm or mid-thigh hits reach the elbow or knee within 6 pellets (was never). The hip never cuts
  from the front. In the arena, one slug took a zombie's forearm at the elbow. The soldier family keeps factors of 1 (its own injury
  budget). Decoration prims that make fake joints are listed in `connectivity-toughness.test.ts` (bride, goblin-home, minotaur legR).
- [x] **Soldiers too** (owner: the soldier and juggernaut still lost the whole arm). The soldier injury rules severed a whole limb
  by points; they now cut at the elbow or knee (`midJointCut`). The soldier family has its own, lower factors
  (`SOLDIER_TOUGHNESS` shoulder 0.3, elbow 0.55, the owner's picks) and two sliders of its own.
- [x] **A lost forearm counts as a lost arm** (`missingLimbs`): the bride drops her sword when her forearm goes.
- [x] **Corpses keep their shape** (`collapse.ts` braces, `CORPSE_INTEGRITY` 0.7, per-profile `corpseIntegrity`). Zombie head to
  pelvis settles at 0.61-0.72 m (rest 0.71; was 0.11, the head in the pelvis). Joints lie at their flesh thickness, the skull lets
  go of its look cone over the fall, and the fall starts with a lean along the killing shot. Integrity 0 is the old fall exactly.
  Arena: integrity 0 a crumpled heap, 0.7 and 1 a body lying full length.
- [x] **A severed head flies without its neck stub** (`severLimb`): unit-tested on zombie, soldier, goblin and clown; not yet seen
  in the game (the zombie's own decap is the swell-and-pop).
- [x] **Bullet-time ragdoll loop** (owner capture: corpses floated, balanced and thrashed for seconds at 0.2x). Two causes. The
  verlet kept velocity as last step's displacement, so a shorter step carried the old speed and every hit's shove (a fixed
  displacement) was 5x harder at 0.2x: `stepRig` now rescales by `dt / stepDt` and damps per 1/60 s, and `impulseAt` is a
  60 Hz shove (`rig-timestep.test.ts`). And the corpse braces read their corrections as speed, which fought the floor and pumped
  a lying body back up to 2 m: they now move `prev` with `pos`. Arena, bullet time, integrity 0.7: down in 0.7 s and stays down.
- [x] **Blown-away deaths** (owner: "off their feet flying on their back"). `blow-away.ts`: the killing volley (rounds within
  0.12 s) rolls a chance: explosion 1, slug 0.55, a shotgun group up to 0.6 at 12+ pellets, never a pure leg volley. A throw
  launches every joint off the floor along the shot, the top faster, at light damping for 0.7 s. Arena, 2.2 m double barrel:
  flies 2-2.7 m and lands in ~0.8 s at 1x and at 0.2x. Not for the soldier family or the cultist (their own deaths).
  **By range** (owner: "point blank should happen often, further less"): full chance (shotgun 0.85) inside 2.5 m, gone at 7 m.
- [x] **Authored deaths** (owner: the free ragdoll still looked unnatural, wanted "a blended solution where we can have control
  but still some dynamic physics"). `death-fall.ts`: every humanoid but a soft target (the cultist) plays one of nine (five until 2026-12-28) keyed
  falls the rig springs toward, the soldier family included (a soldier downed alive keeps his writhe): **blown** (thrown
  along the shot, legs up, onto his back; from the blow-away roll), **backward**, **crumple** (knees, then face down),
  **spin** (turns, drops on his side), **sit** (sits hard, slumps back). Hit spot weights the pick (legs: crumple/sit/spin).
  Gravity, the floor and late hits still act; after landing the pull eases so the corpse settles. Arena: blown flies
  1.7-1.8 m and lands at 0.8 s at 1x and 0.2x; every corpse at rest moves < 3 mm. Bone angles in a key are ABSOLUTE: a
  knee or elbow bent the wrong way fought the rig's bend limits forever (the arms swung 0.5 m); a test guards it.
- [x] **Corpse fixes from the owner's playtest of the falls** (2026-11-02):
  - *Spazzing corpse*: a hit on a landed corpse was sprung back to the authored pose, so the pelvis swung 36 cm. Now
    `corpseHoldStep` leashes it: limbs move freely within 30 cm for 0.5 s, the trunk slides as one rigid piece, then the
    body re-anchors where it lies. A double barrel shoves a corpse about 17 cm at half the standing shove.
  - *Stiff, not lying down*: after the last key the limbs drape onto the floor (hands went from 44 cm to 7 cm off it).
  - *Midsection orb*: torso flesh turned only with the yaw, so on a lying body each ellipsoid stood up off the belly.
    Torso prims (spine, pelvis) and hand/foot prims now turn with their bone as the corpse's headFollow lets go
    (`rig-bind.ts` lieFrame). That also fixed the soldier's hand orb drifting 15 cm off his wrist.
  - Diagnostics: `__sdfGame.actorRigJoints(id)`, `__sdfGame.actorPrims(id)`.
- [x] **The zombie keeps the physics death** (owner 2026-11-02: the five falls repeat in a crowd, and blown-back zombies
  clip through each other). `MotionProfile.physicsDeath` is set on the zombie, so he gets the free ragdoll and its
  blow-away throw. The bodies built on his profile (butcher, goblin and the rest) set it false and keep the authored
  falls, as do the soldiers. The lying-flesh fix (`rig-bind.ts` lieFrame) applies to his ragdoll too.
- [ ] Zombie crowd: thrown corpses pass through other zombies (no body-to-body collision on the rig).
- [x] Sliders on the wound panel: shoulder/hip cut, elbow/knee cut, soldier shoulder/elbow cut, corpse integrity, blown-away deaths
  (scales every chance) and one per weapon, blown-away shotgun max range, authored deaths on/off, death pose pull, pull after landing
  (also `__sdfGame.setWoundTuning`).
- [x] **Blown-away chance per weapon** (owner 2026-11-06: "make the blown away ragdoll frequency a per weapon config like
  double shotty"). `blow-away.ts BLOW_AWAY.weapons`: single barrel 0.85, double barrel 0.75 (was the shared 0.85: "maybe a
  little too high"), slug 0.55, explosion 1; the volley knows a double-barrel pellet. A wound-panel slider per weapon.
- [x] **Arms out of the thigh tops** (owner 2026-11-06: "still some arm clipping issues with the blown away stuff"). The arm
  pairs skipped the top third of the thigh; they cover all of it now (`collapse.ts`). 48 blown-away deaths: worst arm
  overlap 4.5 -> 4.2 cm avg, 14.1 -> 9.8 cm max; sleep and slide unchanged.
- [ ] **An arm caught under a landing trunk** sits up to ~10 cm inside the back for a few frames (elbow on the floor, the
  push points down into it). Tried and not a net win: putting a fast limb back as far as it came in a step, and pushing
  a floored limb sideways from under the trunk or head (each cut the peak, but more frames and rests over 3 cm).
- [ ] Owner: judge the five falls by eye (only measured, not seen: the browser pane does not draw while hidden); tune the
  pull sliders and how often a body is blown away.
- [ ] More falls (a stagger back into a wall, a headshot drop straight down) and the cultist on the same set.
- [ ] Head splitting for every enemy: soldier done on branch `claude/reverent-blackwell-4b31ca` (its own session), with a roll-out note.
- Known, not ours: `pack-golden.test.ts` chair and gamer byte pins fail locally on main too.

## Gore at scale and the blast-to-gib link — owner notes 2026-10-29

- [ ] **Gore at scale.** Not urgent now, but rockets and groups of enemies will mean far more blood and gibs at once.
  Starting points from the 2026-10-29 shot/gore passes (hand-off note `docs/dev-notes/2026-10-24-sector-levels-handoff.md`):
  the shutter seed raster on the CPU (0.8–2.7 ms a frame on E1M1 while blood flies; a GPU raster would also drop the
  upload but is not bit-identical, needs a look A/B); GPU compute particles for droplets; pool misses on later volleys.
- [ ] **The blast → damage → gib sequence doesn't read as connected**, mostly with dynamite, where the explosion is often
  off the target. A rocket hitting directly would likely be fine. Suspects (owner): partly the explosion effect itself,
  partly the switch from the live SDF body to the gib body. Ties to the older open item "body-to-gib tearing transition"
  (section "Dynamite gib appearance" below). Diagnose first with a frame strip of an offset blast.
  Body side: "Blast-to-gib switch pass" below (owner: better). Explosion side: "Explosion pass" below (playtest pending).
- [x] **Kit vanishes when a body gibs** (owner, 2026-10-29; done 2026-10-30). The kit now comes apart and is thrown with
  the gibs, and the held gun (it vanished too) lets go and lands. Toggle `?gibkit=0` restores vanishing. Each piece is a set
  of vertices re-weighted to one skeleton bone, so the kit's existing skinned draw carries it: no new pipelines, nothing
  baked (a piece baked as in `kit-damage.ts` is an unskinned draw, which would build on the gib frame). Independent of the
  mesh: pieces are the kit's islands up to 15k index entries, spare bones permitting (soldier 19), and its bones above that
  (butcher 13, teratoma 5); a smoothly weighted remake is torn at bone seams. Pure: `kit-burst.ts`; mesh:
  `webgpu/kit-burst-mesh.ts`; owner after the view retires, capped at 16 bodies and 2.4M indices, oldest first:
  `webgpu/kit-remains.ts`. Seam: `__sdfGame.debris().kitRemains`. Sheets: `.lab-tmp/gib-kit/s-*.png`. Left: a body's casings
  still vanish with it; a kit piece shed BEFORE the gib still builds its unskinned pipelines on first shed.
- [x] **The blast distortion ignores depth** (owner, 2026-10-29; done 2026-11-01). `postAaBlastWarp` warped the final
  colour in screen space, so walls, the viewmodel and anything in front of the blast bent too. Now a sphere gated on scene
  depth, in the blit, not a mesh; see the pass below.

- [~] **Explosion pass (2026-11-01)**, the explosion side of "doesn't read as connected" above. Owner playtest pending.
  Toggle `?blastfx=depth,front,timing` (no param = all three, the new default; `none` = the old look; `all`; any comma
  list). Code: `blast-fx.ts` (the switch), `blast-refraction.ts` (the gate), `webgpu/post-aa.ts` (`postAaBlastWarp`),
  `webgpu/explosion-vfx.ts` (`lickEnvelope`, `coreIgnition`). Live seams: `__sdfGame.setBlastFx(param)`,
  `setBlastDepth(on)`, `setBlastDepthView(1|2)` (the warp's depth as grey / its displacement in red). Sheets and probes:
  `.lab-tmp/explosion-pass/` (`ab-*.png` the same frozen frame with no warp / old / depth, `abframe.mjs`, `absheet.py`;
  `s-*.png` none vs all strips, `strip.mjs`, `run.sh`, `full.py`, `nums.py`; `pin.mjs` the reproducible burst; `cost.mjs`).
  - **depth**: each blast is a sphere, world radius R at view depth w; a pixel at normalised radius rn has its front at
    `w - R*sqrt(1-rn^2)`, floored at 0.9 m; the warp opens over 0.35 m past the front. A wall, body or gun in front of the
    shell stays straight, a floor crossing the sphere gets a curved front, what stands behind bends as before. The depth
    around the warped lookup is checked too (five taps), or FXAA's spread of a silhouette's colour past its depth draws a
    thin ghost outline one offset from the body. Uniforms only; burn bands keep their look (`shellR` 0).
    **Depth holds what it needs to**: marched flesh, the kit and the viewmodel are all in `sceneTarget.depthTexture`
    (depth view: soldier 3.2 m at 3.5 m from the camera, shorty 0.3-0.6 m, floor and sky right). Depth is forward 0..1.
    Numbers, pixels changed by more than 8 of 255 on the foreground, same frozen frame, no warp vs (old → depth), at
    100/200/333 ms: soldier + gun in front of a blast 3.4 m behind him 16767/23979/25065 → 1/0/19; E1M1 wall in front of a
    blast with its edge in frame 13353/19480/23176 → 6/0/2; camera inside the sphere (blast 1.6 m away), gun 25838/25760/23911
    → 0/0/0. What is behind still bends, a similar amount (arena 15861 → 14199 at 100 ms; E1M1 6086 → 9422).
    Found on the way: **the old ring is not on the blast**. The band is measured in display space but its centre and radius
    are frustum coordinates, so the 58/46 lens pulls it toward the screen centre and shrinks it by 1/1.31. A shell slot
    measures through `fisheyeWarp`, so `depth` also moves and grows the ring onto the sphere; `none` and burn bands keep the
    old mapping. Band timing checked and kept: R 1.97 m at 100 ms, 2.57 m at 200 ms.
  - **front**: 6 fire licks in the fire layer's spare slots (14 of 20): no new draw, material or pipeline. 41 billboards for
    a burst's first 0.24 s, 35 after. Head reach 2.5 half-heights with jitter 0.72-1.12: **1.5-2.3 m at the shipped
    half-height (0.83 m)**, about 80% out by 50 ms, at full reach by 100 ms (the swap is k6, 100 ms), gone by about 220 ms. Own rng
    stream, so the burst's own sequence is unchanged. Hugging the ground, 1-13 degrees up; the ring (1.4 half-heights) is
    untouched. Two rejected first looks: wider licks merged into a low slab (the "wide and low" the ring cut removed), and tails
    that tore loose hung six little fireballs in the air. Limit: six random azimuths, not aimed, so at 2 m the nearest lick
    can pass up to about 40 degrees off a body, and one thin tongue at the wrong angle is less of a link than a front would be.
  - **timing**: 6 of the neck's billboards ignite with no stagger and carry `coreIgnition` until 0.32 s (neutral after).
    Bright-pixel peak (L > 200, new since the frame before, whole frame, 2.0 m): k7 (117 ms, after the swap) → k4 (67 ms,
    before it); its size at k2 18500 → 32726. Those billboards give their delay to their span, so they end when they did
    (fire centre of mass within 2 cm at 0.5 s, smoke, embers and ring identical). All three together peak at k5.
    On a direct hit the core now covers the body's legs from k2, where before it grew over them by k6.
  - **`none` is the old look**: a pinned burst (frozen actors, fixed pose) at `blastfx=none` against the commit before this
    pass differs by no more than two identical boots of either do: mean per-channel max 0.2-0.4 of 255, and the body's
    shade moves by about a level between boots of the same code either way.
  - **Cost**: warm volleys (none/all/depth, 3 boots each, 33 frames a volley, GPU timestamps by completion order, machine
    timer granularity about 0.07 ms): `post:blit` 0.46-0.52 ms in every mode, `effects` 0.39-0.52, step CPU 4.3-4.6.
    **No measurable cost.** No blast live: the warp returns before its first depth tap. Pipelines: warm volleys 0 new in
    all three; first-ever volley 8 new `MeshBasicNodeMaterial` in all three including `none`, so none are from this pass
    (pre-existing cold work, not chased here). Depth binding is part of the blit's one pipeline, built with the first
    frame. Boot census 128 in all three (one boot read 129, unrelated to the mode).
  - Fixed on the way: **a second live burst overwrote the first** (each burst wrote fire and smoke from quad 0). This
    changes a volley's look at every setting, `none` included; one burst at a time is unaffected.
  - **Not verified**: `?renderer=deferred` (the deferred path's own depth presentation should serve the same depth; blocked
    by the open deferred pipeline error above); the flail and axe swings' reach against the 0.9 m floor (only the shorty
    measured); burn bands by capture (code path only: `shellR` 0 keeps the old lines).
  - Limits: fire, smoke and blood write no depth, so they bend with what stands behind them. A silhouette in front of the
    shell keeps a sliver of unwarped background beside it, up to the offset's width (about 20 px at the clamp, usually
    far less), visible as a small step where the ground ring passes behind a leg.

- [x] **White flash before the gib (2026-11-16)** — a body about to gib turned fuzzy grey-white for the whole
  pre-gib window (owner). Cause: the rupture sets the bare-bones flag (`counts2.y`), and on a mesh-skeleton body,
  which packs no bone rows, that flag folds nothing and only drops the shading normal off the analytic gradient
  onto the finite-difference taps (`normal-gradient.wgsl.ts`). The view now writes the flag only when the body packs
  inside-flesh rows (`crowd-records.ts bareBonesFlag`). Checked in the arena, frame by frame; not checked on the
  soldier or with `?skeleton=procedural`. Open: why the finite-difference normal reads white at all.
- [x] **Blast-to-gib switch pass (2026-10-29)** — the switch side of the item above. Toggle
  `?gibswitch=beat,blood,launch,timing` (no param = all four, the new default; `none` = the old switch; `all`; any
  comma list). Code: `src/lab/sdf-zombie/gib-switch.ts` (+ `gib-switch.test.ts`). Strips, sheets and per-frame
  numbers: `.lab-tmp/gib-switch/` (`final/<scenario>-none-vs-all.png`; per step `runs/cmp-*.png`; probe
  `strip.mjs`/`metrics.py`/`compare.py`/`run.sh`). Arena zombie, dynamite offset 1.5/2.0/2.3 m, direct, survivor at
  2.5 m, E1M1 soldier at 1.8 m; numbers below at 2.0 m unless stated (none → all).
  - **beat**: the doomed body takes the survivor's `blast()` reaction (no wounds, no meter; gain 1.3; root knock
    forced on soldiers too). The rupture follows the moving pose (`TearTuning.followPose`, `regionDrift`) and the
    release carries the pivots (`carryGibPieces`), so pieces spawn on the drawn body. Body travel in the window
    0.06 → 0.66 m at k8 (survivor 0.53–0.55, unchanged); E1M1 soldier 0.08 → 0.25 m. A first try that moved the
    regions themselves (rupture offsets) CLIPPED the body to a sliver (the view's bounds/hull follow the pose, not
    the offsets): move the pose, not the regions.
  - **blood**: first spray on the hit frame (k1, was k13) from the torso's blast side, away from the blast + up
    (1.9 m/s away, 1.1 up); the swap gout from the drawn torso, same direction. Old gout sat AT the blast point
    (2.3 m from the body) and its `[0,1,0]` dirN made spawnImpactGout spray DOWN (-0.39 m/s).
  - **launch**: `gibBlastLaunchVelocity` — speed 4.2→10 m/s with falloff, along the blast→body line far out,
    burst out of the body centre close in, 1.5 m/s up floor. Up/sideways 6.0/3.3 → 2.5/4.6 m/s (1.5 m: 6.3/3.3 →
    3.6/6.0; 2.3 m: 5.8/3.0 → 2.2/3.9), 9° off the blast line; direct hit: a radial burst (mean 116° off the line)
    instead of a fountain. Pieces land on the floor (arena and E1M1). Counts unchanged (14 / 13).
  - **timing**: pre-tear window 0.2 → 0.09 s (explicit `?gibtear=` wins): swap k13 (217 ms) → k6 (100 ms), beside
    the explosion light's peak (k5). With the beat, the long window was ~100 ms of the body frozen in its lean; now
    struck k1–k5, burst at k6. Below the old 0.15–0.25 s rupture contract on purpose. Release pop 0.10 → 0.16 m
    (the body is still moving at release; the pieces continue it).
  - **shade — NOT DONE, left alone.** Live asset path (`?gibrender=assets`, the owner-approved default). Swap-frame
    flesh luminance 133 → 85 (all: 111 → 72; E1M1 122 → 66) with the same hue. Not a gain: a per-object colour lift
    on the baked material (2.2×, fading over 3 frames) only reached 92 and blew out the highlights. The drop is
    the seams between pieces, cut faces, the bared skeleton and the asset micro-detail, against the live body's
    soft flesh shading. `?gibrender=march` pieces match the live body much better on that frame, so a real fix is a
    renderer hand-off (marched for the first frames, then assets) or a dithered crossfade; not forced here.
  - Gameplay unchanged: same gib decision, damage, AOE radius 3.84 m, piece counts. `explosion-vfx.ts` untouched
    (next pass: the fire never reaches the body, the fireball peaks 0.5–1.2 s).

## The chainsaw — designed 2026-12-06

- [x] **Chainsaw, slot 9.** [#147](https://github.com/goblincore/blud/pull/147) and
  [#158](https://github.com/goblincore/blud/pull/158) merged on 2026-12-19.
  [Playtest, thresholds and verification](../dev-notes/2026-12-19-chainsaw/NOTES.md).
  Hold fire and drag to roll the motor, bar and hands together. The first tooth to catch bone briefly
  slows the chain. Steer against the surge to keep the teeth on the wound.
  - [x] **M1, saw in hand.** The current model has moving steel cutters, a more centered carry and
    two grips that follow the roll. [Original spec](../superpowers/specs/2026-12-06-chainsaw-design.md) ·
    [M1 plan](../superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md) ·
    [early build notes](../dev-notes/2026-12-06-chainsaw/NOTES.md).
  - [x] **M2a, the growing cut (2026-12-06).** A bite stamps ONE cut at the saw's calibre and rewrites it in place at
    30 Hz (deeper with time, longer and tilted with the drag); the body is held in beats, bleeds from one emitter and
    takes meter; a slight pull. No shader change. [Plan](../../docs/superpowers/plans/2026-12-06-chainsaw-m2a-growing-cut.md) ·
    gate 59 checks · spec section 10.
  - [~] **M2b, the sawn walls (2026-12-06).** A saw cut wears splayed lips: the crown's wall along the cut
    (`march/saw-walls.ts`), the `sawn` and `live` flag bits, on by default, `?saw=plain` the old shader text to the
    byte. About +0.4 ms in a bite, idle not measurable. Partly done by the photos: a still chest cut has its walls,
    but a dragged cut's upper third is bare (the walls stand on the cut's chord plane, not the skin: a design
    change), and the fingers can slide along a growing cut. These observations date to the M2b build.
    [Plan](../../docs/superpowers/plans/2026-12-06-chainsaw-m2b-sawn-walls.md) · gate 64 checks, with the walls and
    under `SAW_PLAIN=1` · spec section 11.
  - [~] **M2c, the mulched interior, blood on the bar, flesh off the cut (2026-12-07).** After a merge of `main`
    (crowns and the relief on by default). A sawn cut's interior takes its own relief preset (`WOUND_RELIEF.mulch`),
    fibres along the slot, and loses the wet lip's calm; the bar and chain wear one blood level that soaks in a cut
    and dries (`saw-blood.ts`); torn mesh chunks fly off the cut from a pool of their own (cap 10, warmed from the
    saw's first equip). Costs are in the noise (mulch: 14.1 against 14.0 ms in a bite; flesh: about 0.2 ms). Built
    and gated, the look only partly there: the walls are brown-orange, not wet red; the blood was judged on the dim
    ring page only and shows no glint; the chunks are near-black in the air and hidden by the gouts with the bleed
    on. These observations apply to the original M2c build.
    [Plan](../../docs/superpowers/plans/2026-12-07-chainsaw-m2c-mulch-blood-bits.md) · gate 78 checks, with the walls
    and under `SAW_PLAIN=1` · spec section 12.
  - [ ] **The sawn walls' two faults (from M2b; a design change, their own plan).** A dragged cut's upper third is
    bare, because the walls' frame is the cut's chord plane and not the skin; and the fingers slide along a growing
    cut, because the wound record has no bit for which end of the slot stays put.
  - [ ] **Demo replay with the saw.** `throwSawFlesh` throws nothing until `meat-chunks.glb` is ready and flying
    chunks' blood trails draw from `rngStreams.bleed`, so a recording can diverge on whether the mesh had loaded at
    the first bite. `main` has the same hole for gun-crater meat. Fix for both: hold demo record and replay start
    until the meat is ready.
  - [ ] **Still open from 2a to 2c:** the bar is not seen entering a still bite; the blood pools over the cut and
    hides the walls and the chunks in wet shots; the pull's 0.13 m of travel (`pullStop` 0.75) wants the owner's
    call; soldiers and cultists are ungated; the chunks want a near fill light; the pool helpers in
    `game-meat-gib.ts` and `game-mesh-gibs.ts` should move to a renderer-free module before the Rust port.
  - [x] **M3** cuts through limbs and the neck. A saw above the neck opens a zombie skull in place.
  - [x] **M4** splits a zombie torso along the cut in the forward mesh skeleton path. Both halves carry
    clipped bones, organs and torn tissue. Use `?sawslice=0` to examine a sustained cut without separating it.
    Run `scripts/chainsaw-gate.mjs` with `ONLY=SLICE` for three angles, `ONLY=WALK` for moving targets,
    `ONLY=SWEEP` for a broad chest cut or `ONLY=SKULL,PULL,ANGLE` for skull, countersteering and grip checks.
  - [x] **Cut difficulty, #158.** A level cut takes 0.6 seconds and 11 cm of penetration. Both increase
    with roll, reaching 1.6 seconds and 14.5 cm for a vertical split. Above 60° the player must also
    travel 14 cm along the torso in a deliberate stroke. A short stroke followed by a hold leaves the
    wound open. Recoil preserves the blade roll and a continuous sweep keeps its depth across slots.

## Cut wounds and the head split — designed 2026-10-03

- [~] **The axe (slot 7) and the head split — built 2026-10-05; owner playtested; PR goblincore/blud#31 (branch
  `claude/head-cleaving-effect-ef9515`). The wet film under the flashlight is the owner's pick (C, the boldest of `look/14-wet-variants.jpg`, 2026-10-06).** An H / R / L
  chop combo, 1.8 m reach shared with the flail, its own light list. Body chops stamp cut wounds (kerf 0.025 since the
  excess pass). Pose and look suggestions for the axe itself are left for the owner (spec section 9, axe notes).
  - **The split.** A chop on a zombie's head flesh opens the head on a hinge, as real SDF geometry: the union of three
    rigid capped pieces, the same field on the CPU and the GPU. Chop 1 opens it to a wide crack, chop 2 splits it wide
    and the zombie lives, chop 3 kills with a kick (3 is tunable). An off-centre chop opens one side; `face` is rare. The
    split stays open on the corpse, and later hits land on the opened halves.
  - **With it:** the skull mesh cracks, then splits along a ragged edge; the halves wobble with the body; a wet film on
    the raw surfaces glints under the flashlight (off: `SPLIT_SHADE.glisten.gain` 0).
  - **Owner calls (2026-10-05):** the axe skips the thin crack; the wobble stays as tuned; the ragged face cuts stay (a
    cut-face restyle was built and reverted, `d0d407d2`); optimise the open head later.
  - **Behaviour change:** only a chop on head flesh is a head chop. Chops to the upper chest, the collar and the neck's
    base are body chops now, for every character.
  - **Debt:** an open head costs about +4.4 ms at 0.6 m (`middle` both sides; +3.2 ms one side) after a first cost
    pass (2026-10-06, branch `claude/open-head-cost`, [notes](../dev-notes/2026-10-06-open-head-cost/NOTES.md); +6 to
    +8 ms before it, and +0.6 to +1.6 ms at 2 m). A split is drawn closed past
    12.7 m.
  - **The `return` after the march's miss `discard`: landed 2026-10-06** (branch `claude/miss-discard-return`, off
    `a2d61133`; with the refine twin's three). Bit-identical (six `march-hash` pins, the three gates, base against new
    on 8 scenes). **No frame time and no compile time saved:** a probe showed that on Apple's GPU a discarded fragment
    already paid nothing for the code after its `discard`. That reopens the depth fault's explanation (missed
    fragments "running the tail"); its rule (`bodyLights` only under conditions every fragment shares), the pin and
    the gates' depth guard stand. NOTES, "The miss discard's return".
  - **Follow-ups, open:** the `gRefoldBy` cross-slot leak, something in the gap (a brain), the slug opening the
    split, and the deferred game boot (`?renderer=deferred` draws no bodies on `a2d61133`; handoff follow-up 8). Full
    lists: spec section 10.10.
  - **On the anatomical skull (2026-10-06, branch `claude/split-anatomical-skull`):** split plates have their own
    material, shots break them where an opened half draws them (bone standing in the open gap included, which no
    flesh covers), and the gate runs on it and reads the plates' pixels. For the owner: retune how far the bone
    opens? [Notes and look sheets](../dev-notes/2026-10-06-split-anatomical-skull/NOTES.md).
  - **The sculpted skull, second pass (2026-10-07, branch `claude/sculpt-skull-2`):** after playtesting both skulls
    the owner chose the old sculpted one as the base and asked for it to be more anatomical and frightening: the jaw
    and teeth first, then the eye sockets, the nose opening, the brow ridge, cheekbones and hollows. Four variants
    behind `?sculpt=`: `shape` (a second sculpt of the bone), `shape-fine` (the same at a 5 mm cell for the head),
    `paint` (a second paint with separate teeth and a tilted shading normal) and `full` (both). The default sculpt
    and the anatomical default are unchanged; the default sculpt's mesh bytes and shader text are pinned by hash. On
    the sheets `full` is the best in every row, `paint` gives most of the face on the old bone, and the two `shape`
    variants make the teeth worse under the old paint. For the owner: pick one.
    [Notes and look sheets](../dev-notes/2026-10-07-sculpt-skull-2/NOTES.md).
  - **The sculpted skull, `full`, is the default skull (2026-10-07, the owner's pick; branch `claude/sculpt-skull-2`):**
    a page with no skull parameter draws it, `?skull=anatomical` draws the 14 plates, `?sculpt=classic` the first
    look; one resolver decides (`skeleton-spike/sculpt-variant.ts`), and both looks are pinned by hash. The second
    paint is drawn only on the characters it fits (zombie, soldier, juggernaut, the two clowns). For the owner: the
    other eight humanoids have no skull-shaped head bone and show balls where the anatomical skull drew a skull (the
    cultist is the one the levels spawn); and whether the carved heads need the 5 mm mesh.
    [Notes, the cast sheet and the cell pair](../dev-notes/2026-10-07-sculpt-skull-2/NOTES.md).
  - **The anatomical skull's size (2026-10-07, branch `claude/anatomical-skull-fit`):** the owner found the skull
    far too small in the zombie's head (0.56 of the sculpted skull's box volume; 43 mm wide in the female's 127 mm
    head). A fit that sizes the skull to the head's flesh and pulls it in where it would poke through is behind
    `?skullfit=affine|mid|snug|tight`; with no parameter the skull is byte for byte what it was. For the owner: which
    fit ships, and whether per character (the female and the soldier read worse under the tighter ones).
    [Notes, tables for all thirteen humanoids and look sheets](../dev-notes/2026-10-07-anatomical-skull-fit/NOTES.md).
  - **The eight ball-headed humanoids draw a fitted anatomical skull (2026-10-07, branch `claude/sculpt-skull-2`):**
    the cultist, the cowled cultist, the bride, the female, the three schoolgirls and the bonewalker draw the 14
    plates by default, each under its own fit (`skeleton-spike/skull-cast.ts`: `snug`, to the skin, the orbits held
    on the painted eyes' line), with the eyes seated in the fitted orbits; the fit runs at spawn and the page loads
    the asset. For the owner: the schoolgirls' cartoon faces sit 2 to 7 cm under the skull's orbits; the bride's
    flesh is not drawn when spawned; `schoolgirl-alt` cannot be spawned.
    [Notes, the table and the sheet](../dev-notes/2026-10-07-sculpt-skull-2/NOTES.md).
  - **Gates (as of 2026-10-08):** `scripts/head-split-gate.mjs` (111 checks), `scripts/axe-gate.mjs` (29),
    `scripts/cut-wound-gate.mjs` (33), `scripts/head-burst-gate.mjs` (130). Each boot checks the skull it draws; the
    checks about the plates run on boots that ask for `?skull=anatomical`, and on a `?spawn=cultist` boot of the
    default page for a fitted skull. The head-burst gate checks pixels as well as the CPU's lists: the split's gap
    and halves, the pop's fragments, the aim against the crosshair, and that nothing floats over a stump.
  - **After two reviews (2026-10-08):** the split and the pop are the zombie's by its character (not its motion
    profile); a slug the head-shot rule takes no longer knocks the eyes out; an aimed slug is not refused by where it
    lands; a sever takes a lip only where it would stand in removed flesh. For the owner: a slug's decapitation
    leaves no raised rim at the neck (nothing floats there now); the bonewalker and the described schoolgirl draw no
    mesh eyes again; a pellet decapitation still leaves the neck's base standing.
  - [~] **Other enemies (spike 2026-11-02, branch `claude/reverent-blackwell-4b31ca`).** The soldier now splits under
    the zombie's conditions (axe, precise slug, the pop), with a per-head hold for his cap. Every other character is
    surveyed as works / needs / blocked in the [roll-out note](../../docs/dev-notes/2026-11-02-head-split-roll-out.md).
    Open: a slug that splits the soldier's head adds no injury to his tally.

  [Spec](../../docs/superpowers/specs/2026-10-04-axe-and-head-split-design.md) (section 9: the axe as built; section 10:
  the head split as built) · plans [A](../../docs/superpowers/plans/2026-10-04-axe-part-a.md) and
  [B](../../docs/superpowers/plans/2026-10-04-head-split-part-b.md) ·
  [handoff](../../docs/dev-notes/2026-10-04-head-split/HANDOFF.md) ·
  [head split notes](../../docs/dev-notes/2026-10-04-head-split/NOTES.md) ·
  [axe notes](../../docs/dev-notes/2026-10-04-axe/NOTES.md).

- [~] **Cut wounds (axe / sword / chainsaw base) and a head that splits into two hinged halves.** M1 built 2026-10-04: cut
  wounds + rod (slot 6) + 32 wounds with merging; owner playtested. M2 (the head split) built 2026-10-05, with the axe
  (above). M3 (tuning) is open. Craters cannot make deep jagged cuts (owner, 2026-10-03). M1: a cut wound shape (blade
  slot, jagged walls, lips) + a rod stand-in weapon; M2: the head split (authored presets, a split field in `mapBody`,
  CPU mirror, skull mesh); M3: tuning.
  - **The excess pass (2026-10-04, after the owner's "more excessive"):** longer, wider, ragged tapered cuts, bigger
    lips, more blood. [Status](../../docs/dev-notes/2026-10-04-cut-excess/STATUS.md) ·
    [before and after, and the decision](../../docs/dev-notes/2026-10-04-cut-excess/compare/NOTES.md).
  - **Its two costs, investigated 2026-10-06** ([notes](../../docs/dev-notes/2026-10-06-cut-cost/NOTES.md), branch
    `claude/cut-cost`): three axe chops cost about 4 to 5 ms at 0.9 m, not +22 ms (the axe gate's C "before" frame
    draws no body); the +430 ms cold boot was not reproduced. Exact early exits take back 0.5 to 2.2 ms with the
    picture unchanged. Open: `axe-gate.mjs` C needs a zero-time thawed step and the crowd-warm wait before its cost
    line means anything; `setWoundList` drops the cuts on a walked body.
  - [ ] **Organs to mesh** (owner, 2026-10-06: "they aren't even really that visible or noticeable atm"). The organ
    fold is the largest single piece of what any wound costs per frame (about 2 of the 4.8 ms above; 870 k
    organ-prim evaluations a frame in that scene). Its own task.

  [Spec](../../docs/superpowers/specs/2026-10-03-cut-wounds-design.md) (section 11: as built) ·
  [plan](../../docs/superpowers/plans/2026-10-03-cut-wounds-m1.md) · gate `scripts/cut-wound-gate.mjs` (30 checks) ·
  [notes](../../docs/dev-notes/2026-10-03-cut-wounds/NOTES.md).

## Slug head burst — designed 2026-10-02

- [~] **Slug on the head: lethal burst (dead-centre) and glancing rupture (off-centre). Built 2026-10-02; owner playtest
  pending.** Jelly rupture deform, skull shards, brain, blood and hinged torn scalp flaps (one draw); the head stays on
  the body. Plain zombie only. [Spec](../../docs/superpowers/specs/2026-10-02-slug-head-burst-design.md) ·
  [plan](../../docs/superpowers/plans/2026-10-02-slug-head-burst.md) ·
  [notes](../../docs/dev-notes/2026-10-02-head-burst/NOTES.md) · gate `scripts/head-burst-gate.mjs`. Tune live with
  `__sdfGame.head.burstTune({ centreFrac, swell, shardScale, flapCount, lethal, repeatStep, craterScale, splay, on })`.
  Playtest 1 (2026-10-03): flaps off (orange tubes), a centred slug now splits the head open and the zombie lives, much harder to kill.
  **Playtest 2 (2026-10-07): not what the owner wanted on every gun hit.** The opening is now OFF by default
  (`burstTune({ opening: true, anyWeapon: true, alwaysSplit: true, slugSplit: false, slugPop: false, popOnSplit: false })`
  puts the playtested behaviour back).
- [~] **The gun and the zombie's head, redefined 2026-10-07; owner playtest pending.** Pellets and imprecise slugs
  leave ordinary wounds. A slug splits the head through the head split (`webgpu/game-head-shot.ts`,
  `head-burst.ts headShotRule`) when the AIM was precise and the head near: the crosshair's ray, recorded as the gun
  fired, within `splitFrac` 0.3 head radii of the head's centre (3.3 cm), from no farther than `splitRangeM` 5 m. Both
  halves open. The slug that cuts the head off pops it: a 0.12 s swell, then the burst, with the
  skull thrown as pieces (the anatomical skull's 14 plates, or 10 fragments cut from the sculpted head mesh:
  `skeleton-spike/sculpt-fragments.ts`). Any slug from within that range on a head split wide pops it. Gun craters on
  the head keep a low lip so the skull's face stands out of the wound, and a sever takes the lips that
  would hang over the stump. **Retuned 2026-10-08 after the owner's playtest** (the face came off too clean: bare bone
  in a smooth round hole): `headLip` 0.3 -> 0.5 plus a new `headTear` 0.9 (the flail's torn look on gun head craters: a
  ragged outline, petal lips, a wet red wall), and **eyes stay in the skull**: a round now has to land near an eye
  to knock it out (`mesh-eyes.ts EYE_IMPACT_REACH`, pellet 5.5 cm / slug 8.5 cm from the eye's centre; it was 13.5 / 19 cm,
  so one pellet on the chin ejected both). **Second pass, same day (owner: a pointblank slug still left clean ivory):** the sculpted
  skull's paint gained `sculptCling` (`skeleton-spike/sculpt-paint.ts`, `SCULPT_CLING`): ragged, wet, red torn-flesh patches
  stuck to a head's bone where a wound's exposure reaches it, thicker in the orbits and nose, none on the teeth, and the
  head's wound stain 0.22 -> 0.38. The default skull's shader pin moved on purpose (`sculpt-default-pin.test.ts`). Not
  yet on the first paint (`?sculpt=classic`, mesh-appearance.ts) or the anatomical plates' shader. **The juggernaut (the chaingunner) now wears the soldier's carved head** (`mesh-skull-2.ts isSoldierHead`: the carve, its revision and the steel-plate paint), where he was an uncarved ball; the clowns still are. Not yet owner-playtested. Tune live: `__sdfGame.head.burstTune({ headLip, headTear, slugSplit, splitAim, splitFrac,
  splitRangeM, splitOpen, slugPop, popSwellS, popOnSplit, popPrecise })`.
  [Notes, measurements, the precision table and the before/after sheet](../../docs/dev-notes/2026-10-07-sculpt-skull-2/NOTES.md) ·
  gate `scripts/head-burst-gate.mjs` (103 checks). Open for the owner: the shot is judged against where the head is
  when the slug arrives, so a crossing zombie has to be led and the split may be rare in live play (`splitFrac` is
  the knob); and a zombie usually dies of slugs before one cuts its neck, so that pop is rare.
- [ ] **Spike (separate, not started): shader-side burst/peel displacement field** (approach C of the same spec) for
  truer jelly peeling flesh. New march WGSL, shared march cost, and a Rust port to carry; only after the composed
  version has been played.

## Persistent surface blood candidate — 2026-09-30

- [x] Opt-in `?surfaceblood=1` and “Surface blood · candidate” panel: airborne blood now deposits onto swept visible level triangles, including floor plates and walls. Marks survive clearing the airborne particles.
- [x] Lit procedural wet splatter, dry stain and impact-directed smears; wet marks dry over two minutes. Receiver-local clipped geometry follows level mesh motion and avoids wrapping corners/backfaces.
- [x] Pure BVH/ledger/projection tests plus renderer-bridge tests, existing blood/goo tests and TypeScript. Bounded 192 stains / 65,536 uploaded vertices, batched by receiver with shared room materials.
- [x] Default-renderer Night Train captures, frozen toggle parity, fresh-profile boot comparison and fenced draw timing. [Evidence and usage](../dev-notes/2026-09-30-surface-blood/notes.md).
- [ ] Deferred validation blocked by a pipeline error reproduced on unchanged base. Animated actors, glass, footprints and body-drag tracks remain outside this candidate.

## Player melee: spike flail — designed 2026-09-26 (replaces the censer)

**Hand-off (2026-09-30):** [what exists, traps, and the to-do list](../dev-notes/2026-09-30-flail-handoff/HANDOFF.md). PR #22 is merged.

- [~] **Flail v1.5b built (2026-09-30); owner playtest pending.** Torn, splayed, wet-red lips on the flail's wounds; gun
  wounds (pellets, slugs) keep their crater shape but get the wet red lip (spec §14.2, plan Tasks 31 and 35). Flying
  flesh bits were built and are **OFF by default** (they read as giant round red blobs; `setFleshBits(true)` turns
  them on). **Queued:**
  - flesh as flat billboards/textured quads (little tattered skin) instead of marched chunks;
  - red matter strings (plan Task 33, exploratory);
  - an **optimization pass**: the torn-wound draw cost (about +0.7 ms in the head gate), the first-swing hitch, and
    the gib blur layer rendering flying gibs as faint grey smears (also brain lumps?);
  - wounds through zombie clothing stay stock; dynamite/explosion wounds were not given the wet lip.
- [~] **v1.5a built (2026-09-29); owner playtest pending.** Impact: a slow tail after each hit, view-model recoil,
  camera judder + FOV pinch, a bigger zombie reaction, shutter blur on the ball and chain, blood that builds up on
  the flail, and both eyes popping at once. Spec §14.1. **v1.5b next:** torn splayed wound lips, flying flesh
  chunks, red matter strings (spec §14.2).
- [x] **v1.4 built (2026-09-29); playtested.** A head magnet (a strike within 18 cm of the head hits the
  head, through raised arms), tougher zombies (~11 body hits; head kills ~8), and the ball trails behind the swing.
  Spec §13.
- [x] **v1.3 built (2026-09-28); playtested 2026-09-29** (feedback → v1.4). Gate passing. Chained clicks run R (overhand) → L (cross) →
  H (a flat sweep, ±70°, the finisher); a pause of more than 0.35 s resets to R. About 8 body hits drop a zombie (7 with a
  sweep among them). The flail never decapitates. The hit follows the crosshair (worst 0.77 cm off at the strike).
  Spec §12 · strip `look/sweep-H-strip.png`.
- [~] **Melee head damage model v2: built 2026-09-29; owner playtest pending.** The flesh wears away region by region.
  - An orbit stripped to bone shows a 3D eye; the next hit pops it on a stalk and leaves a dark socket.
  - Stripping the brow, crown or a cheek to the skull, then cracking it, sends a modelled brain flying out
    and kills the zombie.
  - Jelly wobble; the skull deforms with the flesh.
  [Spec §15](../../docs/superpowers/specs/2026-09-28-melee-head-damage-design.md) ·
  [NOTES](../../docs/dev-notes/2026-09-28-head-damage/NOTES.md) · gate `scripts/head-damage-gate.mjs`.
- [x] **v1.2 built and playtested (2026-09-27/28).** Gate passing. The strike lands on the crosshair; the first
  swing is a big overhand swipe; head hits 1–3 cave the face in (0.06 m) and the 4th snaps the neck; body craters 0.09 m;
  5 hits drop a zombie; hand ×1.3. Root cause of the first-hit decapitation: the strike sat ~18° below the crosshair, so
  aiming at the head cut the neck from the upper chest (plan, v1.2 section). Spec §11 ·
  [NOTES](../../docs/dev-notes/2026-09-26-flail/NOTES.md) · strip `look/overhand-R-strip.png`.
- [x] **v1.1 built (whip chain, gradual head damage); playtested 2026-09-27** (feedback → v1.2). [Plan](../../docs/superpowers/plans/2026-09-26-spike-flail.md) ·
  [spec](../../docs/superpowers/specs/2026-09-26-spike-flail-design.md) · gate: `node scripts/flail-gate.mjs "$LAB_VITE_PORT" "$LAB_CDP_PORT"`
  (with servers up via `scripts/lab-servers.sh`) · [NOTES](../../docs/dev-notes/2026-09-26-flail/NOTES.md) — click = preset swing
  (alternating L/R), forgiving strike window, one big crater per hit. On branch
  `claude/melee-weapon-design-7d1423` (PR #22) after stripping the censer.
- [x] ~~Censer flail~~ — built and playtested 2026-09-26, **scrapped by the owner** (too hard to land a hit, too goofy).
  [Spec](../../docs/superpowers/specs/2026-09-26-censer-flail-design.md) · [NOTES](../../docs/dev-notes/2026-09-26-censer/NOTES.md), kept for the record.
  Kept from it: the melee slot/pickup, `blast()` reaction option, gib-shutter hitch fix.
- [ ] **Severed limbs as physical debris** (owner likes it, 2026-09-26): cut-off limbs/heads land as objects the
  flail (and shots) can knock about. Needs its own design.
- [ ] **View-model wall clipping** (all weapons): weapons poke through walls when the player stands close; e.g. a
  view-model depth range / separate pass, or pulling the weapon back near walls. Lower priority (owner, 2026-09-27).
- [ ] **Demo recording of melee input**: the swing is not a recorded DemoFrame verb yet.

## Decap / ragdoll bugs + debug hooks — 2026-09-22

- [x] **Legless bodies stood in the air.** `missingLimbs()` (webgpu/game-actor.ts) only counted a leg gone when its
  CLUSTER died; a mid-limb `severDistal` (shoot the shin off) leaves the cluster alive, so two shot-off legs never hit
  collapse's both-legs trigger. Now any dead prim in a leg counts that leg missing (one leg ⇒ existing hop-limp).
- [x] **Knees folded backwards on collapse.** Only elbows had a `RigBendConstraint`; the collapse ropes cap leg LENGTH
  but not the hinge side. `rig-bind.ts` now emits thigh/shin knee stops with the pole at −bodyForward (150° maxFlex,
  same shape as the elbow stop). `rig-bind.test.ts` bend count 2 → 4.
- [x] **Debug hooks.** `actor.debugSever(limb, 'full' | chainIdx)` + `__sdfGame.decapitate({id, at, dist, frame})` —
  behead on demand and frame the stump. `__sdfGame.replayDemo(name?, {speed, stopAt, resume})` + `demoList()` +
  dev-only `/__lab/list-demos` — watch an F7 recording at real time and FREEZE on a frame. Recorder now logs per-frame
  `dt` (live play is variable-rate; replay used to re-step everything at 1/60 and drift).
- [ ] **NECK STUMP STILL WRONG (the reported bug).** A decapitated stump's flat face renders pale grey/cream, not
  interior meat. Not reproduced under instrumentation yet. Measured: the stump wound sits ~7.5 cm ABOVE the cut
  (`severLimb`'s `lerp(anchor.a, cluster.center, 0.6)`, r ≈ 0.11 on ZOMBIE), so the crater floor IS ~3.5 cm deep —
  deeper than `muscleDepth`, i.e. the tissue ramp should already be clot-dark there. Prime suspects: (a) the flat cut
  face is not covered by the wound mask at all and shades as plain skin, (b) spec/fresnel glare on a flat, wet,
  up-facing plane (`fres` is only faded by `wmRim`, so an unmasked face keeps full fresnel). Next: `decapitate()`,
  screenshot the face, then bisect with `setFlatAlbedo` / `setMarchDebugMode` / `surfCfg.z = 0`.
- [ ] **Replay still drifts** even with per-frame dt: owner reports enemy behaviour does not reproduce from the same
  inputs+seed. Suspect actor-side state that is not on the seeded streams (or reads wall time). Parked.

## Narrow FOV + the weapon's own FOV — 2026-09-21

- [x] **Owner: narrow the frame to 58 render / 46 centre** (was 72/60), for claustrophobia and to show the wound system.
  `FISHEYE_DEFAULTS` shipped; visible FOV 63.0 -> 49.0 deg at 16:9, bend almost unchanged. Starting values, tune by eye.
  [Notes + captures](../../docs/dev-notes/2026-09-21-narrow-fov/NOTES.md).
- [x] **The weapons are no longer framed by the world FOV** — chose (b) *own FOV*, not (a) per-weapon retuning.
  A `view-model-fov-rig` under the camera carries `(r, r, 1)`, `r = tan(centre/2)/tan(60/2)`, which is EXACTLY the old
  projection for camera-parented geometry (proved in `game-viewmodel.test.ts`). One transform, all three slots, no
  per-weapon work, survives future FOV tuning; `z` pinned at 1 so depth/occlusion are untouched. Cost: non-uniform scale
  tilts the view model's normals, and a ~3.8% residual because the lens itself changed. Seam: `__sdfGame.setViewmodelFov`.
- [x] Tools: `scripts/sdf-game-fov-capture.sh` (9 shots, 3 FOV legs x 3 weapon slots, FOV read back and gated),
  `scripts/sdf-game-fov-gpu-ab.sh` (one page, uncapped, alternating legs).
- [x] **Fixed on the way: `__sdfGame.fisheye` was a boot-time SNAPSHOT** — and so were 94 others (next row).
- [~] **Cost: the coverage half is measured, the GPU-ms half is NOT.** Median `coverageFrac` 0.155 -> 0.27 (**1.75x**,
  matching the 1.72-1.81x arithmetic) over six alternating legs. But the GPU busy A/B came back **vsync-bound**
  (frame p50 16.6 ms, ~3.7 ms idle on BOTH arms) so its "1.01x" means nothing — the elastic-clock trap arriving through
  the presenter, not the frame cap. Raising the DPR does not help: the march target is **capped** and does not follow it,
  so the FOV adds no marched pixels, only march depth on pixels that now hit flesh. **Next: vsync off needs a Chrome flag
  in the shared `scripts/lab-servers.sh` — not taken unilaterally.**
- [ ] Owner to judge the captures and tune 58/46 by eye; `setViewmodelFov` if the weapon wants to sit differently.
- [ ] F-aim.1 (free aim misplaces under the lens) is UNCHANGED and still deferred — it reproduces at every FOV.

## Burning enemies — flame look + flame lab — 2026-09-17

- [x] Foundation: `sdf-flame-lab.html` + per-body burn + surface fire/char + glow, heat warp, shutter, fire light.
  [Spec](../../docs/superpowers/specs/2026-09-17-burning-enemies-flame-lab-design.md) ·
  [plan](../../docs/superpowers/plans/2026-09-17-flame-lab-foundation.md) ·
  [captures](../../docs/dev-notes/2026-09-17-flame-lab/NOTES.md).
- [x] Tongues: owner chose **flame cards** (Blood FIRE01 atlas, `npm run flame:atlas`, untracked). Screen-space stays switchable; volumetric skipped.
  Polish: seams, curl flow, leg coverage, burn-down, dark scorched bone. [Plans](../../docs/superpowers/plans/2026-09-18-flame-polish.md).
- [x] In-game test harness: slot `3` ignites what you hit, `__sdfGame.igniteAll()` / `extinguishAll()`. Throwaway, not the weapon.
  Needs the atlas + `public/assets/lab/flaregun-placeholder.glb` (both untracked). [Notes](../../docs/dev-notes/2026-09-18-flare-ingame-test/NOTES.md).
- [x] **Owner playtest feedback pass (2026-09-18/19) — merged to main.** **Handoff: [2026-09-19-burning-fire-handoff](../../docs/dev-notes/2026-09-19-burning-fire-handoff.md)** (state, learnings, open list).
  Volumetric fire is the game default (swept flame sheets, card accents, nearest-4 volume + crossfaded full-card LOD, skin 0.3, rise 0.45, no smoke);
  room fire light; zombie burn panic (soldier OFF); ivory bone; soldier legs burn. Open: cheap smoke, head flame (optional), real flare gun.
- [~] **Burn flail and burn death (2026-11-16; branch `claude/burning-body-effect-optimization-4795c0`): built, owner look pending.**
  A lit body stops attacking and panic-runs with an authored arm flail (`burn-flail.ts`), falters, then dies on one of three
  authored burn falls (`death-fall.ts` `burnKneel` / `burnTopple` / `burnHeap`, the zombie included) and burns down on the corpse.
  Per character: `MotionProfile.burn` (`BurnTier`: duration, speed, flail, `dies`, `fall`); the heavies panic but do not die.
  Blocked by a wall it turns and runs along it. Soldier panic is back on. Checked by tests and the headless trace (numbers, not
  the look). [Spec](../../docs/superpowers/specs/2026-11-16-burn-flail-and-death-design.md) ·
  [plan](../../docs/superpowers/plans/2026-11-16-burn-flail-and-death.md) ·
  [notes](../../docs/dev-notes/2026-11-16-burn-flail/NOTES.md) (open items there).
- [ ] **Fire render cost** (owner ask 2026-11-16): measured, nothing optimised
  ([notes](../../docs/dev-notes/2026-11-16-fire-cost/NOTES.md)). 23 burning bodies add ~2 ms of frame: flame volume 1.5 ms
  (4.2 at 8 bodies), fire CPU ~0.5-1.4 ms, burn and char shading ~0 on the body march. Runs were at load ~4: re-run quiet.
  **Flame march cull fixed (same day):** the cull sphere's lag pad is per capsule, flame march 1.51 -> 0.67 ms at 4 bodies,
  4.22 -> 0.97 at 8; owner look owed, and `maxBodies` could now rise. Flame default 0.3 / 24 -> **0.5 / 32** (2026-11-17,
  owner: 0.3 too low-res; 1.72 ms, about the old 0.3's cost). CPU skips built (capsules only for volume
  bodies, no card work out of view): correct by count, no measurable frame gain; fire's card bookkeeping is ~0.3 ms. Open:
  `crowd-sdf-inner` reads +0.5-1.5 ms with fire (unreliable at load 4) -> CPU-profile one burning frame on a quiet machine.
- [x] **Cold-boot compile (2026-09-19):** [census](../../docs/dev-notes/2026-09-19-shader-compile/NOTES.md) — cold = 4 march programs x ~48 s. Gib + crowd compiles
  deferred to background ([notes](../../docs/dev-notes/2026-09-19-defer-compile/NOTES.md)): cold loader ~195 s -> ~48 s, warm 2.5 -> 1.75 s, no mid-game compile.
  Next (optional): merge crowd+body programs; march phase 2 (shrink marchBody). march split: tasks 1-3 done (task 3: 25 feature blocks + test split, [notes](../../docs/dev-notes/2026-09-18-march-split/NOTES.md)).
- [x] **Melee close-up perf harness (2026-09-21):** `scripts/sdf-game-melee-bench.sh` — [notes](../../docs/dev-notes/2026-09-21-melee-harness/NOTES.md). The arena's cast WALKS to the
  player, freeze, then clean -> wounded -> wounded+fire with alternating seam legs (`MELEE_LEGS` injects more). Quiet run: frame 17.0 / 22.8 / **36.7 ms**, march 13.2 / 19.3 / 27.7 —
  reproduces the owner's GPU-bound episode. Miss rays are 46-50 % of walk steps there. Found: bodies spawned after boot never march (debug-spawn bug?); `applyShipDefaults` is not ship.
- [~] **Telemetry v3 + CPU frame attribution (2026-09-20).** [Notes](../../docs/dev-notes/2026-09-20-telemetry-v3/NOTES.md). Recordings now
  carry `selfPhases`, `unattributedCpuMs` (was ~half the frame, now 0), region + per-pass CPU laps, and auto `long-frame` /
  `shader-build` (r186 `onNodeBuilderCreated`) / `flare-shot` events. **Finding: `cpu:sdf:polys` is 5.0 of a 7.6 ms draw — the
  CPU lever is the polygonal pass (static merge / BatchedMesh / render bundles), not the SDF chain; occluder hull 1.7 ms/frame.**
  Fixed on the way: weapon-switch pipeline rebuilds (muzzle light under hideable `gunRig`, 115-445 ms) and the flare hit-test
  stall (61-86 ms -> 0.2 ms, bit-identical). **v4 (`f3900e74`, fix `335b178a`): frames carry `gpu {busyMs, idleMs, passes}`.**
  Owner session: GPU busy p50 21.0 / p95 28.2 / p99 34.0 ms of 33.3; CPU 12.7 / 15.3 -> **the GPU (the march, 12.3 ms mean, 28-38 ms
  with 8 bodies at 1.6 m) is the tighter side**; CPU work buys headroom, not frame time. `cpu:sdf:polys` is 815 meshes walked 3x
  (main + 2 shadow maps): 426 un-instanced skeleton segment meshes for ALL 23 actors, 147 level meshes.
  **Visual-actor cull: DONE (`caed76d7`, 2026-09-21)** — [notes](../../docs/dev-notes/2026-09-20-visual-actor-cull/NOTES.md). Skeleton meshes, live hulls,
  wound exclusions and view-time follow a padded view cone + the march cull's sight test; sim untouched; `?visualcull=0` A/B.
  Visual set 23 -> 5-6, visible meshes ~818 -> ~497, gate canonical. **Measured: ~1.5-2 ms CPU (tick 6.1 -> 4.7; draw -0.7..-1.0),
  GPU unchanged at full clock — well short of my 4-6 ms estimate.** **METHOD WARNING: GPU ms under the 30 fps cap is elastic (the
  GPU downclocks; same work read 11.7 vs 18.9 ms). GPU A/Bs must run in ONE page with `setFrameCap(0)`; never compare GPU ms
  across sessions** ([notes](../../docs/dev-notes/2026-09-20-telemetry-v3/NOTES.md)). Also fixed: the peek bug (`584690a0`, per-cluster line of sight) and march-hash hashing the
  per-body fallback (`5d7f6a18`). **March floor experiment DONE** ([notes](../../docs/dev-notes/2026-09-21-march-floor/NOTES.md)): normalised to
  a constant clock, one body is 15.7 ms full-screen -> 4.7 ms at 3% of screen (raw ms hid this); floor ~5-7 ms = `sdf:shell-hull`
  ~3.7 ms FIXED + a per-TARGET-pixel share of the march; steps / spot shadow / temporal start do nothing; the shell costs
  +1..+4 ms with one body, saves ~0.6 ms with 4-5, and is not pixel-neutral. **Owner ruled out lowering march resolution
  (too noticeable).** No cheap 4-5 ms found in the march; open, unsized: MRT diet (3x rgba32float), cheaper hull targets.
  Open: cold GIB background compile can hit its 180 s timeout and settle `failed` -> no gib chunks that session; warm `plate`,
  `flame-cards`, explosion materials at boot; per-sever `gib-asset-*` material rebuild; first dynamite gib 33-56 ms; `sdBody` `prims.slice`.
  Dead end: a magnification-aware fisheye filter does not recover 60/60 sharpness (the loss is sample density; a 3x upscaler is the lever).
- [x] **Close-up wound cost — owner re-fold RAISER GATE SHIPS (2026-09-22).** `counts2.z = SHIP_REFOLD_MODE = 2` (zombie-gpu.ts). Melee bench, one page,
  alternating (load <= 6, indicative): `sdf:march` wounded 27.9 -> **25.3**, wounded+fire 29.1 -> **25.5** ms; march-hash `room1` + `room1-wounded`
  bit-identical to the full re-fold. `setOwnerRefold(true)` = ship; `setOwnerRefoldFull(true)` = the old full re-fold. Also landed:
  **ragged soldier craters ON** (owner-approved look: one noise-ragged row per wound instead of wound + 3 lobes), exact fixes (`setWoundExact`, OFF: ~0 gain),
  **mode 4 per-limb accumulators PARKED behind `?limbs`** (owner liked the look but it LOSES to the gate: 26.9 / 28.7 ms, and +9 s cold compile — the 0.2 m
  cull slack folds too many groups near wounds). Details: [WOUND-COST.md](../../docs/dev-notes/2026-09-21-multiscale-march/WOUND-COST.md) "2026-09-22".
- [x] **Fire's march cost = the burn PANIC behaviour, not the fire (2026-09-22).** `setBurnBehaviour(false)` (burn visually, behave unburnt): `sdf:march`
  unchanged; with panic +13-17 ms (zombies charge the camera). Fire rendering costs ~3.5 ms of frame in `post:fire-march` only.
- [x] **Miss-ray culling — built, proven safe (0 hits lost), a LOSS (2026-09-22).** `setMissCull`, OFF. -36/-41 % walk steps saved only ~0.5 ms
  of march; the prepass costs 7-8 ms. **Miss steps are nearly free — rank levers by cost near surfaces, not step counts.** Found + fixed a latent
  prepass bug: the block cone was half as wide as its proof (be3ec43c). [WOUND-COST.md](../../docs/dev-notes/2026-09-21-multiscale-march/WOUND-COST.md).
- [x] **Cost-weighted census (2026-09-22)** — [notes](../../docs/dev-notes/2026-09-22-cost-census/NOTES.md). Debug modes 13/14 + `costCensus`. Wounded melee: wound-zone hits = 68 % of
  prim work (post-hit 35 % > walk 32 %); grazing misses 1-4 px from a body ~200 prims/px (12-21 %); far misses ~9 prims/px (nearly free).
- [ ] **START HERE (2026-09-23, later): 0.25 march + checker + edge coverage — ~38 % faster frame, owner-accepted look under the retuned VHS.**
  Merged to main (PR #20), flag-only (`?accum=1&accumscale=0.25&accumchecker=1&accumedge=1`) except the new VHS `blud` defaults.
  **Owner: not the default yet — more exploration first.** Melee crush frame 12.55 -> 7.80 ms (quiet pair; a second pair was CPU-bound
  under load). Open threads (quiet re-run, default vs setting, wounded/fire look, exact edge direction, split false near-miss, far-pass
  timer, trained upscaler, VHS dependence): [TEMPORAL-RECON-FINDINGS "Round 2"](../../docs/dev-notes/2026-09-22-cost-census/TEMPORAL-RECON-FINDINGS.md).
- [ ] **(earlier) START HERE (2026-09-23): [cost-census HANDOFF](../../docs/dev-notes/2026-09-22-cost-census/HANDOFF.md) + [TEMPORAL-RECON-FINDINGS](../../docs/dev-notes/2026-09-22-cost-census/TEMPORAL-RECON-FINDINGS.md)**
  — branch `claude/march-census-r2` (unmerged). Kept: flame 24/0.3 default, per-pixel object motion vectors (debug mode 16), accumulation v2
  (`?accum=1`, ghosting fixed). Parked behind flags: checker reconstruction + t16 stack + distance split (`?accum=1&accumscale=0.25&accumchecker=1`;
  owner: not shippable up close in motion). Measured NO-GO: hybrid edge re-march. Before merging: re-time the flame default quiet and confirm the
  ship frame is unchanged (A/B vs 53087f8c). Later experiment (owner): trained upscaler with TEMPORAL inputs. Flame streak/heat compensation: owner
  wants shutter-type blur and a large-wavelength subtle shimmer.
- [ ] **NEXT (close-up march):** cheaper post-hit probes (AO/scatter) in wound zones, then the wound-zone walk, then grazing misses. Superseded plan below:
  cost near surfaces — per-step cost in wound zones and grazing silhouettes (a cost-weighted census, not a step count),
  the mode-4 census bug in the panic state, and (maybe) a per-wound cull slack for mode 4.
- [ ] **Multi-scale march + learned reconstruction — RESEARCH (2026-09-21), nothing built.** [Notes](../../docs/dev-notes/2026-09-21-multiscale-march/NOTES.md).
  Close-up `sdf:march` at scale 1.0 / **0.5 ship** / 0.25: clean 31.4 / **7.6** / 2.7 ms, 5 wounds 44.4 / **13.8** / 7.7, room 4 32.6 / **10.1** / 2.9
  (one page, uncapped, alternating). Ceiling of a 4x reconstruction = 5-7 ms/frame; depth rebuilds within 5 mm on 95 % of body pixels from
  1/16 of the samples. Ray-start priors stay dead (hit rays take ~4.2 steps) — the saving is in NOT running pixels. **Two free findings:
  wounds cost ~4.5 ms that does not shrink with resolution (unexplained), and 32-49 % of walk steps are rays that miss** (the parked
  prepass ignored coarse misses; culling on them may flip its verdict). Next: those two, then an OFFLINE 4x train (rgb / rgbdn / rgbdn+sparse truth).
  **Wound cost ROOT-CAUSED (same day):** [WOUND-COST.md](../../docs/dev-notes/2026-09-21-multiscale-march/WOUND-COST.md) — the owner re-fold in `mapBody` is ~95 % of it
  (5.9 of 6.2 ms at ship scale; `setOwnerRefold(false)` = a clean body's cost). It fires over the whole torso and almost always loses. A value-preserving
  **raiser gate** is in behind `counts2.z == 2` / `__sdfGame.setOwnerRefoldGate(true)`, **ships ON since 2026-09-22**: 14.95 -> 13.41 ms, diff inside the frame's own noise.
  **CPU threat mask also built, OFF** (`counts2.z == 3` / `setOwnerRefoldMask(true)`, `wound-threat.ts`, mask rides the fraction of `ROW_WOUND_FLAGS.x`): names only real
  neighbours in the staged hip-wound scene so it cannot beat the gate there; **untimed — machine was under Docker load; re-run quiet.** 5 stamps = 16 wound rows.
  Before flipping: march-hash/parity with the gate on + owner look at a raised arm over a torso crater. ~5 ms remains (3 options in the note). Per-ray wound list is a LOSS (13.8 -> 21.3), keep OFF.
- [x] **Cold-cache flesh bug (2026-09-20, fixed).** Not the warm gate and not three r186: the body program was ready, but the
  defer-compile per-body FALLBACK never drew. Crowd-attached proxies spawn hidden and only sdf-layer's depth-gate-ON branch
  re-shows the `setBodies` list; the game ships the gate OFF, so members stayed hidden (skull + bones) until the background
  gib + crowd compiles landed (measured cold: gib alone 264 s) — and a reload restarts them, hence "random". Fix: the draw fn
  shows/hides attached proxies itself. Repro trick: reuse a Chrome profile killed mid-background-compile (body cached, gib/crowd cold).
- [ ] Then: the real flare gun (projectile, stick, burning AI, damage) — owner's separate session. Burn-down on death is wired but unreachable (game has no health yet).
- [~] Spin-offs from the [wildfire teardown](../../docs/dev-notes/2026-09-18-wildfire-fire-teardown.md): shared `curl-volume-node.ts` + `soft-fade.ts`.
  **Explosion curl: seam fixed and verified** (edge-map gate `npm run explosion:seam`, all scenes clean, billow kept; ship values
  curlStrength 1.1 / curlScale 18 / softFade 0.4 — game default still OFF, one-line flip). Blood: DENSITY spike reads as goo;
  per-stream fusion landed (correct, +0.2 ms, lab-only) but crossing sprays still read as one mass — next: rope-not-fan emission, then capsule field.

## Dynamite gib appearance — owner accepted 2026-09-16

- [x] Preserve flesh shading, cut geometry and face texture through settle baking; owner manual test accepted.
  [Results, captures and limits](../../docs/dev-notes/2026-09-15-gib-baked-vs-marched/parity-fix/RESULTS.md) · PR #8.
- [x] Startup + first/repeated-blast freeze profiled with corrected attribution; blast stalls fixed.
  Explosion light visibility toggle re-keyed three's lightsNode and rebuilt 17-18 pipelines per blast frame
  (p95 221-234 ms → 31-35 ms, 11 long frames → 0 over six blasts). Candidate `fd704125` on
  `codex/blud-action-stall-fix`; [results + raw evidence](../../docs/dev-notes/2026-09-16-startup-freezes/RESULTS.md).
  Still open: steady-state probe gather at the 1024-row cap (338-1069 ms p95), warm hidden-mesh flip re-key,
  opt-in carve 22.3 s build, and the unreproduced owner 38.9 s.
- [ ] Next: body-to-gib tearing transition; active melting and retired NotBlood sprites are references. Design remains open.
- [~] Playtest follow-ups 2026-09-16 (candidates on `codex/playtest-followups-task-*`, not merged).
  Task 1 cold start (`64a4737b`); task 2 split limbs + recognizable heads + leaner plan — the default `parts`
  shape is a priority prefix of one split-only 14-piece plan (no whole-limb fallback at any budget), the
  skull/pelvis duplicates are gone and the gore pass is face-aware in the march and the bake.
  [diagnosis, census, captures, limits](../../docs/dev-notes/2026-09-16-playtest-followups/ANATOMY-HEADS.md).
- [ ] Then: blast shockwave A/B + integrated rupture review (task 4); NotBlood launch dispersion (task 3);
  floating/upright settled pieces (later follow-up, not this task).
- [~] Offline reusable gib assets 2026-09-16 — tasks 1–3 done on `codex/offline-gib-assets-task-3` (not merged):
  generator + committed zombie/soldier sets (43 pieces, 8.4 MB, 12 mm cells) and the mesh path
  `?gibrender=assets` (loads/deforms them, exact sim parity), but the default stays `march`: blockers are
  `bakeColor.a == 0` on 100% of asset verts (no wet/cut mask) and the mesh head face projection is unwired
  (head excluded, counted `head-face`). Task 3 fixed a rupture-path cut-cap spike (2,540/37,738 verts) with a
  CPU regression test; loader 8.65 MB / 33–190 ms / 0 runtime extraction; no measurable moving-gib cadence
  cost at 14–56 pieces. [report, captures, exact usage + blockers](../../docs/dev-notes/2026-09-16-offline-gib-assets/REPORT.md).
- [~] Offline gib-asset metre poles on ANIMATED bodies 2026-09-17 — fixed on `codex/offline-gib-spikes`
  (not merged): the owner's live-playtest poles were `sub` cut caps used as skinning targets (a point
  sphere ~3–5 m out with no axis, so its radial could not rotate with the posed body). Bind table is now
  additive-only (schema 3 / `GIB_ASSET_BIND_MASK`), `primTransformPoint` rotates the radial, and the
  renderer refuses an out-of-runtime-bounds deform (counted marched fallback, pool released once).
  Worst vertex outside the runtime additive union: **4.28 m zombie / 5.19 m soldier → 0.036 / 0.030 m**;
  344 CPU piece-spawns, 0 fallbacks; gate cost 0.44–0.50 ms/body. Substantive tip `9b1d05d0`.
  [report](../../docs/dev-notes/2026-09-17-offline-gib-spikes/REPORT.md).
  Default stays `?gibrender=march`; the GPU/native-vision pass on live moving/damaged actors is the
  outstanding step (GPU not approved for this task).

## Shot visuals — tracer rounds — 2026-09-09

- [x] Projectiles no longer draw as shaded yellow balls. Each carries an additive
  velocity-aligned STREAK plus a view-facing EMBER (`webgpu/tracer-sprite.ts`), with a
  0.30-0.95 m near-fade so nothing blobs at the muzzle. Player and soldier pellets share it.
- [!] A velocity-aligned streak FORESHORTENS to a sliver on your own forward shots —
  measured, and why the ember exists. Owner may still want the player's streak dropped
  (one branch in `placeTracer`); enemy fire is the case the streak actually pays off in.
- [-] `scripts/sdf-game-tracer-look.sh` is a LOOK capture, not a gate. Its header carries
  the three rigging traps (LAB_TMP outside the vite root, `?frozen`, room1's only clear lane).

## GIB GORE — SHAPE SOLVED, MATERIAL STILL WRONG — 2026-09-11
> **NEXT ACTION: fix the GORE MATERIAL's texture. The shape is accepted; the look is
> not.** Three renderers exist and the owner has looked at all three — marched
> pieces, sprite sheet (REJECTED), and the carved whole-body meshes (the current
> path). Verdict on the carve, verbatim: *"in terms of shape i think are fine but
> they literally look like rocks - nothing even abit fleshy about them - pale, like
> gray offwhite with some maybe texture that is linear streaky looking looks kinda
> like concrete meets marble a little"*, then *"they dont look right still gray and
> stone"* and *"i dont think the texture is right either it doesnt look like the
> zombie skin texture at all."*
>
> ## 2026-09-15 (later) — THE SETTLED GIB STILL DOES NOT MATCH THE MARCHED ONE
>
> **READ [`docs/dev-notes/2026-09-15-gib-baked-vs-marched/HANDOFF.md`](../../docs/dev-notes/2026-09-15-gib-baked-vs-marched/HANDOFF.md) FIRST.**
>
> The goal is the owner's: *"the idea was to optimize it so htey arent marched
> but keep the same look"*. KEEP the bake, MAKE IT MATCH. A reference exists and
> is one flag — `?chunkbake=0` (or the panel's `settle bake` row) leaves a landed
> piece marched, which he confirmed is the target: *"thats wahat i want"*. Diff
> against it; do not ship it.
>
> **After a full lighting pass his verdict was "still looks the same".** Not
> better — the same. So the remaining gap is probably NOT lighting.
>
> **PRIME SUSPECT — the albedo, and it is a known bug class.** Every baked piece
> measures (`__sdfGame.bakedAlbedoStats()`) mean rgb (0.487, 0.334, 0.265) with a
> total range of 0.09 and **`meanWoundMask: 0`**. The wound mask is dead, so
> `mix(baseColor, tissue, wm)` discards the whole tissue ramp and the piece is ONE
> COLOUR. Cause is upstream: pieces reach the baker with `torn: []`
> (`lastBakeInfo.torn: 0`) — trace `bakeData()` → `tornLocals` → `piece.tornAt`.
> **`gib-carve.ts` had the identical bug and it is already fixed there**
> (`cutAwareField`); the settled path has real torn ends that simply are not
> arriving. Do this before touching the shader again.
>
> Fixed this session and verified: the 12-slot record pool throwing inside the
> tick; the settled-chunk material never registered with `litChunkMaterials` (so
> it had NO flashlight and NO room light — a regression that landed AFTER the
> owner approved the bake on 2026-09-05); per-pixel micro-detail from the march's
> own noise source strings as wgslFn includes; baked per-vertex AO through the
> worker; the 0.15 key floor; a gib-specific fresnel (0.6 → 0.18) for the edge
> glow; `gibbones=core` default; gib bones as MESH tubes. Three panel sliders and
> a `settle bake` toggle.
>
> Still absent from `chunkShade`: backlit scatter (flesh authored `translucency
> 0.45`) and wound shadow.
>
> ---
>
> ## 2026-09-15 — REBASED ONTO THE CROWD MARCH, AND THREE MORE FIXES
>
> The branch is on main as [PR #8](https://github.com/goblincore/blud/pull/8)
> (draft). 47 commits squashed to one integration commit — a commit-by-commit
> rebase needed ~26 separate integrations of `game-main.ts` and most intermediate
> commits would not have compiled, so they could not have been verified. Full
> history kept at `backup/pre-rebase-2026-09-15`. Six conflicts, all in
> `game-main.ts`; the two that needed judgement were main's replay-determinism
> refactor (weapon slots had to become a RISING-EDGE scan inside
> `applyInputEdges`, and mousedown had to keep the tick deferral).
>
> **THE WHOLE SUITE PASSED WHILE THE FEATURE WAS DEAD IN THE BROWSER.** Three
> runtime-only faults, none of which a test could see:
>
> 1. `createChunkGpuView` THREW "shared chunk material is full (12 slots)" from
>    inside the tick, where the animation loop swallowed it — after the body was
>    spliced out of `pendingGibs` and before `retireActor`, so a gib vanished
>    silently (`gibbed: 1, gibPieces: 0`, body never retired, nothing logged).
>    Main's crowd march sizes one shared record buffer from what the page passes,
>    and the page passed the PRE-DYNAMITE `MAX_CHUNKS` of 12 while the recycler
>    allowed 64. Now one ceiling: `MAX_CHUNK_BUDGET = 96`. Measured 0 -> 19 pieces.
> 2. A settled piece had no per-pixel detail at all. The bake drops it on purpose
>    ("the baked surface is the clean field") and this shader's header claimed the
>    march's fbm "has no mesh-side equivalent and does not need one" — it does.
>    The march's OWN `HASH13`/`NOISE3`/`FBM` source strings are now wgslFn
>    includes, so parity is structural. Amplitude follows the live creature's
>    `surfCfg2.y`; `?chunkdetail=` / `__sdfGame.setChunkDetail(x)` overrides it.
> 3. **THE SETTLED-CHUNK MATERIAL WAS NEVER REGISTERED.**
>    `createBakedChunkMaterial` is built in two places and only the corpse path
>    wrapped it in `registerLitChunkMaterial` — but the CHUNK BAKE path is the one
>    that wins in normal play. So every per-frame push went past it, including the
>    FLASHLIGHT: settled pieces kept `spotCfg.x = 0` (beam off) against a fixed
>    2.4 directional key — a body lit by a lamp that is not there, at ~2.5x, which
>    is what blows flesh pale. `litChunkMaterials` was added to fix exactly this
>    class of miss and this path was left out of the fix.
>
> **The instrument that caught (3) is kept.** A look A/B could not tell "the term
> does nothing" from "the term never arrived" — sweeping `setChunkDetail` 0.06 ->
> 0.9 changed nothing on screen. `__sdfGame.chunkDetailApplied()` reports what the
> MATERIALS hold rather than what was requested; it read `[]` against 12 baked
> pieces on screen. After the fix, `[0.06]`.
>
> **BONES: MESH ON A BODY, MARCHED IN A GIB — by design.**
> `resolveSkeletonMode` returns `'mesh'` by default (only deferred mode or
> `?skeleton=procedural` forces otherwise), so a living actor wears extracted
> segment meshes. A DETACHED chunk does not: `spawnChunkPiece` calls
> `setPackBones(boneOnly ? true : !boneMesh)`, so a bone-only gib piece always
> packs its bone rows into the marched field — without that it would march an
> empty field and the skeleton would be invisible. Measured after a gib: the 7
> remaining live chunks are all `kind: "bone", render: "march"` and settled; the
> 12 that BAKE are the flesh. So the pale capsules in a settled pile are the
> skeleton, pale by design (`boneColor`), and bones never bake.
>
> **STILL UNJUDGED: the look.** Nothing above is an owner view-test. The harness
> available here throttles `requestAnimationFrame` whenever its pane is hidden
> (it reported 1030 ms/frame with zero gibs), and a floor of recycling gore will
> not hold still for an A/B — so no frame-time or appearance claim from it is
> trustworthy. What is established is mechanical: the uniforms now arrive.
>
> **ALSO IN THE SQUASHED COMMIT, and not described anywhere below** (these
> landed after the 2026-09-11 banner was written):
>
> - **The carve cuts at JOINTS now.** Pieces were even slabs of each cluster's
>   bounding box (`armL.0/1/2`), which the owner read as "too abstract ... should
>   at least somewhat resemble pieces from the character". They are cut on a
>   NEAREST-BONE-GROUP VORONOI over melt-bones.ts's eleven groups, so a boundary
>   falls where two groups' bones are equidistant — on a limb, the joint. Eleven
>   pieces: skull, cage, pelvis, upper arms, forearms, thighs, shins. `cells` now
>   SUBDIVIDES an anatomical part rather than defining one, and defaults to 1.
> - **Baked per-vertex AO**, because a mesh fragment shader cannot sample the
>   field the way the march's cheap AO does. iq's five-tap against the piece's own
>   clipped field (not the whole body's — a gib flies away from the body, so
>   occlusion by a torso it is no longer attached to would be a shadow from
>   nothing). Opt-in via `bakedAo`, with the same attribute discipline `goreKind`
>   taught.
> - **The tissue ramp no longer runs off the end of its range.** Its knees
>   describe layers under skin and are authored for a crater a centimetre deep; a
>   slab cut is 100 mm deep across its face. 21.2% of vertices were landing on
>   VISCERA and 0.0% on fat — a butcher's cross-section ("beef chunks I get from
>   the Piggly Wiggly"). The depth the albedo sees now saturates at the clot knee,
>   and viscera is gated off plain cuts (the march gates it on the CAVITY mask;
>   the bake had collapsed that to `wm > 0`).
> - **CORRECTION — bones were never in the carved geometry.** The module header
>   claimed "one field over flesh AND its 68 authored bone prims", and that was
>   the headline justification for the carve over the per-piece bake. `sdBody`
>   skips `op === 'bone'` in BOTH folds and says so: "the CPU field never shows
>   it". The test that "proved" it only counted bone prims whose BOUNDING BOX
>   overlapped a region, never a vertex. The skeleton is real on a cut, but as
>   MATERIAL: `makeKindAt` tags the vertices a cut drove INSIDE a bone. Header and
>   test both corrected.
>
> > **Known regression:** the carve library build is ~19.7 s at boot
> (`?gibrender=carve` only, measured idle; was 3-5 s before the anatomical
> partition). The default `march` path is unaffected.
>
> ---
>
> **FOUR causes, all fixed (2026-09-11, second session). Needs an owner view-test.**
> The plaid-texture theory in the row below was a RED HERRING: the blowout survived
> turning that layer fully off, and turning it off made it WORSE (10.9% vs 7.7%).
> 1. **The wound mask was identically ZERO.** `gib-carve.ts` builds its field with
>    `torn: []` (a rest pose has no wounds), but the march's chain is
>    `albedo = mix(baseColor, tissue, wm)` — wm is "the sole authority on whether
>    this pixel is wounded", so the whole tissue ramp was computed and discarded.
>    Measured: **0.00% of 23,846 vertices** had any mask, while **33% of the surface
>    sits >2mm beneath the original skin** — a third of every gib was painted as
>    intact outer skin, alpha 0, fully matte. The CUT is the wound, and depth beneath
>    the original skin is the mask (`cutAwareField`). Now bimodal at the shipped 1 cm
>    cell: 60% skin, 32% meat, ~2% rim.
> 2. **`goreKind` was never set.** The carve uses `createBakedChunkMaterial({goreDetail:
>    true})`, which branches the ENTIRE material on that vertex attribute; the geometry
>    never had one and three said so every frame (`THREE.AttributeNode: Vertex attribute
>    "goreKind" not found on geometry`). An unbound selector takes the organ arm (albedo
>    62% toward a pale wash, wetness forced >= 0.86, gloss 48 -> **220**) or the bone arm
>    (gloss 90). Now derived from the authored bone/organ prims, so exposed ribcage
>    shades as bone. Pinned by a test.
> 3. **`__sdfGame.goreDetail()` never reached the carve** — it wrote only `gorePartMat`,
>    so every live tuning attempt on `?gibrender=carve` was a silent no-op. Same shape
>    as the flashlight bug in the row below.
> 4. **`chunkShade` was the march's INVERSE in two places** — this was the "white
>    concrete". (a) Fresnel: the march does `surfCfg.z * (1.0 - wmRim)`, killing it
>    inside a wound ("whole patches clip to white and sweep across the cavity as the
>    camera moves", X1.17); this did `* (1.0 + wm * 1.5)`. (b) No tone-map shoulder:
>    the march runs lit flesh through `softShoulder` under the beam, this returned
>    `diffuse + specular` raw — and its specular is ADDITIVE, never multiplied by
>    albedo. Both ported. Measured blown-to-white pixels: **7.7-17% -> 0.46%**, against
>    **0.0%** on the marched body in the same frame.
>
> **Carries a caveat:** the shoulder also applies to SETTLED CHUNK bakes (same
> material, they track the flashlight). Deliberate — matching the marched body is the
> point — but it is a visible change beyond the carve and has NOT been view-tested.
>
> **The SDF->mesh pipeline was never missing.** `chunk-bake-field.ts` +
> `surface-nets-cpu.ts` is it (per-vertex albedo mirroring the march's albedo chain),
> and the carve already called it. It was being fed inputs that switched off the half
> that makes meat look like meat.
>
> Read [the handoff](../../docs/dev-notes/2026-09-11-gibs-as-classic-gore-parts/HANDOFF.md)
> first: it opens with this state, the dead ends (a perlin-via-`wgslFn` attempt that
> measurably delivered NOTHING), the traps with their numbers, and the rigs.
> Look at: `?gibrender=carve` (current), `?goreparts=1` (bench, same material),
> `?gibrender=sprite` (rejected, reference).

- [x] **THE OWNER'S LOOK PASSES REJECTED THE BODY'S OWN FLESH** — "tubes and balls",
  then "weird oblong sausages", then (on the procedural mesh parts that replaced
  them) "they just look like crystals rn". The accepted direction is the REFERENCE
  game's: *"generate spritesheets based on the rendered SDF and then cut those up
  randomly and use them in the gibs … sure you trade 3d but its not important in
  this case"*.
- [x] **THE SHEET EXISTS AND CAN SHIP.** `public/assets/lab/gore/{sheet.png,
  manifest.json,index.html}` — **154 pieces from 16 frames (77 clean + 77 from a body
  carrying 10 wounds)**, sheet 512x1950, coverage 0.45/0.78/1.00. Generated from OUR
  rendered zombie, so unlike `public/assets/gibs-placeholder/` (extracted Blood art,
  gitignored, never commit) it is committable.
- [x] **THE PIPELINE.** `blob-turntable.mjs` with `BLOB_MASK=1` writes an EXACT body
  mask per angle by capturing twice (once with `__sdfLab.body` hidden) and diffing —
  that replaced three failed background keys, all measured (the lab's background is a
  fogged AND dithered gradient). `scripts/gib-sheet.mjs` cuts with radial-noise masks
  so edges are TORN (not rectangles), jitters the grid so no two pieces share a
  silhouette, merges multiple sources (`--also`) and packs one sheet + rect manifest
  with each piece's `origin` and source `yawDeg`. `scripts/lib/png-write.mjs` is a
  new PNG ENCODER (the repo had only a decoder), round-tripped against that decoder.
- [x] **WOUNDS ARE BAKED INTO THE PIXELS.** `__sdfLab.wound(n, seed, type)` is a
  direct, deterministic, AIM-FREE seam that REPORTS what it stamped
  (`.woundCount()` reads the body back), because the synthetic-click path measured
  **+0.4%** and could never have worked — the click-shoot pipeline is god-cam-only
  and the capture rig freezes the rig. Clean vs 10 wounds: **25.38% of the body's own
  pixels change** (34.51% at yaw 0).
- [x] **THE BENCH.** `?gibparts=sheet|sprite` (own render vs the reference extract)
  and `?goreparts=1` (mesh parts) are comparable in one place; 308 billboards spawn,
  drawn (shown-vs-hidden **5.38%** of pixels), no page errors.
- [x] **THE BLAST IS WIRED — `?gibrender=sprite`, OPT-IN** (2026-09-11, second
  pass). A render mode BESIDE the piece mode, orthogonal to `?gib=`: the piece set
  still comes from `pieces|clusters|parts`, and this only chooses what each chunk
  looks like. A sprite piece is **the same `Chunk` state** stepped by **the same
  `stepChunk`** with the same colliders — no new physics — plus a billboard quad
  (`webgpu/gib-sprite-pieces.ts`, +21 tests). **MEASURED** (`sdf-gib-sprites-rig.mjs`):
  a blast spawns **19 sprite billboards, 0 marched pieces, tier `sprite`, 0 dropped**;
  all 19 fall, come to rest and PARK (none below the floor); hiding them changes
  **2.93%** of the presented frame; six blasts leave **128 live + 19 parked =
  147 meshes**, exactly the cap, with **1 geometry and 129 materials**. The
  **degradation is retired**: the tier ladder and the `?maxchunks` view pool do
  not exist in this mode, because a quad has no proxy box and no bake — which is
  what produced the owner's original "tubes and orbs" report. Gate PASSES in both
  arms; the wall/ceiling rig PASSES on sprite pieces (8040 piece-frames, 67
  pieces, every one inside a room or tunnel); the **live-loop soak PASSES**
  (`SOAK_QS='&gibrender=sprite'` — 8 detonations, 9 gibs, 211 pieces, 0 stuck
  tears, 0 queued gibs, peak **128 live = exactly the cap**, geometry/material
  held at **1/107**).
- [x] **SPRITES ARE CHEAPER, BUT ONLY THE MARCHED ARM IS ABOVE THE NOISE FLOOR.**
  Paired shown/hidden GPU rows in one boot each (camera AIMED at the pile, with
  `screenPosOf` proving it): marched pieces moved `sdf:march` **+2.90 ms** at 51
  pieces (29 on screen); the sprite arm moved **no row** beyond ±1.4 ms of noise
  with both signs (`sdf:march` itself read −0.28 ms). Cadence is useless for this
  on a vsync-capped page: both arms sat at 16.70 ms. NOT a controlled A/B —
  different boots, different piece sets — so the claim is the narrow one: **a
  sprite blast is not measurably expensive, and the marched path is.**
- [x] **IN-PLANE ROLL.** A billboard that only copies the camera quaternion is a
  decal. The piece's own `longAxis` (a real `Chunk` field, tumbled by the piece's
  real `quat`, the same axis `stepChunk` topples flat) is projected into the
  camera's screen plane and the projection's ANGLE is the roll — no accumulator,
  so it is right after a pause and in a static capture. Degenerate case (axis
  pointed at the camera) falls back to the spin's in-plane direction.
- [x] **NO BLOOD TRAILS IN SPRITE MODE — the owner's first report, and a real gap.**
  `emitTrails` was fed only `liveChunks`, which is EMPTY by construction in sprite
  mode (a sprite piece has no marched view), so a sprite blast threw gore that
  trailed nothing. Both lists now feed it, with the two id spaces OFFSET because
  `emitTrails` keys its per-emitter clock by id and both sequences start at 1.
  MEASURED and pinned by the rig: droplets **38 → 600** while 67 pieces fly.
- [x] **THE ELONGATED OVOID PIECES WERE THE CUTTER, NOT THE GORE.** Owner: *"they
  are all somewhat elongated ovoid shaped, they whould be more chunky like
  squareish"*. **All 154 shipped pieces were tall — median aspect 0.36, not one
  square-ish** — because a fixed `COLS=4, ROWS=4` grid sat over a STANDING BODY's
  bounding rect (~186x392) and every cell inherited its 0.47 aspect. Fixed by
  searching (cols, rows) PER FRAME for the squarest cells near `--cells 16`: **177
  pieces, median aspect 0.97, all square-ish**. Corroborated independently: hiding
  the sprites now changes **5.85%** of the presented frame, up from 2.65%, i.e.
  they really do cover more pixels. The mask also became a 5-gon (`--sides`) with a
  `--polyscale` dial, but **that half is NOT visually verified** — the alpha is
  `body AND polygon`, so the facets only show where the cut lands inside the flesh.
- [ ] Owner asked for **more blood and dirt streaks**: cheapest form is 2-3 wound
  levels merged into the sheet (`BLOB_WOUND_TYPE` = pellet|burn|blast, one turntable
  run each) plus streaks applied AT THE CUT, which needs no shader work.
- [x] **THE MESH PARTS' BUMP WAS NEVER RENDERING — the owner found this by eye.**
  *"when i saw the mesh they had no texture no nothing just albedo"* — correct, and a
  real render bug. Cause: the bump sampled `positionLocal` at 6-43 cycles per unit on
  parts built AT FINAL SIZE (0.075-0.115 m) with no mesh scale, so a whole part
  spanned **less than one noise cycle** — the fbm was a smooth ramp, i.e. a uniform
  normal tilt, not texture. (The blood decals DID land, because one of their fields
  runs at frequency 60 — the only term fine enough to vary at pixel scale.) FIXED by
  scaling the noise domain through `goreCfg.w`, which was declared and never read.
  **MEASURED** (`scripts/gore-detail-ab.mjs`, neighbourhood roughness inside the
  parts' own pixels): **x0.996 at the old unscaled scale → x1.120 at the shipped 12**,
  plateauing 4-32. Live: `__sdfGame.goreDetail({detail, bump, blood, noise})`.
- [x] **THE GIB LIBRARY — the owner's design: bake an archetype's gibs ONCE, reuse
  for every instance.** "we should bake it at spawn and basically reuse across a
  character instance eg all zombies use the same gib library". `webgpu/gib-library.ts`
  (+7 tests) bakes the archetype's `gibParts` split into named meshes and caches them
  per archetype (`gibLibraryFor`), so the second zombie asks for `zombie` and gets the
  same object. It needs NO renderer, NO actor and NO blast: `bakeChunkGeometry` is pure
  synchronous CPU, so a library is built straight from a rest-pose body. **Verified
  against the real archetype** (compiled `characters/zombie.blob`: 23 flesh prims, 6
  clusters, **68 bone prims** → 24 split pieces): the flesh pieces all bake with real
  geometry, baked albedo and a wound mask; geometry is **recentred** (required twice
  over — to re-instance at all, and because the detail material's bump samples
  `positionLocal`, so world-space vertices would give every instance a different,
  grain-fine noise field); and asking twice is provably ONE bake.
- [ ] **KNOWN GAP, and it is the bones: a bone-only piece bakes to NOTHING.** Every
  `bone.*` piece comes out of `bakeChunkGeometry` with zero vertices — the CPU field
  only unions bones in NEAR A WOUND (it mirrors the shader's `applyBones` nearWound
  gate), and a bone piece has no flesh and no wound, so its field is empty. The
  existing design sidesteps this deliberately (`game-main`: "Bone-only pieces retain
  their original SDF path", gated on `data.flesh.length > 0`), because marched bone
  pieces never needed a mesh. A LIBRARY does. **THE FIX:** a bone bake path that
  composes the field from the bone prims ALONE. Pinned as `it.fails` in
  `gib-library.test.ts`, so it starts failing the moment bones land and forces the
  assertion to be promoted; the library also warns per piece
  (`[gib-library] … produced no geometry`) so the gap is loud, never silent.
- [x] **BUILD THE LIBRARY FROM THE COMPILED ARCHETYPE, NOT `makeZombie()`.** A trap
  that cost a test cycle: the TS fallback carries NO authored bones, so a body built
  from it splits into 10 pieces with zero `bone.*` and no `torso.chest` at all — a
  library built from it is a library with no skeleton in it. `characters/zombie.blob`
  compiled through `compileBlob(parseBlob(src))` is the archetype the game uses, and
  the one with the bones.
- [ ] **Bones in the sprite path** — DEFERRED by the owner until the meat direction
  is settled. Today a sprite blast has no bones at all (in the marched path a bone
  piece is its own `kind` with its own thud physics and the pale-bone shade; sprites
  render everything as one billboard).
- [ ] **View-angle sets for the head** (handoff item 4). NOT done, and it is a
  CUTTER job, not a runtime one: the shipped sheet's 154 pieces carry `yawDeg` and
  every one of the 8 yaws is represented (17-23 pieces each), but they are
  INDEPENDENT random cuts, not 8 views of the same part — so there is nothing to
  select between yet. Build it by projecting a piece's 3D anchor into all 8 yaws
  and cutting around the projection; do NOT cut the same screen rect across yaws,
  because the anatomy differs per frame and the piece would morph as it spins.

## Weapon slot 2 — dynamite, for tuning the blast + gib — 2026-09-10

- [x] **UNLIMITED AMMO IS THE DEFAULT** (owner: "it should be unlimited for now to
  make testing easier"). The grapeshot's 2-shell magazine + 1.30 s reload is pure
  friction for a tuning pass, so running dry is OFF unless asked for:
  `?ammo=finite` / `__sdfGame.setInfiniteAmmo(false)`. That flag is now the ONLY
  way to exercise the reload, so `sdf-game-shorty-gate.mjs` — whose whole subject
  IS the reload — boots with it pinned. The dynamite was already unlimited (the
  prop pool refills the hand after each throw's recovery). The gun's 0.45 s fire
  cooldown still applies: unlimited AMMO, not unlimited rate of fire.
- [x] Branch `claude/dynamite-weapon-slot` (worktree `.claude/worktrees/dynamite-weapon-slot`):
  `2` selects a throwable bundle (hold LMB to cook, release to throw), the game's
  FIRST live-actor gib, and a procedural GPU explosion. Gate:
  `node scripts/sdf-game-dynamite-gate.mjs <vite> <cdp>` — PASS, zero page errors.
  [design + evidence](../../docs/dev-notes/2026-09-10-dynamite-weapon-slot/README.md).
- [ ] **OWNER LOOK PASS PENDING** on both the bundle prop's hold pose and the
  fireball. `?explosionfx=procedural|standin` A/Bs it in-page;
  `node scripts/sdf-explosion-fx-shot.mjs` writes the PNG pairs. Numbers measured,
  look NOT judged.
- [x] **"i didnt see any skeleton chunks and the gib parts still looked like tubes and
  orbs" — REPRODUCED, AND THE CAUSE WAS THE POOL DEFAULT, not the piece set.** The piece
  pool is GLOBAL and a pile from earlier blasts is charged against a later blast's budget,
  and `?maxchunks` shipped at **24** — the exact count of the split piece set. So a blast
  that gibs several bodies can only afford the full set for the FIRST one, and the rest
  walk down the tier ladder to `clusters+cage`: six tubes with the skeleton packed INSIDE
  them. Reproduced twice, deterministically, by `node scripts/sdf-pile-crowding.mjs 5391
  9391 24 64` (five blasts in a row in the arena): at **24** the 3-body blast gives
  `parts-core:16` then `clusters+cage:7`, **17 of the last body's pieces dropped and 18
  recycled on the frame they were born, `buriedBonePieces 6`**; at **64** the same blast
  gives `parts:24` to every body with `buriedBonePieces 0` (pile 28 bone pieces / 154
  rows). Default is now 64 (`?maxchunks=N`, 1..96). NB a body in round 1 reads `parts:19`
  — that is the SOLDIER (19 pieces), the arena roster is mixed, so a tier log can only be
  read with the piece count beside it.
- [x] **...AND THE GATE PASSED THROUGH THE WHOLE BUG.** At the old default the gate's own
  gib probe reported `lastGibTier: clusters+cage`, 17 pieces dropped, "18 of this gib's
  pieces recycled immediately" — and PASSED, because the bone-census assertion is
  conditional on `lastGibTier === 'parts'`, i.e. skipped in exactly the degrading case.
  The gate now asserts the SHIPPED configuration never degrades the last body of a
  multi-body blast (`knobbed` runs are exempt and print the row), and it was proven to
  FIRE by setting the default back to 24 and watching it fail with the owner's own
  condition. Also: both the gate and the new rig now call `Network.setCacheDisabled`,
  because that falsification run first reported the NEW default and PASSED — Chrome served
  a cached transform of `game-main.ts` while vite served the edited file. **A long-open
  tab serving a stale module graph is the other candidate explanation for an owner look
  pass that does not match the numbers; hard-reload before judging.**
- [x] **THE COLLAPSIBLE TUNING PANEL the owner asked for** ("or if you want me to manual
  tune please add another tuning panel that is collapsible"):
  `src/lab/sdf-zombie/webgpu/dynamite-panel.ts` (+ `dynamite-panel.test.ts`), fourth slot
  (right:782px) beside GOO/WOUND/VHS, visible but collapsed, hidden with them on `H`.
  19 rows generated from ONE key table, which the test pins against
  `applyDynamiteTuning`'s switch cases — the "a tuning that LOOKED applied and was not"
  bug has shipped twice here (setBeam, then goo). Presets `split` / `tubes (old)` (his own
  A/B) and `plume` / `ball (old)`. Every gib knob it owns is now `let`, so a slider lands
  with no reload: `maxChunks`, `gibMode`, `gibBones`, `gibStaggerFrames`, `gibTearSec`,
  `gibVelScale`, `fxSize`, plus `tearShape {amplitudeM, jiggleAmp}` pushed to every actor
  (including bodies that start tearing later). Seams `__sdfGame.setDynamiteTuning(patch)` /
  `.dynamiteTuning()` / `.dynamitePanel(on)` / `.dynamitePanelCollapsed(on)`.
- [ ] **A gib is 24 pieces** for a zombie (12 flesh + 11 bone + 1 organ) and **19** for a
  soldier against a 64-view pool: `?maxchunks=N` raises it and the tier ladder
  (`parts` 24 → `parts-core` 15 → `clusters+core` 9 → `clusters+cage` 7 → `clusters` 6 →
  a nearest-first slice) degrades the shape rather than the count — which is also the knob
  to raise if a crowded blast still reads as tubes. `lastBlastMs` is 18-28 ms per
  detonation (CPU, headless) and the cap barely moves it — the resolver's trace/wound
  split dominates.
- [ ] The burst does **not light the room**: `explosion-vfx.ts` exposes
  `lightIntensity` and nothing feeds the probe gather's dynamic light list yet.
- [x] **THE ARENA** (owner: "the rooms are quite small... we might need a big open
  space with some zombies"): a 16x16x6 m chamber east of the annex, 8 zombies,
  `__sdfGame.teleport(6)` to jump straight in. Roster 15 -> 23. Its 6 m ceiling
  forced the bundle's ceiling to resolve PER ENCLOSURE (`ceilingAt`) rather than
  from one global plane. **The annex is now a through-room** (it gained an east
  door) — a topology change, flagged in game-level.ts; the three level gates that
  assumed it was sealed were updated to assert BOTH halves (the door exists AND
  the closed sides still contain a capsule).
- [ ] Arena look unjudged: 2 braziers at power 13 in 8x the volume of an 8x8x3 m
  room — the frame reads brighter than the corridor rooms (mean 80 against 23-35),
  though 8 bodies at close range could account for that. Owner's call.
- [x] **Perf: the blast pause, round 2 — the wound phase was still 18.1 of a
  22.0 ms resolve.** Two levers, both measured. (1) The CARVE-depth probe, the
  SECOND `probeFlesh` call per wound, was never capped: 150 `sdBody` folds
  against the rim probe's 36. It is capped now at the point past which the
  shader's slab cannot bind (`thick ≥ radius / 0.45`), so the carved field is
  unchanged — `?carvecap=0` is the control, woundMs median 7.6 vs 13.6.
  (2) A body this blast is about to GIB no longer gets 16 wounds stamped on it
  that nothing reads (`ResolveExplosionOpts.woundsOnGibbed`, default TRUE so the
  lab/tests keep their contract, FALSE from the game): interleaved in one boot,
  woundMs median **8.5 → 0.0**. Seams `?gibwounds=1`, `?carvecap=0`,
  `__sdfGame.setGibWounds(on)`. [Detail](../../docs/dev-notes/2026-09-10-dynamite-weapon-slot/README.md).
- [x] **Perf: the blast pause, round 1. `trace 5.2 + WOUND 50.2 + cut 0.3` ms** — the cost
  was never the field or the chunk spawn, it was `probeFlesh` marching 150
  `sdBody` folds per wound for a measurement only used as `min(1, thick/2·lip)`.
  Capped exactly at `2·lip` (`?woundcap=0` is the control): woundMs median
  **8.8 vs 26.9** interleaved in one boot, 3x. End-to-end the gate's
  `lastBlastMs` went **45 → 25 ms**. Splits exposed at
  `__sdfGame.dynamite().blastProfile` / `.resolveProfile`.
- [x] **Gib quality: the SPLIT PIECE SET + the skeleton as its own pieces** —
  `src/lab/sdf-zombie/gib-parts.ts` (+13 tests): torso → chest/abdomen/pelvis,
  every limb at its joint, head whole, and the skeleton released as bone-ONLY
  chunks (the eleven `partitionBones` groups: ribcage, spine/pelvis mass, skull,
  eight long bones). Measured: **zombie 24 pieces (12 flesh + 11 bone + 1
  organ), soldier 19**. Cuts are SEALED and CAPPED (a `sub` sphere per side,
  `2 × blendK` past the plane), so the union of the pieces still covers the
  body's surface to within the cluster seam — 5.4% of surface points off by
  >2 mm against `gibAll`'s 3.7%, both bounded by the same 27 mm at the armpit.
- [x] **The body→gib TRANSITION, stages (a) and (b)** — pieces spawn at their
  posed transform with ZERO velocity and their blast impulse is QUEUED over
  `?gibstagger` waves (default 3), nearest-the-blast-first, so frame 0 is the
  body's own silhouette and it comes apart outward. The queue's delay counts
  DRAINS, so every piece gets at least one full frame at rest (a frame-indexed
  queue released the first wave before the first frame was DRAWN). MEASURED
  frame by frame by `scripts/sdf-gib-look.mjs`: 24 held at frame 0, then 16, 8,
  0 — and that rig prints what the body became BY NAME, including `bone.cage`.
- [x] **THE REAL LOOP, not just `step()`** — `node scripts/sdf-dynamite-soak.mjs
  5391 9391 [rounds]` throws real bundles on the game's own rAF loop (it never
  calls `step` and never stops the loop) and detonates on live bodies, sampling
  throughout. That is where the pre-tear window, the deferred spawn and the view
  pool meet variable dt and overlapping blasts — every other rig in the repo
  drives tidy 1/60 s slices instead. It asserts no page errors, a pool that
  never exceeds its cap, nothing left `tearing`/`pendingGibs` after settling, and
  that no bone piece ever shades as meat. Measured: 3 throws → 3 detonations →
  `bone 11 buried 0`; 6 detonations / 8 gibs / 90 pieces in one run; peak pool
  24 of 24. It also found the `selectSlot(2)` trap (below).
- [x] **`selectSlot()` REFUSES A KEY NUMBER** — `WeaponSlot` is the string union
  `'shotgun' | 'dynamite'` and the seam silently accepted `selectSlot(2)`: the
  switch ran, `phase` read `'up'`, NOTHING was live, and every later press was
  dropped with no error anywhere (a soak rig lost an hour to it). The seam now
  returns `{ok:false, reason:'unknown-slot:2'}` and the gate asserts the refusal.
- [x] **The gate runs against the feature's own A/B controls.** `GATE_QS` boots
  the same gate on a knob (`GATE_QS='&gibtear=0'` the instant swap,
  `&gib=clusters|pieces` the legacy piece sets), so "`?gibtear=0` restores the old
  behaviour" is checked rather than claimed. All four arms PASS; the knob runs
  report the bone census instead of asserting it, because a legacy piece set has
  no bone pieces by design.
- [x] **The AIR burst is still a fireball, measured.** `PLUME_KIND=air
  node scripts/sdf-plume-shape.mjs` reads fire 1.47 x 1.52 m (a ball) and smoke
  1.88 x 1.85 m, against the ground burst's 2.72 x 2.18 (a plume) and 3.75 x 3.10
  (a flattened cap) — i.e. the shape terms differentiate the reference's two
  sequences the way the reference art does. An in-hand detonation is an air
  burst, so this is the case a "make it a mushroom" change most easily breaks.
- [x] **"You can see it" is measured, not argued** — the bone census proves the
  pieces are FLAGGED as bone; `scripts/sdf-gib-look.mjs` now proves they reach
  the FRAME by hiding them and reading the RENDERER's march-target `frameHash`
  (it changes when they go, and a no-change control reads identical). Three
  attempts were needed and the two discarded ones are documented traps: a capture
  without a draw, and the explosion VFX ageing in the RENDER path so every draw
  differs (control 55k px). Reach for `frameHash` first.
- [x] **The tier ladder now guarantees a ribcage in a crowd.** Measured in the
  arena — the room the owner tests in — a point-blank bundle gibs FIVE bodies,
  and with a reserve floor of 6 slots every one of them got the shape whose bones
  are BURIED: `bonePieces 0`, i.e. no visible skeleton at all, which is the
  complaint reproduced by the allocation. Floor raised to 7 and a
  `clusters+cage` rung added (six limb chunks + the ribcage ALONE, the one bone
  group worth a slot when there is exactly one), so a body down to seven slots
  still shows a ribcage.
- [x] **The skeleton is in the pile AND DRAWING AS BONE — asserted from the page,
  which is the claim "you can see it" rather than "it was spawned".**
  `chunkCensus()` now reports, per live piece, what it was spawned AS
  (`bonePieces`, `boneRows` packed, `organPieces`) against what it will RENDER as
  (`bonesShadingAsMeat`, `organsShadingAsBone`, `buriedBonePieces`), and the
  dynamite gate asserts five things about it. Measured: a throw's gib reads
  `bonePieces 7, boneRows 35, bonesShadingAsMeat 0, buriedBonePieces 0`; a
  two-body blast into a 24-piece pool reads `bonePieces 3, buried 6`, and into a
  48-piece pool `bonePieces 22, buried 0`.
- [x] **The tier ladder put the skeleton back in the meat, so it was fixed.**
  The bone census caught it: a degraded blast spent the first body's allowance on
  a bone-FREE twelve-piece flesh set and the second's on six `clusters` chunks
  whose bones are packed INSIDE the meat — `bonePieces 0`, i.e. the owner's
  complaint reproduced by the fallback. The bone-free rung is gone (still
  reachable as `?gibbones=off`, which makes it the first tier) and a
  `clusters+core` rung (six limb chunks + skull/cage/pelvis as bone-only pieces)
  took its place, so every body down to six slots keeps a visible ribcage.
- [x] **THE BLAST TELEPORTED BODIES: the rig shove was handed a VELOCITY where it
  wants METRES.** Owner, playing: *"the shockwave or whatever causes a weird animation
  glitch for bodies not close to the explosion where they are like teleported outside the
  screen then animated backwards"* — and that is exactly what the code did.
  `impulseAt(bound, world, delta)` displaces the nearest rig point by `delta` **metres**;
  every other caller passes metres (`IMPULSE[type]` is 0.04-0.18, motion's `kick.delta`),
  and `blast()` passed `impulse.vel` — the resolver's concussion **velocity**, 2.0 m/s at
  the launch floor and **25.2 m/s point-blank**. So a body at the radius edge had one
  joint teleported ~11 m out of frame and the rest-pose pull then sprang the whole body
  back over the following frames. `RigImpulse`'s own doc already said so: *"a world point
  plus a concussion VELOCITY (m/s) — the wiring turns it into an impulseAt
  displacement"*. Fixed by `shoveFromVelocity` (one frame of travel, capped at 0.35 m —
  which lands a radius-edge body on the same 0.18 m a blast WOUND shoves by, so the two
  paths finally agree). Measured: the pose `blast()` writes now moves **0.18 m**, against
  **5.5 m** before (11 m for the joint itself). Four tests pin it and the falsification
  run fails at 5.5.
- [x] **The AOE is now focusable — `aoesize` and `edge fling` on the panel.** Same
  session, same report: *"it seems the effective radius of the explosion is quite large …
  the area of effect should be abit more focused"*. `ResolveExplosionOpts` gained
  `radiusScale` (multiplier on every distance-gated term at once: damage, wounds, launch,
  hand band, prune) and `launchFloor` (how much of the point-blank launch survives to the
  radius EDGE — the shipped 0.45 is NotBlood's "edge survivors fly comically", and it is
  the other half of why the blast feels big). Both default to the reference, so the
  shipped blast is unchanged until he moves a slider. **The fireball's size is
  deliberately NOT folded in** (`burst.heightM` still uses the REFERENCE radius): the look
  was tuned and judged on its own via `?fxsize`, and a gameplay slider that silently
  resized it would invalidate that pass. The gate asserts the slider reaches the
  RESOLVER (radiusM 4.6875 → 2.34375 at 0.5x).
- [x] **A SEAM THAT REPORTED A CONSTANT MADE THE NEW KNOB LOOK INERT.** The `detonate`
  seam returned `radiusM: explosionRadiusM()` — the reference CONSTANT, not `fx.radiusM` —
  so the first run of the new gate assertion read 4.6875 at BOTH slider positions and
  failed. Every rig in the repo reads that field, so any radius tuning would have looked
  like it did nothing. The seam (and `dynamite().lastBlastRadiusM`) now report what the
  blast actually resolved at. Same bug class as the `?maxchunks` half-wiring: **when a
  knob looks inert, suspect the instrument before the knob.**
- [x] **Does the blast light the room? YES, and it is measured — plus it is now a
  slider.** `node scripts/sdf-explosion-light-check.mjs` sweeps the arena's WHOLE-FRAME
  mean: at the shipped `fxlight=1` it goes **30.16 → 39.05 (+8.89, ~30% brighter)**, with
  0.5 and 2.0 reading +4.93 and +15.19, i.e. the light carries across the room and scales
  linearly. Both the real detonation and the capture seam ignite it. `?fxlight` was a URL
  knob only, so it is now `blast light` on the panel (0-4) — "is this enough room light"
  is his call, and a reload per attempt is not how to answer it.
- [x] **THE BLAST'S LIGHT DID NOT REACH — it was inverse-square by construction.**
  Owner: *"the explosion seems to have a rather small radius of light effect"*, and
  *"lighting the room will fix it"* for picking the gibs out of the dark. A packed probe
  light accumulates as `intensity / d²` (`probe-dynamic.ts` and its WGSL twin), so at 2 m
  a wall got 1/4 of the peak and at 8 m 1/64: a bright disc of floor at the crater and
  almost nothing across the room. `DynLightInput.fill` adds the SOFT component a real
  detonation has (the flash scattering in air, dust and smoke) at
  `intensity · fill / (1 + d²/LIGHT_FILL_REF_M²)` — REF 4 m, so the far field is
  **12.8x** the hard term's contribution at 8 m for the same peak. It rides in the packed
  light's `cosInner` slot, which a POINT light never reads (the cone branch is gated on
  `cosOuter > -1.5`), so no buffer layout changed. MEASURED in the arena: the probe
  gather's own radiance **1476.6 → 3056 (+107%)**, peak **3.9 → 10.4**, and the CPU twin
  agrees. `?fxspread` / panel `light reach` (default 1.2, 0 = the pure point light).
- [x] **...and the light DOES cross the room — measured in the frame, per tile.** The new
  `scripts/sdf-blast-light-reach.mjs` reports the presented frame as a 4x4 tile grid with
  an `fxlight=0` control at the same frame age, because a whole-frame mean cannot tell
  "the crater blew out" from "the room filled". Measured: the blast's own contribution is
  **min +3.1, median +5.6, max +18.6 across ALL SIXTEEN tiles** — it lifts the far corners,
  not just the crater. What it is NOT is large: the fill's OWN marginal effect on the frame
  is +1 to +1.5 in a handful of mid/far tiles, because the dynamic probe layer is applied
  at `probeDynGain 0.15` and the room's baseline lighting dominates it. **The strong lever
  the owner wants is therefore `blast light` (`?fxlight`), which scales the mesh pool and
  the gather together: measured +8.89 whole-frame mean at 1x and +15.19 at 2x.**
- [x] **A THROTTLED BACKGROUND TAB MADE THE LIGHT LOOK BROKEN.** The first version of the
  reach rig waited in wall-clock time between arms and measured a FROZEN page: the
  explosion light sat at `age 0` and never aged, the probe readback froze at whatever the
  last gather wrote, and every "frame" was the same stale presented image — so the fill
  measured as exactly zero effect twice. The rig now drives frames with `step()`, prints
  the light's age (a stalled page is visible in the output rather than inferred), boots ONE
  ARM PER BOOT (the readback stops updating after a few gathers in one boot: measured, arms
  4-6 all returned arm 3's value), and disables the module cache.
- [x] **DETACHED PIECES HAD NO WALL COLLISION AT ALL.** Owner: *"it seems the gibs dont
  bounce off the walls/have collission"* — correct, and the mechanism was that
  `stepChunk` knew about exactly one surface: a floor plane at `y < radius`. A piece
  thrown at a wall flew through it and out of the level. The stepper now takes the
  LEVEL'S OWN collider boxes (`levelColliders()` — the same walls the player and the
  wander clamp collide with, **split around every doorway and tunnel mouth**, so a gib
  sails out of an open door and bounces off the wall beside it) plus the page's existing
  per-enclosure `ceilingAt`, because the collider boxes stop at `WALL_H` and the ceiling
  is not one of them. Sphere-vs-AABB with the closest-point normal, restitution
  `wallRestitution 0.55` (mirroring the floor), and the tangential component damped by
  the floor's own 0.72 — a gib skids along a wall exactly like it skids along the floor.
  A piece whose CENTRE is inside a box (a fast one tunnelling a thin wall in a frame)
  is pushed out along its shallowest penetration axis.
  MEASURED, `scripts/sdf-gib-wall-bounce.mjs`: **771 piece-frames were in no enclosure
  at all (inside a wall or through one) without the colliders, and 0 with them** — and
  the highest piece centre fell from **4.87 m to 2.97 m**, i.e. pieces were also going
  out through the 3 m rooms' roofs. Six unit tests, including the doorway gap and a
  bit-identical check that a stepper given no geometry behaves exactly as before.
- [x] **THE BODY TEARING IN HALF AND RUBBER-BANDING BACK — the signal's direction was
  handed a VELOCITY.** Owner: *"its like a rubberbanding effect … the upper torso/arms/head
  fly off leaving just the legs and then they rubberband back to the body"*, on bodies that
  are NOT gibbed. `stagger.ts` builds the hit reaction by scaling the signal's `dir` by
  METRE amplitudes (`lurchAmp` 0.26, `flinchAmp` 0.085) into `rootOffset` plus
  `offsets.chest`/`offsets.neck`/shoulders — so `dir` must be a UNIT vector — and `blast()`
  was passing the resolver's concussion **velocity**: 0.26 × 25.2 × 1.3 (gain) = **8.5 m**
  of chest-and-neck offset. MEASURED intra-body chest-to-foot span after a point-blank
  blast: **0.667 → 8.23 m in five frames**, easing back to 0.67 m over the next half second.
  Fixed with `unitOrZero` at the signal boundary (the only violating caller — the pellet and
  slug paths pass `dirN` / a `/dl`-normalized vector), and the contract is now written into
  `stagger.ts`'s header and the `ShotSignal` type. Re-measured: **0.305 m**, which IS the
  designed lurch (0.26 m × gain), i.e. a body that leans into a hit instead of tearing.
  Three tests, including one that the same direction at a tenth the speed produces the same
  reaction.
- [x] **...AND THAT IS ALSO WHAT THE EARLIER "TELEPORT" REPORT WAS.** The `impulseAt`
  m/s-vs-metres bug (fixed in `1d843e16`, capping the joint shove at 0.35 m) was the SMALLER
  half: it produced a 0.35 m joint displacement with a hidden `delta/dt` = 21 m/s kick. The
  dominant term was this lurch scale, which the cap never touched — which is exactly why the
  same complaint came back from the other end. Two lessons: a cap on a displacement does not
  fix a wrong unit, and `pos += delta` without `prev` is a kick of `delta/dt` (a Verlet
  point's velocity IS `pos - prev`), so `impulseAt`'s "0.18 m" is really 10.8 m/s.
- [x] **GORE PARTS, FIRST SLICE — the shapes and a bench to judge them on.** Owner:
  *"i would prefer if like upon explosion the whole character became chunky meaty textured
  and blood stained mesh parts … it doesnt really have to resemble the SDF body part shapes
  at all … bones … classic bone silhouette shaft with knobby heads"*. Built:
  `src/lab/sdf-zombie/gore-parts.ts` (+11 tests) — five MEAT variants (ico shell + seeded fbm
  + QUANTIZATION onto a coarse grid, with a cut plane on the severed ones) and four BONES
  (capped tapered shaft with TWO LOBES PER END, so a head reads as a condyle, not a ball on a
  stick), painted through the game's own meat ramp (`bakeChunkAlbedo`) with the part's own
  procedural wound mask and depth fields as the blood decal. De-indexed before
  `computeVertexNormals`, so the normals are FACE normals: faceting is what separates "meaty
  chunk" from "tube", and it is the whole point. `?goreparts=1` lays a bench of 18 parts in
  front of the spawn through the REAL gib mesh path (shared `createBakedChunkMaterial`, same
  `bakeColor` attribute, same router registration); `__sdfGame.goreShowcase()` re-lays it and
  `.goreShowcaseVisible(on)` hides it. MEASURED drawn: presented-frame differential shown vs
  hidden **1.54% of pixels** against a **0.84%** no-change control, no page errors. Capture
  `/tmp/gore-parts/showcase.png`.
  **NOT wired into a blast yet, and the blood/normal detail is per-VERTEX, not per-pixel** —
  both deliberately second, so the shapes are judged first. The design note records that the
  mesh material is shared and single-purpose, so a procedural decal/normal layer is real work
  and belongs with the wiring.
- [x] **THE SPRITE BENCH — the reference game's approach, wired.** Owner: *"generate
  spritesheets based on the rendered SDF and then cut those up randomly and use them in the
  gibs … sure you trade 3d but its not important in this case"*, then *"placeholder atlas is
  fine to see how it feels then we can generate our own sheet"*. `?gibparts=sprite` lays
  **54 billboards** (every frame of the reference atlas at 0.34 m and 0.2 m) through
  `webgpu/gib-sprites.ts`: per-piece `PlaneGeometry` sized to the sprite's own aspect
  (a leg gib is a long rectangle, a head is square), `MeshBasicNodeMaterial` with
  `map`/`transparent`/`depthWrite:false`/`alphaTest`, billboarded CPU-side at spawn and per
  frame (`tick` early-returns under the render lock, so a capture would otherwise shoot the
  bench edge-on). MEASURED: 27 atlas frames load, 54 billboards, no page errors, drawn —
  shown-vs-hidden **13.23% of pixels** against the mesh bench's 1.5%. The atlas is the
  DEV-ONLY Blood extract (gitignored, never ship), so this path warns and degrades on a
  fresh clone; it exists to answer one question before any generation work: does a billboard
  read as gore in this room. **The reference sprites are 10x5 to 26x22 px** (Blood's native
  res), which is the argument for generating our own at our own resolution. Known limits
  recorded: sprites are UNLIT (no per-pixel room light — they read pasted-on in a dark room),
  alpha quads with `depthWrite:false` sort by draw order, and a billboard has no side
  silhouette.
- [ ] **OWNER ON THE BONES AND THE "OBLONG SAUSAGES".** He reported no bones again —
  "idk maybe its too dark in that room" — and that the chunks "still look rather like
  weird oblong sausages". The census says the skeleton IS in the pile and drawing as bone
  (22-30 bone pieces, 120-174 bone rows, `buriedBonePieces 0`, `bonesShadingAsMeat 0`),
  so the two live hypotheses are (a) it is genuinely too dark to pick pale bone out of
  gore — the new `blast light` slider tests that in ten seconds — and (b) a stale tab.
  The SAUSAGE read is a real aesthetic gap and is NOT yet addressed: the pieces are the
  body's own SDF prims, so they keep the body's material and read as clean flesh tubes.
  Candidates (not started, needs his steer): tint the pieces toward blood, add a grime/
  noise term to the chunk material, or carry the body's accumulated wounds onto the piece.
- [ ] **OWNER LOOK CALL on the release sequence.** `node
  scripts/sdf-gib-look.mjs 5391 9391 /tmp/gib-look` writes 10 frames (0 → 667 ms)
  and refuses to pass if two consecutive frames are identical. Whether the body
  reads as being torn apart is the owner's call; everything else about it is a
  measurement.
- [ ] Stage (c) (the ~0.1 s pre-tear bulge) needs the body to OUTLIVE the
  swap — a gibbing blast stamps no wounds and retires the actor in the same
  frame, so the rim-splay pump has nothing to swell yet.
- [x] **The pool is the gib's ceiling, and the shape now degrades before the
  count does**: `?maxchunks` caps a multi-body blast, and the greedy
  nearest-first allocation with a floor held back per remaining body hands out
  the richest rung that fits. Measured in the arena (a point-blank bundle gibs
  2 bodies there, 5 when the horde is packed): 7 pieces per body of
  `clusters+cage`, 23 of 24 views used, `bonePieces 4` with 79 packed bone rows.
  **The last clause of that measurement is now WITHDRAWN** — "a visible ribcage
  survives even in the cheapest rung" is true of the PILE and false of the BODY:
  those 4 bone pieces came from the FIRST body's `parts-core` rung plus the
  second's single cage, and the second body's own six chunks had their skeleton
  buried (`buriedBonePieces 6`). `sdf-pile-crowding.mjs` measures it per body now.
  The blast side is nearly free (`lastBlastMs` 17.6 / 18.4 / 17.9 ms at 24 / 48 / 64).
- [x] **What a piece costs — FINAL, on the frame cadence.** `node
  scripts/sdf-piece-cost.mjs 5391 9391 [qs]` alternates pieces shown/hidden in
  30-frame bursts on the LIVE loop and reports the real inter-frame delta:
  **16.70 ms in both arms, 22 of 22 pieces in frame, paired difference zero across
  eight bursts.** RE-RUN AT THE NEW DEFAULT (2026-09-11, `?maxchunks=64`, 61 pieces
  live of 64 with 4 in frame): **16.70 ms both arms again**, paired difference 0.00 ms
  across all eight bursts, `sdf:march` 12.82 shown vs 12.42 hidden. So the pieces do not move the frame rate
  — and the honest caveat is that a vsync-limited page hides any cost that fits
  the budget by construction: the same run cross-references `sdf:march` at 20.19
  shown vs 17.54 hidden, i.e. **~2.7 ms of a 16.7 ms budget**. That is the number
  the pre-bake had to beat; it does not beat it.
- [x] **What a piece costs, and why the MESH PRE-BAKE IS DECLINED.** `sdf:march`
  cannot compare two states (the SAME state read 2.6, 3.8 and 18.8 ms in one
  boot), so the earlier "5.1 → 6.7 at 24, 4.0 → 13.1 at 48" claim was inside the
  instrument's own spread and is WITHDRAWN. Measured PAIRED and interleaved
  instead: **~0.5 ms per frame per piece that is IN FRAME** — 24 pieces cost
  0.50 ms, 64 pieces (9 of them in frame) cost 4.82 ms — and hiding only the
  OFF-SCREEN pieces saves nothing (frustum culling measured −0.29 ms, so it is
  reverted, with the reason left at the mesh itself). The pre-bake's prize is
  therefore a few ms for the ~1 s a gib is airborne, against a pose seam at
  release, the pieces losing the body's accumulated wounds, and a boot-time bake
  pipeline. Seams: `__sdfGame.setChunksVisible(on)`,
  `chunkCensus().inFrustum`. [Measurement + decision](../../docs/dev-notes/2026-09-11-piece-cost-and-the-pre-bake-decision/README.md).
- [x] **§3(c) the pre-tear flesh distortion — BUILT.** The body is BENT by the
  shockwave for `?gibtear` seconds (default 0.1, 0 = the old instant swap) before
  it becomes pieces: `src/lab/sdf-zombie/gib-tear.ts` (+7 tests) displaces every
  posed prim outward from the blast, weighted `e^{-d/0.6}`, shuddering at 20 Hz,
  VIEW-ONLY (the actor's `posed()` stays clean, so the pieces are built from the
  undistorted pose and the hand-off is exact). It is a JS prim displacement, not
  a shader term — the design note's "a per-frame uniform plus a shader term" was
  wrong: no uniform displaces the marched field per prim, and adding one means
  threading `mapBody`'s 19-parameter signature, its 13 call sites and the
  chunk-view copy list, while the POSE path already re-packs every prim row and
  refits every cull bound each frame. Three bugs came out of the gate and the
  look rig: a `tearing()` predicate that never went false, a clock that lived in
  the (skippable) body step so `?frozen=1` left bodies bent for ever and never
  gibbed, and a piece counter that counted only the blast frame. MEASURED frames
  0-2 bending → frame 3 the hand-off to 24 pieces → waves at 4 and 6.
- [ ] **§3(d) the body-sized debris puff — DE-PRIORITISED, and the reason is
  the same measurement that declined the pre-bake.** The puff existed to cover
  the ONE frame where the representation changes (§4: an SDF body becoming a
  pre-baked MESH). With SDF pieces there is no representation change to cover:
  frame 0 IS the body's own silhouette, measured (24 held impulses, all pieces
  at their posed transform, union within the cluster seam). So a puff here would
  buy nothing but a layer between the player and the gore the owner is judging,
  after he already cut `?fxsmoke` to 0.38 for exactly that reason. Build it only
  if he asks for debris for its own sake — the mechanism is a smoke-only burst
  from `explosion-vfx.ts` at the body's centre, which needs a per-burst tuning
  override.
- [x] **The explosion: the size bug and the ball.** `?fxsize` was applied
  TWICE on the procedural path (2.38× smaller than the atlas it is judged
  against) and the stand-in had a third convention — one multiplier, three arms,
  now. The ball was four terms: one isotropic spread feeding x/z/y, `stretchY ≥
  1` in both envelopes, a centre-weighted spawn direction, and no fire role.
  All four are gone: separate horizontal/vertical terms, a `flatten`, a rim
  spawn, and half the fire now rides the CAP. The ring's reach and the sparks'
  speed are bounded to the plume. `?fxplume=0` is the round-ball A/B (four
  settings, not one). [Write-up](../../docs/dev-notes/2026-09-11-explosion-plume/README.md).
- [ ] **OWNER LOOK CALL on the plume.** `EXPLOSION_FX=atlas|procedural`,
  `FX_QS='&fxplume=0'` and `FX_TUNING='{"ringOpacity":0}'` on
  `node scripts/sdf-explosion-fx-shot.mjs` write the PNG pairs. CORRECTED
  2026-09-11: an earlier claim here said the reference's mass sits in the air and
  ours at the crater (centroid 332 vs 440). **That was the ground RING.** The
  ring is a large low-lying annulus that dominates the changed area, so a
  whole-burst centroid mostly measures the ring. With it dropped
  (`FX_TUNING` above) the same arm reads **centroid 362 against the atlas's 332**
  — 30 px of 600 at 3.4 m, i.e. the plume's vertical mass distribution is already
  where the reference's is, and there is NO measured case for raising it. The
  centroid repeats to under a pixel across boots; the CAP-STEM BAND metric that
  used to live beside it was removed (the same arm read 7.45 then 0.26 — its
  boundaries come from the bounding box, which one stray pixel re-cuts).
- [x] **The plume's shape, in metres, as its own rig** —
  `node scripts/sdf-plume-shape.mjs 5391 9391 [qs]` reads the module's own
  per-layer geometry (`explosionFx().layerExtents`: the box each layer DREW and
  the mean height of its bottom/top quartiles, in world units) instead of
  photographing it. Gated: the fire's mass RISES (0.77 → 1.92 m), the layer has
  spread, the smoke is a late bloomer, and the cap ends wider than tall
  (3.75 × 3.10 m against a 1.68 m reference quad). The control arm
  (`FX_QS='&fxplume=0'`) reports fire 1.21 × 2.71 m and a cap 2.72 × 3.75 m —
  taller than wide, no flatten — so the switch is real in geometry. CAVEAT, and
  it is why sizing is still the owner's call: these are BILLBOARD extents and
  the fire's round falloff means the visible fire is well inside them.
