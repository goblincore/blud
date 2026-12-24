import { describe, expect, it } from 'vitest';
import { LEVEL_CHOICES, NEW_GAME_LEVEL, levelUrl, shouldShowMenu } from './game-menu';

describe('game menu', () => {
  it('New game starts in the Void; the dev picker lists every level', () => {
    expect(NEW_GAME_LEVEL).toBe('the-void');
    expect(LEVEL_CHOICES.map(c => c.id)).toEqual(['ring', 'the-void', 'night-train', 'the-wake', 'flat', 'doom-e1m1', 'doom-map28']);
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
  expect(sd).toBe('http://x/sdf-game.html?fov=tight&enemySkins=sd#p');
  expect(new URL(levelUrl(sd, 'the-wake')).searchParams.get('enemySkins')).toBe('sd');
  expect(levelUrl(sd, 'ring', false)).toBe('http://x/sdf-game.html?fov=tight#p');
  expect(levelUrl('http://x/sdf-game.html?spawn=cultist&vhs=on', 'ring', true))
    .toBe('http://x/sdf-game.html?spawn=cultist&vhs=on&enemySkins=sd');
});
