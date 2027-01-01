// src/lab/sdf-zombie/extent.ts
//
// Outer-bound reach of boxes, shells and strands, and support-sphere extents of gib chunks and torn ends.

import type { BoxParams, Primitive, ShellParams, Vec3 } from './types';
import type { SupportSphere } from './gib-chunks';
import { bendCtrl, len, sub } from './vec';
import { strandReach } from './strand';

// strandReach lives in strand.ts with the field it bounds; re-exported here
// so the eight outer-bound sites import both reach factors from the one
// module this file's header enumerates.
export { strandReach };

/**
 * How far a primitive's surface reaches from its segment, in units of
 * `radius`. A capsule reaches exactly `radius` in every direction, so 1; a
 * rounded box reaches its CORNER, at `sqrt(3)*r*(1-round) + r*round` in the
 * scale-divided frame.
 *
 * ONE function, used by every outer bound in the codebase — eight sites as of
 * the X1.28 survey, not the four this comment used to name: chunkExtent and
 * assignClusters here and in clusters.ts, fitSphere in pack.ts,
 * shell-hull-outer.ts, validate.ts's "primitive escapes its bounding sphere"
 * check (the safety net whose whole job is catching a site that missed this),
 * both fpv-view.ts hand-view sites, and rig-bind.ts's applyRig (the posed-body
 * refit, and the most consequential of the eight — it runs every frame for
 * every rigged character, not just at rest). Eight copies of this arithmetic
 * is eight chances to miss one — and an outer bound that under-covers a box
 * does not draw a wrong shape, it CULLS, which presents as a round
 * see-through hole and sends you hunting in webgpu/ for a bug that is here.
 *
 * THE TELL FOR A NINTH SITE, if one turns up: sites 6 and 8 (fpv-view.ts,
 * rig-bind.ts) were the hardest to find precisely because they RECOMPUTE a
 * bounding sphere with their own copy of assignClusters' formula instead of
 * consuming one already fixed — grepping for the `radiusB ?? radius` pattern
 * that found the first four sites does not surface a second, independently
 * authored copy of the fit. A deliberate sweep of every file touching
 * `Primitive` (X1.28 task 4c) closed the survey at eight; see that commit for
 * the full candidate list, including the sites that turned out to be inner
 * bounds, LOD-visual-only, dev-tooling, or a different geometry system
 * entirely and so were correctly left alone.
 *
 * Note this is the opposite risk from occluder-hull.ts, which builds an INNER
 * hull and needs no change: a rounded box strictly contains the capsule of
 * the same semi-axes, so spheres sized for the capsule stay inside the box.
 *
 * STRANDS (hairlock, 2026-09-05): a strand bundle reaches PAST its parent
 * radius — the outermost strand centres sit at ceil(n/2)·2r/n from the axis
 * plus wobble, jitter and the strand radius — so every site below multiplies
 * strandReach in beside boxReach. `grep -rn "strandReach"` must find all
 * eight outer-bound sites; occluder-hull.ts is the INNER hull and handles
 * strands the opposite way (no sphere is safely inside a sparse bundle).
 */
export function boxReach(box: BoxParams | undefined): number {
  if (box === undefined) return 1;
  return Math.sqrt(3) * (1 - box.round) + box.round;
}

/**
 * Furthest reach of a set of primitives from `origin` (same recipe as
 * clusters.ts). Carves are excluded — they are holes, and counting them would
 * inflate both the collision radius and the proxy box.
 *
 * Lives in its own module rather than in zombie.ts because BOTH renderer paths
 * need it and zombie.ts imports `three`. A WebGPU module that reached into it
 * would pull a second copy of three into the bundle, which is the trap that
 * makes every standard material render black — see lab-renderer.ts.
 */
/**
 * How far a SHELL pushes its surface PROUD of the base capsule it onions.
 *
 * A shell's surface sits where `abs(dBase) == thickness`, so the outer face is
 * `thickness` beyond the base capsule — and a warp displaces that face by up
 * to `warpAmp` further out again (the sine triple's product is bounded by 1).
 * Both terms are additive on the outside, so the reach is their sum.
 *
 * Exists as a function rather than an inlined `p.shell ? p.shell.thickness : 0`
 * because that expression was inlined at THREE of the bound sites and simply
 * absent at the other five — thickness is a few millimetres, so the gap never
 * bit, and a wrinkle amplitude is an order of magnitude larger and would have.
 * Every outer-bound site now calls this; `grep -c shellReach` is the count.
 *
 * Returns 0 for a non-shell, so it is inert on every prim that is not one.
 */
