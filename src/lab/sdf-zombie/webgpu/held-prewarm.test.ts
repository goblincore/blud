import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createHeldPrewarm } from './held-prewarm';

const basic = () => new THREE.MeshBasicMaterial();
const mesh = (m: THREE.Material) => new THREE.Mesh(new THREE.BoxGeometry(), m);

function rack() {
  const anchor = new THREE.Group(), gun = new THREE.Group(), saw = new THREE.Group(), flash = new THREE.PointLight();
  const barrel = mesh(basic()), body = mesh(basic()), teeth = mesh(basic()), twin = mesh(teeth.material);
  gun.add(barrel);
  saw.add(body, teeth, twin, flash);
  saw.visible = false;
  anchor.add(gun, saw);
  return { anchor, gun, saw, flash, barrel, body, teeth, twin };
}

describe('held weapon warm-up', () => {
  it('draws each hidden material once, one a frame, and leaves no trace', () => {
    const r = rack(), warm = createHeldPrewarm(r.anchor);
    const camera = new THREE.PerspectiveCamera();
    const drawn: THREE.Object3D[][] = [];
    for (let frame = 0; frame < 5; frame++) {
      const undo = warm();
      if (!undo) continue;
      const seen: THREE.Object3D[] = [];
      r.anchor.traverseVisible(o => { if (((o as THREE.Mesh).isMesh || (o as THREE.Light).isLight) && o.layers.test(camera.layers)) seen.push(o); });
      drawn.push(seen);
      // The gun in hand draws as it is, wherever it is; a holstered part draws nothing.
      const part = seen.find(o => o !== r.barrel) as THREE.Mesh & { count: number } | undefined;
      if (part) expect(part.count).toBe(0);
      expect(r.barrel.count).toBe(1);
      expect(r.barrel.frustumCulled).toBe(frame !== 0);
      undo();
      expect(r.saw.visible).toBe(false);
      for (const m of [r.body, r.teeth, r.twin]) expect([m.count, m.frustumCulled, m.layers.mask]).toEqual([1, true, 1]);
      expect(r.flash.layers.mask).toBe(1);
    }
    // The gun in hand stays drawn; the muzzle light never joins; the twin shares the teeth's build.
    expect(drawn).toEqual([[r.barrel], [r.barrel, r.body], [r.barrel, r.teeth]]);
  });

  it('tells two materials apart when three has copied one uuid onto both', () => {
    const r = rack(), other = basic();
    r.saw.clear();
    Object.assign(other, { uuid: r.barrel.material.uuid });
    r.saw.add(mesh(other));
    const warm = createHeldPrewarm(r.anchor);
    warm()!();
    expect(warm()).not.toBeNull();
  });

  it('waits for a lit material to get its light list, and builds again when a material changes', () => {
    const r = rack(), lit = mesh(new THREE.MeshStandardNodeMaterial());
    r.saw.clear();
    r.saw.add(lit);
    r.gun.clear();
    const warm = createHeldPrewarm(r.anchor);
    expect(warm()).toBeNull();
    (lit.material as THREE.MeshStandardNodeMaterial).lightsNode = {} as never;
    for (let i = 0; i < 60; i++) expect(warm()).toBeNull();
    const undo = warm();
    expect(undo).not.toBeNull();
    undo!();
    expect(warm()).toBeNull();
    lit.material.needsUpdate = true;
    for (let i = 0; i < 60; i++) warm();
    expect(warm()).not.toBeNull();
  });
});
