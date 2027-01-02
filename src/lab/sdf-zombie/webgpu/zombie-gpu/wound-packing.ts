// src/lab/sdf-zombie/webgpu/zombie-gpu/wound-packing.ts
//
// Allocate march data textures and pack wound rows, flags and conservative culling bounds.

import { BASE_PRIM_STRIDE } from '../../validate';
import { DATA_ROWS, ROW_WOUND, ROW_WOUND_META, ROW_WOUND_CAP, ROW_WOUND_FLAGS, ROW_WOUND_CUT } from '../march.wgsl';
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../../types';
import { MAX_WOUNDS } from '../../damage';
import { CROWN_MODE, crownReachK } from '../march/crown-flag';

/** Allocates the RGBA32F data texture every march reads its field from.
 *  Exported for the FPV hands view, which marches its own small field the
 *  same way (X1.23 task 4) — one copy of the packing machinery. */
export function createDataTexture(stride = BASE_PRIM_STRIDE) {
  // Nearest filtering and no mips: these are DATA, and any interpolation
  // between texels would silently blend one primitive's endpoint into its
  // neighbour's. `stride` is the texture width in prims (validate.ts
  // primStride); every row write below uses it, never MAX_PRIMS.
  const texels = new Float32Array(stride * DATA_ROWS * 4);
  const tex = new THREE.DataTexture(
    texels, stride, DATA_ROWS, THREE.RGBAFormat, THREE.FloatType,
  );
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  /** Writes one row of the data texture from a packed Float32Array. */
  function writeRow(row: number, src: Float32Array, count: number, col = 0) {
    const base = row * stride * 4 + col * 4;
    for (let i = 0; i < count * 4; i++) texels[base + i] = src[i]!;
  }
  return { tex, texels, writeRow, stride };
}

/**
 * Writes the wound rows. Shared by the body and by a chunk's torn end, which
 * is itself just a single blast wound parked where the limb came away.
 * meta texel = (type, age, rimSplayScale, rimOffsetScale; a CUT wound (flag 32) carries its sag in .w instead); the scale slots
 * default to 1 so callers that pass nothing (chunk torn ends) keep the global
 * woundCfg rim settings unchanged.
 * Exported for the hands view, which owns its own (splash-wound) ring, and for
 * the humanoid view, whose data texture uses a different stride and wound rows
 * (Task 9 — the texel layout is identical, only the clamp/rows/stride differ).
 */
export interface WriteWoundsLayout {
  /** Clamp on the number of slots written (was MAX_WOUNDS). */
  maxWounds?: number;
  /** Row index for the wound world-position texels (was ROW_WOUND). */
  woundRow?: number;
  /** Row index for the wound meta texels (was ROW_WOUND_META). */
  metaRow?: number;
  /** Row index for the depth-slab cap texels (was ROW_WOUND_CAP). */
  capRow?: number;
  /** Row index for the per-wound flag texels (was ROW_WOUND_FLAGS). */
  flagsRow?: number;
  /** Row index for the cut texels (was ROW_WOUND_CUT). */
  cutRow?: number;
  /** Data-texture column stride (default BASE_PRIM_STRIDE, the width of a
   *  createDataTexture() texture — NOT MAX_PRIMS, which is only the ceiling). */
  stride?: number;
}

/** A ripped wound's upload: the long axis times the stretch, ripCode, ripSide (META.w). */
export interface RipRow { axis: Vec3; code: number; side: number }

/** ROW_WOUND_FLAGS.x integer-part bits (the WGSL readers test `i32(flags.x) & bit`). */
export const WOUND_FLAG = { cavity: 1, hole: 2, decal: 4, tear: 8, wetLip: 16, cut: 32, crown: 64, sawn: 128, live: 256, rip: 512 } as const;

