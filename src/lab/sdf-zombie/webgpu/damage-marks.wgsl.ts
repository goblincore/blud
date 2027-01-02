// Damage mark shading: bullet holes, slug craters and soot, all procedural (original, no art). The result is a FACTOR
// the wall already in the frame is multiplied by, so a mark is lit, tinted and shadowed exactly as the wall is.
// Below 1 darkens (the hole, soot), above 1 shows fresh material (chipped edges). See damage-marks-view.ts.

import { MARK_TILE, TILE_COLS, TILE_DEPTH, TILE_ROWS, TINT_ONE } from '../mark-atlas';
import { wgslFloat as f } from './blood-sheet.wgsl';

export const DM_HASH_WGSL = /* wgsl */ `fn dmHash(x: f32) -> f32 { return fract(sin(x * 78.233 + 11.7) * 43758.5453); }`;

/** Value noise round the circle: `cells` of them, no seam where the angle wraps. */
export const DM_RING_WGSL = /* wgsl */ `fn dmRing(turn: f32, cells: f32, seed: f32) -> f32 {
  let x = fract(turn) * cells;
  let i = floor(x);
  let f = x - i;
  let a = dmHash(i + seed * 91.0);
  let b = dmHash((i + 1.0) % cells + seed * 91.0);
  return mix(a, b, f * f * (3.0 - 2.0 * f));
}`;

export const DM_NOISE_WGSL = /* wgsl */ `fn dmNoise(p: vec2<f32>, seed: f32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let s = f * f * (vec2<f32>(3.0) - 2.0 * f);
  let k = seed * 53.0;
  let a = dmHash(dot(i, vec2<f32>(1.0, 57.0)) + k);
  let b = dmHash(dot(i + vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 57.0)) + k);
  let c = dmHash(dot(i + vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 57.0)) + k);
  let d = dmHash(dot(i + vec2<f32>(1.0, 1.0), vec2<f32>(1.0, 57.0)) + k);
  return mix(mix(a, b, s.x), mix(c, d, s.x), s.y);
}`;

/** Depth of a bullet hole at p (0 the wall's face, 1 the chipped bed, 2 the hole): x. How far out the chips reach: y. */
export const DM_DEPTH_WGSL = /* wgsl */ `fn dmDepth(p: vec2<f32>, seed: f32, big: f32, soft: f32) -> vec2<f32> {
  let r = length(p);
  let turn = atan2(p.y, p.x) / 6.2831853 + 0.5;
  // Broken, not round: a few large flakes with small ones along them.
  let rim = mix(0.46, 0.50, big) * (0.66 + 0.5 * dmRing(turn, 7.0, seed) + 0.22 * dmRing(turn, 17.0, seed + 0.3));
  let hole = mix(0.20, 0.17, big) * (0.85 + 0.3 * dmRing(turn, 5.0, seed + 0.7));
  let bed = 1.0 - smoothstep(rim - 0.13 - soft, rim + soft, r);
  let core = 1.0 - smoothstep(hole - soft, hole + 0.05 + soft, r);
  return vec2<f32>(bed + core, rim);
}`;

/** The factor for a hole. \`eye\` is the unit direction to the camera, where the carried lamp is. */
export const DM_HOLE_WGSL = /* wgsl */ `fn dmHole(p: vec2<f32>, seed: f32, big: f32, px: f32, n: vec3<f32>, t: vec3<f32>, eye: vec3<f32>) -> vec3<f32> {
  let soft = clamp(px * 0.7, 0.012, 0.2);
  let r = length(p);
  let d = dmDepth(p, seed, big, soft);
  let bed = clamp(d.x, 0.0, 1.0);
  let core = clamp(d.x - 1.0, 0.0, 1.0);
  let grain = dmNoise(p * mix(9.0, 22.0, big), seed);
  // Dust and powder round it, then the pale broken bed, then the dark of the hole.
  var f = 1.0 - 0.5 * (1.0 - smoothstep(d.y * 0.8, 1.0, r)) * (0.45 + 0.55 * grain);
  f = mix(f, 1.12 + 0.55 * grain, bed);
  // A slug cracks the wall: a few dark lines running out from the crater.
  let turn = atan2(p.y, p.x) / 6.2831853 + 0.5;
  var crack = 0.0;
  for (var i = 0; i < 6; i = i + 1) {
    let h = dmHash(seed * 37.0 + f32(i) * 5.1);
    let at = (f32(i) + 0.15 + 0.7 * h) / 6.0;
    let bend = (dmNoise(vec2<f32>(r * 7.0, f32(i) * 7.0), seed) - 0.5) * 0.045;
    let off = abs(fract(turn - at - bend + 0.5) - 0.5) * 6.2831853 * r;
    let reach = d.y + (0.12 + 0.42 * dmHash(h * 71.0));
    crack = max(crack, (1.0 - smoothstep(0.2, 1.0, off / (0.006 + soft + 0.03 * max(0.0, reach - r)))) * (1.0 - smoothstep(reach - 0.2, reach, r)));
  }
  f = f * (1.0 - 0.75 * crack * big * (1.0 - bed * 0.7));
  f = mix(f, 0.035, core);
  // Relief: the same wall, its slope toward or away from the lamp, as a ratio to the flat wall's own light.
  let e = 0.02 + soft * 0.5;
  let dx = (dmDepth(p + vec2<f32>(e, 0.0), seed, big, soft).x - dmDepth(p - vec2<f32>(e, 0.0), seed, big, soft).x) / (2.0 * e);
  let dy = (dmDepth(p + vec2<f32>(0.0, e), seed, big, soft).x - dmDepth(p - vec2<f32>(0.0, e), seed, big, soft).x) / (2.0 * e);
  let v = cross(n, t);
  let bent = normalize(n + (t * dx + v * dy) * 0.2);
  let lamp = normalize(eye + vec3<f32>(0.0, 0.55, 0.0));
  let lit = (max(dot(bent, lamp), 0.0) + 0.3) / (max(dot(n, lamp), 0.0) + 0.3);
  f = f * mix(clamp(lit, 0.4, 1.7), 1.0, core);
  // Too small on screen for any of it: one soft dark spot.
  let flat = mix(1.0, 0.45, 1.0 - smoothstep(0.1, 0.65, r));
  return vec3<f32>(mix(f, flat, smoothstep(0.18, 0.5, px)));
}`;

