// src/lab/sdf-zombie/webgpu/crawl-world.ts
//
// What a wall crawler (wall-crawl.ts) feels round him in this level: the sector map's lines, floors and ceilings or the
// room level's planes, and the solid boxes of either, each with the way it faces.
//
// `fixed` is what he may climb. Not a door's line, nor the edge of a lift or a monster closet, which move under him, nor
// a gate. A crate is fixed but too low: wall-crawl.ts feels a wall all the way up before he takes it.
import type { Aabb } from './game-level';
import type { CrawlHit, CrawlWorld } from '../wall-crawl';
import type { Vec3 } from '../types';
import type { SectorMap } from './sector-def';
import { sectorSegmentHit, type SectorHit } from './sector-ray';
import type { SectorGround } from './sector-ground';
import type { GameContext } from './game-context';
import { roomCeilingM } from './level-def';

export interface CrawlLevel {
  boxes: readonly Aabb[];
  /** Boxes that will open. */
  moving?: (box: Aabb) => boolean;
  stand(x: number, z: number): boolean;
  sectors?: { map: SectorMap; ground: SectorGround };
  /** Room levels: the ceiling over a place (none under an open sky), over a floor at 0. */
  ceilAt?(x: number, z: number): number;
}

/** Where a→b enters a box, 0..1, and the face it enters by; null where it does not, or starts inside. */
function enterBox(a: Vec3, d: Vec3, box: Aabb): { t: number; axis: 0 | 1 | 2 } | null {
  let t0 = -Infinity, t1 = 1, axis: 0 | 1 | 2 = 0;
  for (const i of [0, 1, 2] as const) {
    if (Math.abs(d[i]) < 1e-12) { if (a[i] <= box.min[i] || a[i] >= box.max[i]) return null; continue; }
    let near = (box.min[i] - a[i]) / d[i], far = (box.max[i] - a[i]) / d[i];
    if (near > far) [near, far] = [far, near];
    if (near > t0) { t0 = near; axis = i; }
    t1 = Math.min(t1, far);
    if (t0 >= t1) return null;
  }
  return t0 >= 0 ? { t: t0, axis } : null;
}

export function crawlWorldOf(level: CrawlLevel): CrawlWorld {
  const s = level.sectors, scratch: SectorHit = { t: 0, point: [0, 0, 0], kind: 'wall', line: -1, sector: -1 };
  const moves = new Set<number>([...(s?.map.lifts ?? []), ...(s?.map.closets ?? [])].map(m => m.sector));
  const lineOf = (hit: SectorHit, d: Vec3): { normal: Vec3; fixed: boolean } => {
    const l = s!.map.lines[hit.line];
    if (!l) return { normal: [0, 1, 0], fixed: false };
    const a = s!.map.vertices[l.v[0]]!, b = s!.map.vertices[l.v[1]]!, k = 1 / Math.hypot(b[0] - a[0], b[1] - a[1]);
    let normal: Vec3 = [(b[1] - a[1]) * k, 0, -(b[0] - a[0]) * k];
    if (normal[0] * d[0] + normal[2] * d[2] > 0) normal = [-normal[0], 0, -normal[2]];
    return { normal, fixed: s!.ground.doors.lineDoor[hit.line]! < 0 && !l.door && !moves.has(l.front) && !moves.has(l.back) };
  };
  return {
    stand: level.stand,
    floorAt: (x, z) => s ? s.ground.floorAt(x, z) : 0,
    cast(a, b) {
      const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      let t = Infinity, hit: Omit<CrawlHit, 'at'> | null = null;
      if (s) {
        const h = sectorSegmentHit(s.map, s.ground, a, b, scratch);
        if (h) {
          t = h.t;
          hit = h.kind === 'wall' ? { kind: 'wall', ...lineOf(h, d) }
            : { kind: h.kind, normal: [0, h.kind === 'floor' ? 1 : -1, 0], fixed: !moves.has(h.sector) };
        }
      } else if (d[1] < 0 && b[1] < 0 && a[1] >= 0) { t = a[1] / -d[1]; hit = { kind: 'floor', normal: [0, 1, 0], fixed: true }; }
      else if (d[1] > 0 && level.ceilAt) {
        const y = level.ceilAt(a[0], a[2]);
        if (a[1] <= y && b[1] > y) { t = (y - a[1]) / d[1]; hit = { kind: 'ceil', normal: [0, -1, 0], fixed: true }; }
      }
      for (const box of level.boxes) {
        const e = enterBox(a, d, box);
        if (!e || e.t >= t) continue;
        const back = d[e.axis] > 0 ? -1 : 1, normal: Vec3 = [e.axis === 0 ? back : 0, e.axis === 1 ? back : 0, e.axis === 2 ? back : 0];
        t = e.t;
        // The underside of a box is not a ceiling he trusts: a shelf, a lintel, a crate on legs.
        hit = { kind: e.axis === 1 ? (d[1] > 0 ? 'wall' : 'floor') : 'wall', normal, fixed: e.axis !== 1 && !level.moving?.(box) };
      }
      return hit && { ...hit, at: [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t] };
    },
  };
}

const worlds = new WeakMap<GameContext, CrawlWorld>();
/** This level's, made once. The boxes are read live: gates open and barrels go. */
export function crawlWorldFor(ctx: GameContext): CrawlWorld {
  let w = worlds.get(ctx);
  if (w) return w;
  const { level } = ctx.world, map = level.def?.sectors, rooms = level.rooms, tunnels = level.tunnels;
  const over = (r: { minX: number; maxX: number; minZ: number; maxZ: number }, x: number, z: number) => x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ;
  const gates = new Set(level.gateColliders(new Set()));
  w = crawlWorldOf({
    get boxes() { return ctx.world.colliders; },
    moving: box => gates.has(box),
    stand: (x, z) => ctx.world.encounterNav.canStand([x, map ? level.ground.floorAt(x, z) : 0, z]),
    ...(map ? { sectors: { map, ground: level.ground as SectorGround } } : {
      ceilAt: (x: number, z: number) => {
        const t = tunnels.find(r => over(r, x, z));
        if (t) return t.height;
        const r = rooms.find(q => over(q, x, z));
        // An open sky's is far over any he climbs to.
        return r ? roomCeilingM(r) : Infinity;
      },
    }),
  });
  worlds.set(ctx, w);
  return w;
}
