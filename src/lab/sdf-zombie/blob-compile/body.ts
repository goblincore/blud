// src/lab/sdf-zombie/blob-compile/body.ts
//
// Assemble skeleton, flesh, generated face and separate bone rows, then apply model scale once.

import type { BlobDoc } from '../blob-ast';
import type { BodyDef, BoneDef, PrimDef } from '../types';
import { scaleBodyDef } from '../body-scale';
import { dirVector } from './directions';
import { compileFace, compileFacePrims } from './face';
import { partToPrim } from './primitive';

/**
 * `face` defaults to `compileFace(doc)`, which validates `doc.face`'s keys and
 * throws on an unknown one — but a default parameter only fires when the caller
 * OMITS the argument. Passing an explicit face (say, one merged from live panel
 * overrides) silently skips that validation: `doc.face` is never even read.
 *
 * This is not hypothetical. `lab-main.ts` always supplies an explicit face, so
 * the unknown-key check was dead in the lab from the moment it was written, and
 * every unit test missed it because they all omit the argument and take the
 * default. **If your caller always supplies a face, call `compileFace(doc)`
 * yourself first** to get the validation back.
 */
export function compileBlob(doc: BlobDoc, face = compileFace(doc)): BodyDef {
  const bones: BoneDef[] = [
    { name: doc.rootBone, parent: null, dir: [0, 1, 0], length: doc.rootLen },
    ...doc.bones.map(b => ({
      name: b.name,
      parent: b.parent,
      dir: dirVector(b.dir, b.pitchDeg, b.tiltDeg),
      length: b.len,
      ...(b.lenR === undefined ? {} : { lengthR: b.lenR }),
      ...(b.hinge === undefined ? {} : { jawHinge: b.hinge }),
      side: b.side,
      mirror: b.mirror,
    } satisfies BoneDef)),
  ];

  const prims: PrimDef[] = doc.parts.map(partToPrim);

  const def: BodyDef = {
    name: doc.name,
    root: [0, doc.rootHeight, 0],
    bones,
    prims: [...prims, ...compileFacePrims(doc, face)],
    // Authored bones (a `bones` block) compile through the SAME partToPrim
    // path as body parts, then get `op: 'bone'` forced on: they are bones no
    // matter which words placed them. A line may opt into viscera with the
    // bare word `organ` (organs r3) — same array, same gates, different
    // material. They land on BodyDef.bonePrims — NEVER
    // on `prims` — so buildBody can expand/place them separately and every
    // unaudited prims consumer stays correct by construction. `ratio` rides
    // along only when the author wrote one (null = untouched); buildBody
    // applies DEFAULT_BONE_RATIO itself, and an explicit compile-time default
    // here would make `absent` and `defaulted` indistinguishable downstream.
    ...(doc.bonesBlock === null
      ? {}
      : {
          bonePrims: doc.bonesBlock.parts.map(p => ({
            ...partToPrim(p),
            op: p.organ ? 'organ' as const : 'bone' as const,
          })),
          ...(doc.bonesBlock.ratio === null ? {} : { boneRatio: doc.bonesBlock.ratio }),
        }),
  };

  // The model's `scale` line (1 when absent) is applied once, here, after the face prims are in, so everything downstream sees metres.
  return scaleBodyDef(def, doc.scale ?? 1);
}
