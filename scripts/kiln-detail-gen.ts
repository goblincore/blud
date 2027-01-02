// scripts/kiln-detail-gen.ts
//
// Generate src/lab/sdf-zombie/characters/kiln.detail: the kiln's BAKED muscle, fat folds, veins and boils
// (scripts/bake-body-normal.ts folds these lines into the body and bakes the difference into kiln-body-n.png; nothing
// here is ever raymarched). The bake's arguments are in scripts/body-normal-bake/bake-args.json.
//
//   npx tsx scripts/kiln-detail-gen.ts && npx tsx scripts/bake-body-normal.ts kiln 512 256 <bake-args.json "kiln">
//
// THE TEMPLATE is scripts/imp-detail-gen.ts (probes, ridges, lumps, veins, cords). What differs: where the imp is starved
// (ribs, sinew) this one is FULL: slabs of muscle with their fibres showing, rolls of fat hung round the burning split,
// veins as thick as a thumb, and boils where the heat comes through.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseBlob } from '../src/lab/sdf-zombie/blob-parse';
import { compileBlob, compileFace } from '../src/lab/sdf-zombie/blob-compile';
import { buildBody } from '../src/lab/sdf-zombie/build-body';
import { sdBody } from '../src/lab/sdf-zombie/validate';

type V = [number, number, number];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(resolve(ROOT, 'src/lab/sdf-zombie/characters/kiln.blob'), 'utf8');
const doc = parseBlob(src);
const built = buildBody(compileBlob(doc, compileFace(doc)));
const body = { ...built, clusters: built.clusters.map(c => ({ ...c, alive: c.limb === 'torso' })) } as typeof built;
const bones = built.bones as unknown as Map<string, { head: V; tail: V }>;

const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, k: number): V => [a[0] * k, a[1] * k, a[2] * k];
const len = (a: V) => Math.hypot(...a);
const norm = (a: V): V => mul(a, 1 / len(a));
const f = (n: number) => (Math.abs(n) < 5e-5 ? '0' : n.toFixed(4).replace(/0+$/, '').replace(/\.$/, ''));
const fv = (v: V) => `(${v.map(f).join(',')})`;
// The torso's axis, leaning forward up the hunch: the same segment the bake takes (--torso-axis, head then tail).
const AX0: V = [0, 1.68, 0.195], AX1: V = [0, 0.72, -0.060];
const axisZ = (y: number) => AX1[2] + (AX0[2] - AX1[2]) * (y - AX1[1]) / (AX0[1] - AX1[1]);

/** The skin at height y, angle th (deg; 0 faces +z, +90 is the body's left, +x), and its outward normal. */
function skin(y: number, thDeg: number): { p: V; n: V } {
  const th = thDeg * Math.PI / 180;
  const dir: V = [Math.sin(th), 0, Math.cos(th)];
  const axis: V = [0, y, axisZ(y)];
  let t = 0.9, p = add(axis, mul(dir, t));
  for (let i = 0; i < 400; i++) {
    const d = sdBody(p, body);
    if (d < 1e-4) break;
    t -= Math.max(d * 0.9, 2e-4);
    p = add(axis, mul(dir, t));
  }
  const e = 6e-4, d0 = sdBody(p, body);
  const n = norm([sdBody(add(p, [e, 0, 0]), body) - d0, sdBody(add(p, [0, e, 0]), body) - d0, sdBody(add(p, [0, 0, e]), body) - d0]);
  return { p, n };
}
function boneFor(y: number) { return y < 0.995 ? 'pelvis' : 'spine'; }
function boneAt(b: string, p: V): { t: number; at: V } {
  const { head, tail } = bones.get(b)!;
  const d = sub(tail, head);
  const t = Math.min(1, Math.max(0, ((p[0] - head[0]) * d[0] + (p[1] - head[1]) * d[1] + (p[2] - head[2]) * d[2]) / (len(d) ** 2)));
  return { t, at: add(head, mul(d, t)) };
}

const out: string[] = [];
const section = (s: string) => out.push('', `  # ---- ${s} ----`);

