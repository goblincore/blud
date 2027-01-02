# Blud source map

[Game and lab source](../../src/lab/sdf-zombie) · [Module index](module-index.md) · [Task board](../../TASKS.md)

All game paths below are relative to `src/lab/sdf-zombie/`. Search the
[generated index](module-index.md) by behavior or filename before opening
a large entrypoint. The first sentence of each module header supplies its entry.

## Find the code for a task

Start from a description, feature name, subsystem topic or source path.

```sh
npm run context -- "change how a chainsaw bite bleeds"
npm run context -- chainsaw
npm run context -- actor-damage
npm run context -- effects
npm run context -- webgpu/sdf-layer/render.ts
```

A description with several words opens the top match. Check its title first.
Search ranks shared words in topic names, feature keywords, paths, exported
names and module summaries. It runs locally without starting the game.

| To find | Run |
| --- | --- |
| Available topics | `npm run context -- --list` |
| Alternative matches | `npm run context -- --search "blood landing on walls"` |
| Explicitly exported declarations and re-exports | `npm run context -- --symbol createZombieActor` |
| Direct importers | `npm run context -- webgpu/game-chainsaw.ts --callers` |
| Direct dependencies | `npm run context -- chainsaw --deps` |
| Related tests | `npm run context -- chainsaw --tests` |
| Refactoring candidates | `npm run context -- --hotspots` |
| Advisory guide and test gaps | `npm run context -- --audit` |
| Branch impact including uncommitted edits | `npm run context -- --changed` |
| Machine-readable test selection against a different base | `npm run --silent context -- --changed --base HEAD --tests --json` |

The first report limits long lists. Append `--json` with silent npm output for
the full report. Focused lists include all matches. For a group, callers and
dependencies only list paths outside the selection. The graph follows relative
imports in the active tree, including types, re-exports, Vite `?raw` source
imports and literal dynamic imports. It cannot trace runtime dispatch or computed paths.

`--changed` compares the working tree with the merge base of HEAD and
`origin/main` by default, including untracked files and both sides of moves.
It lists all changed files and analyzes game modules in the active tree.
Its test list includes the same source guards as `npm run test:changed`.
Both commands combine sibling and subsystem rules with direct imports from
non-GPU `.test.ts` files under the game tree and `scripts/`. Indirect test
dependencies can still be missed. Manual GPU checks are suggestions only.
Check each script's setup, use owned ports and run one GPU job at a time.

Maintain cross-directory reading paths, keywords, constraints and checks in
[features.ts](../../scripts/context/features.ts). The first step is the entry.
Optional path prefixes associate support files with a feature in branch and
file reports. Keep directory guides and their shared test routes in
[subsystems.mjs](../../scripts/subsystems.mjs). The command derives symbols,
line numbers, importers and test imports from live source on each run.

### Find refactoring candidates

Run `npm run context -- --hotspots` for the first 12 candidates, or
`npm run --silent context -- --hotspots --limit 5 --json` for the score
breakdown and related guides. Inspect a candidate with its source path,
for example `npm run context -- validate.ts`.

The default starts at `webgpu/game-main.ts` and follows the static import
graph. It skips other entry points, lab and developer panels, the deferred
experiment and standalone `.wgsl.ts` files. Shared modules can appear through
type-only imports. Use `--all` to rank the full module index. Both modes are
read-only. Treat the score as a starting point for review.

| Signal | Points |
| --- | --- |
| Source lines, including comments | One per 20 lines, rounded |
| Most decisions in one function | Up to 25, counting branches, loops, cases, ternaries and catches. Nested callbacks count separately. The line points to the function. |
| Direct importing modules | Four times log₂(importers + 1), rounded and capped at 20 |
| Recent changes | Three per commit, capped at 15, over the last 100 non-merge commits touching the SDF tree. Unavailable history contributes zero. |
| Navigation | Zero for a directory guide, five for a feature route alone, ten for neither |
| Tests | Five if no suite is routed. The count uses the same direct imports, sibling names and subsystem rules as `test:changed`. It does not measure executed lines. |

### Audit the guides after a refactor

Run `npm run context -- --audit` for a short report or
`npm run --silent context -- --audit --json` for all paths and evidence.
Warnings exit successfully. The command reads files and Git history without
editing guides, running checks or changing CI. Invalid arguments and Git
errors still fail.

- **Branch findings** use the same merge base as `--changed`, including
  uncommitted and new files. Pass `--base HEAD` to review only local edits.
  Check new modules outside every feature and subsystem, and changed modules
  for which the test runner finds no related suite.
- **Guidance review** appears when a feature changes by at least 100 added
  and deleted lines combined or three modules. The audit compares each
  feature's reading order and path prefixes separately from its constraint
  note. It flags the parts that stayed unchanged. Confirm the guidance still
  fits the behavior. A large diff alone cannot establish that a rule is stale.
- **Whole-tree findings** include missing reading steps, modules with no
  mapped tests and dependencies worth adding to a guide. A suggestion needs
  at least three steps importing the dependency and those steps must account
  for at least a quarter of its direct importers. This filters out ubiquitous
  utilities. A missing test mapping can still have indirect coverage.

## Follow a frame

1. `index.html` sends the root URL to `sdf-game.html`, defaulting to Night Train.
   Direct visits to `sdf-game.html` keep the ring testbed.
