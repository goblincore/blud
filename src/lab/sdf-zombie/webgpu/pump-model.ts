// src/lab/sdf-zombie/webgpu/pump-model.ts
//
// Single-barrel pump viewmodel in metres, facing down local -Z. Each moving part is a separate rigid group.

import * as T from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { createHeart, mountReliquary } from './pump-relic';
import { TUBE } from './pump-cycle';
import { stripV, type Finish } from './pump-atlas';

// All opaque parts use the same material, batched once per moving group.
async function pumpFinish(envMap: T.Texture) {
  const loader = new T.TextureLoader();
  const [map, mr, normalMap] = await Promise.all([
    loader.loadAsync('/assets/lab/pump-color.png'),
    loader.loadAsync('/assets/lab/pump-mr.png'),
    loader.loadAsync('/assets/lab/pump-normal.png'),
  ]);
  for (const tex of [map, mr, normalMap]) {
    tex.flipY = false;
    tex.anisotropy = 4;
  }
  map.colorSpace = T.SRGBColorSpace;
  return new T.MeshStandardMaterial({
    map,
    roughnessMap: mr,
    metalnessMap: mr,
    metalness: 1,
    roughness: 1,
    normalMap,
    normalScale: new T.Vector2(0.85, 0.85),
    envMap,
    envMapIntensity: 0.9,
  });
}

/** Batch the worn-metal atlas once per rigid part on both first-person guns. */
export async function weaponKit(gun: T.Group, envMap: T.Texture) {
  const finish = await pumpFinish(envMap);
  const batches = new Map<T.Group, T.BufferGeometry[]>();
  function part(parent: T.Group, mat: Finish, g: T.BufferGeometry, x: number, y: number, z: number) {
    const uv = g.getAttribute('uv');
    // Long grain runs down the barrel on both the spine and flanks. Crop
    // short fittings out of the strip instead of repeating a whole rust patch.
    const box = g instanceof RoundedBoxGeometry;
    const length = box ? g.parameters.depth : g instanceof T.CylinderGeometry ? g.parameters.height : 0.024;
    const span =
      mat === 'paint' || mat === 'sinew' || mat === 'gilt' || g instanceof T.ExtrudeGeometry
        ? 1
        : Math.min(1, Math.max(0.065, length / 0.23));
    const start = (1 - span) * (Math.abs(z * 13 + x * 9 + y * 4) % 1);
    for (let i = 0; i < uv.count; i++) {
      const face = Math.floor((i * 6) / uv.count);
      const turn = !box || face === 2 || face === 3;
      const u = turn ? uv.getY(i) : uv.getX(i);
      const v = turn ? 1 - uv.getX(i) : uv.getY(i);
      uv.setXY(i, start + span * u, stripV(mat, T.MathUtils.clamp(v, 0, 1)));
    }
    if (!batches.has(parent)) batches.set(parent, []);
    batches.get(parent)!.push((g.index ? g.toNonIndexed() : g).translate(x, y, z));
  }
  function block(
    parent: T.Group,
    mat: Finish,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 0.002,
  ) {
    part(parent, mat, new RoundedBoxGeometry(w, h, d, 1, r), x, y, z);
  }
  function tube(parent: T.Group, mat: Finish, y: number, z: number, radius: number, length: number) {
    part(parent, mat, new T.CylinderGeometry(radius, radius, length, 24).rotateX(Math.PI / 2), 0, y, z);
  }
  // Slotted fasteners sit in dark counterbores. Vary the slot rotation.
  function screw(x: number, y: number, z: number, radius: number) {
    for (const [mat, r, depth] of [
      ['black', radius * 1.32, 0],
      ['worn', radius, -0.0015],
    ] as const) {
      part(gun, mat, new T.CylinderGeometry(r, r, 0.002, 10).rotateZ(Math.PI / 2), x + depth, y, z);
    }
    part(gun, 'black', new T.BoxGeometry(0.001, 0.0015, radius * 1.65).rotateX(z * 61), x - 0.0026, y, z);
  }
  function bake() {
    for (const [root, parts] of batches) {
      root.add(new T.Mesh(mergeGeometries(parts), finish));
      parts.forEach((p) => p.dispose());
    }
  }
  return { part, block, tube, screw, bake };
}

