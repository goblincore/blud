// src/lab/sdf-zombie/webgpu/march/body-colour-flag.ts
//
// COMPILE-TIME switch for the BODY COLOUR band (generated skins, step 3, 2026-12-01; docs/dev-notes/
// 2026-12-01-generated-skins/). A body normal atlas whose header says version 3 carries a second band below the
// normals, the same regions and layout: the flesh colour the image model painted, as a multiplier. With
// `?bodycolour` the body-normal block (march/body/blocks/post/body-normal.wgsl.ts) reads it; off (the default), the
// shader text is byte-identical (the march-hash golden), the same contract as shade-bound-flag.ts, and no shipped
// atlas is version 3, so even with the flag on every stock body shades as before.
export const BODY_COLOUR: boolean = (() => {
  try {
    const search = (globalThis as { location?: { search?: string } }).location?.search ?? '';
    return new URLSearchParams(search).has('bodycolour');
  } catch {
    return false;
  }
})();
