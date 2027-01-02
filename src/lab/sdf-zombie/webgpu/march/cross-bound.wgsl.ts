// src/lab/sdf-zombie/webgpu/march/cross-bound.wgsl.ts
//
// THE CROSS-BODY BOUND: the lean walk skips a body that cannot win the union (2026-12-29; numbers and argument in
// docs/dev-notes/2026-12-29-cross-body-bound/NOTES.md). On by default; ?crossbound=0 is the walk without it.
//
// Bodies combine by a hard min and are visited nearest first, so the running union bounds every later body. A clean
// body whose fold is above it cannot win: carves only raise a field. A wounded one can stand proud of its fold (rims,
// lips, the splash crown, the saw's walls), so its record carries how far: woundProud, packed by packProud.
//   skip when fold > max(union, 0) * scale + margin        scale undoes the walls' Lipschitz factor
// A group is still folded up to two blend widths past that: dropping one nearer shifts the smooth union (at one width,
// 15 hits in 61,290 on teratomas, whose blends are wide; at two, none).
//
// Tried on top, exact and slower (+0.8 ms): remembering each losing slot's nearest group to skip its later tests.
// Tried on top, exact and worth 0.09 ms: capping the AO and scatter probes at the distance they saturate at.
import { CROWN, CROWN_MODE, CROWN_MOTION, type CrownMode } from './crown-flag';
import { LEAN_WALK } from './lean-walk-flag';
import { SAW_WALL, SAW_WALLS, sawWallPeakHeight } from './saw-walls';
import { CUT_SHADE } from '../../cut-wound';
import { cutLipAmp } from '../wound-threat';
import { RIP, ripPeak } from '../../wound-rip';
import { TORN } from '../../torn-lips';
import { NEVER_SKIP, REC_NMAP_ORIGIN } from '../crowd-records';

const mode = new URLSearchParams(globalThis.location?.search).get('crossbound');
/** ?crossbound=count (dev): setMarchDebugMode(7K / 8K) reads the walk's counters without / with the bound. */
export const CROSS_COUNT = !!import.meta.env?.DEV && LEAN_WALK && mode === 'count';
export const CROSS_BOUND = mode !== '0';

/** 1 / Lipschitz factor of the walls a body wears: none, a crown, a saw wall (the steeper, so it covers both). */
const SCALES = [1, 1 / CROWN.lipschitz, 1 / SAW_WALL.lipschitz] as const;
export { NEVER_SKIP };

export interface ProudWounds {
  radii: readonly number[];
  types?: readonly number[];
  splayScales?: readonly number[];
  tears?: readonly boolean[];
  cuts?: readonly ({ kerf: number; sawn?: boolean } | null)[];
  crowns?: readonly boolean[];
  /** Ripped wounds (rip-walls.ts): splayScales is the flaps' height over the radius. */
  rips?: readonly (unknown | null)[];
}

/**
 * How far a body's wounds can lower its field below its fold, over the union (>= 0) it competes with: the height above
 * which no rim or wall acts. A MAX over the wounds, not a sum: each rim is exactly 0 past 0.7 of its own height, and
 * n walls meeting at one point lower the field by one blend each (`walls` below).
 */
export function woundProud(w: ProudWounds, count: number, rimAmp: number, crownMode: CrownMode = CROWN_MODE, sawWalls = SAW_WALLS): { margin: number; scale: 0 | 1 | 2 } {
  let margin = 0, blend = 0, walls = 0, scale: 0 | 1 | 2 = 0;
  for (let i = 0; i < count; i++) {
    const splay = w.splayScales?.[i] ?? 1, cut = w.cuts?.[i];
    if (cut) {
      const lipW = Math.max(cut.kerf * CUT_SHADE.lipWidth, 1e-4);
      margin = Math.max(margin, 0.7 * CUT_SHADE.rimSpan * Math.max(cutLipAmp(cut.kerf, splay), lipW));
      if (!cut.sawn || !sawWalls) continue;
      margin = Math.max(margin, sawWallPeakHeight(cut.kerf) + cut.kerf * SAW_WALL.thickBase);
      blend = Math.max(blend, cut.kerf * SAW_WALL.blend);
      walls++; scale = 2;
      continue;
    }
    const r = w.radii[i]!;
    if (w.rips?.[i]) {
      margin = Math.max(margin, ripPeak(r, splay) + RIP.thickRoot);
      blend = Math.max(blend, RIP.blend);
      walls++; scale = 2;
      continue;
    }
    margin = Math.max(margin, 0.7 * r * Math.abs(rimAmp * splay) * (w.tears?.[i] ? TORN.PETAL_HI : 1));
    if (crownMode === 'off' || !(crownMode === 'all' || w.crowns?.[i] || (crownMode === 'blast' && Math.floor((w.types?.[i] ?? 0) + 0.001) === 1))) continue;
    margin = Math.max(margin, r * (CROWN.height * CROWN_MOTION.peak + CROWN.thickBase));
    blend = Math.max(blend, r * CROWN.blend);
    walls++; if (scale < 1) scale = 1;
  }
  return { margin: margin + walls * blend * SCALES[scale], scale };
}

