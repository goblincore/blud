# The chainsaw, milestone 1 (the saw in hand) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** a chainsaw in weapon slot 9 that the player can select, rev by holding fire, and push into a body; it reports what the bar touches, and wounds nothing yet.

**Spec:** `docs/superpowers/specs/2026-12-06-chainsaw-design.md`, sections 2 and 3. Read it first.

Milestones 2 (the saw wound), 3 (limb and neck cut-through) and 4 (the torso) each get their own plan once the one before has landed.

**Architecture:**
- **Pure modules** hold the logic: `saw-pose.ts` (the rev state and the view pose) and `saw-contact.ts` (what the bar touches).
- **The renderer harness** `game-chainsaw.ts` draws the saw on the aim rig with both goblin hands, steps the pure state, and calls the existing straight melee trace (`traceMeleeHitFrom`).
- **The model** is built by a Blender script, `scripts/model_chainsaw.py`, as the flail's is.
- **No WGSL changes.**

**Tech stack:** TypeScript, three.js WebGPU, Vitest, Blender 4 (headless, `/opt/homebrew/bin/blender`), headless-Chrome capture scripts (`scripts/*.mjs`).

**Differences from the spec, on purpose:**
- **The pull-in moves to milestone 2.** It needs a bite that does something, and a look at the player's collision step.
- **The seams go in `game-seams-fire.ts`** beside the rod's and the axe's, not in a new `game-seams-chainsaw.ts`.
- **The body's normal map waits for the owner's look at the shape** (Task 7). The chain's scrolling texture is in this plan.

## Rules for every task

- **Port-ready by construction.** Release is a Rust + wgpu port.
  - Game logic goes in a **pure, renderer-free module with its own tests**: no `three` import, plain data in and out. The renderer-facing module only reads that logic's output and writes objects.
  - State lives on `ctx` (`GameContext` slices) or inside a feature module, never as new `main()` bindings (`npx vitest run scripts/game-context-coverage.test.ts`).
  - Keep the simulation deterministic (sim-time clocks, no wall clock, no `Math.random` in logic). Seams take and return plain data.
- **Worktree hygiene:**
  - Work ONLY in your worktree. Never `git stash`. `node_modules` is symlinked; do not reinstall.
  - **Targeted tests only** (`npx vitest run <paths>`), plus `npm run typecheck`. Never run the full suite locally: CI runs it on every push.
- **Capture:**
  - **Headless capture only.** Capture scripts need `window.__warmGate.phase === 'ready'`.
  - Servers come from `scripts/lab-servers.sh`. It needs **bash**, not zsh. Don't pipe `lab_servers_up`.
  - Use ports 5247/9247. **Never use or stop a server you did not start** (the owner runs several).
- **Prove visual claims with a number** (clipped share, mean luma, pixel positions) and look at the images yourself.
- **Free aim is on by default:** any ray from the weapon uses the injected `aimDir()`, never the camera forward.
- **Bullet time:** weapon timers take the tick's `fireDt`, which the tick already scales.
- **Clean up:** kill anything you start outside a capture script in the same step.
- **Commits:** extracted Blood assets are dev placeholders, never commit them. Commit messages end with a blank line, then `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## Existing code you will use (read these first)

- **`src/lab/sdf-zombie/webgpu/game-axe.ts`:** the harness to follow. Note the `armed()` gate, the blur and pointer-lock resets, the PMREM room env, `createViewmodelLights`, `loadGoblinArms` + `seatOnBar` + `aimArm`, `updateRig()`'s holster travel, and `dispose()`.
- **`src/lab/sdf-zombie/webgpu/game-axe.test.ts`:** the stub `ctx` and stub actor (`stubActor`, `fixture`) the harness test below copies.
- **`src/lab/sdf-zombie/webgpu/game-hit-trace.ts`:** `traceMeleeHitFrom(ctx, origin, dir, reach)` returns `{ actorId, hit }` (`actorId` is -1 and `hit` null on a miss). It ignores level geometry.
- **`src/lab/sdf-zombie/webgpu/game-weapon-rig.ts`:** `aimDir(ctx)`, `SHOULDER_L_VIEW`, `SHOULDER_R_VIEW`, `BEND_L_VIEW`, `BEND_R_VIEW`.
- **`src/lab/sdf-zombie/webgpu/game-arms.ts`:** `GoblinArms { left, right }`; `seatOnBar(arm, barPoint, barAxis, thumbSign, aim)` (right hand `+1`, left hand `-1`).
- **`src/lab/sdf-zombie/webgpu/game-flail.ts` lines ~400-445:** how a GLB replaces a primitive stand-in, with `need(name)` for the node contract.
- **`scripts/model_flail.py`:** the Blender script pattern (factory-empty scene, export, re-import, node and triangle checks).
- **`scripts/axe-gate.mjs`:** the gate to copy helpers from.

## File structure

| File | Responsibility |
| --- | --- |
| `src/lab/sdf-zombie/webgpu/game-weapon-slots.ts` (modify) | The `'chainsaw'` slot on `Digit9` |
| `src/lab/sdf-zombie/webgpu/aim-style.ts`, `game-loop.ts`, `game-hud.ts` (modify) | Aim style, ownership, HUD line |
| `src/lab/sdf-zombie/webgpu/saw-pose.ts` (create) | Rev state, phases, view pose, chain speed. Pure |
| `src/lab/sdf-zombie/webgpu/saw-contact.ts` (create) | The bar's contact with a body. Pure |
| `scripts/model_chainsaw.py` (create) | Builds `public/assets/lab/chainsaw.glb` |
| `src/lab/sdf-zombie/webgpu/game-chainsaw.ts` (create) | The harness: model, hands, input, tick, debug |
| `game-state-weapon.ts`, `game-main.ts`, `game-tick.ts`, `game-weapon-rig.ts`, `mouse-button.ts`, `game-seams-fire.ts` (modify) | Wiring |
| `scripts/chainsaw-gate.mjs` (create) | The headless gate |

---

## Task 1: Weapon slot 9

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-weapon-slots.ts`
- Modify: `src/lab/sdf-zombie/webgpu/aim-style.ts`
- Modify: `src/lab/sdf-zombie/webgpu/game-loop.ts` (`ownsSlot`)
- Modify: `src/lab/sdf-zombie/webgpu/game-hud.ts`
- Test: `src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts`

- [ ] **Step 1: Change the slot tests**

In `game-weapon-slots.test.ts`, replace the body of `it('maps 1 through 8 and nothing else', ...)` and rename it:

```ts
  it('maps 1 through 9 and nothing else', () => {
    expect(slotForKey('Digit1')).toBe('flail');
    expect(slotForKey('Digit2')).toBe('shotgun');
    expect(slotForKey('Digit3')).toBe('dynamite');
    expect(slotForKey('Digit4')).toBe('launcher');
    expect(slotForKey('Digit5')).toBe('flare');
    expect(slotForKey('Digit6')).toBe('rod');
    expect(slotForKey('Digit7')).toBe('axe');
    expect(slotForKey('Digit8')).toBe('melter');
    expect(slotForKey('Digit9')).toBe('chainsaw');
    expect(slotForKey('Digit0')).toBeNull();
    expect(slotForKey('KeyE')).toBeNull();
    expect(Object.keys(SLOT_BY_KEY)).toHaveLength(9);
    expect(WEAPON_SLOTS).toEqual(['flail', 'shotgun', 'dynamite', 'launcher', 'flare', 'rod', 'axe', 'melter', 'chainsaw']);
  });
```

After the `describe('axe (slot 7)', ...)` block add:

```ts
describe('chainsaw (slot 9)', () => {
  it('Digit9 selects the chainsaw, and it settles with every other slot holstered', () => {
    let s = requestSlot(makeWeaponSlotState(), 'chainsaw');
    s = run(s, WEAPON_SWITCH.lowerSec + WEAPON_SWITCH.raiseSec + STEP);
    expect(s.live).toBe('chainsaw');
    expect(slotReady(s)).toBe(true);
    expect(slotLowerAmount(s, 'chainsaw')).toBe(0);
    for (const w of WEAPON_SLOTS) if (w !== 'chainsaw') expect(slotLowerAmount(s, w)).toBe(1);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts`
Expected: FAIL (`slotForKey('Digit9')` is null; `'chainsaw'` is not a `WeaponSlot`).

- [ ] **Step 3: Add the slot**

In `game-weapon-slots.ts`:

```ts
// in the WeaponSlot doc comment, add:
//  `chainsaw` is the hold-to-grind saw (game-chainsaw.ts, 2026-12-06): hold fire to rev and push the bar out at the
//  reticle.
export type WeaponSlot = 'flail' | 'shotgun' | 'dynamite' | 'launcher' | 'flare' | 'rod' | 'axe' | 'melter' | 'chainsaw';

export const WEAPON_SLOTS: readonly WeaponSlot[] = ['flail', 'shotgun', 'dynamite', 'launcher', 'flare', 'rod', 'axe', 'melter', 'chainsaw'];
```

and add `Digit9: 'chainsaw',` as the last entry of `SLOT_BY_KEY`. Update the "Slot order" comment to end `8 → melter, 9 → chainsaw`.

In `aim-style.ts`, add `chainsaw: 'free',` after `melter: 'free',` in `SLOT_AIM_STYLE`.

In `game-loop.ts` `ownsSlot`, change the return line to:

```ts
  return !rt || slot === 'flare' || slot === 'rod' || slot === 'axe' || slot === 'melter' || slot === 'chainsaw' || rt.inventory.weapons.includes(item);
```

and its comment to "The flare, the rod, the axe, the melter and the chainsaw are dev harnesses: always."

In `game-hud.ts`, replace

```ts
                : S.live === 'melter'
                  ? '8 MELTER (click to melt)'
                  : '2 GRAPESHOT';
```

with

```ts
                : S.live === 'melter'
                  ? '8 MELTER (click to melt)'
                  : S.live === 'chainsaw'
                    ? '9 CHAINSAW (hold to cut)'
                    : '2 GRAPESHOT';
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts src/lab/sdf-zombie/webgpu/aim-style.test.ts`
Expected: PASS. (If `aim-style.test.ts` does not exist, run the first file alone.)

Run: `npm run typecheck`
Expected: no errors. (`SLOT_AIM_STYLE` is a `Record<WeaponSlot, ...>`, so a missed `chainsaw` entry fails here.)

