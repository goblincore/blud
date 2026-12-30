// src/lab/sdf-zombie/webgpu/march/body-colour-flag.ts
//
// COMPILE-TIME switch for the BODY COLOUR band (generated skins, step 3, 2026-12-01; docs/dev-notes/
// 2026-12-01-generated-skins/). A body normal atlas whose header says version 3 carries a second band below the
// normals, the same regions and layout. Compile it for the chaingunner and Mauler studies and explicit ?bodycolour
// experiments. Other levels retain the original shader and march-hash golden.
import { isWindlass } from '../../windlass';

export function bodyColourEnabled(search: string): boolean {
  const query = new URLSearchParams(search);
  return query.has('bodycolour') || query.get('spawn') === 'chaingunner'
    || query.get('character') === 'chaingunner'
    || ['character', 'spawn'].some(key => isWindlass(query.get(key)))
    || query.get('dreamMauler') === '1' || query.get('character') === 'mauler-iron' || query.get('spawn') === 'mauler-iron'
    || ['deadpan', 'decayed', 'four'].includes(query.get('gunnerFace') ?? '');
}

export const BODY_COLOUR = bodyColourEnabled(globalThis.location?.search ?? '');
