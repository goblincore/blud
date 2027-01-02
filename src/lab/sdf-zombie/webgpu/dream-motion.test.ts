import { expect, it } from 'vitest';
import { forcedSplit, REGION_MARGIN, splitWarpOf, warpPoint } from '../head-split';
import { zombieJaw, JAWS, PUPILS, SPLITS, SPLIT_FLOATS, packMotion, poseDreamLimbs, snapshotActor, poseWounds, FRAME_FLOATS, WOUND_DATA, WOUND_RANGES } from './dream-motion';
import { add, cross, qFromAxisAngle, qRotate, sub, type Quat } from '../vec';
import type { ClusterInfo, Primitive, ResolvedBone, Vec3 } from '../types';

const head = (x: number): ClusterInfo => ({
  id: 0, limb: 'head', center: [x, 1.7, 1], radius: .18, start: 0, count: 1, alive: true,
});

it('keeps the capture immutable, even when the rig reuses its arrays', () => {
  const region = head(1), q: Quat = [0, 0, 0, 1];
  const center: [number, number, number] = [1, 1.7, 1];
  region.center = center;
  const shot = snapshotActor(12, [region], 0, q);
  center[0] = 3;
  q[1] = 1;
  expect(shot.regions[0]?.center[0]).toBe(1);
  expect(shot.regions[0]?.orientation).toEqual([0, 0, 0, 1]);
});

it('resolves actors by ID and regions by limb across a change of draw order', () => {
  const shot = [snapshotActor(40, [head(1)], 0, null), snapshotActor(5, [head(3)], 0, null)];
  const now = [snapshotActor(5, [head(1)], Math.PI / 2, null),
    snapshotActor(40, [{ ...head(2), limb: 'torso' }, head(3)], 0, null),
    snapshotActor(6, [head(4)], 0, null)];
  const f = new Float32Array(FRAME_FLOATS);
  packMotion(f, now, shot);
  expect(f[33]).toBe(4);
  expect([0, 1, 2, 3].map(i => f[36 + 16 * i + 7])).toEqual([2, -1, 1, -1]);
  expect(f[40]).toBe(3);
  expect(f[72]).toBe(1);
  const q = Array.from(f.slice(44, 48)) as Quat;
  expect(qRotate(q, [1, 0, 0])[2]).toBeCloseTo(1);
});

it('drops missing or severed parts instead of attaching prior faces to them', () => {
  const f = new Float32Array(FRAME_FLOATS);
  const missing = snapshotActor(40, [{ ...head(1), alive: false }], 0, null);
  packMotion(f, [missing], []);
  expect(f[33]).toBe(0);
});

it('tracks elbow rotation independently and keeps the captured forearm tag after a sever', () => {
  const bones = new Map<string, ResolvedBone>([
    ['upperArm.l', { head: [0, 2, 0], tail: [0, 1, 0] }],
    ['foreArm.l', { head: [0, 1, 0], tail: [0, 0, 0] }],
  ]);
  function pose(hand: Vec3, intact: boolean) {
    const arm: ClusterInfo = { ...head(0), limb: 'armL' };
    const actor = snapshotActor(0, intact ? [head(0), arm] : [arm], 0, null);
    poseDreamLimbs(actor, bones, {
      names: ['shoulderL', 'elbowL', 'handL'], points: [[0, 2, 0], [0, 1, 0], hand],
    }, 0);
    return actor;
  }
  const capture = pose([0, 0, 0], true);
  const hand: [number, number, number] = [0, 1, 1];
  const bent = pose(hand, false);
  hand[2] = 5;
  expect(bent.regions.map(r => r.bone)).toEqual(['upperArm.l', 'foreArm.l']);
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [bent], [capture]);
  expect(out[43]).toBe(0x21);
  expect(out[59]).toBe(0x31);
  expect([...out.slice(44, 48)]).toEqual([0, 0, 0, 1]);
  expect([...out.slice(64, 68)]).toEqual([0, 0, 0.5, 1]);
  const q = Array.from(out.slice(60, 64)) as Quat;
  expect(qRotate(q, [0, 0, 1])[1]).toBeCloseTo(-1);
});

const torsoPrim = (x: number): Primitive => ({
  a: [x, 1, 0], b: [x, 1, 0], radius: 0.15, scale: [1, 1, 1],
  orient: [0, 0, 0, 1], blendK: 0.02, limb: 'torso', cluster: 1,
});