- [ ] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-weapon-slots.ts src/lab/sdf-zombie/webgpu/game-weapon-slots.test.ts src/lab/sdf-zombie/webgpu/aim-style.ts src/lab/sdf-zombie/webgpu/game-loop.ts src/lab/sdf-zombie/webgpu/game-hud.ts
git commit -m "feat(chainsaw): weapon slot 9

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 2: The saw's state and pose (pure)

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/saw-pose.ts`
- Test: `src/lab/sdf-zombie/webgpu/saw-pose.test.ts`

The state is four numbers. `rev` is how far the saw is pushed out (0 at rest, 1 out). `bite` is a smoothed 0..1 of "the bar is in flesh". `through` is the seconds left of a kickback. `t` is the saw's own clock, for the shake.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lab/sdf-zombie/webgpu/saw-pose.test.ts
import { describe, expect, it } from 'vitest';
import { SAW_POSE, chainSpeed, makeSaw, sawPhase, sawPose, stepSaw, type SawState } from './saw-pose';

const DT = 1 / 120;
const run = (s: SawState, input: { held: boolean; biting: boolean; through?: boolean }, sec: number): SawState => {
  for (let i = 0; i < Math.round(sec / DT); i++) s = stepSaw(s, input, DT);
  return s;
};
const dist = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('saw state', () => {
  it('starts idle at rest', () => {
    const s = makeSaw();
    expect(sawPhase(s)).toBe('idle');
    expect(s.rev).toBe(0);
  });

  it('revs up to 1 in revUpSec while held, and back to 0 in revDownSec once released', () => {
    let s = run(makeSaw(), { held: true, biting: false }, SAW_POSE.revUpSec / 2);
    expect(s.rev).toBeGreaterThan(0.4);
    expect(s.rev).toBeLessThan(0.6);
    expect(sawPhase(s)).toBe('rev');
    s = run(s, { held: true, biting: false }, SAW_POSE.revUpSec);
    expect(s.rev).toBe(1);
    s = run(s, { held: false, biting: false }, SAW_POSE.revDownSec + DT);
    expect(s.rev).toBe(0);
    expect(sawPhase(s)).toBe('idle');
  });

  it('bites only while held and in contact, and the bite eases in and out', () => {
    let s = run(makeSaw(), { held: true, biting: false }, 0.3);
    expect(sawPhase(s)).toBe('rev');
    s = stepSaw(s, { held: true, biting: true }, DT);
    expect(s.bite).toBeGreaterThan(0);
    expect(s.bite).toBeLessThan(1);
    s = run(s, { held: true, biting: true }, 0.4);
    expect(s.bite).toBeCloseTo(1, 2);
    expect(sawPhase(s)).toBe('bite');
    s = run(s, { held: false, biting: true }, 0.4);
    expect(s.bite).toBeCloseTo(0, 2);
  });

  it('a through event starts a kickback that lasts throughSec and outranks the bite', () => {
    let s = run(makeSaw(), { held: true, biting: true }, 0.4);
    s = stepSaw(s, { held: true, biting: true, through: true }, DT);
    expect(sawPhase(s)).toBe('through');
    s = run(s, { held: true, biting: true }, SAW_POSE.throughSec + DT);
    expect(sawPhase(s)).toBe('bite');
  });

  it('is the same after the same steps (no wall clock, no random)', () => {
    const a = run(makeSaw(), { held: true, biting: true }, 0.5);
    const b = run(makeSaw(), { held: true, biting: true }, 0.5);
    expect(a).toEqual(b);
    expect(sawPose(a)).toEqual(sawPose(b));
  });

  it('a slower dt (bullet time) takes proportionally longer to rev', () => {
    let s = makeSaw();
    for (let i = 0; i < Math.round(SAW_POSE.revUpSec / DT); i++) s = stepSaw(s, { held: true, biting: false }, DT * 0.35);
    expect(s.rev).toBeCloseTo(0.35, 1);
  });
});

describe('saw pose', () => {
  it('rests near SAW_POSE.rest and reaches SAW_POSE.out when revved', () => {
    expect(dist(sawPose(makeSaw()).grip, SAW_POSE.rest.grip)).toBeLessThan(SAW_POSE.idleAmp * 2);
    const out = run(makeSaw(), { held: true, biting: false }, 0.5);
    expect(dist(sawPose(out).grip, SAW_POSE.out.grip)).toBeLessThan(SAW_POSE.revAmp * 2);
    // Pushed out: farther forward (more negative view z) and rolled toward flat.
    expect(sawPose(out).grip[2]).toBeLessThan(sawPose(makeSaw()).grip[2]);
    expect(Math.abs(sawPose(out).rot[2])).toBeGreaterThan(1.2);
  });

  it('shakes harder while biting than while revving, and harder revving than idle', () => {
    const spread = (s0: SawState, input: { held: boolean; biting: boolean }) => {
      let s = s0, lo = Infinity, hi = -Infinity;
      for (let i = 0; i < 120; i++) { s = stepSaw(s, input, DT); const y = sawPose(s).grip[1]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
      return hi - lo;
    };
    const idle = spread(makeSaw(), { held: false, biting: false });
    const rev = spread(run(makeSaw(), { held: true, biting: false }, 0.5), { held: true, biting: false });
    const bite = spread(run(makeSaw(), { held: true, biting: true }, 0.5), { held: true, biting: true });
    expect(idle).toBeGreaterThan(0);
    expect(rev).toBeGreaterThan(idle);
    expect(bite).toBeGreaterThan(rev * 1.5);
  });

  it('the kickback pulls the saw back toward the eye', () => {
    const biting = run(makeSaw(), { held: true, biting: true }, 0.4);
    const kicked = stepSaw(stepSaw(biting, { held: true, biting: true, through: true }, DT), { held: true, biting: true }, SAW_POSE.throughSec * 0.2);
    expect(sawPose(kicked).grip[2]).toBeGreaterThan(SAW_POSE.out.grip[2] + SAW_POSE.kick * 0.3);
  });
});

describe('chain speed', () => {
  it('idles slow, runs fast at full rev, and bogs down a little in flesh', () => {
    const idle = chainSpeed(makeSaw());
    const full = chainSpeed(run(makeSaw(), { held: true, biting: false }, 0.5));
    const bite = chainSpeed(run(makeSaw(), { held: true, biting: true }, 0.5));
    expect(idle).toBeCloseTo(SAW_POSE.chainIdle, 5);
    expect(full).toBeCloseTo(SAW_POSE.chainFull, 5);
    expect(bite).toBeLessThan(full);
    expect(bite).toBeGreaterThan(full * 0.5);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/saw-pose.test.ts`
Expected: FAIL, "Cannot find module './saw-pose'".

- [ ] **Step 3: Write the module**

```ts
// src/lab/sdf-zombie/webgpu/saw-pose.ts
//
// THE CHAINSAW'S STATE AND POSE (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Pure: no three,
// no wall clock, no random. game-chainsaw.ts steps it on the tick's fireDt (so bullet time slows it) and poses the
// model from sawPose.
//
// Hold fire: `rev` runs 0 -> 1 and the saw goes from its rest carry to pushed out along the aim, rolled flat (the bar
// is a vertical plate at rest; a saw held still cuts level, so pushed out the plate lies near level). In flesh `bite`
// eases to 1 and the shake grows. A cut going through (milestone 3 raises it) kicks the saw back for throughSec.
import type { Vec3 } from '../types';

export type SawPhase = 'idle' | 'rev' | 'bite' | 'through';

export const SAW_POSE = {
  /** View-space carry at rest and pushed out: the rear grip's position (m; -z is forward) and XYZ Euler (rad). */
  rest: { grip: [0.13, -0.27, -0.30] as Vec3, rot: [0.16, -0.30, 0.10] as Vec3 },
  out: { grip: [0.06, -0.21, -0.46] as Vec3, rot: [0.03, -0.05, 1.40] as Vec3 },
  /** Seconds from rest to out while held, and back once released. */
  revUpSec: 0.18,
  revDownSec: 0.30,
  /** The bite's ease time constant (s). */
  biteTau: 0.05,
  /** Engine shake: frequency (Hz) and amplitude (m) at idle and at full rev; the extra amplitude (m) and roll (rad) in flesh. */
  idleHz: 11, idleAmp: 0.0016,
  revHz: 23, revAmp: 0.0032,
  biteAmp: 0.009, biteRot: 0.035,
  /** A cut going through: seconds of kickback, how far back (m) and how far the nose drops (rad). */
  throughSec: 0.35, kick: 0.07, lurch: 0.10,
  /** Chain speed (m/s) at idle and at full rev, and the share lost in flesh. */
  chainIdle: 1.5, chainFull: 14, chainBog: 0.25,
} as const;

export interface SawState {
  /** 0 at rest .. 1 pushed out. */
  rev: number;
  /** 0 .. 1: the bar is in flesh (eased). */
  bite: number;
  /** Seconds of kickback left. */
  through: number;
  /** The saw's own clock (s), for the shake. */
  t: number;
}

export interface SawInput { held: boolean; biting: boolean; through?: boolean }

export function makeSaw(): SawState {
  return { rev: 0, bite: 0, through: 0, t: 0 };
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

export function stepSaw(s: SawState, input: SawInput, dt: number): SawState {
  const rev = clamp01(s.rev + (input.held ? dt / SAW_POSE.revUpSec : -dt / SAW_POSE.revDownSec));
  const target = input.held && input.biting ? 1 : 0;
  const bite = s.bite + (target - s.bite) * (1 - Math.exp(-dt / SAW_POSE.biteTau));
  const through = input.through ? SAW_POSE.throughSec : Math.max(0, s.through - dt);
  return { rev, bite, through, t: s.t + dt };
}

export function sawPhase(s: SawState): SawPhase {
  if (s.through > 0) return 'through';
  if (s.bite > 0.5) return 'bite';
  return s.rev > 0 ? 'rev' : 'idle';
}

const smooth = (x: number) => x * x * (3 - 2 * x);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** The rear grip's view-space position and XYZ Euler. */
export function sawPose(s: SawState): { grip: Vec3; rot: Vec3 } {
  const k = smooth(s.rev);
  const grip: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    grip[i] = mix(SAW_POSE.rest.grip[i], SAW_POSE.out.grip[i], k);
    rot[i] = mix(SAW_POSE.rest.rot[i], SAW_POSE.out.rot[i], k);
  }
  // The engine's shake: two sines at unrelated rates per axis, so it never loops visibly.
  const hz = mix(SAW_POSE.idleHz, SAW_POSE.revHz, s.rev);
  const amp = mix(SAW_POSE.idleAmp, SAW_POSE.revAmp, s.rev) + SAW_POSE.biteAmp * s.bite;
  const w = 2 * Math.PI * hz * s.t;
  grip[0] += amp * 0.6 * Math.sin(w * 1.31 + 1.7);
  grip[1] += amp * Math.sin(w);
  grip[2] += amp * 0.4 * Math.sin(w * 0.77 + 0.4);
  rot[2] += SAW_POSE.biteRot * s.bite * Math.sin(w * 1.13 + 2.1);
  // The kickback: sharp at the start, eased out.
  if (s.through > 0) {
    const u = s.through / SAW_POSE.throughSec;
    const e = u * u;
    grip[2] += SAW_POSE.kick * e;
    rot[0] -= SAW_POSE.lurch * e;
  }
  return { grip, rot };
}

/** The chain's speed along the bar (m/s). */
export function chainSpeed(s: SawState): number {
  return mix(SAW_POSE.chainIdle, SAW_POSE.chainFull, s.rev) * (1 - SAW_POSE.chainBog * s.bite);
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/saw-pose.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/saw-pose.ts src/lab/sdf-zombie/webgpu/saw-pose.test.ts
git commit -m "feat(chainsaw): the saw's rev state, pose and chain speed (pure)

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 3: The bar's contact (pure)

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/saw-contact.ts`
- Test: `src/lab/sdf-zombie/webgpu/saw-contact.test.ts`

