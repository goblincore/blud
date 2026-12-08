# Blood Sheet Flipbooks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Play a baked fluid-simulation flipbook on one large lit card per impact, in the blood lab, so a hit throws one ragged connected sheet of blood.

**Spec:** `docs/superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md` — read it first.

**Architecture:** A headless Blender script bakes a liquid burst and packs two views (side, front) into data atlases (normal, thickness, coverage) with JSON sidecars. A pure module (`blood-sheet-cards.ts`) turns live splash events and a camera into a sorted card list; a pure shade twin pins the lighting numbers the WGSL uses. A thin renderer module draws the cards and is a second, lazily created sprite mode of the existing impact splash layer, switched from the lab page.

**Tech Stack:** TypeScript, three.js WebGPU + TSL, WGSL string modules, Vitest, Blender 5.2 headless (Mantaflow + Cycles), headless-Chrome capture scripts (`scripts/*.mjs`).

**Scope:** the spec's first slice only: one burst (`impact`), lab only. Not in this plan: the game switch (`__sdfGame.setImpactSplash({ sprites })`), the `fountain` and `fling` bursts, arcs, stains.

**Two departures from the spec, both deliberate:**

1. The atlas is packed inside the Blender script, not by a separate Node script. The passes are float images Blender reads natively; a Node packer would need an EXR decoder for nothing.
2. The lab gets its own `sprites` control beside the shape control, not a third shape. `shape === 'splash'` is tested in a dozen places of `blood-compare-main.ts`; a sprite mode of the splash shape touches two.

---

## Rules for every task

- **Port-ready by construction (release is a Rust + wgpu port — production scope §4.6):**
  - Game logic goes in a **pure, renderer-free module with its own tests** (no `three` import; plain data in, plain data out). The renderer-facing module only reads that logic's output and writes uniforms/objects.
  - Rendering that matters goes in **hand-written WGSL** (`*.wgsl.ts` string modules). TSL node graphs are for thin glue (binding, blending), not for the effect itself.
  - Keep the simulation deterministic (seeded hash, sim-time clocks, no wall-clock in logic) and console/capture seams in plain data.
- Work ONLY in your dispatch worktree. Never `git stash`. `node_modules` resolves from the primary checkout — do not reinstall.
- **Targeted tests only** (`npx vitest run <path>`, or `npm run test:changed`) plus `npm run typecheck`. Never the full suite locally.
- **Headless capture only** — the in-app browser pane loses the WebGPU device. Capture scripts fail on renderer pipeline errors.
- **Prove visual and performance claims with a number** and look at the images yourself.
- WebGPU: alpha in `colorNode.w`, never `alphaHash`/`alphaTest`. Never sample the render target you are writing.
- `wgslFn` sources begin with `fn` (no leading comment) and hold ONE function each.
- Kill anything you start outside a capture script in the same step.
- Every new module starts with the two-line header the module index reads: `// <repo path>` then `//` then a one-sentence summary.
- The owner's screenshots of the reference game are not to be added to the repo.

## File map

| File | New? | Responsibility |
| --- | --- | --- |
| `src/lab/sdf-zombie/blood-sheet-cards.ts` | new | Sidecar type and parser, frame choice, cell UVs, card list from events and camera. Pure. |
| `src/lab/sdf-zombie/blood-sheet-cards.test.ts` | new | Its tests. |
| `src/lab/sdf-zombie/blood-sheet-shade.ts` | new | Shading constants and the CPU twin of the WGSL shade. Pure. |
| `src/lab/sdf-zombie/blood-sheet-shade.test.ts` | new | Its tests, and the WGSL-string checks. |
| `src/lab/sdf-zombie/webgpu/blood-sheet.wgsl.ts` | new | `bloodSheetShade`, built from the constants. |
| `scripts/blood-sheet-bake.py` | new | Blender: bake, render passes, pack atlases, write sidecars. |
| `public/assets/lab/blood-sheets/impact-{side,front}.{png,json}` | new | The baked burst. Tracked; our own work. |
| `src/lab/sdf-zombie/blood-sheet-atlas.test.ts` | new | The committed atlases agree with their sidecars. |
| `src/lab/sdf-zombie/webgpu/blood-sheet-view.ts` | new | Loads atlases, instanced card mesh, material glue. |
| `src/lab/sdf-zombie/webgpu/impact-splash.ts` | modify | `setSpriteMode`, lazy sheet view. |
| `src/lab/sdf-zombie/webgpu/impact-splash.test.ts` | modify | Sprite-mode tests. |
| `src/lab/sdf-zombie/webgpu/blood-compare-main.ts` | modify | `sprites` row, `setSplashSprites`, `benchSplash`, state. |
| `scripts/blood-sheet-capture.mjs` | new | Shots, sheet, shape metrics, cost. |
| `docs/dev-notes/2026-12-07-blood-sheets/NOTES.md` | new | Evidence and verdicts. |

---

## Task 1: Card logic (pure)

**Files:**
- Create: `src/lab/sdf-zombie/blood-sheet-cards.ts`
- Test: `src/lab/sdf-zombie/blood-sheet-cards.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lab/sdf-zombie/blood-sheet-cards.test.ts
//
// Tests for the blood sheet card logic: sidecar parsing, frame choice, cell UVs and the card list.
import { describe, expect, it } from 'vitest';
import {
  BLOOD_SHEET_MAX_CARDS, buildBloodSheetCards, parseBloodSheetMeta, sheetCellUv, sheetFrameAt,
  type BloodSheetEventIn, type BloodSheetMeta,
} from './blood-sheet-cards';

const side: BloodSheetMeta = {
  version: 1, burst: 'impact', view: 'side', cols: 8, rows: 4, cell: 256, pad: 2,
  frames: 32, fps: 40, worldSize: 0.9, anchor: [0.5, 0.1],
};
const front: BloodSheetMeta = { ...side, view: 'front', anchor: [0.5, 0.5] };
const metas = { side, front };
const ev = (o: Partial<BloodSheetEventIn> = {}): BloodSheetEventIn => ({
  origin: [0, 1, 0], direction: [0, 1, 0], seed: 7, time: 0.3, lifetime: 1.15,
  scale: 1, opacity: 1, heavy: false, ...o,
});
// A camera 3 m to the +Z side of the origin, looking at it: across a +Y spray axis.
const sideCam = { position: [0, 1, 3] as const, right: [1, 0, 0] as const, up: [0, 1, 0] as const };
// A camera 3 m up the axis, looking down it.
const axisCam = { position: [0, 4, 0] as const, right: [1, 0, 0] as const, up: [0, 0, -1] as const };

describe('parseBloodSheetMeta', () => {
  it('accepts a well-formed sidecar', () => {
    expect(parseBloodSheetMeta(JSON.parse(JSON.stringify(side)))).toEqual(side);
  });
  it('rejects more frames than cells, a bad view and a gutter that eats the cell', () => {
    expect(() => parseBloodSheetMeta({ ...side, frames: 33 })).toThrow(/frames/);
    expect(() => parseBloodSheetMeta({ ...side, view: 'top' })).toThrow(/view/);
    expect(() => parseBloodSheetMeta({ ...side, pad: 128 })).toThrow(/pad/);
    expect(() => parseBloodSheetMeta({ ...side, version: 2 })).toThrow(/version/);
  });
});

describe('sheetFrameAt', () => {
  it('blends the two nearest frames', () => {
    expect(sheetFrameAt(0, side)).toEqual({ frame0: 0, frame1: 1, blend: 0, done: false });
    const f = sheetFrameAt(0.2625, side); // 10.5 frames at 40 fps
    expect(f.frame0).toBe(10); expect(f.frame1).toBe(11); expect(f.blend).toBeCloseTo(0.5, 6);
  });
  it('holds the last frame and reports done after it', () => {
    expect(sheetFrameAt(31 / 40, side)).toEqual({ frame0: 31, frame1: 31, blend: 0, done: false });
    expect(sheetFrameAt(0.81, side).done).toBe(true);
    expect(sheetFrameAt(-1, side).frame0).toBe(0);
  });
});

describe('sheetCellUv', () => {
  it('puts frame 0 at the top-left cell of a flipped-Y texture, inside the gutter', () => {
    const c = sheetCellUv(0, side);
    expect(c.u0).toBeCloseTo(2 / 2048, 9); expect(c.u1).toBeCloseTo(254 / 2048, 9);
    expect(c.v1).toBeCloseTo(1 - 2 / 1024, 9); expect(c.v0).toBeCloseTo(1 - 254 / 1024, 9);
  });
  it('walks rows downward', () => {
    const c = sheetCellUv(9, side); // column 1, row 1
    expect(c.u0).toBeCloseTo((256 + 2) / 2048, 9);
    expect(c.v1).toBeCloseTo(1 - (256 + 2) / 1024, 9);
  });
});

describe('buildBloodSheetCards', () => {
  it('makes one side card standing on the spray axis, facing the camera', () => {
    const cards = buildBloodSheetCards([ev()], sideCam, metas);
    expect(cards).toHaveLength(1);
    const c = cards[0]!;
    expect(c.view).toBe(0);
    expect(c.up).toEqual([0, 1, 0]);
    expect(Math.abs(c.right[0])).toBeCloseTo(1, 6);
    // right x up points at the camera (+Z)
    expect(c.right[0] * c.up[1] - c.right[1] * c.up[0]).toBeCloseTo(1, 6);
    // the wound sits at 10 % of the card's height: the centre is 0.4 sizes up the axis
    expect(c.center[1] - 1).toBeCloseTo(0.4 * c.size, 6);
    expect(c.frame0).toBe(12);
  });
  it('hands over to the front view when the camera is on the axis', () => {
    const cards = buildBloodSheetCards([ev()], axisCam, metas);
    expect(cards).toHaveLength(1);
    expect(cards[0]!.view).toBe(1);
  });
  it('shows both views, weights summing to the event opacity, part-way round', () => {
    const cam = { position: [0, 1 + 2.1, 2.1] as const, right: [1, 0, 0] as const, up: [0, 0.7071, -0.7071] as const };
    const cards = buildBloodSheetCards([ev()], cam, metas);
    expect(cards.map(c => c.view).sort()).toEqual([0, 1]);
    expect(cards[0]!.opacity + cards[1]!.opacity).toBeCloseTo(1, 6);
  });
  it('is the same for the same seed and time, and differs across seeds', () => {
    const a = buildBloodSheetCards([ev()], sideCam, metas);
    expect(buildBloodSheetCards([ev()], sideCam, metas)).toEqual(a);
    const sizes = new Set([1, 2, 3, 4, 5, 6].map(s => buildBloodSheetCards([ev({ seed: s })], sideCam, metas)[0]!.size));
    expect(sizes.size).toBeGreaterThan(3);
  });
  it('gives a heavy hit a second, lagging, mirrored card', () => {
    const cards = buildBloodSheetCards([ev({ heavy: true })], sideCam, metas);
    expect(cards).toHaveLength(2);
    expect(cards[0]!.mirror).not.toBe(cards[1]!.mirror);
    expect(Math.min(cards[0]!.frame0, cards[1]!.frame0)).toBeLessThan(12);
  });
  it('fades out toward the end and drops dead or unborn events', () => {
    const late = buildBloodSheetCards([ev({ time: 0.78 })], sideCam, metas)[0]!;
    expect(late.opacity).toBeLessThan(0.2);
    expect(buildBloodSheetCards([ev({ time: 0 })], sideCam, metas)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ time: 0.9 })], sideCam, metas)).toHaveLength(0);
    expect(buildBloodSheetCards([ev({ time: 0.3, lifetime: 0.2 })], sideCam, metas)).toHaveLength(0);
  });
  it('sorts far to near and never exceeds the cap', () => {
    const near = ev({ origin: [0, 1, 2] }); const far = ev({ origin: [0, 1, -2] });
    const cards = buildBloodSheetCards([near, far], sideCam, metas);
    expect(cards[0]!.depth).toBeGreaterThan(cards[1]!.depth);
    const many = Array.from({ length: 40 }, (_, i) => ev({ seed: i, heavy: true }));
    expect(buildBloodSheetCards(many, sideCam, metas).length).toBeLessThanOrEqual(BLOOD_SHEET_MAX_CARDS);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-sheet-cards.test.ts`
