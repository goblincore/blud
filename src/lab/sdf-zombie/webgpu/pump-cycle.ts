// src/lab/sdf-zombie/webgpu/pump-cycle.ts
//
// Timing, shell transfers and normalized motion for the pump shotgun.

export const TUBE = 8;
export const PUMP_SECONDS = { shot: 46 / 35, lift: 14 / 35, insert: 24 / 35, return: 36 / 35 };
type Phase = 'ready' | keyof typeof PUMP_SECONDS;
export interface PumpState {
  phase: Phase;
  age: number;
  loaded: number;
  take: number;
  stopLoading: boolean;
}

export function freshPump(): PumpState {
  return { phase: 'ready', age: 0, loaded: TUBE, take: 0, stopLoading: false };
}

export function reloadPump(s: PumpState, reserve: number): PumpState {
  return s.phase === 'ready' && s.loaded < TUBE && reserve > 0 ? { ...s, phase: 'lift', age: 0 } : s;
}

export function triggerPump(s: PumpState, reserve: number): PumpState {
  if (s.phase === 'insert' || s.phase === 'lift') return { ...s, stopLoading: true };
  if (s.phase !== 'ready') return s;
  if (!s.loaded) return reloadPump(s, reserve);
  return { ...s, phase: 'shot', age: 0, loaded: s.loaded - 1, take: (s.take + 1) % 3 };
}

// The hull is 61 mm long with another 7 mm of rim. The case travels on
// the magazine axis until the brass passes the tube mouth at z = -154 mm.
const SEATED = PUMP_SECONDS.insert * 0.62;

// Commit one round only when its rim clears the port. A switch can never load shells
// offscreen. A shot still completes its mechanical cycle while holstered.
export function stepPump(s: PumpState, dt: number, reserve: number, equipped: boolean): PumpState {
  if (s.phase === 'ready') return s;
  if (!equipped && s.phase !== 'shot') return { ...s, phase: 'ready', stopLoading: false, age: 0 };
  let age = s.age + Math.max(0, dt);
  let { phase, loaded, take } = s;
  // A sequence of 46 steps at 35 Hz can land a few ulps short.
  let start = s.age;
  for (;;) {
    if (phase === 'insert' && start < SEATED && age >= SEATED && reserve > 0 && loaded < TUBE) {
      loaded++;
      reserve--;
    }
    if (age + 1e-9 < PUMP_SECONDS[phase]) break;
    start = 0;
    age = Math.max(0, age - PUMP_SECONDS[phase]);
    if (phase === 'return' || phase === 'shot') {
      if (phase === 'shot' && loaded === 0 && equipped && reserve > 0) phase = 'lift';
      else return { phase: 'ready', age: 0, loaded, take, stopLoading: false };
    } else {
      if (phase === 'insert') {
        take = (take + 1) % 3;
      }
      phase = !s.stopLoading && reserve > 0 && loaded < TUBE ? 'insert' : 'return';
    }
  }
  return { ...s, phase, loaded, take, age };
}

function ease(t: number, a: number, b: number): number {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

export function pumpMotion(s: PumpState) {
  const { age: t, phase } = s;
  const shot = phase === 'shot',
    back = phase === 'return',
    push = phase === 'insert';
  const u = push ? t / PUMP_SECONDS.insert : 0;
  // The barrel bottoms out first. Hold it against the stop through the
  // flash, then let the ram and the hand on the slide take up the slack.
  // Sampling shot age keeps the stagger intact at different frame rates.
  const barrelTravel = shot
    ? 0.052 * ease(t, 0, 0.042) * (1 - ease(t, 0.105, 0.21))
      - 0.006 * ease(t, 0.195, 0.225) * (1 - ease(t, 0.225, 0.29))
      + 0.002 * ease(t, 0.26, 0.30) * (1 - ease(t, 0.30, 0.35))
    : 0;
  const kick = shot ? ease(t, 0.032, 0.10) * (1 - ease(t, 0.12, 0.48)) : 0;
  const boltTravel = shot
    ? 0.032 * ease(t, 0.055, 0.115) * (1 - ease(t, 0.155, 0.24))
      + 0.006 * ease(t, 0.24, 0.265) * (1 - ease(t, 0.265, 0.32))
    : 0;
  const slideTravel = shot
    ? 0.016 * ease(t, 0.09, 0.16) * (1 - ease(t, 0.17, 0.33))
    : 0;
  // The stop jars the sight line, then the counter needle rings down.
  const knock = shot ? ease(t, 0.19, 0.235) * (1 - ease(t, 0.235, 0.31)) : 0;
  const needle = shot && t < 0.46 ? 0.24 * Math.sin(60 * t) * Math.exp(-8 * t) * (1 - ease(t, 0.36, 0.46)) : 0;
  const rack = shot || back ? ease(t, 0.48, 0.73) * (1 - ease(t, 0.78, back ? 0.97 : 1.08)) : 0;
  const roll = phase === 'lift' ? ease(t, 0, PUMP_SECONDS.lift) : push ? 1 : back ? 1 - ease(t, 0, 0.53) : 0;
  // Release the slide before rolling over, then reacquire it before the rack.
  const release = phase === 'lift' ? ease(t, 0, 0.18) : push ? 1 : back ? 1 - ease(t, 0.28, 0.46) : 0;
  const reach = push ? ease(u, 0, 0.29) * (1 - ease(u, 0.66, 0.95)) : 0;
  const align = ease(u, 0.25, 0.39);
  const seat = ease(u, 0.39, 0.62);
  const withdraw = ease(u, 0.63, 0.83);
  // Thumb follows the case head. Lift the hull straight into the channel
  // before advancing it so it can't pass through either lip of the gate.
  const caseY = -0.083 + 0.041 * align;
  const caseZ = -0.082 - 0.111 * seat;
  const carrying = push && t < SEATED;
  const eject = shot ? t - 0.76 : -1;
  return {
    kick, barrelTravel, boltTravel, slideTravel, knock, needle,
    rack, roll, release, reach, align, seat, withdraw, caseY, caseZ, carrying, eject,
  };
}
