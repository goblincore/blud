// src/lab/sdf-zombie/wall-crawl.ts
//
// THE WALL CRAWLER'S SURFACES (the thin imp): which wall he goes up, where on the wall or the ceiling he stops, and how
// his body lies to the surface all the way there. stalk-brain.ts decides when; motion/stalker.ts puts his limbs on it.
//
// A climb is a ROUTE: the foot of a wall, straight up it, and then either a hold on the wall or round onto the ceiling,
// where he may go where he likes. Both inside corners are ROUNDED: he travels a quarter circle of CRAWL.round, so his
// back turns smoothly through the corner while each limb keeps its own hold on the real floor, wall or ceiling
// (surfacePoint). Let go, he is FREE: a thrown body that rights itself on the way down.
//
// Nothing here knows a level. CrawlWorld.cast is the game's own segment test with a normal (webgpu/crawl-world.ts), so one
// set of rules covers rooms of boxes and sector maps of lines. A route is refused, never repaired: every strip of wall
// and ceiling he will lie on is felt out first, a body's width wide, and must be one flat, fixed surface with nothing in
// front of it and floor he can stand on below. So he cannot go through a wall, over an opening, up a door, or stop in a
// doorway. Pure and deterministic.
import type { Vec3 } from './types';
import { add, cross, dot, len, normalize, qFromAxisAngle, qMul, qRotate, scale, sub, type Quat } from './vec';
import { wrapPi } from './wander';

export interface CrawlHit {
  at: Vec3;
  /** Out of the surface, toward where the cast came from. */
  normal: Vec3;
  kind: 'wall' | 'floor' | 'ceil';
  /** Not a door, a crate or anything else that moves or ends at waist height. */
  fixed: boolean;
}
export interface CrawlWorld {
  /** The first thing between a and b, or null. */
  cast(a: Vec3, b: Vec3): CrawlHit | null;
  /** Can he stand on the floor there? */
  stand(x: number, z: number): boolean;
  floorAt(x: number, z: number): number;
}

export const CRAWL = {
  /** Radius of the turn he makes from one surface to the next (m). */
  round: 0.6,
  /** Half the width of surface he needs (m). */
  half: 0.38,
  /** His body's middle over the surface he is on (m). */
  belly: 0.5,
  /** Rooms lower than this have no climb in them; ceilings higher than that he does not go up to (m). */
  room: { least: 2.2, most: 7.5 },
  /** How far off he looks for a wall (m), and how near you its foot may be. */
  walls: { reach: 7, clearOf: 1.8 },
  /** Where he stops on the ceiling, across the floor from you (m). */
  perch: { near: 1.3, best: 2.3, far: 3.6 },
  /** How high he stops on a wall, and how far from you (m). */
  hold: { least: 1.5, best: 2.2, near: 1.8, far: 4.4 },
  /** Free width he wants round a place he stops at (m): less is a doorway. */
  open: 1.1,
  gravity: 15,
  /** How fast he turns on a surface (rad/s). */
  turn: 6,
} as const;

const UP: Vec3 = [0, 1, 0];
const ARC = CRAWL.round * Math.PI / 2;

export interface CrawlRoute {
  /** The wall's face at his feet's height, and the way it faces. */
  wall: Vec3;
  normal: Vec3;
  floor: number;
  /** The ceiling he goes round onto, or null: he stays on the wall, `hold` up it. */
  ceil: number | null;
  hold: number;
  /** Where he stops. */
  perch: Vec3;
}
/** Where he stands to start up it. */
export const routeFoot = (r: CrawlRoute): Vec3 => add(r.wall, scale(r.normal, CRAWL.round));

/** One flat thing a limb can hold. */
export interface Surface { at: Vec3; normal: Vec3 }

/** How his body lies this moment. `tilt` takes a body standing on a floor, already turned to `yaw`, onto the surface. */
export interface Cling {
  /** The point of the surface under his middle. */
  at: Vec3;
  /** The floor below him: where the rest of the game holds he is. */
  ground: Vec3;
  tilt: Quat;
  yaw: number;
  turn: number;
  /** What his limbs may hold; none while he falls. */
  holds: readonly Surface[];
  /** Everything close round him, held or not: no part of a limb goes through it. */
  near: readonly Surface[];
  /** How fast he goes along it, and how fast he comes down, falling (m/s). */
  speed: number;
  drop: number;
}

