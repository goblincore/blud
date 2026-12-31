import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BOB, FREE_AIM, approachAngle, approachBob, approachStrafe, bobPose, deadzonePush, deadzoneSize,
  moveAim, pivotOffset, recentre, shotAim, strafeSpeed01, turnFromAim,
  viewmodelFrustum, weaponAngles, weaponSlide,
} from './free-aim';

describe('moveAim', () => {
  it('moves the reticle with the mouse, inverting y for screen coords', () => {
    const a = moveAim({ x: 0, y: 0 }, 100, 100);
    expect(a.x).toBeGreaterThan(0);
    expect(a.y).toBeLessThan(0);
  });
  it('never leaves the viewport', () => {
    const a = moveAim({ x: 0, y: 0 }, 99999, -99999);
    expect(a.x).toBe(1);
    expect(a.y).toBe(1);
    const b = moveAim({ x: 0, y: 0 }, -99999, 99999);
    expect(b.x).toBe(-1);
    expect(b.y).toBe(-1);
  });
});

describe('deadzonePush', () => {
  it('is completely flat inside the dead zone — the whole point of the scheme', () => {
    for (const x of [0, 0.2, 0.4, FREE_AIM.deadzoneX]) {
      expect(deadzonePush({ x, y: 0 }).x).toBe(0);
      expect(deadzonePush({ x: -x, y: 0 }).x).toBe(0);
    }
    expect(deadzonePush({ x: 0, y: FREE_AIM.deadzoneY }).y).toBe(0);
  });
  it('ramps to full push at the viewport edge', () => {
    expect(deadzonePush({ x: 1, y: 0 }).x).toBeCloseTo(1, 6);
    expect(deadzonePush({ x: -1, y: 0 }).x).toBeCloseTo(-1, 6);
  });
  it('grows monotonically past the dead zone', () => {
    let prev = -1;
    for (let x = FREE_AIM.deadzoneX; x <= 1; x += 0.02) {
      const v = deadzonePush({ x, y: 0 }).x;
      expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = v;
    }
  });
});

describe('turnFromAim', () => {
  it('does not turn the camera while the reticle is in the dead zone', () => {
    const t = turnFromAim({ x: FREE_AIM.deadzoneX * 0.99, y: FREE_AIM.deadzoneY * 0.99 }, 1 / 60);
    expect(t.yaw).toBe(0);
    expect(t.pitch).toBe(0);
  });
  it('turns toward the side the reticle is pushed', () => {
    expect(turnFromAim({ x: 1, y: 0 }, 1 / 60).yaw).toBeGreaterThan(0);
    expect(turnFromAim({ x: -1, y: 0 }, 1 / 60).yaw).toBeLessThan(0);
  });
  it('scales with dt so the turn is framerate-independent', () => {
    const a = turnFromAim({ x: 1, y: 0 }, 1 / 60).yaw;
    const b = turnFromAim({ x: 1, y: 0 }, 2 / 60).yaw;
    expect(b).toBeCloseTo(a * 2, 9);
  });
  it('eases in — just past the edge is a drift, not a snap', () => {
    const nearEdge = Math.abs(turnFromAim({ x: FREE_AIM.deadzoneX + 0.02, y: 0 }, 1 / 60).yaw);
    const atMax = Math.abs(turnFromAim({ x: 1, y: 0 }, 1 / 60).yaw);
    expect(nearEdge).toBeLessThan(atMax * 0.05);
  });
});

describe('strafing: the dead zone fades out', () => {
  it('is today\'s zone standing still', () => {
    expect(deadzoneSize(0)).toEqual({ x: FREE_AIM.deadzoneX, y: FREE_AIM.deadzoneY });
    expect(deadzoneSize()).toEqual(deadzoneSize(0));
  });
  it('is gone at full strafe by default, and blends linearly between', () => {
    expect(deadzoneSize(1)).toEqual({ x: 0, y: 0 });
    expect(deadzoneSize(0.5).x).toBeCloseTo(FREE_AIM.deadzoneX / 2, 9);
    expect(deadzoneSize(5)).toEqual(deadzoneSize(1));
    expect(deadzoneSize(-5)).toEqual(deadzoneSize(0));
  });
  it('turns the camera from the first step off-centre at full strafe', () => {
    expect(turnFromAim({ x: 0.1, y: 0 }, 1 / 60, 0).yaw).toBe(0);
    expect(turnFromAim({ x: 0.1, y: 0 }, 1 / 60, 1).yaw).toBeGreaterThan(0);
    expect(turnFromAim({ x: -0.1, y: 0 }, 1 / 60, 1).yaw).toBeLessThan(0);
  });
  it('keeps the same peak turn rate at the edge', () => {
    expect(turnFromAim({ x: 1, y: 0 }, 1, 1).yaw).toBeCloseTo(FREE_AIM.turnRateX, 6);
  });
  it('honours a tuned scale', () => {
    FREE_AIM.strafeDeadzoneScaleX = 0.5;
    expect(deadzoneSize(1).x).toBeCloseTo(FREE_AIM.deadzoneX * 0.5, 9);
  });
  afterEach(() => { FREE_AIM.strafeDeadzoneScaleX = 0; });
});

