// src/lab/sdf-zombie/webgpu/goo/upload.ts
//
// Pose the selected droplets, splats and extra blobs in reusable instance buffers.

import * as THREE from 'three/webgpu';
import type { BloodSim, Droplet } from '../../blood-sim';
import type { GooDensityBlob, GooSelection } from './contract';
import type { DensityMesh } from './density';
import {
  GOO_STREAM_SHARED_CHANNEL, orderIndicesByAreaDesc, projectedTexelRadius,
  splatDensityWeight, streamChannelFor, streamFusionRamp,
} from './selection';
import { GOO_TUNING } from './tuning';

export function createGooUpload(density: DensityMesh) {
  const { quads, gutArr, fallArr, streamArr } = density;
  const options = {
    sizeScale: Number(GOO_TUNING.sizeScale),
    stretchMax: Number(GOO_TUNING.stretchMax),
    particleCap: Number(GOO_TUNING.maxParticles),
    minTexelRadius: 0,
    areaPriority: false,
    splatFadeTail: 0,
    streamRampSec: 0,
    selection: null as GooSelection | null,
    uploadOptimization: true,
  };
  // Reused across syncs — cleared per sync, never reallocated per frame.
  const streamChannelMap = new Map<number, number>();
  // Area-priority scratch: candidate world positions/extents, collected once
  // per sync, reused across frames (never reallocated in steady state).
  const candCap = GOO_TUNING.maxParticles + 1024;
  const candX = new Float32Array(candCap);
  const candY = new Float32Array(candCap);
  const candZ = new Float32Array(candCap);
  const candHalfW = new Float32Array(candCap);
  const candHalfH = new Float32Array(candCap);
  const candRoll = new Float32Array(candCap);
  const candGut = new Float32Array(candCap);
  const candArea = new Float32Array(candCap);
  // Per-stream channel + fuse-ramp weight, carried through area-priority
  // ordering exactly like candGut. Only read while perStreamOn.
  const candStream = new Int32Array(candCap);
  const candStreamW = new Float32Array(candCap);
  const candOrder: number[] = [];

  // CONNECTION BLOBS (candidate). Stored in flat scratch arrays copied on
  // setExtraBlobs, so sync() never allocates. The capacity is small on
  // purpose: connections are meant to be sparse additions derived from the
  // existing stream, not a second particle population. They share the
  // particle cap with droplets/splats (never exceed it) and are dropped past
  // it, which the caller's own budget makes rare.
  const EXTRA_BLOB_CAP = 512;
  const extraX = new Float32Array(EXTRA_BLOB_CAP);
  const extraY = new Float32Array(EXTRA_BLOB_CAP);
  const extraZ = new Float32Array(EXTRA_BLOB_CAP);
  const extraHalfW = new Float32Array(EXTRA_BLOB_CAP);
  const extraHalfH = new Float32Array(EXTRA_BLOB_CAP);
  const extraRoll = new Float32Array(EXTRA_BLOB_CAP);
  const extraWeight = new Float32Array(EXTRA_BLOB_CAP);
  const extraGut = new Float32Array(EXTRA_BLOB_CAP);
  let extraCount = 0;

  // DIAGNOSTIC counters — see the note where they are assigned in sync().
  let syncCalls = 0;
  let liveCount = 0;

  // Scratch for sync — the same matrix compose blood-view-gpu uses,
  // including the velocity stretch: stretched blobs overlap along their
  // motion, which is what fuses a trail into a strand.
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const roll = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const camInv = new THREE.Quaternion();
  const vCam = new THREE.Vector3();

  function setExtraBlobs(blobs: readonly GooDensityBlob[]) {
    const count = Math.min(blobs.length, EXTRA_BLOB_CAP);
    for (let i = 0; i < count; i++) {
      const b = blobs[i]!;
      extraX[i] = b.x; extraY[i] = b.y; extraZ[i] = b.z;
      extraHalfW[i] = b.halfW; extraHalfH[i] = b.halfH; extraRoll[i] = b.roll;
      extraWeight[i] = b.weight ?? 1;
      extraGut[i] = b.gut ?? 0;
    }
    extraCount = count;
  }

  function sync(sim: BloodSim, camera: THREE.Camera, densityH: number, perStreamOn: boolean) {
    const { sizeScale, stretchMax, particleCap, minTexelRadius, areaPriority, splatFadeTail,
      streamRampSec, selection, uploadOptimization } = options;
    camInv.copy(camera.quaternion).invert();
    const perspCam = camera as THREE.PerspectiveCamera;
    // ITEM 2a inputs: lens + density texel height turn a world half-extent
    // and a view distance into a projected texel radius (projectedTexelRadius).
    // sync() runs after the camera's updateMatrixWorld (game-main's comment
    // on the call site), so camera.position is world-current.
    const tanHalfFovY = Math.tan((perspCam.fov * Math.PI) / 360);
    const camPos = camera.position;
    // The sub-texel skip: a quad whose projected blob radius cannot reach
    // one density texel can never fuse into the surface — under additive
    // blending every fragment it would shade is pure overdraw. Seam-off
    // (minTexelRadius 0) never skips.
    const tooSmall = (worldHalfH: number, x: number, y: number, z: number): boolean => {
      if (minTexelRadius <= 0) return false;
      const dist = Math.hypot(x - camPos.x, y - camPos.y, z - camPos.z);
      return projectedTexelRadius(worldHalfH, dist, tanHalfFovY, densityH) < minTexelRadius;
    };
    // PER-STREAM channel assignment (blood-per-stream spike). Rebuilt every
    // sync: channels are per-frame scratch, so a stream shifting between
    // frames is invisible (the whole field is recomputed). Off => all zeros,
    // never written/uploaded.
    streamChannelMap.clear();
    const streamChannelOf = (d: Droplet): number =>
      perStreamOn ? streamChannelFor(d.stream, streamChannelMap) : GOO_STREAM_SHARED_CHANNEL;
    const streamWeightOf = (d: Droplet): number =>
      perStreamOn && streamRampSec > 0 ? streamFusionRamp(d.age, streamRampSec) : 1;
    const writeStreamMask = (i: number, ch: number, weight: number): void => {
      const b = i * 4;
      streamArr[b] = ch === 0 ? weight : 0;
      streamArr[b + 1] = ch === 1 ? weight : 0;
      streamArr[b + 2] = ch === 2 ? weight : 0;
      streamArr[b + 3] = 0;
    };
    let n = 0;
    if (areaPriority) {
      // ITEM 2b path: collect every qualifying candidate with its projected
      // area, order by area (largest first), fill the cap. Splats compete
      // in the SAME pool — at the cap they were previously filled AFTER
      // droplets and could be erased entirely by a full droplet roster.
      let count = 0;
      for (let i = 0; i < sim.droplets.length; i++) {
        const d = sim.droplets[i]!;
        if (d.kind === 'mist') continue;
        if (d.kind !== 'scrap' && d.size < GOO_TUNING.mistMaxSize) continue;
        // SELECTION SEAM: partition the density input across two syncs.
        if (selection && !selection.droplet(d)) continue;
        if (count >= candCap) break;
        const gs = d.size * sizeScale;
        const halfH = (gs * GOO_TUNING.quadScale) / 2;
        const x = d.pos[0], y = d.pos[1], z = d.pos[2];
        if (tooSmall(halfH, x, y, z)) continue;
        vCam.set(d.vel[0], d.vel[1], d.vel[2]).applyQuaternion(camInv);
        const speed = Math.hypot(d.vel[0], d.vel[1], d.vel[2]);
        const stretch = 1 + Math.min(speed * 0.18, stretchMax);
        candX[count] = x; candY[count] = y; candZ[count] = z;
        const halfW = (gs * stretch * GOO_TUNING.quadScale) / 2;
        candHalfW[count] = halfW;
        candHalfH[count] = halfH;
        candRoll[count] = Math.atan2(vCam.y, vCam.x);
        candGut[count] = d.kind === 'gut' ? 1 : 0;
        if (perStreamOn) {
          candStream[count] = streamChannelOf(d);
          candStreamW[count] = streamWeightOf(d);
        }
        const dist = Math.hypot(x - camPos.x, y - camPos.y, z - camPos.z);
        const ax = projectedTexelRadius(halfW, dist, tanHalfFovY, densityH);
        const ay = projectedTexelRadius(halfH, dist, tanHalfFovY, densityH);
        candArea[count] = 4 * ax * ay;
        count++;
      }
      const dropletCount = count;
      const splatCount = selection === null || selection.splats ? sim.splats.length : 0;
      for (let i = 0; i < splatCount; i++) {
        const sp = sim.splats[i]!;
        if (count >= candCap) break;
        const gr = sp.size * GOO_TUNING.splatGooScale * 2; // quad edge = 2x radius
        const halfH = gr / 2;
        const x = sp.pos[0], y = sp.pos[1] + 0.02, z = sp.pos[2];
        if (tooSmall(halfH, x, y, z)) continue;
        const h = Math.sin(sp.yaw * 78.233) * 43758.5453;
        const ecc = 1.4 + (h - Math.floor(h)) * 1.2;
        candX[count] = x; candY[count] = y; candZ[count] = z;
        const halfW = (gr * ecc) / 2;
        candHalfW[count] = halfW;
        candHalfH[count] = halfH;
        candRoll[count] = sp.yaw;
        candGut[count] = 0; // floor pools are blood, never gut
        if (perStreamOn) { candStream[count] = GOO_STREAM_SHARED_CHANNEL; candStreamW[count] = 1; }
        const dist = Math.hypot(x - camPos.x, y - camPos.y, z - camPos.z);
        const ax = projectedTexelRadius(halfW, dist, tanHalfFovY, densityH);
        const ay = projectedTexelRadius(halfH, dist, tanHalfFovY, densityH);
        candArea[count] = 4 * ax * ay;
        count++;
      }
      orderIndicesByAreaDesc(candArea, count, candOrder);
      const fill = Math.min(count, particleCap);
      for (let k = 0; k < fill; k++) {
        const c = candOrder[k]!;
        p.set(candX[c]!, candY[c]!, candZ[c]!);
        roll.setFromAxisAngle(zAxis, candRoll[c]!);
        q.copy(perspCam.quaternion).multiply(roll);
        s.set(candHalfW[c]! * 2, candHalfH[c]! * 2, 1);
        m.compose(p, q, s);
        gutArr[n] = candGut[c]!;
        fallArr[n] = c >= dropletCount
          ? splatDensityWeight(sim.splats.length - 1 - (c - dropletCount), sim.splats.length, splatFadeTail)
          : 1;
        if (perStreamOn) writeStreamMask(n, candStream[c]!, candStreamW[c]!);
        quads.setMatrixAt(n++, m);
      }
    } else {
      for (let i = 0; i < sim.droplets.length && n < particleCap; i++) {
        const d = sim.droplets[i]!;
        // Mist cutoff: the fine beads stay in the billboard view; everything
        // else feeds the density field. Scraps always go.
        //
        // The explicit 'mist' kind (bleeding-wounds, 2026-08-31) is haze by
        // construction and NEVER feeds density, whatever its size — some
        // stump mist rolls above mistMaxSize, and letting it in fogs the
        // field instead of thickening the stream. No-op for the lab, which
        // has no mist particles.
        if (d.kind === 'mist') continue;
        if (d.kind !== 'scrap' && d.size < GOO_TUNING.mistMaxSize) continue;
        // SELECTION SEAM: see the area-priority branch above.
        if (selection && !selection.droplet(d)) continue;
        // ITEM 2a: skip what distance has made sub-texel (see tooSmall).
        const gs = d.size * sizeScale;
        if (tooSmall((gs * GOO_TUNING.quadScale) / 2, d.pos[0], d.pos[1], d.pos[2])) continue;
        p.set(d.pos[0], d.pos[1], d.pos[2]);
        // Billboard, then roll in screen space so the stretch follows velocity.
        vCam.set(d.vel[0], d.vel[1], d.vel[2]).applyQuaternion(camInv);
        const speed = Math.hypot(d.vel[0], d.vel[1], d.vel[2]);
        const stretch = 1 + Math.min(speed * 0.18, stretchMax);
        roll.setFromAxisAngle(zAxis, Math.atan2(vCam.y, vCam.x));
        q.copy(camera.quaternion).multiply(roll);
        s.set(gs * stretch * GOO_TUNING.quadScale, gs * GOO_TUNING.quadScale, 1);
        m.compose(p, q, s);
        gutArr[n] = d.kind === 'gut' ? 1 : 0;
        fallArr[n] = 1;
        if (perStreamOn) writeStreamMask(n, streamChannelOf(d), streamWeightOf(d));
        quads.setMatrixAt(n++, m);
      }
      // Floor pools: every splat becomes an elongated density blob at its
      // floor point (see the splatGooScale note). BILLBOARDED, not laid
      // flat: a flat quad viewed near edge-on covers only a few rows of the
      // low-res density buffer and stripes. The blob is rolled in screen
      // space by the stamp yaw so pools still smear directionally. Droplets
      // take the budget first — they are the flying action — but the splat
      // ring is capped at 256 so both fit.
      const splatLimit = selection === null || selection.splats ? sim.splats.length : 0;
      for (let i = 0; i < splatLimit && n < particleCap; i++) {
        const sp = sim.splats[i]!;
        const gr = sp.size * GOO_TUNING.splatGooScale * 2; // quad edge = 2x radius
        if (tooSmall(gr / 2, sp.pos[0], sp.pos[1] + 0.02, sp.pos[2])) continue;
        p.set(sp.pos[0], sp.pos[1] + 0.02, sp.pos[2]);
        roll.setFromAxisAngle(zAxis, sp.yaw);
        q.copy(perspCam.quaternion).multiply(roll);
        // Deterministic per-splat eccentricity hashed from the stamp yaw.
        const h = Math.sin(sp.yaw * 78.233) * 43758.5453;
        const ecc = 1.4 + (h - Math.floor(h)) * 1.2;
        s.set(gr * ecc, gr, 1);
        m.compose(p, q, s);
        gutArr[n] = 0; // floor pools are blood, never gut
        // ITEM 3: the oldest ranks fade (ring position IS recency — Splat
        // carries no timestamp and blood-sim.ts is not ours to change).
        fallArr[n] = splatDensityWeight(
          sim.splats.length - 1 - i, sim.splats.length, splatFadeTail,
        );
        if (perStreamOn) writeStreamMask(n, GOO_STREAM_SHARED_CHANNEL, 1);
        quads.setMatrixAt(n++, m);
      }
    }
    // CONNECTIONS — extra density quads, posed AFTER the sim's own
    // droplets/splats and inside the same cap. They are added last on
    // purpose: the sim's particles are the primary read, and a busy frame
    // drops connections rather than droplets. Gut mask and density weight
    // ride the same per-instance attributes, so the same surface pass
    // shades them (there is no second, flat material for strands).
    const extraBudget = selection !== null && !selection.extras
      ? 0
      : Math.min(extraCount, Math.max(0, particleCap - n));
    for (let e = 0; e < extraBudget; e++) {
      p.set(extraX[e]!, extraY[e]!, extraZ[e]!);
      roll.setFromAxisAngle(zAxis, extraRoll[e]!);
      q.copy(perspCam.quaternion).multiply(roll);
      s.set(extraHalfW[e]! * 2, extraHalfH[e]! * 2, 1);
      m.compose(p, q, s);
      gutArr[n] = extraGut[e]!;
      fallArr[n] = extraWeight[e]!;
      if (perStreamOn) writeStreamMask(n, GOO_STREAM_SHARED_CHANNEL, 1);
      quads.setMatrixAt(n++, m);
    }
    density.commit(n, perStreamOn, uploadOptimization, m);
    // DIAGNOSTIC (blood-viscosity): the two numbers that tell you whether
    // this layer is being fed at all. syncCalls proves sync() is wired into
    // the host page's frame at all — it shipped MISSING on the game page,
    // which made the density field empty forever and every threshold sweep
    // unwinnable. liveCount is how many quads the last sync actually posed:
    // 0 with blood visible on screen means the cutoff rejected everything,
    // non-zero means the field has input and any remaining problem is
    // downstream in the density/surface passes.
    syncCalls++;
    liveCount = n;
  }

  return {
    options, sync, setExtraBlobs,
    get extraCount() { return extraCount; },
    get liveCount() { return liveCount; },
    get syncCalls() { return syncCalls; },
  };
}
