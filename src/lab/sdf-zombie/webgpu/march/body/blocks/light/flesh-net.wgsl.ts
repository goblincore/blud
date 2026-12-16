// src/lab/sdf-zombie/webgpu/march/body/blocks/light/flesh-net.wgsl.ts
//
// THE FLESH NET (?fleshnet, flesh-net-flag.ts; a prototype, 2026-11-28). Four pieces, all empty with the switch off:
//
//   FLESH_BLOOD           a helper: the blood layer stuck to the body (a run down the skin below a crater, a bead at
//                         its end, a thin stain beside it), worked out from the wound list the march already holds
//   FLESH_NET_FEATURES    end of the post-hit chain: the network's material inputs, the two normals it is lit with,
//                         and the debug modes that hand them to the offline teacher (40 to 45)
//                         (these two are also there with ?fleshshader, the plain shader that reads them:
//                         flesh-shader.wgsl.ts)
//   FLESH_NET_FACE_PRE/POST  either side of the face layer: what the face sheet did to the albedo, kept as a factor
//   FLESH_NET_COMPOSE     in the compose, before the shoulder: the network run once for the ambient and once for the
//                         dominant light, in place of the flesh's hand-written sum
//
// The network answers for ONE light of unit strength (its colour on the pixel when a white surface facing that light
// would read 1), so the game's own lights drive it: the answer is scaled by the key's colour and strength and by the
// shadows the march already has. With the ambient flag set it answers for an even white surround instead.
import { MAX_WOUNDS } from '../../../../../damage';
import { FLESH_LAYER, FLESH_NET, FLESH_SHADER, FLESH_SHADER_CORPSE, LIVE_FLESH } from '../../../flesh-net-flag';
import { ROW_WOUND, ROW_WOUND_FLAGS } from '../../../layout';

/** The network's inputs, in order. scripts and the generated weights (flesh-net-weights.ts) follow this list. */
export const FLESH_NET_INPUTS = [
  'wm', 'wmRim', 'wmCav', 'cm', 'depth', 'thick', 'stain', 'grain', 'lob', 'mottle', 'fine',
  'nbv', 'ncv', 'nbl', 'ncl', 'coatLo', 'coatHi', 'baseSpec', 'amb',
] as const;

/** The exponents of the three highlight terms. The trainer (train_net.py) reads the same numbers. */
export const FLESH_NET_SPEC = { coatLo: 64, coatHi: 1200, base: 20 } as const;

export const FLESH_BLOOD = /* wgsl */ `fn fleshBlood(p: vec3<f32>, nS: vec3<f32>, data: texture_2d<f32>) -> vec4<f32> {
  // x = thickness of the pool, run or bead here (0..1), y = thin stain beside a run, z = which side of the run's middle
  // the point is on (-1..1: the liquid's surface leans that way), w = nearness to any crater (spatter falls there).
  var thick = 0.0;
  var stain = 0.0;
  var tilt = 0.0;
  var prox = 0.0;
  let g = vec3<f32>(0.0, -1.0, 0.0);
  let tRaw = cross(nS, g);
  // 1 on skin that stands upright, 0 on a shelf (a shoulder's top): blood does not run across a shelf.
  let steep = length(tRaw);
  let tH = tRaw / max(steep, 1e-4);
  let count = i32(gInstWoundCount);
  for (var i = 0; i < ${MAX_WOUNDS}; i = i + 1) {
    if (i >= count) { break; }
    let flags = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_FLAGS} + gBand), 0);
    // Cloth decals (4) and cuts (32) bleed no run here.
    if ((i32(flags.x) & 36) != 0) { continue; }
    let w = textureLoad(data, vec2<i32>(i, ${ROW_WOUND} + gBand), 0);
    let d = p - w.xyz;
    let r = max(w.w, 1e-3);
    let dist = length(d);
    prox = max(prox, 1.0 - smoothstep(1.6 * r, 3.2 * r, dist));
    // A POOL: blood gathers on the low side of the crater's bowl, not on its back wall.
    let pool = (1.0 - smoothstep(0.7 * r, 1.0 * r, length(d - g * (0.35 * r)))) * (1.0 - smoothstep(1.0 * r, 1.2 * r, dist)) * 0.9;
    if (pool > thick) { thick = pool; tilt = 0.0; }
    let h1 = fract(sin(f32(i) * 12.9898 + r * 917.0) * 43758.5453);
    // Seven craters in ten bleed a run.
    if (h1 > 0.7) { continue; }
    let h2 = fract(h1 * 57.31 + 0.137);
    let h3 = fract(h1 * 113.7 + 0.71);
    let len = mix(0.05, 0.3, h2 * h2);
    // s: how far below the crater's middle; u: how far to the side, along the skin.
    let s = dot(d, g);
    if (s < -r || s > len + 0.03) { continue; }
    let along01 = clamp(s / len, 0.0, 1.0);
    let wid = mix(0.004, 0.009, h3) * (1.0 - 0.45 * along01);
    let wob = noise3(vec3<f32>(s * 14.0, h1 * 61.0, h2 * 17.0)) * 0.007 * smoothstep(0.0, 0.08, s);
    let u = dot(d, tH) + wob;
    if (abs(u) > 0.03) { continue; }
    // The slab through the crater also cuts the far side of the body: keep to the skin near the crater's own depth.
    let near = (1.0 - smoothstep(0.08, 0.14, abs(dot(d, nS)))) * smoothstep(0.25, 0.5, steep);
    let along = smoothstep(-0.5 * r, 0.5 * r, s) * (1.0 - smoothstep(len - 0.004, len, s));
    let x = u / wid;
    // A run is thin along its length and gathers toward its end.
    let run = max(1.0 - x * x, 0.0) * along * near * mix(0.55, 0.85, smoothstep(0.5, 1.0, along01));
    let bR = wid * 1.8;
    let bd = vec2<f32>(u, s - len) / bR;
    let bead = max(1.0 - dot(bd, bd), 0.0) * near;
    if (run > thick) { thick = run; tilt = clamp(x, -1.0, 1.0) * near; }
    if (bead > thick) { thick = bead; tilt = clamp(bd.x, -1.0, 1.0) * near; }
    stain = max(stain, (1.0 - smoothstep(1.0, 3.2, abs(x))) * along * near * 0.75);
  }
  return vec4<f32>(thick, stain, tilt, prox);
}`;

