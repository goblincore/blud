# The chainsaw, milestone 1: the saw in hand

2026-12-06. Branch `claude/chainsaw-weapon-impl-d62596`. [Spec](../../superpowers/specs/2026-12-06-chainsaw-design.md) ·
[plan](../../superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md) · gate `scripts/chainsaw-gate.mjs`.

## What is built

Slot 9. Hold fire: the saw revs, rolls flat and pushes out; in reach of a body it bites (a harder shake) and reports the
contact. It wounds nothing. The model is `public/assets/lab/chainsaw.glb` (408 triangles, built by
`scripts/model_chainsaw.py`), held in both goblin hands.

## The gate (third run, after the fixes below)

`24 checks, 0 failed`. Headless, the bare ring page, frozen zombies. The photos are in `gate/` (ignored by git, as every
gate's are): `R-rest.png`, `V-rev.png`, `B-bite.png`.

| Measure | At rest | Revved in air | Biting |
| --- | --- | --- | --- |
| Rear grip (px) | 998, 979 (below the 800 px frame) | 951, 887 | 1105, 892 |
| Bar's nose (px) | 683, 558 | 638, 456 (reticle 640, 400) | 908, 343 (reticle 960, 256) |
| Grip to nose (px) | 526 | 533 | 583 |
| Stations on the bar in frame, of 56 | 32 | 46 | 48 |
| Clipped share | 0 | 0 | 0.125 |
| Mean luma | 84.7 | 106 | 93.2 |

The bite, with the reticle set off-centre (`setAimPoint(0.5, 0.3)`): the contact is 351.8 px from the screen centre and the
bar is 22.05 degrees off the camera's forward, so the saw follows the reticle. The body's wound count did not change.

**What the gate does not prove.** It passed 24 of 24 on its first run too, when the saw at rest was almost wholly hidden
behind the left hand: the exposure measure samples the brightest pixel near the bar's line and was reading the hand. The
photos were judged by eye. It does not exercise the canvas mousedown (headless Chrome cannot take pointer lock), and it
checks that the chain's counter advances, not that the texture is seen to move.

## The look pass

- **The carry.** First, the bar lay along the eye's own aim line, so it was seen end-on and read as a 70 px stub. Now the
  saw is low on the right and the bar converges on the aim: `SAW_POSE.rest` grip (0.19, -0.26, -0.28) rot (0.15, 0.20,
  0.10); `out` grip (0.22, -0.30, -0.40) rot (0.44, 0.35, 1.40). The contact trace still runs from the eye along the
  reticle, so only the drawing moved.
- Nothing else was tuned. The model's colours are the script's first values.

## What the review found, and what was done

- **The shake's phase** was `rate x elapsed time` with the rate changing during a rev: after ten minutes the grip got
  per-frame noise through every rev change. The phase is now carried in the state (`SawState.phase`), with a test.
- **A flickering contact** counted a bite every other tick. A bite now survives `SAW.biteGrace` (0.15 s) without contact.
- **A blur or lost pointer lock** let go outside the recorded input. It now queues the recorded release (`x0`).
- **`press()`** returned a stale true. Fixed.
- **Left for later:** `dispose()` does not cancel the two async loads or free the rig; a third identical PMREM room
  environment is built at boot (the flail and the axe each build one); the stand-in is hidden, not removed. No
  `pointerlockchange` test, and no unit cover of the GLB path (the gate is its only check).

## Reach against the drawn bar (open, for the owner)

`SAW.reach` is 0.9 m from the eye, the spec's number. Pushed out, the drawn nose is about 0.9 m out, so a body at 0.9 m
is touched by the nose alone, and a body at 0.5 m has most of the bar drawn inside it. Milestone 2's cut depth is the
natural place to settle this: the depth the bar has gone in is what the wound should read.

## Not measured

Cold boot against the base branch. The plan asked for it; it was not done. The saw adds one 20 KB GLB, four standard
materials, one 16 x 4 texture and a third PMREM environment, and no shader of its own.

## For the owner's look

- The saw's shape, colour and carry are first guesses. The body is flat boxes with no normal map.
- The left hand lies open on the top handle; it is not closed round it. The right fist is mostly below the frame.
- Revved, the bar is a plain grey plate seen from above; the chain's teeth show only along its edge.
- Rolled flat when pushed out, because a saw held still cuts level (spec section 2).

## Milestone 2a: the growing cut (2026-12-06)

Gate `scripts/chainsaw-gate.mjs`: **59 of 59**, scenarios R, V, B, X and the new C (still bite), D (dragged bite),
P (pull), H (body held). Spec section 10 has what differs from the design.

| Scenario | Measured |
| --- | --- |
| C still bite | one wound, kerf 0.035, slot 0.24 m; bite depth 0.02 → 0.099 → 0.15 m over 0.83 s, the wound's the same; plane normal y 0.91 (bar pitched 24° down); one bleed emitter |
| D dragged up | one wound, 0.240 → 0.376 m long, plane normal [1, 0, 0], depth 0.15 m |
| H held | root moved 0.052 m (first 0.3 s), 0.071 m (next 0.6 s), 0.020 m (last 0.6 s); meter 0 → 0.40 (0.9 s) → 0.70 (1.5 s); standing, mind in stagger throughout; 10 of 90 ticks off the body |
| P pull | player drawn 0.128 m (gap 0.965 → 0.837 m), no retreat |

**The first gate run failed the look and one check.** A still bite's 0.10 m slot was clamped to kerf 0.015 and
0.07 m deep (`stampCut`'s per-half-length limits; the unit tests stub `stampCut`, so only the gate saw it), and the
chest was under one glossy blob of blood: every rewrite registered a new bleed emitter and a gout fell every 0.2 s.
Fixed: slot 0.24 m, one emitter a cut, gouts every 0.5 s. A code review of the six commits found the rest (the cut
shrinking on a drag back, the normal flipping with drag direction, a cut a tick when the aim flickers between two
bodies, the last cut deepening away from the bar, phantom cuts on a melting body, the wound's age resetting).

**Photos** (`gate/`, git-ignored; `-dry` are bites with bleed off from the start):

- `C-still-bite-dry`: a wide level gash across the upper chest with swollen lips, about half the chest wide. It
  reads as an open wound, more a mouth than a sawn slot. A pale pink shape shows inside it (bone or an artefact; not
  chased). **The bar does not visibly reach the gash**: the saw sits low and only the engine and a hand show.
- `D-dragged-bite-dry`: a vertical slot down the midline, dark inside, ragged edges, the toothed bar entering its
  lower end. This one reads as a saw cut. A small pale flap sits under the reticle.
- Wet: drops and streaks down the belly now, but a glossy red mass still sits over the wound and hides the slot.

**Open after 2a**

- The look is the plain cut's. The sawn lips, the mulched interior, flesh bits and blood on the bar are 2b.
- On a still bite at the chest the bar is not seen entering the wound (the milestone 1 carry).
- The blood still pools as a blob over the cut instead of throwing along the chain.
- The pull has 0.13 m of travel at `pullStop` 0.75 (spec section 10): the owner's call.
- No frame-time number under a bite; soldiers and cultists unchecked.
