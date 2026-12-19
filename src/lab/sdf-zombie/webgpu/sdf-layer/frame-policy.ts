// src/lab/sdf-zombie/webgpu/sdf-layer/frame-policy.ts
//
// Decide half-rate holds, rotate held camera transforms and sort bodies front to back.

import * as THREE from 'three/webgpu';

// ---------------------------------------------------------------------------
// HALF-RATE (lever C2, temporal amortisation) — render the march every OTHER
// frame, reproject the held frame in between. DEFAULT OFF; the composite side
// is the only place it touches.
//
// The march (pass 2) leaves its result in `target`, and NOTHING between
// frames clears it — a render target only ever clears when it is rendered
// INTO. So a hold frame needs no copy pass: skip the pre-passes and the
// march, and composite the same texture again. The composite quad is the
// same single pass it always was (odd/even pass-count Y-flip trap avoided by
// construction — no pass is added, ever), with a holdMode uniform selecting
// between the classic sample, a raw hold, and a per-pixel reprojection.
//
// The reprojection uses the depth the march already wrote into the target's
// ALPHA: unproject the held pixel through the HELD camera's inverse
// view-projection, project the world point with the CURRENT camera, sample
// there. That is the stretch goal of the C2 brief, and it subsumes the
// full-screen homography (a homography is what you get when every depth is
// the same value). The depth written to depthNode is recomputed for the
// current camera, so occlusion against the full-rate polygonal pass tracks
// camera motion; the colour is one or two frames stale, which is the point —
// the smear IS the candidate look.
//
// NDC conventions (the Y-flip trap, derived once so it is written down): in
// the target's texture space, u = ndc.x * 0.5 + 0.5 and v = 0.5 - ndc.y * 0.5
// (v = 0 is the TOP of the framebuffer, ndc.y = +1). The st the composite
// works in after the flipY adjustment IS that texture space, which is why
// the unproject/project below converts through it and the flipY uniform
// needs no special-casing here.
// ---------------------------------------------------------------------------

/**
 * Pure half-rate frame decision: is THIS frame index a hold (composite a
 * held march) rather than a fresh march? Even frames are fresh so enabling
 * mid-session seeds the held frame immediately; `needsFresh` (first frame,
 * resize, enable) overrides to fresh regardless of parity, because the
 * target's backing memory is (re)allocated garbage in those cases.
 */
export function isHoldFrame(frameIndex: number, halfRate: boolean, needsFresh: boolean): boolean {
  return halfRate && !needsFresh && frameIndex % 2 === 1;
}

/**
 * Rotate the per-slot HELD CAMERAS exactly as the history ring rotates its
 * textures: slot2 <- slot1, then slot1 <- slot0, then slot0 <- `current`.
 *
 * ORDER IS THE WHOLE FUNCTION. The reverse (slot1 before slot2) copies an
 * already-overwritten slot, and nothing about the result looks like an error —
 * every held row is simply reprojected through a neighbouring frame's camera,
 * which reads as a plausible smear. So it is pure, exported and unit-tested
 * rather than inlined at the rotation site.
 *
 * `slots` is [slot0, slot1, slot2] and is mutated in place; `current` is the
 * inverse view-projection of the frame that just marched.
 */
export function rotateHeldCameras(slots: THREE.Matrix4[], current: THREE.Matrix4): void {
  slots[2]!.copy(slots[1]!);
  slots[1]!.copy(slots[0]!);
  slots[0]!.copy(current);
}

/**
 * Nearest first by world-position distance. Pure; returns a new array. The
 * front-to-back per-body walk (perf round 2 task 5) draws in this order so
 * every pass's accumulated depth is the nearest surface so far at each pixel
 * — the gate a farther body's fragment tests itself against.
 */
export function sortFrontToBack(objects: THREE.Object3D[], camPos: THREE.Vector3): THREE.Object3D[] {
  const d = new Map<THREE.Object3D, number>();
  for (const o of objects) d.set(o, o.getWorldPosition(new THREE.Vector3()).distanceToSquared(camPos));
  return [...objects].sort((a, b) => d.get(a)! - d.get(b)!);
}
