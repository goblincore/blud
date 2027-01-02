// src/lab/sdf-zombie/camera-look.ts
//
// The old-camera filter's decisions: the named looks, the artefact switches and every curve behind them. What an old
// video camera does to things that MOVE, and to lights it cannot take. Each artefact is one term, 0 (off) to 1:
//
//   lag       a tube gives up its picture slowly: bright things leave a short soft trail
//   comet     a light too strong for the tube drains at a fixed rate instead: a long tinted tail
//   ghost     a faint second picture a couple of fields late (poor tape or a bad field store)
//   comb      interlace: every other line is one field old, so moving edges come apart into teeth
//   skew      lines are read top to bottom, so a quick turn leans the picture (the middle line never moves)
//   smear     a CCD's overloaded column leaks into the whole column: a vertical line through a light
//   bloom     charge spilling over round a light
//   exposure  the automatic iris shuts on a flash and opens again slowly
//
// Pure: no three.js and no clock. webgpu/post-camera.wgsl.ts mirrors drainPlate, overloadStep, exposureGain and smearLevel;
// keep them in step.

export interface CameraTerms {
  lag: number; comet: number; ghost: number; comb: number; skew: number; smear: number; bloom: number; exposure: number;
}
export type CameraArtefact = keyof CameraTerms;
export type CameraLook = 'tube' | 'ccd' | 'field' | 'mix' | 'broken';

export const CAMERA_ARTEFACTS = ['lag', 'comet', 'ghost', 'comb', 'skew', 'smear', 'bloom', 'exposure'] as const satisfies readonly CameraArtefact[];

const off: CameraTerms = { lag: 0, comet: 0, ghost: 0, comb: 0, skew: 0, smear: 0, bloom: 0, exposure: 0 };

export const CAMERA_LOOKS: Record<CameraLook, CameraTerms> = {
  /** A 1970s studio tube camera: everything bright drags. */
  tube: { ...off, lag: 0.3, comet: 0.8, bloom: 0.35, skew: 0.35, exposure: 0.3 },
  /** A 1980s to 90s CCD camcorder: clean motion, lights that streak. */
  ccd: { ...off, comb: 0.5, smear: 0.7, bloom: 0.45, exposure: 0.5 },
  /** Interlaced tape: teeth, a second picture, a lean. */
  field: { ...off, comb: 1, ghost: 0.35, skew: 0.5 },
  /** The one meant to be played: a little of what reads, none of what hides a target. */
  mix: { ...off, lag: 0.12, comet: 0.7, comb: 0.5, skew: 0.35, smear: 0.45, bloom: 0.25, exposure: 0.25 },
  /** Everything up, to see it all at once. Not for play. */
  broken: { lag: 0.7, comet: 1, ghost: 0.8, comb: 1, skew: 1, smear: 1, bloom: 1, exposure: 1 },
};

/** What one artefact is set to when it is switched on by itself. */
export const CAMERA_SOLO: CameraTerms = { lag: 0.45, comet: 0.9, ghost: 0.5, comb: 1, skew: 0.7, smear: 0.8, bloom: 0.6, exposure: 0.7 };

export const CAMERA = {
  /** Time constant of the soft trail (s). */
  lagSec: 0.055,
  /** The most light the plate holds (linear, 1 = display white), and how long a full one takes to drain (s). */
  well: 3, cometSec: 0.34,
  /** A light starts to overload the sensor at this linear luminance, fully by `kneeTop`. */
  knee: 1, kneeTop: 1.7,
  /** Anything nearer than this is the held weapon and never overloads the sensor (m). */
  heldM: 1.4,
  /** How fast each colour drains: green first, so a tail goes violet. */
  drainTint: [0.85, 1.3, 0.8] as const,
  /** How much of the picture the ghost may replace at 1, and how old it is (s: one to two of these). */
  ghostShare: 0.45, ghostSec: 1 / 30,
  /** A field (s), and about how many lines a picture has. */
  fieldSec: 1 / 60, lines: 300,
  /** The whole picture's readout at skew 1 (s), the smoothing on the turn rate (s) and the largest lean (share of the width). */
  readoutSec: 0.045, turnSmoothSec: 0.03, leanMax: 0.06,
  /** Column light to line brightness, and the brightest a line may get (linear). */
  smearGain: 7, smearMax: 0.2,
  bloomGain: 0.5,
  /** Iris: how fast it shuts and opens (s), the lit share of the frame that half shuts it, and the darkest it goes at 1. */
  shutSec: 0.05, openSec: 0.9, halfShare: 0.05, darkest: 0.45,
  /** A frame longer than this, a turn or a step larger than these, is a cut: nothing carries over. */
  maxDt: 0.25, cutTurn: 1.2, cutMove: 3,
} as const;

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

