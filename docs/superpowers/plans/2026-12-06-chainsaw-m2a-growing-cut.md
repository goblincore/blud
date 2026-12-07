# Chainsaw Milestone 2a: The Growing Cut — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A held saw opens ONE cut on the body it bites and grows it in place: deeper with time, longer and tilted
with the drag. The body is held and shaken on the bar, bleeds, and takes collapse-meter credit; the player is drawn in.

**Architecture:** A pure module (`saw-cut.ts`) turns the bite's contact samples, kept in the body's frame, into one cut
segment, its plane and its depth. The harness stamps that as an ordinary cut wound (`cut-wound.ts stampCut`) at the
saw's calibre and then REWRITES the same ring slot (`WoundRing.update`, a new actor `regrowWound`) at 30 Hz instead of
stamping again. No WGSL changes: the cut wears the existing cut look.

**Tech Stack:** TypeScript, vitest, three.js WebGPU (harness only), headless-Chrome CDP gate.

**Spec:** [`2026-12-06-chainsaw-design.md`](../specs/2026-12-06-chainsaw-design.md) section 4.

**Milestone 2 is split in two**, as the axe was (part A logic, part B look):

| Part | What | WGSL |
| --- | --- | --- |
| **2a (this plan)** | growing cut, ring update, hold and judder, bleed, meter, pull-in, `sawCut` seam, gate | none |
| 2b (next plan) | the `sawn` flag, splayed lips (crown wall along the cut), `shred`/`pulp` relief, `?saw=plain`, the march golden move, flesh bits, blood on the bar | yes |

---

## Rules for every task