export function shellReach(prim: { shell?: ShellParams }): number {
  const sh = prim.shell;
  if (sh === undefined) return 0;
  return sh.thickness + Math.abs(sh.warpAmp ?? 0);
}

/**
 * LOCAL support spheres for a detached piece's floor/ceiling contact (see
 * `gib-chunks.ts` `chunkSupportOffset`). One sphere per capsule END, at the
 * piece's own cross-section girth — a flat shin then rests on its thickness
 * instead of hovering at the half-length `chunkExtent` radius.
 *
 * Conservative in the same direction as every other outer bound: the sphere
 * radius is `radius * boxReach * strandReach * maxScale + shellReach`, so a
 * box/stretch/shell never under-covers. Flesh keeps the 24-point budget.
 * A detached ribcage can exceed 12 bones. Keep both ends of every bone so
 * the cage rests on its ribs in any orientation. A single extent sphere
 * can stop a sideways cage more than half a metre above the floor.
 */
export function chunkSupportSpheres(
  prims: readonly Primitive[], origin: Vec3,
  maxCount = prims.every(p => p.op === 'bone') ? 2 * prims.length : 24,
): SupportSphere[] {
  const out: SupportSphere[] = [];
  for (const p of prims) {
    if (p.op === 'sub') continue;
    const ms = Math.max(p.scale[0], p.scale[1], p.scale[2]);
    const r = Math.max(p.radius, p.radiusB ?? p.radius)
      * boxReach(p.box) * strandReach(p.strand) * ms + shellReach(p);
    for (const e of [p.a, p.b]) {
      if (out.length >= maxCount) {
        return [{ c: [0, 0, 0], r: chunkExtent(prims as Primitive[], origin) }];
      }
      out.push({ c: sub(e, origin), r });
    }
  }
  return out;
}

/** Vertices a bounding box covers in supportSpheresFromPoints. */
const SUPPORT_RUN = 32;

/**
 * Support spheres from DRAWN geometry (plan 3b Task 15): the vertex furthest along each of the six axes and
 * `directions` more unit directions (a golden-spiral sphere), as zero-radius spheres, deduplicated. For a piece
 * drawn as a real mesh (the offline asset gibs) these are the extreme points of what is drawn, so under any orientation the lowest
 * support point is within a few millimetres of the lowest drawn vertex — the physics rests the MESH on the floor.
 * The primitive-derived spheres (`chunkSupportSpheres`) describe the SDF the marched path draws and can sit far
 * from an asset mesh: the torso bone piece's rested 0.3–1.0 m below its mesh, so it drew in mid-air.
 *
 * `points` is a flat xyz array in chunk-local space (relative to the chunk origin). Empty in, empty out.
 * Pure and deterministic: O(directions × vertices), once at spawn.
 */
