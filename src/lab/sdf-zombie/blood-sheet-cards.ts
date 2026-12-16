// src/lab/sdf-zombie/blood-sheet-cards.ts
//
// Blood sheet cards: which flipbook frame each baked blood sheet shows, and where its card stands for a camera, renderer-free.
//
// A SHEET is a fluid burst baked offline (scripts/blood-sheet-bake.py) into a flipbook, seen from the SIDE
// (across the spray axis, axis up the frame) and from the FRONT (down the axis). One splash event shows one
// card: the side card stands on the spray axis and turns about it to face the camera; as the camera comes
// onto the axis it fades into the front card, which faces the camera. The liquid's travel out of the wound
// is in the flipbook, so a card does not fly; but the whole burst is in FREE FALL (sheetFallDrop), so the
// card drops under gravity, and with a floor under it (floorY) it plays to its last frame, holds it and
// keeps falling until it is under the floor.
//
// LANDINGS: the bake also writes the 3D path of a few dozen of the burst's pieces (impact-shed.json, a
// BloodSheetShed). buildBloodSheetLandings drops each through the same fall and says when and where it
// meets the floor, so a host can leave a mark there. Camera-independent, a pure function of the event.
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
  /** MULTI-ANGLE (side view only; absent = 1): the atlas holds this many side views, each `frames` long one after
   *  another, angle k from the bake's side camera turned k * 360/angles degrees about the spray axis
   *  (blood-sheet-bake.py --angles, packed by blood-sheet-downscale.py --pack-angles). */
  angles?: number;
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
  /** World height of the floor under the burst. With one, the sheet does not fade in the air: it holds its
   *  last frame and falls until it is under this height (or its lifetime ends), and its pieces land
   *  (buildBloodSheetLandings). Absent: no floor is known, and the sheet fades as its flipbook runs out. */
  floorY?: number;
}

export interface BloodSheetCamera { position: Vec3; right: Vec3; up: Vec3 }

export interface BloodSheetCard {
  center: Vec3;
  /** World axes of the card; right x up faces the viewer. Unit length. */
  right: Vec3;
  up: Vec3;
  /** Edge length in metres (along `right`; along `up` it is size * stretch). */
  size: number;
  /** The up edge's length over `size`; absent = 1. */
  stretch?: number;
  frame0: number;
  frame1: number;
  blend: number;
  /** 0 = side atlas, 1 = front atlas. */
  view: 0 | 1;
  mirror: boolean;
  opacity: number;
  /** Distance from the camera, for the far-to-near sort. */
  depth: number;
  /** The event's floor height, if it has one: the shader fades the liquid out as it reaches it. */
  floorY?: number;
}

/** One piece of the burst whose path the bake recorded. Lengths are in CELLS: 1 = the card's edge. */
export interface BloodSheetShedPiece {
  kind: 'drop' | 'rope' | 'scrap' | 'lump';
  /** The piece's radius. */
  r: number;
  /** The first flipbook frame the piece exists in. */
  first: number;
  /** x, y, z per frame from `first` on, relative to the wound: x lateral (the atlas's right), y depth (away
   *  from the side camera), z along the spray axis. A path that ends before the last flipbook frame is a
   *  piece that broke up or left the cell: it is gone after its last frame. */
  path: readonly number[];
}

/** The shed file written beside the atlases: public/assets/lab/blood-sheets/<burst>-shed.json. */
export interface BloodSheetShed {
  version: 1;
  burst: string;
  frames: number;
  fps: number;
  pieces: readonly BloodSheetShedPiece[];
}

/** Where and when a piece of the burst meets the floor, and the mark it leaves (a blood-sim Splat plus a time). */
export interface BloodSheetLanding {
  /** Seconds after the hit. */
  time: number;
  pos: Vec3;
  /** The mark's edge length in metres, in the range the blood sim's own splats use. */
  size: number;
  yaw: number;
}

