// src/lab/sdf-zombie/ember-ball.ts
//
// THE LOOK OF AN IMP'S FIREBALL (fireball.ts is the ball itself): what builds in the palm, what flies, what it leaves
// behind it and what it does to what it hits. Pure: a list of sprites to draw and a list of points to light. The quads
// are webgpu/ember-view.ts, the shading webgpu/ember.wgsl.ts.
//
// WHY (owner, 2027-01-01: "the attack needs visual refinement its not very fun to look at"). It was a soft orange smudge
// that lit nothing, out of a hand that showed nothing, ending in the dynamite's white shock ring over the whole screen
// (docs/dev-notes/2027-01-01-kiln/). Now:
//   the tell     motes of fire are drawn IN to the open palm, a lump of slag grows there and lights the thrower's face
//   the flight   a tumbling lump of slag, dark crust over glowing cracks, in a shell of flame swept back along its path;
//                it sheds flame, falling sparks and smoke, and lights the floor and walls it passes
//   a wall       the slag SPLATS: a bright spatter on the surface itself, sparks thrown off it, and a char that cools
//                through red to black over a few seconds
//   the player   fire bursts PAST them, open in the middle, so they can still see who threw it
//   overhead     the climber's cue (crawl-brain.ts; the game has no sound): his claws strike sparks and grit off the wall,
//                he drips embers where he hangs, and before he drops both hands fill with fire and the drip pours
import type { Vec3 } from './types';
import { FIREBALL } from './fireball';

/** How each sprite is shaded (ember.wgsl.ts) and laid (ember-view.ts): `tail` and `spark` lie along their axis, `splat`
 *  lies on the surface its axis is the normal of, the rest face the camera. */
export const EMBER_KIND = { slag: 0, flame: 1, spark: 2, smoke: 3, halo: 4, tail: 5, splat: 6, star: 7 } as const;
export type EmberKind = (typeof EMBER_KIND)[keyof typeof EMBER_KIND];

export interface EmberSprite {
  kind: EmberKind;
  pos: Vec3;
  /** Half width and half length (m); the length runs along `axis` where there is one. */
  w: number;
  h: number;
  axis: Vec3;
  /** 1 white hot, 0 out. */
  heat: number;
  alpha: number;
  seed: number;
  /** Turn about the view axis (rad), for the sprites that face the camera. */
  roll: number;
}

export const EMBER = {
  /** The drawn lump against the ball's collision radius. */
  lump: 1.25,
  /** Trail: one flame puff, one spark and one smoke puff each time the ball has gone this far (m). */
  every: { flame: 0.075, spark: 0.15, smoke: 0.26 },
  /** The flame shell's length behind the lump, in lump radii, at full speed. */
  tail: 5.2,
  /** Seconds a splat takes to cool to char, and to fade out after. */
  splat: { cool: 1.6, last: 7, fade: 1.5, most: 12, radius: 0.34 },
  /** Most loose pieces alive at once; the oldest go first. */
  parts: 260,
  /** Light levels (of rocket-light.ts's peaks) for a ball of size 1: full charge in the hand, and in flight. */
  light: { hand: 0.34, flight: 0.62 },
} as const;

interface Part { kind: EmberKind; pos: Vec3; vel: Vec3; age: number; life: number; w0: number; w1: number; heat: number; alpha: number; seed: number; fall: number; drag: number }
interface Splat { pos: Vec3; normal: Vec3; age: number; size: number; seed: number }
export interface EmberState { parts: Part[]; splats: Splat[]; rng: number; t: number; /** Charge held by each thrower last step. */ held: Map<number, EmberCharge> }
export const makeEmbers = (): EmberState => ({ parts: [], splats: [], rng: 0x2f6e2b1, t: 0, held: new Map() });

/** A ball in flight, as its look needs it. */
export interface EmberBall { pos: Vec3; vel: Vec3; ageSec: number; size?: number; owner: number }
/** Fire building in a hand: `k` 0..1. */
export interface EmberCharge { at: Vec3; k: number; size: number }

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth01 = (x: number) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const fract = (x: number) => x - Math.floor(x);

/** Its own little generator: the look must never draw from the game's streams, or a replay would change with it. */
function rnd(s: EmberState): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = Math.imul(s.rng ^ (s.rng >>> 15), 1 | s.rng);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const spread = (s: EmberState): Vec3 => [rnd(s) * 2 - 1, rnd(s) * 2 - 1, rnd(s) * 2 - 1];

