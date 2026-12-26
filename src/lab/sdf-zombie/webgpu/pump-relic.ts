// src/lab/sdf-zombie/webgpu/pump-relic.ts
//
// Sculpted reliquary furniture, beating heart and fluid spray for the pump.

import * as T from 'three/webgpu';
import { heartBeat, heartSpurt } from './pump-heart';
import type { Finish } from './pump-atlas';

type Point = [number, number, number];
type Mount = (parent: T.Group, finish: Finish, geometry: T.BufferGeometry, ...position: Point) => void;

// Profile points in millimetres. The moving bolt exits on +X, the loading
// channel runs under the centreline. Keep the cage on the closed cheek (-X).
export function mountReliquary(gun: T.Group, part: Mount) {
  function strand(mat: Finish, path: Point[], radii: number[]) {
    const curve = new T.CatmullRomCurve3(path.map((p) => new T.Vector3(...p)));
    const rings = (path.length - 1) * 4;
    const tube = new T.TubeGeometry(curve, rings, 1, 8);
    const pos = tube.getAttribute('position');
    const v = new T.Vector3();
    for (let i = 0; i <= rings; i++) {
      const centre = curve.getPointAt(i / rings);
      const t = (i / rings) * (radii.length - 1);
      const k = Math.min(Math.floor(t), radii.length - 2);
      const radius = T.MathUtils.lerp(radii[k]!, radii[k + 1]!, t - k);
      for (let j = i * 9; j < i * 9 + 9; j++) {
        v.fromBufferAttribute(pos, j).sub(centre).multiplyScalar(radius).add(centre);
        pos.setXYZ(j, v.x, v.y, v.z);
      }
    }
    tube.computeVertexNormals();
    part(gun, mat, tube.scale(0.001, 0.001, 0.001), 0, 0, 0);
  }

  // A dropped, pinched walnut stock with a carved scroll on the heel.
  const stock = new T.CylinderGeometry(1, 1, 0.32, 20, 36);
  const pos = stock.getAttribute('position');
  const profile = new T.CatmullRomCurve3([
    new T.Vector3(32, -16, 39),
    new T.Vector3(23, -35, 25),
    new T.Vector3(29, -27, 41),
    new T.Vector3(27, -52, 37),
    new T.Vector3(26, -79, 32),
    new T.Vector3(32, -69, 58),
  ]);
  for (let i = 0; i < pos.count; i++) {
    const t = T.MathUtils.clamp(pos.getY(i) / 0.32 + 0.5, 0, 1);
    const { x, y, z } = profile.getPoint(t);
    pos.setXYZ(i, pos.getX(i) * x * 0.001, (y - pos.getZ(i) * z) * 0.001, 0.065 + 0.32 * t);
  }
  stock.computeVertexNormals();
  part(gun, 'walnut', stock, 0, 0, 0);
  strand(
    'walnut',
    [
      [0, -87, 357],
      [0, -27, 367],
      [0, 8, 343],
      [0, 7, 310],
      [0, -17, 308],
      [0, -21, 328],
      [0, -7, 322],
    ],
    [27, 26, 23, 21, 17, 13, 5],
  );
  strand(
    'gilt',
    [
      [-28, -85, 374],
      [-26, -22, 364],
      [-21, 9, 340],
      [-20, 6, 309],
      [-17, -16, 307],
      [-12, -21, 326],
    ],
    [1, 4, 3, 2, 2, 0.2],
  );
  strand(
    'gilt',
    [
      [-29, -26, 76],
      [-23, -43, 122],
      [-29, -16, 197],
      [-27, -37, 260],
      [-28, -61, 328],
    ],
    [5, 3, 4, 2, 0.3],
  );

  // The trigger bow starts at the rear lip of the loading channel.
  strand(
    'blue',
    [
      [0, -48, -17],
      [0, -70, -18],
      [0, -89, -8],
      [0, -90, 8],
    ],
    [6, 5, 5, 6],
  );
  strand(
    'worn',
    [
      [0, -49, -11],
      [0, -65, -7],
      [0, -75, -12],
    ],
    [4, 3, 1],
  );

  // The heart is set back behind the full travel of the fore-end.
  function lobe(centre: Point, scale: Point, tilt: number) {
    const g = new T.SphereGeometry(1, 20, 14)
      .scale(...scale)
      .rotateX(tilt)
      .translate(...centre);
    part(gun, 'sinew', g.scale(0.001, 0.001, 0.001), 0, 0, 0);
  }
  lobe([-34, 3, 20], [26, 39, 49], -0.62);
  lobe([-28, 27, 21], [21, 19, 30], 0.23);
  strand(
    'sinew',
    [
      [-36, 9, -5],
      [-39, 36, -3],
      [-22, 47, 14],
      [-9, 27, 48],
    ],
    [9, 12, 10, 6],
  );
  strand(
    'sinew',
    [
      [-48, 17, 42],
      [-54, 18, 21],
      [-55, 6, -1],
      [-42, -18, -21],
    ],
    [5, 4, 3, 1],
  );
  strand(
    'sinew',
    [
      [-56, 9, 17],
      [-54, 0, 27],
      [-47, -10, 35],
    ],
    [3, 2, 0.2],
  );
  strand(
    'sinew',
    [
      [-30, 25, 12],
      [-23, 51, 21],
      [-20, 55, 36],
      [-10, 25, 42],
    ],
    [7, 10, 9, 7],
  );
  strand(
    'sinew',
    [
      [-20, 48, 23],
      [-23, 56, 17],
      [-29, 61, 16],
    ],
    [5, 5, 4],
  );
  strand(
    'sinew',
    [
      [-15, 25, 56],
      [-26, 37, 48],
      [-41, 39, 38],
      [-51, 25, 33],
    ],
    [6, 5, 4, 1],
  );
  strand(
    'sinew',
    [
      [-50, 19, 37],
      [-58, 5, 29],
      [-55, -7, 10],
      [-46, -22, -5],
    ],
    [3, 3, 2, 0.3],
  );
  // The sill ties the arches to the fixed rail along the left side.
  strand(
    'blue',
    [
      [-29, -28, -170],
      [-36, -28, -99],
      [-38, -28, -54],
      [-56, -28, -8],
      [-56, -28, 31],
      [-29, -28, 77],
    ],
    [6, 7, 6, 7, 8, 5],
  );
  strand(
    'gilt',
    [
      [-34, -29, -170],
      [-42, -29, -99],
      [-45, -29, -54],
      [-62, -29, -8],
      [-62, -29, 31],
      [-35, -29, 77],
    ],
    [1, 2, 3, 3, 3, 1],
  );
  // Pointed side windows, with a dark iron return behind the gilding.
  const feet = [-37, -56, -56, -29];
  const windows = [
    [-44, -45, 46],
    [8, -66, 64],
    [60, -51, 48],
  ] as const;
  for (const [i, [z, x, y]] of windows.entries()) {
    for (const dir of [-1, 1]) {
      const path: Point[] = [
        [feet[dir === 1 ? i + 1 : i]!, -28, z + 26 * dir],
        [x, 6, z + 25 * dir],
        [x, y - 15, z + 17 * dir],
        [x + 7, y, z],
      ];
      strand('blue', path, [7, 8, 8, 5]);
      strand(
        'gilt',
        path.map(([a, b, c]): Point => [a - 7, b, c]),
        [2, 4, 3, 1],
      );
    }
    strand(
      'gilt',
      [
        [x + 7, y - 4, z],
        [x + 7, y + 5, z],
        [x + 9, y + 15, z + 2],
      ],
      [2, 4, 0.15],
    );
    strand(
      'blue',
      [
        [x + 7, y, z],
        [x * 0.5, y - 1, z],
        [z < -25 ? -17 : 0, 21, z],
      ],
      [4, 4, 5],
    );
  }
}

