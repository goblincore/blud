// Prints trooper.blob's rest joints and skin probes for fitting the Blender kit
// (assets-source/trooper-kit/). Blob coords: +y up, +z front, +x the body's left.
//   npx tsx docs/dev-notes/2026-12-03-trooper/probe.ts
import { readFileSync } from 'node:fs';
import { parseBlob } from '../../../src/lab/sdf-zombie/blob-parse';
import { compileBlob, compileFace } from '../../../src/lab/sdf-zombie/blob-compile';
import { buildBody } from '../../../src/lab/sdf-zombie/build-body';
import { sdBody } from '../../../src/lab/sdf-zombie/validate';

type V = [number, number, number];
const name = process.argv[2] ?? 'trooper';
const doc = parseBlob(readFileSync(`src/lab/sdf-zombie/characters/${name}.blob`, 'utf8'));
const built = buildBody(compileBlob(doc, compileFace(doc)));
const bones = built.bones as unknown as Map<string, { head: V; tail: V }>;
const f = (v: V) => `(${v.map(n => n.toFixed(3)).join(', ')})`;
console.log('=== bones (head -> tail)');
for (const [k, b] of bones) console.log(k.padEnd(12), f(b.head), '->', f(b.tail));

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
/** March from far along dir toward centre c; the skin point. */
function hit(c: V, dir: V): V {
  let t = 0.9, p = add(c, mul(dir, t));
  for (let i = 0; i < 600; i++) { const d = sdBody(p, built); if (d < 1e-4) break; t -= Math.max(d * 0.9, 2e-4); p = add(c, mul(dir, t)); }
  return p;
}
console.log('=== torso sections: y, then skin at angles 0 (front) 45 90 (left) 135 180 (back)');
const chest = bones.get('chest')!, sp2 = bones.get('spine2')!;
for (const y of [1.0, 1.1, 1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5]) {
  const zc = 0.03 + (y > 1.2 ? (y - 1.2) * 0.25 : 0);
  const row = [0, 45, 90, 135, 180].map(a => { const r = a * Math.PI / 180; return hit([0, y, zc], [Math.sin(r), 0, Math.cos(r)]); });
  console.log(y.toFixed(2), row.map(p => f(p)).join(' '));
}
const sk = bones.get('skull')!;
const hc: V = add(sk.head, mul([sk.tail[0] - sk.head[0], sk.tail[1] - sk.head[1], sk.tail[2] - sk.head[2]], 0.45));
console.log('=== head centre', f(hc));
for (const [lab, d] of [['up', [0, 1, 0]], ['front', [0, 0, 1]], ['back', [0, 0, -1]], ['left', [1, 0, 0]], ['fr-up', [0, 0.7, 0.7]], ['bk-up', [0, 0.7, -0.7]], ['down-fr', [0, -0.6, 0.8]]] as [string, V][]) {
  const n = Math.hypot(...d); console.log(lab.padEnd(8), f(hit(hc, mul(d, 1 / n))));
}
const ua = bones.get('upperarm.l')!;
console.log('=== deltoid: skin from upperarm.l head');
for (const [lab, d] of [['up', [0, 1, 0]], ['out', [1, 0, 0]], ['front', [0, 0, 1]], ['back', [0, 0, -1]], ['up-out', [0.7, 0.7, 0]]] as [string, V][]) {
  const n = Math.hypot(...d); console.log(lab.padEnd(8), f(hit(ua.head, mul(d, 1 / n))));
}

// Torso only (arms and legs off) for the carapace's widths.
const torsoOnly = { ...built, clusters: built.clusters.map(c => ({ ...c, alive: c.limb === 'torso' })) } as typeof built;
function hitIn(b: typeof built, c: V, dir: V): V {
  let t = 0.9, p = add(c, mul(dir, t));
  for (let i = 0; i < 600; i++) { const d = sdBody(p, b); if (d < 1e-4) break; t -= Math.max(d * 0.9, 2e-4); p = add(c, mul(dir, t)); }
  return p;
}
console.log('=== torso-only sections at angles 0 30 60 90 120 150 180');
for (const y of [1.2, 1.25, 1.3, 1.35, 1.4, 1.45, 1.5, 1.55, 1.6, 1.65]) {
  const zc = 0.03 + (y > 1.2 ? (y - 1.2) * 0.25 : 0);
  const row = [0, 30, 60, 90, 120, 150, 180].map(a => { const r = a * Math.PI / 180; return hitIn(torsoOnly, [0, y, zc], [Math.sin(r), 0, Math.cos(r)]); });
  console.log(y.toFixed(2), row.map(p => f(p)).join(' '));
}
const legOnly = { ...built, clusters: built.clusters.map(c => ({ ...c, alive: c.limb.startsWith('leg') })) } as typeof built;
console.log('=== left leg radius (front, out, back, in) along thigh/shin');
for (const bn of ['thigh.l', 'shin.l']) {
  const b = bones.get(bn)!;
  for (const t of [0.2, 0.5, 0.8, 0.95]) {
    const c: V = add(b.head, mul([b.tail[0] - b.head[0], b.tail[1] - b.head[1], b.tail[2] - b.head[2]], t));
    const r = ([[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]] as V[]).map(d => { const p = hitIn(legOnly, c, d); return Math.hypot(p[0] - c[0], p[2] - c[2]).toFixed(3); });
    console.log(bn, t, f(c), r.join(' '));
  }
}
console.log('limbs:', [...new Set(built.clusters.map(c => c.limb))].join(' '));

// Skin tables for the kit generators (assets-source/trooper-kit/skin.json):
//   torso[y][a]: radius of the torso-only skin from (0, y, zc(y)) at angle a deg (0 front, 90 left);
//   head[th][ph]: radius of the head skin from the head centre, th from +y, ph round from the front toward +x.
if (process.argv.includes('--json')) {
  const { writeFileSync } = await import('node:fs');
  const zc = (y: number) => 0.03 + Math.max(0, y - 1.2) * 0.25;
  const ys: number[] = []; for (let y = 1.15; y <= 1.7001; y += 0.025) ys.push(+y.toFixed(3));
  const as: number[] = []; for (let a = 0; a <= 180; a += 10) as.push(a);
  const torso = ys.map(y => as.map(a => { const r = a * Math.PI / 180; const p = hitIn(torsoOnly, [0, y, zc(y)], [Math.sin(r), 0, Math.cos(r)]); return +Math.hypot(p[0], p[2] - zc(y)).toFixed(4); }));
  const headOnly = { ...built, clusters: built.clusters.map(c => ({ ...c, alive: c.limb === 'head' })) } as typeof built;
  const ths: number[] = []; for (let t = 0; t <= 150; t += 10) ths.push(t);
  const phs: number[] = []; for (let p = 0; p <= 360; p += 15) phs.push(p);
  const head = ths.map(t => phs.map(ph => {
    const T = t * Math.PI / 180, P = ph * Math.PI / 180;
    const d: V = [Math.sin(T) * Math.sin(P), Math.cos(T), Math.sin(T) * Math.cos(P)];
    const p = hitIn(headOnly, hc, d); return +Math.hypot(p[0] - hc[0], p[1] - hc[1], p[2] - hc[2]).toFixed(4);
  }));
  writeFileSync('assets-source/trooper-kit/skin.json', JSON.stringify({ zc: { base: 0.03, from: 1.2, k: 0.25 }, ys, as, torso, headCentre: hc, ths, phs, head, bones: Object.fromEntries([...bones].map(([k, b]) => [k, b])) }));
  console.log('wrote assets-source/trooper-kit/skin.json');
}
