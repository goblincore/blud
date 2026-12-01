import { describe, expect, it } from 'vitest';
import { createViewPicker, viewTurnAt, type ViewPose } from './capture-views';

const at = (x: number, z: number, yawDeg: number): ViewPose => {
  const y = (yawDeg * Math.PI) / 180;
  return { pos: [x, 1.6, z], dir: [Math.sin(y), 0, -Math.cos(y)] };
};

describe('viewTurnAt', () => {
  it('leaves pass 0, the player\'s own view, alone', () => {
    for (const f of [0, 1, 999, 123456]) expect(viewTurnAt(7, 0, f)).toEqual({ yaw: 0, pitch: 0 });
  });

  it('is the same again for the same seed, pass and frame', () => {
    expect(viewTurnAt(7, 2, 311)).toEqual(viewTurnAt(7, 2, 311));
    expect(viewTurnAt(7, 2, 311)).not.toEqual(viewTurnAt(8, 2, 311));
    expect(viewTurnAt(7, 2, 311)).not.toEqual(viewTurnAt(7, 3, 311));
  });

  it('stays within a half turn of yaw and a modest pitch', () => {
    for (let pass = 1; pass < 12; pass++) for (let f = 0; f < 4000; f += 37) {
      const t = viewTurnAt(42, pass, f);
      expect(Math.abs(t.yaw)).toBeLessThanOrEqual(Math.PI);
      expect(Math.abs(t.pitch)).toBeLessThanOrEqual(0.3 + 1e-9);
    }
  });

  it('moves smoothly from one frame to the next', () => {
    for (let pass = 1; pass < 6; pass++) for (let f = 0; f < 3000; f++) {
      const a = viewTurnAt(5, pass, f), b = viewTurnAt(5, pass, f + 1);
      const dyaw = Math.abs(Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)));
      expect(dyaw).toBeLessThan(0.05);              // under 3 degrees a frame
      expect(Math.abs(b.pitch - a.pitch)).toBeLessThan(0.02);
    }
  });

  it('sends the first passes to different sides', () => {
    // Averaged over a long stretch the wander cancels: pass 1 looks behind, 2 right, 3 left.
    const mean = (pass: number) => {
      let s = 0, c = 0;
      for (let f = 0; f < 20000; f += 7) { const y = viewTurnAt(3, pass, f).yaw; s += Math.sin(y); c += Math.cos(y); }
      return Math.atan2(s, c);
    };
    expect(Math.abs(Math.abs(mean(1)) - Math.PI)).toBeLessThan(0.3);
    expect(mean(2)).toBeGreaterThan(1.2);
    expect(mean(3)).toBeLessThan(-1.2);
  });
});

describe('createViewPicker', () => {
  it('keeps the first view and drops a near copy of it', () => {
    const p = createViewPicker();
    expect(p.keep(at(0, 0, 0), 0)).toBe(true);
    expect(p.keep(at(0.1, 0, 3), 1)).toBe(false);
  });

  it('keeps a view once the camera has moved, turned or waited enough', () => {
    const p = createViewPicker({ metres: 1, degrees: 20, frames: 30 });
    p.keep(at(0, 0, 0), 0);
    expect(p.keep(at(0.9, 0, 0), 1)).toBe(false);
    expect(p.keep(at(1.1, 0, 0), 2)).toBe(true);     // moved
    expect(p.keep(at(1.1, 0, 19), 3)).toBe(false);
    expect(p.keep(at(1.1, 0, 21), 4)).toBe(true);    // turned
    expect(p.keep(at(1.1, 0, 21), 33)).toBe(false);
    expect(p.keep(at(1.1, 0, 21), 34)).toBe(true);   // waited 30 frames
  });

  it('measures from the last KEPT view, so a slow drift is not lost', () => {
    const p = createViewPicker({ metres: 1, degrees: 90, frames: 1e9 });
    let kept = 0;
    for (let i = 0; i <= 100; i++) if (p.keep(at(i * 0.1, 0, 0), i)) kept++;
    expect(kept).toBe(11);                           // 0, then every metre of ten
  });

  it('does not keep a reference to the caller\'s pose', () => {
    const p = createViewPicker({ metres: 1 });
    const pose = { pos: [0, 0, 0] as [number, number, number], dir: [0, 0, -1] as [number, number, number] };
    p.keep(pose, 0);
    pose.pos[0] = 5;                                 // the caller reuses its object
    expect(p.keep(pose, 1)).toBe(true);
  });
});
