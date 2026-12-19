// src/lab/sdf-zombie/level-materials/theme-material-set.test.ts
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { dungeonMaterialSet } from './theme-material-set';

describe('dungeonMaterialSet', () => {
  it('every surface carries albedo, normal AND roughness maps', () => {
    const set = dungeonMaterialSet();
    for (const key of ['floor', 'wall', 'coverLow', 'coverMid', 'perimeterAccent'] as const) {
      const m = set[key] as THREE.MeshStandardMaterial;
      expect(m.map, `${key} albedo`).toBeTruthy();
      expect(m.normalMap, `${key} normal`).toBeTruthy();
      expect(m.roughnessMap, `${key} roughness`).toBeTruthy();
    }
  });

  it('albedo is sRGB and the DATA maps stay linear — the recorded colour-space bug', () => {
    const m = dungeonMaterialSet().wall as THREE.MeshStandardMaterial;
    expect(m.map!.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(m.normalMap!.colorSpace).toBe(THREE.NoColorSpace);
    expect(m.roughnessMap!.colorSpace).toBe(THREE.NoColorSpace);
  });

  it('floor and wall use DIFFERENT stone, not one texture reused', () => {
    const set = dungeonMaterialSet();
    const wall = set.wall as THREE.MeshStandardMaterial;
    const floor = set.floor as THREE.MeshStandardMaterial;
    expect(wall.map).not.toBe(floor.map);
  });
});
