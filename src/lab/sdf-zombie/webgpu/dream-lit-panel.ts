// src/lab/sdf-zombie/webgpu/dream-lit-panel.ts
//
// Live Solo studio controls for the Lit preview, stored independently of captured looks.

import { litControls, litCurve } from './dream-lit';
import { createPanelShell } from './panel-chrome';

const storageKey = 'blud.dream.lit.v1';

export function createLitPanel(useContrast: () => void, toggleNeural: () => void) {
  const shell = createPanelShell('LIT CURVE', { right: 8, top: 86 });
  const { el, body } = shell;
  el.style.maxHeight = 'calc(100vh - 190px)';
  for (const type of ['pointerdown', 'mousedown', 'click', 'wheel']) {
    el.addEventListener(type, e => e.stopPropagation());
  }
  let saved: unknown;
  try { saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null'); } catch { /* Use defaults. */ }
  const curve = litCurve(saved);
  const status = document.createElement('div');
  status.style.color = '#f3c282';
  const mode = document.createElement('button');
  mode.type = 'button';
  mode.style.cssText = 'background:#322622;color:#f3c282;border:1px solid #69534c;padding:4px 8px;cursor:pointer;font:inherit;width:100%;margin-bottom:6px';
  mode.onclick = toggleNeural;
  body.append(mode, status);

  let enabled = false;
  function sync(contrast: boolean, neural?: boolean) {
    if (neural !== undefined) {
      enabled = neural;
      mode.textContent = neural ? 'Neural · N for Lit' : 'Lit · N for Neural';
      mode.setAttribute('aria-pressed', String(neural));
    }
    status.textContent = contrast ? 'Contrast · Shift+L for Soft' : 'Soft · Adjust to return to Contrast';
  }
  function apply(strengthOnly = false) {
    if (strengthOnly) {
      if (!enabled) toggleNeural();
    } else {
      useContrast();
      sync(true);
    }
    try { localStorage.setItem(storageKey, JSON.stringify(curve)); } catch { /* Session only. */ }
  }
  const refresh: Array<() => void> = [];
  for (const [key, label, min, max] of litControls) {
    const neuralControl = key === 'darkening' || key === 'brightening';
    const row = document.createElement('label');
    row.style.cssText = 'display:grid;grid-template-columns:74px 1fr 42px;align-items:center;margin:8px 0';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = neuralControl ? '0.1' : key === 'pivot' ? '0.005' : '0.01';
    input.setAttribute('aria-label', label);
    input.style.cssText = 'min-width:0;width:100%;margin:0;accent-color:#f3c282;cursor:pointer';
    const value = document.createElement('span');
    value.style.textAlign = 'right';
    const display = () => {
      value.textContent = neuralControl ? curve[key].toFixed(1) + '×' : curve[key].toFixed(key === 'pivot' ? 3 : 2);
    };
    refresh.push(() => { input.value = String(curve[key]); display(); });
    input.oninput = () => {
      curve[key] = input.valueAsNumber;
      display();
      apply(neuralControl);
    };
    if (neuralControl) {
      row.style.cssText = 'display:grid;grid-template-columns:1fr auto;gap:3px;color:#f3c282;margin:8px 0 4px';
      input.style.gridColumn = '1 / -1';
      input.style.width = '100%';
      row.append(label, value, input);
    } else {
      row.append(label, input, value);
    }
    body.append(row);
    if (key === 'brightening') {
      const presets = document.createElement('div');
      presets.style.cssText = 'display:flex;gap:4px;margin:7px 0 12px';
      for (const [text, dark, bright] of [['Off', 0, 0], ['Trained', 1, 1], ['Deep shadows', 3, .5], ['Max', 4, 4]] as const) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = text;
        button.title = 'Darkening ' + dark + '× · Brightening ' + bright + '×';
        button.style.cssText = 'flex:auto;background:#322622;color:inherit;border:1px solid #69534c;padding:4px 2px;cursor:pointer;font:inherit';
        button.onclick = () => {
          curve.darkening = dark;
          curve.brightening = bright;
          for (const update of refresh) update();
          apply(true);
        };
        presets.append(button);
      }
      body.append(presets);
    }
  }
  const reset = document.createElement('button');
  reset.textContent = 'Reset all';
  reset.style.cssText = 'background:#322622;color:inherit;border:1px solid #69534c;padding:4px 8px;cursor:pointer;font:inherit';
  reset.onclick = () => {
    Object.assign(curve, litCurve());
    for (const update of refresh) update();
    apply();
  };
  body.append(reset);
  for (const update of refresh) update();
  return { shell, curve, sync };
}
