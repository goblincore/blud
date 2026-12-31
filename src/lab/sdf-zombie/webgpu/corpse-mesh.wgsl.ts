// src/lab/sdf-zombie/webgpu/corpse-mesh.wgsl.ts
//
// The two shaders of a dead body's mesh: bake the march's surface shading once per vertex, then only light it.
//
// BAKE runs the march's own post-hit text (normal, wounds, tissue, paint, wetness) at each mesh vertex, seen from
// straight outside. DRAW runs the march's own light text on those stored values, with no field evaluation: walking even
// a few steps per pixel cost 13 to 25 ms a body, and a mesh that evaluates nothing costs about nothing
// (docs/dev-notes/2026-12-31-gpu-corpse-mesh/).
import { CROWN_MODE } from './march/crown-flag';
import { MARCH_IN_PACK, MARCH_IN_STRUCT } from './march/body/io.wgsl';
import { MARCH_BODY_LIGHT } from './march/body/light.wgsl';
import { MARCH_BODY_PARAMS } from './march/body/params.wgsl';
import { MARCH_BODY_SURFACE_PREP } from './march/body/surface.wgsl';
import { MARCH_HIT_SURFACE, rayLists } from './march/body/trace.wgsl';
import { RAY_CULL_SLACK, ROW_CLUSTER_RANGE, ROW_GROUP_BOUNDS, ROW_GROUP_RANGE } from './march/layout';
import { FLESH_NET_INPUTS } from './march/body/blocks/light/flesh-net.wgsl';
import { LIVE_FLESH } from './march/flesh-net-flag';
import { TILE_MAX_ENTRIES } from './tile-cull';

/** What the bake stores per vertex: this many uvec4, each eight half floats. The second three are what the flesh
 *  shaders and networks (Graphics > flesh) add, present where the page can switch between them. */
export const BAKE_WORDS = LIVE_FLESH ? 6 : 3;
/** The vec4s of those the draw reads. */
export const BAKE_LAYERS = LIVE_FLESH ? 11 : 6;
/** The march stops short of the surface up close, which fattens a body and closes its torn flaps. The mesh is taken this
 *  far outside for the same look, metres. */
export const CORPSE_OUTSET = 0.008;
/** Metres the mesh's reported depth sits behind its triangles: the outset, and the creases a 14 mm cell bridges. */
const KIT_CLEARANCE = 0.014;
/** How far outside the vertex the bake looks from, metres: it sets the footprint the wound masks blur over. */
export const BAKE_VIEW = 1.2;
/** Farthest the bake looks under a vertex for the surface, metres. Past it the vertex bridges a gap. */
const MAX_DIVE = 0.012;

/** The tile list's stand-in: the body's groups that can reach this point (or the crease probe 6 cm from it). */
export const POINT_LIST = /* wgsl */ `  // As in a crowd, instCfg.z is 0 and the list names the body.
  let slot = u32(bakeCfg.z);
  loadInstance(inst, i32(slot));
  gWindDrift = gInstWind;
  gBodyAnchor = gInstAnchor;
  gTileActive = 1.0;
  var listed = 0;
  let reach = gInstCounts.w * 4.0 + ${RAY_CULL_SLACK};
  for (var pass0 = 0; pass0 < 2; pass0 = pass0 + 1) {
    if (listed > 0) { break; }
    for (var g = 0; g < i32(bakeCfg.x); g = g + 1) {
      if (listed >= ${TILE_MAX_ENTRIES}) { break; }
      let r = textureLoad(data, vec2<i32>(g, ${ROW_GROUP_RANGE} + gBand), 0);
      // The range's fraction names the group's cluster (pack.ts). A severed limb keeps its groups; only the
      // cluster knows it is gone.
      let owner = i32(fract(r.w) * 32.0 + 0.5) - 1;
      if (textureLoad(data, vec2<i32>(owner, ${ROW_CLUSTER_RANGE} + gBand), 0).z < 0.5) { continue; }
      let b = textureLoad(data, vec2<i32>(g, ${ROW_GROUP_BOUNDS} + gBand), 0);
      // Nothing in reach would leave an empty field: the second pass takes every group.
      if (pass0 == 0 && distance(worldPos, b.xyz) > b.w + reach * max(r.z, 1.0)) { continue; }
      gTileRef[listed] = (slot << 8u) | u32(g);
      listed = listed + 1;
    }
  }
  gTileN = f32(listed);
  gPixN = select(0, 1, listed > 0);`;