2. `webgpu/game-main.ts` assembles `GameContext` and calls the feature
   setup modules in [startup order](#trace-startup). `webgpu/game-render-warmup.ts` runs
   the loader gate and background compiles. `webgpu/lab-renderer.ts` owns the
   WebGPU renderer and frame scheduling for the game and labs.
3. `webgpu/game-tick.ts` orders simulation work. Follow its calls into the
   feature modules, then look in the matching `webgpu/game-state-*.ts` slice.
   `webgpu/game-loop.ts` handles game rules such as death, pickups and restart.
4. `webgpu/game-render-frame.ts` syncs the camera and skeletons before the
   renderer choice. The default forward path (`legacy` in switches) prepares
   lights in `game-render-forward-lights.ts`, then `game-render-forward.ts`
   submits the crowd and chunks to `sdf-layer.ts`. This is the active renderer.
   See [render.ts](../../src/lab/sdf-zombie/webgpu/sdf-layer/render.ts) for pass
   order and the [layer guide](../../src/lab/sdf-zombie/webgpu/sdf-layer/README.md)
   for targets, shaders and related tests.
   The [character GPU guide](../../src/lab/sdf-zombie/webgpu/zombie-gpu/README.md)
   maps body uploads, crowd draws, detached chunks and material bindings.
   `webgpu/march/` holds the WGSL.
   The [deferred renderer](module-index.md#deferred-renderer-inactive-experiment)
   is an inactive experiment available via `?renderer=deferred`. Both paths
   still use `resolveGameBootMode` in `game-deferred-renderer.ts` at startup.
5. `webgpu/game-seams-*.ts` exposes controls and diagnostics on `window.__sdfGame`
   for the scripts in [scripts/](../../scripts). Tests sit beside their modules.

## Trace startup

Read [game-main.ts](../../src/lab/sdf-zombie/webgpu/game-main.ts) for call order.
For a feature's initialization, look for its `game-*-setup.ts` in `webgpu/`.
The marks on `window.__bootMarks` correspond to the stages in `main()`.

- `game-boot-config.ts` sets the simulation seed, tuning and renderer choice.
  Early depth detection must run before any crowd materials are built.
- `game-level-setup.ts` builds the world and navigation. Blood, probe and
  weapon setup use `lightingRoomIdAt` in `game-level-rooms.ts` for the nearest
  room in a tunnel. Gameplay uses `roomIdAt`, which can return `-1` there.
- `game-crowd-setup.ts` and `game-skeleton-setup.ts` prepare shared draw state.
  `actors/setup.ts` prepares character defaults before enemies spawn.
- `game-player-setup.ts` queues input. `game-weapon-setup.ts` loads the hands
  and weapons before render warmup starts.

## Trace a tick

The [schedule](../../src/lab/sdf-zombie/webgpu/game-tick.ts) and its
[order and timing tests](../../src/lab/sdf-zombie/webgpu/game-tick.test.ts)
are the starting points for a change that spans systems. The following modules live in `webgpu/`.

- `game-player-movement.ts` moves the player before doors and enemies step.
  `actors/visibility.ts` selects bodies even on frozen frames.
  `actors/step.ts` coordinates the crowd. Follow [one enemy](#trace-one-enemy)
  for decisions, movement and damage.
- `game-weapon-step.ts` handles aim and weapon clocks. The [two shotguns](#first-person-weapons-and-wrists)
  have separate reloads and share muzzle effects. Player rounds use `game-pellet-hits.ts`,
  enemy rounds use `game-projectile-step.ts`, and `game-projectile-views.ts`
  updates the tracers after both.
- `game-gib-step.ts` advances chunks before `game-blood-step.ts` reads their
  positions. `game-camera-step.ts` applies hit feedback and synchronizes goo
  and motion blur with the final camera.

## Trace enemy spawning

Run `npm run context -- "spawn a new enemy"` for the path from the level to
the actor. The [spawn guide](../../src/lab/sdf-zombie/webgpu/spawn/README.md)
lists the modules and focused tests. Keep callers on `webgpu/game-spawn.ts`.

- `spawn-placement` follows the level list, zombie override, floor height and
  floater navigation. Rebuilds release the previous cast before repopulating it.
- `spawn-view` follows crowd reservation, character creation, appearance and
  scene registration. A full or narrow atlas falls back to a per-body draw.
- `spawn-behavior` follows mind selection, firing and damage callbacks.

## Trace one enemy

[actors/contract.ts](../../src/lab/sdf-zombie/webgpu/actors/contract.ts)
defines the public methods. [game-actor.ts](../../src/lab/sdf-zombie/webgpu/game-actor.ts)
wires the handlers and uploads poses. `actors/body.ts` holds the current
rest body, posed geometry, rig and motion state. A cut can replace the rest
body and rig, so read them from `live` again after a hit.

Follow `step()` through these modules in `webgpu/`.

1. `actors/corpse.ts` selects substeps. Collapsed bodies use a fixed clock,
   sleep checks and interpolation between simulated poses.
2. `actors/decision.ts` runs the mind, consumes alerts and applies orders.
   `actors/burn.ts` can override the resulting target and attack.
3. `actors/movement.ts` steers before `stepMotion` and corrects the root
   and pose after it. Furniture geometry lives in `actors/navigation.ts`.
   [motion/step.ts](../../src/lab/sdf-zombie/motion/step.ts) orders the motion
   stages. Use the [motion guide](../../src/lab/sdf-zombie/motion/README.md)
   to find the stage and tests for a specific pose change.
4. `actors/death.ts` chooses the fall and applies any launch or slump on
   collapse. It also times delayed shots and head bursts for soft targets.
5. `actors/rig.ts` solves joints and contacts, applies impulses and seats
   the weapon. `actors/flesh.ts` handles flesh motion and electrical arcs.

Melting has its own clock. `beginMelt` and `stepMelt` call `actors/melt.ts`
for the melt front, bone release and deformed body. `uploadMelt` in
`game-actor.ts` updates the view and wound rows.

## Trace the soldier

Run `npm run context -- soldier`. Paths are under `src/lab/sdf-zombie/`.
The soldier alone has `MotionProfile.agile`. Other gunners keep the older
motion, `GUNNER_BASE` tuning and `soldier-stagger.ts`.

1. `webgpu/encounter-director.ts` runs once for the whole fight. `LANES`
   grants permission to fire: up to three soldiers together, one at a time
   for other gunners. `COMMIT` makes orders hold for a moment. `DOOR` sends
   soldiers through a narrow doorway one by one.
2. `soldier-brain.ts` decides when to aim, fire and move. A clear shot is
   taken at once the first time and after `patience` seconds at most.
   `soldier-temperament.ts` changes the tuning by actor id: rush, flank or plant.
3. `soldier-pace.ts` picks walk or run and `soldier-poses.ts` the firing pose.
   `soldier-footwork.ts` places the feet.
4. `motion/agile.ts` leads the trunk from the feet, `motion/gun-recoil.ts`
   adds the kick and `motion/stumble.ts` adds up hits until he stumbles.
   `death-fall.ts` plays the falls, shared with other enemies.

`webgpu/actors/movement.ts` moves every enemy. Its collision clearance must
match the routes in `webgpu/grid-navigation.ts`. When it was larger, enemies
ran on the spot at crates and doorways.

Judge changes with one soldier and with a group. Flipping, doorway jams and
firing delays only appear in groups. God mode is on in the arena, so add
`god=0` to feel the damage.

## Trace the imp

Run `npm run context -- stalker`. Paths are under `src/lab/sdf-zombie/`.
The imp and the kiln have `MotionProfile.stalker`. They are meant to be met alone or in pairs.
The kiln is the same body and brain with the numbers in `kiln.ts`: he walks upright and
goes down on all fours only in short bursts (`StalkerForm.upright`, `StalkTuning.upright`).

1. `stalk-brain.ts` picks what he does: rush, watch, throw, leap, claw or reel.
   `STALK` holds the tuning. `makeStalkerMind` in `webgpu/enemy-mind.ts` wires it in.
   He takes no orders to attack from the encounter director.
2. `motion/stalker.ts` places the body. Four limbs hold world contacts on one
   stride clock, the trunk lies between them, and every joint is pinned. `STALKER`
   holds stance, reach, lanes, stride and the hard hit (`reel`, `blow`).
3. `rig-bind/` turns the trunk's flesh and kit with the bones when
   `rig.trunkFollows` is set. A body that leaves the upright needs it.
4. `webgpu/actors/reactions.ts` decides what counts as a hard hit and how far it
   throws him. `webgpu/actors/rig.ts` lets him go limp with his own speed when he dies.
5. The imp alone has `StalkTuning.crawl`. `wall-crawl.ts` finds his way up a wall and over a
   ceiling, `webgpu/crawl-world.ts` tells it what the level's walls are, and `crawl-brain.ts`
   runs him from the wall's foot until he is down again. `StalkCommand.cling` lays his body on the
   surface and `rig-bind/tilt.ts` turns flesh, kit and wounds with it. Off the floor,
   `ZombieActor.offFloor()` says where his body is: `pose().pos` is the floor under him.
6. `fireball.ts` is the ball. `ember-ball.ts` decides how it looks, from the palm
   (`MotionProfile.palm`) to the splat. `webgpu/ember-view.ts` draws it with
   `webgpu/ember.wgsl.ts`, and `webgpu/rocket-light.ts` lights the room with it.

The `toes` bone (joints `toeTipL/R`) keeps a foot flat under a leaning ankle. Any
character can use it. For body changes follow the imp notes in
[biomech-style.md](../../.claude/skills/authoring-sdf-characters/biomech-style.md).

## Trace a body field

Run `npm run context -- body-field` or ask `npm run context -- "check bones sticking out of the skin"`.
The [body field guide](../../src/lab/sdf-zombie/body-field/README.md) maps the public
[validate.ts](../../src/lab/sdf-zombie/validate.ts) exports to their implementations.

1. For a character that exceeds a budget, use `field-limits`. [Texture width](../../src/lab/sdf-zombie/body-field/limits.ts)
   includes flesh and bone rows. The shader also caps primitives per cluster.
2. For bones visible through intact skin, use `field-containment`. [Body construction](../../src/lab/sdf-zombie/build-body.ts)
   filters derived bones. [Containment](../../src/lab/sdf-zombie/body-field/containment.ts)
   samples the bone and organ surfaces against the flesh field.
3. For a shape discrepancy, use `field-shapes`. Start with [sdBody](../../src/lab/sdf-zombie/body-field/distance.ts)
   and [sdPrimitive](../../src/lab/sdf-zombie/body-field/primitive.ts). Compare the
   [shot shortcut](../../src/lab/sdf-zombie/body-field.ts) and [shader fold](../../src/lab/sdf-zombie/webgpu/march/map-body.wgsl.ts)
   with the reference. Use `npm run test:gpu` for CPU and GPU bake field parity.
4. For texture movement while posing a character, use `field-noise` to inspect the
   [rest-space anchor](../../src/lab/sdf-zombie/body-field/noise.ts).

## Trace blob authoring

Run `npm run context -- blob-authoring` or ask `npm run context -- "add a new shape to the blob format"`.
Inspect a character with `npm run blob:inspect -- bloatmaw` using the filename without its extension.

1. Start with the [parser guide](../../src/lab/sdf-zombie/blob-parse/README.md).
   `blob-syntax` covers source lines, comments and section dispatch. Preserve these in
   [BlobDoc](../../src/lab/sdf-zombie/blob-ast.ts) and [emitBlob](../../src/lab/sdf-zombie/blob-emit.ts).
2. Use `blob-skeleton` for named bones and mirror blocks. Use `blob-parts` for the
   [part grammar](../../src/lab/sdf-zombie/blob-parse/parts.ts) shared by flesh, bones and organs.
3. Follow the [compiler guide](../../src/lab/sdf-zombie/blob-compile/README.md).
   `blob-shapes` covers shape checks and conversion to primitive definitions.
   `blob-assembly` applies scale after the generated face is present and keeps
   internal geometry separate. [buildBody](../../src/lab/sdf-zombie/build-body.ts)
   places the primitives and runs [field validation](#trace-a-body-field).
4. For face, sheet or palette changes, pair `blob-appearance` for parsing with
   `blob-materials` for defaults, morph tags and parameter validation.

## Trace rigging

Run `npm run context -- rigging` or ask `npm run context -- "how do bones follow rig joints"`.
The [rig binding guide](../../src/lab/sdf-zombie/rig-bind/README.md) lists the focused tests.

1. [Actor creation](../../src/lab/sdf-zombie/webgpu/actors/body.ts) calls
   [bindRig](../../src/lab/sdf-zombie/rig-bind/bind.ts) on the rest body.
   `rig-joints` covers point order, elbow and knee constraints, collision guards
   and leaf tips. [Severing](../../src/lab/sdf-zombie/webgpu/actors/sever.ts)
   can replace the rig, so read the live binding after a cut.
2. [The actor solver](../../src/lab/sdf-zombie/webgpu/actors/rig.ts) advances
   the points. [applyRig](../../src/lab/sdf-zombie/rig-bind/apply.ts) poses
   the body using the current yaw and refits bounds. Use `rig-skinning` for
   drifting ribs or disappearing geometry and `rig-head` for the skull,
   hinged jaw and kit. For mesh drawing, [trace a skeleton](#trace-a-skeleton).

## Trace locomotion

Run `npm run context -- locomotion` or ask `npm run context -- "why do feet slide when walking"`.
The [gait guide](../../src/lab/sdf-zombie/gait/README.md) maps walk profiles to pose generators.

1. [Motion profiles](../../src/lab/sdf-zombie/motion-profile.ts) select walk and run.
   [Movement](../../src/lab/sdf-zombie/motion/locomotion.ts) blends them by speed.
   Check `gait-profiles` for the selected character. A sampled clip with rest
   leg vectors drives the knees, feet and hip bob unless the actor is hopping.
2. [Stride](../../src/lab/sdf-zombie/motion/stride.ts) supplies elapsed time and
   limb health to [stepGait](../../src/lab/sdf-zombie/gait/step.ts).
   Use `gait-stride` for phase, leg motion and contact timing, `gait-arms`
   for reach or front paws, and `gait-joints` for missing bone names.
3. [Standing targets](../../src/lab/sdf-zombie/motion/standing.ts) apply the
   body-local offsets. [Plants](../../src/lab/sdf-zombie/motion/plants.ts)
   use stance flags to lock feet and paws before [rigging](#trace-rigging).
   For a falling actor, [trace a collapse](#trace-a-collapse).

## Trace a skeleton

Start with `npm run context -- skeleton`. The historical `skeleton-spike`
directory owns the default forward actor meshes. The
[renderer guide](../../src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/README.md)
maps each internal module to its tests.

- **Character differences** — `skeleton-cast` follows the body and head choices.
  [skeleton-kit.ts](../../src/lab/sdf-zombie/webgpu/skeleton-spike/skeleton-kit.ts)
  checks the full set of segment revisions before admitting a body kit.
  [sculpt-variant.ts](../../src/lab/sdf-zombie/webgpu/skeleton-spike/sculpt-variant.ts)
  chooses sculpted or fitted skulls using the per-character rules in
  [skull-cast.ts](../../src/lab/sdf-zombie/webgpu/skeleton-spike/skull-cast.ts).
  Check `?spawn=<character>` and inspect `__sdfGame.skullDrawn(id)`.
- **Exposure and drawing** — `skeleton-visibility` covers the live owner,
  severed segments and wound reach. `skeleton-batches` covers per-instance
  matrices and lights. `skeleton-materials` covers closed and split surfaces.
  Use `?skeleton=procedural` for reference or `?organs=sdf` to isolate organs.
- **Damage** — `skeleton-damage` follows a hit through the same head pose and
  split transforms used to draw the skull.
- **Floating bones** — `skeleton-retirement` follows the gib handoff from
  `game-gib-actor.ts`. Check the actor roster, attached crowd slots and
  skeleton sources, then inspect the next instance update. Test detached
  pieces separately with `?gibbonemesh=0` to switch off their tube renderer.

Run the mesh comparison with free lab ports. It checks intact and wounded
bodies at full and half resolution, with VHS and interlacing off.

```sh
export LAB_VITE_PORT=5247 LAB_CDP_PORT=9247 SKELETON_MODES=mesh
bash scripts/native-spike/servers.sh node scripts/skeleton-compare.mjs 5247 9247 .lab-tmp/skeleton/compare
```

## Trace a body mesh

A mesh takes the place of a marched body and writes the same colour, depth and
alpha, so the upscaler and the SD skin pass see no difference. Everything runs
on the GPU, one conversion at a time, in slices spread over frames.

1. `webgpu/corpse-mesh.ts` decides each frame, before the crowds sync, who can
   be a mesh and why not. `corpse-mesh-queue.ts` picks the next one.
2. `corpse-mesh.wgsl.ts` runs the march's own surface shader once a point and
   stores the result. The draw runs the march's light shader on it.
3. A dead body is converted as it lies. Any change sends it back to the march in
   the same frame.
4. A living body (`?livemesh=0` off) is converted from an open rest pose
   (`inRestPose` in `game-actor.ts`), copied to a spare crowd slot.
   `live-mesh.ts` then bends the mesh each frame. A hit body is marched from
   that frame on, so its wound grows as usual. It can be converted again about a
   second later (`WOUND_CALM` in `corpse-mesh.ts`); step 6 decides when that
   mesh shows.
5. `wantsMarch` in `live-mesh-plan.ts` keeps the true SDF for a living body
   where a mesh is too coarse:

| Living body | Marched |
| --- | --- |
| A saw is in it | at any distance |
| Sawn | within 4 m |
| Wounded | within 2.4 m |
| Any, while the player holds the chainsaw | within 3.2 m |

6. `live-mesh-switch.ts` decides when a finished mesh is shown. The living
   become meshes only when 2 or more are in view, until fewer are for 4 s.
   Even then a body changes over only when unwatched: out of view, well off
   the aim, or in a fast turn. A hit and the table above do not wait. A hidden
   mesh is kept, so showing it again costs no conversion.

Living meshes are refused while a flesh shader is on. Dead ones support them.
Replays and held frames draw no meshes unless `?livemesh=1` asks for them.
`?livemesh=1` or `?meshcorpse=1` shows the count and the reasons, and **M** compares. Console:
`__sdfGame.corpseMeshes()`, `setCorpseMeshes`, `showLiveMeshes`, `setLiveMix`,
`setLiveCrowd` (also `?livecrowd=N`, 0 = always). `setLiveMix(false)` turns
steps 5 and 6 off. `corpseMeshes().living.switches` lists the last changes.
Notes: [dead](../dev-notes/2026-12-31-gpu-corpse-mesh/NOTES.md),
[living](../dev-notes/2026-12-31-bending-mesh/NOTES.md).

## Trace a collapse

Run `npm run context -- "ragdoll foot planting"` to connect the public
`collapse.ts` API to the [constraint modules](../../src/lab/sdf-zombie/collapse/README.md).
The game keeps the order of solver passes in `webgpu/actors/rig.ts`.

- `collapse-triggers` follows damage signals through the fall and settle clocks.
- `collapse-joints` follows rest-pose ropes, braces, joint limits and collisions.
- `collapse-feet` covers the planted knee, ankle response and floor grip.

## Trace a hit

Start in [actors/hits.ts](../../src/lab/sdf-zombie/webgpu/actors/hits.ts).
The order of operations depends on how damage arrived.

- `hit` and `hitSlug` test armor before stamping. `endHits` finishes a batch
  by combining pellet reactions, checking cuts and refreshing the pose once.
- `stampBlast` queues fresh wounds for motion. `blast` applies the resolver's
  collapse credit once and refreshes the pose **before** checking cuts.
- `actors/wounds.ts` owns armor, the wound ring, soldier injury history
  and pending motion signals. A visual eviction leaves injury history intact.
- `actors/reactions.ts` chooses the stagger, counts distinct trigger pulls
  and applies knockback. `actors/death.ts` tracks the killing volley.
- `actors/sever.ts` handles limb cuts, saw planes and head pops. It
  rebinds the rig before notifying the caller about a detached piece.

## Trace a flail strike

Run `npm run context -- flail` or ask `npm run context -- "adjust the spike flail reach"`.
The [flail guide](../../src/lab/sdf-zombie/webgpu/flail/README.md) maps the controller to three focused topics.

1. `flail-combat` covers input, swing timing and dispatch. [Target selection](../../src/lab/sdf-zombie/webgpu/flail-strike.ts)
   uses the aim ray and arc. [Strike dispatch](../../src/lab/sdf-zombie/webgpu/flail/strike.ts)
   offers each head hit to [head damage](#trace-head-damage). A declined hit
   follows the ordinary wound path. A swing applies contact feedback once.
2. `flail-rig` covers the hand, model and chain. The [chain pose](../../src/lab/sdf-zombie/webgpu/flail/chain-pose.ts)
   pins the visible ball at impact. Adjust reach in target selection.
3. `flail-rendering` covers blood masks and shutter blur. The camera-relative
   blur history uses the unscaled step that also advances impact recovery.

## Trace head damage

Run `npm run context -- head-damage` or ask `npm run context -- "change when the eyes pop out"`.
The [head damage guide](../../src/lab/sdf-zombie/webgpu/head-damage/README.md)
covers both melee and projectile paths. Use `npm run context -- head-damage.ts`
for the pure region model.

1. `head-melee` follows [region events](../../src/lab/sdf-zombie/head-damage.ts)
   into [melee wounds](../../src/lab/sdf-zombie/webgpu/head-damage/melee.ts).
   [Craters](../../src/lab/sdf-zombie/webgpu/head-damage/craters.ts) use the
   first hit anchor and the depth of the posed skull.
2. `head-eyes` follows socket tracking and pooled attachments. The
   [controller](../../src/lab/sdf-zombie/webgpu/head-damage/controller.ts)
   releases pieces on head loss and restores eye glow on actor reuse.
3. `head-burst` starts at the [shot decision](../../src/lab/sdf-zombie/webgpu/game-head-shot.ts).
   [Burst handling](../../src/lab/sdf-zombie/webgpu/head-damage/burst.ts)
   deduplicates shots and attaches scalp flaps. Both hit paths decline a head
   that the separate split system already has open.

## First-person weapons and wrists

Run `npm run context -- pump-shotgun` for the action and `npm run context -- goblin-arms`
for the shared arm solver. Paths here are relative to `webgpu/`.

Dev playtests load the pistol and machine gun automatically and keep the level’s normal
starting weapon. In `game-weapon-slots.ts`, `playtestFirearm` distinguishes availability
from starting selection. `game-weapon-setup.ts` uses that choice for each gun.
Set `pistol=1` or `machinegun=1` to start with it, or set either to `0` to exclude it.
Production builds require an explicit `1` for each of these weapons.

| Change | Start here |
| --- | --- |
| 0 or X machine gun | Open `/sdf-game.html?room=1&machinegun=1&god=1`. Hold left to fire, R to reload. The test has a 60-round magazine and unlimited refills. Esc → Debug adjusts the rate live (180–900 RPM, default 525 before time scaling). |
| Slot 1 pistol | Open `/sdf-game.html?room=1&pistol=1&god=1` to start with the pistol. Press 1 to alternate with the flail when owned. Each click fires once. R or an empty click reloads from unlimited reserves. With the pistol disabled, 1 keeps its melee binding. |
| Slot 2 shotguns | Press 2 for the double, then 2 again for the pump. Without the machine gun, 0 still selects the pump. `game-pump.ts` applies the timing and shell transfers from `pump-cycle.ts`. The local scale gives 48° framing at the shared 60° weapon setting. |
| Slot 2 double barrel | `game-shotgun-pose.ts` drives recoil and the break-action reload. `game-weapon-rig.ts` places the hands and handles firing for both shotguns. |
| Shared flash | `game-muzzle-flash.ts` follows the live bore after posing. Keep the shared light on the aim rig so holstering a weapon keeps the light set stable. |
| Shared arms | `game-arms.ts` loads the Blender rig and aims the forearm. `game-arms-math.ts` owns the node contract, arm basis and elbow solve. |

[`game-wrist.ts`](../../src/lab/sdf-zombie/webgpu/game-wrist.ts) pivots the
forearm behind a planted fist with a 36° swing limit. The chainsaw fixes the
fists to its handles. For the double barrel, axe and flail, `seatOnBar` seats
the curl and `aimArm` takes up the remaining handle slope at the wrist.
Unseated arms retain their original pose solver.

**Goblin hand skin.** `goblin-skin.ts` generates the repeating colour, normal and roughness maps.
`makeSkinMaterial` in `game-arms.ts` filters them and uses the vertex colours from
`paint_hand` in [the Blender generator](../../scripts/model_goblin_arm.py) for knuckle ridges and finger creases.
Changing the maps only requires a reload. After changing the shared vertex paint, rebuild
`goblin-arm.glb` with the default export and run the three separate exports
(`--pistol-poses`, `--pump-poses`, `--machinegun-poses`). Compare the same lighting with VHS on and off.
The next skin pass is separate from the accepted pistol pose.

Esc → Debug (`game-menu-debug.ts`) hosts the live tuning panels. H toggles the floating set. The recorder toolbar starts hidden and F8 still starts a recording. Fire rate and the automatic adrenaline switch update `rpm` and `adrenaline` in the URL. For a fast test without automatic slowdown, add `&rpm=900&adrenaline=0`. Q still operates manual bullet time.

#### Per-weapon settings

Run `npm run context -- weapon-settings` for the code path. **Esc → Weapon settings** opens on the selected weapon. The picker edits any slot without equipping it. Changes last until page reload. **Reset this weapon** restores just that slot, respecting `?slug` and `?crown=off`.

| Default | Aim | Dead zone | Crosshair | Round | Speed |
| --- | --- | --- | --- | --- | --- |
| Pistol | Free | 75% | Off | Splash | Hitscan |
| Machine gun | Mouselook | 100% if enabled | On | Standard | Native |
| Double and pump | Mouselook | 100% if enabled | On | Pellets | Native |
| Other slots | Free | 100% | On | — | — |

Edit `WEAPON_DEFAULTS` in `game-weapon-settings.ts`. Each game copies the controls. Read live values with `__sdfGame.weaponSettings()`. Use `currentRound` and `selectRound` for ammunition so the double's demo flags stay in sync. G changes aim and C changes all aiming markers for one weapon. The dead zone scales both axes of `FREE_AIM` before the strafe taper. The console methods `setFreeAim` and `setReticleVisible` still override all slots until cleared with `null` or changed on the equipped weapon.

The speed slider runs from **Native** (the selected round's own speed and gravity) through 5–200 m/s to **Hitscan**. Speed is captured at launch. Hitscan sweeps 160 m from the eye down the current aim ray with the round's usual spread, resolves in one tick without drop and expires on a miss. Travelling rounds retain muzzle convergence. `game-pellet-hits.ts` clips against the environment before damage. Changing speed leaves fire cadence, wounds and enemy rounds alone.

Press E with the pistol, machine gun, pump or double barrel to cycle standard rounds (pellets for shotguns), Slug and Splash. Each gun remembers its own choice for the session. The HUD shows the current and next round. Read the active choice through `__sdfGame.roundMode`. Splash can raise a crown on a close, square hit to fresh flesh. Use `?crownrule=always` for visual comparisons. With `?crown=off`, E skips Splash and the pistol starts on Slug.

The first pistol draw plays a 0.9 s slide rack on the reload clock once the player has control. The hand closes before pulling and clears the returning slide. Switching away before the slide closes leaves the rack pending. After it closes, subsequent draws skip it. An empty reload still releases the locked slide after the magazine seats. A partial reload leaves it forward.

Both pistol arms use `game-wrist-skin.ts` on private clones after `bindPumpWrist`. The skin interpolates the bend from the palm to the forearm. Keep the shoulders and elbow hints in view space and transform them into the moving pistol rig each frame. Check both upper corners in free aim at 90° weapon FOV to catch exposed arm ends. In the forward renderer, `pistol-grip.ts` shades the skin against the opposite palm and the slide in gun space. Other weapons retain their original joints. The pistol GLB contains a trigger hand with pull and index poses and a support hand that wraps around the firing hand by default, with separate magazine, open and catch poses.

**Pistol grip.** The braced support palm slopes down under the firing thumb. Both thumbs
touch the side of the frame, with the support claw farther forward. Inspect from above
for gaps and from the side for overlap. Keep the palm adjustment in the support hand’s
base pose so it releases during the rack and reload. If the upper thumb moves, align
its contact shadow in `pistol-grip.ts` with the new pose.

The pistol starts on Splash for a heavier impact. `game-weapon-rig.ts` routes standard pistol and automatic rounds through `spawnRound` and both heavier modes through `launchSlug`. The pistol fires at most once every 380 ms of player time. `pistol-cycle.ts` holds the muzzle steady for ignition, then drives slide travel, kick, recovery and the magazine swap. `game-pistol.ts` seats both hands on the grip and moves the support hand to the magazine during reload. The steel slide in `pistol-model.ts` carries the sights and ejection window. Inspect the magazine with `__sdfGame.pistol()`. Rebuild both hands with `blender -b --factory-startup -P scripts/model_goblin_arm.py -- --pistol-poses`.

The automatic uses `machinegun-cycle.ts` for timing and `game-machinegun.ts` for the rig and shots. Each standard bullet gets its own shot ID through `spawnRound` and uses the existing pellet hit and wound processing. The belt-fed viewmodel in `machinegun-model.ts` shares the worn-metal atlas and wrist solver with the pump. The bolt drives the exposed spring. A depth-tested shutter samples the moving bolt in one instanced draw. The flash starts at the barrel tip and its bright front follows the bore beyond the sight. The instanced belt advances by shot age and bends under overlapping impulses from `machinegun-motion.ts`. Spent brass leaves the receiver in rig space. `machinegun-reload.ts` times the 2.25-second box swap, belt pull and hammer-fist closure. The support hand follows the lead link, curls the fingers, wraps the thumb and follows the cover hinge. Rebuild its isolated grip and reload poses with `blender -b --factory-startup -P scripts/model_goblin_arm.py -- --machinegun-poses`. The visible belt changes while the box is offscreen, and the ammo count updates on completion. Inspect the trigger, magazine and shot count with `__sdfGame.machinegun()`.

Both pump hands use `bindPumpWrist`. The support hand in `pump-hand.ts`
blends the heel marker `PumpWrist_L` toward `Wrist_L` with the carry and
press poses. The [pump hand export](../../assets-source/weapons/pump/README.md)
only rebuilds `pump-hand.glb`. In both finishes the sight and muzzle follow
the short barrel stroke inside the fixed shroud, independently of the slide.

For a wrist change, open `/sdf-game.html?room=1&pump=1&god=1&vhs=off`
and leave `res` unset. At 60° weapon FOV, compare the thumb, wrist band
and cuff at rest, under recoil, at full slide travel and during an **R**
reload. Switch **0 → 2 → 0** and check the double's reload too. For shared
rig changes also check the axe, flail and both saw handles.

## Trace a chainsaw bite

Start at [game-chainsaw.ts](../../src/lab/sdf-zombie/webgpu/game-chainsaw.ts)
for slot 9 input and tick order. Use `npm run context -- chainsaw` for the
whole feature or `chainsaw-modules` for the local directory.

- `chainsaw-combat` follows the last contact into aim drift, the next trace,
  body-local wound growth and timed reactions. A rewrite keeps the original
  bleed identity. A long stroke can close one wound and open another.
- `chainsaw-rig` follows the fallback model, hands, blade roll, moving links
  and blood materials. The harness passes the current blade plane to the rig.
- `chainsaw-slice` follows torso release, cut faces and the tissue and spray
  that move with the separation.

See the [directory guide](../../src/lab/sdf-zombie/webgpu/chainsaw/README.md)
for test groups. For the headless GPU check follow the setup in
[scripts/chainsaw-gate.mjs](../../scripts/chainsaw-gate.mjs) and set
`OUT=.lab-tmp/chainsaw` to keep captures out of the historical reference folder.

## Trace gibbing

Run `npm run context -- gibbing` or ask `npm run context -- "make dynamite blast tear a body into pieces"`.
The [piece guide](../../src/lab/sdf-zombie/gib-parts/README.md) and
[rupture guide](../../src/lab/sdf-zombie/gib-tear/README.md) map the two
public APIs to focused tests.

1. `webgpu/game-dynamite-step.ts` resolves blast damage. For a scheduled
   breakup, `scheduleGib` reserves one plan with `gibTierPlan`. Use
   `gib-anatomy` for cut planes and bones or `gib-budget` for priority.
2. `webgpu/game-actor.ts` draws `rupturePosed` while the clean pose keeps
   moving. Use `gib-timing` for the window and `gib-deformation` for
   stretching, separation and spin. The game applies the timing override
   from `gib-switch.ts` unless an explicit `?gibtear=` value takes precedence.
3. `spawnScheduledGibs` in `webgpu/game-gib-actor.ts` reuses the final frame.
   Use `gib-release` to trace the source rows, pivot drift and rotation.
   Check `webgpu/game-gib-pieces.ts` for asset meshes and
   `webgpu/game-chunk-pieces.ts` for the marched fallback.
4. `webgpu/game-gib-step.ts` advances detached pieces. Use
   `skeleton-retirement` for floating bones and `explosion` for the visual burst.

## Trace an explosion

Start with `npm run context -- effects` if a translucent effect disappears
behind a body. The forward renderer draws explosions in
[characterEffects.scene](../../src/lab/sdf-zombie/webgpu/character-effects.ts)
and impact splashes in `sdfLayer.lateScene`. Both preserve scene depth after
the SDF composite. The explosion mesh uses world-space coordinates, so keep
its parent transform at identity.

Run `npm run context -- "change how an explosion looks"` for the game path and
[explosion modules](../../src/lab/sdf-zombie/webgpu/explosion/README.md).
`game-dynamite-step.ts` resolves damage in `explosion-aoe.ts`, then scales
the visual burst once with `scaleBurstVisual`. Leave `fireScale` at 1 when
using `?fxsize` to avoid applying the size twice.

- `explosion-spawn` covers ground and air placement, slot reuse and seeded particles.
- `explosion-motion` covers plume height, ignition, smoke fade and ember physics.
- `explosion-render` covers mesh uploads, materials and curl warp.

Run the capture and seam checks in the guide in order. The clipped check
excludes the occluder. For the in-game shot, start Vite and Chrome on free
ports with the lab wrapper, for example

```sh
LAB_VITE_PORT=5247 LAB_CDP_PORT=9247 LAB_TMP="$PWD/.lab-tmp/effects-servers" \
  bash scripts/native-spike/servers.sh node scripts/sdf-explosion-fx-shot.mjs 5247 9247 .lab-tmp/effects/game
```

## Trace an impact splash

Run `npm run context -- "change blood impact splash"` for the
[splash modules](../../src/lab/sdf-zombie/webgpu/splash/README.md).
`game-wound-vfx.ts` attaches the group to the SDF late scene when available.
`game-blood-mix.ts` switches the layer from procedural cards to baked sheets.
`game-blood-step.ts` advances burst ages and pending marks before
`game-camera-step.ts` syncs the geometry to the camera.

- `splash-shape` covers event profiles, crown geometry and spray droplets.
- `splash-sheets` covers loading, variant selection and landing times. Missing
  shed data can leave a visible burst without marks. Follow `blood` for stains.
- `splash-render` covers shading, mist and camera-sorted membranes.

Use the capture in `npm run context -- impact-splash` to compare the current,
procedural and baked modes. For blended fluid, follow `goo`.

## Trace screen-space blood

Run `npm run context -- "change how blood goo blends droplets"` to follow the
game from [setup](../../src/lab/sdf-zombie/webgpu/game-render-goo.ts) through
the [goo modules](../../src/lab/sdf-zombie/webgpu/goo/README.md). For stains
left on walls or floors use `npm run context -- blood`.

- `goo-upload` covers particle selection, stream assignment and density quads.
- `goo-surface` pairs the CPU reference with the reconstruction shaders. The
  game selects smooth reconstruction. Use `?goorecon=original` for comparison.
- `goo-passes` covers render targets, blur, compositing and shutter samples.

Use the density and per-stream captures listed by `npm run context -- goo` for
repeatable droplet comparisons. For game parity, serve the branch on 5247 and
the reference checkout on 5248 with Chrome debugging on 9247. Omitting the
reference ports only measures variation between captures of the branch.

## Trace post-processing

Run `npm run context -- post-processing` for the game path or `post-modules` for
the [directory guide](../../src/lab/sdf-zombie/webgpu/post-processing/README.md).
The [frame wrapper](../../src/lab/sdf-zombie/webgpu/game-render-frame.ts) passes
the scene draw to [the pipeline](../../src/lab/sdf-zombie/webgpu/post-processing/pipeline.ts).
With all effects off, the scene draws straight to the canvas.

1. `post-capture` redirects the scene and goo layers into one target. Resizing
   preserves its identity and invalidates the smear, VHS and fire histories.
2. `post-fire` draws flame tongues and volumetric fire. The shutter callback
   registered by [game-render-goo.ts](../../src/lab/sdf-zombie/webgpu/game-render-goo.ts)
   can then supply a new color target for glow. Optional contact shadows
   (`?sscs=on`) always sample the original capture color and depth.
3. `post-temporal` applies FXAA, the old camera (`?camera=`, off by default,
   [camera-look.ts](../../src/lab/sdf-zombie/camera-look.ts)) and then VHS or
   smear. The game selects the `blud` VHS preset. Use `?vhs=off` to see smear. VHS compares successive
   inputs, so freezing its clock alone does not reset history.
4. `post-output` applies lens warping, refraction and grading at the canvas.
   Check that intermediate passes keep the image upright and display color
   is encoded exactly once.

## Find a subsystem

| Change | Start here | Follow through |
| --- | --- | --- |
| [Movement and input](module-index.md#game-loop-and-player) | `webgpu/game-player-input.ts` | `webgpu/game-player.ts`, `bullet-time.ts` |
| [Weapon firing](module-index.md#game-weapons) | `webgpu/game-weapon-rig.ts` | `muzzle-pos.ts`, `webgpu/game-hit-trace.ts` |
| [Body field](#trace-a-body-field) | `validate.ts` | `body-field/distance.ts`, `body-field/containment.ts`, `body-field/validation.ts` |
| [Blob authoring](#trace-blob-authoring) | `blob-parse.ts`, `blob-compile.ts` | `blob-parse/document.ts`, `blob-compile/body.ts`, `build-body.ts` |
| [Actor rigging](#trace-rigging) | `rig-bind.ts` | `rig-bind/bind.ts`, `webgpu/actors/rig.ts`, `rig-bind/apply.ts` |
| [Actor locomotion](#trace-locomotion) | `gait.ts` | `motion/stride.ts`, `gait/step.ts`, `motion/plants.ts` |
| [Skeleton meshes](#trace-a-skeleton) | `webgpu/skeleton-spike/mesh-renderer.ts` | `webgpu/game-skeleton-actors.ts`, `webgpu/skeleton-spike/renderer/frame.ts`, `webgpu/game-render-frame.ts` |
| [Gibbing](#trace-gibbing) | `gib-parts.ts` | `gib-tear.ts`, `webgpu/game-gib-actor.ts`, `webgpu/game-gib-step.ts` |
| [Explosion](#trace-an-explosion) | `webgpu/explosion-vfx.ts` | `webgpu/explosion/effect.ts`, `webgpu/explosion/pool.ts`, `webgpu/explosion/billboards.ts` |
| [Impact splash](#trace-an-impact-splash) | `webgpu/impact-splash.ts` | `webgpu/splash/layer.ts`, `webgpu/splash/frame.ts`, `webgpu/splash/sheets.ts` |
| [Post-processing](#trace-post-processing) | `webgpu/post-aa.ts` | `webgpu/post-processing/pipeline.ts`, `webgpu/post-processing/targets.ts`, `webgpu/post-processing/output.ts` |
| [FOV and weapon framing](../../scripts/character-skin-lab/README.md#rooms-playtest) | `webgpu/game-fov.ts` | `webgpu/game-menu-dom.ts`, `webgpu/game-render-camera.ts`, `webgpu/game-weapon-step.ts`, `webgpu/game-render-controls.ts` |
| [Goo](#trace-screen-space-blood) | `webgpu/goo-layer.ts` | `webgpu/goo/upload.ts`, `webgpu/goo/passes.ts`, `webgpu/goo/smooth.wgsl.ts` |
| [Spike flail](#trace-a-flail-strike) | `webgpu/game-flail.ts` | `webgpu/flail/controller.ts`, `webgpu/flail/strike.ts`, `webgpu/flail/chain-pose.ts` |
| [Head damage](#trace-head-damage) | `webgpu/game-head-damage.ts` | `head-damage.ts`, `webgpu/head-damage/melee.ts`, `webgpu/head-damage/burst.ts` |
| [Chainsaw](#trace-a-chainsaw-bite) | `webgpu/game-chainsaw.ts` | `webgpu/chainsaw/combat.ts`, `webgpu/chainsaw/bite.ts`, `webgpu/chainsaw/rig.ts` |
| Dynamite and blast | `dynamite-tuning.ts`, `explosion-tuning.ts` | `dynamite-flight.ts`, `explosion-aoe.ts`, `webgpu/game-dynamite-step.ts` |
| [Actors and damage](module-index.md#game-actors-and-damage) | `webgpu/game-spawn.ts`, `webgpu/game-actor.ts` | `damage.ts`, `webgpu/skeleton-spike/` for mesh bones and organs |
| [Blood and gibs](module-index.md#game-blood-and-gibs) | `blood-tuning.ts`, `blood-sim.ts` | `webgpu/game-bleed.ts`, `webgpu/game-gib-spawn.ts` |
| [Levels](module-index.md#game-levels) | `webgpu/level-json.ts`, `webgpu/game-level.ts` | `level-materials/` for textures, panel worker and emitter layouts |
| [Lighting and rendering](module-index.md#game-rendering-and-lighting) | `webgpu/game-graphics.ts`, `webgpu/game-level-lights.ts` | `webgpu/game-dynamic-light.ts`, `webgpu/game-render-controls.ts` |
| [Replay and measurement](module-index.md#game-replay-and-measurement) | `webgpu/game-demo-replay.ts` | `webgpu/game-sim-state.ts`, `webgpu/game-telemetry.ts` |

## Authoring and assets

- `npm run dev:skins` opens the development archive at `/dream-looks.html#archive`
  (`webgpu/dream-review.ts`). [Rooms](../../scripts/character-skin-lab/README.md#rooms-playtest)
  replays archived looks from `public/assets/character-skin-lab/` in the forward
  FPS via `webgpu/game-dream.ts`. Run `npm run context -- character-skins` for
  the path through patrol selection, equipment, pose and projection shaders.
- `/sdf-lab-webgpu.html` uses `webgpu/lab-main.ts`. The separate WebGL lab
  (`/sdf-lab.html`) uses `lab-main.ts` and the `webgl/` renderer and effects.
- Character definitions live in `characters/`. Start with [character authoring](../../AGENTS.md#making-a-character).
  [Asset generators](../../assets-source) and [level tools](../../scripts/levels)
  produce runtime files under [public/assets](../../public/assets).
- [vite.config.ts](../../vite.config.ts) registers development endpoints,
  including the authoring saves in [src/lab/dev-save.ts](../../src/lab/dev-save.ts).
  [Setup](../../README.md#setup) covers optional local assets.

## Historical code

The sprite game and NotBlood simulation were removed in December 2026.
Older plans that proposed keeping a second executable are superseded.
For comparisons, use the [reference guide](../reference/legacy-dynamite-gibbing.md)
or `git show d6d76867b:src/main.ts`. The active FPS has no dependency on that tree.
