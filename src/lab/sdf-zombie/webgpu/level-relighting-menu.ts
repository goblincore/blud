// src/lab/sdf-zombie/webgpu/level-relighting-menu.ts
//
// Build the live SD relighting panel for the Graphics menu.

import { litControls } from './dream-lit';
import { defaultMode, levelRelighting, relightingModes, relightingUrl, type LevelRelighting, type RelightingMode } from './level-relighting';

export function relightingMenu(settings: LevelRelighting, resume: () => void, back: () => void) {
  const div = (className: string, textContent = '') => Object.assign(document.createElement('div'), { className, textContent });
  const button = (text: string, click: () => void) => {
    const b = document.createElement('button');
    b.textContent = text;
    b.addEventListener('click', click);
    return b;
  };
  const save = () => history.replaceState(history.state, '', relightingUrl(location.href, settings));
  const hint = div('menu-sub');
  const modes = (Object.keys(relightingModes) as RelightingMode[]).map(mode => {
    const choice = button(relightingModes[mode].label, () => {
      settings.mode = mode;
      refresh();
      save();
    });
    choice.dataset.setting = mode;
    if (mode === defaultMode) choice.append(Object.assign(document.createElement('small'), { textContent: 'Default' }));
    return choice;
  });
  const tones = div('menu-actions');
  const toneButtons = [true, false].map(contrast => button(contrast ? 'Contrast' : 'Soft', () => {
    settings.contrast = contrast;
    refresh();
    save();
  }));
  tones.append(...toneButtons);
  const strengths = div('menu-sliders');
  const grade = document.createElement('details');
  grade.append(Object.assign(document.createElement('summary'), { textContent: 'Fine-tune contrast' }));
  const sliders = litControls.map(([key, name, min, max]) => {
    const neural = key === 'darkening' || key === 'brightening';
    const label = document.createElement('label');
    const value = document.createElement('span');
    const input = Object.assign(document.createElement('input'), {
      type: 'range', min: String(min), max: String(max),
      step: neural ? '0.1' : key === 'pivot' ? '0.005' : '0.01',
    });
    input.setAttribute('aria-label', name);
    label.append(name, value, input);
    (neural ? strengths : grade).append(label);
    const update = () => {
      input.value = String(settings.curve[key]);
      value.textContent = neural ? settings.curve[key].toFixed(1) + '×' : settings.curve[key].toFixed(key === 'pivot' ? 3 : 2);
      input.setAttribute('aria-valuetext', value.textContent);
    };
    input.addEventListener('input', () => {
      settings.curve[key] = input.valueAsNumber;
      update();
    });
    input.addEventListener('change', save);
    return update;
  });
  function refresh() {
    for (const choice of modes) choice.setAttribute('aria-pressed', String(choice.dataset.setting === settings.mode));
    const mode = relightingModes[settings.mode];
    hint.textContent = mode.hint;
    tones.hidden = settings.mode === 'sprite';
    toneButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(settings.contrast === (i === 0))));
    strengths.hidden = !mode.neural;
    grade.hidden = tones.hidden || !settings.contrast;
    sliders.forEach(update => update());
  }
  refresh();
  const actions = div('menu-actions');
  actions.append(button('Resume', resume), button('Back', back));
  const reset = button('Reset relighting', () => {
    Object.assign(settings, levelRelighting());
    refresh();
    save();
  });
  return [div('menu-title', 'SD RELIGHTING'), div('menu-sub', 'Soldiers & zombies'), ...modes, hint, tones, strengths, grade, reset, actions];
}