- Work in `/Users/donny/Projects/blud/.claude/worktrees/chainsaw-weapon-impl-d62596`. Run `git` and `npx vitest` from
  that root (vitest's excludes are relative to it).
- **Never run the full suite.** `npx vitest run <path>` for the files you touched, then `npm run typecheck`.
- `Vec3` is `readonly [number, number, number]`, and the repo has `noUncheckedIndexedAccess`: build new tuples, use `!`
  on indexed reads you have proven in range.
- Every new module opens with a header comment (path, what it owns, the spec section). After adding or removing a
  module run `npx tsx scripts/module-index.ts` and commit `docs/architecture/module-index.md` with it.
- Weapon timers take the tick's `dt` (it is `fireDt`: bullet time scales it). No `performance.now()`, no `Math.random()`.
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Never start, use or stop a dev server you did not start. The gate (task 7) starts its own on ports 5247 / 9247.

## File structure

| File | Change | Owns |
| --- | --- | --- |
| `src/lab/sdf-zombie/webgpu/saw-cut.ts` | create | Pure: a bite's samples → segment, plane normal, depth; closing a cut at `CUT.maxLen` |
| `src/lab/sdf-zombie/webgpu/saw-cut.test.ts` | create | its tests |
| `src/lab/sdf-zombie/damage.ts` | modify | `Wound.live`; `pushWound` never evicts a live wound |
| `src/lab/sdf-zombie/webgpu/character-view.ts` | modify | `WoundRing.update(eventId, wound)` |
| `src/lab/sdf-zombie/shared-wounds/torso.ts` | modify | `replace(eventId, wound)` for the bounded rows' fallback list |
| `src/lab/sdf-zombie/webgpu/game-actor.ts` | modify | `regrowWound`, `sawHold` on `ZombieActor` |
| `src/lab/sdf-zombie/webgpu/game-chainsaw.ts` | modify | the grind: stamp, regrow, beats, bleed, `pull()`, `cut()` |
| `src/lab/sdf-zombie/webgpu/game-main.ts`, `game-tick.ts`, `game-seams-fire.ts` | modify | the `bleed` dep, the pull on the move input, the `sawCut` seam |
| `scripts/chainsaw-gate.mjs` | modify | scenarios C, D, H, P; scenario B's "wounds nothing" check goes |
| spec section 10, `docs/dev-notes/2026-12-06-chainsaw/NOTES.md`, `docs/tasks/combat-and-gore.md`, `TASKS.md` | modify | as built |

## Tuning (all in `saw-cut.ts`)

| Name | Value | Meaning |
| --- | --- | --- |
| `SAW_CALIBRE` | `{ kerf: 0.035, lip: 1.1 }` | the slot's half-width at the skin and its lip scale; depth comes from the bite |
| `SAW_CUT.depthRate` | 0.25 m/s | depth gained per second in flesh |
| `SAW_CUT.startDepth` | 0.02 m | a fresh cut's depth |
| `SAW_CUT.startLen` | 0.10 m | a still bite's slot length (the bar is 0.075 m tall) |
| `SAW_CUT.minDrag` | 0.02 m | under this much drag the cut is level |
| `SAW_CUT.cutsPerBite` | 3 | cuts one bite may open |
| `SAW_CUT.regrowSec` | 1/30 s | the rewrite's period |
| `SAW_CUT.beatSec` | 0.1 s | the judder beat: a flinch, a rig shake, a meter credit, a hold |
| `SAW_CUT.judderM` | 0.012 m | the rig shake per beat, along the chain, alternating |
| `SAW_CUT.meterPerSec` | 0.5 | collapse meter per second of bite (before the body's toughness) |
| `SAW_CUT.heavySec` | 0.5 s | into a bite, one beat is a `'blast'` reaction (a stagger; what kills a soft target) |
| `SAW_CUT.heavyGain` | 0.5 | that reaction's gain |
| `SAW_CUT.goutSec` | 0.2 s | the bleed's period while biting |
| `SAW_CUT.pull` | 0.35 | forward move intent added while biting (0..1 of walk speed) |
| `SAW_CUT.pullStop` | 0.45 m | no pull closer than this |

---

### Task 1: `saw-cut.ts`, the bite's cut (pure)

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/saw-cut.ts`
- Test: `src/lab/sdf-zombie/webgpu/saw-cut.test.ts`

Everything here is in the BODY's frame (the harness converts with the body's position and yaw), so a body that turns
or walks under the bar does not smear the cut.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lab/sdf-zombie/webgpu/saw-cut.test.ts
import { describe, expect, it } from 'vitest';
import { CUT } from '../cut-wound';
import type { Vec3 } from '../types';
import { SAW_CUT, biteSeg, growBite, openBite, type SawBite, type SawSample } from './saw-cut';

const BAR: Vec3 = [0, 0, -1];
const at = (x: number, y = 1.2): SawSample => ({ point: [x, y, 0], bar: BAR });
const len = (s: { a: Vec3; b: Vec3 }) => Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]);
const hold = (b: SawBite, sec: number, s: SawSample = at(0)): SawBite => {
  for (let i = 0; i < Math.round(sec * 60); i++) b = growBite(b, s, 1 / 60).bite;
  return b;
};

describe('a still bite', () => {
  it('opens at the start depth and length, level, across the bar', () => {
    const s = biteSeg(openBite(7, at(0)));
    expect(s.depth).toBe(SAW_CUT.startDepth);
    expect(len(s)).toBeCloseTo(SAW_CUT.startLen, 6);
    expect(Math.abs(s.normal[1])).toBeCloseTo(1, 6);       // a level plane
    expect(s.a[1]).toBeCloseTo(1.2, 6);
    expect(s.b[1]).toBeCloseTo(1.2, 6);
    expect(Math.abs(s.b[0] - s.a[0])).toBeCloseTo(SAW_CUT.startLen, 6);   // the slot runs across the bar
    expect(s.view).toEqual(BAR);
  });

  it('deepens at depthRate and stops at CUT.maxDepth', () => {
    const b = hold(openBite(7, at(0)), 0.2);
    expect(b.depth).toBeCloseTo(SAW_CUT.startDepth + SAW_CUT.depthRate * 0.2, 4);
    expect(hold(b, 2).depth).toBe(CUT.maxDepth);
  });

  it('jitter under minDrag stays level and the start length', () => {
    const b = growBite(openBite(7, at(0)), at(0.01, 1.21), 1 / 60).bite;
    const s = biteSeg(b);
    expect(Math.abs(s.normal[1])).toBeCloseTo(1, 6);
    expect(len(s)).toBeCloseTo(SAW_CUT.startLen, 6);
  });
});

describe('a dragged bite', () => {
  it('lengthens along the drag and tilts the plane to hold the drag and the bar', () => {
    const b = growBite(openBite(7, at(0, 1.2)), at(0, 1.4), 1 / 60).bite;   // dragged straight up
    const s = biteSeg(b);
    expect(len(s)).toBeCloseTo(0.2 + SAW_CUT.startLen, 6);
    expect(Math.abs(s.normal[0])).toBeCloseTo(1, 6);       // cross(up, bar): a vertical plane
    const d: Vec3 = [s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]];
    expect(d[0] * s.normal[0] + d[1] * s.normal[1] + d[2] * s.normal[2]).toBeCloseTo(0, 6);
  });

  it('ignores drag along the bar (pushing in is depth, not length)', () => {
    const b = growBite(openBite(7, at(0)), { point: [0, 1.2, -0.1], bar: BAR }, 1 / 60).bite;
    expect(len(biteSeg(b))).toBeCloseTo(SAW_CUT.startLen, 6);
  });

  it('closes the cut at CUT.maxLen and opens the next where it ended, fresh', () => {
    let b = hold(openBite(7, at(0)), 0.3);
    const g = growBite(b, at(CUT.maxLen), 1 / 60);          // drag + startLen > maxLen
    expect(g.closed).toBe(true);
    expect(g.bite.closed).toBe(1);
    expect(g.bite.depth).toBe(SAW_CUT.startDepth);
    expect(g.bite.first).toEqual(at(CUT.maxLen).point);
    b = g.bite;
    expect(len(biteSeg(b))).toBeCloseTo(SAW_CUT.startLen, 6);
  });

  it('the last cut of a bite stops lengthening at CUT.maxLen and keeps deepening', () => {
    let b = openBite(7, at(0));
    for (let i = 1; i < SAW_CUT.cutsPerBite; i++) b = growBite(b, at(i * CUT.maxLen), 1 / 60).bite;
    expect(b.closed).toBe(SAW_CUT.cutsPerBite - 1);
    const d0 = b.depth;
    const g = growBite(b, at(SAW_CUT.cutsPerBite * CUT.maxLen + 1), 1 / 60);
    expect(g.closed).toBe(false);
    expect(len(biteSeg(g.bite))).toBeCloseTo(CUT.maxLen, 6);
    expect(g.bite.depth).toBeGreaterThan(d0);
  });
});
```

- [ ] **Step 2: Run them, see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/saw-cut.test.ts`
Expected: FAIL, cannot resolve `./saw-cut`.

- [ ] **Step 3: Write the module**

```ts
// src/lab/sdf-zombie/webgpu/saw-cut.ts
//
// THE CHAINSAW'S GROWING CUT (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 4; milestone 2a).
// Pure. A bite owns ONE open cut on a body. Each tick in contact the bar's contact point (in the BODY's frame, so a
// body that turns under the bar does not smear it) extends the cut along the drag and deepens it; the blade plane
// holds the drag and the bar, and is level while the saw is held still. Past CUT.maxLen the cut closes and the next
// opens where it ended, at most SAW_CUT.cutsPerBite a bite. game-chainsaw.ts stamps and rewrites the wound.
import { CUT, type CutCalibre } from '../cut-wound';
import type { Vec3 } from '../types';
import { levelNormal } from './saw-contact';

export const SAW_CALIBRE: Omit<CutCalibre, 'depth'> = { kerf: 0.035, lip: 1.1 };

export const SAW_CUT = {
  depthRate: 0.25, startDepth: 0.02, startLen: 0.10, minDrag: 0.02, cutsPerBite: 3,
  regrowSec: 1 / 30,
  beatSec: 0.1, judderM: 0.012, meterPerSec: 0.5, heavySec: 0.5, heavyGain: 0.5, goutSec: 0.2,
  pull: 0.35, pullStop: 0.45,
} as const;

/** One tick's contact, in the body's frame: where the bar meets the flesh and the way the bar points (unit). */
export interface SawSample { point: Vec3; bar: Vec3 }

export interface SawBite {
  actorId: number;
  /** The open cut's first and latest contact points (body frame). */
  first: Vec3; last: Vec3;
  /** The bar's direction at the latest sample (body frame, unit). */
  bar: Vec3;
  /** The open cut's depth (m). */
  depth: number;
  /** Cuts this bite has closed. */
  closed: number;
}

/** The open cut as cut-wound.ts takes it (body frame): the slot's ends, the way it is seen from (along the bar), the
 *  blade plane's normal, and the depth. */
export interface SawSeg { a: Vec3; b: Vec3; view: Vec3; normal: Vec3; depth: number }

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);

/** The drag across the bar: first → last with the part along the bar removed (pushing in is depth, not length). */
function drag(b: SawBite): Vec3 {
  const d = sub(b.last, b.first);
  return sub(d, mul(b.bar, dot(d, b.bar)));
}

export function openBite(actorId: number, s: SawSample): SawBite {
  return { actorId, first: s.point, last: s.point, bar: s.bar, depth: SAW_CUT.startDepth, closed: 0 };
}

/** One tick in contact. `closed`: the open cut reached CUT.maxLen and the returned bite holds a fresh one starting
 *  at this sample (the caller settles the old wound and stamps the new). The last cut a bite may open does not close:
 *  it stops lengthening and keeps deepening. */
export function growBite(b: SawBite, s: SawSample, dt: number): { bite: SawBite; closed: boolean } {
  const next: SawBite = { ...b, last: s.point, bar: s.bar, depth: Math.min(CUT.maxDepth, b.depth + SAW_CUT.depthRate * Math.max(0, dt)) };
  const d = drag(next), l = norm(d), room = CUT.maxLen - SAW_CUT.startLen;
  if (l <= room) return { bite: next, closed: false };
  if (b.closed >= SAW_CUT.cutsPerBite - 1) {
    // The bite's last cut: held at full length along the drag, on the first contact's line.
    return { bite: { ...next, last: add(b.first, mul(d, room / l)) }, closed: false };
  }
  return { bite: { ...openBite(b.actorId, s), closed: b.closed + 1 }, closed: true };
}

export function biteSeg(b: SawBite): SawSeg {
  const d = drag(b), l = norm(d);
  if (l < SAW_CUT.minDrag) {
    // Held still: the level plane through the bar; the slot runs across the bar in it, centred on the latest contact.
    const normal = levelNormal(b.bar);
    const c = cross(normal, b.bar), cl = norm(c);
    const along: Vec3 = cl > 1e-9 ? mul(c, 1 / cl) : [1, 0, 0];
    const h = mul(along, SAW_CUT.startLen / 2);
    return { a: sub(b.last, h), b: add(b.last, h), view: b.bar, normal, depth: b.depth };
  }
  const along = mul(d, 1 / l);
  const n = cross(along, b.bar), nl = norm(n);
  const normal: Vec3 = nl > 1e-9 ? mul(n, 1 / nl) : levelNormal(b.bar);
  // From half a start length before the first contact to half past the drag's end, on the first contact's line.
  const total = Math.min(CUT.maxLen, l + SAW_CUT.startLen);
  const a = sub(b.first, mul(along, SAW_CUT.startLen / 2));
  return { a, b: add(a, mul(along, total)), view: b.bar, normal, depth: b.depth };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/saw-cut.test.ts`
Expected: PASS (8 tests). If "ignores drag along the bar" fails on the level branch's centre, the test is right:
`last` moves along the bar, the slot's length must not.

- [ ] **Step 5: Module index, typecheck, commit**

```bash
npx tsx scripts/module-index.ts
npm run typecheck
git add src/lab/sdf-zombie/webgpu/saw-cut.ts src/lab/sdf-zombie/webgpu/saw-cut.test.ts docs/architecture/module-index.md
git commit -m "feat(chainsaw): the growing cut: a bite's segment, plane and depth (pure)

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 2: a live wound is never evicted; the ring rewrites a wound in place

**Files:**
- Modify: `src/lab/sdf-zombie/damage.ts` (the `Wound` interface near line 60; `pushWound` near line 859)
- Modify: `src/lab/sdf-zombie/webgpu/character-view.ts` (`WoundRing` near line 361, `createWoundRing` near line 426)
- Test: `src/lab/sdf-zombie/damage.test.ts` (the `describe('pushWound'` block near line 325),
  `src/lab/sdf-zombie/webgpu/character-view.test.ts`

Cuts already never merge (`mergeVictim` refuses `shape === 'cut'` on both sides). What is missing is eviction: at the
cap `pushWound` takes the oldest wound that is not a `'keep'` head crater, which during a long bite can be the saw's
own cut.

- [ ] **Step 1: Write the failing tests**

Append inside `describe('pushWound', ...)` in `damage.test.ts` (its local `w(radius)` helper builds a pellet wound on a capsule; reuse it):

```ts
  it('never evicts a live wound: the next oldest goes instead', () => {
    const live = { ...w(0.5), shape: 'cut' as const, live: true };
    // Spread far apart on purpose (local x = 10 i) so nothing is in merge reach and the overflow must evict.
    const rest = Array.from({ length: MAX_WOUNDS - 1 }, (_, i) => ({ ...w(0.01), local: [10 * (i + 1), 0, 0] as [number, number, number] }));
    const out = pushWound([live, ...rest], { ...w(0.01), local: [-50, 0, 0] }, MAX_WOUNDS);
    expect(out).toHaveLength(MAX_WOUNDS);
    expect(out).toContain(live);
    expect(out).not.toContain(rest[0]);
  });
```

Append to `character-view.test.ts` (add `createWoundRing` to its `./character-view` import if it is not there, and a
`Wound` type import from `../damage`):

```ts
describe('WoundRing.update', () => {
  const wound = (radius: number): Wound => ({ primIdx: 0, local: [0, 0, 0], radius, type: 'pellet', ageSec: 0 });

  it('rewrites the wound with that event id in its slot and keeps the id', () => {
    const ring = createWoundRing();
    const a = wound(0.01), b = wound(0.02), c = wound(0.03);
    ring.stampBundle([a, b, c]);
    const next = wound(0.09);
    expect(ring.update(b.eventId!, next)).toBe(true);
    expect(ring.all()).toHaveLength(3);
    expect(ring.all()[1]).toBe(next);
    expect(next.eventId).toBe(b.eventId);
    // The ids it hands out afterwards do not collide.
    const d = wound(0.04);
    ring.stampBundle([d]);
    expect(new Set(ring.all().map(x => x.eventId)).size).toBe(4);
  });

  it('refuses an id that is no longer on the ring', () => {
    const ring = createWoundRing();
    ring.stampBundle([wound(0.01)]);
    expect(ring.update(999, wound(0.05))).toBe(false);
    expect(ring.all()).toHaveLength(1);
  });
});
```

If `wound()` fails to typecheck because `Wound` has another required field, copy the minimal literal the file's other
tests (or `damage.test.ts`'s `w`) already use.

- [ ] **Step 2: Run them, see them fail**

Run: `npx vitest run src/lab/sdf-zombie/damage.test.ts src/lab/sdf-zombie/webgpu/character-view.test.ts`
Expected: FAIL (`live` is not a `Wound` field; `ring.update is not a function`).

- [ ] **Step 3: `Wound.live` and the eviction rule (`damage.ts`)**

In the `Wound` interface, beside `shape?: 'cut'`:

```ts
  /** A weapon is still rewriting this wound in place (the chainsaw's open cut, saw-cut.ts; WoundRing.update): the
   *  ring never picks it as the overflow's victim. Cleared when the bite ends. */
  live?: boolean;
```

In `pushWound`, the overflow loop's victim choice:

```ts
    const i = out.findIndex(x => x.headSlot !== 'keep' && !x.live);
```

(The line was `out.findIndex(x => x.headSlot !== 'keep')`. The `victim = i < 0 ? 0 : i` fallback stays.) Add one
sentence to `pushWound`'s doc comment: `A live wound (Wound.live) is never the victim.`

- [ ] **Step 4: `WoundRing.update` (`character-view.ts`)**

In the `WoundRing` interface, after `stampBundle`:

```ts
  /** Rewrite the wound whose event id is `eventId`, in its slot (the chainsaw's growing cut, saw-cut.ts): `wound`
   *  takes that id. False when no such wound is on the ring any more (evicted, merged away, baked, or the ring was
   *  rebuilt): the caller stamps afresh. No stamp-time record is kept for it. */
  update(eventId: number, wound: Wound): boolean;
```

In `createWoundRing`'s returned object, after `stampBundle`:

```ts
    update(eventId, wound) {
      const i = wounds.findIndex(w => w.eventId === eventId);
      if (i < 0) return false;
      wound.eventId = eventId;
      wounds = wounds.map((w, j) => (j === i ? wound : w));
      return true;
    },
```

- [ ] **Step 5: Run the tests and the pins beside them**

Run: `npx vitest run src/lab/sdf-zombie/damage.test.ts src/lab/sdf-zombie/webgpu/character-view.test.ts`
Expected: PASS.

Run: `grep -rln "WoundRing\b" src --include="*.ts" | xargs grep -ln "stampBundle" ` and for every file listed that
builds its OWN object of type `WoundRing` (a fake), add `update: () => false`. `npm run typecheck` names any you miss.

- [ ] **Step 6: Commit**

```bash
npm run typecheck
git add -A src/lab/sdf-zombie
git commit -m "feat(wounds): a live wound is never evicted; the ring rewrites one in place

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 3: the actor's `regrowWound` and `sawHold`

**Files:**
- Modify: `src/lab/sdf-zombie/shared-wounds/torso.ts` (the object `createTorsoWounds` returns, near line 51)
- Modify: `src/lab/sdf-zombie/webgpu/game-actor.ts` (the `ZombieActor` interface near line 652; the implementation
  beside `blast` near line 2823; the returned object near line 3380)
- Test: `src/lab/sdf-zombie/shared-wounds/torso.test.ts` (it exists: append, and reuse its imports),
  `src/lab/sdf-zombie/webgpu/game-actor-contact.test.ts` (it already builds an actor and calls `blast`; reuse its
  actor factory)

This answers the spec's open question 1. A body with bounded wound rows (`opts.boundedWounds`) draws from
`torsoWounds`, not the ring: a torso wound there feeds a REGION preset (so a regrown torso cut changes nothing it
draws, as an axe cut does not today), and every other wound is a COPY on its `fallback` list. That copy must be
swapped when the ring's wound is rewritten or the limb cut on such a body would stay at its first depth.

- [ ] **Step 1: Write the failing tests**

Appended to `torso.test.ts` (drop any import the file already has):

```ts
import { describe, expect, it } from 'vitest';
import { createTorsoWounds } from './torso';
import type { Wound } from '../damage';
import type { BuildResult } from '../types';

describe('createTorsoWounds.replace', () => {
  // A prim that is not the torso: the wound goes to the fallback list.
  const rest = { prims: [{ limb: 'armL' }], clusters: [] } as unknown as BuildResult;
  const w = (radius: number, eventId: number): Wound => ({ primIdx: 0, local: [0, 0, 0], radius, type: 'pellet', ageSec: 0, eventId });

  it('swaps the fallback copy with that event id and leaves the rest', () => {
    const t = createTorsoWounds(8);
    t.record(w(0.01, 1), rest, false);
    t.record(w(0.02, 2), rest, false);
    expect(t.replace(2, w(0.09, 2))).toBe(true);
    expect(t.replace(5, w(0.5, 5))).toBe(false);
    const radii = t.visual(rest).map(v => v.radius);
    expect(radii).toContain(0.09);
    expect(radii).not.toContain(0.02);
    expect(radii).toContain(0.01);
  });
});
```

(`record(w, rest, false)` is the existing `allowPreset = false` path, which always uses the fallback list, so the test
does not depend on `alive()`'s reading of the stub body. If `visual()` filters the stub's wounds out, read
`torso.ts`'s `visual` and give `rest` what its `alive()` check needs: a cluster for the limb with `alive: true`.)

Actor test, appended to `game-actor-contact.test.ts`, using that file's own actor factory (called `makeActor`
below: use the file's name for it):

```ts
describe('regrowWound', () => {
  it('rewrites a ring wound in place and marks the body damaged', () => {
    const a = makeActor();
    const first: Wound = { primIdx: 0, local: [0, 0, 0], radius: 0.05, type: 'pellet', ageSec: 0, shape: 'cut', cutDir: [1, 0, 0], carveDepth: 0.02, severRadius: 0 };
    a.blast({ wounds: [first], meterCredit: 0, impulse: null, reaction: 'none' });
    const n = a.wounds().length, rev = a.damageRevision();
    expect(a.regrowWound!(first.eventId!, { ...first, carveDepth: 0.09 })).toBe(true);
    expect(a.wounds()).toHaveLength(n);
    expect(a.wounds().find(w => w.eventId === first.eventId)?.carveDepth).toBe(0.09);
    expect(a.damageRevision()).toBeGreaterThan(rev);
    expect(a.regrowWound!(9999, first)).toBe(false);
  });
});
```

- [ ] **Step 2: Run them, see them fail**

Run: `npx vitest run src/lab/sdf-zombie/shared-wounds/torso.test.ts src/lab/sdf-zombie/webgpu/game-actor-contact.test.ts`
Expected: FAIL (`replace` / `regrowWound` are not functions).

- [ ] **Step 3: `replace` in `torso.ts`**

In the returned object, after `record`:

```ts
    /** The fallback copy of the wound with this event id, swapped for `w` (the chainsaw's growing cut:
     *  WoundRing.update). False when it is not on the fallback list (a torso wound feeding a region preset, or one
     *  that has fallen off the list): nothing drawn changes. */
    replace(eventId: number, w: Wound): boolean {
      const i = fallback.findIndex(x => x.eventId === eventId);
      if (i < 0) return false;
      fallback = fallback.map((x, j) => (j === i ? { ...w, eventId } : x));
      return true;
    },
```

- [ ] **Step 4: the actor**

In the `ZombieActor` interface, after `blast(effect: ActorBlastEffect): void;`:

```ts
  /** Rewrite the ring wound with this event id in place (the chainsaw's growing cut, saw-cut.ts): no reaction, no
   *  meter, no sever check; the wound rows are uploaded. False when that wound is no longer on the ring (or the body
   *  is melting): the caller stamps a new one. Optional: a fake without it always stamps anew. */
  regrowWound?(eventId: number, wound: Wound): boolean;
  /** The body on the bar: the mind's stagger hold, renewed (the saw calls it every beat, so the body neither walks
   *  nor swings while it is being cut). Optional: a fake without it is not held. */
  sawHold?(): void;
```

Beside `blast` (after its closing brace):

```ts
  function regrowWound(eventId: number, wound: Wound): boolean {
    if (melt || !woundRing.update(eventId, wound)) return false;
    damageRevision++; bakePaused = false;
    torsoWounds?.replace(eventId, wound);
    refreshWounds();
    return true;
  }
  /** Only a body still on its feet: a dying or collapsed one has no walk to stop. */
  function sawHold(): void {
    if (melt || doomed || softKilled || dyingT > 0 || state.collapse.phase !== 'standing') return;
    mind.stagger(soldierDamage ? soldierStaggerDuration('medium') : undefined);
  }
```

(The guard is `bodyKnock`'s, near line 1866, minus its speed and cooldown terms.) In the returned object, beside
`blast,`: add `regrowWound, sawHold,`.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/shared-wounds/torso.test.ts src/lab/sdf-zombie/webgpu/game-actor-contact.test.ts src/lab/sdf-zombie/webgpu/character-view.test.ts`
Expected: PASS.

Run: `npx vitest run scripts/game-context-coverage.test.ts`
Expected: PASS (this task adds no `main()`-scope binding; the run proves it).

- [ ] **Step 6: Commit**

```bash
npm run typecheck
git add -A src/lab/sdf-zombie
git commit -m "feat(actor): regrowWound rewrites a ring wound in place; sawHold renews the stagger hold

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 4: the harness grinds: stamp once, regrow, close and continue

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-chainsaw.ts`
- Test: `src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`

The test stubs `../cut-wound` so the harness's own logic is what is tested (when it stamps, when it regrows, with
what segment and depth); `stampCut` against a real body is the gate's job (task 7).

- [ ] **Step 1: Extend the fixture and write the failing tests**

At the top of `game-chainsaw.test.ts`, after the imports:

```ts
import { CUT, type CutCalibre, type CutSeg } from '../cut-wound';
import { SAW_CALIBRE, SAW_CUT } from './saw-cut';
import type { Wound } from '../damage';

// stampCut and unwarpCutSeg need a real body's field: stubbed, so the wound records what the harness asked for.
vi.mock('../cut-wound', async (orig) => ({
  ...(await orig<typeof import('../cut-wound')>()),
  unwarpCutSeg: (_body: unknown, seg: CutSeg) => ({ seg, field: () => 1, hit: seg.a, piece: 0 }),
  stampCut: (_prims: unknown, seg: CutSeg, calibre: CutCalibre): Wound => ({
    primIdx: 0, local: [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2, (seg.a[2] + seg.b[2]) / 2],
    radius: Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]) / 2,
    type: 'pellet', ageSec: 0, shape: 'cut', carveDepth: calibre.depth, kerf: calibre.kerf, severRadius: 0,
  }),
}));
```

In `fixture()`: build a stub actor, put it in `ctx.world.actors`, and add the `bleed` dep.

```ts
  let nextId = 1;
  const ring: Wound[] = [];
  const actor = {
    id: 7,
    at: { pos: [0, 0, -0.5] as Vec3, yaw: 0 },
    pose() { return this.at; },
    posed: () => ({ prims: [] }),
    blast: vi.fn((e: { wounds: readonly Wound[] }) => { for (const w of e.wounds) { w.eventId = nextId++; ring.push(w); } }),
    regrowWound: vi.fn((id: number, w: Wound) => {
      const i = ring.findIndex(x => x.eventId === id);
      if (i < 0) return false;
      w.eventId = id; ring[i] = w; return true;
    }),
    sawHold: vi.fn(),
    rigImpulse: vi.fn(),
  };
  // (in the ctx literal) world: { actors: [actor], loop: null as unknown, sequence: ... }
  const bleed = vi.fn();
  const deps: ChainsawDeps = { eye: () => view.eye, aimDir: () => view.aim, traceMelee, bleed };
  // (returned) return { ctx, saw, body, view, traceMelee, ticks, actor, ring, bleed };
```

Then the tests:

```ts
/** Ticks until the saw is at full rev and in the flesh. */
const REV = Math.ceil(SAW_POSE.revUpSec * 60) + 2;
const stamps = (f: ReturnType<typeof fixture>) => f.actor.blast.mock.calls.filter(c => c[0].wounds.length > 0);

describe('chainsaw harness: the growing cut', () => {
  it('a held bite stamps ONE cut at the saw calibre and regrows it deeper, never stamping again', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    expect(stamps(f)).toHaveLength(1);
    const first = f.ring[0]!;
    expect(first.kerf).toBe(SAW_CALIBRE.kerf);
    expect(first.live).toBe(true);
    const d0 = f.ring[0]!.carveDepth!;
    f.ticks(30);
    expect(stamps(f)).toHaveLength(1);
    expect(f.ring).toHaveLength(1);
    expect(f.actor.regrowWound.mock.calls.length).toBeGreaterThanOrEqual(10);   // 30 Hz over 0.5 s, less the tick slack
    expect(f.actor.regrowWound.mock.calls.length).toBeLessThanOrEqual(16);
    expect(f.ring[0]!.carveDepth!).toBeGreaterThan(d0 + 0.08);
    expect(f.saw.debug().cut).toMatchObject({ actorId: 7, eventId: first.eventId, cuts: 1 });
  });

  it('the cut is in the body frame: a body that turns under a still bar keeps a start-length cut', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.actor.at = { pos: [0, 0, -0.5], yaw: 0.6 };
    f.ticks(10);
    // The contact point is on the body's axis here, so the turn drags nothing.
    expect(f.ring[0]!.radius * 2).toBeCloseTo(SAW_CUT.startLen, 3);
  });

  it('dragging the aim lengthens the cut', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.view.aim = [0.2, 0, -0.98];
    f.ticks(6);
    expect(f.ring[0]!.radius * 2).toBeGreaterThan(SAW_CUT.startLen + 0.05);
    expect(stamps(f)).toHaveLength(1);
  });

  it('past CUT.maxLen the cut closes (no longer live) and a second is stamped', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.view.eye = [CUT.maxLen, 1.6, 0];          // the whole view slides sideways: a long drag
    f.ticks(4);
    expect(stamps(f)).toHaveLength(2);
    expect(f.ring[0]!.live).toBe(false);
    expect(f.ring[1]!.live).toBe(true);
    expect(f.saw.debug().cut?.cuts).toBe(2);
  });

  it('letting go settles the cut: it is no longer live, and the saw holds none', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 6);
    f.saw.release();
    f.ticks(Math.ceil(SAW.biteGrace * 60) + 3);
    expect(f.ring[0]!.live).toBe(false);
    expect(f.saw.debug().cut).toBeNull();
  });

  it('a cut the ring lost is stamped anew, within the bite cap', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.ring.length = 0;                          // evicted behind the saw's back
    f.ticks(120);
    expect(stamps(f).length).toBeGreaterThanOrEqual(2);
    f.ring.length = 0; f.ticks(10); f.ring.length = 0; f.ticks(10); f.ring.length = 0; f.ticks(10);
    expect(stamps(f).length).toBeLessThanOrEqual(SAW_CUT.cutsPerBite);
  });

  it('a contact on an actor that is not in the world wounds nothing', () => {
    const f = fixture();
    f.ctx.world.actors.length = 0;
    f.saw.press();
    f.ticks(REV + 10);
    expect(f.saw.debug().contact?.actorId).toBe(7);
    expect(f.saw.debug().cut).toBeNull();
  });
});
```

- [ ] **Step 2: Run them, see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`
Expected: the new block FAILS (`bleed` is not in `ChainsawDeps`; `debug().cut` is undefined); the old tests pass.

- [ ] **Step 3: Implement the grind**

Header comment: replace the sentence `THIS MILESTONE WOUNDS NOTHING: the contact is reported (debug, telemetry) and
drives the bite shake.` with:

```ts
// MILESTONE 2a, THE GROWING CUT (saw-cut.ts): a bite stamps ONE cut wound at the saw's calibre (cut-wound.ts stampCut)
// and rewrites it in place at SAW_CUT.regrowSec (ZombieActor.regrowWound) as the bar drags and sinks: a held saw costs
// one wound, not one a tick. The bite's samples are kept in the BODY's frame. The cut wears the existing cut look; the
// sawn look is milestone 2b.
```

Imports:

```ts
import { rotateYaw } from '../gait';
import { stampCut, unwarpCutSeg, type CutSeg } from '../cut-wound';
import type { Wound } from '../damage';
import type { ZombieActor } from './game-actor';
import { SAW_CALIBRE, SAW_CUT, biteSeg, growBite, openBite, type SawBite, type SawSample } from './saw-cut';
```

`ChainsawDeps` gains:

```ts
  /** Blood for a saw cut at the bar's contact: `incoming` is the way the chain runs there (game-bleed registerCutBleed). */
  bleed(a: ZombieActor, wound: Wound, point: Vec3, incoming: Vec3): void;
```

`ChainsawDebug` gains:

```ts
  /** The bite's open cut: whose, the ring wound's event id (-1: none on the ring), its depth and length (m), the
   *  blade plane's normal (world) and the cuts this bite has stamped. Null with no bite on a body in the world. */
  cut: { actorId: number; eventId: number; depth: number; len: number; normal: Vec3; cuts: number } | null;
  /** Cut wounds the saw has stamped since boot. */
  cutsTotal: number;
```

State, beside `let contact`:

```ts
  let bite: SawBite | null = null;
  /** The open cut's wound as last written, and its event id on the ring (-1: not stamped, or lost). */
  let cutWound: Wound | null = null, cutId = -1;
  let biteCuts = 0, cutsTotal = 0, sinceRegrow = 0;
  let cutNormal: Vec3 = [0, 1, 0];
```

Helpers, above the returned object:

```ts
  const actorOf = (id: number): ZombieActor | undefined => ctx.world.actors.find(x => x.id === id);

  /** The open cut is done growing: its wound is no longer live (the ring may evict it like any cut). */
  function settleCut(a: ZombieActor | undefined): void {
    if (a && cutWound && cutId >= 0) a.regrowWound?.(cutId, { ...cutWound, live: false });
    cutWound = null; cutId = -1;
  }
  function endBite(): void {
    if (bite) settleCut(actorOf(bite.actorId));
    bite = null; biteCuts = 0; sinceRegrow = 0;
  }
  /** Stamp the open cut from the bite, or rewrite it in place. World space at the body's CURRENT pose. */
  function writeCut(a: ZombieActor, c: SawContact): void {
    const { pos, yaw } = a.pose();
    const s = biteSeg(bite!);
    const toWorld = (p: Vec3): Vec3 => { const r = rotateYaw(p, yaw); return [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]]; };
    const seg: CutSeg = { a: toWorld(s.a), b: toWorld(s.b), view: rotateYaw(s.view, yaw) };
    cutNormal = rotateYaw(s.normal, yaw);
    const posed = a.posed();
    const u = unwarpCutSeg(posed, seg);
    const w = stampCut(posed.prims, u.seg, { ...SAW_CALIBRE, depth: s.depth }, yaw, u.field);
    w.live = true;
    if (cutId >= 0 && a.regrowWound?.(cutId, w)) { cutWound = w; return; }
    // Not on the ring (a fresh cut, or the ring lost it): stamp, inside the bite's cap.
    if (biteCuts >= SAW_CUT.cutsPerBite) { cutWound = null; cutId = -1; return; }
    a.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'none' });
    cutWound = w; cutId = w.eventId ?? -1;
    biteCuts++; cutsTotal++;
    deps.bleed(a, w, c.point, c.chain);
    ctx.telemetry.telemetry.event('saw-cut', { actor: a.id, cuts: biteCuts });
  }
  function grind(a: ZombieActor, c: SawContact, dt: number): void {
    const { pos, yaw } = a.pose();
    const sample: SawSample = {
      point: rotateYaw([c.point[0] - pos[0], c.point[1] - pos[1], c.point[2] - pos[2]], -yaw),
      bar: rotateYaw(c.bar, -yaw),
    };
    let fresh = false;
    if (!bite || bite.actorId !== a.id) { endBite(); bite = openBite(a.id, sample); fresh = true; }
    else {
      const g = growBite(bite, sample, dt);
      if (g.closed) { settleCut(a); fresh = true; }
      bite = g.bite;
    }
    sinceRegrow += dt;
    if (fresh || sinceRegrow >= SAW_CUT.regrowSec) { sinceRegrow = 0; writeCut(a, c); }
  }