export function supportSpheresFromPoints(points: ArrayLike<number>, directions = 64): SupportSphere[] {
  const n = Math.floor(points.length / 3);
  if (n === 0) return [];
  const best = new Map<number, SupportSphere>();
  const golden = Math.PI * (3 - Math.sqrt(5));
  const dirs: [number, number, number][] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (let k = 0; k < directions; k++) {
    const y = 1 - (2 * (k + 0.5)) / directions, r = Math.sqrt(Math.max(0, 1 - y * y)), t = golden * k;
    dirs.push([Math.cos(t) * r, y, Math.sin(t) * r]);
  }
  // The finite points once, in a typed array: the scan below visits every vertex for every direction (a blast spends
  // it on a dozen meshes in one frame).
  const xyz = new Float64Array(n * 3), index = new Int32Array(n);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const x = points[i * 3]!, y = points[i * 3 + 1]!, z = points[i * 3 + 2]!;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    xyz[m * 3] = x; xyz[m * 3 + 1] = y; xyz[m * 3 + 2] = z;
    index[m++] = i;
  }
  // A box round each run of vertices: neighbours in a mesh's list sit together, so for one direction most runs cannot
  // hold the furthest vertex and are skipped whole.
  const runs = Math.ceil(m / SUPPORT_RUN), box = new Float64Array(runs * 6);
  for (let b = 0; b < runs; b++) {
    const end = Math.min(m, (b + 1) * SUPPORT_RUN);
    for (let c = 0; c < 3; c++) {
      let lo = Infinity, hi = -Infinity;
      for (let k = b * SUPPORT_RUN; k < end; k++) { const v = xyz[k * 3 + c]!; if (v < lo) lo = v; if (v > hi) hi = v; }
      box[b * 6 + c] = lo; box[b * 6 + 3 + c] = hi;
    }
  }
  for (const [dx, dy, dz] of dirs) {
    // Start from the best of the points already found, a hair short of it: most runs are then skipped at once, and the
    // scan still ends on the first furthest vertex, as it would from nothing.
    let bk = -1, bd = -Infinity;
    for (const { c } of best.values()) { const d = c[0] * dx + c[1] * dy + c[2] * dz; if (d > bd) bd = d; }
    bd -= 1e-9;
    const cx = dx > 0 ? 3 : 0, cy = dy > 0 ? 4 : 1, cz = dz > 0 ? 5 : 2;
    for (let b = 0; b < runs; b++) {
      const o = b * 6;
      // The margin is for rounding: a run is skipped only when it is clearly short of the best.
      if (box[o + cx]! * dx + box[o + cy]! * dy + box[o + cz]! * dz < bd - 1e-9) continue;
      const end = Math.min(m, (b + 1) * SUPPORT_RUN);
      for (let k = b * SUPPORT_RUN, j = k * 3; k < end; k++, j += 3) {
        const d = xyz[j]! * dx + xyz[j + 1]! * dy + xyz[j + 2]! * dz;
        if (d > bd) { bd = d; bk = k; }
      }
    }
    const bi = bk < 0 ? -1 : index[bk]!;
    if (bi >= 0 && !best.has(bi)) best.set(bi, { c: [points[bi * 3]!, points[bi * 3 + 1]!, points[bi * 3 + 2]!] as Vec3, r: 0 });
  }
  return [...best.values()];
}

export function chunkExtent(prims: Primitive[], origin: Vec3): number {
  let r = 0;
  for (const p of prims) {
    if (p.op === 'sub') continue;
    const ms = Math.max(p.scale[0], p.scale[1], p.scale[2]);
    const rMax = Math.max(p.radius, p.radiusB ?? p.radius) * boxReach(p.box) * strandReach(p.strand);
    // A bent prim swings out to its ctrl — include it or the proxy box clips
    // the very horn that prompted the bend.
    const ends = p.bend === undefined
      ? [p.a, p.b] : [p.a, p.b, bendCtrl(p.a, p.b, p.bend)];
    for (const e of ends)
      r = Math.max(r, len(sub(e, origin)) + rMax * ms + shellReach(p));
  }
  return r;
}

/**
 * Radius for a chunk's torn-end wound: the limb's cross-section girth at the
 * tear, scaled up just enough to read as the whole cross-section ripped open.
 *
 * It must NOT derive from the chunk's extent. Extent is dominated by limb
 * LENGTH, and every geometric term of the wound pipeline — the carve sphere
 * and the everted rim's amplitude, ring radius and width — scales with the
 * wound radius. At `extent * 0.55` the carve ate half the limb and the rim
 * inflated the rest, so every chunk rendered as a rounded blob (X1.16).
 */
export function tornEndRadius(prims: Primitive[], tornAt: Vec3): number {
  let bestD = Infinity;
  let girth = 0.05;
  for (const p of prims) {
    if (p.op === 'sub') continue;
    // Effective girth of an ellipsoid capsule is its radius on the thinnest
    // axis — the same min-scale sdPrim uses to keep its bound conservative.
    const g = p.radius * Math.min(p.scale[0], p.scale[1], p.scale[2]);
    for (const e of [p.a, p.b]) {
      const d = len(sub(e, tornAt));
      if (d < bestD) { bestD = d; girth = g; }
    }
  }
  return girth * 1.35;
}
