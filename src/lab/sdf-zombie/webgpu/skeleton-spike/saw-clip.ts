// src/lab/sdf-zombie/webgpu/skeleton-spike/saw-clip.ts
//
// Cuts an indexed triangle surface into two complementary meshes and finds the boundary loops to seal.
import type { Vec3 } from '../../types';
import { dot, lerp, normalize, sub } from '../../vec';

export interface CutVertex { p: Vec3; n: Vec3 }
export interface CutSurface { vertices: CutVertex[]; index: number[] }

/** Kit meshes can duplicate positions along hard edges. Weld only the cut endpoints, so the normals on
 * the original surface stay sharp and contours from separate sections never get sorted around one pivot. */
function cutContours(edges: [Vec3, Vec3][]): Vec3[][] {
  const ids = new Map<string, number>(), points: Vec3[] = [], neighbors: Set<number>[] = [];
  function id(p: Vec3): number {
    const key = p.map(x => Math.round(x * 1e6)).join('/');
    const found = ids.get(key);
    if (found !== undefined) return found;
    const i = points.length;
    points.push(p);
    neighbors.push(new Set());
    ids.set(key, i);
    return i;
  }
  for (const [a, b] of edges) {
    const i = id(a), j = id(b);
    if (i === j) continue;
    // A tangent edge on the plane bounds two kept triangles and cancels.
    if (neighbors[i]!.delete(j)) neighbors[j]!.delete(i);
    else { neighbors[i]!.add(j); neighbors[j]!.add(i); }
  }
  const loops: Vec3[][] = [];
  neighbors.forEach((next, start) => {
    while (next.size) {
      let i = start;
      const ring: Vec3[] = [];
      do {
        ring.push(points[i]!);
        const j = neighbors[i]!.values().next().value;
        if (j === undefined) break; // open surface: don't invent a chord across a gap
        neighbors[i]!.delete(j);
        neighbors[j]!.delete(i);
        i = j;
      } while (i !== start);
      if (i === start && ring.length >= 3) loops.push(ring);
    }
  });
  return loops;
}

/** Vertices are posed before the cut. A crossing edge has one intersection shared by both fragments and its
 * incident triangles, including its interpolated surface normal. Plane points belong to both halves. */
export function splitTriangleMesh(vertices: CutVertex[], index: ArrayLike<number>, point: Vec3, normal: Vec3) {
  const positive: CutSurface = { vertices: [], index: [] }, negative: CutSurface = { vertices: [], index: [] };
  const dist = vertices.map(v => {
    const d = dot(normal, sub(v.p, point));
    return Math.abs(d) < 1e-8 ? 0 : d;
  });
  if (dist.every(d => d >= 0) || dist.every(d => d <= 0)) {
    const side = dist.some(d => d < 0) ? negative : positive;
    side.vertices = vertices;
    side.index = Array.from(index);
    return { positive, negative, loops: [] as Vec3[][] };
  }

  const all = vertices.slice();
  const shared = new Map<number, number>();
  const edges: [Vec3, Vec3][] = [];
  const cuts = (a: number, b: number) => {
    const key = Math.min(a, b) * vertices.length + Math.max(a, b);
    const cached = shared.get(key);
    if (cached !== undefined) return cached;
    const v = vertices[a]!, w = vertices[b]!, t = dist[a]! / (dist[a]! - dist[b]!);
    const i = all.push({ p: lerp(v.p, w.p, t), n: normalize(lerp(v.n, w.n, t)) }) - 1;
    dist.push(0);
    shared.set(key, i);
    return i;
  };
  const emit = (out: CutSurface) => {
    const ids: number[] = [];
    const map = (i: number) => ids[i] ?? (ids[i] = out.vertices.push(all[i]!) - 1);
    return (a: number, b: number, c: number) => out.index.push(map(a), map(b), map(c));
  };
  const pos = emit(positive), neg = emit(negative);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i]!, b = index[i + 1]!, c = index[i + 2]!;
    const low = Math.min(dist[a]!, dist[b]!, dist[c]!), high = Math.max(dist[a]!, dist[b]!, dist[c]!);
    if (low > 0) { pos(a, b, c); continue; }
    if (high <= 0) { neg(a, b, c); continue; }
    const ids = [a, b, c], above: number[] = [], below: number[] = [], boundary: number[] = [];
    for (let k = 0; k < 3; k++) {
      const j = ids[k]!, next = ids[(k + 1) % 3]!;
      if (dist[j]! >= 0) above.push(j);
      if (dist[j]! <= 0) below.push(j);
      if (dist[j] === 0) boundary.push(j);
      if (dist[j]! * dist[next]! < 0) {
        const v = cuts(j, next);
        above.push(v); below.push(v); boundary.push(v);
      }
    }
    if (boundary.length === 2) edges.push([all[boundary[0]!]!.p, all[boundary[1]!]!.p]);
    for (let k = 2; k < above.length; k++) pos(above[0]!, above[k - 1]!, above[k]!);
    for (let k = 2; k < below.length; k++) neg(below[0]!, below[k - 1]!, below[k]!);
  }
  return { positive, negative, loops: cutContours(edges) };
}
