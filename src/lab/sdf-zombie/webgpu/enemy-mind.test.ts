// src/lab/sdf-zombie/webgpu/enemy-mind.test.ts
import { describe, it, expect } from 'vitest';
import { makeZombieMind, makeSoldierMind, makeSwordMind, makeMaulerMind, type MindInput } from './enemy-mind';
import { RAKE_TUNING, attackPose } from '../attack';
import { SOLDIER_TUNING } from '../soldier-brain';
import { BRAIN_TUNING } from '../brain';
import { SWORD_TUNING } from '../sword-swing';

/** The soldier's preferred range, derived so a retune cannot rot the fixture —
 *  see soldier-brain.test.ts's note. Zombie pursuit uses its own range below. */
const MID = SOLDIER_TUNING.preferredRange;

const DT = 1 / 60;

function mindInput(over: Partial<MindInput> = {}): MindInput {
  return {
    dt: DT,
    self: { x: 0, z: 0, yaw: 0, room: 3 },
    player: { x: 0, z: MID, room: 3 },
    alerted: false,
    hasToken: false,
    drift: 0,
    roll: 1,
    rollDrift: 0,
    ...over,
  };
}

describe('makeZombieMind', () => {
  it('wraps stepBrain and reports the zombie vocabulary in debug', () => {
    const m = makeZombieMind();
    const out = m.step(mindInput({
      player: { x: 0, z: BRAIN_TUNING.engageRange + 0.4, room: 3 },
    }));
    expect(out.attack).toBeNull();
    expect(out.fire).toBe(false);
    expect(out.faceHeading).toBeNull();
    expect(m.debug().state).toBe('pursue');
    expect(m.debug().side).toBe('R');
  });

  it('exposes engaged and committed, which the melee ring needs', () => {
    const m = makeZombieMind();
    const out = m.step(mindInput());
    expect(typeof out.engaged).toBe('boolean');
    expect(typeof out.committed).toBe('boolean');
  });

  it('staggers synchronously', () => {
    const m = makeZombieMind();
    m.step(mindInput());
    m.stagger();
    expect(m.debug().state).toBe('stagger');
    expect(m.step(mindInput()).halt).toBe(true);
  });
});

describe('Mauler claw rake', () => {
  const T = RAKE_TUNING;
  const near = (over: Partial<MindInput> = {}) => mindInput({
    player: { x: 0, z: T.reach, room: 3 }, hasToken: true, ...over,
  });

  it('only anticipates the strike on a clear running approach, and never grants extra reach', () => {
    const far = near({ player: { x: 0, z: 2.4, room: 3 }, travelSpeed: 1.92 });
    for (const change of [{ travelSpeed: 0 }, { hasToken: false }, { lineOfSight: false },
      { ordered: true }, { self: { ...far.self, yaw: Math.PI / 2 } }]) {
      expect(makeMaulerMind().step({ ...far, ...change }).attack).toBeNull();
    }
    const mind = makeMaulerMind();
    expect(mind.step(far)).toMatchObject({ halt: false, attack: { variant: 'rake' } });
    // Hold the body back as if blocked. Planned travel cannot deal damage.
    expect(mind.step({ ...far, dt: T.strikeEnd * T.swingSec + .01 }).contact).toBe(false);
    mind.stagger();
    expect(mind.step(far)).toMatchObject({ halt: true, attack: null, contact: false });
    expect(makeMaulerMind().step(near())).toMatchObject({ halt: true, attack: { variant: 'rake' } });
  });

  it.each([30, 60, 120])('alternates arms and connects once per swing at %i Hz', hz => {
    const mind = makeMaulerMind();
    const hits: string[] = [];
    for (let i = 0; i < 3 * hz; i++) {
      const out = mind.step(near({ dt: 1 / hz }));
      if (!out.contact) continue;
      const a = out.attack!;
      expect(a.variant).toBe('rake');
      expect(a.phase).toBeGreaterThanOrEqual(T.strikeEnd);
      expect(a.phase).toBeLessThan(T.strikeEnd + 1 / (T.swingSec * hz));
      expect(attackPose(a.phase, a.side, a.variant)).toEqual(attackPose(0, a.side, 'hook'));
      hits.push(a.side);
    }
    expect(hits).toEqual(['R', 'L']);
  });

  it('tracks a turning player until the coil ends, then commits and misses a sidestep', () => {
    const mind = makeMaulerMind();
    const stepAside = near({ player: { x: .5, z: 1.2, room: 3 } });
    expect(mind.step(stepAside).faceHeading).toBeCloseTo(Math.atan2(.5, 1.2));
    expect(mind.step({ ...stepAside, dt: T.windupEnd * T.swingSec + .01 }).faceHeading).toBe(0);
    expect(mind.step({ ...stepAside, dt: .18 }).contact).toBe(false);
    expect(mind.step(near()).contact).toBe(false);
  });

  it('checks reach, facing and visibility on the contact frame', () => {
    for (const target of [
      near({ player: { x: 0, z: T.reach + .01, room: 3 } }),
      near({ player: { x: 0, z: -1, room: 3 } }),
      near({ lineOfSight: false }),
    ]) {
      const mind = makeMaulerMind();
      mind.step(near());
      expect(mind.step({ ...target, dt: T.strikeEnd * T.swingSec + .01 }).contact).toBe(false);
      expect(mind.step(near()).contact).toBe(false);
    }
  });

  it('selects a surviving claw before winding up and cannot switch after a sever', () => {
    const mind = makeMaulerMind();
    const missing = { armR: true, armL: false, legL: false, legR: false };
    const dt = T.strikeEnd * T.swingSec + .01;
    expect(mind.step(near({ missing })).attack?.side).toBe('L');
    expect(mind.step(near({ missing, dt })).contact).toBe(true);
    const interrupted = makeMaulerMind();
    expect(interrupted.step(near()).attack?.side).toBe('R');
    expect(interrupted.step(near({ missing, dt })).contact).toBe(false);
    expect(interrupted.step(near({ missing: { ...missing, armL: true } })).attack).toBeNull();
    expect(interrupted.meleeCapable).toBe(false);
  });
});

