// src/lab/sdf-zombie/webgpu/machinegun-model.ts
//
// Belt-fed automatic viewmodel with a sliding bolt, perforated jacket and animated links.
import * as T from 'three/webgpu';
import { weaponKit } from './pump-model';
import { MG_CAPACITY } from './machinegun-cycle';

import { beltWave, boltExposure, SHOT_HISTORY } from './machinegun-motion';
import type { MachineReload } from './machinegun-reload';

type Kit = Awaited<ReturnType<typeof weaponKit>>;

// Wrap a pierced sheet around the barrel. The holes stay open at grazing angles.
function jacket() {
  const radius = 0.036,
    half = Math.PI * radius;
  const sheet = new T.Shape();
  sheet.moveTo(-half, 0);
  sheet.lineTo(half, 0);
  sheet.lineTo(half, 0.134);
  sheet.lineTo(-half, 0.134);
  for (let row = 0; row < 8; row++) {
    for (let i = 0; i < 4; i++) {
      const hole = new T.Path();
      hole.absellipse(
        ((row - 3.5) * half) / 4,
        0.02 + i * 0.032 + (row % 2) * 0.006,
        0.009,
        0.012,
        0,
        2 * Math.PI,
        true,
      );
      sheet.holes.push(hole);
    }
  }
  const shell = new T.ExtrudeGeometry(sheet, { depth: 0.003, bevelEnabled: false, curveSegments: 6 });
  const pos = shell.getAttribute('position'),
    uv = shell.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getX(i) / radius + Math.PI / 8,
      r = radius + pos.getZ(i),
      z = pos.getY(i);
    uv.setXY(i, 0.5 + pos.getX(i) / (2 * half), z / 0.134);
    pos.setXYZ(i, -Math.sin(u) * r, Math.cos(u) * r, z);
  }
  shell.computeVertexNormals();
  return shell;
}

function receiver(gun: T.Group, bolt: T.Group, { block, tube, part, screw }: Kit) {
  // The top stays open between the forward bridge and the low rear cap.
  block(gun, 'black', 0, -0.012, -0.112, 0.076, 0.066, 0.337, 0.016);
  block(gun, 'black', 0, 0.017, -0.122, 0.05, 0.013, 0.244);
  // The open channel behind the lid leaves room for the moving handle.
  tube(gun, 'blue', 0, -0.29, 0.044, 0.033);
  tube(gun, 'worn', 0, -0.305, 0.046, 0.009);
  for (const side of [-1, 1]) {
    block(gun, 'blue', side * 0.032, 0.017, -0.078, 0.019, 0.037, 0.178, 0.006);
    block(gun, 'worn', side * 0.026, 0.035, -0.083, 0.007, 0.005, 0.162);
    // Curved side castings pulled down into the grip, with a worn brass lip.
    const cheek = new T.Shape();
    cheek.moveTo(-0.168, 0.03);
    cheek.lineTo(-0.076, 0.03);
    cheek.bezierCurveTo(0.007, 0.03, 0.054, 0.012, 0.055, -0.044);
    cheek.lineTo(0.018, -0.063);
    cheek.bezierCurveTo(-0.058, -0.003, -0.152, -0.043, -0.168, -0.035);
    cheek.closePath();
    for (let i = 0; i < 4; i++) {
      const z = -0.114 + i * 0.027;
      const vent = new T.Path();
      vent.moveTo(z - 0.01, -0.019);
      vent.lineTo(z - 0.008, 0.007);
      vent.quadraticCurveTo(z - 0.007, 0.016, z + 0.003, 0.021);
      vent.quadraticCurveTo(z + 0.012, 0.016, z + 0.011, 0.007);
      vent.lineTo(z + 0.008, -0.019);
      vent.closePath();
      cheek.holes.push(vent);
    }
    const plate = new T.ExtrudeGeometry(cheek, {
      depth: 0.007,
      bevelSize: 0.0015,
      bevelThickness: 0.002,
      bevelSegments: 1,
      curveSegments: 6,
    });
    const pos = plate.getAttribute('position'),
      uv = plate.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getY(i) + 0.068) / 0.102, (pos.getX(i) + 0.25) / 0.31);
    plate.rotateY(-Math.PI / 2);
    part(gun, 'blue', plate, side * 0.045 + 0.0035, 0, 0);
    const edge = new T.CatmullRomCurve3(
      [
        [-0.169, 0.031],
        [-0.09, 0.031],
        [-0.015, 0.026],
        [0.032, 0.008],
        [0.053, -0.035],
      ].map(([z, y]) => new T.Vector3(side * 0.047, y, z)),
    );
    part(gun, 'brass', new T.TubeGeometry(edge, 18, 0.0018, 6), 0, 0, 0);
  }
  for (const z of [-0.149, -0.073, 0.021]) screw(-0.05, -0.004, z, 0.006);
  // A short coil catches the light down in the open channel.
  const coil = new T.Group();
  gun.add(coil);
  const turns = Array.from({ length: 97 }, (_, i) => {
    const a = (i * Math.PI) / 6;
    return new T.Vector3(0.008 * Math.cos(a), 0.008 * Math.sin(a), (-0.085 * i) / 96);
  });
  coil.position.set(0, 0.032, -0.008);
  part(coil, 'worn', new T.TubeGeometry(new T.CatmullRomCurve3(turns), 96, 0.0019, 6), 0, 0, 0);
  // The whole carriage, including the handle, clears the rails through the full stroke.
  block(bolt, 'worn', 0, 0.036, -0.135, 0.04, 0.025, 0.053, 0.008);
  block(bolt, 'worn', 0, 0.045, -0.109, 0.043, 0.031, 0.032, 0.008);
  block(bolt, 'black', 0, 0.047, -0.092, 0.022, 0.009, 0.003);
  for (let i = 0; i < 3; i++) block(bolt, 'blue', 0, 0.048, -0.156 + 0.011 * i, 0.036, 0.004, 0.006);
  const axle = (r: number, len: number) => new T.CylinderGeometry(r, r, len, 12).rotateZ(Math.PI / 2);
  part(bolt, 'worn', axle(0.009, 0.05), -0.037, 0.049, -0.111);
  part(bolt, 'black', axle(0.013, 0.035), -0.076, 0.049, -0.111);
  for (const x of [-0.058, -0.093]) part(bolt, 'brass', axle(0.014, 0.005), x, 0.049, -0.111);
  part(bolt, 'worn', axle(0.008, 0.004), -0.096, 0.049, -0.111);
  return coil;
}

