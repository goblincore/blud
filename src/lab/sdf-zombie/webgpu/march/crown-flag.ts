// src/lab/sdf-zombie/webgpu/march/crown-flag.ts
//
// CROWN WOUNDS SPIKE (2026-12-03; docs/dev-notes/2026-12-03-pom-spike/README.md section 6). The owner's idea: a crater
// whose flesh is thrown UP and OUT round its mouth, like the crown of a drop hitting liquid in slow motion, much
// exaggerated, for some projectiles. A mesh cannot cheaply grow flesh outward at runtime; the SDF can, and the
// outline, shadows and depth follow for free.
//
//   (absent)       'splash', the DEFAULT since 2026-12-06 (owner: "we should make it default"), as `?crown`;
//   ?crown=off     off: the shader text as before the spike (the march golden's `crown=off` test), E toggles pellet/slug;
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
import { MAX_WOUNDS } from '../../damage';
import { ROW_WOUND, ROW_WOUND_CAP, ROW_WOUND_FLAGS, ROW_WOUND_META } from './layout';
import { POM_MODE } from './pom-flag';

export type CrownMode = 'off' | 'splash' | 'blast' | 'all';

export function crownMode(search: string): CrownMode {
  const q = new URLSearchParams(search);
  if (!q.has('crown')) return 'splash';
  const v = q.get('crown');
  return v === 'off' ? 'off' : v === 'all' ? 'all' : v === 'blast' ? 'blast' : 'splash';
}

/** `?crownage=<s>` (stills only): pin every crown's age to s seconds, so one boot shows one moment of the rise and
 *  settle (CROWN_MOTION happens in a tenth of a second). Absent: the wound's live age. */
export function crownAgeOverride(search: string): number | null {
  const v = new URLSearchParams(search).get('crownage');
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export const CROWN_AGE: number | null = (() => {
  try {
    return crownAgeOverride((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return null;
  }
})();

/** `?crowndebug=n` (dev only): the shading normal instead of the verdict. */
export const CROWN_DEBUG_NORMAL: boolean = (() => {
  try {
    return new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search ?? '').get('crowndebug') === 'n';
  } catch {
    return false;
  }
})();

/** `?crownwet=0` (dev only): leave the wound masks alone on a crown hit (no wet boost, no torn-lip glints). */
export const CROWN_WET: boolean = (() => {
  try {
    return new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search ?? '').get('crownwet') !== '0';
  } catch {
    return true;
  }
})();

/** `?crowndebug` (dev only): paint the post-hit test's verdict over the albedo (crownColour). */
export const CROWN_DEBUG: boolean = (() => {
  try {
    return new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search ?? '').has('crowndebug');
  } catch {
    return false;
  }
})();

