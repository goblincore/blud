// docs/dev-notes/2026-12-01-generated-skins/skin-shape.ts
//
// A SHAPE SUGGESTION FROM A GENERATED SKIN (2026-12-01, generated skins step 4). skin_body.py leaves the relief it
// painted as a height over the body normal atlas (<tag>-height.npy, metres) and skin-views.ts the rest skin point
// and normal of every atlas texel. Relief in a normal map never changes the outline; this turns the painting's
// strongest SWELLINGS (its boils, tumours, ribs standing out: the height's positive peaks at a few centimetres'
// scale) into ordinary `.blob` prims, so the silhouette and the lit shape change too:
//
//   - the height is band-passed (a difference of blurs, about 1 to 5 cm) and its local maxima taken, strongest
//     first, at least --sep metres apart on the body, at most --per (torso) / --limb (each limb region) of them;
//   - each becomes `blob <limb> on <bone> at=<t> offset=(...) r=<r> blend=<b>`: a sphere sunk into the skin so
//     `proud` stands out (4 mm, up to --proud for the strongest), on the bone of its own limb nearest it, with its
//     offset from that bone's point in rest metres (the .detail generators' convention: scripts/butcher-detail-gen.ts);
//   - the lines are folded into the `.blob`'s body block (regions.ts withDetail), the variant BUILT, and each lump
//     measured: the variant's skin along the normal at the peak must stand within 3 mm of where it was asked. The
//     cluster budget (MAX_CLUSTER_PRIMS) is checked too.
//
// The output is a suggestion for the author: the lines (to keep, edit or drop) and a whole variant .blob, which the
// game previews with __sdfGame.setCharacterSource(name, text) and __sdfGame.arena(0). Nothing is changed in place.
//
//   npx tsx docs/dev-notes/2026-12-01-generated-skins/skin-shape.ts <character> <views dir> <height.npy> <out prefix>
//     [--per 14] [--limb 3] [--sep 0.06] [--proud 0.014]
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFromBlob, withDetail } from '../../../src/lab/sdf-zombie/body-normal-bake/regions';
import { sdBody, MAX_CLUSTER_PRIMS } from '../../../src/lab/sdf-zombie/validate';
// @ts-expect-error -- plain .mjs helper with no types
import { decodeNpy } from '../../../scripts/lib/npy.mjs';

type V = [number, number, number];
const [name, VIEWS, HEIGHT, OUT, ...rest] = process.argv.slice(2);
if (!name || !VIEWS || !HEIGHT || !OUT) { console.error('usage: skin-shape.ts <character> <views dir> <height.npy> <out prefix> [--per N] [--limb N] [--sep m] [--proud m]'); process.exit(2); }
const opt = (k: string, d: number) => { const i = rest.indexOf(k); return i < 0 ? d : Number(rest[i + 1]); };
const PER = opt('--per', 14), LIMB = opt('--limb', 3), SEP = opt('--sep', 0.06), PROUD = opt('--proud', 0.014);
const ROOT = resolve(import.meta.dirname, '../../..');
const src = readFileSync(resolve(ROOT, `src/lab/sdf-zombie/characters/${name}.blob`), 'utf8');
const body = buildFromBlob(src);
const bones = body.bones as unknown as Map<string, { head: V; tail: V }>;

const atlas = decodeNpy(readFileSync(resolve(VIEWS, `${name}-atlas.npy`))) as { shape: number[]; data: Float32Array };
const hNpy = decodeNpy(readFileSync(HEIGHT)) as { shape: number[]; data: Float32Array };
const [AH, AW] = atlas.shape as [number, number];
if (hNpy.shape[0] !== AH || hNpy.shape[1] !== AW) throw new Error(`height ${hNpy.shape} != atlas ${AH} x ${AW}`);
const views = JSON.parse(readFileSync(resolve(VIEWS, `${name}-views.json`), 'utf8')) as { atlas: { regions: { label: string; kind: string; row0: number; rows: number }[] } };
const P = (i: number): V => [atlas.data[i * 8]!, atlas.data[i * 8 + 1]!, atlas.data[i * 8 + 2]!];
const N = (i: number): V => [atlas.data[i * 8 + 3]!, atlas.data[i * 8 + 4]!, atlas.data[i * 8 + 5]!];
const hit = (i: number) => atlas.data[i * 8 + 6]! > 0.5;