```

`tick`: pass the bite's plane to the contact (so the chain direction follows the fitted plane), and grind:

```ts
    tick(dt) {
      if (!armed()) release();
      const next = held ? sawContact(deps.eye(), deps.aimDir(), state.rev, deps.traceMelee, bite ? cutNormal : undefined) : null;
      sinceContact = next ? 0 : sinceContact + dt;
      if (next && next.actorId !== biteActor) {
        biteActor = next.actorId;
        bites++;
        ctx.telemetry.telemetry.event('saw-bite', { actor: next.actorId });
      } else if (!next && sinceContact > SAW.biteGrace) {
        biteActor = -1;
      }
      contact = next;
      const a = next ? actorOf(next.actorId) : undefined;
      if (a && next) grind(a, next, dt);
      else if (bite && (next || sinceContact > SAW.biteGrace)) endBite();   // another body's contact with no actor, or the grace ran out
      state = stepSaw(state, { held, biting: contact !== null }, dt);
      chainU += chainSpeed(state) * dt / SAW_LOOK.chainPitch;
    },
```

`debug()` gains, inside the returned literal:

```ts
        cut: bite ? (() => { const s = biteSeg(bite!); return {
          actorId: bite!.actorId, eventId: cutId, depth: s.depth,
          len: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]), normal: cutNormal, cuts: biteCuts,
        }; })() : null,
        cutsTotal,
