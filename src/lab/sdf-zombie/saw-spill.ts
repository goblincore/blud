// src/lab/sdf-zombie/saw-spill.ts
//
// Seat loose coils of gut in actual mesh cross sections and let them unspool under gravity as the cut opens.
import { makeGutChain, pinGutChain, stepGutChain, type GutChain } from './entrails';
import type { Vec3 } from './types';
import { add, basisFromAxis, cross, dot, len, normalize, scale, sub } from './vec';

interface Opening { root: Vec3; radius: number }

/** An oblique saw pass can leave a long slit. Estimate its thickness from area / perimeter so it
 * doesn't spawn a hose as wide as the longest axis. Ignore shavings at the edge of a tube. */
function opening(loop: readonly Vec3[], n: Vec3): Opening | undefined {
  if (loop.length < 3) return;
  const center = scale(loop.reduce(add), 1 / loop.length);
  let area2 = 0, perimeter = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!, b = loop[(i + 1) % loop.length]!;
    area2 += dot(n, cross(sub(a, center), sub(b, center)));
    perimeter += len(sub(b, a));
  }
  const radius = Math.abs(area2) / perimeter;
  if (!(radius > 0.009)) return;
  return { root: center, radius: Math.min(radius * 0.93, 0.023) };
}

export interface SpillTube extends Opening {
  chain: GutChain;
  length: number;
}

/** A downward-facing opening normally spills first. On a lengthwise split use the half
 * turning towards the player. Pick two separated cross sections at most, ignoring overlaps. */
export function planSawSpill(loops: readonly Vec3[][], normal: Vec3, bar: Vec3) {
  const n = normalize(normal);
  if (len(n) < 0.99) return;
  const side = Math.abs(n[1]) > 0.25 ? Math.sign(n[1]) : cross(bar, n)[1] < 0 ? 1 : -1;
  const outward = scale(n, -side);
  const projected = sub(scale(n, dot(bar, n)), bar);
  const front = len(projected) > 1e-6 ? normalize(projected) : basisFromAxis(n).u;
  const across = cross(front, outward);
  const openings = loops.map(loop => opening(loop, n)).filter((o): o is Opening => !!o);
  openings.sort((a, b) => b.radius - a.radius + 0.05 * dot(sub(b.root, a.root), front));
  const first = openings[0];
  if (!first) return;
  const second = openings.find(o => len(sub(o.root, first.root)) > 1.1 * (o.radius + first.radius));
  const tubes: SpillTube[] = (second ? [first, second] : [first]).map(({ root, radius }, k) => {
    const chain = makeGutChain(root, { coilTightness: k ? 0.62 : 0.44, springiness: 0.42 });
    // Start folded against the opening, with a little forward momentum. The two coils
    // peel off in opposite directions. Seed prev explicitly to avoid the wound rope's
    // instant full-length drop through the other half of the body.
    const sign = k ? -1 : 1;
    for (let i = 1; i < chain.nodes.length; i++) {
      const t = i / (chain.nodes.length - 1);
      const curl = add(scale(front, 1 - Math.cos(t * 7)), scale(across, sign * Math.sin(t * 7)));
      const pos = add(root, add(scale(curl, 0.015), scale(outward, t * 0.036)));
      const kick = add(scale(outward, 0.014), add(scale(front, 0.012), scale(across, sign * 0.011)));
      chain.nodes[i] = { pos, prev: sub(pos, scale(kick, t)) };
    }
    return { root, radius, chain, length: k ? 0.29 : 0.46 };
  });
  return { tubes, outward, positive: side > 0 };
}

/** The root follows its piece, the free end carries momentum in world coordinates.
 * Feed length out of the opening over the first fraction of a second. The exposed
 * face acts as a backstop until a coil is clear of the edge and can hang over it. */
export function stepSawSpill(
  tube: SpillTube, root: Vec3, outward: Vec3, age: number, dt: number, floorY: number,
): void {
  const chain = pinGutChain(tube.chain, root);
  const u = Math.min(1, age / 0.24);
  chain.seg = (0.10 + (tube.length - 0.10) * (1 - (1 - u) ** 2)) / (chain.nodes.length - 1);
  const floor = floorY + tube.radius;
  const next = stepGutChain(chain, dt, { floorAt: () => floor, bounce: () => null });
  next.nodes[0]!.pos = root;
  for (let i = 1; i < next.nodes.length; i++) {
    const node = next.nodes[i]!, d = sub(node.pos, root);
    const distance = dot(d, outward);
    if (distance >= tube.radius || dot(d, d) - distance * distance > 0.14 ** 2) continue;
    const p = add(node.pos, scale(outward, tube.radius - distance));
    node.pos = [p[0], Math.max(floor, p[1]), p[2]];
  }
  tube.chain = next;
}
