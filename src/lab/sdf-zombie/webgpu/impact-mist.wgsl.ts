// src/lab/sdf-zombie/webgpu/impact-mist.wgsl.ts
//
// The impact mist puff's shading in WGSL: impactMistShade, built from impact-mist.ts's constants.
//
// quadUv is the quad's own 0..1 UV. `center` is the puff's world centre (xyz) and diameter (w); `look` is its
// opacity (x) and its 0..1 outline seed (y). Returns the lit haze colour and the coverage alpha.
// The puff is lit as a soft ball: its normal is the fragment's offset from the centre, bulged toward the eye,
// and the key WRAPS round it (0.5 + 0.5 n.l). Everything is multiplied by the key colour, so the cloud is
// dark in the dark: it never glows. The density (twin: impactMistDensityCpu) is 1 in the middle and falls to
// 0 at a rim whose radius wobbles in three sines, so overlapping puffs make a cloud and not a disc.
// wgslFn rules: the string begins with `fn` and holds one function.
import { IMPACT_MIST as M } from '../impact-mist';
import { wgslFloat as f } from './blood-sheet.wgsl';

const v3 = (v: readonly [number, number, number]): string => `vec3<f32>(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;

export const IMPACT_MIST_SHADE_WGSL = /* wgsl */ `fn impactMistShade(quadUv: vec2<f32>, world: vec3<f32>, center: vec4<f32>, look: vec2<f32>, viewDir: vec3<f32>, lightDir: vec3<f32>, keyColor: vec3<f32>, keyStrength: f32) -> vec4<f32> {
  let p = quadUv * 2.0 - vec2<f32>(1.0, 1.0);
  let a = atan2(p.y, p.x + 0.000001);
  let s = look.y * 6.2831853;
  let lobes = sin(a * 3.0 + s) * 0.5 + sin(a * 5.0 + s * 2.3) * 0.3 + sin(a * 8.0 + s * 4.1) * 0.2;
  let edge = 1.0 - ${f(M.lobe)} * (0.5 + 0.5 * lobes);
  let d = 1.0 - smoothstep(${f(M.core)}, 1.0, length(p) / edge);
  let density = d * d;
  let v = viewDir / max(length(viewDir), 0.00001);
  let l = lightDir / max(length(lightDir), 0.00001);
  let off = (world - center.xyz) / max(center.w * 0.5, 0.00001);
  let nRaw = off + v * sqrt(max(0.0, 1.0 - min(dot(off, off), 1.0)));
  let n = nRaw / max(length(nRaw), 0.00001);
  let base = mix(${v3(M.thin)}, ${v3(M.dense)}, density);
  let rgb = base * (${f(M.ambient)} + keyStrength * ${f(M.wrap)} * (0.5 + 0.5 * dot(n, l))) * keyColor;
  return vec4<f32>(rgb, density * look.x);
}`;