Expected: FAIL, cannot resolve `./blood-sheet-cards`.

- [ ] **Step 3: Write the module**

```ts
// src/lab/sdf-zombie/blood-sheet-cards.ts
//
// Blood sheet cards: which flipbook frame each baked blood sheet shows, and where its card stands for a camera, renderer-free.
//
// A SHEET is a fluid burst baked offline (scripts/blood-sheet-bake.py) into a flipbook, seen from the SIDE
// (across the spray axis, axis up the frame) and from the FRONT (down the axis). One splash event shows one
// card: the side card stands on the spray axis and turns about it to face the camera; as the camera comes
// onto the axis it fades into the front card, which faces the camera. The liquid's travel is in the
// flipbook, so a card is anchored at the wound and does not fly.
import type { Vec3 } from './types';
import { basisFromAxis } from './vec';

/** The sidecar written beside each atlas. */
export interface BloodSheetMeta {
  version: 1;
  burst: string;
  view: 'side' | 'front';
  /** Grid of cells; frame f is at column f % cols, row floor(f / cols), row 0 at the image's top. */
  cols: number;
  rows: number;
  /** Cell pitch in pixels, and the transparent gutter inside each edge of a cell. */
  cell: number;
  pad: number;
  frames: number;
  /** Flipbook frames per second of GAME time. */
  fps: number;
  /** Metres one cell covers at scale 1. */
  worldSize: number;
  /** Where the wound sits in a cell, 0..1 from the left and from the BOTTOM. */
  anchor: readonly [number, number];
}

export interface BloodSheetEventIn {
  origin: Vec3;
  /** Outward wound normal: the spray axis. */
  direction: Vec3;
  seed: number;
  /** Seconds since the hit, and the event's own bounded life. */
  time: number;
  lifetime: number;
  scale: number;
  opacity: number;
  /** A heavy hit shows a second, lagging card. */
  heavy: boolean;
}

export interface BloodSheetCamera { position: Vec3; right: Vec3; up: Vec3 }

export interface BloodSheetCard {
  center: Vec3;
  /** World axes of the card; right x up faces the viewer. Unit length. */
  right: Vec3;
  up: Vec3;
  /** Edge length in metres. */
  size: number;
  frame0: number;
  frame1: number;
  blend: number;
  /** 0 = side atlas, 1 = front atlas. */
  view: 0 | 1;
  mirror: boolean;
  opacity: number;
  /** Distance from the camera, for the far-to-near sort. */
  depth: number;
}

export const BLOOD_SHEET_MAX_EVENTS = 8;
/** Two views in a hand-over, two layers on a heavy hit. */
export const BLOOD_SHEET_MAX_CARDS = BLOOD_SHEET_MAX_EVENTS * 4;

export const BLOOD_SHEET_TUNING = {
  /** A sheet is far larger than the old sprite cards the profiles' `scale` was tuned for. */
  sizeMul: 2.2,
  /** |cos| of the angle between the axis and the view at which the front card starts and finishes taking over. */
  frontFrom: 0.55,
  frontFull: 0.85,
  /** The last part of a sheet's life over which it fades. */
  fadeFrom: 0.8,
  /** A heavy hit's second card: seconds behind, relative size. */
  secondLag: 0.06,
  secondSize: 0.8,
  /** The front card stands this far out of the wound, in metres. */
  frontPush: 0.05,
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isCount = (v: unknown): v is number => isNum(v) && Number.isInteger(v) && v > 0;

/** Validate a parsed sidecar. Throws naming the first field that is wrong. */
export function parseBloodSheetMeta(json: unknown): BloodSheetMeta {
  const j = json as Record<string, unknown>;
  const bad = (field: string): never => { throw new Error(`blood sheet sidecar: bad ${field}`); };
  if (!j || typeof j !== 'object') bad('object');
  if (j.version !== 1) bad('version');
  if (typeof j.burst !== 'string' || !j.burst) bad('burst');
  if (j.view !== 'side' && j.view !== 'front') bad('view');
  for (const k of ['cols', 'rows', 'cell', 'frames'] as const) if (!isCount(j[k])) bad(k);
  if (!isNum(j.pad) || !Number.isInteger(j.pad) || j.pad < 0 || j.pad * 2 >= (j.cell as number)) bad('pad');
  if ((j.frames as number) > (j.cols as number) * (j.rows as number)) bad('frames');
  if (!isNum(j.fps) || j.fps <= 0) bad('fps');
  if (!isNum(j.worldSize) || j.worldSize <= 0) bad('worldSize');
  const a = j.anchor;
  if (!Array.isArray(a) || a.length !== 2 || !isNum(a[0]) || !isNum(a[1])) bad('anchor');
  const anchor = a as number[];
  return {
    version: 1, burst: j.burst as string, view: j.view as 'side' | 'front',
    cols: j.cols as number, rows: j.rows as number, cell: j.cell as number, pad: j.pad as number,
    frames: j.frames as number, fps: j.fps as number, worldSize: j.worldSize as number,
    anchor: [anchor[0]!, anchor[1]!],
  };
}

/** The two frames to blend at `age` seconds. The last frame is held; `done` once the flipbook has run out. */
export function sheetFrameAt(age: number, meta: BloodSheetMeta): { frame0: number; frame1: number; blend: number; done: boolean } {
  const f = Math.max(0, age) * meta.fps;
  const last = meta.frames - 1;
  if (f >= last) return { frame0: last, frame1: last, blend: 0, done: f >= meta.frames };
  const frame0 = Math.floor(f);
  return { frame0, frame1: frame0 + 1, blend: f - frame0, done: false };
}

/** A frame's UV rectangle inside its gutter, for a texture uploaded with flipY (v = 1 is the image's top). */
export function sheetCellUv(frame: number, meta: BloodSheetMeta): { u0: number; v0: number; u1: number; v1: number } {
  const col = frame % meta.cols, row = Math.floor(frame / meta.cols);
  const w = meta.cols * meta.cell, h = meta.rows * meta.cell;
  return {
    u0: (col * meta.cell + meta.pad) / w,
    u1: ((col + 1) * meta.cell - meta.pad) / w,
    v1: 1 - (row * meta.cell + meta.pad) / h,
    v0: 1 - ((row + 1) * meta.cell - meta.pad) / h,
  };
}

const hash01 = (seed: number, i: number): number => {
  const x = Math.sin(seed * 127.1 + i * 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mad = (a: Vec3, b: Vec3, s: number): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

/**
 * The cards for the live events, sorted far to near, at most BLOOD_SHEET_MAX_CARDS.
 * Same events and camera in, same cards out: nothing here reads a clock or a random source.
 */
export function buildBloodSheetCards(
  events: readonly BloodSheetEventIn[],
  cam: BloodSheetCamera,
  metas: { side: BloodSheetMeta; front: BloodSheetMeta },
): BloodSheetCard[] {
  const T = BLOOD_SHEET_TUNING;
  const { side, front } = metas;
  const cards: BloodSheetCard[] = [];
  const duration = side.frames / side.fps;
  for (const ev of events.slice(-BLOOD_SHEET_MAX_EVENTS)) {
    const life = Math.min(ev.lifetime, duration);
    if (!(ev.time > 0) || ev.time >= life) continue;
    const w = basisFromAxis(ev.direction).w;
    const toCam = unit(sub(cam.position, ev.origin));
    const frontW = smooth(T.frontFrom, T.frontFull, Math.abs(dot(w, toCam)));
    const sideW = 1 - frontW;
    const fade = 1 - smooth(T.fadeFrom, 1, ev.time / life);
    const size0 = side.worldSize * ev.scale * T.sizeMul * (0.85 + 0.3 * hash01(ev.seed, 1));
    const mirror0 = hash01(ev.seed, 2) < 0.5;
    const layers = ev.heavy ? 2 : 1;
    for (let layer = 0; layer < layers; layer++) {
      const age = ev.time - layer * T.secondLag;
      if (age <= 0) continue;
      const mirror = layer === 0 ? mirror0 : !mirror0;
      const size = layer === 0 ? size0 : size0 * T.secondSize;
      const sx = mirror ? -1 : 1;
      if (sideW > 0.01) {
        const right = unit(cross(w, toCam));
        const f = sheetFrameAt(age, side);
        let center = mad(ev.origin, w, (0.5 - side.anchor[1]) * size);
        center = mad(center, right, (0.5 - side.anchor[0]) * size * sx);
        cards.push({
          center, right, up: w, size, frame0: f.frame0, frame1: f.frame1, blend: f.blend,
          view: 0, mirror, opacity: ev.opacity * fade * sideW, depth: len(sub(cam.position, center)),
        });
      }
      if (frontW > 0.01) {
        const roll = hash01(ev.seed, 3) * Math.PI * 2 + layer * 1.3;
        const c = Math.cos(roll), s = Math.sin(roll);
        const right = unit(mad([cam.right[0] * c, cam.right[1] * c, cam.right[2] * c], cam.up, s));
        const up = unit(mad([-cam.right[0] * s, -cam.right[1] * s, -cam.right[2] * s], cam.up, c));
        const f = sheetFrameAt(age, front);
        let center = mad(ev.origin, w, T.frontPush);
        center = mad(center, right, (0.5 - front.anchor[0]) * size * sx);
        center = mad(center, up, (0.5 - front.anchor[1]) * size);
        cards.push({
          center, right, up, size, frame0: f.frame0, frame1: f.frame1, blend: f.blend,
          view: 1, mirror, opacity: ev.opacity * fade * frontW, depth: len(sub(cam.position, center)),
        });
      }
    }
  }
  cards.sort((a, b) => b.depth - a.depth);
  return cards.length > BLOOD_SHEET_MAX_CARDS ? cards.slice(cards.length - BLOOD_SHEET_MAX_CARDS) : cards;
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/blood-sheet-cards.test.ts && npm run typecheck`
Expected: all pass, typecheck clean. If the `up` equality test fails on `-0`, compare with `toBeCloseTo` per component; do not change the module.

