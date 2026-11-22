// src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts
import { describe, it, expect } from 'vitest';
import {
  CANNON, makeCannonState, cannonReady, fireCannon, reloadCannon, stepCannon,
  cannonBeat, cannonBreech, cannonReloadPose, cannonRecoil, cannonCartridge,
  cannonSupportHand, type CannonV3,
} from './game-hand-cannon';

const fired = () => fireCannon(makeCannonState());
/** A just-fired state stepped to `reloadAge` seconds into its reload. */
const atReload = (reloadAge: number) => stepCannon(fired(), CANNON.fireLeadSec + reloadAge);

describe('hand cannon state', () => {
  it('starts loaded and ready; fires once, then refuses', () => {
    const s = makeCannonState();
    expect(cannonReady(s)).toBe(true);
    const f = fireCannon(s);
    expect(f).not.toBe(s);
    expect(f.loaded).toBe(false);
    expect(f.spent).toBe(true);
    expect(f.shots).toBe(1);
    expect(fireCannon(f)).toBe(f);
  });

  it('starts its reload on its own once the recoil settles, and is ready after reloadSec', () => {
    const f = fired();
    expect(stepCannon(f, CANNON.fireLeadSec - 0.01).reloadAge).toBe(Infinity);
    const r = stepCannon(stepCannon(f, CANNON.fireLeadSec - 0.01), 0.02);
    expect(r.reloadAge).toBeCloseTo(0.01, 6);
    const done = stepCannon(r, CANNON.reloadSec);
    expect(done.loaded).toBe(true);
    expect(done.spent).toBe(false);
    expect(done.reloadAge).toBe(Infinity);
    expect(cannonReady(stepCannon(done, 0))).toBe(true);
  });

  it('spends one long frame across fire, reload and ready', () => {
    const s = stepCannon(fired(), CANNON.fireLeadSec + CANNON.reloadSec + 0.5);
    expect(s.loaded).toBe(true);
    expect(cannonReady(s)).toBe(true);
  });

  it('ignores a non-positive or non-finite step', () => {
    const f = fired();
    expect(stepCannon(f, 0)).toBe(f);
    expect(stepCannon(f, -1)).toBe(f);
    expect(stepCannon(f, NaN)).toBe(f);
  });

  it('refuses a manual reload during the recoil and during a reload; allows one when loaded', () => {
    const f = fired();
    expect(reloadCannon(f)).toBe(f);
    const mid = atReload(0.5);
    expect(reloadCannon(mid)).toBe(mid);
    const r = reloadCannon(makeCannonState());
    expect(r.reloadAge).toBe(0);
    expect(r.loaded).toBe(false);
    expect(r.spent).toBe(false);
  });
});

describe('hand cannon beats', () => {
  it('runs the beats in order through one reload', () => {
    const seen: string[] = [];
    let s = fired();
    for (let i = 0; i < 400; i++) {
      const b = cannonBeat(s);
      if (seen[seen.length - 1] !== b) seen.push(b);
      s = stepCannon(s, 1 / 200);
    }
    expect(seen).toEqual(['fire', 'reach', 'twist', 'withdraw', 'swing', 'extract', 'fetch', 'carry',
      'insert', 'regrip', 'shut', 'push', 'lock', 'settle', 'ready']);
  });
});

describe('screw breech', () => {
  it('is shut at rest and fully open at swingSec', () => {
    expect(cannonBreech(Infinity)).toEqual({ twist: 0, withdraw: 0, swing: 0 });
    expect(cannonBreech(0)).toEqual({ twist: 0, withdraw: 0, swing: 0 });
    expect(cannonBreech(CANNON.swingSec)).toEqual({ twist: 1, withdraw: 1, swing: 1 });
    expect(cannonBreech(CANNON.seatSec)).toEqual({ twist: 1, withdraw: 1, swing: 1 });
    expect(cannonBreech(CANNON.lockSec)).toEqual({ twist: 0, withdraw: 0, swing: 0 });
  });

  it('never backs out before it is unlocked, and never swings before it is clear of the threads', () => {
    for (let t = 0; t <= CANNON.reloadSec; t += 0.002) {
      const b = cannonBreech(t);
      for (const v of [b.twist, b.withdraw, b.swing]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      if (b.withdraw > 1e-9) expect(b.twist).toBeCloseTo(1, 9);
      if (b.swing > 1e-9) expect(b.withdraw).toBeCloseTo(1, 9);
    }
  });
});

describe('gun pose and recoil', () => {
  it('rests at both ends of the reload and presents the breech while it is open', () => {
    expect(cannonReloadPose(0)).toEqual(cannonReloadPose(CANNON.reloadSec));
    expect(cannonReloadPose(0).yaw).toBe(0);
    expect(cannonReloadPose(CANNON.seatSec).yaw).toBeGreaterThan(20);
  });

  it('kicks up and back, then is exactly zero once the recoil settles', () => {
    const peak = cannonRecoil(0.04);
    expect(peak.pitch).toBeGreaterThan(10);
    expect(peak.dz).toBeGreaterThan(0.05);
    expect(cannonRecoil(CANNON.fireLeadSec)).toEqual(cannonRecoil(Infinity));
    expect(cannonRecoil(CANNON.fireLeadSec).pitch).toBe(0);
  });
});

describe('cartridge', () => {
  it('stays seated while the breech opens, flies out, is carried, inserted and seated', () => {
    expect(cannonCartridge(CANNON.swingSec - 0.01, true).seated).toBe(true);
    expect(cannonCartridge(CANNON.swingSec - 0.01, true).extractM).toBe(0);
    expect(cannonCartridge(CANNON.ejectSec - 1e-6, true).extractM).toBeCloseTo(CANNON.caseLengthM, 4);
    const out = cannonCartridge(CANNON.ejectSec + 0.1, true);
    expect(out.seated).toBe(false);
    expect(out.eject).not.toBeNull();
    expect(cannonCartridge((CANNON.fetchSec + CANNON.stageSec) / 2, true).carry).not.toBeNull();
    expect(cannonCartridge((CANNON.stageSec + CANNON.seatSec) / 2, true).insert).not.toBeNull();
    expect(cannonCartridge(CANNON.seatSec, true).seated).toBe(true);
  });
});

describe('support hand', () => {
  const fore: CannonV3 = [0, -0.2, -0.5];
  const handle: CannonV3 = [0.05, -0.1, -0.25];
  const stage: CannonV3 = [0.02, -0.12, -0.22];
  const seat: CannonV3 = [0.02, -0.12, -0.24];
  // A key reached by interpolation (u = 1) can be off by one ulp, so compare per component.
  const near = (got: CannonV3, want: CannonV3) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
  it('holds the fore-grip at rest, the live handle while it unlocks and swings, and stages the round', () => {
    near(cannonSupportHand(0, fore, handle, stage, seat), fore);
    near(cannonSupportHand(CANNON.reachSec, fore, handle, stage, seat), handle);
    near(cannonSupportHand(CANNON.withdrawSec, fore, handle, stage, seat), handle);
    near(cannonSupportHand(CANNON.stageSec, fore, handle, stage, seat), stage);
    near(cannonSupportHand(CANNON.shutSec, fore, handle, stage, seat), handle);
    near(cannonSupportHand(CANNON.reloadSec, fore, handle, stage, seat), fore);
  });
  it('rides the handle exactly (same reference) between two handle keys', () => {
    expect(cannonSupportHand(CANNON.withdrawSec, fore, handle, stage, seat)).toBe(handle);
    expect(cannonSupportHand(CANNON.shutSec, fore, handle, stage, seat)).toBe(handle);
  });
});
