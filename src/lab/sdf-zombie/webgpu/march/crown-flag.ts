// src/lab/sdf-zombie/webgpu/march/crown-flag.ts
//
// CROWN WOUNDS SPIKE (2026-12-03; docs/dev-notes/2026-12-03-pom-spike/README.md section 6). The owner's idea: a crater
// whose flesh is thrown UP and OUT round its mouth, like the crown of a drop hitting liquid in slow motion, much
// exaggerated, for some projectiles. A mesh cannot cheaply grow flesh outward at runtime; the SDF can, and the
// outline, shadows and depth follow for free.
//
//   (absent)       off: the shader text is byte-identical (the march golden), the same contract as pom-flag.ts;
//   ?crown         the SPLASH round's wounds wear a crown (flags bit 6, damage.ts Wound.crown): with the flag on, the
//                  shotgun's slug fires the splash round (game-weapon.ts SPLASH, a 9 cm crater between the pellet's and
//                  the slug's; owner 2026-12-03: the 16 cm slug's crown was far too big on the chest);
//   ?crown=blast   blast wounds too (a slug fired by anything else, explosions);
//   ?crown=all     every crater (pellets too; never cuts, burns or cloth decals).
//
// THE SHAPE (fields/wounds.wgsl.ts, after the carve and the lip): a revolved wall round the crater's axis (the cap's
// inward axis, reversed), rising from the lip ring (the existing rim radius, depth x rimOffset x the wound's offset
// scale) to a petal height above the skin the body had before it was hit (applyWounds' dIn), leaning out by FLARE and
// curling further out at the tips, thick at its root and thin at its edge. Not a taller torus: the owner rejected the
// 3 cm torus lip as "a red BALL from the side" (zombie-gpu.ts rimWidth note), so the wall is thin and open.
// The term is a 2-D distance in (out from the axis, up from the skin) revolved, scaled by LIPSCHITZ so it stays a
// bound (the petals and the curl steepen it), clipped to the ENTRY side along the crater's axis (the first shot grew
// walls on the zombie's back and flanks, wherever skin lay at the ring's distance from the axis), and blended into the
// body with smin.
export type CrownMode = 'off' | 'splash' | 'blast' | 'all';

export function crownMode(search: string): CrownMode {
  const q = new URLSearchParams(search);
  if (!q.has('crown')) return 'off';
  const v = q.get('crown');
  return v === 'all' ? 'all' : v === 'blast' ? 'blast' : 'splash';
}

