// src/lab/sdf-zombie/webgpu/skeleton-spike/saw-anatomy.ts
//
// Freezes the actor's posed segment meshes at a saw cut and seals each side with marrow or gut cross sections.
import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import type { LimbId, Vec3 } from '../../types';
import { add, basisFromAxis, cross, dot, lerp, normalize, scale, sub } from '../../vec';
import type { ZombieActor } from '../game-actor';
import type { GameContext } from '../game-context';
import { buildSkeletonSources } from '../game-skeleton-actors';
import { splitTriangleMesh, type CutSurface, type CutVertex } from './saw-clip';

const BONE: Vec3 = [0.74, 0.51, 0.30], GUT: Vec3 = [0.62, 0.068, 0.052];

// Each half is one draw, independent of how many separate segments the plane passes through.
class Fragment {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  index: number[] = [];

  vertex(p: Vec3, n: Vec3, color: Vec3) {
    this.positions.push(p[0], p[1], p[2]);
    this.normals.push(n[0], n[1], n[2]);
    this.colors.push(color[0], color[1], color[2]);
  }

  surface(side: CutSurface, color: Vec3) {
    const first = this.positions.length / 3;
    for (const { p, n } of side.vertices) this.vertex(p, n, color);
    for (const i of side.index) this.index.push(first + i);
  }

  /** Build a short cuff from the true cut contour. A rounded lip around a recessed dark centre suggests the
   * internal passage of a gut tube. Compact bone surrounds an irregular reddish core. Keep the relief below
   * 6 mm, so the cut reads against the recessed flesh without turning the split into protruding spikes. */
  cap(loop: Vec3[], outward: Vec3, organ: boolean, ordinal: number): boolean {
    const { u, v } = basisFromAxis(outward);
    const center = scale(loop.reduce(add), 1 / loop.length);
    const xy = loop.map(p => new THREE.Vector2(dot(sub(p, center), u), dot(sub(p, center), v)));
    const area = THREE.ShapeUtils.area(xy);
    if (Math.abs(area) < 1e-10) return false;
    const points = area > 0 ? loop : [...loop].reverse();
    if (area < 0) xy.reverse();
    // Long concave cuts (the pelvis, ribs or a gut tube split lengthwise) may fold over themselves if inset.
    // Only build radial rings where every edge sees the centre from its interior side.
    const radial = xy.every((p, i) => p.cross(xy[(i + 1) % xy.length]!) >= -1e-10);
    const faces = radial ? null : THREE.ShapeUtils.triangulateShape(xy, []);
    if (faces && !faces.length) return false;
    const count = points.length;
    // Adjacent organ tubes overlap. Slightly stagger their ends to avoid depth ties.
    const lift = 0.004 + (ordinal % 8) * 0.00018;
    let prev = -1;
    const ring = (size: number, height: number, color: Vec3, tilt: number) => {
      const start = this.positions.length / 3;
      points.forEach((p, i) => {
        const span = sub(points[(i + 1) % count]!, points[(i + count - 1) % count]!);
        const n = normalize(add(outward, scale(normalize(cross(span, outward)), tilt)));
        const shade = 0.89 + 0.11 * Math.sin(i * 4 + ordinal);
        this.vertex(add(lerp(center, p, size), scale(outward, height)), n, scale(color, shade));
        if (prev >= 0) {
          const j = (i + 1) % count;
          this.index.push(prev + i, prev + j, start + j, prev + i, start + j, start + i);
        }
      });
      prev = start;
    };
    ring(1, 0, organ ? GUT : BONE, 6);
    ring(1, lift, organ ? [0.94, 0.24, 0.15] : [1, 0.83, 0.53], 0.5);
    if (faces) {
      // A lengthwise section through the cranium or pelvis is not solid
      // ivory. Keep the outer bony rim, but wet the broad inner surface.
      if (!organ && Math.abs(area) > 0.0015) {
        const start = this.positions.length / 3;
        points.forEach((p, i) => {
          const mottling = 0.5 + 0.5 * Math.sin(dot(p, [64, 97, 136]) + 0.3 * i);
          this.vertex(add(p, scale(outward, lift)), outward,
            lerp([0.22, 0.009, 0.006], [0.73, 0.21, 0.091], mottling));
        });
        prev = start;
      }
      for (const [a, b, c] of faces) this.index.push(prev + a!, prev + b!, prev + c!);
    } else {
      ring(organ ? 0.79 : 0.69, lift, organ ? [1, 0.43, 0.27] : [1, 0.87, 0.62], -0.23);
      ring(organ ? 0.62 : 0.59, lift * 0.7, organ ? [0.24, 0.012, 0.015] : [0.48, 0.13, 0.072], -0.65);
      const middle = this.positions.length / 3;
      this.vertex(add(center, scale(outward, lift * 0.4)), outward, organ ? [0.035, 0.001, 0.002] : [0.19, 0.023, 0.014]);
      for (let i = 0; i < count; i++) this.index.push(prev + i, prev + (i + 1) % count, middle);
    }
    return true;
  }

