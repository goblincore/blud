// src/lab/sdf-zombie/webgpu/dream-motion.ts
//
// Snapshot posed body regions for the dream renderer and map them back to the same actor at capture.

import { windlassKitHead, type WindlassBody } from '../windlass';
import { MAX_WOUNDS, woundDirToWorld, woundWorldPos, type Wound } from '../damage';
import { REGION_MARGIN, type SplitWarp } from '../head-split';
import type { Primitive } from '../types';
import { segmentQuat } from '../rig-frames';
import { jointForBoneEnd } from '../gait/joints';
import type { Vec3, ClusterInfo, ResolvedBone } from '../types';
import { add, cross, len, scale, sub, qFromAxisAngle, qMul, qRotate, type Quat } from '../vec';

// Region axis.w is shared by the motion packer and projection shader.
// Reserve a separate value from the Iris pupil mask (1.25).
export const IRON_NECK_KIND = 1.125;
export const MAX_ACTORS = 10;
export const MAX_REGIONS = MAX_ACTORS * 10;
// Two matrices, blend/count/clip, then four vec4s per region. See Frame in dream.wgsl.ts.
// Each region indexes its actor's live wounds. Only the current pose supplies
// these, so replaying an archived look never restores the old actor's injuries.
export const WOUND_RANGES = 36 + MAX_REGIONS * 16;
export const WOUND_DATA = WOUND_RANGES + MAX_REGIONS * 4;
export const MAX_DREAM_WOUNDS = MAX_ACTORS * MAX_WOUNDS;
export const LIGHT_DATA = WOUND_DATA + MAX_DREAM_WOUNDS * 8;
export const CURVE_DATA = LIGHT_DATA + 16; // spot position, axis, color, gate/cone/range
export const SOURCE_EYE = CURVE_DATA + 12; // curve, trim, blood gain + vec4 alignment
export const FACE_RECT = SOURCE_EYE + 4;
export const EYE_RECT = FACE_RECT + 4;
export const EXPRESSION = EYE_RECT + 4;
export const MOUTH = EXPRESSION + 4;
export const EYE_CENTERS = MOUTH + 4;
export const SOLDIER_SKIN = EYE_CENTERS + 4;
export const PORTRAIT_FLOATS = SOLDIER_SKIN + 4 - EYE_RECT;
export const JAWS = EYE_RECT + MAX_ACTORS * PORTRAIT_FLOATS;
export const SPLITS = JAWS + 8 * MAX_ACTORS;
export const SPLIT_FLOATS = 20; // hinge, plane, up + region, two inverse rotations
export const PUPILS = SPLITS + SPLIT_FLOATS * MAX_ACTORS;
export const FRAME_FLOATS = PUPILS + 8 * MAX_ACTORS;

// Loose jaw on the shamble, stretch on the lunge, snap at contact.
// All offsets are fractions of a head crop and leave the original gape intact at rest.
export function zombieJaw(phase: number, blend: number, swing: number | null) {
  const stride = phase * 2*Math.PI;
  const pulse = (peak: number, width: number) => {
    if (swing === null) return 0;
    const x = Math.max(0,1-Math.abs(swing-peak)/width);
    return x*x*(3-2*x);
  };
  const lunge = pulse(.40,.39);
  const snap = pulse(.61,.18);
  const sway = Math.sin(stride-.45);
  const walk = blend * (1-lunge);
  return {
    drop: walk * (.006+.013*Math.sin(2*stride-.9)+.004*sway) + .047*lunge-.021*snap,
    drift: .012*walk*sway + .009*lunge,
    curl: lunge,
  };
}

interface DreamWound { center: Vec3; halfAxis?: Vec3; radius: number; crater?: number; plain?: boolean }

/** `flapped`: wounds whose torn flesh stands outside the hole (crowns, flail tears, stumps and ripped wounds). The paint keeps
 *  clear of those. Round any other hole the surface is whole skin, and the paint must run to its edge: the body under
 *  it is pale, and a wide clearing showed as a white ring round every pellet hole. */
