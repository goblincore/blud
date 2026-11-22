// src/lab/sdf-zombie/types.ts
//
// Core SDF body data types: Vec3, primitive and body definitions, shell/box/strand params, limb ids, bones and built bodies.
import type { Quat } from './vec';
import type { SplitWarp } from './head-split';
import type { PrimMorph } from './morph';

export type Vec3 = readonly [number, number, number];

/**
 * A `shell` — a thin sheet taken off a closed primitive's field
 * (`abs(d) - thickness`), clipped against a half-space plane with a rounded
 * rim. `thickness` is the HALF-thickness (the sheet spans +/-thickness about
 * the base surface). The clip keeps the side where `dot(p, clipNormal) -
 * clipOffset` is negative; `rim` rounds the edge where the sheet meets the
 * plane (0 = a razor edge). Cloth, not mass: a shell's `radius` is the BASE
 * capsule's radius; the sheet rides `thickness` off that surface.
 */
export interface ShellParams {
  thickness: number;
  clipNormal: Vec3;
  clipOffset: number;
  rim: number;
  /**
   * WRINKLES. Amplitude in metres of a low-frequency sine warp applied to the
   * shell's base distance, so the sheet undulates like cloth instead of
   * reading as a smooth balloon. 0 (the default) is a bit-exact no-op and
   * keeps the code path a shell has always had.
   *
   * The field stops being an exact distance once this is non-zero: a warp of
   * amplitude A and frequency F has gradient up to A*F per axis, so
   * `sdShellWrap` divides by the resulting Lipschitz factor to keep the result
   * a conservative UNDERestimate. Same bargain radiusRamp made, and for the
   * same reason -- a sphere tracer that assumes unit gradient oversteps and
   * punches holes.
   */
  warpAmp?: number;
  /** Wrinkle frequency PER AXIS, radians per metre. Ignored when warpAmp is 0.
   *
   *  Per-axis rather than scalar because a single frequency can only make an
   *  egg-carton, and cloth is not isotropic: a pleated skirt varies AROUND
   *  the body and not DOWN it. Zeroing an axis freezes the sine on that axis
   *  to a constant, which turns the lumps into vertical folds — that one
   *  degree of freedom is the difference between cloth and a lumpy shell. */
  warpFreq?: Vec3;
  /**
   * RUFFLE (cultist hood, 2026-10-27). Metres the cut edge wanders INTO the sheet, on the warp's lattice
   * (`warpFreq`, body-anchored, drifting as the body walks): 0..ruffle deeper than the clip plane. A plane through an
   * ellipsoid is an exact ellipse, and the owner read the hood's opening as "a thick egg"; a ragged, moving edge reads
   * as fabric. Only ever removes sheet, so the hull, the cloth proxies and every bound fitted to the plain clip hold.
   * Packs as hasClip = 1 + ruffle (ROW_PRIM_SHELL.w). 0 = the plain cut.
   */
  ruffle?: number;
}

/**
 * A rounded box swept along the primitive's segment. Half-extents are
 * `radius * scale` — identical to the capsule's semi-axes, which is what keeps
 * `blob:rings` meaningful on a box. `round` is the corner radius as a FRACTION
 * of `radius`, 0..1, applied INSET:
 *
 *     sdBox(q - closest, vec3(radius * (1 - round))) - radius * round
 *
 * so raising it softens the corner without growing the part. `round: 1` is
 * exactly the capsule; `round: 0.05` reads machined.
 */
export interface BoxParams { round: number }

