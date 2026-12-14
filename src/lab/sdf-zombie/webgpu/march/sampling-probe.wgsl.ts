// src/lab/sdf-zombie/webgpu/march/sampling-probe.wgsl.ts
//
// Diagnostic for sparse sampling. Records pre-walk evidence alongside the ordinary compute march.
// The proxy is deliberately approximate. Never use it to cull a real ray.
import { REC_ANCHOR_BAND, REC_COUNTS, REC_HEAD_WCOUNT, REC_MELT, REC_SPLIT_N, REC_VEC4S, REC_WIND_ALIVE } from '../crowd-records';
import { TILE_MAX_ENTRIES } from '../tile-cull';
import { crownReachWgsl, woundReachFactorWgsl } from './crown-flag';
import { RAY_CULL_SLACK, ROW_PRIM_A, ROW_PRIM_B, ROW_PRIM_SCALE, ROW_WOUND, ROW_WOUND_FLAGS, ROW_WOUND_META } from './layout';
import { WOUND_WORK, workBounds } from './wound-work.wgsl';
import { TILE_REF } from './tile-ref-flag';

export const SAMPLING_PROBE = import.meta.env?.DEV && TILE_REF &&
  new URLSearchParams(globalThis.location?.search).get('samplingprobe') === '1';

// Only the default tile-reference crowd kernel. No mutation of march state. Flags 1/2 = wide/tight
// wound, 4 = head or deformation, 8 = thin/grazing/no proxy, 16 = competing bodies,
// 32 = wound at predicted front. Upper bits
// identify the estimated front primitive. The sign of z is reserved for a POST-walk check only.
const probe = /* wgsl */ `
  var flagsProbe = 0;${WOUND_WORK ? '\n  if (gWoundListOn < 0.5 || gWoundN == 0) { gWork[6].x = 1.0; gWork[6].y = 1.0; }' : ''}
  var frontProbe = 1e9;
  var runnerProbe = 1e9;
  var keyProbe = -1;
  var thinProbe = true;
  var priorProbe = -1;
  for (var eProbe = 0; eProbe < ${TILE_MAX_ENTRIES}; eProbe++) {
    if (f32(eProbe) >= gTileN) { break; }
    let slotP = i32(instCfg.z) + i32(gTileRef[eProbe] >> 8u);
    let recP = slotP * ${REC_VEC4S};
    if ((*inst)[recP + ${REC_WIND_ALIVE}].w < 0.5) { continue; }
    let bandP = i32((*inst)[recP + ${REC_ANCHOR_BAND}].w);
    if (slotP != priorProbe) {
      priorProbe = slotP;
      let hP = (*inst)[recP + ${REC_HEAD_WCOUNT}];
      let dirP = hP.xyz - camPos;
      let splitP = (*inst)[recP + ${REC_SPLIT_N}].xyz;${WOUND_WORK ? workBounds : ''}
      if (length(dirP - max(dot(dirP, rd), 0.0) * rd) < 0.18 ||
          dot(splitP, splitP) > 0.5 || (*inst)[recP + ${REC_MELT}].x > 0.0) { flagsProbe |= 4; }
      // Diagnostic cost only. Intersect posed spheres directly, once per candidate slot.
      for (var jP = 0; jP < i32(hP.w); jP++) {
        let wP = textureLoad(data, vec2<i32>(jP, bandP + ${ROW_WOUND}), 0);
        let offP = wP.xyz - camPos;
        let distP = length(offP - max(dot(offP, rd), 0.0) * rd);
        let wideP = wP.w * ${woundReachFactorWgsl()} + 4.0 * woundCfg.y + 0.25 + ${RAY_CULL_SLACK};
        if (distP <= wideP) { flagsProbe |= 1; }
        // Surface-oriented sensitivity test. Use the default splash flag to identify crowns.
        let scaleP = textureLoad(data, vec2<i32>(jP, bandP + ${ROW_WOUND_META}), 0).w;
        let rimP = woundCfg.w * max(1.0, scaleP) + 2.0 * woundCfg2.x;
        let wfP = i32(textureLoad(data, vec2<i32>(jP, bandP + ${ROW_WOUND_FLAGS}), 0).x);
        let floorP = select(2.0, ${crownReachWgsl()}, (wfP & 64) != 0);
        let tightP = max(wP.w * max(floorP, rimP), wP.w + 4.0 * woundCfg.y) + 0.03;
        if (distP <= tightP) { flagsProbe |= 2; }
        if ((wfP & 32) != 0) { flagsProbe |= 4; }
      }
    }
    let grpP = tileRange(data, eProbe, bandP);
    let endP = min(i32(grpP.x + grpP.y), i32((*inst)[recP + ${REC_COUNTS}].x));
    for (var pP = i32(grpP.x); pP < endP; pP++) {
      let sP = textureLoad(data, vec2<i32>(pP, bandP + ${ROW_PRIM_SCALE}), 0);
      if (sP.w > 0.5) { continue; }
      let aP = textureLoad(data, vec2<i32>(pP, bandP + ${ROW_PRIM_A}), 0);
      let bP = textureLoad(data, vec2<i32>(pP, bandP + ${ROW_PRIM_B}), 0);
      // Closest point on the projected segment, then a sphere there. Ignores bend, taper and blend.
      let vP = bP.xyz - aP.xyz;
      let perpP = vP - dot(rd, vP) * rd;
      let uP = clamp(dot(camPos - aP.xyz, perpP) / max(dot(perpP, perpP), 1e-9), 0.0, 1.0);
      let qP = aP.xyz + vP * uP - camPos;
      let rP = aP.w * max(sP.x, max(sP.y, sP.z));
      let tP = dot(rd, qP);
      let diffP = qP - rd * tP;
      let spanP = rP * rP - dot(diffP, diffP);
      if (spanP <= 0.0 || tP <= 0.0) { continue; }
      let zP = tP - sqrt(spanP);
      if (zP < frontProbe) {
        if (keyProbe < 0 || keyProbe / 256 != slotP) { runnerProbe = frontProbe; }
        frontProbe = zP;
        keyProbe = slotP * 256 + pP;
        thinProbe = aP.w * min(sP.x, min(sP.y, sP.z)) < 0.04 || spanP < 0.12 * rP * rP;
      } else if (slotP != keyProbe / 256) { runnerProbe = min(runnerProbe, zP); }
    }
  }
  if (thinProbe || frontProbe <= 0.0) { flagsProbe |= 8; }
  if (runnerProbe < frontProbe + 0.06) { flagsProbe |= 16; }
  // Deliberately aggressive comparator. Test only the estimated front actor, close to its proxy.
  if (keyProbe >= 0 && (flagsProbe & 2) != 0) {
    let ownerP = (keyProbe / 256) * ${REC_VEC4S};
    let rowP = i32((*inst)[ownerP + ${REC_ANCHOR_BAND}].w);
    for (var jP = 0; jP < i32((*inst)[ownerP + ${REC_HEAD_WCOUNT}].w); jP++) {
      let wP = textureLoad(data, vec2<i32>(jP, rowP + ${ROW_WOUND}), 0);
      let deltaP = wP.xyz - camPos;
      let zP = clamp(dot(deltaP, rd), frontProbe - 0.05, frontProbe + 0.05);
      if (length(deltaP - rd * zP) <= max(wP.w * 2.0, wP.w + 4.0 * woundCfg.y) + 0.03) { flagsProbe |= 32; }
    }
  }
  gSamplingProbe = vec4<f32>(shellIn, shellOut, abs(frontProbe), f32((keyProbe + 1) * 64 + flagsProbe));
`;

export function instrumentSampling(entry: string): string {
  const before = '  var missNear = 1e9;';
  const after = '    hitNearWound = nearWound;';
  if (!entry.includes(before) || !entry.includes(after)) throw new Error('sampling probe lost its walk markers');
  return entry.replace(before, probe + before)
    .replace(after, after + '\n    gSamplingProbe.z = select(abs(gSamplingProbe.z), -abs(gSamplingProbe.z), nearWound);')
    + '\nvar<private> gSamplingProbe: vec4<f32> = vec4<f32>(0.0);\n';
}
