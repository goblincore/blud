// src/lab/sdf-zombie/webgpu/burrow.ts
//
// BURROWS (owner, 2027-01-02: levels may be organic, "tubular or uneven cave tubes", as long as they stay claustrophobic):
// a round, folded tunnel described by a path, and the skin drawn for it. One description makes both halves:
//
//   - what bodies and shots meet: plain sectors, a ribbon cut in slices along the path (burrowSlices; written into the
//     level file by scripts/levels/burrow_level.ts), so collision, navigation and sight know nothing new;
//   - what is seen: the surface of a distance field round the same path (createBurrow), meshed once at load
//     (burrowMesh, surface nets), instead of the slices' flat floors, walls and ceilings.
//
// The skin bulges up to about 0.3 m beyond the slices at chest height and meets their floor, so a body never pokes through it and
// a bullet mark (game-damage-marks.ts looks 0.3 m past the hit) still finds it.
//
// Pure: no three.js, no DOM.

import type { XZ } from './sector-def';

/** One point of the path: x, z, half the width and the height of the hollow, its floor, and how much of the skin is thin lit
 *  membrane (0 lining .. 1). */
export interface BurrowPoint { x: number; z: number; half: number; height: number; floor: number; skin: number }
/** A swelling in the skin that glows: a lamp's body. */
export interface BurrowSac { at: readonly [number, number, number]; r: number }
export interface BurrowDef {
  /** The path, ends included; smoothed between its points. */
  path: readonly BurrowPoint[];
  /** Rings of muscle: metres between them, and how far they stand in. */
  ring: { every: number; deep: number };
  /** The first slice sector: slice i is sector `first + i`, in path order. */
  first: number;
  /** Arc lengths the slices are cut at, ends included. */
  cuts: readonly number[];
  /** Arc lengths of the valves' middles: the skin of each side goes to its own zone, and is still and smooth there. */
  valves: readonly number[];
  sacs: readonly BurrowSac[];
}

/** The level file's `burrow`, checked; null (with `errors` added to) when it is wrong. */
export function parseBurrow(raw: unknown, sectors: number, errors: string[]): BurrowDef | null {
  const before = errors.length, o = (raw ?? {}) as Record<string, unknown>;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const rising = (v: unknown, k: string, least: number): number[] => Array.isArray(v) && v.length >= least && v.every(num) && v.every((x, i) => i === 0 || x > v[i - 1]!)
    ? v as number[] : (errors.push(`burrow.${k}: at least ${least} rising numbers`), []);
  for (const k of Object.keys(o)) if (!['path', 'ring', 'first', 'cuts', 'valves', 'sacs'].includes(k)) errors.push(`burrow: unknown key ${k}`);
  const path = Array.isArray(o.path) && o.path.length >= 2 ? o.path as Record<string, unknown>[] : (errors.push('burrow.path: at least two points'), []);
  path.forEach((p, i) => { for (const k of ['x', 'z', 'half', 'height', 'floor', 'skin']) if (!num(p?.[k])) errors.push(`burrow.path[${i}].${k}: expected a number`); });
  const ring = (o.ring ?? {}) as Record<string, unknown>;
  if (!num(ring.every) || ring.every <= 0 || !num(ring.deep)) errors.push('burrow.ring: every > 0 and deep');
  const cuts = rising(o.cuts, 'cuts', 2), valves = rising(o.valves, 'valves', 0);
  if (!Number.isInteger(o.first) || (o.first as number) < 0 || (o.first as number) + cuts.length - 1 > sectors) errors.push('burrow.first: its slices must be sectors of the level');
  const sacs = Array.isArray(o.sacs) ? o.sacs as Record<string, unknown>[] : (errors.push('burrow.sacs: expected an array'), []);
  sacs.forEach((q, i) => { if (!Array.isArray(q?.at) || q.at.length !== 3 || !q.at.every(num) || !num(q.r) || q.r <= 0) errors.push(`burrow.sacs[${i}]: at [x, y, z] and r > 0`); });
  return errors.length > before ? null : o as unknown as BurrowDef;
}

/** Path samples this far apart (m). */
const STEP_M = 0.2;
/** How much narrower than the hollow the slices are, each side: the wall's bulge (m). */
export const BURROW_BULGE_M = 0.2;
/** Where the hollow is widest, as a share of its height: under the middle, so the floor comes out flat and broad. */
const BELLY = 0.42;
/** How softly the floor turns into the wall (m). */
const FLOOR_BLEND_M = 0.34;
/** The folds, lumps and rings together never move the skin further than this (m). */
const FOLDS_MAX_M = 0.7;
/** No rings this close to a valve. */
const VALVE_CALM_M = 0.5;

