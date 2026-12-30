// src/lab/sdf-zombie/webgpu/pistol-grip.ts
//
// Shade contact between the two pistol hands and under the back of the slide.
import * as T from 'three/webgpu';
import { float, output, positionWorld, uniform, vec4, wgslFn } from 'three/tsl';
import type { ViewmodelLights } from './viewmodel-lights';

// Each palm casts a soft capsule onto the opposite hand. Measure in the
// pistol's unscaled frame so the crease follows the grip at any lens or aim.
// Attenuate the highlight too, or the lamp washes out the seam under VHS.
const shade = wgslFn(`
fn gripShade(lit: vec4f, p: vec3f, palm: vec3f, wrist: vec3f, support: f32) -> vec4f {
  let axis = wrist - palm;
  let t = clamp(dot(p - palm, axis) / max(dot(axis, axis), 1e-8), 0., 1.);
  let delta = p - palm - axis * t;
  let d = length(delta * vec3f(1., .66, 1.));
  let crease = smoothstep(.026, .053, d);
  let back = length(max(abs(p - vec3f(0., -.012, .017)) - vec3f(.018, .014, .030), vec3f(0.)));
  let shadow = mix(.24, 1., smoothstep(.0, .047, back));
  // The firing thumb stays against the frame. Its tapered shadow falls
  // only on the support hand and vanishes as the hand leaves the grip.
  let u = clamp((.021 - p.z) / .054, 0., 1.);
  let thumb = mix(vec3f(-.0355, -.029, .021), vec3f(-.023, -.031, -.033), u);
  let gap = length(p - thumb) - mix(.013, .001, u);
  let contact = 1. - support * .53 * (1. - smoothstep(.0, .013, gap));
  return vec4f(lit.rgb * contact * shadow * mix(.055, 1., crease), lit.a);
}`);

/** Install after ownLights, strictly on the pistol's private skin meshes.
 * Leave the claws, bracers and all other weapon materials alone. */
export function shadePistolGrip(gun: T.Object3D, lights: ViewmodelLights) {
  const inverse = new T.Matrix4();
  const toGun = uniform(inverse).onRenderUpdate(() => inverse.copy(gun.matrixWorld).invert());
  const point = toGun.mul(vec4(positionWorld, 1)).xyz;
  return (arm: T.Object3D, side: 'L' | 'R', hand: T.Object3D, other: T.Object3D, heel: T.Vector3) => {
    const wrist = arm.getObjectByName('wrist-skin-' + side) as T.Mesh;
    const original = wrist.material;
    if (!(original instanceof T.MeshStandardNodeMaterial)) return;
    const material = original.clone();
    const end = uniform(new T.Vector3());
    material.outputNode = shade({
      lit: output, p: point, palm: uniform(other.position), wrist: end,
      support: float(side === 'L' ? 1 : 0),
    });
    lights.track(material);
    wrist.material = material;
    hand.traverse(o => {
      if (o instanceof T.Mesh && o.material === original) o.material = material;
    });
    return () => {
      end.value.copy(heel).applyQuaternion(other.quaternion).add(other.position);
    };
  };
}
