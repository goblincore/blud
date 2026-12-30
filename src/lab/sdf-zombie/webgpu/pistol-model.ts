// src/lab/sdf-zombie/webgpu/pistol-model.ts
//
// Worn service pistol with a scalloped slide, raked steel backplate and removable magazine.

import * as T from 'three/webgpu';
import { weaponKit } from './pump-model';

// Arched bridge sections with a clipped crown. Leave the centre open for the chamber.
function bridge(length: number, rake = 0) {
  const profile = new T.Shape();
  profile.moveTo(-0.027, -0.013);
  profile.lineTo(-0.027, 0.009);
  profile.quadraticCurveTo(-0.026, 0.025, -0.012, 0.026);
  profile.lineTo(0.012, 0.026);
  profile.quadraticCurveTo(0.026, 0.025, 0.027, 0.009);
  profile.lineTo(0.027, -0.013);
  profile.closePath();
  const g = new T.ExtrudeGeometry(profile, {
    depth: length,
    bevelThickness: 0.0015,
    bevelSize: 0.001,
    bevelSegments: 2,
    curveSegments: 6,
  });
  const v = g.getAttribute('position'),
    uv = g.getAttribute('uv');
  for (let i = 0; i < v.count; i++) uv.setXY(i, 0.5 + Math.atan2(v.getX(i), v.getY(i)) / 6.28, v.getZ(i) / length);
  // Shear the rear face only. The chamber end stays square when the
  // slide retracts, and the backplate lies on this same inclined plane.
  g.scale(1.16, 1.13, 1);
  if (rake) {
    for (let i = 0; i < v.count; i++) {
      if (v.getZ(i) > length / 2) v.setZ(i, v.getZ(i) - Math.tan(rake) * (v.getY(i) - 0.003));
    }
    g.computeVertexNormals();
  }
  return g;
}

