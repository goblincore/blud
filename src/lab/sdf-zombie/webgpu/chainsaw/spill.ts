// src/lab/sdf-zombie/webgpu/chainsaw/spill.ts
//
// Draw the loose ends of the gut tubes on the falling half that still carries their roots.
import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import type { Vec3 } from '../../types';
import { planSawSpill, stepSawSpill, type SpillTube } from '../../saw-spill';
import { lerp } from '../../vec';

export interface SawSpill {
  group: THREE.Group;
  moved(dt: number, floorY?: number): void;
}

const SIDES = 9;
const STEP = 1 / 60;
const TAU = 2 * Math.PI;
const circle = Array.from({ length: SIDES }, (_, j) => [Math.cos(TAU * j / SIDES), Math.sin(TAU * j / SIDES)] as const);

/** One small draw, including the wet lip and the dark lumen of each torn end. The
 * chunk already owns material and geometry disposal. No actor references survive. */
export function attachSawSpill(
  loops: readonly Vec3[][], normal: Vec3, bar: Vec3, positive: THREE.Group, negative: THREE.Group, lights?: THREE.LightsNode,
): SawSpill | undefined {
  const plan = planSawSpill(loops, normal, bar);
  if (!plan) return;
  const { tubes, outward } = plan;
  const group = plan.positive ? positive : negative;
  const count = tubes[0]!.chain.nodes.length;
  const last = 3 * (count - 2) + 2; // three samples of each quadratic bend, plus endpoints
  const rings = last + 4;
  const vertices = tubes.length * rings * SIDES;
  const positions = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const normals = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.BufferAttribute(new Float32Array(vertices * 3), 3);
  const radii = new Float32Array(vertices);
  const indices: number[] = [];
  for (const [k, tube] of tubes.entries()) {
    for (let i = 0; i < rings; i++) {
      // Alternating inflated sections and fine pinched creases, fixed to the tube as it bends.
      const groove = (0.5 + 0.5 * Math.cos(i * (k ? 1.24 : 1.73) + 0.48 * Math.sin(i))) ** 4;
      for (let j = 0; j < SIDES; j++) {
        const index = (k * rings + i) * SIDES + j;
        const vein = Math.cos(j * 2.1 + 0.8 * Math.sin(i * 0.6));
        const tone = (0.87 + 0.10 * vein) * (1 - groove * 0.36);
        radii[index] = tube.radius * (1 - groove * 0.16 + 0.035 * vein);
        colors.setXYZ(index, tone, tone * (k ? 0.10 : 0.18), tone * 0.115);
        if (i > last) {
          const lip = i === last + 1;
          radii[index] = tube.radius * (lip ? 0.78 : i === last + 2 ? 0.61 : 0);
          if (lip) colors.setXYZ(index, 1, 0.43, 0.26);
          else colors.setXYZ(index, i === last + 2 ? 0.20 : 0.02, 0.004, 0.007);
        }
        if (i === 0) continue;
        const next = index + (j === SIDES - 1 ? 1 - SIDES : 1);
        indices.push(index - SIDES, next - SIDES, index, next - SIDES, next, index);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions).setAttribute('normal', normals).setAttribute('color', colors);
  geometry.setIndex(indices);
  const material = new THREE.MeshPhysicalNodeMaterial({
    vertexColors: true, color: new THREE.Color(0.050, 0.034, 0.031), roughness: 0.42,
    clearcoat: 0.23, clearcoatRoughness: 0.34,
  });
  material.emissiveNode = attribute('color', 'vec3').mul(0.096);
  if (lights) material.lightsNode = lights;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sawn-gut';
  mesh.frustumCulled = false;
  group.add(mesh);

  const inverse = new THREE.Matrix4(), normalMatrix = new THREE.Matrix3();
  const world = new THREE.Vector3(), tangent = new THREE.Vector3(), radial = new THREE.Vector3();
  const u = new THREE.Vector3(), v = new THREE.Vector3();
  const controls = Array.from({ length: count }, () => new THREE.Vector3());
  const path = Array.from({ length: rings }, () => new THREE.Vector3());
  function draw(tube: SpillTube, k: number) {
    // The chain is stepped in world coordinates. Its render vertices belong to the
    // anatomy group, which also takes care of translation, squash and eventual removal.
    for (let i = 1; i < count; i++) controls[i]!.fromArray(tube.chain.nodes[i]!.pos).applyMatrix4(inverse);
    controls[0]!.fromArray(tube.root);
    path[0]!.copy(controls[0]!).addScaledVector(world.fromArray(outward), -0.012);
    let ring = 1;
    for (let i = 1; i < count - 1; i++) {
      for (let j = 0; j < 3; j++) {
        const t = j / 3, a = 0.5 * (1 - t) ** 2, c = 0.5 * t * t;
        path[ring++]!.copy(controls[i]!).multiplyScalar(1 - a - c)
          .addScaledVector(controls[i - 1]!, a).addScaledVector(controls[i + 1]!, c);
      }
    }
    path[last - 1]!.lerpVectors(controls[count - 2]!, controls[count - 1]!, 0.5);
    path[last]!.copy(controls[count - 1]!);
    for (let i = 0; i < rings; i++) {
      if (i <= last) {
        tangent.subVectors(path[Math.min(last, i + 1)]!, path[Math.max(0, i - 1)]!);
        if (tangent.lengthSq() < 1e-10) tangent.fromArray(outward);
        tangent.normalize();
        if (i === 0) u.fromArray(bar);
        // Carry the previous radial frame around each bend without a twist.
        if (Math.abs(u.dot(tangent)) > 0.99) {
          if (Math.abs(tangent.x) < 0.8) u.set(1, 0, 0);
          else u.set(0, 0, 1);
        }
        v.crossVectors(tangent, u).normalize();
        u.crossVectors(v, tangent);
      } else {
        const inset = i === last + 1 ? 0.003 : i === last + 2 ? -0.001 : -0.009;
        path[i]!.copy(path[last]!).addScaledVector(tangent, inset);
      }
      const p = path[i]!;
      for (let j = 0; j < SIDES; j++) {
        const [x, y] = circle[j]!;
        const idx = (k * rings + i) * SIDES + j;
        const r = radii[idx]!;
        radial.copy(u).multiplyScalar(x).addScaledVector(v, y);
        positions.setXYZ(idx, p.x + radial.x * r, p.y + radial.y * r, p.z + radial.z * r);
        if (i > last) radial.multiplyScalar(i === last + 1 ? 0.18 : -0.65).addScaledVector(tangent, 0.8).normalize();
        normals.setXYZ(idx, radial.x, radial.y, radial.z);
      }
    }
  }

  let age = 0, debt = 0;
  const spill: SawSpill = {
    group,
    moved(dt, floorY = 0) {
      inverse.copy(group.matrix).invert();
      normalMatrix.getNormalMatrix(group.matrix);
      const face = world.fromArray(outward).applyNormalMatrix(normalMatrix).toArray();
      debt += Math.min(dt, 0.1);
      const steps = Math.floor(debt / STEP);
      debt -= steps * STEP;
      for (const [k, tube] of tubes.entries()) {
        const from = tube.chain.nodes[0]!.pos, to = world.fromArray(tube.root).applyMatrix4(group.matrix).toArray();
        for (let i = 1; i <= steps; i++) {
          stepSawSpill(tube, lerp(from, to, i / steps), face, age + i * STEP, STEP, floorY);
        }
        draw(tube, k);
      }
      age += steps * STEP;
      positions.needsUpdate = normals.needsUpdate = true;
      if (age >= 1.65) {
        geometry.computeBoundingSphere();
        mesh.frustumCulled = true;
        spill.moved = () => {};
      }
    },
  };
  return spill;
}