/** A raised ridge along a chain of (y, deg) skin points: bars sunk so `proud` metres stand out. */
function ridge(pts: [number, number][], r: number, proud: number, blend: number, r2?: number) {
  const S = pts.map(([y, th]) => { const s = skin(y, th); return add(s.p, mul(s.n, proud - r)); });
  for (let i = 0; i + 1 < S.length; i++) {
    const A = S[i]!, B = S[i + 1]!;
    const mid = mul(add(A, B), 0.5);
    const sm = skin(mid[1], Math.atan2(mid[0], mid[2] - axisZ(mid[1])) * 180 / Math.PI);
    let bend = mul(sub(add(sm.p, mul(sm.n, proud - r)), mid), 2);
    if (len(bend) > 0.008) bend = mul(bend, 0.008 / len(bend));
    const b = boneFor((A[1] + B[1]) / 2), { t, at } = boneAt(b, A);
    out.push(`  bar  torso on ${b} from=${f(t)} to=${f(t)} offset=${fv(sub(A, at))} tip=${fv(sub(B, A))} bend=${fv(bend)} r=${f(r)}${r2 ? ` r2=${f(r2)}` : ''} blend=${f(blend)}`);
  }
}
/** A swelling at a skin point: an ellipsoid sunk so `proud` metres stand out. `depth` is its semi-axis along
 *  the skin normal (r x deep for a flattened lump): sinking by r alone buried the flattened abs entirely. */
function lump(y: number, th: number, r: number, proud: number, blend: number, scale = '', depth = r) {
  const s = skin(y, th), c = add(s.p, mul(s.n, proud - depth));
  const b = boneFor(y), { t, at } = boneAt(b, c);
  out.push(`  blob torso on ${b} at=${f(t)} offset=${fv(sub(c, at))} r=${f(r)}${scale} blend=${f(blend)}`);
}

out.push(
  '# GENERATED by scripts/kiln-detail-gen.ts: edit the tables there and re-run, then',
  '# npx tsx scripts/bake-body-normal.ts kiln. These are .blob `body` lines folded into the body ONLY for',
  '# the bake (kiln-body-n.png); they are never raymarched. Every element is placed on the probed skin.',
);

// Varicose veins: biomech-style.md's recipe (the twinhead's three attempts). 
let seed = 4711;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
function varicose(y0: number, th0: number, y1: number, dth: number, r: number, proud: number, branches: number, depth = 0) {
  // A smooth meander sampled densely: alternating sides per sample baked as sharp zigzags on the twinhead.
  const n = Math.max(6, Math.round((y0 - y1) / 0.011));
  const pts: [number, number][] = [];
  let th = th0, phase = rnd() * 6.28;
  const amp = (4 + rnd() * 2) * (r / 0.006);
  for (let i = 0; i <= n; i++) {
    const y = y0 + (y1 - y0) * (i / n);
    pts.push([y, th + amp * Math.sin(phase)]);
    phase += 0.75 + rnd() * 0.5;
    th += dth / n + (rnd() - 0.5) * 1.2;
  }
  ridge(pts, r, proud, 0.0016);
  for (let i = 1; i < pts.length - 1; i++)
    if (rnd() < 0.2) { const [y, t] = pts[i]!; lump(y, t, r * (1.5 + rnd() * 0.6), proud * 1.35, 0.002); }
  for (let b = 0; b < branches; b++) {
    const [y, t] = pts[1 + Math.floor(rnd() * (pts.length - 3))]!;
    const side = rnd() < 0.5 ? -1 : 1;
    if (depth < 1) varicose(y, t, y - 0.06 - rnd() * 0.05, side * (14 + rnd() * 12), r * 0.65, proud * 0.75, 1, depth + 1);
  }
}

section('rolls of fat: hung round the belly from the lips of the split to the flanks, and a fold over the hips');
for (const s of [1, -1]) {
  ridge([[1.245, s * 24], [1.215, s * 42], [1.200, s * 62], [1.205, s * 84]], 0.034, 0.0080, 0.010);
  ridge([[1.155, s * 23], [1.120, s * 40], [1.100, s * 62], [1.105, s * 88]], 0.038, 0.0090, 0.010);
  ridge([[1.055, s * 14], [1.020, s * 34], [1.005, s * 60], [1.010, s * 90], [1.020, s * 118]], 0.038, 0.0085, 0.010);
}

section('pectorals: fibres fanning from the breastbone to the shoulder, and a heavy lower edge');
for (const s of [1, -1]) {
  for (const [y0, y1] of [[1.535, 1.560], [1.500, 1.525], [1.465, 1.490], [1.432, 1.455]] as const)
    ridge([[y0, s * 7], [(y0 + y1) / 2 + 0.004, s * 22], [y1, s * 40], [y1 + 0.006, s * 56]], 0.0150, 0.0042, 0.004);
  ridge([[1.395, s * 8], [1.378, s * 22], [1.385, s * 38], [1.410, s * 54]], 0.022, 0.0070, 0.006);
}

