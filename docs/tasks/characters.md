# Characters

SDF characters: authoring, prims, the roster, blends. Part of the task wiki: [TASKS.md](../../TASKS.md) is the front page. Sections are newest-first where dated; each keeps its own history.

## Floater attack and who wakes — built 2027-01-01, to playtest

Owner: floaters "take forever to start attacking", "its unclear when it will happen"; soldiers "a couple rooms over will rush in".
Measure both with [floater-wake-check.mjs](../../scripts/floater-wake-check.mjs) (`floater`, `rooms`).

- [x] **The teratoma fires at once** (`webgpu/floater-attack.ts`). First sight to first shot, player standing still: 9.5 m 6.0 → 0.9 s,
  8 m 4.7 → 0.9, 6 m 1.5 → 0.9, 4 m 2.1 → 0.9. It had to drift inside the shared 6 m firing lane first. One shot at a time now, about
  every 3 s at 6 m, on its own staggered turn.
- [x] **Every shot is announced** for 0.9 s: the body swells (`morph=swell:` in `teratoma.blob`) and a fire grows in the mouth and eye and
  lights the room (`webgpu/spit-fire.ts`). Six pellets of one shell, a slug or a blast in the wind-up stop the shot.
- [x] The fireball flickers, smears a vertical line and leaves a burn-in trail, like an old camera (`webgpu/ccd-glow.ts`; owner's idea).
- [x] **Enemies sleep until it concerns them** (`WAKE` in `webgpu/encounter-director.ts`, rooms walked in `webgpu/room-reach.ts`). Gunfire and
  other enemies' alerts reach the same room and the one joined to it by an open way; sight and being hurt wake at any time. In the ring,
  3 bodies two rooms away used to wake to gunfire; now none do. Woken ones still chase. An opening closet wakes those inside.
- [x] Idle bodies out of sight and more than a room away are not stepped on room levels either (`webgpu/game-zone-cull.ts`; `?cull=0` off).
- [ ] Playtest: is 0.9 s enough to dodge at 4 m, is the pace right with several floaters, does the swell read in a dark room.
- [ ] See a sealed teleport group wake to gunfire in a level that has one (tested in the director only).

## Windlass · Iris

- [x] Archive [four Iris takes](../../assets-source/windlass-kit/README.md#iris-captures) on the playable base. Hub and Rib keep both rear cameras. The head follows the gait so the slit faces forward.
- [ ] Refine the stride and shoulder weight with the cannon attached. Check the eye line and arm clearance from the front, side and rear in motion.
- [ ] Decide how the cannon attacks and animate it. The current short hook deals melee damage only.

## Iron Mauler · movement and attack

2026-12-27 · The owner likes the range of designs and has enough generations for now.
Start with the [contact sheet and replay controls](../../assets-source/mauler-kit/README.md).

- [x] Archive eight Iron projections plus the original Tusk, Barb and Flayed. Preserve both rest bodies.
- [x] Start with the 07:47 Husk capture. [Refit the skull and jaw](../../assets-source/mauler-kit/README.md#husk-motion-study) while keeping the original projection, skeleton, hands and other heads available.
- [x] Give both Maulers a low, gorilla-like run at 1.92 m/s. Each hand braces opposite the planted foot in [motion/mauler.ts](../../src/lab/sdf-zombie/motion/mauler.ts). [Rig tests](../../src/lab/sdf-zombie/mauler-motion.test.ts) cover slip, reach and both wrists at 30 and 60 Hz.
- [x] Try the [VHS chase](http://127.0.0.1:5581/sdf-game.html?dream=1&dreamSolo=1&dreamMauler=1&room=1&god=1&vhs=on&dreamSlow=0&dreamLook=mauler-iron-husk&frozen=1&dreamChase=1) with the [limb shutter](../../src/lab/sdf-zombie/webgpu/mauler-shutter.ts). Compare with `&maulerShutter=0`.
- [x] Carry the run into alternating claw rakes. The Mauler tracks the player while winding up and commits to a straight final stride. [Chase tests](../../src/lab/sdf-zombie/mauler-motion.test.ts) cover contact at 30, 60 and 120 Hz, sidesteps and retreats. [Mind tests](../../src/lab/sdf-zombie/webgpu/enemy-mind.test.ts) cover lost sight, severed claws and damage timing.
- [x] Keep Husk's SD front and add [ImageGen rear and side views](../../assets-source/mauler-kit/README.md#husk-motion-study) at 224 × 224 on replay. Wrap the exposed chest from the original shoulder. Remove the inset wrist and skull hardware from Husk, including the painted rear cuff.
- [x] Make him a threat (2026-12-31; owner: "too weak and slow", "too easy to kill"). Three point-blank doubles to kill (`toughness`), a 4 m/s hunt (`hunt`), and a straight 7.5 m/s charge from 3.4 to 9 m: 0.55 s coil, 30 damage, 1.4 s stun on a wall, cancelled by a heavy hit or a lost leg; a ledge stops him (`MAULER_CHARGE` in [charge.ts](../../src/lab/sdf-zombie/charge.ts)). Longer planted strides carry it ([sprint-step.ts](../../src/lab/sdf-zombie/motion/sprint-step.ts)). Try it with `?level=arena&spawn=mauler-iron`.
- [ ] Playtest the charge and hunt: can the coil be read in time, is three doubles right, does he crowd a corridor.
- [ ] Playtest the wind-up and recovery from the front and three-quarter view. Judge the 1.38 m reach and 18 damage against a near miss. Check projection stretch around the forehead and elbow at close range. No attack or skin is final.
- [ ] If testing a bite, articulate the jaw first. The Iron jaw flesh, teeth and brace currently ride the skull. Check the hoses and projected mouth through the full motion. Compare the unpainted body with Grin, Fly, Snarl and Husk in Sprite and Lit.

## Soldier movement, recoil, stagger and deaths — built 2026-12-28, accepted 2026-12-29

[Spec](../superpowers/specs/2026-12-28-soldier-fluidity-design.md). `MotionProfile.agile`, the soldier only; the juggernaut,
chaingunner, warbull and the brain's other gunners keep their old movement. Owner: the stock kit is to be deprecated, so judge the
reworked soldier (the default; `&enemySkins=original` for the stock one). Same profile, same motion.

- [x] **Movement**: velocity steering, walk 1.9 and run 3.1 m/s, long planted steps, hips and shoulders read off the feet
  (`motion/agile.ts`, `soldier-footwork.ts`, `soldier-pace.ts`). Longer moves he commits to (`soldier-brain.ts`).
- [x] **Recoil**: critically damped per part, arm first and hips last (`motion/gun-recoil.ts`). The upper body is held to its
  pose unless he is hit, staggered or burning, so the loose wobble is left to those.
- [x] Seen side-on in the arena on the stock and Salvage kits. Not yet looked at: the Undead kit (Face 4, Decayed).
- [x] **Hits as momentum** (`motion/stumble.ts`): every hit shoves him, shoves add up, and his footwork catches him. Three slugs
  half a second apart send him back about 2.4 m in the arena. Where he is hit picks the reaction: chest back, gut folded, shoulder
  spun, leg buckled, head snapped. The old staged stagger (`soldier-stagger.ts`) stays for the cultist and the other gunners.
- [x] **Shoots sooner**: he aims as soon as a move ends if he has the shot (`arriveFire`), with shorter gaps and a 7 m range.
  Headless, against a player circling at 3 m/s: 33 shots in 30 s, was 3. The 0.5 s aim warning is unchanged.
- [x] **Gun deaths** (`death-fall.ts`, shared by every enemy that plays them): they land at speed instead of easing onto the
  floor. `blown` and `backward` reworked; new `reel`, `fold`, `pitch` (shot in the back or running) and `drop`. The soldier's
  own speed and the push of the hits carry into the fall. Burn deaths unchanged.
- [x] Owner playtest (2026-12-29: "seems good to me"), in the test rooms.
- [ ] A long fight in Night Train with god mode off: is the damage fair? Do guns or arms poke into crates and walls, now that
  soldiers stand closer? The Undead kit is also still to be looked at.
- [x] **Firing poses** (`soldier-poses.ts`): each burst is fired shouldered, from a low crouch, from one knee, or walking with
  the gun at his ribs. Picked by distance (kneels far off; within 2.6 m he stays on his feet, and gets up if you close in on him mid-burst), seldom twice running. A round leaves level from
  the gun, so a kneeling shot comes in lower. `__sdfGame.setFirePose('low')` holds one pose; no argument goes back to picking.
- [x] **Temperaments** (`soldier-temperament.ts`): by actor id, so three spawned together are one of each. Rush: in to about 2 m,
  firing from the hip, gives no ground. Flank: a burst, then a run round your side. Plant: holds at 5 m, low or kneeling, longer
  bursts and a longer pause. The encounter director posts each to his own kind of spot (`EncounterAgent.spots`). Same 0.5 s
  warning. `__sdfGame.setTemperament('flank')` holds them all to one; no argument: each his own.
- [x] **Soldiers flipping back and forth in a crowd**: the encounter director decided posts, route corners, giving way and sight
  afresh each frame, and equal answers alternated. A soldier's orders now stick (`COMMIT` in `webgpu/encounter-director.ts`,
  `PACE.dwell`); pinned by `soldier-orders.test.ts`. Other enemies' orders are as before.
- [x] **Soldiers stuck and juddering in doorways**: routes keep 0.34 m from walls and crates, but collision pushed bodies out to 0.55 m, so
  he ran for ever at a gap he had been sent through; and held on a door frame he kept his speed. An agile body now uses the routes'
  clearance and slides (`actors/movement.ts`), and his turning has weight (`stepTurn` in `motion/agile.ts`). Soldiers go through a
  narrow doorway one at a time and fight from the room, not the opening (`DOOR` in `encounter-director.ts`, `passageAt` in
  `grid-navigation.ts`). Everything else still crowds in.
- [x] **Other enemies stuck against crates**: the same mismatch, but only in an enemy's home room (the only crates it was pushed out from).
  Every body with navigation now uses its clearance, for walking, crowd spacing and lunges, and slides along what stops it while
  it is after someone (`actors/movement.ts`). `FURNITURE_MARGIN` is left for actors without navigation (tests, labs).
  They also froze at tunnel mouths: 0.4 m from a corner of the route counted as arrived, and the next corner was not in view from
  there. A corner is now walked right up to (`through` in `wander.ts`). Open: one warbull stood still for about 4 s on his way home,
  seen once and not reproduced in four reruns.
- [x] **Soldiers slow to shoot**: one man at a time was allowed to fire, whoever else was in view, and the rest were kept moving or
  waiting. Up to three soldiers now share the firing lanes, joining 0.35 s apart, from their full 7 m (`LANES` in
  `encounter-director.ts`; other gunners still take turns, one at a time). A soldier fires at the first clear shot and never goes
  longer than `patience` without one (`soldier-brain.ts`). To judge: it is much more incoming fire (a player who hardly moves, god
  mode off, now lasts 1-2.5 s instead of 3-9 s). `VITALS.soldierPellet` in `player-vitals.ts` is the knob for that.

Capture trap: draw every tick. Several `__sdfGame.step`s between animation frames leave the kit behind the flesh in the picture.

## The zombie's skeleton kit (a believable bare skeleton) — built 2026-11-15

Owner, watching the melt strip a body: floating parts, no clavicles, gaps at the shoulder and hip.
[Notes, numbers and sheets](../dev-notes/2026-11-15-skeleton-anatomy/NOTES.md).

- [x] **Kit** `public/assets/lab/skeleton-kit.glb`, built headless in Blender by `scripts/skeleton-kit/build.sh`
  (`build_kit.py`, against the rig `export-rig.ts` writes): one low-poly mesh for each of the zombie's 19 bone segments.
  Vertebrae on a disc column, the old extracted cage's ribs and sternum, a sacrum, two hip bones with sockets at the rig's hip
  joints, clavicle and scapula, humerus, radius and ulna, a fist, femur with head and neck, kneecap, tibia and
  fibula, talus, a foot. 8,681 vertices and 16,970 triangles a body where the extraction was 15,110 and 30,284; the
  same 19 meshes and batches.
- [x] **Runtime** `webgpu/skeleton-spike/skeleton-kit.ts`: a piece replaces its segment's surface-nets mesh in the bone
  cache and nothing else, so a sever hides it and the melt drops it with its segment's group (one group a piece,
  pinned in `skeleton-kit.test.ts`). A body draws the kit whole or not at all; `?bonekit=0` is the old skeleton.
- [x] **Joints hold when posed** (measured in the game, walk into attack): hip 3.5 mm typical and 20 worst (was 37 and
  63; 2 and 9 before the femoral heads were lowered 8 cm to the flesh hip, 2026-11-16, off the rig's waist-high hip
  points), knee and ankle 0 (were up to 32). The thigh and shin bones in `zombie.blob` now run joint to joint; the hip
  bones follow the hip joints and the shoulder girdle the rig's clavicle (`KitFrame`); leg segments turn with the
  body's yaw (`contract.ts`).
- [x] **Colour**: a kit bone with no wound near it wears the skull's ivory with tissue in patches (the melt); one a wound
  exposes wears the meat an extracted bone always wore. Owner's first look (2026-11-15): ten thin ivory ribs through a
  chest wound did not feel part of the body, so the cage went back to six fat ribs and exposed bone back to meat. Second look (2026-11-16): the old ribcage was still
  preferred (flat hoops running into the sternum), so the kit's ribs and sternum are now the old cage's own extracted
  surface, on the kit's vertebrae and sacrum.
- [x] **Beefier** (owner, 2026-11-16: clavicles "two thin bars", a solid frame over fine detail): every shaft, process
  and rim scaled by a factor a bone (`build_kit.py BEEF`, clavicle 1.9 down to tibia 1.3).
- [x] **One surface a bone, not a pile of tubes** (owner, 2026-11-16): `build_kit.py fuse` voxel-fuses, smooths and
  thins each piece's shapes (pelvis, girdle, limb bones, hand, foot); a manubrium seats the clavicles; the shoulder
  blades are rounded paddles.
- [x] `__sdfGame.bareSkeleton(true)` hides the flesh and draws every body's whole skeleton; `skeletonPoses()` and
  `kitJointGaps` measure joint separation.
- [ ] Owner look. Not done: a detail normal map; the melt run against the kit (the melt is on its own branch);
  corpses, ragdolls and severed bodies looked at; chunk bones (still SDF capsules); the kit fitted to the other
  humanoids; a skeleton for non-humanoids (owner: a different session).

## The tallow: a corpulent walking rendering vat (2026-11-14, fifth pass; boots approved 2026-11-15)

- [x] **Body** `characters/tallow.blob`: a 2.05 m, 1.3 m wide fat man on short legs (the venus's bone names): gut,
  apron, flank rolls, rear, a yoke of fat, forearm sleeves that swallow the cannons' breech blocks, a swollen rim of
  back fat round the boiler. `?character=tallow`, `?spawn=tallow`. Pins in `characters/tallow-blob.test.ts`.
- [x] **His own face** (the ogre's road, prims plus a mouth decal `scripts/make-tallow-face.py`): low broad crown, V
  brow, red ember eyes in slanted sockets, cheekbones, hooked nose, downturned grimace.
- [x] **Third pass (owner: the second pass's cannons were "too floral"; "heavy and industrial", "bloody decals where
  the metal flesh interfaces", the breathing mask back).** Industrial cannons (`make_cannons.py`: octagonal breech
  block, bolted bands, slotted brake, recoil piston, fuel tank). Gore (`gore` look, kit lumps and drips with blood
  vertex colours) at every place metal goes into him: the breech blocks, the boiler, the hose ports, the mask edge and
  strap, the chest ports. A shaped breathing mask with a grilled snout, cheek filters, a strap biting into the head and
  two hoses into chest ports (`make_mask.py`). Boiler exhausts are pipes, not horns.
- [x] **Gorilla arms** (owner: "longer, more ape gorilla like"): upper arm 0.50 m, forearm 0.44, hanging low and
  ahead (the muzzles at y ~0.74), a deeper hunch (chest pitch 12).
- [x] **More corpulent** (owner, fifth look: "doesnt quite read as corpulent ... legs shorter or footwear"): stumps
  (thigh 0.30, shin 0.24; legs 29% of his height, crown 1.89), the apron hanging below the knees, heavy iron boots
  with the ankle fat squeezed up over the cuffs (`make_boots.py`), and a waddle (`TALLOW_STOMP`: short steps, a wide
  rock). Every kit and skin height follows the drop through one `LOWER` (0.16) in `scripts/tallow-surface.ts`.
- [x] **Flesh detail** `characters/tallow.detail` from `scripts/tallow-detail-gen.ts`, baked into `tallow-body-n.png`
  (1024 wide, `--torso-r0 0.95`; command in `bake-args.json`): fat rolls, the creases under the breasts and the apron,
  a navel, cellulite, stretch marks, and veins (scaled 1.5x the recipe) radiating from the boiler and the cannon
  blocks.
- [x] **His own attack, the VOLLEY**: both cannons braced level (`attack.ts` 'brace', `BRACE_TUNING`) and four
  fireballs right, left, right, left (`fireball.ts TALLOW_VOLLEY`, `enemy-mind.ts makeTallowMind`; `MindOutput.fireSide`
  and `MotionProfile.spitL` pick the muzzle). He walks `gait.ts TALLOW_STOMP` (STOMP with reach arms: STOMP's carry
  arms ignored every attack). Pinned by `fireball.test.ts` and `webgpu/game-actor-tallow.test.ts`.
- [x] **Kit** `assets-source/tallow-kit/` (headless `build.py`, skin from `scripts/tallow-surface.ts`): 70k triangles
  after the 2026-11-15 optimisation pass (was 154k; no visible change at 1.3 m). Rounded egg-shaped hoof soles on the
  boots (owner: no rectangle soles). No kit normal atlas.
- [x] **Wiring**: `TALLOW_PROFILE` (TALLOW_STOMP, cruise 0.7, turn 1.6, `throws: 'volley'`).
- [x] **Owner look at the fifth pass**: stumps approved; the box soles rejected and rounded (2026-11-15).
- [x] **The volley in the arena** (2026-11-15, played): walks in, braces, four alternating shots ~5 s apart. Shots
  now hit for 9 (`TALLOW_VOLLEY.shotDamage`; 14 made a volley 56 and two killed a player standing still). Each shot
  has a muzzle blast (a flash of light and a smoke plume, `webgpu/muzzle-smoke.ts`; owner: less flame, just smoke). The shots draw as
  ROCKETS (`webgpu/rocket-view.ts`): the Blender rocket (`assets-source/tallow-kit/make_rocket.py` ->
  `public/assets/lab/tallow-rocket.glb`, 3.4k tris: riveted iron tube, rusted warhead, welded swept fins, sooted nozzle;
  shading baked into vertex colours, the overlay is unlit), a seamless exhaust card, a nozzle glow and
  a smoke trail (`TRAIL_SMOKE`; the first pass, a stretched tracer, showed a seam and no projectile);
  they LIGHT THE LEVEL as they fly (owner, 2026-11-16; `webgpu/rocket-light.ts`: a hot orange point at the nozzle,
  ramped off the muzzle and flickering, on two permanent mesh PointLights for the nearest rockets plus the probe
  gather and the body flashes; `?rocketlight=0` turns it off for an A/B, `__sdfGame.rocketLights()` reads the pool),
  and a kick (attack.ts
  `cannonKick`: the cannon snaps up 0.22 rad, its shoulder and the chest jolt back, settled before the next shot).
  The bores are dark holes: hollow brake rings, a black liner (`forearm.l|throat`), no glowing ember disc.
- [x] **Belly wounds swam as he fell** (owner, 2026-11-15): a wound on a POINT blob (`at=`, the gut on spine1 and the
  apron on pelvis) took its frame from a fixed up axis, so it ignored the trunk's turn as a corpse tipped over.
  damage.ts `frame` now carries a non-spherical point prim's frame by its pose orient (pure yaw when standing, so
  unchanged there). Shared: every character's anisotropic point blobs. Arena probe, four belly slugs then a collapse:
  wound drift in the trunk frame 75 cm before, 22 cm after (the rest is spine1 bending against the pelvis).
- [x] Kit triangle budget: 154k -> 70k (decimation targets cut; hoses cut least so their ribs survive).
- [ ] Kit normal atlas (optional: only if a later cut needs it).

## Cerebrax (boss: a brain in a harness on four spider legs, a chaingun under its face) — first pass 2026-11-08

- [x] **Body** `characters/cerebrax.blob` at `scale 1.60`: a brain of 24 SDF prims (mass, hemispheres, frontal,
  temporal and occipital lobes, cerebellum, a small snarling face low on the front), on the gibbet's four-legged rig
  with spider legs (knees 2.75 m up, poled up and out by the new `GaitProfile.kneePole` / `elbowPole`). The brain rides
  `skull`, so the aim chain turns it in its ring. It pulses on the `swell` morph (`MotionProfile.joystick.swell`,
  no throw). `?character=cerebrax`, `?spawn=cerebrax`.
- [x] **Folds** `characters/cerebrax.detail` from `scripts/cerebrax-detail-gen.ts`: gyri along the nodal lines of a
  random-wave field, fissure banks, cortical veins, the snarl's wrinkles. Baked round a vertical axis; the bake
  gained `--torso-r0` (region 0's ray start, fixed at 0.6 m before).
- [x] **Kit** `assets-source/cerebrax-kit/` (headless `butcher-kit/build.py`, skin from `scripts/cerebrax-skin.ts`): the
  harness band dipping to a mandible point under the face, talons over the brain, socket bosses; skullmetal struts
  with crests and rams, black knee caps with horns, silver shins in sculpted collars, talon feet; eye embers,
  teeth, glowing tendrils; the under-barrel chaingun. ~256k tris: the kit triangle pass is still to come.
- [x] **Attack**: `gunner: chaingun` + `spit` from the hips: the soldier brain on the juggernaut's sweeping-burst tuning,
  fired from the under-barrel (`webgpu/game-actor-cerebrax.test.ts`).
- [ ] Owner look; a death (it uses the authored falls); drone or swarm variants; kit triangle optimisation; kit shedding.

## Kiln (the big upright imp) and the imps' fireball — first pass 2027-01-01

Owner: the imp is "abit too thin and spends too much time on all fours"; keep him, add one "more upright and abit
bigger/fleshier"; the attack is "not very fun to look at". Stills and the before: [dev note](../dev-notes/2027-01-01-kiln/README.md).

- [x] **Body** `characters/kiln.blob`, `?level=arena&spawn=kiln`, level spawn kind `kiln`. 2.02 m, thick chest, shoulders,
  arms and thighs, dark red hide, black scorched forearms, a belly split open on fire behind a grate of fangs.
- [x] **Kit** `assets-source/kiln-kit/` (the imp kit's `build.py`): tall horns, tusks, spines, clawed hands. ~52k tris.
- [x] **Movement** is the stalker's with other numbers (`kiln.ts`: `KILN_FORM`, `KILN_STALK`). He walks upright; all fours
  only for a 0.8 s rush, a leap and a knock-down. On his feet over 75% of a hunt (`characters/kiln-blob.test.ts`).
- [x] **Hands, both imps** (owner: no cables to "burners", "proper clawed hands"): one mesh hand,
  `assets-source/imp-kit/clawed_hand.py`, worn in the flesh shader (`clawskin`). The imp's fuel hoses are gone.
- [x] **Fireball, both imps** (`ember-ball.ts`, `webgpu/ember.wgsl.ts`, `webgpu/ember-view.ts`): fire gathers in the open
  palm, a tumbling lump of slag in a shell of flame, sparks and smoke behind it, a splat that cools on what it hits, and a
  burst that leaves the middle of the view clear when it hits the player. All of it lights the room. The imp's damage,
  timing and movement are unchanged; the kiln's ball does 18 (imp 14) and is drawn 1.45x.
- [ ] Owner look. Open: SD textures for both imps; his own exposed skull (he wears the shared one); frame cost of the
  ball is not measured; no sound of his own.

### The thin imp as a wall crawler (2027-01-02)

Owner: the imp lacks "the wall crawler aspect". He now climbs a wall, crosses the ceiling on all fours and drops on the
player from there, in the arena and on sector levels. The kiln stays on the ground. His damage is unchanged: a drop that
lands counts as his pounce.

- [x] **Where he goes** `wall-crawl.ts` (pure): a fixed stretch of wall near him with room for his body, over the top onto
  the ceiling where there is one. Doors, lifts, gates, closets and doorways do not count as walls. `webgpu/crawl-world.ts`
  answers from the level's own lines, heights and boxes. On toxic-gestation (rooms 2.3 to 4.8 m high) he finds a way up
  from about nine places in ten.
- [x] **When** `crawl-brain.ts`: climb, lurk, gather himself, drop. `STALK.crawl` holds the tuning.
- [x] **Fair:** the game has no sound, so the cue is fire. His claws strike sparks as he climbs and drip embers while he
  waits. Before every drop he stops for 0.65 s (1 s when the player is not looking) with fire in both hands that
  lights the ceiling. The drop is aimed once, when he lets go.
- [x] **Falls** when hit hard, set alight or killed. A light hit does not shake him off.
- [x] **Body** `StalkCommand.cling` and `RigState.tilt` (`rig-bind/tilt.ts`) keep him on the surface through both corners.
- [ ] Owner look. He is ray marched while off the floor, even with body meshes on: that cost is not measured.

## Homunculus (the burning skull) — built 2027-01-01

A small, fast, fragile flyer for tight dark rooms, met in groups of 2 to 4. Owner's pick of the look: a burning skull. Ours is
the house demon skull with the crown broken open, one horn snapped and a stub of torn spine. Kind and character `homunculus`.

- [x] **Behaviour** (`flyer-brain.ts`, pure): drift 2.6 m/s, flare and rear back 0.7 s (the line locks 0.14 s before it goes),
  charge 10.5 m/s in a straight line to 3.2 m past where the player stood, then recover: 1.0 s after a hit, 0.85 s after a
  miss, 1.35 s stunned by a wall. 12 damage a hit (`PLAYER_DAMAGE.homunculusRam`). There is no game audio, so the tell is glow and motion.
- [x] **Body**: three marched embers inside a Blender bone kit (`assets-source/homunculus-kit/build.py`), posed whole by
  `motion/flyer.ts`. The fire is one instanced draw for every skull (`skull-fire.ts`, `webgpu/skull-fire-view.ts`).
- [x] **Hits**: rounds do not see kit, so the trace counts 7 cm of bone over the embers (`skinnedTraceField`). Three pellets, a slug
  or a blast end it. Arena, aimed at the skull, one barrel: 10/10 at 2.5 and 4 m, 9/10 at 6 m, 2/10 at 9 m. It dies into bone
  shards and a fire burst, no flesh (`webgpu/game-flyer.ts`).
- [x] **Checked**: a player sidestepping at 6.5 m/s was never hit in 17 charges; standing still is hit nearly every time. Four at once
  keep at least 0.48 m apart. In E1M1 under a 2.06 m ceiling three stayed inside floor and ceiling.
- [x] **Frame rate**, headless Chrome, arena, the 30 fps cap lifted (`__sdfGame.setFrameCap(0)`): one homunculus 161 frames a second,
  four 100 to 130; four zombies 84 to 99. One noisy run each, CPU side; not measured in a headed browser or a full level.
- [ ] **Redesign, owner's idea (2027-01-01), parked: not to be started yet.** The burning skull is a stand-in. The homunculus would be
  a foetus with one central eye (cyclopia) and skin split into hard plates with deep red cracks (harlequin ichthyosis), a torn
  spine for a tail, and maybe little bat wings. Probably not on fire, so its tell needs something other than the flare (the eye,
  the cracks or the wings). Open: whether the burning skull is replaced or stays as an enemy of its own.
- [ ] Owner play: the length of the tell, charge speed, damage, and how three or four feel together.
- [ ] Place it in levels (the level session). A sound for the flare once the game has audio.

## Imp (gaunt fireball-throwing demon: burning socket fists, a forge-heart feeding them) — first pass 2026-10-24

- [x] **Body** `characters/imp.blob`: a gaunt, hunched, pale-hide demon on the butcher's digitigrade legs (flesh, not
  machine), long arms with a `hand` bone, a deep hunch. The head is flesh over a simplified version of the twinhead's
  demon skull (owner): V brow, slanted sunken sockets with red embers, cheekbones, flared nostrils, long muzzle,
  chin point. `?character=imp`, `?spawn=imp`.
- [x] **Kit** `assets-source/imp-kit/` (headless `build.py`, skin probed by `scripts/imp-skin.ts`): socket fists
  (a knuckled skullmetal cup round a burning coal, caged by five curled talons, glowing from a baked `_glow`), fangs
  rooted in the flesh round a dark gape, forward-hooking horns, a forge-heart in the chest wound (a crested housing
  with a burning slit, prised-open ribs round it), dark fuel conduits with burning seams from the heart down each arm
  into the fists, back and shoulder spines, splayed foot talons and a hock spur. ~116k tris; optimisation is the
  later pass.
- [x] **Body normal map** from `characters/imp.detail` (`scripts/imp-detail-gen.ts`): a starved rib cage, spine
  knuckles, sinew cords down the forearms, shins and metatarsals, veins; torso baked round the hunched spine axis.
- [x] **Attacks**: `IMP_PROFILE` (PROWL_QUICK at 1.6 m/s, quick turn). Up close the zombie mind's swing as a claw
  rake; at range `makeImpMind` winds up and throws overhand (`attack.ts` `throw`): `fireball.ts` flies from the right
  socket (`spit` from `handTipR`) at 11 m/s, 14 on a hit, 5 on a near miss, a small fire burst. Seen in the arena.
- [x] **Second pass 2026-11-02** (owner): bigger head (x1.25), shorter legs (pelvis 0.94 -> 0.76) and arms, big
  splayed claw feet (flesh toes, kit claws), and an exposed skull of its own: the twinhead's demon skull mesh
  (`public/assets/lab/imp-skull.glb`, built by `scripts/build_imp_skull.py`, loaded through `OWN_SKULLS`).
- [x] **Third pass 2026-11-02** (owner): the exposed skull dirtied (baked hollows, blood, clinging flesh, black
  sockets), a snout under the muzzle so no flesh floats, red-pupil eyes from the skull's modelled eyeballs; loose low
  arms that swing (`IMP_PROWL`); a throw with a long cock, a whip and a follow-through (`THROW_TUNING`).
- [x] **Teeth and cables 2026-11-02** (owner): the exposed skull's jaw swung open, thrust and narrowed and its tooth
  row drawn out so the kit's teeth stand on bone (`build_imp_skull.py` `JAW_*`, `SNOUT_ROW`; `IMP_FIT` re-solved, the
  cranium unmoved, still under the hide); the chest hose split at a coupling so its outer run sheds with a shot-off
  arm (`make_conduits.py`, `characters/imp-kit.test.ts`). Second look (owner: fist and cable stayed on a shot-off arm;
  the teeth still float): the imp's kit never shed at all, only armoured kits did. New registry flag `kitSheds`
  (imp only) runs the kit damage without the armour; a crater that reaches a `tooth` island knocks it out, so the
  skull's own teeth show.
- [x] **Every kit sheds 2026-11-03**: `kitSheds` on every non-armoured kit (venus, teratoma, ogre, cyberdemon, bloatmaw,
  gnasher, the twinhead family, gorehound, gibbet, chair, gamer, warbull, goblins, clowns). A kit bone that names no
  limb (gnasher's tusks, the horns, the clown's collar points) rides its nearest limb-naming ancestor. A `plate` island
  takes hits only on an `armoured` kit. `piecesOf` ~5x faster (13-49 ms per kit load in the browser, was 4-5x that); a
  sculpted kit still bursts by bone on the gib frame. Pinned per kit by `characters/kit-sheds.test.ts`.
- [ ] Follow-up: the flayer's spine-to-shoulder coupling reaches 7.3 cm into the left shoulder (and the butcher's and
  deadeye's, ~3 cm, into the right), and a twinhead skull cable 9 cm over the right shoulder: they stay on the torso
  when the arm goes. Split them at a coupling, as the imp's chest hose was.
- [x] **The stalker 2026-12-29** (accepted by the owner; he was "basically a zombie that has a projectile attack"; branch
  `claude/imp-stalker`). He is meant to be met alone or in pairs. He runs on all
  fours, circles out of your view in quick rushes, watches from low down, rears up to throw, and flattens himself
  before a leap that is aimed once. One claw rake, then away. A slug (or 5 pellets of a shell) knocks him over; any
  hit knocks him out of the air. A reload, or looking away, is an opening he takes.
  Body `motion/stalker.ts` (four world-locked limbs on one stride clock; every joint placed and pinned, so nothing
  rings), decisions `stalk-brain.ts` (`STALK` holds the tuning), wired by `MotionProfile.stalker` and
  `makeStalkerMind`. Tests: `motion-stalker.test.ts`, `stalk-brain.test.ts`. `makeImpMind` is unused now
  and can be deleted with its tests in `fireball.test.ts`.
- [x] **Stalker anatomy 2026-12-29** (owner: "a big orb sticking out his rump", torso "like a squashed frog"). Cause: a
  living body's trunk flesh only ever took the body's yaw, so on all fours the belly and pelvis stood upright out of a
  level spine. `rig.trunkFollows` (set from `MotionProfile.stalker`) turns it with the bones, as a corpse's already
  did, and `kitFrames` takes the same turn (the heart and spines slid up to 12 cm off a twisting chest). Any new body
  that leaves the upright needs that flag. Also: the waist 0.12 m longer (`spine` 0.34 -> 0.46; normal map, `skin.json`
  and the kit's torso re-made), the pelvis tapered, knees kept below his back (`kneeUnder`), the hind foot trailing
  through its swing. Then (owner: "his arms clip through his legs during his movement") hands and feet each got a lane,
  `STALKER.lane`: hands and elbows outside, legs driving through between them, held to it even in a hard turn. The test
  measures arm against leg through every move.
- [x] **Stalker stance, feet and gait 2026-12-29** (owner: feet "angle up instead of being on the ground", "too squat and
  compact in four legged mode", "moving with his arms and swinigng both legs between"). `imp.blob`: spine 0.54, neck 0.18,
  arms 0.34 + 0.33, feet 0.74 of their size, height 2.00, and a new `toes` bone past the foot (joints `toeTipL/R`; any
  body can use it) that stays level under the leaning foot. He stands and crouches higher, and at a run each limb
  lands in turn (`BEAT`) instead of a two-footed bound. The body map, `skin.json` and the kit were rebuilt.
- [x] **Stalker hit reaction and reach 2026-12-29** (owner's `imphit.mov`: "he flaots and turns on his side in the air and
  wiggles"; "still seems abit too compact"). The old knock-over rolled the whole body 66 degrees and lifted it until its
  lowest fingertip cleared the floor. A hard hit now drops the end that took it (`STALKER.reel`: shoulders from the
  front, hips from behind), leaning the way it drove him; hands and feet drag along the floor, then he pushes up
  and runs. Shot out of a leap he drops on his belly and slides (`STALK.skid`). Dead, he goes limp at once with the speed
  he had (`webgpu/actors/rig.ts`): the collapse's pull toward the standing pose used to swing him upright in mid-air.
  Reach: `spine` 0.64, height 2.09, feet planted behind the hips and hands ahead of the shoulders (`STALKER.reach`),
  more so when he watches. Test: `webgpu/game-actor-stalker.test.ts`.
  Then "make it more violent": `STALKER.blow` (a 1.9 m/s hop, the struck limbs torn 34 cm up and slapped back down, twice
  the wrench on trunk and head), the struck end slams to the floor, he is thrown back about a metre
  (`STALKER_KNOCK_MPS` 7.5, was 4.2), and stays down 0.9 s.
  Fixed after: anywhere but x = 0 his limbs stood metres off his trunk (hip and shoulder width were read from the
  spawn-placed rest pose; the arena spawns at x = 0 and hid it). With both arms shot off he now goes down on his chest.
- [ ] Stalker, next (owner decides after playing): clinging to walls at chosen spots; open hands for running on (they
  were fists round a coal; clawed hands since 2027-01-01).
- [ ] Owner review. Open: the cut horn knob on each temple; metal skull parts
  on the head (a version is kept locally, to revisit); toes have no normal-map detail; kit optimisation.

## Venus (heavy biomech woman: corset cage, talon gauntlets, knee braces) — first pass 2026-10-22

- [x] **Body** `characters/venus.blob`: a heavy, full-figured flesh body (hips 0.55 m across, a 0.17 waist, a rear
  shelf, thick thighs) with the cyberbride's head and strand hair ported from the abandoned PR goblincore/blud#5
  (eyes moved down into the face mask's sockets, nose shortened). `?character=venus`, `?spawn=venus`.
- [x] **Kit** `assets-source/venus-kit/` (headless `build.py`, `make_cage.py`, `make_limbs.py`, skin probed by
  `scripts/venus-surface.ts`): a corset of bone-metal ribs biting into the waist, an exo-spine, a collar, flared
  talon gauntlets (wear-coloured talons), pneumatic knee braces. ~85k tris; optimisation is the later pass.
- [x] **Body normal map** from `characters/venus.detail` (`scripts/venus-detail-gen.ts`): fat rolls, cellulite,
  stretch marks, navel, varicose veins on torso, upper arms and thighs.
- [x] **Attack**: `VENUS_PROFILE` (STOMP walk, slow cruise), the zombie mind's unarmed swing as a talon rake.
- [ ] Owner review. Open: a bespoke rake/grab mind; the collar hides under the hair curtains; kit optimisation;
  the face mask is still the shared zombie flat (a generated face sheet would let her face be her own).
  [Notes](../dev-notes/2026-10-22-venus/NOTES.md).
**How new characters are made (default since 2026-10-21):**
- SDF flesh with few prims;
- a baked body normal map for muscle and veins;
- sculpted Blender kit mesh for machinery, bone and weapons, in the demon skull's style.

See the skill's "The default pipeline" ([SKILL.md](../../.claude/skills/authoring-sdf-characters/SKILL.md)) and
[biomech-style.md](../../.claude/skills/authoring-sdf-characters/biomech-style.md). The roster is being grown
fast and will be culled later.

## Twinhead (two-headed strogg: cannon arm + impaling spike, machine legs) — first pass 2026-10-21

- [x] **Body** `characters/twinhead.blob`: hunched flesh torso on a machine pelvis, two heads on ONE central skull
  bone (extra skull bones break the gait), human twin with a generated face decal (`scripts/make-twinhead-face.py`,
  `blendLuma 0`), torn nasal wound, pointed ears; red scar welts placed by surface probe. `?character=twinhead`.
- [x] **Kit** from Blender, not WAM: `scripts/blender-kit.ts` skins `<bone>|<part>` meshes rigidly to the .blob
  skeleton (`assets-source/twinhead-kit/`). Machine legs, pelvis cup, arm sleeves, back rack, cannon (on forearm.r),
  and the machine twin's head: a demon skull cut from the owner's reference sculpt, two `led` eyes.
- [x] **Body normal maps** (new engine feature): [spec](../superpowers/specs/2026-10-21-body-normal-map-design.md).
  Torso relief baked from `characters/twinhead.detail` by `scripts/bake-body-normal.ts`; abs/serratus moved out of
  the marched prims (torso 47 -> 35).
- [x] **Profile** `TWINHEAD_PROFILE`: gore body, STOMP, launcher carries, rocket gunner; the cannon prop is an
  invisible aim frame. `?spawn=twinhead` / `__sdfGame.spawnDebugCharacter('twinhead')`.
- [x] **Sculpted machinery** (2026-10-21): every kit part below the head rebuilt in the demon skull's style.
  - pauldron, thigh and shin carapaces, skull-cap knees, talon feet, pelvic girdle, vertebral column, back pod
  - a steel-to-blood fluted spike
  - generator scripts on `assets-source/twinhead-kit/kit_sculpt.py`.

  The style and loop for the next biomech enemy are in
  [biomech-style.md](../../.claude/skills/authoring-sdf-characters/biomech-style.md). Prominent varicose veins are
  in the torso normal map.
- [ ] **Kit optimization**: about 145k triangles. Bake the sculpt detail to normal maps on low-poly cages (2-4k per part).
- [ ] Owner idea: an axe head instead of (or on) the spike.
- [ ] Cannon arm and forearm sleeves are still box/drum parts; redo them in the style.
- [ ] **Spike melee**: a combined mind (cannon at range, spike stab close); today he only shoots.
- [ ] Owner review in game: normal-map strength and detail, wound tones; not yet checked past the lab.
- [x] Normal maps on limbs (2026-10-21): per-bone cylinder regions in one atlas, the table in the header row; the
  twinhead's arms carry varicose veins. See the spec's "Limb regions".
- [ ] Frame-cost measurement with the bench.

## Goblin refinement pass (body, kit, weapons, rig, animation) — phase 1 (body) done 2026-10-01

The owner's complaints:
- the armour kit clips and fits badly;
- the buckler and the "axe" are poorly modelled and held nonsensically;
- the body is a series of orbs and should be smoother;
- the rig needs work and the animation needs an overhaul.

The goblin is also the player character (the first-person arms copy its palette) and the star of the Flat's cutscenes,
so this pass matters more than for an enemy. Audit (read-only, 2026-10-01), likely causes:

- **Orbs.**
  - The ball joints are deliberate (`goblin.blob:252-278`): the nubs are 1.3–1.8× the shaft radius.
  - The blends are 0.0014–0.005 and are then halved (`roundBlendScale` 0.5, `build-body.ts`), so fillets come out at about 3–10 mm. The zombie's median blend is 0.012, giving about 24 mm.
  - The torso is five ellipsoids. The quality bar for the body is `zombie.blob` (tapered bars, no nubs).
  - `goblin-blob.test.ts` pins arm daylight, so a fatter torso blend eats it.
- **Kit.**
  - `goblin-kit.wam`'s skeleton is a hand-copied transcription of the `.blob` (metres ÷ 1.30, pitch flipped).
  - The skin is near rigid: 18 of 623 vertices are weighted to more than one joint, and the feet own none.
  - The breastplate is rigid per ring. The pauldron is buried 36 mm by design.
  - The tests check the rest pose only. There is no skeleton-parity test; `juggernaut-kit.test.ts:117` has one to copy.
- **Buckler and cleaver.**
  - Both are WAM groups, rigid to the hand bone. The cleaver is anchored at the fingertip (`hand.r at=1.0`).
  - The hand has no roll and is one mitten ellipsoid, so there is no fist to grip with.
  - The proper system exists and the goblin does not use it: `MotionProfile.prop` (`gripReach`, `fistOnGrip`), `carry.ts`, `webgpu/held-prop.ts`, `sword-swing.ts`.
  - No shield or left-arm carry exists anywhere yet.
- **Rig.** Two-point bones with no roll, and the known 8–10 cm foot stretch (below).
- **Animation.**
  - The goblin has none of its own: `motionProfileFor('goblin')` falls back to the zombie's SHAMBLE, with metres tuned for 0.96 m legs (the goblin's are 0.56 m) and the zombie's unarmed attacks.
  - The bar is the soldier family (clip-derived gaits, planted footwork, carries).
- **Also:** bone pitches above about 90° do not take in the look-dev pose overrides
  ([room look-dev notes](../dev-notes/2026-10-01-flat-room-lookdev/notes.md)).

- [x] **Spec** ([design](../superpowers/specs/2026-10-01-goblin-refinement-design.md), owner-approved structure,
  2026-10-01). The goblin is the protagonist, seen armed in-game (no enemy AI). It holds **the player's weapons**; the buckler
  and cleaver are retired. **The hands stay orbs** (an early-3D style) — superseded 2026-10-24: bony long-fingered hands, FPV and kit (see below). Body: **variant A, "sinew"**, picked from three
  rendered variants ([look-dev](../dev-notes/2026-10-01-goblin-body-lookdev/)).
- [x] **Phase 1, body:** re-authored to variant A (plan `docs/superpowers/plans/2026-10-01-goblin-body-phase1.md`):
  continuous torso, tapered limbs, orbs only at the shoulders, hands, ankles and toes; the shoulder round is the arm's
  `core`. All goblin-reading tests pass plus three new pins (the whole `src/lab/sdf-zombie/` suite: 6604 tests), the
  pack golden is re-pinned, and `blob:render-check` exits 0. **Owner approved 2026-10-01** ("lgtm") from the lab
  turntable ([frames](../dev-notes/2026-10-01-goblin-body-lookdev/lab/)); the profile (gut not reading in front) is
  accepted as is.
- [x] **Body grain** (owner, 2026-10-01: "apply the noise texture that is on his face to his body"):
  [spec](../superpowers/specs/2026-10-02-body-grain-design.md), [plan](../superpowers/plans/2026-10-02-body-grain.md).
  A palette `grain` in the face sheet's units: face-sized 3.5 mm cells, an albedo multiply and a bump in rest space; the goblin sets `grain 0.10`. **Owner approved 2026-10-02**
  ("fine for now"), as built: coarse cell 0.012, `surfaceNoiseAmp` 0.22, the painted and wound fades kept
  ([frames and numbers](../dev-notes/2026-10-02-body-grain/notes.md)). Built through dispatch (GLM 5.3 flash).
  **Reworked 2026-10-02 after the owner saw it on the armoured goblin** ("it looks like big pixels ... keep them small,
  fine if they disappear at distance, more like a bump map, like pitted pores"): the 1.2 cm coarse octave is removed (at
  normal framing the fine cells are sub-pixel, so the coarse squares were all that showed) and the albedo swing is a
  35% share of the face's while the tilt keeps the face's full strength. The body now has no grain beyond ~0.9 m in the
  lab turntable. GPU `render-check` ok; the cold-boot and march-hash gates of the original build were NOT re-run for this
  edit (shader text changed, 4 march-golden entries re-pinned; it removes code, so boot cost should only fall).
- [~] **Phase 2, armour: built 2026-10-02, awaiting the owner's final look.** [Spec](../superpowers/specs/2026-10-02-goblin-armour-design.md) ·
  [plan](../superpowers/plans/2026-10-02-goblin-armour.md) · [notes and frames](../dev-notes/2026-10-02-goblin-armour/notes.md).
  Painted dark-grey pants and a dirty off-white tank top (paint on the SDF, so no clipping and wounds still work); mesh
  boots, gaiter cuffs, knee plates, utility belt with pouches, football-pad pauldrons with a lame, left-pauldron spikes,
  a loose (oversized) chest yoke to the neck with a flared collar, round sunglasses with ear hooks, rust and wear. Flesh
  feet removed (the boot is the foot; restore lines are commented in `goblin.blob`). Cleaver and buckler removed (retired
  by this spec). Bandoliers were built and removed ("too busy"; saved in the notes folder). Fit pinned in
  `goblin-kit.test.ts` (tuck, loose-plate standoff, boot/cuff/belt standoff). Walk-pose clip check is by eye
  (`BLOB_POSE=walk`), not a vertex-level skinned test. Open: Blender for hero-quality plate (owner's option, see notes).
  The kit is rigid per bone, so the pads/yoke could be exported from Blender as separate skinned meshes.
- [~] **Phase 3, held weapons: thin first pass done 2026-10-02** (owner: "keep it thin, shotgun first"). The goblin holds the
  player's double-barrel shorty (`GOBLIN_PROFILE`, `shorty-double.glb` as a held prop, no model work), low and aim carries
  checked from 8 yaws with no clipping. [Notes](../dev-notes/2026-10-02-goblin-shotgun/notes.md). Not done: other weapons
  (the flail is the harder grip test), firing, goblin-specific carry angles (the soldier's are used), `chest` carry.
  - `webgpu/goblin-skin.ts` keeps `forearmRadius` 0.028 and `forearmElbowRadius` 0.038, documented as the goblin's
    forearm bar and elbow blob, which phase 1 removed (both constants are unreferenced). `handRadius` 0.046 is
    hard-coded and must stay equal to `goblin.blob`'s hand.
- [~] **Phase 4a, the in-game gait: built 2026-10-02, awaiting the owner's look in motion.** [Spec](../superpowers/specs/2026-10-02-goblin-gait-design.md) ·
  [plan](../superpowers/plans/2026-10-02-goblin-gait.md) · [notes and frames](../dev-notes/2026-10-02-goblin-gait/notes.md).
  "Scheming scamper": `GOBLIN_WALK`/`GOBLIN_RUN` in curve mode on the soldier's stride curves, retimed for 0.56 m legs
  (cruise 1.19, run up to 2.77 m/s, derived and pinned; retimed 2026-10-11 for the 1.70 m goblin: 0.73 m legs, cruise 1.36, run up to 3.18 m/s), stooped (lean 12/18 degrees), carry arms for the shotgun. Foot
  stretch measured: gone (flesh feet removed; only the neck cord stretches, +20 mm, under the collar). Only stills checked:
  tempo, bob, skating and the feel in motion are the owner's gate. The curve source is swappable for a hand-authored clip
  via `npm run gait:curves`.
- [~] **Phase 4b, the Flat's authored poses and clips: first slice built 2026-10-03, awaiting the owner's look.**
  [Spec](../superpowers/specs/2026-10-03-goblin-pose-layer-design.md) · [plan](../superpowers/plans/2026-10-03-goblin-pose-layer.md) ·
  [notes and frames](../dev-notes/2026-10-03-goblin-poses/notes.md). A pure pose layer (`pose.ts`: bone-angle poses and keyed clips,
  angle-space blending, ground-lock), the `cfg.pose` seam in `stepMotion` (writes the targets, pins every point), and the goblin's
  `type`, `recoil`, `sit`, `stand`, `jolt` (`characters/goblin-poses.ts`), checked in the lab (`BLOB_POSE=pose:<name>`). **Still to do:**
  `reach` (the Flat spec's fifth pose), the at-home vest and shorts, hands-on-keyboard contact, the game/sequence wiring, and the
  authoring route for richer clips (the key list is the target for a Blender export; text for now). **Owner feedback fixed 2026-10-03:** the seated "diaper" (pelvis mass hung 17 cm below the hip joint; now a squashed sphere at the joint
  plus glutes) and the belt clipping when seated (belt moved to the waist on `spine1`); both in the notes. **Not re-checked after the
  pelvis change:** the walk, run and recoil poses. Open: the pale shirt lump at the lower back when the spine curls (notes). Original scope note: authoring route (Blender armature -> bone angles, or keyframes) Cautionary case: the bride (shelved
  for janky animation and a sword clipping the body).
  - `goblin.blob`'s neck vertebra bead (`blob head on neck at=0.30 ...`) is a zero-length head-limb prim, so
    `rig-bind.ts` (`ridesHead`, ~line 388) binds it to the RIGID head: it is 94 mm below the skull pivot and will slide
    19-47 mm into or off the neck as the head pitches. Make it a short bar (`bar head on neck from=0.28 to=0.32 ...`)
    so it binds per end, and check with `__sdfLab.heroPosed()`. `female.blob:107` has the same pattern.
- [~] **Goblin to human height: built 2026-10-11, owner look pending** (owner: the player is human-sized and the levels are scaled to them; 1.70 m, a uniform 1.3077 scale-up).
  [Spec](../superpowers/specs/2026-10-11-goblin-human-height-design.md) · [plan](../superpowers/plans/2026-10-11-goblin-human-height.md) · [notes and before-and-after sheet](../dev-notes/2026-10-11-goblin-human-height/NOTES.md).
  A `scale <k>` line in a `.blob`'s `model` block, applied at compile by a typed `scaleBodyDef`; `goblin.blob` `scale 1.3077`, the WAM kit rebuilt at `height 1.70`, cadence 1.31 / 1.84 Hz, `cruise` 1.36, run to 3.18 m/s,
  `gripReach` 0.0518. Gate: the armour fit and the gait in motion (the cadence is an eyeballed starting value).
- [~] **Facial expressions: built 2026-10-13/14, awaiting the owner's look. Since Task 13 (2026-10-15) they are the CINEMATIC
  goblin's only: `goblin-cinematic` (`goblin-cinematic.blob`, `goblin-cinematic-kit.wam` with bare eyes, no sunglasses) carries the
  jaw, teeth, morphs and clips below; the base `goblin` is back to `f81e5b10` (pre-expression head and cost); PR #47's `goblin-home`
  can adopt the variant (notes, Task 13 section).** [Notes, the expression sheet and the
  tuning frames](../dev-notes/2026-10-13-goblin-expressions/NOTES.md) · [spec](../superpowers/specs/2026-10-13-goblin-expressions-design.md) ·
  [plan](../superpowers/plans/2026-10-13-goblin-expressions.md). Built: a `jaw` carrier bone with the lower face split onto it and its
  own hinge (`hinge=0.06` on the bone, at the lip line: the hinge is per body now, `jaw.ts`/`blob-parse.ts`/`rig-bind.ts`); the mouth
  opening at the lip line (Task 3b: the groove gone, an upper ridge, cheek fill, mouth corners and a dark floor added); 11 jagged teeth
  with two fangs, buried at rest; the pure `expression.ts` (channels, keyed clips, blink overlay, `actuate` to a jaw gape and face-sheet
  overrides); the goblin's clips in `characters/goblin-expressions.ts` (neutral, grin, scowl, shout; tuned by eye 2026-10-14); the lab
  panel section "expression", `__sdfLab.holdExpression`/`playExpression`/`blink`/`setJawGape`, `BLOB_EXPR`/`BLOB_GAPE` captures and
  `scripts/goblin-expression-sheet.sh`; `MotionConfig.jawGape` for the actor path. Cost, measured 2026-10-14 in the lab: +47 ms a frame on a face close-up (54 -> 101 ms), +5 ms
  at 2.4 m; the teeth and interior, buried at rest, are about 30 ms of it (notes: trims listed, none applied).
  - [ ] Owner look: is the grin evil enough? (Before Task 13 the kit's round sunglasses covered the painted brows and eyes from the
    front, so with the kit on the expressions differed by the jaw and teeth alone; the cinematic kit has bare eyes.) ([notes](../dev-notes/2026-10-13-goblin-expressions/NOTES.md)).
  - [~] **Task 12 (2026-10-15), built, owner look pending:** the teeth brighter (`color=e0d8c0 gloss=0.35 glow=0.15`; grin tooth/gap luma
    ratio 2.9 -> 9.4 front, 0.95 -> 2.2 at 45 degrees, 3.2 with the morphs) and approach C as a small per-prim morph mechanism
    (`morph=<channel>:<terms>` on a `.blob` blob/bar, pure `morph.ts`, `applyRig` moves the rest geometry before the jaw and head;
    `actuate` outputs the weights; neutral packs bit-identically). The goblin's `smile` morphs 8 existing prims: the opening becomes an
    upturned U, the chin ~1 cm a side wider, the cheeks bunch. Open: the corner knob at 45 degrees and how much chin; the shout's box
    (gape morphs tried and dropped); the rest face's puffier lower jaw is unchanged ([notes](../dev-notes/2026-10-13-goblin-expressions/NOTES.md)).
  - [~] **Task 14 (2026-10-15), built, owner look pending: the teeth are MESH** in `goblin-cinematic-kit.wam` (7 sweeps on `skull`,
    4 on `jaw`, the SDF teeth's layout; material `tooth`), the 11 SDF tooth prims removed (the throat bar and floor stay). rig-bind.ts
    `kitFrames` poses a kit's `jaw` bone with the `on jaw` prims' own transform (a bone frame turns about the skull pivot, not the
    hinge: 1-4 mm off in motion, not opening at all in the lab statue path); tested exact. The SDF hides the buried teeth by depth.
    Tooth/gap luma 10.7 -> 21.5 front, 3.3 -> 7.6 at 45 degrees; the teeth cover a third of the pixels the SDF pegs did. Cost on the face close-up: about -20 to -28 ms at rest, -31 ms on the grin (quiet boots; a noisy first batch is in the notes).
    Open: stouter teeth or a more visible lower row if wanted ([notes](../dev-notes/2026-10-13-goblin-expressions/NOTES.md)).
  - [~] **Task 15 (2026-10-15), built, owner look pending: a grin that does not read as surprise.** `expression.ts` `squint`
    channel (sheet `eyeCheek` arched lower lid, `eyeLidTop` heavy upper lid on browDown, `browDrop`; all default 0, every authored
    sheet pinned bit-identical); face-block `morph <tag> <channel>:<terms>` lines morph the generated face prims (the cheeks rise
    and fill on squint, the brow ridge drops on browDown); the grin's gape 0.204 -> 0.12 rad with wider smile morphs; new clips
    `smile` (friendly) and `surprise` (the control). Grin lit eye 24% of neutral, rendered opening 198 -> 236 px and half as tall.
    Open: the eye is ~6x5 sheet texels, so its shapes are coarse; the friendly smile's mouth barely moves from the front
    ([notes](../dev-notes/2026-10-13-goblin-expressions/NOTES.md), [frames](../dev-notes/2026-10-13-goblin-expressions/smile/)).
  - [ ] Sneer (clip data); the screen-emergence lab wiring after PRs #46/#47. (Surprise: Task 15.)
  - [ ] Decide whether to fix the dead `eyeSquash` in `generateFaceSheet` for every character (it would change every face's eyes).
  - [ ] **1.70 m for the cinematic variant** (merged into PR #47's branch 2026-10-16): `goblin-cinematic` is still authored and
    built at 1.30 m (no `scale` line; its kit and Blender teeth at 1.30), while `goblin` and `goblin-home` here are 1.70. To match:
    add `scale 1.3077`, rebuild `goblin-cinematic-kit` at `height 1.70`, regenerate the teeth (their layout is derived from the
    grin's pose: `goblin_teeth.py` headless), and check `scaleBodyDef` accepts the face rig's `morphs`/`hinge` fields; or move the
    face rig into `goblin-home` ([notes](../dev-notes/2026-10-13-goblin-expressions/NOTES.md), Task 13 section).

- [~] **Bony hands (2026-10-24..26, PR #75).** Owner: "not realistic but fits the character ... bony skinny long fingers".
  - FPV (`scripts/model_goblin_arm.py`, HAND_SIZE 1.4): right `hand_R` a tight fist (FINGERS_FIST), left `hand_L` a flat cradle under the fore-end
    (FINGERS_FORE/THUMB_FORE, explicit GRIP_FORE), `handhold_L` a flat cup for the reload. `Grip_L`/`Grip_R` locators; `game-arms.ts seatOnBar`
    seats the fore hand on the fore-end at load and the fist on axe/flail hafts every frame.
  - Reload (`game-viewmodel.ts` SUPPORT_KEYS, `coverRoll`, `loadEndSec` 1.15 / `snapEndSec` 1.20, `loadStartSec` 0.66): pouch out of frame, over the
    top >= 0.2 m left of the gun, palm-down cover-and-shove, lift above the barrels before the snap, out, under, roll to underhand last.
    Clip sweep: headless capture counting hand vertices inside gun parts each 1/120 s (dev-notes `2026-09-04-fpv-goblin-arms/`).
  - Third person: `scripts/merge-kit-hands.ts` merges the relaxed hand (`assets-source/goblin-hands/goblin-hands.glb`) into goblin and
    goblin-cinematic kits; `.blob` hand is a wrist knob (at=0.25, inside the orb); at-home goblins keep the orb in their marked block — anything that
    needs "the hand ball" takes the BIGGEST prim on the hand bone.
  - Kit flesh (`kit-flesh.ts`): flesh-named kit parts drawn with the settled-gib material (flesh shader lighting), `KIT_LIST_GAIN` 1.0.
  - The hand kit leaves with a shot-off arm (`kitSheds`, from main). Owner playtest 2026-11-22: FPV hands fine. The zombie's kit hands built
    alongside were pulled from the PR (wrist/hand proportions, lighting, speed); see TASKS.md "Zombie kit hands".
  - Open: other weapons' grips; idle grip fidgets (articulated fingers).

## Warbull (cyber-minotaur: flesh + bolted-in machinery, rockets + charge) — second draft from the owner's reference plate 2026-09-27, awaiting kit build + playtest

- [x] **Second draft** (owner rejected the first as the existing bull brutes rescaled): a fresh body from
  `docs/dev-notes/refs/warbull-reference.png` (front silhouette IoU 0.85), face decal cropped from the plate, the
  plate's kit (red cable belt, chrome braces, one shod hoof), the plate's cannon. Gameplay unchanged.
  [Notes](../../docs/dev-notes/2026-09-27-warbull/NOTES.md)

- [x] **Body** (Task 1): `warbull.blob` = `minotaur.blob` x 1.28 (horn tip 2.60 m) minus its painted metal; left
  flesh horn and eye only (the right side is kit); a hump behind the neck; face decal baked from the minotaur mesh
  (`warbull-face.png`, the minotaur's own PNG never existed). `?character=warbull`. 13 pins.
  [Notes](../../docs/dev-notes/2026-09-27-warbull/NOTES.md) · [Spec](../../docs/superpowers/specs/2026-09-27-warbull-design.md) · [Plan](../../docs/superpowers/plans/2026-09-27-warbull.md)
- [x] **Kit authored** (Task 2): `warbull-kit.wam` (hooves, knee cops, hock pistons, spine rack + conduit, reactor + cables,
  steel horn, optic, cheek plate, shoulder cap, gun-arm sleeve; brass collars at every insertion). Pre-flighted without
  WAM by the new `scripts/wam-preflight.ts` (a shadow of WAM's maths, checked against the juggernaut build).
- [ ] **Owner: build the kit** `scripts/build-wam-kit.sh warbull`, then `warbull-kit.test.ts` (13 pins; skips until built).
- [x] **Looks + blinking lights** (Task 3): `chrome`/`cable`/`led`/`core` looks; pure `status-lights.ts` (heartbeat idle,
  strobe on aim, stutter stunned, LED drop-outs with plate damage, red core when enraged) driven by the mind via
  `GameActor.statusLights()`; the lab turntable gets an idle heartbeat.
- [x] **Launcher + rockets** (Task 4): generated `warbull-launcher.glb` (casing swallows the fist, 3-tube indexing
  cluster), grid-solved one-handed `launcher`/`launcherLow` carries, `ROCKET_TUNING` (1 s telegraph, exactly 3 rockets),
  pure `rockets.ts` (slow 9 m/s warheads) detonating through the dynamite path, player blast damage with falloff.
- [x] **Plates on the machinery + the disarm** (Task 5): region plates (`PlateSpec.region`, `kitBones`) so only the metal
  stops rounds; shooting the launcher off drops the prop, ends the ranged mode, turns the core red. Also fixed his head
  pivot (the minotaur rig's neck ends deep in the traps, so the gaze nod swung his head 24-55 cm).
- [ ] Minotaur has the same head-pivot problem (cranium 0.48 m above the neck pivot); fix = the warbull's re-fraction.
- [x] **Charge + brawl + rage** (Task 6): pure `charge.ts` (telegraphed windup, locked line, 3.2 m/s run, one hit,
  wall = 2 s stun); `makeWarbullMind` layers it over the rocket brain, and once disarmed a one-armed brawl brain;
  `MindOutput.runSpeed` makes the legs run the charge; charge hit 30.
- [x] **In the game** (Task 7): one warbull in the arena (slot 1, beside the juggernaut); `?spawn=warbull`.
- [ ] **Owner playtest** (checklist in the notes): look, telegraphs, rocket dodgeability, charge/stun, disarm, brawl.

## Juggernaut (power-armour chaingunner, first soldier variant) — playable 2026-09-26

- [x] **Soldier family trait**: `MotionProfile.family` + `isSoldierFamily()` replace ~37 `name === 'soldier'` checks,
  so a renamed variant keeps injury rules, kit breakoff, casings, footwork, collapse. No behaviour change.
- [x] **Body + kit authored**: `juggernaut.blob` (soldier x 1.15, 1.3x shoulders, no hair) and `juggernaut-kit.wam`
  (power armour, sealed helmet, lenses, backpack). `?character=juggernaut`. [Notes](../../docs/dev-notes/2026-09-25-juggernaut/NOTES.md)
- [x] **Chaingun**: TS-generated `juggernaut-chaingun.glb`, `heavy` hip carry (both hands pinned), `CHAINGUN_TUNING`
  (0.9 s spin-up, 15-24 rounds at ~10/s, sweep, no strafe or back-off), single rounds, spinning barrels, brass casings.
- [x] **Kit built** (`juggernaut-kit.gltf` on main) and `juggernaut-kit.test.ts` green (9 tests: containment, sealed helmet,
  pauldron crown, boots on the floor, rest identity). **Owner playtest 2026-09-26:** "quite decent, does what it says on the tin".
- [x] **Plate armour works** (`plate-armor.ts`): plates absorb rounds until shot off (helmet guards the head), hips bare,
  blasts wound through, pellets never stagger him, slugs do; the kit sheds by the actor's plate state.
- [x] **In the game**: one juggernaut in the arena (`RoomDef.juggernauts`); `?spawn=juggernaut` fills the zombie slots.
  [Spec](../../docs/superpowers/specs/2026-09-25-juggernaut-design.md) · [Plan](../../docs/superpowers/plans/2026-09-25-juggernaut.md)
- [ ] **Armour aesthetic refinement** (owner, 2026-09-26): the power-armour design wants a polish pass (`juggernaut-kit.wam`).
- [ ] Unmeasured: cold boot with the extra `juggernaut@6` crowd type; chaingun audio (spin-up whine, stream, spin-down).
- [ ] *Deferred (owner, 2026-09-26):* the Grenadier variant (gas mask, grenades flush last-known position, dodges dynamite).

## Bride (sword melee enemy) — first pass 2026-09-24

- [x] **Body, face, cloth, kit:** SDF flesh (wrong anatomy, stigmata), corpse-makeup face sheet, shell
  bodice/skirt/veil/hair/stockings, WAM plate+boots+chain+crosses kit. [Notes](../../docs/dev-notes/2026-09-24-bride/NOTES.md)
- [x] **Sword carry + swing:** `swordGuard`/`swordTrail` carries, `STALK` gait, `BRIDE_PROFILE`; phase-keyed
  cleave/sweep/lunge tracks with `fistOnGrip` and pinned arms; jaw gapes on the wind-up.
- [x] **Game wiring:** `?spawn=bride` fights on the sword mind; hits flash/shake/count (no player health).
  `node scripts/bride-melee-gate.mjs 5271 9271` passed as of Task 11 (`64285c82`'s jaw-adjacent
  edits are untested in a browser since). Crowd gate's negative control fails on the base commit
  too (pre-existing, unrelated).
- [x] **Unit-test verification (Task 13):** `tsc --noEmit` clean, all targeted tests pass after the
  kit gained Task 12's `jaw` bone (skeleton parity had caught it; geometry unchanged, WAM rebuild).
- [ ] Perf census vs cultist (fallback-B gate) deferred by the owner (2026-09-24).
- [ ] Polish: jaw red interior + corner tear; plate detail (lames, rivets, rolled edges); the boot
  top edge (reads as a seam against the stocking); the skirt reading as crumpled cloth rather than
  lace ruffles; the veil's crown reading like a nun's coif; the STALK gait's trailing-foot kick
  (reads brisker than a stalk); she doesn't re-face between swings; the head tilts ~45° looking
  around (jaw-gape measurement had to account for it).
- [ ] Out of scope (by design): a second elbow, veil collapse on a head hit, a ranged special,
  real player damage (health), sounds.
- [ ] Room to grow: `MAX_PRIMS` is now 256 (landed on main, see below), so the Task 3 wish-list (third skirt
  tier, hair volume, veil hem, part sweeps) is unblocked; the next wall is 64 prims per cluster.

## Bride — SHELVED 2026-09-30 (owner call; branch `claude/bride-game-lod` keeps everything)

The owner's verdict after playtesting: she looks good, but the animation is janky, the two-handed sword clips
through her own body (hard), and above all **she doesn't fit the game's fleshy, visceral identity**: after the
game-LOD pass she is mostly mesh (lace dress, plate, boots) with a painted face, so little of her is the
cratering, rupturing SDF flesh the game is built on. Not spawned by any level (`?spawn=bride` only). Revisit
only if an idea below earns it.

- [x] **Engine fixes split out and merged to main** (`22390b19`): `kit-bounds.ts` bone-sphere cull (kit pose was
  ~75 ms/frame for a live armoured enemy: `SkinnedMesh.computeBoundingSphere` CPU-skins every vertex); O(1) kit
  support index; allocation-free `pack.ts` (byte-pinned by `pack-golden`); the `setSdfScale` / upscaler mismatch
  guard + `applyShipDefaults` pinning the shipping 0.5 scale (captures 2026-09-13..09-25 at scale 1 with the upscaler
  on were broken: a 2x-zoomed corner); vite ignores `.lab-tmp`; the stocking band / thigh drip ride the thigh (the
  lunge stretched them to 1.1 m); lunge foot planting (`plantReach`, inert unless set).
- [ ] **On the branch only, not merged** (42 commits ahead of main at the merge `c3171913`): `bride-game.blob`
  (registry `bride` = game LOD, `bride-hd` = the full-detail file for cutscene renders), 63 prims vs 94 (-52.9%
  prim evaluations, census in `docs/dev-notes/2026-09-24-bride-perf/COST.md`), painted game face sheet with glowing
  red eyes, cloth as breakable kit mesh (lace tears off without sparks), orb hands on both kits, the bride glow
  (surface emissive packed in `meltCfg.w` by `glow-pack.ts` + cold room light `game-glow.ts`).
- [x] **Kit-beam flashlight merged to main** (`88512f4a`, owner approved after playtest 2026-09-30): kits and enemy
  held props are lit by a twin of the flashlight fitted to the SDF body beam (`mesh-beam-fit.ts`, `kit-lights.ts`;
  kits used to get 28.6x albedo at 1 m against the bodies' 3.5x and clip to white). The twin follows the flashlight
  gate (dark until the night-train torch pickup) and is skipped by `levelSceneLights`; `?kitbeam=0` restores the
  old kit lighting. Not covered: the player's FPV gun/hands (separate glTF, still chrome-white under the beam).
- [ ] **Why she was slow:** not her SDF prims (she was already ~0.5x a cultist per frame) but the kit CPU stall
  above, then prim count for the GPU march (shells cost 3-5x their prim share: grouping, not count). Frozen
  (`?frozen=1`) benches never run the kit loop: time LIVE legs too (`scripts/bride-timing-check.sh`).
- [ ] **Known, unfixed:** animation jank; sword clips her body on the wind-up; the lunge glides her feet (no step);
  one skull prim stretches ~8 cm in swings; lace still clips at melee range under the flashlight.
- [ ] **Damage model (designed, not built):** she "comes apart at the seams" because she has no HP (zombie meter),
  her limbs are 2-3x thinner than a zombie's against a fixed pellet sever radius (pellet-on-arm severs 47/50 vs
  0/40), decoration prims act as fake joints (`connectivity.ts chainOrder` / `missingLimbs`), plate absorbs nothing
  and corpses keep severing. Spec `docs/superpowers/specs/2026-09-25-bride-damage-toughness-design.md`, plan
  `docs/superpowers/plans/2026-09-25-bride-damage-toughness.md` (both on the branch). **Main has since built much of
  this** for the juggernaut: `plate-armor.ts` (per-plate HP, no wound while intact, shed at zero) and the soldier
  family trait with regional injury: re-plan on those, do not build the plan's plate tasks. Owner direction for her
  damage: blood on white (lace stains) + hit reactions that carry it (flinch on every hit, stagger on heavy hits
  that cancels her swing, later angry recovery) + 3-4 death performances handing off to ragdoll, intact except
  dynamite and headshots (kneeling bride as the signature).
- [ ] **Ideas to revisit her:** (1) *the unveiling*: pristine until shot; the lace/plate tear off (built) to reveal
  a raw, fused torso with the rib window and red seams from `bride.blob`: a one-day spike, judged in one
  playtest; if it doesn't make her feel fleshy, leave her shelved. (2) make her a one-per-level *set piece* (chapel,
  train car) with a scripted arrival and authored death, not a regular enemy. (3) keep her kit/face pipeline as a
  pattern for a future mesh-heavy enemy.

## Prim ceiling 128 -> 256, per-body texture width — done 2026-09-24

- [x] **`MAX_PRIMS` = 256** (flesh + bone). Each body's data texture is `primStride(total)` wide: 128 up to 128
  prims, then 192/256, so the shipped cast pays nothing. Crowd types size from their first body; lab hero is 256.
- [x] Gates: bench stills A/B/C/CZ and the game crowd path's float march target + prim-work buffers byte-identical
  to base; melee `sdf:march` 13.9-14.7 vs 13.4-14.7 ms; cold `drawOnce` median 1218 vs 1242 ms (noise, load ~12).
  Costs per width in `.claude/skills/authoring-sdf-characters/reference.md` ("Primitive budget").
- [ ] Next wall for the bride: **64 prims per cluster** (`MAX_CLUSTER_PRIMS`) — hair + face both land in `head` (34 now).
- [x] 2026-09-26 `game-context-coverage` green again: `spawnOverride` -> `ctx.boot.spawnOverride`, `artScene` -> `ctx.world.artScene`.
- [x] 2026-09-26 `blob-measure` "clears the flag" green again: the half-blend default (3662c1ca6) moved the mouse's
  fingertips from ~0.74 to ~0.76 of height, into the old `--range 0.75:1` legs window; the window is now `0.8:1`.

## Thin-prim "lines in the air" (bride) — fixed 2026-09-24

- [x] **Not a renderer bug: a rig bind.** `bindRig` bound each prim end to the nearest rig point of the WHOLE body,
  so the bride's 10 cm thigh drip rode her hand and stretched to 45 cm when the arm moved. Distal joints (elbow/knee
  and beyond) now bind only their own limb's prims. Also fixes minotaur, schoolgirl(-alt), female, cyclops binds.
  Gate: `rig-bind.test.ts` (cast-wide) + `characters/thin-fixture.blob`. Bride's drip can go back to 10 cm.
- [ ] **Other posed-vs-rest stretch, pre-existing, separate cause** (frozen lab pose, prim length change): gnasher
  skull line 315 +46 cm, cyberdemon chest 195 +26 cm / spine 202 +17 cm, minotaur shin/foot 324/375/379 +11-17 cm,
  goblin/gnasher feet +8-10 cm. Candidates: pelvis-root binds, own-chain knee/ankle drift. Not investigated.

## Cultist (cloaked zombie) + SDF-cloth spike — first pass 2026-09-23

- [x] **New character `cultist`**: hooded robed zombie, the costume all `shell` cloth; skirt swings on a `hem`
  Verlet pendulum, wind gusts push it; `GLIDE` gait keeps legs in the robe. 11 tests. [Notes](../../docs/dev-notes/2026-09-23-cultist/NOTES.md)
- [x] Face passes 2-3 (scowl brow, socketed eyes, hooked nose; heavier jaw + teeth), khaki robes; variant
  `cultist-cowled` kept (lower face hidden). Owner: good enough to merge (2026-09-23).
- [x] **Tommy gun**: cultist-smg.glb (Blender script), GLIDE_CARRY + low/aim carries, `profile.gunner` -> soldier
  brain on SMG_TUNING (bursts), rounds aimed at chest height. Game: `?spawn=cultist`. Palette/sheet now per-character.
- [x] **Playtest 2026-09-24 fixes**: cultists are SOFT targets (`MotionProfile.soft`: first bullet/blast kills); robe hits
  are painted decals (blood soak / scorched hole), never carved and never severing; the hem kick that spun the robe
  is gone; a kill throws the body along the shot (`soft-death.ts`); the hood drops on death (`.blob` `when=alive|dead`,
  `death-state.ts`). Soldier unchanged (still carved).
- [ ] **Cultist perf pass** — IN PROGRESS, paused for a quiet machine. Landed: upper-bound cull (all characters, -31% cultist
  / -34% zombie prim evals, pixel-identical). Findings + next steps: [PERF.md](../../docs/dev-notes/2026-09-23-cultist/PERF.md). Original plan:
  cut hidden flesh under the robe, merge robe shells, consider baking the hands (owner: no digit-level damage needed).
  Owner open to a mesh/baked robe if SDF can't get near ~1.5x a zombie.
- [x] **SDF-cloth cost spike (2026-10-26)**: [notes](../../docs/dev-notes/2026-10-26-sdf-cloth-cost/NOTES.md). Counters, game close-up,
  zombie = 1.00: paint or flesh-OFFSET trousers 1.00-1.01x, five shell trousers 1.48x, the cultist's robe 2.07x (arena 1.30x).
  The robe's cost is STEPS near its silhouette, not prims. Landed: taper-aware outer-hull chain (-7% robe close-up).
- [x] **Rasterised cloth proxy** (`cloth-proxy.ts`): each shell's own fitted mesh in the outer hull instead of spheres.
  Robe close-up -21% -> **1.64x** a zombie (1.55x without `warp=`), arena 1.18x. `?clothproxy=0` for A/B.
- [x] **Cloth that reads as cloth** (owner: the robe "moves and looks like SDF flesh"): painted shells now shade as
  fabric (no scatter/wet/skin noise, wrap + sheen, dye mottle), shading-only pleats round each shell's axis, and
  walking drifts the folds (`CLOTH_WALK_DRIFT`). Zero march cost. [Notes](../../docs/dev-notes/2026-10-26-sdf-cloth-cost/NOTES.md).
- [x] **Cultist hood as cloth** (owner: "drape on the head ... not a hard helmet"): a back drape onto the shoulders,
  a slumped shell peak (the solid one caused the "onion" rings in the opening), dark linings, thinner sheets, and a
  cloth-only tight accept for real-thickness edges. Robe zombie 1.70x a zombie close-up.
- [ ] Next for cloth: a bending hem (`hem2`/`hem3` chain) instead of one rigid cone; folds that answer turning; a
  per-prim cuff (hem lip from the flesh offset); `?shadebound` after an owner look at its outliers.
- [x] **Analytic normals working again** (dead since 2026-09-29: the zombie's tapered foot bar failed `ngBody` on
  every pixel). Tapers, shells and chamfers now have gradients, and skipped groups no longer veto. Close-up prim
  work −31% bare zombie, −25% robe, −29% trousers; arena −13 to −15%. [Notes](../../docs/dev-notes/2026-10-26-sdf-cloth-cost/NOTES.md),
  follow-up 4. Still on the taps: strands, hem rims.
- [x] Analytic gradients for bends (coneBend) and boxes (2026-10-27, follow-up 4b): the soldier has no reason-1
  pixels left. The saving is small (−1 to −2%), because only 5% of its hit pixels were failing.
- [ ] **Cloth feel**: hood and robe read stiff (owner). Options: more pendulum points (hem flare ring, hood tail),
  travelling warp waves driven by velocity, or a prebaked cloth sim. Robe distortion on the death throw.
- [ ] **Hip fire**: the cultist fires from the shoulder; owner wants a random mix of hip and shoulder bursts.
- [ ] (minor) **Head-explosion bench in the blood lab**: a head on a stake, sliders for the Scanners pop (swell time/size,
  burst drops/scraps/speeds, clump count, eyeball arc) and scrub/replay back and forth. Owner idea 2026-09-24.
- [ ] Cultist polish: own `aim` carry (left hand on the foregrip), player damage (no player health yet), SMG audio.
- [x] **Cloth hit reactions** — paint yields inside wounds (scorched fray); heavy rounds tear + reveal, small
  calibre = dark bullet hole (flags bit 1), size-scaled fillet, hem kick. Lab: Ctrl-click = SMG hole. Fibre puff w/ SMG.
- [ ] *Idea (owner, not this session):* flammability tiers — clothed characters catch/burn differently from bare flesh.

## Broodmother (spider-bodied temptress) — first pass 2026-09-22

- [x] **New character `broodmother`**: SDF body (`broodmother.blob`, prose-authored, Vore lineage but fleshy):
  slim woman out of a spider cephalothorax, 8 flesh legs, 3 orbs, prim face. 120/128 prims, 13 tests.
  [Notes + frames](../../docs/dev-notes/2026-09-22-broodmother/NOTES.md). Awaiting owner look.
- [ ] **Spider gait**: static in the lab — `gait.ts` maps no joint for spider leg bones. Alternating-tetrapod
  leg cycle + torso sway. Not started: attacks, brain, sounds, game-page spawn.

## Ogre (chainsaw brute) — first pass 2026-09-22

- [x] **New character `ogre`**: SDF body (`ogre.blob`, prose-authored, Quake-ogre lineage), WAM kit (belt, kilt,
  breeches, boots, bracers), Blender-scripted chainsaw PROP held two-handed via a new `saw` carry, `STOMP` gait +
  `OGRE_PROFILE`. 25 tests. [Notes + frames](../../docs/dev-notes/2026-09-22-ogre/NOTES.md). Awaiting owner look.
- [x] Calf through the breeches mid-stride and the kilt's back-hem V — fixed (deeper calf backs, belt/kilt refit).
- [x] Bent face prims lost their bow under a turned head (`applyRig` did not rotate `bend`) — fixed; lips painted.
- [x] Owner pass 2026-09-22: red glowing eyes, long pointed nose, thick parted lips, low hunch KEPT, long ape
  arms, chainsaw now DRAGGED one-handed behind him (new one-handed `drag` carry: `oneHanded`, `rightPole`).
- [ ] Polish: thigh-root lobes read as buttocks above the belt from behind; gut blend; hunch hides the mouth
  from above; saw nose floats a few cm off the floor.
  Not started by design: attacks (saw swing / grenades), brain, sounds, a game-page spawn.

## Character blends and zombie heading — owner accepted 2026-09-17

- [x] Half-strength round flesh blends, matching CPU/GPU/gib geometry, and heading-dependent torso/foot/attachment fix on main.
  [Wrap-up, measurements, verification and lessons](../../docs/dev-notes/2026-09-17-character-blends-wrap-up.md).

## Skeleton migration wrap-up — 2026-09-08

- [x] Mesh actor skeletons accepted and merged into main; now the forward default, including production.
- [-] Further aesthetic tuning paused; cavity brightness remains open. [Handoff](../../docs/dev-notes/2026-09-07-skeleton-comparison/wrap-up.md).

## Roster — bloatmaw — 2026-09-09

- [x] `bloatmaw` merged (`5aae04b0`): a floating flesh ball, mostly mouth, with
  tiny shackled arms. Third prose-brief character; the roster's FIRST legless one.
- [x] Floating solved deliberately: `stance` OMITTED (grammar knows only
  humanoid/digitigrade) so `checkStance` is off by choice; hover gap 0.302 m named;
  a vestigial spine chain keeps the gait wiring happy — `gait.ts` `leg()` returns
  zero offsets for a missing chain, so the shamble degrades to root sway.
- [ ] Brow still reads as a flattish lid, not a fleshy ridge with sockets; the
  little wings are barely visible. Both are "does it read?" calls.
- [!] ALL FOUR ROUNDS WERE AUTHORED BLIND — the Chrome sandbox fix
  (`70147f98` + `7c20c17a`) landed only after r4. The next pass is the first that
  can see its own frames.
- [-] Ships `blob:silview` / `blob:inspect` — CPU renderers the blind runs wrote
  for themselves. Useful; keep.

## Roster — gnasher — 2026-09-09

- [x] `gnasher` merged (`982024f3`, polished `dec159cb`): a hunched pink flesh
  brute. Second character from a PROSE BRIEF only. SDF flesh + horns/tusks WAM kit.
- [x] Round 1 was authored BLIND (deepseek-v4.1-flash) and committed three of its own
  failing pins, skipped its kit and never rendered. Rounds 2-3 ran on `deepseek-v4-flash-vision-exp` and fixed all three by moving GEOMETRY, not thresholds.
- [ ] Still thinner from the side than the front promises. The arm-daylight pin
  (`> 0.038`) caps torso width, so going further is a deliberate trade, not more tuning.
- [!] `blob:render-check` not run on it (owner accepted on manual turntable review).
- [-] `scripts/gnasher-{silhouette,head-colour}.ts` are general CPU analysis tools
  despite the names — rename generically when a second character wants them.

## Roster — cyberdemon — 2026-09-08

- [x] `cyberdemon` merged (`bc95b19f`): the first character authored from a PROSE
  BRIEF ONLY — no reference mesh, no plate. SDF flesh + WAM kit. [Spec](../../docs/superpowers/specs/2026-09-08-cyberdemon-character-design.md).
- [ ] Two accepted cosmetic weaknesses to fix later: the lit eyes read as a cyan
  visor band (the failure mode `face.ts` documents), and the red chest cabling reads as a flat band, not bundled loom.
- [!] Its dispatch run CRASHED with dispatch-ui and committed nothing; the work was
  rescued off the worktree. `blob:render-check` has not been run on it.

## Ideas

- [ ] **A monster with dangling jelly-orange tubes** (owner, 2026-10-03): the slug-burst's scalp flaps (`head-flap.ts`,
  the leaf's rim-hinged flap piece) read as wiggling orange tubes on the zombie, "quite creepy", so they are off there and
  can be the signature of a new creature. See [build notes](../dev-notes/2026-10-02-head-burst/NOTES.md).
