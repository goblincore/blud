# Wall debris: chunks, sparks and dust (2027-01-01)

Steps 2 and 3 of the [bullet-time environment](../../superpowers/specs/2027-01-01-bullet-time-environment-design.md). Rounds
that hit a wall, floor or ceiling throw stone chunks, which bounce once and stay as rubble, and a cloud of dust. It runs
at any speed; bullet time slows it. On by default: `?walldebris=0` turns it off,
`__sdfGame.setWallDebris(true | { count, size, speed, dustLifeSec, dustOpacity, sparks, dustSize })`. `npm run context -- wall-debris` lists the files.

## Materials and sparks (step 3)

`wall-class.ts` says what each surface is made of: by surface kind in sector levels, by material name in level art, by tag
outdoors. Anything unlisted is stone, and a test lists shipped materials that are missing. `__sdfGame.wallAt(from, to)` tells you.

| Wall | Pieces | Dust | Sparks: pellet / enemy round / slug |
| --- | --- | --- | --- |
| Stone | chunks | full | 1 / 1 / 3 |
| Metal | a third as many, thin bright flakes | a third, grey | 8 / 7 / 26 |
| Wood | long splinters in the wood's colour | half, tan | none |
| Soft (cloth, leather, hedge, flesh, earth) | half as many thin scraps, slow | under a third | none |

Glass and lamps count as metal. Sparks are additive streaks that live 0.12 to 0.4 s of world time and do not light the
room or bounce; on a wall the torch has burnt white they cannot show.

## What changed from the plan

- **Dust draws after the skins**, not in the SDF late scene, which the SD skins paint over. It shares the trails' last draw.
- **Bigger and more.** 1 to 3 cm chips were specks at 3 m. Counts and sizes are in the spec.
- **One stone shape**, stretched per piece, instead of three meshes.
- **Strong light is eased off**: pieces by the eye are very near the torch and burned out to flat white.

## Cost

Arena, 1200 x 800, on and off alternated in one page (80 pairs), dust near its full size.

| View | Paired median | Middle half of the pairs |
| --- | --- | --- |
| Caps full: 512 chunks, 128 puffs, wall 3.5 m away | 0.5 ms | 0.3 to 0.9 |
| 132 chunks, 16 puffs, wall 1.5 m away | 0.9 ms | 0.6 to 1.3 |

Step 3 was timed with Chrome sharing the GPU (the game alone took 7 to 8 ms, not 5), so read it against itself:

| View | Paired median | Middle half |
| --- | --- | --- |
| Caps full, no sparks | 0.7 and 1.1 ms | 0.2 to 1.5, 0 to 2.3 |
| Caps full and 512 sparks in flight | 0.5 and 0.3 ms | -0.4 to 1.1, -0.8 to 1.6 |
| Cloud 1.5 m away | 1.6 ms, twice | 0.7 to 2.5 |

The close cloud with step 2's fixed colours put back, alternated with this build: 1.4, 1.5 against 1.4, 1.5. So the
per-material colours cost nothing measurable and the rise is the machine.

CPU for a 20-pellet hit (100 chunks), five tries: 0.6, 0.6, 0.9, 1.2 and 3.2 ms against a 2 ms target.
Cold boot `drawOnce`: 716 and 797 ms off, 721 and 737 ms on.

## Limits

Small chunks pass through furniture; nothing collides with bodies; rubble has no shadow. Pieces are lit by the lights at
the last hit while its dust hangs there, then by those at the player.

## Captures

`bash scripts/wall-debris-capture.sh` (PNGs stay local). Each wall class in a test room: `LEVEL=fixtures/materials ONLY=bays QUERY='&breathe=0'`. In level art: `LEVEL=night-train QUERY='&torch=1' ONLY=materials`
(or `the-wake`), `LEVEL=fixtures/sectors ONLY=sector`; its shots are placed by the script. The enemy rounds, and the slugs in the `skin` view, are placed
by the script.