/** One float for the record: the scale's index, plus the margin (m) under 1. A margin past that is NEVER_SKIP. */
export function packProud(p: { margin: number; scale: 0 | 1 | 2 }): number {
  return p.margin < 0.999 ? p.scale + p.margin : NEVER_SKIP;
}

export const crossState = CROSS_COUNT ? '\nvar<private> gCross: array<f32, 5>;' : '';

/** Before a slot's fold. `extra` is any displacement added to the field after the wounds (the surface tap's noise). */
export function crossRef(wounded: boolean, wc: string, extra?: string): string {
  return /* wgsl */ `
    var crossB = 1e9;
    if (dUnion < 1e8${CROSS_COUNT ? ' && !(gDebugMode > 69.5 && gDebugMode < 79.5)' : ''}) {
      crossB = dUnion${extra ? ` + ${extra}` : ''};${wounded ? `
      if (${wc} > 0.5) {
        let proud = (*inst)[rb + ${REC_NMAP_ORIGIN}].w;
        let pk = floor(proud);
        let scale = select(select(1.0, ${SCALES[1].toFixed(6)}, pk > 0.5), ${SCALES[2].toFixed(6)}, pk > 1.5);
        crossB = select(max(crossB, 0.0) * scale + fract(proud), 1e9, pk > ${NEVER_SKIP - 0.5});
      }` : ''}
      gCullRef = min(gCullRef, crossB + 2.0 * counts.w);
    }${CROSS_COUNT ? `
    let crossPrims = gDebugPrims;
    let crossTests = gCross[0];` : ''}`;
}
export const crossSkip = /* wgsl */ `${CROSS_COUNT ? `
    if (gWalkStep > 0.5) {
      gCross[1] += 1.0;
      if (gDebugPrims > crossPrims) { gCross[2] += 1.0; } else { gCross[4] += gCross[0] - crossTests; }
    }` : ''}
    if (d > crossB) { continue; }`;
export const crossTest = CROSS_COUNT ? '\n      if (gWalkStep > 0.5) { gCross[0] += 1.0; }' : '';
export const crossWound = CROSS_COUNT ? '\n      if (gWalkStep > 0.5) { gCross[3] += 1.0; }' : '';
/** Drop folds and rows counted by the temporal start's probe, which has no step of its own. */
export const crossStart = CROSS_COUNT ? '  gCross = array<f32, 5>(); gDebugPrims = 0.0; gDebugWoundRows = 0.0;\n' : '';

// K: 1 prim folds, group tests   2 bodies visited, bodies that folded a prim   3 wound rows past reach, applyWounds
// calls   4 group tests of bodies that folded nothing. b = steps + 1024 * hit + 4096 * K: K tells a pixel traced by
// this dispatch from one left by an earlier frame (scripts/native-spike/cross-bound.mjs).
export const crossRead = CROSS_COUNT ? /* wgsl */ `
  if (debugCfg.x > 70.5 && debugCfg.x < 89.5) {
    let crossK = debugCfg.x - 10.0 * floor(debugCfg.x / 10.0);
    var crossV = vec2<f32>(gDebugPrims, gCross[0]);
    if (crossK == 2.0) { crossV = vec2<f32>(gCross[1], gCross[2]); }
    if (crossK == 3.0) { crossV = vec2<f32>(gDebugWoundRows, gCross[3]); }
    if (crossK == 4.0) { crossV = vec2<f32>(gCross[4], 0.0); }
    return vec4<f32>(crossV, gDebugSteps + select(0.0, 1024.0, hit) + 4096.0 * crossK, t);
  }` : '';