The bar bites along the aim ray from the eye, within `SAW.reach`, and only once the saw is pushed out far enough. The cut plane's normal in this milestone is world up made perpendicular to the bar (a level cut); milestone 2 passes a fitted normal instead. The chain's direction at the contact lies in the cut plane, across the bar.

- [ ] **Step 1: Write the failing tests**

```ts
// src/lab/sdf-zombie/webgpu/saw-contact.test.ts
import { describe, expect, it } from 'vitest';
import { SAW, levelNormal, sawContact, type SawTrace } from './saw-contact';
import type { Vec3 } from '../types';

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const EYE: Vec3 = [0, 1.6, 0];
/** A wall of flesh at z = -d: the trace hits it when the ray reaches it within `reach`. */
const wallAt = (d: number, id = 7): SawTrace => (o, dir, reach) => {
  if (dir[2] >= 0) return { actorId: -1, hit: null };
  const t = (-d - o[2]) / dir[2];
  return t <= reach ? { actorId: id, hit: [o[0] + dir[0] * t, o[1] + dir[1] * t, o[2] + dir[2] * t] } : { actorId: -1, hit: null };
};

describe('sawContact', () => {
  it('reports the actor, the point, the bar and the distance', () => {
    const c = sawContact(EYE, [0, 0, -1], 1, wallAt(0.6));
    expect(c).not.toBeNull();
    expect(c!.actorId).toBe(7);
    expect(c!.point[2]).toBeCloseTo(-0.6, 6);
    expect(c!.bar).toEqual([0, 0, -1]);
    expect(c!.dist).toBeCloseTo(0.6, 6);
  });

  it('does not bite beyond SAW.reach', () => {
    expect(sawContact(EYE, [0, 0, -1], 1, wallAt(SAW.reach + 0.05))).toBeNull();
    expect(sawContact(EYE, [0, 0, -1], 1, wallAt(SAW.reach - 0.05))).not.toBeNull();
  });

  it('does not bite until the saw is pushed out past SAW.biteRev', () => {
    expect(sawContact(EYE, [0, 0, -1], SAW.biteRev - 0.01, wallAt(0.5))).toBeNull();
    expect(sawContact(EYE, [0, 0, -1], SAW.biteRev, wallAt(0.5))).not.toBeNull();
  });

  it('passes the eye, the aim and the reach to the trace', () => {
    const seen: { o: Vec3; d: Vec3; r: number }[] = [];
    const aim: Vec3 = [0.6, 0, -0.8];
    sawContact(EYE, aim, 1, (o, d, r) => { seen.push({ o, d, r }); return { actorId: -1, hit: null }; });
    expect(seen).toEqual([{ o: EYE, d: aim, r: SAW.reach }]);
  });

  it('the level normal is up, made perpendicular to a pitched bar', () => {
    expect(levelNormal([0, 0, -1])).toEqual([0, 1, 0]);
    const bar: Vec3 = [0, -0.6, -0.8];
    const n = levelNormal(bar);
    expect(len(n)).toBeCloseTo(1, 6);
    expect(dot(n, bar)).toBeCloseTo(0, 6);
    expect(n[1]).toBeGreaterThan(0);
  });

  it('a bar pointing straight up or down falls back to a normal across the view', () => {
    const n = levelNormal([0, -1, 0]);
    expect(len(n)).toBeCloseTo(1, 6);
    expect(dot(n, [0, -1, 0])).toBeCloseTo(0, 6);
  });

  it('the chain runs in the cut plane, across the bar, unit length', () => {
    const c = sawContact(EYE, [0, 0, -1], 1, wallAt(0.5))!;
    expect(len(c.chain)).toBeCloseTo(1, 6);
    expect(dot(c.chain, c.bar)).toBeCloseTo(0, 6);
    expect(dot(c.chain, c.normal)).toBeCloseTo(0, 6);
    // Level cut, looking down -z: the chain throws to the player's right (+x).
    expect(c.chain[0]).toBeCloseTo(1, 6);
  });

  it('takes a cut-plane normal from the caller (milestone 2), made perpendicular to the bar', () => {
    const c = sawContact(EYE, [0, 0, -1], 1, wallAt(0.5), [1, 0, -0.5])!;
    expect(dot(c.normal, c.bar)).toBeCloseTo(0, 6);
    expect(c.normal[0]).toBeCloseTo(1, 6);
  });
});
```

- [ ] **Step 2: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/saw-contact.test.ts`
Expected: FAIL, "Cannot find module './saw-contact'".

- [ ] **Step 3: Write the module**

```ts
// src/lab/sdf-zombie/webgpu/saw-contact.ts
//
// WHAT THE CHAINSAW'S BAR TOUCHES (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Pure. The bar
// bites along the aim ray from the eye (free aim: the caller passes game-weapon-rig aimDir, never the camera forward),
// within SAW.reach, once the saw is pushed out past SAW.biteRev (saw-pose.ts rev). The trace is injected: the game
// passes game-hit-trace.ts traceMeleeHitFrom, which ignores level geometry, as the rod's does.
import type { Vec3 } from '../types';

export const SAW = {
  /** The bar bites within this of the eye (m). */
  reach: 0.9,
  /** The saw must be pushed out this far (saw-pose.ts rev, 0..1) before it can bite. */
  biteRev: 0.6,
} as const;

export type SawTrace = (origin: Vec3, dir: Vec3, reach: number) => { actorId: number; hit: Vec3 | null };

