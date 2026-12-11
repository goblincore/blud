# Blood paint: baked spatter on floors and walls: design

> **Status (2026-12-11): phase A done, look accepted.** The design below is the original of 2026-12-09. Where it
> differs from what was built, the [revision of 2026-12-10](#revision-2026-12-10-bake-the-old-look) and the
> [final state](#final-state-2026-12-11-after-the-revision-review) at the end win. Superseded passages are marked
> *(superseded)* in place. In short: the old stain look is baked (no rosette brush, no thinning), **nothing dries**,
> walls and props keep the old geometry stains, ceilings are dropped. Next is phase B.

2026-12-09. Owner's direction: hits leave **spatter**, not pools; blood **stays for the whole level and dries**;
ideally nothing ever disappears. Approach chosen by the owner: bake the blood into a texture on floors and walls
(approach 1 of three), and keep geometry stains only where a projection cannot work. Pools under dead bodies are
the next pass, built on this one. The owner's caveat: it depends on how the baked stains look, so the first slice
is a look check on the arena floor before anything else is built.

## What is wrong now

The current decals (`blood-surface.ts`, `webgpu/surface-blood-view.ts`, `webgpu/surface-blood.wgsl.ts`) were seen
in game on 2026-12-07 ([notes](../../dev-notes/2026-12-07-blood-sheets/NOTES.md), "in the game, behind a switch"):

- **Every droplet that lands is a stain, and no stain is smaller than ~15 cm** (radius floor 0.075 m). One slug
  lands ~53 droplets; they merge into one flat pool ~1.5 m by 0.8 m. A shotgun volley leaves ~100.
- **One shape for everything**: an even, saturated red disc with satellites. No thick/thin, no streaks (the smear
  rule never fired on a floor), the floor's relief hidden.
- **Pops in at full strength; 192 stains FIFO**: the cap fills after about three hits and an explosion, and the
  oldest vanish at full strength.
- Walls, props and sector levels never looked at.

The cost model is the root of the disappearing: each stain is geometry drawn every frame, so the count must be
capped. Baking removes the cap: a stain is painted once into a texture and forgotten.

## What stays

The triangle sweep (`sweepTriangles`, the receiver list built from the level group, the transforms), the room
light lists (`lightsFor`), the `forward` routing on the deferred path, `?surfaceblood=0` / `setSurfaceBlood`, and
both callers: the blood sim's `surfaces` hook (`blood-sim.ts`, droplets) and the blood mix's landings
(`game-blood-mix.ts`, baked burst pieces). Both keep calling `sweep` then `deposit`; what `deposit` does changes.

## Parts

### 1. Spatter rules (pure, tested): `blood-spatter.ts`

*(Superseded by the revision: every drop and burst piece stamps, with the old stain's sizes and smear rule. The
`bigDrop` / `smallShare` thinning, the 1 to 6 cm sizes and the splat/streak shapes below were built in phase A, then
retired. Surface kind from the normal still holds.)*

Turns one landing into zero or one **stamp**: `{ pos, normal, slide: Vec3 (tangential velocity), size, shape:
'splat' | 'streak', length, seed }`.

- **Who stamps.** Burst pieces (blood mix landings) always stamp. Sim droplets stamp by a seeded share that grows
  with size: every droplet at or above `bigDrop` (0.045 m to start), and `smallShare` (1 in 3 to start) of the
  rest. Mist never stamps (as now). Target: a slug leaves 12 to 25 stamps, a pellet volley 20 to 40.
- **Size.** Stamp radius = droplet size × `sizeMul`, clamped to [0.01, 0.06] m; burst pieces use the piece
  radius already carried by the landing, clamped to [0.02, 0.10] m. No 15 cm floor.
- **Shape.** Tangential speed over normal speed decides it. A drop sliding faster than `streakSpeed` (1.5 m/s)
  and at a glancing angle (tangential > 1.2 × normal) is a **streak**: length = radius × (1 + speed ×
  `streakPerSpeed`), at most 8 × radius, along `slide`, fat head (impact point) and thin tail. Otherwise a
  **splat**. Burst pieces are always streaks along their flight.
- **Which surface kind.** From the hit normal: `n.y > 0.8` (`FLOOR_MIN_NY`, shared with the overlay's face
  filter) is a **floor**; `|n.x|` or `|n.z|` > 0.7 is a **wall** (x-facing or z-facing); anything else (ramps
  steeper than ~37°, props, curved meshes) is **other**.
  Ceilings (`n.y < -0.7`) are dropped in this spec.

### 2. Paint tiles (pure, tested): `blood-paint.ts`

- **Tile keys.** The level is cut into 0.5 m squares on the plane the surface lies in (`T = 0.5`):
  - floor: `(floor(x/T), floor(z/T))` plus the plane height bucketed to 5 cm, so sector floors at different
    heights get different tiles;
  - x-facing wall: `(floor(z/T), floor(y/T))` plus `x` bucketed to 5 cm and the facing sign; z-facing likewise.
  Half-metre tiles follow the clusters spatter lands in more tightly than 1 m ones, so less of each tile is
  empty.
- **Tile texels.** 128 × 128 per tile (~3.9 mm per texel, so a 1 cm drop is still ~2.5 texels across). Two
  8-bit channels, 32 KB per tile: **R thickness** (added by stamps, saturating at 255), **G wet time** *(nothing dries since the revision: G is only
  the fade-in clock; the dry value and rebase below remain in the store)*: when blood last landed on that texel, in 0.25 s steps after the tile's own time base (`base[layer]`, a per-layer
  value in a storage buffer). `G = 0` is reserved for **dry** (older than `drySeconds`); `1..255` covers
  0.25 to 63.75 s after the base. When a tile is painted more than 63 s after its base, the base moves to
  `t - 62 s` and the tile's G values are shifted down on the CPU; any that reach 0 or below become 0, which is
  right, since they are then more than 62 s old and already dry (one 32 KB upload, at most about once a minute
  per tile being painted). The shader reads age as `clock - (base + G × 0.25)`, or "dry" for `G = 0`. Painting
  rounds G up, so a fresh texel's age starts at or just below zero.
- **Stamping.** *(The rosette brush and streak taper here are superseded: the brush is the old stain mask from a
  sprite bank, see the revision. The thickness blend and painting into every overlapped tile still hold.)* A stamp
  paints into every tile it overlaps (one to four for a drop; a long burst streak, up
  to 0.8 m, a few more). The splat mask is the brush: a dark
  thick core falling to a thin rim, a ragged edge from seeded noise, and two to five seeded satellites; a streak
  is the same brush stretched along `slide` with thickness tapering head to tail. Painting writes thickness with
  `max(old, new) + 0.25 × min(old, new)` (overlaps read thicker, never a flat block) and sets wet time where the
  new thickness is above a small threshold.
- **Budget.** At most `maxTiles` (1,024 to start: 32 MB, the same 256 m² of painted surface the 1 m plan had)
  live tiles. Nothing is reserved up front: the store starts at 64 layers (2 MB) and doubles when full (see the
  texture below), so a typical fight's 40 to 120 half-metre tiles cost 1.3 to 4 MB. When a new tile is needed and
  the budget is full, the tile painted least recently starts a 10 s fade-out, and its layer is reused when the
  fade ends. The CPU keeps a copy of every tile (stamping and rebasing work on it), so its memory matches the
  texture's.
- **Output to the view.** The set of tiles changed since the last frame (dirty layers), the layer table
  (key → layer), and each layer's fade state. Pure data; no Three.

### 3. Drawing: `webgpu/blood-paint-view.ts` and `webgpu/blood-paint.wgsl.ts`

- **Texture.** One `DataArrayTexture` (`RGFormat`, `UnsignedByteType`, linear filtering, no mips), starting at
  64 layers. Each frame the dirty layers are marked with `addLayerUpdate` (Three r187's WebGPU backend uploads
  only those layers; 32 KB each). Stamping is batched per frame. **Growing:** an array texture's depth is fixed,
  so when the pure store asks for more layers (64 → 128 → … → 1,024) the view builds a new texture from the CPU
  copy, swaps it into the overlay material's texture node and disposes the old one. That is one full upload
  (at most 32 MB, a few ms) and happens at most four times a level. Linear filtering of the G channel blends
  wet times between texels; at 0.25 s steps that only softens the wet edge, which is wanted. The one exception
  is `G = 0` next to a wet texel: the shader treats a filtered G below 1 as "drying", fading to dry, not as a
  0 s age.
- **Overlay meshes, not the level's materials.** The level has several material kinds (room levels, sector
  meshes with node graphs, panels, the deferred path); none of them is touched. For each receiver with paint,
  an overlay mesh holds that receiver's triangles **clipped to each painted tile** (the clipper of
  `projectStain`, reused), each vertex carrying its tile UV and layer. Rebuilt only when a tile is created or
  freed on that receiver. Drawn after the level with the receiver's room lights, `depthWrite: false`, polygon
  offset, `forward` on the deferred path, as the current decals are.
