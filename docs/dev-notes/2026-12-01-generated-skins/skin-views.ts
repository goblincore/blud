// docs/dev-notes/2026-12-01-generated-skins/skin-views.ts
//
// WHAT THE IMAGE MODEL IS HELD TO (2026-12-01, generated skins): renders of a character's REST body, marched on the
// GPU through the body-normal bake's own field (scripts/lib/dawn-field.ts: `sdBodyClosed` in WGSL, the leaves the
// game marches with), so the pictures are the shape the game draws, in the frames the game's maps are read in.
//
//   head  the front of the head in the FACE SHEET's own coordinates (512 x 512): pixel (u, v) is the head point the
//         face layer would sample that texel at (march/body/face.wgsl.ts: hs = (p - headCentre) / headAxes,
//         uv = (hs.x * forward, hs.y) * projScale + projCentre, v up; headShape() is the game's own head prim), so
//         a picture painted over this render drops into the sheet slot with no warp.
//   body  four orthographic views of the whole rest body (front +z, right +x, back, left; 512 x 768, one scale),
//         and the rest-space skin point and normal of EVERY texel of the character's body normal atlas (its regions
//         from <character>-body-n.json, each texel's ray from the bake's own frame.ts), so a picture painted in
//         the views can be carried back onto the atlas texel by texel (skin_body.py).
//
//   npx tsx docs/dev-notes/2026-12-01-generated-skins/skin-views.ts <character> <out dir> [head] [body]
//
// Writes <out>/<character>-head-{depth,normal,lit}.png + -head.npy (x, y, z, hit per texel) + -head.json, and
// <out>/<character>-view<k>-{depth,normal,lit}.png + -view<k>.npy, -atlas.npy (x, y, z, nx, ny, nz, hit per atlas
// texel) and -views.json. Depth PNGs are near = bright (the depth ControlNet's convention), 0 off the body.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFromBlob, nearBody, type Region } from '../../../src/lab/sdf-zombie/body-normal-bake/regions';
import { colAngle, rayDir, regionFrame, rowAxisPoint, type V } from '../../../src/lab/sdf-zombie/body-normal-bake/frame';
import { packBakeBody } from '../../../src/lab/sdf-zombie/body-normal-bake/gpu-pack';
import { parseBlob } from '../../../src/lab/sdf-zombie/blob-parse';
import { compileSheet } from '../../../src/lab/sdf-zombie/blob-compile';
import { DEFAULT_SHEET } from '../../../src/lab/sdf-zombie/blob-face-sheet';
import { headShape } from '../../../src/lab/sdf-zombie/webgpu/game-zombie-face';
import { dawnDevice, GpuField } from '../../../scripts/lib/dawn-field';
// @ts-expect-error -- plain .mjs helpers with no types
import { writePng } from '../../../scripts/lib/png-write.mjs';
// @ts-expect-error -- plain .mjs helpers with no types
import { encodeNpy } from '../../../scripts/lib/npy.mjs';

const [name, OUT, ...what] = process.argv.slice(2);
if (!name || !OUT) { console.error('usage: skin-views.ts <character> <out dir> [head] [body]'); process.exit(2); }
const doHead = !what.length || what.includes('head'), doBody = !what.length || what.includes('body');
const ROOT = resolve(import.meta.dirname, '../../..');
mkdirSync(OUT, { recursive: true });
// SKIN_BLOB=<path>: render that .blob in place of the character's own (a shape variant: zombie-face-shape.ts).
const src = readFileSync(process.env.SKIN_BLOB ?? resolve(ROOT, `src/lab/sdf-zombie/characters/${name}.blob`), 'utf8');
const body = buildFromBlob(src);
const gpu = await dawnDevice();
if (!gpu) { console.error('no WebGPU adapter'); process.exit(1); }