// The lid and its underside are one rigid mesh. The worn ribs frame a
// recessed strip that's still visible behind the player's hand on contact.
function feedCover(gun: T.Group, { block, part }: Kit) {
  const cover = new T.Group();
  cover.position.set(0, 0.045, -0.285);
  gun.add(cover);
  block(gun, 'blue', 0, 0.004, -0.223, 0.129, 0.038, 0.106, 0.009);
  block(gun, 'black', 0, 0.022, -0.224, 0.118, 0.005, 0.093);
  for (const z of [-0.271, -0.176]) {
    block(gun, 'worn', 0, 0.03, z, 0.128, 0.019, 0.008);
    block(gun, 'brass', -0.05, 0.04, z, 0.021, 0.003, 0.007);
  }
  block(gun, 'blue', 0.054, 0.029, -0.224, 0.018, 0.034, 0.091);
  part(gun, 'worn', new T.CylinderGeometry(0.012, 0.012, 0.126, 14).rotateZ(Math.PI / 2), 0, 0.045, -0.285);
  block(cover, 'blue', 0, 0.012, 0.058, 0.121, 0.023, 0.116, 0.01);
  block(cover, 'black', 0, 0.023, 0.053, 0.063, 0.005, 0.083);
  block(cover, 'black', 0, 0.001, 0.055, 0.09, 0.004, 0.08);
  for (const x of [-0.046, 0.046]) {
    block(cover, 'worn', x, 0.022, 0.056, 0.01, 0.01, 0.094, 0.004);
    block(cover, 'blue', x, 0, 0.06, 0.009, 0.009, 0.071);
    for (const z of [0.017, 0.095]) part(cover, 'brass', new T.CylinderGeometry(0.005, 0.005, 0.003, 8), x, 0.027, z);
  }
  for (let i = 0; i < 4; i++) {
    block(cover, 'blue', 0, 0.026, 0.026 + i * 0.018, 0.055, 0.008, 0.009);
    block(cover, 'worn', 0, -0.003, 0.026 + i * 0.018, 0.067, 0.006, 0.008);
  }
  block(cover, 'brass', 0, 0.013, 0.114, 0.04, 0.017, 0.008);
  block(cover, 'black', 0, 0.013, 0.118, 0.023, 0.007, 0.003);
  return cover;
}

