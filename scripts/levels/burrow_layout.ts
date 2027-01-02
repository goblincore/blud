// scripts/levels/burrow_layout.ts
//
// Lays out a burrow level (src/lab/sdf-zombie/webgpu/burrow.ts): from one path, the slice sectors bodies meet, the valves'
// doorways, the lamps and their sacs. burrow_level.ts writes the file. Pure: no Node, no DOM.

import { BURROW_BULGE_M, burrowAt, burrowCut, burrowSamples, type BurrowPoint } from '../../src/lab/sdf-zombie/webgpu/burrow';

interface Mood { to: number; light: number; tint: [number, number, number] }
interface Plan {
  id: string; name: string;
  /** x, z, half width, height, floor, membrane. */
  path: [number, number, number, number, number, number][];
  ring: { every: number; deep: number };
  /** Path points a valve stands at. */
  valves: number[];
  /** Arc length each light mood runs to. */
  moods: Mood[];
  /** Lamp sacs: arc length, across (-1..1 of the width), up (share of the height), radius, colour, power. */
  lamps: [number, number, number, number, [number, number, number], number][];
  /** Arc length, across, kind. */
  cast: [number, number, string][];
  health: number[];
}

const AMBER: [number, number, number] = [1, 0.52, 0.2], RED: [number, number, number] = [1, 0.2, 0.12], BILE: [number, number, number] = [0.72, 0.86, 0.22];

/** The test tunnel: a tight gullet, a valve, one bright chamber of thin skin, a valve, a winding gut. */
export const GULLET: Plan = {
  id: 'gullet-test', name: 'The Gullet (test tunnel)',
  path: [[0, 2.2, 1.35, 2.35, 0, 0], [0, -2, 1.4, 2.5, 0, 0], [0.9, -6, 1.2, 2.35, -0.3, 0], [3, -9.6, 1.45, 2.55, -0.65, 0.1], [3.9, -13.2, 1.2, 2.35, -0.95, 0], [3.8, -15.6, 1.25, 2.4, -1.05, 0],
    [3.4, -17.4, 1.45, 2.5, -1.1, 0.3], [2, -21.6, 3.1, 3.3, -1.2, 1], [-1.8, -24.9, 2.8, 3.1, -1.2, 1], [-5.6, -26.4, 1.45, 2.5, -1.15, 0.3], [-7.5, -26.8, 1.25, 2.4, -1.1, 0],
    [-10.6, -26.6, 1.3, 2.4, -1, 0], [-13.8, -24.4, 1.15, 2.3, -0.8, 0], [-14.8, -20.6, 1.4, 2.6, -0.6, 0.15], [-13.4, -16.8, 1.15, 2.3, -0.4, 0], [-9.8, -15, 1.9, 2.7, -0.3, 0.5], [-7, -15, 1.5, 2.5, -0.3, 0.3]],
  ring: { every: 0.78, deep: 0.17 },
  valves: [5, 10],
  moods: [{ to: 17.2, light: 0.24, tint: [1.35, 0.62, 0.5] }, { to: 32.3, light: 0.68, tint: [1.5, 0.92, 0.62] }, { to: 999, light: 0.2, tint: [0.98, 0.82, 0.45] }],
  lamps: [[3.2, 0.35, 0.86, 0.15, AMBER, 9], [9.4, -0.4, 0.84, 0.13, RED, 10], [15, 0.3, 0.86, 0.14, AMBER, 6],
    [21.6, -0.45, 0.86, 0.22, AMBER, 21], [25.4, 0.5, 0.84, 0.2, AMBER, 21], [28.8, -0.3, 0.88, 0.17, AMBER, 13],
    [36, 0.3, 0.85, 0.14, BILE, 8], [42.2, -0.3, 0.86, 0.14, BILE, 8], [50, 0, 0.86, 0.2, RED, 14]],
  cast: [[10.5, 0, 'homunculus'], [22.5, -0.4, 'imp'], [26, 0.4, 'imp'], [24.2, 0, 'teratoma'], [39, 0, 'homunculus'], [46.5, 0, 'imp'], [50.5, 0.2, 'imp']],
  health: [28, 44],
};