/** Sphere-trace every ray in lockstep, one field dispatch per step. Returns t (metres) and a hit flag per ray. */
async function march(field: GpuField, org: Float32Array, dir: Float32Array, tMax: number, steps = 220) {
  const n = org.length / 3, t = new Float32Array(n), state = new Uint8Array(n);   // 0 live, 1 hit, 2 miss
  for (let s = 0; s < steps; s++) {
    const live: number[] = [];
    for (let i = 0; i < n; i++) if (state[i] === 0) live.push(i);
    if (!live.length) break;
    const pts = new Float32Array(live.length * 3);
    live.forEach((i, k) => { for (let a = 0; a < 3; a++) pts[k * 3 + a] = org[i * 3 + a]! + dir[i * 3 + a]! * t[i]!; });
    const d = await field.evaluate(pts);
    live.forEach((i, k) => {
      if (d[k]! < 2e-4) state[i] = 1;
      else { t[i] += Math.max(d[k]! * 0.9, 2e-4); if (t[i]! > tMax) state[i] = 2; }
    });
  }
  return { t, hit: state.map(v => (v === 1 ? 1 : 0)) };
}

/** The field's central-difference gradient at each point (eps 6e-4, the bake's). */
async function normals(field: GpuField, pts: Float32Array): Promise<Float32Array> {
  const n = pts.length / 3, e = 6e-4, q = new Float32Array(n * 18);
  for (let i = 0; i < n; i++) for (let a = 0; a < 3; a++) for (const [k, sgn] of [[0, 1], [1, -1]] as const) {
    const o = ((i * 6) + a * 2 + k) * 3;
    q.set(pts.subarray(i * 3, i * 3 + 3), o);
    q[o + a] += sgn * e;
  }
  const d = await field.evaluate(q), out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const g = [0, 1, 2].map(a => d[i * 6 + a * 2]! - d[i * 6 + a * 2 + 1]!);
    const l = Math.hypot(...g) || 1;
    for (let a = 0; a < 3; a++) out[i * 3 + a] = g[a]! / l;
  }
  return out;
}

const LIGHT = (() => { const l = [-0.35, 0.55, 0.75]; const k = Math.hypot(...l); return l.map(v => v / k); })();

/** Depth (near bright), normal and a plain lit grey, as PNG bytes, from t, hit and normals along view dir `dv`. */
function pictures(w: number, h: number, t: Float32Array, hit: Uint8Array, nrm: Float32Array, idx: Int32Array) {
  const depth = new Uint8Array(w * h * 4), normal = new Uint8Array(w * h * 4), lit = new Uint8Array(w * h * 4);
  let tMin = Infinity, tMaxHit = -Infinity;
  for (let i = 0; i < w * h; i++) if (hit[i]) { tMin = Math.min(tMin, t[i]!); tMaxHit = Math.max(tMaxHit, t[i]!); }
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    depth[o + 3] = normal[o + 3] = lit[o + 3] = 255;
    if (!hit[i]) { normal[o] = 128; normal[o + 1] = 128; normal[o + 2] = 255; lit[o] = lit[o + 1] = lit[o + 2] = 255; continue; }
    const k = idx[i]!;
    const nx = nrm[k * 3]!, ny = nrm[k * 3 + 1]!, nz = nrm[k * 3 + 2]!;
    const dd = Math.round(255 * (0.15 + 0.85 * (1 - (t[i]! - tMin) / Math.max(tMaxHit - tMin, 1e-6))));
    depth[o] = depth[o + 1] = depth[o + 2] = dd;
    normal[o] = Math.round((nx * 0.5 + 0.5) * 255); normal[o + 1] = Math.round((ny * 0.5 + 0.5) * 255); normal[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
    const l = Math.round(255 * Math.min(1, 0.25 + 0.75 * Math.max(0, nx * LIGHT[0]! + ny * LIGHT[1]! + nz * LIGHT[2]!)));
    lit[o] = lit[o + 1] = lit[o + 2] = l;
  }
  return { depth, normal, lit };
}

/** Render `n = w * h` orthographic rays (origin per pixel, one direction), with world-space normals in the view's
 *  own frame (`toView` maps a world normal to the picture's right, up, toward-camera). */
