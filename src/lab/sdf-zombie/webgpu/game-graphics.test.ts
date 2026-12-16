// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { graphicsSettings, graphicsUrl, supportsGraphicsMenu, type GraphicsSettings } from './game-graphics';
import { levelUrl } from './game-menu';
import { mountGameMenu } from './game-menu-dom';

describe('player graphics menu', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('leaves lab pages and developer overrides alone', () => {
    const path = '/sdf-game.html';
    expect(supportsGraphicsMenu(path, '')).toBe(true);
    expect(supportsGraphicsMenu('/sdf-lab-webgpu.html', '?sampling=quality')).toBe(false);
    for (const search of ['?rendercompare=1', '?accum=1', '?marchcompute=0', '?graphics=high',
      '?upscale=trained', '?crowd=0', '?crowddispatch=boxes', '?reproject=30', '?demo=replay', '?demofile=latest']) {
      expect(supportsGraphicsMenu(path, search)).toBe(false);
    }
    expect(graphicsSettings('?sampling=unknown')).toEqual({ sampling: 'original', flesh: 'original', reproject: false });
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

  it('keeps the selection across levels and drops only default graphics parameters', () => {
    const base = 'http://localhost/sdf-game.html?seed=6#start';
    const next = { sampling: 'quality', flesh: 'corpse', reproject: true } as const;
    const chosen = graphicsUrl(base, next);
    expect(graphicsSettings(new URL(levelUrl(chosen, 'night-train')).search)).toEqual(next);
    expect(graphicsUrl(chosen, graphicsSettings(''))).toBe(base);
  });

  it('changes sampling, flesh shading and reprojection independently across menu transitions', () => {
    const canvas = document.createElement('canvas');
    let current: GraphicsSettings = { sampling: 'original', flesh: 'original', reproject: false };
    mountGameMenu(canvas, 'ring', {
      liveFlesh: true, available: () => true,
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
      'Original', 'Performance · Selective', 'Quality · Hybrid', 'Original', 'Flesh Shader', 'Corpse Shader', 'Camera reprojection', 'Back',
    ]);
    click('Performance');
    expect(current).toEqual({ sampling: 'performance', flesh: 'original', reproject: false });
    click('Camera');
    click('Flesh Shader');
    expect(current).toEqual({ sampling: 'performance', flesh: 'flesh', reproject: true });
    click('Corpse Shader');
    click('Quality');
    expect(current).toEqual({ sampling: 'quality', flesh: 'corpse', reproject: true });
    const original = labels().find(b => b.dataset.setting === 'flesh' && b.textContent === 'Original')!;
    original.click();
    expect(current).toEqual({ sampling: 'quality', flesh: 'original', reproject: true });
    click('Original');
    click('Back');
    click('Graphics');
    expect(current).toEqual({ sampling: 'original', flesh: 'original', reproject: true });
    expect(document.querySelector('#menu')?.textContent).toContain('60 displayed');
    click('Camera');
    expect(current).toEqual({ sampling: 'original', flesh: 'original', reproject: false });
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
