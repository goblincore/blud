// src/lab/sdf-zombie/blood-sheet-cards.ts
//
// Blood sheet cards: which flipbook frame each baked blood sheet shows, and where its card stands for a camera, renderer-free.
//
// A SHEET is a fluid burst baked offline (scripts/blood-sheet-bake.py) into a flipbook, seen from the SIDE
// (across the spray axis, axis up the frame) and from the FRONT (down the axis). One splash event shows one
// card: the side card stands on the spray axis and turns about it to face the camera; as the camera comes
// onto the axis it fades into the front card, which faces the camera. The liquid's travel is in the
// flipbook, so a card is anchored at the wound and does not fly.
import type { Vec3 } from './types';
import { basisFromAxis } from './vec';

/** The sidecar written beside each atlas. */
export interface BloodSheetMeta {
  version: 1;
  burst: string;
  view: 'side' | 'front';
  /** Grid of cells; frame f is at column f % cols, row floor(f / cols), row 0 at the image's top. */
  cols: number;
  rows: number;
  /** Cell pitch in pixels, and the transparent gutter inside each edge of a cell. */
  cell: number;
  pad: number;
  frames: number;
  /** Flipbook frames per second of GAME time. */
  fps: number;
  /** Metres one cell covers at scale 1. */
  worldSize: number;
  /** Where the wound sits in a cell, 0..1 from the left and from the BOTTOM. */
  anchor: readonly [number, number];
}

export interface BloodSheetEventIn {
  origin: Vec3;
  /** Outward wound normal: the spray axis. */
  direction: Vec3;
  seed: number;
  /** Seconds since the hit, and the event's own bounded life. */
  time: number;
  lifetime: number;
  scale: number;
  opacity: number;
  /** A heavy hit shows a second, lagging card. */
  heavy: boolean;
}

export interface BloodSheetCamera { position: Vec3; right: Vec3; up: Vec3 }

export interface BloodSheetCard {
  center: Vec3;
  /** World axes of the card; right x up faces the viewer. Unit length. */
  right: Vec3;
  up: Vec3;
  /** Edge length in metres. */
  size: number;
  frame0: number;
  frame1: number;
  blend: number;
  /** 0 = side atlas, 1 = front atlas. */
  view: 0 | 1;
  mirror: boolean;
  opacity: number;
  /** Distance from the camera, for the far-to-near sort. */
  depth: number;
}

export const BLOOD_SHEET_MAX_EVENTS = 8;
/** Two views in a hand-over, two layers on a heavy hit. */
export const BLOOD_SHEET_MAX_CARDS = BLOOD_SHEET_MAX_EVENTS * 4;

