// scripts/context/audit-range.ts
//
// Compare feature guidance per topic without executing code from a Git ref.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { ROOT } from '../subsystems.mjs';
import { comparison } from './changed.mjs';

const GUIDE = 'scripts/context/features.ts';

export function guidance(text: string) {
  const source = ts.createSourceFile(GUIDE, text, ts.ScriptTarget.Latest);
  const result = new Map<string, { route: string; note: string }>();
  const printer = ts.createPrinter({ removeComments: true });
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (decl.name.getText(source) !== 'features' || !decl.initializer || !ts.isObjectLiteralExpression(decl.initializer)) continue;
      for (const item of decl.initializer.properties) {
        if (!ts.isPropertyAssignment(item) || !ts.isObjectLiteralExpression(item.initializer)) continue;
        if (!ts.isIdentifier(item.name) && !ts.isStringLiteral(item.name)) continue;
        const fields = new Map<string, string>();
        for (const prop of item.initializer.properties) {
          if (!ts.isPropertyAssignment(prop)) continue;
          fields.set(prop.name.getText(source), printer.printNode(ts.EmitHint.Expression, prop.initializer, source));
        }
        result.set(item.name.text, {
          route: [fields.get('steps'), fields.get('prefixes')].join('\n'),
          note: fields.get('note') ?? '',
        });
      }
    }
  }
  return result;
}

export interface AuditRange {
  base: string;
  changes: Map<string, { added: boolean; lines: number }>;
  routesUpdated: Set<string>;
  notesUpdated: Set<string>;
}

export function auditRange(base = 'origin/main', cwd = process.cwd()): AuditRange {
  const { git, mergeBase } = comparison(base, cwd);
  const tracked = new Set<string>(git('ls-tree', '-r', '-z', '--name-only', mergeBase, '--', ROOT, GUIDE).split('\0'));
  const changes: AuditRange['changes'] = new Map();
  for (const row of git('diff', '--no-renames', '--numstat', '-z', mergeBase, '--', ROOT).split('\0')) {
    if (!row) continue;
    const [plus, minus, ...path] = row.split('\t');
    const file = path.join('\t');
    changes.set(file.slice(ROOT.length + 1), { added: !tracked.has(file), lines: (Number(plus) + Number(minus)) || 0 });
  }
  for (const file of git('ls-files', '-z', '--others', '--exclude-standard', '--', ROOT).split('\0')) {
    if (!/\.(ts|js)$/.test(file)) continue;
    const text = readFileSync(join(cwd, file), 'utf8');
    const lines = text ? text.trimEnd().split('\n').length : 0;
    changes.set(file.slice(ROOT.length + 1), { added: true, lines });
  }

  const previous = guidance(tracked.has(GUIDE) ? git('show', mergeBase + ':' + GUIDE) : '');
  const current = guidance(readFileSync(join(cwd, GUIDE), 'utf8'));
  const routesUpdated = new Set<string>();
  const notesUpdated = new Set<string>();
  for (const [name, now] of current) {
    const before = previous.get(name);
    if (before?.route !== now.route) routesUpdated.add(name);
    if (before?.note !== now.note) notesUpdated.add(name);
  }
  return { base, changes, routesUpdated, notesUpdated };
}
