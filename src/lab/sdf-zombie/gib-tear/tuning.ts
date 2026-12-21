// src/lab/sdf-zombie/gib-tear/tuning.ts
//
// Set the rupture timing, separation, deformation, head attachment and spin defaults.

/** Per-actor settings applied by ZombieActor.setTearTuning. */
export interface TearTuning {
  /** Seconds until release. The game applies the switch timing or the explicit gibtear setting. */
  sec: number;
  /** Peak displacement, metres, of the flesh at the surface facing the blast. */
  amplitudeM: number;
  /** Distance over which the displacement decays, metres: e^{-d/falloff}. */
  falloffM: number;
  /** Shudder rate. The window is ~0.2 s, so a few cycles read as a shudder;
   *  much more than that reads as a buzz. */
  jiggleHz: number;
  /** Shudder depth as a fraction of the displacement. Under 1 so the push is
   *  never inward: the flesh is driven OUT from the blast and wobbles on the
   *  way, it does not pump. */
  jiggleAmp: number;
  /**
   * Extra separation of two neighbours along their own cut, metres. This is
   * what makes a SEAM rather than a translation: two pieces at nearly the same
   * distance from the blast would otherwise move almost identically and stay
   * welded. Reference scale: the cut overhang is a blend radius, a few mm.
   */
  seamM: number;
  /**
   * Fraction of the flesh push a BONE region follows, 0..1. Below 1 the
   * skeleton lags the meat and is exposed in the opening gaps — that lag, not
   * a separate reveal timer, is the rib exposure.
   */
  boneLag: number;
  /** Displacement scale for the head region's OWN blast push — the residual
   *  recoil it keeps after `headFollow`. This is no longer the head's whole
   *  motion: the head is attached to the upper torso (owner report 2026-09-16),
   *  so damping it to a third while the chest got a full push plus a 0.3 m peel
   *  let the chest rise INTO the head and read as a swollen head. See
   *  `headFollow`. */
  headDamp: number;
  /**
   * HEAD ATTACHMENT (owner report 2026-09-16). Fraction of the upper torso's
   * (chest) region offset the head RIDES while the neck is still attached,
   * 0..1. At 1 the head is rigidly carried by the upper body's recoil and
   * cranial displacement, so no blast direction can leave it behind under a
   * chest that is peeling toward it; below 1 a little of the head's own damped
   * push survives. The relative head/chest motion is then the neck gap below,
   * NOT an independent damped lag.
   */
  headFollow: number;
  /**
   * NECK SEPARATION, metres. While attached, the head opens this far from the
   * upper torso ALONG THE BODY'S OWN AXIS on the same sharp seam ramp, so the
   * neck visibly parts ahead of the blast push. It is a guaranteed MINIMUM
   * separation at full falloff, not an addition on top of whatever the chest's
   * peel happens to do — the defect this task fixes is exactly the chest
   * out-travelling the head.
   */
  neckGapM: number;
  /**
   * ROOT RECOIL, metres. The blast JOLTS the whole body away from the epicentre
   * over the window: every region takes this uniform displacement along the
   * body's own direction away from the blast. Uniform on purpose — it adds no
   * relative motion, so it is the owner's "clear recoil" without turning the
   * tear back into the inflation the seam ramp exists to prevent. It does not
   * relax back to the pose; the released pieces spawn from where the body was
   * last drawn.
   */
  recoilM: number;
  /**
   * NON-RIGID SLOUGH (2026-09-16 — replaces the owner-rejected FLESH PEEL).
   *
   * The previous pass lifted the chest band along the body's own cranial axis
   * as a rigid translation. The owner rejected it: the chest rose into the head
   * and read as a swollen head, and the flesh otherwise slid as whole regions.
   * The rupture now deforms the FLESH ENDPOINTS themselves — every endpoint is
   * displaced away from the blast and downward by its own blast-distance
   * weight, so capsules stretch and thin and the silhouette changes SHAPE.
   *
   * `sloughOutM` is the peak horizontal (radial-from-blast) displacement of an
   * endpoint at the epicentre; `sloughSagM` the world-downward drop; both decay
   * with distance at `sloughFalloffM` metres.
   */
  sloughOutM: number;
  /** Peak world-downward drop of an endpoint at full slough, metres. */
  sloughSagM: number;
  /** Distance over which an endpoint's slough decays, metres: e^{-d/falloff}. */
  sloughFalloffM: number;
  /**
   * How far a PRIM is drawn out along the pull, metres at full slough. This is
   * the within-prim half of the non-rigid change: a capsule whose two ends are
   * driven differently stretches (its radius then thins below), and a point
   * blob — the torso is mostly spheres — is pulled into a short strand along
   * the pull instead of just sliding as an unchanged ball. Bounded so the body
   * draws out rather than becoming spaghetti.
   */
  sloughStretchM: number;
  /**
   * FRONT-DEPENDENT TIMING, 0..1. An endpoint far from the blast waits this
   * fraction of the window before it starts, so the slough travels outward
   * through the flesh instead of all of it moving on the same frame. The
   * nearest endpoint (exposure 1) starts at 0.
   */
  sloughLead: number;
  /**
   * Bounded thinning, 0..1. A stretched prim's radius scales as
   * 1/sqrt(stretch), never below (1 - sloughThinK) of its rest radius, so the
   * flesh draws out into a strand instead of a balloon or a needle.
   */
  sloughThinK: number;
  /** Fraction of the slough the HEAD region keeps, 0..1. Low, so the face and
   *  skull stay a recognizable shape while the body comes apart. */
  sloughHeadKeep: number;
  /** Fraction of the slough a BONE region keeps, 0..1. Low, so the skeleton
   *  stays near the pose and the flesh pulls OFF it — that gap is the rib
   *  exposure, same principle as `boneLag`. */
  sloughBoneKeep: number;
  /**
   * How strongly the planner's `peel` flag scales a region's slough. The
   * ribcage-bearing chest band (`peel = 1`) sloughs hardest and the
   * abdomen/pelvis (`peel = -0.7`) least, which opens the cage WITHOUT the
   * rejected rigid cranial lift. 0 disables the weighting.
   */
  peelSloughK: number;
  /**
   * PEAK ANGULAR SPEED, rad/s, the blast imparts to a region at the body's
   * surface. The rotation is LINEAR in age (a constant angular velocity, which
   * is what an impulsive torque produces), so the region is already turning at
   * this rate on the last pre-release frame and the live chunk keeps turning at
   * the same rate: orientation AND its derivative are continuous across the
   * hand-off, and there is no second angular kick. Owner correction 2026-09-16:
   * before this the regions only TRANSLATED and every piece stood upright, so
   * the breakup read as an exploded assembly diagram.
   */
  spinRadPerSec: number;
  /** How far a region's spin axis leans from the blast's own radial-plane
   *  tumble axis toward a stable per-region seeded axis, 0..1. 0 is every
   *  region spinning about the same kind of axis (a synchronous blender); 1 is
   *  unrelated axes (noise). ~0.5 reads as one blast acting on distinct pieces. */
  spinCoherence: number;
  /** Spin scale for a released BONE region. Below 1 the skeleton keeps some of
   *  its upright read — the same lag that exposes the ribs — instead of
   *  tumbling like meat. */
  boneSpin: number;
  /** Spin scale for the head region, so the face stays recognizable. */
  headSpin: number;
  /**
   * THE BODY MAY STILL MOVE DURING THE WINDOW (gib-switch.ts `beat`, 2026-10-29): the doomed body takes the
   * survivor's blast reaction (root knock + stagger lurch), so its posed prims travel away from where the plan
   * was cut. True pivots each region's spin about its origin CARRIED WITH THE POSE (`regionDrift`), and the
   * frame reports that drift so the release spawns the pieces about the same pivots (no pop). Absent/false: the
   * plan's own origins, the old window exactly.
   */
  followPose?: boolean;
}

