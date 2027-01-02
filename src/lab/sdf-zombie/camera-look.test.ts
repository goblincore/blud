import { describe, expect, it } from 'vitest';
import {
  CAMERA, CAMERA_ARTEFACTS, CAMERA_LOOKS, calmTerms, cameraActive, createFieldRing, drainPlate, exposureGain, formatCameraLook,
  leanOf, nextCameraLook, overloadStep, parseCameraLook, rowsPerLine, shiftOf, smearLevel, turnBetween, type CameraLook,
} from './camera-look';

const yawQuat = (a: number) => [0, Math.sin(a / 2), 0, Math.cos(a / 2)] as const;
const pitchQuat = (a: number) => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)] as const;

describe('?camera=', () => {
  it('is off when absent, off or unknown', () => {
    for (const v of [null, undefined, '', 'off', 'sepia', 'toString']) expect(parseCameraLook(v)).toBeNull();
  });
  it('takes a look, artefacts on their own, and a look with changes', () => {
    expect(parseCameraLook('tube')).toEqual({ look: 'tube', terms: CAMERA_LOOKS.tube });
    const solo = parseCameraLook('comb:0.5,lag')!;
    expect(solo.look).toBeNull();
    expect(CAMERA_ARTEFACTS.filter(k => solo.terms[k] > 0)).toEqual(['lag', 'comb']);
    expect(solo.terms.comb).toBe(0.5);
    expect(parseCameraLook('tube,skew:0')!.terms).toEqual({ ...CAMERA_LOOKS.tube, skew: 0 });
    expect(parseCameraLook('lag:9,comb:x')!.terms).toMatchObject({ lag: 1, comb: 0 });
  });
  it('comes back from its own text', () => {
    for (const v of [...Object.keys(CAMERA_LOOKS), 'tube,skew:0', 'lag:0.2,smear:0.9']) {
      const p = parseCameraLook(v)!;
      expect(formatCameraLook(p.look, p.terms)).toBe(v);
    }
    expect(formatCameraLook(null, parseCameraLook('lag:0')!.terms)).toBe('off');
  });
  it('cycles through every look and off', () => {
    const seen = new Set<CameraLook | null>();
    let look: CameraLook | null = null;
    do { seen.add(look); look = nextCameraLook(look); } while (look !== null);
    expect(seen.size).toBe(Object.keys(CAMERA_LOOKS).length + 1);
  });
  it('calm stops the iris and keeps the motion', () => {
    const t = calmTerms(CAMERA_LOOKS.broken);
    expect(t.exposure).toBe(0);
    expect(t.smear).toBeLessThan(CAMERA_LOOKS.broken.smear);
    expect(t.lag).toBe(CAMERA_LOOKS.broken.lag);
    expect(cameraActive(calmTerms({ ...CAMERA_LOOKS.broken, lag: 0, comet: 0, ghost: 0, comb: 0, skew: 0, smear: 0, bloom: 0 }))).toBe(false);
  });
});

describe('the plate', () => {
  const run = (start: number, seconds: number, fps: number, bright: number) => {
    let v = start;
    for (let i = 0; i < Math.round(seconds * fps); i++) v = drainPlate(v, 0, 1 / fps, bright);
    return v;
  };
  it('shows new light at once and never more than it holds', () => {
    expect(drainPlate(0.1, 0.9, 1 / 60, 0)).toBeCloseTo(0.9);
    expect(drainPlate(0, 50, 1 / 60, 1)).toBe(CAMERA.well);
  });
  it('fades the same at 30, 60 and 120 frames a second', () => {
    expect(run(0.6, 0.1, 30, 0)).toBeCloseTo(run(0.6, 0.1, 120, 0), 6);
    expect(Math.abs(run(3, 0.2, 30, 1) - run(3, 0.2, 120, 1))).toBeLessThan(0.1);
  });
  it('drains an overload at a fixed rate, so its tail is the longer one', () => {
    expect(run(3, 0.1, 60, 1)).toBeCloseTo(3 - 0.1 * CAMERA.well / CAMERA.cometSec, 1);
    expect(run(3, 0.1, 60, 1)).toBeGreaterThan(1.5 * run(3, 0.1, 60, 0));
  });
});

