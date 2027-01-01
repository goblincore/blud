// src/lab/sdf-zombie/webgpu/sector-glow.wgsl.ts
//
// GLOWING HAZARD FLOORS (spec 2026-10-24 §8): nukage, lava and acid as a self-lit, slowly flowing
// surface in world space (so a pool split across sectors flows as one). Two octaves of value noise
// drifting against each other give the slime; a brighter vein band and a dark crust keep it from
// reading as flat colour. `kind`: 0 nukage, 1 lava, 2 acid. Returns linear RGB (unlit; it is the
// light source — the pool's list-tier light lights everything else).

export const SECTOR_GLOW_HASH = /* wgsl */ `fn sgHash(p: vec2<f32>) -> f32 {
  let q = fract(p * vec2<f32>(123.34, 456.21));
  let r = q + dot(q, q + 45.32);
  return fract(r.x * r.y);
}`;

export const SECTOR_GLOW_NOISE = /* wgsl */ `fn sgNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = sgHash(i);
  let b = sgHash(i + vec2<f32>(1.0, 0.0));
  let c = sgHash(i + vec2<f32>(0.0, 1.0));
  let d = sgHash(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}`;

export const SECTOR_GLOW = /* wgsl */ `fn sectorGlow(wpos: vec3<f32>, t: f32, kind: f32) -> vec3<f32> {
  let p = wpos.xz * 0.55;
  let n1 = sgNoise(p + vec2<f32>(t * 0.11, t * 0.07));
  let n2 = sgNoise(p * 2.3 - vec2<f32>(t * 0.17, -t * 0.05));
  let n = n1 * 0.65 + n2 * 0.35;
  let vein = smoothstep(0.62, 0.78, n) - smoothstep(0.78, 0.95, n);
  let crust = 1.0 - smoothstep(0.12, 0.30, n);
  var base = vec3<f32>(0.10, 0.85, 0.18);
  var hot = vec3<f32>(0.75, 1.00, 0.45);
  if (kind > 0.5 && kind < 1.5) { base = vec3<f32>(0.95, 0.30, 0.05); hot = vec3<f32>(1.00, 0.80, 0.35); }
  if (kind > 1.5) { base = vec3<f32>(0.55, 0.85, 0.10); hot = vec3<f32>(0.95, 1.00, 0.55); }
  let pulse = 0.9 + 0.1 * sin(t * 1.3 + n * 6.0);
  return (base * (0.55 + 0.45 * n) + hot * vein * 0.9) * (1.0 - crust * 0.6) * pulse;
}`;

// LAVA (owner playtest 2026-11-01: "doesn't read as lava, not intense enough"): the flow above at glowGain 0.35 reads as a
// flat tan sheet. Lava is mostly dark: cooled basalt plates drifting apart over a white-hot seam. Cell noise gives the
// plates (distance to the nearest edge is the seam), a slow large noise widens the seams into molten stretches, and a
// fine one roughens the crust. The colours are HDR, so the seams feed the bloom. `?lava=0` is the old flow.
export const SECTOR_LAVA_CELLS = /* wgsl */ `fn sgCells(p: vec2<f32>, t: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let g = vec2<f32>(f32(x), f32(y));
      let h = vec2<f32>(sgHash(i + g), sgHash(i + g + vec2<f32>(17.3, 9.1)));
      let o = 0.5 + 0.4 * sin(t + 6.2831 * h);
      let d = length(g + o - f);
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) { f2 = d; }
    }
  }
  return f2 - f1;
}`;

export const SECTOR_LAVA = /* wgsl */ `fn sectorLava(wpos: vec3<f32>, t: f32) -> vec3<f32> {
  let xz = wpos.xz;
  let warp = vec2<f32>(sgNoise(xz * 0.42 + vec2<f32>(t * 0.03, 2.1)), sgNoise(xz * 0.42 + vec2<f32>(5.2, t * 0.025)));
  let edge = sgCells(xz * 0.62 + (warp - 0.5) * 1.5 + vec2<f32>(t * 0.018, t * 0.011), t * 0.06);
  let pool = sgNoise(xz * 0.11 + vec2<f32>(t * 0.012, -t * 0.009));
  let molten = smoothstep(0.38, 0.72, pool);
  let fine = sgNoise(xz * 3.3 + warp * 2.0);
  let seam = 1.0 - smoothstep(0.0, 0.05 + 0.34 * molten, edge + (fine - 0.5) * 0.05);
  let heat = seam * (0.82 + 0.18 * sin(t * 1.9 + pool * 11.0 + fine * 3.0));
  let grit = sgNoise(xz * 9.0 + warp * 3.0);
  let vein = (1.0 - smoothstep(0.0, 0.07, sgCells(xz * 2.3 + warp * 2.4, t * 0.04))) * smoothstep(0.42, 0.68, sgNoise(xz * 0.9 - warp));
  let crust = vec3<f32>(0.006, 0.0035, 0.003) + vec3<f32>(0.03, 0.013, 0.009) * fine * grit
    + vec3<f32>(0.75, 0.05, 0.006) * vein * (0.25 + 0.75 * molten) + vec3<f32>(0.16, 0.012, 0.0) * molten * molten;
  var col = mix(crust, vec3<f32>(1.1, 0.08, 0.012), smoothstep(0.0, 0.34, heat));
  col = mix(col, vec3<f32>(3.6, 1.0, 0.10), smoothstep(0.28, 0.68, heat));
  return mix(col, vec3<f32>(8.0, 4.6, 1.3), smoothstep(0.70, 1.0, heat));
}`;