it('reveals a moving crown only on its live actor and clears the range on respawn', () => {
  const clean = snapshotActor(0, [head(0), { ...head(0), limb: 'torso' }], 0, null);
  const other = snapshotActor(1, [head(1)], 0, null);
  const hit = (x: number) => ({ ...clean, wounds: poseWounds([torsoPrim(x)], [{
    primIdx: 0, local: [0, 0, 0.15], radius: 0.09, crown: true, type: 'blast', ageSec: 0,
  }], 0) });
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [hit(2), other], [other, clean]);
  const range = (i: number) => [...out.slice(WOUND_RANGES + 4*i, WOUND_RANGES + 4*i + 2)];
  expect([range(0), range(1), range(2)]).toEqual([[0, 1], [0, 1], [1, 1]]);
  expect(out[WOUND_DATA]).toBe(2);
  expect(out[WOUND_DATA + 2]).toBeCloseTo(0.15);
  expect(out[WOUND_DATA + 3]).toBeGreaterThan(0.09);
  expect(out[WOUND_DATA + 7]).toBeCloseTo(.09);
  packMotion(out, [{ ...clean, wounds: [{ center: [0, 0, 0], halfAxis: [0, .1, 0], radius: .02 }] }], [clean]);
  expect(out[WOUND_DATA + 7]).toBe(0);
  packMotion(out, [hit(3)], [hit(2)]);
  expect(out[WOUND_DATA]).toBe(3);
  packMotion(out, [clean], [hit(3)]);
  expect([range(0), range(1)]).toEqual([[0, 0], [0, 0]]);
});

it('runs the paint to the edge of a plain hole, and keeps it clear of torn flesh', () => {
  const hole = { primIdx: 0, local: [0, 0, .15] as Vec3, radius: .05, type: 'blast' as const, ageSec: 0 };
  const sign = (w: object, flapped = false) => {
    const out = new Float32Array(FRAME_FLOATS), at = snapshotActor(0, [head(0)], 0, null);
    packMotion(out, [{ ...at, wounds: poseWounds([torsoPrim(0)], [{ ...hole, ...w }], 0, () => flapped) }], [at]);
    return Math.sign(out[WOUND_DATA + 7]!);
  };
  expect(sign({})).toBe(-1);
  expect([sign({ crown: true }), sign({ tear: 1 }), sign({ injuryIgnored: true }), sign({}, true)]).toEqual([1, 1, 1, 1]);
});

it('uses a narrow segment for blade wounds and discards missing anchors', () => {
  const cut = { primIdx: 0, local: [0, 0, 0] as Vec3, radius: 0.25, type: 'blast' as const,
    ageSec: 0, shape: 'cut' as const, cutDir: [1, 0, 0] as Vec3, kerf: 0.01 };
  const masks = poseWounds([torsoPrim(0)], [cut, { ...cut, primIdx: 4 }], 0);
  expect(masks).toHaveLength(1);
  expect(masks[0]?.halfAxis).toEqual([0.25, 0, 0]);
  expect(masks[0]?.radius).toBeLessThan(0.04);
});

it('anchors arm detail to the saved soldier and clears it when toggled or reused', () => {
  const arm: ClusterInfo = { ...head(1), limb: 'armR' };
  const actor = { ...snapshotActor(5, [head(1), arm], 0, null), soldier: true, armDetail: true };
  actor.regions[1]!.bone = 'forearm.r';
  const saved = { ...actor, armSeed: 42 };
  const out = new Float32Array(FRAME_FLOATS);
  const mask = (current: typeof actor, captured: typeof actor) => {
    packMotion(out, [current], [captured]);
    return [out[WOUND_RANGES+3], out[WOUND_RANGES+7]];
  };
  expect(mask(actor, saved)).toEqual([0, 42]);
  expect(mask(actor, actor)).toEqual([0, 1]);
  expect(mask(Object.assign({}, actor, { staples: true }), saved)).toEqual([0, -42]);
  expect(mask({ ...actor, armDetail: false }, saved)).toEqual([0, 0]);
  expect(mask({ ...actor, soldier: false }, saved)).toEqual([0, 0]);
  expect(mask(actor, { ...saved, regions: saved.regions.slice(0, 1) })).toEqual([0, 0]);
});