export const BLOOD_SHEET_MAX_EVENTS = 8;
/** Two views in a hand-over, two layers on a heavy hit. */
export const BLOOD_SHEET_MAX_CARDS = BLOOD_SHEET_MAX_EVENTS * 6;   // 2 layers x (2 side angles + front)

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
  /** The burst falls at this many m/s2 along world -Y. The blood sim's droplets use the same number
   *  (BLOOD_TRAIL.gravity in src/game/gibs/tuning.ts); copied, not imported, so this module stays free of the
   *  retired game. */
  fallGravity: 5.0,
  /** Seconds after the hit before the fall starts, so the root is not seen sliding off the wound at once. */
  fallDelay: 0.06,
  /** With a floor: the last part of the event's LIFETIME over which a sheet still in the air fades (a safety
   *  net; a sheet over a floor is normally under it before then). */
  landFadeFrom: 0.88,
  /** A landed piece's mark is this many times the piece's radius across, kept inside markSize (metres),
   *  times a seeded 0.8 to 1.25. The blood sim's own splats are 0.10 to 0.30 m; the floor here is lower
   *  because most of a small hit's pieces are a few millimetres of liquid, and forty marks of one size
   *  read as a bunch of grapes, not as what fell. */
  markPerRadius: 10,
  markSize: [0.045, 0.30] as readonly [number, number],
  /** CAMERA SLIDE (2026-12-08): a card stands in a plane through the wound, so for a sideways hit that plane
   *  cuts through the torso and the near half of the body hides the burst's root. Each card is slid this many
   *  metres toward the camera and shrunk by the same ratio, so its picture on screen is unchanged and only its
   *  depth moves: about a torso's half-depth. buildBloodSheetCards' `camSlide` option overrides it (0 = off). */
  camSlide: 0.25,
  /** The slide is scaled by smoothstep(from, to, dot(outward wound normal, toward camera)): full for a wound
   *  facing the camera or side-on, none for one facing away, whose burst the body SHOULD hide. */
  camSlideFacing: [-0.4, 0.0] as readonly [number, number],
  /** Never slide a card more than this fraction of its distance from the camera (near plane, huge cards). */
  camSlideMaxFrac: 0.5,
  /** PER-HIT VARIATION (2026-12-08): with the burst always in front of the body, one bake on every hit read as
   *  the same card. Each event draws, from its seed: a playback rate (the flipbook and the shed paths run this
   *  much faster), a start offset in seconds of flipbook (skips the knobbly first frames on some hits), a stretch
   *  along the spray axis (side card and landings; the front card looks down the axis, so it is not stretched),
   *  and a tilt of the spray axis in radians, about a seeded direction across it. variationOf has them. */
  rate: [0.8, 1.25] as readonly [number, number],
  startOffset: [0, 0.06] as readonly [number, number],
  stretch: [0.8, 1.25] as readonly [number, number],
  tilt: 0.25,
  /** Multi-angle: the cross-fade between two neighbouring baked angles covers this fraction of the step either side
   *  of the half-way point (0.2 of a 90 degree step = 18 degrees each side); elsewhere the nearest angle alone. */
  angleBlend: 0.2,
};

/** One event's seeded variation (BLOOD_SHEET_TUNING.rate .. tilt): the cards and the landings both use it. */
export interface BloodSheetVariation {
  rate: number;
  offset: number;
  stretch: number;
  /** The tilted spray axis, unit. */
  axis: Vec3;
}

/** Metres the burst has fallen `age` seconds after it left the wound. A closed form, so time can be scrubbed. */
export function sheetFallDrop(age: number): number {
  const t = age - BLOOD_SHEET_TUNING.fallDelay;
  return t > 0 ? 0.5 * BLOOD_SHEET_TUNING.fallGravity * t * t : 0;
}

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
  if (j.angles !== undefined && (!isCount(j.angles) || j.view !== 'side')) bad('angles');
  const angles = (j.angles as number | undefined) ?? 1;
  if ((j.frames as number) * angles > (j.cols as number) * (j.rows as number)) bad('frames');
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
    ...(angles > 1 ? { angles } : {}),
  };
}

const SHED_KINDS = ['drop', 'rope', 'scrap', 'lump'];