/** The integer part of ROW_WOUND_FLAGS.x for one wound. The threat mask rides the
 *  fraction (see writeWounds), so this stays an integer <= 1023. Bit 6 (crown) is the crown spike's (march/crown-flag.ts):
 *  only a ?crown page's splash round sets it, and only a ?crown shader reads it. Bits 7 and 8 (sawn, live) are the
 *  chainsaw cut's (march/saw-walls.ts). */
export function woundFlagBits(f: { cavity?: boolean; hole?: boolean; decal?: boolean; tear?: boolean; wetLip?: boolean; cut?: boolean; crown?: boolean; sawn?: boolean; live?: boolean; rip?: boolean }): number {
  return (f.cavity ? WOUND_FLAG.cavity : 0) + (f.hole ? WOUND_FLAG.hole : 0)
    + (f.decal ? WOUND_FLAG.decal : 0) + (f.tear ? WOUND_FLAG.tear : 0)
    + (f.wetLip ? WOUND_FLAG.wetLip : 0) + (f.cut ? WOUND_FLAG.cut : 0) + (f.crown ? WOUND_FLAG.crown : 0)
    + (f.sawn ? WOUND_FLAG.sawn : 0) + (f.live ? WOUND_FLAG.live : 0) + (f.rip ? WOUND_FLAG.rip : 0);
}

