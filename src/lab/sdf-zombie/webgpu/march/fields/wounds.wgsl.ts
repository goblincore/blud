// src/lab/sdf-zombie/webgpu/march/fields/wounds.wgsl.ts
//
// Phase-1 split of march.wgsl.ts (2026-09-18): wound field, mask and shadow.
// MOVE-ONLY: the WGSL text below is byte-identical to the original
// file; see docs/dev-notes/2026-09-18-march-split/.
import { ROW_WOUND, ROW_WOUND_CAP, ROW_WOUND_CUT, ROW_WOUND_FLAGS, ROW_WOUND_META } from '../layout';
import { WOUND_WORK as WW, WOUND_IDLE, idleExit, workCell, workBefore, workAfter } from '../wound-work.wgsl';
import { TORN } from '../../../torn-lips';
import { CUT_JAG_SLACK, CUT_NEAR, CUT_SHADE } from '../../../cut-wound';
import { MAX_WOUNDS } from '../../../damage';
import { WOUND_VOL } from '../wound-volume-flag';
import { WV_APPLY, WV_FUNCTIONS } from './wound-volume.wgsl';
import { WOUND_GRID } from '../wound-grid-flag';
import { WG_CELL_MAX } from '../../../wound-grid';
import { WG_FUNCTIONS, WG_LOOKUP, wgLoopHead, wgNext } from './wound-grid.wgsl';
import { SPLIT_ABL, ablWgsl } from '../../split-ablate';
import { CROWN_MODE, crownGlobals, crownTerm, woundReachFactorWgsl } from '../crown-flag';
import { RIP_ON, ripGlobals, ripMask, ripTerm } from '../rip-walls';
import { sawGlobals, sawMaskGlobals, sawMaskReset, sawMaskWrite, sawTerm } from '../saw-walls';

// TORN LIPS (flail, spec §14.2, 2026-09-29). A wound whose flags.x integer part has
// bit 3 (value 8, zombie-gpu.ts WOUND_FLAG.tear) is TORN: its ragged outline gains
// a higher-frequency second octave (sharper lobes), and the everted rim follows the
// SAME lobe value `lobe` — tall, wide petals where the edge juts out, low where it
// dips — instead of a smooth torus. Every other wound takes lobe-free constants
// (petal 1, width 1, carveK 0.75): multiplying by an exact 1.0 leaves its field
// bit-identical. The petal/width ranges are sized so the torn rim stays inside the
// per-wound reach (radius x 3.56 at the shipped rim uniforms: the widest petal's
// x = 3 sits at ~3.5 radii with ragged 0.45) and its radial slope stays at the
// pellet lip's (~0.9), which the game's plain near-wound steps already march.
// The constants live in torn-lips.ts (TORN); its TEAR_LOOK raises the ragged
// fraction and the rim splay/offset scales for the same wounds on the CPU side.
const TORN_OCTAVE_FREQ = TORN.OCTAVE_FREQ;
const TORN_OCTAVE_MIX = TORN.OCTAVE_MIX;
const TORN_CARVE_K = TORN.CARVE_K;
const TORN_PETAL_LO = TORN.PETAL_LO;
const TORN_PETAL_HI = TORN.PETAL_HI;
const TORN_WIDTH_LO = TORN.WIDTH_LO;
const TORN_WIDTH_HI = TORN.WIDTH_HI;
const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);
/** The cut's kerf multiplier with the jag at its ceiling mid-slot (cut-wound.ts cutJagTop at tN = 0, plus 1): the
 *  idle-carve test adds pinchTip x tN^2. */
const CUT_JAG_TOP0 = 1 + CUT_SHADE.jagAmp + CUT_SHADE.pinchAmp + CUT_JAG_SLACK;
/** The torn lobe value, 0..1, from the first-octave value `n` (already 0..1) and
 *  the body-frame direction q. Shared by the carve and the mask so the footprint
 *  follows the carved edge. */
const TORN_LOBE = (n: string) => `mix(${n}, noise3(q * ${f(TORN_OCTAVE_FREQ)} + vec3<f32>(w.w * 577.0, w.w * 291.0, w.w * 733.0)) * 0.5 + 0.5, ${f(TORN_OCTAVE_MIX)})`;

// Carves every wound out of the field. Burns barely subtract; they char.
//
// woundCfg  = (count, blendK, rimSplay, rimOffset)
// woundCfg2 = (rimWidth, relax, shellAmp, spare) — y and z are consumed by
//             MARCH_BODY, not here; see the woundCfg2 note at the entry point.
// Returns (field, nearWound). nearWound is 1 within twice a wound's radius —
// crater, lip and a margin — where the field is NOT a distance bound (the
// smax fillet overstates distance, the lip understates it), so the relaxed
// march must step plain there or its overshoot test misfires and the crater
// floor comes out in depth bands (the dark streaks across the cyclops's
// craters, 2026-08-23: gone at relax 1.0, back at 1.4).
//
// SEQUENTIAL per-wound smax + bump, the 2026-08-22 form — deliberately
// (owner bisect parity, 2026-08-24). The 2026-08-23 smin-union-then-one-smax
// rework smoothed overlapping craters into one cavity, but the owner-judged
// reference build carves sequentially, and after every other 2026-08-23
// change was walked back this was the last geometric delta standing. If the
// overlap ridge returns as a complaint, re-derive the union against THIS
// baseline with the owner judging, one change at a time.
// WOUND-BOUND CULL (close-up wound-cull task, 2026-09-05): woundBound is the
// bounding sphere of every wound's REACH (xyz centre, w radius), computed on
// the CPU at upload time from the SAME uniforms the reach formula below reads
// (zombie-gpu.ts woundReachBound; w = 1e9 is the no-cull identity the chunk
// and hands views keep). A sample outside it is outside EVERY per-wound reach
// sphere, so every loop iteration would hit the early-out `continue` — the
// early return is bit-identical to running the loop: d unchanged, near 0.
// NOTE (cut wounds): ROW_WOUND_META.w is the crater rim offset scale below, but for bit-32 (cut) wounds it holds the cut's sag.
// The cut branch (flag 32, right after the cap load) reads it as the sag and always `continue`s, so a cut never reaches the
// crater rim code; ROW_WOUND_CUT is read only inside that branch (rows of non-cut slots may be stale).
/** The loop's index source without the crater grid: the per-ray list, or every wound in order. */
const LIST_NEXT = `if (listOn) {
      if (k >= gWoundN${WOUND_GRID ? ` || k >= ${MAX_WOUNDS}` : ''}) { break; }
      i = gWoundList[k];
    } else {
      if (k >= n) { break; }
    }`;
