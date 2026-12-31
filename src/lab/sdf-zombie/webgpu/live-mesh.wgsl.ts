// src/lab/sdf-zombie/webgpu/live-mesh.wgsl.ts
//
// Bend a finished mesh with its living body. BIND picks each point's primitives once; BEND moves the point with them
// every frame, then nudges it onto the body's own surface, which bones alone miss where the thigh slides out of the
// pelvis (docs/dev-notes/2026-12-31-bending-mesh/).
import { BAKE_WORDS, CORPSE_OUTSET, fieldAt, POINT_LIST } from './corpse-mesh.wgsl';
import { BIND_ROWS, LIVE_PRIMS } from './live-mesh-plan';
import { MARCH_IN_PACK, MARCH_IN_STRUCT } from './march/body/io.wgsl';
import { MARCH_BODY_PARAMS } from './march/body/params.wgsl';
import { rayLists } from './march/body/trace.wgsl';

/** Living bodies meshed at once, and points each may have. */
export const LIVE_BODIES = 26;
export const LIVE_VERTS = 20480;
/** Enemy types that can have living meshes. */
export const LIVE_TYPES = 32;
/** The pool, in vec4<u32>: two a point, then each body's header and moves, the bodies of each type, the binding table. */
export const POOL = (() => {
  const table = LIVE_BODIES * LIVE_VERTS * 2, tableStride = 1 + LIVE_PRIMS * 2;
  const order = table + LIVE_BODIES * tableStride, bind = order + LIVE_TYPES * LIVE_BODIES;
  return { table, tableStride, order, bind, size: bind + LIVE_PRIMS * BIND_ROWS };
})();
/** A point nudges onto the body only where it follows two body parts by at least this share: hips, shoulders, neck. Along
 *  one part the bones are right to a few mm, and a field read a point costs as much as marching the body. */
const SHARED = 0.04;
/** Metres over which neighbouring primitives share a point. */
const SOFTNESS = 0.035;

const OCT = /* wgsl */ `
fn lmOct(n: vec3<f32>) -> u32 {
  let p = n.xy / max(abs(n.x) + abs(n.y) + abs(n.z), 1e-6);
  let s = select(vec2<f32>(-1.0), vec2<f32>(1.0), p >= vec2<f32>(0.0));
  return pack2x16snorm(select((1.0 - abs(p.yx)) * s, p, n.z >= 0.0));
}`;
const UNOCT = /* wgsl */ `
fn lmUnoct(v: u32) -> vec3<f32> {
  let p = unpack2x16snorm(v);
  let z = 1.0 - abs(p.x) - abs(p.y);
  let s = select(vec2<f32>(-1.0), vec2<f32>(1.0), p >= vec2<f32>(0.0));
  return normalize(vec3<f32>(select((1.0 - abs(p.yx)) * s, p, z >= 0.0), z));
}
fn lmTurn(q: vec4<f32>, v: vec3<f32>) -> vec3<f32> { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }`;

