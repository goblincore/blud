// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { FISHEYE_DEFAULTS, makeLens, visibleFovDeg } from './fisheye';
import { FOV_PRESETS, fovControlScale, fovUrl, initialLensFov, restingFov, stepDynamicFov, weaponFovAt, type LensFov } from './game-fov';
import { levelUrl, NEW_GAME_LEVEL } from './game-menu';
import { mountGameMenu } from './game-menu-dom';

const boot = (query: string) => initialLensFov(new URLSearchParams(query), true);

describe('field of view', () => {
  it('supports weapon-only motion in either direction and independent timing', () => {
    for (const weaponMovingFov of [45, 75]) {
      const rest = restingFov({ movingCenter: 26, weaponMovingFov, easeInMs: 100, easeOutMs: 400 });
      const moving = stepDynamicFov(rest, 0, 0, 1, 0.1);
      expect(moving.center).toBe(26);
      expect(weaponFovAt(60, moving)).toBeCloseTo(60 + (weaponMovingFov - 60) * (1 - Math.exp(-1)));
      const release = stepDynamicFov(moving, 0, 0, 0, 0.1);
      expect(release.blend).toBeCloseTo(moving.blend * Math.exp(-0.25));
      expect(weaponFovAt(60, stepDynamicFov(release, 0, 0, 0, 3))).toBe(60);
    }
  });

  it('previews full straightening, with the weapon fixed unless explicitly set', () => {
    const rest = restingFov({ movingCenter: 40 });
    const moving = stepDynamicFov({ ...rest, preview: true }, 0, 0, 0, 3);
    expect(moving.center).toBe(40);
    expect(weaponFovAt(54, moving)).toBe(54);
    expect(boot('fov=dynamic&weaponFov=180&movingCenter=41&easeInMs=0&easeOutMs=-1&weaponMovingFov=bad'))
      .toEqual(boot('fov=dynamic'));
  });

  it('holds Extreme for small look corrections and ignores angle wrapping', () => {
    const first = stepDynamicFov(restingFov(), Math.PI - 0.0001, 0, 0, 1/60);
    expect(first.center).toBe(26);
    expect(stepDynamicFov(first, -Math.PI, 0.001, 0.08, 1/60).center).toBe(26);
    expect(stepDynamicFov(first, 1, 0, 1, 0).center).toBe(26);
  });

  it('eases out with turning or strafing alone and returns slowly after stopping', () => {
    for (const fps of [30, 60, 120]) {
      for (const turning of [true, false]) {
        const dt = 1/fps;
        let state = stepDynamicFov(restingFov(), 0, 0, 0, dt);
        const yaw = turning ? 1 : 0;
        for (let i = 1; i <= fps * 3; i++) {
          state = stepDynamicFov(state, yaw*i*dt, 0, turning ? 0 : 1, dt);
          if (i === 1) expect(state.center).toBeLessThan(28);
          if (i === fps) expect(state.center).toBeCloseTo(34 - 8 * Math.exp(-1 / 0.417), 5);
        }
        expect(state.center).toBe(34);
        state = stepDynamicFov(state, yaw * 3, 0, 0, dt);
        expect(state.center).toBe(34);
        let releaseFrames = 0;
        for (let i = 0; i < fps * 4; i++) {
          state = stepDynamicFov(state, yaw * 3, 0, 0, dt);
          if (state.hold === 0) releaseFrames++;
          if (releaseFrames === fps) expect(state.center).toBeCloseTo(26 + 8 * Math.exp(-1 / 0.539), 5);
        }
        expect(state.center).toBe(26);
      }
    }
  });

  it('starts new games on Balanced without the second center draw and honors explicit lens choices', () => {
    const fresh = new URL(levelUrl('https://example.org/sdf-game.html?vhs=on', NEW_GAME_LEVEL));
    for (const dev of [true, false]) {
      const lens = initialLensFov(fresh.searchParams, dev);
      expect(lens).toMatchObject({ renderFovDeg: 64, centerFovDeg: 36 });
      expect(lens.focus).toBeFalsy();
      // 36 is just under the 38° full-speed point, so the automatic scale eases both a little.
      expect(fovControlScale(lens.centerFovDeg, lens.strafePct)).toBe(0.92);
      expect(fovControlScale(lens.centerFovDeg, lens.turnPct)).toBe(0.92);
      expect(new URL(fovUrl(fresh.href, lens)).searchParams.get('fov')).toBe('balanced');
    }
    expect(boot('fov=close')).toMatchObject({ renderFovDeg: 57, centerFovDeg: 35 });
    expect(boot('fov=close').focus).toBeFalsy();
    expect(boot('fov=standard')).toMatchObject({ renderFovDeg: 58, centerFovDeg: 46 });
    expect(boot('fov=57-35&fovDetail=1')).toEqual({ renderFovDeg: 57, centerFovDeg: 35, focus: true });
  });

  it('preserves the Dream preview and other 4:3 playtest angles', () => {
    expect(boot('')).toMatchObject(FISHEYE_DEFAULTS);
    expect(initialLensFov(new URLSearchParams('dream=1'), false)).toEqual(boot('fov=balanced'));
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

  it('keeps explicit full, reduced and disabled detail across level changes at the default angles', () => {
    for (const pct of [20, 59, 100]) {
      const lens = boot('fov=balanced&fovDetail=1&focusPct=' + pct);
      const url = fovUrl('https://example.org/?fov=close', lens);
      const next = boot(new URL(levelUrl(url, 'night-train')).search);
      expect(next.focus).toBe(true);
      expect(next.focusPct ?? 100).toBe(pct);
    }
    // The menu toggle flips focus alone, so turning it on starts from the reduced draw and survives a reload.
    const on = { ...boot(''), focus: true };
    expect(boot(new URL(fovUrl('https://example.org/', on)).search)).toMatchObject({ focus: true, focusPct: 59 });
    expect(new URL(fovUrl('https://example.org/', { ...on, focus: false, focusPct: 80 })).search).toBe('?fov=balanced');
    expect(boot('fovDetail=0').focus).toBeFalsy();
    expect(boot('fov=64-36').focus).toBeFalsy();
  });

  it('bounds extra detail and ignores it when the second draw is disabled', () => {
    for (const pct of ['0', '9', '50.5', '100', '201', 'abc']) {
      expect(boot('fov=wide&focusPct=' + pct).focusPct).toBeUndefined();
    }
    expect(boot('fov=close&focusPct=50').focusPct).toBeUndefined();
    expect(boot('fov=dynamic&fovDetail=1&focusPct=50').focusPct).toBeUndefined();
    expect(boot('fov=wide&focusPct=10').focusPct).toBe(10);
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
    const focus = menu.querySelector<HTMLButtonElement>('[data-setting=focus]')!;
    expect(focus.getAttribute('aria-pressed')).toBe('false');
    menu.querySelector<HTMLButtonElement>('[data-setting=wide]')!.click();
    expect(boot(location.search)).toMatchObject({ focus: true, renderFovDeg: 110, centerFovDeg: 47 });
    expect(focus.hidden).toBe(false);
    focus.click();
    expect(boot(location.search)).toEqual({ renderFovDeg: 110, centerFovDeg: 47 });
    focus.click();
    expect(location.search).toContain('fov=wide');
    menu.querySelector<HTMLButtonElement>('[data-setting=dynamic]')!.click();
    expect(focus.hidden).toBe(true);
    expect(location.search).toContain('fov=dynamic');
    expect(boot(location.search)).toMatchObject({ dynamic: true, centerFovDeg: 26, renderFovDeg: 40 });
    Array.from(menu.querySelectorAll('button')).find(b => b.textContent === 'Reset speeds')!.click();
    expect(lens.dynamic).toBe(true);
    menu.querySelector<HTMLButtonElement>('[data-setting=extreme]')!.click();
    expect(menu.textContent).toContain('31.2°');
    const tune = (name: string, n: number) => {
      const input = menu.querySelector<HTMLInputElement>(`[aria-label="${name}"]`)!;
      input.value = String(n);
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('change'));
    };
    menu.querySelector<HTMLButtonElement>('[data-setting=wide]')!.click();
    const detail = menu.querySelector<HTMLInputElement>('[aria-label="Extra detail"]')!;
    expect(detail.value).toBe('100');
    tune('Extra detail', 50);
    expect(boot(location.search)).toMatchObject({ focusPct: 50, focus: true });
    menu.querySelector<HTMLButtonElement>('[data-setting=close]')!.click();
    expect(detail.closest('label')!.hidden).toBe(true);
    expect(location.search).not.toContain('focusPct');
    menu.querySelector<HTMLButtonElement>('[data-setting=wide]')!.click();
    expect(detail.value).toBe('50');
    expect(detail.closest('label')!.hidden).toBe(false);
    tune('Render FOV', 98);
    tune('Center FOV', 52);
    expect(focus.getAttribute('aria-pressed')).toBe('true');
    expect(boot(location.search)).toMatchObject({ focus: true, renderFovDeg: 98, centerFovDeg: 52 });
    expect(boot(new URL(levelUrl(location.href, 'night-train')).search)).toMatchObject({ focus: true, focusPct: 50 });
    focus.click();
    expect(boot(location.search)).toEqual({ renderFovDeg: 98, centerFovDeg: 52 });
    focus.click();
    tune('Render FOV', 110);
    tune('Center FOV', 47);
    expect(location.search).toContain('fov=wide');
    expect(location.search).not.toContain('fovDetail');
    tune('Center FOV', 41);
    menu.querySelector<HTMLButtonElement>('[data-setting=extreme]')!.click();
    expect(location.search).not.toContain('fovDetail');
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
    menu.querySelector<HTMLButtonElement>('[data-setting=dynamic]')!.click();
    tune('Turn sensitivity', 35);
    expect(boot(location.search)).toMatchObject({ dynamic: true, turnPct: 35 });
    tune('Moving center FOV', 39);
    tune('Ease in', 70);
    tune('Ease out', 500);
    tune('Weapon FOV', 55);
    tune('Moving weapon FOV', 72);
    const expected = { weaponFov: 55, motion: { movingCenter: 39, easeInMs: 70, easeOutMs: 500, weaponMovingFov: 72 } };
    expect(boot(location.search)).toMatchObject(expected);
    menu.querySelector<HTMLButtonElement>('[data-setting=extreme]')!.click();
    expect(boot(location.search).motion).toBeUndefined();
    expect(location.search).not.toContain('easeInMs');
    menu.querySelector<HTMLButtonElement>('[data-setting=dynamic]')!.click();
    expect(lens).toMatchObject(expected);
    Array.from(menu.querySelectorAll('button')).find(b => b.textContent === 'Reset motion')!.click();
    expect(boot(location.search)).toEqual(boot('fov=dynamic&turnPct=35'));
    expect(menu.querySelector<HTMLInputElement>('[aria-label="Ease in"]')!.value).toBe('417');
    expect(menu.querySelector<HTMLInputElement>('[aria-label="Ease out"]')!.value).toBe('539');
    tune('Center FOV', 28);
    expect(boot(location.search)).toEqual({ renderFovDeg: 40, centerFovDeg: 28, turnPct: 35 });
  });
});
