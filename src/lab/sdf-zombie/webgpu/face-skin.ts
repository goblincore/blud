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
