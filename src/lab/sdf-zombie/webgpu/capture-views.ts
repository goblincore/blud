// src/lab/sdf-zombie/webgpu/capture-views.ts
//
// WHICH VIEWS OF A REPLAYED RUN TO KEEP, AND WHERE A SECOND CAMERAMAN LOOKS (2026-12-01, the dream research's
// training frames: scripts/sdf-demo-views.mjs). A recorded run played back frame by frame is mostly the same picture
// over and over (the next frame is a thirtieth of a second on), and it only ever looks where the player looked. Two
// pure pieces fix that without touching the run:
//
//   viewTurnAt   a head turn for the CAMERA only, a smooth function of the frame number: replaying the same run
//                again as "pass 1, 2, 3 ..." shows the same moments (the same enemies mid-swing, the same blood)
//                looking somewhere the player did not. The player, its aim and the simulation never see the turn
//                (game-seams-capture-views.ts applies it to the view after the tick has aimed the camera).
//   ViewPicker   keeps a frame only when the view has changed enough since the last one kept.
//
// Both are deterministic: the same recording, seed and pass give the same views again, so a later pass can add to
// each kept frame (its depth, say) without redoing the pictures.

export interface ViewTurn { yaw: number; pitch: number }
export interface ViewPose { pos: readonly [number, number, number]; dir: readonly [number, number, number] }

const TAU = Math.PI * 2;
/** A number in 0..1 from three integers (a small integer hash; the same in every engine). */
function unit(seed: number, a: number, b: number): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
/** Each pass's own side to look to, in turns of the head: behind, right, left, then the diagonals. */
const SIDES = [0, 0.5, 0.25, -0.25, 0.375, -0.375, 0.125, -0.125];

/**
 * The camera's turn away from the player's own look on `frame` of replay `pass`. Pass 0 is the player's view (no
 * turn). A later pass looks to its own side (behind, right, left, the diagonals, then seeded), wandering up to
 * about 50 degrees round it and 0.3 rad up and down on two slow waves, so no two passes and no two stretches of
 * one pass look the same way. Yaw is positive to the right, pitch positive up, both in radians.
 */
export function viewTurnAt(seed: number, pass: number, frame: number): ViewTurn {
  if (pass <= 0) return { yaw: 0, pitch: 0 };
  const side = pass < SIDES.length ? SIDES[pass]! : unit(seed, pass, 0) - 0.5;
  const wave = (k: number, period: number) =>
    Math.sin(TAU * (frame / (period * (0.75 + 0.5 * unit(seed, pass, k))) + unit(seed, pass, k + 1)));
  const yaw = side * TAU + 0.6 * wave(1, 420) + 0.27 * wave(3, 131);
  const pitch = 0.2 * wave(5, 560) + 0.1 * wave(7, 173);
  return { yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)), pitch };
}

export interface ViewPickerOpts {
  /** Keep when the camera has moved this far (m) since the last kept view. */
  metres?: number;
  /** Keep when it has turned this far (degrees). */
  degrees?: number;
  /** Keep anyway after this many frames: a fight seen from one spot still changes. */
  frames?: number;
}

/** Keeps the first view, then one whenever the camera has moved, turned or waited enough since the last kept. */
export function createViewPicker(opts: ViewPickerOpts = {}) {
  const metres = opts.metres ?? 0.75, cos = Math.cos(((opts.degrees ?? 20) * Math.PI) / 180), frames = opts.frames ?? 45;
  let last: { pose: ViewPose; frame: number } | null = null;
  return {
    keep(pose: ViewPose, frame: number): boolean {
      if (last) {
        const a = last.pose, d = Math.hypot(pose.pos[0] - a.pos[0], pose.pos[1] - a.pos[1], pose.pos[2] - a.pos[2]);
        const dot = pose.dir[0] * a.dir[0] + pose.dir[1] * a.dir[1] + pose.dir[2] * a.dir[2];
        const norm = Math.hypot(...pose.dir) * Math.hypot(...a.dir) || 1;
        if (d < metres && dot / norm > cos && frame - last.frame < frames) return false;
      }
      last = { pose: { pos: [...pose.pos], dir: [...pose.dir] }, frame };
      return true;
    },
  };
}
