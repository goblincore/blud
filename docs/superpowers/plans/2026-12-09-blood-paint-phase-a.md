# Blood paint, phase A (arena floor look check) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Blood that lands on a floor is baked into world-space paint tiles that never disappear and dry over a
minute, and the owner can judge the look in the arena before walls, the budget and props are built.

**Spec:** `docs/superpowers/specs/2026-12-09-blood-paint-design.md`. Read it first. This plan is its phase A:
parts 1 and 2 for floors, part 3, part 5. Walls, "other" surfaces and ceilings keep today's path (walls and other
go to today's geometry stains; ceilings are dropped).

**Architecture:** Two pure modules hold the logic: `blood-spatter.ts` turns a landing into zero or one stamp, and
`blood-paint.ts` keeps the tiles (an 8-bit RG texel store that grows), paints stamps with the brush, encodes wet
time with the per-tile base and builds the overlay geometry for a tile. One Three boundary,
`webgpu/blood-paint-view.ts`, owns the `DataArrayTexture`, the per-room overlay meshes and the uploads; the look
is hand-written WGSL in `webgpu/blood-paint.wgsl.ts`. The existing `webgpu/surface-blood-view.ts` keeps the
receivers and routes each landing: floor stamps to the paint view, everything else to its old stains.

**Tech Stack:** TypeScript, three.js r187 WebGPU + TSL, WGSL string modules, Vitest, headless-Chrome capture
scripts (`scripts/*.mjs`).

**Branch / worktree:** `claude/blood-decals-rework`, worktree
`/Users/donny/Projects/blud/.claude/worktrees/blood-burst-z-positioning-284f0c`. All paths below are relative
to it. `node_modules` is the primary checkout's (`/Users/donny/Projects/blud/node_modules`); three's sources
are there if you need to read them.

## Rules for every task

- **Port-ready by construction (release is a Rust + wgpu port, production scope §4.6):**
  - Game logic goes in a **pure, renderer-free module with its own tests** (no `three` import; plain data in,
    plain data out). The renderer-facing module only reads that logic's output and writes uniforms/objects.
  - Rendering that matters goes in **hand-written WGSL** (`*.wgsl.ts` string modules). TSL node graphs are for
    thin glue (binding, sampling, blending), not for the effect itself.
  - State lives on `ctx` (`GameContext` slices) or inside a feature module, never as new `main()` bindings
    (`npm test -- game-context-coverage`).
  - Keep the simulation deterministic (seeded hashes, sim-time clocks, no wall-clock in logic) and console/capture
    seams in plain data.
- Work ONLY in this worktree. Never `git stash`. Do not reinstall `node_modules`.
- **Targeted tests only** (`npx vitest run <path>`, or `npm run test:changed`) plus `npm run typecheck`. Never the
  full suite locally: CI runs it on every push (`gh run list --branch claude/blood-decals-rework`).
- **Headless capture only**: the in-app browser pane loses the WebGPU device. Captures wait for the game to boot
  and fail on renderer pipeline errors.
- **Prove visual and performance claims with a number** (red coverage in a crop, stamping ms, upload bytes, boot
  `drawOnce`) and look at the images yourself.
- **Boot time is a gate:** this plan adds materials, so task 8 reports cold-boot `drawOnce` against `main`.
- WebGPU: alpha in `colorNode.w`, never `alphaHash`/`alphaTest`. Never toggle a light's `.visible`. Never sample
  the render target you are writing.
- Kill anything you start outside a capture script in the same step.
- Extracted Blood assets are dev placeholders: never commit them. Images under `docs/dev-notes/**` are gitignored;
  do not force-add them.

## File structure

| File | Status | Responsibility |
| --- | --- | --- |
| `src/lab/sdf-zombie/blood-surface.ts` | modify | Export `queryTriangles` and `clipPolygon` (the clipper `projectStain` already uses) so paint reuses them |
| `src/lab/sdf-zombie/blood-spatter.ts` | create | Pure: landing → stamp (who stamps, size, splat/streak, surface kind) |
| `src/lab/sdf-zombie/blood-spatter.test.ts` | create | Its tests |
| `src/lab/sdf-zombie/blood-paint.ts` | create | Pure: floor tile frames, the texel store and its growth, wet-time encode/rebase, the brush, painting, the overlay geometry of a tile |
| `src/lab/sdf-zombie/blood-paint.test.ts` | create | Its tests |
| `src/lab/sdf-zombie/webgpu/blood-paint.wgsl.ts` | create | WGSL: colour/coverage, roughness, bump normal from thickness |
| `src/lab/sdf-zombie/webgpu/blood-paint-view.ts` | create | Three boundary: `DataArrayTexture`, per-room overlay meshes, layer uploads, growth swap, stats |
| `src/lab/sdf-zombie/webgpu/surface-blood-view.ts` | modify | Route landings (floor → paint, wall/other → old stains, ceiling → drop); feed receivers to the paint view |
| `src/lab/sdf-zombie/webgpu/surface-blood-view.test.ts` | modify | Routing tests |
| `src/lab/sdf-zombie/webgpu/game-blood-mix.ts` (+ `.test.ts`) | modify | Burst landings say `burst: true` |
| `src/lab/sdf-zombie/webgpu/game-main.ts` | modify | `?bloodpaint=0`, `?bloodpaintlayers=N` |
| `src/lab/sdf-zombie/webgpu/game-seams-fx.ts` | modify | `bloodPaint()`, `setBloodPaint(on)`, `setSpatter(partial)` |
| `scripts/sdf-game-surface-blood-gate.mjs` | modify | Boot with `bloodpaint=0` (it gates the old stains) |
| `scripts/blood-paint-capture.mjs`, `scripts/blood-paint-capture.sh` | create | Phase A look check captures and numbers |
| `docs/dev-notes/2026-12-09-blood-paint/NOTES.md` | create | What was seen, numbers, the owner's verdict |

---

### Task 1: Share the triangle query and the clipper

**Files:**
- Modify: `src/lab/sdf-zombie/blood-surface.ts` (the `visit` helper and `projectStain`)
- Test: `src/lab/sdf-zombie/blood-surface.test.ts`

- [x] **Step 1: Write the failing tests** (append to `blood-surface.test.ts`; add `clipPolygon, queryTriangles` to
  its import from `./blood-surface`)

```ts
describe('shared triangle helpers', () => {
  it('clipPolygon cuts a triangle to a box and keeps winding', () => {
    const out = clipPolygon([[0, 0, 0], [2, 0, 0], [0, 2, 0]], [0, 0, -1], [1, 1, 1]);
    // the unit square's part of the triangle x + y <= 2 is the whole unit square
    let area = 0;
    for (let k = 1; k + 1 < out.length; k++) {
      const a = out[0]!, b = out[k]!, c = out[k + 1]!;
      area += ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / 2;
    }
    expect(area).toBeCloseTo(1, 6); // positive: counter-clockwise kept
    expect(clipPolygon([[5, 5, 0], [6, 5, 0], [5, 6, 0]], [0, 0, -1], [1, 1, 1])).toEqual([]);
  });
  it('queryTriangles visits only triangles whose bounds meet the box', () => {
    const seen: number[] = [];
    queryTriangles(index, [-0.5, -0.1, -0.5], [0.5, 0.1, 0.5], (a) => seen.push(a[0]));
    expect(seen.length).toBe(2); // the two floor triangles, not the wall at x = 1
  });
});
```

- [x] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-surface.test.ts`
Expected: FAIL, `clipPolygon` / `queryTriangles` are not exported.

- [x] **Step 3: Implement.** In `blood-surface.ts`, after `visit`, add:

```ts
/** Every triangle whose bounds meet the box (coordinates of the index's own space). */
export function queryTriangles(index: TriangleIndex, min: Vec3, max: Vec3, fn: (a: Vec3, b: Vec3, c: Vec3) => void): void {
  const box: Bounds = { min, max };
  // a leaf holds up to 12 triangles, so each is checked on its own bounds too
  visit(index, box, id => { if (overlaps(bounds(index.positions, [id]), box)) fn(vertex(index.positions, id * 9), vertex(index.positions, id * 9 + 3), vertex(index.positions, id * 9 + 6)); });
}
/** Sutherland–Hodgman: clip a convex polygon to lo[k] <= p[k] <= hi[k] on each axis, keeping its winding. */
export function clipPolygon(polygon: Vec3[], lo: Vec3, hi: Vec3): Vec3[] {
  let out = polygon;
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const limit = sign > 0 ? hi[axis]! : -lo[axis]!;
    const clipped: Vec3[] = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k]!, q = out[(k + 1) % out.length]!;
      const dp = sign * p[axis]! - limit, dq = sign * q[axis]! - limit;
      if (dp <= 0) clipped.push(p);
      if ((dp <= 0) !== (dq <= 0)) clipped.push(add(p, scale(sub(q, p), dp / (dp - dq))));
    }
    out = clipped;
  }
  return out;
}
```

  In `projectStain`, replace the `let polygon = …` line and the clipping loop under it with:

```ts
    const local = [a, b, c].map(p => { const r = sub(p, d.pos); return [dot(r, u), dot(r, v), dot(r, n)] as Vec3; });
    const polygon = clipPolygon(local, [-d.width, -d.height, -depth], [d.width, d.height, depth]);
```

  (The axis order and sign order are the old loop's, so the old tests' exact numbers hold.)

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/lab/sdf-zombie/blood-surface.test.ts`
Expected: PASS, old tests included.

