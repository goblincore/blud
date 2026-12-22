// src/lab/sdf-zombie/webgpu/game-menu-dom.ts
//
// The Esc menu overlay. Esc already releases pointer lock (the browser does that); this
// shows a panel whenever the pointer is free after the first lock: Resume re-locks,
// New game reloads into the Void, Graphics changes live rendering, and Levels (dev) lists LEVEL_CHOICES.
//
// The game does NOT pause behind the menu (there is no pause in the sim yet).

import { FLESH_PRESETS, SAMPLING_PRESETS, woundedLeanDefault, type GraphicsControls, type GraphicsSettings } from './game-graphics';
import { LEVEL_CHOICES, NEW_GAME_LEVEL, levelUrl, shouldShowMenu } from './game-menu';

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
#menu .menu-note { color: #c46a72; font-size: 11px; min-height: 1em; }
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
export function mountGameMenu(canvas: HTMLElement, currentLevel: string, graphics?: GraphicsControls): void {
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
  const showMain = (): void => {
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: 'PAUSED' }),
      button('Resume', resume),
      button('New game', () => location.assign(levelUrl(location.href, NEW_GAME_LEVEL))),
      ...(graphics?.available() ? [button('Graphics', () => showGraphics(graphics))] : []),
      button('Levels (dev)', showLevels),
      note,
    );
  };
  // Remember each preset independently until the next level loads.
  const leanByPreset = new Map<GraphicsSettings['sampling'], boolean>();
  const showGraphics = (controls: GraphicsControls): void => {
    const sub = (textContent: string) => Object.assign(document.createElement('div'), { className: 'menu-sub', textContent });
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
  const showLevels = (): void => {
    panel.replaceChildren(
      Object.assign(document.createElement('div'), { className: 'menu-title', textContent: 'LEVELS (DEV)' }),
      ...LEVEL_CHOICES.map(c => button(c.label, () => location.assign(levelUrl(location.href, c.id)), c.id === currentLevel)),
      Object.assign(document.createElement('div'), { className: 'menu-sub', textContent: 'starts the level fresh (reloads the page)' }),
      button('Back', showMain),
    );
  };

  let everLocked = false;
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === canvas;
    everLocked ||= locked;
    const open = tuningCanvas !== canvas && shouldShowMenu({ locked, everLocked });
    if (tuningCanvas === canvas) tuningCanvas = undefined;
    if (open && !root.classList.contains('menu-open')) showMain();
    root.classList.toggle('menu-open', open);
  });
}
