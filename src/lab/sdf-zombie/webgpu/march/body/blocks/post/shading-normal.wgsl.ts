// src/lab/sdf-zombie/webgpu/march/body/blocks/post/shading-normal.wgsl.ts
//
// Task-3 split of the march body (2026-09-19): rest-space anchor and the shading normal (post-hit).
// MOVE-ONLY: spliced back into its parent string by interpolation, so the
// joined WGSL is byte-identical. See docs/dev-notes/2026-09-18-march-split/.

import { SKIN_NORMAL } from '../light/skin-detail-proto';
import { ROW_PRIM_A, ROW_PRIM_B, ROW_REST_A, ROW_REST_B } from '../../../layout';

/** Shading folds round a shell's axis, and their deepest normal tilt (CLOTH FOLDS below). */
export const CLOTH_FOLDS = 9;
export const CLOTH_FOLD_TILT = 0.5;
import { NG_REASON_SPLIT } from '../../../../normal-gradient-reference';
import { SPLIT_ABL, ablWgsl } from '../../../../split-ablate';
import { WOUND_VOL } from '../../../wound-volume-flag';
import { NG_FAST, NORMAL_LOOSE } from '../../../normal-loose-flag';
import { NG_WOUND_ANALYTIC, NG_WOUND_DIFF, NG_WOUND_RIM, NG_WOUND_TAP_RULE } from '../../../normal-wound-flag';
import { afterHitStop } from '../../../after-hit-flag';
import { SAW_WALLS, WALL_SHADE_MODE } from '../../../saw-walls';

/** The region test the normal reads: split-hit's, or in an ablation build its own (analytic normals forced). */
const SPLIT_IN = ablWgsl(`(splitIn && (splitAbl & ${SPLIT_ABL.analyticNormal}) == 0)`) || 'splitIn';

