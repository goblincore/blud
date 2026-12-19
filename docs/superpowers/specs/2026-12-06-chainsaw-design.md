# The chainsaw: the saw in hand, the saw wound, cutting through — Design

**Original design, 2026-12-06.** The weapon and balance changes merged on 2026-12-19.
See the [implementation notes](../../dev-notes/2026-12-19-chainsaw/NOTES.md) for current controls, timing and limits.

**Branch:** `claude/chainsaw-weapon-impl-d62596`
**Follows:** [cut wounds](2026-10-03-cut-wounds-design.md) (which named the chainsaw as a later caller and left "severing
through a limb with a cut" out of scope), [the axe](2026-10-04-axe-and-head-split-design.md),
[limb toughness](2026-11-02-limb-toughness-corpse-integrity-design.md) and the
[crown and crater-wall POM spike](../../dev-notes/2026-12-03-pom-spike/README.md) (sections 4 to 6).

## 1. Why

The owner wants a Doom-style chainsaw: a first-person saw, and wounds on enemies that fit it. The axe's cut and the
flail's craters are the nearest existing tech, and neither fits. The saw needs a wound that grows while the bar is
held in, much more violent than an axe cut, and it needs to cut a body in two where the bar is, with an animation of
the cut going through.

What exists, and what it cannot do (read 2026-12-06):

- **Cut wounds** (`cut-wound.ts`, `stampCut`): a ragged lipped slot riding one primitive, at most 0.35 m long, stamped
  once. Nothing grows a cut over time, and a cut never severs.
- **Severing** (`sever.ts` `severLimb` / `severDistal`, `connectivity.ts`): only at joints between whole primitives.
- **Capped pieces** (`gib-parts.ts`): a blast already splits the torso into chest, abdomen and pelvis, each sealed at
  its cut plane by extending the boundary primitive and subtracting a large sphere beyond the plane.
- **Stumps on the live body:** a sever stamps a stump wound, and the wound texture has a cap row (`ROW_WOUND_CAP`).
- **Crown wounds** (`?crown`, `crown-flag.ts`): a thin flared wall of flesh thrown up and out round a crater's mouth.
  Flagged off. It skips cuts on purpose.
- **Crater-wall POM** (`?pom=wound`, `wound-relief.ts`): torn-meat relief inside wound walls, with `pulp` and `shred`
  presets. Flagged off.

## 2. Decisions (owner, 2026-12-06)

1. **The saw cuts anywhere, torso included:** limbs, the neck and the torso, on the plane the bar is on, not only at joints.
2. **Handling: hold to grind, the sweep steers.** Hold fire to rev and push the bar out at the reticle. The bar rests
   level. Dragging the aim while cutting drags the cut, and the drag direction sets the cut plane. Holding still bores
   in and cuts level.
3. **The model is a low-poly Blender mesh**, with a normal map and a scrolling chain texture.
4. **Approach A: a plane sever on the existing piece path** (section 5). Rejected: a split field in the march shader,
   as the head split is (its cost is per cut body, about +4.4 ms at 0.6 m for one head); baked mesh pieces (mesh does
   not match SDF lighting, and a mesh piece cannot take more wounds).
5. **A torso cut is a kill; both halves die.** A crawling upper half is a later feature on the same cut.
6. **Use the crown spike's splayed rim** for the sawn lips (section 4).

## 3. Milestone 1: the saw in hand

**The slot.** Weapon slot 9 (`Digit9`, free today), `WeaponSlot` `'chainsaw'`, always owned in the dev harnesses. The HUD
reads `9 CHAINSAW (hold to cut)`.

**The model.** `public/assets/lab/chainsaw.glb`: engine block, rear and top handles, bar, chain. Low-poly, detail in a
normal map. The chain is a texture scrolled along the bar's edge at a speed that follows the rev. Held in both goblin
hands (`goblin-arm.glb`) on the aim rig. Its albedo is calibrated dark for the torch, as the brain gib and the flail
were, and it gets its own light list (`viewmodel-lights.ts`). It must be framed for the narrow field of view (58 main,
46 fisheye).

**`saw-pose.ts` (pure).** The view-space pose from a small state: `idle` (engine shake), `rev` (lean in, the bar pushed
out along the aim), `bite` (a judder whose size follows the cut's depth rate), `through` (a kickback and a lurch forward
when a cut completes), `release`. All timers take player time, so bullet time slows them.

**`saw-contact.ts` (pure).** The bar is a segment from the rig out along `aimDir(ctx)` (free aim; never the camera
forward), `SAW.reach` = 0.9 m. Each tick it is traced against the posed bodies in reach. It returns the actor, the skin
point, the bar's direction and the chain's direction at that point.

**`game-chainsaw.ts` (renderer side).** It follows `game-axe.ts`: the armed gate (live slot, `slotReady`,
`!loopBlocksInput`), blur and pointer-lock loss release the trigger, new bindings go on `ctx`. Not a recorded demo
verb.

**Pull-in.** While biting, the player is drawn toward the contact point at `SAW.pull` (0.4 m/s to start, tunable, 0
switches it off).

**Seams (`game-seams-chainsaw.ts`):** `saw()` (state), `sawPress()`, `sawRelease()`, and `sawCut(id, a, b, normal,
depth)` (stamp or grow a saw cut directly).

## 4. Milestone 2: the saw wound

**One growing cut per bite (`saw-cut.ts`, pure).** The saw owns at most one live cut on an actor. Each tick in contact:

- the contact point, in the body's frame, joins the bite's samples;
- the cut's segment is refitted to the samples (first to last, clamped to `CUT.maxLen`); past the clamp the bite closes
  that cut and opens a second one that continues it, at most `SAW.cutsPerBite` = 3;
- the blade plane is refitted: its normal is `cross(drag direction, bar direction)`; with under `SAW.minDrag` (2 cm) of
  drag it is the level plane through the bar;
- the depth grows at `SAW.depthRate` (0.25 m/s to start) up to the through test of section 5.

The wound is rewritten in place in the ring (the same slot), not stamped again, so a held saw costs one cut, not one a
tick. The ring gains an `update(id, wound)` beside `stamp`. A saw cut is protected from eviction and merging while its
bite is live.

**Calibre.** `SAW_CALIBRE = { kerf: 0.035, lip: 1.1 }`, with the depth driven by the bite. The axe's is kerf 0.022,
depth 0.10.

**The sawn look.** A new wound flag, `sawn` (a new bit in `ROW_WOUND_FLAGS`; `torn-lips.test.ts` pins the flags and
must be updated with it):

- **Splayed lips.** The crown's wall, extruded along the cut instead of revolved round a crater: on each side of the
  kerf a thin flared wall rises from the lip line, leans out and curls, and breaks into fingers along the cut's
  length. It is the crown's 2-D profile in (out from the kerf, up from the old skin) with `t` along the segment in
  place of the angle. The wall on the side the chain throws toward is taller (`SAW_CROWN.throwBias`). It rises while
  the bite is live, flutters with the chain, and settles when the saw leaves. It wears the wound's deep colour, as the
  crown does.
- **Mulched interior.** With the wound relief on, a `sawn` cut reads the `shred` preset turned to run along the chain,
  and `pulp` at the floor.
- **What the crown needed, the saw's walls need too:** the finite-difference normal on wall pixels (`gCrownTouch`), the
  re-fold pre-scan's amplitude, and reach. A cut's bound is its segment's capsule; the walls' height is added to it,
  and a test pins the margin as the crown's does.
- **Flags.** The crown and the relief are compile-time flags, off by default, and off they leave the shader text
  byte-identical. The saw's walls and relief compile in under their own switch, `?saw=plain` turning them off, so the
  saw looks right by default without turning on crowns for craters. The march golden moves once, with this milestone.
  Cost is paid only in reach of a `sawn` wound.

**Around the wound.** A continuous spray along the chain's direction while biting, flesh bits, blood building on the
bar (as `flail-blood.ts` does on the ball), a heavier bleed than the axe's, and a meter credit and stagger through
`a.blast`. (Corrected 2026-12-07: this read "flesh bits (`flesh-bits.ts`, inside its cap of 24)". The marched SDF bits
are off by default and their cap is 10, not 24. The saw throws mesh meat chunks from a pool of its own, cap 10:
section 12.)

**The body on the bar.** While a bite is live the actor is held in a saw-locked judder (a stagger state that shakes the
cut cluster and stops the walk). This is the reaction, and it also bounds a known limit: a cut rides the actor's rigid
frame and drifts on an animating limb.

## 5. Milestones 3 and 4: cutting through

**The through test (`saw-cut.ts`).** The thickness of the body across the cut plane at the cut is measured on the CPU
field (`sdBody`), along the bar's direction through the cut's midpoint. The cut goes through when its depth passes
`SAW.throughFrac` (0.85) of that thickness.

**`plane-sever.ts` (pure).** `planeSever(body, plane, seed cluster) → { near, far, capNear, capFar }`:

- flesh primitives are partitioned by the side of the plane their centre line lies on, walking the body's connectivity
  out from the cut cluster, so only what hangs off the cut goes with the far side (cutting a forearm takes the hand,
  not the other arm);
- a primitive the plane crosses is copied to both sides (`sourceIndices` already supports copies) and each copy is
  sealed and capped at the plane, by `gib-parts.ts`'s seal and cap, lifted into a shared helper;
- bone primitives are partitioned the same way, so each face shows bone in section;
- the live body keeps its primitive order and alive flags (the fold is order-sensitive; `sever.ts` explains why).

**Milestone 3, limbs and the neck.** The far side becomes a ragdoll piece through the existing `detach`. The live body
gets a stump wound at the plane, flagged `sawn`, so the stump has a frayed collar: the crown's revolved wall round the
stump's axis, short, torn by the chain. A neck cut is a decapitation and goes through the head-pop path. The saw
ignores joint toughness, because it cuts where the bar is. Gunshot severing does not change.

**Milestone 4, the torso (zombie first, by `characterName()`).** Both sides become pieces and the actor dies. The
upper piece carries the head and whatever arms it still has.

**The animation of going through:**

- the last 15% of the cut: the judder peaks, the spray doubles, the slot's walls splay to full height;
- a limb: the piece drops away along the plane with a push from the chain's direction; the stump pumps;
- the torso: the upper half slides off the lower along the plane for about 0.3 s before the ragdoll takes it; the lower
  half stands for `SAW.standSec` (0.4 s) and then buckles; organs and gut ropes spill from both faces
  (`organ-reach.ts`, `game-bleed.ts`);
- the saw: the `through` pose, a kickback and a lurch.

**The mesh skeleton.** `skeleton=mesh` is the default. A bone segment the plane crosses needs a clip plane on each
side's copy, as the split skull has (`skeleton-spike/mesh-renderer.ts`). This is the least certain part of the design;
the plan measures it first, and the fallback is to hide a crossed segment and let the bone primitives' section stand.

## 6. Testing

- **Pure (vitest):** the contact trace; the plane fit (level with no drag, from the drag otherwise); cut growth and the
  hand-over to a second cut; the through test; `planeSever` (the partition by connectivity, crossed primitives on both
  sides, complementary caps, the two sides adding up to the body at the frame of the cut); `saw-pose` timing under
  bullet time; the walls' reach margin.
- **Pins to update, and run by hand** (they are outside `test:changed`): `torn-lips.test.ts`,
  `bone-exposure-yaw.test.ts`, the march golden, `game-context-coverage.test.ts`, `game-weapon-slots.test.ts`.
- **The gate, `scripts/chainsaw-gate.mjs`:** driven by the seams, with `setAimPoint` off-centre. A bite grows one cut;
  a drag tilts the plane; a forearm, a thigh, a neck and a waist go through; the piece counts and the death are read
  back; frame cost before and after.
- **Stills** for the owner's look calls at each milestone, with wound ages pinned (a frozen actor does not age its
  wounds).
