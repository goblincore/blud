// scripts/context/audit.test.ts
//
// Test the review signals against a small history. Real coverage gaps are advisory.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../subsystems.mjs';
import { run } from '../context';
import { audit, formatAudit } from './audit';
import { auditRange, type AuditRange } from './audit-range';
import { features } from './features';
import type { Graph } from './lookup';

const controller = 'webgpu/game-chainsaw.ts';
const support = 'webgpu/chainsaw/fixture.ts';
const extra = 'webgpu/unassigned-fixture.ts';

function fixture() {
  const graph: Graph = { modules: new Map(), callers: new Map(), tests: new Map() };
  for (const path of [...Object.values(features.chainsaw!.steps), support, extra]) {
    graph.modules.set(path, { path, area: '', summary: '', dependencies: [], functions: [], symbols: [] });
  }
  return graph;
}

function range(): AuditRange {
  return { base: 'HEAD', changes: new Map(), routesUpdated: new Set(), notesUpdated: new Set() };
}

describe('advisory context audit', () => {
  it('separates new unassigned files and changed test gaps from the project inventory', () => {
    const graph = fixture();
    const diff = range();
    for (const file of [support, extra]) diff.changes.set(file, { added: true, lines: 1 });
    graph.tests.set(ROOT + '/' + support, new Set(['scripts/fixture.test.ts']));
    const { branch, tree } = audit(graph, diff);
    expect(branch.addedWithoutGuide).toEqual([extra]);
    expect(branch.changedWithoutTests).toEqual([extra]);
    expect(tree.withoutTests).toContain(extra);
    expect(tree.withoutTests).not.toContain(support);
    expect(tree.missingSteps).toContainEqual({ feature: 'blood', path: 'webgpu/game-blood-mix.ts' });
  });

  it('suggests common dependencies with evidence and filters out general utilities', () => {
    const graph = fixture();
    const users = Object.values(features.chainsaw!.steps).slice(0, 3);
    for (const file of users) graph.modules.get(file)!.dependencies = [support, extra, controller];
    graph.callers.set(support, new Set(users));
    graph.callers.set(extra, new Set([...users, ...Array.from({ length: 10 }, (_, i) => 'other' + i)]));
    expect(audit(graph, range()).tree.dependencies).toEqual([
      { feature: 'chainsaw', path: support, importers: users, total: 3 },
    ]);
  });

  it('checks significant edits by line count or module count and tracks constraint edits independently', () => {
    const graph = fixture();
    const diff = range();
    diff.changes.set(controller, { added: false, lines: 99 });
    expect(audit(graph, diff).branch.reviews).toEqual([]);
    diff.changes.set(controller, { added: false, lines: 100 });
    expect(audit(graph, diff).branch.reviews[0]?.review).toEqual(['reading order', 'constraint']);
    diff.routesUpdated.add('chainsaw');
    expect(audit(graph, diff).branch.reviews[0]?.review).toEqual(['constraint']);
    diff.notesUpdated.add('chainsaw');
    expect(audit(graph, diff).branch.reviews).toEqual([]);
    const small = range();
    for (const path of [controller, support, 'webgpu/chainsaw/angle.ts']) small.changes.set(path, { added: false, lines: 1 });
    expect(audit(graph, small).branch.reviews[0]?.lines).toBe(3);
  });

  it('compares guidance per feature and includes tracked, untracked and removed paths', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'blud-audit-'));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
      '-c', 'commit.gpgsign=false', ...args], { cwd });
    const write = (path: string, value: string) => writeFileSync(join(cwd, path), value);
    const guide = 'scripts/context/features.ts';
    const before = `export const features = {
      chainsaw: { steps: { Controller: 'old.ts' }, note: 'stable' },
      'enemy-ai': { steps: {}, note: 'old' }
    };`;
    try {
      git('init', '-q');
      mkdirSync(join(cwd, ROOT, 'webgpu'), { recursive: true });
      mkdirSync(join(cwd, 'scripts/context'), { recursive: true });
      write(guide, before);
      write(ROOT + '/' + controller, 'old\n');
      write(ROOT + '/removed.ts', 'old\n');
      git('add', '.');
      git('commit', '-qm', 'baseline');
      write(guide, before.replace('old.ts', controller).replace("'old'", "'new'"));
      write(ROOT + '/' + controller, 'new\n');
      git('rm', '-q', ROOT + '/removed.ts');
      write(ROOT + '/' + extra, 'new\nfile\n');
      const diff = auditRange('HEAD', cwd);
      expect(diff.changes.get(controller)).toEqual({ added: false, lines: 2 });
      expect(diff.changes.get(extra)).toEqual({ added: true, lines: 2 });
      expect(diff.changes.get('removed.ts')).toEqual({ added: false, lines: 1 });
      expect([...diff.routesUpdated]).toEqual(['chainsaw']);
      expect([...diff.notesUpdated]).toEqual(['enemy-ai']);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('returns structured warnings without throwing or enforcing a coverage threshold', () => {
    const graph = fixture();
    const report = JSON.parse(run(['--audit', '--base', 'HEAD', '--json'], graph));
    expect(report.advisory).toBe(true);
    expect(report.tree.withoutTests).toContain(extra);
    expect(formatAudit(report)).toContain('advisory only');
    expect(() => run(['--audit', '--tests'], graph)).toThrow(/Incompatible/);
    expect(() => run(['--audit', 'chainsaw'], graph)).toThrow(/Unexpected/);
  });
});
