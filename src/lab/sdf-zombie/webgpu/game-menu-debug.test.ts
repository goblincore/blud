// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-menu-debug.test.ts
//
// Exercise the same menu, pointer-lock transitions and live panel that the player uses.
import { expect, it } from 'vitest';
import { ADRENALINE, makeAdrenaline, triggerAdrenaline } from '../adrenaline';
import type { GameContext } from './game-context';
import { debugControls } from './game-menu-debug';
import { mountGameMenu } from './game-menu-dom';
import { PLAYER, WALK, setWalkSpeed } from './game-player';
import { changeMachineRate, freshMachineGun } from './machinegun-cycle';
import { createPanelShell } from './panel-chrome';

it('tunes a live burst, clears automatic slow motion and returns the real panel on Back or Resume', () => {
  const initialUrl = location.href;
  const initialRush = ADRENALINE.on;
  const canvas = document.createElement('canvas');
  const woundPanel = createPanelShell('WOUND TUNING');
  const adrenaline = makeAdrenaline();
  const recorder = document.createElement('div');
  recorder.hidden = true;
  let state = freshMachineGun();
  const ctx = {
    player: { adrenaline }, vfx: {}, panels: { woundPanel }, telemetry: { controls: { element: recorder } },
    weapon: { machinegun: { state: () => state, setRate: (rpm: number) => { state = changeMachineRate(state, rpm); } } },
  } as unknown as GameContext;
  const lock = (locked: boolean) => {
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: locked ? canvas : null });
    document.dispatchEvent(new Event('pointerlockchange'));
  };
  try {
    history.replaceState(null, '', '?machinegun=1&room=6#play');
    const debug = debugControls(ctx);
    debug.setAdrenaline(true);
    mountGameMenu(canvas, 'ring', undefined, undefined, undefined, debug);
    const menu = document.getElementById('menu')!;
    const click = (label: string) => Array.from(menu.querySelectorAll('button'))
      .find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!.click();
    lock(true);
    lock(false);
    click('Debug');
    const slider = menu.querySelector<HTMLInputElement>('input[type=range]')!;
    slider.value = '747';
    slider.dispatchEvent(new Event('input'));
    expect(state.rpm).toBe(747);
    slider.dispatchEvent(new Event('change'));
    triggerAdrenaline(adrenaline);
    adrenaline.level = 1;
    click('Adrenaline');
    expect(adrenaline).toMatchObject({ level: 0, sinceHit: Infinity });
    expect(triggerAdrenaline(adrenaline)).toBe(false);
    expect(location.href).toContain('?machinegun=1&room=6&rpm=747&adrenaline=0#play');
    click('Adrenaline');
    expect(triggerAdrenaline(adrenaline)).toBe(true);
    click('Reset to 525 RPM');
    expect(state.rpm).toBe(525);
    const speed = menu.querySelector<HTMLInputElement>('input[aria-label="Player speed"]')!;
    expect(speed.valueAsNumber).toBe(PLAYER.walkSpeed);
    speed.value = '5.5';
    speed.dispatchEvent(new Event('input'));
    speed.dispatchEvent(new Event('change'));
    expect(WALK.mps).toBe(5.5);
    expect(location.search).toContain('walk=5.5');
    click('Reset to 6.5 m/s');
    expect(WALK.mps).toBe(PLAYER.walkSpeed);
    click('Recorder toolbar');
    expect(recorder.hidden).toBe(false);
    click('Wounds');
    expect(menu.contains(woundPanel.el)).toBe(true);
    expect(woundPanel.collapsed).toBe(false);
    click('Back');
    expect(woundPanel.el.parentElement).toBe(document.body);
    expect(woundPanel.visible).toBe(false);
    woundPanel.setVisible(true);
    click('Wounds');
    lock(true);
    expect(woundPanel.el.parentElement).toBe(document.body);
    expect(woundPanel.visible && woundPanel.collapsed).toBe(true);
    menu.remove();
  } finally {
    woundPanel.dispose();
    Reflect.deleteProperty(document, 'pointerLockElement');
    ADRENALINE.on = initialRush;
    setWalkSpeed(PLAYER.walkSpeed);
    history.replaceState(null, '', initialUrl);
  }
});
