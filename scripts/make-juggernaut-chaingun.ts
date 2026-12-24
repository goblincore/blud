// scripts/make-juggernaut-chaingun.ts
//
// Build the juggernaut's static, low-poly rotary CHAINGUN as a .glb, with no
// Blender: the other props (model-soldier-shotgun.py, model-cultist-smg.py)
// are Blender scripts, but this one is plain geometry, so it writes glTF
// itself and runs anywhere the repo does:
//
//   npx tsx scripts/make-juggernaut-chaingun.ts
//     -> public/assets/lab/juggernaut-chaingun.glb
//
// FRAME: the runtime's (carry.ts GUN_GRIP): X right, Y up, Z forward, metres,
// origin on the bore axis at the receiver. MotionProfile.prop.scale (1.45)
// scales the whole prop; the numbers below are prop-local.
//
// LOCATORS, all empties under GunRoot like the other guns:
//   Grip_Hand  (0, -0.074, -0.074)  GUN_GRIP.gripHand, the rear pistol grip.
//   Fore_Hand  (0,  0.110,  0.000)  THE TOP CARRY HANDLE, not GUN_GRIP's
//              fore-end. The shared fore-end (0, -0.045, 0.155) is out of the
//              left hand's reach in any hip-fire hold that points the gun
//              ahead (the carry solve in docs/dev-notes/2026-09-25-juggernaut/
//              NOTES.md); the minigun hold is the support hand OVER the gun.
//              JUGGERNAUT_PROFILE.prop.foreHand carries this value to motion.ts.
//   Muzzle     (0, 0, 0.410)        GUN_GRIP.muzzle, the barrel tips.
//
// SPIN: the six barrels, their clamps and the spindle are one node,
// `Barrels`, whose origin is on the bore axis, so rotating it about local Z
// spins the cluster in place (held-prop.ts drives it from chaingun-spin.ts).
import { bakeMetal, metalUV } from './lib/chaingunner-metal';
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const gunner = process.argv.includes('--chaingunner');
const OUT = resolve(ROOT, gunner ? 'public/assets/lab/chaingunner-chaingun.glb' : 'public/assets/lab/juggernaut-chaingun.glb');

type V3 = [number, number, number];
interface Prim { pos: number[]; nrm: number[]; idx: number[]; uv: number[]; finish: number }
const prim = (finish: number): Prim => ({ pos: [], nrm: [], idx: [], uv: [], finish });

/** One flat-shaded quad/triangle fan (the house low-poly look: facets). */
function face(p: Prim, vs: V3[], uv?: number[][]) {
  const [a, b, c] = vs as [V3, V3, V3];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
  const base = p.pos.length / 3;
  for (const q of vs) { p.pos.push(...q); p.nrm.push(n[0]! / l, n[1]! / l, n[2]! / l); }
  if (gunner) {
    const coords = uv ?? [[0,0], [1,0], [1,1], [0,1]];
    for (const [x,y] of coords) p.uv.push(...metalUV(p.finish, x!, y!));
  }
  for (let i = 1; i < vs.length - 1; i++) p.idx.push(base, base + i, base + i + 1);
}

/** Axis-aligned box, optionally pitched about X through its centre. */
function box(p: Prim, c: V3, s: V3, pitch = 0) {
  const [hx, hy, hz] = [s[0] / 2, s[1] / 2, s[2] / 2];
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const P = (x: number, y: number, z: number): V3 => [c[0] + x, c[1] + y * cp - z * sp, c[2] + y * sp + z * cp];
  const v = [P(-hx, -hy, -hz), P(hx, -hy, -hz), P(hx, hy, -hz), P(-hx, hy, -hz),
    P(-hx, -hy, hz), P(hx, -hy, hz), P(hx, hy, hz), P(-hx, hy, hz)];
  for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [3, 7, 6, 2], [0, 4, 7, 3], [1, 2, 6, 5]])
    face(p, q.map(i => v[i]!));
}

/** Cylinder along Z from z0 to z1, centred at (x, y), `n` facets, capped. */
function cylZ(p: Prim, x: number, y: number, r: number, z0: number, z1: number, n = 8) {
  const A = ring(x, y, r, z0, n), B = ring(x, y, r, z1, n);
  sleeve(p, A, B);
  const uv = A.map(([a,b]) => [.5 + .49*(a-x)/r, .5 + .49*(b-y)/r]);
  face(p, [...A].reverse(), [...uv].reverse());
  face(p, B, uv);
}

