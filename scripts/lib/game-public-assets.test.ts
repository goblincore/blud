// scripts/lib/game-public-assets.test.ts
//
// Exercises a build with a mix of local references and game assets.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { copyGameAssets } from './game-public-assets';

it('keeps the playable assets and omits local references and converted levels', () => {
  const root = mkdtempSync(join(tmpdir(), 'blud-assets-'));
  try {
    const input = join(root, 'public', 'assets');
    const output = join(root, 'dist', 'assets');
    for (const name of [
      'levels/night-train.level.json', 'levels/doom-e1m1.level.json',
      'lab/faces/zombie.png', 'lab/flaregun-placeholder.glb', 'lab/placeholder/a.png',
      'blood-tiles/1200.png', 'animations/index.json', 'post-fx/BLOOD.PAL.png',
    ]) {
      mkdirSync(dirname(join(input, name)), { recursive: true });
      writeFileSync(join(input, name), name);
    }
    symlinkSync(join(input, 'blood-tiles'), join(input, 'lab', 'references'), 'junction');
    copyGameAssets(join(root, 'public'), join(root, 'dist'));
    expect(readdirSync(output).sort()).toEqual(['lab', 'levels']);
    expect(readdirSync(join(output, 'lab'))).toEqual(['faces']);
    expect(readdirSync(join(output, 'lab', 'faces'))).toEqual(['zombie.png']);
    expect(readdirSync(join(output, 'levels'))).toEqual(['night-train.level.json']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
