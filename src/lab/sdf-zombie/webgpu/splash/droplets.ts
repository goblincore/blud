// src/lab/sdf-zombie/webgpu/splash/droplets.ts
//
// Detach droplets from seeded strands and simulate spray without tessellating the hidden crown.

import { impactSplashBasis, type ImpactSplashEvent } from './event';
import { buildStrands, impactSplashMaxVerticesPerEvent, type Strand } from './layout';
import { clamp01, lerp, splashHash01, TAU } from './sampling';
import { burstScales, rotateToWorld, strandPoint, worldFromLocal } from './shape';
import {
  IMPACT_SPLASH_DROPLET_STRIDE, IMPACT_SPLASH_MAX_DROPLETS, IMPACT_SPLASH_TUNING, type ImpactSplashTuning,
} from './tuning';

// Both card modes hide the procedural crown. The small spray only needs
// seeded strand parameters at birth, independent of the tessellated mesh.
export function buildDroplets(ev: ImpactSplashEvent, tuning: ImpactSplashTuning,
  basis: ReturnType<typeof impactSplashBasis>, strands: Strand[]) {
  const lp: [number, number, number] = [0, 0, 0];
  // DETACHED DROPLETS / FRAGMENTS. Born across the tear window along a
  // strand's direction, frozen at the birth position, then integrated
  // ballistically with real gravity. Nearly round (stretch ~1.25 in the
  // layer), small: fine spray, not pills.
  const dLo = Math.max(0, Math.min(tuning.dropletsMin, IMPACT_SPLASH_MAX_DROPLETS));
  const dHi = Math.max(dLo, Math.min(tuning.dropletsMax, IMPACT_SPLASH_MAX_DROPLETS));
  const dSpan = dHi - dLo + 1;
  const dCount = Math.max(1, dLo + Math.min(dSpan - 1, Math.floor(splashHash01(ev.seed, 91) * dSpan)));
  const droplets = new Float32Array(dCount * IMPACT_SPLASH_DROPLET_STRIDE);
  let live = 0;
  const birthStart = Math.min(tuning.dropletBirthStartSec, tuning.dropletBirthEndSec);
  const birthEnd = Math.max(tuning.dropletBirthStartSec, tuning.dropletBirthEndSec);
  const birthSpan = Math.max(1e-6, birthEnd - birthStart);
  const strandCount = strands.length;
  for (let k = 0; k < dCount; k++) {
    const bn = splashHash01(ev.seed, 100 + k * 9);
    const birth = birthStart + bn * birthSpan;
    if (ev.time < birth) continue;
    const st = strands[Math.min(strandCount - 1, Math.floor(splashHash01(ev.seed, 101 + k * 9) * strandCount))]!;
    // Launch position: the strand's surface near its tip (u 0.7..1.0) as it
    // stands at the BIRTH time (frozen-at-birth contract, as before).
    const birthScales = burstScales(birth, tuning);
    const uDetach = lerp(0.7, 1.0, splashHash01(ev.seed, 106 + k * 9));
    strandPoint(st, uDetach, splashHash01(ev.seed, 107 + k * 9) * TAU, birthScales, tuning, lp, null, 1);
    const rim = worldFromLocal(ev.origin, basis, lp[0], lp[1], lp[2], birthScales.gravity * Math.pow(uDetach, 1.5));
    // Launch along the strand's cone direction + an outward kick on the axis.
    const sinC = Math.sin(st.cone); const cosC = Math.cos(st.cone);
    const dxw = rotateToWorld(basis, Math.cos(st.azimuth) * sinC, Math.sin(st.azimuth) * sinC, cosC);
    const speed = lerp(tuning.dropletSpeedMin, tuning.dropletSpeedMax, splashHash01(ev.seed, 103 + k * 9));
    const up = lerp(tuning.dropletUpMin, tuning.dropletUpMax, splashHash01(ev.seed, 104 + k * 9));
    const late = clamp01((birth - birthStart) / birthSpan);
    const vx = dxw[0] * speed * (1 - 0.25 * late) + basis.w[0] * up;
    const vy = dxw[1] * speed * (1 - 0.25 * late) + basis.w[1] * up;
    const vz = dxw[2] * speed * (1 - 0.25 * late) + basis.w[2] * up;
    const age = ev.time - birth;
    // Linear aerodynamic drag: v(age) = v0 * e^(-k*age), so position along
    // the launch axis is rim + v0 * (1 - e^(-k*age)) / k. The fine spray
    // decelerates and hangs near the burst (reference look) instead of
    // flying metres away; gravity stays real world -Y.
    const drag = 1.15;
    const decay = Math.exp(-drag * age);
    const travel = (1 - decay) / drag;
    const px = rim[0] + vx * travel;
    const py = rim[1] + vy * travel - 0.5 * tuning.dropletGravity * age * age;
    const pz = rim[2] + vz * travel;
    const size = lerp(tuning.dropletSizeMin, tuning.dropletSizeMax, splashHash01(ev.seed, 105 + k * 9))
      * (1 - 0.35 * late);
    const o = live * IMPACT_SPLASH_DROPLET_STRIDE;
    droplets[o] = px; droplets[o + 1] = py; droplets[o + 2] = pz; droplets[o + 3] = size;
    droplets[o + 4] = vx; droplets[o + 5] = vy; droplets[o + 6] = vz;
    live++;
  }

  return {
    // Trim to the live droplets so the array LENGTH is the documented
    // stride * count contract (a subarray view shares the same buffer).
    droplets: live > 0 ? droplets.subarray(0, live * IMPACT_SPLASH_DROPLET_STRIDE) : droplets.subarray(0, 0),
    dropletCount: live,
  };
}

export function sprayFrame(ev: ImpactSplashEvent) {
  if (!(ev.lifetime > 0) || ev.time < 0 || ev.time >= ev.lifetime) return null;
  const tuning = IMPACT_SPLASH_TUNING;
  return {
    // Topology is fixed by tuning. Keep the lab's vertex budget and capacity cutoff.
    vertexCount: impactSplashMaxVerticesPerEvent(tuning),
    dissolve: burstScales(ev.time, tuning).dissolve,
    ...(ev.layers?.droplets === false ? { droplets: new Float32Array(0), dropletCount: 0 }
      : buildDroplets(ev, tuning, impactSplashBasis(ev.direction), buildStrands(ev.seed, tuning))),
  };
}
