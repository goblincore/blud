// src/lab/sdf-zombie/webgpu/march/wound-relief.ts
//
// THE WOUND RELIEF PRESETS of the POM spike (2026-12-03; `?pom=wound&wpom=<name>`, march/body/blocks/post/
// wound-pom.wgsl.ts, docs/dev-notes/2026-12-03-pom-spike/). Pure data: the WGSL is generated from a preset, so the
// look of a crater wall is a table row, and a release port reads the same table.
//
// The height h (0..1, 1 = the crater wall itself, 0 = the bottom of a gap) is a mix of two solid noises over the
// rest point, then sharpened:
//   MUSCLE: fibres (noise stretched `along` the hit prim's axis, `across` it) mixed with chunks (isotropic), weight
//           `fibreMix`; smoothstep(sharp[0], sharp[1]) turns soft noise into ridges with gaps between;
//   FAT:    round globules (`fatFreq`), in the top `fatDepth` metres below the pre-wound skin, fading into muscle below
//           (0 = no fat layer).
// carve = depth (1 - h) below the wall; the gaps darken the albedo by up to `dark`.

export interface WoundRelief {
  /** Deepest carve below the crater wall (m). */
  depth: number;
  /** Fibre frequency across the fibres and along them (1/m): across >> along makes strands. */
  across: number;
  along: number;
  /** Isotropic chunk frequency (1/m). */
  chunk: number;
  /** 1 = all fibre, 0 = all chunk. */
  fibreMix: number;
  /** Sharpening window on the 0..1 noise: narrow = hard-edged ridges and gaps. */
  sharp: readonly [number, number];
  /** How dark the bottom of a gap is (0 = no darkening, 1 = black). */
  dark: number;
  /** The fat layer: its depth below the skin (m, 0 = none) and its globule frequency (1/m). */
  fatDepth: number;
  fatFreq: number;
}

export const WOUND_RELIEF = {
  /** Fat globules in the top 1.5 cm, torn muscle fibres below: a cross-section through the body wall. */
  layered: { depth: 0.009, across: 100, along: 16, chunk: 55, fibreMix: 0.65, sharp: [0.2, 0.8], dark: 0.6, fatDepth: 0.015, fatFreq: 70 },
  /** Torn muscle fibres only (the first version). */
  fibre: { depth: 0.009, across: 100, along: 16, chunk: 55, fibreMix: 0.65, sharp: [0.2, 0.8], dark: 0.6, fatDepth: 0, fatFreq: 70 },
  /** Mashed: no direction, fine and shallow (a pellet's mush). */
  pulp: { depth: 0.006, across: 90, along: 90, chunk: 120, fibreMix: 0.2, sharp: [0.35, 0.65], dark: 0.5, fatDepth: 0, fatFreq: 70 },
  /** Long stringy strands with deep dark gaps between (a tearing blow). */
  shred: { depth: 0.013, across: 170, along: 8, chunk: 40, fibreMix: 0.9, sharp: [0.45, 0.55], dark: 0.8, fatDepth: 0, fatFreq: 70 },
  /** A chainsaw's slot: strands dragged along the cut with chunks torn out, deep and dark between (chosen per pixel
   *  on a sawn cut by wound-pom.wgsl.ts, whatever the page's preset; `?wpom=mulch` puts it on every wound). */
  mulch: { depth: 0.012, across: 110, along: 9, chunk: 60, fibreMix: 0.55, sharp: [0.3, 0.7], dark: 0.45, fatDepth: 0, fatFreq: 70 },
} as const satisfies Record<string, WoundRelief>;

export type WoundReliefName = keyof typeof WOUND_RELIEF;

/** The preset a page asks for with `?wpom=<name>`; `layered` when absent or unknown. */
export function woundReliefName(search: string): WoundReliefName {
  const v = new URLSearchParams(search).get('wpom');
  return v && v in WOUND_RELIEF ? (v as WoundReliefName) : 'layered';
}
