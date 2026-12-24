// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphicsSettings, graphicsUrl, supportsGraphicsMenu, type GraphicsSettings } from './game-graphics';
import { levelLighting, levelRelighting, relightingUrl } from './level-relighting';
import { levelUrl } from './game-menu';
import { mountGameMenu } from './game-menu-dom';

describe('player graphics menu', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('allows standalone game previews to opt in without bypassing renderer exclusions', () => {
    const path = '/preview.html';
    expect(supportsGraphicsMenu(path, '?dream=1')).toBe(false);
    expect(supportsGraphicsMenu(path, '?dream=1', true)).toBe(true);
    expect(supportsGraphicsMenu(path, '?dream=1&rendercompare=1', true)).toBe(false);
  });

  it('leaves lab pages and developer overrides alone', () => {
    const path = '/sdf-game.html';
    expect(supportsGraphicsMenu(path, '')).toBe(true);
    expect(supportsGraphicsMenu('/sdf-lab-webgpu.html', '?sampling=quality')).toBe(false);
    for (const search of ['?rendercompare=1', '?accum=1', '?marchcompute=0', '?graphics=high',
      '?upscale=trained', '?crowd=0', '?crowddispatch=boxes', '?reproject=30', '?demo=replay', '?demofile=latest']) {
      expect(supportsGraphicsMenu(path, search)).toBe(false);
    }
    expect(graphicsSettings('')).toEqual({
      sampling: 'quality', woundedLean: true, optimizedMarch: true, flesh: 'original', reproject: false,
    });
    expect(graphicsSettings('?sampling=unknown')).toEqual(graphicsSettings(''));
  });

  it.each([
    ['', 'original'], ['?fleshshader=0', 'original'], ['?fleshshader', 'flesh'],
    ['?fleshshader=1', 'flesh'], ['?fleshshader=corpse', 'corpse'],
  ])('restores the existing flesh shader switch %s', (query, mode) => {
    const settings = graphicsSettings(query);
    expect(settings.flesh).toBe(mode);
    const url = graphicsUrl('http://localhost/sdf-game.html?fleshshader=1', settings);
    expect(new URL(url).searchParams.get('fleshshader')).toBe(
      mode === 'original' ? null : mode === 'corpse' ? 'corpse' : '1',
    );
  });

  it.each([
    ['?fleshnet=0', 'original', null], ['?fleshnet=lite', 'lite', 'lite'],
    ['?fleshnet=1', 'net', '1'], ['?fleshnet', 'net', '1'], ['?fleshnet=flesh', 'net', '1'],
  ])('restores %s and removes stale overrides in both directions', (query, mode, value) => {
    const settings = graphicsSettings(query!);
    expect(settings.flesh).toBe(mode);
    const corpse = 'http://localhost/sdf-game.html?fleshshader=corpse';
    const url = new URL(graphicsUrl(corpse, settings));
    expect(url.searchParams.get('fleshshader')).toBeNull();
    expect(url.searchParams.get('fleshnet')).toBe(value);
    expect(graphicsSettings(new URL(levelUrl(url.href, 'night-train')).search)).toEqual(settings);
    expect(graphicsUrl(url.href, graphicsSettings('?fleshshader=corpse'))).toBe(corpse);
    expect(graphicsUrl(url.href, graphicsSettings(''))).toBe('http://localhost/sdf-game.html');
  });

  it.each([
    ['quality', true], ['performance', false], ['original', false],
  ] as const)('uses the %s default and preserves manual overrides across levels', (sampling, enabled) => {
    const base = 'http://localhost/sdf-game.html?sampling=' + sampling + '&reproject=60';
    const initial = graphicsSettings(new URL(base).search);
    expect(initial.woundedLean).toBe(enabled);
    const manual = { ...initial, woundedLean: !enabled };
    const url = graphicsUrl(base, manual);
    expect(new URL(url).searchParams.get('woundedlean')).toBe(enabled ? '0' : '1');
    expect(graphicsSettings(new URL(levelUrl(url, 'night-train')).search)).toEqual(manual);
    expect(new URL(graphicsUrl(url, initial)).searchParams.has('woundedlean')).toBe(false);
  });

  it('preserves developer comparison settings across sampling changes', () => {
    const href = 'http://localhost/sdf-game.html?fleshnet=wax&fleshshader=corpse';
    expect(graphicsUrl(href, graphicsSettings('?sampling=quality'), false)).toBe(href);
  });

  it('keeps the selection across levels and drops only default graphics parameters', () => {
    const base = 'http://localhost/sdf-game.html?seed=6#start';
    const next = { sampling: 'original', flesh: 'corpse', woundedLean: false, optimizedMarch: false, reproject: true } as const;
    const chosen = graphicsUrl(base, next);
    expect(graphicsSettings(new URL(levelUrl(chosen, 'night-train')).search)).toEqual(next);
    expect(graphicsUrl(chosen, graphicsSettings(''))).toBe(base);
  });

  it('switches character marching live without disturbing the other settings or level URL', () => {
    const href = 'http://localhost/sdf-game.html?reproject=60&fleshnet=lite#start';
    const initial = graphicsSettings(new URL(href).search);
    expect(initial.optimizedMarch).toBe(true);
    let current = initial;
    const canvas = document.createElement('canvas');
    mountGameMenu(canvas, 'ring', {
      liveWoundedLean: true, liveFlesh: true, networkLabel: null, crowdState: () => 'ready', available: () => true,
      read: () => current, change: next => { current = next; },
    });
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
    document.dispatchEvent(new Event('pointerlockchange'));
    Reflect.deleteProperty(document, 'pointerLockElement');
    document.dispatchEvent(new Event('pointerlockchange'));
    Array.from(document.querySelectorAll<HTMLButtonElement>('#menu button')).find(b => b.textContent === 'Graphics')!.click();
    const march = document.querySelector<HTMLButtonElement>('[data-setting=optimizedMarch]')!;
    expect(march.textContent).toBe('Character march · Optimized');
    march.click();
    expect(march.textContent).toBe('Character march · Original');
    expect(march.getAttribute('aria-pressed')).toBe('false');
    expect(current).toEqual({ ...initial, optimizedMarch: false });
    const original = graphicsUrl(href, current);
    expect(graphicsSettings(new URL(levelUrl(original, 'night-train')).search)).toEqual(current);
    march.click();
    expect(march.getAttribute('aria-pressed')).toBe('true');
    expect(current).toEqual(initial);
    expect(graphicsUrl(original, current)).toBe(href);
  });

  it('keeps the SD default and restores bounded controls independently of studio and camera settings', () => {
    const initial = levelRelighting();
    expect(levelLighting(initial)).toMatchObject({ neural: true, hybrid: true, contrast: true,
      curve: { darkening: 2.1, brightening: 4 } });
    const url = 'http://localhost/sdf-game.html?enemySkins=sd&fov=tight&vhs=on#start';
    const next = levelRelighting(new URLSearchParams('sdLight=neural&sdTone=soft&sdDarkening=1.4&sdBrightening=8&sdGloss=0.25'));
    expect(next.curve).toMatchObject({ darkening: 1.4, brightening: 4, gloss: .25 });
    expect(levelLighting(next)).toMatchObject({ neural: true, hybrid: false, contrast: false });
    const saved = relightingUrl(url, next);
    const switched = new URL(levelUrl(graphicsUrl(saved, graphicsSettings('')), 'night-train', true));
    expect(levelRelighting(switched.searchParams)).toEqual(next);
    expect(relightingUrl(saved, initial)).toBe(url);
    expect(levelRelighting(new URLSearchParams('sdLight=constructor&sdDarkening=NaN&sdGloss=&dreamHybrid=0'))).toEqual(initial);
  });

  it('switches the live SD compositor, hides inactive controls and resets in place', () => {
    const canvas = document.createElement('canvas');
    const relighting = levelRelighting();
    const change = vi.fn();
    mountGameMenu(canvas, 'ring', {
      liveWoundedLean: true, liveFlesh: true, networkLabel: null, crowdState: () => 'ready', available: () => true,
      read: () => graphicsSettings(''), change, relighting,
    });
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
    document.dispatchEvent(new Event('pointerlockchange'));
    Reflect.deleteProperty(document, 'pointerLockElement');
    document.dispatchEvent(new Event('pointerlockchange'));
    const menu = document.querySelector('#menu')!;
    const click = (text: string) => Array.from(menu.querySelectorAll('button')).find(b => b.textContent!.startsWith(text))!.click();
    click('Graphics');
    click('SD relighting · Hybrid Neural');
    expect(menu.querySelector('[data-setting=hybrid-neural]')?.getAttribute('aria-pressed')).toBe('true');
    click('Sprite');
    expect(levelLighting(relighting)).toBeUndefined();
    expect(menu.querySelector('details')!.hidden).toBe(true);
    click('Lit');
    expect(levelLighting(relighting)).toMatchObject({ neural: false, hybrid: false });
    click('Hybrid Lit');
    click('Soft');
    expect(levelLighting(relighting)).toMatchObject({ neural: false, hybrid: true, contrast: false });
    click('Neural');
    const dark = menu.querySelector<HTMLInputElement>('input[aria-label=Darkening]')!;
    dark.value = '1.5';
    dark.dispatchEvent(new Event('input'));
    dark.dispatchEvent(new Event('change'));
    expect(relighting.curve.darkening).toBe(1.5);
    expect(new URL(location.href).searchParams.get('sdDarkening')).toBe('1.5');
    click('Reset relighting');
    expect(relighting).toEqual(levelRelighting());
    expect(new URL(location.href).searchParams.has('sdDarkening')).toBe(false);
    click('Back');
    expect(menu.textContent).toContain('SD relighting · Hybrid Neural');
    expect(change).not.toHaveBeenCalled();
  });

  it('changes sampling, flesh shading and reprojection independently across menu transitions', () => {
    const canvas = document.createElement('canvas');
    let current: GraphicsSettings = { sampling: 'original', flesh: 'original', woundedLean: false, reproject: false };
    mountGameMenu(canvas, 'ring', {
      liveWoundedLean: true, liveFlesh: true, networkLabel: null, crowdState: () => 'ready', available: () => true,
      read: () => current,
      change: next => { current = next; },
    });
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
    document.dispatchEvent(new Event('pointerlockchange'));
    Reflect.deleteProperty(document, 'pointerLockElement');
    document.dispatchEvent(new Event('pointerlockchange'));
    const labels = () => Array.from(document.querySelectorAll<HTMLButtonElement>('#menu button'));
    const click = (text: string) => labels().find(b => b.textContent?.startsWith(text))!.click();
    click('Graphics');
    expect(labels().map(b => b.textContent)).toEqual([
      'Original', 'Performance · Selective', 'Quality · Hybrid', 'Wounded Lean · Off', 'Original', 'Flesh Shader', 'Corpse Shader',
      'FleshNet Lite', 'FleshNet', 'Camera reprojection', 'Back',
    ]);
    click('Performance');
    expect(current).toEqual({ sampling: 'performance', flesh: 'original', woundedLean: false, reproject: false });
    click('Camera');
    click('Flesh Shader');
    expect(current).toEqual({ sampling: 'performance', flesh: 'flesh', woundedLean: false, reproject: true });
    click('FleshNet Lite');
    expect(current).toEqual({ sampling: 'performance', flesh: 'lite', woundedLean: false, reproject: true });
    labels().find(b => b.textContent === 'FleshNet')!.click();
    expect(current).toEqual({ sampling: 'performance', flesh: 'net', woundedLean: false, reproject: true });
    expect(document.querySelector('[data-setting=flesh][aria-pressed=true]')?.textContent).toBe('FleshNet');
    click('Corpse Shader');
    click('Quality');
    expect(current).toEqual({ sampling: 'quality', flesh: 'corpse', woundedLean: true, reproject: true });
    click('Performance');
    expect(current.woundedLean).toBe(false);
    click('Wounded Lean');
    click('Quality');
    click('Back');
    click('Graphics');
    expect(document.querySelector('[data-setting=woundedLean][aria-pressed=true]')?.textContent).toBe('Wounded Lean · On');
    click('Wounded Lean');
    expect(current.woundedLean).toBe(false);
    click('Performance');
    expect(current.woundedLean).toBe(true);
    click('Quality');
    expect(current.woundedLean).toBe(false);
    const original = labels().find(b => b.dataset.setting === 'flesh' && b.textContent === 'Original')!;
    original.click();
    expect(current).toEqual({ sampling: 'quality', flesh: 'original', woundedLean: false, reproject: true });
    click('Original');
    click('Back');
    click('Graphics');
    expect(current).toEqual({ sampling: 'original', flesh: 'original', woundedLean: false, reproject: true });
    expect(document.querySelector('#menu')?.textContent).toContain('60 displayed');
    click('Camera');
    expect(current).toEqual({ sampling: 'original', flesh: 'original', woundedLean: false, reproject: false });
  });

  it.each(['ready', 'failed'] as const)('shows the neural variant and updates warmup until %s', end => {
    vi.useFakeTimers();
    const canvas = document.createElement('canvas');
    let state: 'pending' | 'compiling' | 'ready' | 'failed' = 'pending';
    const crowdState = vi.fn(() => state);
    mountGameMenu(canvas, 'ring', {
      liveWoundedLean: false, liveFlesh: false, networkLabel: 'FleshNet · wax', crowdState, available: () => true,
      read: () => ({ sampling: 'performance', flesh: 'original', woundedLean: false, reproject: true }),
      change: vi.fn(),
    });
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
    document.dispatchEvent(new Event('pointerlockchange'));
    Reflect.deleteProperty(document, 'pointerLockElement');
    document.dispatchEvent(new Event('pointerlockchange'));
    const menu = document.querySelector('#menu')!;
    Array.from(menu.querySelectorAll('button')).find(b => b.textContent === 'Graphics')!.click();
    expect(menu.textContent).toContain('FleshNet · wax');
    expect(menu.querySelector('[data-setting=woundedLean]')).toBeNull();
    expect(menu.querySelector('[data-setting=flesh]')).toBeNull();
    const status = menu.querySelector('[role=status]')!;
    expect(status.textContent).toContain('Warming up');
    state = 'compiling';
    vi.advanceTimersByTime(500);
    expect(status.textContent).toContain('Full sampling');
    state = end;
    vi.advanceTimersByTime(500);
    expect(status.textContent).toContain('Crowd shader ' + end);
    vi.advanceTimersByTime(2000);
    expect(crowdState).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['', true], ['?splitmarch=scan', true], ['?singlepass=1', true],
    ['?splitmarch=0', false], ['?renderer=deferred', false], ['?marchcompute=0', false],
    ['?rendercompare=1', false], ['?demofile=latest', false], ['?tileref=0', false],
    ['?ngloose=0', false], ['?crowddispatch=boxes', false],
  ] as const)('reserves split compute for supported gameplay %s', async (search, expected) => {
    vi.resetModules();
    vi.stubGlobal('location', { pathname: '/sdf-game.html', search });
    const flags = await import('./march/compute-flag');
    expect(flags.SPLIT_MARCH).toBe(expected);
  });

  it.each(['', '?sampling=quality', '?sampling=performance'])('prepares the same capped pipelines at boot %s', async search => {
    vi.resetModules();
    vi.stubGlobal('location', { pathname: '/sdf-game.html', search });
    const m = await import('./selective-march');
    expect(m.detailMap).not.toBeNull();
    expect(m.HYBRID).toBe(true);
    expect(m.START_TIERED).toBe(false);
  });
});