const stop = (mode: number, rgb: string): string =>
  `\n  if (debugCfg.x > ${(mode - 0.5).toFixed(1)} && debugCfg.x < ${(mode + 0.5).toFixed(1)}) { return vec4<f32>(${rgb}, t); }`;

/** THE FACE SHEET UNDER THE NETWORK. The network never reads the albedo: it answers for its own skin, fat, muscle and
 *  blood. A face sheet is MULTIPLIED into the albedo (face.wgsl.ts, mode 1), so the network's head had the sheet's
 *  relief and its glowing eyes but none of its paint: no sockets, no nose shadow, no mouth. These two lines stand
 *  either side of the face layer and keep what it did to the albedo as a factor, nfPaint, which the compose multiplies
 *  the network's answer by. (A face DECAL, mode 2, replaces the albedo; the gate leaves it on the old shading.) */
export const FLESH_NET_FACE_PRE = !FLESH_NET ? '' : /* wgsl */ `
  let nfAlbPre = albedo;`;
export const FLESH_NET_FACE_POST = !FLESH_NET ? '' : /* wgsl */ `
  let nfPaint = clamp(albedo / max(nfAlbPre, vec3<f32>(1e-4)), vec3<f32>(0.0), vec3<f32>(4.0));`;

export const FLESH_NET_FEATURES = !FLESH_LAYER ? '' : /* wgsl */ `
  // THE FLESH NET (flesh-net.wgsl.ts): the network's material inputs and the two normals it is lit with. The plain
  // flesh shader (?fleshshader, flesh-shader.wgsl.ts) reads the same ones.
  // Flesh only: cloth, plate, paint, the face decal and the organ and bone material keep the old shading.
  // PAINT. A painted part is "the cloth" to a player (paint-char.wgsl.ts: the soldier's green thighs are his trousers)
  // and the network knows no paint: it shaded them as bare skin. So paint keeps the old shading, and the hole a wound
  // tears in it goes to the network. nfReveal is the paint's own reveal (the same edges), less a small-calibre hole,
  // which the paint shows dark and not as tissue.
  let nfReveal = smoothstep(0.30, 0.42, wm) * (1.0 - clamp(gWoundHole / max(wm, 1e-4), 0.0, 1.0));
  let nfGate = (1.0 - cloth) * (1.0 - max(gloss, metal)) * (1.0 - faceFlat) * select(1.0, 0.0, hitMat > 0.5)
             * (1.0 - painted * (1.0 - nfReveal));
  let nfBlood = fleshBlood(pS, nSmoothS, data);
  // Depth under the skin the crater has dug to, 4 cm = 1.
  let nfDepth = clamp(max(0.0, -hitField.w) * 25.0, 0.0, 1.0);
  // Patterns on the rest anchor, so they ride the body.
  let nfMottle = noise3(anchor * 14.0);
  let nfFine = noise3(anchor * 180.0);
  var nfGrain = 0.0;
  var nfLob = 0.0;
  var nfSpat = 0.0;
  if (wmRim > 0.0 || nfBlood.w > 0.0) {
    // Muscle grain runs along the body's height; fat is lobed.
    nfGrain = noise3(anchor * vec3<f32>(95.0, 11.0, 95.0));
    nfLob = 1.0 - abs(noise3(anchor * 80.0 + vec3<f32>(3.1, 7.7, 1.3)));
    nfSpat = smoothstep(0.5, 0.66, noise3(anchor * 95.0 + vec3<f32>(31.7, 2.9, 11.3))) * nfBlood.w;
  }
  // A spatter drop is a small thickness of its own. Char is dry.
  let nfThick = max(nfBlood.x, smoothstep(0.6, 1.0, nfSpat) * 0.5) * (1.0 - cm);
  let nfStain = max(nfBlood.y, max(nfSpat, 0.6 * smoothstep(0.0, 0.5, wmRim)));
  // The base normal: the game's, roughened where the flesh is raw. The coat normal is the liquid's surface: flat over
  // a pool, leaning to either side across a run.
  let nfRaw = smoothstep(0.05, 0.3, wm);
  let nfNb = normalize(n + vec3<f32>(nfFine, nfLob - 0.6, nfGrain) * (0.3 * nfRaw));
  let nfTRaw = cross(nSmooth, vec3<f32>(0.0, -1.0, 0.0));
  let nfTH = nfTRaw / max(length(nfTRaw), 1e-4);
  let nfNc = normalize(mix(nfNb, nSmooth, clamp(nfThick * 1.5, 0.0, 1.0)) + nfTH * (nfBlood.z * 0.9));${
  stop(40, 'vec3<f32>(wm, wmRim, wmCav)')}${
  stop(41, 'vec3<f32>(cm, nfDepth, nfThick)')}${
  stop(42, 'vec3<f32>(nfStain, nfGrain, nfLob)')}${
  stop(43, 'vec3<f32>(nfMottle, nfFine, nfGate)')}${
  stop(44, 'nfNb')}${
  stop(45, 'nfNc')}
`;