- **Cost.** Measured with `timeDraws` on a quiet machine, a zombie at 0.9 m: one growing saw cut, with and without the
  walls. For scale: three axe cuts cost 4 to 5 ms there, and a crown about +2 ms.

## 7. Out of scope

- A crawling upper half.
- Torso cuts on characters other than the zombie (limb and neck cuts work on every gore body).
- Cloth, sparks or marks on level geometry, fuel, sound.
- Turning the crown or the relief on for other wounds.
- The Rust/wgpu port (the WGSL is written to port; the logic is in pure modules).

## 8. Open questions for the plan

1. Whether the ring's in-place update needs anything in the bounded visual row order (`writeWounds` leaves null caps
   untouched; a stump may land on a previously capped row).
2. How flat the sphere cap is across a full torso, and whether a crossed primitive in a smooth blend leaves a seam at
   the plane.
3. The mesh skeleton's clip (section 5).
4. Whether the saw's walls can share the crown's code path under one switch or need their own copy of the profile.
5. The ragdoll for two torso halves: joint sets, and the lower half's standing beat.

## 9. As built (milestone 1, 2026-12-06)

What differed from section 3. Numbers and photos: [NOTES](../../dev-notes/2026-12-06-chainsaw/NOTES.md).

- **The pull-in is not built.** It moves to milestone 2, with the bite that gives it a reason.
- **The seams are in `game-seams-fire.ts`** (`saw`, `sawPress`, `sawRelease`), beside the rod's and the axe's. `sawCut`
  comes with milestone 2.
