// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-weapon-settings.test.ts
//
// Check weapon defaults, isolation and changes through the actual playtest controls.
import { expect, it } from 'vitest';
import type { GameContext } from './game-context';
import { turnFromAim } from './free-aim';
import { showWeaponMenu, weaponControls } from './game-menu-weapons';
import { makeWeaponState } from './game-state-weapon';
import { defaultRound, makeWeaponControls } from './game-weapon-settings';
import { makeWeaponSlotState } from './game-weapon-slots';

it('tightens the pistol on both axes and keeps the full strafe response', () => {
  const { pistol, flail } = makeWeaponControls();
  const aim = { x: .4, y: .33 };
  const turn = (pct: number, strafe = 0) => turnFromAim(aim, .02, strafe, pct / 100);
  expect(turn(pistol.deadzonePct).yaw).toBeGreaterThan(0);
  expect(turn(pistol.deadzonePct).pitch).toBeGreaterThan(0);
  expect(turn(flail.deadzonePct)).toEqual({ yaw: 0, pitch: 0 });
  expect(turn(pistol.deadzonePct, 1)).toEqual(turn(flail.deadzonePct, 1));
});

it('retains the previous URL ammunition overrides', () => {
  expect(defaultRound('pistol', true, false)).toBe('splash');
  expect(defaultRound('pistol', false, false)).toBe('slug');
  expect(defaultRound('pistol', true, true)).toBe('slug');
  expect(defaultRound('shotgun', true, true)).toBe('slug');
  expect(defaultRound('pump', true, true)).toBe('standard');
});

it('edits an unequipped weapon without changing the pistol and resets only that slot', () => {
  const w = makeWeaponState();
  w.slotState = makeWeaponSlotState('pistol');
  const ctx = { weapon: w, boot: {}, player: { freeAimOn: true, reticleHidden: null } } as GameContext;
  const div = () => document.createElement('div');
  const panel = div();
  const button = (textContent: string, onclick: () => void) => Object.assign(document.createElement('button'), { textContent, onclick });
  showWeaponMenu(div(), panel, div(), weaponControls(ctx), button, () => {}, () => {});
  const click = (name: string) => Array.from(panel.querySelectorAll('button')).find(b => b.textContent?.startsWith(name))!.click();
  const select = (slot: string) => {
    const picker = panel.querySelector('select')!;
    picker.value = slot;
    picker.dispatchEvent(new Event('change'));
  };
  const slider = (label: string) => panel.querySelector<HTMLInputElement>('input[aria-label="' + label + '"]');
  expect(slider('Projectile speed')?.getAttribute('aria-valuetext')).toBe('Hitscan');
  select('pump');
  expect(slider('Dead zone')).toBeNull();
  click('Free aim');
  click('Crosshair');
  click('Round');
  const speed = slider('Projectile speed')!;
  speed.value = '115';
  speed.dispatchEvent(new Event('input'));
  expect(w.controls.pump).toMatchObject({ aim: 'free', crosshair: false, speed: 115 });
  expect(w.roundChoices.pump).toBe('slug');
  expect(w.controls.pistol).toEqual({ aim: 'free', crosshair: false, speed: 'hitscan', deadzonePct: 75 });
  select('flail');
  expect(slider('Projectile speed')).toBeNull();
  select('pistol');
  click('Free aim');
  expect(ctx.player.freeAimOn).toBe(false);
  click('Reset this weapon');
  expect(ctx.player.freeAimOn).toBe(true);
  expect(w.controls.pump.speed).toBe(115);
  expect(makeWeaponState().controls.pump.speed).toBe('native');
});