- [ ] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/blood-sheet-cards.ts src/lab/sdf-zombie/blood-sheet-cards.test.ts
git commit -m "feat(blood-sheets): card logic for baked blood sheet flipbooks"
```

---

## Task 2: Shading constants, CPU twin and WGSL

**Files:**
- Create: `src/lab/sdf-zombie/blood-sheet-shade.ts`
- Create: `src/lab/sdf-zombie/webgpu/blood-sheet.wgsl.ts`
- Test: `src/lab/sdf-zombie/blood-sheet-shade.test.ts`

The WGSL is what draws. The CPU twin exists so the look's rules (shadowed blood stays red, thick is darker, one tight highlight) are tested without a GPU. Both read the same constants.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lab/sdf-zombie/blood-sheet-shade.test.ts
//
// Tests for the blood sheet shading rules (CPU twin) and that the WGSL carries the same constants.
import { describe, expect, it } from 'vitest';
import { BLOOD_SHEET_SHADE, bloodSheetShadeCpu, type BloodSheetShadeIn } from './blood-sheet-shade';
import { BLOOD_SHEET_SHADE_WGSL } from './webgpu/blood-sheet.wgsl';

const base: BloodSheetShadeIn = {
  nx: 0, ny: 0, thickness: 0.3, coverage: 1,
  right: [1, 0, 0], up: [0, 1, 0],
  lightDir: [0, 0, 1], viewDir: [0, 0, 1],
  keyColor: [1, 0.91, 0.85], keyStrength: 1.05,
};

describe('bloodSheetShadeCpu', () => {
  it('keeps blood facing away from the light red, never black', () => {
    const s = bloodSheetShadeCpu({ ...base, lightDir: [0, 0, -1] });
    expect(s.rgb[0]).toBeGreaterThan(0.1);
    expect(s.rgb[0]).toBeGreaterThan(8 * s.rgb[1]);
    expect(s.rgb[0]).toBeGreaterThan(8 * s.rgb[2]);
  });
  it('keeps it red under a dark key', () => {
    const s = bloodSheetShadeCpu({ ...base, keyColor: [0.02, 0.02, 0.02] });
    expect(s.rgb[0]).toBeGreaterThan(0.05);
  });
  it('is darker where thick', () => {
    const thin = bloodSheetShadeCpu({ ...base, thickness: 0.05, lightDir: [0, 1, 0] });
    const thick = bloodSheetShadeCpu({ ...base, thickness: 0.95, lightDir: [0, 1, 0] });
    expect(thick.rgb[0]).toBeLessThan(thin.rgb[0] * 0.6);
  });
  it('has one tight highlight: bright on the mirror direction, gone 20 degrees off', () => {
    const on = bloodSheetShadeCpu(base);
    const tilt = Math.sin(20 * Math.PI / 180);
    const off = bloodSheetShadeCpu({ ...base, nx: tilt });
    expect(on.rgb[1]).toBeGreaterThan(0.3);          // the highlight is the key's colour, so green rises
    expect(off.rgb[1]).toBeLessThan(0.05);
  });
  it('lights the side of a bump that faces the light: the sign of nx matters', () => {
    const toward = bloodSheetShadeCpu({ ...base, nx: 0.4, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] });
    const away = bloodSheetShadeCpu({ ...base, nx: -0.4, lightDir: [0.6, 0, 0.8], viewDir: [0, 1, 0] });
    expect(toward.rgb[0]).toBeGreaterThan(away.rgb[0] * 1.3);
  });
  it('cuts coverage with a narrow soft edge', () => {
    expect(bloodSheetShadeCpu({ ...base, coverage: 0.2 }).alpha).toBe(0);
    expect(bloodSheetShadeCpu({ ...base, coverage: 0.8 }).alpha).toBe(1);
    const mid = bloodSheetShadeCpu({ ...base, coverage: (BLOOD_SHEET_SHADE.edge0 + BLOOD_SHEET_SHADE.edge1) / 2 }).alpha;
    expect(mid).toBeCloseTo(0.5, 6);
  });
});

describe('BLOOD_SHEET_SHADE_WGSL', () => {
  it('is one wgslFn-ready function', () => {
    expect(BLOOD_SHEET_SHADE_WGSL.startsWith('fn bloodSheetShade(')).toBe(true);
    expect(BLOOD_SHEET_SHADE_WGSL.match(/\bfn /g)).toHaveLength(1);
  });
  it('carries the twin\'s constants', () => {
    const S = BLOOD_SHEET_SHADE;
    for (const v of [S.ambient, S.floor, S.gloss, S.spec, S.edge0, S.edge1, S.thick0, S.thick1, ...S.thin, ...S.deep]) {
      expect(BLOOD_SHEET_SHADE_WGSL).toContain(v.toFixed(4));
    }
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/lab/sdf-zombie/blood-sheet-shade.test.ts`
Expected: FAIL, cannot resolve `./blood-sheet-shade`.

- [ ] **Step 3: Write the constants and the twin**

```ts
// src/lab/sdf-zombie/blood-sheet-shade.ts
//
// Blood sheet shading: the constants of the baked-sheet look and the CPU twin of webgpu/blood-sheet.wgsl.ts, renderer-free.
//
// THE LOOK (owner's reference, 2026-12-07): opaque saturated red, darker where the liquid is thick, one small
// tight highlight, and shadowed blood that is still red (a standing owner requirement). Keep this function and
// BLOOD_SHEET_SHADE_WGSL in step: every number both use is in BLOOD_SHEET_SHADE.
import type { Vec3 } from './types';

export const BLOOD_SHEET_SHADE = {
  /** Thin and thick blood colours, linear RGB. */
  thin: [0.62, 0.012, 0.02] as const,
  deep: [0.16, 0.003, 0.006] as const,
  /** Thickness (atlas B, 0..1) over which thin turns to deep. */
  thick0: 0.15,
  thick1: 0.9,
  /** Light that reaches every face, and the least the base colour is ever multiplied by. */
  ambient: 0.38,
  floor: 0.3,
  /** Highlight exponent and strength. */
  gloss: 90,
  spec: 0.55,
  /** Coverage (atlas A) cut: 0 below edge0, 1 above edge1. */
  edge0: 0.35,
  edge1: 0.6,
};

export interface BloodSheetShadeIn {
  /** Decoded atlas normal, card space, x already mirrored with the card. */
  nx: number;
  ny: number;
  thickness: number;
  coverage: number;
  /** The card's world axes. */
  right: Vec3;
  up: Vec3;
  /** Unit vectors toward the light and toward the eye, world space. */
  lightDir: Vec3;
  viewDir: Vec3;
  keyColor: Vec3;
  keyStrength: number;
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export function bloodSheetShadeCpu(i: BloodSheetShadeIn): { rgb: [number, number, number]; alpha: number } {
  const S = BLOOD_SHEET_SHADE;
  const r = i.right, u = i.up;
  const f: Vec3 = [r[1] * u[2] - r[2] * u[1], r[2] * u[0] - r[0] * u[2], r[0] * u[1] - r[1] * u[0]];
  const nz = Math.sqrt(Math.max(0, 1 - i.nx * i.nx - i.ny * i.ny));
  const n = unit([r[0] * i.nx + u[0] * i.ny + f[0] * nz, r[1] * i.nx + u[1] * i.ny + f[1] * nz, r[2] * i.nx + u[2] * i.ny + f[2] * nz]);
  const l = unit(i.lightDir), v = unit(i.viewDir);
  // The tiny offset keeps the half vector defined when the light is exactly behind the eye line (WGSL's
  // normalize of a zero vector is undefined); the WGSL adds the same.
  const h = unit([l[0] + v[0], l[1] + v[1] + 1e-5, l[2] + v[2]]);
  const ndl = Math.max(0, dot(n, l));
  const k = smooth(S.thick0, S.thick1, i.thickness);
  const spec = Math.pow(Math.max(0, dot(n, h)), S.gloss) * S.spec;
  const rgb: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const base = S.thin[c]! + (S.deep[c]! - S.thin[c]!) * k;
    const lit = base * (S.ambient + i.keyStrength * ndl) * i.keyColor[c]!;
    rgb[c] = Math.max(lit, base * S.floor) + i.keyColor[c]! * spec;
  }
  return { rgb, alpha: smooth(S.edge0, S.edge1, i.coverage) };
}
```

- [ ] **Step 4: Write the WGSL**

```ts
// src/lab/sdf-zombie/webgpu/blood-sheet.wgsl.ts
//
// The baked blood sheet's shading in WGSL: bloodSheetShade, built from blood-sheet-shade.ts's constants.
//
// texel is the atlas sample: RG the card-space normal's x and y (0.5 = 0), B thickness, A coverage.
// mirrorSign is -1 for a mirrored card, else 1. Returns the shaded colour and the coverage alpha.
// wgslFn rules: the string begins with `fn` and holds this one function.
import { BLOOD_SHEET_SHADE as S } from '../blood-sheet-shade';

const f = (v: number): string => v.toFixed(4);
const v3 = (v: readonly [number, number, number]): string => `vec3<f32>(${f(v[0])}, ${f(v[1])}, ${f(v[2])})`;

export const BLOOD_SHEET_SHADE_WGSL = /* wgsl */ `fn bloodSheetShade(texel: vec4<f32>, mirrorSign: f32, right: vec3<f32>, up: vec3<f32>, lightDir: vec3<f32>, viewDir: vec3<f32>, keyColor: vec3<f32>, keyStrength: f32) -> vec4<f32> {
  let nx = (texel.r * 2.0 - 1.0) * mirrorSign;
  let ny = texel.g * 2.0 - 1.0;
  let nz = sqrt(max(0.0, 1.0 - nx * nx - ny * ny));
  let fwd = cross(right, up);
  let n = normalize(right * nx + up * ny + fwd * nz);
  let l = normalize(lightDir);
  let v = normalize(viewDir);
  let h = normalize(l + v + vec3<f32>(0.0, 0.00001, 0.0));
  let ndl = max(dot(n, l), 0.0);
  let k = smoothstep(${f(S.thick0)}, ${f(S.thick1)}, texel.b);
  let base = mix(${v3(S.thin)}, ${v3(S.deep)}, k);
  let lit = base * (${f(S.ambient)} + keyStrength * ndl) * keyColor;
  let spec = pow(max(dot(n, h), 0.0), ${f(S.gloss)}) * ${f(S.spec)};
  let rgb = max(lit, base * ${f(S.floor)}) + keyColor * spec;
  return vec4<f32>(rgb, smoothstep(${f(S.edge0)}, ${f(S.edge1)}, texel.a));
}`;
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/blood-sheet-shade.test.ts && npm run typecheck`
Expected: all pass. The `toContain(v.toFixed(4))` check passes because `90.0000` and each colour component appear in the string.