export const APPLY_WOUNDS = /* wgsl */ `fn applyWounds(dIn: f32, p: vec3<f32>, data: texture_2d<f32>, woundCfg: vec4<f32>, woundCfg2: vec4<f32>, perfCfg: vec4<f32>, woundBound: vec4<f32>, band: i32${WOUND_VOL ? ', wvAtlas: texture_3d<f32>' : ''}) -> vec2<f32> {
  var d = dIn;
  var near = 0.0;
  // One sphere test before the loop replaces up to ${MAX_WOUNDS} wound-row loads plus a
  // length() each, on every mapBody evaluation, for every sample nowhere near
  // a crater. Tested BEFORE the loop (pinned by test): the whole point is
  // that a far sample pays nothing per-wound.
  if (length(p - woundBound.xyz) > woundBound.w) { return vec2<f32>(dIn, 0.0); }
${WOUND_VOL ? WV_APPLY : ''}  let n = ${ablWgsl(`select(i32(gInstWoundCount), 0, (i32(gInstSplitR.y) & ${SPLIT_ABL.noFieldWounds}) != 0)`) || 'i32(gInstWoundCount)'};
  // PER-RAY WOUND LIST (counts2.w gate, 2026-09-07): with the gate ON the
  // loop iterates only the preloaded reachable set; with it OFF this is the
  // same iteration sequence as before (k == i, same break on n), so OFF is
  // bit-identical to the shipped shader.
  // NEVER FOR AN OPEN HEAD SPLIT (gInstSplitOpen, the slot mapBody is folding): the list holds the wounds whose
  // reach the WORLD ray enters, and a split slot's piece reads its wounds at its un-warped point, off that ray. Such
  // a slot folds every wound.
  let listOn = gWoundListOn > 0.5 && !gInstSplitOpen;
${WOUND_GRID ? WG_LOOKUP : ''}${WW ? workCell : ''}  for (var k = 0; k < ${WOUND_GRID ? WG_CELL_MAX : MAX_WOUNDS}; k = k + 1) {
    var i = k;
${WOUND_GRID ? wgNext(LIST_NEXT) : `    ${LIST_NEXT}`}
    let w = textureLoad(data, vec2<i32>(i, ${ROW_WOUND} + band), 0);
    let r = length(p - w.xyz);${WW ? `
    if (gWalkStep > 0.5) {
      gWork[0].x += 1.0;
      if (wgS.z >= 16) { gWork[6].z += 1.0; }
    }` : ''}
    // Reach of this wound's influence, beyond which the carve, the fillet
    // and the rim bump all contribute exactly nothing (see the test):
    //   crater .......... r < depth <= w.w, and nearWound at 2 depth
    //   smax fillet ..... quadratic smin is exactly min once |a-b| >= 4k;
    //                     a-b here is (r - depth) + d, and d >= -0.25 inside
    //                     any limb this game has
    //   rim bump ........ exp(-x^2) at x >= 3 is 1.2e-4 of amp — sub-micron
    // Skipping here saves the two texel loads below and every op after them
    // for every wound the sample is nowhere near — which, per march step,
    // is all of them but one. (perfCfg.y seam, game page ON; lab default 0
    // keeps its reference bit-identical.)
    // EXACT REACH (gWoundExact, 2026-09-21): the fillet is live only while
    // r < depth - d + 4k, so the constant 0.25 (a bound on -d inside any limb)
    // can be the running -d itself. Surface and outside samples (d >= 0) then
    // drop every row whose crater and rim are out of range. Off = ship.
    let slack = select(0.25, max(0.0, -d), gWoundExact > 0.5);
    let reach = w.w * ${woundReachFactorWgsl()} + 4.0 * woundCfg.y + slack;
    if (perfCfg.y > 0.5 && r > reach) { continue; }
    if (gDebugMode > 0.5) { gDebugWoundRows = gDebugWoundRows + 1.0; }
    let wFlags = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_FLAGS} + band), 0);
    let owner = wFlags.y;${WW ? `
    if (gWalkStep > 0.5) {
      gWork[0].y += 1.0;
      if (gWoundCluster > 0.0) { gWork[5].x += 1.0; }
      if ((i32(wFlags.x) & 4) != 0) { gWork[0].z += 1.0; }
      else if (gWoundCluster > 0.0 && owner > 0.0 && owner != gWoundCluster) { gWork[1].x += 1.0; }
    } else { gWork[7].x += 1.0; }` : ''}
    // CLOTH DECAL (flags.x bit 2, soft targets, 2026-09-24): painted on in
    // WOUND_MASK, never carved. MIRRORED in normal-gradient.wgsl.ts.
    if ((i32(wFlags.x) & 4) != 0) { continue; }
    // THREAT MASK (2026-09-21): the fraction of flags.x is a CPU-computed bitfield
    // over 1024 — bit c+1 set when cluster c is NOT this wound's owner and
    // some prim group of it reaches this wound's carve bowl (zombie-gpu.ts
    // woundThreatMasks). The cavity readers test x > 0.5 and the fraction
    // stays below 0.5, so they are untouched. Zero when no view wrote it.
    let threat = u32(fract(wFlags.x) * 1024.0 + 0.5);
    if (gWoundCluster > 0.0 && owner > 0.0 && owner != gWoundCluster) { continue; }${WW ? workBefore : ''}
    if (owner > 0.0) { gWoundOwners = gWoundOwners | (1u << u32(owner)); }
    let wMeta = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_META} + band), 0);${WOUND_IDLE ? idleExit : ''}
    // Depth slab (2026-08-27): the sphere stays centred on the uploaded
    // anchor — the lab's deep bowl — and is clipped by a plane through the
    // anchor facing inward, at most wCap.w deep. The carve region is the
    // CONVEX INTERSECTION {inside sphere} ∩ {shallower than the cap}; its
    // inside-positive SDF is -max(sphereSDF, slabSDF) = min(depth - r,
    // capEff - dot). The sign of the dot term matters more than it looks:
    // a dot - capEff term is positive BEYOND the cap, so a max() with that
    // form kept the term positive across the entire half-space behind the
    // kept the term positive across the entire half-space behind the cap
    // plane — every wound silently deleted all flesh deeper than its cap,
    // out to infinity, and a body with wounds from mixed directions (the
    // shotgun) lost whole quadrants of itself while a single wound looked
    // perfect from the front. That regression is why whole zombies went
    // invisible on 2026-08-27. With min(depth - r, capEff - dot) the carve
    // is a bounded bowl: shallow+inside carves, beyond the cap flesh
    // remains, outside the sphere nothing changes. With wCap.w <= 0
    // (uncapped: the lab uploads no caps, old wounds, chunk torn-ends) the
    // 1e5 term loses the min for any real distance, so the carve is
    // BIT-IDENTICAL to the pre-slab sphere — that is what keeps the lab
    // reference stable.
    let wCap = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CAP} + band), 0);
${WW ? `    if (gWalkStep > 0.5 && ((i32(wFlags.x) & 32) != 0 || wMeta.x < -0.5)) { gWork[1].z += 1.0; }
` : ''}    let capEff = select(1.0e5, wCap.w, wCap.w > 0.0);
    // CUT (cut-wound.ts, flag 32): a blade SLOT instead of a sphere. ROW_WOUND = (midpoint, half-length), CAP = (inward,
    // depth), ROW_WOUND_CUT = (along unit, kerf), META.z = lip scale, META.w = SAG (the chord's inward drop, NOT the crater
    // rim offset: this branch always continues, so a cut never reaches the rim code below). A squared lens along the
    // segment (cutTaper: deepest and widest mid-way, kerf and depth closing together into needle tips), walls closing into
    // a V, the kerf jagged by noise (fine wall jag + a coarse pinch that grows toward the tips and can close the slot, so
    // the tails break up), lips along both edges. MIRRORED term for term by cut-wound.ts: the carve is cutCarve (the
    // noise enters it as its jag argument), the lip is cutLip; the whole field's steepness, noise included (a JS port of
    // hash13 / noise3), is pinned by cut-wound.test.ts's Lipschitz tests.
    if ((i32(wFlags.x) & 32) != 0) {
      // A cut row without an inward axis (a stale or unwritten CAP) has no slot frame: carve nothing.
      if (length(wCap.xyz) < 0.5) { continue; }
      let wCut = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CUT} + band), 0);
      // Re-orthogonalised frame: the CPU stores unit, orthogonal axes; this keeps a rounding drift out of the slot.
      let cin = wCap.xyz / max(length(wCap.xyz), 1e-6);
      let cAl = wCut.xyz - cin * dot(wCut.xyz, cin);
      let calong = cAl / max(length(cAl), 1e-6);
      let rel = p - w.xyz;
      let side = cross(calong, cin);
      let ca = dot(rel, calong);
      let cu = dot(rel, side);
      // Depth below the REAL (pre-wound) skin where that is the deeper reading (it follows curved bodies), never shallower
      // than the slot's own chord plane (so a thin limb's far skin is not opened). dIn, never the running d.
      let cs = max(-dIn, dot(rel, cin) - wMeta.w);
      let tN = clamp(ca / max(w.w, 1e-4), -1.0, 1.0);
      let prof = 1.0 - tN * tN;
      let taper = prof * prof;
      let dEff = min(wCap.w, ${f(CUT_SHADE.maxDepthPerHalfLen)} * w.w);
      let depthT = max(dEff * taper, 1e-4);
      // THE IDLE CARVE (exact). carveTop is the carve with the jag at its ceiling (fine jag + the pinch at this tN, plus a
      // rounding slack), read from the row alone: the noise can only lower the wall term, so carve <= carveTop. The
      // quadratic smax IS max, to the bit, once its arguments are 4 k apart (smin's h clamps to 0), so wherever the
      // running field stands that far above carveTop the row cannot raise it and the noise is never read.
      let cWallS = 1.0 - clamp(cs, 0.0, depthT) / depthT;
      // The LID (cutCarve's): closed kerf + lidSlack x halfLen outward of the anchor's tangent plane (the RAW plane: inside
      // a foreign limb lying across the channel above the cut, cs reads the depth below the FOREIGN skin, so no cs-based
      // term would close the slot there). The slack leaves room for a concave crease's skin to rise above the plane.
      let cRest = min(min(depthT - cs, w.w - abs(ca)), dot(rel, cin) + wCut.w + ${f(CUT_SHADE.lidSlack)} * w.w);
      // The fillet's kerf is capped at blendDepthFrac x dEff (cutBlendK): it must not reach a thin limb's back skin.
      let kCut = woundCfg.y * clamp(min(wCut.w, ${f(CUT_SHADE.blendDepthFrac)} * dEff) / 0.05, 0.1, 1.0);
      let carveTop = min(wCut.w * (${f(CUT_JAG_TOP0)} + ${f(CUT_SHADE.pinchTip)} * tN * tN) * taper * cWallS - abs(cu), cRest) * ${f(CUT_SHADE.carveK)};
      if (d - carveTop < 4.0 * kCut) {
        // Noise in the SLOT's own frame (along, side, inward), so the jag rides the wound as the body moves. The fine jag
        // runs at jagCycles per kerf (its slope relative to the kerf is the same at every width); the pinch is 1-D value
        // noise along the slot, pinchCycles per half-length, its amplitude rising toward the tips.
        let jq = ${f(CUT_SHADE.jagCycles)} / max(wCut.w, 1e-4);
        let jagFine = noise3(vec3<f32>(ca, cu, dot(rel, cin)) * jq + vec3<f32>(w.w * 311.0, wCut.w * 977.0, 17.0)) * ${f(CUT_SHADE.jagAmp)};
        let cPx = ca / max(w.w, 1e-4) * ${f(CUT_SHADE.pinchCycles)} + wCut.w * 1531.0;
        let cPi = floor(cPx);
        let cPf = cPx - cPi;
        let cPn = mix(hash13(vec3<f32>(cPi, w.w * 311.0, 5.0)), hash13(vec3<f32>(cPi + 1.0, w.w * 311.0, 5.0)), cPf * cPf * (3.0 - 2.0 * cPf)) * 2.0 - 1.0;
        let jag = jagFine + cPn * (${f(CUT_SHADE.pinchAmp)} + ${f(CUT_SHADE.pinchTip)} * tN * tN);
        let kerfT = wCut.w * max(1.0 + jag, 0.0) * taper;
        let vWall = kerfT * cWallS - abs(cu);
        let carve = min(vWall, cRest) * ${f(CUT_SHADE.carveK)};
        let dBeforeCut = d;
        d = smax(d, carve, kCut);
        if (d > dBeforeCut) { gWoundRaisers = gWoundRaisers | (1u << u32(owner)); gWoundThreat = gWoundThreat | threat; }
      }
      let lipW = max(wCut.w * ${f(CUT_SHADE.lipWidth)}, 1e-4);
      if (abs(ca) < w.w * 1.2 && abs(cu) < (wCut.w * ${f(CUT_SHADE.lipOffset)} + lipW) * 2.0 && cs < max(depthT, wCut.w) * 2.0) { near = max(near, ${f(CUT_NEAR)}); }
      // The lips (cutLip): two ridges along the edges, as high as the slot is deep (taper, so none past the tips), gated
      // to the PRE-WOUND skin over the wound's own scale (cutRimB, constant along the slot), kept out of the smooth
      // (un-jagged) kerf (offKerf) and off everything deeper than min(two lip widths, dEff) below the slot's depth
      // coordinate (nearSkin: never the far skin behind the cut, a thin limb's included). cutAmp bounds this row's bump
      // at p for the re-fold pre-scan (MAP_BODY), like the crater's amp.
      let cutAmp0 = wCut.w * ${f(CUT_SHADE.lipHeight)} * min(wMeta.z, ${f(CUT_SHADE.maxLipScale)});
      let cutAmp = cutAmp0 * taper;
      if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] = gWoundAmp[u32(owner)] + cutAmp; }
      let cutRimB = ${f(CUT_SHADE.rimSpan)} * max(cutAmp0, lipW);
      let cutRim = 1.0 - smoothstep(-0.3 * cutRimB, 0.7 * cutRimB, dIn);
      let kerfS = wCut.w * taper;
      let nearBand = max(min(2.0 * lipW, dEff), 1e-4);
      // THE IDLE LIP (exact): each gate is exactly 0 outside its band (a smoothstep's clamp), and the bump is their
      // product, so it is computed only where none of them is.
      if (cutRim > 0.0 && abs(cu) > kerfS && cs < nearBand) {
        let lx = (abs(cu) - wCut.w * ${f(CUT_SHADE.lipOffset)}) / lipW;
        let offKerf = smoothstep(kerfS, kerfS + lipW, abs(cu));
        let nearSkin = 1.0 - smoothstep(0.0, nearBand, cs);
        d = d - cutAmp * exp(-lx * lx) * cutRim * offKerf * nearSkin;
      }${sawTerm()}
      continue;
    }
    // Bounded torso preview: a fixed sphere recipe, with its owner's depth
    // cap. Negative type is upload-only; stock gameplay types remain 0..2.
    if (wMeta.x < -0.5) {
      let dPre = d;
      d = max(d, min(w.w - r, capEff - dot(p - w.xyz, wCap.xyz)));
      if (d > dPre) { gWoundRaisers = gWoundRaisers | (1u << u32(owner)); gWoundThreat = gWoundThreat | threat; }
      if (r < w.w * 2.0) { near = 1.0; }
      continue;
    }${ripTerm()}
    let isBurn = wMeta.x > 1.5;
    let depth = select(w.w, w.w * 0.35 * clamp(wMeta.y, 0.0, 1.0), isBurn);
    // RAGGED CRATER (option 3, 2026-09-21): the fraction of the type texel is
    // how far the edge may grow, by direction, in place of the three lobe rows
    // a soldier wound used to upload. rN = r / s with s = 1 + A * n(dir) in
    // [1, 1 + A]: the zero set is r = depth * s, and the rim follows it. The
    // direction is taken in the BODY frame (gInstYaw) so the lobes turn with
    // the body, seeded by the radius so neighbours differ. The carve term is
    // scaled by 0.75 because an angularly varying radius steepens the field
    // (slope ~ sqrt(1 + (A * 1.8 * 1.5)^2) = 1.3 at A = 0.3); the zero set is
    // unchanged by the scale. Every reach bound stays valid: s <= 1.45 < 2.
    // A = 0 (every round wound) takes rN = r, carveK = 1 — bit-identical.
    let ragged = select(0.0, fract(wMeta.x), wMeta.x > -0.5 && !isBurn);
    // TORN (flags.x bit 3): see TORN LIPS above. torn is false for every other wound.
    let torn = (i32(wFlags.x) & 8) != 0;
    var rN = r;
    var carveK = 1.0;
    var lobe = 0.5;
    if (ragged > 0.0) {
      let v = (p - w.xyz) / max(r, 1e-6);
      let cy = cos(gInstYaw);
      let sy = sin(gInstYaw);
      let q = vec3<f32>(cy * v.x - sy * v.z, v.y, sy * v.x + cy * v.z);
      let n = noise3(q * 1.8 + vec3<f32>(w.w * 917.0, w.w * 413.0, w.w * 211.0)) * 0.5 + 0.5;
      // The second octave steepens the field again (slope ~1.9 at A = 0.45), so a
      // torn carve takes TORN_CARVE_K in place of 0.75; the zero set is unchanged.
      if (torn) { lobe = ${TORN_LOBE('n')}; } else { lobe = n; }
      rN = r / (1.0 + ragged * lobe);
      carveK = select(0.75, ${f(TORN_CARVE_K)}, torn);
    }
    let dBefore = d;
    // SIZE-SCALED FILLET (cloth bullet holes, 2026-09-23): the carve's smooth
    // blend is one global k (woundCfg.y, 1.5 cm), and on an 8 mm cloth sheet
    // a fillet that wide dissolves the sheet out to ~depth + k: an 8 mm
    // bullet hole rendered 5 cm across. k now scales with the wound,
    // clamp(r / 0.05, 0.1, 1): every stock profile (pellet 0.055, burn
    // 0.08, blast 0.13) is >= 0.05, so they keep k exactly; only sub-5 cm
    // wounds sharpen. MIRRORED in normal-gradient.wgsl.ts and humanoid.wgsl.ts
    // — keep the three identical. A smaller k only shrinks every reach bound.
    let kW = woundCfg.y * clamp(w.w / 0.05, 0.1, 1.0);
    d = smax(d, min(-(rN - depth) * carveK, capEff - dot(p - w.xyz, wCap.xyz)), kW);
    // Which owners' carves actually RAISED the field here — see the owner
    // re-fold's raiser gate in MAP_BODY. Bit 0 collects unowned wounds.
    if (d > dBefore) { gWoundRaisers = gWoundRaisers | (1u << u32(owner)); gWoundThreat = gWoundThreat | threat; }
    if (rN < depth * 2.0) { near = 1.0; }
    // Torn petals: the rim's height and width ride the lobe (exact 1.0 otherwise).
    let petal = select(1.0, mix(${f(TORN_PETAL_LO)}, ${f(TORN_PETAL_HI)}, lobe), torn);
    let widthK = select(1.0, mix(${f(TORN_WIDTH_LO)}, ${f(TORN_WIDTH_HI)}, lobe), torn);
    let x = (rN - depth * woundCfg.w * wMeta.w) / max(depth * woundCfg2.x * widthK, 1e-4);
    let amp = depth * woundCfg.z * wMeta.z * select(1.0, 0.25, isBurn) * petal;
    // Own-amp bound for the re-fold pre-scan (MAP_BODY): the most this
    // row's bump can LOWER a field, filed under its owner (0 = unowned).
    if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] = gWoundAmp[u32(owner)] + amp; }
${WW ? '    let afterCarve = d;\n' : ''}    let rimLocal = 1.0 - smoothstep(-amp * 0.3, amp * 0.7, dIn);
    d = d - exp(-x * x) * amp * rimLocal;${WW ? '\n    let afterRim = d;' : ''}${crownTerm(CROWN_MODE)}${WW ? workAfter : ''}
  }
  return vec2<f32>(d, near);
}${crownGlobals(CROWN_MODE)}${sawGlobals()}${ripGlobals()}${WOUND_VOL ? `\n${WV_FUNCTIONS}` : ''}${WOUND_GRID ? `\n${WG_FUNCTIONS}` : ''}
// Per-map ownership selection. 0 keeps the original whole-body carve;
// a positive cluster id restricts the independent limb field below.
var<private> gWoundCluster: f32 = 0.0;
var<private> gWoundOwners: u32 = 0u;
// Owners whose carve raised the field at p since mapBody's reset.
var<private> gWoundRaisers: u32 = 0u;
// Union of the threat masks of every wound whose carve raised the field at p.
var<private> gWoundThreat: u32 = 0u;
// Exact-fix switch (counts2.z >= 8): the d-aware wound reach and the re-fold
// pre-scan. Set per slot by mapBody; 0 in every other caller = ship.
var<private> gWoundExact: f32 = 0.0;
// Set by the AO/scatter probe loop around its mapBody call (cheap probes, counts2.z + 16).
var<private> gProbePass: f32 = 0.0;
// NORMAL HINT (counts2.z + 32, 2026-09-22): the re-fold is decided ONCE per pixel.
// gRefoldWin = cluster + 1 whose re-fold won on the latest mapBody call (0 = none);
// gNormalHint >= 0 while calcNormal's taps run: re-fold only that cluster (0 = none).
var<private> gRefoldWin: f32 = 0.0;
// THE HEAD SPLIT: the same win per piece of the slot that had it (x / y / z = piece 0 / 1 / 2; 0 = that piece had
// none), valid while gRefoldWin != 0 (mapBody clears it at a call's first win). The walk reads the hit piece's.
var<private> gRefoldBy: vec3<f32> = vec3<f32>(0.0);
var<private> gNormalHint: f32 = -1.0;
// WALK SKIP (counts2.z + 128, 2026-09-22): after a LOSING walk re-fold, the losing gap
// (limb - body) bounds how soon it could flip — each value moves <= ~stepLen per step —
// so the walk skips the re-fold while gWalkGap > 0 (decremented 4 x stepLen per step).
var<private> gWalkStep: f32 = 0.0;
var<private> gWalkGap: f32 = 0.0;
var<private> gWalkGapNew: f32 = 1e9;
var<private> gWalkAttempted: f32 = 0.0;
// Per-owner sum of rim-bump amplitudes over the rows the BASE applyWounds
// reached at p (index = owner cluster + 1, 0 = unowned).
var<private> gWoundAmp: array<f32, 9>;
// Set only for final surface shading; -1 retains unscoped chunk/volume masks.
var<private> gWoundShadePrim: f32 = -1.0;${WW ? `
var<private> gWork: array<vec3<f32>, 8>;
var<private> gWorkLast: array<vec3<i32>, 64>;` : ''}`

