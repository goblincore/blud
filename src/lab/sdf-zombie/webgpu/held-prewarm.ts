// src/lab/sdf-zombie/webgpu/held-prewarm.ts
//
// Build the materials of weapons still in their holsters, one a frame, so the first draw of each one is not a freeze.
//
// A holstered weapon's rig is hidden, so three built its materials the frame it first came out: about 70 ms for the
// chainsaw, 5-20 ms a material. Like the enemies' kits (game-kit-prewarm.ts) each one is drawn here once in the real
// pass first, with zero instances: three builds the node material, bindings and pipeline, and draws nothing.
import * as THREE from 'three/webgpu';
import { isLit } from './viewmodel-lights';

/** Frames between two looks for new meshes once everything held is built (a weapon's model loads after the gun). */
const REST_FRAMES = 60;

/** Not `uuid`: three copies it onto the node material it makes of a core one, so each weapon's arms, with their own
 *  light list, carry the same one. */
const ids = new WeakMap<THREE.Material, number>();
let nextId = 0;

/** What three keys a build on: meshes that share it share the build. */
function buildKey(mesh: THREE.Mesh, m: THREE.Material): string {
  const bones = (mesh as THREE.SkinnedMesh).isSkinnedMesh ? (mesh as THREE.SkinnedMesh).skeleton?.bones.length : '';
  const attributes = Object.entries(mesh.geometry.attributes).map(([name, a]) => `${name}${a.itemSize}${a.normalized}`).sort();
  if (!ids.has(m)) ids.set(m, nextId++);
  return [ids.get(m), m.version, attributes.join(), !!mesh.geometry.index, bones, mesh.receiveShadow].join('|');
}

/** Call before the held weapon is drawn. Forces the next hidden mesh that is not built yet into this frame's draw, and
 *  returns the undo to run after it, or null when there is nothing to build. The game reads the rigs' `visible`, so the
 *  undo must run in the same frame. */
export function createHeldPrewarm(anchor: THREE.Object3D): () => (() => void) | null {
  const built = new Set<string>();
  let rest = 0;
  const shown = (o: THREE.Object3D): boolean => {
    for (let p: THREE.Object3D | null = o; p && p !== anchor; p = p.parent) if (!p.visible) return false;
    return true;
  };
  return () => {
    if (rest > 0) { rest--; return null; }
    let target: THREE.Mesh | undefined;
    anchor.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (target || !mesh.isMesh || (mesh as THREE.Mesh & { count?: number }).count === 0) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      // A lit material waits for its light list (lightHeldMeshes): it would build again with it.
      if (mats.some(m => isLit(m) && !(m as THREE.NodeMaterial).lightsNode)) return;
      const keys = mats.map(m => buildKey(mesh, m));
      if (keys.every(k => built.has(k))) return;
      for (const k of keys) built.add(k);
      target = mesh;
    });
    if (!target) { rest = REST_FRAMES; return null; }
    const mesh = target as THREE.Mesh & { count: number };
    const undo: (() => void)[] = [];
    if (shown(mesh)) {
      // Out already, but maybe past the edge of the screen (a wrist strap, before the arm swings in): draw it as it is.
      const { frustumCulled } = mesh;
      mesh.frustumCulled = false;
      return () => { mesh.frustumCulled = frustumCulled; };
    }
    let top: THREE.Object3D = mesh;
    for (let p: THREE.Object3D | null = mesh; p && p !== anchor; p = p.parent) {
      if (p.visible) continue;
      const hidden = p;
      hidden.visible = true;
      undo.push(() => { hidden.visible = false; });
      top = hidden;
    }
    // Everything else that came into view with it stays undrawn, its lights too: a light more in the scene's list
    // rebuilds every material.
    top.traverse(o => {
      if (o === mesh) return;
      const mask = o.layers.mask;
      o.layers.mask = 0;
      undo.push(() => { o.layers.mask = mask; });
    });
    const { count, frustumCulled } = mesh;
    mesh.count = 0;
    mesh.frustumCulled = false;
    undo.push(() => { mesh.count = count; mesh.frustumCulled = frustumCulled; });
    return () => { for (const f of undo) f(); };
  };
}