export const fieldAt = (at: string) => `mapBody(${at}, data, vec4<f32>(0.0), woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, segVolumeAtlas, segVolumeMeta, perfCfg, inst, instCfg)`;

/** The march calls a hit part of a torn flap (crown-flag.ts, saw-walls.ts) only this close to it: a few mm. A mesh point
 *  can sit farther out than that, and a flap it misses takes the pale colours of the skin and fat it was torn from. */
const FLAP_TEST = 'max(0.004, 3.0 * t * aaCfg.x)';
/** Metres a flap's points keep outside its surface. */
const FLAP_OUTSET = 0.002;
/** The same for a mesh point: farther only by what its look under itself fell short of the surface. */
const FLAP_REACH = '0.004 + clamp(hitField.x, 0.0, 0.012)';
function hitSurface(): string {
  if (!MARCH_HIT_SURFACE.includes(FLAP_TEST) && CROWN_MODE !== 'off') throw new Error('corpse bake: the march no longer tests for flaps this way');
  return MARCH_HIT_SURFACE.replaceAll(FLAP_TEST, FLAP_REACH);
}

const HIT = /* wgsl */ `
  let noiseShift = vec3<f32>(gInstNoiseShift.x, gInstYaw, gInstNoiseShift.z);
  let noiseCfg = vec4<f32>(marchCfg.z, 0.0, 0.0, 0.0);
  // The mesh lies outside the body. Shade the surface under the vertex, or thin flush parts (a belt) lose to the skin.
  var t = ${BAKE_VIEW};
  var hitField = ${fieldAt('worldPos')};
  for (var dive = 0; dive < 3; dive = dive + 1) {
    t = clamp(t + hitField.x, ${BAKE_VIEW}, ${BAKE_VIEW + MAX_DIVE});
    hitField = ${fieldAt('camPos + rd * t')};
  }
  let surfaceT = t; // the relief below moves t on
  let hitBest = i32(hitField.y);
  let hitNearWound = hitField.z > 0.5;
  let hitRefold = gRefoldWin;
  let hitPiece = gHitPiece;
  let hitSplitF = gHitSplitF;
  loadInstance(inst, gHitSlot);
  gPinSlot = gHitSlot;
`;

/** The light text's hood shade: it depends on the point alone, so the bake takes it. */
const HOOD_FROM = '  if (hitBest >= 0) {\n    let SR';
function hoodShade(): string {
  const from = MARCH_BODY_LIGHT.indexOf(HOOD_FROM), end = MARCH_BODY_LIGHT.indexOf('\n  }\n', from);
  if (from < 0 || end < 0) throw new Error('corpse bake: the light block no longer holds the hood shade');
  return MARCH_BODY_LIGHT.slice(from, end + 5);
}

// A network shades a pixel from its own inputs; the plain shaders have already changed the albedo and leave a wet coat.
const STORE_FLESH = !LIVE_FLESH ? '' : /* wgsl */ `
  let net = fleshMode > 2.5;
  let layer = select(vec4<f32>(fshCoat, fshOcc, fshBld, fshSkin), vec4<f32>(netBase, nfX[0]), net);
  (*stored)[at + 3u] = vec4<u32>(pack2x16float(fshNormal.xy), pack2x16float(vec2<f32>(fshNormal.z, netGate)), pack2x16float(layer.xy), pack2x16float(layer.zw));
  (*stored)[at + 4u] = vec4<u32>(pack2x16float(vec2<f32>(nfX[2], nfX[4])), pack2x16float(vec2<f32>(nfX[5], nfX[6])), pack2x16float(vec2<f32>(nfX[7], nfX[8])), pack2x16float(vec2<f32>(nfX[9], nfX[10])));
  (*stored)[at + 5u] = vec4<u32>(pack2x16float(nfPaint.xy), pack2x16float(vec2<f32>(nfPaint.z, 0.0)), 0u, 0u);`;

