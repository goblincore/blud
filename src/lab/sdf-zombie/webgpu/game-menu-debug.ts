// src/lab/sdf-zombie/webgpu/game-menu-debug.ts
//
// Live playtest controls and the existing tuning panels inside the Esc menu.

import { weaponControls } from './game-menu-weapons';
import { ADRENALINE, applyAdrenalineTuning } from '../adrenaline';
import type { GameContext } from './game-context';
import { MG_MAX_RPM, MG_MIN_RPM, MG_RPM } from './machinegun-cycle';
import { PLAYER, WALK, WALK_MAX_MPS, WALK_MIN_MPS, setWalkSpeed } from './game-player';
import type { PanelShell } from './panel-chrome';

type Tool = Pick<PanelShell, 'el' | 'visible' | 'collapsed' | 'setVisible' | 'setCollapsed'>;

export function debugControls(ctx: GameContext) {
  const p = ctx.panels;
  const blood = ctx.vfx.surfaceBlood;
  const tools: [string, Tool | null | undefined][] = [
    ['Wounds', p.woundPanel],
    ['Surface blood', blood && {
      el: blood.panel,
      get visible() { return blood.panel.style.display !== 'none'; },
      get collapsed() { return !blood.panel.open; },
      setVisible: on => blood.panelVisible(on),
      setCollapsed: on => { blood.panel.open = !on; },
    }],
    ['Goo', p.gooPanel],
    ['Blood blur', p.shutterPanel],
    ['Dynamite / gib', p.dynamitePanel],
    ['Bullet time', p.bulletTimePanel],
    ['Light layers', p.lightLayersPanel?.shell],
    ['VHS', p.vhsPanel],
    ['Old camera', p.cameraPanel],
  ];
  return {
    weapons: weaponControls(ctx),
    tools,
    recorder: ctx.telemetry.controls?.element,
    gun: ctx.weapon.machinegun,
    adrenaline: () => ADRENALINE.on,
    setAdrenaline(enabled: boolean) {
      applyAdrenalineTuning({ on: enabled });
      if (!enabled) {
        // End any current rush now. A later re-enable waits for a fresh hit.
        ctx.player.adrenaline.level = 0;
        ctx.player.adrenaline.sinceHit = Infinity;
      }
      p.bulletTimePanel?.refresh();
    },
  };
}

export type DebugControls = ReturnType<typeof debugControls>;
type Button = (label: string, click: () => void) => HTMLButtonElement;

export function createDebugMenu(
  root: HTMLElement, panel: HTMLElement, note: HTMLElement, controls: DebugControls,
  button: Button, resume: () => void, back: () => void,
) {
  const { gun, recorder } = controls;
  const line = (className: string, textContent = '') => Object.assign(document.createElement('div'), { className, textContent });
  function save(key: string, value: number) {
    const url = new URL(location.href);
    url.searchParams.set(key, String(value));
    history.replaceState(history.state, '', url);
  }
  function actions(goBack: () => void) {
    const row = line('menu-actions');
    row.append(button('Resume', resume), button('Back', goBack));
    return row;
  }

  // Borrow the real controls so the console, H and the menu all edit the same
  // values. Restore their floating state on both Back and pointer lock.
  let restore: (() => void) | undefined;
  function closeTool() {
    restore?.();
    restore = undefined;
    root.classList.remove('menu-tool');
  }
  function openTool(name: string, tool: Tool) {
    const { el, visible, collapsed } = tool;
    const previousRush = controls.adrenaline();
    const anchor = document.createComment('floating panel');
    el.replaceWith(anchor);
    restore = () => {
      // The advanced bullet-time panel also edits this switch.
      if (controls.adrenaline() !== previousRush) {
        controls.setAdrenaline(controls.adrenaline());
        save('adrenaline', Number(controls.adrenaline()));
      }
      anchor.replaceWith(el);
      tool.setCollapsed(collapsed);
      tool.setVisible(visible);
    };
    root.classList.replace('menu-tune', 'menu-tool');
    panel.replaceChildren(line('menu-title', name.toUpperCase()), actions(show), note, el);
    tool.setVisible(true);
    tool.setCollapsed(false);
    panel.scrollTop = el.scrollTop = 0;
  }

  /** A live slider and its reset button. The value goes into the URL on release, so a reload keeps it. */
  function slider(o: {
    name: string; unit: string; key: string; min: number; max: number; step: number; standard: number;
    read: () => number; write: (value: number) => void;
  }): [HTMLElement, HTMLElement] {
    const label = document.createElement('label');
    const value = document.createElement('span');
    const input = Object.assign(document.createElement('input'), {
      type: 'range', min: String(o.min), max: String(o.max), step: String(o.step),
    });
    input.setAttribute('aria-label', o.name);
    const update = () => {
      input.value = String(o.read());
      value.textContent = o.read() + ' ' + o.unit;
      input.setAttribute('aria-valuetext', value.textContent);
    };
    const keep = () => save(o.key, o.read());
    input.oninput = () => { o.write(input.valueAsNumber); update(); };
    input.onchange = keep;
    label.append(o.name, value, input);
    update();
    return [label, button('Reset to ' + o.standard + ' ' + o.unit, () => { o.write(o.standard); update(); keep(); })];
  }

  function show() {
    closeTool();
    root.classList.add('menu-tune');
    panel.replaceChildren(line('menu-title', 'DEBUG'), line('menu-sub', 'PLAYTEST'));
    if (gun) {
      panel.append(line('menu-sub', '0 or X · Machine gun    2 · Cycle shotguns'));
      panel.append(...slider({
        name: 'Machine gun fire rate', unit: 'RPM', key: 'rpm', min: MG_MIN_RPM, max: MG_MAX_RPM, step: 1, standard: MG_RPM,
        read: () => gun.state().rpm, write: gun.setRate,
      }));
    }
    panel.append(...slider({
      name: 'Player speed', unit: 'm/s', key: 'walk', min: WALK_MIN_MPS, max: WALK_MAX_MPS, step: 0.1, standard: PLAYER.walkSpeed,
      read: () => WALK.mps, write: setWalkSpeed,
    }));
    function toggle(name: string, read: () => boolean, change: (on: boolean) => void) {
      const b = button(name, () => { change(!read()); refresh(); });
      b.setAttribute('aria-label', name);
      function refresh() {
        b.setAttribute('aria-pressed', String(read()));
        b.textContent = name + (read() ? ' · On' : ' · Off');
      }
      refresh();
      return b;
    }
    const rush = toggle('Adrenaline', controls.adrenaline, on => {
      controls.setAdrenaline(on);
      save('adrenaline', Number(on));
    });
    const grid = line('menu-skins');
    for (const [name, tool] of controls.tools) {
      if (tool) grid.append(button(name, () => openTool(name, tool)));
    }
    panel.append(rush, line('menu-sub', 'Automatic slowdown on hit. Q still controls manual bullet time.'),
      line('menu-sub', 'TUNING PANELS'), grid);
    if (recorder) panel.append(toggle('Recorder toolbar', () => !recorder.hidden, on => { recorder.hidden = !on; }));
    panel.append(line('menu-sub', 'H toggles floating panels in game.'), actions(back), note);
    panel.scrollTop = 0;
  }
  return { show, closeTool };
}
