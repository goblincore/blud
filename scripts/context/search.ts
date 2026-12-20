// scripts/context/search.ts
//
// Rank feature vocabulary and live source metadata locally. Return exact
// exported names separately so similarly named helpers cannot hide a match.
import { basename } from 'node:path';
import { subsystems } from '../subsystems.mjs';
import { features } from './features';
import type { Graph } from './lookup';

const ignored = new Set('a an and are at can change do does for from how i in is it of on the to what where with'.split(' '));

function words(text: string) {
  return new Set(text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)
    .filter(w => w && !ignored.has(w)).map(w => w.replace(/([^s])s$/, '$1')));
}

export function search(query: string, graph: Graph) {
  const terms = [...words(query)];
  const matches: { target: string; score: number; description: string }[] = [];
  function rank(target: string, keywords: string, description: string, feature = false) {
    const title = words(target);
    const tags = words(keywords);
    const detail = words(description);
    const hits: number[] = terms.map(t => title.has(t) ? 5 : tags.has(t) ? 3 : detail.has(t) ? 1 : 0);
    const count = hits.filter(Boolean).length;
    if (!count) return;
    const score = count * 10 + hits.reduce((sum, n) => sum + n, 0) + (feature ? 4 : 0);
    matches.push({ target, score, description });
  }
  for (const [name, feature] of Object.entries(features)) rank(name, feature.keywords, feature.note, true);
  for (const group of subsystems) {
    rank(basename(group.path), '', group.about, true);
    for (const [name, topic] of Object.entries(group.topics ?? {})) {
      rank(name, topic.modules.join(' '), topic.note, true);
    }
  }
  for (const m of graph.modules.values()) {
    rank(m.path, m.symbols.map(s => s.name).join(' '), m.summary ?? '');
  }
  return matches.sort((a, b) => b.score - a.score || a.target.localeCompare(b.target)).slice(0, 10);
}

export function findSymbol(name: string, graph: Graph) {
  return [...graph.modules.values()].flatMap(m => m.symbols
    .filter(s => s.name === name).map(s => ({ ...s, path: m.path })));
}