/** Separable gaussian over the atlas, u wrapping (an angle), v clamped. */
function blur(a: Float32Array, s: number): Float32Array {
  const k = Math.ceil(3 * s), w: number[] = [];
  for (let j = -k; j <= k; j++) w.push(Math.exp(-(j * j) / (2 * s * s)));
  const sum = w.reduce((x, y) => x + y, 0);
  const tmp = new Float32Array(a.length), out = new Float32Array(a.length);
  for (let y = 0; y < AH; y++) for (let x = 0; x < AW; x++) {
    let acc = 0;
    for (let j = -k; j <= k; j++) acc += a[y * AW + ((x + j) % AW + AW) % AW]! * w[j + k]!;
    tmp[y * AW + x] = acc / sum;
  }
  for (let y = 0; y < AH; y++) for (let x = 0; x < AW; x++) {
    let acc = 0;
    for (let j = -k; j <= k; j++) acc += tmp[Math.min(AH - 1, Math.max(0, y + j)) * AW + x]! * w[j + k]!;
    out[y * AW + x] = acc / sum;
  }
  return out;
}

const dist = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const H0 = Float32Array.from(hNpy.data, (v, i) => (hit(i) ? v : 0));
const fine = blur(H0, 2.5), coarse = blur(H0, 10);
const band = Float32Array.from(fine, (v, i) => v - coarse[i]!);

// Candidates: local maxima of the band in a 9 x 9 window, on the skin, positive.
type Peak = { i: number; s: number; region: string; kind: string };
const peaks: Peak[] = [];
for (const R of views.atlas.regions) {
  for (let y = R.row0 + 4; y < R.row0 + R.rows - 4; y++) for (let x = 0; x < AW; x++) {
    const i = y * AW + x, s = band[i]!;
    if (!hit(i) || s <= 0) continue;
    let top = true;
    for (let dy = -4; dy <= 4 && top; dy++) for (let dx = -4; dx <= 4; dx++) {
      if ((dx || dy) && band[(y + dy) * AW + ((x + dx) % AW + AW) % AW]! > s) { top = false; break; }
    }
    if (top) peaks.push({ i, s, region: R.label, kind: R.kind });
  }
}
peaks.sort((a, b) => b.s - a.s);
const kept: Peak[] = [], perRegion = new Map<string, number>();
for (const p of peaks) {
  const cap = p.kind === 'torso' ? PER : LIMB;
  if ((perRegion.get(p.region) ?? 0) >= cap) continue;
  if (kept.some(k => dist(P(k.i), P(p.i)) < SEP)) continue;
  // A region's skin is its own limb's (the bake marches one limb); where another part covers it (a clavicle band
  // inside the torso, an inner thigh against the other) a lump would be buried, so it must be the WHOLE body's skin.
  if (sdBody(P(p.i), body) < -0.002) continue;
  kept.push(p); perRegion.set(p.region, (perRegion.get(p.region) ?? 0) + 1);
}
const sMax = kept[0]?.s ?? 1;