/** How far the fire in the hand has built at `phase` of a throw that lets go at `fireAt`, starting from `from`: slow,
 *  then fast, full a moment before it leaves, and nothing outside the throw. */
export function chargeOf(phase: number, from: number, fireAt: number): number {
  if (phase <= from || phase >= fireAt) return 0;
  const u = clamp01((phase - from) / (0.86 * (fireAt - from)));
  return 0.18 * smooth01(u / 0.25) + 0.82 * u * u * (3 - 2 * u);
}

/** Two axes across `n`. */
function across(n: Vec3): [Vec3, Vec3] {
  const a = norm(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n));
  return [a, cross(n, a)];
}

/**
 * The surface a ball travelling `vel` from `at` runs into: a point on it and its normal, from three parallel feelers, or
 * null where there is none within `reach`. Where the feelers disagree (a corner, an edge) the normal is straight back.
 * `blocked(a, b)` is the game's own segment test, so it knows every kind of wall, floor, ceiling and box.
 */
export function surfaceAhead(blocked: (a: Vec3, b: Vec3) => boolean, at: Vec3, vel: Vec3, reach = 0.6): { at: Vec3; normal: Vec3 } | null {
  const d = norm(vel), [u, v] = across(d);
  const feel = (from: Vec3): Vec3 | null => {
    if (!blocked(from, add(from, d, reach))) return null;
    let lo = 0, hi = reach;
    for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (blocked(from, add(from, d, m))) hi = m; else lo = m; }
    return add(from, d, (lo + hi) / 2);
  };
  const a = feel(at);
  if (!a) return null;
  const step = 0.03, b = feel(add(at, u, step)), c = feel(add(at, v, step));
  const back: Vec3 = [-d[0], -d[1], -d[2]];
  if (!b || !c) return { at: a, normal: back };
  let n = norm(cross(add(b, a, -1), add(c, a, -1)));
  const facing = n[0] * back[0] + n[1] * back[1] + n[2] * back[2];
  if (facing < 0) n = [-n[0], -n[1], -n[2]];
  // A feeler that slipped past an edge tilts the plane almost along the flight.
  return { at: a, normal: Math.abs(facing) < 0.12 ? back : n };
}

function push(s: EmberState, p: Omit<Part, 'age' | 'seed'>): void {
  s.parts.push({ ...p, age: 0, seed: rnd(s) });
  if (s.parts.length > EMBER.parts) s.parts.splice(0, s.parts.length - EMBER.parts);
}
function spark(s: EmberState, pos: Vec3, vel: Vec3, size: number, life: number): void {
  push(s, { kind: EMBER_KIND.spark, pos, vel, life, w0: 0.0075 * size, w1: 0.004 * size, heat: 1, alpha: 1, fall: 7.5, drag: 1.4 });
}

/** It struck a surface: the splat, sparks thrown off it, a gout of flame along it and a little smoke. */
export function splatBurst(s: EmberState, at: Vec3, normal: Vec3, vel: Vec3, size: number): void {
  const n = norm(normal), [u, v] = across(n), d = norm(vel);
  const along = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
  // What is left of its flight once the wall has stopped it: along the surface.
  const slide: Vec3 = add(d, n, -along);
  s.splats.push({ pos: add(at, n, 0.014), normal: n, age: 0, size: EMBER.splat.radius * size, seed: rnd(s) });
  if (s.splats.length > EMBER.splat.most) s.splats.shift();
  push(s, { kind: EMBER_KIND.star, pos: add(at, n, 0.10), vel: [0, 0, 0], life: 0.11, w0: 0.34 * size, w1: 0.58 * size, heat: 1, alpha: 1, fall: 0, drag: 0 });
  for (let i = 0; i < 26; i++) {
    const a = rnd(s) * 2 * Math.PI, out = 1.4 + 3.6 * rnd(s), lift = 0.8 + 3.4 * rnd(s);
    let w: Vec3 = add(add([0, 0, 0], u, Math.cos(a) * out), v, Math.sin(a) * out);
    w = add(add(w, n, lift), slide, 1.6);
    spark(s, add(at, n, 0.04), w, size * (0.8 + 0.7 * rnd(s)), 0.35 + 0.6 * rnd(s));
  }
  for (let i = 0; i < 11; i++) {
    const a = 2 * Math.PI * (i + rnd(s)) / 11, out = 1.1 + 1.3 * rnd(s);
    const w = add(add(add([0, 0.5, 0], u, Math.cos(a) * out), v, Math.sin(a) * out), n, 0.4 + 0.8 * rnd(s));
    push(s, { kind: EMBER_KIND.flame, pos: add(at, n, 0.07), vel: w, life: 0.22 + 0.22 * rnd(s), w0: 0.10 * size, w1: 0.20 * size, heat: 0.95, alpha: 0.9, fall: -1.5, drag: 4 });
  }
  for (let i = 0; i < 5; i++)
    push(s, { kind: EMBER_KIND.smoke, pos: add(at, n, 0.12), vel: add([0, 0.55, 0], add(spread(s), n, 1), 0.35), life: 0.9 + 0.6 * rnd(s), w0: 0.10 * size, w1: 0.34 * size, heat: 0.5, alpha: 0.42, fall: -0.3, drag: 1.5 });
}