export function writeWounds(
  texels: Float32Array,
  worldPositions: Vec3[], radii: number[], types: number[], ages: number[],
  splayScales?: number[], offsetScales?: number[],
  layout: WriteWoundsLayout = {},
  /** Depth-slab caps (ROW_WOUND_CAP: inward normal + depth). Omitted or
   *  null per wound = uncapped sphere — the row is left at whatever it held
   *  (zeroed at allocation; applyWounds treats w <= 0 as uncapped), so the
   *  LAB (which never passes caps) renders bit-identically to pre-slab. */
  caps?: readonly ({ n: Vec3; depth: number } | null)[],
  /** Per-wound cavity flags (ROW_WOUND_FLAGS: x = 1 = this wound opened a
   *  body cavity). Omitted or absent per wound = 0 — non-cavity, the state
   *  every pre-entrails wound had. Written for i < n only, like every row. */
  cavities?: readonly boolean[],
  /** Owning cluster and its primitive span. Omitted = legacy world-space wound. */
  owners?: readonly ({ cluster: number; start: number; count: number } | null)[],
  /** Per-wound threat masks (wound-threat.ts) — ride the FRACTION of flags.x as
   *  mask / 1024, below the 0.5 the cavity readers test. Omitted = 0, the state every
   *  view that does not run the threat-mask re-fold gate keeps. */
  threats?: readonly number[],
  /** Per-wound cloth BULLET HOLE flags (cultist, 2026-09-23): bit 1 (value 2)
   *  of flags.x's integer part, beside the cavity bit 0. The shader shades a
   *  hole's interior dark instead of as tissue (WOUND_MASK gWoundHole).
   *  Omitted = none — every view before cloth. */
  holes?: readonly boolean[],
  /** Per-wound CLOTH DECAL flags (soft targets, 2026-09-24; damage.ts
   *  clothDecal): bit 2 (value 4). The carve skips the wound and the paint
   *  block draws it. Omitted = none. */
  decals?: readonly boolean[],
  /** Per-wound TORN flags (flail lips, 2026-09-29; damage.ts Wound.tear): bit 3
   *  (value 8). The carve's edge takes a second octave and petal rims; the
   *  mask's gWoundTear shades it wet red. Omitted = none. */
  tears?: readonly boolean[],
  /** Per-wound WET-LIP flags (gun wounds, 2026-09-29; damage.ts Wound.wetLip): bit 4
   *  (value 16). SHADING only — the mask's gWoundTear footprint takes the wound, so
   *  the torn wet red lip / glossy walls / clotted floor shade it; the carve's shape
   *  and the analytic normal ignore the bit. Omitted = none. */
  wetLips?: readonly boolean[],
  /** Per-wound CUT data (cut-wound.ts): ROW_WOUND_CUT = (along unit, kerf) and flags bit 5 (value 32).
   *  Omitted or null per wound = a crater. Rows for non-cut slots are left at whatever they held,
   *  so readers MUST gate on flags bit 32 before reading ROW_WOUND_CUT or META.w as a sag. */
  cuts?: readonly ({ dir: Vec3; kerf: number; sawn?: boolean; live?: boolean } | null)[],
  /** Per-wound CROWN flags (the crown spike, march/crown-flag.ts): bit 6 (value 64). Omitted = none. */
  crowns?: readonly boolean[],
  /** Per-wound RIPPED data (march/rip-walls.ts): the long axis times the stretch and ripCode, in the cut row. */
  rips?: readonly (RipRow | null)[],
): number {
  const stride = layout.stride ?? BASE_PRIM_STRIDE;
  const woundRow = layout.woundRow ?? ROW_WOUND;
  const metaRow = layout.metaRow ?? ROW_WOUND_META;
  const n = Math.min(worldPositions.length, layout.maxWounds ?? MAX_WOUNDS);
  const wBase = woundRow * stride * 4;
  const mBase = metaRow * stride * 4;
  const capBase = (layout.capRow ?? ROW_WOUND_CAP) * stride * 4;
  const flagBase = (layout.flagsRow ?? ROW_WOUND_FLAGS) * stride * 4;
  for (let i = 0; i < n; i++) {
    const p = worldPositions[i]!;
    texels[wBase + i * 4] = p[0];
    texels[wBase + i * 4 + 1] = p[1];
    texels[wBase + i * 4 + 2] = p[2];
    texels[wBase + i * 4 + 3] = radii[i]!;
    texels[mBase + i * 4] = types[i]!;
    texels[mBase + i * 4 + 1] = ages[i]!;
    texels[mBase + i * 4 + 2] = splayScales?.[i] ?? 1;
    texels[mBase + i * 4 + 3] = offsetScales?.[i] ?? 1;
    const cap = caps?.[i];
    if (cap) {
      texels[capBase + i * 4] = cap.n[0];
      texels[capBase + i * 4 + 1] = cap.n[1];
      texels[capBase + i * 4 + 2] = cap.n[2];
      texels[capBase + i * 4 + 3] = cap.depth;
    }
    const cut = cuts?.[i];
    // A cut with no cap must not inherit a stale CAP texel from a reused slot: zero means "no inward axis", which the
    // shader's length(wCap.xyz) < 0.5 guard skips and threatMasks' cut && !cap shortcut relies on.
    if (cut && !cap) {
      texels[capBase + i * 4] = 0;
      texels[capBase + i * 4 + 1] = 0;
      texels[capBase + i * 4 + 2] = 0;
      texels[capBase + i * 4 + 3] = 0;
    }
    if (cut) {
      const cutBase = (layout.cutRow ?? ROW_WOUND_CUT) * stride * 4;
      texels[cutBase + i * 4] = cut.dir[0];
      texels[cutBase + i * 4 + 1] = cut.dir[1];
      texels[cutBase + i * 4 + 2] = cut.dir[2];
      texels[cutBase + i * 4 + 3] = cut.kerf;
    }
    const rip = cut ? null : rips?.[i];
    if (rip) {
      texels.set([rip.axis[0], rip.axis[1], rip.axis[2], rip.code], ((layout.cutRow ?? ROW_WOUND_CUT) * stride + i) * 4);
      texels[mBase + i * 4 + 3] = rip.side;
    }
    // Integer part is a BITFIELD (woundFlagBits): bit 0 cavity, bit 1 cloth
    // bullet hole, bit 2 cloth decal (no carve), bit 3 torn, bit 4 wet lip, bit 5 cut,
    // bit 6 crown, bits 7 and 8 the cut record's sawn and live;
    // the fraction is the threat mask / 1024 (< 0.5).
    texels[flagBase + i * 4] = woundFlagBits({
      cavity: cavities?.[i], hole: holes?.[i], decal: decals?.[i], tear: tears?.[i], wetLip: wetLips?.[i], cut: !!cut, crown: crowns?.[i], sawn: !!cut?.sawn, live: !!cut?.live, rip: !!rip,
    }) + ((threats?.[i] ?? 0) & 511) / 1024;
    const owner = owners?.[i];
    texels[flagBase + i * 4 + 1] = owner ? owner.cluster + 1 : 0;
    texels[flagBase + i * 4 + 2] = owner?.start ?? 0;
    texels[flagBase + i * 4 + 3] = owner ? owner.start + owner.count : 0;
  }
  return n;
}