- [x] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/blood-surface.ts src/lab/sdf-zombie/blood-surface.test.ts
git commit -m "refactor(blood-surface): export the triangle query and the polygon clipper"
```

---

### Task 2: Spatter rules (`blood-spatter.ts`)

**Files:**
- Create: `src/lab/sdf-zombie/blood-spatter.ts`
- Test: `src/lab/sdf-zombie/blood-spatter.test.ts`

- [x] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest';
import { SPATTER, spatterHash, spatterStamp, surfaceKind, type Landing } from './blood-spatter';
import { dot, len } from './vec';

const floorHit = (vel: [number, number, number], size = 0.05, burst = false): Landing =>
  ({ pos: [0.2, 0, 0.3], normal: [0, 1, 0], vel, size, burst });

describe('surface kind', () => {
  it('sorts normals into floor, wall, other and ceiling', () => {
    expect(surfaceKind([0, 1, 0])).toBe('floor');
    expect(surfaceKind([0, -1, 0])).toBe('ceiling');
    expect(surfaceKind([1, 0, 0])).toBe('wall');
    expect(surfaceKind([0, 0.2, -0.98])).toBe('wall');
    expect(surfaceKind([0.6, 0.6, 0.53])).toBe('other');
  });
});

describe('who stamps', () => {
  it('burst pieces and big drops always stamp; about a third of small drops do', () => {
    expect(spatterStamp(floorHit([0, -3, 0], 0.01, true), 7)).not.toBeNull();
    expect(spatterStamp(floorHit([0, -3, 0], SPATTER.bigDrop), 7)).not.toBeNull();
    let kept = 0;
    for (let n = 0; n < 3000; n++) if (spatterStamp(floorHit([0, -3, 0], 0.03), n)) kept++;
    expect(kept).toBeGreaterThan(900); expect(kept).toBeLessThan(1100);
  });
  it('is deterministic per landing number', () => {
    expect(spatterStamp(floorHit([1, -3, 0], 0.03), 42)).toEqual(spatterStamp(floorHit([1, -3, 0], 0.03), 42));
    expect(spatterHash(3, 1)).toBe(spatterHash(3, 1));
  });
});

describe('size and shape', () => {
  it('clamps drop and burst radii', () => {
    expect(spatterStamp(floorHit([0, -3, 0], 0.0001, true), 1)!.radius).toBe(SPATTER.burstRadius[0]);
    expect(spatterStamp(floorHit([0, -3, 0], 1, true), 1)!.radius).toBe(SPATTER.burstRadius[1]);
    expect(spatterStamp(floorHit([0, -3, 0], 1), 1)!.radius).toBe(SPATTER.dropRadius[1]);
  });
  it('a straight fall is a splat; a fast glancing slide is a streak along the slide', () => {
    const splat = spatterStamp(floorHit([0.2, -4, 0]), 1)!;
    expect(splat.shape).toBe('splat'); expect(splat.length).toBe(0);
    const streak = spatterStamp(floorHit([4, -1, 0]), 1)!;
    expect(streak.shape).toBe('streak');
    expect(streak.dir[0]).toBeCloseTo(1, 6);
    expect(streak.length).toBeGreaterThan(streak.radius);
  });
  it('streak length grows with speed and stops at maxStreak radii', () => {
    const slow = spatterStamp(floorHit([2, -1, 0]), 1)!, fast = spatterStamp(floorHit([6, -1, 0]), 1)!;
    expect(fast.length / fast.radius).toBeGreaterThan(slow.length / slow.radius);
    const wild = spatterStamp(floorHit([200, -1, 0]), 1)!;
    expect(wild.length / wild.radius).toBeCloseTo(SPATTER.maxStreak, 6);
  });
  it('a burst piece is always a streak of at least burstMinStreak radii, along its flight', () => {
    const s = spatterStamp(floorHit([0, -5, -0.5], 0.05, true), 3)!;
    expect(s.shape).toBe('streak');
    expect(s.length / s.radius).toBeGreaterThanOrEqual(SPATTER.burstMinStreak);
    expect(s.dir[2]).toBeCloseTo(-1, 6);
  });
  it('dir is a unit vector in the surface plane even with no slide', () => {
    const s = spatterStamp(floorHit([0, -4, 0]), 9)!;
    expect(len(s.dir)).toBeCloseTo(1, 6); expect(dot(s.dir, s.normal)).toBeCloseTo(0, 6);
  });
});
```

- [x] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-spatter.test.ts`
Expected: FAIL, module not found.

- [x] **Step 3: Implement `src/lab/sdf-zombie/blood-spatter.ts`**

```ts
// Spatter rules (blood paint, spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 1): one landing
// of blood on a surface becomes zero or one stamp. Pure; no three. The paint store bakes floor stamps; the
// surface-blood view sends the rest to its geometry stains.
import type { Vec3 } from './types';
import { add, basisFromAxis, dot, len, scale, sub } from './vec';

export type SurfaceKind = 'floor' | 'wall' | 'other' | 'ceiling';
/** One drop or burst piece meeting a surface, in world space. */
export interface Landing { pos: Vec3; normal: Vec3; vel: Vec3; size: number; burst: boolean }
export interface Stamp {
  pos: Vec3; normal: Vec3; kind: SurfaceKind;
  /** Unit direction in the surface plane the stamp is laid along: the slide, or a seeded one. */
  dir: Vec3;
  radius: number; shape: 'splat' | 'streak';
  /** Streak length in metres from the impact point along `dir` (0 for a splat). */
  length: number;
  seed: number;
}

/** Tuning; mutable so `__sdfGame.setSpatter` can retune it live in phase A. */
export const SPATTER = {
  bigDrop: 0.045, smallShare: 1 / 3,
  sizeMul: 0.8, dropRadius: [0.01, 0.06] as [number, number],
  burstMul: 1.2, burstRadius: [0.02, 0.1] as [number, number],
  streakSpeed: 1.5, streakRatio: 1.2, streakPerSpeed: 0.5, maxStreak: 8, burstMinStreak: 2,
};

