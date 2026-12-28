// src/lab/sdf-zombie/motion/gun-recoil.ts
//
// The shooter's own recoil: a kick that travels gun -> shoulder -> trunk -> hips, one critically damped spring each.
//
// Every channel takes the shot as a velocity impulse. A slower spring peaks later, so the kick is seen to pass down
// the body, and critical damping means no channel ever swings past rest. Impulses ADD: a burst rides up on what the
// last round left instead of restarting an envelope. All channels read zero on the firing tick, so the round leaves
// the undisturbed barrel. Pure.

export type RecoilChannel = 'arm' | 'twist' | 'trunk' | 'head' | 'hips' | 'roll';

export interface GunRecoil {
  x: Record<RecoilChannel, number>;
  v: Record<RecoilChannel, number>;
  /** Rounds fired: varies each kick, deterministically. */
  shots: number;
}

/** rate: spring rate (rad/s), the peak comes at 1/rate s. peak: a lone average round's peak. */
export const GUN_RECOIL: Record<RecoilChannel, { rate: number; peak: number }> = {
  /** Upper arm driven back (rad); the forearm folds to keep the stock on the shoulder. */
  arm: { rate: 26, peak: 0.24 },
  /** Firing shoulder driven back round the spine (rad). */
  twist: { rate: 20, peak: 0.13 },
  /** Trunk pitched back about the hips (rad). */
  trunk: { rate: 16, peak: 0.105 },
  /** Head nodding down against the trunk, keeping his eyes on the target (rad). */
  head: { rate: 13, peak: 0.06 },
  /** Hips shoved back, knees giving (0..1, see HIP_*). */
  hips: { rate: 10, peak: 1 },
  /** Trunk roll, its side and size different every round (rad). */
  roll: { rate: 15, peak: 0.045 },
};
/** At hips = 1: how far the pelvis goes back and down (m). */
export const HIP_BACK = 0.03;
export const HIP_SINK = 0.022;
const CHANNELS = Object.keys(GUN_RECOIL) as RecoilChannel[];
const zero = (): Record<RecoilChannel, number> => ({ arm: 0, twist: 0, trunk: 0, head: 0, hips: 0, roll: 0 });

export const makeGunRecoil = (): GunRecoil => ({ x: zero(), v: zero(), shots: 0 });

/** 0..1, a fixed shuffle of the round's number. */
const vary = (n: number, salt: number) => {
  const s = Math.sin((n + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return s - Math.floor(s);
};

/** Exact for any dt (the spring has a closed form). A round fired now is added AFTER the step, so it shows next tick. */
export function stepGunRecoil(prev: GunRecoil, dt: number, fired: boolean): GunRecoil {
  const x = zero(), v = zero();
  for (const c of CHANNELS) {
    const w = GUN_RECOIL[c].rate, e = Math.exp(-w * dt), k = prev.v[c] + w * prev.x[c];
    x[c] = (prev.x[c] + k * dt) * e;
    v[c] = (prev.v[c] - w * k * dt) * e;
    if (Math.abs(x[c]) < 1e-6 && Math.abs(v[c]) < 1e-5) x[c] = v[c] = 0;
  }
  if (!fired) return { x, v, shots: prev.shots };
  const size = 0.85 + 0.35 * vary(prev.shots, 1);
  for (const c of CHANNELS) {
    const share = c === 'roll' ? 2 * vary(prev.shots, 2) - 1 : size;
    v[c] += GUN_RECOIL[c].peak * GUN_RECOIL[c].rate * Math.E * share;
  }
  return { x, v, shots: prev.shots + 1 };
}
