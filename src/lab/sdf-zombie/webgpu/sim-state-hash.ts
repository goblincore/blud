// src/lab/sdf-zombie/webgpu/sim-state-hash.ts
//
// THE SIM STATE HASH (demo replay, 2026-11-30).
//
// The frame hash (frame-hash.ts / demo-hash.ts) digests GPU buffers: it answers
// "did the renderer draw the same thing", and it carries GPU-side noise of its
// own (see docs/tasks/engineering.md, `sdf-demo-hash`). A replay's first
// question is narrower and CPU-only: "is the SIMULATION in the same state".
// This digests a plain snapshot of it — player pose and vitals, every actor's
// pose, health-ish state and wounds, the gore counts, the sim clock — with
// float BIT patterns, so two runs agree only when they are bit-identical.
//
// `parts` keeps one hash per component next to the total, so a diverging
// replay says WHICH part moved first (player, actor 3, droplets...) rather than
// only that something did.
//
// PURE: no THREE, no DOM. The page builds the snapshot (game-seams-demo-step.ts
// `simState`); this file only hashes it.

export interface SimActorSnap {
  id: number;
  pos: readonly number[];
  yaw: number;
  state: string;
  wounds: number;
  /** Per-wound bit-exact digest input: prim index and radius-ish scalars. */
  woundKey: readonly number[];
  flags: string;
}

export interface SimStateSnap {
  simFrame: number;
  simMs: number;
  player: { pos: readonly number[]; vel: readonly number[]; yaw: number; pitch: number; grounded: boolean };
  health: number;
  weapon: string;
  actors: readonly SimActorSnap[];
  counts: Record<string, number>;
}

export interface SimStateHash {
  hash: string;
  parts: Record<string, string>;
}

const F64 = new Float64Array(1);
const U32 = new Uint32Array(F64.buffer);

/** FNV-1a over 32-bit words. */
class Fnv {
  h = 0x811c9dc5;
  word(w: number): void {
    for (let i = 0; i < 4; i++) {
      this.h ^= (w >>> (i * 8)) & 0xff;
      this.h = Math.imul(this.h, 0x01000193) >>> 0;
    }
  }
  /** A float by its exact bit pattern (as f64 — every JS number is one). */
  num(x: number): void {
    F64[0] = x;
    this.word(U32[0]!);
    this.word(U32[1]!);
  }
  str(s: string): void {
    this.word(s.length);
    for (let i = 0; i < s.length; i++) this.word(s.charCodeAt(i));
  }
  nums(xs: readonly number[]): void {
    this.word(xs.length);
    for (const x of xs) this.num(x);
  }
  hex(): string {
    return this.h.toString(16).padStart(8, '0');
  }
}

function hashOf(fill: (f: Fnv) => void): string {
  const f = new Fnv();
  fill(f);
  return f.hex();
}

/** Digest a snapshot. Same snapshot (bit for bit) -> same hash; any float that
 *  differs in its last bit -> a different hash. */
export function hashSimState(s: SimStateSnap): SimStateHash {
  const parts: Record<string, string> = {};
  parts.clock = hashOf((f) => { f.num(s.simFrame); f.num(s.simMs); });
  parts.player = hashOf((f) => {
    f.nums(s.player.pos); f.nums(s.player.vel); f.num(s.player.yaw); f.num(s.player.pitch);
    f.word(s.player.grounded ? 1 : 0); f.num(s.health); f.str(s.weapon);
  });
  for (const a of s.actors) {
    parts[`actor${a.id}`] = hashOf((f) => {
      f.num(a.id); f.nums(a.pos); f.num(a.yaw); f.str(a.state); f.num(a.wounds); f.nums(a.woundKey); f.str(a.flags);
    });
  }
  const countKeys = Object.keys(s.counts).sort();
  parts.counts = hashOf((f) => { for (const k of countKeys) { f.str(k); f.num(s.counts[k]!); } });
  const total = new Fnv();
  total.word(s.actors.length);
  for (const k of Object.keys(parts)) { total.str(k); total.str(parts[k]!); }
  return { hash: total.hex(), parts };
}

/** The parts of `b` that differ from `a` (added/removed parts count). Sorted,
 *  so a report is stable. */
export function diffSimState(a: SimStateHash, b: SimStateHash): string[] {
  const keys = new Set([...Object.keys(a.parts), ...Object.keys(b.parts)]);
  return [...keys].filter((k) => a.parts[k] !== b.parts[k]).sort();
}

/** The first frame where a replay's state trace departs from the recorded
 *  one; -1 when every replayed frame matches, null when there is nothing
 *  recorded to compare with. */
export function firstDivergence(recorded: unknown, replayed: readonly string[]): number | null {
  if (!Array.isArray(recorded)) return null;
  const n = Math.min(recorded.length, replayed.length);
  for (let i = 0; i < n; i++) if (recorded[i] !== replayed[i]) return i;
  return -1;
}
