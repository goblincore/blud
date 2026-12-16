// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import type { GameContext } from './game-context';
import { installRenderCompare } from './game-render-compare';

it('switches T16 sources independently of reprojection while leaving typing and key repeats alone', () => {
  const layer = {
    upscaleStage: {}, temporalAccum: { on: false }, checkerAccum: false,
    fullGridChecker: false,
    setCharacterSampling(mode: string) {
      this.fullGridChecker = mode === 'two';
      this.checkerAccum = this.temporalAccum.on = mode !== 'original';
    },
    setScale: vi.fn(), setSize: vi.fn(), setConeGeometry: vi.fn(), targetSize: { width: 400, height: 300 },
  };
  const ctx = {
    boot: { handle: { camera: { fov: 58 } } }, demo: {}, crowd: { earlyz: { on: false } },
    render: {
      sdfLayer: layer, upscaleAb: { mode: 'model', modelName: 'ship:t16-rgb-v32' },
      postAa: { contentSize: { width: 800, height: 600 } },
    },
    world: { actors: [] }, goo: {},
  } as unknown as GameContext;
  const reset = vi.fn();
  installRenderCompare(ctx, reset);
  const press = (code: string, repeat = false) => window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat }));
  expect(document.querySelector('#render-compare')?.textContent).toContain('Two-phase');
  press('KeyJ', true);
  const input = document.createElement('input');
  document.body.append(input);
  input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyK', bubbles: true }));
  expect(reset.mock.calls).toEqual([[0]]);
  press('KeyJ');
  expect(document.querySelector('#render-compare')?.textContent).toContain('30 → 60');
  press('KeyK');
  expect(document.querySelector('#render-compare')?.textContent).toContain('15 → 30');
  press('KeyJ');
  document.querySelector<HTMLButtonElement>('#render-compare button')!.click();
  expect(document.querySelector('#render-compare')?.textContent).toContain('Adaptive');
  press('KeyK');
  expect(document.querySelector('#render-compare')?.textContent).toContain('Two-phase');
  expect(reset.mock.calls).toEqual([[0], [60], [30], [0], [0], [0]]);
  expect(layer.setScale.mock.calls).toEqual([[0.5], [0.5], [0.25], [0.5]]);
  expect(layer.temporalAccum.on).toBe(true);
});