// The upper vessels stay close to the mount as the lower muscle shortens,
// thickens and twists against the stationary arches.
export function createHeart(gun: T.Group, envMap: T.Texture) {
  const muscle = new T.Group();
  muscle.name = 'pump-heart';
  muscle.position.set(-0.019, 0.044, 0.018);
  const beads = new T.InstancedMesh(
    new T.SphereGeometry(1, 8, 6),
    new T.MeshStandardMaterial({
      color: 0xa40c18,
      roughness: 0.19,
      envMap,
      envMapIntensity: 0.65,
    }),
    17,
  );
  beads.frustumCulled = false;
  beads.visible = false;
  beads.name = 'pump-spurt';
  gun.add(muscle, beads);
  const droplet = new T.Object3D();
  const up = new T.Vector3(0, 1, 0),
    direction = new T.Vector3();
  const opening = new T.Vector3(-0.01, 0.017, -0.002);
  let age = 30,
    shot = 0;
  return {
    muscle,
    fire() {
      age = 0;
      shot++;
    },
    tick(dt: number, live: boolean) {
      age += dt;
      if (!live) return;
      const squeeze = heartBeat(age);
      muscle.scale.set(1 + 0.17 * squeeze, 1 - 0.17 * squeeze, 1 + 0.06 * squeeze);
      muscle.rotation.z = -0.1 * squeeze;
      muscle.rotation.y = 0.08 * squeeze;
      muscle.position.y = 0.044 + 0.003 * squeeze;
      beads.visible = false;
      if (age > 0.5) return;
      muscle.updateMatrix();
      let count = 0;
      for (let i = 0; i < beads.instanceMatrix.count; i++) {
        const drop = heartSpurt(age, i, shot);
        if (!drop) continue;
        droplet.position.copy(opening).applyMatrix4(muscle.matrix);
        droplet.position.x += drop.x;
        droplet.position.y += drop.y;
        droplet.position.z += drop.z;
        direction.set(drop.vx, drop.vy, drop.vz);
        droplet.scale.set(drop.radius, drop.radius + 0.004 * direction.length(), drop.radius);
        droplet.quaternion.setFromUnitVectors(up, direction.normalize());
        droplet.updateMatrix();
        beads.setMatrixAt(count++, droplet.matrix);
      }
      beads.visible = count > 0;
      beads.count = count;
      if (count) beads.instanceMatrix.needsUpdate = true;
    },
  };
}
