// src/lab/sdf-zombie/webgpu/pump-heart.ts
//
// Shot-driven pulse and fluid trajectories for the Reliquary in gun space.

export const REST_HZ = 1.05;
const RECOVERY = 1.55;

// The integral of an exponentially decaying speed boost. Evaluating at
// elapsed time keeps the same beats in bullet time and on slow frames.
export function heartBeat(age: number): number {
  const surge = Math.exp(-age / RECOVERY);
  const phase = (age * REST_HZ + 1.65 * RECOVERY * (1 - surge)) % 1;
  const thump = (start: number, width: number) => {
    const t = (phase - start) / width;
    return t < 0 || t > 1 ? 0 : Math.sin(Math.PI * Math.sqrt(t)) ** 2;
  };
  return (thump(0, 0.34) + 0.56 * thump(0.34, 0.31)) * (1 + 0.56 * surge);
}

// The first squeeze expels a short strand that breaks into beads.
// A staggered launch keeps the tail attached while the leading drops fall.
export function heartSpurt(age: number, index: number, shot: number) {
  const t = age - 0.048 - index * 0.005;
  if (t <= 0 || t >= 0.36) return null;
  const scatter = Math.sin(index * 18.46 + shot * 2.1);
  const spread = index % 4 === 0 ? 0.16 : 0.04;
  const vx = -0.36 + scatter * spread;
  const vy = 1.22 + spread * Math.sin(index * 4.7) - index * 0.022;
  const vz = -0.19 + spread * Math.cos(index * 2.9 + shot);
  return {
    x: vx * t,
    y: vy * t - 4.9 * t * t,
    z: vz * t,
    vx,
    vy: vy - 9.8 * t,
    vz,
    radius: (0.0012 + 0.0014 * (0.5 + 0.5 * scatter)) * Math.min(1, (0.36 - t) * 10),
  };
}
