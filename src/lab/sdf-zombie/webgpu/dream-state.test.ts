import { expect, it, vi } from 'vitest';
import { DreamState, liveRollWidth, soloPreview, shiftRows, variationOffset } from './dream-state';

it('previews native color and Neural by default only in regular Solo', () => {
  const preview = (query = '', solo = true, motion = true) => soloPreview(new URLSearchParams(query), solo, motion);
  expect(preview()).toEqual({ canSupersample: true, native: true, neural: true });
  expect(preview('dreamNative=0')).toMatchObject({ native: false, neural: true });
  expect(preview('dreamNeural=0')).toMatchObject({ native: true, neural: false });
  expect(preview('', true, false)).toMatchObject({ native: true, neural: false });
  expect(preview('dreamNative=1&dreamNeural=1', false)).toMatchObject({ native: false, neural: false });
  for (const query of ['dreamRes=640', 'dreamStudio=portrait', 'dreamRelightData=1']) {
    expect(preview(query)).toMatchObject({ native: false, neural: false });
  }
  expect(preview('dreamStudio=portrait&dreamNeural=1')).toMatchObject({ native: false, neural: true });
});

it('reserves larger live rolls for Solo and leaves portrait shortcuts alone', () => {
  expect(liveRollWidth(false, false, false)).toBe(0);
  expect(liveRollWidth(true, false, false)).toBe(640);
  expect(liveRollWidth(true, true, false)).toBe(1024);
  expect(liveRollWidth(true, false, true)).toBe(896);
  expect(liveRollWidth(true, true, true)).toBeUndefined();
  expect(liveRollWidth(false, true, false)).toBeUndefined();
  expect(liveRollWidth(false, false, true)).toBeUndefined();
});

it('never queues a second request before the first is published', async () => {
  const state = new DreamState();
  expect(state.canSend(0)).toBe(true);
  const wait = state.track(Promise.resolve(), 0, () => 1350);
  expect(state.canSend(1000)).toBe(false);
  expect(state.amount(1000)).toBe(0);
  await wait;
  expect(state.ms).toBe(1350);
  expect(state.canSend(1350)).toBe(true);
  expect(state.amount(1350)).toBe(1);
  await state.track(Promise.resolve(), 1350, () => 2600);
  expect(state.amount(2600)).toBe(1);
  expect(state.amount(6350)).toBeCloseTo(0.5);
  expect(state.amount(6700)).toBe(0);
});

it('discards an in-flight image when toggled off and back on', async () => {
  const state = new DreamState();
  const wait = state.track(Promise.resolve(), 0, () => 1200);
  state.toggle();
  expect(state.canSend(900)).toBe(false);
  state.toggle();
  await wait;
  expect(state.amount(1200)).toBe(0);
  expect(state.received).toBe(0);
  expect(state.canSend(1200)).toBe(true);
});

it('backs off on a missing worker and recovers without blocking gameplay', async () => {
  const state = new DreamState();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await state.track(Promise.reject(new Error('offline')), 0, () => 25);
    expect(state.canSend(2524)).toBe(false);
    expect(state.canSend(2525)).toBe(true);
    expect(state.amount(2525)).toBe(0);
    await state.track(Promise.resolve(), 2525, () => 4000);
    expect(state.amount(4000)).toBe(1);
  } finally { warn.mockRestore(); }
});

it('eases between fresh paintings and caps the overlap for long generations', async () => {
  const s = new DreamState();
  await s.track(Promise.resolve(), 0, () => 1000);
  expect(s.transition(1000)).toBe(1);
  await s.track(Promise.resolve(), 1000, () => 2000);
  expect(s.transition(2000)).toBe(0);
  expect(s.transition(2275)).toBeCloseTo(.5);
  expect(s.transition(2551)).toBe(1);
  await s.track(Promise.resolve(), 2000, () => 5000);
  expect(s.transition(5600)).toBeCloseTo(.5);
  expect(s.transition(6200)).toBe(1);
  await s.track(Promise.resolve(), 5000, () => 9500);
  expect(s.transition(9500)).toBe(1);
});

it('only feeds back active echo history and never blends across a toggle', async () => {
  const s = new DreamState();
  s.cycle();
  expect(s.feedback(0)).toBe(0);
  await s.track(Promise.resolve(), 0, () => 1200);
  expect(s.feedback(1201)).toBeCloseTo(.2);
  await s.track(Promise.resolve(), 1201, () => 2400);
  s.cycle();
  expect(s.feedback(2401)).toBe(.4);
  s.cycle();
  expect(s.feedback(2401)).toBe(.6);
  s.cycle();
  expect(s.feedback(2401)).toBe(0);
  expect(s.transition(2401)).toBe(1);
  s.toggle();
  s.toggle();
  s.cycle();
  await s.track(Promise.resolve(), 2401, () => 3600);
  expect(s.transition(3600)).toBe(1);
});

it('keeps the same transition and fades stale feedback at all echo strengths', async () => {
  const s = new DreamState();
  await s.track(Promise.resolve(), 0, () => 1000);
  await s.track(Promise.resolve(), 1000, () => 2000);
  for (const [mode, fraction] of [['echo', .2], ['echo40', .4], ['echo60', .6]] as const) {
    s.select(mode);
    expect(s.label).toBe('echo ' + fraction * 100 + '%');
    expect(s.transition(2275)).toBeCloseTo(.5);
    expect(s.feedback(5750)).toBeCloseTo(fraction / 2);
    expect(s.feedback(6000)).toBe(0);
  }
  s.select('unknown');
  expect(s.mode).toBe('blend');
});

it('allows one manual request per press, holds it through comparison and never queues while busy', async () => {
  const s = new DreamState(true);
  expect(s.canSend(0)).toBe(false);
  s.requestOnce();
  expect(s.canSend(1)).toBe(true);
  const wait = s.track(Promise.resolve(), 1, () => 1300);
  s.requestOnce();
  await wait;
  expect(s.canSend(99999)).toBe(false);
  expect(s.amount(99999)).toBe(1);
  s.toggle();
  expect(s.amount(99999)).toBe(0);
  s.toggle();
  expect(s.amount(99999)).toBe(1);
  s.requestOnce();
  await s.track(Promise.resolve(), 100000, () => 101000);
  expect(s.transition(101000)).toBe(1);
  expect(s.received).toBe(2);
  expect(s.canSend(101001)).toBe(false);
});

it('varies a held shot reversibly without losing paired depth or mixing rows', () => {
  const input = Uint32Array.from({ length: 448*3*2 }, (_, i) => i);
  const steps = Array.from({length: 9}, (_, i) => variationOffset(i));
  expect(new Set(steps).size).toBe(9);
  expect(variationOffset(9)).toBe(0);
  for (const shift of steps) {
    const body = new Uint32Array(shiftRows(input.buffer, 448, 2, shift));
    expect(body[896]).toBe(896 + 2*((448-shift)%448));
    const color = body.filter((_, i) => i % 2 === 0);
    const restored = new Uint32Array(shiftRows(color.buffer, 448, 1, -shift));
    expect(restored).toEqual(input.filter((_, i) => i % 2 === 0));
  }
});
