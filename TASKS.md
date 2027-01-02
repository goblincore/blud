# Blud — Task Tracker

> **Session start: read this page first.** It is the front page of the task wiki: what is in flight,
> what is next, and where each area's detail lives. Keep it short (under ~120 lines); put detail on
> the area pages under [`docs/tasks/`](docs/tasks/), step-by-step plans in `docs/superpowers/plans/`,
> and hand-offs in `docs/dev-notes/`.
>
> **Latest hand-offs:** [2026-10-08 frame cost: the heavy scenes toward a stable 30 fps](docs/dev-notes/2026-10-08-frame-cost/HANDOFF.md) (branch `claude/quizzical-williams-66ec4e`, PR goblincore/blud#41), [2026-10-05 the axe and the head split](docs/dev-notes/2026-10-04-head-split/HANDOFF.md) (branch `claude/head-cleaving-effect-ef9515`, PR goblincore/blud#31), [2026-10-01 design session — the egg (paused), the Flat's emergence, the game's shape, the retro-CGI look](docs/dev-notes/2026-10-01-design-session-handoff.md) (branch `claude/egg-shader-gooey-transitions-21fb04`, unmerged), [2026-10-01 Night Train ending — control room, egg, sequence system](docs/dev-notes/2026-10-01-night-train-ending-handoff.md) (branch `claude/train-monitor-transition-51f385`, unmerged; plan 4 next), [2026-09-29](docs/dev-notes/2026-09-29-handoff.md) (light layers, Boiler Room
> resize, zombie feet, level-list tier, march-hash on Chrome 154) and [2026-09-30 flail / head damage / wounds](docs/dev-notes/2026-09-30-flail-handoff/HANDOFF.md). Previous: [2026-09-27 Night Train](docs/dev-notes/2026-09-27-night-train-handoff.md).

## In flight / next