async function view(field: GpuField, w: number, h: number, origin: (px: number, py: number) => V, dir: V, tMax: number, toView: (n: V) => V) {
  const n = w * h, org = new Float32Array(n * 3), dirs = new Float32Array(n * 3);
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) { const i = py * w + px; org.set(origin(px, py), i * 3); dirs.set(dir, i * 3); }
  const { t, hit } = await march(field, org, dirs, tMax);
  const idx = new Int32Array(n).fill(-1), pts: number[] = [];
  for (let i = 0; i < n; i++) if (hit[i]) { idx[i] = pts.length / 3; for (let a = 0; a < 3; a++) pts.push(org[i * 3 + a]! + dir[a]! * t[i]!); }
  const nw = await normals(field, Float32Array.from(pts));
  const nv = new Float32Array(nw.length);
  for (let k = 0; k < nw.length / 3; k++) nv.set(toView([nw[k * 3]!, nw[k * 3 + 1]!, nw[k * 3 + 2]!]), k * 3);
  // Per pixel: world x, y, z of the hit, and hit.
  const xyz = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) if (hit[i]) { xyz.set(pts.slice(idx[i]! * 3, idx[i]! * 3 + 3), i * 4); xyz[i * 4 + 3] = 1; }
  return { t, hit, idx, nv, xyz };
}

const save = (file: string, w: number, h: number, rgba: Uint8Array) => writeFileSync(resolve(OUT, file), writePng(w, h, rgba));
const field = await GpuField.create(gpu, packBakeBody(body));
const t0 = Date.now();