/** Seeded [0, 1). Salts in use: 1 share, 2 seed, 3 satellite count, 5..7 satellites (blood-paint.ts). */
export function spatterHash(n: number, salt: number): number {
  const x = Math.sin(n * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export function surfaceKind(n: Vec3): SurfaceKind {
  if (n[1] > 0.7) return 'floor';
  if (n[1] < -0.7) return 'ceiling';
  if (Math.abs(n[0]) > 0.7 || Math.abs(n[2]) > 0.7) return 'wall';
  return 'other';
}

const clampTo = (x: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, x));

/** `n` is the landing's running number (the caller counts landings); it seeds the share and the look. */
export function spatterStamp(l: Landing, n: number, t = SPATTER): Stamp | null {
  if (!l.burst && l.size < t.bigDrop && spatterHash(n, 1) >= t.smallShare) return null;
  const kind = surfaceKind(l.normal);
  const along = dot(l.vel, l.normal);
  const slide = sub(l.vel, scale(l.normal, along));
  const speed = len(slide), seed = spatterHash(n, 2);
  const radius = l.burst ? clampTo(l.size * t.burstMul, t.burstRadius) : clampTo(l.size * t.sizeMul, t.dropRadius);
  let dir: Vec3;
  if (speed > 0.05) dir = scale(slide, 1 / speed);
  else { const f = basisFromAxis(l.normal), a = seed * Math.PI * 2; dir = add(scale(f.u, Math.cos(a)), scale(f.v, Math.sin(a))); }
  const streak = l.burst || (speed > t.streakSpeed && speed > Math.abs(along) * t.streakRatio);
  if (!streak) return { pos: l.pos, normal: l.normal, kind, dir, radius, shape: 'splat', length: 0, seed };
  const stretch = Math.min(t.maxStreak, Math.max(l.burst ? t.burstMinStreak : 1, 1 + speed * t.streakPerSpeed));
  return { pos: l.pos, normal: l.normal, kind, dir, radius, shape: 'streak', length: radius * stretch, seed };
}
```

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/lab/sdf-zombie/blood-spatter.test.ts`
Expected: PASS (7 tests).

- [x] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/blood-spatter.ts src/lab/sdf-zombie/blood-spatter.test.ts
git commit -m "feat(blood-paint): spatter rules turn a landing into a stamp"
```

---

### Task 3: The paint store: floor tiles, growth, wet time (`blood-paint.ts`, part 1)

**Files:**
- Create: `src/lab/sdf-zombie/blood-paint.ts`
- Test: `src/lab/sdf-zombie/blood-paint.test.ts`

- [x] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from 'vitest';
import { PAINT, createPaintStore, ensureTile, floorFrame, frameKey, encodeWet, wetAge, takeChanges, clearPaint } from './blood-paint';

const texel = (s: ReturnType<typeof createPaintStore>, layer: number, x: number, y: number) => (layer * s.res * s.res + y * s.res + x) * 2;

describe('floor tiles', () => {
  it('keys 0.5 m squares by x, z and the floor height bucket, negative coordinates included', () => {
    const f = floorFrame([-0.01, 0, 0.74]);
    expect([f.i, f.j, f.h]).toEqual([-1, 1, 0]);
    expect(f.origin).toEqual([-0.5, 0, 0.5]);
    expect(frameKey(floorFrame([0.1, 0, 0.1]))).not.toBe(frameKey(floorFrame([0.1, 0.4, 0.1])));
    expect(frameKey(floorFrame([0.1, 0.01, 0.1]))).toBe(frameKey(floorFrame([0.1, 0, 0.1])));
  });
});

describe('the store', () => {
  it('reserves 64 layers and nothing else up front', () => {
    const s = createPaintStore();
    expect(s.capacity).toBe(PAINT.initialLayers);
    expect(s.texels.length).toBe(PAINT.initialLayers * PAINT.res * PAINT.res * 2);
    expect(s.tiles.size).toBe(0);
  });
  it('gives each new tile the next layer, the same tile on the same key, and reports the change once', () => {
    const s = createPaintStore();
    const a = ensureTile(s, floorFrame([0.1, 0, 0.1]), 5)!, b = ensureTile(s, floorFrame([0.6, 0, 0.1]), 5)!;
    expect([a.layer, b.layer]).toEqual([0, 1]);
    expect(ensureTile(s, floorFrame([0.2, 0, 0.2]), 6)).toBe(a);
    expect(s.base[0]).toBe(5);
    const c = takeChanges(s);
    expect(c.added.map(t => t.layer)).toEqual([0, 1]); expect(c.dirty.sort()).toEqual([0, 1]); expect(c.grew).toBe(false);
    expect(takeChanges(s)).toEqual({ added: [], dirty: [], grew: false });
  });
  it('doubles when full and keeps what was painted', () => {
    const s = createPaintStore({ initialLayers: 2 });
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); s.texels[texel(s, 0, 3, 4)] = 77;
    ensureTile(s, floorFrame([0.6, 0, 0.1]), 0); ensureTile(s, floorFrame([1.1, 0, 0.1]), 0);
    expect(s.capacity).toBe(4); expect(s.texels.length).toBe(4 * s.res * s.res * 2);
    expect(s.texels[texel(s, 0, 3, 4)]).toBe(77);
    expect(takeChanges(s).grew).toBe(true);
  });
  it('stops at maxTiles (phase A: drops; fade and reuse is phase B)', () => {
    const s = createPaintStore({ initialLayers: 1, maxTiles: 2 });
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); ensureTile(s, floorFrame([0.6, 0, 0.1]), 0);
    expect(ensureTile(s, floorFrame([1.1, 0, 0.1]), 0)).toBeNull();
    expect(s.dropped).toBe(1); expect(s.capacity).toBe(2);
  });
  it('clears to empty', () => {
    const s = createPaintStore({ initialLayers: 1 });
    ensureTile(s, floorFrame([0.1, 0, 0.1]), 0); ensureTile(s, floorFrame([0.6, 0, 0.1]), 0);
    clearPaint(s);
    expect(s.tiles.size).toBe(0); expect(s.byLayer.length).toBe(0); expect(s.texels.every(v => v === 0)).toBe(true);
    expect(takeChanges(s).added).toEqual([]);
  });
});

describe('wet time', () => {
  it('rounds up into 0.25 s steps after the tile base, so a fresh texel is at or just under age 0', () => {
    const s = createPaintStore(); ensureTile(s, floorFrame([0.1, 0, 0.1]), 10);
    expect(encodeWet(s, 0, 10)).toBe(1);
    expect(encodeWet(s, 0, 20)).toBe(40);
    const age = wetAge(s, 0, encodeWet(s, 0, 20.1), 20.1)!;
    expect(age).toBeLessThanOrEqual(0); expect(age).toBeGreaterThan(-PAINT.timeStep);
    expect(wetAge(s, 0, 0, 20)).toBeNull(); // 0 is dry
  });
  it('rebases a tile painted more than 63 s after its base: same ages, and old texels drop to dry', () => {
    const s = createPaintStore(); ensureTile(s, floorFrame([0.1, 0, 0.1]), 0);
    const old = texel(s, 0, 0, 0), recent = texel(s, 0, 1, 0);
    s.texels[old + 1] = encodeWet(s, 0, 1);        // landed at t = 1
    s.texels[recent + 1] = encodeWet(s, 0, 50);    // landed at t = 50
    const before = wetAge(s, 0, s.texels[recent + 1]!, 100)!;
    const g = encodeWet(s, 0, 100);                // forces the rebase
    expect(s.base[0]).toBeCloseTo(38, 6);
    expect(g).toBe(248);
    expect(s.texels[old + 1]).toBe(0);
    expect(wetAge(s, 0, s.texels[recent + 1]!, 100)).toBeCloseTo(before, 6);
    expect(takeChanges(s).dirty).toContain(0);
  });
});
```

- [x] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-paint.test.ts`
Expected: FAIL, module not found.

- [x] **Step 3: Implement the store part of `src/lab/sdf-zombie/blood-paint.ts`**

```ts
// Blood paint (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 2): stamps baked into
// world-space tiles. Pure; no three. Phase A: floor tiles only; at maxTiles new tiles are dropped (fade and
// reuse is phase B). The texel store is the CPU copy the view uploads from: R thickness, G wet time
// (0 = dry, 1..255 = base + G x 0.25 s).
import type { Vec3 } from './types';

export const PAINT = {
  tile: 0.5, res: 128, heightStep: 0.05, timeStep: 0.25,
  /** A tile painted more than this long after its base is rebased to `rebaseTo` seconds before now. */
  rebaseAfter: 63, rebaseTo: 62,
  initialLayers: 64, maxTiles: 1024,
  /** New thickness (0..255) at or above which a texel's wet time is refreshed. */
  wetThreshold: 13,
};

export interface TileFrame {
  kind: 'floor'; i: number; j: number; h: number;
  /** World corner of the tile, and the in-plane axes u (texel x) and v (texel y). */
  origin: Vec3; u: Vec3; v: Vec3; normal: Vec3;
}
export interface Tile { key: string; layer: number; frame: TileFrame; lastPainted: number }
export interface PaintStore {
  res: number; tileSize: number; maxTiles: number;
  /** Layers allocated in `texels`. */
  capacity: number;
  /** capacity x res x res x 2 bytes. */
  texels: Uint8Array;
  /** Per layer, seconds: the time G counts from. Sized maxTiles so it never moves. */
  base: Float32Array;
  tiles: Map<string, Tile>;
  byLayer: Tile[];
  dirty: Set<number>; added: Tile[]; grew: boolean;
  stamps: number; dropped: number; texelWrites: number; grows: number;
}

export function createPaintStore(opts: Partial<{ initialLayers: number; maxTiles: number; res: number; tile: number }> = {}): PaintStore {
  const res = opts.res ?? PAINT.res, maxTiles = opts.maxTiles ?? PAINT.maxTiles;
  const capacity = Math.min(maxTiles, opts.initialLayers ?? PAINT.initialLayers);
  return {
    res, tileSize: opts.tile ?? PAINT.tile, maxTiles, capacity,
    texels: new Uint8Array(capacity * res * res * 2), base: new Float32Array(maxTiles),
    tiles: new Map(), byLayer: [], dirty: new Set(), added: [], grew: false,
    stamps: 0, dropped: 0, texelWrites: 0, grows: 0,
  };
}

export function floorFrameAt(i: number, j: number, y: number, tile = PAINT.tile): TileFrame {
  const h = Math.round(y / PAINT.heightStep);
  return { kind: 'floor', i, j, h, origin: [i * tile, h * PAINT.heightStep, j * tile], u: [1, 0, 0], v: [0, 0, 1], normal: [0, 1, 0] };
}
export function floorFrame(pos: Vec3, tile = PAINT.tile): TileFrame {
  return floorFrameAt(Math.floor(pos[0] / tile), Math.floor(pos[2] / tile), pos[1], tile);
}
export const frameKey = (f: TileFrame): string => `f:${f.i}:${f.j}:${f.h}`;

function grow(s: PaintStore): void {
  const capacity = Math.min(s.maxTiles, s.capacity * 2);
  const texels = new Uint8Array(capacity * s.res * s.res * 2);
  texels.set(s.texels);
  s.texels = texels; s.capacity = capacity; s.grew = true; s.grows++;
}

/** The tile for a frame, made (base = clock) if new; null when the budget is full. */
export function ensureTile(s: PaintStore, frame: TileFrame, clock: number): Tile | null {
  const key = frameKey(frame);
  const old = s.tiles.get(key); if (old) return old;
  if (s.byLayer.length >= s.maxTiles) { s.dropped++; return null; }
  const layer = s.byLayer.length;
  if (layer >= s.capacity) grow(s);
  const tile: Tile = { key, layer, frame, lastPainted: clock };
  s.base[layer] = clock; s.tiles.set(key, tile); s.byLayer.push(tile); s.added.push(tile); s.dirty.add(layer);
  return tile;
}

/** Move a tile's base up to `clock - rebaseTo`, shifting its G values down; any that reach 0 are dry. */
export function rebaseTile(s: PaintStore, layer: number, clock: number): void {
  const steps = Math.ceil((clock - PAINT.rebaseTo - s.base[layer]!) / PAINT.timeStep);
  if (steps <= 0) return;
  s.base[layer] = s.base[layer]! + steps * PAINT.timeStep;
  const start = layer * s.res * s.res * 2, end = start + s.res * s.res * 2;
  for (let k = start + 1; k < end; k += 2) { const g = s.texels[k]!; if (g) s.texels[k] = g > steps ? g - steps : 0; }
  s.dirty.add(layer);
}

/** The G value for blood landing now on this layer (1..255), rebasing the tile first if it must. */
export function encodeWet(s: PaintStore, layer: number, clock: number): number {
  if (clock - s.base[layer]! > PAINT.rebaseAfter) rebaseTile(s, layer, clock);
  const steps = Math.ceil((clock - s.base[layer]!) / PAINT.timeStep - 1e-9);
  return Math.min(255, Math.max(1, steps));
}

/** Seconds since that texel was wet (what the shader computes), or null for dry (G = 0). */
export function wetAge(s: PaintStore, layer: number, g: number, clock: number): number | null {
  return g === 0 ? null : clock - (s.base[layer]! + g * PAINT.timeStep);
}

export function takeChanges(s: PaintStore): { added: Tile[]; dirty: number[]; grew: boolean } {
  const out = { added: s.added, dirty: [...s.dirty], grew: s.grew };
  s.added = []; s.dirty.clear(); s.grew = false;
  return out;
}

export function clearPaint(s: PaintStore): void {
  s.texels.fill(0); s.base.fill(0); s.tiles.clear(); s.byLayer.length = 0;
  s.dirty.clear(); s.added = []; s.grew = false; s.stamps = 0; s.dropped = 0; s.texelWrites = 0;
}
```

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/lab/sdf-zombie/blood-paint.test.ts`
Expected: PASS (8 tests).

- [x] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/blood-paint.ts src/lab/sdf-zombie/blood-paint.test.ts
git commit -m "feat(blood-paint): tile store with growth and 8-bit wet time"
```

---

### Task 4: The brush and painting (`blood-paint.ts`, part 2)

**Files:**
- Modify: `src/lab/sdf-zombie/blood-paint.ts`
- Test: `src/lab/sdf-zombie/blood-paint.test.ts`

- [x] **Step 1: Write the failing tests** (append; add `brushAt, brushExtent, blendThickness, paintStamp` to the
  import, and `import type { Stamp } from './blood-spatter';`)

```ts
const stamp = (over: Partial<Stamp> = {}): Stamp => ({
  pos: [0.25, 0, 0.25], normal: [0, 1, 0], kind: 'floor', dir: [1, 0, 0],
  radius: 0.05, shape: 'splat', length: 0, seed: 0.37, ...over,
});

describe('the brush', () => {
  it('a splat is thickest at the core and empty well outside', () => {
    const s = stamp();
    expect(brushAt(s, 0, 0)).toBeGreaterThan(0.95);
    expect(brushAt(s, 0.5 * s.radius, 0)).toBeLessThan(brushAt(s, 0, 0));
    expect(brushAt(s, 3 * s.radius, 0)).toBe(0);
    expect(brushAt(s, 0, -3 * s.radius)).toBe(0);
  });
  it('a streak runs forward along dir, thinning to the tail, with nothing behind the head', () => {
    const s = stamp({ shape: 'streak', length: 0.2 });
    expect(brushAt(s, 0.1, 0)).toBeGreaterThan(0);
    expect(brushAt(s, 0.18, 0)).toBeLessThan(brushAt(s, 0.02, 0));
    expect(brushAt(s, -0.12, 0)).toBe(0);
  });
  it('stays inside brushExtent, and is the same for the same seed', () => {
    for (const s of [stamp(), stamp({ shape: 'streak', length: 0.3, seed: 0.9 })]) {
      const e = brushExtent(s);
      for (let k = 0; k < 64; k++) {
        const a = Math.cos(k) * e * 1.01, b = Math.sin(k) * e * 1.01;
        expect(brushAt(s, a, b)).toBe(0);
      }
      expect(brushAt(s, 0.01, 0.02)).toBe(brushAt({ ...s }, 0.01, 0.02));
    }
  });
});

describe('painting', () => {
  it('blends thickness so overlaps read thicker but never flat-saturate a weak mark', () => {
    expect(blendThickness(100, 100)).toBe(125);
    expect(blendThickness(200, 40)).toBe(210);
    expect(blendThickness(250, 250)).toBe(255);
    expect(blendThickness(0, 90)).toBe(90);
  });
  it('a floor splat in the middle of a tile paints one tile, thick at the centre, wet now', () => {
    const s = createPaintStore();
    expect(paintStamp(s, stamp(), 3)).toBe(true);
    expect(s.tiles.size).toBe(1);
    const t = s.tiles.get('f:0:0:0')!, c = (t.layer * s.res * s.res + 64 * s.res + 64) * 2;
    expect(s.texels[c]).toBeGreaterThan(240);
    expect(s.texels[c + 1]).toBe(1);
    expect(s.stamps).toBe(1); expect(s.texelWrites).toBeGreaterThan(100);
    expect(takeChanges(s).dirty).toEqual([0]);
  });
  it('a stamp on a tile corner paints the four tiles around it', () => {
    const s = createPaintStore();
    paintStamp(s, stamp({ pos: [0, 0, 0] }), 0);
    expect([...s.tiles.keys()].sort()).toEqual(['f:-1:-1:0', 'f:-1:0:0', 'f:0:-1:0', 'f:0:0:0']);
  });
  it('wall, other and ceiling stamps are not painted in phase A', () => {
    const s = createPaintStore();
    for (const kind of ['wall', 'other', 'ceiling'] as const) expect(paintStamp(s, stamp({ kind }), 0)).toBe(false);
    expect(s.tiles.size).toBe(0); expect(s.stamps).toBe(0);
  });
  it('a full budget drops the tiles it cannot make and paints the rest', () => {
    const s = createPaintStore({ initialLayers: 1, maxTiles: 1 });
    paintStamp(s, stamp({ pos: [0, 0, 0] }), 0);
    expect(s.tiles.size).toBe(1); expect(s.dropped).toBeGreaterThan(0);
  });
  it('only paint at or above wetThreshold refreshes wet time (a faint fringe does not re-wet dry blood)', () => {
    const s = createPaintStore(), keep = PAINT.wetThreshold;
    PAINT.wetThreshold = 256;
    try { paintStamp(s, stamp(), 0); } finally { PAINT.wetThreshold = keep; }
    const t = s.tiles.get('f:0:0:0')!, c = (t.layer * s.res * s.res + 64 * s.res + 64) * 2;
    expect(s.texels[c]).toBeGreaterThan(240); expect(s.texels[c + 1]).toBe(0);
  });
});
```

- [x] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-paint.test.ts`
Expected: FAIL, `brushAt` etc. not exported.

- [x] **Step 3: Implement.** Append to `blood-paint.ts` (and add
  `import { spatterHash, type Stamp } from './blood-spatter';` at the top):

```ts
/** Thickness profile of a disc at distance d (in radii): a soft rim, a thick core. 0 outside. */
function blob(d: number): number {
  const e = 1 - d;
  if (e <= 0) return 0;
  return Math.min(1, e / 0.12) * (0.35 + 0.65 * Math.sqrt(e));
}

/** Thickness 0..1 of a stamp at (a, b) metres from its impact point: a along `dir`, b across it. */
export function brushAt(s: Pick<Stamp, 'radius' | 'shape' | 'length' | 'seed'>, a: number, b: number): number {
  const r = s.radius, seed = s.seed, key = seed * 9973;
  const theta = Math.atan2(b, a);
  const ragged = 1 + 0.12 * Math.sin(theta * 5 + seed * 40) + 0.07 * Math.sin(theta * 9 - seed * 23)
    + 0.035 * Math.sin(theta * 17 + seed * 7);
  let value = blob(Math.hypot(a, b) / (r * ragged));
  const streak = s.shape === 'streak';
  if (streak && a > 0 && a < s.length) {
    const p = a / s.length;
    const w = r * (1 - 0.75 * p) * (1 + 0.1 * Math.sin((a / r) * 7 + seed * 31));
    value = Math.max(value, blob(Math.abs(b) / w) * (1 - 0.6 * p));
  }
  const count = 2 + Math.floor(spatterHash(key, 3) * 4); // 2..5 satellites
  for (let k = 0; k < count; k++) {
    const h1 = spatterHash(key + k, 5), h2 = spatterHash(key + k, 6), h3 = spatterHash(key + k, 7);
    // a splat throws them all round; a streak throws them on ahead, within ±0.5 rad of dir
    const ang = streak ? (h1 - 0.5) : h1 * Math.PI * 2;
    const dist = streak ? s.length + r * (0.3 + h2) : r * (1.3 + 0.9 * h2);
    const sr = r * (0.12 + 0.18 * h3);
    value = Math.max(value, 0.5 * blob(Math.hypot(a - Math.cos(ang) * dist, b - Math.sin(ang) * dist) / sr));
  }
  return value;
}

/** Furthest the brush reaches from the impact point, metres (rim 1.225 r; satellites to 2.5 r, or L + 1.6 r). */
export function brushExtent(s: Pick<Stamp, 'radius' | 'shape' | 'length'>): number {
  return (s.shape === 'streak' ? s.length : 0) + 2.6 * s.radius;
}

export function blendThickness(old: number, add: number): number {
  return Math.min(255, Math.round(Math.max(old, add) + 0.25 * Math.min(old, add)));
}

/** Bake one stamp. Phase A paints floors only; returns false (nothing done) for any other kind. */
export function paintStamp(s: PaintStore, stamp: Stamp, clock: number): boolean {
  if (stamp.kind !== 'floor') return false;
  s.stamps++;
  const T = s.tileSize, res = s.res, E = brushExtent(stamp);
  const [px, py, pz] = stamp.pos;
  const dl = Math.hypot(stamp.dir[0], stamp.dir[2]) || 1, ux = stamp.dir[0] / dl, uz = stamp.dir[2] / dl;
  for (let i = Math.floor((px - E) / T); i <= Math.floor((px + E) / T); i++) {
    for (let j = Math.floor((pz - E) / T); j <= Math.floor((pz + E) / T); j++) {
      const x0 = i * T, z0 = j * T;
      const tx0 = Math.max(0, Math.floor(((px - E - x0) / T) * res)), tx1 = Math.min(res - 1, Math.floor(((px + E - x0) / T) * res));
      const tz0 = Math.max(0, Math.floor(((pz - E - z0) / T) * res)), tz1 = Math.min(res - 1, Math.floor(((pz + E - z0) / T) * res));
      let tile: Tile | null | undefined, g = 0, rowBase = 0;
      for (let tz = tz0; tz <= tz1 && tile !== null; tz++) {
        const wz = z0 + ((tz + 0.5) / res) * T - pz;
        for (let tx = tx0; tx <= tx1; tx++) {
          const wx = x0 + ((tx + 0.5) / res) * T - px;
          const v = brushAt(stamp, wx * ux + wz * uz, -wx * uz + wz * ux);
          const add = Math.round(v * 255);
          if (add <= 0) continue;
          if (tile === undefined) {
            // made on the first texel that gets paint, so a corner of the bounds costs no tile
            tile = ensureTile(s, floorFrameAt(i, j, py, T), clock);
            if (tile === null) break;
            tile.lastPainted = clock; g = encodeWet(s, tile.layer, clock); rowBase = tile.layer * res * res;
            s.dirty.add(tile.layer);
          }
          const k = (rowBase + tz * res + tx) * 2;
          s.texels[k] = blendThickness(s.texels[k]!, add);
          if (add >= PAINT.wetThreshold) s.texels[k + 1] = g;
          s.texelWrites++;
        }
      }
    }
  }
  return true;
}
```

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/lab/sdf-zombie/blood-paint.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/blood-paint.ts src/lab/sdf-zombie/blood-paint.test.ts
git commit -m "feat(blood-paint): brush, thickness blend and stamping into floor tiles"
```

---

### Task 5: Overlay geometry for a tile (`blood-paint.ts`, part 3)

**Files:**
- Modify: `src/lab/sdf-zombie/blood-paint.ts`
- Test: `src/lab/sdf-zombie/blood-paint.test.ts`

- [x] **Step 1: Write the failing tests** (append; add `tileOverlay, emptyOverlay` to the import, and
  `import { indexTriangles } from './blood-surface';`)

```ts
describe('tile overlay', () => {
  const floor = [-2, 0, -2, -2, 0, 2, 2, 0, 2, -2, 0, -2, 2, 0, 2, 2, 0, -2];
  const ledge = floor.map((x, k) => (k % 3 === 1 ? 0.4 : x));
  const wall = [1, 0, -2, 1, 0, 2, 1, 3, 2, 1, 0, -2, 1, 3, 2, 1, 3, -2];
  it('clips the floor under a tile to that 0.5 m square, uvs 0..1, normal up, tangent +x', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array([...floor, ...wall])), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    let area = 0;
    for (let t = 0; t < out.positions.length; t += 9) {
      const p = out.positions;
      const ax = p[t + 3]! - p[t]!, az = p[t + 5]! - p[t + 2]!, bx = p[t + 6]! - p[t]!, bz = p[t + 8]! - p[t + 2]!;
      area += Math.abs(ax * bz - az * bx) / 2;
    }
    expect(area).toBeCloseTo(0.25, 6);
    expect(out.uvs.every(u => u >= -1e-6 && u <= 1 + 1e-6)).toBe(true);
    for (let k = 0; k < out.normals.length; k += 3) {
      expect(Math.abs(out.normals[k]!) + Math.abs(out.normals[k + 2]!)).toBeLessThan(1e-9);
      expect(out.normals[k + 1]).toBeCloseTo(1, 9);
    }
    for (let k = 0; k < out.tangents.length; k += 3) expect(out.tangents.slice(k, k + 3)).toEqual([1, 0, 0]);
    // lifted a hair off the floor
    for (let k = 1; k < out.positions.length; k += 3) expect(out.positions[k]).toBeCloseTo(0.0015, 6);
  });
  it('keeps the front-face winding of the floor', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array(floor)), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    const p = out.positions;
    const e1 = [p[3]! - p[0]!, p[5]! - p[2]!], e2 = [p[6]! - p[0]!, p[8]! - p[2]!];
    // floor triangles wind so that (e1 x e2).y > 0, i.e. e1.z * e2.x - e1.x * e2.z > 0
    expect(e1[1]! * e2[0]! - e1[0]! * e2[1]!).toBeGreaterThan(0);
  });
  it('ignores a floor at another height and nothing outside the square', () => {
    const out = emptyOverlay();
    tileOverlay(indexTriangles(new Float32Array(ledge)), floorFrame([0.1, 0, 0.1]), PAINT.tile, out);
    expect(out.positions.length).toBe(0);
  });
});
```

- [x] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-paint.test.ts`
Expected: FAIL, `tileOverlay` not exported.

