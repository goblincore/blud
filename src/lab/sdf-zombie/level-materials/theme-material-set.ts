// src/lab/sdf-zombie/level-materials/theme-material-set.ts
//
// Builds the stone material set for dungeon walls, floors, cover and ceiling accents.
import * as THREE from 'three';
import { stoneTextures } from './stone-textures';

export interface ThemeMaterialSet {
  floor: THREE.Material;
  wall: THREE.Material;
  coverLow: THREE.Material;   // ~1 m lob-over pieces
  coverMid: THREE.Material;   // sightline breakers
  perimeterAccent: THREE.Material;
}

export function dungeonMaterialSet(): ThemeMaterialSet {
  const wall = stoneTextures('wallBrick', 11);
  const floor = stoneTextures('floorCobble', 23);
  const ceil = stoneTextures('ceilingVault', 37);
  const mat = (
    tex: ReturnType<typeof stoneTextures>,
    repeat: number,
  ) => {
    const m = new THREE.MeshStandardMaterial({
      ...tex,
      // Relief comes from the normal map, so keep the scalar low and let the
      // roughness MAP carry the wet/dry story.
      roughness: 1.0,
      metalness: 0.0,
      normalScale: new THREE.Vector2(1.1, 1.1),
    });
    for (const t of [m.map, m.normalMap, m.roughnessMap]) {
      if (t) t.repeat.set(repeat, repeat);
    }
    return m;
  };
  return {
    wall: mat(wall, 2),
    floor: mat(floor, 3),
    coverLow: mat(wall, 1),
    coverMid: mat(wall, 1),
    perimeterAccent: mat(ceil, 2),
  };
}