/**
 * A `strand` modifier (hairlock, 2026-09-05): turns ONE two-ended primitive
 * (a `bar`, or a `blob` with `tip=`) into a bundle of wavy strands — a fringe
 * or a face-framing lock — for ONE curve evaluation plus 2D arithmetic
 * instead of one primitive per strand. The parent segment/bezier supplies the
 * bundle's path; in its cross-section plane the strands sit on a jittered
 * grid (`round(q / cell)`, iq's limited repetition), each with its own wobble
 * phase along the curve parameter.
 *
 * `count` strands across the bundle's diameter; the cell size follows the
 * parent's taper (`cell = 2·r(t)/count`) so the bundle narrows to the same
 * point the parent would. `wave` is the wobble amplitude as a fraction of
 * the cell (capped below the repetition-coverage bound — see strand.ts);
 * `cycles` the wobble periods along the curve; `fat` the strand diameter as
 * a fraction of the cell (1 = strands touching, no gaps).
 *
 * The field is NOT a distance: the fold and the wobble lift its Lipschitz
 * constant above 1, so both field implementations divide the result by a
 * conservatively computed bound (`strandLipschitz`). The march pays that as
 * extra steps; the render-check at relax 1.4 is the gate that proved the
 * bound sufficient (the nearWound plain-step pattern was the fallback).
 */
export interface StrandParams {
  /** Strands across the bundle diameter. Integer, 1..16. */
  count: number;
  /** Wobble amplitude, fraction of the local cell. 0..STRAND_WAVE_MAX. */
  wave: number;
  /** Wobble periods along the curve. 0.25..12. */
  cycles: number;
  /** Strand diameter as a fraction of the cell. 0.05..1. */
  fat: number;
}

/** Fixed fold order. Index into this array IS the cluster id. Never reorder. */
export const CLUSTER_ORDER = ['head', 'torso', 'armL', 'armR', 'legL', 'legR'] as const;
export type LimbId = (typeof CLUSTER_ORDER)[number];

/** Authoring-time limb, before mirror expansion. */
export type LimbBase = 'head' | 'torso' | 'arm' | 'leg';

export interface BoneDef {
  name: string;
  parent: string | null;
  /** Direction in world axes (this body is authored in a rest pose, no rotations). */
  dir: Vec3;
  length: number;
  /**
   * Mirrored bones only: the `.r` copy's length when the sides differ (the
   * bride's sword forearm). Consumed by expandMirror; absent = symmetric.
   */
  lengthR?: number;
  /** Lateral (x) offset of this bone's head from its parent's tail. Negated on the mirrored side. */
  side?: number;
  /**
   * Full 3D offset of this bone's head from its parent's tail (`.blob` `off=`), added on top of `side`. Lets a
   * generated skeleton (gargoyle-hd, fitted to a posed mesh) put a joint exactly where the mesh has it. Mirrored:
   * x-negated on the `.r` copy unless `offsetR` is given.
   */
  offset?: Vec3;
  /** Mirrored bones only (`vecR=`): the `.r` copy's direction, for an ASYMMETRIC pose. Absent = `dir` x-negated. */
  dirR?: Vec3;
  /** Mirrored bones only (`offR=`): the `.r` copy's head offset. Absent = `offset` x-negated. */
  offsetR?: Vec3;
  /** When true, expands into `<name>.l` and `<name>.r`. */
  mirror?: boolean;
  /** The `jaw` bone only: the jaw's hinge as a fraction along the skull bone (jaw.ts). Absent = JAW_HINGE.at. */
  jawHinge?: number;
}