export interface Crawl {
  on: 'route' | 'ceiling' | 'free';
  route: CrawlRoute;
  /** Metres gone along the route. */
  s: number;
  at: Vec3;
  tilt: Quat;
  yaw: number;
  turn: number;
  /** How far he started from the route's foot: closed as he starts up. */
  slip: Vec3;
  /** On the ceiling: where he is going. */
  goal: Vec3 | null;
  /** Free: his middle and its speed, and the righting turn. */
  mid: Vec3;
  vel: Vec3;
  spin: { from: Quat; t: number; sec: number } | null;
}

const flat = (v: Vec3): Vec3 => [v[0], 0, v[2]];
export const bearing = (v: Vec3): number => Math.atan2(v[0], v[2]);
const conj = (q: Quat): Quat => [-q[0], -q[1], -q[2], q[3]];
const yawQuat = (yaw: number): Quat => qFromAxisAngle(UP, yaw);
const ease = (u: number) => { const x = Math.min(1, Math.max(0, u)); return x * x * (3 - 2 * x); };

/** From one turn to another by the short way, evenly. */
export function qSlerp(a: Quat, b: Quat, t: number): Quat {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1;
  d = Math.min(1, Math.abs(d));
  const w = Math.acos(d), k = Math.sin(w);
  const p = k < 1e-5 ? 1 - t : Math.sin((1 - t) * w) / k, q = (k < 1e-5 ? t : Math.sin(t * w) / k) * s;
  const m: Quat = [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q, a[3] * p + b[3] * q];
  const l = Math.hypot(...m) || 1;
  return [m[0] / l, m[1] / l, m[2] / l, m[3] / l];
}

/** The body's lie `s` metres along the route, and how far along it ends. */
export function routeLength(r: CrawlRoute): number {
  return r.ceil === null ? ARC + Math.max(0, r.hold - r.floor - CRAWL.round) : 2 * ARC + (r.ceil - r.floor - 2 * CRAWL.round);
}
export function routeAt(r: CrawlRoute, s: number): { at: Vec3; tilt: Quat; up: Vec3 } {
  const R = CRAWL.round, rise = routeLength(r) - (r.ceil === null ? ARC : 2 * ARC);
  const bend = s < ARC ? Math.max(0, s) / R : s < ARC + rise ? Math.PI / 2 : Math.PI / 2 + Math.min(ARC, s - ARC - rise) / R;
  const up: Vec3 = add(scale(UP, Math.cos(bend)), scale(r.normal, Math.sin(bend)));
  // The middle of the corner's circle: fixed while he turns, rising with him on the wall.
  const centre = add(routeFoot(r), [0, R + Math.min(rise, Math.max(0, s - ARC)), 0]);
  return { at: sub(centre, scale(up, R)), up, tilt: qFromAxisAngle(normalize(cross(UP, r.normal)), bend) };
}

const upOf = (c: Crawl): Vec3 => qRotate(c.tilt, UP);
/** His body's middle. */
export const crawlMid = (c: Crawl): Vec3 => c.on === 'free' ? c.mid : add(c.at, scale(upOf(c), CRAWL.belly));

// --- finding a way up ---------------------------------------------------------------------------------------------

/** Is the wall one flat fixed face over his width, from ankle height to `top`, with nothing standing before it? */
export function faceClear(w: CrawlWorld, wall: Vec3, normal: Vec3, top: number): boolean {
  const side = cross(UP, normal), n = Math.max(2, Math.ceil((top - wall[1] - 0.25) / 0.3));
  for (let i = 0; i <= n; i++) for (const k of [-1, 0, 1]) {
    const y = wall[1] + 0.15 + (top - wall[1] - 0.25) * i / n;
    const p: Vec3 = add([wall[0], y, wall[2]], scale(side, k * CRAWL.half));
    const h = w.cast(add(p, scale(normal, CRAWL.round + 0.3)), add(p, scale(normal, -0.15)));
    if (!h || !h.fixed || h.kind !== 'wall' || dot(h.normal, normal) < 0.995 || Math.abs(dot(sub(h.at, p), normal)) > 0.03) return false;
  }
  return true;
}

