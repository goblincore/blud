# Blood sheet flipbooks: design

2026-12-07. Owner's direction: blood should form viscous, ragged sheets thrown into the air, as in the
Gears of War series (owner's screenshots, not kept in the repo). Sheets first; the arcing ropes are a later spec.

## What the reference is

A small number of large, opaque shapes. Each is one connected, torn mass with fingers, holes and a tail. The
colour is a saturated red with a lighter red on raised parts and small highlights; there is almost no
transparency. Fine mist, flecks and floor stains sit round the big shapes.

## Why the current blood cannot do it

- The goo layer fuses many small particles on screen. Fused particles make rounded blobs, never a torn sheet.
- The impact splash sprites (`impact-splash-sprites.ts`) are the right kind of thing, but each card is a still
  procedural mask, and an event is up to 32 small cards. The result is a spray of fragments, not one sheet.
- A rendering pass cannot supply the shape. The Stable Diffusion diagnostic gave the dense spray a glossy
  surface and left it a puddle ([sheet](../../dev-notes/2026-12-07-blood-sheets/sd-diagnostic-sheet.jpg)).

## The approach

Simulate a few bursts of liquid offline, render each as an animated flipbook, and play one flipbook on one or
two large cards per hit. The simulation supplies the tearing; the game only plays it back and lights it.

A first probe supports this: a Blender fluid bake at resolution 80, three small sources, 36 frames, gives one
connected mass that grows fingers and tears holes by the last frames
([strip](../../dev-notes/2026-12-07-blood-sheets/fluid-probe-sheet.png),
[script](../../dev-notes/2026-12-07-blood-sheets/fluid_probe.py)). It is too lumpy and too narrow as it
stands; the bake settings are the first thing to tune.

## Parts

### 1. The bake (offline, Blender headless)

`scripts/blood-sheet-bake.py`, run with `Blender -b --factory-startup --python`. One named recipe per burst:
the sources (place, size, velocity, spread), the domain resolution, the frame count. It bakes the liquid, then
renders every frame from two orthographic cameras:

- **side**: across the spray axis, the axis pointing up the frame
- **front**: along the spray axis, looking back at the wound

Each render writes three things per pixel: coverage, the surface normal in camera space, and thickness (how
much liquid the ray crosses). No colour and no lighting are baked; the game lights it.

### 2. The atlas (offline, Node)

`scripts/build-blood-sheet-atlas.mjs` packs the frames of one view into one PNG and a JSON sidecar:

- RGBA8, linear: R and G are the normal's x and y, B is thickness, A is coverage.
- A grid of cells with a transparent gutter between them, as the flame atlas has.
- The sidecar records the grid, the cell size, the gutter, the frame count, the baked frames per second and
  the world size one cell covers.

First slice: 32 frames at 256 x 256 in an 8 x 4 grid, 2048 x 1024, two views. Budget 1.5 MB a PNG. The files
are our own work and are tracked under `public/assets/lab/blood-sheets/`.

### 3. Card logic (pure, tested)

`src/lab/sdf-zombie/blood-sheet-cards.ts`, no `three` import. In: the live splash events (origin, direction,
seed, age, profile), the camera's position and basis, and the sidecar. Out: a bounded list of cards, each
with a centre, two world axes, a size, a frame pair with a blend weight, a view (side or front) weight, a
mirror flag and an opacity.

- One event makes one card. A second card (mirrored, turned about the axis, a few frames behind) is a profile
  option for heavy hits.
- A side card stands on the spray axis and turns about it to face the camera. As the camera comes onto the
  axis the side card fades out and the front card, facing the camera, fades in.
- The card is anchored at the wound. The liquid's travel is in the flipbook, so the card itself does not fly.
- Frame = age x baked frames per second, with the two nearest frames blended.
- Seed decides mirror, roll about the axis, size within a range, and which burst once there is more than one.
  Same seed and time give the same cards.

### 4. Drawing (WGSL)

`src/lab/sdf-zombie/webgpu/blood-sheet-view.ts` with the shading in `blood-sheet.wgsl.ts`. One instanced
quad mesh, sorted far to near, depth-tested, no depth write, with the shared soft fade against scene depth.

Shading, per pixel:

- normal from R and G, turned from the card's frame into view space
- base colour a saturated red, darkened toward the core by thickness
- diffuse and one tight highlight from the splash light rig (the torch)
- a floor on the shaded colour so shadowed blood stays red, never black
- coverage from A, with a narrow soft edge

### 5. Where it plugs in

The impact splash layer already owns events, weapon profiles, the light rig, the lab's `splash` shape and the
game's `?impactsplash=1` switch. The sheet view becomes a second sprite mode of that layer
(`sprites: 'procedural' | 'sheets'`), so events and profiles are shared and nothing new is wired into the
tick. The existing small droplets and mist of the layer stay. The goo layer and surface stains are untouched.

- Lab: `/sdf-blood-compare.html` gets the mode on its shape axis.
- Game: `__sdfGame.setImpactSplash({ sprites: 'sheets' })`. Off by default; turning it on is the owner's call
  after the lab review.

## First slice

One burst (`impact`: thrown out and up from a wound), both views, in the lab only, shown beside the current
spray and the procedural sprites at 0.15, 0.30 and 0.55 s from the side, three-quarter and front.

Then, each on the owner's word: the game switch, a `fountain` burst (straight up, for stumps) and a `fling`
burst (sideways).

## Not in this spec

Arcing ropes, sheets that leave stains where they land, any neural pass, retiring the procedural sprites or
the goo layer, and the default in the game.

## Risks

- **The bake may not tear enough.** The probe shows holes only at the end. Levers: thinner and faster
  sources, opposed sources that collide, a higher resolution, a smaller meshing radius. If Blender's liquid
  cannot give thin sheets at a bake time of minutes, the fallback is a particle bake meshed with a thin
  radius.
- **Slow motion.** Bullet time runs as low as 0.2x, which shows about six flipbook frames a second. Blended
  frames will ghost. First answer: bake at 60 frames a second. If that is not enough, bake motion vectors and
  warp between frames.
- **One view of a 3D shape.** A card seen at a steep angle is still a card. Two views and the turn about the
  axis cover most angles; a camera directly above or below is the weak case.
- **Repetition.** One burst repeats. Mirror, roll, size and the second card hide it for a while; more bursts
  are the real answer.
- **Overdraw.** One or two large cards an event against 32 small ones should cost less, not more. Measured,
  not assumed.

## How it is checked

- Card logic: unit tests for frame choice and blending, the side to front hand-over, determinism by seed, and
  the card cap.
- Atlas: a test that the sidecar and the PNG agree (grid, cell, gutter, frame count).
- Look: `scripts/blood-sheet-capture.mjs` shoots the lab at the three times and three cameras for the three
  looks, fails on renderer pipeline errors, and reports for each frame the covered area and the outline's
  length squared over its area (a ragged, holed sheet scores far above a blob).
- Cost: GPU time of the splash pass with eight live events, sheets against procedural sprites.
- Boot: cold-boot `drawOnce` against the base branch, since this adds a material.
- The owner judges the look from the sheet; the numbers only show it is not a blob and not slower.
