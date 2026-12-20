#!/usr/bin/env node
// scripts/test-changed.mjs
//
// Runs the tests that sit beside the files this branch changed, plus the cheap
// source guards. The local stand-in for the full suite, which CI runs on push
// (.github/workflows/ci.yml).
//
//   npm run test:changed            # against origin/main
//   npm run test:changed -- <ref>   # against another base
//
// It maps `x.ts` -> `x.test.ts` and `x-*.test.ts`, plus the suites in subsystems.mjs.
// CI catches remaining indirect dependencies. Vitest's own `--changed`
// import-graph walk fails on the `.blob` imports.
import { testsForFiles } from './test-selection.mjs';
import { execFileSync, spawnSync } from 'node:child_process';

const base = process.argv[2] ?? 'origin/main';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);

const mergeBase = git('merge-base', 'HEAD', base)[0];
const changed = new Set([
  ...git('diff', '--name-only', mergeBase),             // committed + working tree
  ...git('ls-files', '--others', '--exclude-standard'), // new, not yet added
]);

/** Always run: they read the tree as a whole and take a few seconds. */
const GUARDS = [
  'scripts/module-index.test.ts',
  'scripts/context.test.ts',
  'scripts/game-context-coverage.test.ts',
  'scripts/seam-merge-guard.test.ts',
];

const tests = new Set([...GUARDS, ...testsForFiles(changed)]);

console.log(`${changed.size} changed files -> ${tests.size} test files (base ${base})`);
const r = spawnSync('npx', ['vitest', 'run', ...tests], { stdio: 'inherit' });
process.exit(r.status ?? 1);