/** Is the ceiling level at `y` over his width all the way from a to b, with nothing hanging into his way and floor below? */
export function ceilingClear(w: CrawlWorld, a: Vec3, b: Vec3, y: number): boolean {
  const way = flat(sub(b, a)), l = len(way), d: Vec3 = l > 1e-6 ? scale(way, 1 / l) : [0, 0, 1], side = cross(UP, d);
  const n = Math.max(1, Math.ceil(l / 0.3));
  const spot = (i: number, k: number, drop: number): Vec3 => { const p = add(add(flat(a), scale(d, l * i / n)), scale(side, k * CRAWL.half)); return [p[0], y - drop, p[2]]; };
  for (let i = 0; i <= n; i++) {
    const mid = spot(i, 0, 0);
    if (!w.stand(mid[0], mid[2])) return false;
    for (const k of [-1, 0, 1]) {
      const from = spot(i, k, 0.9), h = w.cast(from, [from[0], y + 0.15, from[2]]);
      if (!h || h.kind !== 'ceil' || Math.abs(h.at[1] - y) > 0.03) return false;
      if (i > 0) for (const drop of [0.12, 0.6]) if (w.cast(spot(i - 1, k, drop), spot(i, k, drop))) return false;
    }
  }
  return true;
}

/** Room round a place he stops at: nothing within his own reach, and no two walls close on either side (a doorway). */
export function openAt(w: CrawlWorld, p: Vec3): boolean {
  const near: boolean[] = [];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, h = w.cast(p, add(p, [Math.sin(a) * CRAWL.open, 0, Math.cos(a) * CRAWL.open]));
    if (h && len(sub(h.at, p)) < 0.42) return false;
    near.push(!!h);
  }
  return !near.some((n, i) => i < 4 && n && near[i + 4]!);
}

export interface CrawlPrey { x: number; z: number; facing?: number }
const preyEye = (w: CrawlWorld, p: CrawlPrey): Vec3 => [p.x, w.floorAt(p.x, p.z) + 1.5, p.z];
/** How far `p`'s gaze is off a place (0 = looking straight at it .. pi). */
export const gazeOff = (p: CrawlPrey, at: { x: number; z: number }) =>
  p.facing === undefined ? 0 : Math.abs(wrapPi(Math.atan2(at.x - p.x, at.z - p.z) - p.facing));

/** The best place on a ceiling at height `y` to stop at, reached in a straight line from `from`: near the player, before
 *  their eyes when that can be had, and in sight of them. `heading` (a wall's way out) must not be turned back on. */
export function ceilingPerch(w: CrawlWorld, from: Vec3, y: number, prey: CrawlPrey, roll: number, heading: Vec3 | null = null): { at: Vec3; score: number } | null {
  const P = CRAWL.perch, eye = preyEye(w, prey), tries: { at: Vec3; score: number }[] = [];
  for (let i = 0; i < 12; i++) for (const r of [P.near + 0.2, P.best, P.far - 0.2]) {
    const a = (i + roll) * Math.PI / 6, at: Vec3 = [prey.x + Math.sin(a) * r, y, prey.z + Math.cos(a) * r], go = flat(sub(at, from)), l = len(go);
    if (l > 8 || l < 0.4 || (heading && dot(go, heading) < 0.3 * l)) continue;
    tries.push({ at, score: 1 - 0.35 * Math.abs(r - P.best) - 0.12 * l - 0.5 * ease((gazeOff(prey, { x: at[0], z: at[2] }) - 0.5) / 0.8) });
  }
  for (const t of tries.sort((a, b) => b.score - a.score).slice(0, 12)) {
    const body: Vec3 = [t.at[0], y - CRAWL.belly, t.at[2]];
    if (openAt(w, body) && !w.cast(body, eye) && ceilingClear(w, from, t.at, y)) return t;
  }
  return null;
}

/** A way up for a body at `from` hunting `prey`, or null. `walk` says whether he can cross the floor to a place in a
 *  straight line; `roll` is a fresh 0..1. */