/** The crater grid's per-wound reach floors under the crown flag (march/crown-flag.ts): crownReachK on every wound
 *  that can wear a crown (`?crown=all`: all; `blast`: the flagged and the blast-typed, type 1 as the shader reads it; the default: the flagged), 0 on
 *  the rest, so an uncrowned wound keeps its tight cells. Undefined with crowns off. */
export function crownGridFloors(mode: typeof CROWN_MODE, n: number, types: readonly number[] | undefined, crowns: readonly boolean[] | undefined): number[] | undefined {
  if (mode === 'off') return undefined;
  const k = crownReachK();
  return Array.from({ length: n }, (_, i) => (mode === 'all' || !!crowns?.[i] || (mode === 'blast' && Math.floor((types?.[i] ?? 0) + 0.001) === 1) ? k : 0));
}

/**
 * Bounding sphere of every wound's REACH (close-up wound-cull task,
 * 2026-09-05). For each wound i the reach sphere is (centre worldPositions[i],
 * radius reach_i), where reach_i is EXACTLY the formula applyWounds' per-wound
 * early-out uses (march.wgsl.ts, pinned by test):
 *
 *   reach = radius * max(2, 2*rimOffset + 3*rimWidth) + 4*blendK + 0.25
 *
 * read here off the LIVE uniforms (woundCfg.y blendK, woundCfg.w rimOffset,
 * woundCfg2.x rimWidth) rather than hardcoded. The union bound is C = the
 * wound centroid and R = max_i(|w_i - C| + reach_i); containment is the
 * triangle inequality, exact for any centre, so this is a value no-op cull —
 * a sample outside it is outside every per-wound reach and the loop would
 * have `continue`d on all of them (d unchanged, near 0). Zero wounds return
 * radius 0 (the loop never runs, as before).
 *
 * CAVEAT: computed at upload time. A live wound-panel edit of blendK /
 * rimOffset / rimWidth WITHOUT a re-upload leaves the bound stale (too tight
 * if the knob grew) — re-stamp or nudge wounds to refresh. The game's wound
 * settings are boot constants, so this never bites in play.
 */
export function woundReachBound(
  worldPositions: Vec3[], radii: number[], count: number,
  blendK: number, rimOffset: number, rimWidth: number,
  /** A floor on the reach factor (the crown spike's crownReachK; 0 = none). */
  minFactor = 0,
): [number, number, number, number] {
  const n = Math.min(count, worldPositions.length, radii.length);
  if (n <= 0) return [0, 0, 0, 0];
  const f = Math.max(2, 2 * rimOffset + 3 * rimWidth, minFactor);
  const margin = 4 * blendK + 0.25;
  let cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < n; i++) {
    const p = worldPositions[i]!;
    cx += p[0]; cy += p[1]; cz += p[2];
  }
  cx /= n; cy /= n; cz /= n;
  let r = 0;
  for (let i = 0; i < n; i++) {
    const p = worldPositions[i]!;
    const reach = radii[i]! * f + margin;
    const d = Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz) + reach;
    if (d > r) r = d;
  }
  return [cx, cy, cz, r];
}
