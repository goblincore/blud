# The chainsaw: the saw in hand, the saw wound, cutting through — Design

**Date:** 2026-12-06 · **Status:** approved by the owner; milestone 1 built (section 9)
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

**Around the wound.** A continuous spray along the chain's direction while biting, flesh bits (`flesh-bits.ts`, inside
its cap of 24), blood building on the bar (as `flail-blood.ts` does on the ball), a heavier bleed than the axe's, and a
meter credit and stagger through `a.blast`.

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

- **Moved to 2c, and why.** The mulched interior: `wound-pom.wgsl.ts` skips cut faces on purpose and compiles only
  under `?pom=wound`, and the cut's carve cannot be roughened because it is mirrored term for term on the CPU
  (`cut-wound.ts cutCarve`) for every trace. Blood on the bar: the flail's is a material mask built into its own
  model, not a call to reuse. Flesh bits: their own spawn path.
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
