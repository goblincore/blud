// src/lab/sdf-zombie/webgpu/face-skin.ts
//
// The skin colour that goes with a swapped face sheet (2026-12-01, the dream research's generated faces:
// game-seams-face.ts). A face sheet covers the FRONT of the head only and fades out toward the sides, where the
// body's own flesh colour takes over, so a green face painted over a beige character sits in a beige head. The
// fix is relative, not absolute: measure the colour at the RIM of the face (where the sheet hands over to the
// flesh) on the character's own sheet and on the new one, and move the flesh colour by the same ratio. The
// character's own sheet and flesh already agree by hand, so the ratio carries that agreement over. Pure maths.

export type Rgb = [number, number, number];

/** The part of a sheet the head shows: centre and half-size, in 0..1 of the picture (v = 0 at the top). */
export interface FaceWindow { cx: number; cy: number; rx: number; ry: number }

/**
 * The mean colour (0..1 a channel) of the opaque texels in the outer ring of `win`: the ellipse of the window
 * less its inner `inner` fraction, so the eyes and mouth in the middle do not count. `rgba` is 8-bit, row-major
 * from the top. Null when the ring holds no opaque texel.
 */
export function rimColour(rgba: ArrayLike<number>, w: number, h: number, win: FaceWindow, inner = 0.55): Rgb | null {
  let r = 0, g = 0, b = 0, n = 0;
  const x0 = Math.max(0, Math.floor((win.cx - win.rx) * w)), x1 = Math.min(w, Math.ceil((win.cx + win.rx) * w));
  const y0 = Math.max(0, Math.floor((win.cy - win.ry) * h)), y1 = Math.min(h, Math.ceil((win.cy + win.ry) * h));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const dx = ((x + 0.5) / w - win.cx) / win.rx, dy = ((y + 0.5) / h - win.cy) / win.ry;
      const d = Math.hypot(dx, dy);
      if (d > 1 || d < inner) continue;
      const i = (y * w + x) * 4;
      if (rgba[i + 3]! < 128) continue;
      r += rgba[i]!; g += rgba[i + 1]!; b += rgba[i + 2]!; n++;
    }
  }
  return n ? [r / n / 255, g / n / 255, b / n / 255] : null;
}

/**
 * `colour` moved by the change from `from` to `to`, a channel at a time: colour * to / from, the ratio kept
 * within 1/4 .. 4 (a near-black channel of the old rim must not blow the result up) and the result within 0..1.
 */
export function matchedSkin(colour: Readonly<Rgb>, from: Readonly<Rgb>, to: Readonly<Rgb>): Rgb {
  const one = (c: number, a: number, b: number) =>
    Math.min(1, Math.max(0, c * Math.min(4, Math.max(0.25, b / Math.max(a, 1e-3)))));
  return [one(colour[0], from[0], to[0]), one(colour[1], from[1], to[1]), one(colour[2], from[2], to[2])];
}

/**
 * A MULTIPLY sheet's (`decal 0`) rim, as what it does to the flesh: the mean over the ring of `win` of
 * mix(1, rgb / mean, alpha) a channel at a time (2026-12-01, the generated faces for the butcher's kind of sheet).
 * Every texel of the ring counts, opaque or not: a soft stain sheet's faint rim is mostly the flesh as it is, which
 * is exactly what it should say. Null when the ring holds no texel.
 */
export function rimMultiplier(rgba: ArrayLike<number>, w: number, h: number, win: FaceWindow, mean: number, inner = 0.55): Rgb | null {
  const acc = [0, 0, 0];
  let n = 0;
  const x0 = Math.max(0, Math.floor((win.cx - win.rx) * w)), x1 = Math.min(w, Math.ceil((win.cx + win.rx) * w));
  const y0 = Math.max(0, Math.floor((win.cy - win.ry) * h)), y1 = Math.min(h, Math.ceil((win.cy + win.ry) * h));
  const m = Math.max(mean, 1e-3);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const d = Math.hypot(((x + 0.5) / w - win.cx) / win.rx, ((y + 0.5) / h - win.cy) / win.ry);
      if (d > 1 || d < inner) continue;
      const i = (y * w + x) * 4, a = rgba[i + 3]! / 255;
      for (let c = 0; c < 3; c++) acc[c] = acc[c]! + 1 - a + a * (rgba[i + c]! / 255) / m;
      n++;
    }
  }
  return n ? [acc[0]! / n, acc[1]! / n, acc[2]! / n] : null;
}

/**
 * `rgba` (8-bit) with its colour divided by `ratio` a channel at a time (each ratio kept within 1/4 .. 4, as
 * matchedSkin keeps it), clamped to 0..255, alpha kept. A multiply sheet whose skin was moved by `ratio` is worn
 * divided by it, so the face (skin x sheet) stays as painted while the head round it takes the new skin.
 */
export function dividedSheet(rgba: ArrayLike<number>, ratio: Readonly<Rgb>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const k = ratio.map(r => 1 / Math.min(4, Math.max(0.25, r)));
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = rgba[i]! * k[0]!; out[i + 1] = rgba[i + 1]! * k[1]!; out[i + 2] = rgba[i + 2]! * k[2]!; out[i + 3] = rgba[i + 3]!;
  }
  return out;
}
