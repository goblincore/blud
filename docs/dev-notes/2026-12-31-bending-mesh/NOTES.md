# Can a mesh bend with a living enemy? (2026-12-31)

**Answer: yes. On by default since 2026-12-31, after the owner played it (?livemesh=0 off). A frozen mob saves about 5 ms of 19.**

![Left pair true shape, right pair bent mesh](bend.png)

Left two columns are the true shape, right two the bent mesh. Rows: zombie bent by its joints only, the same with each
point nudged back onto the surface, the imp with the nudge.

## Payoff: a frozen mob, SD skins on

26 zombies in view, 6 with 24 to 31 wounds each. 25 became meshes; one had too many groups and marched. GPU ms per frame,
medians of 5 interleaved rounds of 10 frames. Something else was using the GPU, so read the differences, not the levels.

| Version | GPU | Against marching | Rounds faster |
| --- | --- | --- | --- |
| All marched | 30.0 | | |
| All meshes | 19.2 | -11.0 | 5 of 5 |
| Meshes, the 6 wounded still marched | 25.1 | -4.6 | 5 of 5 |
| Meshes drawn depth first | 20.8 | -8.4 | 5 of 5 |

An earlier run gave -5.6 and -2.8 for the first two. The meshes stood still, so bending comes off this. The wounded
bodies hold over half of the saving: they have to be meshes too.

## Shape: a mesh made once, bent through 20 poses of a walk (offline, no wounds)

Distance from the true surface, mm, 95th percentile.

| Joint | Bent by its bones | And nudged onto the surface, up to 3 steps |
| --- | --- | --- |
| Elbow | 1.4 | 0.9 |
| Shoulder | 7.0 | 1.1 |
| Neck | 5.8 | 1.1 |
| Knee | 9.6 | 0.9 |
| Hip | 54.9 | 3.4 (p99 21.6) |

- The hip fails with bones alone, whatever the weights: the thigh slides out of the pelvis and new surface appears. Spreading
  the weights and converting from a spread-leg pose did not fix it. The nudge does, but for a faint seam and about 0.8 %
  flipped triangles. One step is enough everywhere except the hip.
- The nudge samples the field a few times a point (19,000 points a zombie), not per pixel. 22 mm cells need 7,700 points and
  bend as well, but for the hip (20 mm).
- The imp passes: at most 1.3 mm at any joint.
- Each primitive's turn must start from the body's yaw, then swing onto its axis. The shader's restPoint drops the roll.

## The live test

?livemesh=1 converts enemies that are still up, from a copy of an open rest pose in a spare crowd slot, then bends them on the GPU
every frame (live-mesh.ts, live-mesh.wgsl.ts, live-mesh-plan.ts). M swaps mesh and march on the same pose. ?livecell= sets
the cell in mm (22).

![Top marched, bottom meshed](live.png)

Mob of 26 (24 bent, 9 of them nudged), SD skins on, a quiet GPU, moved off the poses they were converted in, 5 rounds:

| Version, 22 mm cells | GPU ms | Against marching | Whole frame ms |
| --- | --- | --- | --- |
| Marched | 19.1 | | 23.7 |
| Meshes, joints nudged within 2.5 m | 14.2 | -5.1 (5 of 5) | 17.4 |
| Meshes, every point nudged | 16.3 | -2.9 (5 of 5) | 19.5 |
| Meshes, bones only | 12.3 | -6.8 (5 of 5) | 17.1 |

- **The nudge is what costs.** With 16 mm cells, nudging every point cost as much as it saved. One step costs the same as four:
  the price is finding a point's groups and reading the field once. So only points shared by two body parts are nudged.
- Bending by bones costs 0.3 ms for the mob; the CPU side 0.4 ms.
- three frees every buffer of a geometry it discards, shared or not. The pool keeps one geometry a slot for good.

## After the owner played it: no neck, a visible switch, wounds that did not match

![Left marched, right mesh, one face shot](face-shot.png)

- **Two parts that touch in the pose a mesh is made in stay joined.** A face shot threw the head back 34 degrees, the mesh
  was made there, and skin hung from the skull to the collarbones when it came up. Meshes are now made in the authored
  pose with arms held 60 and legs 20 degrees out (openPose). The rig's own restPose is no use: the walk rewrites it every step,
  and in the authored pose itself the zombie's arms touch its sides.
- **A hit goes back to the march in the same frame** and a mesh returns about 1 s later, when the wound has settled. Keeping the
  old mesh up until its replacement was ready (0.28 s) was tried and played: the wound showed late and popped in full grown,
  for only the march shows the torn flesh springing up. Every further hit starts the wait again.
- **A splash wound's torn flesh rises for a moment after the hit**, so a mesh made at the hit had flat holes. The copy is given
  settled wounds. A head that bulges and settles is followed by its shape (shapeOf) as well as the damage count.
