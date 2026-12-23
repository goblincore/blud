// src/lab/sdf-zombie/webgpu/dream-grip.ts
//
// Shape two closed, posed gloves around the Soldier Studio shotgun's grip locators.

import * as THREE from 'three/webgpu';
import { attribute, normalView, uniform } from 'three/tsl';
import { GUN_GRIP } from '../carry';
import type { BuildResult } from '../build-body';
import type { ZombieActor } from './game-actor';

type Point = [number, number, number];
const leather: Point = [.054,.048,.033];
const rubber: Point = [.014,.012,.011];
const pad: Point = [.11,.095,.057];
const blood: Point = [.128,.009,.006];

// Gun-local millimetres. The trigger hand closes around the vertical grip,
// the support hand cups the pump from below. Each glove is one indexed draw.
export function gloveGeometry(support: boolean) {
  const vertices: number[] = [], colors: number[] = [], indices: number[] = [];
  function vertex(p: THREE.Vector3, color: Point, shade: number) {
    vertices.push(p.x*.001, p.y*.001, p.z*.001);
    colors.push(color[0]*shade, color[1]*shade, color[2]*shade);
  }
  function oval(center: Point, radii: Point, color: Point, tilt = 0) {
    const geo = new THREE.SphereGeometry(1, 12, 8);
    geo.scale(...radii).rotateZ(tilt).translate(...center);
    const pos = geo.getAttribute('position');
    const base = vertices.length/3;
    for (let i=0; i<pos.count; i++) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, i);
      vertex(p, color, .84 + .16*Math.sin(p.x*7+p.y*13+p.z));
    }
    for (const i of geo.index!.array) indices.push(base+i);
    geo.dispose();
  }
  // A swept finger with two prominent bend creases and a rounded cap.
  // The ring axis stays parallel to the row of knuckles.
  function digit(path: Point[], radius: number, stained: boolean, axis: Point) {
    const curve = new THREE.CatmullRomCurve3(path.map(p => new THREE.Vector3(...p)));
    const base = vertices.length/3;
    const sides = 10, steps = 16;
    for (let j=0; j<=steps; j++) {
      const t = j/steps;
      const p = curve.getPoint(t);
      const tangent = curve.getTangent(t);
      const side = new THREE.Vector3(...axis).cross(tangent).normalize();
      const up = tangent.clone().cross(side);
      const joint = j === 6 || j === 11;
      const r = radius * (joint ? .86 : 1) * (1.06-.18*t)
        * Math.sqrt(Math.max(0, 1-Math.max(0,1-8*t,8*t-7)**2));
      for (let k=0;k<sides;k++) {
        const a = 2*Math.PI*k/sides;
        const q = p.clone().addScaledVector(side,r*Math.cos(a)).addScaledVector(up,r*Math.sin(a));
        const smear = stained && t+.095*Math.sin(a*2+j) > .55;
        vertex(q, joint ? rubber : smear ? blood : j > 11 ? leather : pad, .86+.14*Math.cos(a*3-j));
        if (!j) continue;
        const i = base+j*sides+k, next = base+j*sides+(k+1)%sides;
        if (j > 1) indices.push(i-sides,next-sides,i);
        if (j < steps) indices.push(i,next-sides,next);
      }
    }
  }
  if (support) {
    oval([36,-15,-4],[38,39,62],leather,.38);
    oval([18,-36,1],[42,24,54],rubber,.18);
    oval([55,-18,-26],[21,37,46],rubber,.25);
    oval([59,-10,0],[16,28,42],pad,.25);
    for (let i=0; i<4; i++) {
      const z = 44-28*i;
      const lift = [21,26,21,10][i]!;
      digit([[34,-22,z],[14,-47,z],[-19,-46,z+2],[-42,-24,z+2],[-43,lift-9,z],[-31,lift,z-4]],
        i === 3 ? 12 : 14, i !== 2, [0,0,1]);
    }
    digit([[48,-20,-33],[56,7,-19],[46,28,6],[34,33,30],[29,25,49]],17,false,[1,0,0]);
  } else {
    oval([-33,-5,-9],[32,56,39],leather,-.15);
    oval([-35,-9,-32],[36,47,23],rubber,-.23);
    oval([-54,-7,1],[15,46,29],pad,-.08);
    for (let i=0; i<4; i++) {
      const y = 34-26*i;
      const z = 38-4*i;
      digit([[-44,y,-16],[-46,y,13],[-29,y,z],[2,y-3,z+4],[27,y-4,z-8],[32,y-2,2]],
        i===3 ? 11 : 13, i===1 || i===2, [0,1,0]);
      oval([-40,y,23],[13,12,12],rubber);
    }
    digit([[-38,25,-22],[-11,38,-33],[20,32,-27],[37,20,-8],[36,13,11]],16,true,[0,1,0]);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

// Local +Y points from the palm toward the elbow. Roll both edges over
// scuffed leather, leaving a thin dark gap between the two metal bands.
export function cuffGeometry() {
  const steel: Point = [.25, .215, .158];
  const olive: Point = [.095, .102, .059];
  const rings: [number,number,Point][] = [
    [34,16,rubber], [53,19,leather], [57,26,pad], [59,32,rubber],
    [60,35,steel], [61,39,olive], [65,56,olive], [65,59,steel],
    [62,61,rubber], [62,66,leather], [67,67,steel], [67,71,pad],
    [65,73,rubber], [51,74,leather],
  ];
  const geo = new THREE.LatheGeometry(rings.map(([r,y]) => new THREE.Vector2(r*.001,y*.001)), 16);
  const colors: number[] = [];
  for (let i=0; i<geo.attributes.position!.count; i++) {
    const row = i % rings.length, column = Math.floor(i / rings.length) % 16;
    const tone = row === 6 && column % 4 === 1 ? rubber : rings[row]![2];
    const wear = .78+.22*Math.cos(34*row+17*column);
    colors.push(...tone.map(c => c*wear));
  }
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return geo;
}

function glove(support: boolean) {
  // The shotgun sits close to the muzzle flash. Matte leather keeps the
  // knuckles distinct instead of reflecting the flash like the barrel.
  const material = new THREE.MeshLambertNodeMaterial({ vertexColors: true });
  material.color.setScalar(.16);
  // The SDF beam isn't a Three light. Fill its contribution separately to
  // keep the rounded pads visible when the barrel eclipses the room lights.
  const beam = uniform(0);
  const facing = normalView.z.clamp(0, 1);
  // Three's Lambert typings omit the emissiveNode supported at runtime.
  Object.assign(material, { emissiveNode: attribute('color', 'vec3').mul(facing.mul(1.2).add(.32)).mul(beam) });
  const mesh = new THREE.Mesh(gloveGeometry(support), material);
  mesh.position.fromArray(support ? GUN_GRIP.foreHand : GUN_GRIP.gripHand);
  mesh.name = support ? 'Pump glove' : 'Trigger glove';
  const cuff = new THREE.Mesh(cuffGeometry(), material);
  cuff.name = 'Wrist guard';
  return { mesh, beam, cuff };
}

// Keep the simulation and saved projection intact. Only suppress a mitt
// while its glove is visible, including during the off-gun stagger.
export function gripBody(body: BuildResult, left: boolean, right: boolean) {
  const prims = body.prims.map(p => {
    if (!(p.limb === 'armL' ? left : p.limb === 'armR' && right)) return p;
    if (p.bone?.startsWith('hand.')) return { ...p, dead: true };
    if (p.bone?.startsWith('forearm.') && p.radiusB) return { ...p, radiusB: p.radiusB*.69 };
    return p;
  });
  return { ...body, prims };
}

const grips = new WeakMap<THREE.Object3D, ReturnType<typeof glove>[]>();
export function updateGrip(actor: ZombieActor, enabled: boolean) {
  const prop = actor.character?.prop;
  if (!prop) return;
  const gun = prop.object;
  let pair = grips.get(gun);
  const held = enabled && prop.posed && !prop.released && gun.visible;
  if (!pair && held) {
    pair = [glove(true), glove(false)];
    gun.add(...pair.flatMap(g => [g.mesh, g.cuff]));
    grips.set(gun, pair);
  }
  if (!pair) return;
  const joints = actor.rigJoints();
  const body = actor.drawnBody();
  const worldToGun = gun.matrixWorld.clone().invert();
  const { spotPos, spotAxis, spotCfg } = actor.view.uniforms;
  const cfg = spotCfg.value;
  const visible = pair.map(({mesh, beam, cuff}, i) => {
    const side = i ? 'R' : 'L';
    const wrist = joints.points[joints.names.indexOf('hand' + side)];
    const elbow = joints.points[joints.names.indexOf('elbow' + side)];
    const hand = body.prims.find(p => p.limb === 'arm' + side && p.bone?.startsWith('hand.'));
    mesh.visible = cuff.visible = !!(held && wrist && elbow && hand && !hand.dead && body.clusters[hand.cluster]?.alive);
    if (mesh.visible && wrist && elbow) {
      // Always measure from the fixed locator. The glove itself can be
      // nearly a metre away during a wide stagger, then re-seat on the pump.
      const local = new THREE.Vector3(...wrist).applyMatrix4(worldToGun);
      const axis = new THREE.Vector3(...elbow).applyMatrix4(worldToGun).sub(local).normalize();
      mesh.position.fromArray(i ? GUN_GRIP.gripHand : GUN_GRIP.foreHand);
      const free = THREE.MathUtils.smoothstep(local.distanceTo(mesh.position), .040, .105);
      mesh.quaternion.identity();
      if (free > 0) {
        // Carry the fist along the forearm, with the back of the glove
        // facing outward. Bring the palm over the wrist as it comes free.
        const swing = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,-1), axis);
        mesh.quaternion.slerp(swing, free);
        const palm = new THREE.Vector3(i ? .024 : -.025, i ? .005 : .017, .047);
        mesh.position.lerp(palm.applyQuaternion(swing).add(local), free);
      }
      cuff.position.copy(mesh.position).lerp(local, free);
      cuff.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),
        new THREE.Vector3(...elbow).applyMatrix4(worldToGun).sub(cuff.position).normalize());
      const contact = mesh.position.clone().applyMatrix4(gun.matrixWorld);
      const ray = contact.sub(spotPos.value);
      const reach = Math.max(0, 1 - ray.length()/Math.max(cfg.w, .001));
      const cone = THREE.MathUtils.clamp((ray.normalize().dot(spotAxis.value)-cfg.z)/Math.max(cfg.y-cfg.z,.001),0,1);
      beam.value = .035 + Math.min(1.25, 1.45*cone*cone*reach*reach*Math.max(0,cfg.x-.0001));
    }
    return mesh.visible;
  });
  if (visible[0] || visible[1]) actor.view.update(gripBody(body, !!visible[0], !!visible[1]), actor.body);
}
