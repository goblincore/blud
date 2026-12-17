// src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.ts
//
// Development-only wound counters and two independent walk experiments. See scripts/native-spike/wound-work.mjs.
import { GAME_GRAPHICS } from '../game-graphics';
import { REC_COUNTS2, REC_MELT, REC_VOL_POSE0, REC_WOUND_BOUND } from '../crowd-records';
import { LEAN_WALK, LEAN_WALK_PROBE } from './lean-walk-flag';
import { WOUND_VOL } from './wound-volume-flag';
import { CROWN_MODE } from './crown-flag';
import { WG_ROW0 } from '../../wound-grid';
import { WOUND_FOLD } from './wound-fold-flag';
import { SPLIT_ABLATE } from '../split-ablate';
import { WOUND_GRID } from './wound-grid-flag';
import { TILE_REF } from './tile-ref-flag';
import { LIMB_ACCUMULATORS } from './limbs-flag';

const params = new URLSearchParams(globalThis.location?.search);
export const WOUND_WORK = import.meta.env?.DEV && WOUND_GRID && TILE_REF && !LIMB_ACCUMULATORS &&
  params.get('samplingprobe') === '1' && params.get('woundwork') === '1';

const gridWalk = WOUND_GRID && TILE_REF && !LIMB_ACCUMULATORS && !WOUND_VOL && !params.has('samplingprobe');
const experiment = import.meta.env?.DEV && gridWalk;
export const WOUND_LEAN = experiment && LEAN_WALK && !LEAN_WALK_PROBE && params.get('woundlean') === '1';
export const WOUND_IDLE = experiment && CROWN_MODE !== 'all' && params.get('woundidle') === '1';

// Unlike woundlean (skip the entire grid if the ray misses), this path evaluates
// the original wound rows. Restrict it to the stock tile/grid walk. Its mode 23 output uses a third path ID,
// so keep the older sampling probe (which expects a binary path ID) unchanged.
const supported = gridWalk && LEAN_WALK &&
  !LEAN_WALK_PROBE && !WOUND_FOLD && !SPLIT_ABLATE && !WOUND_LEAN && !WOUND_IDLE;
// Only the forward game switches paths live. Fixed lab and replay builds
// retain the development-only compile-time comparison.
export const LIVE_WOUNDED_LEAN = supported && GAME_GRAPHICS && params.get('renderer') !== 'deferred';
export const WOUNDED_LEAN = LIVE_WOUNDED_LEAN || (import.meta.env?.DEV && supported && params.get('woundedlean') === '1');
export const WOUNDED_LEAN_PARAM = LIVE_WOUNDED_LEAN ? '\n  woundedLeanMode: f32,' : '';

// Bit 3 torn, 5 cut, 6 crown. A round cap can only lower w.w-r. Beyond 4k the quadratic
// smax is exactly d, and above the smoothstep the rim is zero for any offset or width.
// Keep the owner bit (already set), amplitude and proximity. Don't touch the shared reach.
const idle = (distance: string) => `wMeta.x == 0.0 && (i32(wFlags.x) & 104) == 0 && idleAmp > 0.0 &&
          ${distance} - (w.w - r) > 4.0 * max(0.0, woundCfg.y) + 1e-5 && dIn > idleAmp * 0.7 + 1e-5`;
export const idleExit = /* wgsl */ `
    let idleAmp = w.w * woundCfg.z * wMeta.z;
    if (gWalkStep > 0.5 && wgS.x > 0 && !gInstSplitOpen && gInstMelt.x <= 0.0 && ${idle('d')}) {
      if (r < w.w * 2.0) { near = 1.0; }
      if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] += idleAmp; }
      continue;
    }`;

// Consecutive visits to the same nonempty grid run for the same body imply the same ordered
// sequence of candidate indices. The reach test is still repeated at the new sample position.
export const workCell = /* wgsl */ `
    if (gWalkStep > 0.5 && gWoundCluster == 0.0 && wgS.x > 0 && wgS.z > 0 && !gInstSplitOpen) {
      let prevWork = gWorkLast[gSlot];
      if (prevWork.x + 1 == i32(gDebugSteps) && prevWork.y == wgS.y && prevWork.z == wgS.z) {
        gWork[5].y += f32(wgS.z);
      }
      gWorkLast[gSlot] = vec3<i32>(i32(gDebugSteps), wgS.yz);
    }`;

// Count all evaluated normal rows (including burn and ragged). Early exits for cuts and stumps
// stay in a separate bucket. Read side effects before setting the owner bit.
export const workBefore = /* wgsl */ `
    let beforeOwners = gWoundOwners;
    let beforeThreat = gWoundThreat;
    let beforeRaised = gWoundRaisers;
    let beforeAmp = gWoundAmp[u32(owner)];
    let beforeNear = near;`;