// 0 at the surface far from wounds, 1 deep inside one. ONE mask, shared by
// every wound shading term — the owner-decided shape of this function
// (bisect A/B, 2026-08-24). The 2026-08-23 crater pass split it three ways
// (colouring pulled in to 1.25x + a facing gate, the fresnel fade widened to
// its own 1.3x/2x mask, an AO darkening at a third radius) and THAT was the
// halo the owner chased for two days: each split mask has an edge somewhere
// on healthy skin, and wherever two edges disagree there is an annulus that
// is faded-but-not-coloured (grey ring) or coloured-but-not-faded (white
// crescent), sweeping with the camera because fresnel is view-dependent.
// The unified 1.6x mask has a footprint too — but its fade edge coincides
// with its colour gradient, so it reads as "flesh going wounded", a material
// change, not a ring. A membership-based fade (carve-field derived) was
// built and looked clean in stills, but the owner judged the restored
// unified mask decisively better in motion against every variant.
// The far-side white sheets the 2026-08-23 gates were chasing turned out to
// be the tracer overshoot bug (fixed at the retract guard above): with rays
// no longer landing inside the body, the ungated mask is safe again.
// gWoundHole (cloth bullet holes, 2026-09-23): the SAME footprint as m,
// accumulated only over wounds flagged as a cloth bullet hole (flags.x bit 1),
// left in a private so the return shape every caller destructures is
// unchanged. The paint block reads it to shade a hole's inside DARK — a
// punched hole, not a shallow pit of fat-yellow tissue.
export const WOUND_MASK = /* wgsl */ `fn woundMask(p: vec3<f32>, nrm: vec3<f32>, data: texture_2d<f32>, woundCfg: vec4<f32>, woundCfg2: vec4<f32>) -> vec3<f32> {
  var m = 0.0;
  var cav = 0.0;
  gWoundHole = 0.0;
  gWoundTear = 0.0;
  gWoundWetOnly = 0.0;${sawMaskReset()}${RIP_ON ? '\n  gRipIn = 0.0;' : ''}
  gClothMark = 0.0;
  gClothStain = 0.0;
  // Per-instance wound count: the slot loop's loadInstance set this before
  // the post-hit readback (POST reloads gHitSlot).
  let n = i32(gInstWoundCount);
  ${WOUND_GRID ? wgLoopHead('p', 'n') : `for (var i = 0; i < ${MAX_WOUNDS}; i = i + 1) {
    if (i >= n) { break; }`}
    let flags = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_FLAGS} + gBand), 0);
    if (flags.y > 0.0 && gWoundShadePrim >= 0.0 &&
        (gWoundShadePrim < flags.z || gWoundShadePrim >= flags.w)) { continue; }
    let w = textureLoad(data, vec2<i32>(i, ${ROW_WOUND} + gBand), 0);
    // Ragged craters (see applyWounds): the footprint follows the same edge.
    let tId = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_META} + gBand), 0).x;
    let ragged = select(0.0, fract(tId), tId > -0.5 && tId < 1.5);
    let fBits = i32(flags.x);
    // CUT (flag 32): the slot's footprint (cut-wound.ts cutMask, term for term), a band either side of the segment, not a
    // disc (see applyWounds' cut branch, same re-orthogonalised frame), narrowing to nothing at maskEnd x halfLen (a wet
    // scratch past the carve's tips) with a noise-ragged edge (cutMask's jag), off back-facing surfaces and
    // past the slot's floor measured from its own chord plane (META.w = sag): without the last two the band was an
    // infinite slab along the inward axis and painted the far skin of a cut limb. META.x is 0 for a cut, so the ragged edge above is off for it.
    if ((fBits & 32) != 0) {
      let cCap = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CAP} + gBand), 0);
      // No inward axis (an uncapped cut row: character-view uploads a zero cap): no slot frame, paint nothing.
      if (length(cCap.xyz) < 0.5) { continue; }
      let cCut = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CUT} + gBand), 0);
      let cSag = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_META} + gBand), 0).w;
      let cIn = cCap.xyz / max(length(cCap.xyz), 1e-6);
      let cAl = cCut.xyz - cIn * dot(cCut.xyz, cIn);
      let cAlong = cAl / max(length(cAl), 1e-6);
      let crel = p - w.xyz;
      let cAs = dot(crel, cAlong);
      let cUs = dot(crel, cross(cAlong, cIn));
      let cA = abs(cAs);
      let cU = abs(cUs);
      let cPlane = dot(crel, cIn) - cSag;
      let cKerf = max(cCut.w, 1e-4);
      let cDEff = min(cCap.w, ${f(CUT_SHADE.maxDepthPerHalfLen)} * w.w);
      let cEnd = ${f(CUT_SHADE.maskEnd)} * max(w.w, 1e-4);
      let cLens = sqrt(clamp(1.0 - (cA / cEnd) * (cA / cEnd), 0.0, 1.0));
      let cEnds = 1.0 - smoothstep(0.9 * cEnd, cEnd, cA);
      let cFar = 1.0 - smoothstep(cDEff + cKerf, cDEff + 2.0 * cKerf, cPlane);
      // Off surfaces facing along the inward axis: the far skin of a cut limb (dot ~ +1). The slot's walls (~0), floor
      // and lips (~-1) keep the band. cFar alone left a stripe on thin limbs, whose floor sits within 2 kerf of the back.
      let cNi = dot(nrm, cIn);
      let cBack = 1.0 - smoothstep(0.25, 0.6, cNi);
      // Beyond the jagged walls' reach the band also needs skin facing out of the cut's mouth (a thin limb's sides).
      let cWall = cKerf * ${f(1 + CUT_SHADE.jagAmp)};
      let cInner = 1.0 - smoothstep(cWall, 1.3 * cWall, cU);
      let cFace = 1.0 - smoothstep(${f(CUT_SHADE.maskFace[0])}, ${f(CUT_SHADE.maskFace[1])}, cNi);
      // THE IDLE BAND (exact): the footprint is the band times the gates. Where the gates' product is 0, or the point
      // is past the band's outer edge at the noise's ceiling (the band's smoothstep is exactly 1 there), it is 0
      // whatever the noise reads, and the noise is not read.
      var cC = 0.0;
      if (cEnds * cFar * min(cBack, max(cInner, cFace)) > 0.0 && cU < cKerf * ${f(CUT_SHADE.maskWidth)} * (cLens * ${f(1 + CUT_SHADE.maskJag + CUT_JAG_SLACK)}) + 1e-4) {
        // The band's ragged edge: noise in the slot frame (the surface point's own (a, u)), maskCycles per kerf.
        let cJag = noise3(vec3<f32>(cAs, cUs, 0.0) * (${f(CUT_SHADE.maskCycles)} / cKerf) + vec3<f32>(w.w * 173.0, cKerf * 619.0, 41.0)) * ${f(CUT_SHADE.maskJag)};
        let cMw = cLens * max(1.0 + cJag, 0.0);
        let cBand = 1.0 - smoothstep(cKerf * cMw, cKerf * ${f(CUT_SHADE.maskWidth)} * cMw + 1e-4, cU);
        cC = cBand * cEnds * cFar * min(cBack, max(cInner, cFace));
      }
      m = max(m, cC);
      if ((fBits & 1) != 0) { cav = max(cav, cC); }
      if ((fBits & 24) != 0) { gWoundTear = max(gWoundTear, cC); }
      if ((fBits & 24) == 16) { gWoundWetOnly = max(gWoundWetOnly, cC); }${sawMaskWrite()}
      continue;
    }
    var rM = length(p - w.xyz);
    if (ragged > 0.0) {
      let v = (p - w.xyz) / max(rM, 1e-6);
      let cy = cos(gInstYaw);
      let sy = sin(gInstYaw);
      let q = vec3<f32>(cy * v.x - sy * v.z, v.y, sy * v.x + cy * v.z);
      let n = noise3(q * 1.8 + vec3<f32>(w.w * 917.0, w.w * 413.0, w.w * 211.0)) * 0.5 + 0.5;
      // Torn wounds (bit 3): the carve's two-octave edge — the SAME footprint.
      if ((fBits & 8) != 0) { rM = rM / (1.0 + ragged * ${TORN_LOBE('n')}); }
      else { rM = rM / (1.0 + ragged * n); }
    }${ripMask()}
    let contribution = 1.0 - smoothstep(0.0, w.w * 1.6, rM);
    // CLOTH DECALS (bit 2): the same footprint, but kept OUT of m — a decal
    // is not a wound to the flesh passes (no tissue, no gloss, no halo). The
    // paint block draws it: bit 1 set = scorched bullet hole, else a stain.
    // The ragged edge above is a few broad lobes, so a stain came out as a
    // bullseye (round core in a round soak). A finer noise in the body frame,
    // relative to the wound, frays the soak's edge like blood wicking through
    // weave.
    if ((fBits & 4) != 0) {
      let dv = p - w.xyz;
      let cy = cos(gInstYaw);
      let sy = sin(gInstYaw);
      let lv = vec3<f32>(cy * dv.x - sy * dv.z, dv.y, sy * dv.x + cy * dv.z);
      let fine = noise3(lv * (1.2 / max(w.w, 1e-3)) + vec3<f32>(w.w * 131.0, 7.0, w.w * 57.0));
      let c2 = 1.0 - smoothstep(0.0, w.w * 1.6, rM * (1.0 + 0.45 * fine));
      if ((fBits & 2) != 0) { gClothMark = max(gClothMark, c2); }
      else { gClothStain = max(gClothStain, c2); }
      continue;
    }
    m = max(m, contribution);
    // Cavity-ness (entrails, 2026-09-02): the SAME radial footprint,
    // accumulated only over wounds whose flags row says the hit opened a
    // cavity. Deliberately NOT a second footprint — a second mask edge is
    // how the 2026-08-23 halo happened.
    // flags.x's integer part is a bitfield (zombie-gpu.ts writeWounds):
    // bit 0 cavity, bit 1 cloth bullet hole. Was a plain > 0.5 test when
    // cavity was the only thing it could hold.
    if ((fBits & 1) != 0) { cav = max(cav, contribution); }
    if ((fBits & 2) != 0) { gWoundHole = max(gWoundHole, contribution); }
    // TORN (bit 3, flail, 2026-09-29) or WET LIP (bit 4, gun craters, Task 35): the
    // SAME footprint again, over those wounds only — the wet red lip / glossy
    // interior / clotted floor weight the SOLDIER_MEAT and WET blocks read. Not a
    // second edge: it is m restricted. Bit 4 is SHADING only: the carve's shape
    // (applyWounds' torn test), this mask's edge (above) and ngWounds' tap
    // fallback all read bit 3 alone, so a wet-lip crater keeps its round bowl.
    if ((fBits & 24) != 0) { gWoundTear = max(gWoundTear, contribution); }
    // gWoundWetOnly: the wet-lip wounds that are NOT torn (bit 4 without bit 3) — the
    // crater's calmer shading (SOLDIER_MEAT) rides gWoundWetOnly / gWoundTear.
    if ((fBits & 24) == 16) { gWoundWetOnly = max(gWoundWetOnly, contribution); }
  }
  return vec3<f32>(m, m, cav);
}
var<private> gWoundTear: f32 = 0.0;
var<private> gWoundWetOnly: f32 = 0.0;${sawMaskGlobals()}
var<private> gWoundHole: f32 = 0.0;
var<private> gClothMark: f32 = 0.0;
var<private> gClothStain: f32 = 0.0;`

/**
 * Helper sources in DEPENDENCY ORDER — each one may only call those before it,
 * because WGSL requires declaration before use and three emits includes in the
 * order given.
 */
// WOUND SOFT SHADOW (iq's sphere-traced soft shadow,
// <https://iquilezles.org/articles/rsmshadows/>). A crater viewed at many
// angles still reads ambiguously as a BALL because its concave dish casts no
// shadow — the missing cue is occlusion from the crater's own wall (owner
// decision 2026-08-24: "cast shadow vs darker floor"; the shadow won).
//
//   res = min(res, k * h / t)   marched from the surface toward the light
//
// FIRED ONLY NEAR WOUNDS — the caller gates on mapBody's nearWound zone, so
// the cost scales with crater screen area, not screen size. Everywhere else
// the caller keeps shadow = 1 and pays nothing.
//
// Quality budget, chosen for a fill-bound renderer:
//   - 14 steps max (12-16 band), marching mapBody at noiseAmp 0 — same field
//     the tracer sees, no fbm cost.
//   - t starts at 0.02: self-intersection clearance. Right at the everted lip
//     the field is NOT a clean distance bound (see applyWounds' nearWound
//     comment — the smax fillet overstates distance), and an h sampled at t=0
//     would immediately clamp res to 0 everywhere.
//   - tMax 0.4 m: this is LOCAL crater self-shadowing, not global occlusion.
//   - Early-out once res < 0.02: fully shadowed, more samples cannot un-darken.
//   - Step clamp(h, 0.01, 0.06): the floor keeps tiny-h walls from stalling;
//     the ceiling keeps wall detail (which the softness k needs) from being
//     stepped over.
// Softness k ≈ 8-16 arrives as a parameter so the panel can tune it live.
export const WOUND_SHADOW = /* wgsl */ `fn woundShadow(
  p: vec3<f32>,
  L: vec3<f32>,
  k: f32,
  data: texture_2d<f32>,
  woundCfg: vec4<f32>,
  woundCfg2: vec4<f32>,
  volumeTex: texture_3d<f32>,
  volumeMin: vec3<f32>,
  volumeInvExtent: vec3<f32>,
  volumeWarp: vec4<f32>,
  volumeClip: vec4<f32>,
  segVolumeAtlas: texture_3d<f32>,
  segVolumeMeta: texture_2d<f32>,
  perfCfg: vec4<f32>,
  inst: ptr<storage, array<vec4<f32>>, read>,
  instCfg: vec4<f32>,
  reach: f32,
  steps: i32
) -> f32 {
  var res = 1.0;
  var t = 0.02;
  // TRIANGULATED coverage (iq's improved estimator, the same article; the
  // Claybook talk's slide 39 reports it as their fix for banding). The
  // single-sample min sees the occluder only where a sample happens to land
  // nearest it, so the penumbra bands at the step spacing. Two consecutive
  // samples h (now) and ph (previous), stepped apart, bound a closest point
  // BETWEEN them: y is that point's offset back along the ray and d its
  // distance off the ray, and k * d / (t - y) is the cone coverage there.
  // Same 14 samples, same field, two extra multiplies; ph starts at 1e10
  // so the first sample degrades to the plain estimator (y -> 0, d -> h).
  var ph = 1e10;
  for (var i = 0; i < 14; i = i + 1) {
    let h = mapBody(p + L * t, data, vec4<f32>(0.0), woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, segVolumeAtlas, segVolumeMeta, perfCfg, inst, instCfg).x;
    let y = h * h / (2.0 * ph);
    let dd = sqrt(max(h * h - y * y, 0.0));
    res = min(res, k * dd / max(t - y, 1e-4));
    ph = h;
    if (i >= steps || res < 0.02 || t > reach) { break; }
    t = t + clamp(h, 0.01, 0.06);
  }
  return clamp(res, 0.0, 1.0);
}`;
