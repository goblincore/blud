// src/lab/sdf-zombie/blob-compile/primitive.ts
//
// Compile a parsed flesh, bone or organ part to a primitive definition without filling absent options.

import type { BlobPart } from '../blob-ast';
import type { PrimDef, Vec3 } from '../types';
import { ZERO_FREQ, checkShape } from './shape-checks';

// Body parts keep their authored operation. The caller assigns bone or
// organ after translating a part in the bones block.
export function partToPrim(p: BlobPart): PrimDef {
  checkShape(p);
  return {
    bone: p.bone,
    src: p.src.line,
    at: p.at,
    ...(p.to === null ? {} : { capTo: p.to }),
    radius: p.radius,
    ...(p.radiusB === null ? {} : { radiusB: p.radiusB }),
    scale: [p.wide, p.tall, p.deep] as Vec3,
    blendK: p.hard ? 0 : p.blend,
    ...(p.chamfer ? { blendProfile: 'chamfer' as const } : {}),
    limb: p.limb,
    ...(p.mirror ? { mirror: true } : {}),
    ...(p.side ? { side: p.side } : {}),
    ...(p.kind === 'carve' ? { op: 'sub' as const } : {}),
    ...(p.kind === 'groove'
      ? { op: 'groove' as const, grooveDepth: p.grooveDepth, grooveWidth: p.grooveWidth }
      : {}),
    ...(p.both ? { mirrorOffset: true } : {}),
    ...(p.offset ? { offset: p.offset as Vec3 } : {}),
    ...(p.tip ? { tip: p.tip as Vec3 } : {}),
    ...(p.bend ? { bend: p.bend as Vec3 } : {}),
    ...(p.color ? { color: p.color as Vec3 } : {}),
    ...(p.gloss === null ? {} : { gloss: p.gloss }),
    ...(p.glow === null ? {} : { glow: p.glow }),
    ...(p.shroud === null ? {} : { shroud: p.shroud }),
    ...(p.metal ? { metal: true } : {}),
    ...(p.core ? { core: true } : {}),
    ...(p.rigid ? { rigid: true } : {}),
    ...(p.when ? { when: p.when } : {}),
    ...(p.morphs.length > 0 ? { morphs: p.morphs } : {}),
    ...(p.kind === 'shell'
      ? {
          shell: {
            thickness: p.thickness,
            clipNormal: p.clipNormal as Vec3,
            clipOffset: p.clipOffset,
            rim: p.rim,
            warpAmp: p.warpAmp ?? 0,
            warpFreq: p.warpFreq ?? ZERO_FREQ,
            ...((p.ruffle ?? 0) > 0 ? { ruffle: p.ruffle } : {}),
          },
        }
      : {}),
    ...(p.box ? { box: { round: p.round } } : {}),
    ...(p.strand === null ? {} : {
      strand: {
        count: p.strand,
        wave: p.strandWave,
        cycles: p.strandCycles,
        fat: p.strandFat,
      },
    }),
  } satisfies PrimDef;
}
