// scripts/context/format.ts
//
// Keep the first answer short. Focused views and JSON retain complete lists.
import type { Report } from './lookup';

export type View = 'callers' | 'deps' | 'tests';

export function related(info: Report, view: View): string[] {
  if (view === 'tests') return info.tests;
  if (view === 'callers' && 'changed' in info) return info.callers;
  const selected = new Set(info.modules.map(m => m.path));
  const counts = new Map<string, number>();
  for (const m of info.modules) {
    for (const p of view === 'deps' ? m.dependencies : m.callers) {
      if (!selected.has(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
    }
  }
  return [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || a.localeCompare(b));
}

export function formatContext(info: Report) {
  const out = [info.query + '  (source paths under ' + info.root + '/)'];
  if ('entry' in info) {
    out.push('Entry  ' + info.entry);
    if (info.guide) out.push('Guide  ' + info.guide);
  }
  if (info.features.length) out.push('Topics  ' + info.features.join(', '));
  const section = (name: string, items: string[], limit: number, more: string) => {
    if (!items.length) return;
    out.push('', name, ...items.slice(0, limit).map(line => '  ' + line));
    if (items.length > limit) out.push('  +' + (items.length - limit) + ' more (' + more + ')');
  };
  if ('changed' in info) {
    if (!info.changed.length) out.push('No changed files.');
    section('Changed files (repository paths)', info.changed, 12, '--json');
  }
  section('Keep in mind', info.notes, 5, '--json');
  const owners = info.modules.map(m => {
    const names = m.functions.slice(0, 3);
    const symbols = names.length ? '  [' + names.join(', ') + ']' : '';
    return m.role ? m.role.padEnd(14) + m.path + symbols : m.path + symbols + ' — ' + m.summary;
  });
  section(info.modules[0]?.role ? 'Reading order' : 'Owners', owners, 12, '--json');
  section('Imported by (outside selection)', related(info, 'callers'), 4, '--callers');
  section('Direct dependencies (outside selection)', related(info, 'deps'), 5, '--deps');
  const direct = info.modules.flatMap(m => m.directTests);
  const tests = [...new Set([...direct.filter(t => info.tests.includes(t)), ...info.tests])];
  section('Related tests (repository paths)', tests, 6, '--tests');
  if (!info.tests.length) out.push('', 'No related test suite found.');
  section('Manual checks (run separately, see scripts for server setup)', info.checks, 6, '--json');
  out.push('', 'Verify edits with npm run typecheck && npm run test:changed' +
    ('base' in info && info.base !== 'origin/main' ? ' -- ' + info.base : ''));
  return out.join('\n');
}