```

`dispose()`: add `endBite();` as its first line.

Check `sawContact`'s fifth parameter in `saw-contact.ts`: it is `planeNormal?: Vec3` and must be perpendicular-ised
against the bar there already; if it is used raw, the bite's `cutNormal` is perpendicular to the bar by construction
(`cross(along, bar)` / `levelNormal(bar)`), so nothing to add.

- [ ] **Step 4: Fix the one old test the wiring breaks**

`game-main.ts` no longer typechecks (the `bleed` dep is missing). Add it now so the tree builds; task 6 does the rest
of the wiring:

```ts
  ctx.weapon.chainsaw = createChainsawHarness(ctx, {
    eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir), traceMelee: withCtx(ctx, traceMeleeHitFrom),
    // A saw cut's blood: the cut's own gouts along the slot (registerCutBleed), thrown the way the chain runs.
    bleed: (a, w, point, incoming) => registerCutBleed(ctx, a, w, 'slug', { point, incoming }),
  });
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts src/lab/sdf-zombie/webgpu/saw-contact.test.ts`
Expected: PASS, old and new.

If "a cut the ring lost" stamps more than `cutsPerBite`: `biteCuts` must only reset in `endBite`, never in
`settleCut`.

- [ ] **Step 6: Commit**

```bash
npm run typecheck
git add -A src/lab/sdf-zombie
git commit -m "feat(chainsaw): the bite stamps one cut and regrows it in place

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 5: the body on the bar: beats, bleed, meter, and the pull

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-chainsaw.ts`
- Test: `src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`

Every `SAW_CUT.beatSec` of a live bite: the body flinches (`a.blast` with no wounds, a meter credit and
`reaction: 'flinch'`), its rig is shaken along the chain, alternating (`a.rigImpulse`), and its stagger hold is
renewed (`a.sawHold`). Once per bite, the first beat past `SAW_CUT.heavySec` is a `'blast'` reaction instead: the one
that staggers a soldier and can start a soft target's death (`blast()` only does that for `reaction: 'blast'` with a
positive credit). Every `SAW_CUT.goutSec` the open cut bleeds again. `pull()` reports the forward intent game-tick
adds to the player's move.

- [ ] **Step 1: Write the failing tests**

```ts
describe('chainsaw harness: the body on the bar', () => {
  const beats = (f: ReturnType<typeof fixture>) => f.actor.blast.mock.calls.map(c => c[0]).filter(e => e.wounds.length === 0);

  it('beats at beatSec: a flinch with meter credit, a rig shake that alternates, and the hold renewed', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.ticks(Math.round(0.35 * 60));
    const b = beats(f);
    expect(b.length).toBeGreaterThanOrEqual(3);
    expect(b.length).toBeLessThanOrEqual(4);
    expect(b[0]).toMatchObject({ reaction: 'flinch' });
    expect(b[0]!.meterCredit).toBeCloseTo(SAW_CUT.meterPerSec * SAW_CUT.beatSec, 6);
    expect(b[0]!.impulse.at).toEqual(f.saw.debug().contact!.point);
    expect(f.actor.sawHold.mock.calls.length).toBe(b.length);
    const shakes = f.actor.rigImpulse.mock.calls.map(c => c[1] as Vec3);
    expect(shakes.length).toBe(b.length);
    expect(Math.hypot(...shakes[0]!)).toBeCloseTo(SAW_CUT.judderM, 6);
    expect(shakes[0]![0] * shakes[1]![0] + shakes[0]![1] * shakes[1]![1] + shakes[0]![2] * shakes[1]![2]).toBeLessThan(0);
  });

  it('one beat a bite is heavy: a blast reaction, once', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2 + Math.round(1.5 * 60));
    const heavy = beats(f).filter(e => e.reaction === 'blast');
    expect(heavy).toHaveLength(1);
    expect(heavy[0]).toMatchObject({ gain: SAW_CUT.heavyGain });
  });

  it('bleeds on the stamp and again every goutSec', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    expect(f.bleed).toHaveBeenCalledTimes(1);
    f.ticks(Math.round(0.5 * 60));
    expect(f.bleed.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(f.bleed.mock.calls.length).toBeLessThanOrEqual(4);
    expect(f.bleed.mock.calls.at(-1)![1]).toBe(f.ring[0]);     // the wound as it stands now
  });

  it('no beats without a bite, and none once it is let go', () => {
    const f = fixture();
    f.body.on = false;
    f.saw.press();
    f.ticks(60);
    expect(f.actor.blast).not.toHaveBeenCalled();
    f.body.on = true;
    f.ticks(20);
    f.saw.release();
    f.ticks(30);
    const n = f.actor.blast.mock.calls.length;
    f.ticks(60);
    expect(f.actor.blast.mock.calls.length).toBe(n);
  });

  it('pulls the player in while biting from further than pullStop, and not otherwise', () => {
    const f = fixture();
    expect(f.saw.pull()).toBe(0);
    f.body.d = 0.7;
    f.saw.press();
    f.ticks(REV + 20);
    expect(f.saw.pull()).toBeCloseTo(SAW_CUT.pull, 2);
    f.body.d = SAW_CUT.pullStop - 0.05;
    f.ticks(2);
    expect(f.saw.pull()).toBe(0);
    f.saw.release();
    f.ticks(2);
    expect(f.saw.pull()).toBe(0);
  });
});
```

- [ ] **Step 2: Run them, see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`
Expected: the new block FAILS (`pull` is not a function; no beats).

