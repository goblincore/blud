// scripts/context/hotspots.ts
//
// Rank refactoring candidates from the local dependency graph and recent Git history.
import { execFileSync } from 'node:child_process';
import { ROOT } from '../subsystems.mjs';
import { testsForFiles } from '../test-selection.mjs';
import { ownerOf, relatedFeatures, snapshot, type Graph, type Measurements } from './lookup';

const ENTRY = 'webgpu/game-main.ts';
const HISTORY = 100;

// Count commits touching each path, independent of wall time and local edits.
// A source-only checkout can still report the other signals.
export function recentChanges(cwd = process.cwd()) {
  try {
    const files = execFileSync('git', [
      'log', '--no-merges', '--no-renames', '-n', String(HISTORY), '--format=', '--name-only', '-z', '--', ROOT,
    ], { cwd, encoding: 'utf8', stdio: 'pipe', maxBuffer: 16 * 1024 * 1024 });
    const counts = new Map<string, number>();
    for (const file of files.split('\0')) {
      if (!file.startsWith(ROOT + '/')) continue;
      const path = file.slice(ROOT.length + 1);
      counts.set(path, (counts.get(path) ?? 0) + 1);
    }
    return counts;
  } catch {
    return null;
  }
}

// Static imports include types and lazy imports. Stop at inactive entry points
// before following their dependencies so opt-in experiments stay out too.
function gameModules(graph: Graph) {
  const active = new Set<string>();
  function visit(path: string) {
    const m = graph.modules.get(path);
    if (!m || active.has(path)) return;
    if (path !== ENTRY && (m.area === 'Entrypoints and labs' || m.area === 'Dev panels' ||
        m.area.startsWith('Deferred renderer') || /(^|\/)(game-)?deferred-/.test(path))) return;
    active.add(path);
    for (const dep of m.dependencies) visit(dep);
  }
  visit(ENTRY);
  return active;
}

export function rankHotspots(
  graph: Graph, measurements: Map<string, Measurements>, changes: Map<string, number> | null,
  all: boolean, limit: number,
) {
  const game = gameModules(graph);
  const rows = [];
  for (const [path, size] of measurements) {
    const active = game.has(path) && !path.endsWith('.wgsl.ts');
    if (!all && !active) continue;
    const file = ROOT + '/' + path;
    const importers = graph.callers.get(path)?.size ?? 0;
    const edits = changes ? changes.get(path) ?? 0 : null;
    const owner = ownerOf(path);
    const features = relatedFeatures(new Set([path]));
    const tests = testsForFiles(new Set([file]), graph.tests).length;
    // Size leads. Cap each other contribution so a widely imported helper
    // or a recent series of tiny edits cannot dominate the list.
    const points = {
      size: Math.round(size.lines / 20),
      complexity: Math.min(25, size.branches),
      reach: Math.min(20, Math.round(4 * Math.log2(1 + importers))),
      activity: Math.min(15, (edits ?? 0) * 3),
      guidance: owner ? 0 : features.length ? 5 : 10,
      tests: tests ? 0 : 5,
    };
    const score = Object.values(points).reduce((a, b) => a + b, 0);
    rows.push({
      path, score, points, ...size, importers, edits, tests, features,
      guide: owner ? owner.path + '/README.md' : null, active,
    });
  }
  rows.sort((a, b) => b.score - a.score || b.lines - a.lines || a.path.localeCompare(b.path));
  return {
    scope: all ? 'all' : 'game', historyLimit: changes ? HISTORY : null, candidates: rows.length,
    modules: rows.slice(0, limit),
  };
}

export function hotspots(all: boolean, limit: number) {
  const measurements = new Map<string, Measurements>();
  const graph = snapshot(new Set(), measurements);
  return rankHotspots(graph, measurements, recentChanges(), all, limit);
}

export function formatHotspots(report: ReturnType<typeof rankHotspots>) {
  const scope = report.scope === 'game' ? 'Game imports (use --all for labs, experiments and shaders)' : 'All indexed modules';
  const lines = [
    'Refactoring candidates (advisory) — ' + scope,
    'Score  Lines  Branches  Callers  Edits  Tests  Guide   Module',
  ];
  const widths = [5, 5, 8, 7, 5, 5];
  for (const m of report.modules) {
    const fields = [m.score, m.lines, m.branches, m.importers, m.edits ?? '-', m.tests];
    const guide = m.guide ? 'local' : m.features.length ? 'topic' : 'none';
    lines.push(fields.map((n, i) => String(n).padStart(widths[i]!)).join('  ') +
      '  ' + guide.padEnd(6) + '  ' + m.path + (m.line ? ':' + m.line : ''));
  }
  lines.push('', 'The line number marks the function with the most branches.',
    'Callers are direct importers. Tests are routed suites. Use --json for score details.',
    report.historyLimit ? 'Edits count changes in the last ' + report.historyLimit + ' non-merge commits to the SDF tree.'
      : 'Git history unavailable. Activity contributes zero points.',
    'Inspect a module with npm run context -- <path> (omit the line number).');
  return lines.join('\n');
}
