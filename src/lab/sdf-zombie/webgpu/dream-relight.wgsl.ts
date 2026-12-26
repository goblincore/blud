// src/lab/sdf-zombie/webgpu/dream-relight.wgsl.ts
//
// Evaluate the trained 10 → 24 → 16 → 1 exposure network over visible painted skin.

import layers from './dream-relight-weights.json';

// Pack four adjacent outputs into each vector. Each column is one input's
// weights across those four rows. The last two input lanes are zero padding.
// Emit literal matrices once so switching lighting needs no uploads or loops.
function hidden(index: number, name: string, input: string, groups: number) {
  const { weight, bias } = layers[index]!;
  return Array.from({ length: weight.length / 4 }, (_, i) => {
    const rows = weight.slice(i * 4, i * 4 + 4);
    let sum = 'vec4f(' + bias.slice(i * 4, i * 4 + 4).join(',') + ')';
    for (let j = 0; j < groups; j++) {
      const columns = Array.from({ length: 4 }, (_, k) =>
        'vec4f(' + rows.map(row => row[4*j+k] ?? 0).join(',') + ')');
      sum += '\n    + mat4x4f(' + columns.join(',') + ') * ' + input + j;
    }
    return '  let ' + name + i + ' = relightSilu(' + sum + ');';
  }).join('\n');
}

const output = layers[2]!;
const terms = Array.from({ length: 4 }, (_, i) =>
  'dot(b' + i + ',vec4f(' + output.weight[0]!.slice(i*4,i*4+4).join(',') + '))');

export const RELIGHT_NETWORK = /* wgsl */ `
fn relightSilu(x: vec4f) -> vec4f {
  return x / (vec4f(1.0) + exp(-x));
}

// Same feature order, identity gate and gain bounds as relight.py.
// rgb is linear. The network learns a multiplier in square-root RGB.
fn relightGain(rgb: vec3f, normal: vec3f, original: vec3f, lamp: vec3f, power: f32) -> f32 {
  let nv = dot(normal, original);
  let nl = dot(normal, lamp);
  let halfRay = original + lamp;
  let nh = dot(normal, halfRay) / max(length(halfRay), 1e-6);
  let angle = length(lamp-original);
  let change = min(1.0, angle + abs(1.0-power)*1.5);
  let x0 = vec4f(sqrt(saturate(rgb)), nv);
  let x1 = vec4f(nl, nh, nl-nv, power);
  let x2 = vec4f(angle, change, 0.0, 0.0);
${hidden(0, 'a', 'x', 3)}
${hidden(1, 'b', 'a', 6)}
  let delta = ${output.bias[0]} + ${terms.join(' + ')};
  return exp(2.0 * clamp(delta, -2.8, 1.15) * change);
}
`;
