// src/lab/sdf-zombie/webgpu/game-actor-saw-through.test.ts
//
// ZombieActor.sawThrough (chainsaw milestone 3): the saw's sever on the game path. A limb comes off where the blade
// plane crosses the struck prim (plane-sever.ts), the head at the neck; the piece carries the launch the saw asked for.
// The real zombie, the real motion pipeline, a stubbed view (game-actor-elbow.test.ts's set-up).
import { describe, expect, it } from 'vitest';
import { buildBody, type BuildResult } from '../build-body';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace } from '../blob-compile';
import zombieSource from '../characters/zombie.blob?raw';
import cultistSrc from '../characters/cultist.blob?raw';
import { CULTIST_PROFILE } from '../motion-profile';
import { makeSoldierMind } from './enemy-mind';
import { SMG_TUNING } from '../soldier-brain';
import { woundWorldPos, worldHitToWound, type Wound } from '../damage';
import { PLANE_SEVER } from '../plane-sever';
import { createZombieActor, type DetachedPiece } from './game-actor';
import type { Vec3 } from '../types';
import { add, cross, len, lerp, normalize, scale, sub } from '../vec';

const doc = parseBlob(zombieSource);
const body = buildBody(compileBlob(doc, compileFace(doc)));
const stubView = () => ({ setRootShift() {}, setTime() {}, setHeadRotation() {}, setWounds() {}, update() {} });

function makeActorWithSeverSpy(over: { body?: BuildResult; profile?: typeof CULTIST_PROFILE } = {}) {
  const severed: { piece: DetachedPiece; stump: Wound | null }[] = [];
  const actor = createZombieActor({
    id: 1, room: 0, body: over.body ?? body, view: stubView() as never,
    start: [0, 0, 0], seed: 7,
    bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }, furniture: [],
    ...(over.profile ? { profile: over.profile, mind: makeSoldierMind(SMG_TUNING) } : {}),
    onSever: (piece, stump) => severed.push({ piece, stump }),
  });
  for (let i = 0; i < 30; i++) actor.step(1 / 60);
  return { actor, severed };
}
/** The long prim of a bone (a limb's bar, not the ball at its end). */
const bar = (b: BuildResult, bone: string): number => b.prims.findIndex(p => p.bone === bone && len(sub(p.b, p.a)) > 0.1);
const dist = (a: Vec3, b: Vec3): number => len(sub(a, b));

