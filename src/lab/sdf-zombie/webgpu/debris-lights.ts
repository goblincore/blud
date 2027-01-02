// src/lab/sdf-zombie/webgpu/debris-lights.ts
//
// The light on wall debris: the torch and the strongest few lights where the last hit was, from the shared light list
// (light-list.ts). Pure, no three. Each light is 3 vec4: position, decay (0: directional, xyz points to it) | colour,
// cut-off (m) | axis, packed cone (light-list.ts packLightList). The shader's twin is level-tier.ts levelIrradiance.
import { PROFILE_ID } from './light-profiles';
import { distanceAttenuation, levelCutoff, levelDecay, spotFactor } from './level-tier';
import { maskHasRoom, type ListLight, type Vec3 } from './light-list';

/** The torch, then the strongest others. */
export const DEBRIS_LIGHTS = 5;
export const DEBRIS_LIGHT_FLOATS = 12;

/** Light `l` delivers at `p`, whichever way a surface there faces. */
function strengthAt(l: ListLight, p: Vec3): number {
  const peak = Math.max(...l.color);
  if (l.kind === 'directional') return peak;
  const d = [0, 1, 2].map(k => l.pos[k]! - p[k]!) as Vec3, dist = Math.max(Math.hypot(...d), 1e-3);
  const cone = l.kind === 'spot' ? spotFactor(-(d[0] * l.axis[0] + d[1] * l.axis[1] + d[2] * l.axis[2]) / dist, l.cosOuter, l.cosInner) : 1;
  return peak * distanceAttenuation(dist, levelCutoff(l), levelDecay(l.kind)) * cone;
}

/** Writes this frame's lights for debris round `at` in `room` (-1: unknown); empty slots are black. Returns how many. */
export function packDebrisLights(list: readonly ListLight[], at: Vec3, room: number, torchDecay: number, out: Float32Array): number {
  out.fill(0);
  const isTorch = (l: ListLight) => l.profile === PROFILE_ID.flashlight;
  const near = list.filter(l => !isTorch(l) && maskHasRoom(l.roomMask, room)).map(l => ({ l, s: strengthAt(l, at) }))
    .sort((a, b) => b.s - a.s).slice(0, DEBRIS_LIGHTS - 1).map(x => x.l);
  const torch = list.find(isTorch), lit = torch ? [torch, ...near] : near;
  lit.forEach((l, i) => {
    const decay = l.kind === 'directional' ? 0 : l === torch ? torchDecay : levelDecay(l.kind);
    // A cone of -1 lets everything through: a point light has no cone.
    const cone = l.kind === 'spot' ? Math.floor(Math.max(-1, l.cosOuter) * 1000) + Math.max(0, l.cosInner) * 0.999 : -2000;
    out.set([...l.pos, decay, ...l.color, levelCutoff(l), ...l.axis, cone], i * DEBRIS_LIGHT_FLOATS);
  });
  return lit.length;
}