/** It struck the player at `eye`, coming along `vel`: fire thrown past them on every side, the middle left clear. */
export function playerBurst(s: EmberState, eye: Vec3, vel: Vec3, size: number): void {
  const d = norm(vel), [u, v] = across(d);
  for (let i = 0; i < 16; i++) {
    const a = 2 * Math.PI * (i + rnd(s)) / 16, ring = add(add([0, 0, 0], u, Math.cos(a)), v, Math.sin(a));
    // Ahead of the eye and out to the side: already clear of the middle when it is born, and leaving it.
    const from = add(add(eye, d, -0.62), ring, 0.40 + 0.10 * rnd(s));
    push(s, { kind: EMBER_KIND.flame, pos: from, vel: add(add([0, 0.3, 0], ring, 1.5 + 1.2 * rnd(s)), d, 0.8), life: 0.20 + 0.16 * rnd(s), w0: 0.07 * size, w1: 0.15 * size, heat: 0.9, alpha: 0.75, fall: -1, drag: 3 });
  }
  for (let i = 0; i < 20; i++) {
    const a = rnd(s) * 2 * Math.PI, ring = add(add([0, 0, 0], u, Math.cos(a)), v, Math.sin(a));
    spark(s, add(add(eye, d, -0.75), ring, 0.22), add(add(ring, d, -0.4 + 0.9 * rnd(s)), ring, 1.5 + 2 * rnd(s)), 0.7 * size, 0.3 + 0.4 * rnd(s));
  }
}

/** A climber off the floor: where his claws are, out of the surface he holds, and what he is at. */
export interface EmberClimber { claws: readonly Vec3[]; out: Vec3; doing: 'climb' | 'lurk' | 'poise' }
/** Claws a second that strike, and embers a second that fall, doing each. */
const CLIMBER = { climb: { strike: 16, drip: 6 }, lurk: { strike: 0, drip: 14 }, poise: { strike: 5, drip: 55 } } as const;

/** One step of what falls from the climbers. */
export function climberEmbers(s: EmberState, dt: number, climbers: readonly EmberClimber[]): void {
  for (const c of climbers) {
    const rate = CLIMBER[c.doing], n = c.claws.length;
    if (!n) continue;
    const claw = () => c.claws[Math.min(n - 1, Math.floor(rnd(s) * n))]!;
    if (rnd(s) < rate.strike * dt) {
      const at = claw();
      for (let i = 0; i < 4; i++) spark(s, add(at, c.out, 0.03), add(add(spread(s), c.out, 1.1), [0, 0.5, 0]), 0.7 + 0.5 * rnd(s), 0.25 + 0.35 * rnd(s));
      push(s, { kind: EMBER_KIND.smoke, pos: add(at, c.out, 0.06), vel: add([0, -0.35, 0], spread(s), 0.15), life: 0.7 + 0.4 * rnd(s), w0: 0.04, w1: 0.17, heat: 0, alpha: 0.3, fall: 0.5, drag: 1.2 });
    }
    // Slow to start, so each is seen to fall.
    if (rnd(s) < rate.drip * dt) push(s, { kind: EMBER_KIND.spark, pos: add(add(claw(), c.out, 0.06), spread(s), 0.05), vel: add([0, -0.2, 0], spread(s), 0.12), life: 1.1 + 0.5 * rnd(s),
      w0: 0.024, w1: 0.012, heat: 1, alpha: 1, fall: 5, drag: 0.5 });
  }
}

/** One step: the trail the balls leave, the loose pieces' flight, the splats' cooling, and the puff a hand gives when it
 *  loses a ball it was building (shot out of his hand: no ball of his is fresh in the air). */