// In the live shader the material features are scoped to the enabled branch.
// Save the first eleven inputs there. Lighting fills the rest at compose time.
export const NET_INPUT_ARRAY = /* wgsl */ `var nfX: array<f32, ${FLESH_NET_INPUTS.length}>;`;
export const NET_MATERIAL_INPUTS = /* wgsl */ `
    nfX[0] = wm; nfX[1] = wmRim; nfX[2] = wmCav; nfX[3] = cm; nfX[4] = nfDepth; nfX[5] = nfThick; nfX[6] = nfStain;
    nfX[7] = nfGrain; nfX[8] = nfLob; nfX[9] = nfMottle; nfX[10] = nfFine;`;
const evaluate = LIVE_FLESH ? 'shadeFleshNet(nfX, fleshMode)' : 'fleshNet(nfX)';

export const FLESH_NET_COMPOSE = !FLESH_NET ? '' : /* wgsl */ `
  // THE FLESH NET: the network's answer for the ambient and for the dominant light, in place of the sum above.
  // Mode 46 keeps the old shading, for an A/B inside one boot.
${LIVE_FLESH ? `  if (netGate > 0.0) {
    let nfGate = netGate;
    let nfNb = netBase;
    let nfNc = fshNormal;
    let nfThick = nfX[5];` : `  if (nfGate > 0.0 && !(debugCfg.x > 45.5 && debugCfg.x < 46.5)${FLESH_SHADER ? ' && !(debugCfg.x > 49.5 && debugCfg.x < 50.5)' : ''}${FLESH_SHADER_CORPSE ? ' && !(debugCfg.x > 54.5 && debugCfg.x < 55.5)' : ''}) {
    ${NET_INPUT_ARRAY}${NET_MATERIAL_INPUTS}`}
    nfX[11] = dot(nfNb, V); nfX[12] = dot(nfNc, V);
    nfX[13] = 0.0; nfX[14] = 0.0; nfX[15] = 0.0; nfX[16] = 0.0; nfX[17] = 0.0; nfX[18] = 1.0;
    let nfAmb = max(${evaluate}, vec3<f32>(0.0));
    let nfH = normalize(L + V);
    let nfCh = max(dot(nfNc, nfH), 0.0);
    nfX[13] = dot(nfNb, L); nfX[14] = dot(nfNc, L);
    nfX[15] = pow(nfCh, ${FLESH_NET_SPEC.coatLo.toFixed(1)}); nfX[16] = pow(nfCh, ${FLESH_NET_SPEC.coatHi.toFixed(1)});
    nfX[17] = pow(max(dot(nfNb, nfH), 0.0), ${FLESH_NET_SPEC.base.toFixed(1)}); nfX[18] = 0.0;
    let nfKey = max(${evaluate}, vec3<f32>(0.0));
    // Modes 47 to 49: the network's two answers and the light it was run for, for the parity check (check-net.py).${
    stop(47, 'nfKey')}${stop(48, 'nfAmb')}${stop(49, 'L')}
    // The lights the network is not run for (the list's other three) take its ambient answer as their albedo.
    let nfLit = nfKey * keyC * (keyI * wShadow * lvl) + nfAmb * (amb + flashDirect) * ao + (listDiff * nfAmb + listSpec) * ao + listRim;
    // The face sheet's paint (nfPaint, FLESH_NET_FACE_POST) over the answer, the way it multiplies the albedo in the
    // old sum; a pool or a run of blood covers it.
    fleshLit = mix(fleshLit, nfLit * mix(vec3<f32>(1.0), nfPaint, 1.0 - clamp(nfThick, 0.0, 1.0)), nfGate);
  }`;