export interface SawContact {
  actorId: number;
  /** World point on the skin. */
  point: Vec3;
  /** The bar's direction (world, unit): the aim. */
  bar: Vec3;
  /** The cut plane's normal (world, unit, perpendicular to the bar). */
  normal: Vec3;
  /** The chain's direction of travel at the contact (world, unit): in the cut plane, across the bar. Flesh is thrown this way. */
  chain: Vec3;
  /** Eye to point (m). */
  dist: number;
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
/** `v` with its component along unit `axis` removed, or null when nothing is left. */
function perp(v: Vec3, axis: Vec3): Vec3 | null {
  const k = dot(v, axis);
  const r: Vec3 = [v[0] - axis[0] * k, v[1] - axis[1] * k, v[2] - axis[2] * k];
  return Math.hypot(r[0], r[1], r[2]) > 1e-4 ? unit(r) : null;
}

/** The level cut's normal for a bar: world up made perpendicular to it. A vertical bar has no level plane: any normal across it. */
export function levelNormal(bar: Vec3): Vec3 {
  return perp([0, 1, 0], bar) ?? perp([1, 0, 0], bar) ?? [0, 0, 1];
}

/** The bar's contact with a body this tick, or null. `planeNormal` (milestone 2: the fitted cut plane) defaults to the level cut. */
export function sawContact(eye: Vec3, aim: Vec3, rev: number, trace: SawTrace, planeNormal?: Vec3): SawContact | null {
  if (rev < SAW.biteRev) return null;
  const h = trace(eye, aim, SAW.reach);
  if (h.actorId < 0 || !h.hit) return null;
  const normal = (planeNormal && perp(planeNormal, aim)) ?? levelNormal(aim);
  const chain = unit(cross(aim, normal));
  const dist = Math.hypot(h.hit[0] - eye[0], h.hit[1] - eye[1], h.hit[2] - eye[2]);
  return { actorId: h.actorId, point: h.hit, bar: aim, normal, chain, dist };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/saw-contact.test.ts`
Expected: PASS, 8 tests. If "the chain throws to the player's right" fails with x = -1, the cross product's order is wrong: it must be `cross(aim, normal)` (for aim -z and normal +y that is +x).

- [ ] **Step 5: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/saw-contact.ts src/lab/sdf-zombie/webgpu/saw-contact.test.ts
git commit -m "feat(chainsaw): the bar's contact with a body (pure)

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 4: The model

**Files:**
- Create: `scripts/model_chainsaw.py`
- Create (generated, committed): `public/assets/lab/chainsaw.glb`

**The node contract** (three.js space after export: +Y up, -Z forward, +X right; metres):

| Node | What | Where |
| --- | --- | --- |
| `Saw` | The body: engine block, both handles, the bar | Its origin is the centre of the rear grip |
| `Chain` | A ribbon looped round the bar's edge, U running along the loop (one U per 2 cm), V across it | Child of `Saw` |
| `GripRear` | Empty: where the right fist closes | The origin, on the rear grip, grip axis along X |
| `GripTop` | Empty: where the left fist closes | On the top handle, grip axis along X |
| `BarTip` | Empty: the bar's nose | Forward of the engine |

Materials, by name: `SawBody` (dull oxide red paint), `SawMetal` (the bar), `SawGrip` (black rubber), `SawChain`. Under 3000 triangles.

- [ ] **Step 1: Write the script**

```python
# scripts/model_chainsaw.py — the chainsaw (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3).
#
# A low-poly saw: an engine block with a pull-start drum, a rear handle with a trigger guard, a wrap-round top handle,
# a guide bar and a chain ribbon looped round the bar's edge. Exports public/assets/lab/chainsaw.glb with the nodes
# game-chainsaw.ts reads: Saw (origin = the rear grip's centre), Chain (child; U along the loop, one U per PITCH),
# GripRear, GripTop, BarTip (empties). Re-imports the GLB to assert the node contract and the triangle budget.
#
# Run:  blender -b --factory-startup -P scripts/model_chainsaw.py
# Metres. Blender space: +Y forward (the bar), +Z up, +X right. The glTF export turns it into +Y up, -Z forward.
import bpy, bmesh, math, os
from mathutils import Vector, Matrix

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_GLB = os.path.join(REPO_ROOT, "public", "assets", "lab", "chainsaw.glb")
REQUIRED = {"Saw", "Chain", "GripRear", "GripTop", "BarTip"}
MAX_TRIS = 3000
PITCH = 0.02          # metres of chain per unit of U

# Layout (Blender space, the rear grip's centre at the origin).
ENGINE_C = Vector((0.0, 0.17, 0.02));  ENGINE_S = Vector((0.11, 0.20, 0.15))
BAR_Y0 = 0.25;  BAR_LEN = 0.42;  BAR_H = 0.075;  BAR_T = 0.006;  BAR_Z = -0.005
CHAIN_W = 0.012;  CHAIN_OUT = 0.004
GRIP_TOP = Vector((0.0, 0.16, 0.135))
BAR_TIP = Vector((0.0, BAR_Y0 + BAR_LEN, BAR_Z))

bpy.ops.wm.read_factory_settings(use_empty=True)


def mat(name, color, metal, rough):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    return m


# Dark on purpose: the scene's lights are tuned for SDF shading and blow a mid-grey mesh out to white.
M_BODY = mat("SawBody", (0.16, 0.035, 0.02), 0.1, 0.55)
M_METAL = mat("SawMetal", (0.20, 0.20, 0.21), 0.9, 0.38)
M_GRIP = mat("SawGrip", (0.02, 0.02, 0.022), 0.0, 0.8)
M_CHAIN = mat("SawChain", (0.12, 0.12, 0.13), 0.85, 0.45)


def new_obj(name, bm, material, shade_smooth=False):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = shade_smooth
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def box(name, centre, size, material, bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES')
    bmesh.ops.translate(bm, vec=centre, verts=bm.verts)
    return new_obj(name, bm, material)


def cyl(name, a, b, radius, material, segments=10):
    """A capped cylinder from point a to point b."""
    a, b = Vector(a), Vector(b)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius, depth=(b - a).length)
    rot = Vector((0, 0, 1)).rotation_difference((b - a).normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation((a + b) / 2) @ rot, verts=bm.verts)
    return new_obj(name, bm, material, shade_smooth=True)


def stadium(y0, length, height, z, n_arc=8):
    """Points (y, z) round a stadium: straight top edge forward, round nose, straight bottom edge back, round heel."""
    r = height / 2
    ya, yb = y0 + r, y0 + length - r
    pts = [(ya, z + r), (yb, z + r)]
    for i in range(1, n_arc):
        t = math.pi / 2 - math.pi * i / n_arc
        pts.append((yb + r * math.cos(t), z + r * math.sin(t)))
    pts += [(yb, z - r), (ya, z - r)]
    for i in range(1, n_arc):
        t = -math.pi / 2 - math.pi * i / n_arc
        pts.append((ya + r * math.cos(t), z + r * math.sin(t)))
    return pts


parts = []
# The engine block, the pull-start drum on its left side, the exhaust on its right.
parts.append(box("engine", ENGINE_C, ENGINE_S, M_BODY, bevel=0.012))
parts.append(cyl("drum", (-0.058, 0.17, 0.03), (-0.072, 0.17, 0.03), 0.055, M_GRIP, 12))
parts.append(box("exhaust", Vector((0.062, 0.21, 0.0)), Vector((0.02, 0.07, 0.05)), M_METAL, bevel=0.004))
# The rear handle: the grip along X through the origin, two struts to the engine, a trigger guard under it.
parts.append(cyl("rear_grip", (-0.045, 0, 0), (0.045, 0, 0), 0.016, M_GRIP))
parts.append(box("rear_strut_l", Vector((-0.045, 0.04, 0.0)), Vector((0.014, 0.09, 0.03)), M_BODY))
parts.append(box("rear_strut_r", Vector((0.045, 0.04, 0.0)), Vector((0.014, 0.09, 0.03)), M_BODY))
parts.append(box("guard", Vector((0.0, 0.035, -0.045)), Vector((0.10, 0.10, 0.008)), M_BODY))
# The top handle: a bar across the top, on two posts.
parts.append(cyl("top_grip", GRIP_TOP + Vector((-0.07, 0, 0)), GRIP_TOP + Vector((0.07, 0, 0)), 0.013, M_GRIP))
parts.append(cyl("top_post_l", (-0.07, 0.16, 0.09), GRIP_TOP + Vector((-0.07, 0, 0)), 0.010, M_GRIP, 8))
parts.append(cyl("top_post_r", (0.07, 0.16, 0.09), GRIP_TOP + Vector((0.07, 0, 0)), 0.010, M_GRIP, 8))

# The guide bar: the stadium outline as a flat plate of thickness BAR_T (in X).
outline = stadium(BAR_Y0, BAR_LEN, BAR_H, BAR_Z)
bm = bmesh.new()
left = [bm.verts.new((-BAR_T / 2, y, z)) for (y, z) in outline]
right = [bm.verts.new((BAR_T / 2, y, z)) for (y, z) in outline]
bm.faces.new(left)
bm.faces.new(list(reversed(right)))
n = len(outline)
for i in range(n):
    j = (i + 1) % n
    bm.faces.new((left[i], left[j], right[j], right[i]))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
parts.append(new_obj("bar", bm, M_METAL))

# Join the body parts into Saw, with its origin at the world origin (the rear grip's centre).
for o in bpy.context.scene.collection.objects:
    o.select_set(False)
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
saw = bpy.context.view_layer.objects.active
saw.name = "Saw"
saw.data.name = "Saw"

# The chain: a ribbon CHAIN_OUT outside the bar's outline, CHAIN_W wide in X. U is the arc length / PITCH, so a
# repeating texture scrolled in U runs the chain round the bar; V is across the ribbon.
loop = stadium(BAR_Y0 - CHAIN_OUT, BAR_LEN + 2 * CHAIN_OUT, BAR_H + 2 * CHAIN_OUT, BAR_Z, n_arc=10)
arc = [0.0]
for i in range(1, len(loop) + 1):
    (y0, z0), (y1, z1) = loop[i - 1], loop[i % len(loop)]
    arc.append(arc[-1] + math.hypot(y1 - y0, z1 - z0))
# Stretch the loop's length to a whole number of pitches, so the texture meets itself at the seam.
u_total = max(1, round(arc[-1] / PITCH))
bm = bmesh.new()
uv = bm.loops.layers.uv.new("UVMap")
for i in range(len(loop)):
    j = (i + 1) % len(loop)
    (y0, z0), (y1, z1) = loop[i], loop[j]
    quad = [bm.verts.new((-CHAIN_W / 2, y0, z0)), bm.verts.new((-CHAIN_W / 2, y1, z1)),
            bm.verts.new((CHAIN_W / 2, y1, z1)), bm.verts.new((CHAIN_W / 2, y0, z0))]
    f = bm.faces.new(quad)
    u0, u1 = arc[i] / arc[-1] * u_total, arc[i + 1] / arc[-1] * u_total
    for lp, (u, v) in zip(f.loops, [(u0, 0), (u1, 0), (u1, 1), (u0, 1)]):
        lp[uv].uv = (u, v)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
chain = new_obj("Chain", bm, M_CHAIN)
chain.parent = saw


def empty(name, at):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.02
    e.location = at
    e.parent = saw
    bpy.context.scene.collection.objects.link(e)
    return e


empty("GripRear", Vector((0, 0, 0)))
empty("GripTop", GRIP_TOP)
empty("BarTip", BAR_TIP)

# --- Export + verify -------------------------------------------------------------
os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
bpy.ops.export_scene.gltf(filepath=OUT_GLB, export_format='GLB', export_apply=True, export_yup=True)
size = os.path.getsize(OUT_GLB)

before = set(bpy.data.objects)
bpy.ops.import_scene.gltf(filepath=OUT_GLB)
new = [o for o in bpy.data.objects if o not in before]
names = {o.name.split('.')[0] for o in new}
tris = 0
for o in new:
    if o.type == 'MESH':
        o.data.calc_loop_triangles()
        tris += len(o.data.loop_triangles)
missing = sorted(REQUIRED - names)
tip = next(o for o in new if o.name.split('.')[0] == "BarTip")
print(f"[chainsaw] exported {OUT_GLB} ({size} bytes, {tris} tris); nodes {sorted(names)}; chain U 0..{u_total}; "
      f"BarTip at {tuple(round(c, 3) for c in tip.matrix_world.translation)}")
if missing:
    raise SystemExit(f"[chainsaw] FAIL: missing nodes {missing}")
if tris > MAX_TRIS:
    raise SystemExit(f"[chainsaw] FAIL: {tris} tris > {MAX_TRIS}")
if abs(tip.matrix_world.translation.y - (BAR_Y0 + BAR_LEN)) > 1e-3:
    raise SystemExit("[chainsaw] FAIL: BarTip is not at the bar's nose")
print("[chainsaw] PASS")
```

- [ ] **Step 2: Run it**

Run: `blender -b --factory-startup -P scripts/model_chainsaw.py 2>&1 | grep "\[chainsaw\]"`
Expected: an `exported ...` line listing all five nodes with a triangle count under 3000, then `[chainsaw] PASS`.

If Blender raises a Python error, fix the script (the API names above are Blender 4's; `bmesh.ops.bevel` needs `affect='EDGES'`) and run again until it prints PASS. Do not hand-edit the GLB.

- [ ] **Step 3: Look at it**

Open the GLB in Blender through the Blender MCP tools if the session has them (import, frame the object, take a viewport screenshot), or run `blender public/assets/lab/chainsaw.glb` and look. Check: the bar points away from the rear grip, the top handle is above the engine, the chain ribbon hugs the bar's edge all the way round. Record one sentence on what you saw in the commit body.

- [ ] **Step 4: Commit**

```bash
git add scripts/model_chainsaw.py public/assets/lab/chainsaw.glb
git commit -m "feat(chainsaw): the low-poly saw model and its Blender script

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 5: The harness `game-chainsaw.ts`

**Files:**
- Create: `src/lab/sdf-zombie/webgpu/game-chainsaw.ts`
- Modify: `src/lab/sdf-zombie/webgpu/game-state-weapon.ts`
- Test: `src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`

- [ ] **Step 1: Add the slice field**

In `game-state-weapon.ts`: add the import `import type { ChainsawHarness } from './game-chainsaw';` beside the `AxeHarness` import; add to the interface after the `axe` field:

```ts
  /** Slot 9 (the chainsaw, game-chainsaw.ts); null until the aim rig exists. */
  chainsaw: ChainsawHarness | null;
```

and `chainsaw: null,` after `axe: null,` in the factory (~line 264).

- [ ] **Step 2: Write the failing tests**

```ts
// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts
//
// The chainsaw harness against a stub ctx (no renderer, so no env, no GLB and no hands: the primitive stand-in) and an
// injected trace. Built like game-axe.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createChainsawHarness, type ChainsawDeps } from './game-chainsaw';
import { makeWeaponSlotState, requestSlot, type WeaponSlotState } from './game-weapon-slots';
import { SAW_POSE } from './saw-pose';
import { SAW } from './saw-contact';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';

const made: { dispose(): void }[] = [];
afterEach(() => { for (const r of made.splice(0)) r.dispose(); });

function fixture(live: 'chainsaw' | 'shotgun' = 'chainsaw') {
  const ctx = {
    weapon: { aimRig: new THREE.Group(), viewModelAnchor: new THREE.Group(), slotState: makeWeaponSlotState(live) as WeaponSlotState },
    player: { player: { yaw: 0, pitch: 0 } },
    world: { actors: [], loop: null as unknown, sequence: null as { started: boolean; active: boolean } | null },
    boot: { canvas: {}, deferredApi: null },
    telemetry: { telemetry: { event: vi.fn() } },
  };
  /** A body 0.5 m down the aim; `body.on = false` removes it. */
  const body = { on: true, d: 0.5 };
  const view = { eye: [0, 1.6, 0] as Vec3, aim: [0, 0, -1] as Vec3 };
  const traceMelee = vi.fn((o: Vec3, d: Vec3, reach: number) =>
    body.on && body.d <= reach ? { actorId: 7, hit: [o[0] + d[0] * body.d, o[1] + d[1] * body.d, o[2] + d[2] * body.d] as Vec3 } : { actorId: -1, hit: null });
  const deps: ChainsawDeps = { eye: () => view.eye, aimDir: () => view.aim, traceMelee };
  const saw = createChainsawHarness(ctx as unknown as GameContext, deps);
  made.push(saw);
  const ticks = (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) saw.tick(dt); };
  return { ctx, saw, body, view, traceMelee, ticks };
}

describe('chainsaw harness: input', () => {
  it('takes the left button only while it is the live slot', () => {
    expect(fixture('shotgun').saw.onMouseDown(0)).toBe(false);
    const f = fixture();
    expect(f.saw.onMouseDown(0)).toBe(true);
    expect(f.saw.debug().held).toBe(true);
    f.saw.onMouseUp(0);
    expect(f.saw.debug().held).toBe(false);
  });

  it('swallows other buttons on its slot without revving', () => {
    const f = fixture();
    expect(f.saw.onMouseDown(2)).toBe(true);
    expect(f.saw.debug().held).toBe(false);
  });

  it('a window blur lets go', () => {
    const f = fixture();
    f.saw.onMouseDown(0);
    window.dispatchEvent(new Event('blur'));
    expect(f.saw.debug().held).toBe(false);
  });

  it('switching away lets go and the saw winds down', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    expect(f.saw.debug().rev).toBe(1);
    f.ctx.weapon.slotState = requestSlot(f.ctx.weapon.slotState, 'shotgun');
    f.ticks(Math.ceil(SAW_POSE.revDownSec * 60) + 2);
    expect(f.saw.debug().held).toBe(false);
    expect(f.saw.debug().rev).toBe(0);
  });

  it('a scripted sequence blocks it', () => {
    const f = fixture();
    f.ctx.world.sequence = { started: true, active: true };
    expect(f.saw.press()).toBe(false);
  });
});

describe('chainsaw harness: rev and bite', () => {
  it('idles without tracing', () => {
    const f = fixture();
    f.ticks(30);
    expect(f.saw.debug().phase).toBe('idle');
    expect(f.traceMelee).not.toHaveBeenCalled();
  });

  it('held with a body in reach: revs, then bites it, and counts one bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(Math.ceil(SAW_POSE.revUpSec * 60) + 12);
    const d = f.saw.debug();
    expect(d.phase).toBe('bite');
    expect(d.contact?.actorId).toBe(7);
    expect(d.contact?.point[2]).toBeCloseTo(-0.5, 6);
    expect(d.bites).toBe(1);
    expect(f.ctx.telemetry.telemetry.event).toHaveBeenCalledWith('saw-bite', { actor: 7 });
  });

  it('held with nothing in reach: revs, no contact', () => {
    const f = fixture();
    f.body.d = SAW.reach + 0.2;
    f.saw.press();
    f.ticks(40);
    expect(f.saw.debug().phase).toBe('rev');
    expect(f.saw.debug().contact).toBeNull();
    expect(f.saw.debug().bites).toBe(0);
  });

  it('losing the body and finding it again is a second bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    f.body.on = false;
    f.ticks(5);
    expect(f.saw.debug().contact).toBeNull();
    f.body.on = true;
    f.ticks(5);
    expect(f.saw.debug().bites).toBe(2);
  });

  it('traces along the aim it is given, not the camera', () => {
    const f = fixture();
    f.view.aim = [0.6, 0, -0.8];
    f.saw.press();
    f.ticks(30);
    expect(f.traceMelee.mock.calls.at(-1)![1]).toEqual([0.6, 0, -0.8]);
    expect(f.saw.debug().contact?.bar).toEqual([0.6, 0, -0.8]);
  });

  it('release ends the bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    f.saw.release();
    f.ticks(30);
    expect(f.saw.debug().contact).toBeNull();
    expect(f.saw.debug().phase).toBe('idle');
  });
});

describe('chainsaw harness: the rig', () => {
  it('is on the aim rig, shown on its slot and hidden when holstered', () => {
    const f = fixture();
    f.saw.updateRig();
    const rig = f.ctx.weapon.aimRig.getObjectByName('chainsaw-rig')!;
    expect(rig.visible).toBe(true);
    const g = fixture('shotgun');
    g.saw.updateRig();
    expect(g.ctx.weapon.aimRig.getObjectByName('chainsaw-rig')!.visible).toBe(false);
  });

  it('moves forward when revved, and the chain runs', () => {
    const f = fixture();
    f.saw.updateRig();
    const saw = f.ctx.weapon.aimRig.getObjectByName('chainsaw-saw')!;
    const z0 = saw.position.z, u0 = f.saw.debug().chainU;
    f.saw.press();
    f.ticks(30);
    f.saw.updateRig();
    expect(saw.position.z).toBeLessThan(z0 - 0.1);
    expect(f.saw.debug().chainU).toBeGreaterThan(u0 + 10);
  });
});
```

- [ ] **Step 3: Run them and see them fail**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`
Expected: FAIL, "Cannot find module './game-chainsaw'".

- [ ] **Step 4: Write the harness**

```ts
// src/lab/sdf-zombie/webgpu/game-chainsaw.ts
//
// WEAPON SLOT 9: THE CHAINSAW (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3; milestone 1, the
// saw in hand). The renderer half: the saw model (public/assets/lab/chainsaw.glb, scripts/model_chainsaw.py; a
// primitive stand-in until it loads, and for good without a renderer) on the aim rig, held in both goblin hands,
// posed from saw-pose.ts. Hold fire to rev and push the bar out along the aim; saw-contact.ts says what the bar
// touches. THIS MILESTONE WOUNDS NOTHING: the contact is reported (debug, telemetry) and drives the bite shake.
// Not a recorded demo verb (like the flail, the rod and the axe).
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { loopBlocksInput } from './game-loop';
import { BEND_L_VIEW, BEND_R_VIEW, SHOULDER_L_VIEW, SHOULDER_R_VIEW } from './game-weapon-rig';
import { GOBLIN_ARM_GLB, aimArm, loadGoblinArms, seatOnBar } from './game-arms';
import { createViewmodelLights } from './viewmodel-lights';
import { chainSpeed, makeSaw, sawPhase, sawPose, stepSaw, type SawPhase, type SawState } from './saw-pose';
import { sawContact, type SawContact, type SawTrace } from './saw-contact';

const CHAINSAW_GLB = '/assets/lab/chainsaw.glb';

export const SAW_LOOK = {
  handScale: 1.3,
  /** The torch FILL's share of the torch on the saw and its hands (viewmodel-lights.ts; the axe's value). */
  flashFill: 0.018,
  /** Metres of chain per repeat of its texture (scripts/model_chainsaw.py PITCH). */
  chainPitch: 0.02,
  /** The stand-in's and the fallback's node positions, saw-local (three space: -z forward), as the model script lays them out. */
  gripTop: new THREE.Vector3(0, 0.135, -0.16),
  barTip: new THREE.Vector3(0, -0.005, -0.67),
} as const;

export interface ChainsawDeps {
  eye(): Vec3;
  /** The aim ray's direction (world, unit): through the free-aim reticle (game-weapon-rig aimDir). */
  aimDir(): Vec3;
  /** A straight ray capped at `reach` (game-hit-trace traceMeleeHitFrom). */
  traceMelee: SawTrace;
}

export interface ChainsawDebug {
  phase: SawPhase; rev: number; bite: number; held: boolean;
  /** This tick's contact, null when the bar is in nothing. */
  contact: SawContact | null;
  /** Bites started (a new bite: contact after none, or on another actor). */
  bites: number;
  /** The chain texture's U offset (repeats run since boot). */
  chainU: number;
  /** Where the drawn saw is (world, gate readback only), whether the GLB is in, and how many hands are on it. */
  rig: { grip: Vec3; tip: Vec3; visible: boolean; glb: boolean; hands: number };
}

export interface ChainsawHarness {
  onMouseDown(button: number): boolean;
  onMouseUp(button: number): void;
  tick(dt: number): void;
  updateRig(): void;
  syncFill(): void;
  refreshLights(): void;
  /** Seams (gates): hold and let go without pointer lock. `press` returns whether it took. */
  press(): boolean;
  release(): void;
  debug(): ChainsawDebug;
  dispose(): void;
}

/** The chain's texture: dark links with a bright tooth every repeat. A DataTexture, so it needs no canvas. */
function makeChainTexture(): THREE.DataTexture {
  const W = 16, H = 4, data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const tooth = x >= 2 && x < 7, rivet = x >= 10 && x < 12 && (y === 1 || y === 2);
    const v = tooth ? 150 : rivet ? 90 : 34;
    data.set([v, v, Math.min(255, v + 6), 255], (y * W + x) * 4);
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createChainsawHarness(ctx: GameContext, deps: ChainsawDeps): ChainsawHarness {
  const rig = new THREE.Group(); rig.name = 'chainsaw-rig';
  ctx.weapon.aimRig!.add(rig);
  const saw = new THREE.Group(); saw.name = 'chainsaw-saw';
  rig.add(saw);

  // The stub ctx (tests) has no renderer: no env, so no GLB and no hands; the primitive stays.
  let env: THREE.Texture | null = null;
  const renderer = ctx.boot.handle?.renderer;
  if (renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.04).texture;
    pmrem.dispose();
    room.dispose();
  }

  // THE STAND-IN: an engine box and a bar box, in the model's layout. Replaced when the GLB loads.
  const standIn = new THREE.Group(); standIn.name = 'chainsaw-stand-in';
  const paint = new THREE.MeshStandardMaterial({ color: 0x29090a, roughness: 0.55, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x333336, roughness: 0.38, metalness: 0.9, envMap: env, envMapIntensity: 0.8 });
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.15, 0.20), paint);
  engine.position.set(0, 0.02, -0.17);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.075, 0.42), steel);
  bar.position.set(0, -0.005, -0.46);
  standIn.add(engine, bar);
  saw.add(standIn);

  const gripRear = new THREE.Object3D(); gripRear.name = 'saw-grip-rear';
  const gripTop = new THREE.Object3D(); gripTop.name = 'saw-grip-top'; gripTop.position.copy(SAW_LOOK.gripTop);
  const barTip = new THREE.Object3D(); barTip.name = 'saw-bar-tip'; barTip.position.copy(SAW_LOOK.barTip);
  saw.add(gripRear, gripTop, barTip);

  if (ctx.boot.deferredApi) ctx.boot.deferredApi.router.register(rig, 'mesh', 'level-only');
  const vlights = renderer ? createViewmodelLights(ctx, { name: 'saw-flash-fill', fillScale: SAW_LOOK.flashFill }) : null;
  vlights?.relist();
  vlights?.ownLights(rig);

  const chainTex = makeChainTexture();
  let glb = false;
  if (env) {
    void (async () => {
      try {
        const gltf = await new GLTFLoader().loadAsync(CHAINSAW_GLB);
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        const need = (n: string): THREE.Object3D => {
          const o = root.getObjectByName(n);
          if (!o) throw new Error(`chainsaw.glb is missing the ${n} node`);
          return o;
        };
        const sawNode = need('Saw'), chainNode = need('Chain');
        const local = (n: string) => sawNode.worldToLocal(need(n).getWorldPosition(new THREE.Vector3()));
        gripRear.position.copy(local('GripRear'));
        gripTop.position.copy(local('GripTop'));
        barTip.position.copy(local('BarTip'));
        root.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std.isMeshStandardMaterial && std.metalness > 0.5) { std.envMap = env; std.envMapIntensity = 0.8; std.needsUpdate = true; }
          }
        });
        chainNode.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const std = mesh.material as THREE.MeshStandardMaterial;
          std.map = chainTex; std.color.set(0xffffff); std.needsUpdate = true;
        });
        sawNode.removeFromParent(); sawNode.position.set(0, 0, 0); sawNode.quaternion.identity();
        saw.add(sawNode);
        standIn.visible = false;
        vlights?.ownLights(saw);
        glb = true;
      } catch (e) {
        console.warn('[sdf-game] chainsaw.glb absent or unreadable: using the stand-in', e);
      }
    })();
  }

  // BOTH HANDS: the right fist on the rear grip, the left on the top handle; both grips run along the saw's X.
  let right: THREE.Object3D | null = null, left: THREE.Object3D | null = null;
  if (env) {
    void loadGoblinArms(GOBLIN_ARM_GLB, { env, envMapIntensity: 1.1 }).then((arms) => {
      right = arms.right; right.name = 'saw-hand-rear';
      left = arms.left; left.name = 'saw-hand-top';
      for (const h of [right, left]) { h.scale.setScalar(SAW_LOOK.handScale); vlights?.ownLights(h); saw.add(h); }
    }).catch((e) => console.warn('[sdf-game] chainsaw hands: goblin-arm.glb failed', e));
  }
  const _sh = new THREE.Vector3(), _bend = new THREE.Vector3(), _shHand = new THREE.Vector3();
  const BAR_X = new THREE.Vector3(1, 0, 0);
  function seatHand(h: THREE.Object3D, grip: THREE.Object3D, shoulder: THREE.Vector3, bendView: THREE.Vector3, thumb: 1 | -1): void {
    const view = ctx.weapon.viewModelAnchor;
    saw.updateWorldMatrix(true, false);
    view.localToWorld(_sh.copy(shoulder));
    view.localToWorld(_bend.copy(shoulder).add(bendView));
    saw.worldToLocal(_sh); saw.worldToLocal(_bend);
    _bend.sub(_sh).normalize();
    // aimArm solves with the arm's unscaled bone lengths: solve against the shoulder offset / handScale (game-axe.ts).
    seatOnBar(h, grip.position, BAR_X, thumb, (dorsal) => {
      _shHand.copy(_sh).sub(h.position).divideScalar(SAW_LOOK.handScale).add(h.position);
      aimArm(h, _shHand, _bend, null, dorsal);
    });
  }

  let state: SawState = makeSaw();
  let held = false, bites = 0, chainU = 0;
  let contact: SawContact | null = null;
  /** The saw may act: the live slot, settled, the loop not blocking input, no scripted sequence (the axe's gate). */
  const armed = () => ctx.weapon.slotState.live === 'chainsaw' && slotReady(ctx.weapon.slotState) && !loopBlocksInput(ctx)
    && !ctx.world.sequence?.started;
  const release = () => { held = false; };
  const onBlur = () => release();
  const onLock = () => { if (document.pointerLockElement !== ctx.boot.canvas) release(); };
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onLock);

  return {
    onMouseDown(button) {
      if (ctx.weapon.slotState.live !== 'chainsaw') return false;
      if (button === 0 && armed()) held = true;
      return true;
    },
    onMouseUp(button) { if (button === 0) held = false; },
    tick(dt) {
      if (!armed()) release();
      const next = held ? sawContact(deps.eye(), deps.aimDir(), state.rev, deps.traceMelee) : null;
      if (next && next.actorId !== contact?.actorId) {
        bites++;
        ctx.telemetry.telemetry.event('saw-bite', { actor: next.actorId });
      }
      contact = next;
      state = stepSaw(state, { held, biting: contact !== null }, dt);
      chainU += chainSpeed(state) * dt / SAW_LOOK.chainPitch;
    },
    updateRig() {
      const lower = slotLowerAmount(ctx.weapon.slotState, 'chainsaw');
      rig.position.set(0, -0.42 * lower, 0.06 * lower);
      rig.rotation.set(THREE.MathUtils.degToRad(38) * lower, 0, 0);
      rig.visible = lower < 0.999 && !ctx.world.sequence?.started;
      const p = sawPose(state);
      saw.position.set(p.grip[0], p.grip[1], p.grip[2]);
      saw.rotation.set(p.rot[0], p.rot[1], p.rot[2], 'XYZ');
      // Scrolling -U runs the top of the chain away from the player.
      chainTex.offset.x = -(chainU % 1);
      if (!rig.visible) return;   // a hidden saw skips the arm IK
      if (right) seatHand(right, gripRear, SHOULDER_R_VIEW, BEND_R_VIEW, 1);
      if (left) seatHand(left, gripTop, SHOULDER_L_VIEW, BEND_L_VIEW, -1);
    },
    syncFill() { vlights?.syncFill(); },
    refreshLights() { vlights?.relist(); },
    press() { if (armed()) held = true; return held; },
    release,
    debug: () => {
      rig.updateMatrixWorld(true);
      const w = (o: THREE.Object3D): Vec3 => o.getWorldPosition(new THREE.Vector3()).toArray() as Vec3;
      return {
        phase: sawPhase(state), rev: state.rev, bite: state.bite, held, contact, bites, chainU,
        rig: { grip: w(gripRear), tip: w(barTip), visible: rig.visible, glb, hands: (right ? 1 : 0) + (left ? 1 : 0) },
      };
    },
    dispose() {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerlockchange', onLock);
      chainTex.dispose();
    },
  };
}
```

- [ ] **Step 5: Run the tests and the typecheck**

Run: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`
Expected: PASS, 13 tests.

