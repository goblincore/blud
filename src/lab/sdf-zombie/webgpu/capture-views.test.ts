import { describe, expect, it } from 'vitest';
import { atEye, createViewPicker, FOCUS_M, freeViewPose, keepInOpen, shiftedViewAt, viewTurnAt, type Vec3, type ViewPose } from './capture-views';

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

describe('freeViewPose', () => {
  const eye: Vec3 = [1, 1.6, 2];
  it('is the eye and the player\'s look with no shift or turn', () => {
    const p = freeViewPose(eye, 0.7, -0.2, { yaw: 0, pitch: 0, shift: [0, 0, 0] });
    expect(p.pos).toEqual([1, 1.6, 2]);
    expect(p.yaw).toBe(0.7);
    expect(p.pitch).toBe(-0.2);
  });

  it('shifts in the player\'s frame: right, up and back by its yaw', () => {
    // yaw 0 looks down -z: right is +x, back is +z.
    const p0 = freeViewPose(eye, 0, 0, { yaw: 0, pitch: 0, shift: [1, 0.5, 2] });
    expect(p0.pos[0]).toBeCloseTo(2); expect(p0.pos[1]).toBeCloseTo(2.1); expect(p0.pos[2]).toBeCloseTo(4);
    // yaw +90 degrees looks down +x: right is +z, back is -x.
    const p1 = freeViewPose(eye, Math.PI / 2, 0.4, { yaw: 0.1, pitch: -0.1, shift: [1, 0, 2] });
    expect(p1.pos[0]).toBeCloseTo(-1); expect(p1.pos[2]).toBeCloseTo(3);
    expect(p1.yaw).toBeCloseTo(Math.PI / 2 + 0.1); expect(p1.pitch).toBeCloseTo(0.3);
  });
});

describe('keepInOpen', () => {
  // A wall at x = 2 (the plane), crossed by any segment that reaches past it.
  const wall = (a: Vec3, b: Vec3) => Math.max(a[0], b[0]) >= 2;
  it('leaves a camera that is clear of walls (with its margin) where it is', () => {
    expect(keepInOpen([0, 0, 0], [1, 0, 0], wall, 0.3)).toEqual([1, 0, 0]);
  });

  it('stops the margin short of the first wall on the way out', () => {
    const p = keepInOpen([0, 0, 0], [5, 0, 0], wall, 0.3);
    expect(p[0]).toBeLessThanOrEqual(1.7 + 1e-9);
    expect(p[0]).toBeGreaterThan(1.69);
    // ...and on a slant, along the line it came.
    const q = keepInOpen([0, 1, 0], [4, 1, 4], wall, 0.3);
    expect(q[0]).toBeCloseTo(q[2], 6);
    expect(q[0]).toBeLessThan(2);
    expect(wall([0, 1, 0], q)).toBe(false);
  });

  it('never puts the camera past a wall the eye is already against', () => {
    expect(keepInOpen([1.9, 0, 0], [5, 0, 0], wall, 0.3)).toEqual([1.9, 0, 0]);
  });
});

describe('shiftedViewAt', () => {
  it('is the player\'s own view on pass 0', () => {
    expect(atEye(shiftedViewAt(1, 0, 50))).toBe(true);
    expect(shiftedViewAt(1, 0, 50)).toEqual({ yaw: 0, pitch: 0, shift: [0, 0, 0] });
  });

  it('stands 1.2 to 2.6 m from the eye, a little above it, and is never at the eye', () => {
    for (let pass = 1; pass < 10; pass++) for (let f = 0; f < 4000; f += 41) {
      const v = shiftedViewAt(9, pass, f);
      const r = Math.hypot(v.shift[0], v.shift[2]);
      expect(r).toBeGreaterThanOrEqual(1.2 - 1e-9);
      expect(r).toBeLessThanOrEqual(2.6 + 1e-9);
      expect(v.shift[1]).toBeGreaterThanOrEqual(0.1 - 1e-9);
      expect(v.shift[1]).toBeLessThanOrEqual(0.8 + 1e-9);
      expect(atEye(v)).toBe(false);
    }
  });

  it('looks at what the player looks at (within its small wander)', () => {
    for (let pass = 1; pass < 7; pass++) for (let f = 0; f < 3000; f += 53) {
      const v = shiftedViewAt(4, pass, f);
      const cam = freeViewPose([0, 0, 0], 0, 0, v);
      const toFocus = Math.atan2(0 - cam.pos[0], -(-FOCUS_M - cam.pos[2]));   // focus at (0, 0, -FOCUS_M)
      const dyaw = Math.atan2(Math.sin(cam.yaw - toFocus), Math.cos(cam.yaw - toFocus));
      expect(Math.abs(dyaw)).toBeLessThan(0.13);
      expect(cam.pitch).toBeLessThan(0.07);                                   // looking level or down at it
    }
  });

  it('puts the first passes behind, to the right and to the left', () => {
    const mean = (pass: number, i: 0 | 2) => {
      let s = 0; for (let f = 0; f < 6000; f += 7) s += shiftedViewAt(3, pass, f).shift[i]; return s / (6000 / 7);
    };
    expect(mean(1, 2)).toBeGreaterThan(1.2);         // behind
    expect(mean(2, 0)).toBeGreaterThan(0.6);         // right
    expect(mean(3, 0)).toBeLessThan(-0.6);           // left
    expect(mean(4, 2)).toBeLessThan(-1.2);           // in front
  });

  it('is the same again for the same seed, pass and frame, and moves smoothly', () => {
    expect(shiftedViewAt(7, 2, 311)).toEqual(shiftedViewAt(7, 2, 311));
    for (let f = 0; f < 3000; f++) {
      const a = shiftedViewAt(5, 2, f), b = shiftedViewAt(5, 2, f + 1);
      expect(Math.hypot(b.shift[0] - a.shift[0], b.shift[1] - a.shift[1], b.shift[2] - a.shift[2])).toBeLessThan(0.05);
      expect(Math.abs(b.yaw - a.yaw)).toBeLessThan(0.03);
    }
  });
});