- [x] **Step 3: Implement.** Append to `blood-paint.ts` (add
  `import { clipPolygon, queryTriangles, type TriangleIndex } from './blood-surface';` and
  `import { add, cross, dot, normalize, scale, sub } from './vec';`):

```ts
export interface OverlaySoup { positions: number[]; normals: number[]; uvs: number[]; tangents: number[] }
export const emptyOverlay = (): OverlaySoup => ({ positions: [], normals: [], uvs: [], tangents: [] });

/** Append the triangles of a world-space receiver index that lie in a tile, clipped to its square: what the
 *  view draws the tile's paint on. Faces must face the tile's normal (dot > 0.8) and lie within 3 cm of its
 *  plane. Lifted 1.5 mm off the surface, as the geometry stains are. */
export function tileOverlay(index: TriangleIndex, f: TileFrame, tile: number, out: OverlaySoup): void {
  const depth = 0.03, o = f.origin;
  const corner = add(o, add(scale(f.u, tile), scale(f.v, tile)));
  const min: Vec3 = [Math.min(o[0], corner[0]) - depth, Math.min(o[1], corner[1]) - depth, Math.min(o[2], corner[2]) - depth];
  const max: Vec3 = [Math.max(o[0], corner[0]) + depth, Math.max(o[1], corner[1]) + depth, Math.max(o[2], corner[2]) + depth];
  queryTriangles(index, min, max, (a, b, c) => {
    const norm = normalize(cross(sub(b, a), sub(c, a)));
    if (dot(norm, f.normal) < 0.8) return;
    const local = [a, b, c].map(p => { const r = sub(p, o); return [dot(r, f.u), dot(r, f.v), dot(r, f.normal)] as Vec3; });
    const poly = clipPolygon(local, [0, 0, -depth], [tile, tile, depth]);
    for (let k = 1; k + 1 < poly.length; k++) for (const p of [poly[0]!, poly[k]!, poly[k + 1]!]) {
      const at = add(o, add(scale(f.u, p[0]), add(scale(f.v, p[1]), scale(f.normal, p[2]))));
      out.positions.push(...add(at, scale(norm, 0.0015)));
      out.normals.push(...norm); out.tangents.push(...f.u);
      out.uvs.push(p[0] / tile, p[1] / tile);
    }
  });
}
```

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/lab/sdf-zombie/blood-paint.test.ts`
Expected: PASS.

- [x] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/blood-paint.ts src/lab/sdf-zombie/blood-paint.test.ts
git commit -m "feat(blood-paint): overlay geometry clipped to a tile"
```