Run: `npm run typecheck`
Expected: no errors.

If "moves forward when revved" fails on the chain: `chainU` rises by `chainSpeed x dt / 0.02` a tick, about 11 a tick at full rev, so 30 ticks pass 10 easily; a failure there means `tick` is not adding to `chainU`.

- [ ] **Step 6: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-chainsaw.ts src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts src/lab/sdf-zombie/webgpu/game-state-weapon.ts
git commit -m "feat(chainsaw): the harness: the saw on the aim rig, both hands, rev and bite

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 6: Wiring into the game, and the seams

**Files:**
- Modify: `src/lab/sdf-zombie/webgpu/game-main.ts`
- Modify: `src/lab/sdf-zombie/webgpu/game-tick.ts`
- Modify: `src/lab/sdf-zombie/webgpu/game-weapon-rig.ts`
- Modify: `src/lab/sdf-zombie/webgpu/mouse-button.ts`
- Modify: `src/lab/sdf-zombie/webgpu/game-seams-fire.ts`
- Test: `scripts/game-context-coverage.test.ts` (run only)

Each edit sits beside the axe's line. Find them with `grep -n "weapon.axe" src/lab/sdf-zombie/webgpu/*.ts`.

- [ ] **Step 1: `game-main.ts`**

Add the import beside `createAxeHarness`'s:

