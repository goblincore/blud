// scripts/lib/game-public-assets.ts
//
// Copies the FPS assets into a production build without local lab references.
import { cpSync, lstatSync } from 'node:fs';
import { basename, join } from 'node:path';

export function copyGameAssets(publicDir: string, outDir: string): void {
  // Vite normally copies all of public/, including gitignored extractions
  // and development symlinks left over from other branches.
  for (const folder of ['lab', 'levels']) {
    const dir = join('assets', folder);
    cpSync(join(publicDir, dir), join(outDir, dir), {
      recursive: true,
      filter(path) {
        const name = basename(path);
        return !lstatSync(path).isSymbolicLink()
          && name !== 'placeholder'
          && !/-placeholder(\.|$)/.test(name)
          && !/^doom-.*\.level\.json$/.test(name)
          && !name.startsWith('.');
      },
    });
  }
}