---

### Task 6: WGSL and the paint view

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/blood-paint.wgsl.ts`
- Create: `src/lab/sdf-zombie/webgpu/blood-paint-view.ts`
- Test: `src/lab/sdf-zombie/webgpu/blood-paint-view.test.ts` (create)

- [x] **Step 1: Write `src/lab/sdf-zombie/webgpu/blood-paint.wgsl.ts`**

```ts
// Blood paint shading (spec part 3). `paint` is the sampled RG8 tile: r thickness 0..1, g wet time
// (g x 255: 0 = dry, else seconds after `base` in 0.25 s steps). Filtering blends g between texels; a filtered g
// below 1 is an edge toward a dry texel and counts as dry in proportion.
export const BP_SHADE_WGSL = /* wgsl */ `fn bpShade(paint: vec4<f32>, base: f32, clock: f32, drySeconds: f32) -> vec4<f32> {
  let thick = paint.r;
  let g = paint.g * 255.0;
  let age = clock - (base + g * 0.25);
  let wetNow = (1.0 - smoothstep(0.0, drySeconds, age)) * clamp(g, 0.0, 1.0);
  let fadeIn = select(1.0, smoothstep(-0.25, 0.0, age), g >= 1.0);
  let body = smoothstep(0.2, 0.9, thick);
  let colour = mix(vec3<f32>(0.10, 0.012, 0.010), vec3<f32>(0.30, 0.010, 0.020), body) * mix(0.72, 1.12, wetNow);
  return vec4<f32>(colour, smoothstep(0.02, 0.25, thick) * fadeIn);
}`;

export const BP_ROUGHNESS_WGSL = /* wgsl */ `fn bpRoughness(paint: vec4<f32>, base: f32, clock: f32, drySeconds: f32) -> f32 {
  let g = paint.g * 255.0;
  let age = clock - (base + g * 0.25);
  let wetNow = (1.0 - smoothstep(0.0, drySeconds, age)) * clamp(g, 0.0, 1.0);
  return mix(0.88, 0.16, wetNow * smoothstep(0.1, 0.5, paint.r));
}`;

// A slight bump from the thickness gradient (dx, dy: thickness differences two texels apart along the tile's
// u and v), so wet blood catches the light at its rim.
export const BP_NORMAL_WGSL = /* wgsl */ `fn bpNormal(n: vec3<f32>, tangent: vec3<f32>, dx: f32, dy: f32) -> vec3<f32> {
  let bitangent = cross(tangent, n);
  return normalize(n - tangent * dx * 0.9 - bitangent * dy * 0.9);
}`;
```

- [x] **Step 2: Write the failing view test** `src/lab/sdf-zombie/webgpu/blood-paint-view.test.ts`

```ts
// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import { createBloodPaintView } from './blood-paint-view';
import type { Stamp } from '../blood-spatter';

const floorStamp = (x: number, z: number): Stamp => ({ pos: [x, 0, z], normal: [0, 1, 0], kind: 'floor', dir: [1, 0, 0],
  radius: 0.05, shape: 'splat', length: 0, seed: 0.37 });

function fixture(initialLayers?: number) {
  const parent = new THREE.Group();
  const view = createBloodPaintView({ parent, renderer: {} as THREE.WebGPURenderer, clock: uniform(0), lightsFor: () => null, initialLayers });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
  floor.updateMatrixWorld(true);
  const p = floor.geometry.toNonIndexed().getAttribute('position').array as Float32Array;
  view.addReceiver(floor, new Float32Array(p), 1);
  return { view, parent };
}

describe('blood paint view', () => {
  it('builds one overlay per room for the painted tiles and uploads only dirty layers', () => {
    const { view, parent } = fixture();
    expect(view.stamp(floorStamp(0.25, 0.25), 0)).toBe(true);
    view.sync();
    const st = view.stats();
    expect(st.tiles).toBe(1); expect(st.overlayVertices).toBeGreaterThan(0);
    expect(st.dirtyLastFrame).toBe(1); expect(st.uploadBytesLastFrame).toBe(128 * 128 * 2);
    expect(parent.children.length).toBe(1);
    view.sync();
    expect(view.stats().dirtyLastFrame).toBe(0);
  });
  it('swaps in a bigger texture when the store grows, and keeps drawing every tile', () => {
    const { view } = fixture(1);
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    const first = view.texture();
    view.stamp(floorStamp(1.25, 0.25), 0); view.sync();
    expect(view.texture()).not.toBe(first);
    expect(view.texture().image.depth).toBe(2);
    expect(view.stats().grows).toBe(1); expect(view.stats().tiles).toBe(2);
  });
  it('ignores non-floor stamps, clears to nothing, and hides with setEnabled(false)', () => {
    const { view, parent } = fixture();
    expect(view.stamp({ ...floorStamp(0, 0), kind: 'wall' }, 0)).toBe(false);
    view.stamp(floorStamp(0.25, 0.25), 0); view.sync();
    view.clear(); view.sync();
    expect(view.stats().tiles).toBe(0); expect(view.stats().overlayVertices).toBe(0);
    view.setEnabled(false); expect(view.enabled).toBe(false);
    expect(parent.children.every(c => !c.visible)).toBe(true);
    view.dispose();
  });
});
```

- [x] **Step 3: Run it and see it fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/blood-paint-view.test.ts`
Expected: FAIL, module not found.

- [x] **Step 4: Implement `src/lab/sdf-zombie/webgpu/blood-paint-view.ts`**

