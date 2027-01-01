// src/lab/sdf-zombie/webgpu/game-menu-dom.ts
//
// The Esc menu overlay. Esc already releases pointer lock (the browser does that); this
// shows a panel whenever the pointer is free after the first lock: Resume re-locks,
// New game reloads into the Void, Graphics changes live rendering, and Levels (dev) lists LEVEL_CHOICES and a submenu per LEVEL_GROUPS entry.
//
// The game does NOT pause behind the menu (there is no pause in the sim yet).

import { showWeaponMenu } from './game-menu-weapons';
import { createDebugMenu, type DebugControls } from './game-menu-debug';
import { FLESH_PRESETS, SAMPLING_PRESETS, woundedLeanDefault, type GraphicsControls, type GraphicsSettings } from './game-graphics';
import { relightingMenu } from './level-relighting-menu';
import { relightingModes } from './level-relighting';
import { prefersSdSkins } from './level-skins';
import {
  LEVEL_CHOICES, LEVEL_GROUPS, NEW_GAME_LEVEL, levelUrl, shouldShowMenu, type LevelChoice, type LevelGroup,
} from './game-menu';
import {
  CENTER_MIN, FOCUS_MIN, FOV_PRESETS, MOTION, RENDER_MAX, RENDER_MIN, SPEED_MAX, SPEED_MIN, WEAPON_MIN, WEAPON_MAX,
  fovControlScale, fovUrl, matchingPreset, type LensTuning, type FovControls,
} from './game-fov';
import { VIEWMODEL_REFERENCE_FOV_DEG } from './game-viewmodel';

const CSS = `
#menu { position: fixed; inset: 0; z-index: 40; display: none; align-items: center; justify-content: center;
  background: rgba(10,4,8,0.55); font: 13px monospace; color: #eee; }
#menu.menu-open { display: flex; }
#menu .menu-panel { min-width: 240px; max-height: 95vh; box-sizing: border-box; overflow-y: auto; padding: 18px 20px; background: rgba(20,10,14,0.92); border: 1px solid #5a2a31;
  display: flex; flex-direction: column; gap: 8px; }
#menu .menu-title { font-size: 22px; letter-spacing: 6px; color: #c46a72; text-align: center; margin-bottom: 6px; }
#menu .menu-sub { color: #8f8f8f; font-size: 11px; margin-top: 4px; }
#menu button { font: inherit; color: #eee; background: #2a1419; border: 1px solid #5a2a31; padding: 7px 10px;
  text-align: left; cursor: pointer; }
#menu button:hover, #menu button:focus-visible { background: #4a1f27; outline: none; }
#menu button.menu-current::after { content: ' · current'; color: #8f8f8f; }
#menu button[aria-pressed=true] { border-color: #c46a72; background: #421c23; }
#menu button[aria-pressed=true]::after { content: '✓'; float: right; margin-left: 14px; color: #efacaa; }
#menu .menu-skins { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px; }
#menu .menu-skins button { min-width: 122px; }
#menu .menu-note { color: #c46a72; font-size: 11px; min-height: 1em; }
/* The live tuning panel overlaps the Rooms recorder and demo HUD at 720p. */
#menu:is(.menu-tune, .menu-tool) { z-index: 10002; justify-content: flex-start; background: none; }
#menu:is(.menu-tune, .menu-tool) .menu-panel { width: min(310px, 96vw); margin-left: 2vw; gap: 6px; padding: 14px 16px; }
#menu.menu-tune [hidden] { display: none; }
#menu.menu-tune select { width: 100%; background: #391920; color: #fff; border: 1px solid #85404b; font: inherit; padding: 6px; }
#menu.menu-tune button { padding: 5px 8px; }
#menu.menu-tune .menu-preview { text-align: center; touch-action: none; user-select: none; }
#menu.menu-tune .menu-preview:active { background: #7d3540; }
#menu:is(.menu-tune, .menu-tool) .menu-title { font-size: 18px; letter-spacing: 3px; }
#menu.menu-tune button[data-setting] { display: grid; grid-template-columns: 1fr auto 18px; align-items: center; }
#menu.menu-tune button[aria-pressed=true]::after { margin: 0; text-align: right; }
#menu.menu-tune small { color: #ceaaa9; }
#menu.menu-tune label { display: grid; grid-template-columns: 1fr auto; gap: 3px; }
#menu.menu-tune input { grid-column: 1 / -1; width: 100%; margin: 0; accent-color: #c46a72; }
#menu.menu-tune .menu-sub { color: #c6b6b6; line-height: 1.5; white-space: pre-line; }
#menu:is(.menu-tune, .menu-tool) .menu-actions { display: flex; gap: 8px; }
#menu:is(.menu-tune, .menu-tool) .menu-actions button { flex: 1; text-align: center; }
/* Anchor the choices while switching between modes with different controls. */
#menu.menu-tune .menu-panel:has(.menu-sliders) { --top: clamp(2vh, 50vh - 265px, 16vh);
  align-self: flex-start; margin-top: var(--top); max-height: calc(98vh - var(--top)); }
#menu.menu-tune summary { color: #efacaa; cursor: pointer; padding: 5px 0; }
#menu.menu-tune details label, #menu.menu-tune .menu-sliders label { margin-top: 6px; }
#menu.menu-tune .menu-note:empty, #menu.menu-tool .menu-note:empty { display: none; }
/* Keep the game visible beside the original tuning widgets. Their inline
   floating coordinates apply again when returned to the page. */
#menu.menu-tool :is([data-panel], details) { position: static !important; width: 100% !important;
  max-width: 100% !important; box-sizing: border-box; padding: 0 !important; border: none !important;
  background: transparent !important; overflow-y: auto; }
#menu.menu-tool [data-panel] > :first-child, #menu.menu-tool details > summary { display: none !important; }
`;

