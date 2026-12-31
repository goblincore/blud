// src/lab/sdf-zombie/body-field/sampler.ts
//
// Prepare one body for many field samples: the same values as sdBody, bit for bit, without its per-sample allocations.

import type { Primitive, Vec3 } from '../types';
import { splitField } from '../head-split';
import { orientShapesField } from '../orient-shape';
import { add, cross, scale as vscale, sub } from '../vec';
import { sdGroove, smax, smin, sminChamfer } from './blend';
import type { Body } from './contract';
import { sdRoundCone } from './curves';
import { sdPrimitive } from './primitive';

type Field = (x: number, y: number, z: number) => number;

/** sdPrimitive with everything that depends on the prim alone worked out once. Every operation keeps sdPrimitive's
 *  order, so the result is the same double. Boxes, bends, strands and shells go to sdPrimitive itself. */
function primitiveSampler(prim: Primitive): Field {
  if (prim.strand || prim.bend !== undefined || prim.box || prim.shell) return (x, y, z) => sdPrimitive([x, y, z], prim);
  const o = prim.orient;
  const turned = !!o && Math.abs(1 - o[3]) > 1e-6 && orientShapesField(prim);
  let av = prim.a, bv = prim.b;
  const mid = vscale(add(prim.a, prim.b), 0.5);
  const u: Vec3 = turned ? [-o[0], -o[1], -o[2]] : [0, 0, 0];
  const w = turned ? o[3] : 1;
  if (turned) {
    const rot = (p: Vec3): Vec3 => {
      const v = sub(p, mid), t = vscale(cross(u, v), 2);
      return add(mid, add(v, add(vscale(t, w), cross(u, t))));
    };
    av = rot(av);
    bv = rot(bv);
  }
  const ix = 1 / prim.scale[0], iy = 1 / prim.scale[1], iz = 1 / prim.scale[2];
  const a: Vec3 = [av[0] * ix, av[1] * iy, av[2] * iz], b: Vec3 = [bv[0] * ix, bv[1] * iy, bv[2] * iz];
  const [ax, ay, az] = a;
  const abx = b[0] - ax, aby = b[1] - ay, abz = b[2] - az;
  const abLen2 = abx ** 2 + aby ** 2 + abz ** 2;
  const minScale = Math.min(prim.scale[0], prim.scale[1], prim.scale[2]);
  const r = prim.radius, r2 = prim.radiusB;
  const tapered = r2 !== undefined && r2 !== r;
  const q: [number, number, number] = [0, 0, 0];
  const [ux, uy, uz] = u, [mx, my, mz] = mid;
  return (x, y, z) => {
    if (turned) {
      const vx = x - mx, vy = y - my, vz = z - mz;
      const tx = (uy * vz - uz * vy) * 2, ty = (uz * vx - ux * vz) * 2, tz = (ux * vy - uy * vx) * 2;
      x = mx + (vx + (tx * w + (uy * tz - uz * ty)));
      y = my + (vy + (ty * w + (uz * tx - ux * tz)));
      z = mz + (vz + (tz * w + (ux * ty - uy * tx)));
    }
    const qx = x * ix, qy = y * iy, qz = z * iz;
    if (tapered) {
      q[0] = qx; q[1] = qy; q[2] = qz;
      return sdRoundCone(q, a, b, r, r2) * minScale;
    }
    const apx = qx - ax, apy = qy - ay, apz = qz - az;
    const t = abLen2 === 0 ? 0 : Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLen2));
    const dx = qx - (ax + abx * t), dy = qy - (ay + aby * t), dz = qz - (az + abz * t);
    return (Math.sqrt(dx * dx + dy * dy + dz * dz) - r) * minScale;
  };
}

/** `p => sdBody(p, body)` for a body that is sampled many times while it holds still (a blast's rays). */
export function bodySampler(body: Body): (p: Vec3) => number {
  const adds: { at: Field; k: number; chamfer: boolean }[] = [];
  const carves: { at: Field; prim: Primitive }[] = [];
  for (const c of body.clusters) {
    if (!c.alive) continue;
    for (let i = c.start; i < Math.min(c.start + c.count, body.prims.length); i++) {
      const prim = body.prims[i]!;
      if (prim.dead || prim.op === 'bone' || prim.op === 'organ') continue;
      const at = primitiveSampler(prim);
      if (prim.op === 'sub' || prim.op === 'groove') carves.push({ at, prim });
      else adds.push({ at, k: prim.blendK, chamfer: prim.blendProfile === 'chamfer' });
    }
  }
  const closed = (p: Vec3): number => {
    const x = p[0], y = p[1], z = p[2];
    let d = 1e9;
    for (const s of adds) d = s.chamfer ? sminChamfer(d, s.at(x, y, z), s.k) : smin(d, s.at(x, y, z), s.k);
    for (const { at, prim } of carves) {
      d = prim.op === 'sub' ? smax(d, -at(x, y, z), prim.blendK)
        : sdGroove(d, at(x, y, z), prim.grooveDepth ?? 0, prim.grooveWidth ?? 0);
    }
    return d;
  };
  const split = body.split;
  return split ? p => splitField(split, closed, p) : closed;
}