- **No normal map on the body yet.** The chain's scrolling texture is in.
- **Four phases, not five:** `idle`, `rev`, `bite`, `through`. A saw winding down reports `rev`; there is no `release`.
- **The bite's shake follows a smoothed in-flesh value**, not the cut's depth rate, which does not exist until milestone 2.
- **Pushed out, the saw is rolled flat** (`SAW_POSE.out.rot[2]`), because a saw held still cuts level, and the bar
  converges on the aim from the lower right instead of lying along the eye's aim line (end-on it read as a stub).
- **A bite survives 0.15 s without contact** (`SAW.biteGrace`), so a contact flickering on a limb's edge is one bite.
- **The saw's press and release are recorded input** (they go through `applyMouseButton`), unlike section 3's "not a
  recorded demo verb". A blur or a lost pointer lock queues the recorded release.
- **The trace ignores level geometry**, as the rod's does.

## 10. As built (milestone 2a, 2026-12-06)

Milestone 2 was split, as the axe was: **2a the growing cut** (built, below), **2b the sawn look** (open: the `sawn`
flag, the splayed lips, the relief interior, `?saw=plain`, the march golden, flesh bits, blood on the bar). 2a changes
no WGSL: the cut wears the existing cut look at the saw's calibre. What differs from section 4:
[plan](../plans/2026-12-06-chainsaw-m2a-growing-cut.md) · [notes](../../dev-notes/2026-12-06-chainsaw/NOTES.md).

