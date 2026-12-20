// scripts/context/audit.ts
//
// Advisory review prompts. Keep branch findings separate from existing gaps.
import { ROOT } from '../subsystems.mjs';
import { testsForFiles } from '../test-selection.mjs';
import { features } from './features';
import { ownerOf, relatedFeatures, type Graph } from './lookup';
import type { AuditRange } from './audit-range';

const MIN_LINES = 100;
const MIN_MODULES = 3;

// Ignore ubiquitous utilities. A candidate must be imported directly by at
// least three reading steps, accounting for a quarter of its importers.
function candidates(graph: Graph, steps: string[]) {
  const users = new Map<string, string[]>();
  for (const step of steps) {
    for (const dep of graph.modules.get(step)?.dependencies ?? []) {
      if (steps.includes(dep) || !graph.modules.has(dep)) continue;
      if (!users.has(dep)) users.set(dep, []);
      users.get(dep)!.push(step);
    }
  }
  return [...users].flatMap(([path, importers]) => {
    const total = graph.callers.get(path)?.size ?? 0;
    return importers.length >= 3 && importers.length * 4 >= total ? [{ path, importers, total }] : [];
  }).sort((a, b) => b.importers.length - a.importers.length || a.path.localeCompare(b.path));
}

export function audit(graph: Graph, range: AuditRange) {
  const addedWithoutGuide: string[] = [];
  const withoutTests: string[] = [];
  const changedWithoutTests: string[] = [];
  const missingSteps: { feature: string; path: string }[] = [];
  const dependencies: { feature: string; path: string; importers: string[]; total: number }[] = [];
  const reviews: { feature: string; files: string[]; lines: number; review: string[]; note: string }[] = [];
  const byFeature = new Map<string, string[]>();

  for (const path of graph.modules.keys()) {
    if (!testsForFiles(new Set([ROOT + '/' + path]), graph.tests).length) {
      withoutTests.push(path);
      if (range.changes.has(path)) changedWithoutTests.push(path);
    }
  }
  for (const [path, change] of range.changes) {
    if (!/\.(ts|js)$/.test(path) || /\.(test|d)\.ts$/.test(path)) continue;
    const names = relatedFeatures(new Set([path]));
    if (change.added && graph.modules.has(path) && !names.length && !ownerOf(path)) addedWithoutGuide.push(path);
    for (const name of names) {
      if (!byFeature.has(name)) byFeature.set(name, []);
      byFeature.get(name)!.push(path);
    }
  }

  for (const [feature, guide] of Object.entries(features)) {
    const steps = Object.values(guide.steps);
    for (const path of steps) {
      if (!graph.modules.has(path)) missingSteps.push({ feature, path });
    }
    for (const dep of candidates(graph, steps)) dependencies.push({ feature, ...dep });

    const files = byFeature.get(feature) ?? [];
    const lines = files.reduce((sum, file) => sum + range.changes.get(file)!.lines, 0);
    if (lines < MIN_LINES && files.length < MIN_MODULES) continue;
    const review: string[] = [];
    if (!range.routesUpdated.has(feature)) review.push('reading order');
    if (!range.notesUpdated.has(feature)) review.push('constraint');
    if (review.length) reviews.push({ feature, files, lines, review, note: guide.note });
  }
  return {
    advisory: true, root: ROOT, base: range.base,
    branch: { addedWithoutGuide, changedWithoutTests, reviews },
    tree: { modules: graph.modules.size, withoutTests, missingSteps, dependencies },
  };
}

export function formatAudit({ root, base, branch, tree }: ReturnType<typeof audit>) {
  const out = ['Context audit (advisory only)', 'Source paths under ' + root + '/', '',
    'Branch changes since merge base with ' + base];
  function section(label: string, items: string[], limit = 5) {
    if (!items.length) return;
    out.push(label + ' (' + items.length + ')', ...items.slice(0, limit).map(line => '  ' + line));
    if (items.length > limit) out.push('  +' + (items.length - limit) + ' more');
  }
  section('New modules without a feature or subsystem', branch.addedWithoutGuide);
  section('Changed modules without mapped tests', branch.changedWithoutTests);
  section('Check unchanged guidance in scripts/context/features.ts', branch.reviews.map(r =>
    r.feature + ' — ' + r.files.length + ' files, ' + r.lines + ' lines added or removed. Review ' +
    r.review.join(' and ') + (r.review.includes('constraint') ? ' — ' + r.note : '')));
  if (!branch.addedWithoutGuide.length && !branch.changedWithoutTests.length && !branch.reviews.length) {
    out.push('  No branch warnings.');
  }

  out.push('', 'Whole tree (' + tree.modules + ' modules)');
  section('Missing reading steps', tree.missingSteps.map(s => s.feature + ' — ' + s.path));
  section('Consider adding to the reading order', tree.dependencies.map(d =>
    d.feature + ' — ' + d.path + ' (' + d.importers.length + ' of ' + d.total + ' importers are steps)'));
  section('No mapped test suite', tree.withoutTests, 3);
  out.push('', 'Use --json for all paths and evidence. No checks were run or files changed.');
  return out.join('\n');
}
