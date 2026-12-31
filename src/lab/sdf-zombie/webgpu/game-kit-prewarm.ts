// src/lab/sdf-zombie/webgpu/game-kit-prewarm.ts
//
// KIT PRE-WARM: every cast kit mesh is drawn once, one build a step, before the player first sees it (teratoma
// first-sight hitch, 2026-10-28). A character kit (kit-overlay.ts) is a set of skinned glTF
// meshes, frustum-culled like anything else, so three built each kit material's node material and pipeline the first
// frame it entered the view: on E1M1, turning toward the room-1 floaters built horn, iron, cacoeye, chrome, led and
// ventglow in one 0.8 s frame.
//
// HELD PROPS TOO (2026-10-28): a soldier's gun (held-prop.ts) is the same kind of frustum-culled glTF, and built its
// materials at first sight the same way (20-30 ms each). It is warmed like a kit, keyed by character + 'prop'.
//
// THE REAL MESH, NOT A STAND-IN. The game-kit-eye / game-meat-gib warm draws a degenerate copy, which works because
// those materials are the game's own. A kit's render key is the glTF's: its geometry's attribute set (skin indices and
// weights, vertex colours, `_glow`), the skeleton, the material, KitLightsNode. A copy that missed any of those would
// warm a pipeline nothing draws. So the step turns off frustum culling on ONE real kit mesh, the renderer draws it where
// it stands (off-screen; the shadow pass skips it, a kit casts none), and the next step turns culling back on. Drawn
// out of view at real scale is still invisible: nothing in the frustum changes, and a mesh in the frustum was being
// drawn anyway. ONLY ONCE POSED: before its first pose a kit is a bind pose at the world origin, where a Doom level
// starts the player, and forcing it drew the cast's pieces one by one around the camera (2026-11-02). renderer.compileAsync is not an option in r186: it builds against a default render context whose keys
// do not match the real pass (3079ce7d).
//
// ONE BUILD A STEP keeps each frame to one material build (30-80 ms CPU each, headless, E1M1). The kits share one environment (kit-overlay.ts
// kitEnvironment), so every instance of a character shares the builds its first instance made: a character's meshes are
// warmed one a step (keyed by character + mesh + material name), then each instance is drawn whole in one step, which
// costs only draws, and catches any material that does not share. Kits that finish loading later, and actors spawned
// later, are picked up the same way.
//
// NOT IN BOOT'S WARM FRAME (game-main warmPipelines, behind the loader). Tried: every loaded kit forced into that one
// draw built its materials there, and every one was built AGAIN at first sight (E1M1, 2026-10-28): the warm frame's
// builder key is not play's (likely its flipped-visible objects change the scene light list). Warm in play.
// Detached, unskinned debris has its own material variants. Those do match the loader draw (warmDetachedKit).
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';

export interface KitPrewarm {
  /** Restore the meshes forced last step; force the next unwarmed kit mesh (or instance) to draw this frame. True when
   *  it forced a NEW mesh (a build this frame), so the level pre-warm (game-level-prewarm.ts) holds its own. */
  step(build?: boolean): boolean;
  /** Only the selected mesh may draw when a hidden root is shown solely for warming. */
  limitHiddenRoot(root: THREE.Object3D | null): void;
  /** The kit or prop root whose meshes this step forces, or null. On a sector level its visibility is the sight
   *  cull's (game-render-controls syncKitVisibility), which keeps this one shown for the step: a body behind a wall
   *  has its kit and gun hidden, and they would otherwise build the frame it walks into view. */
  readonly forcedRoot: THREE.Object3D | null;
  /** Kit meshes not drawn yet, plus kits still loading (0 = all warm). */
  readonly pending: number;
  /** Forget everything (a cast rebuild). */
  clear(): void;
}

