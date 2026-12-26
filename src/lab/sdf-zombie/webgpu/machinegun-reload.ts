// src/lab/sdf-zombie/webgpu/machinegun-reload.ts
//
// Synchronize the box, belt and cover with the support hand on the automatic.

import { MG_RELOAD } from './machinegun-cycle';

function ease(t: number, start: number, end: number) {
  const x = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

export function machineReload(remaining: number) {
  const t = 1 - remaining / MG_RELOAD;
  const pulse = (a: number, b: number, c: number, d: number) => ease(t, a, b) - ease(t, c, d);
  const swap = pulse(0.09, 0.235, 0.28, 0.408);
  const loose = pulse(0.08, 0.172, 0.505, 0.618);
  const reach = pulse(0.385, 0.5, 0.89, 0.998);
  const clear = pulse(0.39, 0.448, 0.448, 0.5) + pulse(0.883, 0.942, 0.942, 0.998);
  const lift = ease(t, 0.637, 0.729);

  // Fold the fingers first, then lay the thumb over them. Unwrap
  // it before returning to the ordinary grip around the box.
  const clenched = pulse(0.645, 0.696, 0.926, 0.985);
  const hammer = pulse(0.696, 0.739, 0.88, 0.926);

  // Wind up, hesitate, then accelerate all the way into the raised lid.
  // The hinge only gives under the fist. Strike and latch fall on separate
  // 35 Hz frames, with a short, heavier follow-through on the whole rig.
  const strike = Math.min(1, Math.max(0, (t - 0.765) / 0.031)) ** 2;
  const lid = pulse(0.058, 0.166, 0.796, 0.811);
  const impact = pulse(0.806, 0.826, 0.844, 0.907);
  const rebound = pulse(0.878, 0.92, 0.929, 0.99);
  return {
    swap,
    loose,
    lid,
    impact,
    rebound,
    reach,
    clear,
    lift,
    strike,
    spread: reach * (1 - 0.54 * pulse(0.449, 0.5, 0.619, 0.654)) * (1 - ease(t, 0.645, 0.696)),
    curl: clenched - hammer,
    hammer,
    peel: ease(t, 0.864, 0.934),
    tilt: pulse(0, 0.21, 0.873, 1),
    replace: t >= 0.26 && t < 1,
    rack: pulse(0.89, 0.935, 0.935, 0.989),
  };
}
export type MachineReload = ReturnType<typeof machineReload>;