function ring(x: number, y: number, r: number, z: number, n: number): V3[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 + Math.PI / n;
    return [x + Math.cos(a) * r, y + Math.sin(a) * r, z];
  });
}

// Unwrap continuously around the axis. Rotate the seam for each part so
// adjacent belt links and neighbouring tubes do not have identical wear.
function sleeve(p: Prim, a: V3[], b: V3[]) {
  const offset = (p.pos.length % 71) / 71;
  for (let i = 0; i < a.length; i++) {
    const j = (i + 1) % a.length;
    const u = offset + i / a.length, v = offset + (i+1) / a.length;
    face(p, [a[i]!, a[j]!, b[j]!, b[i]!], [[u,0],[v,0],[v,1],[u,1]]);
  }
}

// ---- materials: dark gunmetal, near-black barrels, brass feed ------------
// Half-metallic, like the cultist SMG's blued steel: held-prop.ts's env map
// turns a 0.70 metallic into bright silver in the game.
const MATS = [
  { name: 'Chaingun | gunmetal', color: [0.085, 0.085, 0.095], metallic: 0.45, roughness: 0.45 },
  { name: 'Chaingun | barrels', color: [0.035, 0.035, 0.040], metallic: 0.5, roughness: 0.35 },
  { name: 'Chaingun | brass', color: [0.42, 0.29, 0.10], metallic: 0.6, roughness: 0.35 },
];
const parts = () => Array.from({length: gunner ? 8 : 3}, (_, i) => prim(i));
const body = parts();
const barrels = parts();
const [metal, , brass] = body as [Prim, Prim, Prim];
const [, dark] = barrels as [Prim, Prim, Prim];

