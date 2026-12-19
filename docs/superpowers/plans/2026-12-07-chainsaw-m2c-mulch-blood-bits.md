# Chainsaw milestone 2c: the mulched interior, blood on the bar, flesh bits

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the saw wound's look: the inside of a sawn cut reads as shredded meat, the bar and chain get bloody while the saw grinds, and small torn chunks fly off the cut.

**Spec:** `docs/superpowers/specs/2026-12-06-chainsaw-design.md` (section 4 is the wound; sections 10 and 11 are milestones 2a and 2b as built). Read sections 4, 10 and 11 first.

**Architecture:** Three independent pieces after one merge. (1) The interior is shading only: the wound mask's cut branch reports "this pixel is in a sawn cut" and the cut's along axis in two new globals, and the crater-wall relief (`wound-pom.wgsl.ts`, on by default on `main`) picks a `mulch` preset and runs its fibres along the cut on those pixels. The carved field does not change. (2) Blood on the saw is one 0..1 level in a pure module, drawn by the flail's material recipe on the bar and the chain. (3) Flesh bits are the torn-meat mesh chunks gun craters already throw, in a pool of their own, on a clock in the saw's beat.

**Tech Stack:** TypeScript, three.js WebGPU + TSL, WGSL string modules, Vitest, headless-Chrome capture scripts (`scripts/*.mjs`).

---

## What reading the code changed

| Milestone 2b's notes said | What the code says |
| --- | --- |
| "`wound-pom.wgsl.ts` skips cut faces on purpose (`cutFace < 0.5`)" | `cutFace` is the HEAD SPLIT's open-face gate (`split-hit.wgsl.ts`), 0 on every axe or saw cut. The relief already runs inside a cut wherever the relief is compiled in. Section 11 of the spec repeats the misreading: Task 10 corrects it. |
| "it compiles only under `?pom=wound`" | True on this branch, false on `main`: PR 148 made `'wound'` the default (`?pom=off` drops it) and PR 149 made crowns the default (`?crown=off`). This branch is 13 commits behind and conflicts with both in six files. Task 1 merges `main`. |
| "Flesh bits (`flesh-bits.ts`, inside its cap of 24)" (spec section 4) | The marched SDF bits are off by default (owner: "giant round red blobs"), cost 0.2 to 0.35 ms per live bit, and their cap is 10. Gun craters throw sculpted mesh chunks instead (`game-meat-gib.ts`). The saw throws those. |
| "Blood on the bar: the flail's is a material mask built into its own model" | The flail's masks are computed in the shader from geometry position; its GLB carries nothing for blood. The saw can do the same with no model change. |

## What this plan does NOT build

- **The walls following the skin** (the bare upper third of a dragged cut) and **the fixed-end bit** that would stop the fingers sliding. Both are faults of milestone 2b's wall, listed in the PR. They want their own plan: the first is a change to the wall's frame.
- **A roughened carve.** The cut's distance field is mirrored term for term on the CPU (`cut-wound.ts cutCarve`); the mulch is relief and colour on top of it.
- **Blood thrown off the bar** (drips, a spray from the chain's nose). No weapon does this today; the body-side gouts from 2a are the spray.
- **A shared weapon-blood helper.** The saw copies the flail's material recipe. Folding the two into one module touches the flail and needs the flail's gate; do it when a third weapon wants blood.
- **SDF flesh bits as a fallback.** Until `meat-chunks.glb` has loaded the saw throws nothing.

---

## Rules for every task

- **Port-ready by construction (release is a Rust + wgpu port):**
  - Game logic goes in a **pure, renderer-free module with its own tests** (no `three` import). The renderer-facing module only reads that logic's output and writes uniforms and objects.
  - Rendering that matters goes in **hand-written WGSL** (`*.wgsl.ts` string modules). The one exception here is the saw's blood material, which copies the flail's TSL recipe (viewmodel meshes are three.js node materials; there is no WGSL seam for them).
  - State lives on `ctx` or inside a feature module, never as new `main()` bindings.
  - Keep the simulation deterministic (seeded RNG, sim-time clocks, no wall clock in logic).
- Work ONLY in this worktree: `/Users/donny/Projects/blud/.claude/worktrees/chainsaw-weapon-impl-d62596`, branch `claude/chainsaw-weapon-impl-d62596`. Never bare `git stash`. Do not push.
- **Targeted tests only:** `npx vitest run <path>`, `npm run test:changed`, `npm run typecheck`. Never the full suite locally.
- **Servers:** the dev server on port 5273 is the owner's: never use it, never stop it. The gate starts its own through `scripts/lab-servers.sh` under bash on ports 5247 and 9247 (`docs/dev-notes/2026-12-06-chainsaw/NOTES.md` says how). Stop only what you started.
- **Headless capture only.** Look at every photo you take (Read the PNG) and say what it shows.
- **The march golden** (`src/lab/sdf-zombie/webgpu/march/march-golden.test.ts`): after any shader text change run it. Only the entry a task names may move. Re-record one entry with `npx vitest run src/lab/sdf-zombie/webgpu/march/march-golden.test.ts -t "<test name>" -u`. If any other entry moves, the change leaked: fix the change, never re-record.
- **`?saw=plain` is a contract:** every generator this plan adds to `saw-walls.ts` returns `''` when the walls are off, so `?saw=plain` stays the text `main` ships.
- Anchors in this plan are quoted text, not line numbers: Task 1's merge moves lines.
- WGSL locals added inside an existing block keep that block's prefix (`wpom` in the relief). Never put a `:` inside a comment in `march.wgsl.ts`'s positional uniform lists.
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Where the code differs from what this plan assumes in a detail (a name, a signature), follow the code, keep the intent, and report the deviation. Where it differs in substance, stop and report.

## File structure

| File | Change | Responsibility |
| --- | --- | --- |
| (six conflicted files) | merge | Task 1 |
| `src/lab/sdf-zombie/webgpu/march/saw-walls.ts` | modify | `sawMaskGlobals`, `sawMaskReset`, `sawMaskWrite`, `sawWetCalm`, `SAW_MULCH` |
| `src/lab/sdf-zombie/webgpu/march/fields/wounds.wgsl.ts` | modify | three splices in `woundMask` |
| `src/lab/sdf-zombie/webgpu/march/wound-relief.ts` | modify | the `mulch` preset |
| `src/lab/sdf-zombie/webgpu/march/body/blocks/post/wound-pom.wgsl.ts` | modify | per-pixel preset and fibre axis on sawn pixels |
| `src/lab/sdf-zombie/webgpu/march/body/blocks/post/soldier-meat.wgsl.ts` | modify | one splice on `wetOnly` |
| `src/lab/sdf-zombie/webgpu/saw-blood.ts` (+ test) | create | the blood level: soak, dry |
| `src/lab/sdf-zombie/webgpu/game-chainsaw.ts` (+ test) | modify | blood state and material, the flesh clock, seams |
| `src/lab/sdf-zombie/webgpu/saw-cut.ts` (+ test) | modify | `SAW_FLESH`, `fleshDue` |
| `src/lab/sdf-zombie/webgpu/game-mesh-gibs.ts` | modify | the `saw-meat` pool |
| `src/lab/sdf-zombie/webgpu/game-meat-gib.ts` | modify | `throw`'s tag, the saw's warm sizes |
| `src/lab/sdf-zombie/webgpu/game-bleed.ts` | modify | `throwSawFlesh` |
| `src/lab/sdf-zombie/webgpu/game-main.ts`, `game-seams-fire.ts` | modify | wiring, `sawSetBlood` |
| `scripts/chainsaw-gate.mjs` | modify | interior photos, blood and flesh checks |
| spec, notes, task wiki | modify | as built |

---

### Task 1: merge `main`

`main` moved under the walls: crowns and the relief are on by default, the wound reach's factor became one shared function, and the golden test grew two entries. Nothing later in this plan is true until this lands.

**Files:** the six conflicts (`git merge-tree` names them): `march/__snapshots__/march-golden.test.ts.snap`, `march/march-golden.test.ts`, `march/fields/wounds.wgsl.ts`, `march/body/blocks/post/wound-pom.wgsl.ts`, `march/body/blocks/post/split-hit.wgsl.test.ts`, `march/crown-flag.test.ts` (all under `src/lab/sdf-zombie/webgpu/`).

- [ ] **Step 1: record what `main` ships**

```bash
git fetch origin main
git show origin/main:src/lab/sdf-zombie/webgpu/march/__snapshots__/march-golden.test.ts.snap > /private/tmp/claude-501/s/501105464036/scratchpad/main-golden.snap
git merge origin/main
```

Expected: six conflicts, the files above.

- [ ] **Step 2: resolve, file by file**

| File | Rule |
| --- | --- |
| `fields/wounds.wgsl.ts` | The import line: `main`'s names (`CROWN_MODE, crownGlobals, crownTerm, woundReachFactorWgsl`) plus this branch's `saw-walls` import. The reach line: `main`'s `let reach = w.w * ${woundReachFactorWgsl()} + 4.0 * woundCfg.y + slack;`. Keep every `sawTerm()` / `sawGlobals()` splice. |
| `wound-pom.wgsl.ts` | `main`'s doc comment on `woundPomBlock`; this branch's body and default argument. |
| `split-hit.wgsl.test.ts` | This branch's expectations (`wallHitCapture()`, `crownMask(WALL_SHADE_MODE)`): with crowns on they are a superset of `main`'s. Keep `main`'s comments. |
| `crown-flag.test.ts` | Take `main`'s tests (crowns default on, the `crown=off` cases), then re-apply this branch's one change: the "shipped shader text" test asserts the saw capture and the shared hooks, and it now runs under `?crown=off`. Read both sides; keep every assertion that is still true. |
| `march-golden.test.ts` | `main`'s file, plus this branch's `keeps the ?saw=plain text byte-identical` test placed directly after the default test, and `saw=plain&` prefixed to the query of every other flagged test (`?saw=plain&crown=off`, `?saw=plain&crown=off&pom=off`, and so on down). Keep both sides' "Re-recorded" comments. |
| the `.snap` | `git checkout origin/main -- src/lab/sdf-zombie/webgpu/march/__snapshots__/march-golden.test.ts.snap`. It is rebuilt in Step 3. |

`WALL_SHADE_MODE` in `saw-walls.ts` needs no change: with crowns on it is the crown's mode.

- [ ] **Step 3: rebuild the golden, proving `?saw=plain` is `main`**

```bash
npx vitest run src/lab/sdf-zombie/webgpu/march/march-golden.test.ts
```

Expected: the older flagged tests PASS against `main`'s entries (their text must not have moved: `saw=plain` plus the flags `main` gave them is `main`'s text). The default test FAILS (the walls are in it). The `?saw=plain` test writes a new entry. If an older flagged test fails, a saw generator is leaking under `?saw=plain`: fix it.