/** Validate a parsed shed file. Throws naming the first field that is wrong. */
export function parseBloodSheetShed(json: unknown): BloodSheetShed {
  const j = json as Record<string, unknown>;
  const bad = (field: string): never => { throw new Error(`blood sheet shed: bad ${field}`); };
  if (!j || typeof j !== 'object') bad('object');
  if (j.version !== 1) bad('version');
  if (typeof j.burst !== 'string' || !j.burst) bad('burst');
  if (!isCount(j.frames)) bad('frames');
  if (!isNum(j.fps) || j.fps <= 0) bad('fps');
  if (!Array.isArray(j.pieces)) bad('pieces');
  const pieces = (j.pieces as unknown[]).map((raw, i): BloodSheetShedPiece => {
    const p = raw as Record<string, unknown>;
    const at = `pieces[${i}]`;
    if (!p || typeof p !== 'object') bad(at);
    if (typeof p.kind !== 'string' || !SHED_KINDS.includes(p.kind)) bad(`${at}.kind`);
    if (!isNum(p.r) || p.r <= 0) bad(`${at}.r`);
    if (!isNum(p.first) || !Number.isInteger(p.first) || p.first < 0) bad(`${at}.first`);
    const path = p.path;
    if (!Array.isArray(path) || path.length < 3 || path.length % 3 !== 0 || !path.every(isNum)) bad(`${at}.path`);
    if ((p.first as number) + (path as number[]).length / 3 > (j.frames as number)) bad(`${at}.path`);
    return { kind: p.kind as BloodSheetShedPiece['kind'], r: p.r as number, first: p.first as number, path: (path as number[]).slice() };
  });
  return { version: 1, burst: j.burst as string, frames: j.frames as number, fps: j.fps as number, pieces };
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
  frame = Math.max(0, Math.min(meta.frames * (meta.angles ?? 1) - 1, Math.floor(frame)));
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
const hasFloor = (ev: BloodSheetEventIn): ev is BloodSheetEventIn & { floorY: number } => isNum(ev.floorY);
const lerp = (r: readonly [number, number], t: number): number => r[0] + (r[1] - r[0]) * t;
/** An event's seeded variation. Salts 10..14 are its own; a zero-length direction gives a zero axis.
 *  `vary: false` is none at all (rate 1, no offset or stretch, the untilted axis), for tests and comparisons. */
export function variationOf(ev: Pick<BloodSheetEventIn, 'direction' | 'seed'>, vary = true): BloodSheetVariation {
  const T = BLOOD_SHEET_TUNING;
  const { u, v, w } = basisFromAxis(ev.direction);
  if (!vary) return { rate: 1, offset: 0, stretch: 1, axis: len(ev.direction) > 1e-9 ? w : [0, 0, 0] };
  const a = hash01(ev.seed, 13) * Math.PI * 2, t = T.tilt * Math.sqrt(hash01(ev.seed, 14));
  const across = mad([u[0] * Math.cos(a), u[1] * Math.cos(a), u[2] * Math.cos(a)], v, Math.sin(a));
  const axis = len(ev.direction) > 1e-9 ? unit(mad([w[0] * Math.cos(t), w[1] * Math.cos(t), w[2] * Math.cos(t)], across, Math.sin(t))) : [0, 0, 0] as Vec3;
  return {
    rate: lerp(T.rate, hash01(ev.seed, 10)),
    offset: lerp(T.startOffset, hash01(ev.seed, 11)),
    stretch: lerp(T.stretch, hash01(ev.seed, 12)),
    axis,
  };
}

/** The burst's own frame in the world: `lat` is the bake's +X (the atlas's right before mirroring), `dep` its +Y
 *  (away from the side camera), `w` the spray axis (+Z). Rolled about the axis by a seeded angle (salt 4); the cards
 *  (multi-angle) and the landings both use it, so a mark lands under the piece the card shows. */
export function burstFrame(ev: Pick<BloodSheetEventIn, 'seed'>, vr: Pick<BloodSheetVariation, 'axis'>): { lat: Vec3; dep: Vec3; w: Vec3 } {
  const { u, v, w } = basisFromAxis(vr.axis);
  const roll = hash01(ev.seed, 4) * Math.PI * 2;
  const c = Math.cos(roll), s = Math.sin(roll);
  const lat = mad([u[0] * c, u[1] * c, u[2] * c], v, s);
  return { lat, dep: cross(w, lat), w };
}

/**
 * Multi-angle: where the camera stands around a burst, as a position among `n` baked angles (0..n, wrapping): baked
 * camera k sits toward (sin th, -cos th) in the burst's (x, y) at th = 2 pi k / n (blood-sheet-bake.py). `mirror`
 * reflects x (the card reads the atlas right to left), so the burst seen is the mirrored one. `toCam` is unit.
 */
export function sheetAngleOf(toCam: Vec3, lat: Vec3, dep: Vec3, mirror: boolean, n: number): number {
  const bx = dot(toCam, lat) * (mirror ? -1 : 1), by = dot(toCam, dep);
  if (!(Math.hypot(bx, by) > 1e-9)) return 0;
  const th = Math.atan2(bx, -by);
  const p = (th / (Math.PI * 2)) * n;
  return ((p % n) + n) % n;
}

/** Which of `n` baked bursts an event plays, from its seed (salt 20). 0 when n <= 1. */
export function sheetBurstIndex(seed: number, n: number): number {
  return n > 1 ? Math.min(n - 1, Math.floor(hash01(seed, 20) * n)) : 0;
}

/** The edge length and mirroring of an event's first card: the landings use the same. */
const firstCard = (ev: BloodSheetEventIn, side: BloodSheetMeta): { size: number; mirror: boolean } => ({
  size: side.worldSize * ev.scale * BLOOD_SHEET_TUNING.sizeMul * (0.85 + 0.3 * hash01(ev.seed, 1)),
  mirror: hash01(ev.seed, 2) < 0.5,
});

/**
 * The cards for the live events, sorted far to near, at most BLOOD_SHEET_MAX_CARDS.
 * Same events and camera in, same cards out: nothing here reads a clock or a random source.
 */
export function buildBloodSheetCards(
  events: readonly BloodSheetEventIn[],
  cam: BloodSheetCamera,
  metas: { side: BloodSheetMeta; front: BloodSheetMeta },
  opts: { camSlide?: number; vary?: boolean } = {},
): BloodSheetCard[] {
  const T = BLOOD_SHEET_TUNING;
  const slideM = isNum(opts.camSlide) ? Math.max(0, opts.camSlide) : T.camSlide;
  const { side, front } = metas;
  const cards: BloodSheetCard[] = [];
  const live: { ev: BloodSheetEventIn; life: number; vr: BloodSheetVariation }[] = [];
  for (const ev of events) {
    // Over a floor the sheet lives its whole lifetime (it holds its last frame and falls); without one it
    // goes with its flipbook.
    const vr = variationOf(ev, opts.vary !== false);
    const life = hasFloor(ev) ? ev.lifetime : Math.min(ev.lifetime, (side.frames / side.fps - vr.offset) / vr.rate);
    if (!(life > 0) || !(ev.time > 0) || ev.time >= life) continue;
    if (!(len(ev.direction) > 1e-9)) continue;
    live.push({ ev, life, vr });
  }
  // The list is oldest first (the layer appends), so over the cap the NEWEST hits win.
  for (const { ev, life, vr } of live.slice(-BLOOD_SHEET_MAX_EVENTS)) {
    const w = vr.axis;
    const camDist = len(sub(cam.position, ev.origin));
    const onOrigin = !(camDist > 1e-6);
    const toCam = onOrigin ? w : unit(sub(cam.position, ev.origin));
    const frontW = onOrigin ? 1 : smooth(T.frontFrom, T.frontFull, Math.abs(dot(w, toCam)));
    const sideW = 1 - frontW;
    const floorY = hasFloor(ev) ? ev.floorY : undefined;
    const fade = 1 - smooth(floorY === undefined ? T.fadeFrom : T.landFadeFrom, 1, ev.time / life);
    const { size: size0, mirror: mirror0 } = firstCard(ev, side);
    const slide = onOrigin ? 0 : slideM * smooth(T.camSlideFacing[0], T.camSlideFacing[1], dot(w, toCam));
    const push = (card: BloodSheetCard): void => {
      // The camera slide (BLOOD_SHEET_TUNING.camSlide): scale the card about the camera, so it draws the same
      // pixels nearer. The floor test below uses the slid card, as the shader's floor fade does.
      if (slide > 0) {
        const d = card.depth;
        if (d > 1e-6) {
          const k = (d - Math.min(slide, d * T.camSlideMaxFrac)) / d;
          card.center = mad(cam.position, sub(card.center, cam.position), k);
          card.size *= k;
          card.depth = d * k;
        }
      }
      // wholly under the floor: nothing of it is left to draw
      if (floorY !== undefined && card.center[1] + (Math.abs(card.right[1]) + Math.abs(card.up[1])) * card.size / 2 <= floorY) return;
      if (floorY !== undefined) card.floorY = floorY;
      cards.push(card);
    };
    const layers = ev.heavy ? 2 : 1;
    for (let layer = 0; layer < layers; layer++) {
      const age = ev.time - layer * T.secondLag;
      if (age <= 0) continue;
      const mirror = layer === 0 ? mirror0 : !mirror0;
      const size = layer === 0 ? size0 : size0 * T.secondSize;
      const sx = mirror ? -1 : 1;
      const drop = sheetFallDrop(age);
      const angles = side.angles ?? 1;
      if (sideW > 0.01 && angles > 1) {
        // MULTI-ANGLE: the card faces the camera about the axis as before, and shows the baked angle nearest to
        // where the camera stands around the burst (sheetAngleOf), cross-fading into the next near the half-way
        // point. The second layer sees the burst from secondTurn further round, so it shows another angle.
        const right = unit(cross(w, toCam));
        const { lat, dep } = burstFrame(ev, vr);
        const pos = (sheetAngleOf(toCam, lat, dep, mirror, angles) + layer * T.secondTurn / (Math.PI * 2) * angles) % angles;
        const k0 = Math.floor(pos), t = pos - k0;
        const wt = smooth(0.5 - T.angleBlend, 0.5 + T.angleBlend, t);
        const f = sheetFrameAt(vr.offset + age * vr.rate, side);
        let base = mad(ev.origin, w, (0.5 - side.anchor[1]) * size * vr.stretch);
        base = mad(base, right, (0.5 - side.anchor[0]) * size * sx);
        base = [base[0], base[1] - drop, base[2]];
        for (const [k, kw] of [[k0, 1 - wt], [(k0 + 1) % angles, wt]] as const) {
          if (kw <= 0.01) continue;
          const center: Vec3 = [base[0], base[1], base[2]];
          push({
            center, right, up: w, size, stretch: vr.stretch,
            frame0: f.frame0 + k * side.frames, frame1: f.frame1 + k * side.frames, blend: f.blend,
            view: 0, mirror, opacity: ev.opacity * fade * sideW * kw, depth: len(sub(cam.position, center)),
          });
        }
      } else if (sideW > 0.01) {
        const right0 = unit(cross(w, toCam));
        // the second layer is turned about the axis; right stays unit and up stays on the axis
        const turn = layer === 0 ? 0 : T.secondTurn;
        const right = turn === 0 ? right0 : unit(mad([right0[0] * Math.cos(turn), right0[1] * Math.cos(turn), right0[2] * Math.cos(turn)], cross(w, right0), Math.sin(turn)));
        const f = sheetFrameAt(vr.offset + age * vr.rate, side);
        let center = mad(ev.origin, w, (0.5 - side.anchor[1]) * size * vr.stretch);
        center = mad(center, right, (0.5 - side.anchor[0]) * size * sx);
        center = [center[0], center[1] - drop, center[2]];
        push({
          center, right, up: w, size, stretch: vr.stretch, frame0: f.frame0, frame1: f.frame1, blend: f.blend,
          view: 0, mirror, opacity: ev.opacity * fade * sideW, depth: len(sub(cam.position, center)),
        });
      }
      if (frontW > 0.01) {
        // The front bake looks down the axis from the tip (+Z): the atlas's right is the burst's +X (lat, times the
        // mirroring) and its up is +Y (dep), the frame the landings use, so marks fall where the picture shows the
        // pieces. The card still faces the camera: right is lat flattened onto the view plane. Seen from behind the
        // wound (camera on the -axis side), facing the camera means right = -lat, so the card reads the other way
        // (mirror flipped): the burst's back. A heavy hit's second card is the same burst mirrored, smaller, later.
        const { lat } = burstFrame(ev, vr);
        const behind = dot(w, toCam) < 0;
        const along = behind ? [-lat[0], -lat[1], -lat[2]] as Vec3 : lat;
        const flat = sub(along, [toCam[0] * dot(along, toCam), toCam[1] * dot(along, toCam), toCam[2] * dot(along, toCam)]);
        const right = len(flat) > 1e-6 ? unit(flat) : unit(cross(toCam, cam.up));
        const up = unit(cross(toCam, right));
        const cardMirror = behind ? !mirror : mirror;
        const csx = cardMirror ? -1 : 1;
        const f = sheetFrameAt(vr.offset + age * vr.rate, front);
        let center = mad(ev.origin, w, behind ? -T.frontPush : T.frontPush);
        center = mad(center, right, (0.5 - front.anchor[0]) * size * csx);
        center = mad(center, up, (0.5 - front.anchor[1]) * size);
        center = [center[0], center[1] - drop, center[2]];
        push({
          center, right, up, size, frame0: f.frame0, frame1: f.frame1, blend: f.blend,
          view: 1, mirror: cardMirror, opacity: ev.opacity * fade * frontW, depth: len(sub(cam.position, center)),
        });
      }
    }
  }
  cards.sort((a, b) => b.depth - a.depth);
  return cards.length > BLOOD_SHEET_MAX_CARDS ? cards.slice(cards.length - BLOOD_SHEET_MAX_CARDS) : cards;
}

/**
 * Every landing of one event over a floor, earliest first: for each shed piece, when and where it meets
 * `ev.floorY` and the mark it leaves. All of them, whatever `ev.time` is (a host filters by its own clock).
 *
 * A piece is placed by a basis that does NOT depend on the camera (the spray axis, and the other two axes
 * of basisFromAxis rolled by a seeded angle), at the size and mirroring of the event's first card, and
 * falls exactly as the card does. After the last flipbook frame it holds its last baked place and keeps
 * falling. No landings without a floor, for a piece that is gone before it gets there, or for one that
 * would land after the event's lifetime. A heavy hit's second card adds none.
 */
export function buildBloodSheetLandings(
  ev: BloodSheetEventIn, shed: BloodSheetShed, meta: BloodSheetMeta, opts: { vary?: boolean } = {},
): BloodSheetLanding[] {
  const T = BLOOD_SHEET_TUNING;
  if (!hasFloor(ev) || !(ev.lifetime > 0) || !(len(ev.direction) > 1e-9)) return [];
  const floorY = ev.floorY;
  const { size, mirror } = firstCard(ev, meta);
  const vr = variationOf(ev, opts.vary !== false);
  const { lat, dep, w } = burstFrame(ev, vr);                   // the atlas's x, its depth, the axis
  const sx = mirror ? -size : size;
  const out: BloodSheetLanding[] = [];
  shed.pieces.forEach((piece, i) => {
    const n = piece.path.length / 3;
    const at = (k: number): Vec3 => {
      const o = k * 3;
      return mad(mad(mad(ev.origin, lat, piece.path[o]! * sx), dep, piece.path[o + 1]! * size), w, piece.path[o + 2]! * size * vr.stretch);
    };
    // the piece's place at `t` seconds, before the fall: between its frames, then held at its last
    const placeAt = (t: number): Vec3 => {
      const f = Math.max(0, Math.min(n - 1, (vr.offset + t * vr.rate) * shed.fps - piece.first));
      const k = Math.min(n - 2, Math.floor(f));
      if (k < 0) return at(0);
      const a = at(k), b = at(k + 1), m = f - k;
      return [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m, a[2] + (b[2] - a[2]) * m];
    };
    const above = (t: number): number => placeAt(t)[1] - sheetFallDrop(t) - floorY;
    // flipbook frame -> the event's own seconds (the variation's offset and rate), never before the hit
    const toT = (frame: number): number => Math.max(0, (frame / shed.fps - vr.offset) / vr.rate);
    const tFirst = toT(piece.first), tLast = toT(piece.first + n - 1);
    let time = -1;
    if (above(tFirst) <= 0) time = tFirst;
    for (let k = 1; k < n && time < 0; k++) {
      let t0 = toT(piece.first + k - 1), t1 = toT(piece.first + k);
      if (above(t1) > 0) continue;
      for (let it = 0; it < 24; it++) { const tm = (t0 + t1) / 2; if (above(tm) > 0) t0 = tm; else t1 = tm; }
      time = t1;
    }
    if (time < 0) {
      if (piece.first + n < shed.frames) return;                // gone before it reached the floor
      time = T.fallDelay + Math.sqrt(2 * above(tLast) / T.fallGravity + (tLast > T.fallDelay ? (tLast - T.fallDelay) ** 2 : 0));
    }
    if (!(time <= ev.lifetime)) return;
    const p = placeAt(time);
    out.push({
      time, pos: [p[0], floorY, p[2]],
      size: Math.max(T.markSize[0], Math.min(T.markSize[1], piece.r * size * T.markPerRadius)) * (0.8 + 0.45 * hash01(ev.seed, 200 + i)),
      yaw: hash01(ev.seed, 400 + i) * Math.PI * 2,
    });
  });
  return out.sort((a, b) => a.time - b.time);
}
