// src/lab/sdf-zombie/webgpu/egg-shell.ts
//
// The GPU half of a character's translucent egg shell (egg-shell-look.ts says what and why). One ellipsoid mesh per
// wearer, in the character effects scene (character-effects.ts: drawn after the SDF composite, depth-tested against
// the finished flesh), shaded by egg-shell.wgsl.ts. character-view.ts makes one when the registry entry has a
// `shell`, poses it from the shell bone's frame every frame, hides it when the body gibs, and disposes it with the
// rest of the equipment.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { cameraPosition, positionWorld, uniform, wgslFn } from 'three/tsl';
import type { BoneFrame3 } from '../rig-frames';
import { shellPlacement, type EggShellSpec } from '../egg-shell-look';
import { EGG_GAUSS, EGG_RAY, EGG_VEINS } from './egg.wgsl';
import { SHELL_ROT, shellShade } from './egg-shell.wgsl';

type Include = NonNullable<Parameters<typeof wgslFn>[1]>[number];

/** The mesh is this much larger than the analytic ellipsoid, so its facets never cut inside it (a fragment whose ray
 *  misses the true ellipsoid draws nothing). */
const MESH_PAD = 1.025;

export interface EggShell {
  readonly object: THREE.Mesh;
  /** Follow the shell bone. A missing frame (the bone severed, or not built) hides the shell. */
  pose(frames: ReadonlyMap<string, BoneFrame3>): void;
  /** The body gibbed: the egg is gone. */
  burst(): void;
  /** Back to whole (the lab's respawn). */
  reset(): void;
  dispose(): void;
}

export function createEggShell(spec: EggShellSpec): EggShell {
  const inc = (fn: ReturnType<typeof wgslFn>) => fn as unknown as Include;
  const shade = wgslFn(shellShade(spec),
    [inc(wgslFn(EGG_RAY)), inc(wgslFn(EGG_GAUSS)), inc(wgslFn(EGG_VEINS)), inc(wgslFn(SHELL_ROT))]);
  const c = uniform(new THREE.Vector3());
  const q = uniform(new THREE.Vector4(0, 0, 0, 1));
  const v3 = (v: readonly number[]) => uniform(new THREE.Vector3(v[0], v[1], v[2]));
  const mat = new MeshBasicNodeMaterial();
  mat.colorNode = shade({
    wpos: positionWorld, eye: cameraPosition, c, q,
    semi: v3(spec.semi),
    look: uniform(new THREE.Vector4(spec.film, spec.milk, spec.veins, spec.gloss)),
    tint: v3(spec.tint), rim: v3(spec.rim), vein: v3(spec.vein), glow: v3(spec.glow),
  }) as never;
  mat.transparent = true;
  mat.premultipliedAlpha = true;
  mat.blending = THREE.NormalBlending;
  mat.depthWrite = false;
  mat.depthTest = true;
  mat.side = THREE.FrontSide;
  mat.fog = false;
  mat.name = 'egg-shell';

  const geo = new THREE.SphereGeometry(1, 48, 32);
  const object = new THREE.Mesh(geo, mat);
  object.name = 'EggShell';
  object.scale.set(spec.semi[0] * MESH_PAD, spec.semi[1] * MESH_PAD, spec.semi[2] * MESH_PAD);
  object.castShadow = false;
  object.receiveShadow = false;
  object.frustumCulled = true;
  object.visible = false;
  let burst = false;

  return {
    object,
    pose(frames) {
      const f = burst ? undefined : frames.get(spec.bone);
      object.visible = !!f;
      if (!f) return;
      const p = shellPlacement(spec, f);
      object.position.set(p.centre[0], p.centre[1], p.centre[2]);
      object.quaternion.set(p.quat[0], p.quat[1], p.quat[2], p.quat[3]);
      c.value.set(p.centre[0], p.centre[1], p.centre[2]);
      q.value.set(p.quat[0], p.quat[1], p.quat[2], p.quat[3]);
    },
    burst() { burst = true; object.visible = false; },
    reset() { burst = false; },
    dispose() {
      object.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}