- **The cut is two ends, not a fitted sample list.** `saw-cut.ts` keeps the first contact, a drag direction latched
  once the drag across the bar passes `SAW_CUT.minDrag`, and the least and greatest reach along it. The cut only grows
  (out and back keeps the long cut). Drag along the bar is depth, not length. The plane's normal does not flip with
  the drag's direction. The turn from the level slot to the dragged one at the latch is a snap, not a blend.
- **A still bite's slot is 0.24 m**, not the bar's height. `stampCut` clamps kerf and depth by the slot's half-length;
  at 0.10 m the saw cut came out narrower than the axe's (kerf 0.015) and 0.07 m deep.
- **Protection is `Wound.live`**: `pushWound` never takes a live wound as its victim. Cuts already never merged.
  `WoundRing.update` rewrites by event id and keeps the wound's age.
- **Open question 1, answered.** A body with bounded wound rows draws from `shared-wounds/torso.ts`, so a rewrite
  also swaps that list's fallback copy (`replace`). A torso cut on such a body still feeds a region preset and shows
  no slot; the rod's and the axe's do the same.
- **The body on the bar is beats, not a new stagger state** (`SAW_CUT.beatSec` 0.1 s): a flinch with meter credit, a
  rig shake along the chain that alternates, and the mind's stagger hold renewed (`ZombieActor.sawHold`). One beat a
  bite, past 0.5 s, is a `'blast'` reaction: what staggers a soldier and can start a soft target's death.
- **`cutsPerBite` bounds one stretch of cut, not a whole drag.** When the bar leaves the open cut (past its frozen
  end, or sideways off its line) the bite ends and the next tick opens another. A contact flickering between two
  bodies keeps the first until it has gone `SAW.biteGrace` without contact.
- **One bleed emitter per cut.** The bleed registry and the blood stream ids key on the wound OBJECT, and a rewrite
  makes a new one, so the harness bleeds each cut through the object it was stamped with (its first centre and
  length). Gouts every 0.5 s.
- **The pull is forward move intent** (`SAW_CUT.pull` 0.35), one tick late, zero while the loop blocks input or a
  seam holds the player. **`pullStop` is 0.75 m, not 0.45:** below that the pull walked a held body backwards (crowd
  separation keeps a live body 0.76 m off). With 0.9 m of reach that leaves about 0.13 m of travel: the pull barely
  acts, and wants the owner's call (more reach, or no pull).
- **Depth stops at `CUT.maxDepth`** (0.15 m) and at `CUT.thickFrac` of the flesh. The through test is milestone 3.
- **Known limits.** The cut rides the body's root frame (position and yaw), not the struck primitive's: on a
  swinging limb it can drift or re-land on what is behind. Each beat re-poses and re-uploads the body (10 Hz) on top
  of the 30 Hz wound rewrite; unmeasured. A long frame's beats are credited in one. Soldiers and cultists were not
  gated, only the zombie.

## 11. As built (milestone 2b, 2026-12-06)

2b was cut down to **the sawn walls**: the splayed lips, their colour and the stain round them. Inside the cut the
look is still the plain cut's. What differs from section 4:
[plan](../plans/2026-12-06-chainsaw-m2b-sawn-walls.md) · [notes](../../dev-notes/2026-12-06-chainsaw/NOTES.md).