```ts
import { createChainsawHarness } from './game-chainsaw';
```

After the `ctx.weapon.axe = createAxeHarness(ctx, { ... });` statement (~line 3441) add:

```ts
  // WEAPON SLOT 9 (the chainsaw, game-chainsaw.ts): its own rig on aimRig.
  ctx.weapon.chainsaw = createChainsawHarness(ctx, {
    eye: () => eyeOf(ctx.player.player), aimDir: withCtx(ctx, aimDir), traceMelee: withCtx(ctx, traceMeleeHitFrom),
  });
```

After `ctx.weapon.axe?.syncFill();` (~line 1717) add `ctx.weapon.chainsaw?.syncFill();`.
After `ctx.weapon.axe?.refreshLights();` (~line 3837) add `ctx.weapon.chainsaw?.refreshLights();`.
In the comment listing the slots under the FOV rig (~line 3402), add `chainsaw` to the list.

- [ ] **Step 2: `game-tick.ts`**

After `ctx.weapon.axe?.tick(fireDt);` add:

```ts
  ctx.weapon.chainsaw?.tick(fireDt);
```

- [ ] **Step 3: `game-weapon-rig.ts`**

After `ctx.weapon.axe?.updateRig();` add `ctx.weapon.chainsaw?.updateRig();`.