  group(lights?: THREE.LightsNode): THREE.Group {
    const group = new THREE.Group();
    if (!this.index.length) return group;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.index);
    const material = new THREE.MeshPhysicalNodeMaterial({
      vertexColors: true, color: new THREE.Color(0.055, 0.045, 0.041), roughness: 0.46,
      clearcoat: 0.18, clearcoatRoughness: 0.34,
    });
    // Keep the cut legible at the rim of the torch cone. The specular response still comes from the room.
    material.emissiveNode = attribute('color', 'vec3').mul(0.085);
    if (lights) material.lightsNode = lights;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'sawn-anatomy';
    group.add(mesh);
    return group;
  }
}

export interface SawLimb { limb: Exclude<LimbId, 'head' | 'torso'>; side: 1 | -1 }

/** Call before removing the actor. All groups use world-space vertices and own their geometry and material.
 * Each separate limb gets the matching side of its bone surfaces and caps, in the same order as the SDF pieces. */
export function buildSawAnatomy(
  ctx: GameContext, actor: ZombieActor, point: Vec3, normal: Vec3, separate: readonly SawLimb[] = [],
) {
  const cache = ctx.render.segMeshCache;
  if (!cache || !(Math.hypot(...normal) > 1e-8)) return null;
  const entry = ctx.render.skeletonSources.get(actor);
  const { sources } = entry?.body === actor.body ? entry : buildSkeletonSources(ctx, actor, entry?.name ?? 'zombie');
  const bodyPositive = new Fragment(), bodyNegative = new Fragment();
  const limbs = separate.map(() => new Fragment());
  const organLoops: Vec3[][] = [];
  const stats = { boneCaps: 0, organCaps: 0, boneTriangles: 0, organTriangles: 0 };
  const unit = normalize(normal);
  const transform = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion();
  const normalMatrix = new THREE.Matrix3(), one = new THREE.Vector3(1, 1, 1);
  const bounds = new THREE.Box3(), plane = new THREE.Plane(new THREE.Vector3(...unit), -dot(point, unit));
  for (const source of sources) {
    if (!source.isLive()) continue;
    const { geometry } = cache.get(source);
    if (!geometry.index) continue;
    // contract.ts names a limb segment from its primitive's limb. Route the requested side before either
    // path below so a wholly detached hand follows the forearm cut at the plane, once and only once.
    let positive = bodyPositive, negative = bodyNegative;
    for (let i = 0; i < separate.length; i++) {
      const { limb, side } = separate[i]!;
      if (!source.segment.startsWith('limb:' + limb + ':')) continue;
      if (side > 0) positive = limbs[i]!;
      else negative = limbs[i]!;
    }
    const pose = source.pose();
    transform.compose(p.set(...pose.origin), q.set(...pose.quat), one);
    const affine = source.segment === 'head' ? ctx.weapon.headDamage?.affine(actor) : null;
    if (affine) transform.premultiply(new THREE.Matrix4().fromArray(affine));
    normalMatrix.getNormalMatrix(transform);
    const positions = geometry.getAttribute('position'), normals = geometry.getAttribute('normal');
    const organ = source.kind === 'organ', color = organ ? GUT : BONE;
    const count = organ ? 'organTriangles' : 'boneTriangles';
    // The fitted skull alone can have 15k vertices. Copy wholly kept segments directly without allocating
    // temporary clipping data for every vertex. Leave the shared geometry and its cached bounds untouched.
    bounds.makeEmpty();
    for (let i = 0; i < positions.count; i++) bounds.expandByPoint(p.fromBufferAttribute(positions, i));
    bounds.applyMatrix4(transform);
    if (!bounds.intersectsPlane(plane)) {
      const half = plane.distanceToPoint(bounds.min) > 0 ? positive : negative;
      const base = half.positions.length / 3;
      for (let i = 0; i < positions.count; i++) {
        p.fromBufferAttribute(positions, i).applyMatrix4(transform);
        half.positions.push(p.x, p.y, p.z);
        p.fromBufferAttribute(normals, i).applyNormalMatrix(normalMatrix);
        half.normals.push(p.x, p.y, p.z);
        half.colors.push(color[0], color[1], color[2]);
      }
      for (const i of geometry.index.array) half.index.push(base + i);
      stats[count] += geometry.index.count / 3;
      continue;
    }
    const vertices: CutVertex[] = [];
    for (let i = 0; i < positions.count; i++) {
      vertices.push({
        p: p.fromBufferAttribute(positions, i).applyMatrix4(transform).toArray(),
        n: p.fromBufferAttribute(normals, i).applyNormalMatrix(normalMatrix).toArray(),
      });
    }
    const cut = splitTriangleMesh(vertices, geometry.index.array, point, unit);
    const triangles = positive.index.length + negative.index.length;
    positive.surface(cut.positive, color);
    negative.surface(cut.negative, color);
    const key = organ ? 'organCaps' : 'boneCaps';
    for (const loop of cut.loops) {
      const a = positive.cap(loop, scale(unit, -1), organ, stats[key]);
      const b = negative.cap(loop, unit, organ, stats[key]);
      if (a && b) {
        stats[key]++;
        if (organ) organLoops.push(loop);
      }
    }
    stats[count] += (positive.index.length + negative.index.length - triangles) / 3;
  }
  const lights = ctx.world.levelLightLists.get(actor.room);
  return {
    positive: bodyPositive.group(lights), negative: bodyNegative.group(lights),
    separate: limbs.map(limb => limb.group(lights)), stats, organLoops,
  };
}
