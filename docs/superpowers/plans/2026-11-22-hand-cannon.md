# Hand Cannon Implementation Plan

> **For agentic workers:** implement task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A two-handed single-shot hand cannon on key 9 that fires the existing slug and, after every shot, reloads through a screw breech that twists, backs out and swings aside.

**Spec:** `docs/superpowers/specs/2026-11-22-hand-cannon-design.md` — read it first.

**Architecture:** All timing and motion curves live in the pure module `game-hand-cannon.ts` (no `three` import), tested on its own. `game-hand-cannon-view.ts` loads `hand-cannon.glb` and applies those numbers to named nodes: the breech carrier, the plug, the round, both hands. It follows `game-launcher-view.ts` line for line where the mechanics agree. A scripted Blender model (`scripts/model_hand_cannon.py`) produces the GLB, the same way `scripts/model_grenade_launcher.py` produces the launcher.

**Tech Stack:** TypeScript, three.js WebGPU, Vitest, Blender 5.x Python (headless), headless-Chrome capture scripts (`scripts/*.mjs`).

## Rules for every task

- **Port-ready by construction (release is a Rust + wgpu port):**
  - Game logic goes in a **pure, renderer-free module with its own tests**
    (no `three` import; plain data in, plain data out). The renderer-facing module
    only reads that logic's output and writes objects.
  - State lives on `ctx` (`GameContext` slices) or inside a feature module —
    never as new `main()` bindings (`npm test -- game-context-coverage`).
  - Keep the simulation deterministic (sim-time clocks, no wall-clock in logic).
- Work ONLY in this worktree (`.claude/worktrees/large-bore-pistol-weapon-11d186`). Never `git stash`. `node_modules` is symlinked — do not reinstall.
- **Targeted tests only** (`npx vitest run <path>`, or `npm run test:changed`) plus `npm run typecheck`.
  Never the full suite locally: CI runs it on every push (`gh run list --branch <branch>`).
- **Headless capture only** — the in-app browser pane loses the WebGPU device.
  Capture scripts require `window.__warmGate.phase === 'ready'` and fail on renderer pipeline errors.
