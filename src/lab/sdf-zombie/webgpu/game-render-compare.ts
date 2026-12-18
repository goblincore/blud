// src/lab/sdf-zombie/webgpu/game-render-compare.ts
//
// Provides an opt-in live comparison of adaptive checkerboard and camera reprojection.
import { SELECTIVE, HYBRID, START_HYBRID, START_TIERED, prepareDetail, type PrepareDetail } from './selective-march';
import type { CharacterSampling } from './two-phase.wgsl';
import type { GameContext } from './game-context';
import { applySdfScale } from './game-render-controls';
import { upscaleMarchScale } from './upscale/upscale-scale-guard';

export function installRenderCompare(ctx: GameContext, resetPresenter: (rate: 0 | 30 | 60) => void): void {
  const layer = ctx.render.sdfLayer;
  const panel = document.createElement('div');
  panel.id = 'render-compare';
  panel.style.cssText = 'position:fixed;bottom:10px;right:10px;z-index:100;display:flex;align-items:center;'
    + 'gap:6px;padding:5px 8px;border-radius:5px;background:#111317ec;color:#eee;font:12px monospace';
  document.body.append(panel);
  const supported = () => ctx.render.upscaleAb.mode === 'model'
    && ctx.render.upscaleAb.modelName === 'ship:t16-rgb-v32' && !!layer.upscaleStage;
  if (!supported() || ctx.boot.deferredMode || ctx.crowd.earlyz.on) {
    panel.textContent = 'Comparison needs the default forward T16 renderer';
    return;
  }

  const labels = { original: 'Original', adaptive: 'Adaptive', two: 'Two-phase', selective: 'Selective', hybrid: 'Hybrid', tiered: 'Three-tier' };
  const next: Record<CharacterSampling, CharacterSampling> = {
    original: 'adaptive', adaptive: 'two', two: HYBRID ? 'tiered' : SELECTIVE ? 'selective' : 'original',
    tiered: 'hybrid', hybrid: 'selective', selective: 'original',
  };
  const prepare: PrepareDetail = (camera, w, h) => prepareDetail(camera, w, h, ctx.render.drawnActors, checker === 'tiered');
  let checker: CharacterSampling = START_TIERED ? 'tiered' : START_HYBRID ? 'hybrid' : SELECTIVE ? 'selective' : 'two';
  let warp = false;
  const status = document.createElement('span');
  const makeButton = (name: string, toggle: () => void) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.style.cssText = 'font:inherit;border:1px solid #65696d;border-radius:4px;padding:5px 7px;cursor:pointer';
    button.onclick = () => { button.blur(); toggle(); };
    panel.append(button);
    return button;
  };
  const sampling = makeButton('[K] Sampling', () => update(next[checker], warp));
  const rotation = makeButton('[J] Reproject', () => update(checker, !warp));
  panel.append(status);

  function update(nextChecker: CharacterSampling, nextWarp: boolean, init = false) {
    if (ctx.demo.replayActive) return;
    if (!supported()) {
      status.textContent = 'Use U to restore the trained model';
      return;
    }
    if (init || checker !== nextChecker) {
      layer.setCharacterSampling(nextChecker, prepare);
      applySdfScale(ctx, upscaleMarchScale(nextChecker === 'adaptive'));
    }
    checker = nextChecker;
    warp = nextWarp;
    const rate = warp ? (checker !== 'original' ? 60 : 30) : 0;
    resetPresenter(rate);
    for (const [button, on] of [[sampling, checker !== 'original'], [rotation, warp]] as const) {
      button.setAttribute('aria-pressed', String(on));
      button.style.background = on ? '#ffcf84' : '#2a2d32';
      button.style.color = on ? '#171717' : '#eee';
    }
    status.textContent = labels[checker] + ' · Target '
      + (rate ? (rate / 2) + ' → ' + rate : '30') + ' FPS';
  }
  update(checker, false, true);
  window.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey
      || (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input,select,textarea')))) return;
    if (e.code !== 'KeyK' && e.code !== 'KeyJ') return;
    e.preventDefault();
    if (e.code === 'KeyK') sampling.click();
    else rotation.click();
  });
}
