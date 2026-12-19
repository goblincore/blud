// src/lab/sdf-zombie/webgpu/march/body/blocks/post/wound-pom.wgsl.ts
//
// POM SPIKE, WOUNDS (2026-12-03; `?pom=wound`, march/pom-flag.ts, docs/dev-notes/2026-12-03-pom-spike/): parallax
// detail INSIDE a crater the walk already carved. The crater's shape, its outline and its lips stay the true field's
// (fields/wounds.wgsl.ts applyWounds). This block adds the fine relief on its wall: torn muscle, fibres along the hit
// prim's axis with chunks torn out of them, traced a few millimetres below the wall. That is POM's best case from the
// body spike: relief cut INTO a surface (all a post-hit trace can do), no outline (the real crater owns it), seen up
// close, and only on wound pixels.
//
// THE HEIGHT is procedural (no texture, no binding, no UVs): solid noise over the REST point, so it sticks to the
// flesh as the body moves, generated from a PRESET (march/wound-relief.ts, `?wpom=layered|fibre|pulp|shred`). h in
// 0..1 (1 = the wall itself, 0 = the bottom of a gap); the relief is carved c = depth (1 - h) below the wall, faded in from the mask's edge and from 3 to 12 mm below the skin the body
// had before it was hit (so not on the lip or the stained skin round the crater, which the mask also covers).
//
// THE TRACE is flat POM in rest space (the crater wall is concave, so a ray going in never climbs back out of it and
// no outline test is wanted): WOUND_POM_STEPS linear steps, the crossing interpolated between the last two, the length
// capped at a graze. At the hit: the normal is bent by the height's gradient there (two more height reads), the albedo
// darkened by how deep the gap is, and t pushed so the depth is the relief's.
//
// COST per wound pixel: the four rest-rotation rows, then up to WOUND_POM_STEPS + 3 height reads (two noise3 each:
// 16 hashes). Nothing on any other pixel: the gate is the wound mask the shading already computed.
//
// Placed right after the cut-face block: albedo, wm and cutFace exist and the organ/gore blocks have not yet read them.
// Locals carry a `wpom` prefix (the REFINE_LOOP name-collision rule).
import { ROW_REST_A } from '../../../layout';
import type { PomMode } from '../../../pom-flag';
import { restRotation } from './body-pom.wgsl';
import { SAW_WALLS, WALL_SHADE_MODE } from '../../../saw-walls';
import { WOUND_RELIEF, woundReliefName, type WoundRelief, type WoundReliefName } from '../../../wound-relief';

/** Linear steps of the wall trace. */
export const WOUND_POM_STEPS = 16;
/** The relief fades in between these depths (m) below the pre-wound skin: none on the lip or the skin round it. */
export const WOUND_POM_SKIN = ['0.003', '0.012'] as const;

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** The relief's terms as WGSL: a preset's literals, or the per-pixel locals a sawn cut picks between (below). */
interface ReliefTerms { across: string; along: string; chunk: string; fibreMix: string; chunkMix: string; s0: string; s1: string }
const literals = (r: WoundRelief): ReliefTerms => ({
  across: f(r.across), along: f(r.along), chunk: f(r.chunk), fibreMix: f(r.fibreMix), chunkMix: f(1 - r.fibreMix), s0: f(r.sharp[0]), s1: f(r.sharp[1]),
});
const PICKED: ReliefTerms = { across: 'wpomAc', along: 'wpomAl', chunk: 'wpomCh', fibreMix: 'wpomFm', chunkMix: '(1.0 - wpomFm)', s0: 'wpomS0', s1: 'wpomS1' };

/** The height at rest point `x` (an expression) into `out`, with the fibre frame wpomU, wpomV, wpomA and the fat
 *  layer's weight wpomFat in scope (wound-relief.ts says what each term is). `r` gives the fat layer; `T` the rest. */
