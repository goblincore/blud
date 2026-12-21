// src/lab/sdf-zombie/gait/profile.ts
//
// Define the default shamble, tuning units, optional profile fields and blending rules.

import type { Vec3 } from '../types';
import { blendCurves, type GaitCurves } from '../gait-curves';

/** The authored arm styles — see GAIT_TUNING.armStyle. 'foreleg' is a
 *  QUADRUPED's front pair: the arms are walked exactly like the legs (lift,
 *  reach, plant, push) on the hind leg's clock shifted by the profile's
 *  `forePhase`, and motion.ts plants the paw (the hand joint) like a foot. */
export type ArmStyle = 'swing' | 'reach' | 'carry' | 'foreleg';

/** A GAIT PROFILE — every knob of one way of walking. The zombie's numbers
 *  are `SHAMBLE` (=== GAIT_TUNING, the historical name, kept for every
 *  caller and test that reads it). Other characters get their own.
 * All gait frequencies and amplitudes in one place — the "motion DNA".
 *  Frequencies are per-stride ratios of the master stride clock so sway/bob
 *  never beat against the steps. */
export const GAIT_TUNING = {
  /** Profile name, for readouts. */
  name: 'shamble',
  /** Stride cycles per second — the master clock. Low on purpose (shamble). */
  strideFreq: 1.05,
  /** Hip-sway cycles per stride (0.5 = one sway per stride cycle). */
  swayPerStride: 0.5,
  /** Root-bob beats per stride (2 = one dip per footfall). */
  bobPerStride: 2,
  /** Fraction of a stride spent with the foot on the ground. */
  stanceDuty: 0.62,
  /** Max foot forward reach during swing (m). */
  strideLen: 0.32,
  /** Max foot lift during swing (m). */
  footLift: 0.16,
  /** Foot push-back while planted (m) — the shamble drag. */
  footPush: 0.10,
  /** Knee forward bow during swing (m) — the knee's offset OFF the
   *  hip→ankle line, always toward +z (forward): knees never bend backward
   *  (the "cow standing up" look, owner playtest). */
  kneeBend: 0.09,
  /** Fraction of the foot's forward swing the knee tracks. At full reach
   *  the leg is near-straight, so the knee must ride most of the way to the
   *  foot for the bow (kneeBend) to land on the FORWARD side of the
   *  hip→ankle line — a fixed offset sits BEHIND the line once the foot is
   *  out front (motion-polish task 5). */
  kneeTrack: 0.5,
  /** Knee lift during swing (m). */
  kneeLift: 0.02,
  /** Lateral hip sway amplitude (m). */
  swayAmp: 0.05,
  /** Shoulder counter-rotation as a fraction of hip sway. */
  shoulderSway: 0.55,
  /** Root bob amplitude (m). */
  bobAmp: 0.035,
  /** Forward rock at each footfall (m). */
  rockAmp: 0.02,
  /** Arm swing amplitude (m) — hands opposite the ipsilateral leg. */
  armSwing: 0.09,
  /** Elbow flex during the arm swing (m). */
  elbowFlex: 0.04,
  /** The authored arm style — the wiring may override per body. 'swing' is
   *  the natural counter-swing; 'reach' is the classic zombie mummy-arms
   *  (both arms raised toward the heading, slight bob/sway). Default reach:
   *  it is a zombie. */
  armStyle: 'reach' as ArmStyle,
  /** Forward pitch of the whole upper body about the hips (degrees). The
   *  motion layer rotates every joint above the hips by this — a rotation
   *  of targets, never a displacement (the reach-pose lesson). */
  torsoLean: 0,
  /** Reach style: shoulder pivot pitch (rad) — 0 is the authored hang,
   *  π/2 is straight at the horizon. The reach pose is a ROTATION about the
   *  shoulder anchor, never an additive displacement (see GaitPose.reach):
   *  displacing the elbow/hand rest targets shortens both arm segments, the
   *  verlet length constraints win against the soft rest pull, and the
   *  shoulder ball gets dragged out of the torso (owner playtest). ~1.42 rad
   *  reproduces the old pose's hand placement with the chain rigid. */
  reachPitch: 1.42,
  /** Reach style: forearm droop relative to the upper arm (rad) — the arm
   *  reads as a shallow ramp toward the prey, not a locked straight bar. */
  reachElbowDrop: 0.22,
  /** Reach style: shoulder lift (m) — the whole arm rides up a touch. */
  reachShoulderUp: 0.03,
  /** Reach style: vertical bob riding the footfall beat (m). */
  reachBobAmp: 0.035,
  /** Reach style: lateral sway riding the hip-sway beat (m). */
  reachSwayAmp: 0.025,
  /** Reach style: each arm's swing about its reach (rad) as the body walks, forward as the leg on its side goes back
   *  (motion.ts scales it by the walk's blend, so a body standing still holds its reach). 0, every gait before the
   *  imp's: the arms hold still in the reach. */
  reachSwing: 0,
  /** Head counter-bob as a fraction of the root bob. */
  headBob: 0.5,
  /** Scale on the sideways sway of everything ABOVE the hips (spine, chest, clavicles, neck, head), 0..1, default 1 (every
   *  older profile). The hips keep their full sway, so the legs and pelvis keep their life while the upper body stays
   *  steadier. Added 2026-10-02 (owner on the goblin: "his head leans a bit too much to the side"): measured in the lab
   *  by the ear-line, the goblin's head rolled +-9.5 degrees in the walk and +-11 in the run, it was zero with the sway
   *  at zero and proportional to it, and making the head follow the chest rigidly changed nothing, so the roll rides
   *  the upper body's own lateral movement, not the head's offset from the chest. */
  upperSway: 1,
  /** Seeded per-side asymmetry magnitude — the claymation "hand-posed" jitter. */
  asymJitter: 0.18,
  /** Missing-arm shoulder droop (m). */
  missingArmDrop: 0.07,
  /** Surviving-arm swing boost when the other arm is missing. */
  missingArmSwingBoost: 1.35,
  /** Wounded-arm swing scale (m). */
  woundedArmSwingScale: 0.6,
  /** Wounded-leg swing scale (foot lifts/reaches less). */
  woundedSwingScale: 0.5,
  /** How much a wounded leg's stance shortens (fraction of the stride). */
  woundedStanceShorten: 0.06,
  /** Wounded-side hip drop (m) — the limping lean. */
  woundedHipDrop: 0.03,
  /** Hop state: stride-frequency multiplier. */
  hopFreqScale: 1.5,
  /** Hop state: root-bob amplitude multiplier. */
  hopBobScale: 1.7,
  /** Hop state: surviving-leg swing multiplier. */
  hopSwingScale: 1.25,
  /** Hop state: lateral sway shrink (hopping stays narrow). */
  hopSwayScale: 0.6,
  /** Hop state: both arms raise this much (m). */
  hopArmsUp: 0.06,
  /** Hop state: lean toward the missing leg (m). */
  hopLean: 0.025,
  /** Damage: root bob shrinks by up to this fraction. */
  damageBobScale: 0.55,
  /** Damage: lateral sway grows by up to this fraction. */
  damageSwayBoost: 0.8,
  /** Damage: foot lift shrinks by up to this fraction — feet drag. */
  damageLiftScale: 0.6,
  /** Damage: forward-back lurch amplitude (m). */
  damageLurchAmp: 0.06,
  /** Damage: lurch wobble frequency (Hz). */
  damageLurchFreq: 0.7,
} as const;