- [ ] **Step 3: Implement**

`ChainsawHarness` gains:

```ts
  /** The forward move intent the bite adds to the player's (0..1 of walk speed; game-tick): SAW_CUT.pull times how
   *  far the bar is in the flesh, while a body further than SAW_CUT.pullStop is being cut. */
  pull(): number;
```

State: `let biteSec = 0, sinceBeat = 0, sinceGout = 0, beatSign = 1, heavyDone = false;`. In `endBite()` reset them:
`biteSec = 0; sinceBeat = 0; sinceGout = 0; beatSign = 1; heavyDone = false;`.

After `grind`:

```ts
  /** The body on the bar (SAW_CUT.beatSec): flinch, shake, hold, meter; and the open cut's bleed (SAW_CUT.goutSec). */
  function beat(a: ZombieActor, c: SawContact, dt: number): void {
    biteSec += dt; sinceBeat += dt; sinceGout += dt;
    if (sinceBeat >= SAW_CUT.beatSec) {
      sinceBeat -= SAW_CUT.beatSec;
      const heavy = !heavyDone && biteSec >= SAW_CUT.heavySec;
      if (heavy) heavyDone = true;
      a.blast({
        wounds: [], meterCredit: SAW_CUT.meterPerSec * SAW_CUT.beatSec,
        impulse: { at: c.point, vel: c.chain },
        reaction: heavy ? 'blast' : 'flinch',
        ...(heavy ? { gain: SAW_CUT.heavyGain } : {}),
      });
      a.rigImpulse(c.point, [c.chain[0] * SAW_CUT.judderM * beatSign, c.chain[1] * SAW_CUT.judderM * beatSign, c.chain[2] * SAW_CUT.judderM * beatSign]);
      beatSign = -beatSign;
      a.sawHold?.();
    }
    if (sinceGout >= SAW_CUT.goutSec && cutWound) {
      sinceGout -= SAW_CUT.goutSec;
      deps.bleed(a, cutWound, c.point, c.chain);
    }
  }
```

