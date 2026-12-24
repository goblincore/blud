// src/lab/sdf-zombie/characters/chaingunner-kit.test.ts
//
// The Blender export must retain the wear maps and the tangent frame on every skinned part.
import { expect, it } from 'vitest';
import kitSource from '../../../../public/assets/lab/chaingunner-kit.gltf?raw';

it('ships the chaingunner kit with a complete surface atlas on all six finishes', () => {
  const kit = JSON.parse(kitSource);
  const uri = (slot: { index: number }) => kit.images[kit.textures[slot.index].source].uri;
  const finishes = new Set<string>();
  for (const { material, attributes } of kit.meshes[0].primitives) {
    const mat = kit.materials[material];
    finishes.add(mat.name);
    expect(mat.extras.authoredPBR).toBe(true);
    expect(uri(mat.normalTexture)).toBe('chaingunner-kit-n.png');
    expect(uri(mat.pbrMetallicRoughness.baseColorTexture)).toBe('chaingunner-kit-color.png');
    expect(uri(mat.pbrMetallicRoughness.metallicRoughnessTexture)).toBe('chaingunner-kit-mr.png');
    for (const attr of ['TEXCOORD_0', 'TANGENT', 'JOINTS_0', 'WEIGHTS_0']) {
      expect(kit.accessors[attributes[attr]].count).toBe(kit.accessors[attributes.POSITION].count);
    }
  }
  expect(finishes).toEqual(new Set(['rustplate', 'iron', 'chrome', 'brass', 'leather', 'cable']));
});