const STORE = () => /* wgsl */ `
  gProbePass = 1.0;
  let probe = ${fieldAt('p + n * 0.06')}.x;
  gProbePass = 0.0;
  let crease = select(1.0, clamp(probe / 0.06, 0.35, 1.0), lodCfg.x > 0.5);
  var fleshLit = vec3<f32>(1.0);
${hoodShade()}
  // Negative = on a torn flap (crwHit).
  let flap = select(min(crwAtC.x, 1.0), -clamp(crwAtC.x, 0.0, 1.0) - 0.001, crwHit);
  // A flap is a sheet a few mm thick, which the outset doubles: pull its points in, now that they are joined up.
  if (crwHit) {
    let to = rd * max(surfaceT - ${BAKE_VIEW} - ${FLAP_OUTSET}, 0.0);
    (*verts)[id * 3u] += to.x; (*verts)[id * 3u + 1u] += to.y; (*verts)[id * 3u + 2u] += to.z;
  }
  let glowCut = 1.0 - (1.0 - faceGlow) * (1.0 - primGlow);
  let glint = mix(1.0, woundGlint, max(soldierWound, tornWound));
  let at = id * ${BAKE_WORDS}u;
  (*stored)[at] = vec4<u32>(pack2x16float(albedo.xy), pack2x16float(vec2<f32>(albedo.z, crease)), pack2x16float(n.xy), pack2x16float(vec2<f32>(n.z, wet)));
  (*stored)[at + 1u] = vec4<u32>(pack2x16float(vec2<f32>(flap, min(crwAtC.z, 1.0))), pack2x16float(vec2<f32>(cm, wmRim)), pack2x16float(glow.xy), pack2x16float(vec2<f32>(glow.z, gloss)));
  (*stored)[at + 2u] = vec4<u32>(pack2x16float(vec2<f32>(glowCut, metal)), pack2x16float(vec2<f32>(cloth, clothInside)), pack2x16float(vec2<f32>(faceFlat, glint)), pack2x16float(vec2<f32>(meltRed, fleshLit.x)));${STORE_FLESH}
  return vec4<f32>(0.0);
`;

/** bakeCfg = (groups in the body, vertices, slot, 0). id = the vertex. outward = its direction away from the body. */
export function corpseBakeText(): string {
  // camPos is a parameter of every march entry; here it is worked out, so it leaves the list.
  const eye = 'camPos: vec3<f32>,';
  if (!MARCH_BODY_PARAMS.includes(eye)) throw new Error('corpse bake: the march no longer takes camPos');
  const params = MARCH_BODY_PARAMS.slice(1).replace(eye, '');
  return `fn corpseBake(bakeCfg: vec4<f32>, id: u32, outward: vec3<f32>, stored: ptr<storage, array<vec4<u32>>, read_write>, verts: ptr<storage, array<f32>, read_write>,${params}
  if (id >= u32(bakeCfg.y)) { return vec4<f32>(0.0); }
  let camPos = worldPos + outward * ${BAKE_VIEW};${MARCH_IN_PACK}${rayLists(POINT_LIST)}${HIT}${hitSurface()}${MARCH_BODY_SURFACE_PREP}${STORE()}}
${MARCH_IN_STRUCT}`;
}

/** Triangle corners as vertex numbers, out of the extractor's soup (w = the vertex). */
export const CORPSE_INDEX = /* wgsl */ `fn corpseIndex(soup: ptr<storage, array<vec4<f32>>, read_write>, index: ptr<storage, array<u32>, read_write>, corners: f32, i: u32) -> void {
  if (i < u32(corners)) { (*index)[i] = u32((*soup)[i].w + 0.5); }
}`;

/** Four of the eight halves in one stored word. */
export const UNPACK_BAKE = /* wgsl */ `fn unpackBake(a: u32, b: u32) -> vec4<f32> { return vec4<f32>(unpack2x16float(a), unpack2x16float(b)); }`;

/** The light text with its two field probes replaced: creases from the bake, and light through thin flesh as a flat
 *  slab would give it (its depth 6 cm toward the light). */
export function fieldFreeLight(): string {
  const from = MARCH_BODY_LIGHT.indexOf('  for (var k = 0; k < 2; k = k + 1) {\n    if (select(lodCfg.x');
  const end = MARCH_BODY_LIGHT.indexOf('\n  }\n', from);
  if (from < 0 || end < 0) throw new Error('corpse mesh: the light block no longer holds the probe loop');
  return `${MARCH_BODY_LIGHT.slice(0, from)}  ao = bake0.w;
  scatter = deepColor * clamp(-0.48 * dot(n, L), 0.0, 1.0) * surfCfg.w * (1.0 - cm) * (1.0 - cloth);${MARCH_BODY_LIGHT.slice(end + 4).replace(HOOD_FROM, `  fleshLit = fleshLit * bake5.w;\n${HOOD_FROM}`)}`;
}