export async function pistolModel(env: T.Texture) {
  const gun = new T.Group(),
    trigger = new T.Group(),
    slide = new T.Group(),
    magazine = new T.Group(),
    barrel = new T.Group(),
    muzzle = new T.Group();
  gun.add(slide, magazine, barrel, trigger);
  // Narrow the moving upper, including its sights and backplate. Keep the
  // grip, hand anchors and circular bore in their own unscaled frames.
  slide.scale.x = 0.76;
  trigger.position.set(0, -0.039, -0.05);
  barrel.add(muzzle);
  // Measure the sleeve, sight and front shroud back from the same bore.
  const tip = -0.293;
  muzzle.position.z = tip;
  const { block, part, tube, screw, bake } = await weaponKit(gun, env);
  tube(barrel, 'worn', 0, (tip - 0.034) / 2, 0.015, -tip - 0.034);
  // A flush nose at rest. The plain barrel only emerges during recoil.
  // Fixed dust cover, rails and hooked trigger guard.
  block(gun, 'black', 0, -0.026, -0.104, 0.045, 0.034, 0.262, 0.01);
  // Narrow the overhang where the web of the hand cups the frame.
  block(gun, 'black', 0, -0.023, 0.025, 0.033, 0.025, 0.036, 0.01);
  block(gun, 'blue', 0, -0.04, -0.181, 0.036, 0.024, 0.153, 0.008);
  const guard = new T.CatmullRomCurve3(
    [
      [-0.098, -0.035],
      [-0.092, -0.07],
      [-0.071, -0.079],
      [-0.02, -0.071],
      [-0.016, -0.05],
    ].map(([z, y]) => new T.Vector3(0, y, z)),
  );
  part(gun, 'blue', new T.TubeGeometry(guard, 20, 0.005, 8).scale(2.3, 1, 1), 0, 0, 0);
  part(
    trigger,
    'brass',
    new T.TorusGeometry(0.022, 0.004, 8, 12, 1.52).rotateZ(2.35).rotateY(Math.PI / 2),
    0,
    -0.011,
    -0.014,
  );
  const grip = new T.Group();
  gun.add(grip);
  // Match the magazine to the slimmer handle and preserve its travel axis.
  grip.scale.set(0.69, 1, 0.82);
  magazine.scale.copy(grip.scale);
  grip.rotation.x = -0.19;
  grip.position.set(0, -0.036, 0);
  block(grip, 'black', 0, -0.064, 0, 0.039, 0.134, 0.064, 0.015);
  for (const side of [-1, 1]) {
    block(grip, 'walnut', side * 0.018, -0.074, 0, 0.012, 0.094, 0.052, 0.006);
    for (const y of [-0.042, -0.104])
      part(grip, 'brass', new T.CylinderGeometry(0.005, 0.005, 0.003, 12).rotateZ(Math.PI / 2), side * 0.024, y, 0);
  }
  block(magazine, 'worn', 0, 0.063, 0, 0.031, 0.123, 0.047, 0.004);
  block(magazine, 'black', 0, 0, 0, 0.047, 0.014, 0.065, 0.005);
  block(magazine, 'brass', 0, 0.008, 0, 0.042, 0.003, 0.06);
  for (let i = 0; i < 6; i++) block(magazine, 'black', -0.0156, 0.019 + 0.016 * i, 0, 0.001, 0.005, 0.009);
  // Forward casting, polished breech and open ejection window.
  const nose = tip;
  const rake = 0.48;
  const heel = 0.043;
  part(slide, 'blue', bridge(-0.096 - nose), 0, 0, nose);
  part(slide, 'blue', bridge(heel + 0.071, rake), 0, 0, -0.071);
  const back = new T.Group();
  slide.add(back);
  back.rotation.x = -rake;
  back.position.set(0, 0.003, heel);
  block(gun, 'worn', 0, 0.008, -0.084, 0.034, 0.027, 0.072, 0.007);
  block(gun, 'black', 0, 0.022, -0.081, 0.026, 0.001, 0.048);
  block(gun, 'brass', 0, 0.023, -0.086, 0.005, 0.001, 0.025);
  block(slide, 'black', 0, 0.029, -0.181, 0.024, 0.003, 0.152);
  for (let i = 0; i < 8; i++) block(slide, 'blue', 0, 0.031, -0.227 + 0.016 * i, 0.026, 0.003, 0.005);
  for (const side of [-1, 1]) {
    block(slide, 'blue', side * 0.028, -0.003, -0.083, 0.008, 0.021, 0.041);
    block(slide, 'worn', side * 0.031, -0.011, -0.111, 0.004, 0.005, 0.314);
    block(gun, 'brass', side * 0.0225, -0.021, -0.093, 0.002, 0.002, 0.241);
    block(back, 'blue', side * 0.024, -0.002, -0.005, 0.017, 0.039, 0.021, 0.005);
    block(back, 'black', side * 0.026, 0, 0.006, 0.007, 0.023, 0.003);
    block(back, 'worn', side * 0.026, 0, 0.008, 0.003, 0.012, 0.002);
    // Short ribbed nose followed by an uninterrupted longitudinal bevel.
    block(slide, 'black', side * 0.027, 0.01, nose + 0.047, 0.013, 0.028, 0.086, 0.006);
    for (let i = 0; i < 4; i++) {
      part(
        slide,
        'blue',
        new T.BoxGeometry(0.013, 0.033, 0.009).rotateX(-0.4),
        side * 0.029,
        0.01,
        nose + 0.018 + 0.019 * i,
      );
    }
    block(slide, 'black', side * 0.031, 0.006, -0.14, 0.004, 0.01, 0.073, 0.002);
    for (let i = 0; i < 6; i++)
      part(
        slide,
        'black',
        new T.BoxGeometry(0.008, 0.035, 0.005).rotateX(-0.36),
        side * 0.031,
        0.006,
        -0.033 + i * 0.009,
      );
    block(slide, 'brass', side * 0.014, 0.029, -0.018, 0.002, 0.002, 0.083);
    block(slide, 'black', side * 0.015, 0.031, 0.01, 0.015, 0.014, 0.022, 0.003);
  }
  screw(-0.023, -0.029, -0.039, 0.006);
  screw(-0.023, -0.029, 0.018, 0.004);
  block(slide, 'blue', 0, 0.031, nose + 0.038, 0.009, 0.013, 0.021);
  // Inset serrated steel between the cheeks. Keep the sight dots unobstructed.
  block(back, 'black', 0, 0, 0.002, 0.034, 0.035, 0.004, 0.003);
  block(back, 'blue', 0, 0, 0.004, 0.029, 0.031, 0.003, 0.002);
  for (let i = -2; i <= 2; i++)
    block(back, 'black', 0, i * 0.005, 0.006, 0.023, 0.002, 0.002);
  const lume = new T.MeshBasicMaterial({ color: 0xffad54 });
  function lamp(parent: T.Group, x: number, y: number, z: number, w: number, h: number) {
    const m = new T.Mesh(new T.BoxGeometry(w, h, 0.0015), lume);
    parent.add(m);
    m.position.set(x, y, z);
  }
  for (const x of [-0.015, 0.015]) lamp(slide, x, 0.033, 0.021, 0.006, 0.004);
  lamp(slide, 0, 0.034, nose + 0.049, 0.005, 0.006);
  const brass = new T.Group();
  tube(brass, 'brass', 0, 0, 0.006, 0.023);
  tube(brass, 'worn', 0, 0.012, 0.0065, 0.002);
  tube(brass, 'black', 0, -0.011, 0.0048, 0.002);
  bake();
  return {
    gun,
    trigger,
    slide,
    magazine,
    barrel,
    muzzle,
    brass,
  };
}
