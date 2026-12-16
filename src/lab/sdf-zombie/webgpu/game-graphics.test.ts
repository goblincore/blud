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
    expect(graphicsSettings('?sampling=unknown')).toEqual({ sampling: 'original', reproject: false });
  });

  it('keeps the selection across levels and drops only default graphics parameters', () => {
    const base = 'http://localhost/sdf-game.html?seed=6#start';
    const next = { sampling: 'quality', reproject: true } as const;
    const chosen = graphicsUrl(base, next);
    expect(graphicsSettings(new URL(levelUrl(chosen, 'night-train')).search)).toEqual(next);
    expect(graphicsUrl(chosen, graphicsSettings(''))).toBe(base);
  });

  it('exposes only the two capped variants and Original, keeping the toggle across transitions', () => {
    const canvas = document.createElement('canvas');
    let current: GraphicsSettings = { sampling: 'original', reproject: false };
    mountGameMenu(canvas, 'ring', {
      available: () => true,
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
      'Original', 'Performance · Selective', 'Quality · Hybrid', 'Camera reprojection', 'Back',
    ]);
    click('Performance');
    expect(current).toEqual({ sampling: 'performance', reproject: false });
    click('Camera');
    click('Quality');
    expect(current).toEqual({ sampling: 'quality', reproject: true });
    click('Original');
    click('Back');
    click('Graphics');
    expect(current).toEqual({ sampling: 'original', reproject: true });
    expect(document.querySelector('#menu')?.textContent).toContain('60 displayed');
    click('Camera');
    expect(current).toEqual({ sampling: 'original', reproject: false });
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