const DOOR_DEPTH = 0.4, DOOR_HALF = 0.95, SLICE_M = 1.1, r3 = (v: number) => Math.round(v * 1e4) / 1e4;

export function burrowLevel(plan: Plan): Record<string, unknown> {
  const path: BurrowPoint[] = plan.path.map(([x, z, half, height, floor, skin]) => ({ x, z, half, height, floor, skin }));
  const samples = burrowSamples(path), length = samples[samples.length - 1]!.s;
  const near = (x: number, z: number) => samples.reduce((a, p) => ((p.x - x) ** 2 + (p.z - z) ** 2 < (a.x - x) ** 2 + (a.z - z) ** 2 ? p : a)).s;
  const valves = plan.valves.map(i => r3(near(path[i]!.x, path[i]!.z)));
  // Cuts: even slices between the doorways' two faces.
  const stops = [0.45, ...valves.flatMap(v => [r3(v - DOOR_DEPTH / 2), r3(v + DOOR_DEPTH / 2)]), r3(length - 0.45)], cuts: number[] = [];
  stops.forEach((a, i) => {
    cuts.push(a);
    const b = stops[i + 1];
    if (b === undefined || i % 2 === 1) return;
    const n = Math.round((b - a) / SLICE_M);
    for (let k = 1; k < n; k++) cuts.push(r3(a + ((b - a) * k) / n));
  });
  const vertices: [number, number][] = [], lines: Record<string, unknown>[] = [], sectors: Record<string, unknown>[] = [], doors: Record<string, unknown>[] = [];
  const vert = (p: readonly [number, number]) => vertices.push([r3(p[0]), r3(p[1])]) - 1;
  // Each cut: its left and right corners, and at a doorway's face the jambs between them.
  const isDoor = (i: number) => valves.some(v => Math.abs((cuts[i]! + cuts[i + 1]!) / 2 - v) < 0.01);
  const rows = cuts.map((s, i) => {
    const v = valves.find(q => Math.abs(Math.abs(s - q) - DOOR_DEPTH / 2) < 0.01);
    if (v === undefined) { const [l, r] = burrowCut(samples, s); return { l: vert(l), r: vert(r), jl: -1, jr: -1, i }; }
    // Both faces stand square to the path at the valve's own middle, so the doorway is a true box.
    const p = burrowAt(samples, v), t = s - v, at = (w: number): [number, number] => [p.x + p.tx * t - p.tz * w, p.z + p.tz * t + p.tx * w], full = p.half - BURROW_BULGE_M + 0.04;
    return { l: vert(at(full)), r: vert(at(-full)), jl: vert(at(DOOR_HALF)), jr: vert(at(-DOOR_HALF)), i };
  });
  const wall = (a: number, b: number, front: number, back?: number) => lines.push(back === undefined ? { v: [a, b], front } : { v: [a, b], front, back }) - 1;
  const faces = new Map<number, number>();
  let zone = 0;
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = rows[i]!, b = rows[i + 1]!, mid = burrowAt(samples, (cuts[i]! + cuts[i + 1]!) / 2), door = isDoor(i), mood = plan.moods.find(m => mid.s < m.to)!;
    sectors.push({ floor: r3(mid.floor), ceil: r3(mid.floor + mid.height), light: mood.light, tint: mood.tint, zone, materials: { floor: 'paint-gut-silt', ceil: 'paint-gut-lining', wall: 'paint-gut-lining' } });
    // The path runs a to b with its left at +w: a sector lies left of its lines, so round it goes right side first.
    const [al, ar] = door ? [a.jl, a.jr] : [a.l, a.r], [bl, br] = door ? [b.jl, b.jr] : [b.l, b.r];
    wall(ar, br, i); wall(bl, al, i);
    if (i === 0) wall(al, ar, i);
    if (i === cuts.length - 2) wall(br, bl, i);
    else {
      const doorNext = isDoor(i + 1);
      if (!door && !doorNext) wall(br, bl, i, i + 1);
      else {
        const room = door ? i + 1 : i;
        faces.set(i, wall(b.jr, b.jl, i, i + 1));
        // The jambs: the room's own wall either side of the doorway.
        if (door) { wall(b.l, b.jl, room); wall(b.jr, b.r, room); } else { wall(b.r, b.jr, room); wall(b.jl, b.l, room); }
      }
    }
    if (door) zone++;
  }
  valves.forEach((v, k) => {
    const sector = cuts.findIndex((c, i) => i < cuts.length - 1 && Math.abs((c + cuts[i + 1]!) / 2 - v) < 0.01), a = rows[sector]!, b = rows[sector + 1]!;
    const mid = (p: number, q: number) => [0, 1].map(c => (vertices[p]![c]! + vertices[q]![c]!) / 2);
    const A = mid(a.jl, b.jl), B = mid(a.jr, b.jr), s = sectors[sector]! as { floor: number; ceil: number };
    doors.push({ id: `valve-${k + 1}`, sector, faces: [faces.get(sector - 1)!, faces.get(sector)!], a: A.map(r3), b: B.map(r3), width: r3(Math.hypot(A[0]! - B[0]!, A[1]! - B[1]!)),
      depth: DOOR_DEPTH, height: r3(Math.min(2.3, s.ceil - s.floor)), zones: [k, k + 1], style: 'valve', speed: 1.9, wait: 2.5 });
  });
  const stand = (s: number, across = 0): [number, number, number] => {
    const p = burrowAt(samples, s), w = across * (p.half - 0.75), i = Math.max(0, Math.min(cuts.length - 2, cuts.findIndex(c => c > s) - 1));
    return [r3(p.x - p.tz * w), (sectors[i] as { floor: number }).floor, r3(p.z + p.tx * w)];
  };
  const sacs = plan.lamps.map(([s, across, up, r]) => { const p = burrowAt(samples, s), w = across * (p.half - r); return { at: [r3(p.x - p.tz * w), r3(p.floor + p.height * up), r3(p.z + p.tx * w)], r }; });
  const end = burrowAt(samples, length - 1.3), first = burrowAt(samples, 1.6);
  return {
    version: 1, id: plan.id, name: plan.name, geometry: 'sectors', ammo: 'infinite', loadout: ['melee', 'shotgun'],
    vertices, sectors, lines, doors,
    burrow: { path, ring: plan.ring, first: 0, cuts, valves, sacs },
    start: { pos: stand(1.6), yaw: r3(Math.atan2(first.tx, -first.tz)) },
    // The light hangs under its sac, so the sac does not shade it.
    lights: plan.lamps.map(([, , , r, color, power], i) => { const at = sacs[i]!.at; return { pos: [at[0], r3(at[1]! - r - 0.38), at[2]], color, power, fixture: 'none', mood: 'glow' }; }),
    spawns: plan.cast.map(([s, across, kind], i) => ({ id: `m${i}`, kind, pos: stand(s, across), yaw: 0 })),
    pickups: plan.health.map((s, i) => ({ id: `health-${i}`, item: 'health', pos: stand(s, 0.5) })),
    triggers: [{ id: 'exit', event: 'level.end', once: true, min: [r3(end.x - 0.7), r3(end.floor - 0.3), r3(end.z - 0.7)], max: [r3(end.x + 0.7), r3(end.floor + 1.8), r3(end.z + 0.7)] }],
    completeOn: 'level.end', fog: { near: 4, far: 26, color: [0.012, 0.003, 0.002] },
  };
}
