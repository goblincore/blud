// scripts/context/graph.mjs
//
// Index local imports without loading game code or resolving assets through Vite.
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import ts from 'typescript';
import { ROOT } from '../subsystems.mjs';

function resolveLocal(file, specifier, known) {
  if (!specifier.startsWith('.')) return;
  // Vite source guards import the owning file as text.
  const base = posix.join(posix.dirname(file), specifier.replace(/\?raw$/, ''));
  const candidates = [base, base + '.ts', base + '.js', base + '/index.ts', base + '/index.js'];
  if (base.endsWith('.js')) candidates.push(base.slice(0, -3) + '.ts');
  return candidates.find(p => known.has(p));
}

function addEdge(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

// Includes type-only imports, re-exports and literal dynamic imports. A caller
// here means an importing module, not a runtime function call.
export function inspectSource(file, text, known, metrics) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const dependencies = new Set();
  const symbols = [];
  // Reuse the existing AST walk for hotspots. Nested callbacks have their own
  // decision count, so a controller does not inherit all its handlers' branches.
  let decisions = 0;
  function visit(node) {
    const fn = metrics && ts.isFunctionLike(node) && node.body;
    const outer = decisions;
    if (fn) decisions = 0;
    if (metrics && (ts.isIfStatement(node) || ts.isConditionalExpression(node) ||
        ts.isCaseClause(node) || ts.isCatchClause(node) || ts.isIterationStatement(node, false))) decisions++;
    let spec;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal;
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) spec = node.arguments[0];
    if (spec && ts.isStringLiteralLike(spec)) {
      const target = resolveLocal(file, spec.text, known);
      if (target) dependencies.add(target);
    }
    ts.forEachChild(node, visit);
    if (fn) {
      if (decisions > metrics.branches) {
        metrics.branches = decisions;
        metrics.line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
      }
      decisions = outer;
    }
  }
  visit(source);
  function record(node, name, kind) {
    if (!name || !ts.isIdentifier(name)) return;
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    symbols.push({ name: name.text, line, kind });
  }
  for (const node of source.statements) {
    if (ts.isExportDeclaration(node) && node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const el of node.exportClause.elements) record(el, el.name, 'export');
    }
    if (!node.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) record(decl, decl.name, 'variable');
    } else {
      record(node, node.name, ts.isFunctionDeclaration(node) ? 'function' : ts.SyntaxKind[node.kind]);
    }
  }
  return { symbols, dependencies: [...dependencies] };
}

function* walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const file = dir + '/' + e.name;
    if (e.isDirectory()) {
      if (!['node_modules', '__snapshots__', '.git'].includes(e.name)) yield* walk(file);
    } else if (/\.(ts|js)$/.test(e.name)) {
      yield file;
    }
  }
}

// Build once per command. test:changed needs only this side of the graph.
export function indexTests(changed = new Set()) {
  const known = new Set([...changed].filter(p => p.startsWith(ROOT + '/')));
  const suites = [];
  for (const root of [ROOT, 'scripts']) {
    for (const file of walk(root)) {
      if (file.endsWith('.test.ts')) {
        if (!file.endsWith('.gpu.test.ts')) suites.push(file);
      } else if (root === ROOT) known.add(file);
    }
  }
  const result = new Map();
  for (const file of suites) {
    const { dependencies } = inspectSource(file, readFileSync(file, 'utf8'), known);
    for (const dep of dependencies) addEdge(result, dep, file);
  }
  return result;
}

export function buildGraph(entries, changed = new Set(), measurements) {
  const known = new Set(entries.map(e => ROOT + '/' + e.path));
  // Keep deleted targets addressable while diagnosing dangling imports.
  for (const path of changed) if (path.startsWith(ROOT + '/')) known.add(path);
  const modules = new Map();
  const callers = new Map();
  const relative = file => file.slice(ROOT.length + 1);
  for (const entry of entries) {
    const file = ROOT + '/' + entry.path;
    const text = readFileSync(file, 'utf8');
    const metrics = measurements && { lines: text.trimEnd().split('\n').length, branches: 0, line: null };
    const data = inspectSource(file, text, known, metrics);
    if (measurements) measurements.set(entry.path, metrics);
    const dependencies = data.dependencies.map(relative);
    for (const dep of dependencies) addEdge(callers, dep, entry.path);
    const functions = data.symbols.filter(s => s.kind === 'function').map(s => s.name + ':' + s.line);
    modules.set(entry.path, { ...entry, dependencies, functions, symbols: data.symbols });
  }
  return { modules, callers, tests: indexTests(changed) };
}
