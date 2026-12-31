// src/lab/sdf-zombie/webgpu/game-actor-rest-pose.test.ts
//
// inRestPose: what a living mesh is converted from. The view must hold the open rest pose while it is read, where the
// body stands, and the body must be left exactly as it was.
import { describe, expect, it } from 'vitest';
import venusBlobSrc from '../characters/venus.blob?raw';
import zombieBlobSrc from '../characters/zombie.blob?raw';
import { compileBlob, compileFace } from '../blob-compile';
import { parseBlob } from '../blob-parse';
import { buildBody, DEFAULT_BUILD_OPTS, type BuildResult } from '../build-body';
import { translateBody } from '../translate';
import { createZombieActor } from './game-actor';
import { headShape } from './game-zombie-face';
import { ROOMS, spawnPoints, wanderBounds } from './game-level';

function walked(src = zombieBlobSrc) {
  const doc = parseBlob(src), room = ROOMS[0]!, [x, , z] = spawnPoints(room)[0]!;
  let shown: BuildResult | null = null;
  const faces: unknown[] = [];
  const view = { setRootShift() {}, setHeadRotation() {}, setTime() {}, update(b: BuildResult) { shown = b; }, setHeadShape(centre: unknown, axes: unknown) { faces.push({ centre, axes }); } };
  const actor = createZombieActor({
    id: 1, room: room.id, body: translateBody(buildBody(compileBlob(doc, compileFace(doc)), DEFAULT_BUILD_OPTS, {}), [x, 0, z]),
    view: view as never, start: [x, 0, z], seed: 1337, bounds: wanderBounds(room), furniture: [],
  });
  for (let f = 0; f < 90; f++) actor.step(1 / 60);
  return { actor, view, faces, shown: () => shown! };
}

describe('inRestPose', () => {
  it('shows the open pose where the body stands, then puts its own pose back', () => {
    const { actor, shown } = walked();
    const before = actor.posed(), joints = actor.rigJoints().points;
    let read: BuildResult | null = null;
    expect(actor.inRestPose(() => { read = shown(); })).toBe(true);
    const x = (b: BuildResult, bone: RegExp) => { const p = b.prims.filter(q => bone.test(q.bone ?? "")); return p.reduce((s, q) => s + q.b[0], 0) / p.length; };
    const z = (b: BuildResult, bone: RegExp) => { const p = b.prims.filter(q => bone.test(q.bone ?? "")); return p.reduce((s, q) => s + q.b[2], 0) / p.length; };
    const span = Math.hypot(x(read!, /forearm\.l/i) - x(read!, /forearm\.r/i), z(read!, /forearm\.l/i) - z(read!, /forearm\.r/i));
    expect(span).toBeGreaterThan(0.9);
    expect(Math.hypot(x(read!, /pelvis/i) - x(before, /pelvis/i), z(read!, /pelvis/i) - z(before, /pelvis/i))).toBeLessThan(0.1);
    expect(actor.posed()).toBe(before);
    expect(shown()).toBe(before);
    expect(actor.rigJoints().points).toEqual(joints);
  });
  it('does not change how the body moves afterwards', () => {
    const a = walked(), b = walked();
    a.actor.inRestPose(() => {});
    for (let f = 0; f < 60; f++) { a.actor.step(1 / 60); b.actor.step(1 / 60); }
    expect(a.actor.rigJoints().points).toEqual(b.actor.rigJoints().points);
  });
  it('puts the pose back even if the reader throws', () => {
    const { actor, shown } = walked(), before = actor.posed();
    expect(() => actor.inRestPose(() => { throw new Error('x'); })).toThrow('x');
    expect(shown()).toBe(before);
  });
  // Venus: her painted hair is bigger than her skull, and the tick's headShape counts it.
  it('moves the painted face with the pose, then leaves it where the tick would', () => {
    const { actor, faces, shown } = walked(venusBlobSrc);
    faces.length = 0;
    let read: unknown;
    actor.inRestPose(() => { read = headShape(shown()); });
    expect(faces).toEqual([read, headShape(actor.drawnBody())]);
  });
});