export const BLOOD_SHEET_TUNING = {
  /** A sheet is far larger than the old sprite cards the profiles' `scale` was tuned for. */
  sizeMul: 2.2,
  /** |cos| of the angle between the axis and the view at which the front card starts and finishes taking over. */
  frontFrom: 0.55,
  frontFull: 0.85,
  /** The last part of a sheet's life over which it fades. */
  fadeFrom: 0.8,
  /** A heavy hit's second card: seconds behind, relative size. */
  secondLag: 0.06,
  secondSize: 0.8,
  /** The front card stands this far out of the wound, in metres. */
  frontPush: 0.05,
  /** A heavy hit's second side card is turned this far about the spray axis, in radians. */
  secondTurn: 0.6,
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && v > 0;

/** Validate a parsed sidecar. Throws naming the first field that is wrong. */
export function parseBloodSheetMeta(json: unknown): BloodSheetMeta {
  const j = json as Record<string, unknown>;
  const bad = (field: string): never => { throw new Error(`blood sheet sidecar: bad ${field}`); };
  if (!j || typeof j !== 'object') bad('object');
  if (j.version !== 1) bad('version');
  if (typeof j.burst !== 'string' || !j.burst) bad('burst');
  if (j.view !== 'side' && j.view !== 'front') bad('view');
  for (const k of ['cols', 'rows', 'cell', 'frames'] as const) if (!isCount(j[k])) bad(k);
  if (!isNum(j.pad) || !Number.isInteger(j.pad) || j.pad < 0 || j.pad * 2 >= (j.cell as number)) bad('pad');
  if ((j.frames as number) > (j.cols as number) * (j.rows as number)) bad('frames');
  if (!isNum(j.fps) || j.fps <= 0) bad('fps');
  if (!isNum(j.worldSize) || j.worldSize <= 0) bad('worldSize');
  const a = j.anchor;
  if (!Array.isArray(a) || a.length !== 2 || !isNum(a[0]) || !isNum(a[1])) bad('anchor');
  const anchor = a as number[];
  return {
    version: 1, burst: j.burst as string, view: j.view as 'side' | 'front',
    cols: j.cols as number, rows: j.rows as number, cell: j.cell as number, pad: j.pad as number,
    frames: j.frames as number, fps: j.fps as number, worldSize: j.worldSize as number,
    anchor: [anchor[0]!, anchor[1]!],
  };
}

/** The two frames to blend at `age` seconds. The last frame is held; `done` once the flipbook has run out. */
export function sheetFrameAt(age: number, meta: BloodSheetMeta): { frame0: number; frame1: number; blend: number; done: boolean } {
  const f = (age > 0 ? age : 0) * meta.fps; // a NaN age is the start
  const last = meta.frames - 1;
  if (f >= last) return { frame0: last, frame1: last, blend: 0, done: f >= meta.frames };
  const frame0 = Math.floor(f);
  return { frame0, frame1: frame0 + 1, blend: f - frame0, done: false };
}

/** A frame's UV rectangle inside its gutter, for a texture uploaded with flipY (v = 1 is the image's top). */
export function sheetCellUv(frame: number, meta: BloodSheetMeta): { u0: number; v0: number; u1: number; v1: number } {
  frame = Math.max(0, Math.min(meta.frames - 1, Math.floor(frame)));
  const col = frame % meta.cols, row = Math.floor(frame / meta.cols);
  const w = meta.cols * meta.cell, h = meta.rows * meta.cell;
  return {
    u0: (col * meta.cell + meta.pad) / w,
    u1: ((col + 1) * meta.cell - meta.pad) / w,
    v1: 1 - (row * meta.cell + meta.pad) / h,
    v0: 1 - ((row + 1) * meta.cell - meta.pad) / h,
  };
}

/** Integer hash of a seed and a salt, in [0, 1). Imul and shifts only, so a port reproduces it bit for bit. */
const hash01 = (seed: number, i: number): number => {
  let h = (seed | 0) ^ Math.imul(i | 0, 374761393);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
};
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mad = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

/**
 * The cards for the live events, sorted far to near, at most BLOOD_SHEET_MAX_CARDS.
 * Same events and camera in, same cards out: nothing here reads a clock or a random source.
 */
export function buildBloodSheetCards(
  events: readonly BloodSheetEventIn[],
  cam: BloodSheetCamera,
  metas: { side: BloodSheetMeta; front: BloodSheetMeta },
): BloodSheetCard[] {
  const T = BLOOD_SHEET_TUNING;
  const { side, front } = metas;
  const cards: BloodSheetCard[] = [];
  const duration = side.frames / side.fps;
  const live: { ev: BloodSheetEventIn; life: number }[] = [];
  for (const ev of events) {
    const life = Math.min(ev.lifetime, duration);
    if (!(life > 0) || !(ev.time > 0) || ev.time >= life) continue;
    if (!(len(ev.direction) > 1e-9)) continue;
    live.push({ ev, life });
  }
  // The list is oldest first (the layer appends), so over the cap the NEWEST hits win.
  for (const { ev, life } of live.slice(-BLOOD_SHEET_MAX_EVENTS)) {
    const w = basisFromAxis(ev.direction).w;
    const camDist = len(sub(cam.position, ev.origin));
    const onOrigin = !(camDist > 1e-6);
    const toCam = onOrigin ? w : unit(sub(cam.position, ev.origin));
    const frontW = onOrigin ? 1 : smooth(T.frontFrom, T.frontFull, Math.abs(dot(w, toCam)));
    const sideW = 1 - frontW;
    const fade = 1 - smooth(T.fadeFrom, 1, ev.time / life);
    const size0 = side.worldSize * ev.scale * T.sizeMul * (0.85 + 0.3 * hash01(ev.seed, 1));
    const mirror0 = hash01(ev.seed, 2) < 0.5;
    const layers = ev.heavy ? 2 : 1;
    for (let layer = 0; layer < layers; layer++) {
      const age = ev.time - layer * T.secondLag;
      if (age <= 0) continue;
      const mirror = layer === 0 ? mirror0 : !mirror0;
      const size = layer === 0 ? size0 : size0 * T.secondSize;
      const sx = mirror ? -1 : 1;
      if (sideW > 0.01) {
        const right0 = unit(cross(w, toCam));
        // the second layer is turned about the axis; right stays unit and up stays on the axis
        const turn = layer === 0 ? 0 : T.secondTurn;
        const right = turn === 0 ? right0 : unit(mad([right0[0] * Math.cos(turn), right0[1] * Math.cos(turn), right0[2] * Math.cos(turn)], cross(w, right0), Math.sin(turn)));
        const f = sheetFrameAt(age, side);
        let center = mad(ev.origin, w, (0.5 - side.anchor[1]) * size);
        center = mad(center, right, (0.5 - side.anchor[0]) * size * sx);
        cards.push({
          center, right, up: w, size, frame0: f.frame0, frame1: f.frame1, blend: f.blend,
          view: 0, mirror, opacity: ev.opacity * fade * sideW, depth: len(sub(cam.position, center)),
        });
      }
      if (frontW > 0.01) {
        const roll = hash01(ev.seed, 3) * Math.PI * 2 + layer * 1.3;
        const c = Math.cos(roll), s = Math.sin(roll);
        const right = unit(mad([cam.right[0] * c, cam.right[1] * c, cam.right[2] * c], cam.up, s));
        const up = unit(mad([-cam.right[0] * s, -cam.right[1] * s, -cam.right[2] * s], cam.up, c));
        const f = sheetFrameAt(age, front);
        let center = mad(ev.origin, w, dot(w, toCam) < 0 ? -T.frontPush : T.frontPush);
        center = mad(center, right, (0.5 - front.anchor[0]) * size * sx);
        center = mad(center, up, (0.5 - front.anchor[1]) * size);
        cards.push({
          center, right, up, size, frame0: f.frame0, frame1: f.frame1, blend: f.blend,
          view: 1, mirror, opacity: ev.opacity * fade * frontW, depth: len(sub(cam.position, center)),
        });
      }
    }
  }
  cards.sort((a, b) => b.depth - a.depth);
  return cards.length > BLOOD_SHEET_MAX_CARDS ? cards.slice(cards.length - BLOOD_SHEET_MAX_CARDS) : cards;
}