export function stepEmbers(s: EmberState, dt: number, balls: readonly EmberBall[], charges: ReadonlyMap<number, EmberCharge>): void {
  s.t += dt;
  for (const p of s.parts) {
    p.age += dt;
    const k = Math.exp(-p.drag * dt);
    p.vel = [p.vel[0] * k, p.vel[1] * k - p.fall * dt, p.vel[2] * k];
    p.pos = add(p.pos, p.vel, dt);
  }
  s.parts = s.parts.filter(p => p.age < p.life);
  for (const q of s.splats) q.age += dt;
  s.splats = s.splats.filter(q => q.age < EMBER.splat.last);
  for (const b of balls) {
    const speed = len(b.vel), size = b.size ?? 1, gone = speed * b.ageSec, went = Math.min(gone, speed * dt), d = norm(b.vel);
    const marks = (every: number, put: (at: Vec3) => void) => {
      for (let m = Math.ceil((gone - went) / every) * every; m < gone; m += every) put(add(b.pos, d, m - gone));
    };
    const r = FIREBALL.radius * EMBER.lump * size;
    marks(EMBER.every.flame, at => push(s, { kind: EMBER_KIND.flame, pos: add(at, spread(s), 0.35 * r), vel: add(add([0, 0.35, 0], b.vel, 0.10), spread(s), 0.35),
      life: 0.20 + 0.24 * rnd(s), w0: r * 0.95, w1: r * 0.30, heat: 0.85, alpha: 0.75, fall: -1.2, drag: 2.5 }));
    marks(EMBER.every.spark, at => spark(s, add(at, spread(s), 0.5 * r), add(add([0, 0.6, 0], b.vel, 0.22), spread(s), 1.1), size * (0.6 + 0.6 * rnd(s)), 0.35 + 0.5 * rnd(s)));
    marks(EMBER.every.smoke, at => push(s, { kind: EMBER_KIND.smoke, pos: add(at, d, -1.2 * r), vel: add([0, 0.28, 0], spread(s), 0.12),
      life: 0.7 + 0.5 * rnd(s), w0: r * 0.7, w1: r * 2.1, heat: 0.35, alpha: 0.26, fall: -0.2, drag: 1 }));
  }
  for (const [id, c] of s.held) {
    if (charges.has(id) || c.k < 0.25 || balls.some(b => b.owner === id && b.ageSec < 0.12)) continue;
    for (let i = 0; i < 5; i++) push(s, { kind: EMBER_KIND.smoke, pos: c.at, vel: add([0, 0.4, 0], spread(s), 0.3), life: 0.6 + 0.4 * rnd(s), w0: 0.05 * c.size, w1: 0.22 * c.size, heat: 0.5, alpha: 0.4 * c.k, fall: -0.2, drag: 1 });
    for (let i = 0; i < 10; i++) spark(s, c.at, add([0, 1, 0], spread(s), 1.6), c.size * 0.9, 0.3 + 0.5 * rnd(s));
  }
  s.held = new Map(charges);
}