- [ ] **Step 6: Commit**

```bash
git add src/lab/sdf-zombie/blood-sheet-shade.ts src/lab/sdf-zombie/blood-sheet-shade.test.ts src/lab/sdf-zombie/webgpu/blood-sheet.wgsl.ts
git commit -m "feat(blood-sheets): sheet shading in WGSL with a tested CPU twin"
```

---

## Task 3: The bake, and the first atlas

**Files:**
- Create: `scripts/blood-sheet-bake.py`
- Create: `public/assets/lab/blood-sheets/impact-side.png`, `impact-side.json`, `impact-front.png`, `impact-front.json`
- Test: `src/lab/sdf-zombie/blood-sheet-atlas.test.ts`

Background for someone new to this: Blender's liquid solver (Mantaflow) wants scenes of metres, not centimetres, so the burst is simulated five times life size (`SIM_SCALE`). The flipbook's frames per second in the game (`fps` in the sidecar) is an art choice, not derived from the solver's clock. Each frame is rendered twice per view with Cycles: once with a material that emits the camera-space normal (coverage comes from that render's alpha), once as a pure absorbing volume against a white world, where the pixel's brightness `T` gives the liquid crossed as `-ln(T) / SIGMA`.

The starting recipe is the probe's (`docs/dev-notes/2026-12-07-blood-sheets/fluid_probe.py`), which gave a connected mass that was too lumpy and too narrow and tore only at the end.

- [ ] **Step 1: Write the atlas test (fails: no files yet)**

```ts
// src/lab/sdf-zombie/blood-sheet-atlas.test.ts
//
// The committed blood sheet atlases agree with their sidecars and stay inside the size budget.
import { describe, expect, it } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { parseBloodSheetMeta } from './blood-sheet-cards';

const DIR = 'public/assets/lab/blood-sheets';

describe.each(['impact-side', 'impact-front'])('%s', (name) => {
  const meta = parseBloodSheetMeta(JSON.parse(readFileSync(`${DIR}/${name}.json`, 'utf8')));
  const png = readFileSync(`${DIR}/${name}.png`);
  it('is a PNG whose size is the sidecar\'s grid', () => {
    expect(png.toString('latin1', 1, 4)).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(meta.cols * meta.cell);
    expect(png.readUInt32BE(20)).toBe(meta.rows * meta.cell);
    expect(png[24]).toBe(8);   // bit depth
    expect(png[25]).toBe(6);   // RGBA
  });
  it('names its own view and burst', () => {
    expect(`${meta.burst}-${meta.view}`).toBe(name);
  });
  it('is under 1.5 MB', () => {
    expect(statSync(`${DIR}/${name}.png`).size).toBeLessThan(1.5 * 1024 * 1024);
  });
});

it('both views share frames, rate and size', () => {
  const [a, b] = ['impact-side', 'impact-front'].map(n => parseBloodSheetMeta(JSON.parse(readFileSync(`${DIR}/${n}.json`, 'utf8'))));
  expect([a!.frames, a!.fps, a!.worldSize]).toEqual([b!.frames, b!.fps, b!.worldSize]);
});
```

Run: `npx vitest run src/lab/sdf-zombie/blood-sheet-atlas.test.ts` — Expected: FAIL (ENOENT).

- [ ] **Step 2: Write the bake script**

```python
# scripts/blood-sheet-bake.py
#
# BLOOD SHEET BAKE (spec docs/superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md). Simulates one burst of
# liquid in Blender, renders every flipbook frame from the SIDE and from the FRONT, and packs each view into the atlas
# the game plays (src/lab/sdf-zombie/blood-sheet-cards.ts reads the sidecar):
#
#   R, G  camera-space normal x, y (0.5 = 0)      B  thickness, 0..1 of THICK_MAX_M      A  coverage
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/blood-sheet-bake.py -- impact
#   ... -- impact --preview <dir>     also writes <dir>/<burst>-<view>-preview.png (a lit strip, for looking at)
#   ... -- impact --res 64            a fast, coarse bake while tuning sources
#
# Writes public/assets/lab/blood-sheets/<burst>-<view>.png and .json. The bake is NOT bit-reproducible across Blender
# versions; the committed atlas is the asset, this file is its recipe. Written against Blender 5.2.
import json, math, os, shutil, sys, tempfile
import bpy
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
BURST = args[0]
PREVIEW = args[args.index('--preview') + 1] if '--preview' in args else None
OUT = 'public/assets/lab/blood-sheets'

SIM_SCALE = 5.0            # sim metres per game metre
WORLD_SIZE = 0.9           # game metres one cell covers
CELL, PAD = 256, 2
COLS, ROWS, FRAMES = 8, 4, 32
FPS = 40                   # flipbook frames per second of game time: 32 frames = 0.8 s
SIM_STEP = 2               # sim frames per flipbook frame
THICK_MAX_M = 0.06         # game metres of liquid that read as fully thick
SIGMA = 2.0                # absorption per sim metre in the thickness pass
ANCHOR = {'side': (0.5, 0.1), 'front': (0.5, 0.5)}

# One recipe per burst. Sources are (location, scale, velocity, velocity along normals) in SIM units; the spray axis
# is +Z and the wound is the origin. Thin, fast, colliding sources tear; fat slow ones make a lump.
RECIPES = {
    'impact': {
        'res': 112, 'time_scale': 0.6, 'mesh_radius': 1.4,
        'sources': [
            ((0.00, 0.00, 0.00), (0.30, 0.30, 0.10), (1.5, 0.0, 9.0), 4.5),
            ((0.18, 0.10, 0.08), (0.12, 0.12, 0.12), (6.5, 1.5, 6.0), 1.5),
            ((-0.14, -0.12, 0.05), (0.11, 0.11, 0.11), (-3.5, -1.5, 10.0), 1.2),
            ((0.02, 0.16, 0.30), (0.09, 0.09, 0.09), (-1.0, -4.0, 4.0), 0.8),
        ],
    },
}
R = RECIPES[BURST]
if '--res' in args:
    R['res'] = int(args[args.index('--res') + 1])

tmp = tempfile.mkdtemp(prefix='blood-sheet-')
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
SIM_FRAMES = FRAMES * SIM_STEP
sc.frame_start, sc.frame_end = 1, SIM_FRAMES

# --- the liquid -------------------------------------------------------------------------------------------------
view_m = WORLD_SIZE * SIM_SCALE                       # the side of the square both cameras see, sim metres
bpy.ops.mesh.primitive_cube_add(size=view_m + 0.5, location=(0, 0, (0.5 - ANCHOR['side'][1]) * view_m))
dom = bpy.context.object
m = dom.modifiers.new('Fluid', 'FLUID'); m.fluid_type = 'DOMAIN'
d = m.domain_settings
d.domain_type = 'LIQUID'; d.resolution_max = R['res']
d.use_mesh = True; d.mesh_scale = 2; d.mesh_particle_radius = R['mesh_radius']
d.cache_type = 'ALL'; d.cache_directory = tmp + '/cache'
d.cache_frame_start, d.cache_frame_end = 1, SIM_FRAMES
d.flip_ratio = 0.97; d.time_scale = R['time_scale']
for s in ('front', 'back', 'left', 'right', 'top', 'bottom'):
    setattr(d, 'use_collision_border_' + s, False)     # liquid that leaves the box is gone, not splashed back
for i, (loc, scl, vel, vn) in enumerate(R['sources']):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, location=loc, segments=24, ring_count=12)
    o = bpy.context.object; o.scale = scl; o.hide_render = True
    fm = o.modifiers.new('Fluid', 'FLUID'); fm.fluid_type = 'FLOW'
    f = fm.flow_settings
    f.flow_type = 'LIQUID'; f.flow_behavior = 'GEOMETRY'
    f.use_initial_velocity = True; f.velocity_coord = vel; f.velocity_normal = vn; f.velocity_random = 1.5
bpy.context.view_layer.objects.active = dom
for o in bpy.data.objects:
    o.select_set(o is dom)
bpy.ops.fluid.bake_all()

# --- materials: the normal pass and the thickness pass ----------------------------------------------------------
def normal_material():
    mat = bpy.data.materials.new('sheet-normal'); mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    xf = nt.nodes.new('ShaderNodeVectorTransform')
    xf.vector_type = 'NORMAL'; xf.convert_from = 'WORLD'; xf.convert_to = 'CAMERA'
    half = nt.nodes.new('ShaderNodeVectorMath'); half.operation = 'MULTIPLY_ADD'
    half.inputs[1].default_value = (0.5, 0.5, 0.5); half.inputs[2].default_value = (0.5, 0.5, 0.5)
    em = nt.nodes.new('ShaderNodeEmission'); out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(geo.outputs['Normal'], xf.inputs['Vector'])
    nt.links.new(xf.outputs['Vector'], half.inputs[0])
    nt.links.new(half.outputs['Vector'], em.inputs['Color'])
    nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
    return mat

def thickness_material():
    mat = bpy.data.materials.new('sheet-thickness'); mat.use_nodes = True
    nt = mat.node_tree; nt.nodes.clear()
    ab = nt.nodes.new('ShaderNodeVolumeAbsorption'); out = nt.nodes.new('ShaderNodeOutputMaterial')
    ab.inputs['Color'].default_value = (0, 0, 0, 1); ab.inputs['Density'].default_value = SIGMA
    nt.links.new(ab.outputs['Volume'], out.inputs['Volume'])
    return mat

def lit_material():
    mat = bpy.data.materials.new('sheet-preview'); mat.use_nodes = True
    b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.35, 0.005, 0.01, 1); b.inputs['Roughness'].default_value = 0.12
    return mat

MAT_N, MAT_T = normal_material(), thickness_material()
dom.data.materials.append(MAT_N)
world = bpy.data.worlds.new('white'); world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (1, 1, 1, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1
sc.world = world

# --- cameras: both see +X to the right, so one mirror flag serves both views ------------------------------------
def camera(name, location, rotation):
    bpy.ops.object.camera_add(location=location, rotation=rotation)
    c = bpy.context.object; c.name = name
    c.data.type = 'ORTHO'; c.data.ortho_scale = view_m; c.data.clip_end = 100
    return c

CAMS = {
    'side': camera('side', (0, -20, (0.5 - ANCHOR['side'][1]) * view_m), (math.pi / 2, 0, 0)),   # looks +Y, +Z up
    'front': camera('front', (0, 0, 20), (0, 0, 0)),                                              # looks -Z, +Y up
}

INNER = CELL - 2 * PAD
sc.render.engine = 'CYCLES'
sc.cycles.samples = 16; sc.cycles.use_denoising = False; sc.cycles.volume_bounces = 0
sc.render.resolution_x = sc.render.resolution_y = INNER; sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = 'OPEN_EXR'; sc.render.image_settings.color_depth = '32'

def render(path, transparent):
    sc.render.film_transparent = transparent
    sc.render.filepath = path
    bpy.ops.render.render(write_still=True)
    img = bpy.data.images.load(path)
    px = np.empty(INNER * INNER * 4, np.float32); img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(INNER, INNER, 4)[::-1]            # Blender rows are bottom-up; return top-down

os.makedirs(OUT, exist_ok=True)
for view, cam in CAMS.items():
    sc.camera = cam
    atlas = np.zeros((ROWS * CELL, COLS * CELL, 4), np.float32)
    atlas[..., 0:2] = 0.5                                # a flat normal wherever there is no liquid
    for fi in range(FRAMES):
        sc.frame_set(1 + fi * SIM_STEP + (SIM_STEP - 1))
        dom.data.materials[0] = MAT_N
        n = render(f'{tmp}/n.exr', True)
        dom.data.materials[0] = MAT_T
        t = render(f'{tmp}/t.exr', False)
        a = np.clip(n[..., 3], 0, 1)
        safe = np.maximum(a, 1e-3)[..., None]
        nrm = np.where(a[..., None] > 1e-3, n[..., 0:2] / safe, 0.5)   # the EXR is premultiplied
        thick = -np.log(np.clip(t[..., 0], 1e-4, 1.0)) / SIGMA / (THICK_MAX_M * SIM_SCALE)
        cell = np.zeros((INNER, INNER, 4), np.float32)
        cell[..., 0:2] = np.clip(nrm, 0, 1); cell[..., 2] = np.clip(thick, 0, 1) * (a > 1e-3); cell[..., 3] = a
        r, c = divmod(fi, COLS)
        atlas[r * CELL + PAD:r * CELL + PAD + INNER, c * CELL + PAD:c * CELL + PAD + INNER] = cell
        print(f'{BURST} {view} frame {fi + 1}/{FRAMES} coverage {a.mean():.3f}', flush=True)
    img = bpy.data.images.new(f'{BURST}-{view}', COLS * CELL, ROWS * CELL, alpha=True, float_buffer=False, is_data=True)
    img.alpha_mode = 'STRAIGHT'
    img.pixels.foreach_set(atlas[::-1].ravel())
    img.filepath_raw = os.path.abspath(f'{OUT}/{BURST}-{view}.png'); img.file_format = 'PNG'; img.save()
    with open(f'{OUT}/{BURST}-{view}.json', 'w') as fh:
        json.dump({'version': 1, 'burst': BURST, 'view': view, 'cols': COLS, 'rows': ROWS, 'cell': CELL, 'pad': PAD,
                   'frames': FRAMES, 'fps': FPS, 'worldSize': WORLD_SIZE, 'anchor': list(ANCHOR[view])}, fh, indent=2)
        fh.write('\n')

# --- optional lit strip for looking at --------------------------------------------------------------------------
if PREVIEW:
    os.makedirs(PREVIEW, exist_ok=True)
    dom.data.materials[0] = lit_material()
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.05, 0.05, 0.06, 1)
    bpy.ops.object.light_add(type='SUN', rotation=(0.9, 0.2, 0.6)); bpy.context.object.data.energy = 4
    sc.render.film_transparent = False
    for view, cam in CAMS.items():
        sc.camera = cam
        picks = [1, 5, 9, 14, 19, 25, 31]
        strip = np.zeros((INNER, INNER * len(picks), 4), np.float32)
        for k, fi in enumerate(picks):
            sc.frame_set(1 + fi * SIM_STEP + (SIM_STEP - 1))
            strip[:, k * INNER:(k + 1) * INNER] = render(f'{tmp}/p.exr', False)
        strip[..., 0:3] = np.clip(strip[..., 0:3], 0, 1) ** (1 / 2.2); strip[..., 3] = 1
        img = bpy.data.images.new('preview', INNER * len(picks), INNER, alpha=True, float_buffer=False, is_data=True)
        img.pixels.foreach_set(strip[::-1].ravel())
        img.filepath_raw = os.path.abspath(f'{PREVIEW}/{BURST}-{view}-preview.png'); img.file_format = 'PNG'; img.save()

shutil.rmtree(tmp, ignore_errors=True)
print('wrote', OUT)
```

