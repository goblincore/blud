import { expect, it } from 'vitest';
import { MAX_ACTORS, snapshotActor } from './dream-motion';
import { levelSoldiers, levelZombies, nextSkinLayer, skinBatches, usesLevelSkins } from './level-skins';

it('plays SD skins by default on a forward level outside a preview', () => {
  const enabled = (s: string) => usesLevelSkins(new URLSearchParams(s));
  expect(enabled('level=night-train')).toBe(true);
  expect(enabled('level=night-train&enemySkins=original')).toBe(false);
  expect(enabled('level=night-train&enemySkins=sd')).toBe(true);
  for (const flag of ['dream=1', 'gunnerFace=deadpan', 'renderer=deferred']) {
    expect(enabled(flag)).toBe(false);
  }
});

it('cycles looks within each kind in spawn order and leaves other enemies alone', () => {
  const cast: { characterName(): string }[] = [];
  const archive = [...levelSoldiers, ...levelZombies];
  const spawn = (name: string) => {
    const layer = nextSkinLayer(name, cast);
    cast.push({ characterName: () => name });
    return layer === undefined ? undefined : archive[layer];
  };
  expect(['juggernaut', 'zombie', 'soldier', 'chaingunner', 'soldier', 'zombie', 'soldier', 'soldier'].map(spawn))
    .toEqual([undefined, 'hollow-teeth', 'soldier-grim', undefined, 'soldier-four', 'pair-2', 'soldier-decayed', 'soldier-grim']);
  expect(['zombie', 'zombie', 'zombie'].map(spawn)).toEqual(['pair-1', 'pair-mask', 'hollow-teeth']);
});

it('keeps every visible body and separates independent expressions on a repeated face', () => {
  const soldier = () => ({ ...snapshotActor(0, [], 0, null), soldier: true });
  const actors = [soldier(), soldier(), ...Array.from({ length: MAX_ACTORS * 2 }, () => snapshotActor(3, [], 0, null))];
  const batches = skinBatches(actors);
  expect(batches.flat().length).toBe(actors.length);
  expect(new Set(batches.flat())).toEqual(new Set(actors));
  for (const batch of batches) {
    expect(batch.length).toBeLessThanOrEqual(MAX_ACTORS);
    expect(batch.filter(a => a.soldier).length).toBeLessThanOrEqual(1);
  }
});
