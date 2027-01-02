// src/lab/sdf-zombie/webgpu/march/saw-walls.ts
//
// THE SAW'S WALLS (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 4, "the sawn look"; milestone 2b).
// A chainsaw's cut (damage.ts Wound.sawn, flags bit 7) wears splayed lips: on each side of the kerf a thin wall of
// flesh rises from the lip line, leans out, curls and breaks into fingers along the cut. It is the crown spike's wall
// (crown-flag.ts) EXTRUDED along the slot instead of revolved round a crater: the same 2-D profile in (out from the
// kerf, up from the old skin), with the cut's along coordinate in place of the angle. Taller toward the +along end
// (the end the chain runs to: game-chainsaw.ts orders the segment), fluttering while the wound is live (flags bit 8).
//
//   (absent)     on: sawn cuts wear the walls;
//   ?saw=plain   off: every generator here returns '' and the shader text is byte-identical to the text before this
//                module existed (the march golden), the same contract as crown-flag.ts;
//   ?sawage=<s>  stills only: pin every wall's age to s seconds (a frozen page does not age its wounds).
//
// The crown's dev flags act on the DEFAULT page now: with the walls on, WALL_SHADE_MODE is a non-off mode, so
// `?crowndebug` (the post-hit test's verdict, unlit), `?crowndebug=n` (the shading normal) and `?crownwet=0` (no wet
// boost on a wall hit) compile into the shared hooks without `?crown`, and read the saw's walls.
//
// Traces and hits ignore the walls, as they ignore a crown: `sawWallField` below mirrors the WGSL for the tests alone
// (the early-out bound, the extent, the slope), nothing in the game calls it. The shading (two-sided normal, the
// wound's deep colour, the stain) is the crown's, shared through WALL_SHADE_MODE.
import { MAX_WOUNDS } from '../../damage';
import { CUT_NEAR } from '../../cut-wound';
import { noise3 } from '../../validate';
import type { Vec3 } from '../../types';
import { ROW_WOUND, ROW_WOUND_CAP, ROW_WOUND_CUT, ROW_WOUND_FLAGS, ROW_WOUND_META } from './layout';
import { RIP_ON } from './rip-walls';
import { CROWN_MODE, CROWN_STAIN, crownHitCapture, type CrownMode } from './crown-flag';

const search = (): string => {
  try {
    return (globalThis as { location?: { search?: string } }).location?.search ?? '';
  } catch {
    return '';
  }
};

export function sawWallsOn(q: string): boolean {
  return new URLSearchParams(q).get('saw') !== 'plain';
}