- **Flaps came out pale and fat.** The march's own flap test missed points lying outside the surface; it now reaches 16 mm in
  the bake, flap points are pulled in to 2 mm, and flaps are lit two-sided and slightly flattened (more turned them white under the lamp). Dead bodies get this too.
- **Up close a mesh is too coarse for a wound**, worst for chainsaw cuts: it loses their pale walls. So a living body is marched
  when a saw is in it, when it is wounded within 2.4 m, sawn within 4 m, or within 3.2 m while the player holds the chainsaw
  (wantsMarch in live-mesh-plan.ts; `__sdfGame.setLiveMix(false)` meshes them all). The true shape returns the frame after a hit.
- That mix saves the frozen mob 3.0 ms of 18.9 with all six badly wounded bodies in range; meshes alone save 4.9 of 18.7
  (3 rounds each, every round faster).
- Making a mesh again used to stall one frame by about 25 ms: three read every pooled point for a bounding sphere. It is fixed now.
- 14 mm cells looked no better and took 0.8 s to show a new wound.
- Still different: glowing eyes in an open face are lost (smaller than a cell), and fine blood spatter is softer.

`__sdfGame.liveMeshStretch(id)` counts stretched triangles and names the parts they join.

## Switching where it does not show

The owner still saw the change between mesh and march one on one, and expected not to in a big fight. So (live-mesh-switch.ts):

- **Only when 2 or more are in view**, until fewer are for 4 s. A lone enemy is always marched. The limit was 8, a guess; the owner
  played it at 2 and did not notice the changes. Night Train has at most 6 in a car, the-wake 8 within 10 m, doom-map28 17.
  `?livecrowd=N` or `__sdfGame.setLiveCrowd(N)` changes it.
- **Only while unwatched.** A finished mesh waits, hidden, until its body is out of view, more than about 15 degrees off the aim
  (5 from 10 m on), or the view turns faster than 2.5 rad/s. The way back when the crowd ends is the same. Hits and saws do not wait.
- Hidden meshes are kept: a body that comes near and backs off is not converted again.

Checked live with 12 zombies: one alone was never converted; no change in view came closer than 13 degrees to the aim; three hits
were all marched from their first frame and none came back while aimed at; worst frame 33 ms. The frozen mob, standing still
with 8 bodies held back near the aim, saves 3.2 ms of 17.7 (3 of 3 rounds), as much as before.

At a limit of 2, in the arena: one zombie alone is never converted; with 2 and with 7 walking up unhurt and the aim sweeping 25
degrees, those within 2.4 m are meshes 98 to 100% of the time; worst frame 27 ms. So the near ones are meshes until they are hit
or stay under the aim, which in a fight is most of them.

Trying it in doom-map28 found two reasons living meshes never appeared in a full level, both fixed. Enemy types are now sized to
the level's cast (crowd-capacity.ts), which left no slot for the frozen copy: ?livemesh=1 adds one a type. And the level has 38
types where the table held 32: it holds 64. The label now says "no spare slot" when that is why.

Not covered: a wounded body that walks inside 2.4 m still changes in plain view, and so does a body that dies.

## A real fight

The owner's recorded ring fight (2,916 frames, chainsaw, shotgun, flail, dynamite), SD skins on, 800 x 600, M3 on battery; and
the same inputs with 12 more zombies. The simulation was identical in all 8 replays. Mesh rules ran on game time.

Same frame drawn both ways, 6 draws each, about every 12th frame. Time to draw and finish on the GPU:

| Living meshes in view | Ring fight | 12 more zombies |
| --- | --- | --- |
| none | 10.4 -> 10.3 ms | 12.5 -> 12.6 ms |
| 1 to 3 | saves 0.6 | saves 0.3 |
| 4 to 6 | saves 1.3 | saves 1.3 |
| 7 or more | saves 3.4 (25 of 25 stops) | saves 2.9 (48 of 49) |

Over the whole fight that is little: 0.3 to 0.9 ms of GPU a frame (noise is about 0.3), conversions included (0.15 ms). A third
of the frames show no living mesh, and most of the rest only a few: wounded bodies close to the player are marched, and any
within 3.2 m while the chainsaw is out. CPU time and the worst frames did not get worse; the worst, over 100 ms, is the gib burst.

So this helps when a crowd is in view and does nothing for one or two enemies in your face.

## Not known

- Falls and attacks were not looked at one by one. Flesh shaders are refused.
- Memory: the pool takes about 100 MB for 26 bodies while living meshes are on.

## Files

bend.ts (offline shape test; from the repository root with npx tsx; SMOOTH=30 KAPPA=.02 SNAP=3, PROF=imp), bendview.py (draws
its PLY output), live-mob.mjs (the timing above; first argument an output folder). The first timing table came from meshes that stood still.
