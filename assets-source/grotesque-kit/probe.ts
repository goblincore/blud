// assets-source/grotesque-kit/probe.ts
//
// The grotesque's skin round its two shoulders, for fitting the Blender growths (make_growths.py) ON it. For each
// region, a centre inside the flesh and the skin's radius from it at each (th, ph): th from +y (up), ph from the
// front (+z) toward the body's left (+x), as the trooper kit's head table. Blob coords: +y up, +z front, +x left.
//   npx tsx assets-source/grotesque-kit/probe.ts > assets-source/grotesque-kit/skin.json
// Re-run whenever grotesque.blob's shoulders or hump move, then rebuild the growths.
import { readFileSync } from 'node:fs';
import { parseBlob } from '../../src/lab/sdf-zombie/blob-parse';
import { compileBlob, compileFace } from '../../src/lab/sdf-zombie/blob-compile';
import { buildBody } from '../../src/lab/sdf-zombie/build-body';
import { sdBody } from '../../src/lab/sdf-zombie/validate';

type V = [number, number, number];
const doc = parseBlob(readFileSync('src/lab/sdf-zombie/characters/grotesque.blob', 'utf8'));
const built = buildBody(compileBlob(doc, compileFace(doc)));
const bones = built.bones as unknown as Map<string, { head: V; tail: V }>;
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;

/** March in from 0.6 m out along dir toward c; the skin's distance from c. */
function radius(c: V, d: V): number {
  let t = 0.6;
  for (let i = 0; i < 800; i++) {
    const p: V = [c[0] + d[0] * t, c[1] + d[1] * t, c[2] + d[2] * t];
    const s = sdBody(p, built);
    if (s < 1e-4) break;
    t -= Math.max(s * 0.9, 2e-4);
    if (t <= 0) return 0;
  }
  return t;
}
const ths = Array.from({ length: 31 }, (_, i) => i * 5);        // 0..150
const phs = Array.from({ length: 73 }, (_, i) => i * 5);        // 0..360
function region(c: V) {
  const r = ths.map(th => phs.map(ph => {
    const t = th * Math.PI / 180, p = ph * Math.PI / 180;
    return r4(radius(c, [Math.sin(t) * Math.sin(p), Math.cos(t), Math.sin(t) * Math.cos(p)]));
  }));
  return { centre: c, r };
}
const out = {
  bones: Object.fromEntries([...bones].map(([k, b]) => [k, { head: b.head.map(r4), tail: b.tail.map(r4) }])),
  ths, phs,
  regions: {
    // the withered side: trapezius and the small shoulder ball
    shoulderL: region([0.15, 1.53, 0.06]),
    // the club side: the hump risen over the right shoulder toward the ear
    hump: region([-0.12, 1.55, 0.04]),
  },
};
console.log(JSON.stringify(out));
