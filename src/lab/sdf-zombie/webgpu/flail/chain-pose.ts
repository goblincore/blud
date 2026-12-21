// src/lab/sdf-zombie/webgpu/flail/chain-pose.ts
//
// Simulate the keyed ball, pin the contact frame and draw links along the chain spline.

import * as THREE from 'three/webgpu';
import type { Vec3 } from '../../types';
import { FLAIL_IMPACT, FLAIL_TIMING, flailBallVel, flailPose, type FlailSide, type FlailSwing } from '../flail-swing';
import {
  FLAIL_CHAIN_SIM, chainTeleported, drawChain, guideWeight, linkRest, makeChain, stepChainInPlace,
  type ChainState, type ChainStepOpts,
} from '../flail-chain';
import { chainRelax, type ImpactState } from '../flail-impact';
import type { FlailDebug } from './contract';
import { FLAIL_LOOK, MAX_LINKS } from './tuning';
import type { FlailModel } from './model';

export function createChainPose(model: FlailModel, impact: ImpactState) {
  const { rig, haft, ball, chain, anchorLocal, aimHand } = model;
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _roll = new THREE.Quaternion();
  const _p = new THREE.Vector3(), _tan = new THREE.Vector3(), _one = new THREE.Vector3(1, 1, 1);
  const _a = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);
  const _rigQ = new THREE.Quaternion(), _down = new THREE.Vector3();
  const ballBolt = { keyed: 0, drawn: 0 };
  let ballDrawn: Vec3 = [0, 0, 0];
  let ballKeyed: Vec3 = [0, 0, 0];
  let linkErr = 0;
  /** The simulated chain, RIG-LOCAL (the keys' space). Null while the rig is hidden,
   *  after a live swing is cancelled (a weapon switch snaps the bolt up to 0.87 m)
   *  and after a non-finite step: re-made from a straight line bolt → ball on the
   *  next drawn frame. Stepped in place (no per-frame allocation). */
  let sim: ChainState | null = null;
  /** The chain AS DRAWN this frame (flail-chain.ts drawChain): the sim
   *  extrapolated over its carried time, rooted on the true bolt. */
  const drawn: [number, number, number][] = Array.from({ length: FLAIL_CHAIN_SIM.nodes }, () => [0, 0, 0]);
  const bolt: [number, number, number] = [0, 0, 0];
  const target: [number, number, number] = [0, 0, 0];
  const down: [number, number, number] = [0, -1, 0];
  const stepOpts: ChainStepOpts & { targetVel: [number, number, number] } = { pin: false, targetVel: [0, 0, 0] };
  /** Arc length along the drawn polyline (nodes 0 … n−2), per node. */
  const arc: number[] = [];

  /** Catmull-Rom through the ring-side polyline (nodes 0 … last), segment k at u
   *  (end points doubled): position into `out`, derivative into `d`. */
  function spline(pts: Vec3[], last: number, k: number, u: number, out: THREE.Vector3, d: THREE.Vector3): void {
    const P0 = pts[Math.max(0, k - 1)]!, P1 = pts[k]!, P2 = pts[k + 1]!, P3 = pts[Math.min(last, k + 2)]!;
    const u2 = u * u, u3 = u2 * u;
    for (let c = 0; c < 3; c++) {
      const p0 = P0[c]!, p1 = P1[c]!, p2 = P2[c]!, p3 = P3[c]!;
      out.setComponent(c, 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (3 * p1 - p0 - 3 * p2 + p3) * u3));
      d.setComponent(c, 0.5 * ((p2 - p0) + 2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * u + 3 * (3 * p1 - p0 - 3 * p2 + p3) * u2));
    }
  }

  function draw(dt: number, swing: FlailSwing, clock: number, strikeNow: FlailSide | null, lastStrike: FlailDebug['lastStrike']): void {
    const pose = flailPose(swing);
    haft.position.set(pose.grip[0], pose.grip[1], pose.grip[2]);
    haft.rotation.set(pose.rot[0], pose.rot[1], pose.rot[2]);
    haft.updateMatrix();
    _a.copy(anchorLocal).applyMatrix4(haft.matrix);          // the eye bolt, rig-local
    bolt[0] = _a.x; bolt[1] = _a.y; bolt[2] = _a.z;
    ballKeyed = pose.ball;
    // THE BALL'S TARGET: the swing's ball key (plus the rest sway at idle), with
    // the key's own velocity (the guide is PD: the ball arrives MOVING with the
    // key). On the frame a strike fires it is that side's FLAIL_IMPACT itself,
    // pinned on the call's last substep with the strike key's velocity: the
    // drawn ball sits exactly where the crater lands, whatever the frame's t
    // overran strikeT by (at 60 Hz the key is ~5 cm past it), and flies on.
    let guide: number, vel: Vec3;
    if (strikeNow) {
      const t = FLAIL_IMPACT[strikeNow];
      target[0] = t[0]; target[1] = t[1]; target[2] = t[2];
      guide = 1;
      vel = flailBallVel({ ...swing, phase: 'swing', side: strikeNow, t: FLAIL_TIMING[strikeNow].strikeT });
    } else {
      const sway = swing.phase === 'idle' ? FLAIL_LOOK.swayAmp : 0;
      const w = 2 * Math.PI * FLAIL_LOOK.swayHz * clock;
      target[0] = pose.ball[0] + sway * Math.sin(w); target[1] = pose.ball[1]; target[2] = pose.ball[2] + sway * 0.7 * Math.sin(w * 1.3);
      // After a contact the guide lets go for a moment of SIM time (flail-impact.ts chainRelax): the ball
      // flies on its own momentum, the chain snaps taut and whips, then the guide takes it back.
      guide = guideWeight(swing) * chainRelax(impact, dt);
      vel = flailBallVel(swing);
    }
    stepOpts.pin = strikeNow !== null;
    stepOpts.targetVel[0] = vel[0]; stepOpts.targetVel[1] = vel[1]; stepOpts.targetVel[2] = vel[2];
    // Gravity pulls toward the FLOOR: world down in rig-local space (rig-local
    // −Y tilts with the aim pitch and the holster).
    rig.getWorldQuaternion(_rigQ);
    _down.set(0, -1, 0).applyQuaternion(_rigQ.invert()).normalize();
    down[0] = _down.x; down[1] = _down.y; down[2] = _down.z;
    // A bolt faster than FLAIL_CHAIN_SIM.teleportMps is a teleport (backstop: the
    // known one, a cancelled swing snapping to rest, is handled in tick()). Over
    // dt + the chain's carried time, which is what the jump spans.
    if (sim && chainTeleported(sim, bolt, dt)) sim = null;
    sim = stepChainInPlace(sim ?? makeChain(bolt, target), bolt, target, guide, down, dt, stepOpts);
    const end = sim.p[sim.p.length - 1]!;
    if (!Number.isFinite(end[0]) || !Number.isFinite(end[1]) || !Number.isFinite(end[2])) sim = makeChain(bolt, target);
    drawChain(sim, bolt, drawn);
    const pts = drawn;
    const n = pts.length, ring = n - 2;
    const b = pts[n - 1]!;
    ball.position.set(b[0], b[1], b[2]);
    ballDrawn = [b[0], b[1], b[2]];
    ballBolt.keyed = Math.hypot(pose.ball[0] - bolt[0], pose.ball[1] - bolt[1], pose.ball[2] - bolt[2]);
    ballBolt.drawn = _a.distanceTo(ball.position);
    // The ball's ring faces node n−2 (where the chain meets it).
    const r = pts[ring]!;
    _tan.set(r[0] - b[0], r[1] - b[1], r[2] - b[2]);
    if (_tan.lengthSq() > 1e-12) ball.quaternion.setFromUnitVectors(Y, _tan.normalize());
    if (strikeNow && lastStrike) {
      lastStrike.ballDrawn = [b[0], b[1], b[2]];
      const t = FLAIL_IMPACT[strikeNow];
      lastStrike.ballErr = Math.hypot(b[0] - t[0], b[1] - t[1], b[2] - t[2]);
    }
    // THE LINKS: evenly spaced by arc length along a spline through nodes
    // 0 … n−2, each along the local tangent, alternating the roll.
    arc.length = 0; arc.push(0);
    linkErr = 0;
    for (let k = 0; k < n - 1; k++) {
      const q0 = pts[k]!, q1 = pts[k + 1]!;
      const d = Math.hypot(q1[0] - q0[0], q1[1] - q0[1], q1[2] - q0[2]);
      linkErr = Math.max(linkErr, Math.abs(d - linkRest(k)) / linkRest(k));
      if (k < ring) arc.push(arc[k]! + d);
    }
    const total = arc[ring]!;
    const count = Math.min(MAX_LINKS, Math.max(2, Math.round(total / FLAIL_LOOK.linkPitch)));
    let k = 0;
    for (let i = 0; i < count; i++) {
      const s = ((i + 0.5) / count) * total;
      while (k < ring - 1 && s > arc[k + 1]!) k++;
      const seg = arc[k + 1]! - arc[k]!;
      spline(pts, ring, k, seg > 1e-9 ? (s - arc[k]!) / seg : 0, _p, _tan);
      if (_tan.lengthSq() < 1e-12) _tan.copy(Y); else _tan.normalize();
      _q.setFromUnitVectors(Y, _tan);
      _roll.setFromAxisAngle(_tan, i % 2 === 0 ? 0 : Math.PI / 2);
      _q.premultiply(_roll);
      chain.setMatrixAt(i, _m.compose(_p, _q, _one));
    }
    chain.count = count;
    chain.instanceMatrix.needsUpdate = true;
    aimHand();
  }

  return {
    draw, drawn,
    reset() { sim = null; },
    get active() { return sim !== null; },
    debug: () => ({ ballBolt: { ...ballBolt }, ballDrawn: [...ballDrawn] as Vec3, ballKeyed: [...ballKeyed] as Vec3, linkErr }),
  };
}

export type ChainPose = ReturnType<typeof createChainPose>;