export function planCrawl(w: CrawlWorld, from: { x: number; z: number }, prey: CrawlPrey, walk: (to: Vec3) => boolean, roll: number): CrawlRoute | null {
  const floor = w.floorAt(from.x, from.z);
  if (!Number.isFinite(floor)) return null;
  const eye: Vec3 = [from.x, floor + 1, from.z], walls: { wall: Vec3; normal: Vec3; d: number }[] = [];
  for (let i = 0; i < 16; i++) {
    const a = (i + roll) * Math.PI / 8, h = w.cast(eye, add(eye, [Math.sin(a) * CRAWL.walls.reach, 0, Math.cos(a) * CRAWL.walls.reach]));
    if (!h || h.kind !== 'wall' || !h.fixed || Math.abs(h.normal[1]) > 0.01) continue;
    walls.push({ wall: [h.at[0], floor, h.at[2]], normal: h.normal, d: len(sub(h.at, eye)) });
  }
  let best: CrawlRoute | null = null, score = -Infinity, tried = 0;
  for (const { wall, normal, d } of walls.sort((a, b) => a.d - b.d)) {
    if (tried >= 6 || 1.4 - 0.15 * d <= score) break;
    const foot = add(wall, scale(normal, CRAWL.round));
    if (Math.hypot(foot[0] - prey.x, foot[2] - prey.z) < CRAWL.walls.clearOf || !w.stand(foot[0], foot[2]) || !walk(foot)) continue;
    // The same floor at the wall as where he stands: no ledge, no step.
    const at = add(wall, scale(normal, 0.06));
    if (Math.abs(w.floorAt(foot[0], foot[2]) - floor) > 0.03 || Math.abs(w.floorAt(at[0], at[2]) - floor) > 0.03) continue;
    tried++;
    const over = w.cast([foot[0], floor + 1, foot[2]], [foot[0], floor + CRAWL.room.most, foot[2]]);
    const ceil = over?.kind === 'ceil' ? over.at[1] : null;
    if (over && (ceil === null || ceil - floor < CRAWL.room.least)) continue;
    const top = ceil ?? floor + CRAWL.room.most;
    if (ceil !== null && faceClear(w, wall, normal, ceil)) {
      const perch = ceilingPerch(w, foot, ceil, prey, roll, normal);
      const s = perch ? perch.score + 0.4 - 0.15 * d - 0.06 * (ceil - floor - CRAWL.room.least) : -Infinity;
      if (perch && s > score) { score = s; best = { wall, normal, floor, ceil, hold: ceil, perch: perch.at }; }
    }
    // Or he stops on the wall itself.
    const H = CRAWL.hold, hold = Math.min(top - CRAWL.round - 0.2, floor + H.best), far = Math.hypot(foot[0] - prey.x, foot[2] - prey.z);
    const s = 0.55 + 0.5 * (roll - 0.5) - 0.15 * d - 0.5 * ease((gazeOff(prey, { x: foot[0], z: foot[2] }) - 0.5) / 0.8);
    if (s > score && hold - floor >= H.least && far > H.near && far < H.far && faceClear(w, wall, normal, hold + 0.6)) {
      const perch: Vec3 = [wall[0], hold, wall[2]], body = add(perch, scale(normal, CRAWL.belly));
      if (openAt(w, body) && !w.cast(body, preyEye(w, prey))) { score = s; best = { wall, normal, floor, ceil: null, hold, perch }; }
    }
  }
  return best;
}

// --- going along it -------------------------------------------------------------------------------------------------

/** He leaves the floor: from where he stands, facing `yaw`. */
export function mountCrawl(route: CrawlRoute, self: { x: number; z: number; yaw: number }): Crawl {
  const foot = routeFoot(route);
  return { on: 'route', route, s: 0, at: [self.x, route.floor, self.z], tilt: [0, 0, 0, 1], yaw: self.yaw, turn: 0, slip: [self.x - foot[0], 0, self.z - foot[2]],
    goal: null, mid: foot, vel: [0, 0, 0], spin: null };
}

function turnTo(c: Crawl, want: number, dt: number): Crawl {
  const off = wrapPi(want - c.yaw), rate = Math.max(-CRAWL.turn, Math.min(CRAWL.turn, off * 7));
  const turn = c.turn + (rate - c.turn) * (1 - Math.exp(-dt / 0.07)), by = Math.abs(turn * dt) > Math.abs(off) ? off : turn * dt;
  return { ...c, turn, yaw: wrapPi(c.yaw + by) };
}
/** He hangs from the ceiling over a place, head toward `heading` (a world bearing), or null where there is none he would take to. */
export function hangCrawl(w: CrawlWorld, over: { x: number; z: number }, heading: number): Crawl | null {
  const floor = w.floorAt(over.x, over.z), h = Number.isFinite(floor) ? w.cast([over.x, floor + 1, over.z], [over.x, floor + CRAWL.room.most, over.z]) : null;
  if (h?.kind !== 'ceil' || h.at[1] - floor < CRAWL.room.least) return null;
  const ceil = h.at[1], at: Vec3 = [over.x, ceil, over.z], normal: Vec3 = [0, 0, 1];
  // The wall he might have come by: none is near.
  const route: CrawlRoute = { wall: [over.x, floor, over.z - 20], normal, floor, ceil, hold: ceil, perch: at };
  const c: Crawl = { on: 'ceiling', route, s: routeLength(route), at, tilt: qFromAxisAngle(normalize(cross(UP, normal)), Math.PI), yaw: 0, turn: 0,
    slip: [0, 0, 0], goal: at, mid: at, vel: [0, 0, 0], spin: null };
  return { ...c, yaw: facing(c, [Math.sin(heading), 0, Math.cos(heading)]) ?? 0 };
}