describe('makeSoldierMind', () => {
  it('never emits an attack, and is never engaged or committed', () => {
    const m = makeSoldierMind();
    const out = m.step(mindInput());
    expect(out.attack).toBeNull();
    expect(out.engaged).toBe(false);
    expect(out.committed).toBe(false);
  });

  it('engages and reports the soldier vocabulary in debug', () => {
    const m = makeSoldierMind();
    m.step(mindInput({ mayFire: false }));
    expect(m.debug().state).toBe('engage');
    expect(m.debug().aimT).toBe(0);
  });

  it('surfaces faceHeading while aiming', () => {
    const m = makeSoldierMind();
    let out = m.step(mindInput({ roll: 0 }));
    for (let t = 0; t < 2 && m.debug().state !== 'aim'; t += DT) {
      out = m.step(mindInput({ roll: 0 }));
    }
    expect(m.debug().state).toBe('aim');
    expect(out.faceHeading).toBeCloseTo(0, 6);
    expect(out.halt).toBe(true);
  });

  it('staggers synchronously', () => {
    const m = makeSoldierMind();
    m.step(mindInput());
    m.stagger();
    expect(m.debug().state).toBe('stagger');
    expect(m.step(mindInput()).halt).toBe(true);
  });

  it('keeps soldier identity while becoming melee-capable after gun-arm loss', () => {
    const m = makeSoldierMind();
    expect(m.kind).toBe('soldier');
    m.step(mindInput({ missing: { armL: false, armR: true, legL: false, legR: false } }));
    expect(m.meleeCapable).toBe(true);
    expect(m.kind).toBe('soldier');
  });
});

const swordInput = (dist: number, over: Partial<MindInput> = {}): MindInput => ({
  dt: 1 / 60, self: { x: 0, z: 0, yaw: 0, room: 1 }, player: { x: 0, z: dist, room: 1 },
  alerted: true, hasToken: true, drift: 0, roll: 0.2, rollDrift: 0.5, ...over,
});

describe('makeSwordMind', () => {
  it('is a melee mind', () => {
    expect(makeSwordMind().meleeCapable).toBe(true);
  });

  it('cleaves inside reach and reports contact exactly once per swing', () => {
    const mind = makeSwordMind();
    let contacts = 0, swung = false;
    for (let i = 0; i < 180; i++) {
      const out = mind.step(swordInput(1.5));
      if (out.attack) { swung = true; expect(out.attack.variant).toBe('cleave'); }
      if (out.contact) contacts++;
      if (swung && !out.attack) break;
    }
    expect(swung).toBe(true);
    expect(contacts).toBe(1);
  });

  it('lunges from 2.6 m and emits an advance toward the player that sums to the lunge', () => {
    const mind = makeSwordMind();
    let total = 0, variant = '';
    for (let i = 0; i < 180; i++) {
      const out = mind.step(swordInput(2.6 - total));
      if (out.attack) variant = out.attack.variant;
      if (out.advance) {
        expect(out.advance[0]).toBeCloseTo(0, 6);
        expect(out.advance[2]).toBeGreaterThan(0);   // toward +z, the player
        total += out.advance[2];
      }
      if (variant && !out.attack) break;
    }
    expect(variant).toBe('lunge');
    expect(total).toBeCloseTo(Math.min(SWORD_TUNING.lungeDistance, 2.6 - SWORD_TUNING.lungeStopShort), 2);
  });

  it('the zombie mind never advances', async () => {
    const { makeZombieMind } = await import('./enemy-mind');
    const z = makeZombieMind();
    for (let i = 0; i < 120; i++) expect(z.step(swordInput(1.0)).advance ?? null).toBeNull();
  });
});