export function sawAgeOverride(q: string): number | null {
  const v = new URLSearchParams(q).get('sawage');
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const SAW_WALLS: boolean = sawWallsOn(search());
export const SAW_AGE: number | null = sawAgeOverride(search());

/** What the crown's shading hooks (crownMask, crownColour, the normal's fallback, the relief's flap rule) compile for:
 *  the crown's own mode, or, with only the saw's walls on, any non-off mode (their text depends only on off / not). */
export const WALL_SHADE_MODE: CrownMode = CROWN_MODE !== 'off' ? CROWN_MODE : SAW_WALLS ? 'splash' : 'off';

/** The wall's shape, in KERFS (the cut's half-width at the skin) unless said. */
export const SAW_WALL = {
  height: 1.2, petalLo: 0.25, lobeFreq: 1.4, fingerFreq: 4.2,
  flare: 0.55, curl: 0.45, root: 1.1,
  thickBase: 0.20, thickTip: 0.07, blend: 0.06,
  entrySide: 2.4, otherPart: 1.2,
  throwBias: 0.25, flutter: 0.10, flutterHz: 14,
  lipschitz: 0.6,
} as const;

/** The rise and settle on the wound's age (the crown's CROWN_MOTION, slower: a saw chews, it does not splash). */
export const SAW_WALL_MOTION = { rise: 0.12, peak: 1.3, settle: 0.25, wobble: 0.28 } as const;

/** The height multiplier at `age` seconds (mirrors the WGSL in sawWall). */
export function sawWallGrowth(age: number): number {
  const m = SAW_WALL_MOTION;
  const x = Math.min(Math.max(age / m.rise, 0), 1);
  const grow = x * x * (3 - 2 * x);
  const tau = Math.max(age - m.rise, 0);
  return grow * (1 + (m.peak - 1) * Math.exp(-tau / m.settle) * Math.cos(2 * Math.PI * tau / m.wobble));
}

/** The tallest a wall can stand above the old skin (m): rest height at its peak, the throw end, a flutter crest. */
export function sawWallPeakHeight(kerf: number): number {
  const w = SAW_WALL;
  return kerf * w.height * SAW_WALL_MOTION.peak * (1 + w.throwBias) * (1 + w.flutter);
}

/** How far from the cut's anchor (m) a wall can reach: along to the slot's end, out to the tip's lean and curl plus
 *  thickness and blend, up to the peak height plus thickness PLUS the `otherPart` slack (swUp is floored by
 *  swAx - kerf x otherPart, so where the skin stands proud of the chord plane the wall's foot can sit that far above
 *  the plane before the cut's own plane takes over). The march's per-wound reach for a cut is 2 half-lengths
 *  (fields/wounds.wgsl.ts); a test pins the margin, and that margin is what caps `otherPart`. */
export function sawWallReach(halfLen: number, kerf: number): number {
  const w = SAW_WALL, h = sawWallPeakHeight(kerf);
  const out = kerf * (w.root + w.thickBase + 4 * w.blend) + h * (w.flare + w.curl);
  const up = h + kerf * (w.thickBase + w.otherPart);
  return Math.hypot(halfLen, out, up);
}

/** One sawn cut as its rows upload it (world): ROW_WOUND (mid, halfLen), ROW_WOUND_CAP.xyz (inward), ROW_WOUND_CUT
 *  (along, kerf), ROW_WOUND_META.w (sag), and the seed sawWall is handed (ROW_WOUND_FLAGS.z). */
export interface SawWallCut { mid: Vec3; halfLen: number; along: Vec3; inward: Vec3; kerf: number; sag: number; seed: number }

/**
 * THE WALL ON THE CPU: sawWall's arithmetic, term for term (the names are the WGSL's without the `sw`), with the
 * early-out left out so both the bound and the distance come back. `dIn` is the pre-wound body field at `p`.
 *   d      the wall's distance (sawWall's .x where it does not return early);
 *   t      the share of its height at p (.y);
 *   bound  the cheap lower bound (swLb): sawWall returns 1e9 when it is past dNow + 4 kB, so it must never exceed d;
 *   hMax   the bound's height (swHMax0): 0 before the wall has risen.
 */
export function sawWallField(p: Vec3, dIn: number, cut: SawWallCut, age: number, live: number): { d: number; t: number; bound: number; hMax: number } {
  const c = SAW_WALL;
  const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
  const mix = (a: number, b: number, k: number) => a + (b - a) * k;
  const smoothstep = (a: number, b: number, x: number) => { const k = clamp((x - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = (a: Vec3): Vec3 => { const l = Math.max(Math.hypot(a[0], a[1], a[2]), 1e-6); return [a[0] / l, a[1] / l, a[2] / l]; };
  // The slot's frame.
  const inn = unit(cut.inward);
  const k0 = dot(cut.along, inn);
  const al = unit([cut.along[0] - inn[0] * k0, cut.along[1] - inn[1] * k0, cut.along[2] - inn[2] * k0]);
  const side: Vec3 = [al[1] * inn[2] - al[2] * inn[1], al[2] * inn[0] - al[0] * inn[2], al[0] * inn[1] - al[1] * inn[0]];
  const rel: Vec3 = [p[0] - cut.mid[0], p[1] - cut.mid[1], p[2] - cut.mid[2]];
  const a = dot(rel, al), u = dot(rel, side);
  const kerf = Math.max(cut.kerf, 1e-4), half = Math.max(cut.halfLen, 1e-4);
  // Height above the chord plane, and above the old skin.
  const ax = cut.sag - dot(rel, inn);
  const up = Math.max(dIn, ax - kerf * c.otherPart);
  const grow = sawWallGrowth(Math.max(age, 0));
  // The bound.
  const hMax = kerf * c.height * grow * ((1 + c.throwBias) * (1 + c.flutter));
  const tb = kerf * c.thickBase;
  const end = Math.abs(a) - half;
  const out = Math.abs(u);
  const radOut = Math.max(out - (kerf * c.root + hMax * (c.flare + c.curl)), 0) / Math.sqrt(1 + (c.flare + 2 * c.curl) ** 2);
  const bound = Math.max((Math.max(radOut, up - hMax) - tb) * c.lipschitz, end);
  // The wall.
  const tn = clamp(a / half, -1, 1);
  const prof = 1 - tn * tn;
  const sgn = u >= 0 ? 1 : -1;
  const s0 = a / kerf;
  const lobe = noise3([s0 * c.lobeFreq, sgn * 3.7, cut.seed * 7.31 + kerf * 977]) * 0.5 + 0.5;
  const fing = 0.5 + 0.5 * Math.cos(s0 * c.fingerFreq + lobe * 3 + sgn * 1.3);
  const flut = 1 + live * c.flutter * Math.sin(Math.max(age, 0) * (2 * Math.PI * c.flutterHz) + s0 * 2);
  const h = kerf * c.height * grow * flut * prof * (1 + c.throwBias * tn) * mix(c.petalLo, 1, lobe) * mix(0.55, 1, fing);
  const s = clamp(up, 0, h);
  const t = s / Math.max(h, 1e-5);
  const r0 = kerf * c.root * prof * prof;
  const rt = r0 + s * c.flare + c.curl * s * t;
  const slope = c.flare + 2 * c.curl * t;
  const dh = (out - rt) / Math.sqrt(1 + slope * slope);
  const thick = kerf * mix(c.thickBase, c.thickTip, t) * mix(1, fing, smoothstep(0.35, 0.9, t)) * Math.min(1, h / (kerf * 0.25));
  const back = -(ax + kerf * c.entrySide);
  const d = Math.max(Math.max((Math.hypot(dh, up - s) - thick) * c.lipschitz, back), end);
  return { d, t, bound, hMax };
}

/** Re-exported so the splice sites need one import. */
export { CROWN_STAIN as SAW_STAIN };

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/**
 * THE WALL, one sawn cut's two lips at p: vec3(distance, share of its height at p (0 root .. 1 tip), 1 if p is near
 * it). `live` is 1 while the saw is in the wound. As crownWall: when a cheap lower bound (the wall's slab either
 * side of the centre line, its top, the slot's ends) is already past dNow + 4 kB the smin would return dNow exactly,
 * so it returns (1e9, 0, 0) before the noise and the cosine.
 *
 * THE NOISE'S SEED. A live cut is rewritten 30 times a second with a longer half-length and a moved midpoint
 * (game-chainsaw.ts writeCut), so the half-length (what the cut branch and the craters seed their noise with) would
 * deal new fingers on every rewrite. No wound row carries a per-wound constant: `swSeed` is the owning part's
 * primitive span start (ROW_WOUND_FLAGS.z; 0 for an unowned wound), which a rewrite keeps unless the slot's midpoint
 * crosses onto another part. Two saw cuts on one part therefore share a seed, as two cuts of one length did before.
 * THE ALONG COORDINATE is still measured from the slot's midpoint. In a one-way drag one end of the slot stays put
 * (chainsaw/cut.ts biteSeg: the entry end) and the other grows, but the harness orders the ends by the chain, not by which
 * one grows, so the shader cannot tell which end is the fixed one; and a drag back past the entry moves both. From the
 * midpoint the fingers SLIDE along a growing cut at half the drag's speed. Stopping that needs one more bit on the
 * cut's record (which end holds still), which is not there.
 */
const SAW_WALL_FN = (c: typeof SAW_WALL, m: typeof SAW_WALL_MOTION, age: number | null) => /* wgsl */ `fn sawWall(p: vec3<f32>, dIn: f32, w: vec4<f32>, wCap: vec4<f32>, wMeta: vec4<f32>, wCut: vec4<f32>, swSeed: f32, live: f32, dNow: f32, kB: f32) -> vec3<f32> {
  // The slot's frame, re-orthogonalised as the cut branch does.
  let swIn = wCap.xyz / max(length(wCap.xyz), 1e-6);
  let swAl0 = wCut.xyz - swIn * dot(wCut.xyz, swIn);
  let swAl = swAl0 / max(length(swAl0), 1e-6);
  let swSide = cross(swAl, swIn);
  let swRel = p - w.xyz;
  let swA = dot(swRel, swAl);
  let swU = dot(swRel, swSide);
  let swKerf = max(wCut.w, 1e-4);
  let swHalf = max(w.w, 1e-4);
  // Height above the slot's chord plane (wMeta.w is the cut's sag), and above the old skin: dIn, floored by the cut's
  // own plane with a slack so a part lying beside the cut cannot bend the wall to hug it (the crown's rule).
  let swAx = wMeta.w - dot(swRel, swIn);
  let swUp = max(dIn, swAx - swKerf * ${f(c.otherPart)});
  // The rise and settle (SAW_WALL_MOTION), on the wound's age.
  let swAge = ${age === null ? 'max(wMeta.y, 0.0)' : f(age)};
  let swGrowX = clamp(swAge / ${f(m.rise)}, 0.0, 1.0);
  let swTau = max(swAge - ${f(m.rise)}, 0.0);
  let swGrow = swGrowX * swGrowX * (3.0 - 2.0 * swGrowX) * (1.0 + ${f(m.peak - 1)} * exp(-swTau / ${f(m.settle)}) * cos(${f(2 * Math.PI / m.wobble)} * swTau));
  // The bound's height: the throw end, a flutter crest.
  let swHMax0 = swKerf * ${f(c.height)} * swGrow * ${f((1 + c.throwBias) * (1 + c.flutter))};
  let swTb = swKerf * ${f(c.thickBase)};
  let swEnd = abs(swA) - swHalf;
  let swOut = abs(swU);
  // The cheap bound: past the slab [0, root + HMax (flare + curl)] across the steepest slope, above HMax, or past an end.
  let swRadOut = max(swOut - (swKerf * ${f(c.root)} + swHMax0 * ${f(c.flare + c.curl)}), 0.0) / ${f(Math.sqrt(1 + (c.flare + 2 * c.curl) ** 2))};
  let swLb = max((max(swRadOut, swUp - swHMax0) - swTb) * ${f(c.lipschitz)}, swEnd);
  if (swHMax0 < 1e-5 || swLb > dNow + 4.0 * kB) { return vec3<f32>(1e9, 0.0, 0.0); }
  let swTn = clamp(swA / swHalf, -1.0, 1.0);
  let swProf = 1.0 - swTn * swTn;
  let swSgn = select(-1.0, 1.0, swU >= 0.0);
  // Lobes and fingers ALONG the cut (the crown's run round the rim), different on the two sides. Seeded by swSeed and
  // the kerf, which a regrow does not change; never by the half-length (see the note above SAW_WALL_FN).
  let swS0 = swA / swKerf;
  let swLobe = noise3(vec3<f32>(swS0 * ${f(c.lobeFreq)}, swSgn * 3.7, swSeed * 7.31 + swKerf * 977.0)) * 0.5 + 0.5;
  let swF = 0.5 + 0.5 * cos(swS0 * ${f(c.fingerFreq)} + swLobe * 3.0 + swSgn * 1.3);
  let swFlut = 1.0 + live * ${f(c.flutter)} * sin(swAge * ${f(2 * Math.PI * c.flutterHz)} + swS0 * 2.0);
  let swH = swKerf * ${f(c.height)} * swGrow * swFlut * swProf * (1.0 + ${f(c.throwBias)} * swTn) * mix(${f(c.petalLo)}, 1.0, swLobe) * mix(0.55, 1.0, swF);
  let swS = clamp(swUp, 0.0, swH);
  let swT = swS / max(swH, 1e-5);
  // The root follows the slot's lens edge (the kerf closes to nothing at the tips: prof squared, the cut's taper).
  let swR0 = swKerf * ${f(c.root)} * swProf * swProf;
  let swRt = swR0 + swS * ${f(c.flare)} + ${f(c.curl)} * swS * swT;
  let swSlope = ${f(c.flare)} + ${f(2 * c.curl)} * swT;
  let swDh = (swOut - swRt) / sqrt(1.0 + swSlope * swSlope);
  // Thick at the root, thin at the tip, nothing between fingers near the top; and no stub where the wall has no
  // height (the tips of the slot, the first frames of the rise).
  let swThick = swKerf * mix(${f(c.thickBase)}, ${f(c.thickTip)}, swT) * mix(1.0, swF, smoothstep(0.35, 0.9, swT)) * min(1.0, swH / (swKerf * 0.25));
  // Only on the entry side of the slot's plane (a thin limb's far skin grows no wall), and never past the ends.
  let swBack = -(swAx + swKerf * ${f(c.entrySide)});
  let swD = max(max((length(vec2<f32>(swDh, swUp - swS)) - swThick) * ${f(c.lipschitz)}, swBack), swEnd);
  return vec3<f32>(swD, swT, 1.0);
}`;

/** The term, spliced into applyWounds' CUT branch right before its `continue` (empty when off). Reads w, wCap, wMeta,
 *  wCut, wFlags, dIn, owner; writes d and near (the cut's soft near value: wounds.wgsl.test.ts pins that the cut branch
 *  never reports a crater's 1). */
export function sawTerm(on: boolean = SAW_WALLS): string {
  if (!on) return '';
  const c = SAW_WALL;
  const amp = c.height * SAW_WALL_MOTION.peak * (1 + c.throwBias) * (1 + c.flutter);
  return /* wgsl */ `
      // THE SAW'S WALLS (saw-walls.ts; ?saw=plain removes this): splayed lips along a chainsaw's cut.
      if ((i32(wFlags.x) & 128) != 0) {
        let swK = wCut.w * ${f(c.blend)};
        let swW = sawWall(p, dIn, w, wCap, wMeta, wCut, wFlags.z, select(0.0, 1.0, (i32(wFlags.x) & 256) != 0), d, swK);
        d = smin(d, swW.x, swK);
        // The re-fold pre-scan's own-amp bound: the walls can lower the field by up to their peak height.
        if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] = gWoundAmp[u32(owner)] + wCut.w * ${f(amp)}; }
        // The cut's SOFT near zone (cut-wound.ts CUT_NEAR), not a crater's 1. The march reads both as near a wound
        // (> 0.5: the wound zone's short step, no over-relaxation). The one reader that tells them apart is mapBody's
        // inside-flesh fold, which a wall has no need of: it only lowers the field, as a lip does.
        if (swW.z > 0.5) { near = max(near, ${f(CUT_NEAR)}); }
      }`;
}

/** Module scope, after applyWounds: the wall, and `sawAtHit` (every sawn cut's wall at the hit point, as crownAtHit):
 *  x the nearest wall, y its height share there, z the nearest wall of a cut on the hit prim's own part (the stain). */
export function sawGlobals(on: boolean = SAW_WALLS): string {
  if (!on) return '';
  return `\n${SAW_WALL_FN(SAW_WALL, SAW_WALL_MOTION, SAW_AGE)}
fn sawAtHit(p: vec3<f32>, dIn: f32, data: texture_2d<f32>, prim: i32) -> vec3<f32> {
  var best = vec3<f32>(1e9, 0.0, 1e9);
  let n = i32(gInstWoundCount);
  for (var i = 0; i < ${MAX_WOUNDS}; i = i + 1) {
    if (i >= n) { break; }
    let wFlags = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_FLAGS} + gBand), 0);
    // A sawn CUT: bits 5 and 7, both.
    if ((i32(wFlags.x) & 160) != 160) { continue; }
    let wCap = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CAP} + gBand), 0);
    if (length(wCap.xyz) < 0.5) { continue; }
    let w = textureLoad(data, vec2<i32>(i, ${ROW_WOUND} + gBand), 0);
    let wMeta = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_META} + gBand), 0);
    let wCut = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CUT} + gBand), 0);
    let swW = sawWall(p, dIn, w, wCap, wMeta, wCut, wFlags.z, select(0.0, 1.0, (i32(wFlags.x) & 256) != 0), ${f(CROWN_STAIN)}, 0.0);
    if (swW.x < best.x) { best = vec3<f32>(swW.xy, best.z); }
    let swOwn = wFlags.y < 0.5 || (f32(prim) >= wFlags.z && f32(prim) < wFlags.w);
    if (swOwn && swW.x < best.z) { best.z = swW.x; }
  }
  return best;
}`;
}

/** Module scope: THE SAWN CUT AT THE SHADED PIXEL, written by woundMask's cut branch (fields/wounds.wgsl.ts) and read
 *  by the relief (wound-pom.wgsl.ts) and the meat colour (soldier-meat.wgsl.ts). gSawCut is the cut's footprint there
 *  (0 off every sawn cut), gSawAlong the along axis (unit) of the strongest sawn cut at the pixel, in the frame of
 *  woundMask's own point: the body's world frame with the head CLOSED (wound-masks.wgsl.ts passes the hit piece's
 *  un-warped point pS). That is the frame the relief wants: its world -> rest rotation (wpomQ) is built from the
 *  closed body's prim rows, so qRot(wpomQ, gSawAlong) is the cut's axis in rest space on an opened half too, and
 *  turning it by the split's quaternion first would be wrong. (On an opened half it is NOT the cut's axis as drawn
 *  in the world: that is splitQ times this.) */
export function sawMaskGlobals(on: boolean = SAW_WALLS): string {
  if (!on) return '';
  return `\nvar<private> gSawCut: f32 = 0.0;\nvar<private> gSawAlong: vec3<f32> = vec3<f32>(0.0, 1.0, 0.0);`;
}
/** Beside woundMask's reset of gWoundTear. */
export function sawMaskReset(on: boolean = SAW_WALLS): string {
  return on ? '\n  gSawCut = 0.0;' : '';
}
/** In woundMask's cut branch, after its gWoundWetOnly write (cC, cAlong and fBits are that branch's own). */
export function sawMaskWrite(on: boolean = SAW_WALLS): string {
  return on ? '\n      if ((fBits & 128) != 0 && cC > gSawCut) { gSawCut = cC; gSawAlong = cAlong; }' : '';
}

/** THE MULCH's colour (the relief is wound-relief.ts `mulch`). raw: the share of a cut's wet-lip calm (soldier-meat's
 *  wetOnly: the smooth arterial wall, the calmed glints) a sawn cut loses, so its walls take the torn wound's rough
 *  red, clots and shattered glints. */
export const SAW_MULCH = { raw: 0.85 } as const;
/** A factor on soldier-meat's `wetOnly`. */
export function sawWetCalm(on: boolean = SAW_WALLS): string {
  return on ? ` * (1.0 - ${f(SAW_MULCH.raw)} * smoothstep(0.1, 0.5, gSawCut))` : '';
}

/** Right after the hit (trace.wgsl.ts, where crownHitCapture was): `crwAt` and `crwHit` for the shared wall shading.
 *  The crown's own text when the saw's walls are off; the saw's alone; or the nearer wall of the two. */
export function wallHitCapture(crown: CrownMode = CROWN_MODE, saw: boolean = SAW_WALLS): string {
  if (!saw) return crownHitCapture(crown);
  const hit = '\n  let crwHit = crwAt.x < max(0.004, 3.0 * t * aaCfg.x);';
  if (crown === 'off') return `\n  let crwAt = sawAtHit(p, hitField.w, data, hitBest);${hit}`;
  const both = 'vec3<f32>(select(crwAtS.xy, crwAtC.xy, crwAtC.x < crwAtS.x), min(crwAtC.z, crwAtS.z));';
  const at = `\n  let crwAtC = crownAtHit(p, hitField.w, data, woundCfg, hitBest);
  let crwAtS = sawAtHit(p, hitField.w, data, hitBest);`;
  if (!RIP_ON) return `${at}\n  let crwAt = ${both}${hit}`;
  // A ripped wound's flaps (rip-walls.ts) join the crown's: crwAtC is also what keeps the torch from bleaching the skin
  // between flaps (light/compose.wgsl.ts), and what a body mesh stores (corpse-mesh.wgsl.ts). Flesh within reach of a
  // flap and above the old skin is that flap, however loosely the march met it (?crowndebug: most of a flap's pixels
  // stop a few mm short of its sheet).
  return `${at.replace('let crwAtC =', 'let crwAtK =')}
  let crwAtR = ripAtHit(p, hitField.w, data, hitBest);
  let crwAtC = vec3<f32>(select(crwAtK.xy, crwAtR.xy, crwAtR.x < crwAtK.x), min(crwAtK.z, crwAtR.z));
  let crwAt = ${both}${hit.replace(/;$/, ' || (gRipNear < 0.02 && hitField.w > 0.0015) || (gRipRing && hitField.w > -0.002)')};`;
}