describe('the iris', () => {
  it('shuts quickly, opens slowly, and never past its floor', () => {
    const shut = overloadStep(0, 0.3, 0.1);
    expect(shut).toBeGreaterThan(0.25);
    expect(overloadStep(0.3, 0, 0.1)).toBeGreaterThan(0.25);
    expect(exposureGain(0, 1)).toBe(1);
    expect(exposureGain(1, 1)).toBeGreaterThanOrEqual(CAMERA.darkest);
  });
  it('does not blink on rapid fire', () => {
    // A flash of 30 ms, ten times a second.
    let held = 0;
    const gains: number[] = [];
    for (let i = 0; i < 120; i++) {
      held = overloadStep(held, (i / 60) % 0.1 < 0.03 ? 0.25 : 0, 1 / 60);
      if (i > 60) gains.push(exposureGain(held, CAMERA_LOOKS.mix.exposure));
    }
    expect(Math.max(...gains) - Math.min(...gains)).toBeLessThan(0.03);
  });
});

it('the smear line grows with the light and stays under its ceiling', () => {
  expect(smearLevel(0, 1)).toBe(0);
  expect(smearLevel(0.05, 1)).toBeGreaterThan(smearLevel(0.02, 1));
  expect(smearLevel(9, 1)).toBeLessThanOrEqual(CAMERA.smearMax);
});

it('interlace lines are whole rows', () => {
  expect([540, 600, 1080, 100].map(rowsPerLine)).toEqual([2, 2, 4, 1]);
});

describe('the turn', () => {
  it('reads yaw and pitch in the camera\'s own axes', () => {
    const at = { pos: [0, 0, 0] as const };
    expect(turnBetween({ ...at, quat: yawQuat(1) }, { ...at, quat: yawQuat(1.05) })).toMatchObject({ yaw: expect.closeTo(0.05), pitch: expect.closeTo(0), cut: false });
    expect(turnBetween({ ...at, quat: pitchQuat(0) }, { ...at, quat: pitchQuat(-0.04) }).pitch).toBeCloseTo(-0.04);
    const q = yawQuat(0.3);
    expect(turnBetween({ ...at, quat: q }, { ...at, quat: [0, -q[1], 0, -q[3]] })).toMatchObject({ yaw: expect.closeTo(0), cut: false });
  });
  it('calls a teleport or a snap turn a cut', () => {
    expect(turnBetween({ quat: yawQuat(0), pos: [0, 0, 0] }, { quat: yawQuat(0), pos: [9, 0, 0] }).cut).toBe(true);
    expect(turnBetween({ quat: yawQuat(0), pos: [0, 0, 0] }, { quat: yawQuat(3), pos: [0, 0, 0] }).cut).toBe(true);
  });
  it('moves the picture with the turn, more in the middle of a fisheye', () => {
    // A turn of the whole 90 degree view height is about the height of the picture.
    expect(shiftOf(0, 0.1, 90, 1.5).y).toBeCloseTo(0.05);
    expect(shiftOf(0.1, 0, 90, 2).x).toBeCloseTo(0.025);
    expect(shiftOf(0.1, 0, 90, 2, 0.5).x).toBeGreaterThan(0.025);
  });
  it('leans with the turn, up to a limit, and not at rest', () => {
    expect(leanOf(0, 0, 60, 1.5, 1)).toEqual({ x: 0, y: 0 });
    expect(leanOf(2, 0, 60, 1.5, 0.5).x).toBeGreaterThan(0);
    expect(leanOf(-90, 0, 60, 1.5, 1).x).toBe(-CAMERA.leanMax);
  });
});

describe('the field ring', () => {
  it('never writes over a frame it still shows', () => {
    for (const fps of [30, 60, 75, 120, 144]) {
      const ring = createFieldRing();
      const taken: number[] = [];   // when each slot was written
      for (let i = 0; i < 400; i++) {
        const t = i / fps, s = ring.next(t);
        expect([s.comb, s.ghost]).not.toContain(s.write);
        if (i > 40) {
          const field = t - taken[s.comb]!, ghost = t - taken[s.ghost]!;
          expect(field).toBeGreaterThan(0);
          expect(field).toBeLessThan(Math.max(2.1 * CAMERA.fieldSec, 1.01 / fps));
          expect(ghost).toBeGreaterThan(0.9 * CAMERA.ghostSec - 1e-9);
          expect(ghost).toBeLessThan(2.1 * CAMERA.ghostSec + 2 / fps);
        }
        taken[s.write] = t;
      }
    }
  });
  it('has nothing to show after a cut', () => {
    const ring = createFieldRing();
    for (let i = 0; i < 20; i++) ring.next(i / 60);
    ring.reset();
    expect(ring.next(1)).toMatchObject({ comb: -1, ghost: -1 });
  });
});