export function poseWounds(prims: Primitive[], wounds: readonly Wound[], yaw: number,
  flapped: (w: Wound, part: string | undefined) => boolean = () => false): DreamWound[] {
  const masks: DreamWound[] = [];
  for (const wound of wounds.slice(-MAX_WOUNDS)) {
    if (!prims[wound.primIdx] || wound.radius <= 0) continue;
    const center = woundWorldPos(prims, wound, yaw);
    // On a blade wound radius means half-length. Keep the paint alongside
    // the slot instead of exposing a disk as wide as the whole slash.
    if (wound.shape === 'cut' && wound.cutDir) {
      const halfAxis = scale(woundDirToWorld(prims, wound, wound.cutDir, yaw), wound.radius);
      masks.push({ center, halfAxis, radius: (wound.kerf ?? 0) + 0.012 });
    } else {
      const plain = !wound.crown && !wound.tear && !wound.injuryIgnored && !flapped(wound, prims[wound.primIdx]?.limb);
      // Leave room for the splash round's flared lip and the wet edge.
      masks.push({ center, plain, crater: wound.radius, radius: wound.radius * (wound.crown ? 1.4 : 1.08) + 0.005 });
    }
  }
  return masks;
}

export interface DreamActor {
  id: number;
  zombie?: boolean;
  soldier?: boolean;
  // First-generation saves store true. Preserve that rig on recapture.
  mauler?: boolean | 'iron' | WindlassBody;
  husk?: boolean;
  ironNeck?: boolean;
  // Present only on Iris rolls made with the pupil-only mask.
  pupil?: Vec3;
  redEyes?: boolean;
  jaw?: ReturnType<typeof zombieJaw>;
  expression?: { fire: number; hit: number; squint: number };
  mouth?: [number, number, number, number];
  /** Hand-fitted landmarks in portrait UVs. Eyes are image left then right. */
  landmarks?: {
    eyes: [number, number, number, number];
    mouth?: [number, number, number, number];
  };
  /** Saved portrait material. The exposed jaw keeps its own teeth at rest. */
  decayed?: boolean;
  exposedTeeth?: boolean;
  /** Portrait already carries its own pallor and flesh tones. */
  preserveFaceTone?: boolean;
  armDetail?: boolean;
  staples?: boolean;
  armSeed?: number;
  /** Normalized head crop for both soldier expressions and zombie jaws. */
  eyeRect?: [number, number, number, number];
  wounds?: DreamWound[];
  split?: SplitWarp;
  articulated?: boolean;
  regions: { bone?: string; halfAxis?: Vec3; limb: ClusterInfo['limb']; center: Vec3; radius: number; orientation: Quat }[];
}

export function snapshotActor(id: number, clusters: readonly ClusterInfo[], yaw: number, head: Quat | null): DreamActor {
  const body = qFromAxisAngle([0, 1, 0], yaw);
  // The simulation updates pose arrays in place during inference.
  return { id, regions: clusters.filter(c => c.alive).map(c => ({
    limb: c.limb, center: [...c.center], radius: c.radius + 0.025,
    orientation: c.limb === 'head' && head ? [...head] : body,
  })) };
}

// One transform per long bone keeps the paint attached across bent elbows
// and knees. Ten regions still fit in the high nibble of a saved sample.
const chains = {
  armL: ['upperArm.l', 'foreArm.l'], armR: ['upperArm.r', 'foreArm.r'],
  legL: ['thigh.l', 'shin.l'], legR: ['thigh.r', 'shin.r'],
};