- [ ] **Step 3: A coarse bake, to prove the pipeline end to end**

Run (from the worktree root; about a minute):

```bash
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup --python scripts/blood-sheet-bake.py -- impact --res 64 --preview /tmp/blood-sheet-preview 2>&1 | grep -E "frame|wrote|Error|Traceback"
```

Expected: 64 `frame` lines (32 per view) whose `coverage` rises from near 0 to a few percent, then `wrote public/assets/lab/blood-sheets`. If a Blender API name is refused, fix that line against `bpy` (the Blender MCP's bundled `data/api/` docs, or `--python-expr "import bpy; help(...)"`); do not change the atlas layout.

Then check the passes by eye. Read `public/assets/lab/blood-sheets/impact-side.png` (the Read tool shows images) and confirm: a grid of 8 x 4 cells; the liquid grows up the frame from the bottom centre; the liquid's left edges are redder than its right edges are (R is the normal's x) and its top edges greener than its bottom; B is brightest in the fat parts; nothing touches a cell's edge. Read both preview strips.

- [ ] **Step 4: Tune the recipe until the sheet tears**

Bake at the recipe's own resolution with `--preview` and look at the two strips. The target, from the owner's reference: one connected mass with fingers and a tail, holes opening by the middle of the strip (around preview tile 4 of 7), filling roughly half the cell's width at its widest, never a round blob.

Levers, in the order to try them, one at a time, re-baking and looking after each:

1. Thinner and faster first source (smaller `scale` z, larger `velocity_normal`): spreads the mass into a sheet.
2. Opposed side sources (velocities that cross): collisions throw thin webs.
3. `mesh_radius` down toward 1.1: thinner webs survive meshing; below about 1.0 the surface breaks into beads.
4. `res` up to 144: finer holes, slower bake.
5. `time_scale`: lower keeps the burst inside 32 frames; raise it if the sheet has barely opened by the last frame.

Stop when the strips meet the target, or after eight bakes. If eight bakes do not get there, keep the best one, say so plainly in the notes (Task 7) with the strip, and carry on: the runtime does not depend on how good the bake is.

Record every bake you kept or rejected, with its changed values and one line on what it looked like, for the notes.

- [ ] **Step 5: Run the atlas test**

Run: `npx vitest run src/lab/sdf-zombie/blood-sheet-atlas.test.ts`
Expected: PASS. If a PNG is over 1.5 MB, do not lower the cell size; report the size in the notes and raise the test's budget to the next half megabyte with a comment giving the measured size.

- [ ] **Step 6: Commit**

```bash
git add scripts/blood-sheet-bake.py public/assets/lab/blood-sheets src/lab/sdf-zombie/blood-sheet-atlas.test.ts
git commit -m "feat(blood-sheets): Blender bake script and the first impact burst atlas"
```

---

## Task 4: The view (renderer glue)

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/blood-sheet-view.ts`

No unit test here: this file is binding only, and three's texture loading does not run under Vitest. Its behaviour is covered by Task 5's layer tests (through an injected loader) and Task 7's captures.

- [ ] **Step 1: Write the view**

```ts
// src/lab/sdf-zombie/webgpu/blood-sheet-view.ts
//
// Draws baked blood sheets: loads the flipbook atlases and renders blood-sheet-cards.ts's card list as lit instanced quads.
//
// The logic is in ../blood-sheet-cards.ts (which cards, where, which frames) and the look is in
// blood-sheet.wgsl.ts (bloodSheetShade). This file only binds them: per-card instance attributes, two atlas
// textures, the splash layer's light rig. Until the atlases have loaded it draws nothing.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, mix, normalize, positionWorld, texture, uv, vec2, vec4, wgslFn } from 'three/tsl';
import {
  BLOOD_SHEET_MAX_CARDS, buildBloodSheetCards, parseBloodSheetMeta, sheetCellUv,
  type BloodSheetEventIn, type BloodSheetMeta,
} from '../blood-sheet-cards';
import { BLOOD_SHEET_SHADE_WGSL } from './blood-sheet.wgsl';
import type { ImpactSplashLightRig } from './impact-splash';

export interface LoadedBloodSheets {
  side: { tex: THREE.Texture; meta: BloodSheetMeta };
  front: { tex: THREE.Texture; meta: BloodSheetMeta };
}
export type BloodSheetLoader = () => Promise<LoadedBloodSheets>;

/** The default loader: one burst's two atlases and sidecars from public/assets/lab/blood-sheets. */
export function loadBloodSheets(burst = 'impact', base = '/assets/lab/blood-sheets'): Promise<LoadedBloodSheets> {
  const one = async (view: 'side' | 'front') => {
    const res = await fetch(`${base}/${burst}-${view}.json`);
    if (!res.ok) throw new Error(`blood sheet sidecar ${burst}-${view}: HTTP ${res.status}`);
    const meta = parseBloodSheetMeta(await res.json());
    const tex = await new THREE.TextureLoader().loadAsync(`${base}/${burst}-${view}.png`);
    // DATA, not colour: no sRGB decode. flipY stays at its default (true), which sheetCellUv assumes.
    tex.colorSpace = THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false; tex.needsUpdate = true;
    return { tex, meta };
  };
  return Promise.all([one('side'), one('front')]).then(([side, front]) => ({ side, front }));
}

export interface BloodSheetView {
  readonly object: THREE.Object3D;
  /** True once the atlases are in; false while loading or if loading failed. */
  readonly ready: boolean;
  /** Cards drawn by the last sync. */
  readonly cardCount: number;
  sync(events: readonly BloodSheetEventIn[], camera: THREE.Camera): void;
  dispose(): void;
}