export interface BurrowSample extends BurrowPoint { s: number; tx: number; tz: number }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (a: number, b: number, v: number) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Smooth minimum of two distances, rounding their meeting over `k`. */
const smin = (a: number, b: number, k: number) => { const h = Math.max(0, k - Math.abs(a - b)) / k; return Math.min(a, b) - h * h * k * 0.25; };

/** The path smoothed (centripetal enough for evenly spread points: Catmull-Rom) and walked in even steps. */
export function burrowSamples(path: readonly BurrowPoint[]): BurrowSample[] {
  const KEYS = ['x', 'z', 'half', 'height', 'floor', 'skin'] as const;
  const at = (i: number) => path[Math.max(0, Math.min(path.length - 1, i))]!;
  const fine: BurrowPoint[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const n = Math.max(2, Math.ceil(Math.hypot(at(i + 1).x - at(i).x, at(i + 1).z - at(i).z) / 0.05));
    for (let k = i ? 1 : 0; k <= n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t, q = {} as Record<typeof KEYS[number], number>;
      for (const key of KEYS) {
        const a = at(i - 1)[key], b = at(i)[key], c = at(i + 1)[key], d = at(i + 2)[key];
        // Sizes ease from point to point (a spline would overshoot a width); the line itself is the spline.
        q[key] = key === 'x' || key === 'z' ? 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3) : lerp(b, c, ease(0, 1, t));
      }
      fine.push(q);
    }
  }
  const run = [0];
  for (let i = 1; i < fine.length; i++) run.push(run[i - 1]! + Math.hypot(fine[i]!.x - fine[i - 1]!.x, fine[i]!.z - fine[i - 1]!.z));
  const length = run[run.length - 1]!, n = Math.max(1, Math.round(length / STEP_M)), out: BurrowSample[] = [];
  for (let i = 0, j = 0; i <= n; i++) {
    const s = (length * i) / n;
    while (j < fine.length - 2 && run[j + 1]! < s) j++;
    const f = clamp01((s - run[j]!) / Math.max(1e-9, run[j + 1]! - run[j]!)), a = fine[j]!, b = fine[j + 1]!, q = {} as Record<typeof KEYS[number], number>;
    for (const key of KEYS) q[key] = lerp(a[key], b[key], f);
    out.push({ ...q, s, tx: 0, tz: 1 });
  }
  out.forEach((p, i) => {
    const a = out[Math.max(0, i - 1)]!, b = out[Math.min(out.length - 1, i + 1)]!, l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    p.tx = (b.x - a.x) / l; p.tz = (b.z - a.z) / l;
  });
  return out;
}

/** The path at arc length s. */
export function burrowAt(samples: readonly BurrowSample[], s: number): BurrowSample {
  const length = samples[samples.length - 1]!.s, f = (clamp01(s / length) * (samples.length - 1)), i = Math.min(samples.length - 2, Math.floor(f)), t = f - i;
  const a = samples[i]!, b = samples[i + 1]!, out = { ...a };
  for (const k of Object.keys(out) as (keyof BurrowSample)[]) out[k] = lerp(a[k], b[k], t);
  const l = Math.hypot(out.tx, out.tz) || 1;
  out.tx /= l; out.tz /= l;
  return out;
}

/** The two ends of the cut across the path at s, where bodies stop: left, right (left of the way the path runs: -tz, tx). */
export function burrowCut(samples: readonly BurrowSample[], s: number, half?: number): [XZ, XZ] {
  const p = burrowAt(samples, s), w = half ?? p.half - BURROW_BULGE_M;
  return [[p.x - p.tz * w, p.z + p.tx * w], [p.x + p.tz * w, p.z - p.tx * w]];
}

// --- noise (value noise on a hashed lattice, smooth, -1..1) ---
const hash = (x: number, y: number, z: number) => {
  let h = (Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 0x5bd1e995)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
};
export function burrowNoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const f = (v: number) => v * v * v * (v * (v * 6 - 15) + 10), u = f(x - xi), v = f(y - yi), w = f(z - zi);
  const e = (k: number) => lerp(lerp(hash(xi, yi, zi + k), hash(xi + 1, yi, zi + k), u), lerp(hash(xi, yi + 1, zi + k), hash(xi + 1, yi + 1, zi + k), u), v);
  return lerp(e(0), e(1), w);
}

