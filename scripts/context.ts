// scripts/context.ts
//
// Print the owners, dependencies and tests for a topic or active source file.
//   npm run context -- actor-damage
//   npm run --silent context -- webgpu/actors/hits.ts --json
import { readFileSync } from 'node:fs';
import { basename, dirname, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { collect, type ModuleEntry } from './module-index';
import { ROOT, subsystems } from './subsystems.mjs';
import { testsForFiles } from './test-selection.mjs';

export function listTopics() {
  return subsystems.flatMap(s => [basename(s.path), ...Object.keys(s.topics ?? {})]);
}

/** Read declarations without importing any game, browser, GPU or asset code. */
function describeModule(entry: ModuleEntry, files: Set<string>) {
  const file = `${ROOT}/${entry.path}`;
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const functions: string[] = [];
  const dependencies = new Set<string>();
  for (const node of source.statements) {
    if (ts.isFunctionDeclaration(node) && node.name && node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      functions.push(`${node.name.text}:${line}`);
    }
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
    const spec = node.moduleSpecifier;
    if (!spec || !ts.isStringLiteral(spec) || !spec.text.startsWith('.')) continue;
    const base = posix.join(dirname(entry.path), spec.text);
    const dependency = [base, base + '.ts', base + '/index.ts'].find(p => files.has(p));
    if (dependency) dependencies.add(dependency);
  }
  return { path: entry.path, summary: entry.summary, functions, dependencies: [...dependencies] };
}

export function contextFor(query: string, entries = collect()) {
  const key = query.trim().replace(/^\.\//, '').replace(`${ROOT}/`, '').replace(/\/$/, '');
  const byPath = new Map(entries.map(e => [e.path, e]));
  const subsystem = subsystems.find(s => basename(s.path) === key || s.path === key || Object.hasOwn(s.topics ?? {}, key));
  let owner = subsystem;
  let paths: string[];
  const notes: string[] = [];
  if (subsystem) {
    const topic = subsystem.topics?.[key];
    if (topic) {
      paths = topic.modules.map((name: string) => `${subsystem.path}/${name}.ts`);
      notes.push(topic.note);
    } else {
      paths = entries.filter(e => e.path.startsWith(subsystem.path + '/')).map(e => e.path);
    }
  } else {
    const file = [key, key + '.ts', 'webgpu/' + key, 'webgpu/' + key + '.ts'].find(f => byPath.has(f));
    if (!file) throw new Error(`Unknown topic or module "${query}". Use --list or a path from docs/architecture/module-index.md.`);
    paths = [file];
    owner = subsystems.find(s => file === (s.entry ?? s.path) + '.ts' || file.startsWith(s.path + '/'));
    for (const topic of Object.values(owner?.topics ?? {})) {
      if (topic.modules.includes(basename(file, '.ts'))) notes.push(topic.note);
    }
  }

  const files = new Set(byPath.keys());
  const modules = paths.map(path => {
    const entry = byPath.get(path);
    if (!entry) throw new Error(`Missing module in scripts/subsystems.mjs: ${path}`);
    return describeModule(entry, files);
  });
  const start = owner?.start.map(line => line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')) ?? [];
  return {
    query, root: ROOT,
    entry: owner ? (owner.entry ?? owner.path) + '.ts' : paths[0],
    guide: owner ? owner.path + '/README.md' : undefined,
    notes: [...start, ...notes], modules,
    tests: testsForFiles(new Set(paths.map(p => `${ROOT}/${p}`))),
  };
}

export function formatContext(info: ReturnType<typeof contextFor>) {
  const out = [
    `${info.query}  (paths under ${info.root}/)`,
    `Entry  ${info.entry}`,
    ...(info.guide ? [`Guide  ${info.guide}`] : []),
    ...info.notes, '', 'Owners',
  ];
  const selected = new Set(info.modules.map(m => m.path));
  const related = new Map<string, number>();
  for (const m of info.modules) {
    const symbols = m.functions.length ? `  [${m.functions.join(', ')}]` : '';
    out.push(`  ${m.path}${symbols} — ${m.summary}`);
    for (const p of m.dependencies) if (!selected.has(p)) related.set(p, (related.get(p) ?? 0) + 1);
  }
  const deps = [...related.keys()].sort((a, b) => related.get(b)! - related.get(a)!);
  if (deps.length) {
    out.push('', 'Direct dependencies outside this selection', '  ' + deps.slice(0, 10).join(', '));
    if (deps.length > 10) out.push(`  +${deps.length - 10} more (use --json for the full list per file)`);
  }
  out.push('', 'Related tests (repository paths)');
  for (const suite of info.tests) out.push(`  ${suite}`);
  if (!info.tests.length) out.push('  No sibling or subsystem suite mapped.');
  out.push('', 'Verify edits with npm run typecheck && npm run test:changed');
  return out.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const query = args.filter(a => a !== '--json').join(' ');
  if (!query || ['--list', '--help', '-h'].includes(query)) {
    const topics = listTopics();
    console.log(json ? JSON.stringify(topics) : ['npm run context -- <topic or source path> [--json]', ...topics].join('\n'));
  } else {
    try {
      const info = contextFor(query);
      console.log(json ? JSON.stringify(info, null, 2) : formatContext(info));
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    }
  }
}