export function poseDreamLimbs(actor: DreamActor, bones: ReadonlyMap<string, ResolvedBone>,
                                joints: { names: readonly string[]; points: Vec3[] }, yaw: number) {
  const regions: DreamActor['regions'] = [];
  for (const part of actor.regions) {
    const limb = part.limb;
    if (limb === 'head' || limb === 'torso') {
      // Broad culling spheres swallow the soldier's shoulders. Tighten the
      // projection around the skull and use a vertical capsule for the trunk.
      if (actor.mauler) {
        // Keep the shoulder caps out of the mouth crop.
        regions.push({ ...part, radius: limb === 'head' ? .42 : .56 });
      } else if (!actor.soldier) regions.push(part);
      else if (limb === 'head') regions.push({ ...part, radius: .17 });
      else regions.push({ ...part, radius: .225, halfAxis: [0, .245, 0] });
      continue;
    }
    const start = regions.length;
    for (const name of chains[limb]) {
      // The soldier blob uses upperarm/forearm, the zombie uses camel case.
      const bone = bones.has(name) ? name : name.toLowerCase();
      const rest = bones.get(bone);
      const from = joints.points[joints.names.indexOf(jointForBoneEnd(bone, 'head')!)];
      const to = joints.points[joints.names.indexOf(jointForBoneEnd(bone, 'tail')!)];
      if (!rest || !from || !to) continue;
      // Carry the fingers with the forearm instead of clipping the hand at the wrist.
      const tip = actor.soldier && bone.startsWith('forearm')
        ? joints.points[joints.names.indexOf(limb === 'armL' ? 'handTipL' : 'handTipR')] : undefined;
      const axis = sub(to, from);
      const extent = tip ? sub(tip, from) : axis;
      if (len(axis) < 0.001) continue;
      regions.push({ limb, bone, center: scale(add(from, tip ?? to), 0.5), halfAxis: scale(extent, 0.5),
        radius: actor.mauler ? (bone.startsWith('shin') ? .36 : bone.startsWith('upperArm') ? .30 : .24)
          : limb.startsWith('arm') ? (actor.soldier ? 0.135 : 0.105) : bone.startsWith('shin') ? 0.19 : 0.115,
        orientation: segmentQuat(sub(rest.tail, rest.head), axis, yaw) });
    }
    if (regions.length === start) regions.push(part);
  }
  actor.articulated = true;
  actor.regions = regions;
}