- **Prove visual claims with a number** and look at the images yourself.
- WebGPU: never toggle a light's `.visible`; this plan adds no lights (the flash is an additive sprite, like the launcher's).
- Player-side clocks: the view ticks on `reloadDt` (bullet time's reload scale), never the world `dt`.
- Free aim is on: the slug flies along `convergedDir(ctx, muzzle)` with `aimDir(ctx)` as its aim. Never use the camera forward.
- Kill anything you start outside a capture script in the same step.
- Extracted Blood assets are dev placeholders — never commit them. The concept GLB in `~/Downloads` is reference only — never import or commit it.
- **Do not edit `game-launcher-view.ts`, `game-grenade-launcher.ts` or `scripts/model_grenade_launcher.py`.** Another session is changing the launcher; copy from those files, don't change them.

## Coordinate conventions (read before Tasks 1, 3 and 4)

- **Blender** (model script): metres, Z up, **muzzle toward −Y**, bore axis along Y at height `AXIS`.
- **glTF/three** (after `export_yup=True`): Blender `(x, y, z)` → glTF `(x, z, −y)`. So the muzzle is toward glTF **+Z**,
  "rearward along the bore" is glTF **−Z**, a Blender rotation about Z is a glTF rotation about **Y**, and a Blender
  rotation about Y is a glTF rotation about **Z** with the sign flipped. The scripted rotations (Task 3) and the view
  (Task 4) use these: carrier swing = `carrier.rotation.y = −swing·swingRad`, plug twist = `plug.rotation.z = twist·twistRad`.
- The view yaws the whole gun by π (`gun.rotation.y = π + …`), as the launcher does. The muzzle points into the screen,
  and **model +X lands on screen-left**, the support hand's side. The hinge and the handle sit on model +X, so the plug
  swings toward the support hand.

## File map

| File | Status | Responsibility |
| --- | --- | --- |
| `src/lab/sdf-zombie/webgpu/game-hand-cannon.ts` | create | Pure timing: state machine, beats, breech curves, gun pose, recoil, cartridge, support-hand path |
| `src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts` | create | Unit tests for the above |
| `scripts/model_hand_cannon.py` | create | Blender script → `public/assets/lab/hand-cannon.glb`, `assets-source/weapons/hand-cannon.blend`, previews |
| `public/assets/lab/hand-cannon.glb` | create (generated) | The model |
| `docs/dev-notes/2026-11-22-hand-cannon/` | create | Model previews, `model-gate.json`, runtime captures, `notes.md` |
| `src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts` | create | Loads GLB, poses nodes, hands, case/round, flash, fires the slug |
| `src/lab/sdf-zombie/webgpu/game-weapon-slots.ts` (+ `.test.ts`) | modify | `'cannon'` slot on Digit9 |
| `src/lab/sdf-zombie/webgpu/aim-style.ts` | modify | `cannon: 'free'` |
| `src/lab/sdf-zombie/webgpu/game-state-weapon.ts` | modify | `cannon: HandCannonView \| null` |
| `src/lab/sdf-zombie/webgpu/game-loop.ts` | modify | `ownsSlot('cannon')` |
| `src/lab/sdf-zombie/webgpu/game-seams-weapon-aim.ts` | modify | refuse `selectSlot('cannon')` when not loaded |
| `src/lab/sdf-zombie/webgpu/game-seams-fire.ts` | modify | `fireCannon` / `reloadCannon` / `cannon()` |
| `src/lab/sdf-zombie/webgpu/game-main.ts` | modify | load in the arena or with `?cannon=1`; mouse-down routing |
| `src/lab/sdf-zombie/webgpu/game-tick.ts` | modify | `cannon?.tick(reloadDt)` |
| `src/lab/sdf-zombie/webgpu/game-player-input.ts` | modify | R key + `consumeEdge` |
| `src/lab/sdf-zombie/webgpu/game-hud.ts` | modify | HUD line |
| `src/lab/sdf-zombie/webgpu/game-weapon-rig.ts` | modify | `cannon?.updateRig()` in `stepWeaponSlots` |
| `scripts/sdf-game-cannon-gate.mjs`, `scripts/sdf-game-cannon-gate.sh` | create | Runtime gate |
| `docs/tasks/combat-and-gore.md`, `TASKS.md` | modify | Status |

---

## Task 1: Pure timing module

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/game-hand-cannon.ts`
- Test: `src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts
import { describe, it, expect } from 'vitest';
import {
  CANNON, makeCannonState, cannonReady, fireCannon, reloadCannon, stepCannon,
  cannonBeat, cannonBreech, cannonReloadPose, cannonRecoil, cannonCartridge,
  cannonSupportHand, type CannonV3,
} from './game-hand-cannon';

const fired = () => fireCannon(makeCannonState());
/** A just-fired state stepped to `reloadAge` seconds into its reload. */
const atReload = (reloadAge: number) => stepCannon(fired(), CANNON.fireLeadSec + reloadAge);

describe('hand cannon state', () => {
  it('starts loaded and ready; fires once, then refuses', () => {
    const s = makeCannonState();
    expect(cannonReady(s)).toBe(true);
    const f = fireCannon(s);
    expect(f).not.toBe(s);
    expect(f.loaded).toBe(false);
    expect(f.spent).toBe(true);
    expect(f.shots).toBe(1);
    expect(fireCannon(f)).toBe(f);
  });

  it('starts its reload on its own once the recoil settles, and is ready after reloadSec', () => {
    const f = fired();
    expect(stepCannon(f, CANNON.fireLeadSec - 0.01).reloadAge).toBe(Infinity);
    const r = stepCannon(stepCannon(f, CANNON.fireLeadSec - 0.01), 0.02);
    expect(r.reloadAge).toBeCloseTo(0.01, 6);
    const done = stepCannon(r, CANNON.reloadSec);
    expect(done.loaded).toBe(true);
    expect(done.spent).toBe(false);
    expect(done.reloadAge).toBe(Infinity);
    expect(cannonReady(stepCannon(done, 0))).toBe(true);
  });

  it('spends one long frame across fire, reload and ready', () => {
    const s = stepCannon(fired(), CANNON.fireLeadSec + CANNON.reloadSec + 0.5);
    expect(s.loaded).toBe(true);
    expect(cannonReady(s)).toBe(true);
  });

  it('ignores a non-positive or non-finite step', () => {
    const f = fired();
    expect(stepCannon(f, 0)).toBe(f);
    expect(stepCannon(f, -1)).toBe(f);
    expect(stepCannon(f, NaN)).toBe(f);
  });

  it('refuses a manual reload during the recoil and during a reload; allows one when loaded', () => {
    const f = fired();
    expect(reloadCannon(f)).toBe(f);
    const mid = atReload(0.5);
    expect(reloadCannon(mid)).toBe(mid);
    const r = reloadCannon(makeCannonState());
    expect(r.reloadAge).toBe(0);
    expect(r.loaded).toBe(false);
    expect(r.spent).toBe(false);
  });
});

describe('hand cannon beats', () => {
  it('runs the beats in order through one reload', () => {
    const seen: string[] = [];
    let s = fired();
    for (let i = 0; i < 400; i++) {
      const b = cannonBeat(s);
      if (seen[seen.length - 1] !== b) seen.push(b);
      s = stepCannon(s, 1 / 200);
    }
    expect(seen).toEqual(['fire', 'reach', 'twist', 'withdraw', 'swing', 'extract', 'fetch', 'carry',
      'insert', 'regrip', 'shut', 'push', 'lock', 'settle', 'ready']);
  });
});

describe('screw breech', () => {
  it('is shut at rest and fully open at swingSec', () => {
    expect(cannonBreech(Infinity)).toEqual({ twist: 0, withdraw: 0, swing: 0 });
    expect(cannonBreech(0)).toEqual({ twist: 0, withdraw: 0, swing: 0 });
    expect(cannonBreech(CANNON.swingSec)).toEqual({ twist: 1, withdraw: 1, swing: 1 });
    expect(cannonBreech(CANNON.seatSec)).toEqual({ twist: 1, withdraw: 1, swing: 1 });
    expect(cannonBreech(CANNON.lockSec)).toEqual({ twist: 0, withdraw: 0, swing: 0 });
  });

  it('never backs out before it is unlocked, and never swings before it is clear of the threads', () => {
    for (let t = 0; t <= CANNON.reloadSec; t += 0.002) {
      const b = cannonBreech(t);
      for (const v of [b.twist, b.withdraw, b.swing]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
      if (b.withdraw > 1e-9) expect(b.twist).toBeCloseTo(1, 9);
      if (b.swing > 1e-9) expect(b.withdraw).toBeCloseTo(1, 9);
    }
  });
});

describe('gun pose and recoil', () => {
  it('rests at both ends of the reload and presents the breech while it is open', () => {
    expect(cannonReloadPose(0)).toEqual(cannonReloadPose(CANNON.reloadSec));
    expect(cannonReloadPose(0).yaw).toBe(0);
    expect(cannonReloadPose(CANNON.seatSec).yaw).toBeGreaterThan(20);
  });

  it('kicks up and back, then is exactly zero once the recoil settles', () => {
    const peak = cannonRecoil(0.04);
    expect(peak.pitch).toBeGreaterThan(10);
    expect(peak.dz).toBeGreaterThan(0.05);
    expect(cannonRecoil(CANNON.fireLeadSec)).toEqual(cannonRecoil(Infinity));
    expect(cannonRecoil(CANNON.fireLeadSec).pitch).toBe(0);
  });
});

describe('cartridge', () => {
  it('stays seated while the breech opens, flies out, is carried, inserted and seated', () => {
    expect(cannonCartridge(CANNON.swingSec - 0.01, true).seated).toBe(true);
    expect(cannonCartridge(CANNON.swingSec - 0.01, true).extractM).toBe(0);
    expect(cannonCartridge(CANNON.ejectSec - 1e-6, true).extractM).toBeCloseTo(CANNON.caseLengthM, 4);
    const out = cannonCartridge(CANNON.ejectSec + 0.1, true);
    expect(out.seated).toBe(false);
    expect(out.eject).not.toBeNull();
    expect(cannonCartridge((CANNON.fetchSec + CANNON.stageSec) / 2, true).carry).not.toBeNull();
    expect(cannonCartridge((CANNON.stageSec + CANNON.seatSec) / 2, true).insert).not.toBeNull();
    expect(cannonCartridge(CANNON.seatSec, true).seated).toBe(true);
  });
});

describe('support hand', () => {
  const fore: CannonV3 = [0, -0.2, -0.5];
  const handle: CannonV3 = [0.05, -0.1, -0.25];
  const stage: CannonV3 = [0.02, -0.12, -0.22];
  const seat: CannonV3 = [0.02, -0.12, -0.24];
  // A key reached by interpolation (u = 1) can be off by one ulp, so compare per component.
  const near = (got: CannonV3, want: CannonV3) => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
  it('holds the fore-grip at rest, the live handle while it unlocks and swings, and stages the round', () => {
    near(cannonSupportHand(0, fore, handle, stage, seat), fore);
    near(cannonSupportHand(CANNON.reachSec, fore, handle, stage, seat), handle);
    near(cannonSupportHand(CANNON.withdrawSec, fore, handle, stage, seat), handle);
    near(cannonSupportHand(CANNON.stageSec, fore, handle, stage, seat), stage);
    near(cannonSupportHand(CANNON.shutSec, fore, handle, stage, seat), handle);
    near(cannonSupportHand(CANNON.reloadSec, fore, handle, stage, seat), fore);
  });
  it('rides the handle exactly (same reference) between two handle keys', () => {
    expect(cannonSupportHand(CANNON.withdrawSec, fore, handle, stage, seat)).toBe(handle);
    expect(cannonSupportHand(CANNON.shutSec, fore, handle, stage, seat)).toBe(handle);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts`
Expected: FAIL — `Failed to resolve import "./game-hand-cannon"`.

- [ ] **Step 3: Write the module**

```ts
// src/lab/sdf-zombie/webgpu/game-hand-cannon.ts
//
// THE HAND CANNON's timing (spec docs/superpowers/specs/2026-11-22-hand-cannon-design.md):
// a two-handed single-shot whose SCREW BREECH is twisted, backed out of its
// threads and swung aside after every shot. Metres / degrees / seconds; no
// renderer dependency — game-hand-cannon-view.ts applies these numbers to the
// Blender nodes. Deliberately its own module, not a variant of the launcher's
// break-action (owner, 2026-11-22: every weapon has its own mechanical action).

export const CANNON = {
  /** Recoil settles before the support hand leaves the fore-grip. */
  fireLeadSec: 0.30,
  reloadSec: 1.55,
  /** Support hand on the breech handle. */
  reachSec: 0.14,
  /** Handle turned: the interrupted threads are unlocked. */
  twistSec: 0.26,
  /** Plug backed straight out of the threads. */
  withdrawSec: 0.36,
  /** Plug swung aside on its hinge: chamber open. */
  swingSec: 0.52,
  /** The extractor has backed the case out; it is flying from here. */
  ejectSec: 0.60,
  /** Hand below the frame, holding the fresh round. */
  fetchSec: 0.78,
  /** Round at the chamber mouth, bore-aligned. */
  stageSec: 0.98,
  /** Round seated. */
  seatSec: 1.10,
  /** Hand back on the handle. */
  regripSec: 1.16,
  /** Plug swung back in line with the bore. */
  shutSec: 1.28,
  /** Plug pushed home into the threads. */
  pushSec: 1.34,
  /** Handle turned back: locked. */
  lockSec: 1.44,
  twistRad: Math.PI / 2,
  withdrawM: 0.018,
  swingRad: 100 * Math.PI / 180,
  roundLengthM: 0.078,
  caseLengthM: 0.062,
  /** The Round node's origin sits this far forward of the Breech marker (model script ROUND_ORIGIN). */
  roundOriginM: 0.039,
  stageGapM: 0.012,
} as const;

export interface CannonState {
  loaded: boolean;
  spent: boolean;
  fireAge: number;
  reloadAge: number;
  shots: number;
}
export function makeCannonState(): CannonState {
  return { loaded: true, spent: false, fireAge: Infinity, reloadAge: Infinity, shots: 0 };
}
export function cannonReady(s: CannonState): boolean {
  return s.loaded && s.reloadAge === Infinity && s.fireAge >= CANNON.fireLeadSec;
}
/** Identity on refusal, so callers emit shot effects only for an accepted shot. */
export function fireCannon(s: CannonState): CannonState {
  return cannonReady(s) ? { ...s, loaded: false, spent: true, fireAge: 0, shots: s.shots + 1 } : s;
}
/** R on a loaded gun cycles a LIVE round (spent stays false), as the launcher does. */
export function reloadCannon(s: CannonState): CannonState {
  if (s.reloadAge !== Infinity || s.fireAge < CANNON.fireLeadSec) return s;
  return { ...s, loaded: false, reloadAge: 0 };
}
/** Spend the step across fire → reload → ready, including one slow frame. */
export function stepCannon(s: CannonState, dt: number): CannonState {
  if (!(dt > 0) || !Number.isFinite(dt)) return s;
  const fireAge = s.fireAge + dt;
  let reloadAge = s.reloadAge;
  if (reloadAge !== Infinity) reloadAge += dt;
  else if (!s.loaded && fireAge >= CANNON.fireLeadSec) reloadAge = fireAge - CANNON.fireLeadSec;
  if (reloadAge !== Infinity && reloadAge >= CANNON.reloadSec) {
    return { ...s, fireAge, reloadAge: Infinity, loaded: true, spent: false };
  }
  return { ...s, fireAge, reloadAge };
}

export type CannonBeat = 'ready' | 'fire' | 'reach' | 'twist' | 'withdraw' | 'swing' | 'extract' | 'fetch'
  | 'carry' | 'insert' | 'regrip' | 'shut' | 'push' | 'lock' | 'settle';
export function cannonBeat(s: CannonState): CannonBeat {
  const t = s.reloadAge;
  if (t === Infinity) return s.loaded ? 'ready' : 'fire';
  if (t < CANNON.reachSec) return 'reach';
  if (t < CANNON.twistSec) return 'twist';
  if (t < CANNON.withdrawSec) return 'withdraw';
  if (t < CANNON.swingSec) return 'swing';
  if (t < CANNON.ejectSec) return 'extract';
  if (t < CANNON.fetchSec) return 'fetch';
  if (t < CANNON.stageSec) return 'carry';
  if (t < CANNON.seatSec) return 'insert';
  if (t < CANNON.regripSec) return 'regrip';
  if (t < CANNON.shutSec) return 'shut';
  if (t < CANNON.pushSec) return 'push';
  if (t < CANNON.lockSec) return 'lock';
  return 'settle';
}

export function cannonSmooth(a: number, b: number, t: number): number {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

/** The breech's three motions, each 0 (shut) → 1 (open). They never overlap:
 *  the plug backs out only once fully unlocked and swings only once clear of
 *  the threads, and closing runs the same order backwards. */
export interface CannonBreech { twist: number; withdraw: number; swing: number }
export function cannonBreech(t: number): CannonBreech {
  if (!Number.isFinite(t) || t <= 0) return { twist: 0, withdraw: 0, swing: 0 };
  const s = cannonSmooth;
  return {
    twist: s(CANNON.reachSec, CANNON.twistSec, t) - s(CANNON.pushSec, CANNON.lockSec, t),
    withdraw: s(CANNON.twistSec, CANNON.withdrawSec, t) - s(CANNON.shutSec, CANNON.pushSec, t),
    swing: s(CANNON.withdrawSec, CANNON.swingSec, t) - s(CANNON.regripSec, CANNON.shutSec, t),
  };
}

/** Whole-gun offset from rest. Degrees and metres, in the gun's parent (rig) space. */
export interface CannonPose { pitch: number; yaw: number; roll: number; dx: number; dy: number; dz: number }
const REST: CannonPose = { pitch: 0, yaw: 0, roll: 0, dx: 0, dy: 0, dz: 0 };
// The breech is the end nearest the camera, so the gun turns and rolls to show
// its rear face while the plug is open. Tuned by eye on the runtime captures.
const OPEN: CannonPose = { pitch: 10, yaw: 28, roll: -18, dx: 0.030, dy: -0.020, dz: -0.045 };
const KEYS: readonly ({ t: number } & CannonPose)[] = [
  { t: 0, ...REST },
  { t: CANNON.reachSec, pitch: 4, yaw: 8, roll: -8, dx: 0.010, dy: -0.008, dz: -0.010 },
  { t: CANNON.swingSec, ...OPEN },
  { t: CANNON.regripSec, ...OPEN },
  { t: CANNON.lockSec, pitch: 3, yaw: 5, roll: -3, dx: 0.004, dy: 0.004, dz: -0.004 },
  { t: CANNON.reloadSec, ...REST },
];
export function cannonReloadPose(t: number): CannonPose {
  if (!Number.isFinite(t) || t <= 0) return { ...REST };
  for (let i = 1; i < KEYS.length; i++) {
    const a = KEYS[i - 1]!, b = KEYS[i]!;
    if (t <= b.t) {
      const u = cannonSmooth(a.t, b.t, t);
      const mix = (x: number, y: number) => x + (y - x) * u;
      return { pitch: mix(a.pitch, b.pitch), yaw: mix(a.yaw, b.yaw), roll: mix(a.roll, b.roll),
        dx: mix(a.dx, b.dx), dy: mix(a.dy, b.dy), dz: mix(a.dz, b.dz) };
    }
  }
  return { ...REST };
}
/** A big muzzle climb and shove back, settled to exactly zero at fireLeadSec. */
export function cannonRecoil(t: number): CannonPose {
  if (!Number.isFinite(t) || t < 0 || t >= CANNON.fireLeadSec) return { ...REST };
  const k = cannonSmooth(0, 0.04, t) * (1 - cannonSmooth(0.04, CANNON.fireLeadSec, t));
  return { pitch: 14 * k, yaw: 0, roll: 2.5 * k, dx: 0, dy: -0.012 * k, dz: 0.085 * k };
}

export interface CannonCartridge {
  seated: boolean;
  /** How far the extractor has backed the round/case out along the bore. */
  extractM: number;
  carry: number | null;
  insert: number | null;
  /** Displacement from the fully extracted centre in the bore's out/side/up basis. */
  eject: { out: number; side: number; up: number; spin: number } | null;
}
export function cannonCartridge(t: number, spent: boolean): CannonCartridge {
  const length = spent ? CANNON.caseLengthM : CANNON.roundLengthM;
  const extractM = cannonSmooth(CANNON.swingSec, CANNON.ejectSec, t) * length;
  const dt = t - CANNON.ejectSec;
  return {
    seated: t < CANNON.ejectSec || t >= CANNON.seatSec,
    extractM,
    carry: t >= CANNON.fetchSec && t < CANNON.stageSec ? cannonSmooth(CANNON.fetchSec, CANNON.stageSec, t) : null,
    insert: t >= CANNON.stageSec && t < CANNON.seatSec ? cannonSmooth(CANNON.stageSec, CANNON.seatSec, t) : null,
    // Out of the breech, hard to the side and up: the breech is beside the face.
    eject: dt >= 0 && dt < 0.52 ? { out: dt * 0.55, side: dt * 0.9, up: dt * 1.7 - 3.4 * dt * dt, spin: dt * 11 } : null,
  };
}

export type CannonV3 = readonly [number, number, number];
export function cannonMix(a: CannonV3, b: CannonV3, u: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}
/** Support-hand path. `handle` is the LIVE handle position, so between two
 *  handle keys the hand rides the twisting, swinging plug exactly. */
export function cannonSupportHand(t: number, fore: CannonV3, handle: CannonV3, stage: CannonV3, seat: CannonV3): CannonV3 {
  if (!Number.isFinite(t) || t <= 0) return fore;
  const fetch: CannonV3 = [fore[0] - 0.06, fore[1] - 0.22, fore[2] + 0.12];
  const keys: readonly { t: number; p: CannonV3 }[] = [
    { t: 0, p: fore },
    { t: CANNON.reachSec, p: handle }, { t: CANNON.swingSec, p: handle },
    { t: CANNON.fetchSec, p: fetch },
    { t: CANNON.stageSec, p: stage }, { t: CANNON.seatSec, p: seat },
    { t: CANNON.regripSec, p: handle }, { t: CANNON.lockSec, p: handle },
    { t: CANNON.reloadSec, p: fore },
  ];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]!, b = keys[i]!;
    if (t <= b.t) {
      if (a.p === b.p) return a.p;
      return cannonMix(a.p, b.p, cannonSmooth(a.t, b.t, t));
    }
  }
  return fore;
}
```

- [ ] **Step 4: Run the tests to see them pass**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts`
Expected: PASS, all tests. If the beat-order test misses `'ready'` at the end, raise its loop count; 400 × 5 ms = 2.0 s is longer than 0.30 + 1.55.

- [ ] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-hand-cannon.ts src/lab/sdf-zombie/webgpu/game-hand-cannon.test.ts
git commit -m "feat(cannon): pure screw-breech timing for the hand cannon"
```

---

## Task 2: The slot, wired to nothing yet

Adds `'cannon'` everywhere a slot is listed. Nothing loads it yet, so `ownsSlot` returns false and `selectSlot('cannon')` is refused.

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-weapon-slots.ts:28-58`
- Modify: `src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts:36-40`
- Modify: `src/lab/sdf-zombie/webgpu/aim-style.ts:25-34`
- Modify: `src/lab/sdf-zombie/webgpu/game-loop.ts:164-172`
- Modify: `src/lab/sdf-zombie/webgpu/game-hud.ts:20-38`

- [ ] **Step 1: Update the slot test first**

In `game-weapon-slots.test.ts`, next to `expect(slotForKey('Digit8')).toBe('melter');` add:

```ts
    expect(slotForKey('Digit9')).toBe('cannon');
```

and change the order assertion to:

```ts
    expect(WEAPON_SLOTS).toEqual(['flail', 'shotgun', 'dynamite', 'launcher', 'flare', 'rod', 'axe', 'melter', 'cannon']);
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts`
Expected: FAIL on `Digit9` (got `null`) and on the order.

- [ ] **Step 3: Add the slot**

In `game-weapon-slots.ts`:
- Add to the `WeaponSlot` doc comment: `` *  `cannon` is the two-handed single-shot hand cannon (game-hand-cannon-view.ts, 2026-11-22): one slug, then a screw-breech reload. ``
- `export type WeaponSlot = 'flail' | 'shotgun' | 'dynamite' | 'launcher' | 'flare' | 'rod' | 'axe' | 'melter' | 'cannon';`
- `export const WEAPON_SLOTS: readonly WeaponSlot[] = ['flail', 'shotgun', 'dynamite', 'launcher', 'flare', 'rod', 'axe', 'melter', 'cannon'];` and add `, 9 → cannon` to its comment.
- In `SLOT_BY_KEY` add `Digit9: 'cannon',` after `Digit8: 'melter',`.

In `aim-style.ts`, add `cannon: 'free',` after `melter: 'free',`.

In `game-loop.ts` `ownsSlot`, add as the first line of the body, under the launcher's:

```ts
  if (slot === 'cannon') return ctx.weapon.cannon !== null;
```

(`ctx.weapon.cannon` arrives in Step 4.)

In `game-hud.ts`, replace the melter branch's fallback so the chain reads:

```ts
                : S.live === 'melter'
                  ? '8 MELTER (click to melt)'
                  : S.live === 'cannon'
                    ? '9 HAND CANNON (R cycles the breech)'
                    : '2 GRAPESHOT';
```

- [ ] **Step 4: Add the state field with a placeholder type**

The view does not exist yet, so give the field its interface now. Create the interface at the top of the future view file:

```ts
// src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts
// Slot 9, the hand cannon: applies game-hand-cannon.ts timing to hand-cannon.glb's nodes.
export interface HandCannonView {
  onMouseDown(button: number): boolean;
  consumeEdge(): void;
  tick(dt: number): void;
  updateRig(): void;
  fire(): boolean;
  reload(): boolean;
  debug(): Record<string, unknown>;
}
```

In `game-state-weapon.ts`:
- Import: `import type { HandCannonView } from './game-hand-cannon-view';` next to the `LauncherView` import.
- Under the `launcher: LauncherView | null;` field add:

```ts
  /** Slot 9, the hand cannon (game-hand-cannon-view.ts): loaded in the test arena or with ?cannon=1. */
  cannon: HandCannonView | null;
```

- Under `launcher: null,` in the initial state add `cannon: null,`.

- [ ] **Step 5: Typecheck; fix every other exhaustive slot table**

Run: `npm run typecheck`
Expected: PASS. If an error says a `Record<WeaponSlot, …>` is missing `cannon`, add `cannon` with the same value as that table's `launcher` entry, and re-run until it passes.

- [ ] **Step 6: Run the touched tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts src/lab/sdf-zombie/webgpu/game-state-weapon.test.ts src/lab/sdf-zombie/webgpu/aim-style.test.ts`
Expected: PASS. Leave out any of those three test files that doesn't exist (check with `ls`). Then `npm test -- game-context-coverage`. Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-weapon-slots.ts src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts \
  src/lab/sdf-zombie/webgpu/aim-style.ts src/lab/sdf-zombie/webgpu/game-loop.ts src/lab/sdf-zombie/webgpu/game-hud.ts \
  src/lab/sdf-zombie/webgpu/game-state-weapon.ts src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts
git commit -m "feat(cannon): slot 9 for the hand cannon (not loaded yet)"
```

---

## Task 3: The model (Blender script)

**Files:**
- Create: `scripts/model_hand_cannon.py`
- Create (generated): `public/assets/lab/hand-cannon.glb`, `assets-source/weapons/hand-cannon.blend`, `docs/dev-notes/2026-11-22-hand-cannon/{model-gate.json,model-threequarter.png,model-profile.png,model-open.png}`

The script follows `scripts/model_grenade_launcher.py`. Its helpers are copied verbatim, not imported, because that file must not change.

- [ ] **Step 1: Start the script with the header, materials and the copied helpers**

Create `scripts/model_hand_cannon.py` with this header:

```python
# Original hand cannon: a two-handed single-shot with a screw breech.
# Metres, muzzle -Y, Blender Z-up. Animation is driven by game-hand-cannon.ts.
# Run: /Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/model_hand_cannon.py
import bpy, bmesh, math, json
from mathutils import Vector
from pathlib import Path
ROOT_DIR = Path(__file__).resolve().parent.parent
OUT = ROOT_DIR / 'public/assets/lab/hand-cannon.glb'
NOTES = ROOT_DIR / 'docs/dev-notes/2026-11-22-hand-cannon'
BLEND = ROOT_DIR / 'assets-source/weapons/hand-cannon.blend'
NOTES.mkdir(parents=True, exist_ok=True)
BLEND.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
col=bpy.data.collections.new('Cannon'); bpy.context.scene.collection.children.link(col)
def material(name, color, metal, rough):
    m=bpy.data.materials.new(name); m.use_nodes=True
    p=m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value=(*color,1)
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    return m
# Shinier and less blacked-out than the launcher (the shorty's direction).
MATS={
 'Steel': material('Cannon_Steel',(0.20,0.22,0.24),0.9,0.28),
 'Edge': material('Cannon_WornSteel',(0.36,0.37,0.38),0.92,0.26),
 'Brass': material('Cannon_Brass',(0.55,0.37,0.13),0.85,0.34),
 'Wood': material('Cannon_Walnut',(0.24,0.09,0.03),0,0.48),
 'Bore': material('Cannon_Bore',(0.009,0.012,0.014),0.15,0.88),
 'Case': material('Cannon_Case',(0.58,0.38,0.12),0.82,0.34),
 'Round': material('Cannon_Slug',(0.30,0.30,0.32),0.7,0.42),
}
```

Then copy **lines 49–209 of `scripts/model_grenade_launcher.py` verbatim**: `autosmooth`, `put`, `box`, `cyl`, `tube`, `outline_normals`, `loft`, `sweep_path`, `empty`, `attach`, `mesh`, `line`. Copy them unchanged. They read the module globals `col`, `MATS` and (at call time) `frame`. `line()` defaults to `mat='Brass'`, which exists above. Check the copied range starts with `def autosmooth` and ends with the last line of `def line`:

Run: `sed -n '49p;209,210p' scripts/model_grenade_launcher.py`
Expected: line 49 is `def autosmooth(obj, deg=38.0):`, line 210 is `root=empty('LauncherRoot')` or blank. If the line numbers moved, copy from `def autosmooth` up to (not including) `root=empty('LauncherRoot')`.

- [ ] **Step 2: Add the geometry and the node contract**

Append:

```python
# --- Layout (Blender coords). The chamber mouth is at y=BREECH; the plug sits behind it.
AXIS=.040; BREECH=0.0; MUZZLE=-.330
BORE_R=.0155; BARREL_R=.030; RING_R=.034; RING_LEN=.016   # thread ring = how far the plug must back out
PLUG_R=.0235; PLUG_LEN=.034; WITHDRAW=.018; SWING=math.radians(100)
HINGE_X=.040                                              # model +X: screen-left, the support hand's side
ROUND_ORIGIN=.039                                         # == CANNON.roundOriginM
CASE_R=.0145; CASE_LEN=.062; SLUG_LEN=.016               # round length .078 == CANNON.roundLengthM
assert WITHDRAW > RING_LEN, 'the plug must clear the thread ring before it swings'
X90=(math.pi/2,0,0)                                       # cylinder local Z -> bore axis (Y)

root=empty('CannonRoot')
frame=empty('Frame',parent=root)
barrel=empty('Barrel',parent=frame)                       # static; a contract node for future recoil work
# Hollow barrel, open at both ends, dark matte bore.
mesh('barrel_tube',tube(BARREL_R,BORE_R,.300,48),'Steel',(0,-.170,AXIS),X90,barrel,bevel=.002,mat_inner='Bore')
mesh('muzzle_crown',tube(BARREL_R+.003,BORE_R,.012,48),'Edge',(0,MUZZLE+.006,AXIS),X90,barrel,bevel=.002,mat_inner='Bore')
mesh('top_rib',box(.016,.300,.010),'Steel',(0,-.170,AXIS+BARREL_R+.003),parent=barrel,bevel=.002)
mesh('front_sight',box(.006,.014,.014),'Brass',(0,MUZZLE+.020,AXIS+BARREL_R+.012),parent=barrel,bevel=.001)
# Chamber and thread ring: hollow, so the round and the open breech read.
mesh('chamber',tube(RING_R,BORE_R,.040,48),'Steel',(0,BREECH-.020,AXIS),X90,frame,bevel=.002,mat_inner='Bore')
mesh('thread_ring',tube(RING_R,PLUG_R+.0005,RING_LEN,48),'Edge',(0,BREECH+RING_LEN/2,AXIS),X90,frame,bevel=.0015,mat_inner='Bore')
# Receiver slab under the chamber, slab-sided with rounded edges (bevel, never subsurf).
mesh('receiver',box(.050,.100,.034),'Steel',(0,-.005,AXIS-.040),parent=frame,bevel=.005)
mesh('hinge_rail',box(.010,.060,.008),'Edge',(HINGE_X,.022,AXIS-.036),parent=frame,bevel=.002)
# Slanted pistol grip (bottom further back) and a stubby fore-grip for the support hand.
mesh('grip',box(.032,.044,.115),'Wood',(0,.052,-.030),(math.radians(18),0,0),frame,bevel=.007)
mesh('fore_grip',box(.030,.034,.085),'Wood',(0,-.200,-.008),parent=frame,bevel=.007)
mesh('fore_band',tube(BARREL_R+.004,BARREL_R,.020,48),'Edge',(0,-.200,AXIS),X90,frame,bevel=.0015)
guard=[(.030,-.012),(.026,-.040),(.012,-.052),(-.020,-.052),(-.036,-.040),(-.036,-.012)]
mesh('trigger_guard',sweep_path(guard,.012,.005,closed=False),'Steel',bevel=.001)
trigger=empty('Trigger',(0,.005,-.018),frame)
mesh('trigger_blade',sweep_path([(.000,-.020),(-.002,-.032),(.003,-.042)],.006,.004,closed=False),'Edge',parent=trigger,bevel=.0006)
# Hammer below and behind the plug, clear of its swing.
hammer=empty('Hammer',(0,.030,AXIS-.034),frame)
mesh('hammer_body',box(.012,.020,.030),'Steel',(0,.036,AXIS-.030),parent=hammer,bevel=.003)
mesh('hammer_spur',box(.020,.016,.006),'Edge',(0,.048,AXIS-.016),parent=hammer,bevel=.002)
# Breech carrier: origin ON the hinge pin, level with the shut plug's centre.
# It slides back WITHDRAW along the bore, then swings about its vertical pin.
carrier=empty('BreechCarrier',(HINGE_X,BREECH+PLUG_LEN/2,AXIS),root)
mesh('hinge_knuckle',cyl(.007,.060,24),'Edge',(HINGE_X,BREECH+PLUG_LEN/2,AXIS),parent=carrier,bevel=.001)
mesh('carrier_arm',box(.044,.020,.008),'Steel',(HINGE_X/2,BREECH+PLUG_LEN/2,AXIS+PLUG_R+.005),parent=carrier,bevel=.002)
# The plug: origin on the bore axis at its own centre. It twists about the bore.
plug=empty('BreechPlug',(0,BREECH+PLUG_LEN/2,AXIS),carrier)
mesh('plug_body',cyl(PLUG_R,PLUG_LEN,48),'Steel',(0,BREECH+PLUG_LEN/2,AXIS),X90,plug,bevel=.002)
for k in range(3):   # interrupted-thread sectors, 120 degrees apart
    a=k*2*math.pi/3
    mesh('thread_sector',box(.010,PLUG_LEN*.8,.003),'Edge',
         (PLUG_R*math.cos(a),BREECH+PLUG_LEN/2,AXIS+PLUG_R*math.sin(a)),(0,-a+math.pi/2,0),plug,bevel=.0006)
mesh('firing_pin',cyl(.003,.004,16),'Brass',(0,BREECH+PLUG_LEN+.001,AXIS),X90,plug,bevel=.0004)
# Handle: a lever from the plug's rear face out to model +X and down, with a ball knob.
# Rotating about Y by +25 deg tips the lever's +X end DOWN, onto the knob below.
mesh('handle_lever',box(.040,.008,.008),'Steel',(.018,BREECH+PLUG_LEN+.005,AXIS-.008),(0,math.radians(25),0),plug,bevel=.002)
mesh('handle_knob',cyl(.008,.014,24),'Brass',(.036,BREECH+PLUG_LEN+.005,AXIS-.017),X90,plug,bevel=.003)
handle=empty('Handle',(.036,BREECH+PLUG_LEN+.005,AXIS-.017),plug)
# Chamber round: brass case + steel slug. Its origin sits ROUND_ORIGIN forward of the chamber mouth.
roundnode=empty('Round',(0,BREECH-ROUND_ORIGIN,AXIS),frame)
mesh('case',cyl(CASE_R,CASE_LEN,40),'Case',(0,BREECH-CASE_LEN/2,AXIS),X90,roundnode)
mesh('case_rim',cyl(CASE_R+.002,.003,40),'Brass',(0,BREECH-.0015,AXIS),X90,roundnode,bevel=.0004)
mesh('projectile',cyl(CASE_R-.0005,SLUG_LEN,40),'Round',(0,BREECH-CASE_LEN-SLUG_LEN/2+.002,AXIS),X90,roundnode,bevel=.006)
for name,loc,parent in [('Muzzle',(0,MUZZLE,AXIS),barrel),('Breech',(0,BREECH,AXIS),frame),
                        ('Grip_Hand',(0,.058,-.040),frame),('Fore_Hand',(0,-.200,-.030),frame)]:
    empty(name,loc,parent)
```

- [ ] **Step 3: Add the export, the contract check, previews and the .blend**

Append:

```python
bpy.ops.object.select_all(action='DESELECT')
for o in col.objects: o.select_set(True)
bpy.context.view_layer.objects.active=root
bpy.ops.export_scene.gltf(filepath=str(OUT),export_format='GLB',use_selection=True,export_apply=True,export_yup=True)
required=['CannonRoot','Frame','Barrel','BreechCarrier','BreechPlug','Handle','Round','Hammer','Trigger',
          'Muzzle','Breech','Grip_Hand','Fore_Hand']
assert all(bpy.data.objects.get(n) for n in required)
assert bpy.data.objects['BreechPlug'].parent==carrier
assert bpy.data.objects['Handle'].parent==plug
assert bpy.data.objects['Round'].parent==frame
tris=sum(len(o.data.loop_triangles) for o in col.objects if o.type=='MESH' and not o.data.calc_loop_triangles())
assert tris < 32000, tris
report={'triangles':tris,'bytes':OUT.stat().st_size,'nodes':required,'bore_diameter_m':2*BORE_R,
        'length_m':round(.058-MUZZLE+.03,3),'withdraw_m':WITHDRAW,'swing_deg':100,'twist_deg':90}
(NOTES/'model-gate.json').write_text(json.dumps(report,indent=2)+'\n')
print('[cannon]',json.dumps(report))
scene=bpy.context.scene; scene.render.engine='CYCLES'; scene.cycles.samples=32
scene.render.resolution_x=1200; scene.render.resolution_y=800; scene.render.resolution_percentage=100
scene.world=bpy.data.worlds.new('StudioWorld'); scene.world.use_nodes=True
scene.world.node_tree.nodes['Background'].inputs[0].default_value=(.12,.15,.19,1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value=.5
scene.view_settings.view_transform='AgX'
def lamp(name,loc,energy,size,color):
    data=bpy.data.lights.new(name,'AREA'); data.energy=energy; data.shape='DISK'; data.size=size; data.color=color
    o=bpy.data.objects.new(name,data); scene.collection.objects.link(o); o.location=loc
    o.rotation_euler=(Vector((0,-.10,.02))-o.location).to_track_quat('-Z','Y').to_euler()
lamp('Key',(.35,-.28,.65),65,.75,(1,.87,.68))
lamp('Fill',(-.45,.10,.3),40,.65,(.62,.77,1))
lamp('Rim',(.08,.55,.45),60,.4,(1,.94,.82))
cam=bpy.data.objects.new('PreviewCamera',bpy.data.cameras.new('PreviewCamera')); scene.collection.objects.link(cam); scene.camera=cam
cam.data.type='ORTHO'; cam.data.ortho_scale=.55
rest_y=carrier.location.y
for name,eye,target in [('model-threequarter',(.55,.40,.30),(0,-.10,.01)),
                        ('model-profile',(.70,-.10,.06),(0,-.10,.01)),
                        ('model-open',(.30,.45,.28),(0,-.02,.03))]:
    opened = name=='model-open'
    # Same motions, same signs as the view: back WITHDRAW along +Y (rear), swing -SWING about Z, twist about Y.
    carrier.location.y = rest_y + (WITHDRAW if opened else 0)
    carrier.rotation_euler.z = -SWING if opened else 0
    plug.rotation_euler.y = -math.pi/2 if opened else 0
    cam.location=eye; cam.rotation_euler=(Vector(target)-cam.location).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath=str(NOTES/(name+'.png')); bpy.ops.render.render(write_still=True)
carrier.location.y=rest_y; carrier.rotation_euler.z=0; plug.rotation_euler.y=0
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND))
```

- [ ] **Step 4: Run it**

Run: `/Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/model_hand_cannon.py 2>&1 | grep -E "\[cannon\]|Error|Traceback|AssertionError"`
Expected: one `[cannon] {"triangles": …}` line, no `Error`/`Traceback`. `ls -la public/assets/lab/hand-cannon.glb` shows the file.

- [ ] **Step 5: Look at the three previews yourself**

Open `docs/dev-notes/2026-11-22-hand-cannon/model-threequarter.png`, `model-profile.png` and `model-open.png` with the Read tool. Check:
- **profile:** muzzle to the left, a slanted grip at the rear, a fore-grip under the barrel, a hammer below the plug.
- **open:** the plug sits beside the breech, swung out toward model +X and **rearward** (not into the barrel). The chamber mouth is visible and the round's brass rim is in it.

If the open plug intersects the frame or the thread ring, raise `HINGE_X` by 0.004 at a time and re-run Step 4. If it swings forward into the barrel, the swing sign is wrong: change `carrier.rotation_euler.z = -SWING` to `+SWING` here **and** note in `notes.md` that Task 4's `carrier.rotation.y` sign flips too.

Optional (owner has the Blender MCP connected): open `assets-source/weapons/hand-cannon.blend` in Blender to inspect it interactively. Make any change in the script, never only in the .blend, so the model stays reproducible.

- [ ] **Step 6: Commit**

`assets-source/` may be gitignored; check with `git check-ignore -v assets-source/weapons/hand-cannon.blend`, and only `git add` it if it is not ignored.

```bash
git add scripts/model_hand_cannon.py public/assets/lab/hand-cannon.glb docs/dev-notes/2026-11-22-hand-cannon
git commit -m "feat(cannon): scripted Blender model with a twist-and-swing screw breech"
```

---

## Task 4: The view

**Files:**
- Modify (replace the stub from Task 2): `src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts`

- [ ] **Step 1: Write the whole view**

Replace the file's contents with:

```ts
// src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts
//
// Slot 9, the hand cannon: applies game-hand-cannon.ts timing to
// hand-cannon.glb's nodes (scripts/model_hand_cannon.py). Built on
// game-launcher-view.ts's skeleton — cloned goblin arms, live locators, a
// rig-space carried round and ejected case, the ragged flash sprite — with its
// own action: the support hand twists the screw breech, backs it out and swings
// it aside, and every accepted shot launches a slug.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { aimArm } from './game-arms';
import { SHOULDER_L_VIEW, SHOULDER_R_VIEW, BEND_L_VIEW, BEND_R_VIEW, aimDir, convergedDir } from './game-weapon-rig';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { loopBlocksInput } from './game-loop';
import { flashPixels } from './flash-sprite';
import { spawnSlug } from './game-weapon';
import { eyeOf } from './game-player';
import {
  CANNON, makeCannonState, fireCannon, reloadCannon, stepCannon, cannonBeat, cannonReady,
  cannonBreech, cannonReloadPose, cannonRecoil, cannonSmooth, cannonCartridge, cannonSupportHand,
  type CannonV3,
} from './game-hand-cannon';

export interface HandCannonView {
  onMouseDown(button: number): boolean;
  consumeEdge(): void;
  tick(dt: number): void;
  updateRig(): void;
  fire(): boolean;
  reload(): boolean;
  debug(): Record<string, unknown>;
}

export async function createHandCannonView(ctx: GameContext): Promise<HandCannonView> {
  const gltf = await new GLTFLoader().loadAsync('/assets/lab/hand-cannon.glb');
  const rig = new THREE.Group(); rig.name = 'cannon-rig';
  const gun = new THREE.Group(); gun.name = 'hand-cannon'; gun.add(gltf.scene);
  rig.add(gun); ctx.weapon.aimRig!.add(rig);
  const need = (name: string): THREE.Object3D => {
    const node = gltf.scene.getObjectByName(name);
    if (!node) throw new Error(`[cannon] hand-cannon.glb missing ${name}`);
    return node;
  };
  const carrier = need('BreechCarrier'), plug = need('BreechPlug'), handle = need('Handle');
  const round = need('Round'), hammer = need('Hammer'), trigger = need('Trigger');
  const breech = need('Breech'), muzzle = need('Muzzle');
  const fore = need('Fore_Hand'), grip = need('Grip_Hand');
  const roundRestZ = round.position.z, carrierRestZ = carrier.position.z;
  const env = ctx.weapon.gunMaterials[0]?.envMap ?? null;
  gltf.scene.traverse(o => {
    const mat = (o as THREE.Mesh).material;
    for (const m of Array.isArray(mat) ? mat : mat ? [mat] : []) {
      const std = m as THREE.MeshStandardMaterial;
      if (std.isMeshStandardMaterial) { std.envMap = env; std.envMapIntensity = .85; std.needsUpdate = true; }
    }
  });
  if (!ctx.weapon.arms) throw new Error('[cannon] accepted goblin arms unavailable');
  const left = ctx.weapon.arms.left.clone(true), right = ctx.weapon.arms.right.clone(true);
  left.userData = {}; right.userData = {};
  left.name = 'cannon-hand-support'; right.name = 'cannon-hand-grip';
  rig.add(left, right);
  const fresh = round.clone(true), ejected = round.clone(true);
  fresh.name = 'cannon-carried-round'; ejected.name = 'cannon-ejected-case';
  rig.add(fresh, ejected);
  let state = makeCannonState();
  let pending = false;
  let lastShot: { origin: Vec3; dir: Vec3; aim: Vec3 } | null = null;
  const rest = new THREE.Vector3(0.030, -0.120, -0.30);
  const p = new THREE.Vector3(), b = new THREE.Vector3(), m = new THREE.Vector3(), mw = new THREE.Vector3();
  const out = new THREE.Vector3(), side = new THREE.Vector3();
  const handFore = new THREE.Vector3(), handGrip = new THREE.Vector3(), handHandle = new THREE.Vector3();
  const stage = new THREE.Vector3(), seat = new THREE.Vector3(), stagedRound = new THREE.Vector3();
  const q = new THREE.Quaternion(), parentQ = new THREE.Quaternion(), heldQ = new THREE.Quaternion();
  const shoulder = new THREE.Vector3(), hint = new THREE.Vector3(), rigInv = new THREE.Matrix4();
  const tuple = (v: THREE.Vector3): CannonV3 => [v.x, v.y, v.z];
  const locate = (node: THREE.Object3D, target: THREE.Vector3): THREE.Vector3 => rig.worldToLocal(node.getWorldPosition(target));
  const slugTip = (r: THREE.Object3D, spent: boolean) => {
    r.traverse(o => { if (o.name === 'projectile') o.visible = !spent; });
  };
  // Bigger flash than the launcher's: the cannon is loud. No light (pipeline re-key trap).
  const tex = new THREE.DataTexture(flashPixels(64, 91), 64, 64, THREE.RGBAFormat); tex.needsUpdate = true;
  const flashMat = new THREE.MeshBasicMaterial({ map: tex, color: 0xffd29b, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const flash = new THREE.Mesh(new THREE.PlaneGeometry(.24, .24), flashMat);
  flash.name = 'cannon-muzzle-flash'; flash.renderOrder = 999; rig.add(flash);
  if (ctx.boot.deferredApi) {
    for (const node of [gun, left, right, fresh, ejected]) ctx.boot.deferredApi.router.register(node, 'mesh', 'level-only');
  }

  function pose(): void {
    const t = state.reloadAge;
    const rp = cannonReloadPose(t), rc = cannonRecoil(state.fireAge), br = cannonBreech(t);
    gun.position.set(rest.x + rp.dx, rest.y + rp.dy + rc.dy, rest.z + rp.dz + rc.dz);
    gun.rotation.set(THREE.MathUtils.degToRad(2 + rp.pitch + rc.pitch), Math.PI + THREE.MathUtils.degToRad(rp.yaw),
      THREE.MathUtils.degToRad(-4 + rp.roll + rc.roll));
    // glTF axes (plan "Coordinate conventions"): rear along the bore is −Z; the hinge pin is Y; the bore is Z.
    carrier.position.z = carrierRestZ - br.withdraw * CANNON.withdrawM;
    carrier.rotation.y = -br.swing * CANNON.swingRad;
    plug.rotation.z = br.twist * CANNON.twistRad;
    hammer.rotation.x = state.spent ? .70 * (t === Infinity ? cannonSmooth(0, .03, state.fireAge) : 1 - cannonSmooth(CANNON.pushSec, CANNON.lockSec, t)) : 0;
    trigger.rotation.x = .22 * (1 - cannonSmooth(.08, .20, state.fireAge));
    round.position.z = roundRestZ;
    rig.updateMatrixWorld(true);
    locate(breech, b); locate(muzzle, m);
    out.copy(b).sub(m).normalize();
    side.set(1, 0, 0).applyQuaternion(gun.quaternion).normalize();
    locate(fore, handFore); handFore.y -= .016;
    locate(grip, handGrip); handGrip.y -= .014;
    locate(handle, handHandle); handHandle.y -= .012;
    stagedRound.copy(b).addScaledVector(out, CANNON.roundLengthM - CANNON.roundOriginM + CANNON.stageGapM);
    stage.copy(stagedRound).addScaledVector(side, .030); stage.y -= .022;
    seat.copy(b).addScaledVector(out, .015).addScaledVector(side, .030); seat.y -= .022;
    p.fromArray(cannonSupportHand(t, tuple(handFore), tuple(handHandle), tuple(stage), tuple(seat)));
    left.position.copy(p); right.position.copy(handGrip);
    rigInv.copy(rig.matrixWorld).invert();
    const aim = (arm: THREE.Group, sh: THREE.Vector3, bend: THREE.Vector3) => {
      shoulder.copy(sh); ctx.weapon.viewModelAnchor.localToWorld(shoulder); rig.worldToLocal(shoulder);
      hint.copy(bend).transformDirection(ctx.weapon.viewModelAnchor.matrixWorld).transformDirection(rigInv);
      aimArm(arm, shoulder, hint);
    };
    aim(left, SHOULDER_L_VIEW, BEND_L_VIEW); aim(right, SHOULDER_R_VIEW, BEND_R_VIEW);
    fresh.visible = false; ejected.visible = false;
    slugTip(round, state.spent);
    const c = cannonCartridge(t, state.spent);
    if (t !== Infinity) {
      round.visible = c.seated || c.insert !== null;
      if (t < CANNON.ejectSec) round.position.z = roundRestZ - c.extractM;
      else if (c.insert !== null) round.position.z = roundRestZ - (1 - c.insert) * (CANNON.roundLengthM + CANNON.stageGapM);
      if (t >= CANNON.stageSec) slugTip(round, false);
      round.getWorldQuaternion(q); rig.getWorldQuaternion(parentQ); q.premultiply(parentQ.invert());
      if (c.eject) {
        const length = state.spent ? CANNON.caseLengthM : CANNON.roundLengthM;
        ejected.visible = true; slugTip(ejected, state.spent);
        ejected.position.copy(b).addScaledVector(out, length - CANNON.roundOriginM + c.eject.out).addScaledVector(side, c.eject.side);
        ejected.position.y += c.eject.up;
        ejected.quaternion.setFromAxisAngle(side, c.eject.spin).multiply(q);
      }
      if (c.carry !== null) {
        fresh.visible = true; slugTip(fresh, false);
        fresh.position.copy(left.position).add(stagedRound).sub(stage);
        heldQ.setFromAxisAngle(side, -.65).multiply(q);
        fresh.quaternion.copy(heldQ).slerp(q, c.carry);
      }
    } else { round.visible = true; }
    flash.position.copy(m).addScaledVector(out, -.030);
    flash.visible = state.fireAge < .08;
    flashMat.opacity = flash.visible ? Math.exp(-40 * state.fireAge) : 0;
    flash.rotation.z = state.shots * 2.399;
  }
  function fire(): boolean {
    if (loopBlocksInput(ctx) || ctx.weapon.slotState.live !== 'cannon' || !slotReady(ctx.weapon.slotState)) return false;
    const next = fireCannon(state);
    if (next === state) return false;
    // The slug leaves from where the muzzle IS, before the recoil pose moves it.
    rig.updateMatrixWorld(true);
    muzzle.getWorldPosition(mw);
    const origin: Vec3 = [mw.x, mw.y, mw.z];
    const dir = convergedDir(ctx, origin), aimed = aimDir(ctx);
    ctx.weapon.pellets.push(spawnSlug(origin, dir, { eye: eyeOf(ctx.player.player), dir: aimed }));
    lastShot = { origin, dir, aim: aimed };
    state = next;
    ctx.weapon.recoilPitch += 0.040;
    ctx.weapon.shotAlert = true;
    ctx.telemetry.telemetry.event('cannon-shot', { shots: state.shots });
    pose();
    return true;
  }
  function reload(): boolean {
    if (loopBlocksInput(ctx) || ctx.weapon.slotState.live !== 'cannon' || !slotReady(ctx.weapon.slotState)) return false;
    const next = reloadCannon(state);
    if (next === state) return false;
    state = next; pose(); return true;
  }
  function updateRig(): void {
    const lower = slotLowerAmount(ctx.weapon.slotState, 'cannon');
    rig.position.set(0, -.42 * lower, .06 * lower);
    rig.rotation.set(THREE.MathUtils.degToRad(38) * lower, 0, 0);
    rig.visible = lower < .999;
    if (rig.visible) pose();
  }
  updateRig();
  return {
    onMouseDown(button) {
      if (ctx.weapon.slotState.live !== 'cannon') return false;
      if (button === 0) pending = true;
      return true;
    },
    consumeEdge() { if (pending) { pending = false; fire(); } },
    tick(dt) { state = stepCannon(state, dt * ctx.weapon.reloadSpeed); },
    updateRig, fire, reload,
    debug: () => ({ ...state, timing: { ...CANNON }, ready: cannonReady(state), beat: cannonBeat(state),
      breech: cannonBreech(state.reloadAge), carrierYawRad: carrier.rotation.y, plugTwistRad: plug.rotation.z,
      carrierBackM: carrierRestZ - carrier.position.z, visible: rig.visible, flash: flash.visible,
      carriedRound: fresh.visible, ejectedCase: ejected.visible, lastShot,
      left: left.position.toArray(), handle: handHandle.toArray(), handleDistanceM: left.position.distanceTo(handHandle),
      fore: handFore.toArray(), foreDistanceM: left.position.distanceTo(handFore), right: right.position.toArray() }),
  };
}
```

Check the imports resolve before going on: `grep -n "export function aimDir\|export function convergedDir" src/lab/sdf-zombie/webgpu/game-weapon-rig.ts` (both exist) and `grep -n "export type Vec3" src/lab/sdf-zombie/types.ts`. If `Vec3` lives elsewhere, import it from where `game-weapon.ts` imports it.

- [ ] **Step 2: Typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts
git commit -m "feat(cannon): view drives the screw breech, the hands and the slug"
```

---

## Task 5: Load it and route input

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-main.ts` (the launcher load block after `makeWeaponSlotState(...)`, and the mouse-down router near `ctx.weapon.launcher?.onMouseDown`)
- Modify: `src/lab/sdf-zombie/webgpu/game-tick.ts:593`
- Modify: `src/lab/sdf-zombie/webgpu/game-player-input.ts:131-135, 182`
- Modify: `src/lab/sdf-zombie/webgpu/game-weapon-rig.ts:271-272`
- Modify: `src/lab/sdf-zombie/webgpu/game-seams-weapon-aim.ts:161`
- Modify: `src/lab/sdf-zombie/webgpu/game-seams-fire.ts:63-65`

- [ ] **Step 1: Load it**

In `game-main.ts`, add the import beside `createLauncherView`'s:

```ts
import { createHandCannonView } from './game-hand-cannon-view';
```

Directly after the launcher's load block (the `{ const q = new URLSearchParams(location.search); … }` block), add:

```ts
  // Slot 9, the hand cannon: loaded in the test arena (key 9) and with ?cannon=1, which also starts with it in hand.
  {
    const q = new URLSearchParams(location.search);
    const startOnCannon = q.get('cannon') === '1';
    if (startOnCannon || q.get('level') === 'arena') {
      ctx.weapon.cannon = await createHandCannonView(ctx);
      if (startOnCannon) ctx.weapon.slotState = makeWeaponSlotState('cannon');
      ctx.weapon.cannon.updateRig();
    }
  }
```

In the mouse-down handler, under `if (ctx.weapon.launcher?.onMouseDown(e.button)) return;`, add:

```ts
    // SLOT 9 (the hand cannon): acts only while it is the live slot.
    if (ctx.weapon.cannon?.onMouseDown(e.button)) return;
```

- [ ] **Step 2: Tick, holster travel, input**

`game-tick.ts`, under `ctx.weapon.launcher?.tick(reloadDt);`:

```ts
  ctx.weapon.cannon?.tick(reloadDt);     // its cycle is mostly the reload (bullet time reloadScale)
```

`game-weapon-rig.ts` `stepWeaponSlots`, under `ctx.weapon.launcher?.updateRig();`:

```ts
  // Slot 9: the hand cannon (game-hand-cannon-view.ts).
  ctx.weapon.cannon?.updateRig();
```

`game-player-input.ts`: change the R branch to

```ts
  if (pressed('KeyR')) {
    if (ctx.weapon.slotState.live === 'launcher') ctx.weapon.launcher?.reload();
    else if (ctx.weapon.slotState.live === 'cannon') ctx.weapon.cannon?.reload();
    else if (ctx.weapon.slotState.live === 'shotgun' && ctx.weapon.shells < MAGAZINE_CAPACITY && ctx.weapon.reloadAge > RELOAD.totalSec) startReload(ctx);
  }
```

and under `ctx.weapon.launcher?.consumeEdge();` add `ctx.weapon.cannon?.consumeEdge();`.

- [ ] **Step 3: Console seams**

`game-seams-weapon-aim.ts`, under the launcher refusal:

```ts
      if (slot === 'cannon' && !ctx.weapon.cannon) return { ok: false, reason: 'cannon-disabled:use-?cannon=1-or-?level=arena' };
```

`game-seams-fire.ts`, under `launcher: () => …`:

```ts
    fireCannon: () => ctx.weapon.cannon?.fire() ?? false,
    reloadCannon: () => ctx.weapon.cannon?.reload() ?? false,
    cannon: () => ctx.weapon.cannon?.debug() ?? null,
```

- [ ] **Step 4: Typecheck and the changed tests**

Run: `npm run typecheck && npm run test:changed`
Expected: both PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-main.ts src/lab/sdf-zombie/webgpu/game-tick.ts \
  src/lab/sdf-zombie/webgpu/game-player-input.ts src/lab/sdf-zombie/webgpu/game-weapon-rig.ts \
  src/lab/sdf-zombie/webgpu/game-seams-weapon-aim.ts src/lab/sdf-zombie/webgpu/game-seams-fire.ts
git commit -m "feat(cannon): load in the arena and with ?cannon=1; key 9, R, console seams"
```

---

## Task 6: Runtime gate and captures

**Files:**
- Create: `scripts/sdf-game-cannon-gate.mjs`, `scripts/sdf-game-cannon-gate.sh`
- Create (generated): `docs/dev-notes/2026-11-22-hand-cannon/runtime/*.png`, `gate.json`

- [ ] **Step 1: The shell wrapper**

```bash
#!/usr/bin/env bash
# scripts/sdf-game-cannon-gate.sh
set -euo pipefail
export LAB_VITE_PORT="${LAB_VITE_PORT:-5296}"
export LAB_CDP_PORT="${LAB_CDP_PORT:-9296}"
export GAME_OUT="${GAME_OUT:-docs/dev-notes/2026-11-22-hand-cannon/runtime}"
. "$(dirname "$0")/lab-servers.sh"
trap lab_servers_down EXIT
lab_servers_up
node scripts/sdf-game-cannon-gate.mjs "$LAB_VITE_PORT" "$LAB_CDP_PORT"
```

Run: `chmod +x scripts/sdf-game-cannon-gate.sh`

- [ ] **Step 2: The driver**

Create `scripts/sdf-game-cannon-gate.mjs`. Copy lines 1–80 of `scripts/sdf-game-launcher-gate.mjs` verbatim (the CDP tab, `evaluate`, `withTimeout`, `shot`, `Page.enable`, metrics override). Then change only these values in the copy:
- the header comment: `// Hand cannon FPV cycle/visual gate. Own tab, bounded CDP, warm-ready required.`
- `VITE` default `5296`, `CDP` default `9296`, `OUT` default `'docs/dev-notes/2026-11-22-hand-cannon/runtime'`.

Replace everything from `const url = …` to the end with:

```js
const url = `http://localhost:${VITE}/sdf-game.html?level=arena&spawn=zombie&cannon=1&god&seed=20261122`;
console.log(`game ${url}`);
await send('Page.navigate', { url });
await waitForLoader(evaluate, { timeoutSec: 300, settleMs: 500 });
const warm = await evaluate('window.__warmGate');
if (warm?.phase !== 'ready') fail(`warm gate ${JSON.stringify(warm)}`);
for (const panel of ['woundPanel','gooPanel','vhsPanel','lightLayersPanel','dynamitePanel','shutterPanel']) await evaluate(`__sdfGame.${panel}?.(false)`);
await evaluate('__sdfGame.setLoopRunning(false)');
await evaluate('__sdfGame.freeze(true); __sdfGame.setLightClockFrozen?.(true)');
await evaluate('__sdfGame.step(2, 1/60)');
if (!(await evaluate('__sdfGame.cannon()?.ready'))) fail('cannon not loaded/ready');
const timing = await evaluate('__sdfGame.cannon().timing');
const report = { width: W, height: H, timing, warm, warmDone: await evaluate('__sdfGame.warmDone()'), errors: [], samples: [] };
async function sample(name) {
  const d = await evaluate('__sdfGame.cannon()');
  report.samples.push({ name, ...d });
  await shot(name);
  return d;
}
await sample('fpv-idle');
// Off-centre reticle: a slug that used the camera forward would pass this unnoticed.
await evaluate('__sdfGame.setAimPoint(0.35, -0.25)');
await evaluate('__sdfGame.step(2, 1/60)');
const before = (await evaluate('__sdfGame.projectiles()')).length;
if (!(await evaluate('__sdfGame.fireCannon()'))) fail('first fire refused');
if (await evaluate('__sdfGame.fireCannon()')) fail('second fire accepted before the breech cycled');
const after = (await evaluate('__sdfGame.projectiles()')).length;
if (after !== before + 1) fail(`expected one slug, projectiles ${before} -> ${after}`);
const shotInfo = (await evaluate('__sdfGame.cannon()')).lastShot;
const dot = shotInfo.dir[0]*shotInfo.aim[0] + shotInfo.dir[1]*shotInfo.aim[1] + shotInfo.dir[2]*shotInfo.aim[2];
if (!(dot > 0.98)) fail(`slug left ${Math.acos(Math.min(1, dot)) * 180 / Math.PI} deg off the reticle`);
report.shot = { ...shotInfo, dot };
await evaluate('__sdfGame.step(3, .015)');
const kick = await sample('fpv-fire-045');
if (!kick.flash || kick.loaded || kick.shots !== 1) fail('fire envelope/chamber wrong');
let elapsed = .045;
const beats = [['reach',.14],['twist',.26],['withdraw',.36],['swing',.52],['eject',.66],['carry',.90],['insert',1.04],['regrip',1.16],['shut',1.28],['lock',1.44],['settled',1.60]];
for (const [name, reloadAge] of beats) {
  const target = timing.fireLeadSec + reloadAge;
  const dt = target - elapsed;
  const n = Math.ceil(dt / (1/60));
  await evaluate(`__sdfGame.step(${n},${dt/n})`);
  elapsed = target;
  const d = await sample(`fpv-${name}`);
  const close = (a, b) => Math.abs(a - b) < 0.02;
  if (name === 'twist' && !close(d.plugTwistRad, timing.twistRad)) fail(`plug not twisted at twistSec: ${d.plugTwistRad}`);
  if (name === 'withdraw' && !close(d.carrierBackM, timing.withdrawM)) fail(`plug not backed out at withdrawSec: ${d.carrierBackM}`);
  if (name === 'swing' && !close(Math.abs(d.carrierYawRad), timing.swingRad)) fail(`plug not swung at swingSec: ${d.carrierYawRad}`);
  if ((name === 'twist' || name === 'swing' || name === 'shut') && !(d.handleDistanceM < 0.005)) fail(`support hand off the handle at ${name}: ${d.handleDistanceM}`);
  if (name === 'eject' && !d.ejectedCase) fail('spent case absent');
  if (name === 'carry' && !d.carriedRound) fail('fresh round absent');
  if (name !== 'settled' && d.ready) fail(`ready mid-reload at ${name}`);
  if (name === 'settled' && (!d.ready || d.carrierYawRad !== 0 || d.plugTwistRad !== 0 || d.carrierBackM !== 0)) fail('did not return shut, locked and loaded');
}
if (!(await evaluate('__sdfGame.reloadCannon()'))) fail('manual reload refused');
await evaluate(`__sdfGame.step(${Math.ceil((timing.reloadSec + .15)*60)}, 1/60)`);
if (!(await evaluate('__sdfGame.cannon().ready'))) fail('manual reload failed');
if (!(await evaluate('__sdfGame.selectSlot("shotgun").ok'))) fail('shotgun switch refused');
await evaluate('__sdfGame.step(30, 1/60)');
if (await evaluate('__sdfGame.fireCannon()')) fail('holstered cannon fired');
if (await evaluate('__sdfGame.cannon().visible')) fail('cannon still visible when holstered');
await evaluate('__sdfGame.selectSlot("cannon"); __sdfGame.step(30,1/60)');
if (!(await evaluate('__sdfGame.cannon().visible'))) fail('cannon failed to raise');
report.errors = consoleEvents.filter(e => e.type === 'error' || e.type === 'exception');
report.gpu = await evaluate('__sdfGame.gpuDiagnostics()');
if (report.errors.length) fail(`console errors: ${JSON.stringify(report.errors.slice(-3))}`);
if (report.gpu?.lost) fail('GPU device lost');
writeFileSync(`${OUT}/gate.json`, JSON.stringify(report, null, 2) + '\n');
console.log(`PASS: ${shotCount} images; shot/aim/breech/reload/switch gates green; drawOnce ${report.warmDone?.phases?.drawOnce?.toFixed(1)} ms`);
ws.close(); process.exit(0);
```

Remove the now-unused `rmSync` from the copied `node:fs` import if lint complains.

- [ ] **Step 3: Run the gate**

Run: `scripts/sdf-game-cannon-gate.sh` (run it in the background; boot takes a few minutes)
Expected: `PASS: 13 images; …`. On a failure, read its message. Signs and tuning are the likely culprits (`swing` compares `Math.abs`, so a flipped sign still passes there; the images show which way it went).

- [ ] **Step 4: Look at every runtime image yourself**

Read `fpv-idle.png`, `fpv-fire-045.png`, `fpv-twist.png`, `fpv-swing.png`, `fpv-eject.png`, `fpv-carry.png`, `fpv-insert.png`, `fpv-shut.png`, `fpv-settled.png` from `docs/dev-notes/2026-11-22-hand-cannon/runtime/`. Check, and fix by tuning `OPEN`/`KEYS` in `game-hand-cannon.ts` or the hand offsets in the view:
- **idle:** both hands on the gun (grip and fore-grip), the gun lower-right, the muzzle into the screen.
- **twist/swing:** the support hand is on the knob. The plug swings toward **screen-left** and **away from the camera**, never into the lens. The chamber mouth is visible at swing.
- **eject:** the case is in frame and clear of the frame and the camera.
- **carry/insert:** the round comes up from below, enters along the bore, and isn't hidden by the hand.

If the plug swings toward the camera or into the barrel, flip the sign of `carrier.rotation.y` in the view and re-run. Measure one visual claim with a number: the screen-space distance (px) between the plug and the chamber mouth at `fpv-swing`, which should be ≥ 40 px at 800×600 so the opening reads. Get it from `__sdfGame.cannon()` positions projected with the camera, or by cropping the image.

- [ ] **Step 5: Notes and commit**

Write `docs/dev-notes/2026-11-22-hand-cannon/notes.md` with: what was built, the gate result line, the drawOnce number, the swing-gap number, any sign flips made, and open tuning calls for the owner.

```bash
git add scripts/sdf-game-cannon-gate.mjs scripts/sdf-game-cannon-gate.sh docs/dev-notes/2026-11-22-hand-cannon
git commit -m "test(cannon): runtime gate: slug on the reticle, breech beats, reload, holster"
```

---

## Task 7: Status

**Files:**
- Modify: `docs/tasks/combat-and-gore.md` (top of the newest-first list)
- Modify: `TASKS.md` (the "in flight" section)

- [ ] **Step 1: Add the entry**

At the top of `docs/tasks/combat-and-gore.md`'s dated list add:

```markdown
## Hand cannon (slot 9) — 2026-11-22

- [x] **Two-handed single-shot hand cannon** with a twist-and-swing screw breech; fires the slug. Pure timing
  `game-hand-cannon.ts`, view `game-hand-cannon-view.ts`, model `scripts/model_hand_cannon.py` →
  `public/assets/lab/hand-cannon.glb`. Loads in `?level=arena` (key 9) or `?cannon=1` (starts in hand).
  Gate: `scripts/sdf-game-cannon-gate.sh`. [Spec](../superpowers/specs/2026-11-22-hand-cannon-design.md),
  [notes](../dev-notes/2026-11-22-hand-cannon/notes.md).
- [ ] Owner playtest: reload timings, the open-breech pose, the flash size.
- [ ] Make it the starting weapon once the owner is happy with it.
```

In `TASKS.md`'s in-flight list add one line: `- Hand cannon (slot 9, screw breech, slug): built, awaiting owner playtest — [combat-and-gore](docs/tasks/combat-and-gore.md).`

- [ ] **Step 2: Commit**

```bash
git add docs/tasks/combat-and-gore.md TASKS.md
git commit -m "docs(tasks): hand cannon status"
```
