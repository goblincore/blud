// src/lab/sdf-zombie/resolve.ts
//
// Resolves bone placement to world-space heads and tails, and places primitives along those bones.

import type { BoneDef, LimbId, Primitive, ResolvedBone, Vec3 } from './types';
import type { ExpandedPrim } from './mirror';
import { add, bendCtrl, lerp, normalize, scale } from './vec';

/**
 * Walks the bone tree, converting relative (parent + dir + length + side)
 * placement into concrete world-space head/tail pairs.
 */
export function resolveBones(bones: BoneDef[], root: Vec3): Map<string, ResolvedBone> {
  const byName = new Map(bones.map(b => [b.name, b]));
  const out = new Map<string, ResolvedBone>();

  for (const b of bones)
    if (b.parent !== null && !byName.has(b.parent))
      throw new Error(`bone "${b.name}" has unknown parent "${b.parent}"`);

  // Iterate to a fixed point; each pass resolves any bone whose parent is known.
  let remaining = bones.slice();
  while (remaining.length > 0) {
    const next: BoneDef[] = [];
    for (const b of remaining) {
      const parentTail = b.parent === null ? root : out.get(b.parent)?.tail;
      if (parentTail === undefined) { next.push(b); continue; }
      const o = b.offset ?? [0, 0, 0];
      const head: Vec3 = [parentTail[0] + (b.side ?? 0) + o[0], parentTail[1] + o[1], parentTail[2] + o[2]];
      out.set(b.name, {
        head, tail: add(head, scale(normalize(b.dir), b.length)),
        ...(b.jawHinge === undefined ? {} : { jawHinge: b.jawHinge }),
      });
    }
    if (next.length === remaining.length)
      throw new Error(`unresolved bones (cycle?): ${next.map(b => b.name).join(', ')}`);
    remaining = next;
  }
  return out;
}