// A tuning shortcut can free the cursor for a single interaction. The next
// ordinary Escape after clicking back into the canvas still opens the menu.
let tuningCanvas: HTMLElement | undefined;
export function releasePointerForTuning(canvas: HTMLElement) {
  document.getElementById('menu')?.classList.remove('menu-open');
  if (document.pointerLockElement === canvas) {
    tuningCanvas = canvas;
    document.exitPointerLock();
  }
}

/** Mounts the menu; `currentLevel` is `ctx.world.level.id` ('ring' for the testbed). */
export function mountGameMenu(
  canvas: HTMLElement, currentLevel: string, graphics?: GraphicsControls, fov?: FovControls,
  god?: { read(): boolean; change(enabled: boolean): void }, debug?: DebugControls,
): void {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const root = document.createElement('div');
  root.id = 'menu';
  const panel = document.createElement('div');
  panel.className = 'menu-panel';
  root.appendChild(panel);
  document.body.appendChild(root);

  const note = document.createElement('div');
  note.className = 'menu-note';
  const button = (label: string, onClick: () => void, current = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.textContent = label;
    if (current) b.classList.add('menu-current');
    b.addEventListener('click', onClick);
    return b;
  };

  const resume = (): void => {
    note.textContent = '';
    // Chrome refuses a re-lock for about a second after Esc released it.
    Promise.resolve(canvas.requestPointerLock()).catch(() => { note.textContent = 'not yet — click Resume again'; });
  };
  const godToggle = button('God mode', () => {
    if (!god) return;
    god.change(!god.read());
    refreshGodMode();
    const url = new URL(location.href);
    url.searchParams.set('god', god.read() ? '1' : '0');
    history.replaceState(history.state, '', url);
  });
  godToggle.dataset.setting = 'god';
  godToggle.setAttribute('aria-label', 'God mode');
  function refreshGodMode() {
    const enabled = !!god?.read();
    godToggle.setAttribute('aria-pressed', String(enabled));
    godToggle.textContent = 'God mode · ' + (enabled ? 'On' : 'Off');
  }
  const showMain = (): void => {
    refreshGodMode();
    root.classList.remove('menu-tune');
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: 'PAUSED' }),
      button('Resume', resume),
      button('New game', () => location.assign(levelUrl(location.href, NEW_GAME_LEVEL))),
      ...(graphics?.available() ? [button('Graphics', () => showGraphics(graphics))] : []),
      ...(fov ? [button('Field of view (FOV)', () => showFov(fov))] : []),
      ...(debug ? [button('Weapon settings', () => showWeaponMenu(root, panel, note, debug.weapons, button, resume, showMain))] : []),
      ...(god ? [godToggle] : []),
      ...(debugMenu ? [button('Debug', debugMenu.show)] : []),
      button('Levels (dev)', () => showLevels()),
      note,
    );
  };
  const debugMenu = debug && createDebugMenu(root, panel, note, debug, button, resume, showMain);
  const tuningByPreset = new Map<string, LensTuning>();
  const showFov = (controls: FovControls): void => {
    root.classList.add('menu-tune');
    const save = () => history.replaceState(history.state, '', fovUrl(location.href, controls.read()));
    const choices = FOV_PRESETS.map(p => {
      const choice = button(p.label, () => {
        controls.change({ ...p, ...tuningByPreset.get(p.id) });
        refresh();
        save();
      });
      choice.dataset.setting = p.id;
      choice.append(Object.assign(document.createElement('small'), { textContent: `${p.renderFovDeg}° / ${p.centerFovDeg}°` }));
      return choice;
    });
    function slider(name: string, min: number, max: number, unit: string, onInput: (value: number) => void) {
      const label = document.createElement('label');
      const value = document.createElement('span');
      const input = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max) });
      input.setAttribute('aria-label', name);
      label.append(name, value, input);
      input.addEventListener('input', () => {
        onInput(input.valueAsNumber);
        refresh();
      });
      input.addEventListener('change', save);
      return { label, input, set(n: number) {
        input.value = String(n);
        value.textContent = n + unit;
        input.setAttribute('aria-valuetext', value.textContent);
      } };
    }
    const render = slider('Render FOV', RENDER_MIN, RENDER_MAX, '°', renderFovDeg => {
      const lens = controls.read();
      controls.change({ ...lens, dynamic: undefined, renderFovDeg, centerFovDeg: Math.min(renderFovDeg, lens.centerFovDeg) });
    });
    const center = slider('Center FOV', CENTER_MIN, RENDER_MAX, '°', centerFovDeg => {
      controls.change({ ...controls.read(), dynamic: undefined, centerFovDeg });
    });
    function motionSlider(key: keyof typeof MOTION, name: string, unit: string) {
      const { min, max } = MOTION[key];
      return slider(name, min, max, unit, value => {
        const lens = controls.read();
        controls.change({ ...lens, motion: { ...lens.motion, [key]: value } });
      });
    }
    const moving = motionSlider('movingCenter', 'Moving center FOV', '°');
    const easeIn = motionSlider('easeInMs', 'Ease in', ' ms');
    const easeOut = motionSlider('easeOutMs', 'Ease out', ' ms');
    const weapon = slider('Weapon FOV', WEAPON_MIN, WEAPON_MAX, '°', weaponFov => {
      const lens = controls.read();
      // Pin the other endpoint on first edit so both sliders are independent.
      if (lens.dynamic && lens.motion?.weaponMovingFov === undefined) {
        const weaponMovingFov = lens.weaponFov ?? MOTION.weaponMovingFov.initial;
        controls.change({ ...lens, weaponFov, motion: { ...lens.motion, weaponMovingFov } });
      } else controls.change({ ...lens, weaponFov });
    });
    const weaponMoving = motionSlider('weaponMovingFov', 'Moving weapon FOV', '°');
    const preview = document.createElement('button');
    preview.textContent = 'Hold to preview motion';
    preview.className = 'menu-preview';
    const stopPreview = () => controls.preview?.(false);
    preview.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      preview.setPointerCapture(e.pointerId);
      controls.preview?.(true);
    });
    preview.addEventListener('lostpointercapture', stopPreview);
    preview.addEventListener('keydown', e => {
      if (e.key === ' ' || e.key === 'Enter') controls.preview?.(true);
    });
    preview.addEventListener('keyup', stopPreview);
    preview.addEventListener('blur', stopPreview);
    const strafe = slider('Strafe speed', SPEED_MIN, SPEED_MAX, '%', strafePct => {
      controls.change({ ...controls.read(), strafePct });
    });
    const turn = slider('Turn sensitivity', SPEED_MIN, SPEED_MAX, '%', turnPct => {
      controls.change({ ...controls.read(), turnPct });
    });
    const reset = button('Reset speeds', () => {
      const { renderFovDeg, centerFovDeg, dynamic, motion, weaponFov, focus, focusPct } = controls.read();
      controls.change({ renderFovDeg, centerFovDeg, dynamic, motion, weaponFov, focus, focusPct });
      refresh();
      save();
    });
    const resetMotion = button('Reset motion', () => {
      controls.change({ ...controls.read(), weaponFov: undefined, motion: undefined });
      refresh();
      save();
    });
    const resets = document.createElement('div');
    resets.className = 'menu-actions';
    resets.append(reset, resetMotion);
    const actions = document.createElement('div');
    actions.className = 'menu-actions';
    actions.append(button('Resume', resume), button('Back', showMain));
    const info = Object.assign(document.createElement('div'), { className: 'menu-sub' });
    const focus = button('Detailed center', () => {
      const lens = controls.read();
      controls.change({ ...lens, focus: !lens.focus });
      refresh();
      save();
    });
    focus.dataset.setting = 'focus';
    const detail = slider('Extra detail', FOCUS_MIN, 100, '%', focusPct => {
      controls.change({ ...controls.read(), focusPct });
    });
    function refresh() {
      const lens = controls.read();
      const preset = matchingPreset(lens);
      const unavailable = controls.focusUnavailable?.();
      const flat = lens.centerFovDeg === lens.renderFovDeg;
      focus.hidden = !!lens.dynamic || (flat && !lens.focus);
      detail.label.hidden = !lens.focus || flat || !!unavailable || !!lens.dynamic;
      detail.set(lens.focusPct ?? 100);
      focus.disabled = !!unavailable && !lens.focus;
      focus.setAttribute('aria-pressed', String(!!lens.focus));
      focus.textContent = 'Detailed center · ' + (unavailable ?? (lens.focus
        ? flat ? 'Idle (unwarped)' : 'On (extra draw)'
        : 'Off'));
      choices.forEach((b, i) => b.setAttribute('aria-pressed', String(FOV_PRESETS[i] === preset)));
      center.input.max = String(lens.renderFovDeg);
      render.set(lens.renderFovDeg);
      center.set(lens.centerFovDeg);
      render.label.hidden = center.label.hidden = !!lens.dynamic;
      for (const el of [moving.label, easeIn.label, easeOut.label, weaponMoving.label, preview, resetMotion]) {
        el.hidden = !lens.dynamic;
      }
      const rest = lens.weaponFov ?? VIEWMODEL_REFERENCE_FOV_DEG;
      weapon.set(rest);
      const movingCenter = lens.motion?.movingCenter ?? MOTION.movingCenter.initial;
      moving.set(movingCenter);
      easeIn.set(lens.motion?.easeInMs ?? MOTION.easeInMs.initial);
      easeOut.set(lens.motion?.easeOutMs ?? MOTION.easeOutMs.initial);
      weaponMoving.set(lens.motion?.weaponMovingFov ?? rest);
      info.textContent = lens.dynamic ? '26° at rest · 40° fully straight\nShorter times respond faster.'
        : `Visible FOV · ${controls.visible().toFixed(1)}°`;
      const auto = Math.round(fovControlScale(lens.centerFovDeg) * 100);
      strafe.set(lens.strafePct ?? auto);
      turn.set(lens.turnPct ?? auto);
      if (preset) tuningByPreset.set(preset.id, {
        focusPct: lens.focusPct,
        strafePct: lens.strafePct, turnPct: lens.turnPct, weaponFov: lens.weaponFov,
        motion: lens.dynamic ? lens.motion : undefined,
      });
    }
    refresh();
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: 'FIELD OF VIEW' }),
      Object.assign(document.createElement('div'), { className: 'menu-sub', textContent: 'Presets · Render / Resting center' }),
      ...choices, render.label, center.label, info, focus, detail.label, moving.label, easeIn.label, easeOut.label,
      weapon.label, weaponMoving.label, preview, strafe.label, turn.label, resets, actions, note,
    );
  };
  // Remember each preset independently until the next level loads.
  const leanByPreset = new Map<GraphicsSettings['sampling'], boolean>();
  const showGraphics = (controls: GraphicsControls): void => {
    root.classList.remove('menu-tune');
    const sub = (textContent: string) => Object.assign(document.createElement('div'), { className: 'menu-sub', textContent });
    const light = controls.relighting;
    const lighting = light ? button('SD relighting · ' + relightingModes[light.mode].label, () => {
      root.classList.add('menu-tune');
      panel.replaceChildren(...relightingMenu(light, resume, () => showGraphics(controls)), note);
    }) : undefined;
    function options<K extends 'sampling' | 'flesh'>(key: K, labels: Record<GraphicsSettings[K], string>) {
      return (Object.keys(labels) as GraphicsSettings[K][]).map(value => {
        const choice = button(labels[value], () => {
          const current = controls.read();
          const next = { ...current, [key]: value };
          if (controls.liveWoundedLean && next.sampling !== current.sampling) {
            leanByPreset.set(current.sampling, current.woundedLean);
            next.woundedLean = leanByPreset.get(next.sampling) ?? woundedLeanDefault(next.sampling);
          }
          controls.change(next);
          refresh();
        });
        choice.dataset.setting = key;
        choice.setAttribute('aria-label', (key === 'sampling' ? 'Character detail, ' : 'Flesh shading, ') + labels[value]);
        return { key, value, choice };
      });
    }
    const choices = options('sampling', SAMPLING_PRESETS);
    const materials = controls.liveFlesh ? options('flesh', FLESH_PRESETS) : [];
    const wounded = button('Wounded Lean', () => {
      const current = controls.read();
      controls.change({ ...current, woundedLean: !current.woundedLean });
      refresh();
    });
    wounded.dataset.setting = 'woundedLean';
    const march = button('Character march', () => {
      const current = controls.read();
      controls.change({ ...current, optimizedMarch: !current.optimizedMarch });
      refresh();
    });
    march.dataset.setting = 'optimizedMarch';
    const toggle = button('Camera reprojection', () => {
      const current = controls.read();
      controls.change({ ...current, reproject: !current.reproject });
      refresh();
    });
    const target = sub('');
    const status = sub('');
    status.setAttribute('role', 'status');
    // The per-body fallback still renders all samples while the crowd pipeline compiles.
    // Stop checking as soon as the job settles or this panel is closed.
    const updateCrowd = () => {
      if (!status.isConnected || !root.classList.contains('menu-open')) return;
      const state = controls.crowdState();
      const message = state === 'ready' ? 'Crowd shader ready'
        : state === 'failed' ? 'Crowd shader failed · Full sampling'
        : 'Warming up · Full sampling for now';
      if (status.textContent !== message) status.textContent = message;
      if (state === 'pending' || state === 'compiling') window.setTimeout(updateCrowd, 500);
    };
    const refresh = () => {
      const current = controls.read();
      for (const { key, value, choice } of [...choices, ...materials]) {
        choice.setAttribute('aria-pressed', String(value === current[key]));
      }
      wounded.setAttribute('aria-pressed', String(current.woundedLean));
      wounded.textContent = current.woundedLean ? 'Wounded Lean · On' : 'Wounded Lean · Off';
      march.setAttribute('aria-pressed', String(!!current.optimizedMarch));
      march.textContent = current.optimizedMarch ? 'Character march · Optimized' : 'Character march · Original';
      toggle.setAttribute('aria-pressed', String(current.reproject));
      target.textContent = current.reproject ? 'On · 30 rendered → 60 displayed FPS target' : 'Off · 30 rendered FPS target';
    };
    refresh();
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: 'GRAPHICS' }),
      ...(lighting ? [lighting] : import.meta.env.DEV && !new URLSearchParams(location.search).has('dream')
        ? [sub('For SD relighting, choose Levels → SD rework.')] : []),
      ...(controls.networkLabel ? [sub(controls.networkLabel)] : []),
      sub('Character detail'), ...choices.map(c => c.choice), status,
      ...(controls.read().optimizedMarch !== undefined ? [march] : []),
      ...(controls.liveWoundedLean ? [wounded] : []),
      ...(materials.length ? [sub('Flesh shading'), ...materials.map(c => c.choice)] : []),
      sub('Motion'), toggle, target,
      button('Back', showMain),
    );
    updateCrowd();
  };
  const levelButton = (c: LevelChoice, sd: () => boolean): HTMLButtonElement =>
    button(c.label, () => location.assign(levelUrl(location.href, c.id, sd())), c.id === currentLevel);
  const levelsNote = (textContent: string): HTMLElement =>
    Object.assign(document.createElement('div'), { className: 'menu-sub', textContent });
  /** One group's levels. `sd` is the skin choice made on the first page; Back returns there with it. */
  const showLevelGroup = (group: LevelGroup, sd: boolean): void => {
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: group.label.toUpperCase() }),
      ...group.levels.map(c => levelButton(c, () => sd)),
      levelsNote(group.note),
      levelsNote('starts the level fresh (reloads the page)'),
      button('Back', () => showLevels(sd)),
    );
    panel.scrollTop = 0;
  };
  const showLevels = (sd = prefersSdSkins(new URLSearchParams(location.search))): void => {
    const query = new URLSearchParams(location.search);
    const deferred = query.get('renderer') === 'deferred';
    const skins = document.createElement('div');
    skins.className = 'menu-skins';
    skins.setAttribute('role', 'group');
    skins.setAttribute('aria-label', 'Soldiers and zombies');
    const original = button('Original', () => select(false));
    const rework = button('SD rework', () => select(true));
    function select(value: boolean) {
      sd = value;
      original.setAttribute('aria-pressed', String(!sd || deferred));
      rework.setAttribute('aria-pressed', String(sd && !deferred));
    }
    select(sd);
    skins.append(original, rework);
    rework.disabled = deferred;
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: 'LEVELS (DEV)' }),
      ...(import.meta.env.DEV ? [
        Object.assign(document.createElement('div'), { textContent: 'Soldiers & zombies' }),
        skins,
        ...(deferred ? [Object.assign(document.createElement('div'), { className: 'menu-sub',
          textContent: 'SD rework requires the forward renderer.' })] : []),
      ] : []),
      ...LEVEL_CHOICES.map(c => levelButton(c, () => sd)),
      ...LEVEL_GROUPS.map(g => {
        const open = button(`${g.label} ›`, () => showLevelGroup(g, sd), g.levels.some(c => c.id === currentLevel));
        open.dataset.levels = g.id;
        return open;
      }),
      levelsNote('starts the level fresh (reloads the page)'),
      button('Back', showMain),
    );
  };

  let everLocked = false;
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    if (locked) { fov?.preview?.(false); debugMenu?.closeTool(); }
    everLocked ||= locked;
    const open = tuningCanvas !== canvas && shouldShowMenu({ locked, everLocked });
    if (tuningCanvas === canvas) tuningCanvas = undefined;
    if (open && !root.classList.contains('menu-open')) showMain();
    root.classList.toggle('menu-open', open);
  });
}
