// src/lab/sdf-zombie/webgpu/egg-shell.ts
//
// The GPU half of a character's translucent egg shell (egg-shell-look.ts says what and why). One ellipsoid mesh per
// wearer, in the character effects scene (character-effects.ts: drawn after the SDF composite, depth-tested against
// the finished flesh), shaded by egg-shell.wgsl.ts. character-view.ts makes one when the registry entry has a
// `shell`, poses it from the shell bone's frame every frame, hides it when the body gibs, and disposes it with the
// rest of the equipment.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { cameraPosition, normalWorld, positionWorld, uniform, wgslFn } from 'three/tsl';
import type { BoneFrame3 } from '../rig-frames';
import { shellPlacement, shellSurfacePoint, type EggShellSpec } from '../egg-shell-look';
import { EGG_GAUSS, EGG_RAY, EGG_VEINS } from './egg.wgsl';
import { SHELL_ROT, shellShade } from './egg-shell.wgsl';

type Include = NonNullable<Parameters<typeof wgslFn>[1]>[number];

/** The bounding ellipsoid the shader finds the egg's BACK on: the semi-axes grown by the shape's biggest outward
 *  terms (the rear's taper, the lumps, the bend), so a ray through the imperfect egg still crosses it. */
function boundSemi(spec: EggShellSpec): [number, number, number] {
  const sh = spec.shape;
  if (!sh) return [spec.semi[0], spec.semi[1], spec.semi[2]];
  const g = (1 + sh.taper) * (1 + sh.lumps);
  return [spec.semi[0] * (g + sh.bend), spec.semi[1] * g * (1 + sh.hump), spec.semi[2] * (1 + sh.lumps)];
}

/** The egg's mesh: a UV sphere pushed onto shellSurfacePoint, normals recomputed. */
function shellGeometry(spec: EggShellSpec): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 64, 40);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const u: [number, number, number] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const n = Math.hypot(u[0], u[1], u[2]) || 1;
    const p = shellSurfacePoint(spec.semi, spec.shape, [u[0] / n, u[1] / n, u[2] / n]);
    pos.setXYZ(i, p[0], p[1], p[2]);
  }
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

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
    wpos: positionWorld, nw: normalWorld, eye: cameraPosition, c, q,
    semi: v3(boundSemi(spec)),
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

  const geo = shellGeometry(spec);
  const object = new THREE.Mesh(geo, mat);
  object.name = 'EggShell';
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
