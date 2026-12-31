// src/lab/sdf-zombie/webgpu/teleport-flash.wgsl.ts
//
// THE TELEPORT FLASH's colours, hand-written WGSL: a column of rising light round the body and a ring running out over
// the floor. `u` is the effect's life 0..1. Both return light to ADD (linear, HDR), so they fade to nothing by themselves.

export const TELEPORT_FLASH_S = 0.75;

/** The column: uv.x round it, uv.y up it, `facing` 1 where it faces the eye and 0 at its silhouette, where it fades. A white-hot sheet that tears into rising strands and thins from the foot up. */
export const TELEPORT_COLUMN = /* wgsl */ `fn tpColumn(uv: vec2<f32>, u: f32, seed: f32, tint: vec3<f32>, facing: f32) -> vec3<f32> {
  let a = uv.x * 6.2831853;
  let rise = uv.y * 3.0 - u * 5.0;
  let strands = 0.5 + 0.5 * sin(a * 7.0 + seed + 2.0 * sin(rise * 1.7 + a * 3.0 + seed));
  let fine = 0.5 + 0.5 * sin(a * 19.0 - rise * 4.0 + seed * 3.0);
  let body = pow(strands, 2.0) * (0.45 + 0.55 * fine);
  let foot = smoothstep(0.0, 0.05, uv.y) * smoothstep(u * 1.1 - 0.35, u * 1.1, uv.y + 0.12);
  let top = 1.0 - smoothstep(0.3, 1.0, uv.y);
  let flash = exp(-u * 9.0);
  let life = (1.0 - u) * (1.0 - u);
  return (tint * body * 2.6 * life + (tint * 0.9 + vec3<f32>(0.35)) * flash * (1.0 - uv.y)) * foot * top * smoothstep(0.05, 0.75, facing);
}`;

/** The ring: uv on a flat quad, centre 0.5. */
export const TELEPORT_RING = /* wgsl */ `fn tpRing(uv: vec2<f32>, u: f32, seed: f32, tint: vec3<f32>) -> vec3<f32> {
  let p = uv * 2.0 - 1.0;
  let r = length(p);
  let a = atan2(p.y, p.x);
  let front = 0.18 + 0.72 * (1.0 - pow(1.0 - u, 3.0));
  let ragged = 0.03 * sin(a * 9.0 + seed) + 0.02 * sin(a * 23.0 - seed * 2.0);
  let band = exp(-pow((r - front + ragged) / 0.07, 2.0));
  let glow = exp(-r * 4.0) * exp(-u * 4.0) * 1.6;
  let life = (1.0 - u) * (1.0 - u);
  return tint * (band * 2.2 * life + glow) * (1.0 - smoothstep(0.92, 1.0, r));
}`;
