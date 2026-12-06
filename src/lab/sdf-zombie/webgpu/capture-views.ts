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
//   shiftedViewAt / freeViewPose / keepInOpen  a FREE camera: the cameraman steps away from the player's eye too
//                (a shift in the player's frame), kept out of walls, floors and ceilings by keepInOpen.
//
// All are deterministic: the same recording, seed and pass give the same views again, so a later pass can add to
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
  const w = (k: number, period: number) => wave(seed, pass, frame, k, period);
  const yaw = side * TAU + 0.6 * w(1, 420) + 0.27 * w(3, 131);
  const pitch = 0.2 * w(5, 560) + 0.1 * w(7, 173);
  return { yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)), pitch };
}

/** A slow wave in -1..1 over the frames, its period (about `period` frames) and phase seeded by (seed, pass, k). */
function wave(seed: number, pass: number, frame: number, k: number, period: number): number {
  return Math.sin(TAU * (frame / (period * (0.75 + 0.5 * unit(seed, pass, k))) + unit(seed, pass, k + 1)));
}

// ——— A FREE CAMERA (2026-12-01) ————————————————————————————————————————————————————————————————————————————————
// The head turn above keeps the camera at the player's eye. A FreeView also moves it: a SHIFT from the eye in the
// player's own frame (metres to its right, up, and back; by the player's yaw only, so a look up or down does not
// swing the camera through the floor), and the turn is from the player's look as before. Render only, like the
// turn: game-seams-capture-views.ts applies it after the tick and keeps everything the simulation reads on the
// player's own view.

export type Vec3 = readonly [number, number, number];
export interface FreeView extends ViewTurn {
  /** Metres from the player's eye: [right, up, back], in the frame of the player's yaw. */
  shift: [number, number, number];
}

/** A shift shorter than this is the player's eye: a head turn, which keeps the first-person weapon model. */
export const AT_EYE_M = 0.05;
export function atEye(v: FreeView): boolean {
  return Math.hypot(v.shift[0], v.shift[1], v.shift[2]) < AT_EYE_M;
}

/** Where a free view's camera stands (before walls: keepInOpen) and which way it looks, from the player's eye,
 *  yaw and pitch (the game's convention: yaw 0 looks down -z, positive turns right; pitch positive up). */
export function freeViewPose(eye: Vec3, yaw: number, pitch: number, v: FreeView): { pos: [number, number, number]; yaw: number; pitch: number } {
  const [r, u, b] = v.shift;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  // right = (cos yaw, 0, sin yaw); back = -forward = (-sin yaw, 0, cos yaw)
  return { pos: [eye[0] + r * c - b * s, eye[1] + u, eye[2] + r * s + b * c], yaw: yaw + v.yaw, pitch: pitch + v.pitch };
}

/**
 * THE WALL RULE. The camera goes from `from` (the player's eye, which is inside the level) toward `want` and stops
 * where the line, carried `marginM` further on, would first be blocked: so it is never inside or behind a wall,
 * floor or ceiling, and is at least `marginM` short of the first one on its way out. `blocked(a, b)` is the game's
 * own sight test (the walls, floors and ceilings a sight line cannot cross). Bisection, `steps` deep: at 10 steps a
 * 3 m shift lands within 3 mm of the furthest open point. Returns `from` itself when even a step from it is blocked.
 */
export function keepInOpen(from: Vec3, want: Vec3, blocked: (a: Vec3, b: Vec3) => boolean, marginM = 0.3, steps = 10): [number, number, number] {
  const d = [want[0] - from[0], want[1] - from[1], want[2] - from[2]] as const;
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-6) return [want[0], want[1], want[2]];
  const at = (m: number): [number, number, number] => [from[0] + (d[0] * m) / len, from[1] + (d[1] * m) / len, from[2] + (d[2] * m) / len];
  if (!blocked(from, at(len + marginM))) return [want[0], want[1], want[2]];
  let lo = 0, hi = len;           // lo: open (with margin) or the start; hi: blocked
  if (blocked(from, at(marginM))) return [from[0], from[1], from[2]];
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (blocked(from, at(mid + marginM))) hi = mid; else lo = mid;
  }
  return at(lo);
}

/** Where each shifted pass stands round the player, in turns from straight behind (positive to its right). */
const ORBITS = [0, 0, 0.2, -0.2, 0.5, 0.33, -0.33];
/** A shifted camera looks at the point this far ahead of the player's eye: what the player is looking at. */
export const FOCUS_M = 5;

/**
 * A shifted camera for `frame` of replay `pass`: it stands round the player (pass 1 behind, 2 behind right, 3 behind
 * left, 4 in front, then the sides, then seeded), 1.2 to 2.6 m out and 0.1 to 0.8 m above the eye, drifting on slow
 * waves, and looks at the point FOCUS_M ahead of the player's eye (so it watches what the player watches), with a
 * little wander of its own. Pass 0 is the player's own view. Deterministic, and smooth from frame to frame.
 */
export function shiftedViewAt(seed: number, pass: number, frame: number): FreeView {
  if (pass <= 0) return { yaw: 0, pitch: 0, shift: [0, 0, 0] };
  const side = pass < ORBITS.length ? ORBITS[pass]! : unit(seed, pass, 20) - 0.5;
  const w = (k: number, period: number) => wave(seed, pass, frame, k, period);
  const theta = side * TAU + 0.35 * w(11, 380);
  const radius = 1.9 + 0.7 * w(13, 290);
  const height = 0.45 + 0.35 * w(15, 470);
  const right = radius * Math.sin(theta), back = radius * Math.cos(theta);
  // From the camera to the focus point, in the player's frame: `right` to the left of it, `FOCUS_M + back` ahead.
  const ahead = FOCUS_M + back;
  const yaw = Math.atan2(-right, ahead) + 0.12 * w(17, 150);
  const pitch = -Math.atan2(height, Math.hypot(right, ahead)) + 0.06 * w(19, 210);
  return { yaw, pitch, shift: [right, height, back] };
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
