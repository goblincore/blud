import { describe, expect, it } from 'vitest';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace } from '../blob-compile';
import { buildBody, DEFAULT_BUILD_OPTS } from '../build-body';
import type { Primitive, Vec3 } from '../types';
import { characterEntry } from '../character-registry';
import { sdBody } from './distance';
import { bodySampler } from './sampler';

const built = (name: string) => {
  const doc = parseBlob(characterEntry(name).src);
  return buildBody(compileBlob(doc, compileFace(doc)), DEFAULT_BUILD_OPTS, {});
};
let s = 7;
const rnd = (lo: number, hi: number) => { s = (s * 16807) % 2147483647; return lo + (hi - lo) * s / 2147483647; };
const points = (n: number) => Array.from({ length: n }, (): Vec3 => [rnd(-1.5, 1.5), rnd(-0.2, 2.3), rnd(-1.5, 1.5)]);

describe('bodySampler is sdBody', () => {
  it.each(['zombie', 'soldier', 'cultist', 'juggernaut', 'goblin'])('gives the same double everywhere on the %s', name => {
    const body = built(name), at = bodySampler(body);
    for (const p of points(400)) expect(at(p)).toBe(sdBody(p, body));
  });

  it('keeps severed clusters, dead prims, turned, tapered, carved and grooved prims the same', () => {
    const body = built('zombie');
    const turn = (p: Primitive, i: number): Primitive => ({
      ...p,
      ...(i % 3 === 0 ? { orient: [0.3, -0.2, 0.1, Math.sqrt(1 - 0.14)] as Primitive['orient'], scale: [1, 0.7, 1.3] as Vec3 } : {}),
      ...(i % 5 === 1 ? { radiusB: p.radius * 0.4 } : {}),
      ...(i % 7 === 2 ? { dead: true } : {}),
      ...(i % 11 === 3 ? { op: 'sub' as const } : i % 11 === 4 ? { op: 'groove' as const, grooveDepth: 0.01, grooveWidth: 0.02 } : {}),
    });
    const odd = { ...body, prims: body.prims.map(turn), clusters: body.clusters.map((c, i) => ({ ...c, alive: i !== 1 })) };
    const at = bodySampler(odd);
    for (const p of points(600)) expect(at(p)).toBe(sdBody(p, odd));
  });
});