export function cameraTerm(v: number): number { return clamp01(v); }

/** Flashes reduced (`?flashes=reduced`): no iris pumping, and lights leak half as much. */
export function calmTerms(t: CameraTerms): CameraTerms {
  return { ...t, exposure: 0, smear: t.smear * 0.5, bloom: t.bloom * 0.5 };
}

export function cameraActive(t: CameraTerms): boolean {
  return CAMERA_ARTEFACTS.some(k => t[k] > 0);
}

/**
 * `?camera=`: a look's name, or a comma list of artefacts, each with an optional strength (`lag,comb:0.5`). A look may
 * lead the list and be adjusted by it (`tube,skew:0`). Null is off, which is what anything unknown gives.
 */
export function parseCameraLook(value: string | null | undefined): { look: CameraLook | null; terms: CameraTerms } | null {
  let look: CameraLook | null = null;
  let terms: CameraTerms | null = null;
  for (const part of (value ?? '').split(',')) {
    const [name = '', amount] = part.trim().split(':');
    if (Object.hasOwn(CAMERA_LOOKS, name)) {
      look = name as CameraLook;
      terms = { ...CAMERA_LOOKS[look] };
    } else if ((CAMERA_ARTEFACTS as readonly string[]).includes(name)) {
      const key = name as CameraArtefact;
      terms = { ...(terms ?? off), [key]: amount === undefined ? CAMERA_SOLO[key] : clamp01(Number(amount)) };
    }
  }
  return terms && { look, terms };
}

/** The same thing back as text, shortest form first: the panel's copy button and the URL. */
export function formatCameraLook(look: CameraLook | null, terms: CameraTerms): string {
  const base = look ? CAMERA_LOOKS[look] : off;
  const changed = CAMERA_ARTEFACTS.filter(k => Math.abs(base[k] - terms[k]) > 5e-4)
    .map(k => `${k}:${+terms[k].toFixed(3)}`);
  return [...(look ? [look] : []), ...changed].join(',') || 'off';
}

export function nextCameraLook(look: CameraLook | null): CameraLook | null {
  const all = [null, ...Object.keys(CAMERA_LOOKS) as CameraLook[]];
  return all[(all.indexOf(look) + 1) % all.length] ?? null;
}