export const TEAR_TUNING: TearTuning = {
  sec: 0.2,
  // The rigid region push is now a MINORITY of the motion: the non-rigid slough
  // below carries the visible change. Keeping a little rigid travel preserves
  // the seam-opening the cuts need and the piece-level separation the release
  // spawns at; the flesh's stretch/slough is what makes it read as tearing.
  amplitudeM: 0.045,
  falloffM: 0.8,
  jiggleHz: 22,
  jiggleAmp: 0.35,
  // At 0.05 m the blast push hid the gap. At 0.09 m the chest and
  // abdomen visibly separate by about 67 ms in a 200 ms window.
  seamM: 0.09,
  // 0.15, down from 0.3: the cage must stay near the body's own pose while the
  // meat leaves, or it rides out with the chest.
  boneLag: 0.15,
  // 0.3 is the head's own residual recoil ONLY; the head's motion is dominated
  // by `headFollow` below (see the owner report).
  headDamp: 0.3,
  // HEAD ATTACHMENT (2026-09-16 playtest follow-up task 4). 0.85 keeps a trace
  // of the head's own recoil while making it ride the upper torso's travel;
  // `neckGapM` then guarantees the joint opens by at least 7 cm along the body
  // axis, so the chest can never peel up into the head. See the fields' docs.
  headFollow: 0.85,
  neckGapM: 0.07,
  // ROOT RECOIL (2026-09-16 task 4). A bounded whole-body jolt away from the
  // epicentre; uniform, so it is pure recoil and opens no seam of its own.
  recoilM: 0.05,
  // ——— NON-RIGID SLOUGH (2026-09-16, replaces the rejected chest peel) ——————
  // The owner's report: the body slid apart as rigid regions (an exploded
  // assembly diagram) and the chest's 0.3 m cranial peel rose into the head.
  // These values make the flesh itself move: endpoints near the blast are
  // driven outward and down, far ones start later, and the pull is strong
  // enough to change the silhouette while staying under the cap where a prim
  // would read as taffy. `?tearslough=0` restores rigid-only motion as the A/B.
  sloughOutM: 0.15,
  sloughSagM: 0.11,
  sloughFalloffM: 0.7,
  sloughStretchM: 0.08,
  sloughLead: 0.55,
  sloughThinK: 0.45,
  // The head keeps just over a tenth: enough that the neck stretches, far too
  // little to pull the face out of shape.
  sloughHeadKeep: 0.12,
  // 0.06: the cage stays essentially where the body stood, so the meat leaves
  // it behind. This is the rib reveal, and it is why `boneLag` exists too.
  sloughBoneKeep: 0.06,
  // The chest band sloughs 1.4x, the abdomen/pelvis 0.72x — the same
  // ribcage-band weighting `splitTorso` tags, but as a shape change rather than
  // the rejected rigid lift.
  peelSloughK: 0.4,
  // TASK-4 (2026-09-16). Owner: "when the zombie begins coming apart all pieces
  // remain upright/parallel, like an exploded assembly diagram. The pieces
  // should already be rotated into different angles and have angular velocity."
  // At 0.2 s a 3.2 rad/s peak gives a ~37 deg final tilt on a surface region
  // (more on a small piece, less on the lagging skeleton and the head), reached
  // linearly so the rate carries into flight unchanged. See ruptureSpins.
  spinRadPerSec: 3.2,
  // Half blast-coherent, half region-seeded: a blast turning every piece about
  // the same axis reads as a machine; fully independent axes read as noise.
  spinCoherence: 0.5,
  boneSpin: 0.5,
  headSpin: 0.3,
};
