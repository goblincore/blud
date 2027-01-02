// src/lab/sdf-zombie/webgpu/actors/movement.ts
//
// Steer walkers and floaters, then correct the motion frame against floors, navigation and furniture.

import type { Vec3 } from '../../types';
import { SECTOR_BODY_RADIUS_M, SECTOR_STEP_M } from '../sector-def';
import { createFloater } from '../floater-move';
import type { MotionFrame, MotionState } from '../../motion';
import { makePlant } from '../../ik';
import type { BrainPlayer } from '../../brain';
import { isSoldierFamily } from '../../motion-profile';
import type { ActorOptions } from './contract';
import {
  FURNITURE_MARGIN, clearCombatMove, segmentHitsBox, pushOutOfFurniture, firstBlockingBox, avoidPoint, pickAvoidSide,
} from './navigation';
import type { MindOutput } from '../enemy-mind';

interface Steering {
  player: BrainPlayer | null;
  visible?: boolean;
  down: boolean;
  panicking: boolean;
  meleeCapable: boolean;
}

export function createActorMovement(opts: ActorOptions) {
  const soldierDamage = isSoldierFamily(opts.profile);
  // The motion step's floor (sector levels only; the key stays ABSENT otherwise, see motion.ts).
  const ground = opts.ground;
  // Sector levels: the floor a body stands on is the highest its disc touches (floorUnder, the rule
  // sector navigation stands it on), so it falls only once clear of a ledge, and a rise over
  // SECTOR_STEP_M (a wall) never lifts it. A ground without floorUnder reads the floor at the centre.
  // Mid-fall, a lip the disc touches is no landing: fallFloorAt (the centre floor) is.
  // A flyer keeps its own height (flyer-brain.ts): its root just follows the floor below, and nothing trips it.
  const flyer = !!opts.profile?.flyer;
  const floater = opts.floater && ground && !flyer ? createFloater(opts.floater, opts.start, opts.seed) : null;
  /** A floater stops floating once it is dead: from then on it falls to, and lies on, the real floor. */
  let floaterDown = false;
  const floating = (): boolean => floater !== null && !floaterDown;
  const motionFloor = floater ? (x: number, z: number) => (floaterDown ? ground!.floorAt(x, z) : floater.altitude)
    : ground ? (ground.floorUnder && !flyer
    ? (x: number, z: number) => ground.floorUnder!(x, z, SECTOR_BODY_RADIUS_M)
    : (x: number, z: number) => ground.floorAt(x, z)) : undefined;
  // A floater has no step rule (it floats to fit) and no lip to fall past: floorAt alone.
  const floorAt = floater || (flyer && motionFloor) ? { floorAt: motionFloor! } : ground && motionFloor ? {
    floorAt: motionFloor,
    maxStepUp: SECTOR_STEP_M,
    fallFloorAt: (x: number, z: number) => ground.floorAt(x, z),
  } : {};

  /** A ranged mind's own sight to the player (no encounter order). Room levels: 1.4 m at both ends,
   *  furniture only, exactly as before. Sector levels: 1.4 m over the body's floor to 1.4 m over the
   *  player's feet (BrainPlayer.y, else the floor under the player), furniture and sector geometry. */
  const sightA: [number, number, number] = [0, 0, 0], sightB: [number, number, number] = [0, 0, 0];   // scratch: nothing keeps them
  const rangedSight = (state: MotionState, pl: BrainPlayer): boolean => {
    const sx = state.wander.pos[0], sz = state.wander.pos[2];
    if (!opts.ground || !opts.sectorSight) {
      sightA[0] = sx; sightA[1] = 1.4; sightA[2] = sz;
      sightB[0] = pl.x; sightB[1] = 1.4; sightB[2] = pl.z;
      return !opts.furniture.some(box => segmentHitsBox(sightA, sightB, box));
    }
    // The player's real feet when the caller gave them (BrainPlayer.y), else the floor under them.
    const feet = pl.y ?? opts.ground.floorAt(pl.x, pl.z);
    if (!Number.isFinite(feet)) return false;
    sightA[0] = sx; sightA[1] = state.wander.pos[1] + 1.4; sightA[2] = sz;
    sightB[0] = pl.x; sightB[1] = feet + 1.4; sightB[2] = pl.z;
    return !opts.furniture.some(box => segmentHitsBox(sightA, sightB, box)) && !opts.sectorSight(sightA, sightB);
  };

  // Navigation already keeps a body clear of every box, by less than FURNITURE_MARGIN. Pushed back out to the wider margin
  // it walks for ever at a gap it was sent through, so with navigation that clearance is the only one that counts.
  const routed = !!opts.navigation;
  function insideFurniture(p: Vec3): boolean {
    if (routed) return false;
    for (const f of opts.furniture) {
      if (p[0] > f.min[0] - FURNITURE_MARGIN && p[0] < f.max[0] + FURNITURE_MARGIN
        && p[2] > f.min[2] - FURNITURE_MARGIN && p[2] < f.max[2] + FURNITURE_MARGIN) return true;
    }
    return false;
  }

  // Commit to a detour until the chase line clears. Picking a side every step causes jitter.
  let detourSide: -1 | 0 | 1 = 0;

  function steer(state: MotionState, think: MindOutput, sdt: number, input: Steering) {
    const { player: pl, visible, down, panicking, meleeCapable } = input;
    // FLOATERS (floater-move.ts): the float altitude follows the state (cruise idle, down to the player
    // chasing); idle, the body wanders Doom's chase-dir legs instead of holding still.
    if (floater) {
      floaterDown ||= down;
      if (!floaterDown) {
        const seen = pl !== null && (visible ?? rangedSight(state, pl));
        const feetY = pl ? pl.y ?? ground!.floorAt(pl.x, pl.z) : NaN;
        floater.step(sdt, { pos: state.wander.pos, seen, player: pl ? { x: pl.x, z: pl.z, feetY } : null });
        if (floater.mode === 'idle' && !panicking) {
          const leg = floater.legTarget(state.wander.pos, sdt);
          think = { ...think, target: leg, halt: leg === null };
          if (leg) state = { ...state, wander: { ...state.wander, target: leg, idle: 0 } };
        }
      }
    }
    if (think.halt && (soldierDamage || !meleeCapable)) {
      state = { ...state, wander: { ...state.wander, target: null, speed: 0, idle: 0 } };
    }
    if (think.target) {
      // Route around furniture toward the actual goal. An encircling melee
      // actor must keep its ring position instead of chasing the player.
      const goal: Vec3 = think.target;
      if (!opts.navigation && meleeCapable && firstBlockingBox(state.wander.pos, goal, opts.furniture)) {
        if (detourSide === 0) {
          detourSide = pickAvoidSide(state.wander.pos, goal, opts.furniture);
        }
      } else {
        detourSide = 0;
      }
      // idle 0 as well: a chaser must never take a wander pause mid-pursuit.
      const target = detourSide === 0
        ? goal
        : avoidPoint(state.wander.pos, goal, detourSide);
      state = {
        ...state,
        wander: { ...state.wander, target, idle: 0, ...(think.through ? { through: true } : {}) },
      };
    } else {
      detourSide = 0;
    }
    // The sword LUNGE (enemy-mind.ts makeSwordMind): the brain halts
    // locomotion during a swing, so the surge is applied to the root here,
    // and only where the level allows it (the same combat-move check fed
    // into MindInput.canMoveTo).
    if (think.advance) {
      const p = state.wander.pos;
      const next: Vec3 = [p[0] + think.advance[0], p[1], p[2] + think.advance[2]];
      // Sector levels: the surge must also be a walk the sector ground allows, so a lunge never
      // carries the body up a ledge or through a wall line.
      if (opts.navigation ? opts.navigation.canTravel(p, next) : clearCombatMove(p, next, opts.furniture)) {
        state = { ...state, wander: { ...state.wander, pos: next } };
      }
    }
    return { state, think };
  }

  function correct(state: MotionState, f: MotionFrame, beforeMove: Vec3, pinRoot: boolean, think: MindOutput): MotionState {
    // Collision resolves after motion authored world-space targets. Keep
    // this frame's rig, held prop and future fall anchor with the root.
    // Footwork rebases its world contacts from wander on the next step.
    // Undoing a move onto a step also undoes its rise (dy): the feet go back to the floor they
    // came from. dy is 0 on room levels (y is 0 throughout), and branched so -0 stays -0.
    // A FALLING body (sector levels: falling, or this step dropped its feet) reverts x/z only: it
    // keeps its new height, clamped up to the floor under the reverted spot when it can step onto
    // it (a body that never left the ledge goes back onto it, and stops falling). Otherwise a body pushing toward a lip
    // navigation refuses would hover, its drop undone every frame.
    // On a wall or a ceiling his way was felt out before he took it (wall-crawl.ts): the floor's rules are not his.
    if (think.stalk?.cling) return state;
    const correctFrame = (to: Vec3) => {
      let pos = to;
      if (motionFloor && !floating() && ((state.floorVel ?? 0) < 0 || state.wander.pos[1] < to[1])) {
        const feet = state.wander.pos[1];
        // The floor there as motion's fall reads it: the disc floor, unless that is a lip it
        // cannot step onto, then the floor under the centre.
        let floor = motionFloor(to[0], to[2]);
        if (!(floor <= feet + SECTOR_STEP_M)) floor = ground!.floorAt(to[0], to[2]);
        const y = Number.isFinite(floor) && floor > feet && floor <= feet + SECTOR_STEP_M ? floor : feet;
        pos = [to[0], y, to[2]];
        if (y !== state.wander.pos[1]) state = { ...state, floorVel: 0 };
      }
      const dx = pos[0] - state.wander.pos[0], dz = pos[2] - state.wander.pos[2];
      const dy = pos[1] - state.wander.pos[1];
      const translate = (p: Vec3): Vec3 => [p[0] + dx, dy === 0 ? p[1] : p[1] + dy, p[2] + dz];
      f.rootShift = translate(f.rootShift);
      f.restPose = f.restPose.map(translate);
      if (f.gun) f.gun = { ...f.gun, root: translate(f.gun.root) };
      if (dy !== 0) f.floorY += dy;
      state = { ...state, lastShift: translate(state.lastShift),
        wander: { ...state.wander, pos }, ...(dy !== 0 ? { floorY: state.floorY + dy } : {}) };
    };
    const furniture = (now: MotionState): MotionState => {
      state = now;
      // Furniture rejection. A step that lands inside a fattened box is
      // pushed back out along its shallowest axis (pushOutOfFurniture), so
      // the tangential component of the step survives and a body pressing a
      // face SLIDES along it — the chase router's committed-side arc needs
      // that slide to get round a corner; a full restore would cancel it and
      // the body would press the same spot forever. A plain wanderer (no
      // brain target) additionally drops its target and pauses: the next leg
      // starts somewhere else, the designed unstick.
      if (!pinRoot && insideFurniture(state.wander.pos)) {
        correctFrame(pushOutOfFurniture(state.wander.pos, opts.furniture));
        let w = state.wander;
        if (!think.target) {
          w = { ...w, target: null, idle: 0.2 };
        }
        state = { ...state, wander: w };
      }
      return state;
    };
    if (floating()) {
      // Doom's P_TryMove for MF_FLOAT: refused where the body does not fit; it floats toward the fit
      // (floater.tryMove sets that target) and goes on, so the chase keeps its target.
      if (!floater!.tryMove(beforeMove, state.wander.pos)) correctFrame([beforeMove[0], state.wander.pos[1], beforeMove[2]]);
    } else if (opts.navigation && !opts.navigation.canTravel(beforeMove, state.wander.pos)) {
      // A body going somewhere slides along whatever stopped it, or it would press the same door frame or corner for ever.
      // The agile soldier also keeps his velocity through a refusal: what is left of it is only what he could use.
      const [bx, by, bz] = beforeMove, [x, , z] = state.wander.pos, nav = opts.navigation;
      const along = state.agile || state.stalker || think.target
        ? ([[x, by, bz], [bx, by, z]] as Vec3[]).sort((p, q) => Math.hypot(q[0] - bx, q[2] - bz) - Math.hypot(p[0] - bx, p[2] - bz))
          .find(p => Math.hypot(p[0] - bx, p[2] - bz) > 1e-4 && nav.canTravel(beforeMove, p))
        : undefined;
      if (state.agile) {
        const v = state.agile.vel;
        state = { ...state, agile: { ...state.agile, vel: [along && along[0] !== bx ? v[0] : 0, v[1], along && along[2] !== bz ? v[2] : 0] } };
      }
      if (state.stalker) {
        const v = state.stalker.vel;
        state = { ...state, stalker: { ...state.stalker, vel: [along && along[0] !== bx ? v[0] : 0, 0, along && along[2] !== bz ? v[2] : 0] } };
      }
      correctFrame(along ?? beforeMove);
      if (along) return furniture(state);
      state = { ...state, wander: { ...state.wander, speed: 0, target: null } };
    }
    return furniture(state);
  }

  /** The body at `to`, heading `yaw`, standing: no target, no speed, planted afresh. A floater keeps its height off the floor. */
  function place(state: MotionState, to: Vec3, yaw: number): MotionState {
    const from = state.wander.pos, d: Vec3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    detourSide = 0;
    const { footwork: _f, plantHandL: _l, plantHandR: _r, ...rest } = state;
    return { ...rest, wander: { ...state.wander, pos: [...to], heading: yaw, speed: 0, target: null, idle: 0 },
      plantL: makePlant(), plantR: makePlant(), floorY: state.floorY + d[1], ...(state.floorVel !== undefined ? { floorVel: 0 } : {}),
      lastShift: [state.lastShift[0] + d[0], state.lastShift[1] + d[1], state.lastShift[2] + d[2]] };
  }

  /** Ground-plane displacement from crowd separation, clamped exactly like a
   *  wander step: room bounds, then the furniture rejection. Separation must
   *  never be able to push a body into a crate or through a wall. */
  function nudge(state: MotionState, stationaryCapture: boolean, dx: number, dz: number, clinging = false): MotionState {
    if (clinging) return state;
    if (stationaryCapture || (dx === 0 && dz === 0) || state.collapse.phase !== 'standing') return state;
    const w = state.wander;
    const next: Vec3 = [
      Math.min(Math.max(w.pos[0] + dx, opts.navigation?.bounds.minX ?? opts.bounds.minX), opts.navigation?.bounds.maxX ?? opts.bounds.maxX),
      w.pos[1],
      Math.min(Math.max(w.pos[2] + dz, opts.navigation?.bounds.minZ ?? opts.bounds.minZ), opts.navigation?.bounds.maxZ ?? opts.bounds.maxZ),
    ];
    if (opts.navigation && !opts.navigation.canTravel(w.pos, next)) return state;
    if (insideFurniture(next)) return state;
    return { ...state, wander: { ...w, pos: next } };
  }

  return {
    motionFloor, floorAt, insideFurniture, rangedSight, steer, correct, nudge, place,
    floatState: () => floater ? { altitude: floater.altitude, mode: floater.mode, dir: floater.dir, down: floaterDown } : null,
  };
}
