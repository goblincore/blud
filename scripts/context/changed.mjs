// scripts/context/changed.mjs
//
// Keep the branch range identical for the context command and the test runner.
import { execFileSync } from 'node:child_process';

export function comparison(base = 'origin/main', cwd = process.cwd()) {
  if (!base || base.startsWith('-')) throw new Error('Expected a Git ref after --base');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' });
  const mergeBase = git('merge-base', 'HEAD', base).trim();
  return { git, mergeBase };
}

export function changedFiles(base = 'origin/main', cwd = process.cwd()) {
  const { git, mergeBase } = comparison(base, cwd);
  // Include deleted paths and both sides of moves, including untracked files.
  return new Set([
    ...git('diff', '--no-renames', '--name-only', '-z', mergeBase, '--').split('\0'),
    ...git('ls-files', '-z', '--others', '--exclude-standard').split('\0'),
  ].filter(Boolean).sort());
}
