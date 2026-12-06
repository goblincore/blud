// src/lab/sdf-zombie/characters/eggwalker-blob.test.ts
//
// Pins the egg walker's structural risks (eggwalker.blob):
//   * its legs are the butcher's digitigrade legs on the zombie's three leg bones, longer (x1.265): the zigzag must
//     survive the real motion pipeline as the butcher's does (butcher-blob.test.ts says why that is the risk);
//   * it has no arms, but stepMotion reads the arm chain unguarded, so the rig carries vestigial arm bones; without
//     them the lab threw every frame. Stepping the motion here is what catches that;
//   * everything above the hips rides the pelvis `rigid`, so the egg, its contents and the guns never move against
//     each other: the curled mass keeps its place over the hips while it walks;
//   * its size: about 2.3 m (owner, 2026-12-05), toes on the floor.
// What it looks like is a question for frames (blob:shot), not this file.
import { describe, it, expect } from 'vitest';
import src from './eggwalker.blob?raw';
import { parseBlob } from '../blob-parse';
import { compileBlob, compileFace } from '../blob-compile';
import { buildBody } from '../build-body';
import { sdBody } from '../validate';
import { characterEntry } from '../character-registry';
import { makeActorMotion, stepActorMotion, emptyActorSignals } from '../actor';
import { makeRng } from '../wander';
import type { Vec3 } from '../types';

const doc = parseBlob(src);
const body = buildBody(compileBlob(doc, compileFace(doc)));
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Signed forward offset (along `fwd`) of `mid` from the straight line a -> b, at mid's height. */
function fold(a: Vec3, mid: Vec3, b: Vec3, fwd: Vec3): number {
  const t = (mid[1] - a[1]) / (b[1] - a[1]);
  const onLine: Vec3 = [a[0] + (b[0] - a[0]) * t, mid[1], a[2] + (b[2] - a[2]) * t];
  const d = sub(mid, onLine);
  return d[0] * fwd[0] + d[2] * fwd[2];
}

describe('eggwalker', () => {
  it('builds clean, with the leg chain and the vestigial arms', () => {
    expect(body.errors).toEqual([]);
    for (const b of ['thigh.l', 'shin.l', 'foot.l', 'upperarm.l', 'forearm.l', 'hand.l']) expect(body.bones.has(b), b).toBe(true);
  });

  it('is about 2.3 m tall with its toes on the floor (the shell tops it, egg-shell-look.ts)', () => {
    const foot = body.bones.get('foot.l')!;
    expect(foot.tail[1], 'toe joint at the floor').toBeLessThan(0.05);
    const shell = characterEntry('eggwalker').shell!;
    const pelvisHead = body.bones.get('pelvis')!.head;
    const top = pelvisHead[1] + shell.centre[1] + shell.semi[1];
    expect(top).toBeGreaterThan(2.15);
    expect(top).toBeLessThan(2.40);
  });

  it('the curled mass is inside the shell (what shows through it, and what shots hit)', () => {
    const shell = characterEntry('eggwalker').shell!;
    const h = body.bones.get('pelvis')!.head;
    const c: Vec3 = [h[0] + shell.centre[0], h[1] + shell.centre[1], h[2] + shell.centre[2]];
    expect(sdBody(c, body), 'flesh at the egg\'s centre').toBeLessThan(0);
    // and none of the body pokes out through the top of the shell
    expect(sdBody([c[0], c[1] + shell.semi[1] * 0.98, c[2]], body)).toBeGreaterThan(0);
  });

  it('walks: the zigzag survives the real motion pipeline, and the egg rides the hips rigidly', () => {
    const m = makeActorMotion(body, { seed: 7 });
    expect(m.motionJoints, 'every rig point must map to a gait joint').not.toBeNull();
    const J = m.motionJoints!.index;
    const profile = characterEntry('eggwalker').profile;
    const rng = makeRng(7);
    let minKnee = Infinity, maxHock = -Infinity;
    for (let i = 0; i < 360; i++) {
      stepActorMotion(m, {
        current: body, dt: 1 / 60, wander: true, armStyle: undefined,
        headingFollow: 1, gazeFollow: 1, bounds: { minX: -50, maxX: 50, minZ: -50, maxZ: 50 },
        rng, signals: emptyActorSignals(), profile, forceSpeed: profile.cruise,
      });
      if (i < 60) continue;
      const fwd: Vec3 = [Math.sin(m.lastBodyYaw), 0, Math.cos(m.lastBodyYaw)];
      const P = (k: number) => m.bound.rig.points[k]!.pos as Vec3;
      for (const s of ['L', 'R'] as const) {
        const hip = P(J[`hip${s}`]!), knee = P(J[`knee${s}`]!), hock = P(J[`foot${s}`]!), toe = P(J[`toe${s}`]!);
        minKnee = Math.min(minKnee, fold(hip, knee, hock, fwd));
        maxHock = Math.max(maxHock, fold(knee, hock, toe, fwd));
      }
    }
    expect(minKnee, 'knee never folds backward').toBeGreaterThan(0.05);
    expect(maxHock, 'hock never folds forward').toBeLessThan(-0.05);
  });

  it('is a rigid-frame gunner firing from the cannon\'s muzzle', () => {
    const p = characterEntry('eggwalker').profile;
    expect(p.rigidFrame).toBe(true);
    expect(p.gunner?.weapon).toBe('rocket');
    expect(p.spit?.from).toBe('pelvis');
    // the muzzle is out in front of the egg's nose (the shell reaches z 0.73)
    expect(p.spit!.offset[2]).toBeGreaterThan(0.9);
  });
});
