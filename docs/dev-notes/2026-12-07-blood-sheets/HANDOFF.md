# Blood mix: handoff (2026-12-08)

For whoever picks this up next. The full record, with numbers, is [NOTES.md](NOTES.md); this page is where things
stand and what to do next.

## Where it stands

- Pull request [goblincore/blud#150](https://github.com/goblincore/blud/pull/150), branch
  `claude/blood-effects-visual-refinement-8f0f6a`, open against `main`. Check its CI before anything else: the
  full suite had never run on this branch when the PR was opened (only `test:changed` and typecheck locally).
- Everything is OFF by default. `npm run dev:blood` opens the arena with the blood mix (`?bloodmix=1`) and the
  blood decals (`?surfaceblood=1`) both on.
- The owner played it and said: the general feeling is good and an improvement; details can be tweaked; the
  one they named is parts of the burst going BEHIND the body when they should be in front.

## What was built

1. **Baked burst** (`scripts/blood-sheet-bake.py`, `public/assets/lab/blood-sheets/`): an authored Blender
   flipbook (ropes, rimmed webbing, droplets, torn scraps), 32 frames, side and front views, plus
   `impact-shed.json` (3D paths of 54 pieces). Played on one or two cards per hit by the impact splash layer's
   `sheets` sprite mode (`blood-sheet-cards.ts`, `webgpu/blood-sheet-view.ts`, `webgpu/blood-sheet.wgsl.ts`).
   The card free-falls (gravity 5.0 after 0.06 s), holds its last frame, fades at the floor, and its pieces leave
   marks where they land.
2. **Impact mist** (`impact-mist.ts`, `webgpu/impact-mist-view.ts`, `webgpu/impact-mist.wgsl.ts`): eight soft lit
   puffs, closed-form in event time.
3. **Recipes** (`blood-mix.ts`): `pellet`, `slug`, `stump`, `sheets-only`; which layers play and how strong.
4. **Lab** (`/sdf-blood-compare.html`): `sprites` and `mix` rows; `benchSplash` with GPU pass time.
5. **Game** (`blood-mix-hit.ts`, `webgpu/game-blood-mix.ts`): hit kind picks the recipe; the recipe's spray
   replaces that hit's impact gout; landings become surface stains (decals on) or floor splats (decals off),
   thinned to 8 per slug and 16 per stump.

## What the owner decided along the way

- A neural pass was dropped: Stable Diffusion gave a glossy surface but never the shape.
- The Mantaflow fluid sheet read as red cloth. Ropes with webbing replaced it (kept as recipe `impact-fluid`).
- "Good in motion"; asked for more droplets and scraps (added); "the biggest issue is not falling/landing"
  (added).
- The look mismatch between the blocky half-res particle spray and the smooth burst does NOT bother them: the
  game's shutter blur and VHS degrade unify it. Judge combinations in game, not in the clean lab view.
- Decals: they want to see them in game, then either fix them or do a fresh spike. Not decided yet.

## Next, in the order I would do it

1. **Burst behind the body.** The card stands at the wound and is depth-tested against the body. Cheapest fix:
   bias each pixel toward the camera for the depth test only, shrinking as the burst leaves the wound. Better:
   bake a depth channel so each pixel knows how far in front of the card it is (the atlas has no spare channel:
   R,G normal, B thickness, A coverage; it would need a third texture or a repack).
2. **Decals decision** (owner's call). First look in game: every landed droplet becomes a stain at least ~17 cm
   across; one slug gives 53 stains merged into a flat red pool ~1.5 m by 0.8 m; pops in at full strength; the
   192 cap fills after about three hits and an explosion. The list of fixes is in NOTES.md ("in the game, behind
   a switch"). My read: rework, not tune; the per-droplet staining and the minimum size cause the paint pool.
3. **Rigid fall.** The burst drops as one picture, and the baked sag points along the spray axis (sideways for a
   horizontal hit). The explosion's burst stays where the torso was while the pieces fly off.
4. **Front and three-quarter views.** Side and front cards both show mid hand-over; from the front the marks land
   in front of the falling picture.
5. **Cost.** Only the fluid-era sheets were measured (1.39 ms GPU against 0.96 ms for procedural sprites, eight
   hits). Not measured: the rope burst, the mist, the mix. Each pixel samples both atlases where one would do.
6. **Bake polish.** First two frames are a knobbly cluster; crowded films at the root late on; no clear tail;
   the big scrap has a heart-like outline. More bursts (`fountain`, `fling`) for variety.

## Things that will bite you

- **Bakes.** `particle_number` 3 is what kills the chain-link net in the Mantaflow recipe; surface tension,
  mesh smoothing and `velocity_random` do nothing. The authored `impact` burst takes ~3 minutes unloaded (up to
  13 when the machine is busy). New random draws go on their own streams (`seed+2`, `seed+3`) or the whole
  composition reshuffles. `--shed-only` rewrites `impact-shed.json` in a second without rendering.
- **Do not edit the bake script after the final bake** of a commit; the committed atlases should come from the
  committed script. This was NOT re-verified end to end.
- **`scripts/blood-sheet-capture.mjs` with default output rewrites the tracked `captures.json`** in this folder,
  and its numbers and gates are from the FLUID sheet. Three of nine gates failed then (size at two cameras,
  cost). Re-run it deliberately or point its output elsewhere.
- **Images and video here are gitignored on purpose** (`docs/dev-notes/**/*.png`); evidence goes on the PR. The
  owner's Gears of War reference screenshots must never be added to the repo.
- **WebGPU allows eight vertex buffers**; the sheet view is at the limit (floor height rides in `sheetRight.w`).
- **Headless Chrome only** for captures; the in-app browser loses the WebGPU device. Headless is vsync-bound, so
  frame time cannot resolve sub-millisecond costs; use `benchSplash`'s GPU pass time.
- **Turning the mix off after it was on** leaves the hidden splash layer stepping until reload. Blood behaviour
  itself is back to shipped.
- **Known small gaps in the game wiring:** the burst seed depends on the session's hit count (same shot after a
  respawn gives a different burst); a burst evicted from the layer's eight-event queue stops drawing but its
  marks still land; sector levels and walls were never played, only unit-tested.

## Update 2026-12-08

- **Behind the body: fixed.** The cause was draw order, not depth: the bodies are composited over the polygonal
  scene and the splash writes no depth, so the body painted over every splash pixel it covered. The splash layer
  now lives in the SDF layer's `lateScene` (game-wound-vfx.ts). A 0.25 m camera slide sits on top (each card drawn
  nearer and shrunk, same pixels; `?sheetslide=<m>`, `__sdfGame.setSheetSlide`); its effect is small.
- **Repetition.** With the whole burst now visible, one bake on every hit read as "the same card". Two answers:
  - Per-hit variation from the seed (`variationOf`, BLOOD_SHEET_TUNING rate / startOffset / stretch / tilt):
    playback rate, start offset, stretch along the spray, axis tilt. The landings use the same numbers.
  - Three more bursts, `impact-b/c/d` (`rope_variant` in the bake: the authored fan turned and jittered per seed).
    The game loads `BLOOD_SHEET_BURSTS` and plays one per hit by seed (`sheetBurstIndex`); the lab and tests keep
    the single `impact`.
- **128 px set.** `public/assets/lab/blood-sheets/128/` from `scripts/blood-sheet-downscale.py` (coverage-weighted
  2x2), a quarter of the texture memory (2 MB per atlas instead of 8). `?sheetres=128`. Rerun the script after any
  rebake. If it holds up, it makes multi-angle side views (4 azimuths per burst, picked by camera azimuth like a
  rotation sprite) affordable: the next idea the owner raised.
- **Multi-angle, and the defaults (later 2026-12-08).** The owner judged 128 px fine, so it is the DEFAULT set
  (`?sheetres=256` for the full one), and the blood mix and the decals are ON by default on this branch
  (`?bloodmix=0`, `?surfaceblood=0` to turn them off). `impact` and `impact-b` now carry four side views each (the
  bake's `--angles 4 --angles-only`: the side camera turned 90/180/270 degrees about the spray axis), packed into one
  128 px atlas per burst (`blood-sheet-downscale.py --pack-angles 4 --angles-src <dir>`; sidecar `angles: 4`). The
  card picks the angle from where the camera stands around the burst's seeded frame (`burstFrame`, the same one the
  landings use, so marks match the picture) and cross-fades neighbours near the half-way point (`angleBlend`).
  All four bursts carry the four angles. The front card also turns with `burstFrame` now (its right is the
  burst's lat flattened onto the view plane; mirrored when seen from behind the wound), so marks match the picture
  from every direction.