Now prove the new `?saw=plain` entry is `main`'s default, byte for byte:

```bash
node -e '
const fs=require("fs");
const grab=(f,k)=>{const s=fs.readFileSync(f,"utf8");const i=s.indexOf("exports[`"+k);if(i<0)throw new Error("no entry "+k);const a=s.indexOf("= `",i)+3;return s.slice(a,s.indexOf("`;",a));};
const mine=grab("src/lab/sdf-zombie/webgpu/march/__snapshots__/march-golden.test.ts.snap","march.wgsl split golden > keeps the ?saw=plain text byte-identical 1");
const main=grab("/private/tmp/claude-501/s/501105464036/scratchpad/main-golden.snap","march.wgsl split golden > keeps every string export byte-identical 1");
if(mine!==main){console.error("saw=plain differs from main default");process.exit(1)}console.log("saw=plain == main default");'
```

Expected: `saw=plain == main default`. If the entry keys differ from these, read the snap file for the real keys. Then re-record the default only:

```bash
npx vitest run src/lab/sdf-zombie/webgpu/march/march-golden.test.ts -t "keeps every string export byte-identical" -u
npx vitest run src/lab/sdf-zombie/webgpu/march/march-golden.test.ts
```

Expected: all pass.

- [ ] **Step 4: the rest of the checks**

```bash
npm run typecheck
npx vitest run src/lab/sdf-zombie/webgpu/march/
npx tsx scripts/module-index.ts --check
```

Fix what the merge broke (a pin that names `CROWN_MODE` where it now needs `WALL_SHADE_MODE`, a test that assumed crowns off). Regenerate the module index (`npx tsx scripts/module-index.ts`) if the check fails.

- [ ] **Step 5: commit the merge, then gate it**

```bash
git add -A && git commit   # the merge commit; body: the six resolutions in one line each, and the Co-Authored-By line
```

Run `scripts/chainsaw-gate.mjs` with the walls on and with `SAW_PLAIN=1`. Both must pass 64 of 64. Two things are new under the walls and need a look in the photos:

- **Crowns are on by default**, so the hit capture is now the merged crown-and-saw one in the default page (compiled before only under `?crown`).
- **The relief is on by default**, so the interior of the cut already carries the `layered` relief, and the walls take it at half depth (`crwHit`).

Read `C-still-bite-dry`, `D-dragged-bite-dry` and `C-walls-side-dry` and say what changed against the photos in `docs/dev-notes/2026-12-06-chainsaw/gate/` from before the merge. Record the bite's frame median (`timeDraws(60)`, printed by scenario C) for both runs: it is the baseline Task 5 compares against. Run each variant twice and discard the first run after server start (it reads 3 to 5 ms high).

- [ ] **Step 6: `npm run test:changed`**, fix, commit any follow-up as `fix(chainsaw): after the merge of main: <what>`.

---

### Task 2: the shaded pixel knows it is in a sawn cut

`woundMask`'s cut branch (`fields/wounds.wgsl.ts`, the block that starts `if ((fBits & 32) != 0) {` after `let fBits = i32(flags.x);`) already computes the slot frame at the shaded point and throws it away. It writes two globals for sawn cuts.

**Files:** `webgpu/march/saw-walls.ts`, `webgpu/march/saw-walls.test.ts`, `webgpu/march/fields/wounds.wgsl.ts`.

- [ ] **Step 1: the failing tests** (append to `saw-walls.test.ts`)

```ts
import { sawMaskGlobals, sawMaskReset, sawMaskWrite } from './saw-walls';
import { APPLY_WOUNDS } from '../march.wgsl';

describe('the sawn cut at the shaded pixel', () => {
  it('off: nothing', () => {
    expect(sawMaskGlobals(false)).toBe('');
    expect(sawMaskReset(false)).toBe('');
    expect(sawMaskWrite(false)).toBe('');
  });
  it('declares, resets and writes the two globals', () => {
    expect(sawMaskGlobals(true)).toContain('var<private> gSawCut: f32 = 0.0;');
    expect(sawMaskGlobals(true)).toContain('var<private> gSawAlong: vec3<f32>');
    expect(sawMaskReset(true)).toContain('gSawCut = 0.0;');
    // Sawn only (bit 7), and the strongest cut at the pixel wins the axis.
    expect(sawMaskWrite(true)).toContain('(fBits & 128) != 0 && cC > gSawCut');
    expect(sawMaskWrite(true)).toContain('gSawAlong = cAlong;');
  });
  it('sits in woundMask: reset with the tear globals, written in the cut branch before its continue', () => {
    const src = APPLY_WOUNDS;
    expect(src.indexOf('gSawCut = 0.0;')).toBeGreaterThan(src.indexOf('gWoundWetOnly = 0.0;'));
    const write = src.indexOf('gSawAlong = cAlong;');
    expect(write).toBeGreaterThan(src.indexOf('if ((fBits & 24) == 16) { gWoundWetOnly = max(gWoundWetOnly, cC); }'));
    expect(src.slice(write, write + 60)).toContain('continue;');
  });
});
```

If `APPLY_WOUNDS` is not the export that holds `woundMask`, use the one that does (`grep -n "fn woundMask" src/lab/sdf-zombie/webgpu/march -r`).

- [ ] **Step 2: run, see it fail**

`npx vitest run src/lab/sdf-zombie/webgpu/march/saw-walls.test.ts` → FAIL, `sawMaskGlobals` is not exported.

- [ ] **Step 3: the generators** (in `saw-walls.ts`, after `sawGlobals`)

```ts
/** Module scope: THE SAWN CUT AT THE SHADED PIXEL, written by woundMask's cut branch (fields/wounds.wgsl.ts) and read
 *  by the relief (wound-pom.wgsl.ts) and the meat colour (soldier-meat.wgsl.ts). gSawCut is the cut's footprint there
 *  (0 off every sawn cut), gSawAlong the along axis (world, unit) of the strongest sawn cut at the pixel. */
export function sawMaskGlobals(on: boolean = SAW_WALLS): string {
  if (!on) return '';
  return `\nvar<private> gSawCut: f32 = 0.0;\nvar<private> gSawAlong: vec3<f32> = vec3<f32>(0.0, 1.0, 0.0);`;
}
/** Beside woundMask's reset of gWoundTear. */
export function sawMaskReset(on: boolean = SAW_WALLS): string {
  return on ? '\n  gSawCut = 0.0;' : '';
}
/** In woundMask's cut branch, after its gWoundWetOnly write (cC, cAlong and fBits are that branch's own). */
export function sawMaskWrite(on: boolean = SAW_WALLS): string {
  return on ? '\n      if ((fBits & 128) != 0 && cC > gSawCut) { gSawCut = cC; gSawAlong = cAlong; }' : '';
}
```

- [ ] **Step 4: the three splices** (in `fields/wounds.wgsl.ts`; add the three names to the `saw-walls` import)

```ts
// 1. the reset, in woundMask:
  gWoundWetOnly = 0.0;${sawMaskReset()}
// 2. the write, in the cut branch:
      if ((fBits & 24) == 16) { gWoundWetOnly = max(gWoundWetOnly, cC); }${sawMaskWrite()}
      continue;
// 3. the declaration, at module scope:
var<private> gWoundWetOnly: f32 = 0.0;${sawMaskGlobals()}
```

The cut branch is the one whose next line is `continue;`. There is a second `gWoundWetOnly = max(` line further down for craters: not that one.

- [ ] **Step 5: run, golden, commit**

```bash
npx vitest run src/lab/sdf-zombie/webgpu/march/saw-walls.test.ts src/lab/sdf-zombie/webgpu/march/march-golden.test.ts
```

Expected: `saw-walls` passes; the golden's default entry alone fails. Re-record it (`-t "keeps every string export byte-identical" -u`), re-run, all pass.

```bash
npm run typecheck
git add -A && git commit -m "feat(chainsaw): the wound mask reports a sawn cut and its along axis at the shaded pixel"
```

---

### Task 3: the mulch relief

On a sawn pixel the relief takes the `mulch` preset in place of the page's, with its fibres along the cut (the chain tears along the slot), and no fat layer.

**Files:** `webgpu/march/wound-relief.ts`, `webgpu/march/body/blocks/post/wound-pom.wgsl.ts`, `webgpu/march/body/blocks/post/wound-pom.wgsl.test.ts`.

- [ ] **Step 1: the preset** (in `WOUND_RELIEF`, after `shred`)

```ts
  /** A chainsaw's slot: strands dragged along the cut with chunks torn out, deep and dark between (chosen per pixel
   *  on a sawn cut by wound-pom.wgsl.ts, whatever the page's preset; `?wpom=mulch` puts it on every wound). */
  mulch: { depth: 0.014, across: 150, along: 9, chunk: 75, fibreMix: 0.55, sharp: [0.4, 0.6], dark: 0.85, fatDepth: 0, fatFreq: 70 },
```

- [ ] **Step 2: the failing tests** (append to `wound-pom.wgsl.test.ts`; match its existing imports)

```ts
describe('the mulch on a sawn cut', () => {
  const on = woundPomBlock('wound', 'layered', true, true);
  const off = woundPomBlock('wound', 'layered', true, false);
  it('without the saw walls the block is the text it was', () => {
    for (const s of ['wpomSw', 'gSawCut', 'gSawAlong', 'wpomAc']) expect(off).not.toContain(s);
    expect(off).toContain('* 100.0');   // the page preset's across frequency, a literal
  });
  it('picks each relief term per pixel: the page preset, or the mulch on a sawn cut', () => {
    expect(on).toContain('let wpomSw = gSawCut > 0.5;');
    expect(on).toContain('let wpomAc = select(100.0, 150.0, wpomSw);');
    expect(on).toContain('let wpomAl = select(16.0, 9.0, wpomSw);');
    expect(on).toContain('let wpomCh = select(55.0, 75.0, wpomSw);');
    expect(on).toContain('let wpomFm = select(0.65, 0.55, wpomSw);');
    expect(on).toContain('let wpomS0 = select(0.2, 0.4, wpomSw);');
    expect(on).toContain('let wpomS1 = select(0.8, 0.6, wpomSw);');
    expect(on).toContain('let wpomDp = select(0.009, 0.014, wpomSw);');
    expect(on).toContain('let wpomDk = select(0.6, 0.85, wpomSw);');
  });
  it('runs the fibres along the cut and drops the fat layer there', () => {
    expect(on).toContain('if (wpomSw) { wpomA = normalize(qRot(wpomQ, gSawAlong)); }');
    expect(on).toMatch(/let wpomFat = select\(.+, 0\.0, wpomSw\);/);
  });
  it('declares every new local once', () => {
    for (const n of ['wpomSw', 'wpomAc', 'wpomAl', 'wpomCh', 'wpomFm', 'wpomS0', 'wpomS1', 'wpomDp', 'wpomDk']) {
      expect(on.split(`let ${n} =`)).toHaveLength(2);
    }
  });
});
```

- [ ] **Step 3: run, see it fail** (`woundPomBlock` takes three arguments; `wpomSw` is absent).

- [ ] **Step 4: the block.** In `wound-pom.wgsl.ts`:

Import `SAW_WALLS` from `'../../../saw-walls'`. Replace the `height` helper with one that takes its terms as strings:

```ts
/** The relief's terms as WGSL: a preset's literals, or the per-pixel locals a sawn cut picks between (below). */
interface ReliefTerms { across: string; along: string; chunk: string; fibreMix: string; chunkMix: string; s0: string; s1: string }
const literals = (r: WoundRelief): ReliefTerms => ({
  across: f(r.across), along: f(r.along), chunk: f(r.chunk), fibreMix: f(r.fibreMix), chunkMix: f(1 - r.fibreMix), s0: f(r.sharp[0]), s1: f(r.sharp[1]),
});
const PICKED: ReliefTerms = { across: 'wpomAc', along: 'wpomAl', chunk: 'wpomCh', fibreMix: 'wpomFm', chunkMix: '(1.0 - wpomFm)', s0: 'wpomS0', s1: 'wpomS1' };

/** The height at rest point `x` (an expression) into `out`, with the fibre frame wpomU, wpomV, wpomA and the fat
 *  layer's weight wpomFat in scope (wound-relief.ts says what each term is). `r` gives the fat layer; `T` the rest. */
const height = (r: WoundRelief, x: string, out: string, T: ReliefTerms = literals(r)) => {
  const ind = '\n              ';
  const muscle = `smoothstep(${T.s0}, ${T.s1}, 0.5 + 0.5 * (${T.fibreMix} * noise3(vec3<f32>(dot(${x}, wpomU) * ${T.across}, dot(${x}, wpomV) * ${T.across}, dot(${x}, wpomA) * ${T.along})) + ${T.chunkMix} * noise3(${x} * ${T.chunk} + vec3<f32>(7.0))))`;
  if (!(r.fatDepth > 0)) return `let ${out} = ${muscle};`;
  return `let ${out}M = ${muscle};${ind}let ${out} = mix(${out}M, smoothstep(0.3, 0.7, 0.5 + 0.5 * noise3(${x} * ${f(r.fatFreq)} + vec3<f32>(13.0))), wpomFat);`;
};
```

With `T = literals(r)` this must print exactly the text the old helper printed (the golden's `?saw=plain` entry proves it).

Change the signature and the body:

```ts
export function woundPomBlock(mode: PomMode, preset: WoundReliefName = WOUND_RELIEF_NAME, crown = /* keep this branch's default */, saw: boolean = SAW_WALLS): string {
  if (mode !== 'wound') return '';
  const r: WoundRelief = WOUND_RELIEF[preset];
  const m: WoundRelief = WOUND_RELIEF.mulch;
  const T = saw ? PICKED : literals(r);
  const D = saw ? 'wpomDp' : f(r.depth);
  const pick = (a: number, b: number) => `select(${f(a)}, ${f(b)}, wpomSw)`;
```

Then, inside the template:

1. Directly after the line `if (wpomCos > 0.05 && (-hitField.w > ...)) {`, emit when `saw`:

```ts
${saw ? `
      // A SAWN CUT (saw-walls.ts sawMaskWrite: gSawCut, gSawAlong): the mulch preset in place of the page's, term by
      // term, its fibres along the cut. Off a sawn cut every select returns the page preset's value.
      let wpomSw = gSawCut > 0.5;
      let wpomAc = ${pick(r.across, m.across)};
      let wpomAl = ${pick(r.along, m.along)};
      let wpomCh = ${pick(r.chunk, m.chunk)};
      let wpomFm = ${pick(r.fibreMix, m.fibreMix)};
      let wpomS0 = ${pick(r.sharp[0], m.sharp[0])};
      let wpomS1 = ${pick(r.sharp[1], m.sharp[1])};
      let wpomDp = ${pick(r.depth, m.depth)};
      let wpomDk = ${pick(r.dark, m.dark)};` : ''}
```

2. After `if (length(wpomAxR) > 1e-6) { wpomA = normalize(wpomAxR); }` emit `${saw ? '\n      if (wpomSw) { wpomA = normalize(qRot(wpomQ, gSawAlong)); }' : ''}`. (`wpomQ` turns world into rest, as `qRot(wpomQ, rd)` above it does.)

3. `wpomK` already reads `${D}`: no edit beyond `D`'s definition. Check both the crown and the no-crown variants of that line use `${D}`.

4. The fat weight: wrap the existing expression. Where the template has `let wpomFat = ${EXPR};` make it `let wpomFat = ${saw && r.fatDepth > 0 ? `select(${EXPR}, 0.0, wpomSw)` : EXPR};` (pull `EXPR` into a `const fat = ...` above the template so it is written once).

5. Every `${height(r, ..., ...)}` call passes `T` as its fourth argument (four calls: `wpomH` in the loop, `wpomH0`, `wpomHt`, `wpomHb`).

6. The darkening: `wpomShade = mix(1.0, ${saw ? '(1.0 - wpomDk) + wpomDk * wpomH0' : `${f(1 - r.dark)} + ${f(r.dark)} * wpomH0`}, wpomIn);`

`trace.wgsl.ts` calls `woundPomBlock(POM_MODE)`: the new parameter's default does the rest.

- [ ] **Step 5: run**

```bash
npx vitest run src/lab/sdf-zombie/webgpu/march/body/blocks/post/wound-pom.wgsl.test.ts src/lab/sdf-zombie/webgpu/march/march-golden.test.ts
```

Expected: the relief tests pass; in the golden only the default entry fails. Re-record it, re-run. If `?saw=plain` or `?pom=off` moved, `literals(r)` does not print the old text: diff the block against `git show HEAD:...`.

- [ ] **Step 6:** `npm run typecheck`, then

```bash
git add -A && git commit -m "feat(chainsaw): the mulch relief inside a sawn cut: its own preset, fibres along the slot"
```

---

### Task 4: the mulch is not a calm wound

Every cut is a wet-lip wound (`cut-wound.ts` sets `wetLip`), so inside a cut `wetOnly` is 1 and `soldier-meat.wgsl.ts` gives it the smooth arterial wall and calmed glints. A sawn cut drops most of that share.

**Files:** `webgpu/march/saw-walls.ts`, `webgpu/march/saw-walls.test.ts`, `webgpu/march/body/blocks/post/soldier-meat.wgsl.ts`.

- [ ] **Step 1: the failing test** (append to `saw-walls.test.ts`)

```ts
import { SAW_MULCH, sawWetCalm } from './saw-walls';
import { MARCH_TRACE_POST } from '../march.wgsl';

describe('a sawn cut is not a calm wet lip', () => {
  it('off: nothing', () => expect(sawWetCalm(false)).toBe(''));
  it('takes most of the wet-lip share off a sawn pixel', () => {
    expect(SAW_MULCH.raw).toBeGreaterThan(0.5);
    expect(SAW_MULCH.raw).toBeLessThanOrEqual(1);
    expect(sawWetCalm(true)).toBe(` * (1.0 - ${SAW_MULCH.raw} * smoothstep(0.1, 0.5, gSawCut))`);
  });
  it('sits on wetOnly in the meat block', () => {
    expect(MARCH_TRACE_POST).toContain(`let wetOnly = clamp(gWoundWetOnly / max(gWoundTear, 1e-4), 0.0, 1.0)${sawWetCalm(true)};`);
  });
});
```

- [ ] **Step 2: run, fail.**

- [ ] **Step 3: implement.** In `saw-walls.ts`:

```ts
/** THE MULCH's colour (the relief is wound-relief.ts `mulch`). raw: the share of a cut's wet-lip calm (soldier-meat's
 *  wetOnly: the smooth arterial wall, the calmed glints) a sawn cut loses, so its walls take the torn wound's rough
 *  red, clots and shattered glints. */
export const SAW_MULCH = { raw: 0.85 } as const;
/** A factor on soldier-meat's `wetOnly`. */
export function sawWetCalm(on: boolean = SAW_WALLS): string {
  return on ? ` * (1.0 - ${f(SAW_MULCH.raw)} * smoothstep(0.1, 0.5, gSawCut))` : '';
}
```

In `soldier-meat.wgsl.ts`: import `sawWetCalm`, and change the one line to

```ts
  let wetOnly = clamp(gWoundWetOnly / max(gWoundTear, 1e-4), 0.0, 1.0)${sawWetCalm()};
```

If the block is a plain string constant with no interpolation today, it stays a template literal; check that nothing else in it now needs escaping.

- [ ] **Step 4:** run both test files, re-record the default golden entry only, `npm run typecheck`, commit:

```bash
git add -A && git commit -m "feat(chainsaw): a sawn cut's walls lose the wet lip's calm: rough red, clots, glints"
```

---

### Task 5: look at the interior on the GPU

**Files:** `scripts/chainsaw-gate.mjs`.

- [ ] **Step 1: two close photos.** Scenario C (the still bite) and D (the dragged bite) take their dry shots through `dryShot(name, ...)`. After each, take one more from close in, looking into the slot: the camera about 0.4 m from the wound, on the cut's own normal, tilted 20 degrees off it along the slot so a wall and the floor are both in view. Name them `C-interior-dry` and `D-interior-dry` (the `SUFFIX` gives the `-plain` twins). Use the helpers the side photos (`C-walls-side-dry`) already use for placing the camera; read how they do it.

- [ ] **Step 2: run both ways** (walls on, `SAW_PLAIN=1`). Both must still pass every check, with no console or device errors (the boot check). Under `SAW_PLAIN=1` the interior is the page's `layered` relief: that is the control.

- [ ] **Step 3: look.** Read all four interior photos. The intent: inside the slot, stringy dark-red strands running the length of the cut with torn gaps between them, darker and rougher than the control's fat-and-fibre cross-section, glinting wet in points, no pale fat band under the lips. Say honestly what each shows. Faults to name if seen: strands across the slot (the axis is wrong: check `gSawAlong` against `qRot(wpomQ, ...)`'s direction), a hard edge where the mulch meets the lip (the `gSawCut > 0.5` step: soften by mixing the terms with `smoothstep(0.3, 0.7, gSawCut)` in place of the selects), speckle (the relief's step count against `depth` 0.014), no visible difference (the cut is too shallow at the pinned state: photograph the held bite H).

Tune `WOUND_RELIEF.mulch` and `SAW_MULCH.raw` in at most three rounds; update the pinned numbers in `wound-pom.wgsl.test.ts` (they restate the table, so read them from `WOUND_RELIEF` if you change values more than once). Re-record the default golden after each text change.

- [ ] **Step 4: cost.** Scenario C prints the bite's frame median. Compare with Task 1's baseline, same discipline (two runs each, first after server start discarded). The relief ran on these pixels before this task, with the same step count, so the expected change is within noise; report the numbers.

- [ ] **Step 5: commit** the gate changes and any tuning as two commits (`test(chainsaw): the gate photographs the slot's interior`, `fix(chainsaw): the mulch after its first look: <what>`). Copy the four interior photos and their `-plain` twins to `/private/tmp/claude-501/s/501105464036/scratchpad/m2c/`.

---

### Task 6: the blood level

**Files:** create `webgpu/saw-blood.ts`, `webgpu/saw-blood.test.ts`; modify `webgpu/game-chainsaw.ts`, `webgpu/game-chainsaw.test.ts`, `webgpu/game-seams-fire.ts`.

- [ ] **Step 1: the failing test** (`saw-blood.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { SAW_BLOOD, makeSawBlood, soakBlood, stepBlood } from './saw-blood';

describe('blood on the saw', () => {
  it('starts clean', () => expect(makeSawBlood().level).toBe(0));
  it('soaks while the chain is in a cut, by time not by frames', () => {
    const a = makeSawBlood(), b = makeSawBlood();
    soakBlood(a, 1);
    for (let i = 0; i < 60; i++) soakBlood(b, 1 / 60);
    expect(a.level).toBeCloseTo(SAW_BLOOD.perSec, 6);
    expect(b.level).toBeCloseTo(a.level, 6);
  });
  it('is full after a few seconds of grinding and stops there', () => {
    const b = makeSawBlood();
    soakBlood(b, 10);
    expect(b.level).toBe(1);
  });
  it('ignores a bad step', () => {
    const b = makeSawBlood();
    soakBlood(b, -1); soakBlood(b, NaN); soakBlood(b, Infinity);
    expect(b.level).toBe(0);
  });
  it('dries as the flail does', () => {
    const b = makeSawBlood();
    soakBlood(b, 10);
    stepBlood(b, 10);
    expect(b.level).toBeCloseTo(Math.exp(-10 / 120), 6);
  });
});
```

- [ ] **Step 2: run, fail** (no module).

- [ ] **Step 3: the module**

```ts
// src/lab/sdf-zombie/webgpu/saw-blood.ts
//
// BLOOD ON THE CHAINSAW (chainsaw milestone 2c): one level, 0 clean to 1 soaked, that the bar and the chain wear
// (game-chainsaw.ts draws it with the flail's recipe). It SOAKS by the second while the chain is in an open cut and
// DRIES as the flail's does (flail-blood.ts: the same level, the same 120 s). Pure: no three.
import { makeFlailBlood, setBloodLevel, stepBlood, type FlailBlood } from './flail-blood';

export const SAW_BLOOD = {
  /** Level gained per second in a cut: soaked after about three seconds of grinding. */
  perSec: 0.3,
} as const;

export type SawBlood = FlailBlood;
export const makeSawBlood = makeFlailBlood;

/** `dt` seconds with the chain in an open cut. */
export function soakBlood(b: SawBlood, dt: number): void {
  if (!(dt > 0) || !Number.isFinite(dt)) return;
  b.level = Math.min(1, b.level + SAW_BLOOD.perSec * dt);
}

export { setBloodLevel, stepBlood };
```

Run the test: PASS. If `stepBlood`'s tau is not 120 in `flail-blood.ts`, read it from `FLAIL_BLOOD.tauSec` in the test.

- [ ] **Step 4: the harness test** (append to `game-chainsaw.test.ts`, using its existing fixture: the helper that puts the bar in a body and ticks)

```ts
describe('chainsaw harness: blood on the saw', () => {
  it('is clean until the chain is in a cut, soaks while it grinds, and keeps the blood after', () => {
    const h = /* the fixture's harness with a body in reach, as the growing-cut tests build it */;
    expect(h.saw.debug().blood).toBe(0);
    h.saw.press();
    for (let i = 0; i < 120; i++) h.saw.tick(1 / 60);          // two seconds in the body
    const wet = h.saw.debug().blood;
    expect(wet).toBeGreaterThan(0.4);
    h.saw.release();
    for (let i = 0; i < 60; i++) h.saw.tick(1 / 60);
    expect(h.saw.debug().blood).toBeGreaterThan(wet * 0.98);    // it dries over minutes
    expect(h.saw.debug().blood).toBeLessThan(wet);
  });
  it('the seam sets the level, clamped', () => {
    const h = /* fixture */;
    h.saw.setBlood(2); expect(h.saw.debug().blood).toBe(1);
    h.saw.setBlood(-1); expect(h.saw.debug().blood).toBe(0);
  });
});
```

Write the fixture lines as the neighbouring tests do (read the file's `describe('chainsaw harness: the growing cut')` or its nearest equivalent).

- [ ] **Step 5: the harness.** In `game-chainsaw.ts`:

- `ChainsawDebug` gains `/** Blood on the bar and chain, 0 clean to 1 soaked (saw-blood.ts). */ blood: number;`
- `ChainsawHarness` gains `/** Gate and tuning seam: set the blood level (clamped to 0..1). */ setBlood(level: number): void;`
- In the closure: `const blood = makeSawBlood();`
- In `beat`, directly after `if (!bleedKey || cutId < 0) return;` add `soakBlood(blood, dt);` (the same condition as the gout: a cut is on the ring).
- In `tick`, after the `stepSaw` line: `stepBlood(blood, dt);`
- `debug()` returns `blood: blood.level`; `setBlood: (level) => { setBloodLevel(blood, level); }`.

In `game-seams-fire.ts`, beside `sawCut`: `sawSetBlood: (level: number) => ctx.weapon.chainsaw?.setBlood(level),`

- [ ] **Step 6:** `npx vitest run src/lab/sdf-zombie/webgpu/saw-blood.test.ts src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts`, `npm run typecheck`, `npx tsx scripts/module-index.ts`, commit:

```bash
git add -A && git commit -m "feat(chainsaw): the saw's blood level: it soaks in a cut and dries"
```

---

### Task 7: the bar and the chain wear the blood

The flail's recipe (`game-flail.ts`: `FLAIL_BLOOD_LOOK`, `bloodMask`, `bloodify`, the `bloodU` and `sheenU` uniforms), copied, with the saw's own masks. Read those four in `game-flail.ts` before writing a line: this task is a port of them.

**Files:** `webgpu/game-chainsaw.ts`, `scripts/chainsaw-gate.mjs`.

- [ ] **Step 1: the look table and the masks.** Add the TSL names `game-flail.ts` imports for its blood (from `'three/tsl'`: copy its import list, and add `uv`, `floor`, `mod` if they are not in it).

```ts
/** BLOOD ON THE SAW (saw-blood.ts): the flail's recipe (game-flail.ts FLAIL_BLOOD_LOOK, same colour and glint) with
 *  the saw's masks. The bar wears it from the tip back; the chain link by link, riding the chain. */
export const SAW_BLOOD_LOOK = {
  /** Saw-local z (three space, -z forward) of the bar's root and tip in the GLB's joined `Saw` mesh
   *  (scripts/model_chainsaw.py: the bar runs Blender Y 0.25 to 0.67; the exhaust ends at 0.245). */
  barRootZ: -0.25, barTipZ: -0.67,
  /** The stand-in's bar box, in its own geometry's z. */
  boxRootZ: 0.21, boxTipZ: -0.21,
  /** The mask at the bar's root, what the tip adds, and the streaks' share. */
  barBase: 0.55, barTip: 0.45, barStreak: 0.35,
  /** The chain: every link's floor and what its own roll adds. */
  chainBase: 0.75, chainLink: 0.5,
  /** Spatter back on the engine's front face (a mask ceiling: it shows only near a full soak). */
  spatter: 0.5,
} as const;
```

Inside `createChainsawHarness`, where the flail declares its uniforms:

```ts
  const bloodU = uniform(0);
  const sheenU = uniform(1);
  /** The chain's scroll in texture repeats, wrapped to the loop, and the loop's length in repeats (set on load). */
  const chainScrollU = uniform(0);
  let chainLoop = 1;
  const chainLoopU = uniform(1);

  type SawBloodPart = 'saw' | 'chain' | 'box';
  const bloodMask = (part: SawBloodPart) => {
    const p = positionGeometry;
    if (part === 'chain') {
      // One roll per link, riding the chain: the texture's own cell under this point, wrapped to the loop.
      const cell = mod(floor(uv().x.add(chainScrollU)), chainLoopU);
      const roll = mx_noise_float(vec3(cell.mul(1.618), 0.5, 0.25)).mul(0.5).add(0.5);
      return float(SAW_BLOOD_LOOK.chainBase).add(roll.mul(SAW_BLOOD_LOOK.chainLink));
    }
    const z0 = part === 'saw' ? SAW_BLOOD_LOOK.barRootZ : SAW_BLOOD_LOOK.boxRootZ;
    const z1 = part === 'saw' ? SAW_BLOOD_LOOK.barTipZ : SAW_BLOOD_LOOK.boxTipZ;
    const along = clamp(p.z.sub(z0).div(z1 - z0), 0, 1);          // 0 at the root, 1 at the tip
    const onBar = smoothstep(0, 0.05, along);                     // nothing behind the bar's root
    const streak = mx_noise_float(vec3(p.x.mul(40), p.y.mul(120), p.z.mul(9))).mul(0.5).add(0.5);
    const bar = onBar.mul(float(SAW_BLOOD_LOOK.barBase).add(along.mul(SAW_BLOOD_LOOK.barTip)).add(streak.mul(SAW_BLOOD_LOOK.barStreak)));
    if (part === 'box') return bar;
    const dots = smoothstep(0.55, 0.8, mx_noise_float(p.mul(55)).mul(0.5).add(0.5));
    return bar.add(float(1).sub(onBar).mul(dots).mul(SAW_BLOOD_LOOK.spatter));
  };
```

Check the bar's z range against the loaded mesh before trusting the two numbers: log the `Saw` mesh's `geometry.boundingBox` once (and the bounding box of the `SawMetal` primitive's part of it), compare with `barTip.position.z` (the `BarTip` node), fix the table, remove the log. The range in the table was derived from the model script, not measured.

- [ ] **Step 2: `bloodify`.** Port `game-flail.ts`'s `bloodify(root, part)` into the saw's closure, changing only: the mask is this file's `bloodMask`, the look constants it does not own come from `FLAIL_BLOOD_LOOK` (export it from `game-flail.ts` if it is not exported; import it), the hand subtree skip tests the saw's two hands (`right`, `left`), and the node is tracked with this harness's `vlights`. Keep its early return in deferred mode and its `isNodeMaterial` guard, its `lightsNode`, colour, roughness, metalness and glint lines as they are.

Call sites:

```ts
  vlights?.ownLights(rig);
  bloodify(bar, 'box');                      // the stand-in's bar; its engine box stays clean
```

and in the GLB load, after `vlights?.ownLights(saw);`:

```ts
        // The chain's loop in texture repeats: its UVs run 0..N round the loop (model_chainsaw.py), N whole.
        chainNode.traverse((o) => {
          const uvs = (o as THREE.Mesh).geometry?.getAttribute('uv');
          if (uvs) for (let i = 0; i < uvs.count; i++) chainLoop = Math.max(chainLoop, Math.round(uvs.getX(i)));
        });
        chainLoopU.value = chainLoop;
        bloodify(chainNode, 'chain');
        bloodify(sawNode, 'saw');            // walks past the chain (already done) if bloodify marks what it has cloned
```

`sawNode` contains `chainNode`. Make `bloodify` skip a mesh it has already given a blood material (a `userData.sawBlood = true` mark on the mesh, set when it swaps the material), and call it on the chain first.

- [ ] **Step 3: drive the uniforms.** In `updateRig`, beside `chainTex.offset.x = -(chainU % 1);`:

```ts
      // The same scroll for the chain's blood, wrapped to the loop and kept positive (the mask takes floor and mod).
      chainScrollU.value = chainLoop - (chainU % chainLoop);
      bloodU.value = blood.level;
```

`chainTex.offset.x` moves the sampled texture coordinate to `uv.x - (chainU % 1)`, so the cell under a point is `floor(uv.x - chainU)`; `chainLoop - (chainU % chainLoop)` is the same cell modulo the loop.

`sheenU`: drive it wherever the flail drives its own (`grep -n "sheenU.value" src/lab/sdf-zombie/webgpu/game-flail.ts`: in its `syncFill`). The saw's `syncFill()` becomes `{ const on = vlights?.syncFill(); sheenU.value = on ? 1 : FLAIL_BLOOD_LOOK.glintDark; }`, keeping whatever it returns today.

- [ ] **Step 4: tests.** The fixture has no renderer, so the material path does not run there. Assert what can be: `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts` still passes (the harness builds with the uniforms and the stand-in call under the stub ctx; if `bloodify` needs the renderer, guard it with `if (!renderer) return;` as the lights are guarded). `npm run typecheck`.

- [ ] **Step 5: the gate.** In `scripts/chainsaw-gate.mjs` add scenario `K` (blood), run before the wet scenarios:

1. Fresh boot state: `saw().blood === 0`.
2. Photograph the saw at rest: `K-saw-clean`.
3. `sawSetBlood(1)`, step a few frames, photograph: `K-saw-soaked`. Check a number: the mean red-minus-green over a crop of the bar's screen rectangle (project `saw().rig.grip` and `.tip`; the gate already has a projection helper for the bar exposure check) rises by a margin against the clean photo. Choose the margin from the two measured values and state both in the check's text.
4. `sawSetBlood(0)`. Hold a bite on a body for 2 simulated seconds: `saw().blood` is between 0.4 and 0.65 (`SAW_BLOOD.perSec` 0.3 a second from the moment the cut opens, less drying). Release, step 10 simulated seconds: the level fell by the factor `exp(-10/120)` within 0.01.
5. With the saw revving and soaked, two photos a few frames apart (`K-chain-a`, `K-chain-b`): no check, for the eye.

Run the gate both ways. Read `K-saw-clean`, `K-saw-soaked`, `K-chain-a`, `K-chain-b`. The intent: the bar red and wet from the tip back, heaviest at the tip, streaked along its length; the chain's links unevenly bloody; the engine clean but for a few dots at a full soak. Name what is wrong (a hard line at the bar's root, blood on the exhaust or handles, a chain that pops as the scroll wraps, pure white or black materials). Tune `SAW_BLOOD_LOOK` in at most three rounds.

- [ ] **Step 6: commit**

```bash
git add -A && git commit -m "feat(chainsaw): blood on the bar and the chain, the flail's recipe with the saw's masks"
```

and the gate as its own commit (`test(chainsaw): the gate soaks the saw, photographs it and times the drying`).

---

### Task 8: a pool for the saw's meat

Torn-meat chunks share one pool of 16, oldest out first. A saw grinding for four seconds would empty it of a teratoma's crater chunks. The saw's chunks get their own.

**Files:** `webgpu/saw-cut.ts`, `webgpu/saw-cut.test.ts`, `webgpu/game-mesh-gibs.ts`, `webgpu/game-meat-gib.ts`, and the tests beside the last two (find them: `ls src/lab/sdf-zombie/webgpu/game-mesh-gibs*.test.ts src/lab/sdf-zombie/webgpu/game-meat-gib*.test.ts src/lab/sdf-zombie/webgpu/meat-*.test.ts`).

- [ ] **Step 1: the failing tests.** In `saw-cut.test.ts`:

```ts
import { SAW_FLESH, fleshDue } from './saw-cut';

describe('flesh off the saw', () => {
  it('throws on its own clock, the first bit early', () => {
    let since = SAW_FLESH.everySec - SAW_FLESH.firstSec, thrown = 0;
    for (let i = 0; i < 120; i++) { const r = fleshDue(since, 1 / 60); since = r.since; thrown += r.n; }
    // two seconds: the first at firstSec, then one every everySec
    expect(thrown).toBe(1 + Math.floor((2 - SAW_FLESH.firstSec) / SAW_FLESH.everySec));
  });
  it('a long tick throws what it owes, capped at one beat of bits', () => {
    const r = fleshDue(0, 5);
    expect(r.n).toBe(SAW_FLESH.maxPerTick);
    expect(r.since).toBeLessThan(SAW_FLESH.everySec);
  });
  it('a bad step throws nothing', () => {
    expect(fleshDue(0.1, NaN)).toEqual({ n: 0, since: 0.1 });
    expect(fleshDue(0.1, -1)).toEqual({ n: 0, since: 0.1 });
  });
});
```

In the mesh-gib test file (or a new `game-mesh-gibs.test.ts` if none exists, built on whatever stub `spawnMeshGib`'s neighbours use; if it cannot be stubbed cheaply, cover the pool rule by extracting it as below and testing that):

```ts
import { MEAT_GIB_CAP, SAW_MEAT_GIB_CAP, meshGibPool, meshGibCap } from './game-mesh-gibs';

describe('mesh gib pools', () => {
  it('the saw has its own', () => {
    expect(meshGibPool('saw-meat')).toBe('saw-meat');
    expect(meshGibPool('meat')).toBe('meat');
    expect(meshGibPool('skull')).toBe('skull');
    expect(meshGibPool('anything')).toBe('mesh');
    expect(meshGibCap('saw-meat')).toBe(SAW_MEAT_GIB_CAP);
    expect(meshGibCap('meat')).toBe(MEAT_GIB_CAP);
  });
});
```

- [ ] **Step 2: run, fail.**

- [ ] **Step 3: `saw-cut.ts`**

```ts
/** FLESH OFF THE SAW (chainsaw milestone 2c): small torn chunks thrown from the cut while the chain is in it
 *  (game-bleed.ts throwSawFlesh, the meat meshes of game-meat-gib.ts in their own pool). */
export const SAW_FLESH = {
  /** One throw this often (s), the first this soon after the cut opens. */
  everySec: 0.22, firstSec: 0.12,
  /** Chunks per throw. */
  count: 1,
  /** flesh-bits.ts fleshBits `scale`: a radius of 1.2 to 2 cm, drawn 6 to 8 cm across (game-meat-gib meatSize). */
  scale: 0.4,
  /** The most throws one tick may owe (a hitch must not empty the pool in one frame). */
  maxPerTick: 2,
} as const;

/** The flesh clock: `since` seconds since the last throw, stepped by `dt`. `n` throws are due. */
export function fleshDue(since: number, dt: number): { n: number; since: number } {
  if (!(dt > 0) || !Number.isFinite(dt)) return { n: 0, since };
  const t = since + dt;
  const owed = Math.floor(t / SAW_FLESH.everySec);
  if (owed <= 0) return { n: 0, since: t };
  return { n: Math.min(owed, SAW_FLESH.maxPerTick), since: owed > SAW_FLESH.maxPerTick ? 0 : t - owed * SAW_FLESH.everySec };
}
```

(The first test starts the clock at `everySec - firstSec`, which is how the harness arms it when a cut opens.)

- [ ] **Step 4: `game-mesh-gibs.ts`.** Add `export const SAW_MEAT_GIB_CAP = 10;` with a comment (the saw's chunks: a grind never evicts a crater's). Lift the pool rule out of `spawnMeshGib`:

```ts
export type MeshGibPool = 'mesh' | 'meat' | 'saw-meat' | 'skull';
export function meshGibPool(tag: string): MeshGibPool {
  return tag === 'skull' || tag === 'meat' || tag === 'saw-meat' ? tag : 'mesh';
}
export function meshGibCap(tag: string): number {
  const pool = meshGibPool(tag);
  return pool === 'skull' ? SKULL_GIB_CAP : pool === 'meat' ? MEAT_GIB_CAP : pool === 'saw-meat' ? SAW_MEAT_GIB_CAP : MESH_GIB_CAP;
}
```

and in `spawnMeshGib` replace the local `poolOf` / `cap` with them (`const pool = meshGibPool(g.tag); const cap = meshGibCap(g.tag); const samePool = (q) => meshGibPool(q.tag) === pool;`). Behaviour for every existing tag is unchanged.

`grep -rn "tag === 'meat'" src/lab/sdf-zombie/webgpu` and read each hit: anything that treats meat chunks specially (the blood trails in `game-tick.ts`, the `meatChunks` seam, a clear on level reset) must decide about `'saw-meat'` too. Trails: yes, the saw's chunks leave them. The `meatChunks` seam: leave it on `'meat'` (its gate counts crater chunks); the saw's are read through `debris()`.

- [ ] **Step 5: `game-meat-gib.ts`.** `MeatGibLeaf.throw` gains a sixth parameter:

```ts
  /** `tag`: the mesh-gib pool it joins (game-mesh-gibs.ts): 'meat' (crater chunks), or 'saw-meat' (the chainsaw's). */
  throw(pos: Vec3, vel: Vec3, angVel: Vec3, r: number, from?: Vec3 | null, tag?: 'meat' | 'saw-meat'): boolean;
```

and the `spawnMeshGib` call passes `tag: tag ?? 'meat'`.

The pool warms only the size buckets a body's own gore asks for (`meatSizesFor(a.gore)`); a plain zombie asks for none, so the saw's first chunk would build its mesh in the gore frame. Add:

```ts
/** The size buckets the chainsaw throws on any body (saw-cut.ts SAW_FLESH.scale). */
export function sawMeatSizes(): number[] {
  const out = new Set<number>();
  const lo = meatSize(FLESH_BITS.size[0] * SAW_FLESH.scale), hi = meatSize(FLESH_BITS.size[1] * SAW_FLESH.scale);
  for (let s = lo; s <= hi + 1e-9; s += SIZE_STEP) out.add(meatSize(s / MEAT_LOOK.sizePerRadius));
  return [...out];
}
/** Every bucket to warm for a body: its own craters' and the saw's. */
export function warmSizesFor(gore: GoreTuning | null | undefined): number[] {
  return [...new Set([...meatSizesFor(gore), ...sawMeatSizes()])];
}
```

and both warm loops (`for (const size of meatSizesFor(a.gore))`, two sites) iterate `warmSizesFor(a.gore)`. Add a test beside `meatSizesFor`'s: `sawMeatSizes()` is non-empty, every value a multiple of `SIZE_STEP`, and `warmSizesFor(null)` equals it.

- [ ] **Step 6:** run the touched tests, `npm run typecheck`, commit:

```bash
git add -A && git commit -m "feat(gibs): a mesh-gib pool for the chainsaw's meat, warmed for every body"
```

---

### Task 9: the saw throws flesh

**Files:** `webgpu/game-bleed.ts`, `webgpu/game-chainsaw.ts`, `webgpu/game-chainsaw.test.ts`, `webgpu/game-main.ts`, `scripts/chainsaw-gate.mjs`.

- [ ] **Step 1: the failing harness test** (append to `game-chainsaw.test.ts`; the fixture's deps gain a `flesh` spy)

```ts
describe('chainsaw harness: flesh off the cut', () => {
  it('throws on its clock while a cut is open, from the bar\'s contact along the chain, and stops with the bite', () => {
    const flesh = vi.fn();
    const h = /* fixture with deps.flesh = flesh and a body in reach */;
    h.saw.press();
    for (let i = 0; i < 120; i++) h.saw.tick(1 / 60);
    const n = flesh.mock.calls.length;
    expect(n).toBeGreaterThanOrEqual(7);       // 2 s at 0.22 s, the first early
    expect(n).toBeLessThanOrEqual(10);
    const [actor, wound, point, chain] = flesh.mock.calls[0]!;
    expect(actor.id).toBe(h.saw.debug().cut!.actorId);
    expect(wound.sawn).toBe(true);
    expect(point).toHaveLength(3);
    expect(Math.hypot(chain[0], chain[1], chain[2])).toBeCloseTo(1, 3);
    expect(h.saw.debug().fleshThrown).toBe(n);
    h.saw.release();
    for (let i = 0; i < 60; i++) h.saw.tick(1 / 60);
    expect(flesh.mock.calls.length).toBe(n);
  });
  it('throws nothing with no dep', () => {
    const h = /* fixture without deps.flesh */;
    h.saw.press();
    for (let i = 0; i < 60; i++) h.saw.tick(1 / 60);
    expect(h.saw.debug().fleshThrown).toBe(0);
  });
});
```

- [ ] **Step 2: run, fail.**

- [ ] **Step 3: the harness.** In `game-chainsaw.ts`:

- `ChainsawDeps` gains

```ts
  /** One throw of flesh off the open cut `wound` at the bar's contact; `chain` is the way the chain runs there
   *  (game-bleed throwSawFlesh). Absent: none. */
  flesh?(a: ZombieActor, wound: Wound, point: Vec3, chain: Vec3): void;
```

- `ChainsawDebug` gains `/** Flesh throws asked of the dep since boot. */ fleshThrown: number;`
- State: `let sinceFlesh = 0, fleshThrown = 0;`
- Where a fresh cut is stamped (`writeCut`, the line `biteCuts++; cutsTotal++; sinceGout = 0;`), arm the clock: `sinceFlesh = SAW_FLESH.everySec - SAW_FLESH.firstSec;`
- In `beat`, after the gout block (still past the `if (!bleedKey || cutId < 0) return;` guard):

```ts
    if (deps.flesh) {
      const due = fleshDue(sinceFlesh, dt);
      sinceFlesh = due.since;
      for (let i = 0; i < due.n; i++) { deps.flesh(a, bleedKey, c.point, c.chain); fleshThrown++; }
    }
```

- `debug()` returns `fleshThrown`.

- [ ] **Step 4: `throwSawFlesh`** (in `game-bleed.ts`, after `throwGunFlesh`)

```ts
/** FLESH OFF THE CHAINSAW (saw-cut.ts SAW_FLESH): torn meat chunks off the open cut `wound` at the bar's contact
 *  `point`, thrown the way the chain runs and out of the skin (flesh-bits.ts fleshBits: the same cone, sizes and
 *  speeds as a crater's, at the saw's scale), into the saw's own pool (game-mesh-gibs 'saw-meat'). Mesh chunks only:
 *  until meat-chunks.glb has loaded the saw throws nothing (the SDF bits read as round blobs and cost a march each).
 *  Each actor has its own stream, salted apart from the flail's and the gun's. Returns the chunks thrown. */
const sawFleshStreams = new WeakMap<ZombieActor, () => number>();
export function throwSawFlesh(ctx: GameContext, a: ZombieActor, wound: Wound, point: Vec3, chain: Vec3): number {
  const meat = ctx.boot.meatGib;
  if (!meat?.ready()) return 0;
  let rand = sawFleshStreams.get(a);
  if (!rand) { rand = fleshRand((a.id * 2 + 1) ^ 0x5a770000); sawFleshStreams.set(a, rand); }
  const { normal } = woundEmitAnchorAndNormal(a.posed().prims, wound, a.pose().yaw, a.posed().split);
  const pieces = fleshBits(point, chain, normal, SAW_FLESH.count, rand, SAW_FLESH.scale);
  const from = actorSpawnCentre(ctx, a);
  for (const p of pieces) meat.throw(p.origin, p.vel, p.angVel, p.prims[0]?.radius ?? 0.016, from, 'saw-meat');
  return pieces.length;
}
```

`fleshBits` takes the blow's direction and keeps its part along the skin, adds the outward normal and world up: with `chain` as the blow the chunks leave along the chain's run, up and out of the cut.

In `game-main.ts`, the chainsaw's deps gain:

```ts
    // Flesh off the cut: torn meat in the saw's own pool (game-bleed throwSawFlesh).
    flesh: (a, w, point, chain) => { throwSawFlesh(ctx, a, w, point, chain); },
```

- [ ] **Step 5:** `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts src/lab/sdf-zombie/webgpu/saw-cut.test.ts`, `npm run typecheck`. Commit:

```bash
git add -A && git commit -m "feat(chainsaw): torn meat flies off the cut while the chain is in it"
```

- [ ] **Step 6: the gate.** In scenario H (the held bite on an unfrozen zombie; it runs last) or a new scenario `F` built the same way:

1. Wait for the meat mesh: poll `__sdfGame.meatChunks().pool !== null` and a ready flag if the seam has one (read `game-seams-debris.ts`); fail with a clear message after 10 s.
2. Before the bite: count `debris().meshGibs` by tag (read the seam's shape: it lists mesh gibs with tags). `saw-meat` is 0.
3. Hold a bite for 3 simulated seconds. Checks: `saw().fleshThrown` is between 10 and 16; the `saw-meat` count is above 0 and at most 10 (the cap); the `meat` count is what it was before the bite (the saw evicted none of it); every `saw-meat` chunk's position is finite and above the floor's y minus 0.05.
4. Photograph mid-bite and half a second after release: `F-flesh-mid`, `F-flesh-after`.
5. `meatChunks().pool.missed` did not rise during the bite (the warm sizes covered the saw's buckets). If the seam's pool stats cover only the `meat` tag, read how `missed` is counted first.

Run both ways. Read the two photos: chunks should be small dark-red torn pieces in the air and on the floor near the body, not slabs across the view and not specks. If they read too big or too many, tune `SAW_FLESH.scale` and `everySec` (update the pinned counts in the tests from the table, not by hand).

Boot time: the warm set grew by the saw's buckets for every body. Report cold-boot `drawOnce` (fresh Chrome profile) against the commit before Task 8, three runs each.

Frame time during the bite against Task 5's number, same discipline.

- [ ] **Step 7: commit** the gate (`test(chainsaw): the gate counts the saw's meat and photographs it`) and any tuning.

---

### Task 10: as built

**Files:** `docs/superpowers/specs/2026-12-06-chainsaw-design.md` (new section 12, and a correction in section 11), `docs/dev-notes/2026-12-06-chainsaw/NOTES.md`, `docs/tasks/combat-and-gore.md`, `TASKS.md`.

- [ ] **Step 1:** section 12, "Milestone 2c as built", in the manner of sections 10 and 11: what was built, every number that moved from this plan and why, the gate's count, the costs measured (and what was not measured), the faults seen in the photos, what is left. Plain factual prose; nothing that was not checked in the code or measured.
- [ ] **Step 2:** in section 11, correct the sentence that says `wound-pom.wgsl.ts` skips cut faces: `cutFace` is the head split's gate, and the relief has run inside cuts since `main` made it the default.
- [ ] **Step 3:** in spec section 4, correct "inside its cap of 24" (the SDF bits' cap is 10, they are off by default, and the saw throws mesh chunks from its own pool of 10).
- [ ] **Step 4:** the notes (a "Milestone 2c" section: how to run scenario K and the flesh scenario, what the photos showed), `docs/tasks/combat-and-gore.md` (2c's state; the two wall faults carried forward as their own item), `TASKS.md` (one line).
- [ ] **Step 5:** `npx tsx scripts/module-index.ts --check`, `npm run typecheck`, `npm run test:changed`, commit:

```bash
git add -A && git commit -m "docs(chainsaw): milestone 2c as built"
```

---

## Risks

- **The merge (Task 1) is the largest unknown.** Six conflicts in files this branch rewrote, and two defaults (crowns, the relief) that the walls have only been compiled under as flags. If the gate does not pass after the merge, fix that before anything else; do not start Task 2 on a red gate.
- **The mulch may not read.** A saw's slot is 3.5 cm wide and up to 15 cm deep; the camera mostly sees it edge-on past the walls. If the interior photos show no difference worth the code, say so: Task 4's colour change is the cheaper half and may be enough alone.
- **`gSawCut > 0.5` is a step.** The mask's footprint fades over the lip, so the preset switches along a line just inside it. The relief is already faded out there by its skin-depth gate, which should hide it; Task 5 names the fix if it shows.
- **Two sawn cuts crossing:** the stronger footprint's axis wins per pixel, so the fibres change direction along a line where they cross. Accepted.
- **The saw's blood material is TSL written from the flail's by reading, not compiled.** Task 7's gate boot is its first compile. The chain's per-link roll depends on the chain's UVs running a whole number of repeats round the loop, as the model script says; a pop at the wrap in `K-chain-a/b` means that is not what the GLB holds.
- **Replay:** mesh chunks are not in the sim-state hash, but their blood trails are droplets, which are. Whether `meat-chunks.glb` has loaded when the saw first bites therefore changes a recording's hash. The gun's crater flesh has the same property today. If demo replay must be exact with the saw, the trails for `saw-meat` have to go (one line in `game-tick.ts`); decide when it bites.
- **Boot time:** the saw's size buckets are warmed for every body in every room light list. Task 9 measures it; if it costs more than a few milliseconds, warm them lazily on the saw's first equip instead.