describe('sawThrough', () => {
  it('takes a forearm off mid-prim and leaves a stub', () => {
    const { actor, severed } = makeActorWithSeverSpy();
    const posed = actor.posed();
    const i = bar(posed, 'foreArm.l');
    const p = posed.prims[i]!;
    const point = lerp(p.a, p.b, 0.5);
    const axis = normalize(sub(p.b, p.a));
    expect(actor.sawThrough!(i, point, axis, [1, 2, 0])).toBe('limb');
    expect(severed.length).toBe(1);
    expect(severed[0]!.piece.limb).toBe('armL');
    expect(severed[0]!.piece.vel).toEqual([1, 2, 0]);
    expect(actor.body.prims[i]!.stub).toBe(true);
    expect(actor.body.clusters.find(c => c.limb === 'armL')!.alive).toBe(true);
    expect(severed[0]!.stump?.crown).toBe(true);
    expect(actor.wounds()).toContain(severed[0]!.stump);
    // The piece is the far half and the fist, where the drawn forearm was: its torn end is at the bar.
    expect(severed[0]!.piece.prims.length).toBe(2);
    // A gore body's piece is its REST shape, yaw-fitted onto the drawn limb (posedDetachedChunk's legacy fit, as for
    // every zombie sever): it starts on the drawn far half, not exactly along it.
    expect(dist(severed[0]!.piece.origin, lerp(p.a, p.b, 0.85))).toBeLessThan(0.08);
    // The pose is the cut body's at once, without a step (a frozen actor, the gates): the stub ends at the cut and
    // its near end has not moved.
    const stub = actor.posed().prims[i]!;
    expect(dist(stub.a, p.a)).toBeLessThan(1e-3);
    expect(dist(stub.b, point)).toBeLessThan(p.radius * PLANE_SEVER.pullBack + 0.005);   // less its pull-back
    expect(len(sub(stub.b, stub.a))).toBeLessThan(len(sub(p.b, p.a)) * 0.5);
    expect(actor.posed().prims[i + 1]!.dead).toBe(true);
  });

  it('cuts where the blade plane crosses the POSED limb', () => {
    const { actor, severed } = makeActorWithSeverSpy();
    const posed = actor.posed();
    const i = bar(posed, 'shin.r');
    const p = posed.prims[i]!;
    const point = lerp(p.a, p.b, 0.3);
    // A level blade to one side of the shin: the cut is where its plane meets the shin's axis.
    expect(actor.sawThrough!(i, add(point, [0.2, 0, 0.1]), [0, 1, 0], [0, 0, 0])).toBe('limb');
    const stub = actor.posed().prims[i]!;
    expect(Math.abs(stub.b[1] - point[1])).toBeLessThan(p.radius * PLANE_SEVER.pullBack + 0.005);    // the stub ends at the plane (less its pull-back)
    // A cut shin rides its own bone from then on (rig-bind.ts `stub`); whole, its ends turned with the body's yaw.
    // The two agree at the knee to a few millimetres (2.3 mm measured here).
    expect(dist(stub.a, p.a)).toBeLessThan(5e-3);
    expect(actor.body.prims[i]!.stub).toBe(true);
    expect(actor.body.clusters.find(c => c.limb === 'legR')!.alive).toBe(true);
  });

  it('a stub can be cut again, and what already left does not come back', () => {
    const { actor, severed } = makeActorWithSeverSpy();
    const fore = bar(actor.posed(), 'foreArm.l'), upper = bar(actor.posed(), 'upperArm.l');
    const at = (i: number, t: number): Vec3 => { const p = actor.posed().prims[i]!; return lerp(p.a, p.b, t); };
    const along = (i: number): Vec3 => { const p = actor.posed().prims[i]!; return normalize(sub(p.b, p.a)); };
    expect(actor.sawThrough!(fore, at(fore, 0.6), along(fore), [0, 0, 0])).toBe('limb');
    expect(actor.sawThrough!(fore, at(fore, 0.5), along(fore), [0, 0, 0])).toBe('limb');
    expect(severed[1]!.piece.prims.length).toBe(1);                  // the stub's far half alone: the fist is gone
    expect(actor.sawThrough!(upper, at(upper, 0.5), along(upper), [0, 0, 0])).toBe('limb');
    expect(severed[2]!.piece.prims.length).toBe(2);                  // the upper arm's far half and the forearm's stub
    expect(actor.body.prims[fore]!.dead).toBe(true);
    for (let k = 0; k < 30; k++) expect(() => actor.step(1 / 60)).not.toThrow();
  });

  it('on a head prim takes the head off', () => {
    const { actor, severed } = makeActorWithSeverSpy();
    const i = actor.posed().prims.findIndex(p => p.limb === 'head' && p.bone === 'neck');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(actor.sawThrough!(i, actor.posed().prims[i]!.a, [0, 1, 0], [0, 1, 0])).toBe('head');
    expect(actor.body.clusters.find(c => c.limb === 'head')!.alive).toBe(false);
    expect(severed[0]!.piece.limb).toBe('head');
    expect(severed[0]!.piece.vel).toEqual([0, 1, 0]);
    expect(actor.sawThrough!(i, actor.posed().prims[i]!.a, [0, 1, 0], [0, 1, 0])).toBeNull();   // a dead part
    expect(severed.length).toBe(1);
  });

  it('refuses the torso', () => {
    const { actor, severed } = makeActorWithSeverSpy();
    const i = actor.posed().prims.findIndex(p => p.limb === 'torso');
    expect(actor.sawThrough!(i, [0, 1, 0], [0, 1, 0], [0, 0, 0])).toBeNull();
    expect(actor.sawThrough!(999, [0, 1, 0], [0, 1, 0], [0, 0, 0])).toBeNull();
    expect(severed.length).toBe(0);
  });

  it('refuses a soft body', () => {
    const cdoc = parseBlob(cultistSrc);
    const cultist = buildBody(compileBlob(cdoc, compileFace(cdoc)));
    const { actor, severed } = makeActorWithSeverSpy({ body: cultist, profile: CULTIST_PROFILE });
    const i = actor.posed().prims.findIndex(p => p.limb === 'armL' && len(sub(p.b, p.a)) > 0.1);
    expect(i).toBeGreaterThanOrEqual(0);
    const p = actor.posed().prims[i]!;
    expect(actor.sawThrough!(i, lerp(p.a, p.b, 0.5), normalize(sub(p.b, p.a)), [0, 0, 0])).toBeNull();
    expect(severed.length).toBe(0);
  });

  // The zombie's limb bars all have `b` as their far end, so the kept half's `a` never moves and this holds by the
  // wounds being passed through; the re-anchoring for a prim whose far end is `a` is plane-sever.test.ts's.
  it('a wound on the kept half of the cut prim stays where it was, and one on the far half goes with it', () => {
    const { actor, severed } = makeActorWithSeverSpy();
    const i = bar(actor.posed(), 'foreArm.l');
    /** A small crater on the forearm's skin at `t` along it, stamped as the wound-only seam does (no sever check: a
     *  pellet's own sever radius takes a forearm off at the elbow). */
    const shoot = (t: number): Wound => {
      const p = actor.posed().prims[i]!;
      const axis = normalize(sub(p.b, p.a));
      const out = normalize(cross(axis, [0, 1, 0]));
      const r = p.radius + ((p.radiusB ?? p.radius) - p.radius) * t;
      const w = worldHitToWound(actor.posed().prims, add(lerp(p.a, p.b, t), scale(out, r)), 0.03, 'pellet', actor.pose().yaw);
      expect(w.primIdx).toBe(i);
      actor.stampBlast([w]);
      expect(w.eventId).toBeDefined();
      return w;
    };
    const near = shoot(0.3), far = shoot(0.8);
    expect(severed.length).toBe(0);
    const yaw = actor.pose().yaw;
    const onRing = (w: Wound) => actor.wounds().find(x => x.eventId === w.eventId);
    const before = woundWorldPos(actor.posed().prims, onRing(near)!, yaw);
    const p = actor.posed().prims[i]!;
    expect(actor.sawThrough!(i, lerp(p.a, p.b, 0.6), normalize(sub(p.b, p.a)), [0, 0, 0])).toBe('limb');
    expect(onRing(near)).toBeDefined();
    expect(onRing(far)).toBeUndefined();
    const after = woundWorldPos(actor.posed().prims, onRing(near)!, actor.pose().yaw);
    expect(dist(after, before)).toBeLessThan(1e-3);
  });
  it('given the saw\'s own open cut, takes it off the ring whichever side of the cut it sat on', () => {
    for (const side of [0.3, 0.8]) {
      const { actor } = makeActorWithSeverSpy();
      const i = bar(actor.posed(), 'foreArm.l');
      const p = actor.posed().prims[i]!;
      const axis = normalize(sub(p.b, p.a));
      const out = normalize(cross(axis, [0, 1, 0]));
      const stamp = (t: number): Wound => {
        const w = worldHitToWound(actor.posed().prims, add(lerp(p.a, p.b, t), scale(out, p.radius)), 0.03, 'pellet', actor.pose().yaw);
        actor.stampBlast([w]);
        expect(w.primIdx).toBe(i); expect(w.eventId).toBeDefined();
        return w;
      };
      const other = stamp(0.2), open = stamp(side);
      expect(actor.sawThrough!(i, lerp(p.a, p.b, 0.6), axis, [0, 0, 0], open.eventId)).toBe('limb');
      expect(actor.wounds().find(x => x.eventId === open.eventId), `open cut at ${side}`).toBeUndefined();
      expect(actor.wounds().find(x => x.eventId === other.eventId)).toBeDefined();
      expect(actor.wounds().some(x => x.crown)).toBe(true);        // the stump is there
    }
  });
  // What the saw does next (game-chainsaw.ts goThrough): it settles its open cut by rewriting the ring's copy.
  it.each(['foreArm.l', 'neck'] as const)('the open cut on %s can be settled after the through, and the body steps on', bone => {
    const { actor } = makeActorWithSeverSpy();
    const i = bar(actor.posed(), bone);
    const p = actor.posed().prims[i]!;
    const axis = normalize(sub(p.b, p.a));
    const out = normalize(cross(axis, [1, 0, 0]));
    // The open cut's wound, on the kept side of where the saw will cross.
    const w = worldHitToWound(actor.posed().prims, add(lerp(p.a, p.b, bone === 'neck' ? 0.7 : 0.3), scale(out, p.radius)), 0.04, 'pellet', actor.pose().yaw);
    expect(w.primIdx).toBe(i);
    w.live = true;
    actor.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'none' });
    expect(w.eventId).toBeDefined();
    expect(actor.sawThrough!(i, lerp(p.a, p.b, 0.6), axis, [0, 1, 0])).toBe(bone === 'neck' ? 'head' : 'limb');
    const kept = actor.wounds().find(x => x.eventId === w.eventId);
    expect(kept).toBeDefined();
    expect(() => actor.regrowWound!(w.eventId!, { ...kept!, live: false })).not.toThrow();
    expect(actor.wounds().find(x => x.eventId === w.eventId)!.live).toBe(false);
    for (let k = 0; k < 30; k++) expect(() => actor.step(1 / 60)).not.toThrow();
  });
});