export interface BurrowProbe { /** Metres to the skin, positive in the hollow. */ d: number; s: number; /** Height over the floor there. */ up: number; skin: number; sac: number }
export interface Burrow {
  readonly def: BurrowDef;
  readonly samples: readonly BurrowSample[];
  readonly length: number;
  /** The hollow without its folds (cheap): a bound to skip empty space with. */
  plain(x: number, y: number, z: number): number;
  /** The whole field. `out` is reused. */
  at(x: number, y: number, z: number, out: BurrowProbe): BurrowProbe;
}

export function createBurrow(def: BurrowDef): Burrow {
  const samples = burrowSamples(def.path), n = samples.length, length = samples[n - 1]!.s;
  const here = { s: 0, side: 0, past: 0, half: 0, height: 0, floor: 0, skin: 0 };
  /** The nearest point of the path, and where (x, z) lies across and past it. */
  let lastX = NaN, lastZ = NaN;
  const foot = (x: number, z: number) => {
    if (x === lastX && z === lastZ) return;                    // a column of the mesh's grid asks for the same one each time
    lastX = x; lastZ = z;
    let best = Infinity, bi = 0;
    for (let i = 0; i < n; i += 4) { const p = samples[i]!, d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; bi = i; } }
    for (let i = Math.max(0, bi - 4), e = Math.min(n - 1, bi + 4); i <= e; i++) { const p = samples[i]!, d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < best) { best = d; bi = i; } }
    const i = Math.min(n - 2, Math.max(0, bi - ((x - samples[bi]!.x) * samples[bi]!.tx + (z - samples[bi]!.z) * samples[bi]!.tz < 0 ? 1 : 0)));
    const a = samples[i]!, b = samples[i + 1]!, ex = b.x - a.x, ez = b.z - a.z, l2 = ex * ex + ez * ez;
    const raw = ((x - a.x) * ex + (z - a.z) * ez) / l2, t = clamp01(raw), l = Math.sqrt(l2);
    here.s = lerp(a.s, b.s, t);
    here.past = raw < 0 && i === 0 ? -raw * l : raw > 1 && i === n - 2 ? (raw - 1) * l : 0;
    const qx = x - a.x - ex * t, qz = z - a.z - ez * t;
    // Signed across the path; on a bend's outside the nearest point is a corner, so the distance itself is the width.
    here.side = Math.sign(-qx * ez + qz * ex) * Math.sqrt(Math.max(0, qx * qx + qz * qz - here.past * here.past));
    here.half = lerp(a.half, b.half, t); here.height = lerp(a.height, b.height, t); here.floor = lerp(a.floor, b.floor, t); here.skin = lerp(a.skin, b.skin, t);
  };
  const hollow = (y: number) => {
    const lo = BELLY * here.height, hi = here.height - lo, v = y - here.floor - lo, ry = v > 0 ? hi : lo * 1.42;
    const k = Math.hypot(here.side / here.half, v / ry, here.past / Math.min(here.half, 1.1));
    // The ellipsoid's distance, by its gradient: near enough a true one close to the skin, where it counts.
    const g = k < 1e-6 ? 1 / Math.min(here.half, ry) : Math.hypot(here.side / (here.half * here.half), v / (ry * ry), here.past / Math.min(here.half, 1.1) ** 2) / k;
    return smin((1 - k) / g, y - here.floor, FLOOR_BLEND_M);
  };
  const { every, deep } = def.ring;
  return {
    def, samples, length,
    plain(x, y, z) { foot(x, z); return hollow(y); },
    at(x, y, z, out) {
      foot(x, z);
      let d = hollow(y);
      const s = here.s, up = y - here.floor;
      let calm = 1;
      for (const v of def.valves) calm = Math.min(calm, ease(VALVE_CALM_M * 0.4, VALVE_CALM_M * 1.8, Math.abs(s - v)));
      const ends = Math.min(1, ease(0, 1.2, s), ease(0, 1.2, length - s));
      // Rings of muscle: broad swells with tight creases between, no two alike, leaning and breaking up round the tube.
      const wander = burrowNoise(x * 0.45, y * 0.5, z * 0.45) * 0.42 + burrowNoise(x * 1.3 + 9, y * 1.3, z * 1.3) * 0.13;
      const turn = s / every + wander, cell = Math.floor(turn), f = turn - cell, swell = 1 - Math.abs(2 * f - 1) ** 2.6;
      const size = 0.55 + 0.45 * hash(cell, 3, 7);
      const aloft = ease(0.06, 0.75, up);
      d -= swell * deep * size * calm * ends * aloft * (1 - 0.55 * here.skin);
      // Long soft folds in wide, thin-skinned places, lumps everywhere, and the floor's own low swell.
      const fold = burrowNoise(here.side * 0.5 + 3, y * 0.28, s * 0.32);
      d -= here.skin * 0.2 * (1 - Math.abs(fold) * 2.4) * aloft * calm;
      d -= (burrowNoise(x * 0.8, y * 0.8 + 5, z * 0.8) * 0.13 + burrowNoise(x * 2.3, y * 2.3, z * 2.3 + 4) * 0.045) * lerp(0.3, 1, aloft) * lerp(0.25, 1, calm);
      let sac = 0;
      for (const q of def.sacs) {
        const r = Math.hypot(x - q.at[0], y - q.at[1], z - q.at[2]);
        if (r > q.r * 3) continue;
        d = smin(d, r - q.r, q.r * 0.9);
        sac = Math.max(sac, 1 - ease(q.r * 0.95, q.r * 1.5, r));
      }
      out.d = d; out.s = s; out.up = up; out.skin = here.skin; out.sac = sac;
      return out;
    },
  };
}