/** cfg = (points, body, primitives, normals' offset in verts). */
export const LIVE_BIND = /* wgsl */ `fn liveBind(cfg: vec4<f32>, origin: vec3<f32>, id: u32, verts: ptr<storage, array<f32>, read_write>, stored: ptr<storage, array<vec4<u32>>, read_write>, pool: ptr<storage, array<vec4<u32>>, read_write>, word0: ptr<storage, array<vec4<u32>>, read_write>) -> vec4<f32> {
  if (id >= u32(cfg.x)) { return vec4<f32>(0.0); }
  let p = origin + vec3<f32>((*verts)[id * 3u], (*verts)[id * 3u + 1u], (*verts)[id * 3u + 2u]);
  let no = u32(cfg.w) + id * 3u;
  let n = vec3<f32>((*verts)[no], (*verts)[no + 1u], (*verts)[no + 2u]);
  var ds: array<f32, ${LIVE_PRIMS}>;
  var best = 0u;
  var bestD = 1e9;
  let count = u32(cfg.z);
  for (var i = 0u; i < count; i = i + 1u) {
    let at = ${POOL.bind}u + i * ${BIND_ROWS}u;
    let S = bitcast<vec4<f32>>((*pool)[at + 2u]);
    ds[i] = 1e9;
    if (S.w < 0.5) { continue; }
    let A = bitcast<vec4<f32>>((*pool)[at]);
    let B = bitcast<vec4<f32>>((*pool)[at + 1u]);
    let O = bitcast<vec4<f32>>((*pool)[at + 3u]);
    let c = vec4<f32>(-O.xyz, O.w);
    let s = max(S.xyz, vec3<f32>(1e-3));
    let q = lmTurn(c, p - A.xyz) / s;
    let ab = lmTurn(c, B.xyz - A.xyz) / s;
    let h = clamp(dot(q, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
    ds[i] = (length(q - ab * h) - mix(A.w, B.w, h)) * min(s.x, min(s.y, s.z));
    if (ds[i] < bestD) { bestD = ds[i]; best = i; }
  }
  let mates = (*pool)[${POOL.bind}u + best * ${BIND_ROWS}u + 4u];
  var ids = 0u;
  var across = 0.0;
  let part = bitcast<f32>((*pool)[${POOL.bind}u + best * ${BIND_ROWS}u + 2u].w);
  var w = vec4<f32>(0.0);
  for (var k = 0u; k < 4u; k = k + 1u) {
    var pick = 0u;
    var d = 1e8;
    for (var i = 0u; i < count; i = i + 1u) {
      if (ds[i] < d && ((mates[i >> 5u] >> (i & 31u)) & 1u) == 1u) { d = ds[i]; pick = i; }
    }
    if (d > 1e7) { break; }
    ds[pick] = 1e9;
    ids = ids | (pick << (8u * k));
    w[k] = exp(-(d - bestD) / ${SOFTNESS});
    if (abs(bitcast<f32>((*pool)[${POOL.bind}u + pick * ${BIND_ROWS}u + 2u].w) - part) > 0.5) { across = across + w[k]; }
  }
  let total = max(w.x + w.y + w.z + w.w, 1e-6);
  w = w / total;
  let first = (*stored)[id * ${BAKE_WORDS}u];
  // A torn flap (stored negative) was pulled in to its own surface: the nudge would fatten it again.
  let flap = unpack2x16float((*stored)[id * ${BAKE_WORDS}u + 1u].x).x < 0.0;
  let shade = vec3<f32>(unpack2x16float(first.z), unpack2x16float(first.w).x);
  let to = u32(cfg.y) * ${LIVE_VERTS}u + id;
  (*pool)[to * 2u] = vec4<u32>(bitcast<vec3<u32>>(p), ids);
  (*pool)[to * 2u + 1u] = vec4<u32>(pack4x8unorm(w), lmOct(n), lmOct(shade), select(0u, 1u, across / total > ${SHARED} && !flap));
  (*word0)[to] = first;
  return vec4<f32>(0.0);
}
${OCT}
${UNOCT}`;

/** Triangle corners as point numbers in the pool. */
export const LIVE_INDEX = /* wgsl */ `fn liveIndex(soup: ptr<storage, array<vec4<f32>>, read_write>, index: ptr<storage, array<u32>, read_write>, corners: f32, base: f32, i: u32) -> void {
  if (i < u32(corners)) { (*index)[i] = u32((*soup)[i].w + 0.5) + u32(base); }
}`;