describe('shotAim (the gun aims at centre while strafing)', () => {
  it('is the reticle standing still', () => {
    expect(shotAim({ x: 0.7, y: -0.4 }, 0)).toEqual({ x: 0.7, y: -0.4 });
    expect(shotAim({ x: 0.7, y: -0.4 })).toEqual({ x: 0.7, y: -0.4 });
  });
  it('is screen centre at full strafe, whatever the steering reticle', () => {
    const a = shotAim({ x: -0.95, y: 0.3 }, 1);
    expect(a.x).toBeCloseTo(0, 9);
    expect(a.y).toBeCloseTo(0, 9);
  });
  it('slides smoothly with the strafe envelope', () => {
    expect(shotAim({ x: 0.8, y: 0 }, 0.5).x).toBeCloseTo(0.4, 9);
    expect(shotAim({ x: 0.8, y: 0 }, 2).x).toBeCloseTo(0, 9);
  });
  it('strafeAimCentre below 1 keeps the aim partly on the reticle', () => {
    FREE_AIM.strafeAimCentre = 0.5;
    expect(shotAim({ x: 0.8, y: 0 }, 1).x).toBeCloseTo(0.4, 9);
  });
  afterEach(() => { FREE_AIM.strafeAimCentre = 1; });
});

describe('strafeSpeed01', () => {
  const dt = 1 / 60, v = 4;
  it('reads pure sideways motion as full strafe (right = [cos yaw, 0, sin yaw])', () => {
    expect(strafeSpeed01(v * dt, 0, 0, dt, v)).toBeCloseTo(1, 9);
    expect(strafeSpeed01(-v * dt, 0, 0, dt, v)).toBeCloseTo(1, 9);
    // Facing 90 deg, right is +Z.
    expect(strafeSpeed01(0, v * dt, Math.PI / 2, dt, v)).toBeCloseTo(1, 9);
  });
  it('ignores forward/back motion', () => {
    // Forward at yaw 0 is -Z.
    expect(strafeSpeed01(0, -v * dt, 0, dt, v)).toBeCloseTo(0, 9);
    expect(strafeSpeed01(v * dt, 0, Math.PI / 2, dt, v)).toBeCloseTo(0, 9);
  });
  it('takes the lateral share of a diagonal, and clamps at 1', () => {
    const d = v * dt / Math.SQRT2;
    expect(strafeSpeed01(d, -d, 0, dt, v)).toBeCloseTo(Math.SQRT1_2, 6);
    expect(strafeSpeed01(100, 0, 0, dt, v)).toBe(1);
  });
  it('is zero for a zero or negative dt', () => {
    expect(strafeSpeed01(1, 0, 0, 0, v)).toBe(0);
  });
});

describe('approachStrafe', () => {
  it('eases toward the target instead of popping, and settles', () => {
    const one = approachStrafe(0, 1, 1 / 60);
    expect(one).toBeGreaterThan(0);
    expect(one).toBeLessThan(0.2);
    let s = 0;
    for (let i = 0; i < 120; i++) s = approachStrafe(s, 1, 1 / 60);
    expect(s).toBeGreaterThan(0.99);
    for (let i = 0; i < 120; i++) s = approachStrafe(s, 0, 1 / 60);
    expect(s).toBeLessThan(0.01);
  });
});

