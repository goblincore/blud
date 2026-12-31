# Dead bodies as meshes, made on the GPU

**Result.** On by default since 2026-12-31. About a second after a dead body lies still it becomes a triangle mesh that
keeps its wounds, SD skin and flesh shader. It costs a fraction of its march, and converting it adds no visible hitch. A
body that is hit, moved, lit or removed goes back to marching in the same frame.

Off: `?corpsemesh=0` or `__sdfGame.setCorpseMeshes(false)`. `?meshcorpse=1` shows a count, the reason any body is not a
mesh, and **M** to compare. `__sdfGame.corpseMeshes()` has the numbers.

![Marched left, mesh right](march-vs-mesh.png)
![The same with the plain flesh shader](flesh-shader.png)

## How it works

1. Each enemy type (character and room) gets its shaders once, in the background, types with a waiting body first.
2. Surface nets on the GPU take the body's surface 8 mm outside the field in 14 mm cells: 27,000 to 43,000 triangles for a
   zombie. 1,024 blocks a frame.
3. A compute pass runs the march's own surface shader once a vertex and stores colour, normal, creases, wetness, wound
   masks and what the flesh shaders and networks need. 2,048 vertices a frame.
4. The result is copied on the GPU into buffers of exactly that body's size. One conversion runs at a time, nearest first,
   and all of them share one set of working buffers.
5. Each frame the march's own light shader runs on the stored values. No field is evaluated per pixel. Under the two flesh
   networks the mesh is drawn depth first, because a network costs more a pixel than the triangles do.

## Cost of one body, ms of GPU time (its frame minus the same frame without it; SD skins on)

| Distance | Original: march, mesh | Flesh shader: march, mesh |
| --- | --- | --- |
| 0.8 m | 3.5, 1.0 | 2.0, 0.6 |
| 2 m | 1.3, 0.4 | 1.5, 0.5 |
| 5 m | 1.2, 0.2 | 1.3, 0.6 |

Medians of 36 frames a leg, legs interleaved on one frozen frame, one body, one Mac. FleshNet without depth first cost the
same as marching (2.3 against 2.1 at 0.8 m). With it, 3.3 against 6.8, and FleshNet Lite 1.0 against 3.8; those two were
taken while something else was using the GPU, so trust the ratio, not the milliseconds.

Live, a ring room with eight dead bodies: worst frame 30.3 ms while converting, 30.0 ms with nothing converting. A zombie
takes about 20 to 35 frames, the war bull about 60.

## What failed first

- **A mesh of the exact surface** was thinner than the marched body and had gaps in the torn flaps: the march stops up to
  six pixels short of the surface up close.
- **A hull with a short march per pixel** looked almost identical (about 1 % of pixels differ) but cost **13 to 25 ms**.
  Stopping before all shading saved nothing, the vertices cost nothing, and a flat-coloured mesh cost nothing: it was the
  field samples, repeated wherever triangles overlap.

## Traps

- `call.toVar()` alone drops the call from a kernel: the bake never ran and nothing said so. Use the call as the node.
- A crowd's tile list names the body as well as the group (`slot << 8 | group`). Without the slot, bodies after the first
  were shaded with the first one's wounds.
- three resolves a compile whose pipeline the browser rejected, then skips its draws. The kit checks the error flag, or a
  body would vanish.
- The kit mesh (belts, shin guards) sits a few mm off the skin, so the mesh reports a depth 14 mm behind its triangles.

## What still marches, and what differs

- Burning, melting and split-open bodies, a body with a hole in its extraction, and everything during a replay.
- The first few seconds after a load have small hitches (60 to 80 ms) while shaders build.
- The mesh lacks the thin bright outline a march leaves, wound edges are softer, and fine blood spatter is blurred. The
  owner accepts small wound differences.
- The older worker-made soldier mesh (`soldier-corpse-bake.ts`) stands down while this is on.

Next: whether a mesh can bend with a living enemy, converted once and refreshed only near a new wound.
