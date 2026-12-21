// scripts/context/hotspots.test.ts
//
// Pin the scope, score signals, source measurements and history used for refactor suggestions.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../context';
import { ROOT } from '../subsystems.mjs';
import { inspectSource } from './graph.mjs';
import { formatHotspots, rankHotspots, recentChanges } from './hotspots';
import type { Graph, Measurements } from './lookup';

const entry = 'webgpu/game-main.ts';

function fixture() {
  const graph: Graph = { modules: new Map(), callers: new Map(), tests: new Map() };
  const sizes = new Map<string, Measurements>();
  function add(path: string, dependencies: string[] = [], area = '') {
    graph.modules.set(path, { path, area, dependencies, functions: [], symbols: [], summary: '' });
    sizes.set(path, { lines: 500, branches: 0, line: null });
  }
  add(entry, ['a.ts', 'b.ts', 'webgpu/deferred-layer.ts', 'shader.wgsl.ts', 'panel.ts']);
  add('a.ts', ['b.ts']);
  add('b.ts', ['a.ts']);
  add('webgpu/deferred-layer.ts', ['experiment.ts']);
  add('experiment.ts');
  add('panel.ts', [], 'Dev panels');
  add('shader.wgsl.ts');
  add('webgpu/lab-main.ts');
  return { graph, sizes, add };
}

describe('refactor hotspots', () => {
  it('follows game dependencies through cycles and keeps opt-in tools out by default', () => {
    const { graph, sizes } = fixture();
    const game = rankHotspots(graph, sizes, null, false, 20);
    expect(game.modules.map(m => m.path).sort()).toEqual(['a.ts', 'b.ts', entry]);
    expect(game.modules.every(m => m.edits === null)).toBe(true);
    expect(formatHotspots(game)).toContain('Git history unavailable');
    const all = rankHotspots(graph, sizes, null, true, 20);
    expect(all.modules).toHaveLength(sizes.size);
    expect(all.modules.find(m => m.path === 'experiment.ts')?.active).toBe(false);
  });

  it('breaks ties by path and applies the limit after scoring', () => {
    const { graph, sizes } = fixture();
    const history = new Map([['b.ts', 2]]);
    const report = rankHotspots(graph, sizes, history, false, 2);
    expect(report.modules.map(m => m.path)).toEqual(['b.ts', 'a.ts']);
    expect(report.candidates).toBe(3);
    expect(report.modules[0]?.edits).toBe(2);
    expect(report.modules[1]?.edits).toBe(0);
  });

  it('shows the score contributions and separates test routing from directory guidance', () => {
    const { graph, sizes, add } = fixture();
    add('webgpu/flail/blur.ts');
    graph.callers.set('a.ts', new Set(['b.ts', entry]));
    graph.tests.set(ROOT + '/a.ts', new Set(['scripts/a.test.ts']));
    sizes.set('a.ts', { lines: 900, branches: 36, line: 19 });
    const report = rankHotspots(graph, sizes, null, true, 20);
    const a = report.modules.find(m => m.path === 'a.ts')!;
    expect(a).toMatchObject({ tests: 1, importers: 2, line: 19, points: { tests: 0, guidance: 10, complexity: 25 } });
    expect(a.score).toBe(Object.values(a.points).reduce((total, value) => total + value, 0));
    const blur = report.modules.find(m => m.path === 'webgpu/flail/blur.ts')!;
    expect(blur.guide).toBe('webgpu/flail/README.md');
    expect(blur.tests).toBeGreaterThan(0);
    expect(blur.points.guidance).toBe(0);
  });

  it('counts nested functions independently and ignores comments and shader strings', () => {
    const metrics = { lines: 5, branches: 0, line: null };
    inspectSource('example.ts', [
      'function outer() { if (ready) return;',
      '  const shader = "if (x) { for (;;) {} }"; // if (fake)',
      '  const f = () => { for (const x of xs) if (x) return x ? 1 : 0; };',
      '  if (again) f();',
      '}',
    ].join('\n'), new Set(), metrics);
    expect(metrics).toMatchObject({ branches: 3, line: 3 });
  });

  it('counts committed touches and handles missing history', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'context-hotspots-'));
    try {
      const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
        '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });
      git('init', '-q');
      expect(recentChanges(cwd)).toBeNull();
      mkdirSync(join(cwd, ROOT), { recursive: true });
      for (const i of [1, 2]) {
        writeFileSync(join(cwd, ROOT, 'a file.ts'), String(i));
        git('add', '.');
        git('commit', '-qm', 'edit');
      }
      writeFileSync(join(cwd, ROOT, 'a file.ts'), 'local');
      expect(recentChanges(cwd)).toEqual(new Map([['a file.ts', 2]]));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('rejects invalid limits and unrelated options', () => {
    for (const args of [['--hotspots', '--limit'], ['--hotspots', '--limit', '1.5'], ['--hotspots', '--limit', '0'],
      ['--hotspots', '--tests'], ['--hotspots', '--audit'], ['--hotspots', 'foo'], ['--all'], ['--list', '--limit', '5']]) {
      expect(() => run(args), args.join(' ')).toThrow();
    }
  });

  it('returns measured live modules through the CLI JSON path', () => {
    const report = JSON.parse(run(['--hotspots', '--json', '--limit', '3']));
    expect(report.scope).toBe('game');
    expect(report.modules).toHaveLength(3);
    expect(report.modules.every((m: Measurements) => m.lines > 0)).toBe(true);
  }, 30_000);
});
