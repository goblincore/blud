import { expect, it } from 'vitest';
import { freshPump, pumpMotion, reloadPump, stepPump, triggerPump } from './pump-cycle';

const empty = { ...freshPump(), loaded: 0 };

it('blocks a second shot until the fore-end returns, then fires again', () => {
  const fired = triggerPump(freshPump(), Infinity);
  const racked = stepPump(fired, 0.76, Infinity, true);
  expect(pumpMotion(racked).rack).toBe(1);
  expect(triggerPump(racked, Infinity)).toBe(racked);
  expect(triggerPump(stepPump(racked, 0.6, Infinity, true), Infinity).loaded).toBe(6);
});

it('loads one shell per pass, limited by capacity and reserve', () => {
  expect(stepPump(reloadPump(empty, 8), 1.1, 8, true).loaded).toBe(1);
  expect(stepPump(reloadPump(empty, 8), 6.92, 8, true)).toMatchObject({ phase: 'ready', loaded: 8 });
  expect(stepPump(reloadPump(empty, 3), 5, 3, true).loaded).toBe(3);
  expect(stepPump(reloadPump({ ...empty, loaded: 7 }, 2), 3, 2, true).loaded).toBe(8);
  expect(triggerPump(empty, 0)).toBe(empty);
});

it('finishes the current shell on a trigger tap, cancels an unseated shell on switch', () => {
  const s = stepPump(reloadPump(empty, 8), 1.2, 8, true);
  expect(stepPump(triggerPump(s, 6), 4, 6, true).loaded).toBe(2);
  expect(stepPump(s, 0.1, 7, false)).toMatchObject({ phase: 'ready', loaded: 1 });
});

it('starts a reload after the last shot only when equipped with reserve', () => {
  const s = triggerPump({ ...empty, loaded: 1 }, 1);
  expect(stepPump(s, 1.4, 1, true).phase).toBe('lift');
  expect(stepPump(s, 1.4, 0, true).phase).toBe('ready');
  expect(stepPump(s, 1.4, 1, false).phase).toBe('ready');
});

it('hits the exact cycle boundaries on the reference clock', () => {
  let s = triggerPump(freshPump(), 8);
  for (let i = 0; i < 46; i++) s = stepPump(s, 1 / 35, 8, true);
  expect(s.phase).toBe('ready');
  s = reloadPump(empty, 8);
  for (let i = 0; i < 242; i++) s = stepPump(s, 1 / 35, 8 - s.loaded, true);
  expect(s).toMatchObject({ phase: 'ready', loaded: 8 });
});

it('lines up with the magazine first and credits the shell only after the rim disappears', () => {
  const pass = stepPump(reloadPump(empty, 1), 0.4, 1, true);
  let s = pass;
  for (let frame = 0; frame < 24; frame++) {
    const m = pumpMotion(s);
    if (m.seat > 0) expect(m.caseY).toBeCloseTo(-0.042);
    if (m.carrying) {
      expect(s.loaded).toBe(0);
      expect(m.caseZ + 0.037).toBeGreaterThan(-0.154);
    } else {
      expect(s.loaded).toBe(1);
      expect(m.caseZ + 0.037).toBeLessThan(-0.154);
    }
    expect(stepPump(s, 0, 1, false).loaded).toBe(s.loaded);
    s = stepPump(s, 1 / 35, 1 - s.loaded, true);
  }
  expect(s.phase).toBe('return');
});

it('keeps the bolt open through release and never ejects during the reload rack', () => {
  const fired = triggerPump(freshPump(), 1);
  const open = pumpMotion(stepPump(fired, 0.76, 1, true));
  expect(open.eject).toBeCloseTo(0);
  expect(open.rack).toBe(1);
  const returning = pumpMotion({ ...freshPump(), phase: 'return', age: 0.76 });
  expect(returning.eject).toBeLessThan(-0.18);
  expect(returning.release).toBe(0);
});