export interface PrimDef {
  /** Bone name this primitive rides. For mirrored prims, the unsuffixed base name. */
  bone: string;
  /**
   * 1-based line in the `.blob` source this primitive was written on. Absent
   * for primitives built in TypeScript (zombie's `makeZombie()`, test
   * fixtures). Exists so a measurement can say "line 143 (snout on skull)"
   * instead of "band 7" — the only form an agent can act on.
   */
  src?: number;
  /** Normalised position along the bone, 0 = head, 1 = tail. */
  at: number;
  /** When set, the primitive is a capsule spanning `at` → `capTo` on the same bone. */
  capTo?: number;
  radius: number;
  /**
   * Radius at the FAR end (`capTo`/`tip`), when the primitive tapers.
   *
   * Absent means untapered — a plain capsule of constant `radius`, which is
   * every primitive authored before tapers existed and which still takes a
   * bit-identical code path in both fields. Present turns the primitive into a
   * round cone, and a `radiusB` of 0 gives a TRUE POINT: the one shape a
   * capsule cannot make, and the reason this exists. A goblin's hooked nose
   * was two ellipsoids faked into a hook that read as a bump in profile,
   * because smooth-min rounds every tip it touches.
   */
  radiusB?: number;
  /** Ellipsoid axis scale applied to the primitive's local space. */
  scale: Vec3;
  /** Smooth-min strength against the rest of the body. */
  blendK: number;
  /**
   * How this primitive folds into the field.
   *
   * Absent is `round` — the quadratic polynomial smooth-min that gives every
   * SDF character its fillets, and the whole reason the aesthetic reads as
   * SDF. `chamfer` folds with a flat 45-degree bevel instead, which keeps a
   * CREASE where round gives a fillet. Before this the only alternative to a
   * fillet was `blendK: 0` — no blend at all, a hard boolean seam — so there
   * was nothing between "smeared" and "cut".
   */
  blendProfile?: 'round' | 'chamfer';
  /**
   * Displacement of the quadratic Bezier CONTROL point from the MIDPOINT of
   * the primitive's two endpoints, in world axes — the same convention as
   * `offset` and `tip`, so an author reasons about all three the same way.
   * Absent means straight, and a straight primitive keeps the exact code path
   * it has always had.
   *
   * Carried as a MID-RELATIVE displacement rather than a resolved control
   * point on purpose: rigging, severing and root translation all move the
   * endpoints and never need to touch this — the control point follows the
   * midpoint it is defined against. And a pair of horns has to curve outward,
   * not both lean the same way, so `mirrorOffset` negates `bend.x` exactly as
   * it does `tip.x`.
   */
  bend?: Vec3;
  limb: LimbBase;
  mirror?: boolean;
  /**
   * `side=l|r` on the source line: SINGLE-SIDED. expandMirror emits one copy
   * on that side of the bone pair and never sets `mirrored` — one authored
   * number placed once, nothing x-negated. See BlobPart.side.
   */
  side?: 'l' | 'r';
  /**
   * 'sub' carves this primitive out of the assembled field instead of adding
   * to it. 'groove' cuts a narrow CHANNEL along where this primitive's surface
   * meets the assembled body — a mouth line, a panel seam, a nostril slit —
   * rather than removing a solid. Both apply AFTER the complete additive fold;
   * see applyCarves in march.glsl.ts for why not per-cluster.
   * 'bone' is a second material strictly INSIDE the flesh: skipped by both the
   * additive fold and the carve pass, folded as a hard min after wounds are
   * carved, so it appears only where a wound has reached it. 'organ' is soft
   * viscera on the same array and the same terms — see W_ORGAN in pack.ts.
   */
  op?: 'add' | 'sub' | 'groove' | 'bone' | 'organ';
  /**
   * Groove depth and width, in metres. Only read when `op` is 'groove'.
   *
   * DECLARED HERE as well as on Primitive, and the omission was the bug: the
   * `op` lived on the def while its two parameters lived only on the placed
   * prim, so `placePrims` had nothing to copy and every authored groove
   * arrived with `op: 'groove'` and no channel. `sdGroove(d, sd, 0, 0)`
   * computes `inBand = 0 - |b|`, never positive, and returns the field
   * untouched — a silent no-op in the CPU field and, through pack.ts reading
   * the same two fields, in the shader too. An operator and its arguments
   * belong on the same interface.
   */
  grooveDepth?: number;
  grooveWidth?: number;
  /**
   * Displacement from the bone-relative placement, in world axes. The body is
   * authored in a rest pose with no rotations, so world and bone axes coincide
   * at authoring time.
   */
  offset?: Vec3;
  /**
   * Extra displacement applied to the FAR end only, so a primitive can point
   * somewhere its bone does not.
   *
   * Without this every capsule runs ALONG a bone, because both ends come from
   * `at`/`capTo` on the same bone and `offset` moves both together. A nose
   * points forward out of a vertical skull bone; a tusk points up out of a jaw.
   * Both were previously faked by stacking spheres at hand-computed offsets,
   * which is how the goblin's nose ended up as two ellipsoids that only read
   * from the front.
   *
   * Mirrored in x by `mirrorOffset` exactly as `offset` is — a pair of tusks
   * has to splay outward, not both lean the same way.
   */
  tip?: Vec3;
  /**
   * Emits two copies with `offset.x` negated. For bilateral features on a bone
   * that is NOT itself mirrored — eye sockets on the skull. Distinct from
   * `mirror`, which requires a mirrored bone and throws without one.
   */
  mirrorOffset?: boolean;
  /**
   * Linear-RGB albedo that REPLACES the flesh colour wherever this primitive
   * is the nearest one to the surface — the "dominant" prim the fold already
   * tracks for noise anchoring. Absent means flesh. This is what lets a
   * .blob carry its own sunglasses, shoes and clothes: the reference mesh is
   * one sculpt with painted regions, and a coloured primitive is exactly that.
   * sRGB in the source (`color=rrggbb`), linear here.
   */
  color?: Vec3;
  /**
   * 0..1. Pushes the surface toward a tight wet highlight — lenses, patent
   * shoes — independent of the flesh preset's wetness. Only read when
   * `color` is set.
   */
  gloss?: number;
  /**
   * Marks this painted primitive as METAL: shading suppresses the diffuse
   * to a small floor and tints the specular by `color` instead of the light
   * colour. A paint approximation, not a BRDF — there is no environment map
   * and no roughness-driven reflection, say so in the grammar docs. Implies
   * gloss's noise suppression with or without `gloss=` set (a machined
   * surface has no pores). `gloss` and `metal` stay SEPARATE axes on
   * purpose: a glass lens is glossy and emphatically not metal, and folding
   * one into the other turns the cyclops' eye into a ball bearing. Only
   * read when `color` is set (enforced at parse time). Packed as prof
   * bit 4 (16) — see pack.ts.
   */
  metal?: boolean;
  /**
   * Per-prim emissive strength, 0..1 (hard-surface design C). The glow
   * COLOUR is the prim's own `color` — a prim with `color=ff2200 glow=0.9`
   * glows red because it IS red; there is no separate glow colour field.
   * Only read when `color` is set (enforced at parse time). Packed into
   * primClip.w (row 17) — see pack.ts. Unlike the FACE glow (a baked sheet,
   * deliberately zeroed on painted prims so a bake cannot self-illuminate
   * through sunglasses), this is AUTHORED emission on the prim itself and
   * survives paint by design.
   */
  glow?: number;
  /**
   * SHROUD, 0..1 (cultist hood, 2026-10-27): this shell is a hood, and what sits deep inside it is in its shadow.
   * The game's main light is the player's torch, from the camera, so a hood can never cast a shadow onto the face
   * it holds; this is that shadow, authored. Every hit point inside the shell's closed ellipsoid and behind its clip
   * plane darkens by up to this much, deeper = darker, the lining included (glow is emission and stays). Only on a
   * ball shell (no tip). Packed into the OTHER prims' ROW_PRIM_STRAND lanes (pack.ts), dead with the shell.
   */
  shroud?: number;
  /**
   * Marks this primitive as the limb's STRUCTURAL MASS for the fuse probe
   * (clusterCore). Without it the fattest prim in the cluster is taken,
   * which is wrong as soon as a shoe or a sleeve is fatter than the bone it
   * hangs off. One per cluster is the intent; a second one just ties.
   */
  core?: boolean;
  /**
   * BOTH endpoints ride the bone this prim is declared on (its `bone`), as
   * one rigid piece turned by that bone's segment rotation — instead of each
   * endpoint binding to its NEAREST rig joint. A garment that hangs past its
   * bone's joints needs it: a robe on the pelvis with its hem at the floor
   * would otherwise bind the hem end to an ankle and stretch with one leg.
   */
  rigid?: boolean;
  /** See BlobPart.skinned: joint-crossing ends and no rigid-head capture (rig-bind.ts). */
  skinned?: boolean;
  /**
   * Life-state gate (cultist hood, 2026-09-24). 'alive': present only until
   * the character dies; 'dead': hidden (dead) until it dies, then shown. The
   * swap is death-state.ts `applyDeathState`. Absent = always present.
   */
  when?: 'alive' | 'dead';
  /**
   * DISTANCE LOD (zombie hands, 2026-11-22). 'near': fine detail the march draws only on a body big on screen (the
   * zombie's curled fingers: thin bent prims, +4 ms of march for a crowd of 12). 'far': the cheap stand-in drawn
   * only on a small one (one straight capsule for the four fingers). A far prim is built DEAD (placePrims), so every
   * CPU reader -- hits, hulls, gibs, sever -- sees the near shape only; packBody revives it for a far body
   * (PackOpts.lodFar) while the prim before it (the palm) is alive. Absent = always drawn.
   */
  lod?: 'near' | 'far';
  /**
   * PER-PRIM MORPHS (goblin expressions Task 12; morph.ts): a delta per face channel that the channel's weight
   * (RigState.morphs) scales, applied by applyRig to the rest geometry before any rotation. Absent, or every weight 0, changes
   * nothing. `.blob`: `morph=<channel>:<terms>`. NEVER packed: packBody does not read it, so a body's bytes do not depend on it.
   */
  morphs?: readonly PrimMorph[];
  /**
   * When set, this primitive is a thin clipped SHELL (cloth, not mass): the
   * closed base capsule's field is thinned to `abs(d) - thickness`, clipped
   * against `clipNormal`/`clipOffset`, with the cut edge rounded by `rim`.
   * Additive, and folds exactly as any other prim; see ShellParams.
   */
  shell?: ShellParams;
  /**
   * Present when this primitive is a rounded BOX swept along its segment
   * rather than a capsule. `round` is the corner radius as a fraction of
   * `radius` (0..1), inset — see BoxParams.
   */
  box?: BoxParams;
  /**
   * Present when this primitive is a strand BUNDLE (a fringe or lock) rather
   * than one solid sweep — see StrandParams. Carried through mirror, resolve
   * and the rig untouched: every parameter is a scalar in the prim's own
   * frame, so nothing x-negates.
   */
  strand?: StrandParams;
}

