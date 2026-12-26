// src/lab/sdf-zombie/webgpu/machinegun-cycle.ts
//
// The machine gun's magazine, trigger, shot clock and reload run on player time.

export const MG_MIN_RPM = 180;
export const MG_MAX_RPM = 900;
export const MG_CAPACITY = 60;
export const MG_RELOAD = 2.25;
export const MG_RPM = (35 * 60) / 4;

export function machineRate(value: number) {
  return Number.isFinite(value) && value > 0 ? Math.max(MG_MIN_RPM, Math.min(MG_MAX_RPM, Math.round(value))) : MG_RPM;
}

export function freshMachineGun(rpm = MG_RPM) {
  return {
    rpm: machineRate(rpm),
    loaded: MG_CAPACITY,
    held: false,
    pressed: false,
    cooldown: 0,
    reload: 0,
    shots: 0,
    age: 1,
  };
}
type State = ReturnType<typeof freshMachineGun>;

/** Preserve the fraction of the current shot interval left on a live rate change. */
export function changeMachineRate(s: State, value: number): State {
  const rpm = machineRate(value);
  return { ...s, rpm, cooldown: s.cooldown * s.rpm / rpm };
}

// Retain a complete down/up tap between ticks. An unlocked release cancels it.
export function machineTrigger(s: State, action: 'press' | 'release' | 'cancel'): State {
  return { ...s, held: action === 'press', pressed: action === 'press' || (action === 'release' && s.pressed) };
}

export function loadMachineGun(s: State): State {
  return s.loaded < MG_CAPACITY && !s.reload ? { ...s, reload: MG_RELOAD } : s;
}

export function shootMachineGun(s: State): State {
  if (s.cooldown > 1e-8 || s.reload || !s.loaded) return s;
  // Carry the fraction of a tick past the deadline into the next shot.
  // Never dump a backlog of coincident wounds after a stall.
  const period = 60 / s.rpm;
  return {
    ...s,
    shots: s.shots + 1,
    age: 0,
    loaded: s.loaded - 1,
    cooldown: Math.max(period * 0.25, s.cooldown + period),
  };
}

export function stepMachineGun(s: State, dt: number, reloadDt: number, armed: boolean): State {
  const held = armed && s.held;
  const cooldown = s.cooldown > 0 && held ? s.cooldown - dt : Math.max(0, s.cooldown - dt);
  const reload = armed ? Math.max(0, s.reload - reloadDt) : 0;
  const loaded = armed && s.reload && !reload ? MG_CAPACITY : s.loaded;
  const next = { ...s, held, pressed: false, cooldown, loaded, reload, age: Math.min(1, s.age + dt) };
  if (!armed || reload || cooldown > 1e-8) return next;
  if (!loaded) return loadMachineGun(next);
  return held || s.pressed ? shootMachineGun(next) : next;
}
