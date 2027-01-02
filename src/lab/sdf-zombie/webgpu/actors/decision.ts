// src/lab/sdf-zombie/webgpu/actors/decision.ts
//
// Feed the enemy mind, consume alerts and apply encounter orders and cached routes before movement.

import type { EncounterOrder } from '../encounter-director';
import type { Vec3 } from '../../types';
import type { MotionState } from '../../motion';
import { WANDER_TUNING, makeRng, wrapPi, type Rng } from '../../wander';
import { BRAIN_TUNING, type BrainPlayer } from '../../brain';
import { makeZombieMind, type EnemyMind, type MindOutput } from '../enemy-mind';
import type { MissingLimbs } from '../../collapse';
import type { ActorOptions } from './contract';
import { clearCombatMove } from './navigation';
import { soldierPace } from '../../soldier-pace';
import { type ActorMelt, MELT_MOTION_UNTIL } from './melt';

export function createActorDecision(
  opts: Pick<ActorOptions, 'profile' | 'mind' | 'seed' | 'room' | 'navigation' | 'bounds' | 'furniture' | 'flight' | 'ground' | 'crawl'>,
  rangedSight: (state: MotionState, player: BrainPlayer) => boolean,
  disarmedNow: () => boolean,
  missingLimbs: () => MissingLimbs,
) {
  const armor = opts.profile?.armor;
  const armWeapon = opts.profile?.armWeapon;
  const mind: EnemyMind = opts.mind ?? makeZombieMind(armWeapon ? { ...BRAIN_TUNING, swingSide: armWeapon.side } : undefined);
  let brainPlayer: BrainPlayer | null = null;
  let brainAlerted = false;
  let ringToken = false;
  let ringDrift: -1 | 0 | 1 = 0;
  let encounterOrder: EncounterOrder | null = null;
  /** The agile soldier is in a run (soldier-pace.ts hysteresis). */
  let running = false;
  let sinceTurn = Infinity;
  let routeCache: { goal: Vec3; path: Vec3[]; age: number } | null = null;
  /** A SECOND, independent RNG for swing-variant rolls. It must not share the
   *  wander/motion generator: drawing an extra value per frame from that one
   *  would shift every subsequent wander decision and change trajectories
   *  that existing tests and captures pin. */
  const swingRng: Rng = makeRng((opts.seed ^ 0x5eed5eed) >>> 0);

  const actorRoom = (state: MotionState) => opts.navigation?.roomAt(state.wander.pos) || opts.room;

  function routeGoal(pos: Vec3, goal: Vec3, dt: number): Vec3 | null {
    const nav = opts.navigation;
    if (!nav || nav.canTravel(pos, goal)) return goal;
    if (!routeCache || routeCache.age > 0.6 || Math.hypot(goal[0] - routeCache.goal[0], goal[2] - routeCache.goal[2]) > 0.6) {
      routeCache = { goal, path: nav.route(pos, goal), age: 0 };
    }
    routeCache.age += dt;
    return nav.follow(pos, routeCache.path);
  }

  function decide(state: MotionState, bodyYaw: number, sdt: number, doomed: boolean, melt: ActorMelt | null): MindOutput {
    let think = mind.step({
      dt: sdt,
      self: {
        x: state.wander.pos[0], z: state.wander.pos[2],
        yaw: bodyYaw, room: actorRoom(state),
      },
      player: encounterOrder ? encounterOrder.player : brainPlayer,
      alerted: encounterOrder ? encounterOrder.visible : brainAlerted,
      ...(encounterOrder ? { lineOfSight: encounterOrder.visible, mayFire: encounterOrder.fireAllowed } : {}),
      hasToken: ringToken,
      drift: ringDrift,
      ...(opts.profile?.melee?.kind === 'rake' ? { travelSpeed: state.wander.speed, selfY: state.wander.pos[1],
        ...(opts.ground ? { floorAt: opts.ground.floorAt } : {}) } : {}),
      ...(encounterOrder?.moveTarget || encounterOrder?.halt ? { ordered: true } : {}),
      ...(armor?.disarmPlate ? { disarmed: disarmedNow() } : {}),
      ...(opts.flight ? {
        flight: opts.flight, goal: encounterOrder?.moveTarget ? routeGoal(state.wander.pos, encounterOrder.moveTarget, sdt) : null,
      } : {}),
      ...(opts.crawl ? { crawl: opts.crawl } : {}),
      roll: swingRng(),
      rollDrift: swingRng(),
      missing: missingLimbs(),
      ...(opts.profile?.stalker || opts.profile?.melee?.kind === 'rake' ? { canReach: (to: Vec3) => opts.navigation
        ? opts.navigation.canStand(to) && opts.navigation.canTravel(state.wander.pos, to)
        : clearCombatMove(state.wander.pos, to, opts.furniture) } : {}),
      ...(!mind.meleeCapable && !encounterOrder ? {
        bounds: opts.bounds,
        lineOfSight: brainPlayer !== null && rangedSight(state, brainPlayer),
        canMoveTo: (target: Vec3) => clearCombatMove(state.wander.pos, target, opts.furniture),
      } : {}),
    });
    brainAlerted = false;   // one-shot: the first sub-step consumes it

    // Let the mind advance its timers, then suppress actions during rupture.
    if (doomed && !melt) {
      think = {
        ...think, target: null, halt: true,
        attack: null, fire: false, weaponUp: false, contact: false, advance: null,
      };
    } else if (melt) {
      // A MELTING BODY WALKS INTO ITS MELT (owner, 2026-11-14: halted, it read as paused for a second before
      // anything happened). It keeps going where it was going, slower and slower (the cruise scale in game-actor.ts), and
      // only loses its verbs: no swing, no shot, no contact.
      think = { ...think, attack: null, fire: false, weaponUp: false, contact: false };
      if (melt.state.t >= MELT_MOTION_UNTIL) think = { ...think, target: null, halt: true, advance: null };
    }
    // A flyer moves itself: its orders reached it as sight and a goal, above.
    if (encounterOrder && !opts.flight && !think.charging) {
      if (encounterOrder.moveTarget) {
        think = {
          ...think, target: encounterOrder.moveTarget, halt: think.committed && think.halt,
          faceHeading: encounterOrder.visible ? think.faceHeading : null, fire: false, weaponUp: false,
        };
        const { goal, moveTarget: to } = encounterOrder;
        if (goal && encounterOrder.mode !== 'yield' && Math.hypot(goal[0] - to[0], goal[2] - to[2]) > 0.05) think = { ...think, through: true };
      }
      if (encounterOrder.halt || mind.debug().holdSecs > 0) think = { ...think, target: null, halt: true, fire: false };
      if (!encounterOrder.visible) think = { ...think, attack: null, fire: false, weaponUp: false };
      // Only soldiers need a firing lane. The gibbet's ranged attack needs sight alone.
      if (!encounterOrder.fireAllowed && mind.kind === 'soldier') think = { ...think, fire: false };
      if (think.target) {
        const routed = routeGoal(state.wander.pos, think.target, sdt);
        think = { ...think, ...(routed && routed !== think.target ? { through: true } : {}), target: routed, halt: think.halt || routed === null };
      }
    }
    const hunt = opts.profile?.hunt;
    const lost = hunt ? missingLimbs() : null;
    if (hunt && !lost?.legL && !lost?.legR && !think.charging && !think.attack && !think.halt && think.target && !doomed && !melt) {
      const prey = encounterOrder ? encounterOrder.player : brainPlayer, mode = encounterOrder?.mode;
      const after = mode === 'pursue' || (mode === undefined || mode === 'combat') && mind.debug().alert && prey
        && Math.hypot(prey.x - state.wander.pos[0], prey.z - state.wander.pos[2]) > hunt.beyond;
      if (after) {
        let pace = hunt.speed;
        if (think.faceHeading === null) {
          // He walks where he is turned to, so he goes no faster than he can turn onto the spot, or he would circle it.
          const dx = think.target[0] - state.wander.pos[0], dz = think.target[2] - state.wander.pos[2];
          const off = Math.min(Math.PI / 2, Math.abs(wrapPi(Math.atan2(dx, dz) - state.wander.heading)));
          pace = Math.min(pace, Math.max(opts.profile!.cruise, WANDER_TUNING.turnRate * Math.hypot(dx, dz) / (2 * Math.max(Math.sin(off), 1e-3))));
        }
        think = { ...think, runSpeed: pace };
      }
    }
    const agile = opts.profile?.agile;
    if (agile && !doomed) {
      const mode = encounterOrder?.mode;
      const pace = soldierPace(running, {
        self: { x: state.wander.pos[0], z: state.wander.pos[2] },
        target: think.target, sinceTurn, halt: think.halt, weaponUp: think.weaponUp,
        player: encounterOrder ? encounterOrder.player : brainPlayer,
        ...(encounterOrder?.moveTarget && encounterOrder.goal && mode !== 'yield' ? { goal: encounterOrder.goal } : {}),
        hunting: mode === 'pursue', easy: mode === 'return' || mode === 'yield',
      }, agile);
      sinceTurn = pace.running === running ? sinceTurn + sdt : 0;
      running = pace.running;
      if (pace.runSpeed !== undefined) think = { ...think, runSpeed: pace.runSpeed };
      if (pace.faceHeading !== undefined) think = { ...think, faceHeading: pace.faceHeading };
    }
    return think;
  }

  return {
    mind, decide, actorRoom,
    get player() { return encounterOrder ? encounterOrder.player : brainPlayer; },
    get visible() { return encounterOrder?.visible; },
    // Burn and knock reactions can still use direct input when an order loses sight.
    get reactionPlayer() { return encounterOrder?.player ?? brainPlayer; },
    get bounds() {
      return encounterOrder && encounterOrder.mode !== 'idle' && opts.navigation ? opts.navigation.bounds : opts.bounds;
    },
    setEncounterOrder: (order: EncounterOrder) => { encounterOrder = order; },
    setBrainInput: (p: BrainPlayer | null, alerted: boolean) => {
      brainPlayer = p;
      // Sticky until a step consumes it: the shot may land between frames.
      if (alerted) brainAlerted = true;
    },
    setRingInput: (hasToken: boolean, drift: -1 | 0 | 1) => {
      ringToken = hasToken;
      ringDrift = drift;
    },
  };
}