export function createBloodSheetView(
  rig: ImpactSplashLightRig, softFade: unknown, load: BloodSheetLoader = () => loadBloodSheets(),
): BloodSheetView {
  const blank = () => {
    const t = new THREE.DataTexture(new Uint8Array([128, 128, 0, 0]), 1, 1);
    t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
    return t;
  };
  const blankSide = blank(), blankFront = blank();
  let loaded: LoadedBloodSheets | null = null;

  const N = BLOOD_SHEET_MAX_CARDS;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const inst = (name: string, size: number) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(N * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  const aCell0 = inst('sheetCell0', 4);     // u0, v0, u1, v1 of frame0
  const aCell1 = inst('sheetCell1', 4);     // ... of frame1
  const aMix = inst('sheetMix', 4);         // blend, view, opacity, mirrorSign
  const aRight = inst('sheetRight', 3);
  const aUp = inst('sheetUp', 3);

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const cell0 = attribute('sheetCell0', 'vec4') as any;
  const cell1 = attribute('sheetCell1', 'vec4') as any;
  const mx = attribute('sheetMix', 'vec4') as any;
  const u = mix(uv().x, (uv().x as any).oneMinus(), mx.w.lessThan(0).select(1, 0));
  const inCell = (c: any) => vec2(mix(c.x, c.z, u), mix(c.y, c.w, uv().y));
  const sideTex0 = texture(blankSide, inCell(cell0)) as any;
  const sideTex1 = texture(blankSide, inCell(cell1)) as any;
  const frontTex0 = texture(blankFront, inCell(cell0)) as any;
  const frontTex1 = texture(blankFront, inCell(cell1)) as any;
  const texel = mix(mix(sideTex0, sideTex1, mx.x), mix(frontTex0, frontTex1, mx.x), mx.y);
  const shade = wgslFn(BLOOD_SHEET_SHADE_WGSL);
  const rigNodes = rig as unknown as { lightDir: any; keyColor: any; lightCfg: any };
  const shaded = shade({
    texel, mirrorSign: mx.w,
    right: attribute('sheetRight', 'vec3'), up: attribute('sheetUp', 'vec3'),
    lightDir: rigNodes.lightDir, viewDir: normalize(cameraPosition.sub(positionWorld)),
    keyColor: rigNodes.keyColor, keyStrength: rigNodes.lightCfg.x,
  }) as any;
  const alpha = softFade ? shaded.w.mul(mx.z).mul(softFade as any) : shaded.w.mul(mx.z);
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const material = new MeshBasicNodeMaterial();
  material.colorNode = vec4(shaded.xyz, alpha) as never;      // alpha in colorNode.w (WebGPU rule)
  material.transparent = true; material.depthWrite = false; material.depthTest = true;
  material.side = THREE.DoubleSide; material.forceSinglePass = true; material.fog = false;

  const mesh = new THREE.InstancedMesh(geometry, material, N);
  mesh.frustumCulled = false; mesh.count = 0; mesh.renderOrder = 2;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  let disposed = false;
  load().then((l) => {
    if (disposed) { l.side.tex.dispose(); l.front.tex.dispose(); return; }
    loaded = l;
    sideTex0.value = l.side.tex; sideTex1.value = l.side.tex;
    frontTex0.value = l.front.tex; frontTex1.value = l.front.tex;
    material.needsUpdate = true;
  }).catch((err: unknown) => { console.error('blood sheets: atlases failed to load; drawing none', err); });

  const m = new THREE.Matrix4();
  const vr = new THREE.Vector3(), vu = new THREE.Vector3(), vf = new THREE.Vector3();
  const camRight = new THREE.Vector3(), camUp = new THREE.Vector3(), camFwd = new THREE.Vector3();
  let count = 0;

  return {
    object: mesh,
    get ready() { return loaded !== null; },
    get cardCount() { return count; },
    sync(events, camera) {
      if (!loaded) { mesh.count = 0; count = 0; return; }
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
      const p = camera.position;
      const cards = buildBloodSheetCards(events,
        { position: [p.x, p.y, p.z], right: [camRight.x, camRight.y, camRight.z], up: [camUp.x, camUp.y, camUp.z] },
        { side: loaded.side.meta, front: loaded.front.meta });
      count = Math.min(N, cards.length);
      for (let i = 0; i < count; i++) {
        const c = cards[i]!;
        const meta = c.view === 0 ? loaded.side.meta : loaded.front.meta;
        vr.set(...c.right); vu.set(...c.up); vf.crossVectors(vr, vu);
        m.makeBasis(vr.clone().multiplyScalar(c.size), vu.clone().multiplyScalar(c.size), vf);
        m.setPosition(c.center[0], c.center[1], c.center[2]);
        mesh.setMatrixAt(i, m);
        const a = sheetCellUv(c.frame0, meta), b = sheetCellUv(c.frame1, meta);
        aCell0.setXYZW(i, a.u0, a.v0, a.u1, a.v1);
        aCell1.setXYZW(i, b.u0, b.v0, b.u1, b.v1);
        aMix.setXYZW(i, c.blend, c.view, c.opacity, c.mirror ? -1 : 1);
        aRight.setXYZ(i, c.right[0], c.right[1], c.right[2]);
        aUp.setXYZ(i, c.up[0], c.up[1], c.up[2]);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      aCell0.needsUpdate = true; aCell1.needsUpdate = true; aMix.needsUpdate = true;
      aRight.needsUpdate = true; aUp.needsUpdate = true;
    },
    dispose() {
      disposed = true;
      geometry.dispose(); material.dispose(); mesh.dispose();
      blankSide.dispose(); blankFront.dispose();
      loaded?.side.tex.dispose(); loaded?.front.tex.dispose();
    },
  };
}
```

Two notes on the code above. A mirrored card flips the texture's u (so the picture is mirrored) and passes `mirrorSign = -1` so the shader flips the normal's x with it; the card's own `right` axis is not flipped. And `vr.clone()` allocates per card per frame, at most 32 a frame: leave it unless Task 7's cost number says otherwise.

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: clean. TSL's types are loose; where the compiler objects to a node method, cast that node `as any` inside the existing eslint-disabled block, as `buildWetShade` in `impact-splash.ts` does. Do not restructure.

- [ ] **Step 3: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/blood-sheet-view.ts
git commit -m "feat(blood-sheets): instanced card view for baked blood sheets"
```

---

## Task 5: A sprite mode on the impact splash layer

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/impact-splash.ts` (imports near line 14; `ImpactSplashLayer` near line 934; `createImpactSplashLayer` from line 979: the `sprites` creation near 1129, `sync` near 1164, the returned object near 1255)
- Test: `src/lab/sdf-zombie/webgpu/impact-splash.test.ts` (append)

The sheet view is created the first time the mode is set to `'sheets'`, so a game that never asks for sheets builds no material and loads no texture, and its boot is untouched.

- [ ] **Step 1: Write the failing tests** (append to `impact-splash.test.ts`; `createImpactSplashLayer` is already imported there)

```ts
describe('impact splash layer — sprite mode', () => {
  const never = () => new Promise<never>(() => {});
  const cam = () => { const c = new THREE.PerspectiveCamera(60, 4 / 3, 0.1, 50); c.position.set(0, 1.3, 3); c.updateMatrixWorld(); return c; };

  it('defaults to the procedural sprites and builds no sheet view', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never });
    expect(layer.spriteMode).toBe('procedural');
    expect(layer.object.getObjectByName('blood-sheets')).toBeUndefined();
    layer.dispose();
  });

  it('switching to sheets hides the procedural cards and shows the sheet mesh', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never });
    layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345).time = 0.3;
    layer.setSpriteMode('sheets');
    layer.sync(cam());
    const sheets = layer.object.getObjectByName('blood-sheets')!;
    const cards = layer.object.getObjectByName('splash-sprites')!;
    expect(sheets.visible).toBe(true);
    expect(cards.visible).toBe(false);
    expect((cards as THREE.InstancedMesh).count).toBe(0);
    layer.dispose();
  });

  it('switching back restores the procedural cards', () => {
    const layer = createImpactSplashLayer({ sheetLoad: never });
    layer.emit([0, 1.35, 0.55], [0, 0, 1], 12345).time = 0.3;
    layer.setSpriteMode('sheets'); layer.sync(cam());
    layer.setSpriteMode('procedural'); layer.sync(cam());
    expect(layer.object.getObjectByName('blood-sheets')!.visible).toBe(false);
    expect((layer.object.getObjectByName('splash-sprites') as THREE.InstancedMesh).count).toBeGreaterThan(0);
    layer.dispose();
  });

  it('draws sheet cards once the atlases arrive', async () => {
    const meta = { version: 1 as const, burst: 'impact', cols: 8, rows: 4, cell: 256, pad: 2, frames: 32, fps: 40, worldSize: 0.9 };
    const tex = () => new THREE.DataTexture(new Uint8Array(4), 1, 1);
    const layer = createImpactSplashLayer({
      sheetLoad: async () => ({
        side: { tex: tex(), meta: { ...meta, view: 'side' as const, anchor: [0.5, 0.1] as const } },
        front: { tex: tex(), meta: { ...meta, view: 'front' as const, anchor: [0.5, 0.5] as const } },
      }),
    });
    layer.emit([0, 1.35, 0.55], [0, 1, 0], 12345).time = 0.3;
    layer.setSpriteMode('sheets');
    await Promise.resolve(); await Promise.resolve();
    layer.sync(cam());
    expect((layer.object.getObjectByName('blood-sheets') as THREE.InstancedMesh).count).toBe(1);
    layer.dispose();
  });
});
```

Run: `npx vitest run src/lab/sdf-zombie/webgpu/impact-splash.test.ts -t "sprite mode"` — Expected: FAIL (`sheetLoad` is not an option; `spriteMode` undefined).

- [ ] **Step 2: Implement**

In `impact-splash.ts`, add the import beside the sprites import:

```ts
import { createBloodSheetView, type BloodSheetLoader, type BloodSheetView } from './blood-sheet-view';
import type { BloodSheetEventIn } from '../blood-sheet-cards';
```

Add to `interface ImpactSplashLayer`, after `setSoftFade`:

```ts
  /** Which big shapes an event draws: the procedural sprite cards (the default), or baked blood sheets
   *  (blood-sheet-view.ts). The sheet view, its material and its atlases are created on the first switch to
   *  'sheets', never before. The small droplets and the mist are drawn in both modes. */
  readonly spriteMode: ImpactSplashSpriteMode;
  setSpriteMode(mode: ImpactSplashSpriteMode): void;
