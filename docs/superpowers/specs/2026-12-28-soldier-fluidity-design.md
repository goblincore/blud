# Soldier fluidity: faster, hunched, and a recoil with weight

> Date: 2026-12-28
> Status: direction approved by the owner; all four steps built, played and accepted by the owner 2026-12-29
> Predecessor: [soldier animation](2026-09-05-soldier-animation-design.md)

## Why

The soldier read as slow and stiff. Measured headlessly before the change: 0.60 m/s average against a circling
player from a 1.25 m/s cruise, and still only 0.66 m/s with the cruise raised to 3.2 (1.35 m hops, slow
acceleration, dead stops). His run band was never reached. Each shot tipped the trunk back as one piece and
overshot; the head swung about 28 cm while the hips did not move.

## Decisions (owner, 2026-12-28)

| Question | Answer |
| --- | --- |
| Smart few or many fodder | In between: keep the numbers, each soldier simple but aggressive. No cover or squad AI. |
| Default stance | The hunch he used to take only when hit. |
| Movement | A more realistic run matters most. |
| Jiggle | Too much on ordinary movement. Keep it for hits. |
| Scope | The soldier first. Other gunners stay as they are. |

## Steps

1. **Movement.** `MotionProfile.agile` turns on `motion/agile.ts`: velocity steering, the hunch, and hip swing,
   shoulder swing, bob and weight shift read off the two feet. `soldier-pace.ts` picks run or walk for moves from both
   the brain and the encounter director. Running, he faces where he is going.
2. **Recoil.** `motion/gun-recoil.ts`: one critically damped spring each for arm, shoulder, trunk, head and hips.
   Impulses add across a burst and vary per round. The trunk and arms are held to their targets unless he is
   reacting to a hit (`motion/frame.ts`, UPPER HOLD).
   **Added after the first playtest.** Hits as momentum (`motion/stumble.ts`: impulses on a decaying push, a load that sets
   flinch / stagger / stumble, one spring per body part); aiming on arrival (`arriveFire`); gun deaths that keep their
   speed through the keys and carry his momentum (`death-fall.ts`).
3. **Firing poses.** `soldier-poses.ts` picks one per burst by distance, seldom the same twice: shouldered, low crouch,
   kneeling, or walking with the gun at his ribs (`hipFire` carry). `motion/agile.ts` FIRE_STANCE places hips, trunk and
   feet; the footwork steps to the stance and the leg solver folds the knee. The knee is down 0.4 s into the 0.5 s
   warning. `__sdfGame.setFirePose('kneel')` holds every soldier to one pose.
4. **Temperaments.** `soldier-temperament.ts`: rush, flank, or plant and fire, by actor id. Each is tuning over
   SOLDIER_TUNING plus the spots the encounter director sends him to when he is not firing.

**Added after group playtests.** Orders that hold (`COMMIT`), one man at a time through narrow doorways (`DOOR`), collision
clearance matched to the routes for every enemy, and up to three soldiers firing at once instead of one (`LANES`, `patience`).

## Constraints

- The 0.5 s aim telegraph does not get shorter.
- Juggernaut, chaingunner, warbull, cultist and deadeye keep their motion and tuning (`GUNNER_BASE`).
- Pure, renderer-free modules, deterministic, stable from 30 to 120 Hz.