/** The way to turn, in the body's own standing frame, to face along a world direction on the surface he is on. */
const facing = (c: Crawl, d: Vec3): number | null => { const v = qRotate(conj(c.tilt), d); return Math.hypot(v[0], v[2]) < 0.05 ? null : bearing(v); };

/** One step along the surfaces at `speed`. Stopped, he turns to face `look`. `there`: he is where he was going. */
export function stepCrawl(c: Crawl, dt: number, speed: number, look: Vec3 | null): { crawl: Crawl; there: boolean } {
  let n: Crawl = { ...c, slip: scale(c.slip, Math.max(0, 1 - 1.6 * dt / Math.max(1e-6, len(c.slip)))) }, there = false;
  if (c.on === 'route') {
    const end = routeLength(c.route), s = Math.min(end, c.s + speed * dt), p = routeAt(c.route, s);
    n = { ...n, s, at: add(p.at, n.slip), tilt: p.tilt };
    there = s >= end;
    if (!there || c.route.ceil !== null) n = turnTo(n, bearing(scale(c.route.normal, -1)), dt);
    if (there && c.route.ceil !== null) { n = { ...n, on: 'ceiling', goal: c.route.perch }; there = false; }
  } else if (c.on === 'ceiling') {
    const go = c.goal ? flat(sub(c.goal, c.at)) : [0, 0, 0] as Vec3, l = len(go), step = Math.min(l, speed * dt, Math.max(0.01, l) * 7 * dt);
    there = l < 0.06;
    if (!there) n = turnTo({ ...n, at: add(c.at, scale(go, step / l)) }, facing(n, go) ?? n.yaw, dt);
  }
  if (there && look) n = turnTo(n, facing(n, sub(look, n.at)) ?? n.yaw, dt);
  return { crawl: n, there };
}

/** How long a fall from `y` to his landing height over `floor` takes, starting at `vy`. */
export const fallTime = (y: number, floor: number, vy: number): number => {
  const h = Math.max(0, y - floor - CRAWL.belly);
  return (vy + Math.sqrt(vy * vy + 2 * CRAWL.gravity * h)) / CRAWL.gravity;
};

/** He lets go with `vel`, to land facing `yaw`, righting himself on the way. */
export function letGo(c: Crawl, w: CrawlWorld | null, vel: Vec3, yaw: number | null): Crawl {
  const mid = crawlMid(c), floor = w?.floorAt(mid[0], mid[2]) ?? c.route.floor;
  // Falling, his lie is told from the way he will land: the same lie, another yaw.
  const q = qMul(c.tilt, yawQuat(c.yaw)), fwd = qRotate(q, [0, 0, 1]);
  const to = yaw ?? (Math.hypot(fwd[0], fwd[2]) > 0.3 ? bearing(fwd) : bearing(c.route.normal));
  const from = qMul(q, yawQuat(-to));
  return { ...c, on: 'free', mid, vel, yaw: to, turn: 0, tilt: from, goal: null, slip: [0, 0, 0],
    spin: { from, t: 0, sec: 0.85 * Math.max(0.15, fallTime(mid[1], Number.isFinite(floor) ? floor : c.route.floor, vel[1])) } };
}

/** One step of the fall. He is stopped by walls and never carried over floor he could not stand on. */
export function stepFree(c: Crawl, dt: number, w: CrawlWorld): { crawl: Crawl; landed: boolean } {
  let vel: Vec3 = [c.vel[0], c.vel[1] - CRAWL.gravity * dt, c.vel[2]], mid = add(c.mid, scale(vel, dt));
  const went = flat(sub(mid, c.mid)), l = len(went);
  if (l > 1e-6 && (!w.stand(mid[0], mid[2]) || w.cast(c.mid, add(c.mid, scale(went, 1 + 0.3 / l))))) { mid = [c.mid[0], mid[1], c.mid[2]]; vel = [0, vel[1], 0]; }
  const was = w.floorAt(mid[0], mid[2]), floor = Number.isFinite(was) ? was : c.route.floor;
  const t = (c.spin?.t ?? 0) + dt, tilt = c.spin ? qSlerp(c.spin.from, [0, 0, 0, 1], ease(t / c.spin.sec)) : c.tilt;
  const landed = mid[1] <= floor + CRAWL.belly;
  if (landed) mid = [mid[0], floor + CRAWL.belly, mid[2]];
  const lie: Quat = landed ? [0, 0, 0, 1] : tilt;
  return { landed, crawl: { ...c, mid, vel, tilt: lie, at: sub(mid, scale(qRotate(lie, UP), CRAWL.belly)), spin: c.spin && { ...c.spin, t } } };
}

