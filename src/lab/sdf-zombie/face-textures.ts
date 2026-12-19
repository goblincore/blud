// src/lab/sdf-zombie/face-textures.ts
//
// Defines the face texture choices, crop rectangles and brightness used by both character labs.

/** A face sheet's texture and its crop. `mean` is the level the shader
 *  divides out (`tex.rgb / faceCfg2.y`), so a wrong one shifts the whole
 *  head's brightness — it must be MEASURED off the file, never guessed. */
export interface FaceSheet {
  url: string;
  /** TOP-LEFT pixel coords: [x, y, w, h, sheetW, sheetH]. */
  rect: [number, number, number, number, number, number];
  mean: number;
}

export type FaceTexName = 'zombie-flat' | 'smiley' | 'blood-zombie';

// The neutral grey mask leaves the base flesh colour unchanged. The smiley
// has a marked corner for diagnosing projection flips. Tile 1200 is a local
// reference cropped to its head, available only from the dev server.
export const FACE_TEXTURES = {
  'zombie-flat': { url: '/assets/lab/zombie-face.png', rect: [0, 0, 64, 64, 64, 64], mean: 0.406 },
  smiley: { url: '/assets/lab/smiley.png', rect: [0, 0, 64, 64, 64, 64], mean: 0.66 },
  ...(import.meta.env?.DEV ? {
    'blood-zombie': {
      url: '/assets/blood-tiles/1200.png',
      rect: [32, 0, 18, 16, 77, 116],
      mean: 0.33,
    },
  } : {}),
} satisfies Partial<Record<FaceTexName, FaceSheet>>;
