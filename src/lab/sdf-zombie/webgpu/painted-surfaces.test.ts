import { describe, expect, it } from 'vitest';
// @ts-expect-error — node:fs available in vitest via happy-dom/node
import { existsSync } from 'node:fs';
import { PAINTED_SURFACES, DEFAULT_PAINTED, isPainted, paintedConfig, paintedDoor, paintedMapsUrl, paintedUrl, paintedWallV } from './painted-surfaces';
import { SURFACE_LOOKS, surfaceKind } from './sector-materials';

describe('painted surfaces', () => {
  it('has a picture on disk and a look for every surface', () => {
    for (const s of PAINTED_SURFACES) {
      const k = `paint-${s}` as const;
      expect(existsSync(`public${paintedUrl(k)}`), s).toBe(true);
      expect(existsSync(`public${paintedMapsUrl(k)}`), s).toBe(true);
      expect(SURFACE_LOOKS[k].tileM).toBe(4.8);
      expect(surfaceKind(k, 'wall')).toBe(k);
    }
    expect(surfaceKind('paint-nothing-here', 'wall')).toBe('stoneWall');
    expect(surfaceKind('paint-base-rib', 'wall', false)).toBe('stoneWall');
  });
  it('runs a wall floor to ceiling once, twice in a hall, and hangs a lintel from the ceiling', () => {
    expect([paintedWallV(0, 0, 2.6), paintedWallV(2.6, 0, 2.6)]).toEqual([0, 1]);
    expect(paintedWallV(3.4, 0, 3.4)).toBe(1);
    expect(paintedWallV(5.2, 0, 5.2)).toBe(2);
    expect(paintedWallV(3, 2.3, 3)).toBe(1);
    expect(paintedWallV(2.3, 2.3, 3)).toBeCloseTo(1 - 0.7 / 2.6);
  });
  it('picks the door of the wall\'s theme', () => {
    expect(paintedDoor('paint-base-console')).toBe('paint-base-door');
    expect(paintedDoor('paint-hive-rib')).toBe('paint-hive-rib');
    expect(paintedDoor('paint-ward-tile')).toBe('paint-ward-door');
    expect(paintedDoor('paint-womb-cord')).toBe('paint-womb-cord');
    expect(paintedDoor('tech')).toBeNull();
    expect(isPainted('paint-base-door')).toBe(true);
  });
  it('reads its numbers from the address, and ignores nonsense', () => {
    expect(paintedConfig(new URLSearchParams())).toEqual(DEFAULT_PAINTED);
    expect(paintedConfig(new URLSearchParams('paintrelief=0.5&paintwet=x&paintgain=-1'))).toEqual({ ...DEFAULT_PAINTED, relief: 0.5 });
  });
});