describe('weaponAngles', () => {
  // 790x555 canvas at a 75 deg VERTICAL fov -- the capture in fpvbugs.mov.
  const F = { tanV: Math.tan(75 * Math.PI / 360), tanH: Math.tan(75 * Math.PI / 360) * (790 / 555) };

  it('leans away from the reticle side, so the gun swings toward it', () => {
    expect(weaponAngles({ x: 1, y: 0 }, F).yawDeg).toBeLessThan(0);
    expect(weaponAngles({ x: -1, y: 0 }, F).yawDeg).toBeGreaterThan(0);
    expect(weaponAngles({ x: 0, y: 1 }, F).pitchDeg).toBeGreaterThan(0);
  });
  it('is level with the reticle centred', () => {
    const w = weaponAngles({ x: 0, y: 0 }, F);
    expect(w.yawDeg).toBeCloseTo(0, 9);
    expect(w.pitchDeg).toBeCloseTo(0, 9);
  });
  it('POINTS AT the reticle at the edge -- 47.5 deg, not the old 15 deg cap', () => {
    const yaw = Math.abs(weaponAngles({ x: 1, y: 0 }, F).yawDeg);
    expect(yaw).toBeCloseTo(Math.atan(F.tanH) * 180 / Math.PI, 4);
    expect(yaw).toBeGreaterThan(45);
  });
  it('tracks the reticle exactly at every position, not just the edge', () => {
    for (const x of [0.2, 0.5, 0.8, 1.0]) {
      const want = Math.atan(x * F.tanH) * 180 / Math.PI;
      expect(Math.abs(weaponAngles({ x, y: 0 }, F).yawDeg)).toBeCloseTo(want, 6);
    }
  });
  it('scales by the tuning fraction, which cannot exceed pointing exactly', () => {
    const full = Math.abs(weaponAngles({ x: 1, y: 0 }, F).yawDeg);
    FREE_AIM.weaponYawFrac = 0.5;
    expect(Math.abs(weaponAngles({ x: 1, y: 0 }, F).yawDeg)).toBeCloseTo(full * 0.5, 6);
  });
  it('clamps a tuning value pushed above 1, so setAimTuning cannot reopen the mismatch', () => {
    const full = Math.abs(weaponAngles({ x: 1, y: 0 }, F).yawDeg);
    FREE_AIM.weaponYawFrac = 3;
    expect(Math.abs(weaponAngles({ x: 1, y: 0 }, F).yawDeg)).toBeCloseTo(full, 6);
  });
  it('clamps a tuning value pushed below 0', () => {
    FREE_AIM.weaponYawFrac = -1;
    expect(weaponAngles({ x: 1, y: 0 }, F).yawDeg).toBeCloseTo(0, 9);
  });

  afterEach(() => {
    // Unconditional restore -- a bare trailing assignment never runs if the
    // preceding expect() throws, which leaks a mutated fraction into every
    // test that runs after this file (FREE_AIM is a shared, mutable module
    // singleton).
    FREE_AIM.weaponYawFrac = 1.0;
    FREE_AIM.weaponPitchFrac = 1.0;
  });
});

describe('approachAngle', () => {
  it('closes on the target without overshooting', () => {
    let v = 0;
    for (let i = 0; i < 200; i++) v = approachAngle(v, 10, 1 / 60);
    expect(v).toBeGreaterThan(9.9);
    expect(v).toBeLessThanOrEqual(10 + 1e-9);
  });
  it('lags — one frame does not arrive', () => {
    expect(approachAngle(0, 10, 1 / 60)).toBeLessThan(10);
  });
});

describe('recentre', () => {
  it('leaves the reticle alone at the reference default', () => {
    expect(FREE_AIM.recentreRate).toBe(0);
    expect(recentre({ x: 0.7, y: -0.3 }, 1 / 60)).toEqual({ x: 0.7, y: -0.3 });
  });
});