section('flanks: the saw teeth of the serratus over the ribs');
for (const s of [1, -1]) for (const [i, y] of [1.375, 1.335, 1.295, 1.255].entries())
  ridge([[y, s * (54 + i * 2)], [y + 0.012, s * 68], [y + 0.030, s * 84]], 0.0140, 0.0055, 0.004, 0.009);

section('back: the traps, erectors either side of the spines, shoulder blades and the folds over the rump');
for (const s of [1, -1]) {
  ridge([[1.04, s * 166], [1.14, s * 165], [1.25, s * 164], [1.36, s * 163], [1.46, s * 162]], 0.030, 0.0070, 0.010);
  for (const [y, d] of [[1.60, 128], [1.56, 132], [1.51, 136]] as const)
    ridge([[y, s * d], [y - 0.045, s * (d + 14)], [y - 0.085, s * (d + 26)]], 0.016, 0.0048, 0.004);
  ridge([[1.50, s * 128], [1.43, s * 138], [1.35, s * 142]], 0.022, 0.0080, 0.006);
  ridge([[1.42, s * 112], [1.33, s * 124], [1.24, s * 140]], 0.018, 0.0050, 0.005);
  ridge([[1.34, s * 104], [1.26, s * 118], [1.18, s * 138]], 0.018, 0.0050, 0.005);
  ridge([[1.015, s * 125], [0.995, s * 145], [0.990, s * 168]], 0.026, 0.0065, 0.008);
}

section('veins as thick as a thumb: out of the split over the gut, up to the neck, over the lats');
for (const s of [1, -1]) {
  varicose(1.27, s * 34, 1.02, s * 18, 0.0068, 0.0046, 2);
  varicose(1.60, s * 62, 1.40, -s * 20, 0.0062, 0.0042, 1);
  varicose(1.38, s * 98, 1.10, s * 14, 0.0060, 0.0042, 1);
}

section('boils: where the heat comes through, thickest over the hump and round the split');
for (let i = 0; i < 46; i++) { const r = 0.006 + rnd() ** 2 * 0.011; lump(1.28 + rnd() * 0.34, 115 + rnd() * 130, r, r * 0.55, 0.003); }
for (let i = 0; i < 22; i++) { const r = 0.005 + rnd() ** 2 * 0.009; lump(1.04 + rnd() * 0.28, (rnd() < 0.5 ? -1 : 1) * (22 + rnd() * 40), r, r * 0.55, 0.003); }

