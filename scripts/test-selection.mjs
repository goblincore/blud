// scripts/test-selection.mjs
//
// Select the feature tests for source paths. Both context and test:changed
// use this list. Branch comparisons include the project-wide guards.
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { indexTests } from './context/graph.mjs';
import { ROOT, subsystemTests } from './subsystems.mjs';

/** Always run: they read the tree as a whole and take a few seconds. */
const GUARDS = [
  'scripts/module-index.test.ts',
  'scripts/context.test.ts',
  'scripts/game-context-coverage.test.ts',
  'scripts/seam-merge-guard.test.ts',
];

export function changedTests(changed, direct) {
  return [...new Set([...GUARDS, ...testsForFiles(changed, direct)])].sort();
}

export function testsForFiles(changed, direct) {
  if (!direct && [...changed].some(f => f.startsWith(ROOT + '/'))) direct = indexTests(changed);
  const tests = subsystemTests(changed);
  for (const f of changed) {
    if (!/^(src|scripts)\//.test(f)) continue;
    for (const suite of direct?.get(f) ?? []) tests.add(suite);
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