export const SHADING_NORMAL_BLOCK = /* wgsl */ `  // Silhouette noise into the normal, scaled by (1 - max(gloss, metal)) at
  // the point of application: a polished or machined prim has no pits. The
  // AO and scatter probes below keep the FULL marchCfg.z — they probe the
  // real displaced field (fbm at frequency 3, features ~0.2 m), not surface
  // detail, and the march loop runs the field smooth regardless. At
  // gloss 0 / metal 0 this argument is exactly what it always was.
  // MERGE (hard-surface task 3, resolving main's melt): calcNormal's amp is
  // now a vec4 — x silhouette, y/z/w the MELT components. Only x carries the
  // gloss/metal kill; melt amplitude is a transient effect the owner drives
  // deliberately, not flesh pore detail, and task 1's contract was noise
  // suppression of the flesh's own texture, so meltCfg passes through
  // untouched. At gloss 0 / metal 0 / melt 0 the vec4 is byte-identical to
  // the pre-both-changes call.
  // The hit pixel's REST-space noise anchor (task 6): every fbm below —
  // micro-detail, gore mottle — samples the dominant prim's rest frame, so
  // the surface texture rides the limb through gait and jiggle. Computed
  // once here; the fallback keeps the old root-shift anchor for bodies with
  // no rest rows (the FPV hands view).
  // HOISTED above the shading normal (close-up task 2) — the forward-
  // difference mode rebuilds its stencil base from this anchor, so the
  // anchor must exist before the normal runs. restPoint and noiseLocal are
  // pure reads, so hoisting them cannot move a pixel, and the mode-0 branch
  // below is byte-for-byte the pre-task-2 call.
  // THE HEAD SPLIT: at pS, the hit piece's un-warped point (split-hit.wgsl.ts), where the rest rows are: the texture
  // rides a half as it opens.
  let anchor = restPoint(pS, data, hitBest, noiseLocal(pS, noiseShift), gBand);${afterHitStop(37, 'anchor')}
  var n = vec3<f32>(0.0);
  var ng0 = vec3<f32>(0.0, 1.0, 0.0);
  var ngValid = false;
  var ngReason = 7;
  var ngScalar = 0.0;${NORMAL_LOOSE ? '\n  var ngRan = false;\n  var ngLooseG = vec3<f32>(0.0);\n  var ngLoose = false;' : ''}
  // CROWD (2026-09-14): the analytic gradient runs for single- AND multi-slot
  // draws. ngBody no longer reloads a hard-coded slot 0 — that clobbered the
  // hit slot POST pins just above and returned slot 0's field for every other
  // instance (probe: dot(analytic, FD) 1.0 for slot 0, ~ -0.42 otherwise). It
  // now reads whatever slot the caller loaded, so the gradient is the hit
  // instance's own. The finite-difference path below remains the fallback for
  // unsupported fields and as the debug comparison.
  // THE HEAD SPLIT: no analytic gradient inside an OPEN head's region sphere (splitIn). ngBody differentiates the
  // closed body at the world point: it knows neither a half's turn nor the piece caps (the cut faces, and the rest's
  // hinge-plane and ball caps, so a hit on the unmoved piece is out too). The finite-difference path below
  // differentiates mapBody, which is the split field. The reason (normal-gradient-reference.ts NG_REASON_SPLIT) is
  // reported only where the gradient was asked for: with the mode off the pixel reports what it always did.
  gNgDebugMask = u32(max(normalGradientCfg.z, 0.0));
  if (normalGradientCfg.x > 0.5 && ${SPLIT_IN}) { ngReason = ${NG_REASON_SPLIT}; }
  if (normalGradientCfg.x > 0.5 && !${SPLIT_IN}) {
    // counts2.z + 64: owned wounds may go analytic where no limb won the re-fold.
    gNgOwnedOk = select(0.0, 1.0, ${NG_WOUND_ANALYTIC ? '' : 'gInstCounts2.z % 128.0 > 63.5 && '}hitRefold == 0.0);
    let noiseAmplitude = marchCfg.z * (1.0 - max(max(gloss, metal), cloth));${NG_WOUND_RIM ? '\n    gNgRim = 0.0;' : ''}
    let ng = ngBody(p, data, vec4<f32>(noiseAmplitude, 0.0, 0.0, 0.0), woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, perfCfg, inst, instCfg);
    ngReason = gNgReason;
    ngScalar = ng.x;${NORMAL_LOOSE ? '\n    ngRan = true;\n    ngLooseG = ng.yzw;\n    if ((gNgDebugMask & 8u) == 0u) { ngLooseG = ngLooseG + ngDetail(p, data, gNgOwner, noiseShift, noiseAmplitude); }' : ''}
    if (ngReason == 0) {
${NG_FAST && NORMAL_LOOSE ? `      // Same owner, amplitude and debug mask as the fallback above.
      let candidate = ngLooseG;
      ng0 = ng.yzw;` : `      var candidate = ng.yzw;
      ng0 = ng.yzw;
      if ((gNgDebugMask & 8u) == 0u) { candidate = candidate + ngDetail(p, data, gNgOwner, noiseShift, noiseAmplitude); }`}
      let magnitude2 = dot(candidate, candidate);
      // Comparisons reject NaN and infinity as well as a collapsed gradient.
      ngValid = magnitude2 > 1e-12 && magnitude2 < 1e12;
      if (ngValid) { n = normalize(candidate); } else { ngReason = 2; }
    }
  }${afterHitStop(38, 'n + ng0 + vec3<f32>(ngScalar)')}
${WOUND_VOL ? `  // THE BAKED WOUND VOLUME (wound-volume-flag.ts): ngBody differentiates the list's wounds and knows nothing of a
  // stamped crater. Inside one's footprint the taps below (which read the volume through mapBody) give the normal.
  let wvHit = wvColour(p, data, gBand, segVolumeAtlas).x > 0.0;
  if (wvHit) { ngValid = false; }