export function createKitPrewarm(ctx: GameContext): KitPrewarm {
  /** Character + mesh + material keys whose first build has been drawn. */
  const warmed = new Set<string>();
  /** Kit instances drawn whole once their character's keys were warm. */
  let done = new WeakSet<THREE.Object3D>();
  let forced: THREE.Object3D[] = [];
  let forcedRoot: THREE.Object3D | null = null;
  let pending = 0;
  // A kit hidden behind a wall can still be in the camera frustum. Showing the whole
  // root for one build would also build its siblings. Layers leave the bone tree intact.
  const masks = new Map<THREE.Object3D, number>();
  function limitHiddenRoot(root: THREE.Object3D | null): void {
    for (const [mesh, mask] of masks) mesh.layers.mask = mask;
    masks.clear();
    if (!root || root !== forcedRoot || forced.length !== 1) return;
    if (!ctx.world.zoneCull || ctx.boot.deferredMode) return;
    root.traverse(m => {
      if (!(m as THREE.Mesh).isMesh || m === forced[0]) return;
      masks.set(m, m.layers.mask);
      m.layers.mask = 0;
    });
  }
  function restore(): void {
    limitHiddenRoot(null);
    for (const m of forced) m.frustumCulled = true;
    forced = [];
    forcedRoot = null;
  }
  return {
    limitHiddenRoot,
    get pending() { return pending; },
    get forcedRoot() { return forcedRoot; },
    step(build = true) {
      restore();
      pending = 0;
      let repeat: { root: THREE.Object3D; meshes: THREE.Mesh[] } | undefined;
      let built = false;
      for (const a of ctx.world.actors) {
        const view = a.character;
        if (!view) continue;
        if ((!view.kit || !view.kit.posed) && view.entry.kit) pending++;
        // The kit, then the held prop (a prop that has not loaded yet is picked up when it has; it is not pending,
        // since an unarmed character never loads one).
        for (const [root, part] of [[view.kit?.posed && view.kit.object, 'kit'], [view.prop?.posed && view.prop.object, 'prop']] as const) {
          // Hidden: by the sight cull on a sector level (warm it anyway, forcedRoot), else by its owner (wait).
          if (!root || done.has(root) || (!root.visible && !ctx.world.sightOccluder)) continue;
          const name = `${a.characterName()}|${part}`;
          const meshes: THREE.Mesh[] = [], fresh: { mesh: THREE.Mesh; key: string }[] = [];
          root.traverse(o => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh || !mesh.visible || !mesh.frustumCulled) return;
            meshes.push(mesh);
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
            const key = `${name}|${mesh.name}|${mats.map(m => m.name).join(',')}`;
            if (!warmed.has(key)) fresh.push({ mesh, key });
          });
          // Then the whole instance, in one step: its builds are shared with the first instance's, so it costs draws,
          // unless a material of it is not shared after all, which then builds here and not at first sight.
          pending += fresh.length + 1;
          if (!build || forcedRoot) continue;
          if (fresh.length === 0) {
            // On sector maps a long run of duplicate actors can starve an unseen kit.
            repeat ??= { root, meshes };
            if (ctx.world.zoneCull && !ctx.boot.deferredMode) continue;
          } else {
            warmed.add(fresh[0]!.key);
            forced = [fresh[0]!.mesh];
            built = true;
          }
          forcedRoot = root;
        }
      }
      if (!built && repeat) {
        done.add(repeat.root);
        forced = repeat.meshes;
        forcedRoot = repeat.root;
      }
      if (forcedRoot) pending--;
      for (const m of forced) m.frustumCulled = false;
      return built;
    },
    clear() {
      restore();
      warmed.clear();
      done = new WeakSet();
      pending = 0;
    },
  };
}

/** Detached pieces draw as ordinary meshes with the kit material, without the
 * skin weights or bone bindings. Stage that variant on the loader's real draw. */
export function warmDetachedKit(ctx: GameContext): (() => void) | undefined {
  if (!ctx.world.zoneCull || ctx.boot.deferredMode) return;
  const roots = new Set<string>();
  const group = new THREE.Group();
  const textured = new THREE.BoxGeometry(0, 0, 0);
  const plain = new THREE.BoxGeometry(0, 0, 0).deleteAttribute('uv');
  for (const actor of ctx.world.actors) {
    const view = actor.character;
    if (!view?.kit || !(view.entry.kitSheds || view.entry.armoured)) continue;
    const name = actor.characterName();
    if (roots.has(name)) continue;
    roots.add(name);
    const seen = new Set<string>();
    view.kit.object.traverse(o => {
      const source = o as THREE.SkinnedMesh;
      if (!source.isSkinnedMesh) return;
      const material = source.material;
      if (Array.isArray(material) || !(material as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
      // kit-damage always emits normals. It only emits UVs if authored, and
      // the presence of that attribute changes Three's shader cache key.
      const geometry = source.geometry.hasAttribute('uv') ? textured : plain;
      const key = material.uuid + geometry.uuid;
      if (seen.has(key)) return;
      seen.add(key);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      group.add(mesh);
    });
  }
  ctx.boot.handle.scene.add(group);
  return () => {
    group.removeFromParent();
    plain.dispose();
    textured.dispose();
  };
}
