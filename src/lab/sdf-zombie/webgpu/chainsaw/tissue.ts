// src/lab/sdf-zombie/webgpu/chainsaw/tissue.ts
//
// Draws wet strands across a separating torso, then lets each torn end recoil and slump against its own cut face.
import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import type { Primitive, Vec3 } from '../../types';
import { tissueAxes, tissueRuptures, tissueBridges, type TissueBridge } from '../../saw-tissue';

const SIDES = 7, RINGS = 8;
const SETTLE = 0.29;
const TAU = 2 * Math.PI;
const settled = () => {};

export interface TissuePair {
  moved(dt: number): void;
  release(): void;
}

function makeTails(group: THREE.Group, bridges: TissueBridge[], lights?: THREE.LightsNode) {
  const geometry = new THREE.BufferGeometry();
  const count = bridges.length * SIDES * RINGS;
  const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const indices: number[] = [];
  let vertex = 0;
  for (const b of bridges) {
    const pale = b.radius < 0.008;
    for (let ring = 0; ring < RINGS; ring++) {
      for (let j = 0; j < SIDES; j++, vertex++) {
        // Striations run the length of the fibres. Keep the buried transition dark.
        const tone = (ring === 0 ? 0.27 : 0.72 + 0.16 * Math.cos(b.phase)) + 0.22 * Math.sin(j * 4.5 + ring * 0.6 + b.phase);
        color.setXYZ(vertex, tone * (pale ? 1.16 : 0.83), tone * (pale ? 0.20 : 0.031), tone * (pale ? 0.14 : 0.038));
        if (ring === 0) continue;
        const next = vertex + (j === SIDES - 1 ? 1 - SIDES : 1);
        indices.push(vertex - SIDES, next - SIDES, vertex, next - SIDES, next, vertex);
      }
    }
  }
  geometry.setAttribute('position', position).setAttribute('normal', normal).setAttribute('color', color);
  geometry.setIndex(indices);
  const material = new THREE.MeshPhysicalNodeMaterial({
    vertexColors: true, color: new THREE.Color(0.054, 0.031, 0.026), roughness: 0.45,
    clearcoat: 0.16, clearcoatRoughness: 0.39,
  });
  material.emissiveNode = attribute('color', 'vec3').mul(0.094);
  if (lights) material.lightsNode = lights;
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sawn-tissue';
  mesh.frustumCulled = false; // dynamic bounds until the strands have torn and settled
  group.add(mesh);
  return { group, mesh, geometry, position, normal, inverse: new THREE.Matrix4(), down: new THREE.Vector3() };
}

/** The two small dynamic meshes are children of the existing anatomy groups, so each torn end follows its
 *  own piece for free after settling. The attachments already handle visibility, depth and material disposal. */
