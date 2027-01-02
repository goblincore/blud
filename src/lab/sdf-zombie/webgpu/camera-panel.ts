// src/lab/sdf-zombie/webgpu/camera-panel.ts
//
// The OLD CAMERA panel: the looks, one switch and slider per artefact, and whether the tape (VHS) runs behind it.

import {
  CAMERA_ARTEFACTS, CAMERA_LOOKS, CAMERA_SOLO, formatCameraLook,
  type CameraArtefact, type CameraLook, type CameraTerms,
} from '../camera-look';
import { createPanelShell } from './panel-chrome';

export interface CameraPanelHost {
  setCameraLook(value: string | null): void;
  setCameraTerm(name: CameraArtefact, value: number): void;
  readonly cameraLook: CameraLook | null;
  readonly cameraTerms: CameraTerms;
  setTape(on: boolean): void;
  readonly tape: boolean;
}
export type CameraPanel = ReturnType<typeof createCameraPanel>;

const HINTS: Record<CameraArtefact, string> = {
  lag: 'Soft trail behind anything bright that moves.',
  comet: 'Long violet tail behind lights too strong for the tube.',
  ghost: 'A faint second picture a moment late.',
  comb: 'Interlace teeth on moving edges. Still edges stay clean.',
  skew: 'The picture leans on a quick turn. The middle line never moves.',
  smear: 'A vertical line through any light that is too strong.',
  bloom: 'Light spilling over round a strong light.',
  exposure: 'The picture dips after a flash and comes back slowly.',
};

export function createCameraPanel(host: CameraPanelHost) {
  const shell = createPanelShell('OLD CAMERA', { right: 524, top: 40 });
  const row = () => {
    const el = document.createElement('div');
    el.setAttribute('style', 'display:flex; align-items:center; gap:5px; flex-wrap:wrap; margin-bottom:6px;');
    shell.body.appendChild(el);
    return el;
  };
  const button = (label: string, title: string, click: () => void) => {
    const b = Object.assign(document.createElement('button'), { textContent: label, title });
    b.setAttribute('style', 'background:#2b2321; color:#e8ddd8; border:1px solid #3a2f2d; border-radius:2px;'
      + 'padding:4px 7px; font:10px ui-monospace,monospace; cursor:pointer;');
    b.addEventListener('click', () => { click(); refresh(); });
    return b;
  };
  const lit: [HTMLButtonElement, () => boolean][] = [];

  const looks = row();
  for (const look of [...Object.keys(CAMERA_LOOKS) as CameraLook[], null]) {
    const b = button(look ?? 'off', look ? `?camera=${look}` : 'no camera filter', () => host.setCameraLook(look));
    lit.push([b, () => look ? host.cameraLook === look : formatCameraLook(host.cameraLook, host.cameraTerms) === 'off']);
    looks.append(b);
  }
  const tape = row();
  const tapeButton = button('VHS tape', 'Record the picture on tape as well. Key: , (comma)', () => host.setTape(!host.tape));
  lit.push([tapeButton, () => host.tape]);
  tape.append(tapeButton);

  const sliders = CAMERA_ARTEFACTS.map((key) => {
    const line = row();
    line.title = HINTS[key];
    line.style.flexWrap = 'nowrap';
    const box = Object.assign(document.createElement('input'), { type: 'checkbox' });
    const name = Object.assign(document.createElement('span'), { textContent: key });
    name.style.cssText = 'width:62px; flex:none;';
    const input = Object.assign(document.createElement('input'), { type: 'range', min: '0', max: '1', step: '0.01' });
    input.style.cssText = 'flex:1; min-width:0; accent-color:#7f6fd8;';
    input.setAttribute('aria-label', key);
    box.setAttribute('aria-label', `${key} on`);
    const out = document.createElement('span');
    out.style.cssText = 'width:30px; flex:none; text-align:right; color:#a99bf0;';
    box.addEventListener('change', () => { host.setCameraTerm(key, box.checked ? CAMERA_SOLO[key] : 0); refresh(); });
    input.addEventListener('input', () => { host.setCameraTerm(key, input.valueAsNumber); refresh(); });
    line.append(box, name, input, out);
    return { key, box, input, out };
  });

  row().append(button('copy', 'Copy as ?camera=', () => {
    const text = `?camera=${formatCameraLook(host.cameraLook, host.cameraTerms)}`;
    void navigator.clipboard?.writeText(text).catch(() => { /* not a secure origin */ });
    console.log(text);
  }));

  function refresh() {
    const terms = host.cameraTerms;
    for (const { key, box, input, out } of sliders) {
      box.checked = terms[key] > 0;
      input.value = String(terms[key]);
      out.textContent = terms[key].toFixed(2);
    }
    for (const [b, on] of lit) {
      b.setAttribute('aria-pressed', String(on()));
      b.style.borderColor = on() ? '#7f6fd8' : '#3a2f2d';
      b.style.color = on() ? '#a99bf0' : '#e8ddd8';
    }
  }
  refresh();
  shell.onReveal(refresh);
  return {
    el: shell.el,
    get visible() { return shell.visible; },
    get collapsed() { return shell.collapsed; },
    setVisible: (on: boolean) => shell.setVisible(on),
    setCollapsed: (on: boolean) => shell.setCollapsed(on),
    refresh,
  };
}
