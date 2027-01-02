// src/lab/sdf-zombie/webgpu/actors/wounds.ts
//
// Manage wound stamps, persistent soldier injuries, armor, limb availability and motion signals.

import type { BuildResult } from '../../build-body';
import { lipsAfterSever, woundWorldPos, type Wound } from '../../damage';
import { soldierInjury, soldierArmCutAllowed, injuryPoints, SOLDIER_INJURY_TUNING } from '../../soldier-damage';
import { blastPlates, freshPlates, hitPlate, isShed, restHitPoint, shedPlates, type PlateState } from '../../plate-armor';
import type { LimbId, Vec3 } from '../../types';
import type { MotionSignals } from '../../motion';
import { mergeMaxRadiusFor } from '../../gore-tuning';
import { isSoldierFamily } from '../../motion-profile';
import type { MissingLimbs } from '../../collapse';
import { createWoundRing, WOUND_RING_CAP, type WoundPointTransform } from '../character-view';
import { createTorsoWounds } from '../../shared-wounds/torso';
import { soldierVisualWounds } from '../../soldier-wounds';
import type { ActorOptions } from './contract';
import type { ActorBody } from './body';

/** Signals for an undamaged wanderer — every frame, verbatim. */
const CALM: Omit<MotionSignals, 'dt'> = {
  shot: null,
  fire: false,
  wounded: { armL: false, armR: false, legL: false, legR: false },
  severed: [],
  missing: { legL: false, legR: false, armL: false, armR: false },
  headAlive: true,
  forcedCollapse: false,
  freshWounds: [],
};

