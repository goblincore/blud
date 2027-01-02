// src/lab/sdf-zombie/characters/imp-kit.test.ts
//
// The imps' mesh hands (owner, 2027-01-01: no cables down the arms, "proper clawed hands"). A kit piece sheds by the bone it
// is skinned to (kit-damage.ts kitPieceAttached), so this reads the COMPILED glTFs: each hand is there, rides its own hand
// bone and nothing else, comes off with the arm wherever the arm is cut, and no metal is left running along an arm (a
// shot-off arm once left its cable behind, 2026-11-02).
import { describe, it, expect } from 'vitest';
import impSrc from './imp.blob?raw';
import kilnSrc from './kiln.blob?raw';
import impKit from '../../../../public/assets/lab/imp-kit.gltf?raw';
import kilnKit from '../../../../public/assets/lab/kiln-kit.gltf?raw';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace } from '../blob-compile';
import { buildBody } from '../build-body';
import { chainOrder } from '../connectivity';
import { severDistal, severLimb } from '../sever';
import { kitPieceAttached, kitSupportIndex, kitSupportKey } from '../webgpu/kit-damage';
import type { LimbId } from '../types';

interface Accessor { bufferView: number; byteOffset?: number; count: number; type: string; componentType: number }
interface Gltf {
  buffers: { uri: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
  accessors: Accessor[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number; material: number }[] }[];
  materials: { name: string }[];
  nodes: { name?: string }[];
  skins: { joints: number[] }[];
}

const WIDTH: Record<string, number> = { SCALAR: 1, VEC3: 3, VEC4: 4 };
/** Every vertex of the kit: its material, the bone it rides and its rest-pose place. */
function vertices(kitJson: string) {
  const gltf = JSON.parse(kitJson) as Gltf;
  const bytes = Uint8Array.from(atob(gltf.buffers[0]!.uri.split(',', 2)[1]!), c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (i: number): number[] => {
    const a = gltf.accessors[i]!, bv = gltf.bufferViews[a.bufferView]!, n = WIDTH[a.type]!;
    const size = a.componentType === 5126 || a.componentType === 5125 ? 4 : a.componentType === 5123 ? 2 : 1;
    const stride = bv.byteStride ?? size * n, base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), out: number[] = [];
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) {
      const o = base + k * stride + c * size;
      out.push(a.componentType === 5126 ? view.getFloat32(o, true) : a.componentType === 5123 ? view.getUint16(o, true) : view.getUint8(o));
    }
    return out;
  };
  return gltf.meshes.flatMap(m => m.primitives).flatMap(p => {
    const pos = read(p.attributes.POSITION!), joint = read(p.attributes.JOINTS_0!), material = gltf.materials[p.material]!.name;
    return Array.from({ length: pos.length / 3 }, (_, i) => ({ material, bone: gltf.nodes[gltf.skins[0]!.joints[joint[i * 4]!]!]!.name!, x: pos[i * 3]!, y: pos[i * 3 + 1]! }));
  });
}
const limbOf = (bone: string): LimbId => /clavicle|upperArm|foreArm|hand/.test(bone) ? (bone.endsWith('.l') ? 'armL' : 'armR') : 'torso';

describe.each([['imp', impSrc, impKit], ['kiln', kilnSrc, kilnKit]] as const)('%s kit: the clawed hands', (_name, blob, kit) => {
  const doc = parseBlob(blob), body = buildBody(compileBlob(doc, compileFace(doc))), verts = vertices(kit);
  const attached = (b: typeof body, bone: string) => kitPieceAttached(limbOf(bone), kitSupportKey(bone), kitSupportIndex(b));

  it('each hand rides its own hand bone, on its own side', () => {
    const hands = verts.filter(v => v.material === 'clawskin');
    expect([...new Set(hands.map(v => v.bone))].sort()).toEqual(['hand.l', 'hand.r']);
    for (const side of ['l', 'r'] as const) {
      const own = hands.filter(v => v.bone === `hand.${side}`);
      expect(own.length).toBeGreaterThan(1000);
      expect(own.every(v => v.x * (side === 'l' ? 1 : -1) > 0)).toBe(true);
    }
  });

  it('runs no metal along an arm', () => {
    expect(verts.filter(v => /metal/.test(v.material) && limbOf(v.bone) !== 'torso')).toEqual([]);
  });

  it.each(['armL', 'armR'] as const)('the hand sheds with %s, whole or cut at the shoulder', limb => {
    const bone = `hand.${limb === 'armL' ? 'l' : 'r'}`;
    expect(attached(body, bone)).toBe(true);
    const cluster = body.clusters.find(c => c.limb === limb)!;
    const order = chainOrder(body, cluster, body.clusters.find(c => c.limb === 'torso')!.center);
    expect(attached(severLimb(body, limb).body, bone), 'whole').toBe(false);
    expect(attached(severDistal(body, { limb, fromPrim: order[1]! }).body, bone), 'at the shoulder').toBe(false);
  });
});
