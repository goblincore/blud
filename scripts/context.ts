// scripts/context.ts
//
// Read local game code, tests and Git state without starting the game.
import { pathToFileURL } from 'node:url';
import { audit, formatAudit } from './context/audit';
import { formatHotspots, hotspots } from './context/hotspots';
import { auditRange } from './context/audit-range';
import { changedFiles } from './context/changed.mjs';
import { contextFor, contextForChanges, listTopics, snapshot, type Graph } from './context/lookup';
import { formatContext, related, type View } from './context/format';
import { findSymbol, search } from './context/search';

const usage = `npm run context -- <topic or source path> [--callers | --deps | --tests]
npm run context -- --search "blood landing on walls"
npm run context -- --symbol createZombieActor
npm run context -- --changed [--base origin/main] [--callers | --deps | --tests]
npm run context -- --hotspots [--all] [--limit N] [--json]
npm run context -- --audit [--base origin/main] [--json]
npm run --silent context -- chainsaw --json
Use --list for topics. Callers are direct importers. Focused views print full lists.`;

export function run(args: string[], graph?: Graph) {
  const json = args.includes('--json');
  const flags = new Set<string>();
  const words: string[] = [];
  let base: string | undefined;
  let limit: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--limit') {
      const count = args[++i];
      if (!count || !/^[1-9]\d*$/.test(count) || !Number.isSafeInteger(Number(count))) {
        throw new Error('Expected a positive integer after --limit');
      }
      limit = Number(count);
    } else if (arg === '--base') {
      base = args[++i];
      if (!base || base.startsWith('-')) throw new Error('Expected a Git ref after --base');
    } else if (arg.startsWith('-')) {
      if (!['--hotspots', '--all', '--audit', '--list', '--help', '-h', '--json', '--changed', '--symbol', '--search', '--tests', '--deps', '--callers'].includes(arg)) {
        throw new Error('Unknown option ' + arg + '. Try --help.');
      }
      flags.add(arg);
    } else words.push(arg);
  }
  let query = words.join(' ').trim();
  const views = (['callers', 'deps', 'tests'] as View[]).filter(v => flags.has('--' + v));
  const modes = ['--hotspots', '--audit', '--changed', '--search', '--symbol', '--list'].filter(m => flags.has(m));
  const mode = modes[0];
  if (flags.has('--help') || flags.has('-h')) return usage;
  if (((limit !== undefined || flags.has('--all')) && mode !== '--hotspots') ||
      modes.length > 1 || views.length > 1 || (base && mode !== '--changed' && mode !== '--audit') ||
      (views.length && mode && mode !== '--changed')) throw new Error('Incompatible options. Try --help.');
  if ((mode === '--hotspots' || mode === '--changed' || mode === '--audit' || mode === '--list') && query) throw new Error('Unexpected query for ' + mode);
  if (mode === '--list' || (!mode && !query && !views.length)) {
    return json ? JSON.stringify(listTopics()) : [usage, '', ...listTopics()].join('\n');
  }
  if (mode === '--hotspots') {
    const report = hotspots(flags.has('--all'), limit ?? 12);
    return json ? JSON.stringify(report, null, 2) : formatHotspots(report);
  }
  if (mode === '--audit') {
    const range = auditRange(base);
    const report = audit(graph ?? snapshot(), range);
    return json ? JSON.stringify(report, null, 2) : formatAudit(report);
  }
  if (!query && mode !== '--changed') throw new Error('Missing query. Try --help.');
  // A description opens the best match in one call. Explicit search lists alternatives.
  if (!mode && query.includes(' ')) {
    graph ??= snapshot();
    const [best] = search(query, graph);
    if (!best) throw new Error('No matches. Try --list.');
    query = best.target;
  }
  if (mode === '--search') {
    const hits = search(query, graph ?? snapshot());
    if (json) return JSON.stringify(hits, null, 2);
    if (!hits.length) return 'No matches. Try --list.';
    return ['Run npm run context -- <target> for details', ...hits.map(h => h.target + ' — ' + h.description)].join('\n');
  }
  if (mode === '--symbol') {
    const matches = findSymbol(query, graph ?? snapshot());
    if (json) return JSON.stringify(matches, null, 2);
    if (!matches.length) return 'No exported declaration found. Try --search.';
    return matches.map(m => m.path + ':' + m.line + '  ' + m.name + ' (' + m.kind + ')').join('\n');
  }
  const info = mode === '--changed'
    ? contextForChanges(changedFiles(base), base ?? 'origin/main', graph)
    : contextFor(query, graph);
  if (views[0]) {
    const paths = related(info, views[0]);
    return json ? JSON.stringify(paths, null, 2) : paths.join('\n');
  }
  return json ? JSON.stringify(info, null, 2) : formatContext(info);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    console.log(run(process.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