// Each peak a lump on the nearest bone of its own limb.
const f = (n: number) => (Math.abs(n) < 5e-5 ? '0' : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''));
function boneOf(limb: string, c: V): { bone: string; t: number; at: V } {
  let best = { bone: '', t: 0, at: [0, 0, 0] as V, d: Infinity };
  for (const b of new Set(body.prims.filter(p => p.limb === limb && p.bone).map(p => p.bone!))) {
    const seg = bones.get(b);
    if (!seg) continue;
    const d: V = [seg.tail[0] - seg.head[0], seg.tail[1] - seg.head[1], seg.tail[2] - seg.head[2]];
    const L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const t = L2 > 0 ? Math.min(1, Math.max(0, ((c[0] - seg.head[0]) * d[0] + (c[1] - seg.head[1]) * d[1] + (c[2] - seg.head[2]) * d[2]) / L2)) : 0;
    const at: V = [seg.head[0] + d[0] * t, seg.head[1] + d[1] * t, seg.head[2] + d[2] * t];
    const dd = dist(at, c);
    if (dd < best.d) best = { bone: b, t, at, d: dd };
  }
  return best;
}
const limbOf = (pk: Peak) => (pk.kind === 'torso' ? 'torso' : body.prims.find(p => p.bone === pk.region)?.limb ?? 'torso');
const lumps = kept.map(pk => {
  const p = P(pk.i), n = N(pk.i), k = pk.s / sMax;
  const proud = 0.004 + (PROUD - 0.004) * k, r = 0.016 + 0.012 * k;
  const c: V = [p[0] + n[0] * (proud - r), p[1] + n[1] * (proud - r), p[2] + n[2] * (proud - r)];
  const limb = limbOf(pk), b = boneOf(limb, c);
  const off: V = [c[0] - b.at[0], c[1] - b.at[1], c[2] - b.at[2]];
  // A sided bone (foreArm.r) is written as the .blob writes it: the bare bone, the limb word without its side
  // (armR -> arm) and `side=r`.
  const sm = /^(.*)\.([lr])$/.exec(b.bone);
  const word = sm ? limb.replace(/[LR]$/, '') : limb, bone = sm ? sm[1] : b.bone, side = sm ? ` side=${sm[2]}` : '';
  return { pk, p, n, proud, r, limb, line: `  blob ${word} on ${bone} at=${f(b.t)} offset=(${off.map(f).join(',')}) r=${f(r)} blend=0.008${side}` };
});

const lines = [`  # ---- generated swellings (skin-shape.ts, from ${HEIGHT.split('/').pop()}): ${lumps.length} lumps ----`, ...lumps.map(l => l.line)];
const variant = withDetail(src, lines.join('\n'), name);
const vb = buildFromBlob(variant);
// Each lump: walk in from 5 cm out along its normal to the variant's skin; it should stand `proud` out (the blend
// rounds it, so within 3 mm), where the stock skin stood at 0.
// Measured as the variant's skin less the stock skin along the same walk, so a walk that starts inside a
// neighbouring part (an inner arm against the torso) cancels out.
const walk = (l: (typeof lumps)[number], b: typeof body) => {
  let t = 0.05;
  for (let s = 0; s < 200; s++) { const d = sdBody([l.p[0] + l.n[0] * t, l.p[1] + l.n[1] * t, l.p[2] + l.n[2] * t], b); if (d < 1e-4) break; t -= Math.max(d * 0.9, 2e-4); }
  return t;
};
let worst = 0;
for (const l of lumps) {
  const t = walk(l, vb) - walk(l, body);
  worst = Math.max(worst, Math.abs(t - l.proud));
  if (process.env.SHAPE_DEBUG) console.log(`  ${(1000 * (t - l.proud)).toFixed(1)} mm  ${l.line.trim()}`);
}
const over = vb.clusters.filter(c => c.count > MAX_CLUSTER_PRIMS);
writeFileSync(`${OUT}.lines`, lines.join('\n') + '\n');
writeFileSync(`${OUT}.blob`, variant);
console.log(`${name}: ${lumps.length} lumps (${[...perRegion].map(([k, v]) => `${k} ${v}`).join(', ')}), prims ${body.prims.length} -> ${vb.prims.length}, clusters ${vb.clusters.map(c => `${c.limb}:${c.count}`).join(' ')}`);
console.log(`  stands proud as asked within ${(worst * 1000).toFixed(1)} mm (the worst lump)${over.length ? `; OVER BUDGET: ${over.map(c => c.limb).join(', ')}` : ''}`);
console.log(`  wrote ${OUT}.lines and ${OUT}.blob`);
if (over.length || worst > 0.003) process.exit(1);