export function createActorWounds(opts: ActorOptions, live: ActorBody) {
  const { body, view } = opts;
  const soldierDamage = isSoldierFamily(opts.profile);
  let soldierFatal = false;
  /** THE shared wound ring (character-view.ts). The character's own when the
   *  caller supplied one, otherwise a private one from the same factory — so
   *  the eight test call sites and hull-spike-main, which build actors from a
   *  bare body and view, run the SAME ring implementation the game does.
   *  One implementation, whoever owns it: the drift this refactor exists to
   *  kill came from two hand-written copies of the same sequence. */
  const woundRing = opts.character?.wounds ?? createWoundRing();
  woundRing.setMergeMaxRadius(mergeMaxRadiusFor(opts.profile?.gore));
  // Visual slots evict at MAX_WOUNDS; injury must not heal when a crater
  // disappears. Live regional histories stop growing after severing/death.
  const soldierWounds: Wound[] = soldierDamage ? [...woundRing.all()] : [];
  // PLATE ARMOUR (the juggernaut; plate-armor.ts). Absent for every other
  // character, so every branch below is a no-op for them.
  const armor = opts.profile?.armor ?? null;
  let plates: PlateState | null = armor ? freshPlates(armor.spec) : null;
  const disarmedNow = () => !!(armor?.disarmPlate && plates && isShed(plates, armor.disarmPlate));
  const injuryTuning = armor?.injury ?? SOLDIER_INJURY_TUNING;
  /** Plate impacts since the view last drained them (sparks). */
  const armorHits: Vec3[] = [];
  /** Explosion wounds crack every plate they reach, once per blast, and are
   *  never absorbed (dynamite is the answer to a tank). */
  function armorBlast(ws: readonly Wound[]): void {
    if (!armor || !plates || ws.length === 0) return;
    const r = blastPlates(armor.spec, plates, ws.map(w => live.current.prims[w.primIdx]?.bone));
    plates = r.state;
    for (const id of r.hit) {
      const plate = armor.spec.plates.find(p => p.id === id)!;
      const w = ws.find(x => {
        const bone = live.current.prims[x.primIdx]?.bone;
        return !!bone && plate.bones.includes(bone);
      });
      if (w) armorHits.push(woundWorldPos(live.posed.prims, w, live.bodyYaw));
    }
  }
  function recordSoldierInjury(w: Wound): void {
    if (!soldierDamage || soldierFatal || w.injuryIgnored || w.type === 'burn') return;
    const prim = live.current.prims[w.primIdx];
    if (prim && soldierInjury(live.current, soldierWounds, injuryTuning).missing[prim.limb as keyof MissingLimbs]) return;
    if (prim && !prim.dead && live.current.clusters.find(c => c.limb === prim.limb)?.alive) soldierWounds.push(w);
  }
  const torsoWounds = opts.boundedWounds ? createTorsoWounds(WOUND_RING_CAP) : null;
  if (torsoWounds) for (const w of woundRing.all()) torsoWounds.record(w, body);
  const pendingWounds: Wound[] = [];
  const pendingSevered: LimbId[] = [];

  function armorAbsorbed(wound: Wound, hitWorld: Vec3): boolean {
    if (!armor || !plates || soldierFatal || wound.type === 'burn') return false;
    // The hit in the REST body's frame, for plates that cover only a patch
    // of a bone (plate-armor.ts PlateSpec.region): re-seated on the rest
    // prim (restHitPoint), not merely de-yawed about his root. The stomp's
    // hunch and sway carry his head and chest centimetres off their rest
    // places, and a region is authored against the rest body.
    const pp = live.posed.prims[wound.primIdx], rp = live.current.prims[wound.primIdx];
    const rest = pp && rp ? restHitPoint(hitWorld, live.state.wander.pos, live.bodyYaw, pp, rp) : undefined;
    const r = hitPlate(armor.spec, plates, live.posed.prims[wound.primIdx]?.bone, injuryPoints(wound), rest);
    plates = r.state;
    if (r.plate) armorHits.push([...hitWorld] as Vec3);
    return r.absorbed;
  }

  function stamp(wound: Wound, field: BuildResult): void {
    woundRing.stamp(wound, field, live.bodyYaw);
    torsoWounds?.record(wound, live.current);
    pendingWounds.push(wound);
  }

  function stampBundle(blastWounds: readonly Wound[], meter: 'fresh' | 'credited'): void {
    // Slugs also leave blast-profile craters. Only explosion provenance
    // authorizes an extra injury or armor debit through this path.
    const explosions = blastWounds.filter(w => w.shot?.weapon === 'explosion');
    for (const w of explosions) recordSoldierInjury(w);
    armorBlast(explosions);
    woundRing.stampBundle(blastWounds);
    if (torsoWounds) for (const w of blastWounds) torsoWounds.record(w, live.current);
    if (meter === 'fresh') for (const w of blastWounds) pendingWounds.push(w);
  }

  function stump(limb: LimbId, wound: Wound | null, popped = false) {
    if (wound) {
      woundRing.stamp(wound, live.posed, live.bodyYaw);
      if (!popped) torsoWounds?.record(wound, live.current, false);
      pendingWounds.push(wound);
    }
    dropSeveredLips(wound);
    pendingSevered.push(limb);
  }

  /** A sever has just stamped `stump` (or none): the craters whose lips would now hang over it lose them
   *  (damage.ts lipsAfterSever), judged on the body as it is after the sever. */
  function dropSeveredLips(stump: Wound | null) {
    // The pose is the one the wounds were stamped on; which flesh is gone is the body's after the sever.
    const prims = live.posed.prims.map((p, i) => (live.current.prims[i]?.dead && !p.dead ? { ...p, dead: true } : p));
    const next = lipsAfterSever(woundRing.all(), prims, live.current.clusters, stump, live.bodyYaw);
    if (next !== woundRing.all()) woundRing.set([...next]);
  }

  /** Every hole in the body: the ring's wounds and the ones baked into the wound volume (WoundRing.baked). The sever
   *  rules and the wounded limbs read this; a baked wound has left the ring, not the body. */
  const woundsWithBaked = (): readonly Wound[] => {
    const baked = woundRing.baked?.() ?? [];
    return baked.length ? [...baked, ...woundRing.all()] : woundRing.all();
  };
  function woundedLimbs() {
    if (soldierDamage) return soldierInjury(live.current, soldierWounds, injuryTuning).wounded;
    const w = { armL: false, armR: false, legL: false, legR: false };
    for (const wound of woundsWithBaked()) {
      const prim = live.current.prims[wound.primIdx];
      if (!prim) continue;
      if ((prim.limb === 'armL' || prim.limb === 'armR'
        || prim.limb === 'legL' || prim.limb === 'legR')
        && live.current.clusters.find(c => c.limb === prim.limb)?.alive) w[prim.limb] = true;
    }
    return w;
  }

  // A limb the body was BORN without is not missing. The teratoma (a floater) and the gutcrawler have no leg clusters
  // at all, and reading that as "both legs shot off" collapsed them on their first tick (collapse.ts bothLegsGone):
  // the floater dropped to the floor the moment it spawned (owner, enemy test arena, 2026-10-23).
  const bornWith = new Set<LimbId>(body.clusters.map(c => c.limb as LimbId));
  function missingLimbs(): MissingLimbs {
    if (soldierDamage) return soldierInjury(live.current, soldierWounds, injuryTuning).missing;
    const gone = (l: LimbId) => bornWith.has(l) && !(live.current.clusters.find(c => c.limb === l)?.alive ?? false);
    // A limb with ANY distal cut has lost its foot or hand (severDistal kills
    // the prim and everything outward), so it can no longer bear weight or
    // hold anything: count it as missing for the gait, collapse and carry.
    // Otherwise two shot-off shins left the torso standing on air, and (with
    // the elbow the usual cut since joint toughness, 2026-11-02) a forearm cut
    // left the prop in a hand that was gone. The cluster stays alive on a
    // mid-limb cut, so the stump still renders.
    const limbGone = (l: LimbId) => gone(l)
      || live.current.prims.some(p => p.limb === l && p.dead && p.op !== 'sub');
    return { legL: limbGone('legL'), legR: limbGone('legR'), armL: limbGone('armL'), armR: limbGone('armR') };
  }

  // Stamp and upload at live yaw. Connectivity runs on the rest body at yaw zero.
  function visualRows() {
    return torsoWounds?.visual(live.posed) ?? (soldierDamage ? soldierVisualWounds(woundRing.all(), WOUND_RING_CAP) : undefined);
  }

  function refreshWounds(transform?: WoundPointTransform) {
    woundRing.refresh(view, live.posed, live.bodyYaw, visualRows(), transform, live.current.prims);
  }

  function advanceWoundPreview(dt: number): boolean {
    if (!torsoWounds?.advance(dt)) return false;
    refreshWounds();
    return true;
  }

  function regrowWound(eventId: number, wound: Wound): boolean {
    if (live.melt || !woundRing.update(eventId, wound)) return false;
    live.markDamage();
    torsoWounds?.replace(eventId, wound);
    refreshWounds();
    return true;
  }

  function signals(firstSub: boolean, sdt: number, pendingShot: MotionSignals['shot']): MotionSignals {
    return firstSub && (pendingShot || pendingWounds.length || pendingSevered.length)
      ? {
        ...CALM,
        dt: sdt,
        shot: pendingShot,
        wounded: woundedLimbs(),
        severed: pendingSevered,
        missing: missingLimbs(),
        headAlive: live.current.clusters.find(c => c.limb === 'head')?.alive ?? false,
        freshWounds: pendingWounds,
      }
      // A MELEE carry (the bride) needs her real missing limbs on EVERY
      // sub-step, not only on damage frames: motion.ts's canHold and arm
      // pins read sig.missing, and CALM would re-pin a severed arm's joints
      // to guard targets the frame after the cut (Task 11 review). Other
      // profiles keep CALM exactly (the zombie no-op contract).
      // The stalker stands on his arms, so he needs the same.
      : opts.profile?.melee || opts.profile?.stalker ? { ...CALM, dt: sdt, missing: missingLimbs() } : { ...CALM, dt: sdt };
  }

  function finishFrame(dt: number) {
    pendingWounds.length = 0;
    pendingSevered.length = 0;
    const rows = woundRing.all();
    if (rows.length) woundRing.set(rows.map(w => ({ ...w, ageSec: w.ageSec + dt })));
  }

  function armorDamage() {
    let damage = 0;
    if (armor && plates) {
      const max = armor.spec.plates.reduce((a, p) => a + p.hp, 0);
      const left = armor.spec.plates.reduce((a, p) => a + Math.max(0, plates![p.id] ?? 0), 0);
      damage = max > 0 ? 1 - left / max : 0;
    }
    return damage;
  }

  return {
    ring: woundRing, stamp, stampBundle, stump, armorAbsorbed, disarmedNow, armorDamage,
    signals, finishFrame, recordSoldierInjury, woundedLimbs, missingLimbs, withBaked: woundsWithBaked,
    refreshWounds, advanceWoundPreview, regrowWound,
    get fatal() { return soldierFatal; },
    markFatal() { soldierFatal = true; },
    injury: () => soldierInjury(live.current, soldierWounds, injuryTuning),
    allowArmCut: (limb: LimbId, at: Vec3) => soldierArmCutAllowed(live.current, soldierWounds, limb, at, injuryTuning),
    hasPending: () => pendingWounds.length > 0 || pendingSevered.length > 0,
    clearPendingWounds() { pendingWounds.length = 0; },
    visualWounds: () => live.melt ? [] : visualRows() ?? woundRing.all(),
    snapshot: () => visualRows() ?? [...woundRing.all()],
    armorView: () => {
      if (!plates) return null;
      const hits = armorHits.splice(0);
      return { shed: shedPlates(plates), hits };
    },
    injuryHistorySize: () => soldierWounds.length,
    all: () => woundRing.all(),
    bakedWounds: () => woundRing.baked?.() ?? [],
    stampWorldOf: (w: Wound) => woundRing.stampWorldOf(w),
  };
}

export type ActorWounds = ReturnType<typeof createActorWounds>;
