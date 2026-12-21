// src/lab/sdf-zombie/blob-parse/state.ts
//
// Initialize a fresh document and its bone name and mirror tracking for each parse.

import type { BlobDoc } from '../blob-ast';

export interface ParseState {
  doc: BlobDoc;
  known: Set<string>;
  inMirror: boolean;
  mirrorOpenedAt: number;
}

export function createParseState(): ParseState {
  return {
    doc: {
      name: '', height: null, scale: null, stance: null, rootBone: '', rootHeight: 0, rootLen: 0.14,
      bones: [], parts: [], bonesBlock: null, bonesTrivia: [], face: null, faceMorphs: [], faceTrivia: [],
      sheet: null, sheetImage: null, sheetTrivia: [],
      palette: null, paletteTrivia: [], structure: [], trailingTrivia: [],
    },
    known: new Set<string>(),
    inMirror: false,
    mirrorOpenedAt: 0,
  };
}