/** One zone's skin. */
export interface BurrowMesh {
  position: number[]; normal: number[]; index: number[];
  /** Per vertex: the slice's sector, arc length, how open the spot is (0 deep in a crease .. 1), membrane, floor (1 on it), sac. */
  data: number[];
}
export const BURROW_STRIDE = 6;

/** The skin, one mesh a stretch between valves. `cell`: the grid's size (m), about the finest fold it keeps. */
export function burrowMesh(b: Burrow, cell = 0.12): BurrowMesh[] {
  const probe: BurrowProbe = { d: 0, s: 0, up: 0, skin: 0, sac: 0 };
  const pad = 0.5, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of b.samples) {
    const r = p.half + pad;
    for (const [k, v, w] of [[0, p.x, r], [2, p.z, r]] as const) { lo[k] = Math.min(lo[k]!, v - w); hi[k] = Math.max(hi[k]!, v + w); }
    lo[1] = Math.min(lo[1]!, p.floor - pad); hi[1] = Math.max(hi[1]!, p.floor + p.height + pad);
  }
  const [nx, ny, nz] = [0, 1, 2].map(k => Math.ceil((hi[k]! - lo[k]!) / cell) + 1) as [number, number, number];
  const value = new Float32Array(nx * ny * nz).fill(-1), at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  // Blocks the skin cannot reach are left solid (-1) or hollow (+1): only their sign matters.
  const B = 6, reach = cell * B * 0.87 + 0.6;
  for (let k0 = 0; k0 < nz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < nx; i0 += B) {
    const m = b.plain(lo[0]! + (i0 + B / 2) * cell, lo[1]! + (j0 + B / 2) * cell, lo[2]! + (k0 + B / 2) * cell);
    const far = m < -reach ? -1 : 0;
    if (far) continue;
    for (let k = k0; k < Math.min(nz, k0 + B); k++) for (let i = i0; i < Math.min(nx, i0 + B); i++) for (let j = j0; j < Math.min(ny, j0 + B); j++) {
      const x = lo[0]! + i * cell, y = lo[1]! + j * cell, z = lo[2]! + k * cell, rough = b.plain(x, y, z);
      // Further off than any fold or sac can move the skin, only the sign matters.
      value[at(i, j, k)] = Math.abs(rough) > FOLDS_MAX_M && !(rough > 0 && b.def.sacs.some(q => Math.hypot(x - q.at[0], y - q.at[1], z - q.at[2]) < q.r * 3)) ? rough : b.at(x, y, z, probe).d;
    }
  }
  // Surface nets: one vertex a crossed cell, at the mean of its edges' crossings; one quad a crossed edge.
  const vert = new Int32Array(nx * ny * nz).fill(-1), P: number[] = [];
  const EDGES: [number, number, number, number, number, number][] = [];
  for (let a = 0; a < 2; a++) for (let c = 0; c < 2; c++) EDGES.push([0, a, c, 1, a, c], [a, 0, c, a, 1, c], [a, c, 0, a, c, 1]);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [ax, ay, az, bx, by, bz] of EDGES) {
      const va = value[at(i + ax, j + ay, k + az)]!, vb = value[at(i + bx, j + by, k + bz)]!;
      if (va > 0 === vb > 0) continue;
      const t = va / (va - vb);
      sx += ax + (bx - ax) * t; sy += ay + (by - ay) * t; sz += az + (bz - az) * t; n++;
    }
    if (!n) continue;
    vert[at(i, j, k)] = P.length / 3;
    P.push(lo[0]! + (i + sx / n) * cell, lo[1]! + (j + sy / n) * cell, lo[2]! + (k + sz / n) * cell);
  }
  const count = P.length / 3, N = new Float32Array(P.length), D = new Float32Array(count * BURROW_STRIDE), zone = new Uint8Array(count);
  const e = cell * 0.5, cuts = b.def.cuts;
  for (let v = 0; v < count; v++) {
    let x = P[3 * v]!, y = P[3 * v + 1]!, z = P[3 * v + 2]!;
    const grad = () => {
      const g = [0, 0, 0];
      for (let a = 0; a < 3; a++) {
        const o = [x, y, z]; o[a]! += e; const p = b.at(o[0]!, o[1]!, o[2]!, probe).d; o[a]! -= 2 * e;
        g[a] = p - b.at(o[0]!, o[1]!, o[2]!, probe).d;
      }
      const l = Math.hypot(g[0]!, g[1]!, g[2]!) || 1;
      return g.map(c => c / l) as [number, number, number];
    };
    const n = grad();
    // Slid onto the field itself: the nets leave a faint grid in smooth places.
    const off = Math.max(-cell / 2, Math.min(cell / 2, b.at(x, y, z, probe).d));
    x -= n[0] * off; y -= n[1] * off; z -= n[2] * off;
    P[3 * v] = x; P[3 * v + 1] = y; P[3 * v + 2] = z;
    N[3 * v] = n[0]; N[3 * v + 1] = n[1]; N[3 * v + 2] = n[2];
    const open = clamp01(b.at(x + n[0] * 0.28, y + n[1] * 0.28, z + n[2] * 0.28, probe).d / 0.28);
    b.at(x, y, z, probe);
    let slice = 0;
    while (slice < cuts.length - 2 && probe.s >= cuts[slice + 1]!) slice++;
    D.set([b.def.first + slice, probe.s, open * open, probe.skin, (1 - ease(0.02, 0.42, probe.up)) * ease(0.1, 0.7, n[1]), probe.sac], v * BURROW_STRIDE);
    while (zone[v]! < b.def.valves.length && probe.s >= b.def.valves[zone[v]!]!) zone[v]!++;
  }
  const out: BurrowMesh[] = Array.from({ length: b.def.valves.length + 1 }, () => ({ position: [], normal: [], index: [], data: [] }));
  const remap = out.map(() => new Map<number, number>());
  const quad = (q: readonly number[], flip: boolean) => {
    if (q.some(v => v < 0)) return;
    const z = Math.min(...q.map(v => zone[v]!)), m = out[z]!, map = remap[z]!;
    const id = q.map(v => {
      let w = map.get(v);
      if (w === undefined) {
        map.set(v, (w = m.position.length / 3));
        m.position.push(P[3 * v]!, P[3 * v + 1]!, P[3 * v + 2]!); m.normal.push(N[3 * v]!, N[3 * v + 1]!, N[3 * v + 2]!);
        m.data.push(...D.subarray(v * BURROW_STRIDE, (v + 1) * BURROW_STRIDE));
      }
      return w;
    });
    m.index.push(...(flip ? [id[0]!, id[2]!, id[1]!, id[0]!, id[3]!, id[2]!] : [id[0]!, id[1]!, id[2]!, id[0]!, id[2]!, id[3]!]));
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const v = value[at(i, j, k)]! > 0;
    // Counter-clockwise seen from the hollow.
    if (v !== value[at(i + 1, j, k)]! > 0) quad([vert[at(i, j - 1, k - 1)]!, vert[at(i, j, k - 1)]!, vert[at(i, j, k)]!, vert[at(i, j - 1, k)]!], v);
    if (v !== value[at(i, j + 1, k)]! > 0) quad([vert[at(i - 1, j, k - 1)]!, vert[at(i - 1, j, k)]!, vert[at(i, j, k)]!, vert[at(i, j, k - 1)]!], v);
    if (v !== value[at(i, j, k + 1)]! > 0) quad([vert[at(i - 1, j - 1, k)]!, vert[at(i, j - 1, k)]!, vert[at(i, j, k)]!, vert[at(i - 1, j, k)]!], v);
  }
  return out;
}
