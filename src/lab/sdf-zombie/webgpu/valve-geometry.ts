// src/lab/sdf-zombie/webgpu/valve-geometry.ts
//
// A MUSCLE VALVE'S MESH DATA (game-doors.ts draws it for a door of style 'valve', sector-doors.ts runs it like any other):
// a ring of muscle across a burrow (burrow.ts) that puckers shut to a point and draws back to its rim. It is one thick,
// rounded lip swept round the doorway, as two meshes, one a side, so each is lit by its own zone. Every vertex carries where
// it stands shut and how far it travels open, and its normal both ways: the shader blends them by the door's open fraction.
//
// Pure: no three.js, no DOM.

import { burrowNoise } from './burrow';
import type { SectorDoorDef } from './sector-def';

export interface ValveMeshData {
  /** Shut, and the way to open. */
  position: number[]; travel: number[];
  normal: number[]; openNormal: number[];
  index: number[];
  /** Per vertex, 0 at the lip's edge .. 1 at the rim. */
  out: number[];
  /** Per vertex, 0 in the crease between two puckers .. 1 on top of one. */
  fold: number[];
}
type V3 = [number, number, number];

const ROUND = 180, ACROSS = 14;
/** Puckers round the lip. */
const FOLDS = 15;
/** How far the rim reaches past the doorway, into the burrow's wall (m). */
const RIM_M = 0.5;

/** Side `side`'s half of the lip: the one that faces zones[side], `sign` the way it looks along the left of a -> b. */
export function valveMesh(def: SectorDoorDef, floor: number, sign: number): ValveMeshData {
  const W = def.width, tx = (def.b[0] - def.a[0]) / W, tz = (def.b[1] - def.a[1]) / W;
  const mx = (def.a[0] + def.b[0]) / 2, mz = (def.a[1] + def.b[1]) / 2, my = floor + def.height * 0.46;
  const seed = def.a[0] * 1.7 + def.a[1], raggedAt = (a: number) => burrowNoise(Math.cos(a) * 2.1 + seed, Math.sin(a) * 2.1, 3);
  const puckerAt = (i: number) => { const a = (i / ROUND) * Math.PI * 2; return Math.cos(a * FOLDS + raggedAt(a) * 2.6); };
  const point = (i: number, j: number, open: number): V3 => {
    const a = (i / ROUND) * Math.PI * 2, r = j / ACROSS;                       // r: 0 the lip's edge, 1 the rim
    const c = Math.cos(a), s = Math.sin(a), ragged = raggedAt(a), pucker = puckerAt(i);
    const rim = [W / 2 + RIM_M, (s > 0 ? def.height * 0.54 : def.height * 0.46) + RIM_M] as const;
    // Open, the lip lies just inside the wall, and on the floor; shut, it meets in the middle.
    const lip = open ? [W / 2 * 0.97 + ragged * 0.05, s > 0 ? def.height * 0.5 + ragged * 0.05 : def.height * 0.46 + 0.05] as const : [0.02 + 0.02 * ragged, 0.03] as const;
    const twist = open ? 0 : (1 - r) ** 2 * 0.9, ct = Math.cos(a + twist), st = Math.sin(a + twist);
    const bow = open ? r : r ** 0.85;
    const u = (lip[0] + (rim[0] - lip[0]) * bow) * (open ? c : ct), v = (lip[1] + (rim[1] - lip[1]) * bow) * (open ? s : st);
    // Thickness: round at the edge, fat behind it. Shut, the folds run in to the middle; open, they bunch up at the rim.
    const round = Math.sqrt(1 - (1 - Math.min(1, r * (open ? 3.2 : 4.5))) ** 2);
    const fat = open ? 0.27 - 0.1 * r : 0.13 + 0.1 * Math.sin(Math.min(1, r * 1.3) * Math.PI);
    const ridge = open ? 0.035 * pucker * round * (1 - r) : 0.1 * (pucker - 0.35) * round * Math.exp(-r * 1.7) * Math.min(1, r * 6);
    const w = sign * (fat * round + ridge + 0.03 * burrowNoise(u * 3 + seed, v * 3, 7) * round);
    return [mx + tx * u - tz * w, my + v, mz + tz * u + tx * w];
  };
  const grid = (open: number) => {
    const P: V3[] = [], N: V3[] = [];
    for (let i = 0; i < ROUND; i++) for (let j = 0; j <= ACROSS; j++) P.push(point(i, j, open));
    const at = (i: number, j: number) => P[((i + ROUND) % ROUND) * (ACROSS + 1) + Math.max(0, Math.min(ACROSS, j))]!;
    for (let i = 0; i < ROUND; i++) for (let j = 0; j <= ACROSS; j++) {
      const a = at(i - 1, j), b = at(i + 1, j), c = at(i, j - 1), d = at(i, j + 1);
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
      const n: V3 = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
      const l = Math.hypot(...n) || 1, k = (n[0] * -tz + n[2] * tx) * sign < 0 && j > 1 ? -1 / l : j > 1 ? 1 / l : 0;
      // The edge itself looks along the doorway's own line to its middle, and out to this side.
      if (k) N.push([n[0] * k, n[1] * k, n[2] * k]);
      else {
        const p = at(i, j), x = mx - p[0], y = my - p[1], z = mz - p[2], q = Math.hypot(x, y, z) || 1, out = 0.5 + 0.5 * j;
        const e: V3 = [x / q - tz * sign * out, y / q, z / q + tx * sign * out], m = Math.hypot(...e) || 1;
        N.push([e[0] / m, e[1] / m, e[2] / m]);
      }
    }
    return { P, N };
  };
  const shut = grid(0), open = grid(1), m: ValveMeshData = { position: [], travel: [], normal: [], openNormal: [], index: [], out: [], fold: [] };
  shut.P.forEach((p, v) => {
    const q = open.P[v]!;
    m.position.push(...p); m.travel.push(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    m.normal.push(...shut.N[v]!); m.openNormal.push(...open.N[v]!);
    m.out.push((v % (ACROSS + 1)) / ACROSS);
    m.fold.push(0.5 + 0.5 * puckerAt(Math.floor(v / (ACROSS + 1))));
  });
  for (let i = 0; i < ROUND; i++) for (let j = 0; j < ACROSS; j++) {
    const a = i * (ACROSS + 1) + j, b = ((i + 1) % ROUND) * (ACROSS + 1) + j;
    // Counter-clockwise from the side it looks to.
    m.index.push(...(sign > 0 ? [a, a + 1, b + 1, a, b + 1, b] : [a, b + 1, a + 1, a, b, b + 1]));
  }
  return m;
}
