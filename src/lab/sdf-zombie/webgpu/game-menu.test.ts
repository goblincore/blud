// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { GameContext } from './game-context';
import { createLoop, godModeControls, damagePlayer } from './game-loop';
import { mountGameMenu } from './game-menu-dom';
import { LEVEL_CHOICES, NEW_GAME_LEVEL, levelUrl, shouldShowMenu } from './game-menu';

describe('game menu', () => {
  it('toggles the live damage gate and HUD while preserving the level and lens', () => {
    const initial = location.href;
    history.replaceState(null, '', '?fov=wide&focusPct=50#play');
    const ctx = { world: { level: { def: null } }, telemetry: { telemetry: { event: vi.fn() } } } as unknown as GameContext;
    const loop = createLoop(ctx);
    const canvas = document.createElement('canvas');
    mountGameMenu(canvas, 'ring', undefined, undefined, godModeControls(ctx));
    const open = () => {
      Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
      document.dispatchEvent(new Event('pointerlockchange'));
      Reflect.deleteProperty(document, 'pointerLockElement');
      document.dispatchEvent(new Event('pointerlockchange'));
    };
    open();
    const toggle = document.querySelector<HTMLButtonElement>('#menu [data-setting=god]')!;
    expect(toggle.getAttribute('aria-pressed')).toBe('true'); // Ring default
    expect(location.search).not.toContain('god');
    toggle.click();
    expect(toggle.textContent).toContain('Off');
    expect(loop.el.status.textContent).not.toContain('GOD');
    expect(location.search).toContain('god=0');
    damagePlayer(ctx, 12, 'pellet');
    expect(loop.vitals.health).toBe(88);
    open();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    expect(loop.el.status.textContent).toContain('GOD');
    damagePlayer(ctx, 30, 'pellet');
    expect(loop.vitals.health).toBe(88);
    expect(levelUrl(location.href, 'the-void')).toContain('?fov=wide&focusPct=50&god=1&level=the-void#play');
    history.replaceState(null, '', initial);
  });

  it('New game starts in the Void; the dev picker lists every level', () => {
    expect(NEW_GAME_LEVEL).toBe('the-void');
    expect(LEVEL_CHOICES.map(c => c.id)).toEqual(['ring', 'the-void', 'night-train', 'the-wake', 'flat', 'doom-e1m1', 'doom-map28', 'doom-seq-e1m2', 'freedoom1-e1m1']);
  });

  it('the ring drops ?level and ?state; other params survive', () => {
    expect(levelUrl('http://x/sdf-game.html?level=the-wake&state=alt&spawn=cultist', 'ring'))
      .toBe('http://x/sdf-game.html?spawn=cultist');
  });

  it('an authored level sets ?level and clears the state', () => {
    expect(levelUrl('http://x/sdf-game.html?state=alt&debug=1', 'the-wake'))
      .toBe('http://x/sdf-game.html?debug=1&level=the-wake');
  });

  it('keeps the hash and has no dangling ? for a bare ring url', () => {
    expect(levelUrl('http://x/sdf-game.html?level=the-wake#p', 'ring')).toBe('http://x/sdf-game.html#p');
  });

  it('shows only after the player has locked once and then released', () => {
    expect(shouldShowMenu({ locked: false, everLocked: false })).toBe(false);
    expect(shouldShowMenu({ locked: true, everLocked: true })).toBe(false);
    expect(shouldShowMenu({ locked: false, everLocked: true })).toBe(true);
  });
});

it('starts a regular level from a preview and carries the selected skins through level transitions', () => {
  const preview = 'http://x/sdf-game.html?dream=1&dreamPatrol=a&dreamPatrol=b&gunnerFace=deadpan&frozen=1&spawn=chaingunner&fov=tight#p';
  const sd = levelUrl(preview, 'ring', true);
  expect(sd).toBe('http://x/sdf-game.html?fov=tight#p');
  const original = levelUrl(sd, 'ring', false);
  expect(original).toBe('http://x/sdf-game.html?fov=tight&enemySkins=original#p');
  expect(new URL(levelUrl(original, 'the-wake')).searchParams.get('enemySkins')).toBe('original');
  expect(levelUrl(original, 'ring', true)).toBe('http://x/sdf-game.html?fov=tight#p');
  expect(levelUrl('http://x/sdf-game.html?spawn=cultist&vhs=on', 'ring', true))
    .toBe('http://x/sdf-game.html?spawn=cultist&vhs=on');
});