- **Moved to 2c, and why.** The mulched interior: the relief (`wound-pom.wgsl.ts`) compiled only under `?pom=wound`
  on this branch at the time, and the cut's carve cannot be roughened because it is mirrored term for term on the CPU
  (`cut-wound.ts cutCarve`) for every trace. Blood on the bar and flesh bits: their own paths. (Corrected 2026-12-07.
  This bullet said the relief "skips cut faces on purpose". It does not: `cutFace` is the HEAD SPLIT's open-face gate
  (`split-hit.wgsl.ts`), 0 on every axe or saw cut, and the relief has run inside cuts wherever it is compiled in,
  which is everywhere since `main` made `'wound'` the default (PR 148; `?pom=off` drops it). It also said the
  flail's blood is "a material mask built into its own model": the flail's masks are computed in the shader from
  geometry position, and its GLB carries nothing for blood.)
- **The walls are the crown's profile along the cut** (`march/saw-walls.ts`): the same 2-D profile in (out from the
  kerf, up from the old skin), with the cut's along coordinate in place of the angle. `sawWall` is generated WGSL,
  blended into the cut branch of `applyWounds` (`sawTerm`); `sawAtHit` reads the walls at the hit for the shading
  (`wallHitCapture`). It is spliced at five files: `fields/wounds.wgsl.ts`, `body/trace.wgsl.ts`, and the post blocks
  `wound-masks`, `shading-normal` and `wound-pom`.
- **Two flag bits ride the cut's record**: `sawn` (128) and `live` (256) in `ROW_WOUND_FLAGS.x`, from `Wound.sawn`
  and `Wound.live`. The harness marks its wounds `sawn` (the `sawCut` seam's too).
- **Open question 4, answered.** The saw has its own wall function and shares the crown's SHADING hooks (the
  two-sided normal, the wound's deep colour, the stain, the finite-difference normal on wall pixels) through
  `WALL_SHADE_MODE`. `?saw=plain` returns the shader text from before the walls, and `?saw=plain&crown` the old
  `?crown` text, to the byte. A side effect: the crown's dev flags (`?crowndebug`, `?crowndebug=n`, `?crownwet=0`)
  now act on the default page, on the saw's walls.
- **The throw end is the `+along` end.** The harness orders the segment's ends so `+along` is the way the chain runs.
  The order is decided once for a bite's level slot and once more when its drag latches, from the segment's own
  plane, and then kept (deciding it every write from the contact's chain swapped the ends for one write at the latch).
- **Rise, flutter, settle.** The rise and its damped ring run on the wound's age (`SAW_WALL_MOTION`: rise 0.12 s,
  peak 1.3, settle 0.25 s, wobble 0.28 s); a rewrite keeps the age, so they play once. The flutter (10 % of height at
  14 Hz) is multiplied by the `live` bit and stops when the bite settles: a small snap, no settle animation, because
  the wound has no settle time. `?sawage=<s>` pins every wall's age for stills (a frozen page does not age wounds).
- **The fingers' noise is seeded by the owning part's primitive span and the kerf**, not the half-length as the cut
  branch's noise is: a dragged cut is rewritten 30 times a second with a longer half-length, which dealt new fingers
  on every rewrite. No wound row carries a per-wound constant, so two saw cuts on one part share a seed. The along
  coordinate still runs from the slot's midpoint, so on a growing cut the fingers slide at half the drag's speed;
  holding them needs one more bit on the record (which end of the slot stays put).
- **The walls' near value is the cut's soft 0.75 (`CUT_NEAR`), not the plan's 1.** Both read as near a wound to the
  march (the short wound step, no over-relaxation). A 1 would also turn on mapBody's inside-flesh fold (organs,
  packed bones) there, which a wall does not need since it only lowers the field, and `wounds.wgsl.test.ts` pins that
  the cut branch never reports a crater's 1.
- **`SAW_WALL` as shipped** (kerfs unless said): height 1.2, petalLo 0.25, lobeFreq 1.4, fingerFreq 4.2, flare 0.55,
  curl 0.45, root 1.1, thickBase 0.20, thickTip 0.07, blend 0.06, entrySide 2.4, otherPart 1.2, throwBias 0.25,
  flutter 0.10 at 14 Hz, lipschitz 0.6. Moved from the plan after the first GPU look: thickBase / thickTip from
  0.30 / 0.12, fingerFreq from 2.4, lobeFreq from 0.9, petalLo from 0.35, lipschitz from 0.7, entrySide from 1.5,
  otherPart from 0.8. `otherPart` is capped by the reach test: `sawWallReach` counts its slack, and the wall must
  stay inside the cut's 2 half-lengths.