export function attachSawTissue(
  prims: readonly Primitive[], point: Vec3, normal: Vec3, positive: THREE.Group, negative: THREE.Group, lights?: THREE.LightsNode,
  bar: Vec3 = [0, 0, -1],
): TissuePair | undefined {
  const bridges = tissueBridges(prims, point, normal, bar);
  if (!bridges.length) return;
  const lifetime = Math.max(...bridges.map(b => b.limit)) + SETTLE;
  const sides = [makeTails(positive, bridges, lights), makeTails(negative, bridges, lights)] as const;
  const gaps = bridges.map(() => [new THREE.Vector3(), new THREE.Vector3()] as const);
  const breaks = bridges.map((): number | null => null);
  const outward = new THREE.Vector3(...normal).normalize();
  const axes = tissueAxes(outward.toArray() as Vec3, bar);
  const depth = new THREE.Vector3(...axes.depth);
  // Stagger opposing roots along the grain. Keeping the offset inside the
  // original clearance prevents exposed ends hovering just off the skin.
  const along = new THREE.Vector3(...axes.along);
  const roots = bridges.map(b => {
    const center = new THREE.Vector3(...b.root);
    const drift = Math.sin(b.phase * 2.7) * Math.min(0.018, b.radius * 0.75);
    return [center.clone().addScaledVector(along, drift), center.addScaledVector(along, -drift)] as const;
  });
  const a = new THREE.Vector3(), b = new THREE.Vector3(), tip = new THREE.Vector3(), curve = new THREE.Vector3();
  const tangent = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), radial = new THREE.Vector3();
  const path = Array.from({ length: RINGS }, () => new THREE.Vector3());
  let age = 0;

  function draw(k: number, side: 0 | 1, sinceBreak: number | null) {
    const { position, normal, down } = sides[side];
    const strand = bridges[k]!, root = roots[k]![side], gap = gaps[k]![side];
    const sign = side === 0 ? -1 : 1;
    const t = sinceBreak ?? 0;
    const phase = strand.phase + side * 3.1;
    const recoil = 1 - Math.exp(-t * 27) * Math.cos(24 * t);
    const settle = 1 - Math.exp(-t * 16);
    const length = 0.5 + 0.5 * Math.cos(phase);
    const tail = 0.015 + 0.071 * length + 0.6 * strand.radius;
    tip.copy(gap).multiplyScalar(1 - recoil).addScaledVector(outward, sign * (0.004 + 0.010 * length) * recoil)
      .addScaledVector(down, tail * settle).addScaledVector(depth, 0.022 * Math.sin(phase) * recoil);
    // Torn ends fall onto an upward-facing cut. Lay them over the surface instead of letting
    // gravity bury them inside the lower half. Ends suspended from the chest can hang freely.
    const landed = Math.max(0, -sign * down.dot(outward)) * tail * settle;
    tip.addScaledVector(outward, sign * landed).addScaledVector(along, Math.cos(phase * 3) * landed * 0.65);
    const loose = 1 - Math.min(1, gap.length() * 1.8 / strand.span);
    curve.copy(down).multiplyScalar((0.003 + 0.018 * loose) * (1 - settle))
      .addScaledVector(outward, sign * (0.004 + 0.42 * strand.radius) * recoil)
      .addScaledVector(depth, Math.cos(phase) * (0.005 + strand.radius * 0.28));
    for (let i = 0; i < RINGS; i++) {
      const x = i / (RINGS - 1);
      path[i]!.copy(root).addScaledVector(outward, -0.013 * sign * (1 - x))
        .addScaledVector(tip, x).addScaledVector(curve, 4 * x * (1 - x));
    }
    for (let i = 0; i < RINGS; i++) {
      const x = i / (RINGS - 1);
      const p = path[i]!;
      tangent.subVectors(path[Math.min(RINGS - 1, i + 1)]!, path[Math.max(0, i - 1)]!).normalize();
      u.crossVectors(Math.abs(depth.dot(tangent)) > 0.995 ? along : depth, tangent).normalize();
      v.crossVectors(tangent, u);
      // A torn, bulbous base tapering to a thin, stretched neck. The last ring pinches shut on rupture.
      const neck = 0.17 + 0.28 * loose + (0.02 + 0.14 * length) * settle;
      const radius = strand.radius * (neck + (1 - neck) * (1 - x) ** 2)
        * (i === RINGS - 1 && sinceBreak !== null ? 0 : 1 + 0.17 * Math.sin(phase + i * 2.3));
      for (let j = 0; j < SIDES; j++) {
        const theta = TAU * j / SIDES;
        const r = radius * (1 + 0.13 * Math.cos(3 * theta + i + phase));
        radial.copy(u).multiplyScalar(Math.cos(theta)).addScaledVector(v, Math.sin(theta));
        const idx = (k * RINGS + i) * SIDES + j;
        position.setXYZ(idx, p.x + radial.x * r, p.y + radial.y * r, p.z + radial.z * r);
        radial.addScaledVector(tangent, 0.28 * (1 - x)).normalize();
        normal.setXYZ(idx, radial.x, radial.y, radial.z);
      }
    }
  }

  function update(dt: number) {
    age += dt;
    for (const side of sides) {
      side.inverse.copy(side.group.matrix).invert();
      side.down.set(0, -1, 0).transformDirection(side.inverse);
    }
    for (let k = 0; k < bridges.length; k++) {
      const root = roots[k]!, strand = bridges[k]!;
      if (breaks[k] === null) {
        a.copy(root[0]).applyMatrix4(positive.matrix);
        b.copy(root[1]).applyMatrix4(negative.matrix);
        if (tissueRuptures(strand, a.distanceTo(b), age)) breaks[k] = age;
        a.lerp(b, strand.split);
        for (const side of [0, 1] as const) {
          gaps[k]![side].copy(a).applyMatrix4(sides[side].inverse).sub(root[side]).clampLength(0, 0.35);
        }
      }
      const sinceBreak = breaks[k] === null ? null : age - breaks[k]!;
      draw(k, 0, sinceBreak);
      draw(k, 1, sinceBreak);
    }
    for (const side of sides) side.position.needsUpdate = side.normal.needsUpdate = true;
  }

  // Both transforms must be from the same tick, regardless of pool order. On early eviction snap immediately
  // and leave the survivor with a short stump. Drop both references when the animation is finished.
  let moved = false;
  const pair: TissuePair = {
    moved(dt) {
      moved = !moved;
      if (moved) return;
      update(dt);
      if (age >= lifetime) finish();
    },
    release() {
      breaks.fill(age - SETTLE);
      update(0);
      finish();
    },
  };
  function finish() {
    for (const { geometry, mesh } of sides) {
      geometry.computeBoundingSphere();
      mesh.frustumCulled = true;
    }
    pair.moved = pair.release = settled;
  }
  return pair;
}
