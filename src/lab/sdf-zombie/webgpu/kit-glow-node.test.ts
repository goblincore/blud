import { expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { kitGlowNode } from './kit-overlay';

/** An actor's own copy of a glowing kit material, as loadKit makes it. */
const copy = (name: string) => {
  const m = new THREE.MeshStandardNodeMaterial();
  m.emissiveNode = kitGlowNode(name);
  return m;
};

it('every body wearing a glowing kit material asks three for the same shader build, each material for its own', () => {
  expect(copy('impmetal').customProgramCacheKey()).toBe(copy('impmetal').customProgramCacheKey());
  expect(copy('impmetal').customProgramCacheKey()).not.toBe(copy('impclaw').customProgramCacheKey());
});