- **Shading.** *(Superseded by the revision and the final state: old wet stain colour and finish, coverage
  `R / 0.55`, no drying, no waves.)* Thickness → coverage (thin edges partly transparent, so the floor shows through) and colour (thin:
  dark brown-red; thick: deeper saturated red). Wetness from `clock - G`: glossy and bright for the first
  seconds, darker and matte after `drySeconds` (60 to start), never fully gone. New paint fades in over 0.25 s
  (also from G). A fading tile multiplies its coverage by its fade. Normal: a slight bump from the thickness
  gradient so wet blood catches the light at its rim. The highlight shoulder of `sbFinish` is kept.
- **Seams.** `__sdfGame.bloodPaint()` reports tiles live / fading / budget, stamps this level, dirty layers last
  frame, texture memory. `?bloodpaint=0` keeps today's geometry stains for all surfaces (A/B).

### 4. Geometry stains for "other" surfaces

Stamps on ramps, props and anything not floor or wall go through the existing `depositStain` /
`projectStain` path, with the new rules: size from the stamp (no 0.075 m floor), the stamp's splat/streak shape
in the mask, a budget of 64, and the oldest fading out over 5 s instead of vanishing. Merging is removed.

### 5. Burst landings

*(Superseded in part: burst pieces stamp like drops, with the old smear rule, not as streaks along their flight.
The blood mix's 3 / 8 / 16 landings per hit are unchanged.)*

The blood mix's landings already carry a flight (`drop.flight.from/to`) and a velocity. They become streak
stamps along the flight, so the baked burst's direction reads on the floor. The thinning to 3 / 8 / 16 per hit
stays.

## Phases

- **A. Look check: arena floor only.** Parts 1 and 2 for floors, part 3, the burst landings (part 5). Stamps on
  walls and "other" keep going to today's geometry stains so nothing regresses. Headless captures of the arena
  after a slug, a shotgun volley, a gib and a minute of drying (a minute later, since the revision: nothing dries); then the owner plays it. **Stop here for the
  owner's verdict on the look**; tuning the brush, colour and drying happens in this phase. **Done 2026-12-11** (revision 1 and the
  fixes after it; the owner accepted the look).
