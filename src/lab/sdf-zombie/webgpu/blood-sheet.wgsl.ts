// src/lab/sdf-zombie/webgpu/blood-sheet.wgsl.ts
//
// The baked blood sheet's shading in WGSL: bloodSheetShade, built from blood-sheet-shade.ts's constants.
//
// texel is the atlas sample: RG the card-space normal's x and y (0.5 = 0), B thickness, A coverage.
// mirrorSign is -1 for a mirrored card, else 1. Returns the shaded colour and the coverage alpha.
// wgslFn rules: the string begins with `fn` and holds this one function.
import { BLOOD_SHEET_SHADE as S } from '../blood-sheet-shade';

const f = (v: number): string => v.toFixed(4);
const v3 = (v: readonly [number, number, number]): string => `vec3<f32>(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;

export const BLOOD_SHEET_SHADE_WGSL = /* wgsl */ `fn bloodSheetShade(texel: vec4<f32>, mirrorSign: f32, right: vec3<f32>, up: vec3<f32>, lightDir: vec3<f32>, viewDir: vec3<f32>, keyColor: vec3<f32>, keyStrength: f32) -> vec4<f32> {
  let nx = (texel.r * 2.0 - 1.0) * mirrorSign;
  let ny = texel.g * 2.0 - 1.0;
  let nz = sqrt(max(0.0, 1.0 - nx * nx - ny * ny));
  let fwd = cross(right, up);
  let n = normalize(right * nx + up * ny + fwd * nz);
  let l = normalize(lightDir);
  let v = normalize(viewDir);
  let h = normalize(l + v + vec3<f32>(0.0, 0.00001, 0.0));
  let ndl = max(dot(n, l), 0.0);
  let k = smoothstep(${f(S.thick0)}, ${f(S.thick1)}, texel.b);
  let base = mix(${v3(S.thin)}, ${v3(S.deep)}, k);
  let lit = base * (${f(S.ambient)} + keyStrength * ndl) * keyColor;
  let spec = pow(max(dot(n, h), 0.0), ${f(S.gloss)}) * ${f(S.spec)};
  let rgb = max(lit, base * ${f(S.floor)}) + keyColor * spec;
  return vec4<f32>(rgb, smoothstep(${f(S.edge0)}, ${f(S.edge1)}, texel.a));
}`;