const height = (r: WoundRelief, x: string, out: string, T: ReliefTerms = literals(r)) => {
  const ind = '\n              ';
  const muscle = `smoothstep(${T.s0}, ${T.s1}, 0.5 + 0.5 * (${T.fibreMix} * noise3(vec3<f32>(dot(${x}, wpomU) * ${T.across}, dot(${x}, wpomV) * ${T.across}, dot(${x}, wpomA) * ${T.along})) + ${T.chunkMix} * noise3(${x} * ${T.chunk} + vec3<f32>(7.0))))`;
  if (!(r.fatDepth > 0)) return `let ${out} = ${muscle};`;
  return `let ${out}M = ${muscle};${ind}let ${out} = mix(${out}M, smoothstep(0.3, 0.7, 0.5 + 0.5 * noise3(${x} * ${f(r.fatFreq)} + vec3<f32>(13.0))), wpomFat);`;
};

/** The page's preset (`?wpom=`, wound-relief.ts). */
export const WOUND_RELIEF_NAME: WoundReliefName = (() => {
  try {
    return woundReliefName((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return 'layered';
  }
})();

/** The block, or nothing unless the mode is 'wound' (the default since 2026-12-06; `?pom=off` drops it); its relief is the preset's.
 *  With the saw's walls on (`saw`), a pixel in a SAWN cut takes the `mulch` preset instead, term by term. */
export function woundPomBlock(mode: PomMode, preset: WoundReliefName = WOUND_RELIEF_NAME, crown = WALL_SHADE_MODE !== 'off', saw: boolean = SAW_WALLS): string {
  if (mode !== 'wound') return '';
  const r: WoundRelief = WOUND_RELIEF[preset];
  const m: WoundRelief = WOUND_RELIEF.mulch;
  const T = saw ? PICKED : literals(r);
  const D = saw ? 'wpomDp' : f(r.depth);
  const pick = (a: number, b: number) => `select(${f(a)}, ${f(b)}, wpomSw)`;
  const fat = r.fatDepth > 0 ? (crown ? `select(1.0 - smoothstep(${f(r.fatDepth * 0.6)}, ${f(r.fatDepth)}, -hitField.w), 0.0, crwHit)` : `1.0 - smoothstep(${f(r.fatDepth * 0.6)}, ${f(r.fatDepth)}, -hitField.w)`) : '0.0';
  return /* wgsl */ `
  // POM SPIKE, WOUNDS (wound-pom.wgsl.ts, ?pom=wound): torn-muscle relief traced into the crater wall.
  // wpomShade: the gaps' darkening, kept for the crown colour to multiply in (it repaints the albedo after this).
  var wpomShade = 1.0;
  if (wm > 0.05 && cutFace < 0.5 && hitBest >= 0) {
    let wpomRa = textureLoad(data, vec2<i32>(hitBest, ${ROW_REST_A} + gBand), 0).xyz;
${restRotation('wpom', 'wpomRa', '    ')}
    let wpomRd = normalize(qRot(wpomQ, rd));
    let wpomN = normalize(qRot(wpomQ, n));
    let wpomCos = -dot(wpomRd, wpomN);
    if (wpomCos > 0.05 && (-hitField.w > ${WOUND_POM_SKIN[0]}${crown ? ' || crwHit' : ''})) {${saw ? `
      // A SAWN CUT (saw-walls.ts sawMaskWrite: gSawCut, gSawAlong): the mulch preset in place of the page's, term by
      // term, its fibres along the cut. Off a sawn cut every select returns the page preset's value.
      let wpomSw = gSawCut > 0.5;
      let wpomAc = ${pick(r.across, m.across)};
      let wpomAl = ${pick(r.along, m.along)};
      let wpomCh = ${pick(r.chunk, m.chunk)};
      let wpomFm = ${pick(r.fibreMix, m.fibreMix)};
      let wpomS0 = ${pick(r.sharp[0], m.sharp[0])};
      let wpomS1 = ${pick(r.sharp[1], m.sharp[1])};
      let wpomDp = ${pick(r.depth, m.depth)};
      let wpomDk = ${pick(r.dark, m.dark)};` : ''}
      // The fibre frame: along the hit prim's rest axis (muscle runs along a limb), any axis on a ball prim.
      var wpomA = vec3<f32>(0.0, 1.0, 0.0);
      if (length(wpomAxR) > 1e-6) { wpomA = normalize(wpomAxR); }${saw ? '\n      if (wpomSw) { wpomA = normalize(qRot(wpomQ, gSawAlong)); }' : ''}
      let wpomU0 = cross(wpomA, vec3<f32>(0.0, 0.0, 1.0));
      let wpomU = select(normalize(wpomU0), vec3<f32>(1.0, 0.0, 0.0), length(wpomU0) < 1e-3);
      let wpomV = cross(wpomA, wpomU);
      // Only BELOW the skin the body had before it was hit (hitField.w, the pre-wound field the tissue ramp reads): the
      // wound mask runs on past the cut onto the lip and the stained skin round it, which must keep their own look.
      ${crown ? `// A CROWN's flaps (crown-flag.ts) stand ABOVE the old skin: they take the relief too, at half depth (a flap is a
      // few mm thick) and with no fat layer.
      let wpomIn = select(smoothstep(0.05, 0.4, wm) * smoothstep(${WOUND_POM_SKIN[0]}, ${WOUND_POM_SKIN[1]}, -hitField.w), smoothstep(0.05, 0.4, wm), crwHit);
      let wpomK = wpomIn * ${D} * select(1.0, 0.5, crwHit);` : `let wpomIn = smoothstep(0.05, 0.4, wm) * smoothstep(${WOUND_POM_SKIN[0]}, ${WOUND_POM_SKIN[1]}, -hitField.w);
      let wpomK = wpomIn * ${D};`}
      // The fat layer's share at this depth below the old skin (none without one).
      let wpomFat = ${saw && r.fatDepth > 0 ? `select(${fat}, 0.0, wpomSw)` : fat};
      let wpomLen = wpomK / max(wpomCos, 0.2);
      let wpomDs = wpomLen / ${WOUND_POM_STEPS}.0;
      var wpomPrevS = 0.0;
      var wpomPrevG = 0.0;
      var wpomHitS = wpomLen;
      for (var wpomI = 0; wpomI <= ${WOUND_POM_STEPS}; wpomI++) {
        let wpomS = f32(wpomI) * wpomDs;
        let wpomX = anchor + wpomRd * wpomS;
        ${height(r, 'wpomX', 'wpomH', T)}
        let wpomG = wpomS * wpomCos - (1.0 - wpomH) * wpomK;
        if (wpomG >= 0.0) {
          wpomHitS = select(wpomPrevS + wpomDs * (-wpomPrevG) / max(wpomG - wpomPrevG, 1e-6), 0.0, wpomI == 0);
          break;
        }
        wpomPrevS = wpomS;
        wpomPrevG = wpomG;
      }
      // The relief's normal: n - grad(H), H = K (h - 1) the displacement along n, by forward differences in the wall's
      // tangent plane at the traced point.
      let wpomT0 = cross(wpomN, wpomA);
      let wpomT = select(normalize(wpomT0), normalize(cross(wpomN, wpomU)), length(wpomT0) < 1e-3);
      let wpomB = cross(wpomN, wpomT);
      let wpomX0 = anchor + wpomRd * wpomHitS;
      let wpomXt = wpomX0 + wpomT * 0.0015;
      let wpomXb = wpomX0 + wpomB * 0.0015;
      ${height(r, 'wpomX0', 'wpomH0', T)}
      ${height(r, 'wpomXt', 'wpomHt', T)}
      ${height(r, 'wpomXb', 'wpomHb', T)}
      let wpomGrad = (wpomT * (wpomHt - wpomH0) + wpomB * (wpomHb - wpomH0)) / 0.0015;
      let wpomNr = normalize(wpomN - wpomGrad * wpomK);
      n = normalize(qRot(vec4<f32>(-wpomQ.xyz, wpomQ.w), wpomNr));
      // The gaps between fibres are darker: how deep this one is, under the mask.
      wpomShade = mix(1.0, ${saw ? '(1.0 - wpomDk) + wpomDk * wpomH0' : `${f(1 - r.dark)} + ${f(r.dark)} * wpomH0`}, wpomIn);
      albedo = albedo * wpomShade;
      t = t + wpomHitS;
    }
  }`;
}
