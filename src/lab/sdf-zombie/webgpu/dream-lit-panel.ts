// src/lab/sdf-zombie/webgpu/dream-lit-panel.ts
//
// Live Solo studio controls for the Lit preview, stored independently of captured looks.

import { litControls, litCurve } from './dream-lit';
import { createPanelShell } from './panel-chrome';

const storageKey = 'blud.dream.lit.v1';

export function createLitPanel(useContrast: () => void) {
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
  body.append(status);

  function sync(contrast: boolean) {
    status.textContent = contrast ? 'Contrast · Shift+L for Soft' : 'Soft · Adjust to return to Contrast';
  }
  function apply() {
    useContrast();
    sync(true);
    try { localStorage.setItem(storageKey, JSON.stringify(curve)); } catch { /* Session only. */ }
  }
  const refresh: Array<() => void> = [];
  for (const [key, label, min, max] of litControls) {
    const row = document.createElement('label');
    row.style.cssText = 'display:grid;grid-template-columns:74px 1fr 42px;align-items:center;margin:8px 0';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = key === 'pivot' ? '0.005' : '0.01';
    input.style.cssText = 'min-width:0;width:100%;margin:0;accent-color:#f3c282;cursor:pointer';
    const value = document.createElement('span');
    value.style.textAlign = 'right';
    const display = () => { value.textContent = curve[key].toFixed(key === 'pivot' ? 3 : 2); };
    refresh.push(() => { input.value = String(curve[key]); display(); });
    input.oninput = () => {
      curve[key] = input.valueAsNumber;
      display();
      apply();
    };
    row.append(label, input, value);
    body.append(row);
  }
  const reset = document.createElement('button');
  reset.textContent = 'Reset contrast';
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
