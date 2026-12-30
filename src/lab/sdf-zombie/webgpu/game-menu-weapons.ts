// src/lab/sdf-zombie/webgpu/game-menu-weapons.ts
//
// Edit one weapon in the Esc menu without equipping it or disturbing another slot's controls.

import type { GameContext } from './game-context';
import { updateHud } from './game-hud';
import { cycleWeaponRound, setFreeAimOverride, toggleWeaponAim, toggleWeaponCrosshair } from './game-player-input';
import { defaultControls, defaultRound, WEAPON_DEFAULTS, type ProjectileSpeed } from './game-weapon-settings';
import { currentRound, selectRound, type WeaponSlot } from './game-weapon-slots';
import { CROWN_MODE } from './march/crown-flag';

export function weaponControls(ctx: GameContext) {
  const w = ctx.weapon;
  return {
    selected: () => w.slotState.target,
    controls: w.controls,
    round: (slot: WeaponSlot) => currentRound(w, slot),
    cycle: (slot: WeaponSlot) => cycleWeaponRound(ctx, slot),
    aim: (slot: WeaponSlot) => toggleWeaponAim(ctx, slot),
    crosshair: (slot: WeaponSlot) => toggleWeaponCrosshair(ctx, slot),
    reset(slot: WeaponSlot) {
      w.controls[slot] = defaultControls(slot);
      const mode = defaultRound(slot, CROWN_MODE !== 'off', new URLSearchParams(location.search).has('slug'));
      if (mode) selectRound(w, mode, slot);
      if (slot === w.slotState.live) ctx.player.reticleHidden = null;
      if (slot === w.slotState.target) setFreeAimOverride(ctx, null);
      else if (slot === w.slotState.live) updateHud(ctx);
    },
  };
}

export function showWeaponMenu(
  root: HTMLElement, panel: HTMLElement, note: HTMLElement, weapons: ReturnType<typeof weaponControls>,
  button: (label: string, click: () => void) => HTMLButtonElement, resume: () => void, back: () => void,
) {
  root.classList.add('menu-tune');
  const line = (className: string, textContent = '') => Object.assign(document.createElement('div'), { className, textContent });
  const picker = document.createElement('select');
  picker.setAttribute('aria-label', 'Weapon');
  for (const [value, { label }] of Object.entries(WEAPON_DEFAULTS)) {
    picker.append(Object.assign(document.createElement('option'), { value, textContent: label }));
  }
  picker.value = weapons.selected();
  const actions = line('menu-actions');
  actions.append(button('Resume', resume), button('Back', back));

  function slider(name: string, value: number, max: number, step: number, format: (v: number) => string, apply: (v: number) => void) {
    const label = document.createElement('label'), output = document.createElement('span');
    const input = Object.assign(document.createElement('input'), {
      type: 'range', min: '0', max: String(max), step: String(step), value: String(value),
    });
    input.setAttribute('aria-label', name);
    const show = () => {
      output.textContent = format(input.valueAsNumber);
      input.setAttribute('aria-valuetext', output.textContent);
    };
    show();
    input.oninput = () => { apply(input.valueAsNumber); show(); };
    label.append(name, output, input);
    return label;
  }

  function show() {
    const slot = picker.value as WeaponSlot;
    const c = weapons.controls[slot], round = weapons.round(slot);
    const action = (text: string, apply: (slot: WeaponSlot) => void) => button(text, () => { apply(slot); show(); });
    const toggle = (text: string, on: boolean, apply: (slot: WeaponSlot) => void) => {
      const b = action(text + (on ? ' · On' : ' · Off'), apply);
      b.setAttribute('aria-pressed', String(on));
      return b;
    };
    panel.replaceChildren(line('menu-title', 'WEAPON SETTINGS'), picker,
      toggle('Free aim', c.aim === 'free', weapons.aim));
    if (c.aim === 'free') panel.append(slider('Dead zone', c.deadzonePct, 150, 1, n => n + '%', n => c.deadzonePct = n));
    panel.append(toggle('Crosshair', c.crosshair, weapons.crosshair));
    if (round) {
      const standard = slot === 'shotgun' || slot === 'pump' ? 'Pellets' : 'Standard';
      panel.append(action('Round · ' + (round === 'standard' ? standard : round === 'slug' ? 'Slug' : 'Splash'), weapons.cycle));
      // Both endpoints are modes. Interior steps override the selected round's speed in m/s.
      const instant = 205;
      const speed = (v: number): ProjectileSpeed => v === 0 ? 'native' : v === instant ? 'hitscan' : v;
      const value = c.speed === 'native' ? 0 : c.speed === 'hitscan' ? instant : c.speed;
      panel.append(slider('Projectile speed', value, instant, 5,
        v => v === 0 ? 'Native' : v === instant ? 'Hitscan' : v + ' m/s', v => c.speed = speed(v)));
    }
    panel.append(line('menu-sub', 'G aim · C crosshair' + (round ? ' · E round' : '') + '\nResets on page reload.'),
      action('Reset this weapon', weapons.reset), actions, note);
  }
  picker.onchange = show;
  show();
  panel.scrollTop = 0;
}