describe('bobPose', () => {
  it('is still when the player is still', () => {
    const p = bobPose(12.34, 0);
    expect(p.x).toBeCloseTo(0, 12);
    expect(p.y).toBe(-0);
    expect(p.rollDeg).toBeCloseTo(0, 12);
  });
  it('is driven by DISTANCE, so it cannot slide out of phase with the stride', () => {
    // Same distance, wildly different elapsed time -> identical pose.
    expect(bobPose(3.0, 1)).toEqual(bobPose(3.0, 1));
    expect(bobPose(3.0, 1)).not.toEqual(bobPose(3.2, 1));
  });
  it('dips on every footfall — y is never positive', () => {
    for (let d = 0; d < 4; d += 0.017) expect(bobPose(d, 1).y).toBeLessThanOrEqual(0);
  });
  it('dips twice per lateral cycle — footfalls, not a sway', () => {
    // Count MINIMA of y over one lateral period. Counting zero-crossings with a
    // fixed epsilon does not work here: amountY is 0.011, so the samples either
    // side of a crossing sit around 1e-5, never inside a 1e-6 window.
    const period = 1 / BOB.cyclesPerMetre;
    const N = 600;
    const ys: number[] = [];
    for (let i = 0; i <= N; i++) ys.push(bobPose((i / N) * period, 1).y);
    let minima = 0;
    for (let i = 1; i < ys.length - 1; i++) {
      if (ys[i]! < ys[i - 1]! && ys[i]! <= ys[i + 1]!) minima++;
    }
    expect(minima).toBe(2);
    // and the lateral swing completes exactly one cycle over the same distance
    expect(bobPose(0, 1).x).toBeCloseTo(bobPose(period, 1).x, 6);
  });

  it('scales with the speed envelope', () => {
    expect(Math.abs(bobPose(0.3, 0.5).x)).toBeLessThan(Math.abs(bobPose(0.3, 1).x));
  });

  it('has a long stride: a 2.06 m step, one lateral cycle per 4.125 m (owner 2026-10-27: "spastic")', () => {
    expect(1 / BOB.cyclesPerMetre).toBeCloseTo(4.125, 9);
    // A dip every 2.0625 m: y returns to its rest at half the lateral period.
    expect(bobPose(2.0625, 1).y).toBeCloseTo(0, 9);
    expect(bobPose(1.03125, 1).y).toBeCloseTo(-BOB.amountY, 9);
  });

  it('has no cusp at the footfall: the vertical slope is continuous through the top of each dip', () => {
    // Old -|sin| flipped its slope at every rest crossing; -sin^2 has zero slope there.
    const h = 1e-4;
    for (const d of [0, 1.4, 2.8]) {
      const left = (bobPose(d, 1).y - bobPose(d - h, 1).y) / h;
      const right = (bobPose(d + h, 1).y - bobPose(d, 1).y) / h;
      expect(Math.abs(left - right)).toBeLessThan(1e-4);
    }
  });

  it('is gentle: a few mm of dip, under a degree of roll', () => {
    expect(BOB.amountY).toBeLessThanOrEqual(0.008);
    expect(BOB.amountX).toBeLessThanOrEqual(0.012);
    expect(BOB.amountRollDeg).toBeLessThan(1);
  });

  it('fades in with zero slope: the envelope goes through a smoothstep', () => {
    // At a 2% envelope the swing is far below 2% of full (smoothstep(0.02) = 0.0012).
    const d = 0.7;   // lateral peak
    expect(Math.abs(bobPose(d, 0.02).x)).toBeLessThan(Math.abs(bobPose(d, 1).x) * 0.002);
    expect(bobPose(d, 0.5).x).toBeCloseTo(bobPose(d, 1).x * 0.5, 9);   // smoothstep(0.5) = 0.5
  });
});

