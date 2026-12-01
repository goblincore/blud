import { describe, expect, it } from 'vitest';
import { dividedSheet, matchedSkin, rimColour, rimMultiplier, type FaceWindow } from './face-skin';

const WIN: FaceWindow = { cx: 0.5, cy: 0.5, rx: 0.4, ry: 0.4 };

/** A w x w picture: `rim` everywhere, `core` within `coreR` (in window radii) of the centre, alpha from `alpha`. */
function picture(w: number, rim: number[], core: number[], coreR: number, alpha: (x: number, y: number) => number = () => 255) {
  const px = new Uint8Array(w * w * 4);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(((x + 0.5) / w - WIN.cx) / WIN.rx, ((y + 0.5) / w - WIN.cy) / WIN.ry);
    const c = d < coreR ? core : rim;
    px.set([c[0]!, c[1]!, c[2]!, alpha(x, y)], (y * w + x) * 4);
  }
  return px;
}

describe('rimColour', () => {
  it('is the ring colour, whatever the middle of the face holds', () => {
    const c = rimColour(picture(64, [51, 102, 204], [255, 0, 0], 0.5), 64, 64, WIN)!;
    expect(c[0]).toBeCloseTo(0.2, 5);
    expect(c[1]).toBeCloseTo(0.4, 5);
    expect(c[2]).toBeCloseTo(0.8, 5);
  });

  it('counts the middle when the inner fraction is 0', () => {
    const c = rimColour(picture(64, [0, 0, 0], [255, 255, 255], 0.5), 64, 64, WIN, 0)!;
    expect(c[0]).toBeGreaterThan(0.15);
    expect(c[0]).toBeLessThan(0.35);   // the core is a quarter of the window's area
  });

  it('skips transparent texels, and is null when none is opaque', () => {
    // The left half is cut out and would be white; only the right half's colour comes back.
    const px = picture(64, [100, 100, 100], [100, 100, 100], 0, (x) => (x < 32 ? 0 : 255));
    for (let i = 0; i < px.length; i += 4) if (px[i + 3] === 0) px.set([255, 255, 255], i);
    expect(rimColour(px, 64, 64, WIN)![0]).toBeCloseTo(100 / 255, 5);
    expect(rimColour(picture(16, [9, 9, 9], [9, 9, 9], 0, () => 0), 16, 16, WIN)).toBeNull();
  });

  it('clips a window that runs off the picture', () => {
    const c = rimColour(picture(32, [80, 80, 80], [80, 80, 80], 0), 32, 32, { cx: 0.5, cy: 0.5, rx: 0.9, ry: 0.9 })!;
    expect(c[1]).toBeCloseTo(80 / 255, 5);
  });
});

describe('matchedSkin', () => {
  it('leaves the colour alone when the rim did not change', () => {
    expect(matchedSkin([0.52, 0.42, 0.33], [0.7, 0.5, 0.4], [0.7, 0.5, 0.4])).toEqual([0.52, 0.42, 0.33]);
  });

  it('moves each channel by the rim ratio', () => {
    const c = matchedSkin([0.5, 0.4, 0.3], [0.8, 0.6, 0.4], [0.4, 0.6, 0.6]);
    expect(c[0]).toBeCloseTo(0.25, 6);
    expect(c[1]).toBeCloseTo(0.4, 6);
    expect(c[2]).toBeCloseTo(0.45, 6);
  });

  it('bounds the ratio and the result', () => {
    expect(matchedSkin([0.2, 0.2, 0.9], [0, 0.9, 0.3], [0.9, 0.001, 0.9])).toEqual([0.8, 0.05, 1]);
  });
});

describe('rimMultiplier', () => {
  it('is 1 where the sheet is transparent, whatever its colour', () => {
    const c = rimMultiplier(picture(64, [10, 20, 30], [10, 20, 30], 0.5, () => 0), 64, 64, WIN, 1)!;
    for (const v of c) expect(v).toBeCloseTo(1, 5);
  });

  it('is rgb / mean where the sheet is opaque, the middle left out', () => {
    const c = rimMultiplier(picture(64, [64, 128, 255], [0, 0, 0], 0.5), 64, 64, WIN, 0.5)!;
    expect(c[0]).toBeCloseTo(64 / 255 / 0.5, 4);
    expect(c[1]).toBeCloseTo(128 / 255 / 0.5, 4);
    expect(c[2]).toBeCloseTo(2, 4);
  });

  it('mixes by alpha', () => {
    const c = rimMultiplier(picture(64, [0, 0, 0], [0, 0, 0], 0.5, () => 51), 64, 64, WIN, 1)!;
    expect(c[0]).toBeCloseTo(0.8, 4);
  });
});

describe('dividedSheet', () => {
  it('divides colour a channel at a time and keeps alpha', () => {
    const out = dividedSheet([100, 100, 100, 7], [2, 0.5, 1]);
    expect(Array.from(out)).toEqual([50, 200, 100, 7]);
  });

  it('keeps the ratio within 1/4 .. 4 and the bytes within 0..255', () => {
    const out = dividedSheet([200, 100, 0, 255], [0.01, 100, 1]);
    expect(Array.from(out)).toEqual([255, 25, 0, 255]);
  });
});