// SLUDGE (owner, 2027-01-01: the pools were "just a flat green texture"; then "set the scene ... in a frame from a horror
// movie ... and then try to rebuild it from there"): nukage and acid are a PAINTING (scripts/levels/paint_sludge.py) of thick
// slime under the level's real lights, and these two fns only move it. sludgeFlow bends and drags the picture (two copies a
// half cycle apart, faded over each other, so the drift never stretches it); sludgeLife adds what swells on top.
// `?sludge=0` is the old flow.
export const SECTOR_SLUDGE_FLOW = /* wgsl */ `fn sludgeFlow(xz: vec2<f32>, t: f32) -> vec4<f32> {
  let e = 0.35;
  let p = xz * 0.33;
  let d = vec2<f32>(t * 0.013, -t * 0.009);
  let n = sgNoise(p + d);
  let curl = vec2<f32>(sgNoise(p + d + vec2<f32>(0.0, e)) - n, n - sgNoise(p + d + vec2<f32>(e, 0.0))) / e;
  let heave = vec2<f32>(sin(t * 0.55 + xz.y * 1.7 + n * 6.0), cos(t * 0.48 + xz.x * 1.5 + n * 5.0)) * 0.018;
  let phase = fract(t * 0.045);
  return vec4<f32>(curl * 0.55, heave + vec2<f32>(phase));
}`;
/** xy: the slope of what swells (bubbles, the shore's heave), z: how much is bubble skin, w: froth along the shore. */
export const SECTOR_SLUDGE_LIFE = /* wgsl */ `fn sludgeLife(xz: vec2<f32>, t: f32, shore: f32) -> vec4<f32> {
  var tilt = vec2<f32>(0.0);
  var skin = 0.0;
  for (var k = 0; k < 2; k++) {
    let size = select(0.95, 0.42, k == 1);
    let q = xz / size + f32(k) * 7.3;
    let id = floor(q);
    let rate = 0.10 + 0.12 * sgHash(id + 2.1);
    let clock = t * rate + sgHash(id + 8.8);
    let life = fract(clock);
    let turn = floor(clock);
    if (sgHash(id + vec2<f32>(turn * 0.37, 5.5)) > 0.62) {
      let at = vec2<f32>(0.34) + 0.32 * vec2<f32>(sgHash(id + 1.3 + turn * 0.11), sgHash(id + 4.9 + turn * 0.17));
      let v = fract(q) - at;
      let d = length(v);
      let grown = (0.12 + 0.15 * sgHash(id + 3.7 + turn * 0.21)) * sqrt(smoothstep(0.0, 0.85, life)) + 0.001;
      if (life < 0.86) {
        let inside = 1.0 - smoothstep(grown * 0.90, grown, d);
        tilt = tilt + v / grown * 1.5 * inside;
        skin = max(skin, inside);
      } else {
        let gone = (life - 0.86) / 0.14;
        let ring = 1.0 - smoothstep(0.0, 0.07, abs(d - grown - gone * 0.10));
        tilt = tilt + v / max(d, 0.01) * ring * (1.0 - gone) * 1.2;
      }
    }
  }
  let lumps = sgNoise(xz * 7.0 + vec2<f32>(t * 0.05, 0.0));
  let reach = 0.10 + 0.16 * sgNoise(xz * 1.3 + vec2<f32>(3.0, t * 0.03)) + 0.03 * sin(t * 0.7 + (xz.x + xz.y) * 1.4);
  let froth = (1.0 - smoothstep(reach * 0.35, reach, shore)) * (0.35 + 0.65 * smoothstep(0.25, 0.65, lumps));
  return vec4<f32>(tilt, skin, froth);
}`;
export const sludgeOn = (search: URLSearchParams): boolean => search.get('sludge') !== '0';
/** How far the pools' light on the room swells and sinks with them. */
export const SLUDGE_PULSE = 0.16;

/** `?lava=0`: lava is the old flow (for A/B), at glowGain, with the old bounce. */
export const lavaOn = (search: URLSearchParams): boolean => search.get('lava') !== '0';
/** The baked bounce off a lava floor is this many times the other kinds': the room should read as lit from below. */
export const LAVA_BOUNCE = 1.5;

export const GLOW_KIND_INDEX = { nukage: 0, lava: 1, acid: 2 } as const;

/** Each kind's `base` colour in SECTOR_GLOW (the bulk of the surface; sector-bounce.ts tints the
 *  room with it). sector-glow.wgsl.test.ts pins these against the WGSL. */
export const GLOW_BASE_RGB = {
  nukage: [0.10, 0.85, 0.18],
  lava: [0.95, 0.30, 0.05],
  acid: [0.55, 0.85, 0.10],
} as const satisfies Record<keyof typeof GLOW_KIND_INDEX, readonly [number, number, number]>;