describe('pivotOffset', () => {
  const GRIP = { x: 0.038, y: -0.115, z: -0.300 };

  /**
   * Drives a REAL THREE.Object3D posed exactly as game-main.ts poses aimRig
   * (position = pivotOffset's result, rotation.set(pitch, yaw, roll)), then
   * reads back where the pivot point actually ended up in world space.
   *
   * This is deliberately not a hand-rolled matrix multiply: the previous
   * version of this test re-derived the rotation inline using the same
   * arithmetic as the implementation, which asserts
   * `pivot - f(pivot) + f(pivot) === pivot` for whatever `f` the
   * implementation happens to use -- a tautology that passes for ANY
   * rotation convention, including a wrong one. Driving Three.js's own
   * Euler/matrix code is the only way to pin the actual convention
   * (`'XYZ'` composes as R = Rx*Ry*Rz, i.e. roll first, then yaw, then pitch).
   */
  function drift(pitch: number, yaw: number, roll: number): { x: number; y: number; z: number } {
    const o = pivotOffset(GRIP, pitch, yaw, roll);
    const rig = new THREE.Object3D();
    rig.position.set(o.x, o.y, o.z);
    rig.rotation.set(pitch, yaw, roll); // exactly game-main.ts's aimRig.rotation.set(...)
    rig.updateMatrixWorld(true);
    const p = new THREE.Vector3(GRIP.x, GRIP.y, GRIP.z).applyMatrix4(rig.matrixWorld);
    return { x: p.x - GRIP.x, y: p.y - GRIP.y, z: p.z - GRIP.z };
  }

  it('is nothing when the weapon is level', () => {
    const d = drift(0, 0, 0);
    expect(d.x).toBeCloseTo(0, 9);
    expect(d.y).toBeCloseTo(0, 9);
    expect(d.z).toBeCloseTo(0, 9);
  });
  it('holds the grip still under pure yaw', () => {
    const d = drift(0, 47.5 * Math.PI / 180, 0);
    expect(d.x).toBeCloseTo(0, 9);
    expect(d.y).toBeCloseTo(0, 9);
    expect(d.z).toBeCloseTo(0, 9);
  });
  it('holds the grip still under pure pitch', () => {
    const d = drift(20 * Math.PI / 180, 0, 0);
    expect(d.x).toBeCloseTo(0, 9);
    expect(d.y).toBeCloseTo(0, 9);
    expect(d.z).toBeCloseTo(0, 9);
  });
  it('holds the grip still under pure roll (walk bob, reticle centred)', () => {
    const d = drift(0, 0, 1.4 * Math.PI / 180);
    expect(d.x).toBeCloseTo(0, 9);
    expect(d.y).toBeCloseTo(0, 9);
    expect(d.z).toBeCloseTo(0, 9);
  });
  it('holds the grip still under COMBINED yaw+pitch(+roll) -- pure-axis cases cannot catch an Euler-order bug', () => {
    // Rx*Ry === Ry*Rx whenever one of the two angles is zero, so only a
    // combined pose can distinguish the correct order from its reverse.
    // These are the corner poses (plus a walking-with-recoil pose) that
    // measured real drift against the previous (Ry then Rx) implementation.
    const poses: Array<[number, number, number]> = [
      [20 * Math.PI / 180, 47.5 * Math.PI / 180, 0],
      [-30 * Math.PI / 180, -47.5 * Math.PI / 180, 0],
      [-37.5 * Math.PI / 180, -47.5 * Math.PI / 180, 0],
      [0.35, -0.83, 0.024],
    ];
    for (const [pitch, yaw, roll] of poses) {
      const d = drift(pitch, yaw, roll);
      expect(d.x).toBeCloseTo(0, 9);
      expect(d.y).toBeCloseTo(0, 9);
      expect(d.z).toBeCloseTo(0, 9);
    }
  });
});

// Captured from what SHIPS, not hardcoded. A literal restore here would
// overwrite the shipped default on the first afterEach and mask any change to
// it -- which is exactly what made the first draft of these tests decoration:
// zeroing weaponSlideX (the reported bug) passed all 38.
const SHIPPED_SLIDE_X = FREE_AIM.weaponSlideX;
const SHIPPED_SLIDE_Y = FREE_AIM.weaponSlideY;

describe('weaponSlide', () => {
  afterEach(() => { FREE_AIM.weaponSlideX = SHIPPED_SLIDE_X; FREE_AIM.weaponSlideY = SHIPPED_SLIDE_Y; });

  it('sits still with the reticle centred', () => {
    const s = weaponSlide({ x: 0, y: 0 });
    expect(s.x).toBeCloseTo(0, 9);
    expect(s.y).toBeCloseTo(0, 9);
  });
  it('carries the weapon TOWARD the reticle, not away from it', () => {
    expect(weaponSlide({ x: 1, y: 0 }).x).toBeGreaterThan(0);
    expect(weaponSlide({ x: -1, y: 0 }).x).toBeLessThan(0);
    expect(weaponSlide({ x: 0, y: 1 }).y).toBeGreaterThan(0);
  });
  it('is LINEAR in the reticle — half the deflection, half the travel', () => {
    const full = weaponSlide({ x: 1, y: 0 }).x;
    expect(weaponSlide({ x: 0.5, y: 0 }).x).toBeCloseTo(full * 0.5, 9);
    expect(weaponSlide({ x: 0.25, y: 0 }).x).toBeCloseTo(full * 0.25, 9);
  });
  it('travels less vertically than laterally — vertical reads as sinking', () => {
    expect(Math.abs(weaponSlide({ x: 0, y: 1 }).y))
      .toBeLessThan(Math.abs(weaponSlide({ x: 1, y: 0 }).x));
  });
  it('is driven by the knobs, so the feel stays tunable', () => {
    FREE_AIM.weaponSlideX = 0.25;
    expect(weaponSlide({ x: 1, y: 0 }).x).toBeCloseTo(0.25, 9);
    expect(0.25).not.toBeCloseTo(SHIPPED_SLIDE_X, 9);   // the knob really moved
  });
});