In `tick`, the line `if (a && next) grind(a, next, dt);` becomes `if (a && next) { grind(a, next, dt); beat(a, next, dt); }`.

In the returned object:

```ts
    pull: () => (bite && contact && contact.dist > SAW_CUT.pullStop ? SAW_CUT.pull * state.bite : 0),
```

`ChainsawDebug` gains `biteSec: number;` and `debug()` returns it.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`
Expected: PASS. The task 4 tests filter `blast` calls by `wounds.length > 0` (`stamps`), so the beats do not disturb
them.

- [ ] **Step 5: Commit**

```bash
npm run typecheck
git add -A src/lab/sdf-zombie
git commit -m "feat(chainsaw): the body on the bar: beats, hold, meter, bleed, and the pull

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 6: wiring: the pull on the move input, the `sawCut` seam

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-chainsaw.ts` (`cut`)
- Modify: `src/lab/sdf-zombie/webgpu/game-tick.ts` (just above the `stepPlayer` call, near line 279)
- Modify: `src/lab/sdf-zombie/webgpu/game-seams-fire.ts` (beside `sawRelease`)
- Test: `src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`

The pull goes in as MOVE INTENT, not as a velocity: the player's own step then collides it with walls and with the
body's box (the body is a soft obstacle in `stepPlayer`), and it is derived from sim state, so a replay reproduces it.
The saw ticks after the player steps, so the pull acts one frame late; that is deterministic.

- [ ] **Step 1: The failing test for `cut`**

```ts
describe('chainsaw harness: the sawCut seam', () => {
  it('stamps one settled saw-calibre cut along a segment and bleeds it', () => {
    const f = fixture();
    expect(f.saw.cut(7, [-0.1, 1.2, -0.4], [0.1, 1.2, -0.4], [0, 0, -1], 0.09)).toBe(1);
    expect(f.ring).toHaveLength(1);
    expect(f.ring[0]).toMatchObject({ kerf: SAW_CALIBRE.kerf, carveDepth: 0.09 });
    expect(f.ring[0]!.live).toBeUndefined();
    expect(f.bleed).toHaveBeenCalledTimes(1);
    expect(f.saw.cut(99, [0, 0, 0], [1, 0, 0], [0, 0, -1])).toBe(0);
  });
});
```

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts` — expected FAIL (`cut` is not a function).