- [ ] **Step 4: `mouse-button.ts`**

After the axe's press line add:

```ts
    // SLOT 9 (the chainsaw): held to rev and cut.
    if (ctx.weapon.chainsaw?.onMouseDown(button)) return 0;
```

After `ctx.weapon.axe?.onMouseUp(button);` add `ctx.weapon.chainsaw?.onMouseUp(button);` and change the comment above to "Flail, rod, axe and chainsaw let go anywhere, locked or not."

- [ ] **Step 5: `game-seams-fire.ts`**

After the `axeChop` member add:

```ts
    /** THE CHAINSAW (game-chainsaw.ts): debug state; hold and let go without pointer lock (headless gates). `sawPress`
     *  returns whether the press took (false off its slot, mid-switch, or with input blocked). */
    saw: () => ctx.weapon.chainsaw?.debug() ?? null,
    sawPress: () => ctx.weapon.chainsaw?.press() ?? false,
    sawRelease: () => ctx.weapon.chainsaw?.release(),
```

- [ ] **Step 6: Run the checks**

Run: `npm run typecheck`
Expected: no errors.

Run: `npx vitest run scripts/game-context-coverage.test.ts src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts src/lab/sdf-zombie/webgpu/game-axe.test.ts src/lab/sdf-zombie/webgpu/game-head-split.test.ts`
Expected: PASS. (`game-context-coverage` fails if a new `main()`-scope binding was added: there must be none; everything is on `ctx.weapon.chainsaw`.)

If a mouse-button test exists (`ls src/lab/sdf-zombie/webgpu/mouse-button.test.ts`), run it too; a stub `ctx.weapon` without `chainsaw` is covered by the `?.`.

- [ ] **Step 7: Commit**

```bash
git add src/lab/sdf-zombie/webgpu/game-main.ts src/lab/sdf-zombie/webgpu/game-tick.ts src/lab/sdf-zombie/webgpu/game-weapon-rig.ts src/lab/sdf-zombie/webgpu/mouse-button.ts src/lab/sdf-zombie/webgpu/game-seams-fire.ts
git commit -m "feat(chainsaw): wired into the game, with the saw seams

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 7: The gate, and the look

**Files:**
- Create: `scripts/chainsaw-gate.mjs`
- Create: `docs/dev-notes/2026-12-06-chainsaw/NOTES.md`, and the gate's photos under `docs/dev-notes/2026-12-06-chainsaw/gate/`
- Modify (tuning only): `src/lab/sdf-zombie/webgpu/saw-pose.ts` (`SAW_POSE.rest`, `SAW_POSE.out`), `scripts/model_chainsaw.py` (material colours)

- [ ] **Step 1: Start the gate from the axe's**

```bash
cp scripts/axe-gate.mjs scripts/chainsaw-gate.mjs
```

In `scripts/chainsaw-gate.mjs`:

1. Replace the header comment (everything above the first `import`) with:

```js
// scripts/chainsaw-gate.mjs — the chainsaw, milestone 1 (plan docs/superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md
// Task 7; spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3). Bare ring page, frozen zombies, headless
// WebGPU, seams in place of pointer lock (the canvas mousedown path is NOT exercised: headless Chrome cannot lock).
//   R. AT REST: slot 9 selected and settled; the saw is drawn, on screen, its GLB in and both hands on it; the grip
//      and the bar's nose are inside the frame; the share of clipped pixels along the bar (the blow-out measure).
//   V. REV IN AIR: sawPress with nothing in reach: phase 'rev', rev 1, no contact, the nose moved up-screen (pushed out).
//   B. THE BITE: a zombie 0.7 m in front, the aim point set OFF-CENTRE on its torso (free aim on): phase 'bite', the
//      contact is that zombie, the contact is off the screen centre and the bar is not the camera forward, and the body takes NO wound
//      (this milestone wounds nothing).
//   X. RELEASE AND SWITCH: sawRelease winds down to 'idle'; selecting the shotgun hides the saw.
//   plus THE DEPTH GUARD at every screenshot and zero console errors.
// ONLY=R,B (env) runs just those scenarios.
// Usage (bash, not zsh):
//   export LAB_VITE_PORT=5247 LAB_CDP_PORT=9247; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up
//   node scripts/chainsaw-gate.mjs 5247 9247
```

2. Change the defaults: `VITE` to `5247`, `CDP` to `9247`, `OUT` to `"docs/dev-notes/2026-12-06-chainsaw/gate"`.
3. Delete the constants that only the axe's scenarios use (`CHOP_D`, `HEAD_D`, `SWING_D`, `A_DIP_MIN`, `K_SETTLE`, `T_SIN_MIN`, `T_MAX_FRAMES`, `T_LAND_MAX`) and the functions `cutProfile` and `axeLight`.
4. Delete everything from the first scenario (`if (run("A"))`, inside the `try {`) down to the line before `} finally { closeSession(S); }`, and any second boot (scenario T's). Keep `const out = {};` and the `await boot(...)` call that precede the first scenario. Keep the footer (the depth guard checks, the console-error check, the summary, `process.exit`).

- [ ] **Step 2: Write the scenarios**

Add above the `try {` (beside the other helpers):

```js
const BITE_D = 0.7;
/** The saw's light along the bar: from the rear grip to the nose, the brightest pixel within 4 px of the line at 56
 *  stations; the share clipped and the mean luma (the axe gate's haft measure). */
async function sawLight(img) {
  const rig = (await evaluate("__sdfGame.saw()")).rig;
  const g = await toPx(rig.grip), t = await toPx(rig.tip);
  const r = { visible: rig.visible, glb: rig.glb, hands: rig.hands };
  if (!g || !t) return { ...r, offscreen: true };
  const inFrame = (p) => p[0] >= S.rect.x && p[1] >= S.rect.y && p[0] <= S.rect.x + S.rect.w && p[1] <= S.rect.y + S.rect.h;
  const dx = t[0] - g[0], dy = t[1] - g[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
  let n = 0, clip = 0, lum = 0;
  for (let i = 2; i < 58; i++) {
    const cx = g[0] + dx * i / 60, cy = g[1] + dy * i / 60;
    let best = null;
    for (let k = -4; k <= 4; k++) {
      const x = Math.round(cx + nx * k), y = Math.round(cy + ny * k);
      if (x < 0 || y < 0 || x >= img.w || y >= img.h) continue;
      const c = px(img, x, y); if (!best || luma(c) > luma(best)) best = c;
    }
    if (!best) continue;
    n++; lum += luma(best); if (Math.max(...best) >= CLIP) clip++;
  }
  return { ...r, offscreen: false, tipInFrame: inFrame(t), gripPx: g.map(Math.round), tipPx: t.map(Math.round), lengthPx: Math.round(L),
    n, clipped: n ? +(clip / n).toFixed(3) : null, meanLuma: n ? +(lum / n).toFixed(1) : null };
}
/** Wait (stepping) until the saw's GLB and both hands are in, up to ~10 s of wall clock. */
async function sawLoaded() {
  for (let i = 0; i < 100; i++) {
    const r = (await evaluate("__sdfGame.saw()"))?.rig;
    if (r?.glb && r.hands === 2) return true;
    await sleep(100); await stepOne();
  }
  return false;
}
```

Inside the `try {`, after the boot, add:

```js
  // An empty stance: far from every zombie, so nothing is in the saw's reach.
  const sel = await evaluate(`__sdfGame.selectSlot("chainsaw")`);
  check(sel?.ok, `slot 9 selectable (${J(sel)})`);
  await stepN(40);
  check(await sawLoaded(), "the saw's GLB and both hands load");

  // -------- R. at rest.
  if (run("R")) {
    const z = fresh(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, 3.0, f);
    await stepN(2);
    const img = await capture("R-rest");
    out.rRest = await sawLight(img);
    note(`R: the saw at rest: ${J(out.rRest)}`);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "idle" && d.rev === 0, `R: idle at rest (${d.phase}, rev ${d.rev})`);
    check(out.rRest.visible && !out.rRest.offscreen && out.rRest.glb && out.rRest.hands === 2, `R: the saw is drawn with its model and both hands (${J({ visible: out.rRest.visible, glb: out.rRest.glb, hands: out.rRest.hands })})`);
    check(out.rRest.lengthPx > 80, `R: the bar reads on screen (${out.rRest.lengthPx} px grip to nose > 80)`);
    check(out.rRest.clipped !== null && out.rRest.clipped < 0.2, `R: the bar is not blown out by the torch (${out.rRest.clipped} of its samples clipped < 0.2)`);
    const u0 = d.chainU; await stepN(10);
    const u1 = (await evaluate("__sdfGame.saw()")).chainU;
    check(u1 > u0, `R: the chain runs at idle (U ${u0.toFixed(2)} -> ${u1.toFixed(2)})`);
  }

  // -------- V. rev in air.
  if (run("V")) {
    const z = fresh(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, 3.0, f);
    await stepN(2);
    const rest = await sawLight(await capture(null));
    const took = await evaluate("__sdfGame.sawPress()");
    check(took === true, `V: the press takes on the live slot (${took})`);
    await stepN(30);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "rev" && d.rev === 1 && d.contact === null, `V: revved in air, no contact (${d.phase}, rev ${d.rev}, contact ${J(d.contact)})`);
    const img = await capture("V-rev");
    out.vRev = await sawLight(img);
    note(`V: the saw revved: ${J(out.vRev)}`);
    check(out.vRev.tipInFrame, `V: the bar's nose stays in frame pushed out (${J(out.vRev.tipPx)})`);
    check(out.vRev.tipPx[1] < rest.tipPx[1] - 10 || Math.abs(out.vRev.tipPx[0] - rest.tipPx[0]) > 10, `V: the nose moved when pushed out (rest ${J(rest.tipPx)} -> ${J(out.vRev.tipPx)})`);
    await evaluate("__sdfGame.sawRelease()");
    await stepN(30);
  }

  // -------- B. the bite, aimed off-centre.
  if (run("B")) {
    const z = fresh(); const t = await torsoOf(z.id), f = await frontOf(z.id);
    await look(t, BITE_D, f);
    await stepN(2);
    await evaluate("__sdfGame.setFreeAim(true)");
    // The reticle OFF-CENTRE (setAimPoint takes the free-aim point, each axis -1..1 of its dead zone), still on the torso.
    await evaluate("__sdfGame.setAimPoint(0.5, 0.3)");
    await stepN(3);
    const w0 = (await woundsOf(z.id)).length;
    await evaluate("__sdfGame.sawPress()");
    await stepN(40);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "bite" && d.contact?.actorId === z.id, `B: the saw bites the zombie in front (${d.phase}, contact ${d.contact?.actorId} vs ${z.id})`);
    if (d.contact) {
      // The contact follows the reticle, not the camera: it is off the screen centre, and the bar is not the view's forward.
      const cp = await toPx(d.contact.point);
      const centrePx = [S.rect.x + S.rect.w / 2, S.rect.y + S.rect.h / 2];
      out.bOffCentrePx = cp ? +Math.hypot(cp[0] - centrePx[0], cp[1] - centrePx[1]).toFixed(1) : null;
      const pp = await evaluate("__sdfGame.pose()");
      const fwd = [Math.sin(pp.yaw) * Math.cos(pp.pitch), Math.sin(pp.pitch), -Math.cos(pp.yaw) * Math.cos(pp.pitch)];
      out.bBarOffForwardDeg = +(Math.acos(Math.min(1, d.contact.bar[0] * fwd[0] + d.contact.bar[1] * fwd[1] + d.contact.bar[2] * fwd[2])) * 180 / Math.PI).toFixed(2);
      check(out.bOffCentrePx !== null && out.bOffCentrePx > 20, `B: the contact is at the off-centre reticle, not the screen centre (${out.bOffCentrePx} px from the centre > 20)`);
      check(out.bBarOffForwardDeg > 1, `B: the bar follows the aim, not the camera forward (${out.bBarOffForwardDeg} deg apart > 1)`);
      check(d.contact.dist <= 0.9, `B: the contact is within the saw's reach (${d.contact.dist.toFixed(3)} m <= 0.9)`);
    }
    const img = await capture("B-bite");
    out.bBite = await sawLight(img);
    const w1 = (await woundsOf(z.id)).length;
    check(w1 === w0, `B: milestone 1 wounds nothing (${w0} -> ${w1} wounds)`);
    check(d.bites >= 1, `B: a bite was counted (${d.bites})`);
    await evaluate("__sdfGame.setFreeAim(false)");
  }

  // -------- X. release and switch.
  if (run("X")) {
    await evaluate("__sdfGame.sawRelease()");
    await stepN(40);
    const d = await evaluate("__sdfGame.saw()");
    check(d.phase === "idle" && d.rev === 0 && d.contact === null, `X: released, the saw winds down (${d.phase}, rev ${d.rev})`);
    await evaluate(`__sdfGame.selectSlot("shotgun")`);
    await stepN(40);
    const h = await evaluate("__sdfGame.saw()");
    check(h.rig.visible === false, `X: holstered, the saw is hidden (${h.rig.visible})`);
    check(await evaluate("__sdfGame.sawPress()") === false, "X: a press off its slot does not take");
  }