it('leaves the painted gape at rest, swings with gait and snaps back during the attack', () => {
  const rest = zombieJaw(0, 0, null);
  expect(rest).toEqual({ drop: 0, drift: 0, curl: 0 });
  const step = zombieJaw(.21, 1, null);
  expect(step.drop).toBeGreaterThan(.015);
  expect(step.drift).toBeGreaterThan(0);
  expect(zombieJaw(.71, 1, null).drift).toBeCloseTo(-step.drift);
  expect(zombieJaw(.21, .5, null).drop).toBeCloseTo(step.drop / 2);
  expect(zombieJaw(.21, 1, .4)).toMatchObject({ curl: 1, drop: .047 });
  expect(zombieJaw(0, 0, .61).drop).toBeLessThan(0);
  expect(zombieJaw(0, 0, 1)).toEqual(rest);
});

it('packs independent jaw poses for actors sharing one look and drops missing or inactive heads', () => {
  const actor = snapshotActor(1, [head(0)], 0, null);
  actor.zombie = true;
  const saved = { ...actor, eyeRect: [.25,.125,.5,.5] as [number, number, number, number] };
  const walking = { ...actor, jaw: zombieJaw(.21, 1, null) };
  const attacking = { ...actor, jaw: zombieJaw(0, 0, .4) };
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [walking, attacking], [saved]);
  expect([out[WOUND_RANGES+2], out[WOUND_RANGES+6]]).toEqual([2, 3]);
  expect([...out.slice(JAWS, JAWS+4)]).toEqual(saved.eyeRect);
  expect(out[JAWS+4]).toBeCloseTo(walking.jaw.drop);
  expect(out[JAWS+12]).toBeCloseTo(attacking.jaw.drop);
  expect(out[JAWS+14]).toBe(1);
  for (const [current, capture] of [[actor, saved], [walking, actor],
    [attacking, { ...saved, regions: saved.regions.slice(0,0) }]] as const) {
    packMotion(out, [current], [capture]);
    expect(out[WOUND_RANGES+2]).toBe(1);
    expect(out.slice(JAWS).every(x => x === 0)).toBe(true);
  }
});

it('returns each split half to its captured face even when actors share a portrait', () => {
  const actor = snapshotActor(1, [head(1)], 0, null);
  const centre = actor.regions[0]!.center;
  const quat = qFromAxisAngle([0, 1, 0], .72);
  const frame = { centre, quat, radius: .13 };
  const both = splitWarpOf(forcedSplit('middle', 0, 0, .76)!, frame)!;
  const one = splitWarpOf(forcedSplit('middle', 1, .02, .9)!, frame)!;
  both.thetaM *= .7; // independent wobble
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [actor, { ...actor, split: both }, { ...actor, split: one }], [actor]);
  for (const [i, split] of [both, one].entries()) {
    const at = SPLITS + i*SPLIT_FLOATS;
    expect(out.slice(at, at+12)).toEqual(new Float32Array([
      ...split.h, split.r-REGION_MARGIN, ...split.n, split.d0, ...cross(split.n, split.a), i+2,
    ]));
    for (const side of [-1, 1]) {
      const eye = add(centre, qRotate(quat, [side*.035, .01, .074]));
      const { p, piece } = warpPoint(split, eye);
      expect(piece).toBe(side > 0 ? 1 : 2);
      const offset = at + (piece === 1 ? 12 : 16);
      const inverse = [...out.slice(offset, offset+4)] as Quat;
      const closed = add(split.h, qRotate(inverse, sub(p, split.h)));
      closed.forEach((v, k) => expect(v).toBeCloseTo(eye[k]!, 6));
    }
  }
  // A reset, a lost head or a stale saved look cannot reopen a live face.
  packMotion(out, [actor, { ...actor, split: both, regions: [] }], [{ ...actor, split: one }]);
  expect(out.slice(SPLITS).every(v => v === 0)).toBe(true);
});

it('tracks the slit per Iris head and preserves the kit on older looks and other sculpts', () => {
  const iris = snapshotActor(2, [head(0)], .4, null);
  iris.mauler = 'windlass-iris';
  const legacy = { ...iris };
  iris.pupil = [.4, 1.8, .9];
  const augur = snapshotActor(1, [head(2)], 0, null);
  augur.mauler = 'windlass-augur';
  const out = new Float32Array(FRAME_FLOATS);
  packMotion(out, [augur, iris], [iris, augur]);
  expect(out[51]).toBe(1.75);
  expect(out[67]).toBe(1.25);
  expect(out.slice(PUPILS, PUPILS + 4)).toEqual(new Float32Array([...iris.pupil, 2]));
  expect(out[PUPILS + 5]).toBeCloseTo(-Math.sin(.2));
  packMotion(out, [iris], [legacy]);
  expect(out[51]).toBe(1.75);
  expect(out[PUPILS + 3]).toBe(0);
});
