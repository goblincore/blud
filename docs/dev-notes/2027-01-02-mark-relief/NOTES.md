# Deeper bullet holes (2027-01-02)

Step 4 of the [bullet-time environment](../../superpowers/specs/2027-01-01-bullet-time-environment-design.md). Bullet holes and
slug craters have depth that shifts as you move, take light from where the lights are, and differ by material. On by
default: `?markrelief=0` or `__sdfGame.setMarkRelief(false)` turns it off. Off is the old holes, drawn by the old code. Soot is unchanged.

| Wall | Hole |
| --- | --- |
| Stone | flakes broken away round a punched hole; a slug cracks the wall |
| Metal | a dished dent, a raised torn lip, scraped bright |
| Wood | splits along the grain, pale inside. The grain is taken as upright on a wall: planks' direction is not known |
| Soft | a torn hole with slits, drawn in, nothing pale |

- `mark-atlas.ts` draws 24 tiles (four small, two slug per class): depth, slope, freshness. A few rows a frame (see the
  [performance pass](../2027-01-02-volley-tuning/NOTES.md)); until they are done, about 3.5 s, holes look as before.
- The shader steps the view ray 8 times into the depth, fading out from 3 to 5 m. What is seen through the mouth of a hole is
  darkened: without that, holes turned into pale smudges from a steep angle.
- `webgpu/hit-light.ts` is the debris' light feed, shared now. Each light is worked out at the mark's corners, so a pixel
  does five dot products.

## Cost

Arena, 1200 x 800, no marks, flat and deep alternated in one page (60 rounds). Another session was compiling shaders: load 30
to 50 on 8 cores, so the noise is large.

| View, 384 holes | Deep less flat (median; middle half) | Deep less no marks |
| --- | --- | --- |
| Across a wall 4 m away | 0.4 (-0.7 to 1.3), 0.3 (-2.6 to 2.5) ms | 0.2, 1.3 ms |
| All stacked on a wall 1 m away | -6.1 (-8.2 to -4.0), -7.7 (-20.2 to 1.4) ms | 0.8, 2.4 ms |

Target: at most 0.5 ms over the flat holes. Close up the deep ones are cheaper, because the flat ones work out their noise and
cracks in every pixel. First frame (`drawOnce`) 1.1 to 1.8 s under this load; 0.7 to 0.8 s was recorded for step 2 on a quieter
machine, so it needs a quiet re-time.

## Limits

- The wall is not cut, so a hole seen edge-on is flat.
- Where the torch burns a wall white, the pale broken material burns out with it.
- **Flesh walls that breathe cover their marks, old or new:** the shader swells them up to 6 cm. `?breathe=0` shows them.

## Captures

`bash scripts/mark-relief-capture.sh` (PNGs stay local), in test rooms only. `fixtures/materials` is new: a bay each of stone,
metal, wood and flesh. Its shots are placed by the script; the arena's are fired.
