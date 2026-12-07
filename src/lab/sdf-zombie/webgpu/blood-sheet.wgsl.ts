// src/lab/sdf-zombie/webgpu/blood-sheet.wgsl.ts
//
// The baked blood sheet's shading in WGSL: bloodSheetShade and bloodSheetFloorFade, built from blood-sheet-shade.ts's constants.
//
// texel is the atlas sample: RG the card-space normal's x and y (0.5 = 0), B thickness, A coverage.
// mirrorSign is -1 for a mirrored card, else 1. Returns the shaded colour and the coverage alpha.
//
// CONTRACT: `right` is the card's UNMIRRORED world axis. Mirroring is done by the UV and by mirrorSign
// only (which flips the decoded normal's x); never negate `right` to mirror a card.
// The floor term (base * floor) is deliberately NOT multiplied by the key colour: shadowed blood stays
// red by design, even under a dark or coloured key.
// Vectors are normalized as v / max(length(v), normalizeEps) (inline, identical in the CPU twin), so a
// zero vector gives zero rather than undefined.
// wgslFn rules: each string begins with `fn` and holds one function.
//
// bloodSheetFloorFade is the coverage multiplier of a sheet falling onto a floor: 0 at and under floorY, 1
// from floorBand above it (twin: bloodSheetFloorFadeCpu). A sheet with no floor passes BLOOD_SHEET_NO_FLOOR.
import { BLOOD_SHEET_SHADE as S } from '../blood-sheet-shade';

/** The one float-literal formatter for the shader and its tests: full precision, always a float literal. */
export const wgslFloat = (v: number): string => v.toFixed(6);
const f = wgslFloat;
const v3 = (v: readonly [number, number, number]): string => `vec3<f32>(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;
const E = f(S.normalizeEps);

export const BLOOD_SHEET_SHADE_WGSL = /* wgsl */ `fn bloodSheetShade(texel: vec4<f32>, mirrorSign: f32, right: vec3<f32>, up: vec3<f32>, lightDir: vec3<f32>, viewDir: vec3<f32>, keyColor: vec3<f32>, keyStrength: f32) -> vec4<f32> {
  let nx = (texel.r * 2.0 - 1.0) * mirrorSign;
  let ny = texel.g * 2.0 - 1.0;
  let nz = sqrt(max(0.0, 1.0 - nx * nx - ny * ny));
  let fwd = cross(right, up);
  let nRaw = right * nx + up * ny + fwd * nz;
  let n = nRaw / max(length(nRaw), ${E});
  let l = lightDir / max(length(lightDir), ${E});
  let v = viewDir / max(length(viewDir), ${E});
  let hRaw = l + v + vec3<f32>(0.0, ${f(S.halfEps)}, 0.0);
  let h = hRaw / max(length(hRaw), ${E});
  let ndl = max(dot(n, l), 0.0);
  let k = smoothstep(${f(S.thick0)}, ${f(S.thick1)}, texel.b);
  let base = mix(${v3(S.thin)}, ${v3(S.deep)}, k);
  let lit = base * (${f(S.ambient)} + keyStrength * ndl) * keyColor;
  let spec = pow(max(dot(n, h), 0.0), ${f(S.gloss)}) * ${f(S.spec)};
  let rgb = max(lit, base * ${f(S.floor)}) + keyColor * spec;
  return vec4<f32>(rgb, smoothstep(${f(S.edge0)}, ${f(S.edge1)}, texel.a));
}`;

export const BLOOD_SHEET_FLOOR_FADE_WGSL = /* wgsl */ `fn bloodSheetFloorFade(worldY: f32, floorY: f32) -> f32 {
  return smoothstep(0.0, ${f(S.floorBand)}, worldY - floorY);
}`;