export interface BodyDef {
  name: string;
  /** World position of the root bone's head. */
  root: Vec3;
  bones: BoneDef[];
  prims: PrimDef[];
  /**
   * AUTHORED bone primitives from a `.blob` `bones` block (wound pass r2,
   * task 4b), tagged `op: 'bone'` by compileBlob. Named `bonePrims`, not the
   * plan's `bones`: `BodyDef.bones` is TAKEN — it is the rig skeleton above.
   *
   * Kept OUT of `prims` for the same reason BuiltBody keeps them out: the
   * authoring-time field must not be the place where flesh and bone mix.
   * buildBody expands them through the same mirror pass as flesh, places
   * them, and moves them to BuiltBody.bonePrims — an authored bone wins PER
   * BONE, suppressing auto-derivation for the bones it names.
   */
  bonePrims?: PrimDef[];
  /**
   * Bone radius as a fraction of the flesh prim it sits inside — drives the
   * auto-derivation `buildBody` runs over the flesh prims (deriveBones).
   * Absent means DEFAULT_BONE_RATIO; 0 opts a body out of bone entirely.
   * Set by a `bones` block's `ratio` line; the block's authored parts
   * (bonePrims above) override derivation per bone on top of it.
   */
  boneRatio?: number;
}

/** A resolved primitive in rest space. */
export interface Primitive {
  a: Vec3;
  b: Vec3;
  /** Carried from PrimDef.bone through mirror/placement, so CONCRETE (`thigh.l`). */
  bone?: string;
  /** Carried from PrimDef.src through mirror/placement — see there. */
  src?: number;
  /**
   * This primitive is one of the TWO copies `expandMirror` made from a single
   * authored line — either a `mirror` pair on a bilateral bone or a
   * `mirrorOffset` pair on one bone. Set by `expandMirror`, carried by
   * `placePrims`; absent means the line placed exactly one primitive.
   *
   * IT IS A CONSTRAINT ON WHAT MAY BE WRITTEN BACK, not a decoration. The two
   * copies share one source number and the mirror NEGATES its x, so anything
   * measured on one copy and fed back to the line is applied ANTI-symmetrically
   * in x. See `fitPrims`, which drops the x component of its offset suggestion
   * for exactly this reason.
   */
  mirrored?: boolean;
  radius: number;
  /** Radius at `b`. Absent means untapered — see PrimDef.radiusB. */
  radiusB?: number;
  scale: Vec3;
  blendK: number;
  /** Absent means `round`. See PrimDef.blendProfile. */
  blendProfile?: 'round' | 'chamfer';
  limb: LimbId;
  cluster: number;
  /**
   * Displacement of the quadratic Bezier CONTROL point from the MIDPOINT of
   * the primitive's two endpoints, in world axes. Absent means straight — a
   * plain capsule/round cone, bit-identical to every primitive authored
   * before bends existed (the zombie pin demands it). See PrimDef.bend for
   * why this is a displacement rather than a resolved point: it survives
   * rigging and translation untouched because it is defined against the
   * midpoint of endpoints that DO move.
   */
  bend?: Vec3;
  /**
   * Absent means 'add'. Optional rather than required so the many existing
   * test fixtures that build Primitive literals keep compiling.
   * 'bone' is a second material strictly INSIDE the flesh: skipped by both the
   * additive fold and the carve pass, folded as a hard min after wounds are
   * carved, so it appears only where a wound has reached it. 'organ' is soft
   * viscera on the same array and the same terms — see W_ORGAN in pack.ts.
   */
  op?: 'add' | 'sub' | 'groove' | 'bone' | 'organ';
  /** Groove depth and width, in metres. Only read when `op` is 'groove'. */
  grooveDepth?: number;
  grooveWidth?: number;
  /**
   * Severed mid-limb but never removed — the smooth-min fold order is sacred,
   * so a distal prim goes DEAD instead: packBody writes primScale.w = 2 and
   * every field (shader add fold, carve pass, CPU mirror) skips it. Absent
   * means alive.
   */
  dead?: boolean;
  /**
   * Per-prim ORIENTATION (motion-polish task 3): the quaternion that carries
   * the prim's local frame into world space. Absent means identity — almost
   * every prim is identity; applyRig sets it to the head's rigid rotation on
   * skull-owned prims so the anisotropically scaled face ellipsoids (brow,
   * nose, jaw, cranium) rotate WITH the head instead of staying world-aligned
   * (the detached-visor bug). sdPrim/sdPrimitive rotate the sample point into
   * the prim's local frame by the CONJUGATE about the prim midpoint before
   * the scale-divide. Optional so fixtures compile — same pattern as `dead`.
   */
  orient?: Quat;
  /**
   * True when `orient` was ADDED by applyRig to keep a turned body's
   * anisotropic shape aligned with its heading (3e9850e3), on a prim whose
   * rest pose has no orient. It shapes the field only: wound frames
   * (damage.ts `frame`) must ignore it, or a wound stamped in the posed orient
   * basis is read back on the rest prim in the axis basis and lands elsewhere
   * (a centre-chest slug resolved at the neck root and decapitated, 2026-09-22).
   */
  poseOrient?: boolean;
  /** The rig's REST-to-POSED rotation of the bone this prim rides rigidly (`rigid` prims; rig-bind applyRig). Packed into
   *  ROW_PRIM_FRAME so the residual layer (gargoyle-hd) maps a posed point back to rest with the bone's FULL frame:
   *  restPoint's per-prim swing differs between two prims on one bone, which tore the residual at every flip. */
  skinQuat?: Quat;
  /** A JOINT-SPANNING prim's second frame: skinQuat is endpoint A's bone, this is endpoint B's (rig-bind EndpointBind.frame).
   *  The residual's rest point blends the two along the capsule (ROW_PRIM_FRAME_B; restPointSkin). */
  skinQuatB?: Quat;
  /** See PrimDef.color. Carried through mirror, resolve and the rig untouched. */
  color?: Vec3;
  /** See PrimDef.gloss. */
  gloss?: number;
  /** See PrimDef.glow. Carried through mirror, resolve and the rig untouched. */
  glow?: number;
  /** See PrimDef.shroud. Carried through mirror, resolve and the rig untouched. */
  shroud?: number;
  /** See PrimDef.metal. Carried through mirror, resolve and the rig untouched. */
  metal?: boolean;
  /** Rigid-segment id for inside-flesh prims (bones/organs), assigned by
   *  applyRig; pack groups bone rows by it. CPU-only — never a GPU row. */
  boneSegment?: number;
  /** See PrimDef.core. */
  core?: boolean;
  /** See PrimDef.rigid. */
  rigid?: boolean;
  /** See PrimDef.skinned. */
  skinned?: boolean;
  /**
   * Set by placePrims: the prim lies wholly past the tail of a LEAF bone (from/at > 1 on a bone nothing hangs off),
   * i.e. it is part of what hangs off the limb's end -- the zombie's hand on its forearm (2026-11-22). cutChains
   * cuts no joint past the first one, so such a hand severs as one piece and a finger wound cannot split it.
   */
  extremity?: boolean;
  /** See PrimDef.when. */
  when?: 'alive' | 'dead';
  /** See PrimDef.lod. */
  lod?: 'near' | 'far';
  /** See PrimDef.morphs. Carried through mirror and resolve; applyRig reads it, packBody never does. */
  morphs?: readonly PrimMorph[];
  /** See PrimDef.shell. Carried through mirror, resolve and the rig untouched. */
  shell?: ShellParams;
  /** See PrimDef.box. Carried through mirror, resolve and the rig untouched. */
  box?: BoxParams;
  /** See PrimDef.strand. Carried through mirror, resolve and the rig
   *  untouched — all four parameters are scalars in the prim's own frame. */
  strand?: StrandParams;
}

