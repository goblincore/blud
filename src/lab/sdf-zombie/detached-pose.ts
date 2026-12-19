// src/lab/sdf-zombie/detached-pose.ts
//
// Places a severed chunk against the last visible posed body so a limb leaves from where it was drawn.

import type { BuildResult } from './build-body';
import type { ChunkGroup } from './sever';
import type { Primitive, Vec3 } from './types';
import { add, len, normalize, qRotate, scale, sub } from './vec';
import { segmentQuat } from './rig-frames';
import { applyRigidYaw, fitRestToPose } from './webgpu/game-weapon';

/** Place a sever result against the last visible pose, before replacing the body. */
export function posedDetachedChunk(rest: BuildResult, posed: BuildResult, chunk: ChunkGroup, yaw = 0, legacyYaw = false): ChunkGroup {
  const indices = chunk.sourceIndices ?? chunk.prims.map(p => rest.prims.indexOf(p));
  // A piece prim may be only PART of its source (ChunkGroup.sourceSpans: the far half of a prim the saw crossed):
  // it sits on that part of the posed prim, not on all of it.
  const part = (q: Primitive, n: number): { a: Vec3; b: Vec3 } => {
    const [t0, t1] = chunk.sourceSpans?.[n] ?? [0, 1];
    return { a: add(q.a, scale(sub(q.b, q.a), t0)), b: add(q.a, scale(sub(q.b, q.a), t1)) };
  };
  const restPts: Vec3[] = [], posedPts: Vec3[] = [];
  for (const [n, i] of indices.entries()) {
    const p = chunk.prims[n]!, q = posed.prims[i];
    if (!q) continue;
    const v = part(q, n);
    restPts.push(p.a, p.b); posedPts.push(v.a, v.b);
  }
  const fit = fitRestToPose(restPts, posedPts);
  const fallback = (p: Vec3) => applyRigidYaw(fit, p);
  if (legacyYaw) return {
    ...chunk, origin: fallback(chunk.origin), tornAt: chunk.tornAt.map(fallback),
    prims: chunk.prims.map(p => ({ ...p, a: fallback(p.a), b: fallback(p.b) })),
    bones: chunk.bones.map(p => ({ ...p, a: fallback(p.a), b: fallback(p.b) })),
  };
  // Flesh takes the exact visible endpoints, including raised arms. Partial
  // bone pieces use their source segment's full 3D transform, not a body yaw.
  const prims = chunk.prims.map((p, n) => {
    const visible = posed.prims[indices[n]!];
    if (!visible) return { ...p, a: fallback(p.a), b: fallback(p.b) };
    // A part takes its own shape (the radius at the cut, no bend) and the posed prim's frame.
    return chunk.sourceSpans?.[n]
      ? { ...visible, ...part(visible, n), radius: p.radius, radiusB: p.radiusB, bend: p.bend, dead: false }
      : { ...visible, dead: false };
  });
  const onSegment = (point: Vec3, source: Primitive, visible: Primitive): Vec3 => {
    const q = visible.orient ?? segmentQuat(normalize(sub(source.b, source.a)), normalize(sub(visible.b, visible.a)), yaw);
    return add(visible.a, qRotate(q, sub(point, source.a)));
  };
  const bones = chunk.bones.map((p, n) => {
    const i = chunk.sourceBoneIndices?.[n] ?? rest.bonePrims.indexOf(p);
    const source = rest.bonePrims[i], visible = posed.bonePrims[i];
    return source && visible
      ? { ...p, a: onSegment(p.a, source, visible), b: onSegment(p.b, source, visible),
        ...(visible.orient ? { orient: visible.orient } : {}) }
      : { ...p, a: fallback(p.a), b: fallback(p.b) };
  });
  const tornAt = chunk.tornAt.map(point => {
    let best = Infinity, selected = -1;
    for (const i of indices) {
      const p = rest.prims[i];
      if (!p) continue;
      const d = Math.min(len(sub(point, p.a)), len(sub(point, p.b)));
      if (d < best) { best = d; selected = i; }
    }
    return selected >= 0 ? onSegment(point, rest.prims[selected]!, posed.prims[selected]!) : fallback(point);
  });
  const origin = prims.length
    ? scale(prims.reduce((sum, p) => add(sum, add(p.a, p.b)), [0, 0, 0] as Vec3), 1 / (prims.length * 2))
    : fallback(chunk.origin);
  return { ...chunk, prims, bones, tornAt, origin };
}
