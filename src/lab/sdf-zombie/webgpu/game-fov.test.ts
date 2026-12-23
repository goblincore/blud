// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { FISHEYE_DEFAULTS, makeLens, visibleFovDeg } from './fisheye';
import { FOV_PRESETS, fovControlScale, fovUrl, initialLensFov, type LensFov } from './game-fov';
import { levelUrl } from './game-menu';
import { mountGameMenu } from './game-menu-dom';

const boot = (query: string) => initialLensFov(new URLSearchParams(query), true);

describe('field of view', () => {
  it('matches both 4:3 playtests and leaves the regular FPS lens alone', () => {
    expect(boot('')).toEqual(FISHEYE_DEFAULTS);
    expect(initialLensFov(new URLSearchParams('dream=1'), false)).toEqual(FISHEYE_DEFAULTS);
    for (const [query, render, center, k, visible] of [
      ['dream=1', 47, 38, 0.09460326, 41.3031],
      ['fov=extreme', 40, 26, 0.20755018, 31.1553],
      ['dream=1&fov=flat', 50, 50, 0, 50],
    ] as const) {
      expect(boot(query)).toMatchObject({ renderFovDeg: render, centerFovDeg: center });
      const lens = makeLens(render, center, 4 / 3);
      expect(lens.k).toBeCloseTo(k, 7);
      expect(visibleFovDeg(lens)).toBeCloseTo(visible, 4);
    }
  });

  it('preserves patrol order, flags and lens across a level change', () => {
    const base = 'https://example.org/sdf-game.html?dream=1&dreamPatrol=a&dreamPatrol=b#play';
    for (const lens of [...FOV_PRESETS, { renderFovDeg: 61, centerFovDeg: 42 }]) {
      const url = new URL(levelUrl(fovUrl(base, lens), 'night-train'));
      expect(url.searchParams.getAll('dreamPatrol')).toEqual(['a', 'b']);
      expect(url.hash).toBe('#play');
      expect(boot(url.search)).toMatchObject(lens);
    }
    for (const invalid of ['41-46', '30-0', '256-20', '1-1', 'bad']) {
      expect(boot('dream=1&fov=' + invalid)).toEqual(boot('dream=1'));
    }
  });

  it('scales turning and strafing continuously below the tight preset', () => {
    expect(fovControlScale(26)).toBe(0.5);
    expect(fovControlScale(32)).toBe(0.75);
    expect(fovControlScale(26, 100)).toBe(1);
    expect(fovControlScale(46, 30)).toBe(0.3);
    for (const center of [38, 46, 50]) expect(fovControlScale(center)).toBe(1);
  });

  it('accepts independent percentages and ignores invalid values', () => {
    const base = 'https://example.org/sdf-game.html?dream=1&dreamPatrol=a&dreamPatrol=b';
    const url = fovUrl(base, { ...boot('fov=extreme'), strafePct: 25, turnPct: 62 });
    const next = new URL(levelUrl(url, 'night-train'));
    expect(boot(next.search)).toMatchObject({ centerFovDeg: 26, strafePct: 25, turnPct: 62 });
    expect(next.searchParams.getAll('dreamPatrol')).toEqual(['a', 'b']);
    expect(boot('strafePct=0&turnPct=101')).toEqual(boot(''));
    expect(boot('strafePct=33&turnPct=oops')).toEqual({ ...boot(''), strafePct: 33 });
  });

  it('switches live without the graphics menu and saves a custom pair', () => {
    let lens: LensFov = boot('dream=1');
    const canvas = document.createElement('canvas');
    mountGameMenu(canvas, 'ring', undefined, {
      read: () => lens,
      change: next => { lens = next; },
      visible: () => visibleFovDeg(makeLens(lens.renderFovDeg, lens.centerFovDeg, 4 / 3)),
    });
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
    document.dispatchEvent(new Event('pointerlockchange'));
    Reflect.deleteProperty(document, 'pointerLockElement');
    document.dispatchEvent(new Event('pointerlockchange'));
    const menu = document.querySelector('#menu')!;
    Array.from(menu.querySelectorAll('button')).find(b => b.textContent?.includes('FOV'))!.click();
    menu.querySelector<HTMLButtonElement>('[data-setting=extreme]')!.click();
    expect(menu.textContent).toContain('31.2°');
    const tune = (name: string, n: number) => {
      const input = menu.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
      input.value = String(n);
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
    };
    expect(menu.textContent).toContain('50%');
    expect(location.search).toContain('fov=extreme');
    tune('Strafe speed', 33);
    expect(lens.strafePct).toBe(33);
    expect(lens.turnPct).toBeUndefined();
    tune('Turn sensitivity', 42);
    expect(boot(location.search)).toMatchObject({ strafePct: 33, turnPct: 42, centerFovDeg: 26 });
    menu.querySelector<HTMLButtonElement>('[data-setting=tight]')!.click();
    expect(lens.strafePct).toBeUndefined();
    menu.querySelector<HTMLButtonElement>('[data-setting=extreme]')!.click();
    expect(lens).toMatchObject({ strafePct: 33, turnPct: 42 });
    Array.from(menu.querySelectorAll('button')).find(b => b.textContent === 'Reset speeds')!.click();
    expect(location.search).not.toContain('Pct');
    expect(boot(location.search)).toEqual(boot('fov=extreme'));
    const render = menu.querySelector<HTMLInputElement>('[aria-label="Render FOV"]')!;
    render.value = '48';
    render.dispatchEvent(new Event('input'));
    render.dispatchEvent(new Event('change'));
    expect(lens).toEqual({ renderFovDeg: 48, centerFovDeg: 26 });
    expect(boot(location.search)).toEqual(lens);
    expect(menu.querySelector('[aria-pressed=true]')).toBeNull();
  });
});