// ---------------------------------------------------------------- arms
// The arms have their own normal-map regions (a cylinder round each bone; bake-body-normal.ts). Their detail is
// placed on the ARM skin (the arm clusters alone) and bound to the arm bone it lies on, one side at a time.
const armBody = { ...built, clusters: built.clusters.map(c => ({ ...c, alive: c.limb === 'armL' || c.limb === 'armR' })) } as typeof built;
const legBody = { ...built, clusters: built.clusters.map(c => ({ ...c, alive: c.limb === 'legL' || c.limb === 'legR' })) } as typeof built;
const limbOf = (b: string) => /^(thigh|shin|foot)/.test(b) ? 'leg' : 'arm';
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dotv = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Arm skin round bone `b` at fraction t and angle ph (deg; 0 = the bone frame's front, +90 = outward). */
function armSkin(b: string, t: number, ph: number): { p: V; n: V } {
  const { head, tail } = bones.get(b)!;
  const u = norm(sub(tail, head));
  const fw = norm(sub([0, 0, 1], mul(u, u[2])));
  const s = cross(fw, u);                     // the bake's frame: s = f x axis
  const out = b.endsWith('.r') ? -1 : 1;      // s points +x; outward is +x on .l, -x on .r
  const a = ph * Math.PI / 180;
  const dir = norm(add(mul(fw, Math.cos(a)), mul(s, out * Math.sin(a))));
  const axis = add(head, mul(sub(tail, head), t));
  let r = 0.3, p = add(axis, mul(dir, r));
  for (let i = 0; i < 300; i++) {
    const d = sdBody(p, limbOf(b) === 'leg' ? legBody : armBody);
    if (Math.abs(d) < 1e-4) break;
    r -= Math.max(Math.abs(d) * 0.9, 2e-4) * Math.sign(d);
    p = add(axis, mul(dir, r));
  }
  const lb = limbOf(b) === 'leg' ? legBody : armBody;
  const e = 6e-4, d0 = sdBody(p, lb);
  const n = norm([sdBody(add(p, [e, 0, 0]), lb) - d0, sdBody(add(p, [0, e, 0]), lb) - d0, sdBody(add(p, [0, 0, e]), lb) - d0]);
  return { p, n };
}
function armBoneT(b: string, p: V): { t: number; at: V } {
  const { head, tail } = bones.get(b)!;
  const d = sub(tail, head);
  const t = Math.min(1, Math.max(0, dotv(sub(p, head), d) / dotv(d, d)));
  return { t, at: add(head, mul(d, t)) };
}
function armVaricose(b: string, t0: number, t1: number, ph0: number, dph: number, r: number, proud: number, branches: number, depth = 0) {
  const [bone, side] = b.split('.') as [string, string];
  const n = Math.max(8, Math.round(Math.abs(t1 - t0) * 70));
  // A long, lazy meander (wavelength ~10 cm, swing ~1 cm): the first pass (~3.5 cm, ~1.4 cm) read as crumpled skin.
  let phase = rnd() * 6.28;
  const amp = 4.5 + rnd() * 3;
  const S: { c: V; t: number; ph: number; rr: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * (i / n), ph = ph0 + dph * (i / n) + amp * Math.sin(phase);
    phase += 0.22 + rnd() * 0.14;
    const k = Math.sin(Math.PI * Math.min(1, (i / n) * 1.1 + 0.05));   // taper at the ends
    const rr = r * (0.55 + 0.45 * k), sk = armSkin(b, t, ph);
    S.push({ c: add(sk.p, mul(sk.n, proud * (0.6 + 0.4 * k) - rr)), t, ph, rr });
  }
  for (let i = 0; i + 1 < S.length; i++) {
    const A = S[i]!.c, B = S[i + 1]!.c, { t, at } = armBoneT(b, A);
    out.push(`  bar  ${limbOf(b)} on ${bone} from=${f(t)} to=${f(t)} offset=${fv(sub(A, at))} tip=${fv(sub(B, A))} r=${f(S[i]!.rr)} r2=${f(S[i + 1]!.rr)} blend=0.0016 side=${side}`);
  }
  for (let i = 2; i < S.length - 2; i++) if (rnd() < 0.18) {
    const sk = armSkin(b, S[i]!.t, S[i]!.ph), kr = S[i]!.rr * (1.5 + rnd() * 0.6);
    const c = add(sk.p, mul(sk.n, proud * 1.3 - kr)), { t, at } = armBoneT(b, c);
    out.push(`  blob ${limbOf(b)} on ${bone} at=${f(t)} offset=${fv(sub(c, at))} r=${f(kr)} blend=0.002 side=${side}`);
  }
  for (let k = 0; k < branches && depth < 1; k++) {
    const s0 = S[2 + Math.floor(rnd() * (S.length - 5))]!;
    armVaricose(b, s0.t, Math.min(0.95, s0.t + 0.18 + rnd() * 0.15), s0.ph, (rnd() < 0.5 ? -1 : 1) * (30 + rnd() * 25), r * 0.65, proud * 0.75, 1, depth + 1);
  }
}
/** A SINEW CORD: a long, nearly straight ridge down a limb at angle ph, thickest in its middle (a tendon standing
 *  out of a starved limb). Sampled densely like the veins; no meander, no knots. */
function sinew(b: string, t0: number, t1: number, ph: number, dph: number, r: number, proud: number) {
  const [bone, side] = b.split('.') as [string, string];
  const n = Math.max(6, Math.round(Math.abs(t1 - t0) * 24));   // ~1.4 cm samples: a straight cord needs no more
  const S: { c: V; rr: number }[] = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + (t1 - t0) * (i / n), k = Math.sin(Math.PI * (i / n));
    const rr = r * (0.45 + 0.55 * k), sk = armSkin(b, t, ph + dph * (i / n));
    S.push({ c: add(sk.p, mul(sk.n, proud * (0.5 + 0.5 * k) - rr)), rr });
  }
  for (let i = 0; i + 1 < S.length; i++) {
    const A = S[i]!.c, B = S[i + 1]!.c, { t, at } = armBoneT(b, A);
    out.push(`  bar  ${limbOf(b)} on ${bone} from=${f(t)} to=${f(t)} offset=${fv(sub(A, at))} tip=${fv(sub(B, A))} r=${f(S[i]!.rr)} r2=${f(S[i + 1]!.rr)} blend=0.002 side=${side}`);
  }
}