export const CROWN_MODE: CrownMode = (() => {
  try {
    return crownMode((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return 'splash';
  }
})();

/** The crown's shape, in units of the wound's depth (its radius) unless said. */
export const CROWN = {
  /** Tallest petal above the old skin, AT REST (after the settle). */
  height: 0.7,
  /** The shortest petal, as a share of the tallest. */
  petalLo: 0.3,
  /** Petal count round the rim, roughly (the lobe noise's frequency on the unit circle). */
  petalFreq: 2.6,
  /** FINGERS: the wall's top breaks into this many spikes round the rim (thickness to nothing between them). */
  fingers: 9,
  /** Outward lean: tan of the wall's angle from the axis, at rest. */
  flare: 0.6,
  /** Extra outward curl at the tips (radius gained at the top, in heights). */
  curl: 0.5,
  /** Wall half-thickness at the root and at the tip. */
  thickBase: 0.12,
  thickTip: 0.07,
  /** smin blend of the wall into the body. */
  blend: 0.06,
  /** How far behind the anchor, along the crater's axis, the wall may root (the entry-side clip). */
  entrySide: 0.7,
  /** The SOFT entry side: the wall's height fades from full at this many depths behind the anchor (along its axis)
   *  to nothing at the second, so a wall wrapping round a curved part (a flank toward the arm) tapers away instead of
   *  being sliced flat by the clip plane (the owner's flaps glitching where they meet the arm). */
  entryFade: [0.05, 0.6] as const,
  /** The slack (depths) before the crater's own axial height overrides dIn: another part must be this much nearer. */
  otherPart: 0.35,
  /** Scale on the term so the field stays a distance bound (dimensionless). */
  lipschitz: 0.8,
} as const;

/** THE RISE AND SETTLE (the wound's age, ROW_WOUND_META.y, seconds): the wall shoots up in `rise` to `peak` x its rest
 *  height, then rings down like a damped spring (owner 2026-12-03: "make the overshoot harder"): it sinks BELOW rest
 *  half a `wobble` later, rises again, and settles with time constant `settle`. While rising the petals stand nearly
 *  upright (flare x `flareStart`) and fold out to the rest flare by 2 x `rise`. Never above `peak` (the reach is sized
 *  for it). */
export const CROWN_MOTION = { rise: 0.07, peak: 1.8, settle: 0.3, wobble: 0.32, flareStart: 0.35 } as const;

/** The height multiplier at `age` seconds (mirrors the WGSL in crownWall). */
export function crownGrowth(age: number): number {
  const m = CROWN_MOTION;
  const x = Math.min(Math.max(age / m.rise, 0), 1);
  const grow = x * x * (3 - 2 * x);
  const tau = Math.max(age - m.rise, 0);
  return grow * (1 + (m.peak - 1) * Math.exp(-tau / m.settle) * Math.cos(2 * Math.PI * tau / m.wobble));
}

/**
 * How far from a wound's anchor, in depths, the crown can reach: the wall's outermost point (lip ring at most
 * rimOffset x 1 depths, plus the lean and curl at the tallest petal AT ITS PEAK, plus the root thickness and blend),
 * with the anchor up to one depth under the skin. The game's per-wound reach (2 x 1.15 + 3 x 0.25 = 3.05 depths,
 * applyWounds and zombie-gpu.ts woundReachBound) must cover it; a test pins the margin.
 */
export function crownReachDepths(rimOffset: number): number {
  const c = CROWN, h = c.height * CROWN_MOTION.peak;
  const out = rimOffset + h * (c.flare + c.curl) + c.thickBase + c.blend * 4;
  const up = 1 + h + c.thickBase;
  return Math.hypot(out, up);
}

const f = (v: number) => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/** How far from a crown wall (m) its blood stains what it surrounds (the post-hit test reads walls this far). */
export const CROWN_STAIN = 0.04;

/** The rim offset the reach is sized for: the game's 1.15 with headroom for a torn wound's wider lip (torn-lips.ts
 *  offsetMul) and the head's. */
export const CROWN_REACH_RIM = 1.5;

/** The per-wound reach, in depths, under the flag: applyWounds' early-out and zombie-gpu.ts woundReachBound both take
 *  max(this, their own), so the crown at its peak can never be clipped. */
export function crownReachK(): number {
  return Math.ceil(crownReachDepths(CROWN_REACH_RIM) * 100) / 100;
}

/** crownReachK as a WGSL literal. */
export function crownReachWgsl(): string {
  return f(crownReachK());
}

/** The wound reach's factor on the radius, as WGSL over woundCfg and woundCfg2: the lip's, floored by the crown's
 *  (crownReachK) when crowns are on. ONE text for the walk's fold (fields/wounds.wgsl.ts) and the per-ray wound list's
 *  preload (body/blocks/setup/wound-list.wgsl.ts), which must not drift: a preload smaller than the fold drops a wound
 *  from a ray that meets only its crown. Off, the text is the old one to the byte. */
export function woundReachFactorWgsl(mode: CrownMode = CROWN_MODE): string {
  const lip = 'max(2.0, 2.0 * woundCfg.w + 3.0 * woundCfg2.x)';
  return mode !== 'off' ? `max(${crownReachWgsl()}, ${lip})` : lip;
}

/** Which wounds wear a crown, as a WGSL condition over wFlags, wMeta and isBurn. */
const crowned = (mode: CrownMode) => {
  const flagged = '(i32(wFlags.x) & 64) != 0';
  return mode === 'all' ? '!isBurn' : mode === 'blast' ? `!isBurn && (${flagged} || floor(wMeta.x + 0.001) == 1.0)` : `!isBurn && ${flagged}`;
};

/**
 * THE WALL, one wound's crown at p: vec3(distance, share of its height at p (0 root .. 1 tip), 1 if p is near it).
 * `dNow` is the field it would be blended into, `kB` the blend: when a cheap lower bound on the distance (the wall's
 * bounding annulus round the axis, and its top) is already past dNow + 4 kB, the smin would return dNow exactly, so
 * it returns (1e9, 0, 0) without the atan2, the noise and the cosine: exact, and the near-wound zone shrinks from the
 * wound's whole reach sphere to the wall's neighbourhood.
 */
const CROWN_WALL = (c: typeof CROWN, m: typeof CROWN_MOTION, age: number | null) => /* wgsl */ `fn crownWall(p: vec3<f32>, dIn: f32, w: vec4<f32>, wCap: vec4<f32>, wMeta: vec4<f32>, rimOffset: f32, depth: f32, dNow: f32, kB: f32) -> vec3<f32> {
  let crwO = -normalize(wCap.xyz);
  let crwQ = p - w.xyz;
  let crwAx = dot(crwQ, crwO);
  let crwRv = crwQ - crwO * crwAx;
  let crwRho = length(crwRv);
  // The rise and settle (CROWN_MOTION), on the wound's age.
  let crwAge = ${age === null ? 'max(wMeta.y, 0.0)' : f(age)};
  let crwGrowX = clamp(crwAge / ${f(m.rise)}, 0.0, 1.0);
  let crwTau = max(crwAge - ${f(m.rise)}, 0.0);
  let crwGrow = crwGrowX * crwGrowX * (3.0 - 2.0 * crwGrowX) * (1.0 + ${f(m.peak - 1)} * exp(-crwTau / ${f(m.settle)}) * cos(${f(2 * Math.PI / m.wobble)} * crwTau));
  let crwFlare = ${f(c.flare)} * mix(${f(m.flareStart)}, 1.0, smoothstep(0.0, ${f(2 * m.rise)}, crwAge));
  // The unfaded height bounds the cheap early-out (the faded one varies along the axis, so it is no bound elsewhere).
  let crwHMax0 = depth * ${f(c.height)} * crwGrow;
  let crwR0 = depth * rimOffset * wMeta.w;
  let crwTb = depth * ${f(c.thickBase)};
  // HEIGHT ABOVE THE CRATER'S OWN SKIN. dIn is the distance to the nearest skin of ANY part, so beside an arm or under a
  // jaw it read low and the wall bent to hug that part (the owner's flaps glitching where they overlap other body
  // parts). The anchor is the hit point on the skin, so the height along the crater's axis is the height above its
  // own tangent plane, which no other part can shrink. It floors dIn only with a slack (otherPart depths): taken
  // plain, it shortened every crown on a curved part (the shoulder's nearly vanished), whose wall stands higher above
  // the tangent plane than above the skin curving away under it.
  let crwUp = max(dIn, crwAx - depth * ${f(c.otherPart)});
  // The cheap bound: out of the annulus [R0, R0 + HMax (flare + curl)] (across the steepest slope), or above HMax.
  let crwRadOut = max(max(crwRho - (crwR0 + crwHMax0 * (crwFlare + ${f(c.curl)})), crwR0 - crwRho), 0.0) / sqrt(1.0 + (crwFlare + ${f(2 * c.curl)}) * (crwFlare + ${f(2 * c.curl)}));
  let crwLb = max(max((max(crwRadOut, crwUp - crwHMax0) - crwTb) * ${f(c.lipschitz)}, -(crwAx + depth * ${f(c.entrySide)})), -1e9);
  if (crwHMax0 < 1e-5 || crwLb > dNow + 4.0 * kB) { return vec3<f32>(1e9, 0.0, 0.0); }
  // The soft entry side (CROWN.entryFade): full height in front, none behind.
  let crwHMax = crwHMax0 * smoothstep(-${f(c.entryFade[1])}, -${f(c.entryFade[0])}, crwAx / max(depth, 1e-5));
  let crwE1 = normalize(cross(crwO, select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(crwO.y) > 0.9)));
  let crwE2 = cross(crwO, crwE1);
  let crwTh = atan2(dot(crwRv, crwE2), dot(crwRv, crwE1));
  let crwLobe = noise3(vec3<f32>(cos(crwTh), sin(crwTh), 0.0) * ${f(c.petalFreq)} + vec3<f32>(w.w * 917.0, w.w * 413.0, w.w * 211.0)) * 0.5 + 0.5;
  // Fingers: a spike every 2 pi / fingers round the rim, jittered by the lobe; tall where a finger is.
  let crwF = 0.5 + 0.5 * cos(crwTh * ${f(c.fingers)} + crwLobe * 3.0);
  let crwH = crwHMax * mix(${f(c.petalLo)}, 1.0, crwLobe) * mix(0.55, 1.0, crwF);
  let crwS = clamp(crwUp, 0.0, crwH);
  let crwT = crwS / max(crwH, 1e-5);
  let crwRhoT = crwR0 + crwS * crwFlare + ${f(c.curl)} * crwS * crwT;
  let crwSlope = crwFlare + 2.0 * ${f(c.curl)} * crwT;
  let crwDh = (crwRho - crwRhoT) / sqrt(1.0 + crwSlope * crwSlope);
  // Only on the ENTRY side: the height follows the old skin (dIn), so without this a wall grows wherever any skin
  // (the back, the flanks, an arm) lies at the lip ring's distance from the axis. A backstop now: the soft fade above
  // takes the wall to nothing first, so this plane no longer slices it flat.
  let crwSide = -(crwAx + depth * ${f(c.entrySide)});
  // Thick at the root; toward the top the wall thins to nothing between the fingers, so it ends in spikes.
  let crwThick = depth * mix(${f(c.thickBase)}, ${f(c.thickTip)}, crwT) * mix(1.0, crwF, smoothstep(0.35, 0.9, crwT));
  let crwD = max((length(vec2<f32>(crwDh, crwUp - crwS)) - crwThick) * ${f(c.lipschitz)}, crwSide);
  return vec3<f32>(crwD, crwT, 1.0);
}`;

/** The WGSL term, spliced into applyWounds' per-wound loop after the lip bump (empty when off). Reads w, wCap, wMeta,
 *  wFlags, depth, dIn, owner, isBurn and woundCfg; writes d and near. */
export function crownTerm(mode: CrownMode): string {
  if (mode === 'off') return '';
  const c = CROWN;
  return /* wgsl */ `
    // CROWN (crown-flag.ts, ?crown${mode === 'splash' ? '' : '=' + mode}): flesh thrown up and out round the crater's mouth.
    if (${crowned(mode)} && length(wCap.xyz) > 0.5) {
      let crwK = depth * ${f(c.blend)};
      let crwW = crownWall(p, dIn, w, wCap, wMeta, woundCfg.w, depth, d, crwK);
      d = smin(d, crwW.x, crwK);
      // The re-fold pre-scan's own-amp bound: the crown can lower the field by up to its (peak) height.
      if (gWoundCluster == 0.0) { gWoundAmp[u32(owner)] = gWoundAmp[u32(owner)] + depth * ${f(c.height * CROWN_MOTION.peak)}; }
      if (crwW.z > 0.5) { near = 1.0; }
    }`;
}

/** Module scope, after applyWounds: the wall, and the post-hit test `crownAtHit` (every crowned wound's wall at the hit
 *  point, the pre-wound field the hit carries as dIn): vec2(nearest wall distance, its height share there). */
export function crownGlobals(mode: CrownMode): string {
  if (mode === 'off') return '';
  return `\n${CROWN_WALL(CROWN, CROWN_MOTION, CROWN_AGE)}
fn crownAtHit(p: vec3<f32>, dIn: f32, data: texture_2d<f32>, woundCfg: vec4<f32>, prim: i32) -> vec3<f32> {
  // x the nearest wall, y its height share there, z the nearest wall of a crown on the hit prim's OWN part (the stain).
  var best = vec3<f32>(1e9, 0.0, 1e9);
  let n = i32(gInstWoundCount);
  for (var i = 0; i < ${MAX_WOUNDS}; i = i + 1) {
    if (i >= n) { break; }
    let wFlags = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_FLAGS} + gBand), 0);
    let wMeta = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_META} + gBand), 0);
    let isBurn = wMeta.x > 1.5;
    if (!(${crowned(mode)})) { continue; }
    let wCap = textureLoad(data, vec2<i32>(i, ${ROW_WOUND_CAP} + gBand), 0);
    if (length(wCap.xyz) < 0.5) { continue; }
    let w = textureLoad(data, vec2<i32>(i, ${ROW_WOUND} + gBand), 0);
    let cw = crownWall(p, dIn, w, wCap, wMeta, woundCfg.w, w.w, ${f(CROWN_STAIN)}, 0.0);
    if (cw.x < best.x) { best = vec3<f32>(cw.xy, best.z); }
    // The stain stays on the wound's own part: an arm beside a flank's crown is not bloodied by it.
    let crwOwn = wFlags.y < 0.5 || (f32(prim) >= wFlags.z && f32(prim) < wFlags.w);
    if (crwOwn && cw.x < best.z) { best.z = cw.x; }
  }
  return best;
}`;
}

/** Right after the hit (MARCH_TRACE_POST): whether the hit is ON a crown (within the march's own accept footprint of
 *  a wall, at least 4 mm, at the hit's own pre-wound field), and the height share there. Read from the walls themselves, not from which sample of the walk
 *  came last: the first version's cue missed crown pixels, which then took the face sheet and fat colours (the pale
 *  square in the head splashes, the pale flaps in profile). Empty when off. */
export function crownHitCapture(mode: CrownMode): string {
  // The march accepts a hit within a footprint that grows with distance (aaCfg.x per metre), so the test does too.
  return mode === 'off' ? '' : '\n  let crwAt = crownAtHit(p, hitField.w, data, woundCfg, hitBest);\n  let crwHit = crwAt.x < max(0.004, 3.0 * t * aaCfg.x);';
}

/** In the wound masks, before they are taken apart: a crown hit's normal is turned to face the camera (two-sided: a
 *  thin sheet), and the hit IS wound (the tissue ramp, the wet boost, the fresnel fade) with the torn-lip wet glints
 *  (gWoundTear; its repaint is undone by crownColour, which runs after it). Empty when off. */
export function crownMask(mode: CrownMode, wet = CROWN_WET): string {
  if (mode === 'off') return '';
  return `
  // CROWN (crown-flag.ts): a crown is a thin sheet, a few mm at its tips, and the normal's taps can straddle it and
  // come out on the far side (?crowndebug=n: those were exactly the cream flaps). Light it two-sided.
  if (crwHit && dot(n, rd) > 0.0) { n = -n; }${wet ? `
  // Thrown-out flesh is wound, wet.
  // Half the torn-lip glints: in full, on a dark flap in a crevice they read as gold glare.
  if (crwHit) { wmBoth = vec3<f32>(1.0, 1.0, wmBoth.z); gWoundTear = 0.5; }` : ''}`;
}

/** After the face layer, the body normal map, the gore and the torn-lip meat (soldier-meat.wgsl.ts, which crownMask's
 *  gWoundTear turns on for the wet glints; it repainted the crown in its own goo-red family, tan on the zombie): the
 *  crown wears the wound's deep colour, darker at its root and brighter, fresher at its tips, mottled, and darker
 *  than the deep colour throughout so a lit flap stays red. Empty when off. */
export function crownColour(mode: CrownMode, debug = CROWN_DEBUG, pomWound = POM_MODE === 'wound'): string {
  if (mode !== 'off' && debug && CROWN_DEBUG_NORMAL) {
    // ?crowndebug=n: the shading normal (world, 0.5 + 0.5 n), with a crown hit whose normal faces AWAY from the camera
    // painted red.
    return `
  // CROWN DEBUG (crown-flag.ts ?crowndebug=n): the shading normal; red where a crown hit's normal faces away.
  return vec4<f32>(select(n * 0.5 + 0.5, vec3<f32>(1.0, 0.0, 0.0), crwHit && dot(n, rd) > 0.0), t);`;
  }
  if (mode !== 'off' && debug) {
    // ?crowndebug: what the post-hit test calls each pixel, unlit. Green a crown hit, blue a stained neighbour (the
    // colour's strength is how near the wall), magenta anything else of the body.
    return `
  // CROWN DEBUG (crown-flag.ts ?crowndebug): the post-hit test's verdict.
  // Returned straight out of the fragment (as the after-hit stops do), unlit: nothing after this can repaint it.
  return vec4<f32>(select(select(vec3<f32>(0.8, 0.0, 0.8), vec3<f32>(0.0, 0.2, 1.0) * (1.0 - crwAt.z / ${f(CROWN_STAIN)}), crwAt.z < ${f(CROWN_STAIN)}), vec3<f32>(0.0, 1.0, 0.0), crwHit), t);`;
  }
  return mode === 'off' ? '' : `
  // CROWN (crown-flag.ts): the thrown-out flesh wears the wound's colour, dark at the root, fresh at the tips.
  // Kept dark: the flaps face the light and stand proud of the body, and a red albedo near 1 clips to orange then cream
  // under the arena's warm key (the tan flaps of the first refinement; ?crowndebug showed them correctly classified).
  if (crwHit) { albedo = deepColor * mix(0.3, 0.6, crwAt.y) * (0.8 + 0.4 * (noise3(anchor * 70.0) * 0.5 + 0.5))${pomWound ? ' * wpomShade' : ''}; }
  // Whatever lies inside and just below a crown (the exposed skull of a head splash: the "pale square") is stained
  // with its blood, fading out ${CROWN_STAIN * 100} cm from the wall.
  else if (crwAt.z < ${f(CROWN_STAIN)}) { albedo = mix(albedo, albedo * deepColor * 1.6, 0.75 * (1.0 - smoothstep(0.0, ${f(CROWN_STAIN)}, crwAt.z))); }`;
}
