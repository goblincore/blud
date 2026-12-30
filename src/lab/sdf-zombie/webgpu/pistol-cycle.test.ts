// src/lab/sdf-zombie/webgpu/pistol-cycle.test.ts
//
// Pistol cadence, magazine handoff, slide lock and holster cancellation.
import { expect, it } from 'vitest';
import {
  freshPistol,
  PISTOL_RACK,
  pressPistol,
  reloadPistol,
  stepPistol,
  pistolMotion,
  PISTOL_INTERVAL,
  PISTOL_CAPACITY,
  PISTOL_RELOAD,
} from './pistol-cycle';

const readyPistol = () => stepPistol(freshPistol(), PISTOL_RACK, PISTOL_RACK, true);

it('racks on the first equip only, without firing, spending ammo or buffering a press', () => {
  const start = freshPistol();
  expect(stepPistol(start, 2, 2, false)).toBe(start);
  const at = (t: number) => stepPistol(start, 1, t, true);
  expect(pressPistol(at(.4))).toEqual(at(.4));
  expect(pistolMotion(at(.32))).toMatchObject({ slide: 0, catchSlide: 1 });
  expect(pistolMotion(at(.48))).toMatchObject({ slide: 1, follow: 1, catchSlide: 1 });
  expect(pistolMotion(at(.57))).toMatchObject({ slide: 0, catchSlide: 0 });
  const ready = at(PISTOL_RACK);
  expect(ready).toMatchObject({ rack: 0, shots: 0, loaded: PISTOL_CAPACITY });
  expect(pistolMotion(ready)).toMatchObject({ over: 0, present: 0, slide: 0 });
  expect(stepPistol(stepPistol(ready, 1, 1, false), .1, .1, true)).toEqual(ready);
  expect(pressPistol(ready).shots).toBe(1);
});

it('only repeats a cancelled first draw if the slide never closed', () => {
  const holsterAt = (t: number) => stepPistol(stepPistol(freshPistol(), t, t, true), .1, .1, false);
  expect(holsterAt(.4).rack).toBe(PISTOL_RACK);
  expect(holsterAt(.6).rack).toBe(0);
});

it('requires a new press after recovery, even on a long frame', () => {
  const shot = pressPistol(readyPistol());
  expect(pressPistol(shot)).toBe(shot);
  const ready = stepPistol(shot, PISTOL_INTERVAL, 0, true);
  expect(ready.shots).toBe(1);
  expect(pressPistol(ready).loaded).toBe(PISTOL_CAPACITY - 2);
  expect(stepPistol(ready, 10, 10, true).shots).toBe(1);
});
it('locks on empty, seats a fresh magazine before releasing and never fires on reload', () => {
  let s = readyPistol();
  expect(reloadPistol(s)).toBe(s);
  for (let i = 0; i < PISTOL_CAPACITY; i++) s = stepPistol(pressPistol(s), PISTOL_INTERVAL, 0.3, true);
  expect(s.loaded).toBe(0);
  expect(pistolMotion(s).slide).toBe(1);
  s = pressPistol(s);
  expect(s.reload).toBe(PISTOL_RELOAD);
  const at = (t: number) => pistolMotion(stepPistol(s, 0.01, t, true));
  expect(at(0.72)).toMatchObject({ swap: 1, reach: 1, slide: 1 });
  expect(at(1.06)).toMatchObject({ swap: 0, reach: 1, slide: 1 });
  expect(at(1.25).slide).toBe(0);
  expect(pressPistol(s)).toBe(s);
  expect(stepPistol(s, 2, 2, true)).toMatchObject({ shots: PISTOL_CAPACITY, loaded: PISTOL_CAPACITY, reload: 0 });
});
it('cancels an unseated magazine when holstered and handles a partial reload', () => {
  const s = reloadPistol(stepPistol(pressPistol(readyPistol()), PISTOL_INTERVAL, 0, true));
  expect(stepPistol(s, 2, 2, false)).toMatchObject({ loaded: 11, reload: 0 });
  expect(stepPistol(s, 2, 0, true).reload).toBe(PISTOL_RELOAD);
  expect(stepPistol(s, 0.01, 2, true).loaded).toBe(12);
});

it.each([30, 35, 60])('shows the open slide past peak recoil at %i fps and closes before the next shot', (fps) => {
  const shot = pressPistol(readyPistol());
  const frames = Array.from({ length: Math.floor(PISTOL_INTERVAL * fps) }, (_, i) =>
    pistolMotion(stepPistol(shot, (i + 1) / fps, 0, true)),
  );
  const open = frames.filter((frame) => frame.slide === 1);
  expect(open.length).toBeGreaterThanOrEqual(2);
  expect(frames[0]!.kick).toBe(0);
  expect(open.some(f => f.kick > 0.95)).toBe(true);
  expect(frames.at(-1)!.kick).toBe(0);
  expect(frames.at(-1)!.slide).toBe(0);
});

it('holds the first flash steady on a slow frame, then returns to aim before the next shot', () => {
  const shot = pressPistol(readyPistol());
  const at = (time: number) => stepPistol(shot, time, 0, true);
  expect(pistolMotion(at(0.05), true)).toMatchObject({ kick: 0, slide: 0 });
  expect(pistolMotion(at(0.1)).kick).toBeGreaterThan(0.99);
  expect(pistolMotion(at(0.3)).settle).toBeGreaterThan(0.99);
  expect(pressPistol(at(0.3)).shots).toBe(1);
  expect(pistolMotion(at(PISTOL_INTERVAL))).toMatchObject({ kick: 0, settle: 0, slide: 0 });
  expect(pressPistol(at(PISTOL_INTERVAL)).shots).toBe(2);
});