/** Everything to draw this frame. */
export function emberSprites(s: EmberState, balls: readonly EmberBall[], charges: Iterable<EmberCharge>): EmberSprite[] {
  const out: EmberSprite[] = [], up: Vec3 = [0, 1, 0];
  for (const q of s.splats) {
    const S = EMBER.splat;
    // It hits small and is its full size two frames later.
    const grow = 0.55 + 0.45 * smooth01(q.age / 0.06);
    out.push({ kind: EMBER_KIND.splat, pos: q.pos, w: q.size * grow, h: q.size * grow, axis: q.normal, heat: Math.exp(-3.2 * q.age / S.cool),
      alpha: 1 - smooth01((q.age - S.last + S.fade) / S.fade), seed: q.seed, roll: q.seed * 6.283 });
  }
  for (const p of s.parts) {
    const u = p.age / p.life, w = p.w0 + (p.w1 - p.w0) * Math.sqrt(u), speed = len(p.vel);
    const heat = p.heat * (p.kind === EMBER_KIND.spark ? 1 - 0.75 * u : p.kind === EMBER_KIND.star ? 1 : (1 - u) ** 1.2);
    const alpha = p.alpha * (p.kind === EMBER_KIND.smoke ? smooth01(u / 0.2) * (1 - u) : p.kind === EMBER_KIND.spark ? 1 - u * u * u : 1 - u * u);
    // A spark is as long as it flies in a 50th of a second.
    out.push({ kind: p.kind, pos: p.pos, w, h: p.kind === EMBER_KIND.spark ? Math.max(w, 0.02 * speed) : w,
      axis: p.kind === EMBER_KIND.spark ? norm(p.vel) : up, heat, alpha, seed: p.seed, roll: p.seed * 6.283 + (p.seed - 0.5) * 2.2 * p.age });
  }
  for (const b of balls) {
    const r = FIREBALL.radius * EMBER.lump * (b.size ?? 1), d = norm(b.vel), born = smooth01(b.ageSec / 0.09), seed = fract(b.owner * 0.377 + 0.13);
    const len_ = r * EMBER.tail * (0.25 + 0.75 * born);
    out.push({ kind: EMBER_KIND.halo, pos: b.pos, w: r * 4.2, h: r * 4.2, axis: up, heat: 0.8, alpha: 0.34, seed, roll: 0 });
    // The shell's head is the lump's own front; it trails behind.
    out.push({ kind: EMBER_KIND.tail, pos: add(b.pos, d, r * 1.25 - len_), w: r * 1.75, h: len_, axis: d, heat: 1, alpha: 1, seed, roll: 0 });
    out.push({ kind: EMBER_KIND.slag, pos: b.pos, w: r, h: r, axis: up, heat: 1, alpha: 1, seed, roll: 0 });
  }
  let n = 0;
  for (const c of charges) {
    const seed = fract(0.29 + 0.617 * n++), r = FIREBALL.radius * EMBER.lump * c.size * (0.22 + 0.78 * c.k);
    out.push({ kind: EMBER_KIND.halo, pos: c.at, w: r * (2.6 + 2.2 * c.k), h: r * (2.6 + 2.2 * c.k), axis: up, heat: 0.5 + 0.4 * c.k, alpha: 0.42 * c.k, seed, roll: 0 });
    // Flame standing up off it.
    const tall = r * (1.5 + 1.1 * c.k);
    out.push({ kind: EMBER_KIND.tail, pos: add(c.at, up, tall - r * 1.2), w: r * 1.8, h: tall, axis: [0, -1, 0], heat: 0.7 + 0.3 * c.k, alpha: 0.9 * smooth01(c.k / 0.2), seed, roll: 0 });
    out.push({ kind: EMBER_KIND.slag, pos: c.at, w: r, h: r, axis: up, heat: 0.55 + 0.45 * c.k, alpha: smooth01(c.k / 0.1), seed, roll: 0 });
    // Motes drawn in to it, faster as it fills, on a shrinking spiral.
    for (let i = 0; i < 12; i++) {
      const u = fract(s.t * (1.5 + 0.5 * fract(i * 0.37)) + i * 0.618), far = (1 - u) ** 1.3 * 0.40 * c.size + r * 0.6;
      const a = i * 2.4 + 3.2 * u, y = 1 - 2 * fract(i * 0.381 + 0.2), side = Math.sqrt(1 - y * y);
      const dir: Vec3 = [Math.cos(a) * side, y, Math.sin(a) * side];
      out.push({ kind: EMBER_KIND.spark, pos: add(c.at, dir, far), w: 0.0055 * c.size, h: (0.012 + 0.030 * u) * c.size, axis: dir, heat: 0.45 + 0.55 * u, alpha: smooth01(u / 0.25) * smooth01(c.k / 0.12), seed: fract(i * 0.77), roll: 0 });
    }
  }
  return out;
}

/** What lights the room: each ball in flight and each filling hand, `level` in rocket-light.ts's units. A fire's flicker. */
export function emberLights(t: number, balls: readonly EmberBall[], charges: Iterable<EmberCharge>): { pos: Vec3; level: number }[] {
  const flicker = (seed: number) => 1 - 0.20 * (0.5 + 0.28 * Math.sin(t * 47 + seed) + 0.22 * Math.sin(t * 29.3 + 2.1 * seed));
  const out: { pos: Vec3; level: number }[] = [];
  for (const b of balls) out.push({ pos: b.pos, level: EMBER.light.flight * (b.size ?? 1) * smooth01(0.4 + b.ageSec / 0.08) * flicker(b.owner * 1.9) });
  let n = 0;
  for (const c of charges) { n++; if (c.k > 0.02) out.push({ pos: c.at, level: EMBER.light.hand * c.size * c.k * flicker(n * 2.7) }); }
  return out;
}
