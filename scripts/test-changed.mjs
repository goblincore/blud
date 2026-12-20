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
// It maps `x.ts` -> `x.test.ts` and `x-*.test.ts`, direct test imports and subsystem suites.
// CI catches remaining indirect dependencies. Vitest's own `--changed`
// import-graph walk fails on the `.blob` imports.
import { spawnSync } from 'node:child_process';
import { changedFiles } from './context/changed.mjs';
import { changedTests } from './test-selection.mjs';

const base = process.argv[2] ?? 'origin/main';
const changed = changedFiles(base);
const tests = changedTests(changed);

console.log(`${changed.size} changed files -> ${tests.length} test files (base ${base})`);
const r = spawnSync('npx', ['vitest', 'run', ...tests], { stdio: 'inherit' });
process.exit(r.status ?? 1);