```ts
// Blood paint view (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 3): the only Three code
// of blood paint. Owns the RG8 DataArrayTexture (the store's texels; dirty layers uploaded with addLayerUpdate,
// a new texture when the store grows), one overlay mesh per room drawn with that room's lights, and the uniforms.
// The look is WGSL (blood-paint.wgsl.ts); the logic is blood-paint.ts / blood-spatter.ts.
import * as THREE from 'three/webgpu';
import { attribute, float, normalLocal, output, texture, transformNormalToView, uniform, uniformArray, uv, vec2, vec4, wgslFn } from 'three/tsl';
import { clearPaint, createPaintStore, emptyOverlay, paintStamp, takeChanges, tileOverlay, type OverlaySoup, type PaintStore, type Tile } from '../blood-paint';
import type { Stamp } from '../blood-spatter';
import { indexTriangles, type TriangleIndex } from '../blood-surface';
import { BP_NORMAL_WGSL, BP_ROUGHNESS_WGSL, BP_SHADE_WGSL } from './blood-paint.wgsl';
import { SBFINISH_WGSL } from './surface-blood.wgsl';

const shadeFn = wgslFn(BP_SHADE_WGSL);
const roughFn = wgslFn(BP_ROUGHNESS_WGSL);
const normalFn = wgslFn(BP_NORMAL_WGSL);
const finishFn = wgslFn(SBFINISH_WGSL);

interface PaintReceiver { mesh: THREE.Mesh; world: TriangleIndex; room: number; min: THREE.Vector3; max: THREE.Vector3 }
interface RoomOverlay { mesh: THREE.Mesh; tiles: Map<number, OverlaySoup>; stale: boolean }

export interface BloodPaintStats {
  enabled: boolean; tiles: number; capacity: number; maxTiles: number; stamps: number; dropped: number;
  texelWrites: number; grows: number; dirtyLastFrame: number; uploadBytesLastFrame: number; textureBytes: number;
  overlayVertices: number; stampMs: number;
}
export interface BloodPaintView {
  enabled: boolean;
  /** A static level mesh paint may lie on; `world` is its triangle soup in world space. */
  addReceiver(mesh: THREE.Mesh, world: Float32Array, room: number): void;
  /** Bake a stamp now (false: not a floor stamp, nothing done). */
  stamp(s: Stamp, clock: number): boolean;
  /** Once per frame: upload dirty layers, swap the texture after growth, rebuild overlays of new tiles. */
  sync(): void;
  clear(): void;
  setEnabled(on: boolean): void;
  texture(): THREE.DataArrayTexture;
  stats(): BloodPaintStats;
  precompile(camera: THREE.Camera): Promise<void>;
  dispose(): void;
}

function makeTexture(s: PaintStore): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(s.texels, s.res, s.res, s.capacity);
  t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false; t.needsUpdate = true; // first upload: every layer
  return t;
}

export function createBloodPaintView(opts: {
  parent: THREE.Group; renderer: THREE.WebGPURenderer; clock: ReturnType<typeof uniform>;
  lightsFor(mesh: THREE.Mesh): THREE.MeshStandardNodeMaterial['lightsNode'];
  initialLayers?: number; drySeconds?: number;
}): BloodPaintView {
  const store = createPaintStore({ initialLayers: opts.initialLayers });
  let tex = makeTexture(store);
  const paintTex = texture(tex);
  const bases = uniformArray(Array.from({ length: store.maxTiles }, () => 0), 'float');
  const drySeconds = uniform(opts.drySeconds ?? 60);
  const receivers: PaintReceiver[] = [];
  const rooms = new Map<number, RoomOverlay>();
  let dirtyLastFrame = 0, uploadBytesLastFrame = 0, stampMs = 0, overlayVertices = 0;

  function material(receiver: THREE.Mesh): THREE.MeshStandardNodeMaterial {
    const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    m.name = 'blood-paint';
    const layer = attribute('paintLayer', 'float').add(0.5).toInt();
    const st = uv(), d = 1 / store.res;
    const at = (x: number, y: number) => paintTex.sample(st.add(vec2(x * d, y * d))).depth(layer);
    const paint = at(0, 0), base = bases.element(layer);
    m.colorNode = vec4(shadeFn({ paint, base, clock: opts.clock, drySeconds }) as never);
    m.roughnessNode = float(roughFn({ paint, base, clock: opts.clock, drySeconds }) as never);
    const dx = at(1, 0).r.sub(at(-1, 0).r), dy = at(0, 1).r.sub(at(0, -1).r);
    m.normalNode = transformNormalToView(normalFn({ n: normalLocal, tangent: attribute('paintTangent', 'vec3'), dx, dy }) as never);
    m.outputNode = finishFn({ lit: output });
    m.lightsNode = opts.lightsFor(receiver);
    m.emissive.setRGB(0.018, 0.0007, 0.0012); // the stains' dark-red readability floor
    return m;
  }
  function room(r: PaintReceiver): RoomOverlay {
    let o = rooms.get(r.room);
    if (!o) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), material(r.mesh));
      mesh.name = `blood-paint:room-${r.room}`; mesh.frustumCulled = false; mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false; mesh.receiveShadow = r.mesh.receiveShadow; mesh.visible = false;
      opts.parent.add(mesh);
      o = { mesh, tiles: new Map(), stale: false }; rooms.set(r.room, o);
    }
    return o;
  }
  function addTile(t: Tile): void {
    const T = store.tileSize, o = t.frame.origin;
    for (const r of receivers) {
      if (o[0] > r.max.x || o[0] + T < r.min.x || o[2] > r.max.z || o[2] + T < r.min.z
        || o[1] > r.max.y + 0.03 || o[1] < r.min.y - 0.03) continue;
      const soup = emptyOverlay();
      tileOverlay(r.world, t.frame, T, soup);
      if (!soup.positions.length) continue;
      const ro = room(r), prev = ro.tiles.get(t.layer);
      if (prev) for (const k of ['positions', 'normals', 'uvs', 'tangents'] as const) prev[k].push(...soup[k]);
      else ro.tiles.set(t.layer, soup);
      ro.stale = true;
    }
  }
  function rebuild(o: RoomOverlay): void {
    const pos: number[] = [], nor: number[] = [], uvs: number[] = [], tan: number[] = [], lay: number[] = [];
    for (const [layer, s] of o.tiles) {
      pos.push(...s.positions); nor.push(...s.normals); uvs.push(...s.uvs); tan.push(...s.tangents);
      for (let k = 0; k < s.positions.length / 3; k++) lay.push(layer);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('paintTangent', new THREE.Float32BufferAttribute(tan, 3));
    g.setAttribute('paintLayer', new THREE.Float32BufferAttribute(lay, 1));
    o.mesh.geometry.dispose(); o.mesh.geometry = g;
    o.mesh.visible = pos.length > 0; o.stale = false;
  }

  const view: BloodPaintView = {
    enabled: true,
    addReceiver(mesh, world, roomId) {
      const index = indexTriangles(world);
      receivers.push({ mesh, world: index, room: roomId,
        min: new THREE.Vector3().fromArray(index.root.min), max: new THREE.Vector3().fromArray(index.root.max) });
    },
    stamp(s, clock) {
      const t0 = performance.now();
      const done = paintStamp(store, s, clock);
      stampMs += performance.now() - t0;
      return done;
    },
    sync() {
      const c = takeChanges(store);
      dirtyLastFrame = c.dirty.length;
      for (const layer of c.dirty) bases.array[layer] = store.base[layer]!;
      if (c.grew) {
        // a new texture uploads every layer on first use; adding layer updates to it would upload only those
        const old = tex; tex = makeTexture(store); paintTex.value = tex; old.dispose();
        uploadBytesLastFrame = store.texels.byteLength;
      } else if (c.dirty.length) {
        for (const layer of c.dirty) tex.addLayerUpdate(layer);
        tex.needsUpdate = true;
        uploadBytesLastFrame = c.dirty.length * store.res * store.res * 2;
      } else uploadBytesLastFrame = 0;
      for (const t of c.added) addTile(t);
      overlayVertices = 0;
      for (const o of rooms.values()) { if (o.stale) rebuild(o); overlayVertices += o.mesh.geometry.getAttribute('position')?.count ?? 0; }
    },
    clear() {
      clearPaint(store);
      for (const o of rooms.values()) { o.tiles.clear(); o.stale = true; }
      tex.needsUpdate = true; // the whole (now zero) texture
      stampMs = 0;
    },
    setEnabled(on) {
      view.enabled = on;
      for (const o of rooms.values()) o.mesh.visible = on && (o.mesh.geometry.getAttribute('position')?.count ?? 0) > 0;
    },
    texture: () => tex,
    stats: () => ({
      enabled: view.enabled, tiles: store.tiles.size, capacity: store.capacity, maxTiles: store.maxTiles,
      stamps: store.stamps, dropped: store.dropped, texelWrites: store.texelWrites, grows: store.grows,
      dirtyLastFrame, uploadBytesLastFrame, textureBytes: store.texels.byteLength, overlayVertices,
      stampMs: Math.round(stampMs * 100) / 100,
    }),
    async precompile(camera) {
      if (!rooms.size && receivers.length) room(receivers[0]!); // at least one material to warm
      const warm = new THREE.Scene();
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([-0.1, 0, 0, 0.1, 0, 0, 0, 0, 0.1], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
      g.setAttribute('paintTangent', new THREE.Float32BufferAttribute([1, 0, 0, 1, 0, 0, 1, 0, 0], 3));
      g.setAttribute('paintLayer', new THREE.Float32BufferAttribute([0, 0, 0], 1));
      for (const o of rooms.values()) { const m = new THREE.Mesh(g, o.mesh.material); m.receiveShadow = true; warm.add(m); }
      try { await opts.renderer.compileAsync(warm, camera); } finally { g.dispose(); }
    },
    dispose() {
      for (const o of rooms.values()) { o.mesh.removeFromParent(); o.mesh.geometry.dispose(); (o.mesh.material as THREE.Material).dispose(); }
      rooms.clear(); receivers.length = 0; tex.dispose();
    },
  };
  return view;
}
```

  Notes for the implementer:
  - `paintTex.sample(…).depth(…)` clones keep `referenceNode` pointing at `paintTex` (three r187
    `TextureNode.depth`), so setting `paintTex.value` swaps the texture for every sample. If a capture after
    growth (task 8) shows the old texture still bound, set `.value` on each sampled node instead (keep them in
    a list in `material`).
  - `uniformArray` re-uploads its `array` every render (`NodeUpdateType.RENDER`); 1,024 floats pad to 16 KB.
  - If `toInt()` on the attribute does not type-check, use `int(attribute('paintLayer', 'float').add(0.5))`
    with `int` from `three/tsl`.
  - `paintTex`, `bases` and `drySeconds` are shared by every room's material.
  - The spec says one overlay per receiver; this plan makes one per **room**, because the room is what picks the
    lights and it means fewer draws. Each room overlay holds the clipped triangles of every receiver in that room.
  - `room()` in `precompile` makes the first receiver's room overlay so its material exists; it stays hidden
    until painted.

- [x] **Step 5: Run the test and see it pass; typecheck**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/blood-paint-view.test.ts && npm run typecheck`
Expected: PASS, no type errors.

- [x] **Step 6: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/blood-paint.wgsl.ts src/lab/sdf-zombie/webgpu/blood-paint-view.ts src/lab/sdf-zombie/webgpu/blood-paint-view.test.ts
git commit -m "feat(blood-paint): WGSL shading and the paint view (texture, room overlays, growth)"
```

---

### Task 7: Route landings, flags and seams

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/surface-blood-view.ts`
- Modify: `src/lab/sdf-zombie/webgpu/surface-blood-view.test.ts`
- Modify: `src/lab/sdf-zombie/webgpu/game-blood-mix.ts` (`layMark`, ~line 167) and `game-blood-mix.test.ts` (~line 185)
- Modify: `src/lab/sdf-zombie/webgpu/game-main.ts` (~lines 1502 and 5178)
- Modify: `src/lab/sdf-zombie/webgpu/game-seams-fx.ts` (~line 28)
- Modify: `scripts/sdf-game-surface-blood-gate.mjs` (the `boot(` call for each renderer)

- [x] **Step 1: Write the failing routing tests** (append to `surface-blood-view.test.ts`)

```ts
describe('blood paint routing', () => {
  function paintFixture(paint: boolean) {
    const scene = new THREE.Scene(), level = new THREE.Group(), sim = createBloodSim();
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial());
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.MeshStandardMaterial());
    wall.position.set(0, 1, -2); level.add(floor, wall); scene.add(level);
    const view = createSurfaceBloodView({ scene, level, sim, renderer: {} as THREE.WebGPURenderer,
      roomFor: () => 1, lightsFor: () => null, paint });
    view.setEnabled(true); view.advance(0);
    return view;
  }
  it('floor landings are baked, wall landings stay geometry stains', () => {
    const view = paintFixture(true);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    view.deposit(view.sweep([0, 1, 0], [0, 1, -3])!, { vel: [0, 0, -3], size: 0.05 });
    view.sync();
    expect(view.stats().stains).toBe(1);
    expect(view.stats().paint!.stamps).toBe(1); expect(view.stats().paint!.tiles).toBeGreaterThan(0);
    view.dispose();
  });
  it('burst landings always stamp; small drops are thinned', () => {
    const view = paintFixture(true);
    const hit = view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!;
    for (let k = 0; k < 30; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.01, burst: true });
    for (let k = 0; k < 30; k++) view.deposit(hit, { vel: [0, -4, 0], size: 0.01 });
    const stamps = view.stats().paint!.stamps;
    expect(stamps).toBeGreaterThan(30); expect(stamps).toBeLessThan(60);
    view.dispose();
  });
  it('setPaint(false) sends floor landings back to geometry stains (the A/B)', () => {
    const view = paintFixture(true);
    view.setPaint(false);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.05 });
    expect(view.stats().stains).toBe(1); expect(view.stats().paint!.stamps).toBe(0);
    view.dispose();
  });
  it('without the paint option nothing changes', () => {
    const view = paintFixture(false);
    view.deposit(view.sweep([0.25, 1, 0.25], [0.25, -1, 0.25])!, { vel: [0, -4, 0], size: 0.01 });
    expect(view.stats().stains).toBe(1); expect(view.stats().paint).toBeNull();
    view.dispose();
  });
});
```

- [x] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/surface-blood-view.test.ts`
Expected: FAIL (`paint` option, `setPaint`, `stats().paint` unknown).

- [x] **Step 3: Implement in `surface-blood-view.ts`**

  Imports to add:

```ts
import { spatterStamp, surfaceKind } from '../blood-spatter';
import { createBloodPaintView, type BloodPaintView, type BloodPaintStats } from './blood-paint-view';
```

  Interface changes (in `SurfaceBloodView`):

```ts
  /** Blood paint (null without the `paint` option). Floor landings are baked into it while it is enabled. */
  paint: BloodPaintView | null;
  setPaint(on: boolean): void;
  deposit(hit: SurfaceHit, d: Pick<Droplet, 'vel' | 'size'> & { burst?: boolean }): void;
  stats(): { /* existing fields */ ...; paint: BloodPaintStats | null };
```

  (Write the `stats` return type out in full: the existing fields plus `paint: BloodPaintStats | null`.)

  Options: add `paint?: boolean | { initialLayers?: number }` to `createSurfaceBloodView`'s `opts`. After `group`
  is made:

```ts
  const paint: BloodPaintView | null = opts.paint
    ? createBloodPaintView({ parent: group, renderer: opts.renderer, clock, lightsFor: opts.lightsFor,
      initialLayers: typeof opts.paint === 'object' ? opts.paint.initialLayers : undefined })
    : null;
  let landings = 0;
```

  (`clock` is the existing `uniform(0)`; move the `const clock = uniform(0), drySeconds = uniform(120);` line above
  this block if it sits below.)

  In `build()`, after `receivers.push(…)`, add the receiver to the paint view in world space:

```ts
      if (paint) {
        mesh.updateWorldMatrix(true, false);
        const world = new Float32Array(positions.length), v = new THREE.Vector3();
        for (let k = 0; k < positions.length; k += 3) v.fromArray(positions, k).applyMatrix4(mesh.matrixWorld).toArray(world, k);
        paint.addReceiver(mesh, world, room);
      }
```

  `deposit` becomes (the old body unchanged after the new first block):

```ts
    deposit(hit, d) {
      if (paint?.enabled) {
        // Blood paint (phase A): floors are thinned and baked, ceilings dropped; walls and 'other' keep today's
        // stains untouched (no thinning), so the kind is decided before the spatter rules run.
        const kind = surfaceKind(hit.normal);
        if (kind === 'ceiling') return;
        if (kind === 'floor') {
          const stamp = spatterStamp({ pos: hit.pos, normal: hit.normal, vel: d.vel, size: d.size, burst: !!d.burst }, landings++);
          if (!stamp) return; // thinned
          // false: the tile budget is full or no texel was written; keep the landing as a stain, not lose it
          if (paint.stamp(stamp, state.clock)) return;
        }
      }
      const r = receivers[hit.receiver]; if (!r) return;
      // … the existing body …
    },
```

  New members on `view`:

```ts
    paint,
    setPaint(on) { paint?.setEnabled(on); }, // the group's own visibility still hides it when decals are off
```

  In `sync()`, first line: `paint?.sync();` (before the `if (!built || revision === state.revision) return;`).
  In `clear()`: add `paint?.clear(); landings = 0;`. In `stats`: add `paint: paint?.stats() ?? null`. In
  `precompile`: after the existing body's `try … finally`, add `await paint?.precompile(camera);`. In `dispose`:
  add `paint?.dispose();`. The paint overlays are children of `group`, so `setEnabled(false)` already hides them
  and the deferred router's `forward` registration of `group` covers them.

- [x] **Step 4: Run the tests and see them pass**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/surface-blood-view.test.ts`
Expected: PASS, old tests included (they make the view without `paint`).

- [x] **Step 5: Burst landings say so.** In `game-blood-mix.ts` `layMark`, change the deposit to

```ts
      surfaces.deposit(hit, { vel: [drop.vel[0], drop.vel[1], drop.vel[2]], size: drop.size, burst: true });
```

  and in `game-blood-mix.test.ts` ('decals on: each mark is swept…'), after `expect(drop.size).toBeGreaterThan(0);`
  add `expect((drop as { burst?: boolean }).burst).toBe(true);`.

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-blood-mix.test.ts`
Expected: PASS.

- [x] **Step 6: Flags in `game-main.ts`.** In the URL-flag comment block (~line 1502) under `?surfaceblood=0` add:

```ts
  //   ?bloodpaint=0       floor blood as the old geometry stains instead of baked paint (A/B; paint on by default)
  //   ?bloodpaintlayers=N blood paint's texture starts at N layers (test the growth path with 2)
```

  At `createSurfaceBloodView({` (~line 5178) add the option:

```ts
    paint: new URLSearchParams(location.search).get('bloodpaint') === '0' ? false
      : { initialLayers: Number(new URLSearchParams(location.search).get('bloodpaintlayers')) || undefined },
```

- [x] **Step 7: Seams in `game-seams-fx.ts`.** Add `import { SPATTER } from '../blood-spatter';` and, next to
  `surfaceBloodStats`:

```ts
    /** Blood paint stats (null with ?bloodpaint=0): tiles, capacity, stamps, dropped, uploads, memory, stampMs. */
    bloodPaint: () => ctx.vfx.surfaceBlood?.stats().paint ?? null,
    /** Live A/B: false sends floor landings back to geometry stains and hides the paint. */
    setBloodPaint(on: boolean) { ctx.vfx.surfaceBlood?.setPaint(on); return ctx.vfx.surfaceBlood?.stats().paint ?? null; },
    /** Phase A tuning: merge numbers into the spatter rules (blood-spatter.ts SPATTER) and return them. */
    setSpatter(partial: Partial<typeof SPATTER>) { Object.assign(SPATTER, partial); return { ...SPATTER }; },
```

- [x] **Step 8: The old gate keeps gating the old stains.** In `scripts/sdf-game-surface-blood-gate.mjs` change
  `boot(\`level=night-train&surfaceblood=1&renderer=${mode}\`)` to
  `boot(\`level=night-train&surfaceblood=1&bloodpaint=0&renderer=${mode}\`)`, with a comment that this gate
  checks the geometry stains and blood paint has its own capture (`scripts/blood-paint-capture.mjs`).

- [x] **Step 9: Typecheck and the changed tests**

Run: `npm run typecheck && npm run test:changed`
Expected: no type errors; changed tests PASS. If `game-context-coverage` complains, the new state is inside the
view (not on `main()`), so read its message before changing anything.

- [x] **Step 10: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/surface-blood-view.ts src/lab/sdf-zombie/webgpu/surface-blood-view.test.ts \
  src/lab/sdf-zombie/webgpu/game-blood-mix.ts src/lab/sdf-zombie/webgpu/game-blood-mix.test.ts \
  src/lab/sdf-zombie/webgpu/game-main.ts src/lab/sdf-zombie/webgpu/game-seams-fx.ts scripts/sdf-game-surface-blood-gate.mjs
git commit -m "feat(blood-paint): floor landings baked into paint; ?bloodpaint=0 A/B and seams"
```

---

### Task 8: Look check captures and numbers

**Files:**
- Create: `scripts/blood-paint-capture.mjs`, `scripts/blood-paint-capture.sh`
- Create: `docs/dev-notes/2026-12-09-blood-paint/NOTES.md` (images beside it are gitignored)

- [x] **Step 1: Write `scripts/blood-paint-capture.sh`**

```bash
#!/usr/bin/env bash
# Blood paint phase A look check (plan docs/superpowers/plans/2026-12-09-blood-paint-phase-a.md, task 8).
set -euo pipefail
cd "$(dirname "$0")/.."
export LAB_VITE_PORT="${LAB_VITE_PORT:-5369}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9369}"
. scripts/lab-servers.sh
trap lab_servers_down EXIT
lab_servers_up
node scripts/blood-paint-capture.mjs
```

  Then `chmod +x scripts/blood-paint-capture.sh`.

- [x] **Step 2: Write `scripts/blood-paint-capture.mjs`**

```js
// Blood paint phase A look check: the arena floor after a slug, a pellet volley and a double barrel at 1.5 m, then
// the volley again after a minute of drying; each with ?bloodpaint=0 too (the A/B), and one volley with
// ?bloodpaintlayers=2 (the texture must grow and keep drawing). Writes PNGs + metrics.json to OUT.
// Headless Chrome only (scripts/blood-paint-capture.sh starts it).
import { mkdirSync, writeFileSync } from 'node:fs';
import { connectGame, bootCloseupPage, sleep } from './lib/sdf-closeup-stage.mjs';
import { decodePng } from './lib/demo-presented.mjs';

const VITE = process.env.LAB_VITE_PORT ?? '5369', CDP = process.env.LAB_CDP_PORT ?? '9369';
const OUT = process.env.GAME_OUT ?? 'docs/dev-notes/2026-12-09-blood-paint';
mkdirSync(OUT, { recursive: true });
const { send, evaluate } = await connectGame({ vite: VITE, cdp: CDP, width: 1000, height: 750 });

/** Share of pixels in the lower two thirds that read as blood (red well above green and blue). */
function redCoverage(png) {
  const { w, h, ch, data } = decodePng(png);
  let n = 0, red = 0;
  for (let y = Math.floor(h / 3); y < h; y++) for (let x = 0; x < w; x++) {
    const o = (y * w + x) * ch, r = data[o], g = data[o + 1], b = data[o + 2];
    n++; if (r > 35 && r > g * 2.2 && r > b * 1.8) red++;
  }
  return +(red / n * 100).toFixed(3);
}
async function shot(name) {
  await evaluate('__sdfGame.step(1, 0)'); await sleep(150);
  const png = Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64');
  writeFileSync(`${OUT}/${name}.png`, png);
  return redCoverage(png);
}
async function boot(query) {
  await bootCloseupPage({ send, evaluate, url: `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=zombie&seed=123&${query}` });
  await evaluate(`__sdfGame.setAdaptive(false);__sdfGame.setVhs(null);__sdfGame.setSmear(0);__sdfGame.setInfiniteAmmo(true);
    for (const k of ['gooPanel','woundPanel','shutterPanel','vhsPanel','lightLayersPanel','surfaceBloodPanel']) __sdfGame[k]?.(false);
    document.getElementById('loader')?.classList.add('loader-hidden');
    for (const e of document.querySelectorAll('body *')) if (e.tagName !== 'CANVAS' && ['fixed','absolute'].includes(getComputedStyle(e).position)) e.style.visibility = 'hidden';`);
}
/** Stand at (x, z) turned toward the point (tx, tz). setPose's yaw convention is not documented, so the yaw is
 *  found by trying the eight compass directions against the aim ray and keeping the best. */