export type GaitProfile = {
  -readonly [K in keyof typeof GAIT_TUNING]: (typeof GAIT_TUNING)[K] extends number ? number
    : (typeof GAIT_TUNING)[K] extends string ? string : (typeof GAIT_TUNING)[K];
} & {
  armStyle: ArmStyle; curves?: GaitCurves;
  /** 'foreleg' only: how far (fraction of a stride) each front leg's clock
   *  LAGS the hind leg on its own side. 0.25 is a dog's walk (lateral
   *  sequence: LH, LF, RH, RF, each a quarter apart), 0.5 a trot (diagonal
   *  pairs land together), 0 a pace. Default 0.25. */
  forePhase?: number;
  /** Where the swing LANDS, as a fraction of strideLen ahead of the rest
   *  position (0..1). Absent/0 = the shamble's sin(pi u) arc, which sets the
   *  foot down exactly under the hip, so every stance spends its whole
   *  travel BEHIND the hip. A quadruped's front leg is near-vertical with
   *  little slack, so it must land ahead or the stance overstretches it:
   *  the arc becomes (1 - a) sin(pi u) + a sin(pi u / 2). */
  landAhead?: number;
  /** A HUNG MASS on the `hem` pendulum (the gibbet's sac): the swing (m) its
   *  free end is driven through — sideways, a third of a stride behind the
   *  body's sway; fore-aft and a drop on every footfall. It keeps swaying
   *  (at motion.ts's HEM_IDLE share) while the body stands. Absent/0: the
   *  hem only bobs and the Verlet lag is all the motion it gets (the cultist's
   *  robe), which on a steady walk is ~1.5 cm and reads as rigid. */
  hemSwing?: number;
  /** 'foreleg' only: the elbow's BACKWARD bow during the swing (m). A dog's
   *  elbow points back, so the front leg folds the opposite way to the
   *  knee's forward bow (kneeBend). Default: kneeBend. */
  elbowBow?: number;
  /** 'foreleg' only: the elbow's IK pole for a planted paw, body-local, for the LEFT arm (+x; the right mirrors x).
   *  Default [0, 0, -1], a dog's elbow pointing back. A crawler hauling itself on its arms (the gutcrawler) points
   *  its elbows UP and OUT, above the shoulders, like a man pulling himself along a floor. */
  elbowPole?: Vec3;
  /** The hind legs' knee IK pole for a planted foot, body-local, for the LEFT leg (+x; the right mirrors x). Default:
   *  the body's forward, the knee bowing ahead as on every biped. A spider (the cerebrax) carries its knees HIGH
   *  above the body and out to the side, so it poles them up and out. */
  kneePole?: Vec3;
  /** 'foreleg' only: the CHEST ROLL (m). The shoulder over the planted paw drops and the reaching one rises, and the
   *  chest shifts toward the planted arm by half as much: the body's weight rolls onto the arm that is hauling it.
   *  Tied to each paw's own stance clock, deepest at mid-stance. Absent/0: no roll (the quadrupeds). */
  crawlRoll?: number;
  /** 'foreleg' only: the BODY WAVE (m), a lizard's lateral undulation run off the paws' clock. The chest swings
   *  toward the hauling arm, the hips the other way a beat later, and the tail (hem -> hem2 -> hem3) whips after
   *  them with growing swing and lag: a wave running from the shoulders out to the tail tip. Absent/0: none. */
  undulate?: number;
};

export const SHAMBLE: GaitProfile = GAIT_TUNING as unknown as GaitProfile;

/** Lerp every numeric knob; strings (name, armStyle) snap at w = 0.5 so the
 *  hands never hover between two grips. */
export function blendProfiles(a: GaitProfile, b: GaitProfile, w: number): GaitProfile {
  const t = w < 0 ? 0 : w > 1 ? 1 : w;
  if (t === 0) return a;
  if (t === 1) return b;
  const out = { ...(t < 0.5 ? a : b) } as Record<string, unknown>;
  for (const k of Object.keys(a) as (keyof GaitProfile)[]) {
    const av = a[k], bv = b[k];
    if (typeof av === 'number' && typeof bv === 'number') out[k] = av + (bv - av) * t;
  }
  if (a.curves && b.curves) out.curves = blendCurves(a.curves, b.curves, t);
  else out.curves = (t < 0.5 ? a : b).curves;
  return out as GaitProfile;
}