/** Places each primitive at its normalised position along its resolved bone. */
export function placePrims(
  prims: ExpandedPrim[],
  bones: Map<string, ResolvedBone>,
): Omit<Primitive, 'cluster'>[] {
  // Leaf bones: no other bone starts at their tail (see `extremity` below).
  const all = [...bones.values()];
  const isLeaf = (bone: ResolvedBone): boolean => !all.some(o => o !== bone
    && Math.hypot(o.head[0] - bone.tail[0], o.head[1] - bone.tail[1], o.head[2] - bone.tail[2]) < 1e-6);
  return prims.map(p => {
    const bone = bones.get(p.bone);
    if (!bone) throw new Error(`prim references unknown bone "${p.bone}"`);
    // EXTREMITY (zombie hands, 2026-11-22): a prim lying wholly PAST the tail of a leaf bone is part of what hangs off
    // the limb's end -- the zombie's palm, knuckles, fingers and thumb, authored on foreArm with no hand bone. The
    // sever chain (connectivity.ts cutChains) cuts only up to the first such prim, so the hand comes off as one piece.
    const extremity = Math.min(p.at, p.capTo ?? p.at) > 1 && isLeaf(bone);
    const o = p.offset ?? ([0, 0, 0] as const);
    const shift = (v: Vec3): Vec3 => [v[0] + o[0], v[1] + o[1], v[2] + o[2]];
    const a = shift(lerp(bone.head, bone.tail, p.at));
    const b0 = p.capTo === undefined ? a : shift(lerp(bone.head, bone.tail, p.capTo));
    // `tip` displaces the FAR end alone, which is what lets a primitive point
    // somewhere its bone does not — a nose out of a vertical skull, a tusk out
    // of a jaw. Applied after `offset`, which moved both ends together.
    const t = p.tip;
    const b: Vec3 = t === undefined ? b0 : [b0[0] + t[0], b0[1] + t[1], b0[2] + t[2]];
    // A collinear control point IS the straight primitive — mathematically.
    // Drop it here rather than routing it through the Bezier path, which is
    // identical but NOT bit-identical, exactly why untapered prims keep the
    // plain capsule branch. 0.1 um of deviation is far below anything an
    // author means by "straight" and well above f64 noise.
    let bend = p.bend;
    if (bend !== undefined) {
      const abLen = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (abLen < 1e-9) {
        bend = undefined;
      } else {
        const ctrl = bendCtrl(a, b, bend);
        const cx = ctrl[0] - a[0], cy = ctrl[1] - a[1], cz = ctrl[2] - a[2];
        const ux = (b[0] - a[0]) / abLen, uy = (b[1] - a[1]) / abLen, uz = (b[2] - a[2]) / abLen;
        const px = cy * uz - cz * uy, py = cz * ux - cx * uz, pz = cx * uy - cy * ux;
        if (Math.hypot(px, py, pz) < 1e-7) bend = undefined;
      }
    }
    return {
      a, b,
      // Unconditional where `src` is guarded: every expanded prim HAS a bone
      // (it is what placed it), while `src` is absent for TS-authored prims.
      bone: p.bone,
      ...(p.src === undefined ? {} : { src: p.src }),
      // Rides through placement because it is a fact about the SOURCE LINE,
      // not about where the rig put the copy. See Primitive.mirrored.
      ...(p.mirrored ? { mirrored: true } : {}),
      radius: p.radius,
      ...(p.radiusB === undefined ? {} : { radiusB: p.radiusB }),
      scale: p.scale,
      blendK: p.blendK,
      ...(p.blendProfile === undefined || p.blendProfile === 'round'
        ? {} : { blendProfile: p.blendProfile }),
      limb: p.limb as LimbId,
      op: p.op ?? 'add',
      // The groove's channel geometry. Dropping these while KEEPING `op`
      // produced the worst kind of bug: `sdGroove(d, sd, 0, 0)` computes
      // `inBand = 0 - |b|`, which is never positive, so it returns the field
      // untouched. Every authored groove in every character was a silent
      // no-op -- in the CPU field AND in the shader, since pack.ts reads the
      // same two fields. No error, no warning, just a feature that did
      // nothing. `sdGroove` itself was well tested; the only test that named
      // these fields hand-built a Primitive and never came through here.
      ...(p.grooveDepth === undefined ? {} : { grooveDepth: p.grooveDepth }),
      ...(p.grooveWidth === undefined ? {} : { grooveWidth: p.grooveWidth }),
      // The bend is MID-RELATIVE, so it needs no resolving here — it is
      // defined against the midpoint of a/b wherever they end up, which is
      // what lets rigging and translation move the prim without touching it.
      // Degenerate (collinear/zero) bends are dropped above.
      ...(bend === undefined ? {} : { bend }),
      // Paint rides through untouched: it is a property of the primitive,
      // not of where the rig put it.
      ...(p.color === undefined ? {} : { color: p.color }),
      ...(p.gloss === undefined ? {} : { gloss: p.gloss }),
      ...(p.glow === undefined ? {} : { glow: p.glow }),
      ...(p.shroud === undefined ? {} : { shroud: p.shroud }),
      ...(p.metal === undefined ? {} : { metal: p.metal }),
      ...(p.core ? { core: true } : {}),
      ...(p.rigid ? { rigid: true } : {}),
      ...(p.skinned ? { skinned: true } : {}),
      ...(extremity ? { extremity: true } : {}),
      // A dead-only prim starts hidden; the actor swaps the sets on death
      // (death-state.ts). `dead` is the same switch severing uses.
      ...(p.when ? { when: p.when } : {}),
      ...(p.when === 'dead' ? { dead: true } : {}),
      // A far LOD stand-in is never part of the body the CPU sees (PrimDef.lod): dead, until packBody revives it.
      ...(p.lod ? { lod: p.lod } : {}),
      ...(p.lod === 'far' ? { dead: true } : {}),
      ...(p.shell === undefined ? {} : { shell: p.shell }),
      ...(p.box === undefined ? {} : { box: p.box }),
      // The strand bundle rides through placement exactly like paint and
      // bend: four scalars in the prim's own frame, nothing positional.
      // radiusRamp's notes record this line being FORGOTTEN on its first
      // pass — placePrims rebuilds prims field-by-field, so an attribute
      // that isn't copied here silently never reaches the field.
      ...(p.strand === undefined ? {} : { strand: p.strand }),
      // The morphs ride through placement too (morph.ts): they are deltas in the rest pose's world axes, applied by applyRig
      // to wherever placement put the prim. Forgetting this line would make every morph= silently do nothing.
      ...(p.morphs === undefined ? {} : { morphs: p.morphs }),
    };
  });
}