async function standFacing(x, z, tx, tz, pitch) {
  return evaluate(`(() => {
    let best = null;
    for (let k = 0; k < 8; k++) {
      const yaw = k * Math.PI / 4;
      __sdfGame.setPose(${x}, ${z}, yaw, 0); __sdfGame.step(1, 0);
      const r = __sdfGame.aimRay(), dx = ${tx} - r.eye[0], dz = ${tz} - r.eye[2];
      const score = (r.dir[0] * dx + r.dir[2] * dz) / (Math.hypot(r.dir[0], r.dir[2]) * Math.hypot(dx, dz));
      if (!best || score > best.score) best = { yaw, score };
    }
    if (best.score < 0.9) throw new Error('could not face the target: ' + JSON.stringify(best));
    __sdfGame.setPose(${x}, ${z}, best.yaw, ${pitch}); __sdfGame.step(1, 0);
    return best;
  })()`);
}
/** Stand `dist` metres from the enemy (on +z) facing it. */
async function faceEnemy(dist) {
  const e = await evaluate('__sdfGame.actorTrace()[0].pos');
  await standFacing(e[0], e[2] + dist, e[0], e[2], -0.05);
  return { enemy: e };
}
/** Look down at the floor around the enemy from 1.6 m off on the diagonal. */
async function lookAtFloor(face) {
  const [ex, , ez] = face.enemy;
  await standFacing(ex + 1.6, ez + 1.6, ex, ez, -0.85);
}
const SHOTS = {
  slug: { dist: 3, fire: '__sdfGame.fireSlug()' },
  volley: { dist: 3, fire: '__sdfGame.fire(1)' },
  double: { dist: 1.5, fire: '__sdfGame.fire(2)' },
};
const metrics = { runs: {} };
try {
  for (const paint of ['1', '0']) for (const [name, s] of Object.entries(SHOTS)) {
    await boot(`bloodpaint=${paint}`);
    const face = await faceEnemy(s.dist);
    await evaluate(s.fire);
    await evaluate('__sdfGame.step(180)'); // 3 s: the blood lands
    await lookAtFloor(face);
    const key = `${name}-paint${paint}`;
    const red = await shot(key);
    const run = { red, paint: await evaluate('__sdfGame.bloodPaint()'), stains: await evaluate('__sdfGame.surfaceBloodStats()') };
    if (name === 'volley') {
      await evaluate('__sdfGame.step(120, 0.5)'); // 60 s more: dry
      run.dryRed = await shot(`${key}-dry`);
      run.dryPaint = await evaluate('__sdfGame.bloodPaint()');
    }
    metrics.runs[key] = run;
    console.log(key, JSON.stringify({ red: run.red, dryRed: run.dryRed, tiles: run.paint?.tiles, stamps: run.paint?.stamps, stampMs: run.paint?.stampMs, stains: run.stains?.stains }));
  }
  await boot('bloodpaint=1&bloodpaintlayers=2');
  const face = await faceEnemy(3);
  await evaluate('__sdfGame.fire(1)'); await evaluate('__sdfGame.step(180)'); await lookAtFloor(face);
  metrics.runs.grow = { red: await shot('volley-grow'), paint: await evaluate('__sdfGame.bloodPaint()') };
  console.log('grow', JSON.stringify(metrics.runs.grow));
  writeFileSync(`${OUT}/metrics.json`, JSON.stringify(metrics, null, 2));
  const g = metrics.runs.grow, v = metrics.runs['volley-paint1'];
  if (!(v.paint?.stamps > 0)) throw new Error('no paint stamps on the volley');
  if (!(g.paint?.grows >= 1)) throw new Error('texture never grew with bloodpaintlayers=2');
  if (!(g.red > 0)) throw new Error('nothing red after growth: texture swap broken');
} catch (e) {
  writeFileSync(`${OUT}/failure.json`, JSON.stringify({ error: String(e), metrics }, null, 2));
  throw e;
}
process.exit(0);
```

  Notes:
  - `actorTrace()[0].pos` is the enemy's feet. The yaw search is there because `setPose`'s yaw convention is not
    documented; if it throws, print `aimRay()` for yaw 0 and look at the convention in
    `game-seams-weapon-player.ts`. The enemy is pinned by the first pose; if it walks off before the shot, add
    `__sdfGame.freeze(true)` after `boot` (the old gate does) and unfreeze for the 3 s of landing.
  - If a seam named above does not exist on `__sdfGame` (`setVhs`, `setSmear`, `setInfiniteAmmo`, `aimRay`,
    `actorTrace` are in `game-seams-*.ts` today), grep `src/lab/sdf-zombie/webgpu/game-seams-*.ts` for the
    current name; do not add new ones for the capture.
  - The double barrel at 1.5 m is the "gib" case; if the zombie does not gib, say so in the notes and use the
    stump recipe instead: `__sdfGame.setBloodMix('stump')` before firing.

- [x] **Step 3: Run it**

Run: `bash scripts/blood-paint-capture.sh`
Expected: one line per run, then `grow {…}`, exit 0, PNGs and `metrics.json` in
`docs/dev-notes/2026-12-09-blood-paint/`.

- [x] **Step 4: Look at every PNG yourself** (Read each image). Check and write down:
  - spatter, not a pool: separate drops, streaks pointing away from the shot, no 15 cm discs;
  - thick/thin: darker, deeper cores and see-through rims;
  - the dry shot: darker and matte, still there;
  - no tile seams (square edges in the paint at 0.5 m spacing);
  - the paint-0 shots look like today's stains (the A/B baseline).

  Compare numbers: `stamps` per hit against the spec's targets (slug 12–25, volley 20–40). If they are far
  off, retune with `setSpatter` in a scratch run (e.g. `bigDrop`, `smallShare`) and put the chosen numbers
  into `SPATTER`'s defaults with a test update, then rerun the capture.

- [x] **Step 5: Boot time gate.** On this branch and on `main` (a temporary worktree:
  `git worktree add /private/tmp/claude-501/bp-main main`, removed after), run

```bash
BOOT_ONLY=1 BOOT_QUERY='level=arena&spawn=zombie' bash scripts/sdf-game-surface-blood-gate.sh
```

  three times each and record `drawOnce` (from the printed `boot.phases`). Report the medians.

- [x] **Step 6: Write `docs/dev-notes/2026-12-09-blood-paint/NOTES.md`**: what was captured, the table of
  numbers per run (red coverage paint vs paint-0, stamps, tiles, stampMs, upload bytes, texture bytes, the grow
  run), the boot medians, what you saw in each image, what was retuned, and an open "Owner's verdict" section.

- [x] **Step 7: Commit (no PNGs)**

```bash
git add scripts/blood-paint-capture.mjs scripts/blood-paint-capture.sh docs/dev-notes/2026-12-09-blood-paint/NOTES.md
git commit -m "test(blood-paint): phase A look-check capture and notes"
```

- [x] **Step 8: STOP for the owner.** Send the owner the captures (slug, volley, volley dry, double, each with
  its paint-0 twin) and the numbers, and ask them to play `npm run dev:blood`
  (`?bloodpaint=0` for the old look; `__sdfGame.setBloodPaint(false|true)` live). Brush, colour and drying
  changes from their verdict happen here, in this phase, before phase B.

---

### Task 9: Docs

**Files:**
- Modify: `TASKS.md`, `docs/tasks/combat-and-gore.md`, `docs/architecture/module-index.md` (generated),
  `CLAUDE.md` (the `dev:blood` row)

- [x] **Step 1:** Regenerate the module index: `npx tsx scripts/module-index.ts`, then
  `npx vitest run scripts/module-index.test.ts` and see it pass.
- [x] **Step 2:** In `docs/tasks/combat-and-gore.md`, under the decals item, record phase A done (link the
  spec, this plan and the notes) and phases B and C open. In `TASKS.md`, update the blood entry in "In flight".
- [x] **Step 3:** In `CLAUDE.md`'s Running table, add to the `dev:blood` row: floor blood is baked paint
  (`?bloodpaint=0` for the old stains; `__sdfGame.bloodPaint()`, `setBloodPaint(bool)`, `setSpatter({...})`).
- [x] **Step 4: Commit**

```bash
git add TASKS.md docs/tasks/combat-and-gore.md docs/architecture/module-index.md CLAUDE.md
git commit -m "docs(blood-paint): phase A status, flags and seams"
```

---

## Not in this plan (phase B / C, per the spec)

Wall tiles; tile fade-out and layer reuse at the budget (phase A drops new tiles when full and counts them);
"other" surfaces as resized, fading geometry stains without merging; sector levels (E1M1); moving receivers
(paint is world-space and receivers are snapshotted at build: a door that moves leaves its paint behind, so
phase C must skip or re-project moving meshes); GPU cost measured in frame timings.

---

## Revision 1 (2026-12-10): bake the old look

The owner's verdict on the phase A captures: the old stains look better; keep everything glossy. Spec section
"Revision 2026-12-10: bake the old look" is the design. Same rules as above. This is one task for one implementer,
reviewed, then Task 8's capture is rerun (old stains vs baked old look).

**Outcome (2026-12-11):** done in `71b575f57`, review fixes in `bafd7be6c` (coverage `R / 0.55`, waves removed,
`warmPaint()` at precompile, queue catch-up past 48 queued to 4 ms), recaptured in `71eee1b29`; the owner accepted
the look, flat merged pools included. Phase A is closed; phase B is next.

### Task R1: Old-look brush, old sizes, no drying, a stamp budget

**Files:**
- Modify: `src/lab/sdf-zombie/blood-spatter.ts` (+ test): no thinning; the old radius/width/height and smear rule;
  `Stamp` carries `width`, `height`, `look: 'wet' | 'smear'` (and keeps `pos`, `normal`, `kind`, `dir`, `seed`).
  `SPATTER` keeps only what is still used (`smearSpeed` 2.5, `smearRatio` 1.3, `radius` [0.075, 0.34],
  `sizeMul` 2.8, `speedMul` 0.009, `wetAspect` 1.15, `smearAspect` 2.4); `mergeSpatter` still validates it.
- Create: `src/lab/sdf-zombie/blood-paint-mask.ts` (+ test): a pure TypeScript port of `sbMask` (and the old
  thickness profile) with the same hash, and a sprite bank: `MASK_BANK` buckets of the seed (16 to start) × the two
  looks, each a `Float32Array` of N × N (64 to start) coverage × thickness, built lazily. Tests: the port matches
  hand-evaluated values of the WGSL formula at a few points; a bank sprite matches the direct mask within 0.05
  away from the rim; satellites exist outside the rim for some seed.
- Modify: `src/lab/sdf-zombie/blood-paint.ts` (+ test): `paintStamp` samples the bank in the stamp frame
  (`a` along `dir` over `width`, `b` across over `height`, bilinear), writes R = round(255 × coverage ×
  (0.55 + 0.45 × thickness)) with the existing blend and wet-time rules; the bounding box is the stamp's rotated
  `±width × ±height` rectangle (the mask reaches |p| ≈ 0.92 with satellites). Remove the retired rosette brush
  (`brushAt`, `prepareBrush`, `brushExtent`) and their tests; keep `brushEvals`/`texelWrites` meaning.
- Modify: `src/lab/sdf-zombie/webgpu/blood-paint.wgsl.ts`, `webgpu/blood-paint-view.ts`: shading reproduces the
  old wet stain: colour `vec3(0.32, 0.012, 0.023) * (0.7 + 0.3 * thickness)` where thickness is recovered from R
  (`(R - 0.55) / 0.45` clamped), coverage `smoothstep(0.03, 0.12, R)` × fade-in, roughness 0.19, normal from the
  R gradient (as now) plus `sbNormal`'s waves keyed on world position, `sbFinish` kept, emissive floor kept. No
  drying term; G is only the fade-in clock.
- Modify: `src/lab/sdf-zombie/webgpu/surface-blood.wgsl.ts`: `sbSurface` and `sbRoughness` use wet = 1 unless the
  look is the explicit `'dry'` (z ≈ 1), so old stains no longer dry or striate by time.
- Modify: `src/lab/sdf-zombie/webgpu/surface-blood-view.ts`: the floor path stamps every landing (no null
  thinning); a per-frame stamp queue drained in `sync()` up to `stampBudgetMs` (1 ms), reported in stats
  (`queued`, `stampMsLastFrame`). Tests: a queue longer than the budget drains over frames, in order.
- Notes: `docs/dev-notes/2026-12-09-blood-paint/NOTES.md`, "Revision 1" section.

- [x] Write the failing tests first for each pure module (spatter sizes and smear rule; mask port; bank; paint
  sampling, including a smear stamp's footprint being ~2.1× longer than wide; the queue).
- [x] Implement; `npx vitest run` the touched test files; `npm run typecheck`.
- [x] Measure with a scratch `tsx` bench (not committed): stamping ms for a 0.075 m wet, 0.34 m wet and 0.34 m
  smear stamp; one slug's worth (50 stamps). Target: under 1 ms for the largest single stamp.
- [x] Commit: `feat(blood-paint): bake the old stain look (old mask, sizes, no drying, stamp budget)`.