export const workAfter = /* wgsl */ `
    if (gWalkStep > 0.5) {
      let ownerChange = beforeOwners != gWoundOwners;
      let ampChange = beforeAmp != gWoundAmp[u32(owner)];
      let raised = beforeRaised != gWoundRaisers || beforeThreat != gWoundThreat;
      let same = d == dBefore && near == beforeNear;
      gWork[1].y += 1.0;
      if (afterCarve != dBefore) { gWork[2].x += 1.0; }
      if (afterRim != afterCarve) { gWork[2].y += 1.0; }
      if (near != beforeNear) { gWork[2].z += 1.0; }
      if (ownerChange) { gWork[3].x += 1.0; }
      if (ampChange) { gWork[3].y += 1.0; }
      if (raised) { gWork[3].z += 1.0; }
      if (d != afterRim) { gWork[4].x += 1.0; }
      if (same) {
        if (ownerChange || ampChange || raised) { gWork[4].y += 1.0; }
        else { gWork[4].z += 1.0; }
      }
      // Shadow the ordinary round-row shortcut, including the stepping flag and owner amplitude.
      let idleAmp = w.w * woundCfg.z * wMeta.z;
      if (wgS.x > 0 && !gInstSplitOpen && gInstMelt.x <= 0.0 && ${idle('dBefore')}) {
        gWork[7].y += 1.0;
        let expectAmp = beforeAmp + select(0.0, idleAmp, gWoundCluster == 0.0);
        let expectNear = select(beforeNear, 1.0, r < w.w * 2.0);
        if (d != dBefore || raised || near != expectNear || gWoundAmp[u32(owner)] != expectAmp) {
          gWork[7].z += 1.0;
        }
      }
      if (ragged > 0.0) { gWork[5].z += 1.0; }
    }`;

export const workRead = /* wgsl */ `
  // Subtract inside the same dispatch. Separate debug modes can yield different temporal starts.
  if (debugCfg.x == 69.0) { gWork[0].x = gDebugWoundRows; }
  if (debugCfg.x >= 61.0 && debugCfg.x <= 68.0) {
    return vec4<f32>(gWork[i32(debugCfg.x) - 61], t);
  }`;

// The header is the same one wgBegin uses. No second pose cache. An absent or invalid
// grid must take the general path. Dropping nearly parallel axes enlarges the interval.
// The infinite line includes temporal starts, overshoots and retractions in either direction.
export const gridMiss = (fallback: string) => /* wgsl */ `        let h0P = textureLoad(data, vec2<i32>(0, bandP + ${WG_ROW0}), 0);
        let h1P = textureLoad(data, vec2<i32>(1, bandP + ${WG_ROW0}), 0);
        let dimsP = i32(h0P.w + 0.5);
        let spanP = vec3<f32>(f32(dimsP & 15), f32((dimsP >> 4) & 15), f32((dimsP >> 8) & 15)) / max(h1P.xyz, vec3<f32>(1e-6));
        let parallelP = abs(rd) < vec3<f32>(1e-6);
        let safeP = select(rd, vec3<f32>(1.0), parallelP);
        let loP = (h0P.xyz - camPos - vec3<f32>(0.001)) / safeP;
        let hiP = (h0P.xyz - camPos + spanP + vec3<f32>(0.001)) / safeP;
        let nP = select(min(loP, hiP), vec3<f32>(-1e20), parallelP);
        let fP = select(max(loP, hiP), vec3<f32>(1e20), parallelP);
        let clearP = h1P.w >= 0.5 && all(h1P.xyz > vec3<f32>(0.0)) && all(spanP > vec3<f32>(0.0)) &&
          max(max(nP.x,nP.y),nP.z) > min(min(fP.x,fP.y),fP.z);
        if (!clearP) { ${fallback} }`;

// Shadow tests only. Use the infinite line including any overstep or retraction. Ignoring a nearly
// parallel axis can only enlarge the intersection. Both tests include 1 mm of extra clearance.
export const workBounds = /* wgsl */ `
      let countsP = (*inst)[recP + ${REC_COUNTS2}];
      if (dot(splitP, splitP) > 0.5 || (*inst)[recP + ${REC_MELT}].x > 0.0 ||
          (*inst)[recP + ${REC_VOL_POSE0}].w > 0.5 || (countsP.y > 0.5 && countsP.x > 0.0)) {
        gWork[6].x = 0.0;
        gWork[6].y = 0.0;
      }
      if (hP.w > 0.5) {
        let boundP = (*inst)[recP + ${REC_WOUND_BOUND}];
        let axisP = boundP.xyz - camPos;
        if (length(axisP - rd * dot(axisP, rd)) <= boundP.w + 0.001) { gWork[6].x = 0.0; }
${gridMiss('gWork[6].y = 0.0;')}
      }`;
