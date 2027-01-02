# Old camera filter

Off by default. What an old tube or CCD camera does to things that move and to lights it cannot take, as a switchable pass.

Owner, 2027-01-01: "certain old CCD camera sensors responded to too intense lights ... general direction to take with some of the
motion of things"; "interested not just in artefacts per se but also like motion artefacts"; the VHS filter is open to rework or
replacement; "mostly about trying different things and seeing how they look".

## Try it

`/sdf-game.html?level=arena&spawn=zombie&camera=mix`

- `.` next look (off is one of them). `,` VHS tape on or off: camera only, tape only, both, neither.
- Esc → Debug → **Old camera**: a switch and slider per artefact; *copy* gives the `?camera=` text.
- `?camera=comb,lag:0.3` for artefacts alone, `?camera=tube,skew:0` to change a look. Console: `__sdfGame.setCamera('ccd')`.
- `?flashes=reduced` turns the iris off and halves smear and bloom.

| Look | What it is |
| --- | --- |
| `tube` | 1970s studio tube: soft trails, comet tails on lamps and fire, some bloom |
| `ccd` | 1990s camcorder: vertical line through lights, teeth on moving edges, the iris dips on a flash |
| `field` | Interlaced tape: strong teeth, a second picture, a lean on quick turns |
| `mix` | The playable one: comet tails, half-strength teeth, light column lines |
| `broken` | Everything up. Not for play |

## How it works

`camera-look.ts` holds the looks and curves (pure, tested), `webgpu/post-camera.wgsl.ts` the shaders,
`webgpu/post-processing/camera.ts` the passes. It runs after FXAA and before VHS: the camera takes the picture, the tape records it.
Only the passes an active artefact needs are drawn, and nothing is allocated until the first one is switched on.

- **The lens is applied inside this pass.** Otherwise column lines and interlace rows bend with the fisheye. VHS then works on the
  straightened picture too, and the blit skips the lens.
- **The held weapon never overloads the sensor** (anything nearer than 1.4 m, by depth). The torch whitens the gun, so it streaked
  all the time.
- **A turn lays its trail continuously.** One deposit a frame leaves a row of stamps at 60 Hz.
- **The chain's own smear is 0 while the camera is on**, as it is under VHS.
- three.js trap: two texture nodes that hold the same texture on the first draw become one binding for good. Comb and ghost drew
  nothing until their first-frame stand-ins were different textures.

Trails age by time, not frames, and a teleport or cut clears them.

## Recommendation

Use `mix` in play, and compare it with the tape off and on (`,`) before deciding whether it joins or replaces VHS.

| Artefact | Reads as old camera? | In play |
| --- | --- | --- |
| `comet` (tails on lamps) | Strongly | Safe: only overloaded lights trail. An orange fireball is not bright enough to set it off |
| `smear` (column line) | Strongly, even at rest | Safe at half strength. A large lamp makes a wide pale band |
| `lag` (soft trail on everything) | Strongly, the tube look | Keep low (0.12 in `mix`). High values hide what is behind a moving enemy; steps show behind a fireball |
| `comb` (interlace teeth) | Yes, as video | At 1 a fast turn shows two targets. Half strength keeps one solid and one faint |
| `ghost` (late second picture) | Somewhat | Hurts aiming: a clear second enemy. Left out of `mix` |
| `skew` (lean on turns) | Barely visible in the arena | Harmless; might cause discomfort at high values. Needs tall verticals to judge |
| `bloom` | Generic | Harmless |
| `exposure` (iris dip) | Yes | Keep mild, or every shot pulses the whole screen. It closes in 0.05 s and opens in 0.9 s, so it does not flicker |

Aiming and comfort here are judged from captures. Owner, 2027-01-02, after trying it: fine as a menu option for now.

## Cost

GPU time of the post passes, 960x600, arena, 25 interleaved rounds, other work running on the machine (load about 20). Medians; the
quartiles are about ±0.1 to 0.3 ms, so differences under 0.2 ms mean little. Whole-frame times (6.9 to 9.6 ms) were too noisy to rank.

| Look | Post ms | Over plain |
| --- | --- | --- |
| plain | 0.51 | |
| VHS only | 0.62 | +0.1 |
| `comb` / `skew` / `ghost` | 0.56 / 0.55 / 0.62 | up to +0.1 |
| `bloom` / `smear` / `exposure` / `comet` / `lag` | 0.71 / 0.75 / 0.81 / 0.83 / 0.90 | +0.2 to +0.4 |
| `field` | 0.62 | +0.1 |
| `ccd` | 0.87 | +0.4 |
| `tube` | 1.29 | +0.8 |
| `mix` | 1.38 | +0.9 |
| `broken` | 1.24 | +0.7 |

An earlier run under much heavier load read higher throughout (`mix` 2.22, plain 0.71). The trail plate (`lag`, `comet`) is
the dearest single piece, so a smaller plate is the first thing to try if the cost matters.

## Pictures

Kept locally here (gitignored): `looks.mp4` (plain, tube, ccd, mix, VHS only, VHS + mix side by side: two pans, a strafe, two
shots) and the sheets `still`, `pan`, `strafe`, `run`, `fireball`, `muzzle` and `ring` (`.jpg`). Rebuild the frames with
`scripts/camera-look-capture.mjs` (`SCENES`, `LOOKS`, `CLIP=1`) and the cost with `scripts/camera-look-cost.mjs`.

- `plain` is without VHS, and its faint repeats on a turn are the chain's own smear.
- In `run` and `muzzle` the enemy and the flash differ between cells, because the game carries on from look to look. Compare
  the artefact, not the brightness.
- The ring testbed has few bright lamps, so there the looks differ only slightly.
