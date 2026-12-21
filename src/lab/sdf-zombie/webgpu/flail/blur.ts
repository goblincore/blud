// src/lab/sdf-zombie/webgpu/flail/blur.ts
//
// Track camera-relative chain motion and submit shutter subjects using unscaled frame time.

import * as THREE from 'three/webgpu';
import type { GameContext } from '../game-context';
import type { FlailSwing } from '../flail-swing';
import { FLAIL_CHAIN_SIM } from '../flail-chain';
import type { GibBlurSubject } from '../gib-shutter-layer';
import {
  FLAIL_BLUR, FLAIL_BLUR_IDS, ballMotionState, chainSegmentStates, flailBlurActive, makeMotionState,
} from '../flail-blur';
import type { FlailWeapon } from './contract';
import type { FlailModel } from './model';
import type { ChainPose } from './chain-pose';
import { createBlurWarmup } from './warmup';

export function createFlailBlur(ctx: GameContext, model: FlailModel, pose: ChainPose) {
  const { rig, ball, chain } = model;
  const { drawn } = pose;
  const warmup = createBlurWarmup(ctx, model);
  // ---- THE SWING BLUR (Task 28, spec §14.1 item 6): drawn chain → gib-shutter subjects ----------------
  // The ball and the chain ride the gib shutter layer (gib-shutter-layer.ts) exactly as the scrapped
  // censer's head and chain did: while a swing is live and the ball is fast, their meshes are lifted onto
  // GIB_BLUR_LAYER (off the clean base pass) and smeared along per-subject motion (flail-blur.ts). The
  // flail's own light list is a material lightsNode, so the layer draw (camera on GIB_BLUR_LAYER, no scene
  // lights) lights them exactly as the base pass does.
  //
  // PRIORS ARE CAMERA-RELATIVE: last frame's drawn nodes are kept in camera space and re-placed through
  // THIS frame's camera, so turning the view does not streak a weapon held in it; the rig kick and the
  // aim lean (rig → camera) are real on-screen motion and are carried. The GATE is the ball's RIG-LOCAL
  // speed (the chain sim's own motion) over the UNSCALED step: in the hit-stop freeze the sim barely
  // moves, so the gate closes and nothing smears; in the slow tail the motion is slowed as seen.
  let blurOn = true;
  let ballGain: number = FLAIL_BLUR.ballGain, chainGain: number = FLAIL_BLUR.chainGain, ballSpin: boolean = FLAIL_BLUR.ballSpin;
  let blurHavePrev = false;
  /** Seconds the blur has been continuously active: the subjects' ageSeconds, so the first blurred frame
   *  exposes one frame of motion, never a streak back into the pose before it. */
  let blurAge = 0;
  let lastOffered = 0, lastBallSpeed = 0;
  const NODES = FLAIL_CHAIN_SIM.nodes, SEGMENTS = NODES - 2;   // nodes 0 … n−2 are the chain; n−1 the ball
  type M3 = [number, number, number];
  const prevCam: M3[] = Array.from({ length: NODES }, (): M3 => [0, 0, 0]);
  const prevW: M3[] = Array.from({ length: NODES }, (): M3 => [0, 0, 0]);
  const curW: M3[] = Array.from({ length: NODES }, (): M3 => [0, 0, 0]);
  const prevBallRig: M3 = [0, 0, 0];
  const ballState = makeMotionState();
  const chainPool = Array.from({ length: SEGMENTS }, () => makeMotionState());
  const subjectPool: GibBlurSubject[] = [];
  const offered: GibBlurSubject[] = [];
  const ballMeshes: THREE.Mesh[] = [];
  const _camInv = new THREE.Matrix4(), _rigToCam = new THREE.Matrix4(), _v = new THREE.Vector3();
  const axPrev: M3 = [0, 0, 0], axCur: M3 = [0, 0, 0];
  function offer(id: number, state: GibBlurSubject['state'], mesh: THREE.Mesh, age: number): void {
    const i = offered.length;
    const rec = subjectPool[i] ?? (subjectPool[i] = { id, state, mesh, baseLayer: 0, ageSeconds: age });
    rec.id = id; rec.state = state; rec.mesh = mesh; rec.baseLayer = 0; rec.ageSeconds = age;
    offered.push(rec);
  }

  function blurSubjects(dt: number, phase: FlailSwing['phase']): GibBlurSubject[] {
    offered.length = 0;
    warmup.startWarm();
    if (!rig.visible || !pose.active) {
      blurHavePrev = false; blurAge = 0; lastOffered = 0; lastBallSpeed = 0;
      return offered;
    }
    const n = NODES, bi = n - 1, ring = n - 2;
    const b = drawn[bi]!;
    lastBallSpeed = blurHavePrev && dt > 0
      ? Math.hypot(b[0] - prevBallRig[0], b[1] - prevBallRig[1], b[2] - prevBallRig[2]) / dt : 0;
    const cam = ctx.boot.handle.camera;
    cam.updateMatrixWorld();
    rig.updateWorldMatrix(true, false);
    _camInv.copy(cam.matrixWorld).invert();
    _rigToCam.multiplyMatrices(_camInv, rig.matrixWorld);
    const active = blurOn && blurHavePrev && warmup.state === 'done'
      && ctx.boot.warmBackground.gibDraw() === 'draw'
      && flailBlurActive(phase, lastBallSpeed);
    if (active) {
      blurAge += dt;
      const age = blurAge;
      for (let k = 0; k < n; k++) {
        const p = drawn[k]!;
        _v.set(p[0], p[1], p[2]).applyMatrix4(rig.matrixWorld);
        const c = curW[k]!; c[0] = _v.x; c[1] = _v.y; c[2] = _v.z;
        const q = prevCam[k]!;
        _v.set(q[0], q[1], q[2]).applyMatrix4(cam.matrixWorld);
        const w = prevW[k]!; w[0] = _v.x; w[1] = _v.y; w[2] = _v.z;
      }
      // BALL: every visible mesh under the group shares ONE state, id and age.
      const bp = prevW[bi]!, bc = curW[bi]!, rp = prevW[ring]!, rc = curW[ring]!;
      axPrev[0] = rp[0] - bp[0]; axPrev[1] = rp[1] - bp[1]; axPrev[2] = rp[2] - bp[2];
      axCur[0] = rc[0] - bc[0]; axCur[1] = rc[1] - bc[1]; axCur[2] = rc[2] - bc[2];
      if (!ballSpin) { axPrev[0] = axCur[0]; axPrev[1] = axCur[1]; axPrev[2] = axCur[2]; }
      ballMotionState(ballState, bp, bc, axPrev, axCur, dt, model.ballRadius, ballGain);
      ballMeshes.length = 0;
      ball.traverseVisible((o) => { if ((o as THREE.Mesh).isMesh) ballMeshes.push(o as THREE.Mesh); });
      for (const mesh of ballMeshes) offer(FLAIL_BLUR_IDS.ball, ballState, mesh, age);
      // CHAIN: ONE InstancedMesh offered once per sim segment (nodes 0 … ring), each with its own motion.
      if (chain.count > 0) {
        const segs = chainSegmentStates(prevW, curW, SEGMENTS, dt, chainGain, chainPool);
        for (let i = 0; i < segs.length; i++) offer(FLAIL_BLUR_IDS.chain + i, segs[i]!, chain, age);
      }
    } else {
      blurAge = 0;
    }
    // Remember this frame: camera space for the stamps, rig-local for the gate.
    for (let k = 0; k < n; k++) {
      const p = drawn[k]!;
      _v.set(p[0], p[1], p[2]).applyMatrix4(_rigToCam);
      const q = prevCam[k]!; q[0] = _v.x; q[1] = _v.y; q[2] = _v.z;
    }
    prevBallRig[0] = b[0]; prevBallRig[1] = b[1]; prevBallRig[2] = b[2];
    blurHavePrev = true;
    lastOffered = offered.length;
    return offered;
  }

  const setBlur: FlailWeapon['setBlur'] = (on, look) => {
    blurOn = on;
    if (look?.ball !== undefined && Number.isFinite(look.ball)) ballGain = Math.max(0, look.ball);
    if (look?.chain !== undefined && Number.isFinite(look.chain)) chainGain = Math.max(0, look.chain);
    if (look?.spin !== undefined) ballSpin = look.spin;
  };
  return {
    blurSubjects, setBlur, refreshLights: warmup.refreshLights,
    debug: () => ({
      on: blurOn, ballGain, chainGain, ballSpin, warm: warmup.state,
      offered: lastOffered, ballSpeed: lastBallSpeed, radius: model.ballRadius,
    }),
  };
}