- [~] **Organic wounds** (2027-01-02, branch `claude/organic-wounds-851dfd`, not merged). Gun wounds torn with the chainsaw's flaps, each one different; four looks behind `?woundlook=`, off by default. Owner to pick. [Combat and gore](docs/tasks/combat-and-gore.md#organic-wounds-gun-wounds-torn-like-the-saws--2027-01-02)
- [~] **Level performance** (2027-01-02, branch `claude/level-performance-70b3ae`, not merged). The ward's 50 ms stalls as imps came into view are gone; both new levels load 1.2 to 1.4 s sooner; looks unchanged. [Engineering](docs/tasks/engineering.md#level-performance-2027-01-02) · [notes](docs/dev-notes/2027-01-02-level-performance/NOTES.md)
- [~] **The kiln, a big upright imp, and a new fireball for both imps** (2027-01-01, not merged). `/sdf-game.html?level=arena&spawn=kiln`. The thin imp stays and gets clawed hands in place of his cables and burners. Owner look pending; SD textures later. The thin imp now climbs walls and crosses ceilings and drops on the player from there (2027-01-02). [Characters](docs/tasks/characters.md#kiln-the-big-upright-imp-and-the-imps-fireball--first-pass-2027-01-01)
- [~] **Damage marks** (2027-01-01, branch `claude/damage-decals-b95318`): bullet holes, slug craters and blast soot that stay on walls, floors, ceilings and doors. On by default (`?damagemarks=0` off). Built and measured; look good enough for now (owner, 2027-01-01), to iterate later. [Combat and gore](docs/tasks/combat-and-gore.md#damage-marks-bullet-holes-slug-craters-blast-soot--2027-01-01) · [notes](docs/dev-notes/2027-01-01-damage-marks/NOTES.md)
- [~] **Windlass · Iris** · [Four archived takes](assets-source/windlass-kit/README.md#iris-captures) include two with painted backs. [Movement and cannon attack](docs/tasks/characters.md#windlass--iris) remain open.
- [~] **Iron Mauler** · [Eight saved looks and three early studies](assets-source/mauler-kit/README.md) are in the skin lab. [Try the Husk head and alternating claw rake](assets-source/mauler-kit/README.md#husk-motion-study) before settling on a skin or attack. Now tougher, faster and charging (2026-12-31), [playtest pending](docs/tasks/characters.md#iron-mauler--movement-and-attack).
- [~] **Enemies drawn as meshes** (2026-12-31) · [#200](https://github.com/goblincore/blud/pull/200), [#201](https://github.com/goblincore/blud/pull/201). The dead by default (`?corpsemesh=0` off). The living too (`?livemesh=0` off), from 2 in view (`?livecrowd=N`) and switched only while unwatched, except when sawn, or wounded and near. In a recorded fight a frame with 7 or more is about 3 ms cheaper; the whole fight 0.3 to 0.9. Run `npm run context -- body-meshes`. [Rendering](docs/tasks/rendering.md#dead-bodies-are-meshes--2026-12-31-on-by-default)
- [x] **Crowds of wounded enemies, about 3 ms a frame cheaper** (2026-12-29) · [#189](https://github.com/goblincore/blud/pull/189). The march skips bodies that cannot be the nearest; on by default, `?crossbound=0` turns it off. Played and accepted by the owner. [Rendering](docs/tasks/rendering.md) · [notes](docs/dev-notes/2026-12-29-cross-body-bound/NOTES.md)
- [x] **Soldier movement, firing and temperaments** (2026-12-29) · [#187](https://github.com/goblincore/blud/pull/187). A hunched run, recoil with weight, hits that stack into a stumble, new gun deaths, four firing poses, and rush / flank / plant. Up to three fire at once. No enemy sticks at crates or doorways now. Next: a Night Train fight with god mode off, since soldiers hurt far more. Run `npm run context -- soldier`. [Detail](docs/tasks/characters.md#soldier-movement-recoil-stagger-and-deaths--built-2026-12-28-accepted-2026-12-29)
- [ ] **Goblin hand skin.** Revisit knuckle and finger definition through VHS separately from the accepted pistol grip. Compare the shared arms, pistol, pump and machine gun under the same light. Run `npm run context -- goblin-arms` and see [the skin and pose files](docs/architecture/repository-map.md#first-person-weapons-and-wrists).
- [x] **Starter pistol and per-weapon settings** · [#185](https://github.com/goblincore/blud/pull/185). Press 1 in dev to draw the pistol or alternate with the flail. Use `?pistol=1` to start with the pistol. Esc → Weapon settings edits individual slots. Run `npm run context -- weapon-settings`.
- [x] **Machine gun and shared wrists** · [#184](https://github.com/goblincore/blud/pull/184) and [#183](https://github.com/goblincore/blud/pull/183). Press 0 or X in dev for the machine gun. Use `?machinegun=1` to start with it. Esc → Debug controls fire rate and adrenaline.
- [x] **Pump shotgun, slot 2** · [#181](https://github.com/goblincore/blud/pull/181). Press 2 again to swap between the double and pump. Both share the pickup and reserve. The [Reliquary](assets-source/weapons/pump/README.md) is the default pump finish. Use `pumpStyle=plain` for the alternate. Run `npm run context -- pump-shotgun`.
- [x] **Lens and playtest controls** · [#179](https://github.com/goblincore/blud/pull/179) and [#180](https://github.com/goblincore/blud/pull/180). New games use Balanced (64° render, 36° center since 2026-12-31; Detailed center is off by default since 2026-12-29 and starts at 59%). Dream defaults to Claustrophobic. Dynamic remains opt-in with 417 ms in and 539 ms out. Esc also exposes God mode. Run `npm run context -- fov`.
- [x] **Character skins and chaingunner preview** · [#176](https://github.com/goblincore/blud/pull/176) and [#177](https://github.com/goblincore/blud/pull/177). [Levels (dev)](scripts/character-skin-lab/README.md#compare-skins-in-a-level) defaults to Original. SD rework replaces soldier and zombie looks. The [helmeted chaingunner](assets-source/chaingunner-kit/README.md) remains opt-in. Run `npm run context -- character-skins`.
- [~] **Round flesh tunnels** (2027-01-02, branch `claude/hell-beneath-tunnel`) · The Gullet, a test stretch for a Hell Beneath that is the inside of a body ([levels](docs/tasks/levels.md)).
- [~] **Small, tight levels** (2027-01-01, branch `claude/refinery-level`) · The Confinement (new, branch `claude/containment-area`; from Containment Area; owner's play pending), The Lying-In Ward (new, branch `claude/next-tight-level`; from Halls of the Damned) and Toxic Gestation: a Doom layout at half size, recast, with its own materials, grime, painted sludge and set pieces; the muzzle flash now lights rooms. Owner's play pending. See [levels](docs/tasks/levels.md).
- [~] **Corridor 7 mazes, SD surfaces under real light** (2027-01-01, branch `claude/level-select-menu`) · low, tight mazes; SD-painted walls with normal maps, near-black rooms, cold raking lamps; owner's second play pending. Next idea: cave and tube levels. See [levels](docs/tasks/levels.md).
- [~] **Curated Doom sequence, twelve maps** (2026-12-30, branch `claude/freedoom-level-conversion-22aae1`) · `npm run dev:doom-seq`, after `scripts/levels/doom_sequence.sh`. Console layouts with their coloured light, the Mauler among the enemies. Hell Gate has its look pass (flame sky, coloured stone); **N** shows the way when stuck. Owner play-through next. [Levels](docs/tasks/levels.md#curated-doom-sequence-twelve-maps-chained--started-2026-12-30)
- [~] **MAP28 look pass started 2026-11-01** (owner: lava doesn't read, everything feels the same, the flesh room): lava, room moods, red rock, fire walls, and flesh with breathing walls built (`?lava=0`, `?moods=0`, `?hellmat=0`, `?breathe=0`); owner look pending, frame cost not measured. **Keys, gun switches and lifts built and played through by the owner** (`?locks=0` / `?lifts=0`): yellow key, lift, yellow door, red key, gun switch, red door, exit. [Levels](docs/tasks/levels.md). **Monster closets 2026-11-08** (`?closets=0` off): Doom's walk-over closets start shut and open on their line; the first-corner flayers no longer march from door-113 on (12.6 → 0 ms march in s112). Hand-off "Monster closets".
- [~] **MAP28 spike done 2026-11-01, owner playtest pending** (`npm run dev:map28`; regenerate from `doom2.wad` first): it boots and walks with 111 enemies at E1M1's frame times. Bodies break first, not geometry; finer zones gained nothing; a trigger system (gun switches + keys first) is the owner's call. [levels](docs/tasks/levels.md), [hand-off](docs/dev-notes/2026-10-24-sector-levels-handoff.md) "MAP28 spike".
- [x] **Chainsaw, slot 9** · [weapon and bisection #147](https://github.com/goblincore/blud/pull/147) and [cut balance #158](https://github.com/goblincore/blud/pull/158) merged 2026-12-19. Hold across the chest for a quick split. Drag through the torso to cut lengthwise. [Playtest and checks](docs/dev-notes/2026-12-19-chainsaw/NOTES.md) · [remaining work](docs/tasks/combat-and-gore.md#the-chainsaw--designed-2026-12-06)
- [~] **Blood paint: floor blood baked into world-space tiles, phase A done, look accepted** (2026-12-09..11, branch `claude/blood-decals-rework`). Floor landings are painted once into 0.5 m texture tiles with the old stain look (old mask, sizes and wet finish); nothing dries, on floors or walls; flat merged pools accepted (owner, 2026-12-11). Walls and props keep the old stains; ceilings dropped. On by default; `?bloodpaint=0` for the old stains, `__sdfGame.bloodPaint()` for stats. Next: phase B (tile fading, reuse and the budget across a level). [Combat and gore](docs/tasks/combat-and-gore.md#blood-paint-baked-floor-blood--2026-12-09) · [spec](docs/superpowers/specs/2026-12-09-blood-paint-design.md) · [notes](docs/dev-notes/2026-12-09-blood-paint/NOTES.md)
- [~] **Blood mix: baked multi-angle bursts, mist and landing marks, ON BY DEFAULT** (2026-12-07/08, PR goblincore/blud#150, merged 2026-12-08). Each hit plays a baked Blender burst (one of four, seeded per-hit variation, four side angles picked by camera position, 128 px atlases), soft mist and droplets; the burst falls, lands and leaves blood decals. Behind-the-body fixed (it was draw order: the splash now draws in the SDF layer's late scene). `npm run dev:blood`; `?bloodmix=0` / `?surfaceblood=0` turn it off. The decals are reworked as blood paint (next entry). Open: rigid fall, cost, bake polish. [Combat and gore](docs/tasks/combat-and-gore.md#blood-sheets-baked-fluid-flipbooks--2026-12-07) · [handoff](docs/dev-notes/2026-12-07-blood-sheets/HANDOFF.md)
- [~] **Dream look: a full-frame network, research (2026-11-30).** Stable Diffusion over the game's own frames makes pictures no shader or texture could (owner: "awesome"); direction is flesh, rot, horror, decadence, filth. The first small network trained to imitate it (334 pairs, RunPod, $0.36) does NOT keep the look: a smear, nothing invented, and eleven times the upscaler's cost. A 1-step Hyper-SD teacher is 14 times faster with most of the look. A second run on 4,913 E1M1 frames (3,000 places + the owner's recorded run) with a 1-step teacher DOES carry the look in a 0.8 M-weight network (gun becomes a hand, flayed enemies, grime), and a live preview over the running game does 24 to 30 dream frames a second on the M3. A third run graded on a perceptual loss and answering at 512 x 384 is sharp (92 % of the teacher's fine detail; 6 to 10 ms a frame on the M3 in PyTorch). Owner: still "a smeary paint filter rather than hallucinations"; the inventing has to come from the large model. Its 1-step teacher is now 0.2 to 0.8 s a picture on the M3 (a tiny autoencoder; the VAE was over half the time), and without the depth hold it invents far more. That model now runs live over the game in a dev preview, cross-faded, with one dial from re-skinned room to pure invention (1 to 2 pictures a second beside the game). The preview can also split the frame (the `/` key): the dream on the bodies only or on the room only, the other half the game's own, through a new off-unless-asked seam `__sdfGame.bodyDiscs()`. Token merging bought only 11 to 15%; SDXS was tried and deleted (owner prefers SD 1.5's pictures). Next: owner plays it and the split; then speed (Core ML, smaller U-Net, a crop round each body). Newest direction (owner's): the model paints a texture ONCE per dream and the enemy wears it as an ordinary enemy. First test done on the face: SD repaints the soldier's face sheet (38 s a face) and a seam swaps it in, `__sdfGame.setFaceImage()`; seven faces seen on him in the arena. Second round (2026-12-01): wilder faces (looser hold, a grey start, harder prompts), and the red glow taken out of the picture everywhere but his own eyes; ten seen on him. The swap can now move the character's skin colour to go with the face (`{ matchSkin: true }`, off unless asked), so the rest of the head is no longer his own beige. Game code: also `face-skin.ts` and a default-empty skin shift in the spawn's flesh path. Generated skins moved to their own session as a character AUTHORING tool (the model runs on the dev machine only; the game ships predefined skins). For the PLAYABLE dream, a distilled SD 1.5 is planned, not started: cut-down shapes that keep its weights measure about 2x faster on the M3 (3.4x at 256x192, 14 to 15 pictures a second), and `scripts/sdf-demo-views.mjs` turns a recorded run into training views from other cameras: turned at the player's eye or stepped 1.2 to 2.6 m away (2026-12-01), with the game's culls on and the run unchanged (every pass matches the recording frame for frame; the simulation reads the player's own view, the draw the capture camera's). Not built: a visible player body for those views (what it would take, with the goblin: `docs/dev-notes/2026-12-01-free-camera/third-person-player.md`). Game code: the two seams. [Rendering](docs/tasks/rendering.md).
- [~] **Crown wounds and crater-wall POM** (2026-12-03..06, PR goblincore/blud#144). A third round (E: pellet -> slug -> splash) whose crater throws a crown of flesh up and out, past the head's outline; `?crownrule=always|chance|logic`; `?pom=wound&wpom=layered|fibre|pulp|shred` puts torn-meat relief in crater walls and on the flaps. Since 2026-12-06 the crater-wall relief (`layered`) and crowns (the splash round, the `logic` rule) are ON by default (`?pom=off`, `?crown=off` drop them); two reach gaps that cut crown flaps off at the crater grid's cells were fixed. POM for the body's outline: no (a post-hit trace cannot add pixels). Owner: good enough, wants polish (a flap-over-arm glitch still shows). [Rendering](docs/tasks/rendering.md) · [spike notes](docs/dev-notes/2026-12-03-pom-spike/README.md)
- [x] **Generated skins, an authoring tool** (2026-12-01, PR goblincore/blud#142, merged 2026-12-06). Owner on the stills: "those look quite good". Faces now for the butcher, deadeye, flayer, tallow and the zombie (painted over a render of each SDF head, worn as a multiplier, `{ mean: 0.5 }`), and BODY relief painted in four views of the rest body and carried onto the body normal atlas (`__sdfGame.setBodyNormalImage`, no shader change): the butcher's rot skin gets a ribcage on the chest. Body COLOUR too, behind `?bodycolour` (off: shader byte-identical): the painting's colour rides in a second band of the same atlas; the zombie gets an open ribcage, red flayed muscle or a raw belly, the butcher a whole rot skin. It is an authoring tool (the owner: run on his machine, ship predefined skins): `install_skin.py` puts a chosen skin beside the hand-made assets; none is declared yet. SHAPE as suggestions: the relief's strongest swellings become `.blob` lumps (`skin-shape.ts`, checked within 2 mm, previewed with `__sdfGame.setCharacterSource`); at 30 mm the zombie's outline swells into a diseased body (29 to 68 prims, no shader change). Owner: the bumps are not worth it (kept as an off-by-default preview). The base zombie's face made scarier in PAINT: 512 sheets with the nose rotted to a nasal cavity and a lipless grin of teeth, only the red eyes glowing. The zombie now WEARS skullface-1 (owner's pick; `zombie-skullface-face.png`, its registry face); other no-sheet bodies keep the old sheet [Rendering](docs/tasks/rendering.md) · [notes](docs/dev-notes/2026-12-01-generated-skins/README.md)
- [~] **Flesh net: a small neural network shades wounded flesh in the game, proof of concept** (2026-11-28/29, PR goblincore/blud#139). `?fleshnet`, off by default; a blood layer on the body comes with it. Owner: works as a proof of concept, likes the paler flesh and darker wounds; keep it as an option. Its settings-only counterpart is the `pale` flesh look (`?fleshlook=pale`), and the same look written by hand with no network is `?fleshshader` (2026-11-29; `?fleshshader=corpse`, 2026-11-30, adds the network's paler, greyer, matte skin from each body's own colour: 19.8 dB from the network against the plain shader's 12.8): with `pale` it lands as close to the network as the network is to its teacher, and the network costs about 0.6 ms more on a body filling the frame. **Nightmare teachers (2026-11-30):** the same network with other weights, `?fleshnet=wax | porcelain | carapace`, each about 7 minutes to render and train. **Learnt texture on the body: tried with eyes on the zombie's torso and stopped the same day** (owner: it just looks like a texture; placement worked, the view-dependent part did not; code deleted, findings on the area page). Owner's view: most of these effects could be a shader or a texture; the looks themselves are liked. Open: the shared blood layer's cost. [Rendering](docs/tasks/rendering.md).
- [x] **Demo record/replay is deterministic** (2026-11-30; branch `claude/nice-dewdney-9d3787`). Record while playing with
  `?level=…&seed=N&demo=record` (F7 stops and saves); watch it with `?demofile=latest`; scripts replay on a fresh `?demo=replay` page with `__sdfGame.demoReplay(file)`
  or step it frame by frame (`demoReplayOpen/Step/Close`, `scripts/sdf-demo-capture.mjs`). Five causes fixed; 40 s E1M1
  fights replay to the same sim state hash on every frame. Pixels still carry render noise. [Engineering](docs/tasks/engineering.md#recording-and-replaying-a-run--demo-replay-made-deterministic-2026-11-30)
- [~] **Goblin hands** (owner, 2026-10-24..26; branch `claude/character-hand-design-a5dcee`, PR goblincore/blud#75) — the orb hands became bony,
  long-fingered goblin hands: FPV per-job poses (right fist seated on hafts, left flat cradle under the fore-end with the thumb claw out, cupped
  cover pose) via `Grip_` locators and `seatOnBar`; the shotgun reload reworked (pouch beat, over the top, cover-and-shove, lift before the snap),
  clipping measured per frame (<= 9 vertices during the push, 0 at rest). The third-person goblin wears the same hands as kit, lit by the flesh
  shader (`kit-flesh.ts`), and they leave with a shot-off arm (`kitSheds`); kits are parsed once and share geometry across actors. Owner playtest
  2026-11-22: FPV hands fine. Detail: [characters](docs/tasks/characters.md#goblin-refinement-pass-body-kit-weapons-rig-animation--phase-1-body-done-2026-10-01).
  Next: other weapons' grips; idle grip fidgets (needs articulated fingers).
- [ ] **Zombie kit hands** (pulled from PR goblincore/blud#75, owner playtest 2026-11-22): mesh grabber hands on a wrist knob were rejected —
  the fat SDF wrist against a tiny mesh hand reads wrong, the mesh does not match the flesh lighting, and the game felt slower with them. The work
  is in that branch's history (`assets-source/zombie-kit/make_hands.py`, `zombie-kit.gltf`, the wrist knob in `zombie.blob`); a redo also needs the
  skeleton kit's hand piece, the zombie gibs and the body normal map rebuilt against the new wrist.
- [~] **Burn flail and burn death** (2026-11-16; branch `claude/burning-body-effect-optimization-4795c0`): a lit body panic-runs with an arm flail, then dies on an authored burn fall; per-character tiers. Built and tested, **owner look pending**. Next: the fire's render cost. [Combat and gore](docs/tasks/combat-and-gore.md) · [notes](docs/dev-notes/2026-11-16-burn-flail/NOTES.md)
- [~] **Melt death in the game** (2026-11-14; branch `claude/melting-dying-animation-6cffdd`): the lab melt repaired (off-origin, ballooning pool), `beginMelt` on the game actor, slot 8 placeholder melter. Open: the look on the game's zombie (pale), kit/prop, crowd path. [combat and gore](docs/tasks/combat-and-gore.md)
- [~] **Sector levels (Doom E1M1 experiment):** sectors, pools + light, enemies, materials, (2026-10-25, plan 3b) debris on sector floors + exploding barrels, barrel grime pass, emissive screens/light panels part A and B1 (they light the room: baked coloured bounce, cheap coloured lights), two Doom-style teratoma floaters, a start-room goo pit and (2026-10-28) sci-fi split doors that open on approach for the player and enemies, the zone/portal cull + update LOD, level batching (pickups/barrels/casings, `?batch=0`) and (2026-10-29) the shot-frame pass (pellet trace + wound probes fold less, tracer pipelines pre-warmed; E1M1 hit path ~31 → ~12 ms CPU, 2 → 0 shot pipelines; `?shotfix=0`) and the gore-spread pass (first-blood warm at boot, gun gore one tick after the hit; E1M1 first-volley worst frame 30 → 23 ms CPU; `?gorespread=0`) and the meat-pool / seed-band-upload pass (torn meat verified intact after gore spread; `?meatpool=0`, `?seedupload=0`) built; next emitters part B2 (light shafts, dust). Play `npm run dev:doom`. Detail: [levels](docs/tasks/levels.md) "Sector levels" items 5b, 5c.
- [~] **Kit occlusion: flesh under opaque kit cloth is not marched or shaded** (owner, 2026-10-26; branch `claude/intelligent-bose-856348`). Skinned distance twins of cloth/boot/leather kit meshes (`kit-occluder.ts`, `KIT_OCCLUDER_LAYER`) feed pass 1c's occT; the march's tMax clamp is back (the 09-01 "decay" was fog). Bound sits 2 cm in front of the cloth (`KIT_OCCLUDER_INSET`), so flesh clipping through trousers now shows cloth. Arena, 12 zombies: flesh hits −16% (3 m) / −23% (7 m), paired frame delta −2..−4 ms median on a loaded machine. `?kitocc=0` / `__sdfGame.setKitOccluder`, `setKitOccluderInset`, `kitOccluderXray`. Owner look pending.
- [~] **GPU body-normal bake** (owner, 2026-10-24; branch `claude/cpu-bake-performance-2a477d`) — [spec](docs/superpowers/specs/2026-10-24-gpu-body-normal-bake-design.md).
  The CPU bake takes ~17 CPU-minutes for gibbet and more for bigger bodies; the plan is a Dawn-in-Node WebGPU compute bake held to `sdBody`
  by a lavapipe CI job. Step 1 done: the bake is split into `src/lab/sdf-zombie/body-normal-bake/` (CPU backend only) and
  `pack.ts` exports `writePrimRows`; gibbet re-bakes byte-identical. Next: step 2 (kernel, field-parity tests, `gpu-parity` CI job).
  Owner question open: a chamfered BENT prim folds round on the GPU but chamfered in `sdBody` (10 shipped blobs; spec open question 1).
  Step 2 done (2026-10-24): GPU bake field + parity tests + `gpu-parity` CI job. They found the shipped `coneBend` losing f32
  precision on nearly straight bends (up to 0.66 mm); fixed with a Newton polish in both fields, parity 38/38, march-hash
  unchanged; the march source-text golden re-pinned on the owner's OK (CONE_BEND + the joined helpers only)
  ([notes](docs/dev-notes/2026-10-24-gpu-bake-parity/notes.md)).
  Step 3 done (2026-10-25): the bake runs on the GPU by default (gibbet 568 s -> 3.4 s; `--cpu` forces the reference),
  bake parity in CI, all ten maps re-baked on the GPU and committed (gamer's and teratoma's were stale: torso axis moved).
  Left: chamfer + bend (spec question 1); optional CPU worker threads (step 4).

- [~] **Bullet-time hit freakout and thrown bodies through walls** (owner, 2026-11-12; branch `claude/ragdoll-contact-fixes`, draft PR) — [combat and gore](docs/tasks/combat-and-gore.md#bullet-time-hit-freakout-thrown-bodies-through-walls--2026-11-12). The keep-out runaway, the wall-box leak and the body knock are done and tested headless; not played. A thrown corpse now stops at a standing body and knocks it (stagger and root knock). Corpses meet sector wall lines, and an authored fall stopped by a wall or body goes limp instead of thrashing (2026-11-14). Ragdoll corpses that never slept (a quarter of shotgun deaths) now do: 1 of 180 awake at 10 s. Open: the knock's feel and a per-kind weight; one travelling corpse in 180.

- [~] **Damage model: elbow/knee cuts, corpse integrity, no neck stub** (owner, 2026-11-02; branch `claude/character-damage-ragdoll-9ca95f`) — [combat and gore](docs/tasks/combat-and-gore.md#limb-toughness-corpse-integrity-the-neck-stub--2026-11-02). Built and tested; owner look and slider tuning pending.

- [~] **Enemy test arena built 2026-10-23; owner look pending.** `npm run dev:arena` (`/sdf-game.html?level=arena&spawn=<character>`): one big lit room, one enemy 7 m out, god mode, every weapon, infinite ammo. `` ` `` respawns it fresh, `-`/`=` step through the registry's characters, a label names it. `"arena": true` in a level turns this on (`game-arena.ts`, `level-json.ts`); `__sdfGame.arena(step)` for scripts. Input waits for the ~30 s warm-up after boot.

- [~] **Homunculus built 2027-01-01; owner play and its final look pending.** A burning demon skull that drifts, flares, and hurls itself in a straight line; one good shotgun hit breaks it. `?level=arena&spawn=homunculus`, level kind `homunculus`. [Characters](docs/tasks/characters.md#homunculus-the-burning-skull--built-2027-01-01).
- [x] **Imp reworked as a stalker** (2026-12-29, branch `claude/imp-stalker`; played and accepted by the owner): a longer body that runs on all fours, circles, rears up to throw, leaps, and is thrown down by a hard hit. `npm run context -- stalker`. [Characters](docs/tasks/characters.md). Open: wall clinging, open hands.
- [~] **Imp built 2026-10-24, second pass 2026-11-02 (proportions, claw feet, demon skull when shot); owner look pending.** A gaunt fireball-throwing demon on the butcher's digitigrade legs, flesh over a simplified demon skull, burning socket fists; it claws up close and throws overhand at range (`fireball.ts`, `makeImpMind`). `?spawn=imp`. [Characters](docs/tasks/characters.md).

- [~] **Zombie skeleton kit built 2026-11-15; owner look pending.** The bare mesh skeleton is now 19 Blender-built bone pieces (vertebrae under the old cage's own ribs, hip bones with sockets, clavicle and scapula, radius and ulna, femur with head and neck, a foot) in place of surface-nets capsules, at half the vertices; joints hold through the walk. Zombie only. [characters](docs/tasks/characters.md#the-zombies-skeleton-kit-a-believable-bare-skeleton--built-2026-11-15)

- [~] **Tallow fifth pass 2026-11-14, boots and kit budget 2026-11-15; draft PR goblincore/blud#126.** A corpulent walking rendering vat: a 1.3 m wide fat man on stumps in heavy iron boots, his belly hanging to his knees, long gorilla arms grown into industrial cannons, a boiler sunk in his back, a breathing mask strapped into his face, blood wherever metal goes into him, his own mean red-eyed face, and a baked skin of fat rolls and veins. His attack is a VOLLEY: both cannons braced level, four fireballs right and left. Played in the arena 2026-11-15: volley damage lowered, muzzle blasts, recoil and dark bores added; kit 70k triangles. `?spawn=tallow`. [Characters](docs/tasks/characters.md).

- [~] **Cerebrax built 2026-11-08 (boss); owner look pending.** A Spider-Mastermind-style boss: a huge pulsing brain (24 SDF prims; gyri, fissures and veins a baked random-wave normal map) turning in a bone-metal harness on four spider legs (knees poled high, `GaitProfile.kneePole`), a chaingun under its face (`gunner` + `spit`, the juggernaut's sweeping bursts). `?spawn=cerebrax`. Smaller drone variants not started. [Characters](docs/tasks/characters.md).

**The goblin's face moves** (owner, 2026-10-13) — [characters](docs/tasks/characters.md)
- [~] **Built 2026-10-13/14, owner look pending.** A jaw bone with its own hinge (`hinge=0.06` at the lip line), the mouth opening at the
  lip line, 11 jagged teeth with two fangs, and keyed expression clips (neutral, grin, scowl, shout, plus a blink) driving the jaw and the
  generated face sheet. **Task 13 (2026-10-15, owner): all of it lives on the CINEMATIC variant `goblin-cinematic` (bare eyes, no
  sunglasses); the base `goblin` is back to its pre-expression head and cost (`f81e5b10`).** Judged in the lab
  (`?character=goblin-cinematic`, panel section "expression"; `BLOB_EXPR=grin npm run blob:shot -- goblin-cinematic`;
  `scripts/goblin-expression-sheet.sh`). [Notes and the expression sheet](docs/dev-notes/2026-10-13-goblin-expressions/NOTES.md) ·
  [spec](docs/superpowers/specs/2026-10-13-goblin-expressions-design.md) · [plan](docs/superpowers/plans/2026-10-13-goblin-expressions.md).
  **Task 12 (2026-10-15, owner feedback on the sheet):** brighter teeth (light ivory, a faint glow; tooth/gap luma 2.9 -> 9.4 front)
  and per-prim face MORPHS (`morph=<channel>:<terms>` in `.blob`, pure `morph.ts`, applied in `applyRig`; neutral packs bit-identically):
  on the grin the mouth opens as an upturned U, the chin widens ~1 cm a side, the cheeks bunch ([frames](docs/dev-notes/2026-10-13-goblin-expressions/morphs/)).
  Open for the owner: the new grin (the corner knob at 45 degrees, how much chin); the shout's box mouth (gape morphs tried, dropped);
  surprise and sneer; the screen-lab wiring after PRs #46/#47. Cost (the cinematic goblin only, since Task 13): +47 ms a frame on a face close-up in the lab (54 -> 101; the buried teeth and interior are 30 of it), not trimmed; Task 12 added nothing measurable, and skipping the buried mouth at rest would save ~29 ms (sketched, owner's call).
  **Task 14 (2026-10-15, owner): the teeth are MESH** in `goblin-cinematic-kit.wam` (11 sweeps on `skull`/`jaw`; the SDF tooth prims
  are gone); rig-bind `kitFrames` gives a kit's jaw bone the SDF jaw's exact transform (hinge, gape, head). Whiter and sharper (tooth/gap
  luma 10.7 -> 21.5 front), thinner than the SDF pegs read, lower row barely shows in the shout; face close-up cost about -20 to -28 ms at rest and -31 ms on the grin (quiet boots; the machine was noisy). Owner look pending
  ([notes](docs/dev-notes/2026-10-13-goblin-expressions/NOTES.md), [frames](docs/dev-notes/2026-10-13-goblin-expressions/mesh-teeth/)).
  **Task 15 (2026-10-15, owner: the grin "reads more like surprise"): the grin smiles with its EYES.** A `squint` channel (the sheet's
  eye gets an arched cheek lid; browDown lowers a heavy inward-slanted upper lid), face-block `morph <tag>` lines (cheeks rise 5-9 mm,
  the brow ridge drops), the grin's jaw down to 0.12 rad with a wider mouth (lower lip 0.072 -> 0.104 m); new `smile` and `surprise`
  clips. Grin eye 24% of neutral. Owner look pending ([clip and frames](docs/dev-notes/2026-10-13-goblin-expressions/smile/)).
  **Task 16 (2026-10-15): the brow ridge moves; the grin's knob and cheek ball melt.** One-sided morphs (`browDown+`/`browDown-`) and
  `blend*k`; the ridge knits into a V (19 mm of travel by the nose between surprise and scowl); the dark crease lines were the skin
  noise's rest anchor (fixed: `morphedRest`); the jaw's own noise seam at a gape is open. Teeth (Part A) moved to a Blender task.
  Owner look pending ([clip and frames](docs/dev-notes/2026-10-13-goblin-expressions/polish/)).
  **Task 19 (2026-10-15, owner): an `evil-grin` clip beside the unchanged `grin`**: a `furrow` channel (painted creases, inner-brow bulges, a deeper brow V); scowl gets it too. Owner look pending ([clip and stills](docs/dev-notes/2026-10-13-goblin-expressions/evil-grin/)).
  **Task 20 (2026-10-16, owner: the grin's dark gap, "too chipmunky", "push the evil grin further")**: two big rows of teeth (8+8,
  generated headless in Blender), the grin opens with the lips (0.072 rad; dark 0.48 -> 0.21 of the opening), less puff and half the
  squash, and the evil grin gets a lopsided `sneer`, a deeper furrow with softer paint and thinner eyes. Owner look pending
  ([clip and stills](docs/dev-notes/2026-10-13-goblin-expressions/teeth-rows/)).

**The Flat's room in the engine** (owner, 2026-10-11) — [levels](docs/tasks/levels.md) (4o)
- [~] **Slice 1 built 2026-10-11 (the owner liked it); the Giger iMac built the same day, owner look pending** (alpha-blended shell; the WGSL shell is a later spike). A walkable `?level=flat`: the last-stage room from the
  look-dev (stone shell, Giger layer, hero props, the iMac) through the Blender level route, grown into a small apartment (2026-10-11): an arched entry hall with the front door, and a bathroom with a white claw-foot tub, toilet, sink and a dark-glass mirror; 50 draws, about 423k triangles, about 9 to 10 ms a frame measured (cheaper than a Night Train carriage; no pass needed).
  [Notes and the engine-vs-look-dev sheet](docs/dev-notes/2026-10-11-flat-room/NOTES.md). Owed: the shell's depth and veins, the bone/spine/radiator look, an optimisation pass. [Spec](docs/superpowers/specs/2026-10-11-flat-room-design.md)
  (branch `claude/flat-room`). The goblin to human height (1.70 m) is built, owner look pending ([notes](docs/dev-notes/2026-10-11-goblin-human-height/NOTES.md), [characters](docs/tasks/characters.md)).

**Frame cost: the heavy scenes at a stable 30 fps** (owner's goal, 2026-10-08) — [rendering](docs/tasks/rendering.md)
- [x] **The march's clean-body fast path is on by default, walk only** (2026-11-09, owner's call; branch
  `claude/march-lean-walk-40ed5e`, not merged; [notes](docs/dev-notes/2026-11-09-march-lean-walk/NOTES.md)). The
  same picture to the bit; the march pass −15 % on a clean close-up and a 12-zombie crowd, +1.9 % on a wounded
  close-up, 3 s more cold compile. `?leanwalk=0` turns it off. The march golden snapshot was re-recorded; the
  `march-hash` pins are stale on Chrome 157 (not re-pinned). Next: the same choice per sample on wounded bodies.
- [~] **Wounded mobs: the crater grid and two shading shortcuts are the default (2026-11-12, owner's call; PR 123).** The crater grid (128 exact wounds a body), `?ngwound=8` (no four-tap normal near wounds; follows a soldier's ragged craters) and `?probelean` (cheaper AO and scatter probes). Heavy mob's whole frame 61 to 78 ms before, 49 to 53 after (one noisy run). `?woundgrid=0&ngwound=0&probelean=0` restores the old text. No GPU gate re-taken; open items in [rendering](docs/tasks/rendering.md).

- [~] **Measured and ranked 2026-10-08; two changes built (PR goblincore/blud#41), owner look pending.** The whole
  frame attributed on six scenes ([notes](docs/dev-notes/2026-10-08-frame-cost/NOTES.md), driver
  `scripts/frame-cost.mjs`). Built: (1) the held weapons and the arms shade the lights near the eye, not the level's
  69 (Night Train −2.5 to −6.1 ms a frame; the hitch on entering a carriage halved; `?nearlights=0` is the A/B);
  (2) the exact wound reach is the default (a switch that shipped off: −3 ms on a body with 32 wounds, −6 ms on a
  chopped, split close-up, the picture the same to the bit). **With PR 43's quad dispatch merged in, the three heavy
  scenes are under 33.3 ms with margin:** Boiler Room after a fight 37.6 → 28.5 ms, the bare arena after a fight
  37.4 → 24.8 ms, the chopped and split close-up 38.5 → 23.3 ms. Left for margin and smoothness: the props and kit
  on their room's lights, a doorway test so other carriages are not drawn, the first shot's pipeline hitch.

**Explosions: the blast reads in the room and reaches the body** — [combat and gore](docs/tasks/combat-and-gore.md)
- [~] **Explosion pass built; owner playtest pending.** `?blastfx=depth,front,timing` (`none` = old): the refraction is
  gated on scene depth, fire licks reach the gib radius by the swap, the core lights on the hit frame.

**Player melee: spike flail** (branch `claude/melee-weapon-design-7d1423`, PR #22) — [combat and gore](docs/tasks/combat-and-gore.md)
- [~] **Flail v1.5b built; owner playtest pending.** Torn, splayed, wet-red lips on flail wounds; gun wounds get the
  wet red lip; flying flesh bits built but OFF by default. Queued: billboard flesh, red matter strings, an
  optimization pass (torn-wound cost, first-swing hitch, grey gib-blur smears). Gate `scripts/flail-gate.mjs`.
- [~] **Melee head damage model v2 built; owner playtest pending** — regions, 3D eyes that pop, brain gib, jelly
  wobble, the skull deforms with the flesh. Gate `scripts/head-damage-gate.mjs`.
- [~] **The gun and the zombie's head, redefined 2026-10-07; owner playtest pending** (branch `claude/sculpt-skull-2`).
  Ordinary rounds leave ordinary wounds; a slug aimed precisely (the crosshair within 3.3 cm of the head's centre) from
  no farther than 5 m splits the head as the axe does, both halves; the slug that takes the head off pops it (it swells
  for 0.12 s and bursts, the skull thrown as pieces); any slug from that range on a split head pops it.
  The slug head burst of 2026-10-02 (the "opening") is off, behind `burstTune({ opening: true })`. Gate
  `scripts/head-burst-gate.mjs`. [Notes and the before/after sheet](docs/dev-notes/2026-10-07-sculpt-skull-2/NOTES.md) ·
  [the opening's spec](docs/superpowers/specs/2026-10-02-slug-head-burst-design.md).

**Cut wounds** — [combat and gore](docs/tasks/combat-and-gore.md)
- [~] **Cut wounds M1 built 2026-10-04; owner playtested** — a cut wound shape, the rod (weapon slot 6), 32 wounds with merging.
  Owner: "more excessive", so longer, wider, ragged cuts landed 2026-10-04. Their cost, investigated 2026-10-06: about 4 to 5 ms for three chops, not +22 ([notes](docs/dev-notes/2026-10-06-cut-cost/NOTES.md)); next for wound cost is organs to mesh (owner). M2 is the head split (next line).
  Gate `scripts/cut-wound-gate.mjs` (33 checks). [Notes](docs/dev-notes/2026-10-03-cut-wounds/NOTES.md) · [handoff](docs/dev-notes/2026-10-03-cut-wounds/HANDOFF.md).
- [~] **The axe (slot 7) and the head split built 2026-10-05; owner playtested; PR goblincore/blud#31** (branch
  `claude/head-cleaving-effect-ef9515`) — a chop opens a zombie's head on a hinge: a wide crack, then split wide and alive, then
  the kill. The halves wobble; the skull cracks, then splits. The wet film under the flashlight is the owner's pick (C, the boldest, 2026-10-06).
  Debt: an open head costs about +4.4 ms at 0.6 m after a first cost pass and the cut-cost pass under it (2026-10-06, branch `claude/open-head-cost`: [notes](docs/dev-notes/2026-10-06-open-head-cost/NOTES.md); +6 to +8 ms before). Gates `scripts/head-split-gate.mjs` (111 checks, 2026-10-07), `scripts/axe-gate.mjs` (29).
  **The anatomical skull is too small in the head (2026-10-07, branch `claude/anatomical-skull-fit`):** four fits that read the flesh are behind `?skullfit=affine|mid|snug|tight`. [Look sheets and tables](docs/dev-notes/2026-10-07-anatomical-skull-fit/NOTES.md).
  **On the anatomical skull (2026-10-06, branch `claude/split-anatomical-skull`):** split plates have their own material, shots break them where they are drawn (bone standing in the open gap included), the gate runs on it and reads their pixels. Owner to decide: retune how far the bone opens ([sheets and notes](docs/dev-notes/2026-10-06-split-anatomical-skull/NOTES.md)).
  [Spec](docs/superpowers/specs/2026-10-04-axe-and-head-split-design.md) (section 10) · [handoff](docs/dev-notes/2026-10-04-head-split/HANDOFF.md) · [notes](docs/dev-notes/2026-10-04-head-split/NOTES.md).
- [~] **The sculpted skull, `full`, is the default skull since 2026-10-07 (owner's pick); the anatomical skull is opt-in** (branch `claude/sculpt-skull-2`).
  No parameter draws the sculpted skull's second sculpt and second paint; `?skull=anatomical` the 14 plates; `?sculpt=classic` the first look. Both looks are pinned by hash; the four capture gates run on the new default (head-split 111 checks, head-burst 130, axe 29, cut-wound 33).
  The eight humanoids with no skull-shaped head bone (the cultist among them) draw the anatomical skull by default, each fitted to its own flesh with the eyes in the fitted orbits (2026-10-07). For the owner: the three schoolgirls' skulls sit 2 to 7 cm above their cartoon faces; and 1 cm against 5 mm for the head's mesh.
  [Notes, the cast sheet and the cell pair](docs/dev-notes/2026-10-07-sculpt-skull-2/NOTES.md).
  The light gate's "skull glows in the dark" check failed on it (1.56x against 1.5x) and was re-derived to 2.0 (2026-10-08): the low head lip and the paler paint moved the ratio, the bone's dark-room response did not change. For the owner: the skull is easier to see in a dark carriage than it was. [The before/after pair and the numbers](docs/dev-notes/2026-10-08-skull-dark-gate/NOTES.md).

**Organs as mesh** — [rendering](docs/tasks/rendering.md)
- [x] **Built 2026-10-06; the owner picked the `wet` look 2026-10-07; merged 2026-10-07 (PR 34).** On the mesh skeleton a zombie's organs are segment meshes, drawn
  only where a wound reaches them; the body packs no inside-flesh row, so the march never calls `applyBones` (0
  evaluations a frame against 869,688 on three torso chops; about 1 to 1.5 ms back at 0.9 m). `?organs=sdf` is the A/B.
  The frame is GPU-bound (CPU about 4 ms); organs were about 1 ms of it. [Sheets](docs/dev-notes/2026-10-06-organs-mesh/look/).
  Gate `scripts/organs-mesh-gate.mjs` (32 checks). [Spec](docs/superpowers/specs/2026-10-06-organs-mesh-design.md) ·
  [notes](docs/dev-notes/2026-10-06-organs-mesh/NOTES.md).
- [x] **Low-poly organs, built 2026-10-07; the owner picked the detail strength as shipped; merged 2026-10-07
  (PR 37).** Each organ prim is a swept tube (analytic normals): the zombie's organs are 528
  vertices / 1,024 triangles against 4,038 / 8,084, with the same silhouette (0.965 of the extraction's pixels). The
  haustra and wrinkles are a bump in the organ shader over the tube's own coordinate; the crease between loops is a
  baked shade. No frame-time change was measured (+0.62 ms, IQR -0.25 to 1.35): this is tidiness and room for more
  organs. Gate: 37 checks. [Sheets](docs/dev-notes/2026-10-07-organs-lowpoly/look/) ·
  [notes](docs/dev-notes/2026-10-07-organs-lowpoly/NOTES.md).

**Night Train (level 1)** — [levels](docs/tasks/levels.md) (items 4a–4k)
- [x] **Body lighting settled** (owner, 2026-09-28): LIGHT LAYERS panel (`light-layers.ts`) — every body-lighting
  change since the melee branch behind a live switch. Default = the owner's pick: the list on; with the torch lit,
  the old per-pixel beam under the list; S-curve off. `?layers=none` is the melee look. [Hand-off](docs/dev-notes/2026-09-28-light-layers/notes.md).
- [x] **Boiler Room resize to 8 × 28 m** (2026-09-28): kit, level, gates, look sheet, cost — all PASS; +60 draws /
  +6.7 ms art, beacons +1.05 ms. [Notes + sheets](docs/dev-notes/2026-09-28-boiler-resize/notes.md). **Owner calls, done 2026-09-29** ([notes + sheets](docs/dev-notes/2026-09-29-boiler-calls/notes.md)): second tube row (8 tubes;
  only 4 cast shadows — WebGPU's 16-texture limit), `DISCO.count` 144, and a `beaconTorch` look switch for beacon
  weight on torch-lit bodies (**2.5, owner's pick**). Frame cost of the extra
  spots not yet measured (needs a quiet machine).
- [ ] **Optimisation (owner 2026-09-29, in progress):** DONE — tube shadow maps 256²; every tube's omni spill list-only
  (−3 ms Boiler Room); the Boiler Room's second tube row list-only (+2 ms, not +10); the cost harness can now measure
  live tube shadows (`LIGHT_GATE_TUBE_SHADOW=1`). **Finding: the static/dynamic tube-shadow bake would save <1 ms — dropped.**
  Level materials on the shared list, cheap tier: **default ON (owner: no visible difference in play), ~free; `?levellist=0` opts out** ([notes](docs/dev-notes/2026-09-29-level-list/notes.md)). Left: retire paths the chosen look leaves unused
  (needs owner sign-off on the look). Numbers: [optimisation-strategies.md](docs/dev-notes/2026-09-28-light-layers/optimisation-strategies.md).
- [x] **Zombies float — fixed with real feet** (owner, 2026-09-29): the model stopped 0.199 m above the floor (legs too
  short for the hip, no foot bone). Thigh 0.46 / shin 0.50 and a foot bone with heel + sole: lowest point 0.004 m,
  height unchanged. [Notes + turntable](docs/dev-notes/2026-09-29-zombie-feet/notes.md). **Open:** feet a little
  small (~0.19 m; foot `len`), the walk with longer legs not yet judged in play; kit characters (soldier 0.10,
  juggernaut 0.11) assumed hidden by boots — verify.
- [~] **The screen emergence, lab spike: built 2026-10-11, owner look pending (PR goblincore/blud#47, stacked on #46).** The egg out of the monitor as a scrubbable lab page, `/sdf-screen-lab.html` (the goblin cross-legged at his CRT on the Flat's kotatsu; the screen goes fluid, an egg just taller than the glass pushes ~0.45 m out, tears with a wet lip, strands and drips, slumps onto the keyboard, the goblin leans back and then sits up to look at it, the sheet heals): [spec](docs/superpowers/specs/2026-10-11-screen-emergence-lab-spike-design.md) · [plan](docs/superpowers/plans/2026-10-11-screen-emergence-lab-spike.md) · [notes + sheet](docs/dev-notes/2026-10-11-screen-emergence/NOTES.md). `npm run emergence:check`. Includes the goblin's home clothes as SDF cloth (`goblin-home.blob`). Look round 1 in progress ([plan](docs/superpowers/plans/2026-10-12-screen-emergence-look-round-1.md); Tasks A to F done: the membrane and the lip are wet organ flesh and the goo is the same stuff; 2026-10-14: the goblin's cues derive from the egg's events, a beat after them, with a 15 fps body (`?fps=0` smooth); owner look pending). Then the two-scene seam and the train hookup, or the early-stage Flat.
- [~] **The egg emerges in the Flat (in the game): built 2026-10-18, owner look pending (stacked on #47).** `/sdf-game.html?level=flat-early&emergence=1&res=320` plays the screen emergence in the real Flat: the kotatsu with a CRT, keyboard and lamp (no Giger iMac: the new `flat-early` level), the cinematic goblin in his home clothes with his expressions and teeth, five cuts inside the room, then the player takes over at the cushion. A `320` res rung; the pass, set and goblin puppet shared with the lab page. Owner look 2026-10-18: the white fuzz round him was his rim light (off in the game, more fill). [spec](docs/superpowers/specs/2026-10-16-emergence-in-the-flat-design.md) · [plan](docs/superpowers/plans/2026-10-16-emergence-in-the-flat.md) · [notes + sheet](docs/dev-notes/2026-10-16-emergence-in-the-flat/NOTES.md). `npm run flat-emergence:check`. Open: the goblin is dark from behind, flashlight at the hand-off, GPU cost in the Flat unmeasured, deferred mode untested. Not built: the Night Train hookup.
- [ ] **Ending: the control room, the egg, the montage** (owner, 2026-09-30, scope B) — [spec](docs/superpowers/specs/2026-09-30-night-train-egg-ending-design.md) · [blockout](docs/dev-notes/2026-09-30-egg-ending/). The cab becomes an 8 × 10 m control room with a nested, alive egg (red veiny outer, milky spotted inner, soft silhouette); contact starts a ~30 s abstract montage (jump cuts, the train seen as a sperm), then black and a title card. The Flat and the pull-back stay later. **Plans 1 (room), 2 (egg pass) and 3 (sequence system) built.** Egg look rework approved 2026-10-01 ([spec](docs/superpowers/specs/2026-10-01-egg-candled-caul-design.md)): a candled egg in a torn caul of wet flesh. The egg is **paused** (owner thinking). **In design (drafts awaiting the owner, 2026-10-01):** the Flat set and the screen emergence ([spec](docs/superpowers/specs/2026-10-01-flat-screen-emergence-design.md), [animatic](docs/dev-notes/2026-10-01-flat-emergence-lookdev/)), then goblin animation and the playable Flat; a [design statement](docs/game/design-statement-draft.md) for vision draft 4. **The room** ([look-dev](docs/dev-notes/2026-10-01-flat-room-lookdev/), 2026-10-01): castle stone for the bones, Giger's industrial decay for the veins, otaku cute for the stuff, and the machine's last stage as a "Giger iMac". **Goblin refinement pass**: phase 1 (body) done (owner-approved 2026-10-01); body grain (the face's texture on the body) done, reworked 2026-10-02 to one small octave of pitted relief after the owner saw big pixels ([spec](docs/superpowers/specs/2026-10-02-body-grain-design.md)); **armour (phase 2) built 2026-10-02, awaiting the owner's final look** ([spec](docs/superpowers/specs/2026-10-02-goblin-armour-design.md), [notes](docs/dev-notes/2026-10-02-goblin-armour/notes.md)); **held weapons, thin shotgun pass done 2026-10-02** ([notes](docs/dev-notes/2026-10-02-goblin-shotgun/notes.md)); **in-game gait (phase 4a) built 2026-10-02, awaiting the owner's look in motion** ([spec](docs/superpowers/specs/2026-10-02-goblin-gait-design.md), [notes](docs/dev-notes/2026-10-02-goblin-gait/notes.md)); **the Flat's poses (phase 4b first slice: pose layer, type, recoil, sit, stand, jolt) built 2026-10-03, awaiting the owner's look** ([spec](docs/superpowers/specs/2026-10-03-goblin-pose-layer-design.md), [notes](docs/dev-notes/2026-10-03-goblin-poses/notes.md)); next the vest and shorts, `reach`, game wiring, more weapons ([spec](docs/superpowers/specs/2026-10-01-goblin-refinement-design.md), [tasks](docs/tasks/characters.md)).
- [ ] Check the beacon sweeps read on bodies under the owner's default; explain the light gate's `?lightlist=0` gib
  reading (0.296 vs 0.163 earlier, passes).
- [x] **Optimisation pass** (owner), rounds 1–2: the frame was CPU-bound on draw calls. Static
  batching of the art (`batchArt`), the bone-exposure cull (unwounded enemies draw only their eyes)
  and instanced bone meshes took third class from ~440 to ~300 draws; bones + eyes ~3 draws; art
  +61..+164 draws / +3..+6 ms (budget +200 / +12 ms). The tube cones (shadowed spots) cost ~4–9 ms
  per carriage; part 3's shared light list is where that is won back.
- [~] **Part 3: haze + volumetric light, folded with hybrid lighting** — one shared light list with
  shadows read by the level shaders and the SDF march. **Plan 1 is done and merged to local main
  (owner: the pale baseline is fine; gibs have no fresnel)** ([dev note](docs/dev-notes/2026-09-27-shared-light-list/notes.md), A/B pairs inside):
  bodies, crowds, bones and gibs each light from their own 4 picks (`?lightlist=0` = the old key).
  Cost +0.0..0.4 ms against a +1.5 ms budget. The self-shadow was rejected (ships off). Open: tube
  shadow maps at 256² (indistinguishable, no saving — owner call), deleting the old path
  (`?lightlist=0`), then plan 2 (level materials on the list) — see [rendering](docs/tasks/rendering.md).
- [x] **Boiler Room emergency beacons** (4j): two red sweeping ceiling beacons with hard shadows come
  on as the strobe ends; +0.75 ms frame / +1.12 ms GPU ([dev note + sheet](docs/dev-notes/2026-09-27-boiler-room-beacons/notes.md)).
  Owner look pending: a body in the beam blows out flat red (tone the beacon down on bodies?).
- [x] **Boiler Room disco ball** (4k): mirror tiles and 96 stars sweeping the room, white at the party,
  flashing with the strobe, red pulses as the beacons pass the ball; ~0 ms ([dev note + sheet](docs/dev-notes/2026-09-27-disco-ball/notes.md)).
- [ ] Keys + locked doors (coloured placeholders); encounters (wake-up triggers), the Stoker.
- [ ] Owner tuning: lightning (rate, peak, rim, grade), lamp moods, game-loop defaults.

**Elsewhere** (see the area pages for the full lists)
- [x] **Playtest fixes** (2026-10-02, branch `claude/shotgun-flail-weapon-bugs-4626b5`): the double-shotgun reload plays again on finite levels (two ammo initialisers raced; `resolveInfiniteAmmo`); flail hits no longer pull the torso off the thighs (stagger root offset now carries the hip sockets); zombie arms can no longer pass through the head (verlet `headKeepOut` in `rig.ts`) or the torso (per-ellipsoid `torsoGuards`, unarmed profiles only via `wantsTorsoGuards`; found after the hip fix let the lower torso slide into the upper arm on angled hits); the shotgun fires per-barrel flame jets (`muzzle-flash.ts`, `game-muzzle-flash.ts`) with a visible-but-modest recoil (`RECOIL`; double shot ~4 cm / ~8 deg, kept low because a high muzzle hides the wounds; hands ride the kick via `recoil-carry.ts`). The bare ring now reloads for people (unlimited reserve, two-shell magazine); automated browsers and `?ammo=unlimited` keep the no-reload default. Owner-confirmed on the flash; recoil strength is a tuning knob in `RECOIL`.
- [~] **Grenade launcher** (2026-09-29): owner accepted the original M79-inspired gothic FPV model, fire/recoil and break-action reload with forestock grip (`?launcher=1` / slot 4). Next pass: arcing projectile, bounces, explosive/fragment damage and embedding in fleshy actors. [Source, controls and gates](docs/dev-notes/2026-09-29-grenade-launcher/notes.md).
- [ ] Characters: the **Warbull** (cyber-minotaur: rockets, charge, disarm; second draft from the owner's reference plate) is in the arena, awaiting a local WAM kit build and playtest; the **Juggernaut** is playable
  (arena; owner playtest: works), armour aesthetic pass next;
  Grenadier variant deferred; cultist perf pass and cloth feel (paused), the **bride is shelved** (2026-09-30; engine fixes merged, game-LOD work on branch `claude/bride-game-lod`) —
  [characters](docs/tasks/characters.md).
- [ ] Rendering: merged crowd march, baked mesh LOD, corpse bake for every character, early-Z stage 1 behind `?earlyz=1` (owner look pending) —
  [rendering](docs/tasks/rendering.md); the 0.25 march + checker work and telemetry v3 live in
  [combat and gore](docs/tasks/combat-and-gore.md) (older sections mixed topics).
- [ ] Engineering: the rest of the `game-main.ts` decomposition (`tick`, `setDrawFn`, `spawnEnemy`) —
  [engineering](docs/tasks/engineering.md).

## The wiki

| Page | What it covers | Open |
| --- | --- | --- |
| [Levels and game flow](docs/tasks/levels.md) | Night Train, the Wake, the Void and menu, level format, game design. | 8 open, 2 in progress |
| [Characters](docs/tasks/characters.md) | SDF characters: authoring, prims, the roster, blends. | 19 open, 1 in progress |
| [Combat, weapons and gore](docs/tasks/combat-and-gore.md) | Weapons, gibs, blood, burning, decapitation, shot visuals, the viewmodel. | 30 open, 8 in progress |
| [Rendering and performance](docs/tasks/rendering.md) | The march, temporal work, the upscaler, post, perf sessions. | 11 open, 1 in progress |
| [Gather dispatch R1 (history)](docs/tasks/rendering-gather-r1.md) | The probe-gather dispatch work of 2026-09-10 and its measurements. | 3 open, 0 in progress |
| [Engineering and process](docs/tasks/engineering.md) | Tests, harnesses, the game-main decomposition, tooling, process notes. | 7 open, 0 in progress |
| [Backlog and roadmap](docs/tasks/backlog.md) | SDF experiments and follow-ups. | X-series |

Area pages keep their sections verbatim from the old single-file board (split 2026-09-26), dated,
newest near the top. When an area page grows past ~1,000 lines, move its finished sections to a
dated history page beside it (as [Gather dispatch R1](docs/tasks/rendering-gather-r1.md) was).

---

## Source navigation

The [repository map](docs/architecture/repository-map.md) traces a frame through
the FPS. The [module index](docs/architecture/module-index.md) lists each owner.
The original port was removed. See the [dynamite and gibbing reference](docs/reference/legacy-dynamite-gibbing.md)
for historical comparisons.

## Legend

| Mark | Meaning | | Prefix | Scope |
|------|---------|---|--------|-------|
| `[ ]` | todo | | `M<n>` | milestone |
| `[~]` | in progress | | `A<n>` | asset pipeline |
| `[x]` | done | | `R<n>` | research / reference |
| `[-]` | deferred | | `F<n>` | feel / physics tuning |
| `[!]` | blocked | | `P<n>` | process / tooling |

Subtasks use `.N`: `A5.1`, `F1.gibs`.

---
