// scripts/test-selection.mjs
//
// Select the feature tests for source paths. Both context and test:changed
// use this list. Only test:changed adds the project-wide source guards.
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { subsystemTests } from './subsystems.mjs';

export function testsForFiles(changed) {
  const tests = subsystemTests(changed);
  for (const f of changed) {
    if (!/^(src|scripts)\//.test(f)) continue;
    const m = /^(.*?)(\.test)?\.(ts|mjs)$/.exec(f);
    if (!m) continue;
    for (const ext of ['ts', 'mjs']) {
      const t = `${m[1]}.test.${ext}`;
      if (existsSync(t)) tests.add(t);
    }
    // Sibling suites named after the module: pack.ts -> pack-golden.test.ts.
    const dir = dirname(f);
    const stem = basename(m[1]);
    if (existsSync(dir)) {
      for (const n of readdirSync(dir)) {
        if (n.startsWith(`${stem}-`) && /\.test\.(ts|mjs)$/.test(n)) tests.add(join(dir, n));
      }
    }
  }
  return [...tests].sort();
}