if (doHead) {
  const head = headShape(body as never);
  if (!head) throw new Error(`${name} has no head cluster`);
  // No sheet block (the zombie): the shared zombie sheet, worn at the default projection.
  const sh = compileSheet(parseBlob(src)) ?? DEFAULT_SHEET;
  const fwd = sh.faceForward ?? 1;
  const [cx, cy, sx, sy] = [sh.projCentreX, sh.projCentreY, sh.projScaleX, sh.projScaleY];
  const S = 512, zFront = head.centre[2] + fwd * (head.axes[2] * 3 + 0.4);
  const r = await view(field, S, S, (px, py) => {
    const u = (px + 0.5) / S, v = 1 - (py + 0.5) / S;
    return [head.centre[0] + ((u - cx) / sx) * fwd * head.axes[0], head.centre[1] + ((v - cy) / sy) * head.axes[1], zFront];
  }, [0, 0, -fwd], head.axes[2] * 6 + 0.8, n => [n[0] * fwd, n[1], n[2] * fwd]);
  const p = pictures(S, S, r.t, r.hit, r.nv, r.idx);
  save(`${name}-head-depth.png`, S, S, p.depth); save(`${name}-head-normal.png`, S, S, p.normal); save(`${name}-head-lit.png`, S, S, p.lit);
  writeFileSync(resolve(OUT, `${name}-head.npy`), encodeNpy(r.xyz, [S, S, 4]));
  writeFileSync(resolve(OUT, `${name}-head.json`), JSON.stringify({ character: name, head, forward: fwd, proj: { cx, cy, sx, sy }, mode: sh.decal ? 'decal' : sh.blendLuma ? 'luma' : 'multiply', glowCut: sh.eyeGlowCut, glowAmp: sh.eyeGlowAmp, redOnly: sh.eyeGlowRedOnly }, null, 2));
  console.log(`head: ${Array.from(r.hit).filter(Boolean).length} texels on the body, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
}

if (doBody) {
  // One scale for every view: the body's rest extent (prim ends padded by their radii) fitted to 92% of the height.
  let lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity];
  for (const pr of body.prims) {
    if (pr.op === 'sub' || pr.op === 'groove' || pr.op === 'bone' || pr.op === 'organ' || pr.dead) continue;
    const r = pr.radius * Math.max(...pr.scale);
    for (const e of [pr.a, pr.b]) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a]!, e[a]! - r); hi[a] = Math.max(hi[a]!, e[a]! + r); }
  }
  const W = 512, H = 768, mid: V = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const mpp = Math.max((hi[1] - lo[1]) / (0.92 * H), (Math.max(hi[0] - lo[0], hi[2] - lo[2])) / (0.92 * W));
  const far = Math.max(hi[0] - lo[0], hi[2] - lo[2]) + 1;
  // Each view: the camera's right and toward-camera axes (up is +y).
  const VIEWS: { label: string; right: V; back: V }[] = [
    { label: 'front', right: [1, 0, 0], back: [0, 0, 1] },
    { label: 'right', right: [0, 0, -1], back: [1, 0, 0] },
    { label: 'back', right: [-1, 0, 0], back: [0, 0, -1] },
    { label: 'left', right: [0, 0, 1], back: [-1, 0, 0] },
  ];
  const meta = { character: name, width: W, height: H, mpp, mid, far, views: VIEWS, atlas: null as unknown };
  for (const [k, vw] of VIEWS.entries()) {
    const r = await view(field, W, H, (px, py) => {
      const x = (px + 0.5 - W / 2) * mpp, y = (H / 2 - py - 0.5) * mpp;
      return [mid[0] + vw.right[0] * x + vw.back[0] * far / 2, mid[1] + y, mid[2] + vw.right[2] * x + vw.back[2] * far / 2];
    }, [-vw.back[0], -vw.back[1], -vw.back[2]], far * 1.5,
    n => [n[0] * vw.right[0] + n[2] * vw.right[2], n[1], n[0] * vw.back[0] + n[2] * vw.back[2]]);
    const p = pictures(W, H, r.t, r.hit, r.nv, r.idx);
    save(`${name}-view${k}-depth.png`, W, H, p.depth); save(`${name}-view${k}-normal.png`, W, H, p.normal); save(`${name}-view${k}-lit.png`, W, H, p.lit);
    writeFileSync(resolve(OUT, `${name}-view${k}.npy`), encodeNpy(r.xyz, [H, W, 4]));
    console.log(`view ${vw.label}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  // The atlas: every texel's ray, exactly as the bake casts it (frame.ts), against its region's own limb only.
  const atlasMeta = JSON.parse(readFileSync(resolve(ROOT, `public/assets/lab/${name}-body-n.json`), 'utf8')) as { width: number; height: number; regions: (Omit<Region, 'kind' | 'limb' | 'r0'> & { kind: string })[] };
  const AW = atlasMeta.width, AH = atlasMeta.height, atlas = new Float32Array(AW * AH * 8);
  for (const R of atlasMeta.regions) {
    const limb = R.kind === 'torso' ? 'torso' : body.prims.find(p => p.bone === R.label)?.limb;
    if (!limb) { console.log(`region ${R.label}: no limb, skipped`); continue; }
    const r0 = R.kind === 'torso' ? 0.6 : R.rMax * 1.5;
    const mid2 = rowAxisPoint(R.head, R.tail, R.rows / 2, R.rows);
    const sub = await GpuField.create(gpu, packBakeBody(nearBody(body, limb, mid2, 10)));
    const F = regionFrame(R.head, R.tail), n = AW * R.rows;
    const org = new Float32Array(n * 3), dirs = new Float32Array(n * 3);
    for (let row = 0; row < R.rows; row++) {
      const P = rowAxisPoint(R.head, R.tail, row, R.rows);
      for (let col = 0; col < AW; col++) {
        const d = rayDir(F, colAngle(col, AW)), i = row * AW + col;
        org.set([P[0] + d[0] * r0, P[1] + d[1] * r0, P[2] + d[2] * r0], i * 3);
        dirs.set([-d[0], -d[1], -d[2]], i * 3);
      }
    }
    const { t, hit } = await march(sub, org, dirs, r0);
    const pts: number[] = [], at: number[] = [];
    for (let i = 0; i < n; i++) if (hit[i]) { at.push(i); for (let a = 0; a < 3; a++) pts.push(org[i * 3 + a]! + dirs[i * 3 + a]! * t[i]!); }
    const nw = await normals(sub, Float32Array.from(pts));
    at.forEach((i, k) => atlas.set([pts[k * 3]!, pts[k * 3 + 1]!, pts[k * 3 + 2]!, nw[k * 3]!, nw[k * 3 + 1]!, nw[k * 3 + 2]!, 1, 0], ((R.row0 * AW) + i) * 8));
    sub.destroy();
    console.log(`region ${R.label}: ${(100 * at.length / n).toFixed(0)}% on the skin, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
  writeFileSync(resolve(OUT, `${name}-atlas.npy`), encodeNpy(atlas, [AH, AW, 8]));
  meta.atlas = { width: AW, height: AH, regions: atlasMeta.regions };
  writeFileSync(resolve(OUT, `${name}-views.json`), JSON.stringify(meta, null, 2));
}
field.destroy();
gpu.device.destroy();
process.exit(0);