/** The factor for soot: a burnt core, a ragged sooty body and streaks thrown outward, gritty at the edge. */
export const DM_SOOT_WGSL = /* wgsl */ `fn dmSoot(p: vec2<f32>, seed: f32, strength: f32, half: f32) -> vec3<f32> {
  let r = length(p);
  let turn = atan2(p.y, p.x) / 6.2831853 + 0.5;
  let edge = 0.50 + 0.24 * dmRing(turn, 9.0, seed) + 0.12 * dmRing(turn, 23.0, seed + 0.2);
  let body = 1.0 - smoothstep(edge * 0.25, edge, r);
  let streak = clamp((0.6 * dmRing(turn, 47.0, seed + 0.4) + 0.4 * dmRing(turn, 113.0, seed + 0.5) - 0.48) * 4.0, 0.0, 1.0) * (0.35 + 0.65 * dmRing(turn, 13.0, seed + 0.6));
  let rays = streak * (1.0 - smoothstep(edge * 0.6, edge + 0.28 * streak, r));
  let core = 1.0 - smoothstep(0.05, 0.42, r);
  let m = p * half;
  let grit = 0.55 * dmNoise(m * 11.0, seed) + 0.3 * dmNoise(m * 37.0, seed + 0.1) + 0.15 * dmNoise(m * 110.0, seed + 0.2);
  let soot = (body * 0.6 + rays * 0.42) * (0.25 + 1.5 * grit) + core;
  let a = soot * strength * (1.0 - smoothstep(0.82, 1.0, r));
  // Soot over soot multiplies, so a second blast on the spot only deepens it. Thin soot is brown, thick is black.
  return exp(-4.2 * a * vec3<f32>(0.9, 1.0, 1.08));
}`;

/** One light as relief needs it: its direction along the mark's tangent, across it and out of the wall, and how bright it is
 *  here. Worked out at the vertices: a mark is small. The falloff is wall-debris.wgsl.ts wdLight's. */
export const DM_LAMP_WGSL = /* wgsl */ `fn dmLamp(p: vec3<f32>, n: vec3<f32>, t: vec3<f32>, a: vec4<f32>, b: vec4<f32>, c: vec4<f32>) -> vec4<f32> {
  let far = a.w > 0.0;
  let to = select(a.xyz, a.xyz - p, far);
  let d = max(length(to), 1e-3);
  let l = to / d;
  var k = dot(b.xyz, vec3<f32>(0.2126, 0.7152, 0.0722));
  if (far) {
    k *= 1.0 / max(pow(d, a.w), 0.01);
    if (b.w > 0.0) { let q = d / b.w; let r = clamp(1.0 - q * q * q * q, 0.0, 1.0); k *= r * r; }
    let outer = floor(c.w);
    let inner = (c.w - outer) / 0.999;
    if (outer > -1500.0) { k *= smoothstep(outer * 0.001, max(inner, outer * 0.001 + 1e-4), -dot(l, c.xyz)); }
  }
  return vec4<f32>(dot(l, t), dot(l, cross(n, t)), dot(l, n), k);
}`;

/** What is seen of a hole at p: slope along the tangent and across, tint. The view ray is stepped down into the tile's
 *  depth, so the far side of a hole shows from an angle. \`eye\`: to the camera, unit. */
