// src/lab/sdf-zombie/webgpu/level-guide.ts
//
// THE PLAYTEST GUIDE's rules (2026-12-30): from where the player stands and what they hold, the shortest way to the exit
// (or to a secret), and the next thing on it: a key, a switch, a line to walk over, or the end. It searches the route
// check's own graph (scripts/levels/doom_route.py guide), so what it shows is what that check believes: a wrong hint is a
// wrong check, which is what a playtest is for. One way of several; never the only one.
//
// Pure: no three.js, no DOM.

import type { Vec3 } from '../types';
import type { GuideDef } from './level-def';

export interface GuideStep {
  /** A key or event to get, 'kill' (a fight holds the way), 'exit' or 'secret'. */
  what: string;
  at: Vec3;
  /** The crossings on the way there, in order; `pad` a teleporter. */
  via: { at: Vec3; pad: boolean }[];
  /** Metres along them. */
  distance: number;
}

interface Node { sector: number; held: bigint; landed: boolean; at: Vec3; cost: number; from: Node | null; pad: boolean; kind: 'way' | 'give'; what: string; needs: readonly string[] }

const gap = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[2] - b[2]);

/** The next step toward an exit, or toward the nearest of `secrets` (sector numbers); null when no way is known. */
export function nextStep(g: GuideDef, sector: number, pos: Vec3, held: ReadonlySet<string>, secrets: readonly number[] | null = null): GuideStep | null {
  const names = [...new Set([...g.ways.flatMap(w => w.needs ? [w.needs] : []), ...g.gives.flatMap(v => v.needs ?? [])])], bit = new Map(names.map((n, i) => [n, 1n << BigInt(i)]));
  const bitOf = (n: string) => bit.get(n) ?? 0n;
  let start = 0n;
  // A fight can always be won: its events count as had, and the walk back below stops at the way they hold shut.
  for (const n of [...held, ...g.kills.filter(k => !g.gives.some(v => v.what === k))]) start |= bitOf(n);
  const waysOf = new Map<number, GuideDef['ways']>(), givesOf = new Map<number, GuideDef['gives']>();
  for (const w of g.ways) waysOf.set(w.from, [...(waysOf.get(w.from) ?? []), w]);
  for (const v of g.gives) givesOf.set(v.sector, [...(givesOf.get(v.sector) ?? []), v]);
  const goals = secrets ? g.secrets.filter(s => secrets.includes(s.sector)) : g.exits;
  const forced = new Set(g.forced);
  // Dijkstra over (sector, what is held, free to walk off a pad), a sorted open list: the graphs are small.
  const open: Node[] = [{ sector, held: start, landed: true, at: pos, cost: 0, from: null, pad: false, kind: 'way', what: '', needs: [] }];
  const closed = new Set<string>();
  const push = (n: Node) => {
    let lo = 0, hi = open.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (open[m]!.cost > n.cost) lo = m + 1; else hi = m; }
    open.splice(lo, 0, n);
  };
  let end: Node | null = null, goal: { at: Vec3; needs?: string } | null = null, best = Infinity;
  while (open.length > 0) {
    const n = open.pop()!;
    if (n.cost >= best) break;
    const key = `${n.sector}|${n.held}|${n.landed}`;
    if (closed.has(key)) continue;
    closed.add(key);
    for (const x of goals) if (x.sector === n.sector && n.cost + gap(n.at, x.at) < best) { best = n.cost + gap(n.at, x.at); end = n; goal = x; }
    for (const v of givesOf.get(n.sector) ?? []) {
      if (bitOf(v.what) && !(n.held & bitOf(v.what)) && (v.needs ?? []).every(x => n.held & bitOf(x))) push({ ...n, held: n.held | bitOf(v.what), at: v.at, cost: n.cost + gap(n.at, v.at), from: n, pad: false, kind: 'give', what: v.what, needs: v.needs ?? [] });
    }
    for (const w of waysOf.get(n.sector) ?? []) {
      if (forced.has(n.sector) && !n.landed && !w.pad) continue;
      if (w.needs && !(n.held & bitOf(w.needs))) continue;
      push({ sector: w.to, held: n.held, landed: !!w.pad || !forced.has(w.to), at: w.at, cost: n.cost + gap(n.at, w.at), from: n, pad: !!w.pad, kind: 'way', what: '', needs: w.needs ? [w.needs] : [] });
    }
  }
  if (!end || !goal) return null;
  const path: Node[] = [];
  for (let n: Node | null = end; n?.from; n = n.from) path.unshift(n);
  const via: GuideStep['via'] = [], isKill = (n: string | undefined) => !!n && g.kills.includes(n) && !held.has(n);
  let from = pos, distance = 0;
  const go = (to: Vec3) => { distance += gap(from, to); from = to; };
  for (const n of path) {
    go(n.at);
    // Dijkstra only detours for what the way ahead needs, or for what lies on it.
    if (n.kind === 'give') { if (path.slice(path.indexOf(n) + 1).some(m => m.needs.includes(n.what))) return { what: isKill(n.what.split('#')[0]) ? 'kill' : n.what, at: n.at, via, distance }; continue; }
    if (n.needs.some(isKill)) return { what: 'kill', at: n.at, via, distance };
    via.push({ at: n.at, pad: n.pad });
  }
  go(goal.at);
  return { what: isKill(goal.needs) ? 'kill' : secrets ? 'secret' : 'exit', at: goal.at, via, distance };
}

/** The line the player reads. */
export function stepText(s: GuideStep, pad: boolean): string {
  const what = s.what.startsWith('key-') ? `GET THE ${s.what.slice(4).toUpperCase()} KEY`
    : s.what.startsWith('switch.') ? 'SHOOT THE SWITCH'
      : s.what.startsWith('line.') ? 'WALK HERE TO OPEN THE WAY'
        : s.what === 'kill' ? 'KILL THEM ALL TO GO ON'
          : s.what === 'secret' ? 'A SECRET' : 'THE EXIT';
  return `${what} · ${Math.round(s.distance)} m${pad ? ' · TAKE THE TELEPORTER' : ''}`;
}