```

If the reticle at (0.5, 0.3) leaves the torso at 0.7 m (the check "the saw bites the zombie in front" fails with no contact), halve both numbers; the contact must still be more than 20 px off the centre.

- [ ] **Step 3: Run the gate**

```bash
bash -c 'export LAB_VITE_PORT=5247 LAB_CDP_PORT=9247; . scripts/lab-servers.sh; trap lab_servers_down EXIT; lab_servers_up; node scripts/chainsaw-gate.mjs 5247 9247'
```

Expected: every check PASS, `0 failed`, photos in `docs/dev-notes/2026-12-06-chainsaw/gate/`.

- [ ] **Step 4: The look loop**

Open `R-rest.png`, `V-rev.png` and `B-bite.png` and look at them. Fix what is wrong, then run the gate again; repeat until all four hold:

1. **Framing at the narrow field of view.** At rest the engine and both hands are in the lower right and nothing fills the centre. Pushed out, the bar points at the reticle and its nose is in frame. Tune `SAW_POSE.rest` and `SAW_POSE.out` in `saw-pose.ts`. Keep `out.rot[2]` above 1.2 (the test pins the roll toward flat) and `out.grip[2]` at least 0.1 beyond `rest.grip[2]`.
2. **The hands hold the grips.** The right fist is round the rear grip and the left round the top handle, neither through the engine. If a hand is on the wrong side, swap that hand's `thumbSign` in `seatHand`'s two calls.
3. **Exposure.** The bar's clipped share is under 0.2 and the body paint reads as dark red, not black and not white. Tune the colours in `scripts/model_chainsaw.py`, rerun the script, commit the new GLB.
4. **The chain reads as moving.** Shoot two `R` captures a step apart (`ONLY=R`, twice) and compare the chain's pixels along the bar's top edge: they must differ.

After any change to `saw-pose.ts`, rerun `npx vitest run src/lab/sdf-zombie/webgpu/saw-pose.test.ts`.

- [ ] **Step 5: Write the notes**

Create `docs/dev-notes/2026-12-06-chainsaw/NOTES.md` with: the gate's final summary line and check count; the numbers measured (`rRest`, `vRev`, `bBite`, `bOffCentrePx`, `bBarOffForwardDeg`); what was tuned in the look loop and why; the cold-boot check below; and the list "For the owner's look" (the saw's shape, colour and carry are first guesses; the body has no normal map yet).

Cold boot, because this adds a model and materials: run `node scripts/chainsaw-gate.mjs` with `ONLY=R` on this branch and on `origin/main`'s `scripts/axe-gate.mjs` with `ONLY=S`, each from a fresh server, and record the wall time from navigate to `ready` that each prints. State both numbers; do not call the difference a pass or a fail.

- [ ] **Step 6: Commit**

```bash
git add scripts/chainsaw-gate.mjs docs/dev-notes/2026-12-06-chainsaw src/lab/sdf-zombie/webgpu/saw-pose.ts scripts/model_chainsaw.py public/assets/lab/chainsaw.glb
git commit -m "test(chainsaw): the milestone 1 gate, and the look pass

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

---

## Task 8: Docs

**Files:**
- Modify: `TASKS.md`
- Modify: `docs/tasks/combat-and-gore.md`
- Modify: `docs/architecture/module-index.md` (generated)
- Modify: `docs/superpowers/specs/2026-12-06-chainsaw-design.md`
- Modify: `CLAUDE.md` (the running table's arena row mentions nothing per weapon: no change expected; check)

- [ ] **Step 1: The task wiki**

In `docs/tasks/combat-and-gore.md`, above the "Cut wounds and the head split" section, add:

```markdown
## The chainsaw — designed 2026-12-06

- [~] **The chainsaw (slot 9).** Hold to grind, the drag steers the cut plane, and the saw cuts through limbs, the neck
  and the torso where the bar is. Four milestones. **M1, the saw in hand, built 2026-12-06:** the low-poly model on both
  goblin hands, rev, push-out, bite shake, the bar's contact reported; it wounds nothing yet. Open: M2 the growing saw
  wound (splayed lips from the crown spike), M3 limb and neck cut-through, M4 the torso.
  [Spec](../../docs/superpowers/specs/2026-12-06-chainsaw-design.md) ·
  [plan M1](../../docs/superpowers/plans/2026-12-06-chainsaw-m1-saw-in-hand.md) · gate `scripts/chainsaw-gate.mjs` ·
  [notes](../../docs/dev-notes/2026-12-06-chainsaw/NOTES.md).
```

In `TASKS.md`, add one line to the in-flight list pointing at that section (copy the form of the neighbouring lines).

- [ ] **Step 2: The module index**

Run the generator as the header of `scripts/module-index.ts` says, then `npx vitest run scripts/module-index.test.ts`.
Expected: `docs/architecture/module-index.md` gains lines for `game-chainsaw.ts`, `saw-pose.ts` and `saw-contact.ts`, each taken from the file's header comment, and the test passes.

- [ ] **Step 3: The spec's "as built"**

Append to the spec:

```markdown
## 9. As built (milestone 1, 2026-12-06)

What differed from section 3. Numbers and photos: [NOTES](../../dev-notes/2026-12-06-chainsaw/NOTES.md).

- **The pull-in is not built.** It moves to milestone 2, with the bite that gives it a reason.
- **The seams are in `game-seams-fire.ts`** (`saw`, `sawPress`, `sawRelease`), beside the rod's and the axe's. `sawCut`
  comes with milestone 2.
- **No normal map on the body yet.** The chain's scrolling texture is in.
- **Pushed out, the saw is rolled flat** (`SAW_POSE.out.rot[2]`), because a saw held still cuts level.
- **The trace ignores level geometry**, as the rod's does.
```

Then add any further difference the look loop produced (changed pose numbers are not differences; a changed behaviour is).

- [ ] **Step 4: Commit**

```bash
git add TASKS.md docs/tasks/combat-and-gore.md docs/architecture/module-index.md docs/superpowers/specs/2026-12-06-chainsaw-design.md
git commit -m "docs(chainsaw): milestone 1 as built, the task wiki and the module index

Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>"
```

- [ ] **Step 5: The last check**

Run: `npm run typecheck && npm run test:changed`
Expected: no type errors; every changed-file test passes. Then push and read CI: `git push -u origin claude/chainsaw-weapon-impl-d62596` and `gh run list --branch claude/chainsaw-weapon-impl-d62596 --limit 3`.