/** Boils on a limb: `n` of them between t0 and t1, round ph0 +- spread. */
function limbBoils(b: string, n: number, t0: number, t1: number, ph0: number, spread: number, most = 0.008) {
  const [bone, side] = b.split('.') as [string, string];
  for (let i = 0; i < n; i++) {
    const r = 0.0045 + rnd() ** 2 * most, sk = armSkin(b, t0 + (t1 - t0) * rnd(), ph0 + (rnd() * 2 - 1) * spread);
    const c = add(sk.p, mul(sk.n, r * 0.55 - r)), { t, at } = armBoneT(b, c);
    out.push(`  blob ${limbOf(b)} on ${bone} at=${f(t)} offset=${fv(sub(c, at))} r=${f(r)} blend=0.003 side=${side}`);
  }
}

section('arms: the deltoid in three heads, biceps and triceps, cords and crusted cracks down the burnt forearms');
for (const sd of ['l', 'r']) {
  const ua = `upperArm.${sd}`, fa = `foreArm.${sd}`;
  // From 0.20 down: above it the arm's map meets the torso's, and cords started there ended in a ragged seam.
  for (const ph of [45, 90, 135]) sinew(ua, 0.20, 0.52, ph, (90 - ph) * 0.3, 0.0200, 0.0045);
  sinew(ua, 0.30, 0.96, -8, 14, 0.0240, 0.0070); sinew(ua, 0.30, 0.92, 28, -8, 0.0200, 0.0060);
  sinew(ua, 0.26, 0.90, 155, 10, 0.0230, 0.0070); sinew(ua, 0.34, 0.86, 195, -8, 0.0200, 0.0060);
  for (const [ph, dph] of [[10, 14], [45, -6], [85, -14], [130, 10], [175, 8], [-40, 12]] as const) sinew(fa, 0.05, 0.94, ph, dph, 0.0115, 0.0056);
  armVaricose(ua, 0.26, 0.94, 5, 22, 0.0068, 0.0046, 1);
  armVaricose(ua, 0.20, 0.90, 120, -20, 0.0058, 0.0040, 1);
  armVaricose(fa, 0.08, 0.88, 65, 30, 0.0062, 0.0044, 1);
  limbBoils(ua, 9, 0.28, 0.8, 110, 80);
  limbBoils(fa, 16, 0.15, 0.95, 90, 120, 0.006);
}

section('legs: the quad in three heads, hamstring, calf in two, tendons down the long feet');
for (const sd of ['l', 'r']) {
  const th = `thigh.${sd}`, sh = `shin.${sd}`, ft = `foot.${sd}`;
  sinew(th, 0.16, 0.95, 0, 8, 0.0300, 0.0080); sinew(th, 0.14, 0.92, 48, -12, 0.0280, 0.0080); sinew(th, 0.30, 0.98, -44, 14, 0.0260, 0.0075);
  sinew(th, 0.12, 0.90, 150, 8, 0.0260, 0.0070); sinew(th, 0.12, 0.90, 200, -8, 0.0240, 0.0070);
  sinew(sh, 0.06, 0.66, 150, 10, 0.0240, 0.0075); sinew(sh, 0.06, 0.62, 208, -10, 0.0240, 0.0075);
  sinew(sh, 0.45, 0.98, 180, 0, 0.0120, 0.0060); sinew(sh, 0.05, 0.92, 20, -10, 0.0110, 0.0050); sinew(sh, 0.10, 0.90, 80, 10, 0.0120, 0.0048);
  for (const ph of [25, -28, 170, 80]) sinew(ft, 0.06, 0.94, ph, 0, 0.0070, 0.0044);
  armVaricose(th, 0.10, 0.92, 75, -25, 0.0068, 0.0046, 2);
  armVaricose(th, 0.15, 0.85, -20, 20, 0.0056, 0.0040, 1);
  armVaricose(sh, 0.10, 0.90, 110, 20, 0.0056, 0.0040, 1);
  limbBoils(th, 12, 0.1, 0.8, 90, 90);
}

writeFileSync(resolve(ROOT, 'src/lab/sdf-zombie/characters/kiln.detail'), out.join('\n') + '\n');
console.log(`kiln-detail-gen: ${out.filter(l => /^\s+(bar|blob)/.test(l)).length} detail prims`);