// What the light text reads of the surface. Open head splits are refused at conversion, so their values are constants.
// hitBest -1 skips the hood shade, which the bake took.
const FLESH = !LIVE_FLESH ? /* wgsl */ `
  // A flesh shader fixed by the page address is refused (corpse-mesh.ts): its blocks are dead here.
  let nfGate = 0.0; let netGate = 0.0; let fshCoat = 0.0; let fshOcc = 1.0; let fshBld = 0.0; let fshSkin = 0.0;
  let netBase = n; let fshNormal = n; let nfPaint = vec3<f32>(1.0);
  var nfX: array<f32, ${FLESH_NET_INPUTS.length}>;` : /* wgsl */ `
  let net = fleshMode > 2.5;
  let nfGate = 0.0;
  let netGate = bake6.w;
  let fshNormal = normalize(bake6.xyz);
  let netBase = select(n, normalize(bake7.xyz), net);
  let fshCoat = select(bake7.x, 0.0, net);
  let fshOcc = select(bake7.y, 1.0, net);
  let fshBld = select(bake7.z, 0.0, net);
  let fshSkin = select(bake7.w, 0.0, net);
  let nfPaint = bake10.xyz;
  var nfX: array<f32, ${FLESH_NET_INPUTS.length}>;
  nfX[0] = bake7.w; nfX[1] = wmRim; nfX[2] = bake8.x; nfX[3] = cm; nfX[4] = bake8.y; nfX[5] = bake8.z; nfX[6] = bake8.w;
  nfX[7] = bake9.x; nfX[8] = bake9.y; nfX[9] = bake9.z; nfX[10] = bake9.w;`;

const SURFACE = /* wgsl */ `
  gPinSlot = -1;
  loadInstance(inst, i32(instCfg.z));
  gPinSlot = i32(instCfg.z);
  let rd = normalize(worldPos - camPos);
  // The mesh lies CORPSE_OUTSET outside the body. Report the body's own depth, or the mesh swallows the thin parts of a
  // character's kit (belts, straps), which are drawn as geometry of their own a few mm off the skin.
  // A torn flap is lit from both sides, and flatter than its rounded mesh: its edge is a hairline, not a glowing band.
  var n = normalize(bake1.xyz);
  if (bake2.x < 0.0) { n = normalize(n * select(1.0, -1.0, dot(n, rd) > 0.0) - 0.2 * rd); }
  let t = length(worldPos - camPos) + ${KIT_CLEARANCE} / clamp(-dot(n, rd), 0.3, 1.0);
  let p = camPos + rd * t;
  let pS = p;
  let anchor = p;
  let noiseCfg = vec4<f32>(0.0);
  let hitBest = -1;
  let hitNearWound = false;
  let albedo = bake0.xyz;
  let primAlbedo = albedo;
  let nSmooth = n;
  let wet = bake1.w;
  let crwHit = bake2.x < 0.0;
  let crwAtC = vec3<f32>(abs(bake2.x), 0.0, bake2.y);
  let cm = bake2.z;
  let wmRim = bake2.w;
  let glow = bake3.xyz;
  let gloss = bake3.w;
  let faceGlow = bake4.x;
  let metal = bake4.y;
  let cloth = bake4.z;
  let clothInside = bake4.w;
  let faceFlat = bake5.x;
  let woundGlint = bake5.y;
  let soldierWound = 1.0;
  let meltRed = bake5.z;
  let specPow = mix(mix(128.0, 4.0, surfCfg.y), 220.0, gloss);
  let wm = 0.0; let primGlow = 0.0; let cutKeep = 0.0;
  let isBone = false; let faceSheetCover = 0.0;
  let tornWound = 0.0; let skinNoiseOn = 0.0; let debugSteps = 0.0; let debugPrims = 0.0;
  let fshOn = false; let nfNb = n; let nfNc = n; let nfThick = 0.0;${FLESH}
  let splitIn = false; let splitTheta = 0.0; let splitQ = vec4<f32>(0.0, 0.0, 0.0, 1.0);
`;

export function corpseDrawText(): string {
  const layers = Array.from({ length: BAKE_LAYERS }, (_, i) => `bake${i}: vec4<f32>, `).join('');
  const text = `fn corpseDraw(${layers}${MARCH_BODY_PARAMS.slice(1)}${MARCH_IN_PACK}${SURFACE}${fieldFreeLight()}${MARCH_IN_STRUCT}`;
  if (/^[^/\n]*\bdiscard;/m.test(text)) throw new Error('corpse mesh: the light text can discard, which loses early depth');
  return text;
}