export function packMotion(out: Float32Array, current: DreamActor[], captured: DreamActor[], tagParts = false) {
  out.fill(0, EYE_RECT, FRAME_FLOATS);
  let count = 0, woundCount = 0, jaws = 0, splits = 0, pupils = 0;
  for (const actor of current.slice(0, MAX_ACTORS)) {
    const first = woundCount;
    for (const wound of actor.wounds ?? []) {
      if (woundCount - first === MAX_WOUNDS) break;
      const base = WOUND_DATA + 8 * woundCount++;
      out.set(wound.center, base);
      out[base + 3] = wound.radius;
      out.set(wound.halfAxis ?? [0, 0, 0], base + 4);
      // The wide splash edge can reach intact portrait pixels above a chest hit.
      // Keep the actual crater radius separate. Zero preserves the blade mask.
      // Negative marks a plain hole, which the paint meets at the edge.
      out[base + 7] = (wound.crater ?? 0) * (wound.plain ? -1 : 1);
    }
    const slot = captured.findIndex(a => a.id === actor.id);
    const previous = captured[slot];
    const neck = actor.ironNeck && actor.regions[0]?.limb === 'head' && actor.regions[1]?.limb === 'torso';
    const head = actor.soldier ? actor.regions.findIndex(p => p.limb === 'head') : -1;
    const throat = head < 0 ? 0 : -(count + head + 1);
    // Index by captured portrait, independent of draw order or culling.
    const offset = slot * PORTRAIT_FLOATS;
    if (actor.soldier && previous?.soldier) {
      out[offset + SOLDIER_SKIN] = Number(!!previous.decayed);
      out[offset + SOLDIER_SKIN + 1] = Number(!!previous.exposedTeeth);
      out[offset + SOLDIER_SKIN + 2] = Number(!!previous.preserveFaceTone);
    }
    if (head >= 0 && previous?.eyeRect && (actor.redEyes || actor.expression)) {
      out.set(previous.eyeRect, offset + EYE_RECT);
      out.set(previous.landmarks?.eyes ?? [.417, .462, .583, .462], offset + EYE_CENTERS);
      out[offset + EXPRESSION + 3] = Number(!!actor.redEyes);
      if (actor.expression) {
        const { fire, hit, squint } = actor.expression;
        out.set([fire, hit, squint], offset + EXPRESSION);
        out.set(previous.landmarks?.mouth ?? actor.mouth ?? previous.mouth ?? [.5, .65, .012, .06], offset + MOUTH);
      }
    }
    for (const part of actor.regions) {
      const before = previous?.regions.find(p => p.limb === part.limb && p.bone === part.bone);
      const range = WOUND_RANGES + count * 4;
      out[range] = first;
      out[range + 1] = woundCount;
      // Positive selects portrait detail. A negative torso entry points
      // to its own soldier's head (one-based), even after dismemberment.
      out[range + 2] = part.limb === 'torso' ? throat : Number(part.limb === 'head');
      // 1 is a static portrait. Values from 2 index live zombie jaws by
      // instance, since multiple actors may share a captured skin.
      if (part.limb === 'head' && actor.zombie && actor.jaw && before && previous?.eyeRect) {
        const at = JAWS + jaws*8;
        out.set(previous.eyeRect, at);
        out.set([actor.jaw.drop, actor.jaw.drift, actor.jaw.curl], at+4);
        out[range+2] = 2 + jaws++;
      }
      // Split motion belongs to the live instance, even with duplicate
      // portrait IDs. One-based head indices leave zero as the list end.
      if (part.limb === 'head' && actor.split && before) {
        const { h, r, n, d0, a, thetaP, thetaM } = actor.split;
        const at = SPLITS + splits++ * SPLIT_FLOATS;
        out.set([...h, r - REGION_MARGIN, ...n, d0, ...cross(n, a), count + 1], at);
        out.set(qFromAxisAngle(a, -thetaP), at + 12);
        out.set(qFromAxisAngle(a, -thetaM), at + 16);
      }
      // The last component is zero for unpainted limbs, including a reused
      // uniform slot after changing characters. Pre-detail rolls use seed 1.
      // Negative seeds add metal to the forearm without changing its tissue pattern.
      const sign = actor.staples && part.bone?.startsWith('forearm.') ? -1 : 1;
      out[range + 3] = actor.soldier && actor.armDetail && previous?.soldier && before &&
        (part.limb === 'armL' || part.limb === 'armR') ? sign * (previous.armSeed ?? 1) : 0;
      const at = 36 + count++ * 16;
      out.set(part.halfAxis ?? [0, 0, 0], at + 12);
      // axis.w marks rigid (0), articulated (1), soldier body (2) or soldier head (3).
      // Husk uses 1.5. 1.75 keeps the whole skull kit. New Iris takes (1.25) leave only
      // the pupil exposed. Legacy saves retain their original coverage.
      // An upper arm can be closest to the skin at the edge of the neck.
      const collar = neck && (part.limb === 'head' || part.limb === 'torso' || part.bone?.startsWith('upperArm.'));
      const kitHead = part.limb === 'head' && windlassKitHead(actor.mauler);
      if (kitHead && actor.mauler === 'windlass-iris' && actor.pupil && previous?.pupil) {
        const eye = PUPILS + 8 * pupils++;
        const [x, y, z, w] = part.orientation;
        out.set([...actor.pupil, count, -x, -y, -z, w], eye);
        out[at + 15] = 1.25;
      } else {
        out[at + 15] = actor.soldier ? (part.limb === 'head' ? 3 : 2)
          : actor.husk ? 1.5 : kitHead ? 1.75 : collar ? IRON_NECK_KIND : actor.articulated ? 1 : 0;
      }
      // Cluster centres are means of primitive endpoints. Keep the original
      // Iron capture pivot as the asymmetric replacement turns with the skull.
      const refit = actor.husk && part.limb === 'head' && !previous?.husk;
      out.set(refit ? add(part.center, qRotate(part.orientation, [.0138, .0197, -.0008])) : part.center, at);
      out[at + 3] = part.radius;
      // Zero belongs to static geometry. A new limb has no valid source pixel.
      // High nibble identifies the captured limb for reusable projections.
      const tag = (tagParts || actor.articulated) && before ? 16 * (previous!.regions.indexOf(before) + 1) : 0;
      out[at + 7] = before ? tag + slot + 1 : -1;
      if (!before) continue;
      out.set(before.center, at + 4);
      const [x, y, z, w] = part.orientation;
      out.set(qMul(before.orientation, [-x, -y, -z, w]), at + 8);
    }
  }
  out[33] = count;
}