const OUTSET = CORPSE_OUTSET.toFixed(4);
/** bendCfg = (type, nudges, 1 = nudge every point, 0). One invocation a point, over every shown body of a type. */
export function liveBendText(): string {
  const at = 'worldPos: vec3<f32>,';
  if (!MARCH_BODY_PARAMS.includes(at)) throw new Error('live mesh: the march no longer takes worldPos');
  return `fn liveBend(bendCfg: vec4<f32>, id: u32, pool: ptr<storage, array<vec4<u32>>, read_write>, points: ptr<storage, array<vec4<f32>>, read_write>, word0: ptr<storage, array<vec4<u32>>, read_write>,${MARCH_BODY_PARAMS.slice(1).replace(at, '')}
  let lmBody = (*pool)[${POOL.order}u + u32(bendCfg.x) * ${LIVE_BODIES}u + id / ${LIVE_VERTS}u].x;
  let lmPoint = id % ${LIVE_VERTS}u;
  let lmTable = ${POOL.table}u + lmBody * ${POOL.tableStride}u;
  let lmHead = (*pool)[lmTable];
  if (lmPoint >= lmHead.z) { return vec4<f32>(0.0); }
  let lmAt = lmBody * ${LIVE_VERTS}u + lmPoint;
  let lmA = (*pool)[lmAt * 2u];
  let lmB = (*pool)[lmAt * 2u + 1u];
  let lmRest = bitcast<vec3<f32>>(lmA.xyz);
  let lmW = unpack4x8unorm(lmB.x);
  let lmN0 = lmUnoct(lmB.y);
  let lmS0 = lmUnoct(lmB.z);
  var lmP = vec3<f32>(0.0);
  var lmN = vec3<f32>(0.0);
  var lmS = vec3<f32>(0.0);
  for (var k = 0u; k < 4u; k = k + 1u) {
    if (lmW[k] <= 0.0) { continue; }
    let m = lmTable + 1u + ((lmA.w >> (8u * k)) & 255u) * 2u;
    let q = bitcast<vec4<f32>>((*pool)[m]);
    lmP = lmP + lmW[k] * (lmTurn(q, lmRest) + bitcast<vec4<f32>>((*pool)[m + 1u]).xyz);
    lmN = lmN + lmW[k] * lmTurn(q, lmN0);
    lmS = lmS + lmW[k] * lmTurn(q, lmS0);
  }
  lmP = lmP / (lmW.x + lmW.y + lmW.z + lmW.w);
  lmN = normalize(lmN);
  lmS = normalize(lmS);
  let lmWet = unpack2x16float((*word0)[lmAt].w).y;
  (*word0)[lmAt] = vec4<u32>((*word0)[lmAt].xy, pack2x16float(lmS.xy), pack2x16float(vec2<f32>(lmS.z, lmWet)));
  (*points)[lmAt] = vec4<f32>(lmP, 1.0);
  // The far side of the body is never seen.
  if (bendCfg.y < 0.5 || lmHead.w == 0u || (lmB.w == 0u && bendCfg.z < 0.5) || dot(lmN, normalize(camPos - lmP)) < -0.3) { return vec4<f32>(0.0); }
  let worldPos = lmP;
  let bakeCfg = vec4<f32>(f32(lmHead.x), 0.0, f32(lmHead.y), 0.0);${MARCH_IN_PACK}${rayLists(POINT_LIST)}
  var lmF = ${fieldAt('lmP')}.x - ${OUTSET};
  for (var k = 0; k < i32(bendCfg.y); k = k + 1) {
    if (abs(lmF) < 0.001) { break; }
    var d = lmN;
    if (abs(lmF) > 0.004) {
      let g = vec3<f32>(${fieldAt('lmP + vec3<f32>(0.003, 0.0, 0.0)')}.x, ${fieldAt('lmP + vec3<f32>(0.0, 0.003, 0.0)')}.x, ${fieldAt('lmP + vec3<f32>(0.0, 0.0, 0.003)')}.x) - vec3<f32>(lmF + ${OUTSET});
      if (dot(g, g) > 1e-8) { d = normalize(g); }
    }
    lmP = lmP - d * clamp(lmF * 1.2, -0.025, 0.025);
    lmF = ${fieldAt('lmP')}.x - ${OUTSET};
  }
  (*points)[lmAt] = vec4<f32>(lmP, 1.0);
  return vec4<f32>(0.0);
}
${MARCH_IN_STRUCT}
${UNOCT}`;
}
