# Bullet-time air trails (2027-01-01)

Step 1 of the [bullet-time environment](../../superpowers/specs/2027-01-01-bullet-time-environment-design.md). In bullet
time each round leaves a rippling tube of bent air along its path. On by default: `?bullettrails=0` turns it off,
`__sdfGame.setBulletTrails(true | { bendM, sheen, ownMul, ... })`. `npm run context -- bullet-trails` lists the files.

## What changed from the plan

- **Own draw, not the SDF layer's late scene.** The SD skins are painted straight into the capture target after that
  scene and covered the trails (only pale fringes of the undressed flesh showed). They now draw at the end of the world
  draw, after the skins and the held weapon.
- **Stronger, with a sheen.** At the spec's 4 cm the trails could hardly be seen, and on a dark wall there is nothing to
  bend. The bend is 10 cm and ripple crests catch a faint light.
- **Strength builds over the first 1.2 m**, or the tube's open end shows as a hard ring.

## Proof of the frame copy

With bend, shade and sheen at 0 the picture equals trails off: 0 pixels differ with `fovDetail=1`, and in the default lens
the difference equals the noise between two frames with trails off. No GPU errors.

## Cost

Arena, 1200 x 800, on and off alternated in one page (80 pairs), trails spread over the whole view. Load 15 to 20 on 8
cores, so the noise is large.

| Trails | Paired median | Middle half of the pairs |
| --- | --- | --- |
| 1 | 0.1 ms | -1.2 to 1.4 |
| 12 | 0.9 ms | -0.1 to 2.0 |
| 48 (the cap) | 1.4 ms | -0.4 to 3.3 |

Timed again later on a quieter machine (load 4): 0.1 ms for 12 and 0.7 ms for 48 (-0.2 to 2.5), within the 1 ms target. Nothing is drawn or copied while no trail lives.

## Captures

`bash scripts/bullet-trails-capture.sh` (PNGs stay local). The rounds in the enemy views are placed by the script.