if (gunner) {
  // Ribbed motor, bell housing and forward drive sleeve. Keep the grip nodes clear.
  cylZ(metal, 0, 0, 0.057, -0.24, 0.102, 16);
  cylZ(body[6]!, 0, 0, 0.069, -0.175, -0.116, 16);
  cylZ(body[6]!, 0, 0, 0.068, 0.010, 0.085, 16);
  for (const z of [-0.226, -0.205, -0.184, -0.122, -0.010, 0.080]) {
    cylZ(body[1]!, 0, 0, 0.072, z, z + 0.011, 16);
  }
  // Worn drive flanges and an inset row of cooling slots.
  for (const z of [-.176, -.122, .008, .077]) cylZ(body[3]!, 0, 0, .070, z, z+.004, 16);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const x = Math.sin(a), y = Math.cos(a);
    cylZ(body[1]!, x*.065, y*.065, .008, .021, .068);
    cylZ(body[1]!, x*.055, y*.055, .008, -.097, -.024);
    cylZ(body[3]!, x*.063, y*.063, .004, .087, .095, 6);
  }
} else {
  // RECEIVER: the boxy housing the barrels spin out of, z -0.16..0.08.
  box(metal, [0, 0.005, -0.04], [0.095, 0.090, 0.24]);
  // MOTOR: the drive cylinder behind the receiver.
  cylZ(metal, 0, 0.005, 0.042, -0.25, -0.16, 8);
}
// PISTOL GRIP at Grip_Hand, raked back 15 degrees like any pistol grip. The
// fist closes round (0, -0.074, -0.074).
box(metal, [0, -0.074, -0.074], [0.032, 0.095, 0.042], -0.26);
// Trigger guard: a thin loop ahead of the grip.
box(metal, [0, -0.060, -0.030], [0.012, 0.012, 0.050]);
// TOP CARRY HANDLE at Fore_Hand (0, 0.11, 0): two posts and a bar.
box(metal, [0, 0.080, -0.055], [0.018, 0.070, 0.018]);
box(metal, [0, 0.080, 0.055], [0.018, 0.070, 0.018]);
cylZ(metal, 0, 0.110, 0.014, -0.065, 0.065, 8);
if (gunner) {
  // A short linked feed hangs free of the knees, attached to the stationary receiver.
  box(metal, [0.073, -0.013, -0.026], [0.065, 0.056, 0.089]);
  // The link door has a raised lip, battered warning paint and four studs.
  box(body[1]!, [.105,-.013,-.026], [.006,.050,.080]);
  box(body[7]!, [.108,-.013,-.026], [.004,.039,.071]);
  for (const y of [-.030,.004]) for (const z of [-.058,.006])
    box(body[3]!, [.111,y,z], [.004,.006,.006]);
  for (let i = 0; i < 19; i++) {
    const x = 0.089 + 0.023 * Math.sin(i * 0.32);
    const y = -0.038 - 0.019 * i;
    cylZ(brass, x, y, 0.008, -0.065, 0.012);
    cylZ(metal, x, y, 0.010, -0.048, -0.026);
    sleeve(body[0]!, ring(x,y,.006,.012,8), ring(x,y,.002,.022,8));
    cylZ(body[1]!, x, y, .002, .021, .022, 8);
    box(body[1]!, [x, y, -0.038], [0.007, 0.022, 0.021]);
  }
  // All collars, the central axle and the bores turn together.
  const steel = barrels[0]!;
  cylZ(steel, 0, 0, 0.018, 0.072, 0.396, 12);
  cylZ(dark, 0, 0, 0.060, 0.091, 0.141, 18);
  cylZ(barrels[2]!, 0, 0, 0.063, 0.14, 0.151, 18);
  cylZ(steel, 0, 0, 0.059, 0.294, 0.324, 18);
  cylZ(dark, 0, 0, 0.061, 0.355, 0.386, 18);
  // Lip, split clamp, and recessed central drive nut.
  const bright = barrels[3]!, bore = barrels[4]!, tube = barrels[5]!;
  for (const z of [.094,.293,.320,.353,.380]) cylZ(bright, 0, 0, .062, z, z+.005, 18);
  cylZ(dark, 0, 0, .060, .302, .316, 18);
  cylZ(steel, 0, 0, .015, .396, .400, 6);
  cylZ(bore, 0, 0, .009, .400, .401, 6);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI / 3;
    const x = Math.cos(a) * 0.037, y = Math.sin(a) * 0.037;
    const bx = .049*Math.cos(a+Math.PI/6), by = .049*Math.sin(a+Math.PI/6);
    cylZ(steel, bx, by, .006, .385, .391, 6);
    cylZ(bore, bx, by, .0035, .391, .392, 6);
    cylZ(tube, x, y, .015, .143, .384, 12);
    cylZ(steel, x, y, .018, .151, .175, 12);
    cylZ(bright, x, y, .016, .175, .179, 12);
    cylZ(dark, x, y, .017, .276, .293, 12);
    // Recess the black bore behind a scoured bevel instead of capping the tip.
    const lip = (r: number, z: number) => ring(x,y,r,z,12);
    sleeve(tube, lip(.0175,.386), lip(.0175,.405));
    sleeve(bright, lip(.0175,.405), lip(.015,.410));
    sleeve(steel, lip(.015,.410), lip(.012,.410));
    sleeve(bore, lip(.012,.410), lip(.011,.387));
    cylZ(bore, x, y, .012, .386, .387, 12);
  }
} else {
  // FEED CHUTE: the ammo belt enters on the left of the receiver (the drum is
  // on his back, juggernaut-kit.wam); a short brass stub reads as the belt.
  box(brass, [0.060, -0.020, -0.060], [0.030, 0.050, 0.070]);
  box(brass, [0.075, -0.060, -0.075], [0.025, 0.050, 0.050], 0.35);

  // BARRELS node: six barrels on a 0.028 circle, two clamps, the spindle.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    cylZ(dark, Math.cos(a) * 0.028, Math.sin(a) * 0.028, 0.0105, 0.07, 0.41, 6);
  }
  cylZ(barrels[0]!, 0, 0, 0.012, 0.07, 0.40, 6);   // spindle, gunmetal
  cylZ(barrels[0]!, 0, 0, 0.046, 0.12, 0.145, 8);  // rear clamp
  cylZ(barrels[0]!, 0, 0, 0.044, 0.365, 0.385, 8); // front clamp
}