/** The push that carries him from where he hangs onto `to` (a place on the floor), or null where something is in the
 *  way or the jump is too long. `start` is how fast he leaves, upward (m/s). */
export function aimPlunge(c: Crawl, w: CrawlWorld, to: { x: number; z: number }, fastest: number, start: number): { vel: Vec3; sec: number } | null {
  const mid = crawlMid(c), floor = w.floorAt(to.x, to.z);
  if (!Number.isFinite(floor) || mid[1] - floor - CRAWL.belly < 0.3) return null;
  const sec = fallTime(mid[1], floor, start), go: Vec3 = [(to.x - mid[0]) / sec, start, (to.z - mid[2]) / sec];
  if (Math.hypot(go[0], go[2]) > fastest) return null;
  let p = mid;
  for (let i = 1; i <= 6; i++) {
    const t = sec * i / 6, q: Vec3 = [mid[0] + go[0] * t, mid[1] + start * t - CRAWL.gravity * t * t / 2, mid[2] + go[2] * t];
    if (w.cast(p, i === 6 ? [q[0], q[1] - 0.2, q[2]] : q) || (i < 6 && !w.stand(q[0], q[2]))) return null;
    p = q;
  }
  return { vel: go, sec };
}

// --- what the body needs --------------------------------------------------------------------------------------------

/** The surfaces within a limb's reach of him, all round in his own plane, after those he already knows. */
function closeBy(c: Crawl, w: CrawlWorld, known: readonly Surface[]): Surface[] {
  const mid = crawlMid(c), out = [...known];
  for (let i = 0; i < 8; i++) {
    const a = c.yaw + i * Math.PI / 4, h = w.cast(mid, add(mid, scale(qRotate(c.tilt, [Math.sin(a), 0, Math.cos(a)]), 1.15)));
    if (h && !out.some(o => dot(o.normal, h.normal) > 0.98)) out.push({ at: h.at, normal: h.normal });
  }
  return out;
}

/** His lie for motion/stalker.ts. */
export function clingOf(c: Crawl, w: CrawlWorld | null, speed = 0): Cling {
  const r = c.route, mid = crawlMid(c), onWall = c.on === 'route';
  const under: Vec3 = onWall ? add(routeFoot(r), c.slip) : mid, f = onWall ? r.floor : w?.floorAt(under[0], under[2]) ?? NaN;
  const holds: Surface[] = [];
  if (onWall && c.s < ARC + 0.9) holds.push({ at: routeFoot(r), normal: UP });
  if (onWall || Math.abs(dot(sub(c.at, r.wall), r.normal)) < 1.4) holds.push({ at: r.wall, normal: r.normal });
  if (r.ceil !== null && (!onWall || c.s > routeLength(r) - ARC - 0.9)) holds.push({ at: [c.at[0], r.ceil, c.at[2]], normal: [0, -1, 0] });
  return { at: c.at, ground: [under[0], Number.isFinite(f) ? f : r.floor, under[2]], tilt: c.tilt, yaw: c.yaw, turn: c.turn, speed,
    holds: c.on === 'free' ? [] : holds, near: w ? closeBy(c, w, holds) : holds, drop: c.on === 'free' ? Math.max(0, -c.vel[1]) : 0 };
}

/** The nearest hold met going from `from` through `to` and a little on, or `to` itself where there is none. */
export function surfacePoint(holds: readonly Surface[], from: Vec3, to: Vec3): { at: Vec3; normal: Vec3 | null } {
  const d = sub(to, from);
  let t = 1.7, normal: Vec3 | null = null;
  for (const h of holds) {
    const into = -dot(d, h.normal);
    if (into < 1e-6) continue;
    const k = dot(sub(from, h.at), h.normal) / into;
    if (k >= 0 && k < t) { t = k; normal = h.normal; }
  }
  return normal ? { at: add(from, scale(d, t)), normal } : { at: to, normal: null };
}
