// src/lab/sdf-zombie/rig-bind/apply.ts
//
// Pose flesh and bone rows from a bound rig, then refit the cluster bounds.

import type { BuildResult } from '../build-body';
import type { Primitive, Vec3 } from '../types';
import type { Quat } from '../vec';
import { morphOf, morphShape, type MorphResult } from '../morph';
import { orientShapesField } from '../orient-shape';
import { squashAxes, squashRestPrim, squashShape } from '../squash';
import { add, dot, qRotate, qMul, sub } from '../vec';
import type { PrimBind, BoundRig } from './contract';
import { poseRotations } from './rotations';
import { refitClusters } from './bounds';
import { headFollowOf, headTransform } from './head-pose';
import { tiltBody, uprightRig } from './tilt';

/**
 * A SHELL's clip plane is authored in REST model space (`clip=(0,-1,0)
 * clipd=-0.719` is "keep above rest height 0.719"), and it used to be packed
 * exactly as authored whatever the pose: endpoints, bend and orient turned
 * with the bone while the plane that cuts the sheet stayed nailed to the rest
 * frame. Harmless for a skirt's horizontal hem on a character who stands
 * still; wrong as soon as the sheet rides anything that moves. A hood's face
 * opening (a z-plane on the skull) stayed facing rest +z when the body
 * turned, and a sleeve's cuff plane stayed where the wrist WAS (cloaked
 * cultist spike, 2026-09-23).
 *
 * The plane moves with the prim by the same map the prim itself does,
 * x -> a' + q (x - a): the normal turns by q and the offset is re-read
 * through the posed start point. At rest (a' = a, q = identity) it is the
 * authored plane exactly.
 */
function poseShellPlane(rest: Primitive, posedA: Vec3, q: Quat): NonNullable<Primitive['shell']> {
  const sh = rest.shell!;
  // An unturned prim keeps the authored normal bit-for-bit (qRotate by the
  // identity still flips -0 to +0), so a statue's shells pack unchanged.
  const n = q[3] === 1 ? sh.clipNormal : qRotate(q, sh.clipNormal);
  const clipOffset = sh.clipOffset - dot(sh.clipNormal, rest.a) + dot(n, posedA);
  return { ...sh, clipNormal: n, clipOffset };
}

/**
 * Re-derives primitive endpoints from the current rig pose and RECOMPUTES the
 * cluster bounding spheres.
 *
 * Skull-owned prims (the face) bypass the per-endpoint binding entirely: they
 * are posed by ONE rigid transform — rotation about the neck pivot clamped to
 * the IK_TUNING look-at cone, translation bounded by HEAD_RIGID_TUNING — so
 * the cranium, jaw, brow and nose can never shear apart no matter what the
 * verlet head point does. Every other prim follows its endpoint binds.
 *
 * Recomputing bounds is not optional: the shader culls on them, so a stale
 * bound silently discards flesh that has moved outside it — the exact failure
 * `validateBody`'s bounding-sphere check exists to catch. Cluster start/count
 * and ordering are left untouched, preserving the fold order.
 *
 * The refit itself must know about `boxReach` for the same reason: a box
 * primitive's surface reaches its CORNER, past `radius`, and a refit that
 * forgets that term reintroduces the exact stale-bound failure above by a
 * second route — the bound is freshly computed every frame, but freshly
 * WRONG for any posed body carrying a box (X1.28 task 4c, site 8). This is
 * the posed-body counterpart of assignClusters' rest-space fit; both must
 * agree, or a character reads as solid at rest and grows a hole the moment
 * it moves.
 *
 * `bodyYaw` is the motion pipeline's applied body rotation (motion.ts
 * state.bodyYaw, 0 in the statue loop): the rigid head's clamp cone is
 * anchored to the ROTATED rest gaze, so turning the body does not clamp the
 * head back to the authored facing.
 */
