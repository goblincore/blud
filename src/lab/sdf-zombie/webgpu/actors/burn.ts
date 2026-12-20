// src/lab/sdf-zombie/webgpu/actors/burn.ts
//
// Handle ignition, panic movement, blocked turns, recovery and fatal burn falls.

import type { Vec3 } from '../../types';
import type { MotionState } from '../../motion';
import { headingDir } from '../../wander';
import type { BrainPlayer } from '../../brain';
import { resolveBurnTier } from '../../motion-profile';
import { createBurnPanic, stepBurnPanic, type BurnPanicState } from '../../burn-behaviour';
import type { ActorOptions } from './contract';
import type { MindOutput } from '../enemy-mind';

/** A panicking burner moving slower than this (m/s) for this long (s) is blocked: it turns. */
const BURN_STUCK_MPS = 0.25;
const BURN_STUCK_SEC = 0.3;

export function createActorBurn(opts: ActorOptions, insideFurniture: (point: Vec3) => boolean, downOtherwise: () => boolean) {
  /**
   * BURNING PANIC (Task 2, 2026-09-18). Non-null from the frame the body is
   * set alight until it is put out. The per-substep step overrides the mind's
   * target/fire verdict — the `doomed` pattern — so neither brain learns a
   * "burning" state. `burnCruiseScale` is the speed multiplier handed to
   * motion; `burnFlail` is this frame's arm/trunk flail overlay (motion.ts).
   */
  let burnPanic: BurnPanicState | null = null;
  let burnCruiseScale = 1;
  /** setBurning(true) has been called and not yet undone (the edge guard). */
  let burningOn = false;
  /** This frame's flail for stepMotion; null = none. */
  let burnFlail: { t: number; seed: number; amp: number; fold: number } | null = null;
  let burnPhaseNow: 'none' | 'panic' | 'falter' | 'resumed' | 'dead' = 'none';
  /** The body burned to death: the collapse is forced and the fall is a burn fall. */
  let burnDied = false;
  /** Seconds the panicking body has been trying to run and getting nowhere (a wall, a corner). */
  let burnStuckT = 0;
  /** Can this body walk from where it stands to `p`? (The burn panic's blocked-turn probe.) */
  const burnClear = (at: Vec3, p: Vec3): boolean => {
    // Inside the bounds by a margin, but never asked to be further from a wall than the body already
    // is: a run ALONG the wall it is pressed against must count as clear.
    const b = opts.bounds, m = 0.3;
    const loX = Math.min(at[0], Math.min(b.minX, b.maxX) + m), hiX = Math.max(at[0], Math.max(b.minX, b.maxX) - m);
    const loZ = Math.min(at[2], Math.min(b.minZ, b.maxZ) + m), hiZ = Math.max(at[2], Math.max(b.minZ, b.maxZ) - m);
    // With slack: a body standing just outside its bounds (a corner spawn) may run along the edge.
    const slack = 0.25;
    if (p[0] < loX - slack || p[0] > hiX + slack || p[2] < loZ - slack || p[2] > hiZ + slack) return false;
    // The END of the probe and its midpoint must be standable. Not the path from where the body is:
    // it is pressed against something (that is why it is asking), and a segment that starts on a
    // crate's padded face reads as blocked in every direction.
    const mid: Vec3 = [(at[0] + p[0]) / 2, at[1], (at[2] + p[2]) / 2];
    for (const q of [mid, p]) {
      if (insideFurniture(q)) return false;
      if (opts.navigation && !opts.navigation.canTravel(q, q)) return false;
    }
    return true;
  };
  const burnTier = resolveBurnTier(opts.profile);
  const burnSeed = opts.id * 7919 + 1;
  /**
   * Last world position the actor saw the player at. game-main does not call
   * setBrainInput (the encounter director feeds the mind instead), so the
   * burn-panic flee target reads the director's player when visible and this
   * cached point when the player is out of sight — a burning soldier must
   * still run away from where the player was, not a fixed axis.
   */
  let lastPlayerPos: Vec3 | null = null;

  function step(state: MotionState, think: MindOutput, sdt: number, playerNow: BrainPlayer | null, bodyYaw: number, doomed: boolean) {
    const wasDead = burnDied;
    burnFlail = null;
    // Shot dead (or downed) mid-panic: the panic ends there and the clock never gives the corpse a second death.
    if (burnPanic && !burnDied && downOtherwise()) {
      burnPanic = null;
      burnStuckT = 0;
      burnPhaseNow = 'none';
    }
    if (burnPanic && !doomed && !burnDied) {
      // The encounter director (not setBrainInput) feeds the game's minds,
      // so read the player from the order when present and remember the
      // last seen point for when sight is lost. Flee on this body's floor.
      if (playerNow) lastPlayerPos = [playerNow.x, state.floorY, playerNow.z];
      const blocked = burnStuckT > BURN_STUCK_SEC;
      if (blocked) burnStuckT = 0;
      const bp = stepBurnPanic(burnPanic, {
        self: state.wander.pos, player: lastPlayerPos, forward: headingDir(bodyYaw),
        // Blocked: the turn probes for a direction this body can walk (inside its bounds, clear of
        // furniture, and a step the level's navigation allows).
        ...(blocked ? { blocked, clear: (p: Vec3) => burnClear(state.wander.pos, p) } : {}),
      }, sdt);
      if (bp.phase === 'done') {
        burnPanic = null;
        burnCruiseScale = 1;
        if (bp.die) {
          burnDied = true;
          burnPhaseNow = 'dead';
        } else {
          burnPhaseNow = 'resumed';
        }
      } else {
        burnPhaseNow = bp.phase;
        // Blocked and turned: a panicking body WHIPS round to the new heading. At its ordinary turn
        // rate a shambler spends a second and a half walking into the wall while it comes about.
        if (blocked && bp.target) {
          const hx = bp.target[0] - state.wander.pos[0], hz = bp.target[2] - state.wander.pos[2];
          if (Math.hypot(hx, hz) > 1e-6) state = { ...state, wander: { ...state.wander, heading: Math.atan2(hx, hz) } };
        }
        think = { ...think, target: bp.target, halt: false, fire: false, weaponUp: false, attack: null, faceHeading: null };
        burnCruiseScale = bp.cruiseScale;
        const amp = bp.flail * burnTier.flail;
        if (amp > 0) burnFlail = { t: burnPanic.t, seed: burnSeed, amp, fold: bp.fold };
      }
    } else {
      burnCruiseScale = 1;
    }
    // Burned to death: no agenda, and the collapse is forced every frame until it is down.
    if (burnDied) {
      think = { ...think, target: null, halt: true, attack: null, fire: false, contact: false };
    }
    return { state, think, justDied: !wasDead && burnDied };
  }

  function noteMovement(beforeMove: Vec3, state: MotionState, sdt: number): void {
    // A panicking burner that is not getting anywhere (it fled into a wall; measured AFTER the
    // furniture and navigation corrections) is told so, and turns (burn-behaviour.ts `blocked`).
    // The first 0.3 s is its turn-and-accelerate, not a wall.
    if (burnPanic && burnPanic.t > 0.3) {
      const moved = Math.hypot(state.wander.pos[0] - beforeMove[0], state.wander.pos[2] - beforeMove[2]);
      burnStuckT = moved < BURN_STUCK_MPS * sdt ? burnStuckT + sdt : 0;
    } else {
      burnStuckT = 0;
    }
  }

  return {
    step, noteMovement,
    get fell() { return burnDied && burnTier.fall; },
    get died() { return burnDied; },
    get active() { return burnPanic !== null; },
    get cruiseScale() { return burnCruiseScale; },
    get flail() { return burnFlail; },
    seed: burnSeed,
    reset() {
      burnDied = false; burnPanic = null; burningOn = false; burnPhaseNow = 'none'; burnFlail = null; burnCruiseScale = 1;
    },
    setBurning: (on: boolean) => {
      // Edge-triggered: a repeated call must not restart the clock, and a body that has already
      // burned to death or resumed stays that way until it is put out.
      if (on === burningOn) return;
      burningOn = on;
      if (on) {
        // A body that already burned to death, or is down by another cause, is not lit into a panic.
        if (burnDied || downOtherwise()) return;
        // The id seed keeps two bodies lit on the same frame out of phase.
        burnPanic = createBurnPanic(burnSeed, burnTier);
        burnPhaseNow = 'panic';
      } else {
        burnPanic = null;
        burnCruiseScale = 1;
        burnFlail = null;
        if (!burnDied) burnPhaseNow = 'none';
      }
    },
    burnPhase: () => burnPhaseNow,
  };
}