/** The share of something left after `dt` with time constant `tau`. Two half steps equal one whole. */
export function keep(dt: number, tau: number): number {
  return tau > 0 ? Math.exp(-Math.max(0, dt) / tau) : 0;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** How overloaded the sensor is by this linear luminance, 0..1. */
export function overload(luma: number): number { return smoothstep(CAMERA.knee, CAMERA.kneeTop, luma); }

/**
 * One channel of the plate after `dt`. What is brighter than the new light drains toward it: a share at a time where the
 * tube copes, and no faster than `drain` (linear per second) where `bright` (0..1) says it cannot.
 */
export function drainPlate(stored: number, incoming: number, dt: number, bright: number, drain = CAMERA.well / CAMERA.cometSec): number {
  const light = Math.min(incoming, CAMERA.well);
  const excess = Math.max(0, stored - light);
  const soft = excess * (1 - keep(dt, CAMERA.lagSec));
  return light + excess - (soft + (Math.min(soft, drain * dt) - soft) * bright);
}

/** The overloaded share of the frame as the iris feels it: quick to rise, slow to fall. */
export function overloadStep(held: number, now: number, dt: number): number {
  return now + (held - now) * keep(dt, now > held ? CAMERA.shutSec : CAMERA.openSec);
}

/** What the iris lets through, 1 (open) down to `darkest` at full strength. */
export function exposureGain(held: number, strength: number): number {
  return 1 - strength * (1 - CAMERA.darkest) * held / (held + CAMERA.halfShare);
}

/** Brightness of the vertical line for a column whose mean overload is `column`. Never past `smearMax`. */
export function smearLevel(column: number, strength: number): number {
  return CAMERA.smearMax * strength * (1 - Math.exp(-CAMERA.smearGain * Math.max(0, column)));
}

/** Pixel rows to one interlace line. Whole rows only: a part row would beat against the picture. */
export function rowsPerLine(height: number): number { return Math.max(1, Math.round(height / CAMERA.lines)); }

export interface CameraPose { quat: readonly [number, number, number, number]; pos: readonly [number, number, number] }

/** Yaw (left +) and pitch (up +) in radians from one pose to the next, in the camera's own axes, and whether it is a cut. */
export function turnBetween(a: CameraPose, b: CameraPose): { yaw: number; pitch: number; cut: boolean } {
  // conj(a) * b: the turn seen from a.
  const [ax, ay, az, aw] = [-a.quat[0], -a.quat[1], -a.quat[2], a.quat[3]];
  const [bx, by, bz, bw] = b.quat;
  let x = aw * bx + ax * bw + ay * bz - az * by;
  let y = aw * by - ax * bz + ay * bw + az * bx;
  let w = aw * bw - ax * bx - ay * by - az * bz;
  const z = aw * bz + ax * by - ay * bx + az * bw;
  if (w < 0) { x = -x; y = -y; w = -w; }
  const s = Math.hypot(x, y, z);
  const angle = 2 * Math.atan2(s, w);
  const scale = s > 1e-9 ? angle / s : 2;
  const moved = Math.hypot(b.pos[0] - a.pos[0], b.pos[1] - a.pos[1], b.pos[2] - a.pos[2]);
  return { yaw: y * scale, pitch: x * scale, cut: angle > CAMERA.cutTurn || moved > CAMERA.cutMove };
}

/**
 * How far a turn of `yaw`/`pitch` (rad) moves the picture, in shares of its width and height (right and down +).
 * `lensK` is the lens's k * rmax^2: it magnifies the middle, taken here at half way out.
 */
export function shiftOf(yaw: number, pitch: number, fovYDeg: number, aspect: number, lensK = 0): { x: number; y: number } {
  const height = 2 * Math.tan(fovYDeg * Math.PI / 360);
  const zoom = (1 + lensK) / (1 + lensK / 4);
  return { x: yaw / (height * aspect) * zoom, y: pitch / height * zoom };
}

/**
 * How far the picture leans from its top line to its bottom one, in shares of the width and height, while turning at
 * `yawRate`/`pitchRate` (rad/s). The middle line, where the player aims, never moves.
 */
export function leanOf(yawRate: number, pitchRate: number, fovYDeg: number, aspect: number, strength: number): { x: number; y: number } {
  const moved = shiftOf(yawRate, pitchRate, fovYDeg, aspect);
  const limit = (v: number) => Math.max(-CAMERA.leanMax, Math.min(CAMERA.leanMax, v * strength * CAMERA.readoutSec)) || 0;
  return { x: limit(moved.x), y: limit(moved.y) };
}

/**
 * Which stored frame each artefact looks at. Four frames go round without copying: the one being written, the last field
 * (comb), and the last two kept for the ghost. Ages are in time, not frames, so 120 Hz looks like 60.
 */
export function createFieldRing() {
  let comb = -1, newer = -1, older = -1, write = -1;
  let combAt = -Infinity, ghostAt = -Infinity, fields = 0;
  return {
    reset() { comb = newer = older = -1; combAt = ghostAt = -Infinity; },
    /** The slots for a frame at `time` seconds: `comb`/`ghost` are -1 until there is something to show. */
    next(time: number) {
      write = [0, 1, 2, 3].find(i => i !== comb && i !== newer && i !== older)!;
      const slots = { write, comb, ghost: older, oddLines: fields % 2 === 1 };
      // Three quarters of a field: a 60 Hz display that runs a little early still gets one field a frame.
      if (time - combAt >= CAMERA.fieldSec * 0.75 || time < combAt) { comb = write; combAt = time; fields++; }
      if (time - ghostAt >= CAMERA.ghostSec * 0.9 || time < ghostAt) { older = newer; newer = write; ghostAt = time; }
      return slots;
    },
  };
}