// Empty is on the left, full on the right.
function counterAngle(loaded: number) {
  return (0.5 - loaded / TUBE) * Math.PI * 1.06;
}

export function pumpStyle(search: string) {
  return new URLSearchParams(search).get('pumpStyle') === 'plain' ? 'plain' : 'relic';
}

export async function pumpModel(envMap: T.Texture, style: 'plain' | 'relic' = 'relic') {
  const relic = style === 'relic';
  const rig = new T.Group(),
    gun = new T.Group(),
    barrel = new T.Group(),
    slide = new T.Group(),
    bolt = new T.Group();
  rig.name = 'pump-shotgun';
  rig.add(gun);
  barrel.name = 'pump-barrel';
  gun.add(slide, bolt, barrel);
  const { part, block, tube, screw, bake } = await weaponKit(gun, envMap);
  // Forged receiver, spine, recessed loading gate, breech and sliding bolt.
  // Leave a 32 mm channel under the receiver and an open top-right
  // extraction window. The slide covers the latter at battery.
  block(gun, 'blue', 0, -0.015, -0.046, 0.064, 0.021, 0.254, 0.005);
  for (const x of [-0.024, 0.024]) {
    block(gun, 'blue', x, -0.039, -0.046, 0.016, 0.031, 0.254, 0.005);
    block(gun, 'worn', x, -0.055, -0.092, 0.011, 0.003, 0.12);
  }
  block(gun, 'black', 0, -0.026, -0.092, 0.033, 0.004, 0.135);
  block(gun, 'blue', 0, -0.039, 0.029, 0.036, 0.031, 0.104);
  block(gun, 'blue', 0, 0.01, -0.147, 0.064, 0.033, 0.052, 0.006);
  block(gun, 'blue', 0, 0.01, 0.027, 0.064, 0.033, 0.108, 0.006);
  block(gun, 'blue', -0.021, 0.01, -0.074, 0.022, 0.033, 0.1, 0.005);
  block(gun, 'black', 0.011, -0.004, -0.074, 0.042, 0.003, 0.098);
  block(bolt, 'worn', 0.011, 0.01, -0.075, 0.042, 0.03, 0.093, 0.005);
  block(gun, 'black', 0, -0.079, 0.026, 0.036, 0.093, 0.044, 0.014);
  for (let i = 0; i < 5; i++) block(gun, 'leather', 0, -0.062 - 0.013 * i, 0.026, 0.038, 0.007, 0.046);
  block(gun, 'brass', 0, -0.025, 0.069, 0.062, 0.076, 0.009, 0.009);
  let dial: T.Group | undefined;
  const heart = relic ? createHeart(gun, envMap) : undefined;
  if (relic) {
    mountReliquary(gun, (root, mat, g, x, y, z) => {
      // Batch the vessels with the muscle, independently from the cage.
      if (heart && mat === 'sinew') {
        const pivot = heart.muscle.position;
        part(heart.muscle, mat, g, x - pivot.x, y - pivot.y, z - pivot.z);
      } else part(root, mat, g, x, y, z);
    });

    // Steel heel plate and its retaining pins.
    block(gun, 'blue', 0, -0.069, 0.386, 0.065, 0.116, 0.015, 0.007);
    block(gun, 'worn', 0, -0.069, 0.382, 0.066, 0.115, 0.003);
    for (const y of [-0.03, -0.107]) screw(-0.032, y, 0.388, 0.004);
    // The left shoe rides with the bolt. The worn shaft slides out
    // of a fixed sleeve, revealing its witness bands on the backstroke.
    block(gun, 'black', -0.033, 0.005, -0.117, 0.008, 0.038, 0.113, 0.004);
    for (const y of [-0.014, 0.024]) {
      block(gun, 'blue', -0.038, y, -0.117, 0.021, 0.014, 0.116, 0.003);
      block(gun, 'worn', -0.049, y, -0.117, 0.002, 0.003, 0.11);
    }
    function ram(parent: T.Group, mat: Finish, z: number, r: number, length: number) {
      part(parent, mat, new T.CylinderGeometry(r, r, length, 14).rotateX(Math.PI / 2), -0.042, 0.005, z);
    }
    ram(gun, 'blue', -0.225, 0.012, 0.108);
    for (const z of [-0.274, -0.242, -0.194, -0.175]) {
      ram(gun, 'black', z, 0.0145, 0.011);
      ram(gun, 'brass', z, 0.015, 0.004);
    }
    for (const z of [-0.26, -0.195]) {
      block(gun, 'blue', -0.027, 0.005, z, 0.031, 0.021, 0.015, 0.004);
      screw(-0.056, 0.005, z, 0.005);
    }
    ram(bolt, 'worn', -0.207, 0.0075, 0.105);
    // Wind a bright coil around the exposed part of the ram. The sleeve
    // hides it in battery, so it shares the moving shoe's geometry batch.
    const turns = Array.from({ length: 73 }, (_, i) => {
      const angle = (i * Math.PI) / 4;
      return new T.Vector3(0.009 * Math.cos(angle), 0.009 * Math.sin(angle), i * 0.00115);
    });
    const spring = new T.TubeGeometry(new T.CatmullRomCurve3(turns), 90, 0.00165, 6);
    part(bolt, 'worn', spring, -0.042, 0.005, -0.249);
    block(bolt, 'worn', -0.042, 0.005, -0.156, 0.023, 0.029, 0.023, 0.005);
    part(
      bolt,
      'black',
      new T.CylinderGeometry(0.012, 0.012, 0.008, 12).rotateZ(Math.PI / 2),
      -0.054,
      0.005,
      -0.156,
    );
    part(bolt, 'brass', new T.CylinderGeometry(0.009, 0.009, 0.006, 6).rotateZ(Math.PI / 2), -0.06, 0.005, -0.156);
    for (let i = 0; i < 6; i++) block(gun, 'blue', -0.037, 0.005, -0.141 + i * 0.013, 0.002, 0.022, 0.006);

    // Carry the ribs back on the barrel between stationary rails. The
    // leading brass rib makes the stroke visible above the support hand.
    for (let i = 0; i < 9; i++) {
      const rib = new T.CylinderGeometry(0.035, 0.035, 0.013, 20, 1, true, Math.PI * 0.5, Math.PI);
      part(barrel, i === 0 ? 'brass' : 'blue', rib.rotateX(Math.PI / 2), 0, 0, -0.407 + i * 0.019);
    }
    for (const x of [-0.031, 0.031]) block(gun, 'worn', x, 0.009, -0.308, 0.007, 0.016, 0.23, 0.002);
    // The jacket uncovers the polished piston and its two packing rings.
    tube(gun, 'worn', 0, -0.386, 0.026, 0.054);
    for (const z of [-0.399, -0.377]) tube(gun, 'black', 0, z, 0.027, 0.006);
    // Flared barrel sleeve, with a thick rolled lip and exposed bands.
    tube(gun, 'black', 0, -0.509, 0.026, 0.074);
    for (const z of [-0.537, -0.509, -0.481]) tube(gun, 'blue', 0, z, 0.031, 0.021);
    tube(barrel, 'black', 0, -0.586, 0.024, 0.108);
    tube(barrel, 'blue', 0, -0.624, 0.031, 0.021);
    tube(barrel, 'worn', 0, -0.638, 0.034, 0.014);
    tube(gun, 'brass', 0, -0.474, 0.032, 0.006);
    block(barrel, 'black', 0, 0.032, -0.625, 0.012, 0.016, 0.024);
    for (const x of [-0.032, 0.032]) {
      block(gun, 'blue', x, -0.009, 0.035, 0.014, 0.077, 0.083, 0.007);
      block(gun, 'worn', x, 0.026, 0.038, 0.016, 0.009, 0.075, 0.003);
    }
    for (const z of [-0.463, -0.291]) {
      tube(slide, 'blue', -0.042, z, 0.035, 0.011);
      tube(slide, 'worn', -0.042, z - 0.004, 0.0355, 0.002);
    }

    // Tilt the counter towards the player. Only the needle moves, so bake
    // the bezel and the graduations into the fixed receiver batch.
    block(gun, 'blue', 0.017, 0.029, 0.047, 0.032, 0.021, 0.027, 0.005);
    const centre = new T.Vector3(0.018, 0.045, 0.044);
    const tilt = new T.Quaternion().setFromEuler(new T.Euler(-0.57, -0.44, 0, 'YXZ'));
    const face = (mat: Finish, geometry: T.BufferGeometry) =>
      part(gun, mat, geometry.applyQuaternion(tilt), centre.x, centre.y, centre.z);
    face('blue', new T.CylinderGeometry(0.024, 0.026, 0.026, 24).rotateX(Math.PI / 2).translate(0, 0, -0.008));
    face('worn', new T.TorusGeometry(0.024, 0.002, 6, 28).translate(0, 0, 0.004));
    face('brass', new T.TorusGeometry(0.0215, 0.0035, 6, 28).translate(0, 0, 0.005));
    face('black', new T.CylinderGeometry(0.019, 0.019, 0.003, 28).rotateX(Math.PI / 2).translate(0, 0, 0.004));
    for (let n = 0; n <= TUBE; n++) {
      const tick = new T.BoxGeometry(0.002, 0.0035 + (n % 4 === 0 ? 0.003 : 0), 0.001);
      face(n < 2 ? 'shell' : 'worn', tick.translate(0, 0.015, 0.006).rotateZ(counterAngle(n)));
    }
    dial = new T.Group();
    dial.name = 'pump-counter';
    gun.add(dial);
    dial.position.copy(centre);
    dial.quaternion.copy(tilt);
    part(dial, 'shell', new T.CylinderGeometry(0.0006, 0.0024, 0.018, 6), 0, 0.006, 0.008);
    part(dial, 'brass', new T.CylinderGeometry(0.0035, 0.0035, 0.003, 12).rotateX(Math.PI / 2), 0, 0, 0.01);
  } else {
    block(gun, 'walnut', 0, -0.033, 0.227, 0.058, 0.078, 0.326, 0.016);
    for (const z of [0.095, 0.137, 0.182]) {
      block(gun, 'leather', 0, -0.033, z, 0.061, 0.082, 0.017, 0.015);
      block(gun, 'brass', 0, -0.033, z + 0.008, 0.062, 0.083, 0.003, 0.014);
    }
    block(gun, 'worn', -0.023, 0.024, -0.045, 0.002, 0.002, 0.218);
    block(gun, 'black', 0, 0.026, 0.011, 0.032, 0.005, 0.074);
    for (const z of [-0.145, -0.129, -0.019, -0.002, 0.015])
      block(gun, 'blue', 0, 0.029, z, 0.034, 0.004, 0.01, 0.001);
    block(gun, 'brass', -0.032, 0.013, -0.085, 0.003, 0.003, 0.129);
    for (let i = 0; i < 5; i++) block(gun, 'black', -0.032, -0.008, 0.026 + i * 0.006, 0.002, 0.023, 0.003);
    block(gun, 'black', -0.032, -0.004, -0.085, 0.004, 0.038, 0.128);
    block(bolt, 'worn', -0.034, -0.003, -0.087, 0.004, 0.027, 0.091);
    block(bolt, 'brass', -0.036, -0.003, -0.05, 0.004, 0.026, 0.009);
    for (const z of [-0.155, 0.016, 0.042]) screw(-0.0325, -0.017, z, 0.005);
    // Brass keeper, milled inspection cover and rail latch. The diagonal
    // enamel sits on the fixed cover so the bolt is free to travel beneath it.
    block(gun, 'black', -0.032, -0.034, -0.082, 0.004, 0.018, 0.143);
    block(gun, 'paint', -0.034, -0.034, -0.081, 0.002, 0.014, 0.104);
    for (const z of [-0.141, -0.021]) screw(-0.034, -0.034, z, 0.0037);
    block(gun, 'brass', 0, 0.031, 0.038, 0.039, 0.008, 0.031);
    block(gun, 'black', 0, 0.035, 0.038, 0.025, 0.003, 0.017);
    for (const x of [-0.008, 0, 0.008]) block(gun, 'worn', x, 0.037, 0.038, 0.003, 0.002, 0.015);
    for (const z of [-0.121, -0.071, -0.063, -0.055]) {
      block(bolt, 'black', -0.036, -0.003, z, 0.0015, 0.019, 0.0025);
    }
  }
  // Vented heat shield, single barrel and capped magazine tube beneath it.
  tube(barrel, 'blue', 0, -0.411, 0.018, 0.469);
  // The witness bands slide under a fixed collar on recoil.
  tube(gun, 'worn', 0, -0.55, relic ? 0.0315 : 0.023, 0.01);
  for (const z of [-0.564, -0.579, -0.594]) tube(barrel, 'brass', 0, z, relic ? 0.025 : 0.019, 0.003);
  tube(gun, 'black', -0.042, -0.368, 0.017, 0.427);
  tube(gun, 'blue', 0, -0.275, 0.022, 0.218);
  for (let i = 0; i < 10; i++) block(gun, 'black', 0, 0.0215, -0.188 - i * 0.019, 0.017, 0.002, 0.011);
  for (const z of [-0.182, -0.38, -0.53]) tube(gun, 'worn', 0, z, 0.0228, 0.009);
  block(gun, 'blue', 0, -0.022, -0.53, 0.039, 0.083, 0.029, 0.009);
  tube(gun, 'brass', -0.042, -0.584, 0.018, 0.009);
  if (!relic) {
    tube(gun, 'black', 0, -0.524, 0.021, 0.05);
    tube(barrel, 'worn', 0, -0.625, 0.0228, 0.009);
    block(barrel, 'black', 0, 0.022, -0.626, 0.01, 0.017, 0.024);
  }
  const bead = new T.Mesh(new T.SphereGeometry(0.0035, 8, 6), new T.MeshBasicMaterial({ color: 0xff6b29 }));
  bead.position.set(0, relic ? 0.042 : 0.031, -0.625);
  barrel.add(bead);
  for (const x of [-0.014, 0.014]) block(gun, 'blue', x, 0.033, -0.136, 0.009, 0.016, 0.025);
  // Machined vent lips and soot-dark recesses along the shield.
  for (let i = 0; i < 6; i++) {
    const z = -0.199 - i * 0.032;
    block(gun, 'worn', -0.021, 0.003, z, 0.003, 0.012, 0.024);
    block(gun, 'black', -0.0225, 0.003, z, 0.002, 0.009, 0.02);
  }
  tube(slide, 'leather', -0.042, -0.373, 0.031, 0.177);
  for (let i = 0; i < 12; i++) tube(slide, 'walnut', -0.042, -0.448 + i * 0.0135, 0.033, 0.01);
  for (const z of [-0.457, -0.289]) tube(slide, 'brass', -0.042, z, 0.032, 0.008);
  for (const x of [-0.026, 0.026]) block(slide, 'worn', x, -0.035, -0.234, 0.005, 0.012, 0.155);
  // A pair of leather bindings with brass rivets.
  for (const z of [-0.435, -0.328]) {
    tube(slide, 'leather', -0.042, z, 0.0345, 0.022);
    part(slide, 'brass', new T.CylinderGeometry(0.005, 0.005, 0.003, 10).rotateZ(Math.PI / 2), -0.034, -0.042, z);
  }
  const shells = Array.from({ length: 2 }, () => {
    const shell = new T.Group();
    tube(shell, 'shell', 0, 0, 0.011, 0.061);
    tube(shell, 'brass', 0, 0.029, 0.012, 0.014);
    tube(shell, 'black', 0, 0.036, 0.004, 0.002);
    gun.add(shell);
    return shell;
  });
  bake();
  const muzzle = new T.Group();
  muzzle.position.z = -0.646;
  barrel.add(muzzle);
  const base = dial?.quaternion.clone();
  function setLoaded(loaded: number, deflection = 0) {
    if (!dial || !base) return;
    dial.quaternion.copy(base);
    dial.rotateZ(counterAngle(loaded) + deflection);
  }
  setLoaded(TUBE);
  return { rig, gun, barrel, slide, bolt, muzzle, shells, setLoaded, heart };
}