` : ''}${WALL_SHADE_MODE !== 'off' ? `${SAW_WALLS ? `  // CROWN / SAW WALLS (crown-flag.ts, saw-walls.ts): ngBody knows nothing of either; on one, the taps (mapBody, the
  // real field) give the normal.` : '  // CROWN (crown-flag.ts): ngBody knows nothing of a crown; on one, the taps (mapBody, the real field) give the normal.'}
  if (crwHit) { ngValid = false; }
` : ''}  // ONE calcNormal call site for the fallback and the debug-12 compare
  // (cold-compile 2026-09-21): each call site inlines four more field taps.
  let debugNormal12 = debugCfg.x > 11.5 && debugCfg.x < 12.5;
  var nFD = n;${NORMAL_LOOSE ? `
  // THE CHEAPER FALLBACK (normal-loose-flag.ts): where ngBody ran and gave up, its own gradient (with the skin's
  // detail term, as on the analytic path) stands in for the taps. Not near a wound: there the taps carry the
  // crater's shape, which ngBody's gradient does not.
  if (!ngValid && ngRan${NG_WOUND_TAP_RULE}${WOUND_VOL ? ' && !wvHit' : ''}) {
    let ngLoose2 = dot(ngLooseG, ngLooseG);
    if (ngLoose2 > 1e-12 && ngLoose2 < 1e12) { nFD = normalize(ngLooseG); ngLoose = true; }
  }
  if ((!ngValid && !ngLoose) || debugNormal12) {` : `
  if (!ngValid || debugNormal12) {`}
    // NORMAL HINT (counts2.z + 32): the four taps re-fold only the limb that won
    // at the hit (or none). They sit within a hair of the hit, so the decision
    // only differs where a tap straddles a limb's exit from a foreign crater.
    gNormalHint = select(-1.0, hitRefold, gInstCounts2.z % 64.0 > 31.5);
    nFD = calcNormal(p, data, vec4<f32>(marchCfg.z * (1.0 - max(max(gloss, metal), cloth)), 0.0, 0.0, 0.0), woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, segVolumeAtlas, segVolumeMeta, perfCfg, inst, instCfg);
    gNormalHint = -1.0;
  }
  if (!ngValid) {
    n = nFD;
  }${NG_WOUND_DIFF ? `
  // THE ERROR PICTURE (normal-wound-flag.ts, ?ngwound=7).
  if (ngLoose || ngValid) {
    let tapN = calcNormal(p, data, vec4<f32>(marchCfg.z * (1.0 - max(max(gloss, metal), cloth)), 0.0, 0.0, 0.0), woundCfg, woundCfg2, volumeTex, volumeMin, volumeInvExtent, volumeWarp, volumeClip, segVolumeAtlas, segVolumeMeta, perfCfg, inst, instCfg);
    return vec4<f32>(clamp((1.0 - dot(n, tapN)) * 8.0, 0.0, 1.0), select(0.0, 0.35, hitNearWound), 0.0, t);
  }
  if (t > -1e30) { return vec4<f32>(0.0, 0.0, 0.25, t); }` : ''}${SKIN_NORMAL}
  // CLOTH FOLDS (2026-10-26, docs/dev-notes/2026-10-26-sdf-cloth-cost/): hanging pleats in the SHADING only, so the
  // march pays nothing — the field's own warp= folds are a centimetre and vanish at game range. Nine folds round the
  // hit shell's own axis, deepening toward its open end (s 0 at a, 1 at b), wandering a little, with a wave that runs
  // down them as the body sways (|windDrift.xz|, the eased spring in cloth-sway.ts). The pattern lives in the
  // REST frame (anchor and the rest axis), so it rides the cloth; the tilt is applied round the POSED axis.
  // A shell with no axis (a == b: the hood's ellipsoid) folds round its OPENING instead: the rest axis is body-forward
  // and the posed one its clip normal, so the cloth gathers round the face and the folds run back from it.
  // clothValley darkens the fold floors in the paint block. clothInside marks the LINING: cloth whose normal faces
  // back into its own shell (a hood's inside, under a skirt, inside a cuff) — the paint shades it as a shadowed
  // inside, which the field cannot (the hood's inside used to light up gold in bands: the "onion" rings).
  // Shell hits only; both 0 everywhere else.
  var clothValley = 0.0;
  var clothInside = 0.0;
  if (cloth > 0.0 && hitBest >= 0) {
    let rA = textureLoad(data, vec2<i32>(hitBest, ${ROW_REST_A} + gBand), 0).xyz;
    let rL = length(textureLoad(data, vec2<i32>(hitBest, ${ROW_REST_B} + gBand), 0).xyz - rA);
    let wA = textureLoad(data, vec2<i32>(hitBest, ${ROW_PRIM_A} + gBand), 0).xyz;
    let ball = rL <= 1e-4;
    var uR = vec3<f32>(0.0, 0.0, 1.0);
    var wAx = normalize(primClipT.xyz + vec3<f32>(0.0, 0.0, 1e-6));
    var s = 0.6;
    if (!ball) {
      uR = (textureLoad(data, vec2<i32>(hitBest, ${ROW_REST_B} + gBand), 0).xyz - rA) / rL;
      wAx = normalize(textureLoad(data, vec2<i32>(hitBest, ${ROW_PRIM_B} + gBand), 0).xyz - wA);
      s = clamp(dot(anchor - rA, uR) / rL, 0.0, 1.0);
    }
    let rad = anchor - rA - uR * dot(anchor - rA, uR);
    let fref = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(uR.z) < 0.9);
    let fv = normalize(cross(uR, fref));
    let th = atan2(dot(rad, cross(uR, fv)), dot(rad, fv));
    let walk = length(gWindDrift.xz);
    // A ball's folds gather just behind its opening (forward along uR), calm at the rim itself (they striped the cut
    // edge) and fading toward the back, where they would all meet at the pole in a starburst; an axis shell's
    // deepen toward its open end. A ball has no s along its folds, so they wander and wave over along instead (with
    // s fixed they ran dead straight back from the hood's opening: ruled stripes down its sides).
    let along = dot(anchor - rA, uR);
    let sw = select(s, 0.6 + 4.0 * along, ball);
    let phase = ${CLOTH_FOLDS.toFixed(1)} * th + 1.4 * sin(sw * 5.0 + th * 2.0) + 1.2 * sw * sin(sw * 7.0 - walk * 9.0);
    let depth = select(smoothstep(0.05, 0.9, s), smoothstep(-0.12, 0.02, along) * (1.0 - smoothstep(0.06, 0.13, along)), ball) * ${CLOTH_FOLD_TILT};
    // The lining: radially out from the posed axis (a cone) or the centre (a ball).
    let rw = select(p - wA - wAx * dot(p - wA, wAx), p - wA, ball);
    if (dot(rw, rw) > 1e-10) { clothInside = smoothstep(0.05, -0.3, dot(n, normalize(rw))); }
    let around = cross(wAx, p - wA);
    if (dot(around, around) > 1e-10) { n = normalize(n - normalize(around) * (depth * cos(phase))); }
    clothValley = depth * (0.5 - 0.5 * sin(phase));
  }
  // DEBUG MODE 12 (crowd diagnostics 2026-09-14): slot, analytic reason, dot(analytic n, finite-difference n).
  if (debugNormal12) {
    return vec4<f32>(f32(gHitSlot), f32(ngReason), dot(n, nFD), t);
  }
  // Raw diagnostic RGB bypasses later detail/shading; outputNode still writes
  // the identical clip depth. Eligibility 0 is background, 1 is analytic.
  if (normalGradientCfg.y > 1.5) {
    return vec4<f32>(f32(ngReason + 1), select(0.0, ngScalar - hitField.x, ngValid), f32(hitBest), t);
  }
  if (normalGradientCfg.y > 0.5) { return vec4<f32>(n * 0.5 + 0.5, t); }`;