export const DM_LOOK_WGSL = /* wgsl */ `fn dmLook(p: vec2<f32>, px: f32, data: vec4<f32>, n: vec3<f32>, t: vec3<f32>, eye: vec3<f32>, away: f32, tex: texture_2d<f32>, samp: sampler) -> vec3<f32> {
  let tile = floor(data.x + 0.5);
  let col = tile % TILES_X;
  let base = vec2<f32>(col, floor(tile / TILES_X));
  let grid = vec2<f32>(TILES_X, TILES_Y);
  let lod = clamp(log2(max(px * TILE_HALF, 1.0)), 0.0, 5.0);
  let near = 1.0 - smoothstep(3.0, 5.0, away);
  let deep = select(DEPTH_SMALL, DEPTH_SLUG, col > 3.5) * near;
  var q = p;
  let mouth = textureSampleLevel(tex, samp, (base + p * 0.5 + 0.5) / grid, lod).r;
  if (deep > 0.001) {
    let down = -vec2<f32>(dot(eye, t), dot(eye, cross(n, t))) / max(dot(eye, n), 0.4) * deep;
    let shift = vec2<f32>(down.x / max(data.z, 1.0), down.y);
    var above = mouth;
    for (var i = 1; i <= 8; i = i + 1) {
      let at = f32(i) / 8.0;
      let s = clamp(p + shift * at, vec2<f32>(-0.99), vec2<f32>(0.99));
      let gap = textureSampleLevel(tex, samp, (base + s * 0.5 + 0.5) / grid, lod).r - at;
      if (gap <= 0.0) {
        // Between the last step above the surface and this one.
        q = clamp(p + shift * (at - 0.125 * (1.0 - above / max(above - gap, 1e-4))), vec2<f32>(-0.99), vec2<f32>(0.99));
        break;
      }
      above = gap;
      q = s;
    }
  }
  let m = textureSampleLevel(tex, samp, (base + q * 0.5 + 0.5) / grid, lod);
  // Whatever is seen through the mouth of the hole is its inside, where little light gets.
  return vec3<f32>((m.yz * 255.0 - 128.0) / 127.0, m.w * 255.0 / TINT_ONE * (1.0 - 0.8 * smoothstep(0.35, 0.75, mouth)));
}`
  .replaceAll('TINT_ONE', f(TINT_ONE)).replaceAll('TILES_X', f(TILE_COLS)).replaceAll('TILES_Y', f(TILE_ROWS.length)).replaceAll('TILE_HALF', f(MARK_TILE / 2))
  .replaceAll('DEPTH_SMALL', f(TILE_DEPTH.small)).replaceAll('DEPTH_SLUG', f(TILE_DEPTH.slug));

/** The factor for a hole: fresh material, times the light its slope catches over what the flat wall does.
 *  sky, ground: ambient brightness from above and below. l0..l4: dmLamp. */
export const DM_RELIEF_WGSL = /* wgsl */ `fn dmRelief(look: vec3<f32>, p: vec2<f32>, n: vec3<f32>, t: vec3<f32>, sky: vec3<f32>, ground: vec3<f32>, l0: vec4<f32>, l1: vec4<f32>, l2: vec4<f32>, l3: vec4<f32>, l4: vec4<f32>, fog: f32) -> vec4<f32> {
  let b = vec3<f32>(look.xy, sqrt(max(1.0 - dot(look.xy, look.xy), 0.0)));
  let up = (t * b.x + cross(n, t) * b.y + n * b.z).y;
  let luma = vec3<f32>(0.2126, 0.7152, 0.0722);
  let high = dot(sky, luma);
  let low = dot(ground, luma);
  var bent = mix(low, high, up * 0.5 + 0.5) + 1e-4;
  var even = mix(low, high, n.y * 0.5 + 0.5) + 1e-4;
  var lamps = array<vec4<f32>, 5>(l0, l1, l2, l3, l4);
  for (var i = 0; i < 5; i = i + 1) {
    bent += lamps[i].w * max(dot(b, lamps[i].xyz), 0.0);
    even += lamps[i].w * max(lamps[i].z, 0.0);
  }
  let f = mix(look.z * clamp(bent / even, 0.35, 2.0), 1.0, smoothstep(0.94, 1.0, length(p)));
  return vec4<f32>(vec3<f32>(mix(f, 1.0, clamp(fog, 0.0, 1.0))), 1.0);
}`;

/** data: tile (-1: soot), seed, strength, half-size (m). \`fog\` is how much of the pixel is fog, which a mark must not darken. */
export const DM_FACTOR_WGSL = /* wgsl */ `fn dmFactor(p: vec2<f32>, px: f32, data: vec4<f32>, n: vec3<f32>, t: vec3<f32>, eye: vec3<f32>, fog: f32) -> vec4<f32> {
  // The square's corners are outside every mark.
  if (dot(p, p) >= 1.0) { return vec4<f32>(1.0); }
  var f: vec3<f32>;
  if (data.x < 0.0) { f = dmSoot(p, data.y, data.z, data.w); }
  else { f = dmHole(p, data.y, step(3.5, floor(data.x + 0.5) % 6.0), px, n, t, eye); }
  f = mix(f, vec3<f32>(1.0), smoothstep(0.94, 1.0, length(p)));
  return vec4<f32>(mix(f, vec3<f32>(1.0), clamp(fog, 0.0, 1.0)), 1.0);
}`;