// Bake one link and instance it along the hanging belt. The feed advances one
// pitch while the bolt returns, with both ends hidden inside the castings.
function beltFeed(mag: T.Group, { tube, block, part }: Kit) {
  const link = new T.Group();
  tube(link, 'brass', 0, 0, 0.008, 0.06);
  tube(link, 'brass', 0, 0.031, 0.009, 0.003);
  tube(link, 'black', 0, 0.033, 0.004, 0.002);
  tube(link, 'worn', 0, -0.031, 0.006, 0.009);
  part(link, 'brass', new T.CylinderGeometry(0.001, 0.006, 0.017, 10).rotateX(-Math.PI / 2), 0, 0, -0.044);
  tube(link, 'blue', 0, 0.002, 0.009, 0.013);
  block(link, 'black', 0, 0, 0, 0.03, 0.009, 0.012);
  return (shots: readonly { age: number }[]) => {
    const mesh = link.children[0] as T.Mesh;
    const links = new T.InstancedMesh(mesh.geometry, mesh.material, 16);
    links.frustumCulled = false;
    mag.add(links);
    const path = new T.CatmullRomCurve3([
      new T.Vector3(0.024, 0.035, -0.219),
      new T.Vector3(-0.075, 0.035, -0.219),
      new T.Vector3(-0.147, 0.016, -0.18),
      new T.Vector3(-0.156, -0.098, -0.092),
      new T.Vector3(-0.113, -0.158, -0.094),
      new T.Vector3(-0.05, -0.163, -0.123),
    ]);
    const p = new T.Vector3(),
      tangent = new T.Vector3(),
      twist = new T.Matrix4(),
      matrix = new T.Matrix4();
    path.arcLengthDivisions = 40;
    const rest = path.points.map((point) => point.clone());
    const lead = new T.Vector3();
    let settled = false;
    return (loaded: number, age: number, loose: number) => {
      const still = age >= 0.5 && loose === 0;
      if (still && settled && links.count === Math.min(loaded, 16)) return lead;
      // Recompute spacing and link angles on the moving curve. Both
      // endpoints stay inside their castings throughout the oscillation.
      if (!settled || !still) {
        for (let i = 1; i <= 4; i++) {
          const wave = beltWave(shots, i / 5) * (i === 1 || i === 4 ? 0.45 : 1);
          const point = path.points[i]!.copy(rest[i]!);
          point.x += 0.026 * wave;
          point.y += 0.042 * wave;
          point.z -= 0.024 * wave;
        }
        path.updateArcLengths();
      }
      settled = still;
      const feed = 1 - T.MathUtils.smoothstep(age, 0.014, 0.064);
      links.count = Math.min(loaded + (feed > 0 ? 1 : 0), 16);
      for (let i = 0; i < links.count; i++) {
        // Pull the free end back toward the box while it is unseated.
        const t = (i + feed + 4.6 * loose) / 16;
        if (t > 1) {
          links.count = i;
          break;
        }
        path.getPointAt(t, p);
        path.getTangentAt(t, tangent);
        p.y += 0.022 * Math.sin(loose * Math.PI) * Math.max(0, 1 - i / 5);
        if (i === 0) lead.copy(p);
        // Roll the hanging portion outward so the player sees the brass between links.
        twist.makeRotationX(0.54 * Math.sin(Math.PI * Math.max(0, (t - 0.19) / 0.81)));
        matrix.makeRotationZ(Math.atan2(-tangent.y, -tangent.x)).multiply(twist).setPosition(p);
        links.setMatrixAt(i, matrix);
      }
      links.instanceMatrix.needsUpdate = true;
      return lead;
    };
  };
}

