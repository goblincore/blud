// src/lab/sdf-zombie/webgpu/body-discs.ts
//
// WHERE THE BODIES ARE ON SCREEN, AS DISCS (2026-11-30). The dream preview (docs/dev-notes/2026-11-30-dream-look-test/
// live.html) wants to treat the characters and the room apart: the dream on the bodies only, or on the room only.
// That needs a mask of the bodies on every display frame, with no readback from the GPU and no change to the
// renderer. The game already keeps one cheap, posed description of every body: the outer hull's spheres
// (shell-hull-outer.ts buildOuterHullInstances), which contain the flesh by construction. This projects those spheres
// to the screen, through the fisheye lens, as discs. A page draws the discs and has a silhouette a little fatter
// than the body, which is what a feathered mask wants.
//
// Pure and renderer-free: numbers in, numbers out. NOT a per-pixel mask: a body half behind a wall still gets its
// whole disc set (the caller passes only the bodies the game is drawing, which is as far as occlusion goes here).
import { reticleNdc, type Lens } from './fisheye';

export interface DiscSphere { centre: readonly [number, number, number]; radius: number }

/**
 * Spheres in the world to discs on the screen, flat as [u, v, r, u, v, r, ...]: u and v are 0..1 across the DISPLAYED
 * frame (v = 0 at the top), r is the radius in screen HEIGHTS. A sphere whose centre is nearer than `near` (or
 * behind the camera) is left out, as is one that lands wholly off the screen.
 *
 * `viewProj` is projection x view, column-major (three's Matrix4.elements). `focalY` is the projection's [1][1]
 * (1 / tan(half the vertical FOV)): with it a sphere of radius R at view depth w is R x focalY / w tall in NDC.
 * `margin` (metres) is added to every sphere: cloth and kit sit a little outside the flesh.
 *
 * The lens moves content outward and magnifies the centre, by different amounts along and across the radius, so
 * the disc's radius is the larger of the two (a disc that is a little too big is the safe side for a mask).
 */
export function bodyDiscs(
  spheres: readonly DiscSphere[], viewProj: ArrayLike<number>, focalY: number, lens: Lens, margin = 0, near = 0.05,
): number[] {
  const m = viewProj;
  const aspect = lens.aspect;
  const out: number[] = [];
  for (const s of spheres) {
    const [x, y, z] = s.centre;
    const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
    if (!(w > near)) continue;
    const nx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
    const ny = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
    const rn = ((s.radius + margin) * focalY) / w;            // NDC-y units, before the lens
    const c = reticleNdc({ x: nx, y: ny }, lens);
    const ex = reticleNdc({ x: nx + rn / aspect, y: ny }, lens);
    const ey = reticleNdc({ x: nx, y: ny + rn }, lens);
    const r = Math.max(Math.hypot((ex.x - c.x) * aspect, ex.y - c.y), Math.hypot((ey.x - c.x) * aspect, ey.y - c.y)) / 2;
    const u = c.x * 0.5 + 0.5, v = 0.5 - c.y * 0.5;
    if (u + r / aspect < 0 || u - r / aspect > 1 || v + r < 0 || v - r > 1) continue;
    out.push(u, v, r);
  }
  return out;
}
