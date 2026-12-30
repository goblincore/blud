import { expect, it, vi } from 'vitest';
import * as T from 'three/webgpu';
import { finishes, ROW, stripV } from './pump-atlas';
import { TUBE } from './pump-cycle';
import { pumpModel, pumpStyle } from './pump-model';

it('keeps a mip gutter on both sides of each strip', () => {
  for (const [i, id] of finishes.entries()) {
    const start = stripV(id, 0) * ROW * finishes.length;
    const end = stripV(id, 1) * ROW * finishes.length;
    expect(start - i * ROW).toBeGreaterThanOrEqual(8);
    expect((i + 1) * ROW - end).toBeGreaterThanOrEqual(8);
    expect(end).toBeGreaterThan(start);
  }
});

it('defaults to the relic and keeps both explicit finishes available', () => {
  expect(pumpStyle('')).toBe('relic');
  expect(pumpStyle('?pumpStyle=relic')).toBe('relic');
  expect(pumpStyle('?pumpStyle=unknown')).toBe('relic');
  expect(pumpStyle('?pump=1&pumpStyle=plain')).toBe('plain');
});

it.each([undefined, 'plain', 'relic'] as const)(
  'batches the pump without cross-strip triangles (%s)',
  async (style) => {
    const relic = style !== 'plain';
    const load = vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockImplementation(async () => new T.Texture());
    try {
      const { gun, barrel, muzzle, slide, bolt, shells, setLoaded, heart } = await pumpModel(new T.Texture(), style);
      expect(muzzle.parent).toBe(barrel);
      expect(barrel.parent).toBe(gun);
      const dial = gun.getObjectByName('pump-counter');
      expect(!!dial).toBe(relic);
      if (dial) {
        const full = dial.quaternion.clone();
        setLoaded(TUBE, 0.15);
        expect(dial.quaternion.angleTo(full)).toBeCloseTo(0.15);
        const poses = new Set<string>();
        for (let n = TUBE; n >= 0; n--) {
          setLoaded(n);
          poses.add(dial.quaternion.toArray().join(','));
        }
        expect(poses.size).toBe(TUBE + 1);
        setLoaded(TUBE);
        expect(dial.quaternion.angleTo(full)).toBeLessThan(1e-6);
      }
      expect(!!heart).toBe(relic);
      if (heart) {
        const spray = gun.getObjectByName('pump-spurt') as T.InstancedMesh;
        heart.fire();
        heart.tick(0.035, true);
        expect(heart.muscle.scale.x).toBeGreaterThan(1);
        expect(spray.visible).toBe(false);
        heart.tick(0.07, true);
        expect(spray.visible).toBe(true);
        expect(spray.count).toBeGreaterThan(0);
        heart.tick(0.45, true);
        expect(spray.visible).toBe(false);
      }
      const materials = new Set();
      for (const group of [
        gun,
        barrel,
        slide,
        bolt,
        ...shells,
        ...(dial ? [dial] : []),
        ...(heart ? [heart.muscle] : []),
      ]) {
        const meshes = group.children.filter(
          (o): o is T.Mesh =>
            o instanceof T.Mesh && !(o instanceof T.InstancedMesh) && o.material instanceof T.MeshStandardMaterial,
        );
        expect(meshes).toHaveLength(1);
        const mesh = meshes[0]!;
        materials.add(mesh.material);
        const uv = mesh.geometry.getAttribute('uv');
        let bad = 0;
        for (let i = 0; i < uv.count; i++) {
          const u = uv.getX(i),
            v = uv.getY(i);
          const first = uv.getY(i - (i % 3));
          if (
            !(u >= 0 && u <= 1 && v > 0 && v < 1) ||
            Math.floor(v * finishes.length) !== Math.floor(first * finishes.length)
          )
            bad++;
        }
        expect(bad).toBe(0);
      }
      expect(materials.size).toBe(1);
      expect(load).toHaveBeenCalledTimes(3);
    } finally {
      load.mockRestore();
    }
  },
);

it('keeps the cage clear of the ejection window, loading channel and wood at full stroke', async () => {
  const { mountReliquary } = await import('./pump-relic');
  const gun = new T.Group();
  let checked = 0;
  mountReliquary(gun, (parent, _, geometry) => {
    expect(parent).toBe(gun);
    const p = geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      const ejection = x > -0.01 && y > -0.004 && z > -0.121 && z < -0.027;
      const gate = Math.abs(x) < 0.016 && y < -0.026 && z > -0.154 && z < -0.024;
      const wood = z >= -0.462 && z <= -0.184 && Math.hypot(x, y + 0.042) < 0.035;
      if (ejection || gate || wood || !Number.isFinite(x + y + z)) {
        throw new Error('Invalid pump ornament vertex at ' + [x, y, z].join(', '));
      }
      checked++;
    }
    geometry.dispose();
  });
  expect(checked).toBeGreaterThan(0);
});