export async function machineModel(env: T.Texture) {
  const gun = new T.Group(),
    bolt = new T.Group(),
    mag = new T.Group(),
    barrel = new T.Group();
  const muzzle = new T.Group();
  muzzle.position.z = -0.512;
  barrel.add(muzzle);
  gun.add(bolt, mag, barrel);
  const kit = await weaponKit(gun, env);
  const { part, block, tube, bake } = kit;

  tube(barrel, 'black', 0, -0.373, 0.019, 0.276);
  tube(barrel, 'worn', 0, -0.5, 0.028, 0.021);
  tube(barrel, 'blue', 0, -0.476, 0.024, 0.025);
  part(gun, 'blue', jacket(), 0, 0, -0.436);
  for (const z of [-0.436, -0.304]) {
    tube(gun, 'blue', 0, z, 0.043, 0.026);
    tube(gun, 'worn', 0, z, 0.044, 0.006);
  }
  block(gun, 'blue', 0, 0.046, -0.429, 0.014, 0.029, 0.02);
  for (const side of [-1, 1])
    part(gun, 'blue', new T.BoxGeometry(0.006, 0.032, 0.014).rotateZ(-side * 0.18), side * 0.016, 0.053, -0.429);
  const bead = new T.Mesh(new T.SphereGeometry(0.004, 8, 6), new T.MeshBasicMaterial({ color: 0xff8d32 }));
  bead.position.set(0, 0.061, -0.421);
  gun.add(bead);
  const cover = feedCover(gun, kit);
  const coil = receiver(gun, bolt, kit);

  // Recess the six lights in a low, stepped end casting.
  block(gun, 'blue', 0, -0.005, 0.028, 0.095, 0.096, 0.074, 0.027);
  block(gun, 'worn', 0, -0.005, 0.058, 0.086, 0.084, 0.026, 0.012);
  block(gun, 'blue', 0, -0.005, 0.067, 0.081, 0.078, 0.022, 0.01);
  block(gun, 'black', 0, 0.014, 0.078, 0.064, 0.022, 0.005);
  const lamp = new T.MeshBasicMaterial({ color: 0x70f6d5 });
  const cells = new T.InstancedMesh(new T.BoxGeometry(0.007, 0.01, 0.002), lamp, 6);
  for (let i = 0; i < 6; i++) cells.setMatrixAt(i, new T.Matrix4().makeTranslation(-0.025 + i * 0.01, 0.014, 0.081));
  cells.frustumCulled = false;
  gun.add(cells);
  for (let i = -2; i <= 2; i++) block(gun, 'black', i * 0.011, -0.018, 0.078, 0.006, 0.024, 0.003);
  block(gun, 'leather', 0, -0.089, 0.019, 0.029, 0.14, 0.029, 0.012);
  block(gun, 'black', 0, -0.046, -0.211, 0.063, 0.039, 0.077, 0.009);
  block(mag, 'blue', 0, -0.131, -0.211, 0.026, 0.172, 0.027, 0.011);
  block(mag, 'blue', 0, -0.191, -0.211, 0.038, 0.046, 0.044, 0.007);
  for (const y of [-0.069, -0.175, -0.206]) block(mag, 'brass', 0, y, -0.211, 0.041, 0.009, 0.048);
  block(mag, 'black', 0, -0.216, -0.211, 0.049, 0.012, 0.057);
  block(mag, 'black', 0, -0.067, -0.125, 0.086, 0.057, 0.103, 0.009);
  block(mag, 'leather', 0, -0.19, -0.177, 0.035, 0.029, 0.063);
  // The hanging loop and ammunition tin travel together during a swap.
  block(mag, 'blue', 0, -0.151, -0.119, 0.122, 0.128, 0.093, 0.014);
  for (const y of [-0.095, -0.202]) block(mag, 'worn', 0, y, -0.119, 0.127, 0.012, 0.096);

  for (const z of [-0.148, -0.116, -0.084]) block(mag, 'blue', -0.061, -0.15, z, 0.008, 0.09, 0.012);
  const mountBelt = beltFeed(mag, kit);
  const brass = new T.Group();
  tube(brass, 'brass', 0, 0, 0.009, 0.049);
  tube(brass, 'brass', 0, 0.026, 0.01, 0.003);
  tube(brass, 'worn', 0, 0.028, 0.004, 0.002);
  tube(brass, 'black', 0, -0.025, 0.007, 0.0015);
  bake();
  const cases = Array.from({ length: SHOT_HISTORY }, () => {
    const casing = brass.clone();
    casing.visible = false;
    return { casing, age: 1, origin: new T.Vector3(), spin: 0 };
  });
  const feed = mountBelt(cases);

  // One transparent draw samples the swept bolt behind its solid leading
  // edge. Receiver depth masks the trail without blurring the whole view.
  const solid = bolt.children[0] as T.Mesh<T.BufferGeometry, T.Material>;
  const shutter = solid.material.clone();
  shutter.transparent = true;
  shutter.depthWrite = false;
  const trail = new T.InstancedMesh(solid.geometry, shutter, 6);
  trail.frustumCulled = trail.visible = false;
  gun.add(trail);
  const sample = new T.Matrix4();
  function poseBolt(z: number, dt: number) {
    const span = boltExposure(bolt.position.z, z, dt);
    bolt.position.z = z;
    trail.visible = span !== 0;
    if (!trail.visible) return;
    // On the return stroke the samples sit between the handle and eye.
    // Reduce their combined opacity so the brass cap still reads clearly.
    trail.material.opacity = (span > 0 ? 0.095 : 0.17) * Math.min(1, Math.abs(span) / 0.018);
    for (let i = 0; i < trail.count; i++) {
      trail.setMatrixAt(i, sample.makeTranslation(0, 0, z + (span * (i + 1)) / trail.count));
    }
    trail.instanceMatrix.needsUpdate = true;
  }
  function poseFeed(loaded: number, age: number, m: MachineReload) {
    coil.scale.z = 1 - bolt.position.z / 0.085;
    // Replace the visible belt at the bottom of the swap. HUD and ammo stay
    // on the actual count until the reload finishes.
    cover.rotation.x = -1.085 * m.lid;
    const lead = feed(m.replace ? MG_CAPACITY : loaded, age, m.loose);
    cells.count = Math.ceil((loaded * 6) / MG_CAPACITY);
    lamp.color.setHex(loaded <= 10 ? 0xff4823 : 0x70f6d5);
    return lead;
  }
  return { gun, poseBolt, barrel, muzzle, mag, cases, cover, poseFeed };
}
