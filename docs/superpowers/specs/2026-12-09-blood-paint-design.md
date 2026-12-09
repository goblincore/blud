# Blood paint: baked spatter on floors and walls: design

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
- **Which surface kind.** From the hit normal: `|n.y| > 0.7` and `n.y > 0` is a **floor**; `|n.x|` or `|n.z|`
  > 0.7 is a **wall** (x-facing or z-facing); anything else (ramps, props, ceilings, curved meshes) is **other**.
  Ceilings (`n.y < -0.7`) are dropped in this spec.

### 2. Paint tiles (pure, tested): `blood-paint.ts`

- **Tile keys.** The level is cut into 1 m squares on the plane the surface lies in:
  - floor: `(floor(x), floor(z))` plus the plane height bucketed to 5 cm, so sector floors at different heights
    get different tiles;
  - x-facing wall: `(floor(z), floor(y))` plus `x` bucketed to 5 cm and the facing sign; z-facing likewise.
- **Tile texels.** 256 × 256 per tile (~3.9 mm per texel). Two channels, half float: **R thickness** (added by
  stamps, saturating at 1), **G wet time**: when blood last landed on that texel, in seconds relative to the
  tile's own time base (`base[layer]`, a per-layer uniform). Half floats are only precise near zero (0.125 s
  steps past 256 s), so when a tile is painted more than 64 s after its base, the base moves up and the tile's G
  values are shifted down by the same amount on the CPU (one 256 KB upload, at most once a minute per tile being
  painted). The shader reads `clock - (base + G)`. Old texels go negative and coarse, which drying does not mind.
- **Stamping.** A stamp paints into every tile it overlaps (up to four). The splat mask is the brush: a dark
  thick core falling to a thin rim, a ragged edge from seeded noise, and two to five seeded satellites; a streak
  is the same brush stretched along `slide` with thickness tapering head to tail. Painting writes thickness with
  `max(old, new) + 0.25 × min(old, new)` (overlaps read thicker, never a flat block) and sets wet time where the
  new thickness is above a small threshold.
- **Budget.** At most `maxTiles` (256 to start: 64 MB at RG16F) live tiles. When a new tile is needed and the
  budget is full, the tile painted least recently starts a 10 s fade-out, and its layer is reused when the fade
  ends. In practice a level's fights touch far fewer tiles than this.
- **Output to the view.** The set of tiles changed since the last frame (dirty layers), the layer table
  (key → layer), and each layer's fade state. Pure data; no Three.

### 3. Drawing: `webgpu/blood-paint-view.ts` and `webgpu/blood-paint.wgsl.ts`

- **Texture.** One `DataArrayTexture` (RG, `HalfFloatType`, linear filtering, no mips), `maxTiles` layers. Each
  frame the dirty layers are marked with `addLayerUpdate` (Three r187's WebGPU backend uploads only those
  layers; 256 KB each). Stamping is batched per frame.
- **Overlay meshes, not the level's materials.** The level has several material kinds (room levels, sector
  meshes with node graphs, panels, the deferred path); none of them is touched. For each receiver with paint,
  an overlay mesh holds that receiver's triangles **clipped to each painted tile** (the clipper of
  `projectStain`, reused), each vertex carrying its tile UV and layer. Rebuilt only when a tile is created or
  freed on that receiver. Drawn after the level with the receiver's room lights, `depthWrite: false`, polygon
  offset, `forward` on the deferred path, as the current decals are.
- **Shading.** Thickness → coverage (thin edges partly transparent, so the floor shows through) and colour (thin:
  dark brown-red; thick: deeper saturated red). Wetness from `clock - G`: glossy and bright for the first
  seconds, darker and matte after `drySeconds` (60 to start), never fully gone. New paint fades in over 0.15 s
  (also from G). A fading tile multiplies its coverage by its fade. Normal: a slight bump from the thickness
  gradient so wet blood catches the light at its rim. The highlight shoulder of `sbFinish` is kept.
- **Seams.** `__sdfGame.bloodPaint()` reports tiles live / fading / budget, stamps this level, dirty layers last
  frame, texture memory. `?bloodpaint=0` keeps today's geometry stains for all surfaces (A/B).

### 4. Geometry stains for "other" surfaces

Stamps on ramps, props and anything not floor or wall go through the existing `depositStain` /
`projectStain` path, with the new rules: size from the stamp (no 0.075 m floor), the stamp's splat/streak shape
in the mask, a budget of 64, and the oldest fading out over 5 s instead of vanishing. Merging is removed.

### 5. Burst landings

The blood mix's landings already carry a flight (`drop.flight.from/to`) and a velocity. They become streak
stamps along the flight, so the baked burst's direction reads on the floor. The thinning to 3 / 8 / 16 per hit
stays.

## Phases

- **A. Look check: arena floor only.** Parts 1 and 2 for floors, part 3, the burst landings (part 5). Stamps on
  walls and "other" keep going to today's geometry stains so nothing regresses. Headless captures of the arena
  after a slug, a shotgun volley, a gib and a minute of drying; then the owner plays it. **Stop here for the
  owner's verdict on the look**; tuning the brush, colour and drying happens in this phase.
- **B. Walls and the budget.** Wall tiles, tile fade-out and reuse, a long-fight test that fills the budget.
- **C. Other surfaces and sector levels.** Part 4; E1M1 checked on floors at several heights, walls and props;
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
- **Half-float wet time** is the reason for the per-tile time base (part 2). Without it the 0.15 s fade-in
  would break after about four minutes of play. A test pins the rebase: same shaded wetness before and after.
- **CPU stamping cost.** A 6 cm splat is ~30 × 30 texels; a slug's 25 stamps are a few tens of thousands of
  texel writes. Measured in phase A; if it shows, stamps move to a GPU pass with the same brush.
- **Look.** The whole point of phase A. If the baked spatter does not read well, the brush and shading change
  before any more is built.

## How it is checked

- Unit tests: who stamps (share, sizes, burst pieces always), streak vs splat and streak length against speed,
  surface kind from normals, tile keys (floor heights, wall facing, negative coordinates), a stamp across a
  tile corner painting four tiles, the thickness blend, wet time and its rebase, budget fade and reuse, dirty-layer reporting.
- Headless captures (`scripts/lib/sdf-closeup-stage.mjs`, `__sdfGame.step(1, 0)` for frozen frames) of the
  arena floor after each hit kind and after 60 s of drying; `bloodPaint()` read back for counts and memory.
- Phase C: GPU pass time from the frame timings, stamping time per hit, upload bytes per frame.
- `npm run typecheck`, `npm run test:changed`; CI for the rest.