// ---- glTF assembly -------------------------------------------------------
const chunks: Buffer[] = [];
let byteLength = 0;
const bufferViews: object[] = [];
const accessors: object[] = [];
function addView(data: Buffer, target?: number): number {
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); byteLength += pad; }
  bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: data.length, target });
  chunks.push(data); byteLength += data.length;
  return bufferViews.length - 1;
}
function addPrimitive(p: Prim, material: number) {
  if (!p.idx.length) return null;
  const pos = Buffer.from(new Float32Array(p.pos).buffer), nrm = Buffer.from(new Float32Array(p.nrm).buffer);
  const idx = Buffer.from(new Uint16Array(p.idx).buffer);
  const mn = [0, 1, 2].map(k => Math.min(...p.pos.filter((_, i) => i % 3 === k)));
  const mx = [0, 1, 2].map(k => Math.max(...p.pos.filter((_, i) => i % 3 === k)));
  accessors.push({ bufferView: addView(pos, 34962), componentType: 5126, count: p.pos.length / 3, type: 'VEC3', min: mn, max: mx });
  const P = accessors.length - 1;
  accessors.push({ bufferView: addView(nrm, 34962), componentType: 5126, count: p.nrm.length / 3, type: 'VEC3' });
  const N = accessors.length - 1;
  accessors.push({ bufferView: addView(idx, 34963), componentType: 5123, count: p.idx.length, type: 'SCALAR' });
  const indices = accessors.length - 1;
  const attributes: Record<string, number> = { POSITION: P, NORMAL: N };
  if (gunner) {
    if (p.uv.length * 3 !== p.pos.length * 2) throw Error('Missing chaingun UVs');
    attributes.TEXCOORD_0 = accessors.length;
    accessors.push({ bufferView: addView(Buffer.from(new Float32Array(p.uv).buffer), 34962),
      componentType: 5126, count: p.uv.length / 2, type: 'VEC2' });
  }
  return { attributes, indices, material };
}
// One atlas material per moving assembly, independent of the number of finishes.
function primitives(parts: Prim[]) {
  if (!gunner) return parts.map((p, m) => addPrimitive(p, m)).filter(Boolean);
  const mesh = prim(0);
  for (const p of parts) {
    const base = mesh.pos.length / 3;
    mesh.idx.push(...p.idx.map(i => i + base));
    mesh.pos.push(...p.pos);
    mesh.nrm.push(...p.nrm);
    mesh.uv.push(...p.uv);
  }
  return [addPrimitive(mesh, 0)];
}
const meshes = [
  { name: 'Chaingun', primitives: primitives(body) },
  { name: 'Barrels', primitives: primitives(barrels) },
];
const images = gunner ? bakeMetal().map(data => ({bufferView: addView(data), mimeType: 'image/png'})) : undefined;
const gltf = {
  asset: { version: '2.0', generator: 'blud scripts/make-juggernaut-chaingun.ts' },
  scene: 0,
  scenes: [{ name: 'Scene', nodes: [5] }],
  nodes: [
    { name: 'JuggernautChaingun', mesh: 0 },
    { name: 'Barrels', mesh: 1 },
    { name: 'Fore_Hand', translation: [0, 0.110, 0] },
    { name: 'Grip_Hand', translation: [0, -0.074, -0.074] },
    { name: 'Muzzle', translation: [0, 0, 0.410] },
    { name: 'GunRoot', children: [0, 1, 2, 3, 4] },
  ],
  meshes,
  images,
  textures: images?.map((_, source) => ({source})),
  materials: gunner ? [{
    name: 'Chaingun | worn metal',
    pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
  }] : MATS.map(m => ({
    name: m.name,
    pbrMetallicRoughness: { baseColorFactor: [...m.color, 1], metallicFactor: m.metallic, roughnessFactor: m.roughness },
  })),
  accessors,
  bufferViews,
  buffers: [{ byteLength }],
};
const bin = Buffer.concat(chunks);
const binPad = Buffer.concat([bin, Buffer.alloc((4 - (bin.length % 4)) % 4)]);
const json = Buffer.from(JSON.stringify(gltf));
const jsonPad = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
header.writeUInt32LE(12 + 8 + jsonPad.length + 8 + binPad.length, 8);
const ch = (len: number, type: number) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
writeFileSync(OUT, Buffer.concat([header, ch(jsonPad.length, 0x4e4f534a), jsonPad, ch(binPad.length, 0x004e4942), binPad]));
console.log(`wrote ${OUT} (${12 + 16 + jsonPad.length + binPad.length} bytes)`);