```

Above the interface:

```ts
export type ImpactSplashSpriteMode = 'procedural' | 'sheets';
```

Change the factory's signature:

```ts
export function createImpactSplashLayer(options: { rig?: ImpactSplashLightRig; sheetLoad?: BloodSheetLoader } = {}): ImpactSplashLayer {
```

Replace the three lines that create and add the sprites (`const sprites = ...; const group = ...; group.add(sprites.object);`) with:

```ts
  const sprites = createImpactSplashSprites(rig, depthFade);
  sprites.object.name = 'splash-sprites';
  const group = new THREE.Group();
  group.add(sprites.object);
  let spriteMode: ImpactSplashSpriteMode = 'procedural';
  let sheets: BloodSheetView | null = null;
  const sheetEvents: BloodSheetEventIn[] = [];
  const NO_EVENTS: readonly ImpactSplashEvent[] = [];
```

In `sync`, replace `sprites.sync(events, _camera);` with:

```ts
    sprites.object.visible = spriteMode === 'procedural';
    sprites.sync(spriteMode === 'procedural' ? events : NO_EVENTS, _camera);
    if (sheets) {
      sheets.object.visible = spriteMode === 'sheets';
      if (spriteMode === 'sheets') {
        sheetEvents.length = 0;
        for (const ev of events) {
          sheetEvents.push({
            origin: ev.origin, direction: ev.direction, seed: ev.seed, time: ev.time, lifetime: ev.lifetime,
            scale: ev.profile?.scale ?? 1, opacity: ev.profile?.opacity ?? 1,
            heavy: ev.profile?.style === 'explosion',
          });
        }
        sheets.sync(sheetEvents, _camera);
      }
    }
```

In the returned object, after `setSoftFade`:

```ts
    get spriteMode() { return spriteMode; },
    setSpriteMode(mode: ImpactSplashSpriteMode) {
      spriteMode = mode === 'sheets' ? 'sheets' : 'procedural';
      if (spriteMode === 'sheets' && !sheets) {
        sheets = createBloodSheetView(rig, depthFade, options.sheetLoad);
        sheets.object.name = 'blood-sheets';
        group.add(sheets.object);
      }
    },
```

And in `dispose`, first line: `sheets?.dispose();`

- [ ] **Step 3: Run the layer's tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/impact-splash.test.ts && npm run typecheck`
Expected: every test passes, old and new. If "draws sheet cards once the atlases arrive" sees 0 cards, the loader's promise had not settled: replace the two `await Promise.resolve()` lines with `await new Promise(r => setTimeout(r, 0))`.

- [ ] **Step 4: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/impact-splash.ts src/lab/sdf-zombie/webgpu/impact-splash.test.ts
git commit -m "feat(blood-sheets): baked sheets as a lazily created sprite mode of the impact splash layer"
```

---

## Task 6: The lab control

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/blood-compare-main.ts` (state near line 941; `splashState` near 1525; the panel's `shape` row near 1906; the `api` object near 2426)
- Test: `src/lab/sdf-zombie/webgpu/blood-compare-main.test.ts` (run only; change it only if it pins `splashState`'s exact keys)

- [ ] **Step 1: State**

Beside `let splashPreset` (near line 942):

```ts
  let splashSprites: ImpactSplashSpriteMode = 'procedural';
  function setSplashSprites(mode: ImpactSplashSpriteMode): void {
    splashSprites = mode === 'sheets' ? 'sheets' : 'procedural';
    splashLayer.setSpriteMode(splashSprites);
    if (splashSpritesSelect) splashSpritesSelect.value = splashSprites;
  }
```

Add `type ImpactSplashSpriteMode` to the existing `from './impact-splash'` import, and declare `let splashSpritesSelect: HTMLSelectElement | null = null;` beside the file's other `let ...Select` declarations (search for `let scenarioSelect`).

- [ ] **Step 2: State readout**

In `splashState()`, add after `droplets: splashLayer.dropletCount,`:

```ts
      sprites: splashSprites,
```

- [ ] **Step 3: Panel row**

Directly after the `row('shape', select(SHAPES, shape, ...))` statement (near line 1906), add:

```ts
  // The splash shape's big elements: the procedural sprite cards, or baked blood sheets
  // (spec 2026-12-07-blood-sheet-flipbooks). Applies to shape 'splash' only.
  splashSpritesSelect = select(
    [{ id: 'procedural' as const, label: 'Procedural sprites' }, { id: 'sheets' as const, label: 'Baked sheets (flipbook)' }],
    splashSprites,
    (s) => { setSplashSprites(s); if (!playing) handle.drawOnce(); },
  );
  row('sprites', splashSpritesSelect);
```

Check `select`'s return type where it is defined in this file. If it returns the `<select>` element, the code above is right as written; if it returns a wrapper, keep the element it wraps in `splashSpritesSelect`.

- [ ] **Step 4: Capture API**

In the `api` object, after the `setShape` member (near line 2439):

```ts
    /** The splash shape's sprite mode: 'procedural' cards or baked 'sheets'. The atlases load on the first
     *  switch to 'sheets'; poll `splashSheetsReady()` before capturing. */
    setSplashSprites: (m: ImpactSplashSpriteMode) => { setSplashSprites(m); if (!playing) handle.drawOnce(); },
    splashSheetsReady: () => splashLayer.object.getObjectByName('blood-sheets') !== undefined
      && ((splashLayer.object.getObjectByName('blood-sheets') as unknown as { count: number }).count > 0),
    benchSplash,
```

`splashSheetsReady` is true once a sync has drawn at least one sheet card, which is what a capture needs to wait for. It must be called with an event alive (the page's default frozen splash is).

- [ ] **Step 5: The cost bench**

Add above the `api` object, modelled on `benchShutter`'s fenced loop (`handle.drawOnce()` then `await handle.resolveGpu()`, near line 2340):

```ts
  /** Fenced frame time of the splash shape with `events` live events, for the given sprite mode. The events
   *  share the wound origin and fan their directions, so cards overlap as a firefight's would. */
  async function benchSplash(o: { sprites?: ImpactSplashSpriteMode; events?: number; frames?: number; eventTime?: number } = {}): Promise<Record<string, unknown>> {
    if (shape !== 'splash') setShape('splash');
    if (o.sprites) setSplashSprites(o.sprites);
    playing = false;
    handle.setLoopRunning(false);
    const n = Math.max(1, Math.min(8, Math.floor(o.events ?? 8)));
    const t = Math.max(0, o.eventTime ?? SPLASH_CROWN_SEC);
    splashLayer.clear();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const ev = splashLayer.emit(SPLASH_ORIGIN, [Math.cos(a) * 0.5, Math.sin(a) * 0.5, 1], seed + i * 101, { profile: impactSplashPresets[splashPreset] });
      ev.time = Math.min(ev.lifetime, t);
    }
    const timed = async (count: number): Promise<number[]> => {
      const out: number[] = [];
      for (let i = 0; i < count; i++) {
        const t0 = performance.now();
        handle.drawOnce();
        await handle.resolveGpu();
        out.push(performance.now() - t0);
      }
      return out;
    };
    await timed(8);
    const ms = (await timed(Math.max(1, Math.floor(o.frames ?? 60)))).sort((x, y) => x - y);
    const median = ms[Math.floor(ms.length / 2)]!;
    resetSplash();
    handle.drawOnce();
    return { sprites: splashSprites, events: n, frames: ms.length, medianMs: +median.toFixed(3), p90Ms: +ms[Math.floor(ms.length * 0.9)]!.toFixed(3) };
  }
```

The render callback re-syncs the splash layer from its own event list each draw, so the eight events stay posed at `t` while the page is paused. If the render callback calls `syncSplashTo`/`resetSplash` on every draw (read it near line 1425 to check), the bench's events would be replaced by one: in that case guard that call with a `let benching = false` flag set for the duration of `benchSplash`.

- [ ] **Step 6: Tests and typecheck**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/blood-compare-main.test.ts && npm run typecheck`
Expected: pass. If a test pins the exact key list of `splash` state, add `sprites` to its expectation.

- [ ] **Step 7: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/blood-compare-main.ts src/lab/sdf-zombie/webgpu/blood-compare-main.test.ts
git commit -m "feat(blood-sheets): sprite mode control, capture seam and cost bench in the blood lab"
```

---

## Task 7: Captures, numbers, notes

**Files:**
- Create: `scripts/blood-sheet-capture.mjs`
- Create: `docs/dev-notes/2026-12-07-blood-sheets/NOTES.md`, and the script's `sheet.png` and `captures.json` there
- Modify: `docs/tasks/combat-and-gore.md` (new dated section at the top of the dated sections), `TASKS.md` (one line under "In flight / next"), `docs/architecture/module-index.md` (regenerated)

- [ ] **Step 1: Write the capture script**

Start from `scripts/blood-density-capture.mjs`, whose server lifecycle, CDP client and PNG helpers this repo copies between capture scripts. Copy these parts of it unchanged into the new file, in this order:

- the imports and the `fail` helper (lines 51 to 55), the watchdog, `mkdirSync(OUT)` and `sleep` (lines 115 to 118)
- lines 120 to 282: "Server lifecycle", `serversUp()`, the CDP client (`send`, `evaluate`), including the renderer-error console guard
- lines 283 to 425: `decodePng`, `pngStats`, `crc32`, `pngChunk`, `encodePng`, `frameDiff`, `composeGrid`, `composeSheet`
- lines 426 to 475: boot (`Page.enable` ... `freshPage()`, `shoot()`)

The line numbers are those of the file at commit `67c89dcfa`; go by the section comments if they have moved. Replace its header comment, its constants and everything after `freshPage()`/`shoot()` with the following. Rename the log prefix to `blood-sheet-capture`.

```js
// BLOOD SHEET CAPTURE (plan docs/superpowers/plans/2026-12-07-blood-sheet-flipbooks.md, task 7).
//
// Shoots the blood lab's splash at three moments from three cameras for three looks:
//
//   current     the shipped droplet sim (shape 'current', burst)
//   procedural  the impact splash's procedural sprite cards
//   sheets      the baked blood sheet flipbook
//
// and measures each frame's blood: how much of the frame it covers, how much of it is ONE connected piece, and how
// ragged that piece's outline is. A blob scores low on raggedness; a spray of droplets scores low on the largest
// piece's share; a torn sheet scores high on both. Also times the splash with eight live events in both sprite modes.
//
//   node scripts/blood-sheet-capture.mjs [outDir]
//   LAB_VITE_PORT=5241 LAB_CDP_PORT=9241 node scripts/blood-sheet-capture.mjs
//
// Writes PNGs, sheet.png (rows = camera x time, columns = look) and captures.json. Exits 0 when the gates hold,
// 1 when a gate fails, 2 when it could not run.
const OUT = process.argv[2] ?? 'docs/dev-notes/2026-12-07-blood-sheets';
const VITE = Number(process.env.LAB_VITE_PORT ?? 5241);
const CDP = Number(process.env.LAB_CDP_PORT ?? 9241);
const LAB_TMP = process.env.LAB_TMP ?? '/tmp';
const LAB_CHROME = process.env.LAB_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const W = 800, H = 600;
const PAGE_BASE = '/sdf-blood-compare.html';
const CAMS = [
  { name: 'side', yaw: 1.35, pitch: 0.10, distance: 1.6 },
  { name: 'threeq', yaw: 0.70, pitch: 0.14, distance: 1.5 },
  { name: 'front', yaw: 0.0, pitch: 0.14, distance: 1.35 },
];
const TIMES = [0.15, 0.30, 0.55];
const LOOKS = ['current', 'procedural', 'sheets'];
```

```js
// --- blood shape metrics -------------------------------------------------------------------------------------
// Blood is the only saturated red in the lab's scene (dark backdrop, tan body proxy).
function bloodMask(png) {
  const { w, h, ch, data } = png;
  const mask = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += ch) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    mask[i] = r > 60 && r > 2.5 * g && r > 2.5 * b ? 1 : 0;
  }
  return mask;
}

/** coverage: blood pixels / frame. largestShare: the biggest 4-connected piece / all blood.
 *  raggedness: that piece's outline squared over 4*pi*area (1 = a disc). pieces: pieces of 12 px or more. */
function shapeMetrics(png) {
  const { w, h } = png;
  const mask = bloodMask(png);
  const label = new Int32Array(w * h).fill(-1);
  const stack = [];
  let total = 0, best = { area: 0, perimeter: 0 }, pieces = 0;
  for (let s = 0; s < w * h; s++) {
    if (!mask[s] || label[s] !== -1) continue;
    let area = 0, perimeter = 0;
    stack.push(s); label[s] = s;
    while (stack.length) {
      const i = stack.pop();
      area++;
      const x = i % w, y = (i - x) / w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j < 0 || !mask[j]) { perimeter++; continue; }
        if (label[j] === -1) { label[j] = s; stack.push(j); }
      }
    }
    total += area;
    if (area >= 12) pieces++;
    if (area > best.area) best = { area, perimeter };
  }
  return {
    coverage: +(total / (w * h)).toFixed(5),
    largestShare: total ? +(best.area / total).toFixed(4) : 0,
    raggedness: best.area ? +((best.perimeter * best.perimeter) / (4 * Math.PI * best.area)).toFixed(2) : 0,
    pieces,
  };
}
```

```js
// --- run ---------------------------------------------------------------------------------------------------
await freshPage();
const api = (expr) => evaluate(`window.__bloodCompare.${expr}`);
await api('setSource(400, 300)');

async function setLook(look) {
  if (look === 'current') { await api(`setShape('current')`); return; }
  await api(`setShape('splash')`);
  await api(`setSplashSprites(${JSON.stringify(look)})`);
  if (look === 'sheets') {
    await api('setSplashTime(0.30)');
    let ready = false;
    for (let i = 0; i < 100 && !ready; i++) {
      await api('present()');
      ready = await api('splashSheetsReady()');
      if (!ready) await sleep(100);
    }
    if (!ready) fail('the sheet atlases never loaded (splashSheetsReady stayed false for 10 s)');
  }
}

const records = [];
const grid = [];
for (const cam of CAMS) {
  await api(`setCamera(${JSON.stringify({ yaw: cam.yaw, pitch: cam.pitch, distance: cam.distance })})`);
  for (const sec of TIMES) {
    const row = [];
    for (const look of LOOKS) {
      await setLook(look);
      await api(`setSplashTime(${sec})`);
      await api('present()');
      const name = `${look}-${cam.name}-t${sec.toFixed(2)}.png`;
      const file = await shoot(name, { look, camera: cam.name, sec });
      const metrics = shapeMetrics(decodePng(readFileSync(`${OUT}/${name}`)));
      records.push({ look, camera: cam.name, sec, file: name, ...metrics });
      console.log(`${name}  coverage ${(metrics.coverage * 100).toFixed(2)}%  largest ${(metrics.largestShare * 100).toFixed(0)}%  ragged ${metrics.raggedness}  pieces ${metrics.pieces}`);
      row.push(file);
    }
    grid.push(row);
  }
}
composeSheet(grid, `${OUT}/sheet.png`);

// determinism: the same sheet frame shot twice is the same picture
await api(`setCamera(${JSON.stringify(CAMS[0])})`);
await setLook('sheets');
await api('setSplashTime(0.30)'); await api('present()');
const again = await shoot('sheets-side-t0.30-again.png', { look: 'sheets', repeat: true });
const repeat = frameDiff(readFileSync(`${OUT}/sheets-side-t0.30.png`), readFileSync(`${OUT}/sheets-side-t0.30-again.png`));

// cost: eight live events, both sprite modes, twice each, interleaved
const bench = [];
for (const sprites of ['procedural', 'sheets', 'procedural', 'sheets']) {
  bench.push(await api(`benchSplash(${JSON.stringify({ sprites, events: 8, frames: 60 })})`));
}
const med = (mode) => Math.min(...bench.filter(b => b.sprites === mode).map(b => b.medianMs));

// --- gates -------------------------------------------------------------------------------------------------
const at = (look, camera, sec) => records.find(r => r.look === look && r.camera === camera && r.sec === sec);
const gates = [];
const gate = (name, ok, detail) => { gates.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}: ${detail}`); };
for (const camera of ['side', 'threeq']) {
  const s = at('sheets', camera, 0.30), c = at('current', camera, 0.30);
  gate(`sheets ${camera} 0.30 s is mostly one piece`, s.largestShare >= 0.6, `largest piece ${(s.largestShare * 100).toFixed(0)}% of the blood (current: ${(c.largestShare * 100).toFixed(0)}%)`);
  gate(`sheets ${camera} 0.30 s is ragged, not a blob`, s.raggedness >= 3, `raggedness ${s.raggedness} (a disc is 1)`);
  gate(`sheets ${camera} 0.30 s is big enough to read`, s.coverage >= 0.015, `covers ${(s.coverage * 100).toFixed(2)}% of the frame`);
}
gate('sheets differ from procedural sprites', frameDiff(readFileSync(`${OUT}/sheets-side-t0.30.png`), readFileSync(`${OUT}/procedural-side-t0.30.png`)).changedFrac > 0.004, 'side 0.30 s');
gate('a sheet frame repeats exactly', repeat.changedFrac === 0, `changed ${(repeat.changedFrac * 100).toFixed(3)}%`);
gate('sheets cost no more than procedural sprites', med('sheets') <= med('procedural') * 1.1, `8 events: sheets ${med('sheets')} ms, procedural ${med('procedural')} ms (fenced median, best of 2)`);

writeFileSync(`${OUT}/captures.json`, JSON.stringify({ records, repeat, bench, gates }, null, 2) + '\n');
await stopStarted();
process.exit(gates.every(g => g.ok) ? 0 : 1);
```

The copied file's `frameDiff` returns an object; read it and use its real field name for the changed fraction where this code says `changedFrac`. Its `shoot()` returns the written file's path; if it returns something else, build the path as `${OUT}/${name}`. Add `readFileSync` to the `node:fs` import.

- [ ] **Step 2: Run it**

Run: `node scripts/blood-sheet-capture.mjs`
Expected: 27 shot lines, six shape gates, the difference, repeat and cost gates, exit 0. It starts and stops its own Vite and headless Chrome.

If it exits 2 with a `THREE.WebGPURenderer` pipeline error, the sheet material failed to compile: the message names the WGSL line. Fix `blood-sheet-view.ts` (most likely a node type passed to `shade({...})`), re-run Task 5's tests, and run this again.

- [ ] **Step 3: Look at the sheet**

Read `docs/dev-notes/2026-12-07-blood-sheets/sheet.png`. Check with your own eyes, and write down what you see for the notes:

- the sheet is anchored at the wound on the proxy's front, not floating beside it, at all three cameras
- from the side it stands along the spray direction; from the front it is the head-on view; the three-quarter camera shows no doubled, ghosted pair
- it is red in its shadowed parts, darker in its thick parts, with small highlights
- mirrored and unmirrored seeds are both lit from the same side (change the seed in the page if this seed is unmirrored: `__bloodCompare` has the page's seed setter)
- no rectangle edges: nothing is cut off at a card's border

A failed gate or a failed look check is a finding, not a number to adjust. Fix the cause (anchor, axes, bake) and re-run; if a threshold itself was wrong for a sheet that plainly looks right, change it and say why in the notes.

- [ ] **Step 4: Slow motion**

The spec's named risk. In the page, bullet time is a playback speed. Shoot five frames 1/60 s apart at one fifth speed around 0.30 s and look for ghosting between blended frames:

```bash
node -e "
const s=[0.300,0.3033,0.3067,0.310,0.3133];
console.log(s.map(t=>'setSplashTime('+t+')').join('\n'));"
```

Add a `--slowmo` flag to the script that, after the gates, shoots `sheets-side-slow-0..4.png` at those five times from the side camera and composes them into `sheet-slowmo.png`. Read it. If a doubled outline is visible, say so in the notes with the image; do not attempt the motion-vector fix here (it is the spec's follow-up).

- [ ] **Step 5: Write the notes**

`docs/dev-notes/2026-12-07-blood-sheets/NOTES.md`, in plain words, with the real numbers from `captures.json`:

- what was built, in three sentences, and how to see it (`npx vite`, `/sdf-blood-compare.html`, shape `Impact splash`, sprites `Baked sheets`)
- the bake: the recipe that was kept, each bake tried and what it looked like, bake time, atlas sizes
- the sheet image, and for each look at 0.30 s from the side: coverage, largest piece's share, raggedness
- every gate with its number
- cost: the two medians
- boot: the sheet view is created only on the first switch to sheets (Task 5's first test), so the game's boot builds no new material; say so, and that the cold-boot comparison the spec asks for belongs with the game switch
- what you saw in Step 3 and Step 4, including anything that looks wrong
- what is not done: the game switch, more bursts, arcs, stains, motion-vector blending
- that the look is the owner's call

- [ ] **Step 6: Task board and module index**

Add a section at the top of the dated sections of `docs/tasks/combat-and-gore.md`:

```markdown
## Blood sheets: baked fluid flipbooks — 2026-12-07

Owner's reference: viscous, ragged sheets of blood thrown into the air (the Gears of War series). Spec
[`2026-12-07-blood-sheet-flipbooks-design.md`](../superpowers/specs/2026-12-07-blood-sheet-flipbooks-design.md), plan
[`2026-12-07-blood-sheet-flipbooks.md`](../superpowers/plans/2026-12-07-blood-sheet-flipbooks.md),
[notes and sheet](../dev-notes/2026-12-07-blood-sheets/NOTES.md).

- [x] First slice, lab only: one baked `impact` burst played on a lit card, a sprite mode of the impact splash layer
  (`/sdf-blood-compare.html`, sprites `Baked sheets`). <one line of the measured result>
- [ ] **Owner's call on the look.** Then, each on his word: the game switch
  (`__sdfGame.setImpactSplash({ sprites: 'sheets' })`), a `fountain` burst for stumps, a `fling` burst.
- [ ] Later specs: arcing ropes; stains where a sheet lands.
```

Replace `<one line of the measured result>` with the real sentence from your notes. Add one line under "In flight / next" in `TASKS.md` pointing at that section.

Regenerate the module index: read the header of `scripts/module-index.ts` for its command, run it, then:

Run: `npx vitest run scripts/module-index.test.ts`
Expected: PASS (every new module has its header summary and the committed index matches the tree).

- [ ] **Step 7: Final checks and commit**

Run: `npm run typecheck && npm run test:changed`
Expected: clean, all pass.

```bash
git add scripts/blood-sheet-capture.mjs docs/dev-notes/2026-12-07-blood-sheets docs/tasks/combat-and-gore.md TASKS.md docs/architecture/module-index.md
git commit -m "docs(blood-sheets): lab captures, shape and cost numbers, notes"
```

Do not push and do not open a pull request; that is the owner's word.