- **It compiled on the first GPU boot.** The gate is 64 of 64 with the walls and 64 of 64 under `?saw=plain`. Boots
  with `?crown`, `?pom=wound`, both, `?saw=plain` and the normal-gradient probe page were clean.
- **Cost** (`timeDraws(60)` medians at 1280 x 800, the chest filling the view): idle 10.8 to 11.0 ms with the walls
  against 10.9 to 11.3 ms plain, which is not measurable; in a bite 14.1 to 14.2 ms against 13.6 to 13.9 ms, about
  +0.4 ms. Taken one tuning constant before the final values. A sawn wound in view with no bite in progress was not
  measured.
- **Known limits.**
  - The wall's frame is the cut's chord plane, not the skin. On a dragged cut with the bar pitched, the walls are
    buried where the skin stands proud of the plane: the upper third of the dragged slot is bare in the photos.
    Raising `otherPart` bends the wall onto neighbouring parts and is capped by the reach. Fixing it is a design
    change (follow the skin along the slot), not tuning.
  - The chest cut's upper wall still reaches toward the chin's shadow.
  - Settled walls stand about 2 to 4 cm; the 7 cm is the transient peak. The flaps are a few broad points a side, not
    many thin fingers.
  - `entrySide` 2.4 is 8.4 cm, near an arm's thickness: a cut on an arm may grow a wall on the far skin. Untested.
  - Wet shots still hide the wound under 2a's blood mass.
  - The rise, the settle and the flutter are unit-tested only; nobody has watched them move.
  - The field is not a distance bound. A CPU mirror (`sawWallField`, tests only) pins the early-out bound, the extent
    and a slope under 1.3 at the 99th percentile; single samples on the wall's seams are far steeper.
  - Soldiers and cultists were not gated.
- **Still to come (2c):** the mulched interior, blood on the bar, flesh bits.

## 12. As built (milestone 2c, 2026-12-07)

The three pieces 2b left: **the mulched interior**, **blood on the bar and the chain**, **flesh off the cut**. Built
after a merge of `main`. The gate passes and the costs are small; the look is only partly there, and each piece's
faults are listed under it. Nobody has watched any of it move.
[Plan](../plans/2026-12-07-chainsaw-m2c-mulch-blood-bits.md) · [notes](../../dev-notes/2026-12-06-chainsaw/NOTES.md).

- **The merge.** `origin/main` was merged at `16931b656` (six conflicts): crowns and the crater-wall relief are now
  on by default under the saw's walls. The `?saw=plain` golden entry was proven equal to `main`'s default shader text
  byte for byte, and then only the default entry was re-recorded. `crown-flag.test.ts` covers the crowns-off capture
  through `wallHitCapture`'s arguments, not a `?crown=off` page, because it imports the shader text statically.
