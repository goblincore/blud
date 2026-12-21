// scripts/context/lookup.ts
//
// Resolve a feature, subsystem, file or diff into one source and verification report.
import { basename } from 'node:path';
import { collect, type ModuleEntry } from '../module-index';
import { ROOT, subsystemName, subsystems } from '../subsystems.mjs';
import { changedTests, testsForFiles } from '../test-selection.mjs';
import { buildGraph } from './graph.mjs';
import { features } from './features';

interface Source extends ModuleEntry {
  symbols: Array<{ name: string; line: number; kind: string }>;
  functions: string[];
  dependencies: string[];
}

export interface Graph {
  modules: Map<string, Source>;
  callers: Map<string, Set<string>>;
  tests: Map<string, Set<string>>;
}

export interface Measurements { lines: number; branches: number; line: number | null }

export function snapshot(changed = new Set<string>(), measurements?: Map<string, Measurements>): Graph {
  return buildGraph(collect(), changed, measurements);
}

export function listTopics() {
  return [...Object.keys(features), ...subsystems.flatMap(s => [subsystemName(s), ...Object.keys(s.topics ?? {})])];
}

export function relatedFeatures(paths: Set<string>) {
  return Object.keys(features).filter(name => {
    const { steps, prefixes } = features[name]!;
    return Object.values(steps).some(f => paths.has(f)) ||
      [...paths].some(path => prefixes?.some(prefix => path.startsWith(prefix)));
  });
}

function describe(graph: Graph, path: string, role?: string) {
  const m = graph.modules.get(path);
  if (!m) throw new Error('Missing context module: ' + path);
  const directTests = [...(graph.tests.get(ROOT + '/' + path) ?? [])];
  return { ...m, role, directTests, callers: [...(graph.callers.get(path) ?? [])] };
}

function checks(names: string[]) {
  return [...new Set(names.flatMap(name => features[name]?.checks ?? []))];
}

export function ownerOf(file: string) {
  return subsystems.find(s => file === (s.entry ?? s.path) + '.ts' || file.startsWith(s.path + '/'));
}

function notesFor(file: string) {
  const owner = ownerOf(file);
  if (!owner) return [];
  const notes = owner.start.map(line => line.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'));
  for (const topic of Object.values(owner.topics ?? {})) {
    if (topic.modules.includes(basename(file, '.ts'))) notes.push(topic.note);
  }
  return notes;
}

export function contextFor(query: string, graph = snapshot()) {
  const key = query.trim().replace(/^\.\//, '').replace(new RegExp('^' + ROOT + '/'), '').replace(/\/$/, '');
  const feature = Object.hasOwn(features, key) ? features[key] : undefined;
  const subsystem = subsystems.find(s => subsystemName(s) === key || s.path === key || Object.hasOwn(s.topics ?? {}, key));
  let owner = subsystem;
  let paths: string[];
  const notes: string[] = [];
  const roles = new Map<string, string>();
  if (feature) {
    for (const [role, path] of Object.entries(feature.steps)) roles.set(path, role);
    paths = [...roles.keys()];
    owner = subsystems.find(s => (s.entry ?? s.path) + '.ts' === paths[0]);
    notes.push(feature.note);
    if (owner?.topics) notes.push('For focused files and tests, try ' + Object.keys(owner.topics).join(', ') + '.');
  } else if (subsystem) {
    const topic = Object.entries(subsystem.topics ?? {}).find(([name]) => name === key)?.[1];
    if (topic) {
      paths = topic.modules.map((name: string) => subsystem.path + '/' + name + '.ts');
      notes.push(topic.note);
    } else {
      paths = [...graph.modules.keys()].filter(path => path.startsWith(subsystem.path + '/'));
    }
    notes.unshift(...notesFor((subsystem.entry ?? subsystem.path) + '.ts'));
  } else {
    const file = [key, key + '.ts', 'webgpu/' + key, 'webgpu/' + key + '.ts'].find(f => graph.modules.has(f));
    if (!file) throw new Error('Unknown topic or module "' + query + '". Try --list or --search.');
    paths = [file];
    owner = ownerOf(file);
    notes.push(...notesFor(file));
  }
  const related = feature ? [key] : relatedFeatures(new Set(paths));
  if (!feature) {
    for (const name of related) notes.push(features[name]!.note);
  }
  const modules = paths.map(path => describe(graph, path, roles.get(path)));
  return {
    query, root: ROOT,
    entry: owner ? (owner.entry ?? owner.path) + '.ts' : paths[0],
    guide: owner ? owner.path + '/README.md' : undefined,
    features: related, notes, modules, checks: checks(related),
    tests: testsForFiles(new Set(paths.map(p => ROOT + '/' + p)), graph.tests),
  };
}

export function contextForChanges(changed: Set<string>, base: string, graph = snapshot(changed)) {
  const paths = [...changed].filter(p => p.startsWith(ROOT + '/')).map(p => p.slice(ROOT.length + 1));
  const modules = paths.filter(p => graph.modules.has(p)).map(p => describe(graph, p));
  const affected = new Set(paths);
  for (const [source, suites] of graph.tests) {
    if ([...suites].some(test => changed.has(test))) affected.add(source.slice(ROOT.length + 1));
  }
  const names = relatedFeatures(affected);
  const notes = new Set<string>();
  const topics = new Set<string>();
  for (const path of affected) {
    const owner = ownerOf(path);
    if (!owner) continue;
    topics.add(subsystemName(owner));
    for (const [name, topic] of Object.entries(owner.topics ?? {})) {
      if (topic.modules.includes(basename(path, '.ts'))) topics.add(name);
    }
    for (const line of notesFor(path)) notes.add(line);
  }
  for (const name of names) notes.add(features[name]!.note);
  const callers = paths.flatMap(path => [...(graph.callers.get(path) ?? [])]);
  return {
    query: 'Changes since merge base with ' + base, root: ROOT, base,
    changed: [...changed], features: [...names, ...topics], notes: [...notes], modules,
    callers: [...new Set(callers)].filter(p => !paths.includes(p)),
    checks: checks(names), tests: changedTests(changed, graph.tests),
  };
}

export type Report = ReturnType<typeof contextFor> | ReturnType<typeof contextForChanges>;