export interface ClusterInfo {
  id: number;
  limb: LimbId;
  /** Index of the first primitive of this cluster in `BuiltBody.prims`. */
  start: number;
  count: number;
  center: Vec3;
  radius: number;
  alive: boolean;
}

export interface ResolvedBone {
  head: Vec3;
  tail: Vec3;
  /** Carried from BoneDef.jawHinge (the `jaw` bone only). */
  jawHinge?: number;
}

export interface BuiltBody {
  /** Sorted by cluster id. Never reorder — see the fold-order constraint. */
  prims: Primitive[];
  clusters: ClusterInfo[];
  bones: Map<string, ResolvedBone>;
  /**
   * Bone primitives — a SECOND material strictly inside the flesh, kept OUT
   * of `prims` on purpose. (Named `bonePrims` rather than the spec prose's
   * `bones` because BuiltBody.bones is TAKEN — it is the rig skeleton map
   * above, and every character test pins pose against it.)
   *
   * About twenty modules walk `prims` and filter on `op`, and only four of
   * them would ever want bone: rig-bind (pose it), pack (upload it), sever
   * (drop it with its limb) and validate (contain it). Keeping bone here
   * makes the other sixteen correct by construction rather than by fifteen
   * remembered filters. An earlier design put bone in `prims` and silently
   * inflated the shadow hull, rendered bone as flesh inside gibs, and broke
   * severDistal's positional slice.
   *
   * Each carries `cluster`, naming the flesh cluster it belongs to, so
   * severing drops it with its limb (packBody skips bones whose cluster is
   * not alive).
   */
  bonePrims: Primitive[];
  /** The head split for this pose (validate.ts Body.split; head-split.ts). Only a POSED body ever carries one: the
   *  actor's split hook sets it after applyRig (game-actor.ts setHeadSplit). */
  split?: SplitWarp | null;
}