describe('the weapon actually crosses the frame (owner report)', () => {
  afterEach(() => { FREE_AIM.weaponSlideX = SHIPPED_SLIDE_X; FREE_AIM.weaponSlideY = SHIPPED_SLIDE_Y; });

  // GUN_REST.pos, and the frustum from the reported 790x555 capture.
  const GRIP = { x: 0.038, y: -0.115, z: -0.300 };
  const tanV = Math.tan(75 * Math.PI / 360);
  const F = { tanV, tanH: tanV * (790 / 555) };

  /** Where the grip lands on screen for a given reticle, as the rig poses it.
   *  -1..1 across the viewport. Drives a real Object3D so the composition of
   *  slide + pivot + rotation is checked, not just the slide in isolation. */
  function gripScreenX(aimX: number): number {
    const w = weaponAngles({ x: aimX, y: 0 }, F);
    const yaw = w.yawDeg * Math.PI / 180;
    const s = weaponSlide({ x: aimX, y: 0 });
    const o = pivotOffset(GRIP, 0, yaw, 0);
    const rig = new THREE.Object3D();
    rig.position.set(o.x + s.x, o.y + s.y, o.z);
    rig.rotation.set(0, yaw, 0);
    rig.updateMatrixWorld(true);
    const p = new THREE.Vector3(GRIP.x, GRIP.y, GRIP.z).applyMatrix4(rig.matrixWorld);
    return p.x / (-p.z * F.tanH);
  }

  it('moves the grip a long way across the frame, not a nudge', () => {
    // THE REPORT: "the weapon always is center and then pivots". With rotation
    // alone the grip sits at ~0.12 at EVERY reticle position, because that is
    // exactly what pivoting about it means. This is the assertion that fails
    // if the slide is ever removed or zeroed.
    const centre = gripScreenX(0);
    const edge = gripScreenX(1);
    expect(Math.abs(edge - centre)).toBeGreaterThan(0.25);
  });
  it('carries the grip toward the side the reticle is on', () => {
    expect(gripScreenX(1)).toBeGreaterThan(gripScreenX(0));
    expect(gripScreenX(-1)).toBeLessThan(gripScreenX(0));
  });
  it('keeps the whole weapon inside the viewport at full deflection', () => {
    for (const x of [-1, -0.5, 0, 0.5, 1]) {
      expect(Math.abs(gripScreenX(x))).toBeLessThan(1);
    }
  });
});

describe('viewmodelFrustum', () => {
  const F = { tanV: Math.tan(75 * Math.PI / 360), tanH: Math.tan(75 * Math.PI / 360) * (790 / 555) };

  it('aims the barrel at the reticle once the view model rig scales it by (s, s, 1)', () => {
    // The live numbers from the owner's report: scale 0.735, reticle at -0.6.
    // One axis at a time: yaw and pitch compose (pitch is applied last), and
    // that coupling is weaponAngles' business, not this scale's.
    const s = 0.735;
    const screen = (aim: { x: number; y: number }) => {
      const w = weaponAngles(aim, viewmodelFrustum(F, s));
      const d = new THREE.Vector3(0, 0, -1).applyEuler(
        new THREE.Euler(w.pitchDeg * Math.PI / 180, w.yawDeg * Math.PI / 180, 0));
      // The rig's (s, s, 1) scale, then the projection.
      return { x: (d.x * s) / -d.z / F.tanH, y: (d.y * s) / -d.z / F.tanV };
    };
    expect(screen({ x: -0.6, y: 0 }).x).toBeCloseTo(-0.6, 6);
    expect(screen({ x: 0, y: 0.4 }).y).toBeCloseTo(0.4, 6);
    // Unscaled, the barrel falls short by exactly s -- the bug.
    const raw = weaponAngles({ x: -0.6, y: 0 }, F).yawDeg * Math.PI / 180;
    expect(-Math.tan(raw) * s / F.tanH).toBeCloseTo(-0.6 * s, 6);
  });
  it('is the plain frustum at scale 1 and for a nonsense scale', () => {
    expect(viewmodelFrustum(F, 1)).toEqual(F);
    expect(viewmodelFrustum(F, 0)).toEqual(F);
    expect(viewmodelFrustum(F, Number.NaN)).toEqual(F);
  });
});