- **What section 4 said, and what was built instead.** Section 4 has the interior reading "the `shred` preset turned
  to run along the chain, and `pulp` at the floor", and flesh bits from `flesh-bits.ts`. Built: one preset of its own
  (`mulch`) with no separate floor, and mesh meat chunks (section 4's correction).

**The mulched interior** (shading only; the carved field does not change)

- **The shaded pixel knows it is in a sawn cut.** The cut branch of `woundMask` (the `WOUND_MASK` export of
  `fields/wounds.wgsl.ts`) writes two globals for cuts with the `sawn` bit: `gSawCut`, the cut's footprint at the
  pixel, and `gSawAlong`, the along axis of the strongest sawn cut there. Generated by `sawMaskGlobals`,
  `sawMaskReset` and `sawMaskWrite` in `march/saw-walls.ts`; each returns `''` with the walls off, so `?saw=plain`
  is still `main`'s text.
- **The relief picks its preset per pixel.** With the walls on, `woundPomBlock` emits one `select` a term (`wpomAc`,
  `wpomAl`, `wpomCh`, `wpomFm`, `wpomS0`, `wpomS1`, `wpomDp`, `wpomDk`) between the page's preset and
  `WOUND_RELIEF.mulch`, switched by `gSawCut > 0.5`; on a sawn pixel the fibre axis is `gSawAlong` turned into rest
  space and the fat layer's weight is 0. `?wpom=mulch` puts the preset on every wound.
- **A sawn cut is not a calm wet lip.** `sawWetCalm` multiplies `soldier-meat.wgsl.ts`'s `wetOnly` by
  `1 - SAW_MULCH.raw * smoothstep(0.1, 0.5, gSawCut)`, `raw` 0.85, so the walls take the torn wound's rough red and
  glints.
- **`WOUND_RELIEF.mulch` as shipped:** depth 0.012, across 110, along 9, chunk 60, fibreMix 0.55, sharp [0.3, 0.7],
  dark 0.45, no fat. Moved once after the first GPU look, where the plan's numbers gave black hard-edged blotches:
  dark from 0.85, sharp from [0.4, 0.6], across from 150, chunk from 75, depth from 0.014. `SAW_MULCH.raw` is a weak
  lever: 0.5 was tried and made no visible difference.
- **It compiled on the first GPU boot.** The golden's default entry alone moved, at each shader text change.
- **`gSawAlong`'s frame.** A review claimed the fibre axis is wrong on an opened head-split half. Checked and
  rejected: `gSawAlong` and the relief's world-to-rest rotation (`wpomQ`) are both in the closed body's frame. Only
  the comment in `saw-walls.ts`, which said "world", was corrected. No photo was taken of a sawn cut on an opened
  half.
- **Cost: nothing measurable.** The bite's frame median (`timeDraws(60)`, 1280 x 800, scenario C) is 14.1 ms with the
  mulch against a 14.0 ms baseline taken after the merge, walls on; 13.6 ms under `?saw=plain`.
- **The "first run reads 3 to 5 ms high" of 2b's notes was a race**, not warm-up: until the crowd pipeline's
  background compile finishes, bodies draw down a different path, which is slower and lights a sawn cut's walls
  darker. The gate's boot now waits for both the gib and the crowd compile. Photos and timings from before that
  change may be of either path and are not safely comparable with the ones after.
- **Still wrong, from the interior photos** (`C-interior-dry`, `D-interior-dry`, taken with the capture camera,
  `setCaptureView`, 0.4 m from the wound; that camera leaves the saw out of the draw):
  - The sawn walls are brown-orange, not wet red, worst on the dragged cut. The base colour is 2b's wall colour, and
    the relief barely moves it.
  - The walls read as wet and folded more than as chewed.
  - A pale bone or organ shape at the slot's floor is the brightest thing in the wound. It is geometry from before
    this milestone (2a's notes saw it too).
  - Non-sawn wounds were not photographed. They are unchanged by construction (every `select` returns the page's
    value off a sawn cut) and the `?saw=plain` golden did not move; that is not the same as looking.

**Blood on the bar and the chain**

- **One level** (`saw-blood.ts`, pure): `SAW_BLOOD.perSec` 0.3 a second while a cut is on the ring (the gout's
  condition, in the harness's `beat`), drying every tick with the flail's `stepBlood` (120 s). The seam is
  `sawSetBlood(level)`, and `saw().blood` reads it back. Measured by the gate: a scripted 2 s grind leaves 0.561;
  10 s let go multiplies it by 0.9200, which is exp(-10/120).
- **The material is the flail's recipe copied into `game-chainsaw.ts`** (`bloodMask`, `bloodify`, TSL; there is no
  WGSL seam for a viewmodel mesh), with the saw's masks: the bar from the tip back, streaked along its length; the
  chain one roll a link, the link being the chain texture's cell under the point, so the blood rides with the links.
  The scroll's wrap is the pure `chainBloodScroll` in `saw-blood.ts`. Nothing is drawn in deferred mode (`bloodify`
  returns early there, as the flail's does).
- **Measured on the model, against the plan:** the bar plate runs z -0.25 to -0.67 as the plan had it, but the
  engine's body reaches -0.27 over it, so `barRootZ` is -0.275 (at -0.25 the engine's front face took the bar's mask
  whole). The metal primitive also holds the exhaust, which stays clean. The chain's UV U runs 0 to 47; the loop's
  length is read from the mesh at load.
- **The look is the saw's own, not the flail's.** The flail's film roughness of 0.08 turned the flat bar into a
  white mirror of the env map. `SAW_BLOOD_LOOK` therefore carries its own `roughness` (0.3), `envKeep` (0.12, an
  `aoNode` on covered texels), `albedo` (3.0 on the flail's colour) and `spatterBackZ` (-0.17, where the engine's
  spatter has faded out going back). After the review round the albedo went from 0.9 to 3.0 and `envKeep` from 0.2
  to 0.12: a soaked, revved bar went from about RGB 92,70,70 to about 107,55,55. Dimming the env map alone measured
  the same as the `aoNode` and was not kept. Also moved from the plan: barBase 0.55 to 0.3, barStreak 0.35 to 0.6,
  chainBase 0.75 to 0.45, chainLink 0.5 to 0.6.
- **Two faults found in review and fixed:** the engine spatter's fade had its `smoothstep` edges high to low (WGSL
  leaves that undefined); `bloodify` marked a mesh as done when its material had come back unconverted.
