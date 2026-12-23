// src/lab/sdf-zombie/webgpu/dream-soldier-head.ts
//
// Pose the soldier's textured ears, flat-top shadow and optional liberty spikes.

import * as THREE from 'three/webgpu';
import { mix, normalWorld, positionWorld, texture, vec3 } from 'three/tsl';
import type { ZombieActor } from './game-actor';
import type { BuiltBody, Vec3 } from '../types';
import { add, dot, qFromAxisAngle, qMul, qRotate, sub } from '../vec';
import { SHADOW_HULL_LAYER } from './sdf-layer';

// Local to the flat top, in millimetres. Uneven front and rear rows
// give the fan some depth when seen down the barrel or in profile.
const tufts: [Vec3, Vec3][] = [
  [[-32,1,12],[-123,65,13]], [[-24,4,-9],[-88,105,-34]],
  [[-12,5,19],[-49,123,32]], [[-3,4,-24],[-19,94,-104]],
  [[3,6,3],[8,143,-6]], [[17,4,18],[57,115,37]],
  [[24,4,-17],[92,98,-59]], [[32,1,6],[126,62,5]],
];

function spike(tip: Vec3) {
  const geo = new THREE.BufferGeometry();
  const positions: number[] = [], colors: number[] = [], indices: number[] = [];
  const axis = new THREE.Vector3(...tip);
  const u = new THREE.Vector3(axis.y,-axis.x,0).normalize();
  const v = new THREE.Vector3().crossVectors(axis,u).normalize();
  const count = 14;
  for (const [t,r] of [[0,16],[.29,13],[.68,5.4],[1,.4]] as const) {
    const offset = positions.length/3;
    for (let i=0; i<count; i++) {
      const angle = 2*Math.PI*i/count + t*.26;
      const flute = i%2 ? .68 : 1;
      const p = axis.clone().multiplyScalar(t)
        .addScaledVector(u, r*flute*Math.cos(angle) + 4*t*(1-t))
        .addScaledVector(v, r*flute*Math.sin(angle));
      positions.push(p.x*.001,p.y*.001,p.z*.001);
      const lift = flute*t*t;
      colors.push(.022+.50*lift, .043+.57*lift, .019+.19*lift);
      if (!offset) continue;
      const a = offset+i, b = offset+(i+1)%count;
      indices.push(a-count,b-count,a,a,b-count,b);
    }
  }
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Scanlines traced along the photographed helix and lobe. Keep the tip
// and the little notch below the canal inside the skin in the source tile.
// Each row is [v, inner u, outer u], measured from the top left.
const contour = [
  [.016,.968,.983],[.052,.879,.953],[.094,.737,.907],[.124,.560,.879],
  [.160,.388,.846],[.201,.301,.812],[.252,.211,.771],[.312,.121,.721],
  [.363,.086,.671],[.435,.071,.615],[.510,.116,.573],[.575,.119,.532],
  [.65,.114,.472],[.721,.145,.377],[.787,.141,.338],[.878,.111,.319],
  [.924,.131,.293],[.962,.167,.261],[.972,.194,.232],
] as const;

export function earGeometry(side: number, pointed: boolean) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const steps = 12;
  for (const [v,left,right] of contour) {
    for (let i=0; i<=steps; i++) {
      const t = i/steps;
      const u = left + (right-left)*t;
      const roll = Math.sin(Math.PI*t);
      const hollow = Math.exp(-54*((u-.225)**2+(v-.55)**2));
      // Sweep the helix back around the skull. Curl the same cartilage
      // inward above the canal for the shorter, rounded cut.
      const curl = pointed ? 0 : Math.max(0,.38-v);
      const x = (u-.24)*(pointed ? 65 : 46) - 72*curl*curl - 24*curl
              - 19*Math.max(0,v-.62);
      const y = (.55-v)*(pointed ? 97 : 61) - 63*curl*curl;
      const z = 8 - (u-.24)*43 + (6*roll - 5*hollow)*(right-left)*2;
      positions.push(side*x*.001,y*.001,z*.001);
      uv.push(u,1-v);
      if (positions.length/3 <= steps+1 || i===0) continue;
      const b = positions.length/3-1, a = b-steps-1;
      indices.push(a-1,b-1,a,a,b-1,b);
    }
  }
  if (side<0) indices.reverse();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

type HeadLight = Pick<ZombieActor['view']['uniforms'], 'spotPos' | 'spotAxis' | 'spotCfg' | 'spotColor'>;

// Use the portrait beam for direct light. Keep only a little room bounce
// from Three so the folds do not blow out when a room light grazes them.
function earMaterial({spotPos,spotAxis,spotCfg,spotColor}: HeadLight, undead: boolean) {
  const map = new THREE.TextureLoader().load('/assets/character-skin-lab/soldier-ear.png');
  map.colorSpace = THREE.SRGBColorSpace;
  const skin = new THREE.MeshLambertNodeMaterial({ side:THREE.DoubleSide });
  const sample = texture(map).rgb;
  const y = sample.dot(vec3(.24,.65,.11));
  const ivory = y.mul(vec3(1.1,1.01,.84));
  const pigment = mix(sample,ivory,undead ? .65 : .31);
  const ray = positionWorld.sub(spotPos);
  const incoming = ray.normalize();
  const cone = incoming.dot(spotAxis).sub(spotCfg.z).div(spotCfg.y.sub(spotCfg.z).max(.0001)).clamp();
  const reach = ray.length().div(spotCfg.w.max(.0001)).oneMinus().clamp();
  const beam = cone.mul(reach).pow(2).mul(spotCfg.x.sub(.0001).max(0)).min(1);
  const form = normalWorld.dot(incoming).abs().mul(.52).add(.40);
  skin.colorNode = pigment.mul(.018);
  Object.assign(skin, { emissiveNode: pigment.mul(form).mul(beam).mul(spotColor) });
  function releaseMap() {
    skin.removeEventListener('dispose',releaseMap);
    map.dispose();
  }
  skin.addEventListener('dispose',releaseMap);
  return skin;
}

interface Style { spikes: boolean; pointed: boolean; undead: boolean }
function headPieces(light: HeadLight, {spikes,pointed,undead}: Style) {
  // The spherical shadow hull uses the shortest box axis, leaving a dot
  // above the head. Span from inside the cranium to the cut's real top.
  const shadow = new THREE.Mesh(new THREE.BoxGeometry(.080,.067,.086),new THREE.MeshBasicMaterial());
  shadow.layers.set(SHADOW_HULL_LAYER);
  shadow.castShadow = true;
  const pieces = [{ mesh: shadow as THREE.Mesh, offset: [0,-.013,0] as Vec3 }];
  const skin = earMaterial(light,undead);
  for (const side of [-1,1]) {
    const mesh = new THREE.Mesh(earGeometry(side,pointed),skin);
    mesh.castShadow = true;
    pieces.push({ mesh, offset: [side*.083,-.131,-.006] });
  }
  if (spikes) for (const [root,tip] of tufts) {
    const mesh = new THREE.Mesh(spike(sub(tip,root)),
      new THREE.MeshStandardMaterial({color:0x67675c, vertexColors:true, roughness:.84, side:THREE.DoubleSide}));
    mesh.castShadow = true;
    pieces.push({ mesh, offset: [root[0]*.001,root[1]*.001,root[2]*.001] });
  }
  return pieces;
}

// The kit owns and disposes all children. No new primitives in the hit
// field, no independent hair simulation to drift during freeze or recoil.
const styles = new WeakMap<THREE.Object3D, ReturnType<typeof headPieces>>();
export function poseSoldierHead(kit: THREE.Object3D, body: BuiltBody, light: HeadLight, style: Style) {
  let pieces = styles.get(kit);
  if (!pieces) {
    pieces = headPieces(light,style);
    kit.add(...pieces.map(p => p.mesh));
    styles.set(kit,pieces);
  }
  const crown = body.prims.find(p => p.bone === 'skull' && p.box && p.color);
  const cut = body.split;
  for (const {mesh,offset} of pieces) {
    mesh.visible = !!(crown && !crown.dead && body.clusters[crown.cluster]?.alive);
    if (!mesh.visible || !crown) continue;
    let rotation = crown.orient ?? [0,0,0,1];
    let position = add(crown.a,qRotate(rotation,offset));
    if (cut) {
      // Never bridge the gap with the single block shadow.
      if (mesh === pieces[0]!.mesh) { mesh.visible = false; continue; }
      const hinge = qFromAxisAngle(cut.a,dot(position,cut.n) > cut.d0 ? cut.thetaP : cut.thetaM);
      rotation = qMul(hinge,rotation);
      position = add(cut.h,qRotate(hinge,sub(position,cut.h)));
    }
    mesh.position.fromArray(position).sub(kit.position);
    mesh.quaternion.fromArray(rotation);
  }
  return pieces;
}