- [ ] **Step 2: `cut` on the harness**

Interface:

```ts
  /** Seam (gates, tuning): one settled saw cut on `actorId` along a→b (world), seen along `view`, `depth` m deep
   *  (default 0.08). Returns the wounds stamped (0: no such actor). */
  cut(actorId: number, a: Vec3, b: Vec3, view: Vec3, depth?: number): number;
```

Implementation:

```ts
    cut(actorId, a, b, view, depth = 0.08) {
      const actor = actorOf(actorId);
      if (!actor) return 0;
      const posed = actor.posed();
      const u = unwarpCutSeg(posed, { a, b, view });
      const w = stampCut(posed.prims, u.seg, { ...SAW_CALIBRE, depth }, actor.pose().yaw, u.field);
      actor.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'flinch' });
      cutsTotal++;
      deps.bleed(actor, w, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], view);
      return 1;
    },
```

- [ ] **Step 3: The seam (`game-seams-fire.ts`)**

After `sawRelease`:

```ts
    /** One settled saw cut on actor `id` along a→b (world), seen along `view`, `depth` m deep (default 0.08). */
    sawCut: (id: number, a: Vec3, b: Vec3, view: Vec3, depth?: number) => ctx.weapon.chainsaw?.cut(id, a, b, view, depth) ?? 0,
```

(`Vec3` is already imported there for the rod's `rodCut`; if not, `import type { Vec3 } from '../types';`.)

- [ ] **Step 4: The pull (`game-tick.ts`)**

Directly below `if (loopBlocksInput(ctx)) input = { x: 0, z: 0, jump: false };   // dead or done`:

```ts
  // THE CHAINSAW'S PULL (game-chainsaw.ts pull(), saw-cut.ts SAW_CUT.pull): a biting saw draws the player in, as
  // forward MOVE INTENT, so the step below collides it like a walk (walls, the body's own box). From last tick's bite.
  const sawPull = ctx.weapon.chainsaw?.pull() ?? 0;
  if (sawPull > 0) input = { ...input, z: Math.min(1, input.z + sawPull) };
```

(`input.z` positive is forward: `stepPlayer` builds `wishX = sy * input.z + ...`, forward = `[sin yaw, 0, -cos yaw]`.
The `loopBlocksInput` line above already zeroes input for a dead player, and a blocked loop releases the saw, so no
second guard is needed.)

- [ ] **Step 5: Run and commit**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts scripts/game-context-coverage.test.ts`
Expected: PASS.

```bash
npm run typecheck
npm run test:changed
git add -A src/lab/sdf-zombie
git commit -m "feat(chainsaw): the pull as move intent, and the sawCut seam

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

`npm run test:changed` runs the tests beside every file this branch changed. Two pins sit OUTSIDE it and read wound
plumbing; run them by hand now:

Run: `npx vitest run src/lab/sdf-zombie/webgpu/torn-lips.test.ts src/lab/sdf-zombie/webgpu/bone-exposure-yaw.test.ts`
Expected: PASS (this plan adds no wound flag and no `setWounds` argument). If the paths differ:
`find src -name "torn-lips.test.ts" -o -name "bone-exposure-yaw.test.ts"`.

---

### Task 7: the gate: scenarios C, D, H, P

**Files:**
- Modify: `scripts/chainsaw-gate.mjs`

Read the file first: it has `evaluate`, `check`, `woundsOf`, `torsoOf`, `eye`, an `ONLY` filter and scenarios R, V, B,
X. Scenario B aims the saw at a zombie's torso (`setAimPoint`), holds it, and reads `__sdfGame.saw()`. Reuse B's
set-up (its spawn, its aim, its wait helper) for the new scenarios; add them after B and before X, each wrapped in
the file's own `if (run('C')) { ... }` pattern (use whatever the `ONLY` helper is called there).

- [ ] **Step 1: Scenario B's milestone 1 check goes**

Delete the check `B: milestone 1 wounds nothing (...)` and the two `woundsOf` reads that feed it (near lines 402 and
421). Update the header comment's line 9 (`this milestone wounds nothing`) to `the wound is scenarios C, D, H, P`.

- [ ] **Step 2: Add the scenarios**

The bodies below use these names; bind them to the file's own helpers at the top of the block:
`z` = the zombie B uses (a fresh one: respawn as B does), `holdOn(z)` = B's steps that aim at `z`'s torso and call
`__sdfGame.sawPress()`, `wait(ms)` = the file's sleep, `shot(name)` = its screenshot-to-`gate/` helper.

```js
// C: a still bite is ONE cut that grows. Hold on the torso; read the wound early and late.
{
  const w0 = (await woundsOf(z.id)).length;
  await holdOn(z);
  await wait(450);
  const s1 = await evaluate("__sdfGame.saw()");
  const early = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
  await wait(500);
  const s2 = await evaluate("__sdfGame.saw()");
  const late = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
  check(s1.cut && s1.cut.actorId === z.id && s1.cut.eventId > 0, `C: the bite holds a cut on the ring (event ${s1.cut?.eventId})`);
  check(early.length === 1 && late.length === 1, `C: one cut wound early and late (${early.length}, ${late.length})`);
  check((await woundsOf(z.id)).length === w0 + 1, `C: the hold cost one wound, not one a tick`);
  check(Math.abs(late[0].kerf - 0.035) < 1e-6, `C: the saw's kerf (${late[0].kerf})`);
  check(s2.cut.depth > s1.cut.depth + 0.05, `C: the bite deepened (${s1.cut.depth.toFixed(3)} -> ${s2.cut.depth.toFixed(3)} m)`);
  check(late[0].carveDepth > early[0].carveDepth, `C: and the wound on the body with it (${early[0].carveDepth.toFixed(3)} -> ${late[0].carveDepth.toFixed(3)} m)`);
  check(s2.cut.eventId === s1.cut.eventId && s2.cut.cuts === 1, `C: the same wound, rewritten (cuts ${s2.cut.cuts})`);
  check(Math.abs(s2.cut.normal[1]) > 0.9, `C: a still saw cuts level (normal y ${s2.cut.normal[1].toFixed(2)})`);
  await shot("C-still-bite");
  await evaluate("__sdfGame.sawRelease()");
  await wait(400);
  const after = (await woundsOf(z.id)).filter((w) => w.shape === "cut");
  check(after.length === 1 && !after[0].live, `C: let go, the cut stays and is settled`);
}