- **B. Walls and the budget.** *(Next. As now scoped: tile fade-out, layer reuse and the budget across a level;
  walls keep the old geometry stains unless they stop being good enough.)* Wall tiles, tile fade-out and reuse, a long-fight test that fills the budget.
- **C. Other surfaces and sector levels.** *(Also GPU compute stamping, if CPU stamping shows in a real level.)* Part 4; E1M1 checked on floors at several heights, walls and props;
  cost measured.
- **Next spec: pools under bodies.** A pool that spreads from a corpse over several seconds, painted into the
  same tiles.

## Not in this spec

Ceilings; blood on dynamic objects (doors, barrels, gibs); washing or cleaning blood; footprints; blood that
runs down walls (a possible later addition to wall tiles); saving paint across levels.

## Risks

- **Overlay geometry on big floors.** A floor that is one huge quad is clipped per tile, so the overlay has a
  few triangles per painted tile: fine. A finely tessellated floor gives more; bounded by the painted area.
- **Texture filtering across tile edges.** Each layer is sampled with clamp-to-edge; a stamp that straddles a
  tile boundary is painted into both tiles, so the seam has paint on both sides. A one-texel seam may still show
  at grazing angles; a one-texel border per tile is the fallback.
- **8-bit wet time** is the reason for the per-tile time base and the reserved dry value (part 2): 255 steps
  of 0.25 s only reach 63.75 s. A test pins the rebase: same shaded wetness before and after, and texels shifted
  below the base read as dry. If 0.25 s steps make the fade-in or the gloss fall-off visibly stepped, the
  fallback is RG16 (64 KB per tile, budget 512).
- **CPU stamping cost.** A 6 cm splat is ~30 × 30 texels; a slug's 25 stamps are a few tens of thousands of
  texel writes. Measured in phase A; if it shows, stamps move to a GPU pass with the same brush.
- **Look.** The whole point of phase A. If the baked spatter does not read well, the brush and shading change
  before any more is built.

## How it is checked

- Unit tests: who stamps (share, sizes, burst pieces always), streak vs splat and streak length against speed,
  surface kind from normals, tile keys (floor heights, wall facing, negative coordinates), a stamp across a
  tile corner painting four tiles, the thickness blend, wet time and its rebase (dry texels
  stay dry), the store growing 64 → 128 layers with tiles intact, budget fade and reuse, dirty-layer reporting.
- Headless captures (`scripts/lib/sdf-closeup-stage.mjs`, `__sdfGame.step(1, 0)` for frozen frames) of the
  arena floor after each hit kind and after 60 s of drying; `bloodPaint()` read back for counts and memory.