export const CROWN_MODE: CrownMode = (() => {
  try {
    return crownMode((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return 'off';
  }
})();

/** The crown's shape, in units of the wound's depth (its radius) unless said. */
export const CROWN = {
  /** Tallest petal above the old skin. */
  height: 0.7,
  /** The shortest petal, as a share of the tallest. */
  petalLo: 0.3,
  /** Petal count round the rim, roughly (the lobe noise's frequency on the unit circle). */
  petalFreq: 2.6,
  /** FINGERS: the wall's top breaks into this many spikes round the rim (thickness to nothing between them). */
  fingers: 9,
  /** Outward lean: tan of the wall's angle from the axis. */
  flare: 0.6,
  /** Extra outward curl at the tips (radius gained at the top, in heights). */
  curl: 0.5,
  /** Wall half-thickness at the root and at the tip. */
  thickBase: 0.12,
  thickTip: 0.045,
  /** smin blend of the wall into the body. */
  blend: 0.06,
  /** How far behind the anchor, along the crater's axis, the wall may root (the entry-side clip). */
  entrySide: 0.35,
  /** Scale on the term so the field stays a distance bound (dimensionless). */
  lipschitz: 0.6,
} as const;

/**
 * How far from a wound's anchor, in depths, the crown can reach: the wall's outermost point (lip ring at most
 * rimOffset x 1 depths, plus the lean and curl at the tallest petal, plus the root thickness and blend), with the anchor
 * up to one depth under the skin: 2.67 depths at the game's rimOffset 1.15. The game's per-wound reach (2 x 1.15 +
 * 3 x 0.25 = 3.05 depths, applyWounds and zombie-gpu.ts woundReachBound) already covers it, so neither changes; a
 * test pins the margin, so a taller crown has to grow them.
 */
export function crownReachDepths(rimOffset: number): number {
  const c = CROWN;
  const out = rimOffset + c.height * (c.flare + c.curl) + c.thickBase + c.blend * 4;
  const up = 1 + c.height + c.thickBase;
  return Math.hypot(out, up);
}

/** Right after the hit (MARCH_TRACE_POST): whether the hit is ON a crown, read once before the normal taps can set
 *  the cue again. Empty when off. */
export function crownHitCapture(mode: CrownMode): string {
  return mode === 'off' ? '' : '\n  let crwHit = gCrownTouch > 0.5;';
}

/** After the face layer and the body normal map (so a face sheet cannot paint skin back over it): a crown is flesh thrown OUT of the wound, so it wears the wound's deep colour (the first
 *  shot left it the skin's, and it read as a swelling), mottled. Empty when off. */
export function crownColour(mode: CrownMode): string {
  return mode === 'off' ? '' : `
  // CROWN (crown-flag.ts): the thrown-out flesh wears the wound's colour.
  if (crwHit) { albedo = deepColor * (0.75 + 0.5 * (noise3(anchor * 70.0) * 0.5 + 0.5)); }`;
}

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** The WGSL term, spliced into applyWounds' per-wound loop after the lip bump (empty when off). Reads w, wCap, wMeta,
 *  depth, dIn, r, owner and isBurn; writes d, near and gCrownTouch (the shading normal's cue, CROWN_GLOBALS). Locals
 *  carry a `crw` prefix. */
export function crownTerm(mode: CrownMode): string {
  if (mode === 'off') return '';
  const c = CROWN;
  const flagged = '(i32(wFlags.x) & 64) != 0';
  const which = mode === 'all' ? '!isBurn' : mode === 'blast' ? `!isBurn && (${flagged} || floor(wMeta.x + 0.001) == 1.0)` : `!isBurn && ${flagged}`;
  return /* wgsl */ `
    // CROWN (crown-flag.ts, ?crown${mode === 'splash' ? '' : '=' + mode}): flesh thrown up and out round the crater's mouth.
    if (${which} && length(wCap.xyz) > 0.5) {
      let crwO = -normalize(wCap.xyz);
      let crwQ = p - w.xyz;
      let crwRv = crwQ - crwO * dot(crwQ, crwO);
      let crwRho = length(crwRv);
      let crwE1 = normalize(cross(crwO, select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(crwO.y) > 0.9)));
      let crwE2 = cross(crwO, crwE1);
      let crwTh = atan2(dot(crwRv, crwE2), dot(crwRv, crwE1));
      let crwLobe = noise3(vec3<f32>(cos(crwTh), sin(crwTh), 0.0) * ${f(c.petalFreq)} + vec3<f32>(w.w * 917.0, w.w * 413.0, w.w * 211.0)) * 0.5 + 0.5;
      // Fingers: a spike every 2 pi / fingers round the rim, jittered by the lobe; tall where a finger is.
      let crwF = 0.5 + 0.5 * cos(crwTh * ${f(c.fingers)} + crwLobe * 3.0);
      let crwH = depth * ${f(c.height)} * mix(${f(c.petalLo)}, 1.0, crwLobe) * mix(0.55, 1.0, crwF);
      let crwR0 = depth * woundCfg.w * wMeta.w;
      let crwS = clamp(dIn, 0.0, crwH);
      let crwT = crwS / max(crwH, 1e-5);
      let crwRhoT = crwR0 + crwS * ${f(c.flare)} + ${f(c.curl)} * crwS * crwT;
      let crwSlope = ${f(c.flare)} + 2.0 * ${f(c.curl)} * crwT;
      let crwDh = (crwRho - crwRhoT) / sqrt(1.0 + crwSlope * crwSlope);
      // Only on the ENTRY side: the height follows the old skin (dIn), so without this a wall grows wherever any skin
      // (the back, the flanks, an arm) lies at the lip ring's distance from the axis.
      let crwSide = -(dot(crwQ, crwO) + depth * ${f(c.entrySide)});
      // Thick at the root; toward the top the wall thins to nothing between the fingers, so it ends in spikes.
      let crwThick = depth * mix(${f(c.thickBase)}, ${f(c.thickTip)}, crwT) * mix(1.0, crwF, smoothstep(0.35, 0.9, crwT));
      let crwD = max((length(vec2<f32>(crwDh, dIn - crwS)) - crwThick) * ${f(c.lipschitz)}, crwSide);
      let crwBefore = d;
      d = smin(d, crwD, depth * ${f(c.blend)});
      if (d < crwBefore) { gCrownTouch = 1.0; }
      // The re-fold pre-scan's own-amp bound: the crown can lower the field by up to its height.
      if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] = gWoundAmp[u32(owner)] + crwH; }
      if (r < depth * ${f(crownReachDepths(1.15))}) { near = 1.0; }
    }`;
}

/** The module-scope cue: set when a crown lowered the field at the sample. The walk clears it before each of its
 *  samples, so after the walk it says whether the HIT is on a crown, where the analytic normal (ngBody, which knows
 *  nothing of crowns) must give way to the finite-difference taps, which read the real field. */
export function crownGlobals(mode: CrownMode): string {
  return mode === 'off' ? '' : '\nvar<private> gCrownTouch: f32 = 0.0;';
}