- **The gate's scenario K** checks the bar's red minus green along the grip-to-nose line: revved, 0.63 clean against
  33.68 soaked (margin 16); at rest, -9.83 against -0.28 (margin 4).
- **Still wrong, or not verified:**
  - It was only looked at on the dim ring page. Under a strong direct light the 3.0 albedo may read too bright.
  - No wet glint is visible.
  - That the blood rides with the links is confirmed by arithmetic (`chainBloodScroll`'s test), not by eye.
  - The engine's spatter dots are not visible even at a full soak.
  - At rest the bar is edge-on, so the change there is subtle.
  - The stand-in bar's blood path (no GLB) was never photographed.

**Flesh off the cut**

- **The saw throws mesh meat chunks**, the ones gun craters throw (`game-meat-gib.ts`), on a clock of its own:
  `SAW_FLESH` in `saw-cut.ts` (every 0.22 s, the first 0.12 s after a cut is stamped, one chunk a throw, scale 0.4,
  at most 2 throws a tick) and the pure `fleshDue`. `throwSawFlesh` (`game-bleed.ts`) throws along the chain's run
  and out of the skin, from a random stream of the actor's own. The gate saw 13 throws in 2.88 s on the body.
- **A pool of its own:** tag `'saw-meat'`, `SAW_MEAT_GIB_CAP` 10 (`meshGibPool`, `meshGibCap` in
  `game-mesh-gibs.ts`). A grind evicts its own oldest chunk, never a crater's; the gate checks the `'meat'` count
  does not change over a 3 s bite.
- **Not in the plan: two warm meshes a key and the saw's own variant round-robin.** The gate's first run built three
  meshes inside the bite (two live chunks of one variant in one size bucket). `sawWarmPerKey` warms enough of each of
  the saw's keys for a full pool, and `'saw-meat'` throws step their own variant counter. The gate now checks no
  mesh is built in the bite.
- **Changed after review: the saw's pool warms from the chainsaw's first equip, not at boot.** The harness holds a
  session latch (`everEquipped()`), the meat leaf reads it through `MeatGibDeps.sawEquipped`, and the pure
  `meatWarmPasses` puts every body's crater keys before any body's saw keys. On the ring page that is 192 meshes,
  one a step, about 3.2 s after the equip. By the code, a bite inside that window can still build a mesh in the gore frame;
  that was not measured. Cold boot is unchanged (`drawOnce` about 1000 ms before and after).
- **Frame cost as played: about 0.2 ms**, near the timer's noise floor: 19.6 to 20.0 ms with the flesh against 19.4
  to 19.6 ms with the throws switched off (`FLESH_OFF=1`, the `sawSetFlesh` seam), bleed on (`FLESH_WET=1`), 1280 x
  800. The chunks' blood trails run only with the bleed on (they are inside the bleed step in `game-tick.ts`).
- **Still wrong:**
  - The chunks are near-black as they leave the cut and pale pink on the floor. The likely cause is the mesh torch's
    cone missing the screen centre at 0.6 m; that is inferred, not confirmed. It wants a near fill light.
  - Each chunk is on screen for about 0.15 s.
  - With the bleed on, which is normal play, the cut's gouts hide the chunks entirely. The gate photographs them
    with the bleed off.
- **Known risk, not fixed: a recorded demo can diverge with the saw.** `throwSawFlesh` throws nothing until
  `meat-chunks.glb` is ready, and a flying chunk's blood trail draws from `rngStreams.bleed`. So whether the mesh had
  loaded when the saw first bit changes the stream for everything after. `main` has the same hole for gun-crater
  meat (which falls back to SDF bits before the mesh is in); the saw widens it to every sawn body. The fix that
  covers both is to hold demo record and replay start until the meat is ready.
- **Before the Rust port:** the pure pool helpers `sawMeatSizes`, `warmSizesFor`, `sawWarmPerKey` and
  `meatWarmPasses` (`game-meat-gib.ts`) and `meshGibPool` and `meshGibCap` (`game-mesh-gibs.ts`) sit in modules that
  import three. They are unit-tested where they are; they should move to a renderer-free module.

**Verification**

- `npm run typecheck` clean; `npm run test:changed` 52 files, 710 tests.
- The gate: **78 checks, 0 failed**, with the walls and under `SAW_PLAIN=1`, zero console errors in both.
- **Not done:** nobody has watched it in motion. Arm cuts, soldiers and cultists are still untested (carried from
  2b). CI has not run on these commits (the branch is not pushed).

**Carried from 2b, still open**

- The upper third of a dragged cut is bare: the walls' frame is the chord plane, not the skin.
- The fingers slide along a growing cut.
- `pullStop` 0.75 wants the owner's call (section 10).