- Phase C: GPU pass time from the frame timings, stamping time per hit, upload bytes per frame.
- `npm run typecheck`, `npm run test:changed`; CI for the rest.

## Revision 2026-12-10: bake the old look

The owner played phase A (captures in [the notes](../../dev-notes/2026-12-09-blood-paint/NOTES.md)) and judged
the old geometry stains better looking: bigger splats (15 to 35 cm), one per drop, with fingers, tendrils and
satellites, where the paint gave 2 to 12 cm look-alike rosettes for one drop in five. The dried look of both reads
badly (the old stains' sine "crack" striation; the paint's flat pink). Decision: **keep the baking, bake the old
look, and never dry.**

- **Shape.** The brush is the old stain mask (`sbMask` in `webgpu/surface-blood.wgsl.ts`: ragged rim at 0.47 of
  the half-size, twelve seeded satellites and fingers out to 0.85, and the smear body), evaluated in the stamp's
  own frame exactly as the old decal's uv was: x along the slide over `width`, y across over `height`. Thickness
  for colour is the old `1 - |p| * 1.7` profile. Parts 1 and 2's rosette brush and streak taper are retired.
- **Sizes and who stamps.** Every drop and burst piece stamps (no thinning); radius as the old stains:
  `clamp(size * 2.8 + |v| * 0.009, 0.075, 0.34)`, width `radius * 1.15` (wet) or `radius * 2.4` (smear), height
  `radius`. Smear when tangential speed > 2.5 m/s and > 1.3 × normal speed (the old rule). Old stains merged
  nearby marks into growing pools; baked overlaps already thicken, so there is no merge.
- **Colour and finish.** The old stain's wet colour and roughness (`sbSurface` / `sbRoughness` at wet = 1),
  `sbNormal`'s relief from the mask gradient plus its gentle waves, and `sbFinish`. Coverage is the mask (the old
  stains are opaque inside the rim). Fresh paint still fades in over 0.25 s.
- **No drying, anywhere.** Paint stays wet-glossy for the level. The old stains (walls and other surfaces in this
  phase) also stay wet: their clock-driven drying and the dry "break" striation are switched off; the explicit
  `'dry'` look stays as a dev option only.
- **Cost.** A 34 cm smear covers ~170 × 90 texels; one slug's ~50 drops are up to ~0.5 M texel writes. The mask is
  rasterised once per seed bucket into a small sprite bank (pure, at first use), and stamping samples the bank
  (rotate, scale, bilinear) instead of evaluating twelve satellites per texel. Stamping is capped per frame
  (`stampBudgetMs`, 1 ms to start); landings beyond it wait in a queue for the next frame.
- **Budget.** Bigger marks touch more tiles: a slug ~20 to 40 tiles. `maxTiles` stays 1,024 (clamped to the
  device); fade and reuse is still phase B.

## Final state (2026-12-11, after the revision review)

What changed after the revision was built and reviewed (details and numbers in
[the notes](../../dev-notes/2026-12-09-blood-paint/NOTES.md), "Fixes after the revision 1 review and capture" and
"Captures after the fixes"):

- **Coverage is `clamp(R / 0.55)`**, the mask recovered from R, not `smoothstep(0.03, 0.12, R)`: the smear's halo
  and the finger tips stay translucent as in the old stains.
- **No waves.** `sbNormal`'s waves are removed from the paint: keyed on world x, z they lined up across every splat
  and pool and read as a tiled ripple. The R-gradient relief is a little stronger (0.35) in their place.
- **`warmPaint()` runs at precompile**: all 32 sprites and 48 scratch stamps (~100 to 150 ms, off the cold
  `drawOnce` path). The first stamp's 5 to 19 ms hitch is gone; the worst stamp frame is now 0.4 to 1.0 ms.
- **The stamp queue catches up.** Stamping keeps to `stampBudgetMs` (1 ms) a frame, but with more than 48 landings
  queued it drains on, all of it if it can, up to a 4 ms cap. Turning paint off mid-queue sends the queue to stains.
- **Accepted as is (owner, 2026-12-11):** merged pools are flat, one even sheet where the old stains layered with
  their own edges, highlights and translucent gaps. No per-stamp relief or layering is planned.
- Unchanged from the revision: the old mask and sizes, every drop stamps, nothing dries (floors or walls), walls and
  props on the old geometry stains, ceilings dropped. Switches: `?bloodpaint=0`, `?bloodpaintlayers=N`,
  `__sdfGame.setBloodPaint(bool)`, `__sdfGame.bloodPaint()`.
