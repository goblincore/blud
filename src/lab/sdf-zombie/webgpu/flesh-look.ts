// src/lab/sdf-zombie/webgpu/flesh-look.ts
//
// A FLESH LOOK: a named set of FleshMaterial values laid over a body's own material. Settings only: no shader text
// changes, so a look costs nothing at run time. Off by default.
//
//   ?fleshlook=pale                        on from boot
//   __sdfGame.setFleshLook('pale' | null)  switch it on the live bodies, for an A/B in one boot
//
// 'pale' is the SHADER-SETTINGS ANSWER TO THE FLESH NET (2026-11-29; flesh-net-flag.ts, and
// docs/dev-notes/2026-11-28-flesh-reference-still/fit_look.py for where the numbers come from): the network's paler
// skin and darker wounds, reached with the old shading's own colours. What it cannot give is in docs/tasks/rendering.md.
import type { FleshMaterial } from '../material';

export type FleshLook = Partial<FleshMaterial>;

export const FLESH_LOOKS = {
  pale: {
    baseColor: [0.50, 0.35, 0.33],
    deepColor: [0.22, 0.006, 0.004],
    fatColor: [0.72, 0.30, 0.04],
    visceraColor: [0.02, 0.004, 0.004],
    specIntensity: 0.35, specRoughness: 0.35, fresnelBoost: 0.25, translucency: 0.25,
  },
} satisfies Record<string, FleshLook>;

/** The look of that name, or null. */
export function fleshLookNamed(name: string | null): FleshLook | null {
  return name !== null && Object.hasOwn(FLESH_LOOKS, name) ? FLESH_LOOKS[name as keyof typeof FLESH_LOOKS] : null;
}

/** The look named by `?fleshlook=`, or null (no parameter, an empty value, `0`, or a name that is not a look). */
export function fleshLookFromQuery(search: string): string | null {
  const v = new URLSearchParams(search).get('fleshlook');
  return fleshLookNamed(v) ? v : null;
}

/** `base` with the look's values over it; `base` itself (the same object) when there is no look. */
export function withFleshLook(base: FleshMaterial, look: FleshLook | null): FleshMaterial {
  return look ? { ...base, ...look } : base;
}