export function applyRig(body: BuildResult, bound: BoundRig, bodyYaw = 0): BuildResult {
  const tilt = bound.rig.tilt;
  if (tilt) return tiltBody(applyRig(body, uprightRig(bound, tilt), bodyYaw), tilt);
  const pos = bound.rig.points;
  // PER-PRIM MORPHS (morph.ts, goblin expressions Task 12): the rig's channel weights move a prim's REST geometry before any
  // rotation. Only prims that carry morphs AND have a nonzero weight get an entry; every other prim (every prim of every body
  // when rig.morphs is absent or all zero) takes exactly the pre-morph path below, so a neutral face poses bit-identically.
  let morphed: Map<number, MorphResult> | null = null;
  const weights = bound.rig.morphs;
  if (weights) {
    body.prims.forEach((p, i) => {
      const m = p.morphs ? morphOf(p.morphs, weights) : null;
      if (m) (morphed ??= new Map()).set(i, m);
    });
  }
  // THE SQUASH (goblin expressions Task 18, squash.ts): the morph record's `squash` weight squashes every rigid-head prim about the
  // head centre, after its morph and before the gape and the head's turn. Null (no weight, weight 0) leaves the old path exactly.
  const squash = bound.head ? squashAxes(weights?.squash) : null;
  const rigid = bound.head
    ? headTransform(bound.head, pos, bodyYaw, headFollowOf(bound.rig), bound.rig.jawGape, morphed, squash) : null;
  const trunkFollow = bound.rig.trunkFollows ? 1 : headFollowOf(bound.rig);
  const { rotationOf, trunkRotation, yawRotation } = poseRotations(pos, bodyYaw, trunkFollow);
  const posePrimitive = (p: Primitive, bind: PrimBind, flesh = false): Primitive => {
    const q = bind.armFrame ? rotationOf(bind.armFrame)
      : bind.lieFrame && trunkFollow > 0 ? trunkRotation(bind.lieFrame) : yawRotation;
    const turned = Math.abs(1 - q[3]) > 1e-6;
    const orientedShape = p.scale[0] !== p.scale[1] || p.scale[1] !== p.scale[2]
      || p.box || p.shell || p.strand || p.orient;
    // Endpoint insets and anisotropic axes belong to the character, not the
    // world. Leaving either behind made the same zombie look thin-chested
    // and wide-footed when it faced sideways (the apparent room variants).
    // Isotropic capsules retain the cheap un-oriented field path.
    const a = add(pos[bind.a.point]!.pos, qRotate(q, bind.a.offset));
    const posed: Primitive = {
      ...p,
      a,
      b: add(pos[bind.b.point]!.pos, qRotate(q, bind.b.offset)),
      ...(p.bend ? { bend: qRotate(q, p.bend) } : {}),
      ...(p.shell ? { shell: poseShellPlane(p, a, q) } : {}),
      ...(turned && orientedShape
        ? (p.orient ? { orient: qMul(q, p.orient) } : { orient: q, poseOrient: true })
        : {}),
    };
    // A plain flesh SPHERE (the zombie's hand, knee and shoulder balls) gets its bone's rotation as a NOISE-ONLY
    // orient: restPoint has no axis to swing on a point prim and read its skin noise unrotated while the limb
    // turned, a crisp ring where the dominant prim flips to the forearm (2026-11-05). Rotating a sphere about its
    // centre leaves its field alone, so the shape and the march path are untouched (orient-shape.ts; the pack keeps
    // the cluster off sdPrimO). An anisotropic point prim (the spine and foot blobs) keeps the orient it shapes with
    // above: turning only its noise would slide the texture over a silhouette that does not turn.
    if (flesh && !orientedShape && !orientShapesField(posed)) {
      const qn = bind.armFrame ? q : bind.noiseFrame ? rotationOf(bind.noiseFrame) : q;
      if (Math.abs(1 - qn[3]) > 1e-6) { posed.orient = qn; posed.poseOrient = true; }
    }
    return posed;
  };
  const prims: Primitive[] = body.prims.map((p, i) => {
    const face = rigid?.prims.get(i);
    if (face && rigid) {
      // orient carries the head's rigid rotation into the field maths so the
      // anisotropic face ellipsoids (brow/nose/jaw) squash along the TURNED
      // skull axes, not the world's — the detached-visor fix. Same q
      // headTransform derived; reused, not recomputed.
      //
      // bend turns with it, as in posePrimitive: the field conjugates the
      // control point by orient along with the endpoints, so a rest-space
      // bend bowed a turned head's curve back into the skull — the ogre's
      // painted lips showed only their two end caps (rig-bind.test.ts).
      // A jaw prim turns by the head AND the gape (jaw.ts jawOrient).
      const q = rigid.jawPrims.has(i) ? rigid.jawQ : rigid.q;
      const a = add(rigid.origin, face.a);
      // A morph's radius/scale/bend (its endpoints already moved in headTransform, before the gape and the head's turn).
      const m = morphed?.get(i);
      const morphedShape = m ? morphShape(p, m) : p;
      // The squash's scale and bend (its endpoints moved in headTransform); a shell's clip plane is squashed in the REST frame
      // before it is posed (the centre in world rest = the prim's rest point minus its pivot-relative bind, plus the centre).
      const sq = rigid.squash;
      const shaped = sq ? squashShape(morphedShape, sq.s) : morphedShape;
      const shellRest = sq && p.shell
        ? squashRestPrim(p, add(sub(p.a, bound.head!.prims.get(i)!.a), sq.c), sq.s) : p;
      return { ...shaped, a, b: add(rigid.origin, face.b), orient: q,
        ...(shaped.bend ? { bend: qRotate(q, shaped.bend) } : {}),
        ...(p.shell ? { shell: poseShellPlane(shellRest, a, q) } : {}) };
    }
    const bind = bound.binding[i]!;
    const m = morphed?.get(i);
    if (!m) return posePrimitive(p, bind, true);
    // Off the head, the morph moves the bind offsets (rest frame, joint-relative) before the segment rotation turns them.
    return posePrimitive(morphShape(p, m), {
      ...bind, a: { ...bind.a, offset: add(bind.a.offset, m.da) }, b: { ...bind.b, offset: add(bind.b.offset, m.db) } }, true);
  });

  // Bones pose in the SAME pass with the SAME machinery — a bone left at rest
  // would float while its limb moves. Skull-owned bones take the rigid-head
  // branch exactly as the face prims do.
  //
  // Each bone prim is also TAGGED with its rigid segment (boneSegment), the
  // unit the bone-segment sphere cull groups rows by (pack.ts): the skull
  // unit, one axial BoneFrame per spine/pelvis segment, one limb bone per
  // bind-point pair, and one segment for every organ. Ids are dense small
  // ints assigned in first-seen order — deterministic because the map is.
  const segIds = new Map<string, number>();
  const segOf = (key: string): number => {
    let v = segIds.get(key);
    if (v === undefined) { v = segIds.size; segIds.set(key, v); }
    return v;
  };
  const bonePrims: Primitive[] = body.bonePrims.map((p, i) => {
    const face = rigid?.bones.get(i);
    const frame = bound.boneFrames.get(i);
    const boneSegment = segOf(
      p.op === 'organ' ? 'organs'
      : face && rigid ? 'head'
      : frame ? `axial:${frame.head}-${frame.tail}`
      : `limb:${p.limb}:${bound.boneBinding[i]!.a.point}-${bound.boneBinding[i]!.b.point}`);
    if (face && rigid) {
      const q = rigid.jawBones.has(i) ? rigid.jawQ : rigid.q;
      const shaped = rigid.squash ? squashShape(p, rigid.squash.s) : p;
      return { ...shaped, a: add(rigid.origin, face.a), b: add(rigid.origin, face.b), orient: q,
        ...(shaped.bend ? { bend: qRotate(q, shaped.bend) } : {}), boneSegment };
    }
    if (frame) {
      // Same composition as headTransform: the known body yaw first (the
      // segment is near-vertical, so a bare shortest-arc rotation between rest
      // and current direction would drop the azimuth), then the residual tilt.
      const h = pos[frame.head]!.pos;
      const q = rotationOf(frame);
      return { ...p, a: add(h, qRotate(q, frame.restA)), b: add(h, qRotate(q, frame.restB)), orient: q,
        ...(p.bend ? { bend: qRotate(q, p.bend) } : {}), boneSegment };
    }
    return { ...posePrimitive(p, bound.boneBinding[i]!), boneSegment };
  });

  const clusters = refitClusters(prims, body.clusters);

  return { ...body, prims, bonePrims, clusters };
}