// D: dragging steers. Hold, then walk the aim point up across the torso; the cut lengthens and its plane tilts.
{
  await holdOn(z);                         // on a fresh zombie
  await wait(350);
  const len0 = (await evaluate("__sdfGame.saw()")).cut.len;
  for (let i = 1; i <= 8; i++) { await evaluate(`__sdfGame.setAimPoint(0, ${(0.1 * i).toFixed(2)})`); await wait(50); }
  const s = await evaluate("__sdfGame.saw()");
  check(s.cut && s.cut.len > len0 + 0.05, `D: the drag lengthened the cut (${len0.toFixed(3)} -> ${s.cut?.len.toFixed(3)} m)`);
  check(Math.abs(s.cut.normal[1]) < 0.5, `D: an upward drag stands the blade plane up (normal y ${s.cut.normal[1].toFixed(2)})`);
  check(s.cut.cuts <= 3, `D: within the bite's cap (${s.cut.cuts} cuts)`);
  await shot("D-dragged-bite");
  await evaluate("__sdfGame.sawRelease()");
  await evaluate("__sdfGame.setAimPoint(0, 0)");
}

// H: the body on the bar. A walking zombie stops while it is cut, its meter climbs, and it is alive at 0.6 s.
{
  const before = (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id);
  await holdOn(z);
  await wait(300);
  const a = (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id);
  await wait(600);
  const b = (await evaluate("__sdfGame.actorList()")).find((q) => q.id === z.id);
  const moved = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
  check(moved < 0.12, `H: held on the bar (root moved ${moved.toFixed(3)} m in 0.6 s)`);
  check(b.meter > before.meter + 0.2, `H: the collapse meter climbed (${before.meter.toFixed(2)} -> ${b.meter.toFixed(2)})`);
  await evaluate("__sdfGame.sawRelease()");
}

// P: the pull. From ~0.8 m, with no move keys, a bite draws the player toward the body and stops short of it.
{
  const p0 = (await evaluate("__sdfGame.pose()")).pos;
  await holdOn(z);                         // B's set-up stands the player ~0.8 m off; if it stands closer, step back first
  await wait(900);
  const p1 = (await evaluate("__sdfGame.pose()")).pos;
  const s = await evaluate("__sdfGame.saw()");
  const went = Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
  check(went > 0.05, `P: the bite drew the player in (${went.toFixed(3)} m)`);
  check(!s.contact || s.contact.dist > 0.3, `P: and stopped short of the body (contact at ${s.contact?.dist.toFixed(2)} m)`);
  await evaluate("__sdfGame.sawRelease()");
}
```

The seams these read: `actorList()` entries carry `pos` and `meter` (`game-seams-world.ts` near line 565).
`actorWounds(id)` (same file, near line 215) returns a reduced record per wound: it has `shape`, `kerf` and
`carveDepth`, but not `live`. Add it to that record, beside `carveDepth`: `live: !!w.live,`. The wound's depth on the
body is clamped by `stampCut` to `CUT.thickFrac` of the flesh, so on a thin torso it may stop growing before the
bite's own depth does: that is why C's hard check is on `saw().cut.depth` and the wound's is only "greater".

The test arena runs in god mode with one enemy; H needs the zombie WALKING at the player when the hold starts, which
is B's set-up. If the zombie collapses inside H's 0.9 s (the meter fills: `0.5 /s` before toughness), that is a
tuning result, not a gate bug: lower `SAW_CUT.meterPerSec` until a fresh zombie survives 1.5 s of saw and record the
number in the notes (task 8).

- [ ] **Step 3: Run the gate**

```bash
bash -c 'export LAB_VITE_PORT=5247 LAB_CDP_PORT=9247; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up; node scripts/chainsaw-gate.mjs 5247 9247'
```

Expected: every check passes, R, V, B, X included. Iterate with `ONLY=C` etc.

- [ ] **Step 4: LOOK at the photos**

Open `docs/dev-notes/2026-12-06-chainsaw/gate/C-still-bite.png` and `D-dragged-bite.png` (Read tool). Milestone 1's
gate passed while the saw was nearly invisible; numbers are not the look. Confirm by eye: a slot is visible where the
bar meets the torso, it is wider than an axe cut, blood is coming off it, and the saw is not hidden inside the body.
Write what you see in the notes (task 8), faults included. Do not tune the look past obvious breakage: the sawn look
is milestone 2b.

- [ ] **Step 5: Commit**

```bash
git add scripts/chainsaw-gate.mjs src/lab/sdf-zombie
git commit -m "test(chainsaw): the gate's growing-cut, drag, hold and pull scenarios

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

### Task 8: as built: the spec, the notes, the task wiki

**Files:**
- Modify: `docs/superpowers/specs/2026-12-06-chainsaw-design.md` (new section 10)
- Modify: `docs/dev-notes/2026-12-06-chainsaw/NOTES.md`
- Modify: `docs/tasks/combat-and-gore.md` (the "The chainsaw" section), `TASKS.md` (the in-flight line)

- [ ] **Step 1: Spec section 10, "As built (milestone 2a)"**

Write what differs from section 4, as section 9 does for milestone 1. It must state, with the numbers that shipped:

- Milestone 2 was split: 2a the growing cut (this), 2b the sawn look. Flesh bits and blood on the bar moved to 2b.
- The cut's samples are two points (first and latest contact), not a fitted list; drag along the bar is ignored.
- Protection is `Wound.live` (never the overflow's victim); cuts already never merged.
- Open question 1's answer: bounded-row bodies swap the fallback copy (`torso.ts replace`); a torso cut on such a
  body still feeds a region preset and does not show as a slot (true of the axe too).
- The saw-locked judder is beats (`SAW_CUT.beatSec`): a flinch, an alternating rig shake, the mind's stagger hold
  renewed; not a new stagger state. One heavy beat a bite.
- The pull is forward move intent (`SAW_CUT.pull`), one tick late.
- The depth stops at `CUT.maxDepth` (0.15 m) and at `CUT.thickFrac` of the flesh (stampCut's clamps): the through
  test is milestone 3.
- Known limits: the cut rides the body's rigid frame (root position and yaw), so on a limb that swings it drifts
  between rewrites; the wound's blood stream id changes with each rewrite (`woundStreamId` keys on the object).
- The final `SAW_CUT` values, if the gate changed any.

- [ ] **Step 2: Notes**

Append a "Milestone 2a" section to `NOTES.md`: the gate's result line, the measured numbers (depth early/late, drag
length, root motion while held, meter gain, pull distance), what the two photos show, and anything left open.

- [ ] **Step 3: Task wiki**

In `docs/tasks/combat-and-gore.md`'s chainsaw section: mark milestone 2a done with the date and one line on what it
does; list 2b (the sawn look), 3 and 4 as next. Update `TASKS.md`'s in-flight line to match (one line).

- [ ] **Step 4: Final verification and commit**

```bash
npx tsx scripts/module-index.ts --check
npm run typecheck
npm run test:changed
git add -A docs TASKS.md
git commit -m "docs(chainsaw): milestone 2a as built, the notes and the task wiki

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

Expected: the index check is clean, typecheck exits 0, `test:changed` passes.

---

## Risks

- **`stampCut` every 1/30 s.** It probes the body's field (`toSurface`, two `fleshBehind`s). One body at 30 Hz should
  be small beside the frame, but it is unmeasured: if the gate's frame time under a bite is visibly worse than under
  scenario V, raise `SAW_CUT.regrowSec` to 1/20 and record both numbers.
- **The stagger hold may not stop every kind.** `sawHold` renews `mind.stagger`; the zombie's mind ignores the
  duration and uses its own hold. Scenario H measures the zombie only. Soldiers and cultists are checked by hand in
  `npm run dev:arena` with `?spawn=soldier` and noted, not gated.
- **A cut on a walking limb drifts** (the rigid-frame limit above). The hold bounds it; if the photo shows the slot
  sliding off a forearm, say so in the notes: the fix belongs with the prim-local sample frame, in milestone 3's plan.
- **The pull can press the player into a body's box.** `stepPlayer` resolves it; `pullStop` keeps the bar's contact
  short of the box (0.35 m half-width). If P shows the player oscillating, raise `pullStop` to 0.55.
