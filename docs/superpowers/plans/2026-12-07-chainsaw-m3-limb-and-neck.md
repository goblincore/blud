# Chainsaw Milestone 3 (cutting through a limb and the neck) Implementation Plan

> **For agentic workers:** implement task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A held saw cut that gets deep enough goes through: an arm or a leg comes off where the bar is (not at a
joint), a neck cut takes the head off, the piece is pushed along the chain, the stump wears a short torn collar, and
the saw kicks back.

**Spec:** `docs/superpowers/specs/2026-12-06-chainsaw-design.md` — read sections 2, 5 and 12 first. This plan departs
from section 5 in the ways listed under "What reading the code changed".

**Architecture:** The through test and the cut's place on the limb are pure functions in `webgpu/saw-cut.ts`. The cut
itself is a new pure module, `plane-sever.ts`, that shortens the one primitive the bar crossed in place (the live body
keeps its primitive order) and hands the far half and everything beyond it to the existing chunk path. The actor gains
one method, `sawThrough`, that runs it through the existing `detach`. No shader text changes: the stump's collar is the
crown wall that already ships, selected by the stump wound's own fields.

**Tech Stack:** TypeScript, three.js WebGPU + TSL, WGSL string modules, Vitest, headless-Chrome capture scripts
(`scripts/*.mjs`).

---

## What reading the code changed

| Spec section 5 says | What the code says | This plan |
| --- | --- | --- |
| `planeSever` walks the body's connectivity out from the cut cluster | There is no graph. Six flat clusters; inside one, `chainOrder` gives root-to-tip order, and `severDistal` already takes "everything after prim N" | Partition by chain position inside the struck cluster |
| A crossed primitive is copied to both sides, each sealed and capped at the plane by `gib-parts`'s cap | A cap is a `sub` sphere of radius 0.6 m or more, and the march subtracts every `sub` prim from the WHOLE body. On the live body it would erase the torso | The live body's half is shortened in place (same index, endpoint moved). No cap prim on the live body. The piece keeps the existing torn-end look |
| The cut is on the plane the bar is on | With no cap, a capsule's end is square to its own axis whatever the plane | The cut is WHERE the blade plane crosses the limb's axis, square to the limb. An oblique face needs flat caps, which milestone 4 has to solve for the torso anyway |
| The stump wound is flagged `sawn` | `sawn` (128) is only uploaded for a cut-shaped wound and only read inside the cut branch | The stump is a crater with `carveN`, `carveDepth` and `crown: true`: the crown's revolved wall round the stump's axis, with today's shader. The march golden does not move |
| A neck cut goes through the head-pop path | The head pop swells and bursts the skull into debris; it is the slug's look. A blade's decapitation today is the flying head (`severLimb('head')`) | A sawn neck sends the head off whole, pushed along the chain, and forces the collapse |
| The mesh skeleton needs a clip plane on a crossed bone; least certain part | `severDistal` already splits a spanning bone prim at a plane, and the mesh skeleton re-meshes the shortened segment from the new bone prims (a new `revision`). A piece never has mesh bones | Reuse that bone split. No clip plane. The gate photographs the stump's bone to confirm |
| The through test compares depth to thickness | `bite.depth` is capped at `CUT.maxDepth` 0.15 m and a forearm is about 0.08 m thick, so a forearm would go through in 0.2 s | The test also needs `SAW_THROUGH.minSec` of bite |

Also found:

- **A shortened leg prim would not follow its bone.** `rig-bind.ts` turns an endpoint's offset with its bone only for
  arm bones and `rigid` prims; everything else turns by body yaw. A shin cut mid-length has an endpoint far from any
  joint. Task 2 adds a `stub` mark that binds such a prim to its own bone.
- **`posedDetachedChunk` assumes a piece prim is a whole source prim.** Task 2 adds the span of the source it covers.
- **Soldiers and soft bodies are out.** `sawThrough` refuses the soldier family and soft targets; the spec scopes limb
  cuts to gore bodies.

## What this plan does NOT build

- The torso cut (milestone 4), flat caps, an oblique cut face.
- The mulched look on the stump's face (the mulch is keyed on cut-shaped wounds).
- A jointed ragdoll for a multi-part piece (a piece is one rigid chunk, as every severed limb is today).
- The two wall faults from 2b, the wall colour, the chunk lighting, the demo-replay hole from 2c.
- Sawing soldiers, cultists, or a piece that has already come off.

## Rules for every task

- **Port-ready by construction (release is a Rust + wgpu port — production scope §4.6):**
  - Game logic goes in a **pure, renderer-free module with its own tests** (no `three` import; plain data in, plain
    data out). The renderer-facing module only reads that logic's output and writes uniforms/objects.
  - State lives on `ctx` (`GameContext` slices) or inside a feature module — never as new `main()` bindings
    (`npm test -- game-context-coverage`).
  - Keep the simulation deterministic (seeded RNG, sim-time clocks, no wall-clock in logic) and console/capture seams
    in plain data.
- Work ONLY in this worktree. Never `git stash`. `node_modules` is symlinked — do not reinstall.
- **Targeted tests only** (`npx vitest run <path>`, or `npm run test:changed`) plus `npm run typecheck`. Never the
  full suite locally: CI runs it on every push.
- **Headless capture only.** The gate is `scripts/chainsaw-gate.mjs`; it starts its own servers through
  `scripts/lab-servers.sh` under bash on ports 5247/9247. Never touch a server you did not start (5273 is the
  owner's). Leave 5247/9247 free.
- **Prove visual and performance claims with a number** and look at the images yourself (Read the PNGs).
- **No march shader text changes in this plan.** If a task seems to need one, stop and report. The march golden
  (`webgpu/march/march-golden.test.ts`) must pass untouched at the end of every task.
- **Primitive order is sacred.** Never add, remove or reorder a primitive of the live body (`sever.ts` explains why).
- Commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push.
- Extracted Blood assets are dev placeholders — never commit them.
- If `npx tsx scripts/module-index.ts --check` fails, regenerate the index and commit it with the task.

All source paths below are under `src/lab/sdf-zombie/`.

## File structure

| File | Change | Responsibility |
| --- | --- | --- |
| `plane-sever.ts` | create | `planeSever`: shorten the crossed prim, kill the distal prims, build the chunk and the stump wound. `woundsAfterPlane`: keep and re-anchor the wounds on the shortened prim |
| `plane-sever.test.ts` | create | |
| `sever.ts` | modify | Lift the bone split out of `severDistal` as `splitBonesAtPlane`; export `toLocalApprox`; `ChunkGroup.sourceSpans` |
| `types.ts` | modify | `Primitive.stub?: true` |
| `rig-bind.ts` | modify | A `stub` prim binds to its own bone |
| `detached-pose.ts` | modify | Honour `sourceSpans` |
| `webgpu/saw-cut.ts` | modify | `SAW_THROUGH`, `fleshThickness`, `throughDue`, `nearThrough`, `cutAlong` |
| `webgpu/game-actor.ts` | modify | `sawThrough`; `detach` takes a launch velocity; `DetachedPiece.vel` |
| `webgpu/game-main.ts` | modify | The sever dispatch passes `piece.vel` to `spawnChunkPiece` |
| `webgpu/game-chainsaw.ts` | modify | The through test on the beat, the sever, the kickback, the last-stretch judder and spray |
| `webgpu/game-seams-fire.ts` | modify | Seam `sawThrough` |
| `scripts/chainsaw-gate.mjs` | modify | Scenarios T (forearm), U (shin), N (neck) |

---

### Task 1: the bone split, shared

**Files:** modify `sever.ts`; test `sever-bones.test.ts` (existing).

- [ ] **Step 1: Write the failing test.** In `sever-bones.test.ts`, add:

```ts
import { splitBonesAtPlane } from './sever';

it('splitBonesAtPlane matches what severDistal does to the bones', () => {
  const body = buildZombie();                       // use this file's existing body fixture helper
  const cluster = body.clusters.find(c => c.limb === 'armL')!;
  const order = chainOrder(body, cluster);
  const cut = { limb: 'armL' as const, fromPrim: order[2]! };
  const viaSever = severDistal(body, cut);
  const prox = body.prims[order[1]!]!, dist = body.prims[order[2]!]!;
  const joint = jointPoint(prox, dist);
  const mid: Vec3 = [(dist.a[0] + dist.b[0]) / 2, (dist.a[1] + dist.b[1]) / 2, (dist.a[2] + dist.b[2]) / 2];
  const n = normalize(sub(mid, joint));
  const split = splitBonesAtPlane(body, body.clusters.indexOf(cluster), joint, n);
  expect(split.body).toEqual(viaSever.body.bonePrims);
  expect(split.chunk).toEqual(viaSever.chunk.bones);
  expect(split.sourceBoneIndices).toEqual(viaSever.chunk.sourceBoneIndices);
});
```

Use whatever body fixture the file already builds; import `chainOrder`, `jointPoint` from `./connectivity` and the
vector helpers from `./vec`.

- [ ] **Step 2: Run it.** `npx vitest run src/lab/sdf-zombie/sever-bones.test.ts` — expect FAIL, `splitBonesAtPlane`
  is not exported.

- [ ] **Step 3: Implement.** In `sever.ts`, move the loop over `body.bonePrims` out of `severDistal` (the block that
  starts `for (const [boneIndex, b] of (body.bonePrims ?? []).entries())`) into:

```ts
/** Split one cluster's bones against the plane through `at` with normal `n` (unit, toward the side that leaves).
 *  Wholly near bones stay; wholly far ones go dead on the body and live to the chunk; a spanning bone is cut at the
 *  plane, radius interpolated, bend dropped. The body's bone count is unchanged. */
export function splitBonesAtPlane(body: BuildResult, clusterIdx: number, at: Vec3, n: Vec3):
  { body: Primitive[]; chunk: Primitive[]; sourceBoneIndices: number[] } {
  const bodyBones: Primitive[] = [], chunkBones: Primitive[] = [], sourceBoneIndices: number[] = [];
  for (const [boneIndex, b] of (body.bonePrims ?? []).entries()) {
    if (b.cluster !== clusterIdx || b.dead) { bodyBones.push(b); continue; }
    const da = dot(sub(b.a, at), n), db = dot(sub(b.b, at), n);
    if (da <= 0 && db <= 0) { bodyBones.push(b); continue; }
    if (da > 0 && db > 0) { bodyBones.push({ ...b, dead: true }); chunkBones.push({ ...b, dead: false }); sourceBoneIndices.push(boneIndex); continue; }
    const t = da / (da - db);
    const cutP = lerp(b.a, b.b, t);
    const r1 = b.radius, r2 = b.radiusB ?? b.radius;
    const rCut = r1 + (r2 - r1) * t;
    const proxHalf: Primitive = da <= 0 ? { ...b, b: cutP, radiusB: rCut, bend: undefined } : { ...b, a: cutP, radius: rCut, bend: undefined };
    const distHalf: Primitive = da <= 0 ? { ...b, a: cutP, radius: rCut, bend: undefined, dead: false } : { ...b, b: cutP, radiusB: rCut, bend: undefined, dead: false };
    bodyBones.push(proxHalf); chunkBones.push(distHalf); sourceBoneIndices.push(boneIndex);
  }
  return { body: bodyBones, chunk: chunkBones, sourceBoneIndices };
}
```

`severDistal` calls it with `joint` and `nrm` and uses the three results where it used its locals. Also change
`function toLocalApprox` to `export function toLocalApprox` (Task 3 uses it).

- [ ] **Step 4: Run.** `npx vitest run src/lab/sdf-zombie/sever-bones.test.ts src/lab/sdf-zombie/sever.test.ts` —
  expect PASS, with no existing test changed.

- [ ] **Step 5: Commit.** `refactor(sever): the bone split at a plane is its own function`

---

### Task 2: a shortened prim rides its bone, and a piece knows which part of its source it is

**Files:** modify `types.ts`, `rig-bind.ts`, `sever.ts`, `detached-pose.ts`; tests `rig-bind.test.ts`,
`detached-pose.test.ts` (both existing).

- [ ] **Step 1: The type.** In `types.ts`, on `Primitive`, beside `rigid?`:

```ts
  /** A limb prim the saw cut short (plane-sever.ts): one end no longer sits on a joint, so both ends ride the prim's
   *  own bone (rig-bind bindPrim), as a `rigid` prim's do. Nothing else reads it. */
  stub?: true;
```

In `sever.ts`, on `ChunkGroup`, after `sourceIndices`:

```ts
  /** For each chunk prim, the part [t0, t1] of its source prim's a-to-b it covers; absent or null means all of it. */
  sourceSpans?: ([number, number] | null)[];
```

- [ ] **Step 2: Failing rig test.** In `rig-bind.test.ts`:

```ts
it('a stub shin follows its bone when the knee bends', () => {
  const body = buildZombie();                                    // this file's fixture
  const i = body.prims.findIndex(p => p.bone === 'shin.l' && p.a !== p.b && len(sub(p.b, p.a)) > 0.1);
  const p = body.prims[i]!;
  const mid = lerp(p.a, p.b, 0.5);
  const cutBody = { ...body, prims: body.prims.map((q, k) => k === i ? { ...q, b: mid, stub: true as const } : q) };
  const bound = bindRig(cutBody);
  // Swing the shin's tail joint 0.2 m forward and pose.
  const bone = cutBody.bones.get('shin.l')!;
  const swung = moveRigPoint(bound, bone.tail, [0, 0, 0.2]);    // use the helper this file already has for moving a rig point; if none, set bound.rig.points[k].pos directly for the point at bone.tail
  const posed = applyRig(cutBody, swung, 0);
  const q = posed.prims[i]!;
  // The stub's free end stays ON the bone's line: its distance to the segment head->tail' is under 1 cm.
  const head = pointPos(swung, bone.head), tail = pointPos(swung, bone.tail);
  expect(distToSegment(q.b, head, tail)).toBeLessThan(0.01);
  // Without the mark it does not.
  const plain = { ...body, prims: body.prims.map((r, k) => k === i ? { ...r, b: mid } : r) };
  const posedPlain = applyRig(plain, moveRigPoint(bindRig(plain), bone.tail, [0, 0, 0.2]), 0);
  expect(distToSegment(posedPlain.prims[i]!.b, head, tail)).toBeGreaterThan(0.03);
});
```

Write the two small local helpers (`pointPos`, `distToSegment`) in the test if the file has none. If `a` rather than
`b` is the shin's distal end in the fixture, cut that end instead.

- [ ] **Step 3: Run.** `npx vitest run src/lab/sdf-zombie/rig-bind.test.ts -t "stub shin"` — expect FAIL on the
  first expectation.

- [ ] **Step 4: Implement.** In `rig-bind.ts` `bindPrim`, change the first line of the rigid branch:

```ts
    const own = (p.rigid || p.stub) && p.bone ? body.bones.get(p.bone) : undefined;
```

and extend the comment above it: "`stub`: a limb prim the saw cut short binds the same way".

- [ ] **Step 5: Run.** Same command — PASS. Then the whole file: `npx vitest run src/lab/sdf-zombie/rig-bind.test.ts`
  — PASS with nothing else changed.

- [ ] **Step 6: Failing pose test.** In `detached-pose.test.ts`:

```ts
it('a piece prim that is the far half of its source is placed on the far half of the posed prim', () => {
  const rest = buildZombie();
  const posed = posedCopy(rest);                                 // this file's way of making a posed body
  const i = rest.prims.findIndex(p => p.bone === 'foreArm.l' && len(sub(p.b, p.a)) > 0.1);
  const src = rest.prims[i]!;
  const half = { ...src, a: lerp(src.a, src.b, 0.5), dead: false };
  const chunk = { limb: 'armL' as const, prims: [half], sourceIndices: [i], sourceSpans: [[0.5, 1] as [number, number]], bones: [], origin: lerp(half.a, half.b, 0.5), tornAt: [half.a] };
  for (const legacy of [true, false]) {
    const out = posedDetachedChunk(rest, posed, chunk, 0, legacy);
    const want = lerp(posed.prims[i]!.a, posed.prims[i]!.b, 0.5);
    expect(len(sub(out.prims[0]!.a, want))).toBeLessThan(0.005);
    expect(len(sub(out.prims[0]!.b, posed.prims[i]!.b))).toBeLessThan(0.005);
  }
});
```

- [ ] **Step 7: Run** — expect FAIL (the non-legacy path returns the whole posed prim; the legacy fit is skewed).

- [ ] **Step 8: Implement.** In `detached-pose.ts`:

```ts
  const span = (n: number): [number, number] => chunk.sourceSpans?.[n] ?? [0, 1];
  const part = (q: Primitive, n: number): { a: Vec3; b: Vec3 } => {
    const [t0, t1] = span(n);
    return { a: add(q.a, scale(sub(q.b, q.a), t0)), b: add(q.a, scale(sub(q.b, q.a), t1)) };
  };
```

In the loop that fills `restPts`/`posedPts`, push `part(q, n).a` and `part(q, n).b` in place of `q.a, q.b`. In the
non-legacy `prims` map, return `{ ...visible, ...part(visible, n), radius: p.radius, radiusB: p.radiusB, bend: p.bend, dead: false }`
in place of `{ ...visible, dead: false }` when `chunk.sourceSpans?.[n]` is set, and leave it as it is otherwise.

- [ ] **Step 9: Run.** `npx vitest run src/lab/sdf-zombie/detached-pose.test.ts` — PASS, nothing else changed.

- [ ] **Step 10: Commit.** `feat(sever): a prim cut short rides its bone, and a piece prim can be part of its source`

---

### Task 3: `plane-sever.ts`

**Files:** create `plane-sever.ts`, `plane-sever.test.ts`.

**What it does.** `PlaneCut = { limb, primIdx, t }`: cut the limb square across at parameter `t` of prim `primIdx`
(0 at `a`, 1 at `b`). In rest space, on the rest body, like every sever.

- The struck prim must be a live `add` prim of an alive, non-torso cluster, with length. If it is a point prim (a
  shoulder ball, a fist, an ankle), the cut falls back to the joint: `severDistal({ limb, fromPrim: primIdx })`, or
  `severLimb(body, limb)` when it is the first prim of the chain.
- `t` is clamped to `[PLANE_SEVER.minT, 1 - PLANE_SEVER.minT]` measured from each end, so neither half is a sliver.
- **Which end is distal:** the end nearer the next prim in `chainOrder` (or, for the last prim, the end farther from
  the previous one).
- **Body:** the struck prim keeps its index; its distal endpoint moves to the cut point pulled back along the axis by
  `PLANE_SEVER.pullBack` × the radius there (a capsule's round end reaches a radius past its endpoint); the radius at
  the moved end is interpolated; `bend` is dropped; `stub: true`. Every later prim in the chain goes `dead`.
- **Chunk:** a live copy of the struck prim's far half (its near endpoint pushed out by the same pull-back) and live
  copies of the later prims; `sourceIndices` and `sourceSpans` to match; bones from `splitBonesAtPlane` at the cut
  point with the normal along the axis toward the distal end; `tornAt: [cut point]`; `origin` the mean of the chunk
  prims' midpoints.
- **Stump wound:** a crater on the struck prim at the cut point, wearing the crown:

```ts
{ injuryIgnored: true, primIdx, local: toLocalApprox(stubPrim, cutPoint), radius: rCut * PLANE_SEVER.stumpRadius,
  type: 'blast', ageSec: 0, carveN: <prim-local unit vector from the cut point toward the proximal end>,
  carveDepth: rCut * PLANE_SEVER.stumpDepth, crown: true }
```

`carveN` is prim-local. Find how `stampCut` in `cut-wound.ts` turns a world inward direction into `carveN`
(`worldDirToWoundLocal` in `damage.ts`) and use the same call at yaw 0 on the rest body.

- [ ] **Step 1: Write the failing tests.** `plane-sever.test.ts`, using the same zombie fixture `sever.test.ts` uses:

```ts
import { describe, expect, it } from 'vitest';
import { planeSever, PLANE_SEVER, woundsAfterPlane } from './plane-sever';
import { chainOrder } from './connectivity';
import { sdBodyClosed } from './validate';
import { woundWorldPos } from './damage';
import { add, len, lerp, scale, sub } from './vec';

const forearm = (body: BuildResult) => body.prims.findIndex(p => p.bone === 'foreArm.l' && len(sub(p.b, p.a)) > 0.1);

describe('planeSever', () => {
  it('shortens the struck prim in place and kills everything beyond it', () => {
    const body = buildZombie();
    const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    expect(r.body.prims.length).toBe(body.prims.length);
    expect(r.body.clusters).toEqual(body.clusters);                       // the arm stays alive
    const order = chainOrder(body, body.clusters.find(c => c.limb === 'armL')!);
    const pos = order.indexOf(i);
    for (const k of order.slice(0, pos)) expect(r.body.prims[k]).toBe(body.prims[k]);
    for (const k of order.slice(pos + 1)) expect(r.body.prims[k]!.dead).toBe(true);
    const stub = r.body.prims[i]!;
    expect(stub.stub).toBe(true); expect(stub.dead).toBeFalsy(); expect(stub.bend).toBeUndefined();
    expect(len(sub(stub.b, stub.a))).toBeLessThan(len(sub(body.prims[i]!.b, body.prims[i]!.a)) * 0.6);
  });

  it('gives the far half and the later prims to the chunk, with their spans', () => {
    const body = buildZombie(); const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    expect(r.chunk.sourceIndices![0]).toBe(i);
    expect(r.chunk.sourceSpans![0]![1]).toBe(1);
    expect(r.chunk.sourceSpans![0]![0]).toBeGreaterThan(0.45);
    expect(r.chunk.sourceSpans!.slice(1).every(s => s === null)).toBe(true);
    expect(r.chunk.prims.every(p => !p.dead)).toBe(true);
    expect(r.chunk.tornAt.length).toBe(1);
  });

  it('leaves the rest of the field alone', () => {
    const body = buildZombie(); const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const torso = body.clusters.find(c => c.limb === 'torso')!.center;
    for (const d of [[0, 0, 0], [0.05, 0.1, 0], [0, -0.2, 0.05]] as Vec3[])
      expect(sdBodyClosed(add(torso, d), r.body)).toBe(sdBodyClosed(add(torso, d), body));
  });

  it('the stub ends at the cut and the piece starts there', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!; const cut = lerp(src.a, src.b, 0.5);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    // 1 cm proximal of the cut is flesh on the body; 3 cm distal is air on the body and flesh on the piece.
    const ax = scale(sub(src.b, src.a), 1 / len(sub(src.b, src.a)));
    expect(sdBodyClosed(add(cut, scale(ax, -0.01)), r.body)).toBeLessThan(0);
    expect(sdBodyClosed(add(cut, scale(ax, 0.03)), r.body)).toBeGreaterThan(0);
    const piece = { prims: r.chunk.prims, clusters: [{ id: 0, limb: 'armL' as const, start: 0, count: r.chunk.prims.length, center: cut, radius: 1, alive: true }] };
    expect(sdBodyClosed(add(cut, scale(ax, 0.03)), piece)).toBeLessThan(0);
  });

  it('clamps a cut near an end, and falls back to the joint on a point prim', () => {
    const body = buildZombie(); const i = forearm(body);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.99 });
    const src = body.prims[i]!, stub = r.body.prims[i]!;
    expect(len(sub(stub.b, stub.a))).toBeLessThan(len(sub(src.b, src.a)) * (1 - PLANE_SEVER.minT) + 1e-6);
    const order = chainOrder(body, body.clusters.find(c => c.limb === 'armL')!);
    const fist = order[order.length - 1]!;
    const f = planeSever(body, { limb: 'armL', primIdx: fist, t: 0.5 });
    expect(f.body.prims[fist]!.dead).toBe(true);
    expect(f.chunk.sourceSpans).toBeUndefined();
  });

  it('refuses the torso, a dead prim and a dead cluster', () => {
    const body = buildZombie();
    const t = body.prims.findIndex(p => p.limb === 'torso');
    expect(planeSever(body, { limb: 'torso', primIdx: t, t: 0.5 }).chunk.prims.length).toBe(0);
  });

  it('the stump wound is a capped, crowned crater at the cut, facing into the stub', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!; const cut = lerp(src.a, src.b, 0.5);
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const w = r.stumpWound!;
    expect(w.primIdx).toBe(i); expect(w.crown).toBe(true); expect(w.carveDepth).toBeGreaterThan(0);
    expect(len(sub(woundWorldPos(r.body.prims, w, 0), cut))).toBeLessThan(0.02);
  });
});

describe('woundsAfterPlane', () => {
  it('keeps a wound on the near half where it was and drops one on the far half', () => {
    const body = buildZombie(); const i = forearm(body);
    const src = body.prims[i]!;
    const near = woundAt(body, i, lerp(src.a, src.b, 0.2)), far = woundAt(body, i, lerp(src.a, src.b, 0.8));  // helper: a pellet wound whose local is toLocalApprox(src, point)
    const r = planeSever(body, { limb: 'armL', primIdx: i, t: 0.5 });
    const out = woundsAfterPlane([near, far], body, r.body, i, 0.5);
    expect(out.length).toBe(1);
    expect(len(sub(woundWorldPos(r.body.prims, out[0]!, 0), woundWorldPos(body.prims, near, 0)))).toBeLessThan(1e-4);
  });
});
```

- [ ] **Step 2: Run.** `npx vitest run src/lab/sdf-zombie/plane-sever.test.ts` — FAIL, module missing.

- [ ] **Step 3: Implement `plane-sever.ts`.**

```ts
// src/lab/sdf-zombie/plane-sever.ts
//
// The chainsaw's sever: a limb cut square across at a point along one of its prims, not at a joint. The live body
// keeps every prim in place (sever.ts: the fold is order-sensitive); the struck prim is shortened where it stands.

import type { BuildResult } from './build-body';
import type { Wound } from './damage';
import { woundWorldPos, worldDirToWoundLocal } from './damage';
import { chainOrder } from './connectivity';
import { severDistal, severLimb, splitBonesAtPlane, toLocalApprox, type SeverResult } from './sever';
import type { LimbId, Primitive, Vec3 } from './types';
import { add, dot, len, lerp, scale, sub } from './vec';

export const PLANE_SEVER = {
  /** Neither half of the struck prim is shorter than this share of it. */
  minT: 0.15,
  /** Each half's new endpoint is pulled back from the cut by this many radii (a capsule's end reaches one radius
   *  past its endpoint; 1 would put the round end's tip exactly on the cut). */
  pullBack: 0.6,
  /** The stump crater, in radii of the limb at the cut. */
  stumpRadius: 1.25, stumpDepth: 0.5,
} as const;

export interface PlaneCut { limb: LimbId; primIdx: number; /** 0 at the prim's `a`, 1 at its `b`. */ t: number }

const NOTHING = (body: BuildResult, limb: LimbId): SeverResult =>
  ({ body, chunk: { limb, prims: [], bones: [], origin: [0, 0, 0], tornAt: [] }, stumpWound: null });
const mid = (p: Primitive): Vec3 => lerp(p.a, p.b, 0.5);

export function planeSever(body: BuildResult, cut: PlaneCut): SeverResult {
  const cluster = body.clusters.find(c => c.limb === cut.limb);
  const src = body.prims[cut.primIdx];
  if (!cluster || !cluster.alive || cut.limb === 'torso' || !src || src.dead || (src.op && src.op !== 'add')) return NOTHING(body, cut.limb);
  const order = chainOrder(body, cluster);
  const pos = order.indexOf(cut.primIdx);
  if (pos < 0) return NOTHING(body, cut.limb);
  const axis = sub(src.b, src.a), L = len(axis);
  if (L < 1e-4) return pos === 0 ? severLimb(body, cut.limb) : severDistal(body, { limb: cut.limb, fromPrim: cut.primIdx });

  // Which end leaves: the one nearer the next prim of the chain, or the one farther from the previous.
  const next = order[pos + 1], prev = order[pos - 1];
  const bDistal = next !== undefined
    ? len(sub(src.b, mid(body.prims[next]!))) <= len(sub(src.a, mid(body.prims[next]!)))
    : prev !== undefined ? len(sub(src.b, mid(body.prims[prev]!))) >= len(sub(src.a, mid(body.prims[prev]!))) : true;

  const t = Math.min(1 - PLANE_SEVER.minT, Math.max(PLANE_SEVER.minT, cut.t));
  const r0 = src.radius, r1 = src.radiusB ?? src.radius, rCut = r0 + (r1 - r0) * t;
  const at = lerp(src.a, src.b, t);
  const u = scale(axis, 1 / L);                                  // a -> b
  const out = bDistal ? u : scale(u, -1);                        // toward the side that leaves
  const back = Math.min(rCut * PLANE_SEVER.pullBack, L * PLANE_SEVER.minT * 0.5);
  const nearEnd = add(at, scale(out, -back)), farEnd = add(at, scale(out, back));
  const tFar = bDistal ? t + back / L : t - back / L;

  const stub: Primitive = bDistal
    ? { ...src, b: nearEnd, radiusB: rCut, bend: undefined, stub: true }
    : { ...src, a: nearEnd, radius: rCut, bend: undefined, stub: true };
  const farHalf: Primitive = bDistal
    ? { ...src, a: farEnd, radius: rCut, bend: undefined, dead: false }
    : { ...src, b: farEnd, radiusB: rCut, bend: undefined, dead: false };

  const distal = order.slice(pos + 1);
  const gone = new Set(distal);
  const prims = body.prims.map((p, i) => i === cut.primIdx ? stub : gone.has(i) ? { ...p, dead: true } : p);
  const chunkPrims = [farHalf, ...distal.map(i => ({ ...body.prims[i]!, dead: false }))];
  const bones = splitBonesAtPlane(body, body.clusters.indexOf(cluster), at, out);

  let o: Vec3 = [0, 0, 0];
  for (const p of chunkPrims) o = add(o, mid(p));
  const stumpWound: Wound = {
    injuryIgnored: true, primIdx: cut.primIdx, local: toLocalApprox(stub, at),
    radius: rCut * PLANE_SEVER.stumpRadius, type: 'blast', ageSec: 0,
    carveDepth: rCut * PLANE_SEVER.stumpDepth, crown: true,
  };
  // The cap's inward normal is prim-local, in the wound's own frame (damage.ts frame(prim, yaw, axis0)).
  stumpWound.carveN = worldDirToWoundLocal(prims, stumpWound, scale(out, -1), 0);
  return {
    body: { ...body, prims, bonePrims: bones.body },
    chunk: {
      limb: cut.limb, prims: chunkPrims, bones: bones.chunk,
      sourceIndices: [cut.primIdx, ...distal], sourceBoneIndices: bones.sourceBoneIndices,
      sourceSpans: [bDistal ? [tFar, 1] : [0, tFar], ...distal.map(() => null)],
      origin: scale(o, 1 / chunkPrims.length), tornAt: [at],
    },
    stumpWound,
  };
}

/** The wounds that sat on the prim a plane cut shortened: the ones on the kept half, re-anchored so they stay where
 *  they were (a wound's frame hangs off the prim's `a`, which moves when `a` is the end that left); the ones on the
 *  half that left are dropped. Wounds on other prims pass through. */
export function woundsAfterPlane(wounds: readonly Wound[], before: BuildResult, after: BuildResult, primIdx: number, t: number): Wound[] {
  const src = before.prims[primIdx]!, stub = after.prims[primIdx]!;
  const axis = sub(src.b, src.a), L2 = dot(axis, axis) || 1;
  const keptLow = len(sub(stub.a, src.a)) < 1e-9;                // `a` did not move: the kept half is t' < t
  return wounds.flatMap(w => {
    if (w.primIdx !== primIdx) return [w];
    const p = woundWorldPos(before.prims, w, 0);
    const tw = dot(sub(p, src.a), axis) / L2;
    if (keptLow ? tw > t : tw < t) return [];
    return keptLow ? [w] : [{ ...w, local: toLocalApprox(stub, p) }];
  });
}
```

`worldDirToWoundLocal(prims, wound, dir, bodyYaw)` reads the wound's `primIdx` and `axis0`. Check
that `toLocalApprox(prim, point)` is the inverse of `woundWorldPos` at yaw 0 for a prim-anchored wound (the last test
proves it). If `Wound.crown` or `carveN` are typed differently from the above, follow the type.

- [ ] **Step 4: Run.** `npx vitest run src/lab/sdf-zombie/plane-sever.test.ts` — PASS. Then
  `npx vitest run src/lab/sdf-zombie/sever.test.ts src/lab/sdf-zombie/sever-bones.test.ts src/lab/sdf-zombie/pack.test.ts`
  — PASS.

- [ ] **Step 5: Commit.** `feat(sever): planeSever cuts a limb square across mid-prim`

---

### Task 4: the through test

**Files:** modify `webgpu/saw-cut.ts`; test `webgpu/saw-cut.test.ts`.

- [ ] **Step 1: Failing tests.**

```ts
import { SAW_THROUGH, cutAlong, fleshThickness, nearThrough, throughDue } from './saw-cut';

describe('the through test', () => {
  const slab = (half: number) => (p: Vec3) => Math.abs(p[2]) - half;      // flesh between z = -half and +half
  it('measures the flesh along the bar from the skin to where it comes out', () => {
    expect(fleshThickness(slab(0.05), [0, 0, 0.05], [0, 0, -1])).toBeCloseTo(0.1, 2);
    expect(fleshThickness(slab(0.05), [0, 0, 0.2], [0, 0, -1])).toBe(0);  // not on flesh
    expect(fleshThickness(slab(1), [0, 0, 1], [0, 0, -1])).toBe(SAW_THROUGH.maxThick);
  });
  it('is due once the cut is most of the way through and the bite has lasted', () => {
    expect(throughDue(0.07, 0.08, SAW_THROUGH.minSec)).toBe(true);
    expect(throughDue(0.07, 0.08, SAW_THROUGH.minSec - 0.01)).toBe(false);
    expect(throughDue(0.05, 0.08, 9)).toBe(false);
    expect(throughDue(0.15, 0, 9)).toBe(false);                            // no thickness measured
    expect(throughDue(0.15, SAW_THROUGH.maxThick, 9)).toBe(false);        // too thick to be a limb
  });
  it('nearThrough ramps over the last stretch', () => {
    expect(nearThrough(0, 0.1)).toBe(0);
    expect(nearThrough(0.1 * SAW_THROUGH.frac, 0.1)).toBe(1);
    expect(nearThrough(0.1 * SAW_THROUGH.frac * (1 - SAW_THROUGH.lastFrac / 2), 0.1)).toBeCloseTo(0.5, 5);
  });
  it('cutAlong finds where the blade plane crosses the limb, or the nearest point when it runs along it', () => {
    const a: Vec3 = [0, 1, 0], b: Vec3 = [0, 0, 0];                       // a limb hanging down
    expect(cutAlong(a, b, [0.3, 0.25, 0], [0, 1, 0])).toBeCloseTo(0.75, 5);   // level plane at y = 0.25
    expect(cutAlong(a, b, [0.3, 0.4, 0], [1, 0, 0])).toBeCloseTo(0.6, 5);     // plane along the limb: project the point
    expect(cutAlong(a, b, [0, 5, 0], [0, 1, 0])).toBe(0);                     // clamped
  });
});
```

- [ ] **Step 2: Run** `npx vitest run src/lab/sdf-zombie/webgpu/saw-cut.test.ts -t "through test"` — FAIL.

- [ ] **Step 3: Implement** in `webgpu/saw-cut.ts`:

```ts
/** Going through (spec section 5). `frac`: the share of the flesh the cut's depth must pass. `minSec`: the least time
 *  a bite grinds before it can go through (a forearm is thinner than a quarter second of depth). `lastFrac`: the last
 *  stretch before through, over which the judder and the spray build. `step`/`maxThick`: the thickness march; a
 *  reading of `maxThick` means "not a limb" (a torso, milestone 4). `push`: the piece's launch along the chain, m/s,
 *  and `lift`, its upward part. */
export const SAW_THROUGH = {
  frac: 0.85, minSec: 0.45, lastFrac: 0.15, step: 0.004, maxThick: 0.3,
  push: 2.2, lift: 1.4, sprayGain: 2, judderGain: 1.8,
} as const;

/** The flesh along `dir` (unit) from a point on the skin: marched in from the point until the field turns positive.
 *  0 when the point is not on flesh; `maxThick` when it never comes out. */
export function fleshThickness(field: (p: Vec3) => number, skin: Vec3, dir: Vec3): number {
  const at = (s: number): Vec3 => [skin[0] + dir[0] * s, skin[1] + dir[1] * s, skin[2] + dir[2] * s];
  if (field(at(SAW_THROUGH.step * 2)) > 0) return 0;
  for (let s = SAW_THROUGH.step * 3; s < SAW_THROUGH.maxThick; s += SAW_THROUGH.step) if (field(at(s)) > 0) return s;
  return SAW_THROUGH.maxThick;
}

export function throughDue(depth: number, thick: number, biteSec: number): boolean {
  return thick > 0 && thick < SAW_THROUGH.maxThick && biteSec >= SAW_THROUGH.minSec && depth >= SAW_THROUGH.frac * thick;
}

/** 0 until the last stretch before through, 1 at through. */
export function nearThrough(depth: number, thick: number): number {
  if (!(thick > 0) || thick >= SAW_THROUGH.maxThick) return 0;
  const u = depth / (SAW_THROUGH.frac * thick);
  return Math.min(1, Math.max(0, (u - (1 - SAW_THROUGH.lastFrac)) / SAW_THROUGH.lastFrac));
}

/** Where along a limb prim (0 at `a`, 1 at `b`) the blade plane through `point` with unit normal `n` crosses its
 *  axis; when the plane runs nearly along the limb, the point's own place along it. Clamped to [0, 1]. */
export function cutAlong(a: Vec3, b: Vec3, point: Vec3, n: Vec3): number {
  const ax: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const L = Math.hypot(ax[0], ax[1], ax[2]);
  if (L < 1e-6) return 0;
  const rel: Vec3 = [point[0] - a[0], point[1] - a[1], point[2] - a[2]];
  const dn = (ax[0] * n[0] + ax[1] * n[1] + ax[2] * n[2]) / L;
  const t = Math.abs(dn) >= 0.35
    ? (rel[0] * n[0] + rel[1] * n[1] + rel[2] * n[2]) / (dn * L)
    : (rel[0] * ax[0] + rel[1] * ax[1] + rel[2] * ax[2]) / (L * L);
  return Math.min(1, Math.max(0, t));
}
```

- [ ] **Step 4: Run** the file — PASS.
- [ ] **Step 5: Commit.** `feat(chainsaw): the through test, the last stretch, and where the plane crosses the limb`

---

### Task 5: the actor's `sawThrough`

**Files:** modify `webgpu/game-actor.ts`, `webgpu/game-main.ts`; test: the actor test file that already covers
`debugSever` or the elbow sever (find it with `grep -ln "severDistal\|debugSever" src/lab/sdf-zombie/webgpu/game-actor*.test.ts`).

**The method** (on `ZombieActor`, optional like `regrowWound`):

```ts
  /** The chainsaw went through at prim `primIdx` (the open cut's owner), where the blade plane through `point` with
   *  normal `n` (world) crosses it. A limb comes off there; a head-cluster prim takes the head off at the neck. `vel`
   *  is the piece's launch. Returns what came off, or null (the torso, a soldier or soft body, a dead part). */
  sawThrough?(primIdx: number, point: Vec3, n: Vec3, vel: Vec3): 'limb' | 'head' | null;
```

- [ ] **Step 1: Failing tests** in that actor test file, following its existing actor construction:

```ts
it('sawThrough takes a forearm off mid-prim and leaves a stub', () => {
  const { actor, severed } = makeActorWithSeverSpy();          // the file's helper; collect onSever calls
  const posed = actor.posed();
  const i = posed.prims.findIndex(p => p.bone === 'foreArm.l' && len(sub(p.b, p.a)) > 0.1);
  const p = posed.prims[i]!;
  const point = lerp(p.a, p.b, 0.5);
  const axis = normalize(sub(p.b, p.a));
  expect(actor.sawThrough!(i, point, axis, [1, 2, 0])).toBe('limb');
  expect(severed.length).toBe(1);
  expect(severed[0]!.piece.vel).toEqual([1, 2, 0]);
  expect(actor.body.prims[i]!.stub).toBe(true);
  expect(actor.body.clusters.find(c => c.limb === 'armL')!.alive).toBe(true);
  expect(severed[0]!.stump?.crown).toBe(true);
});
it('sawThrough on a head prim takes the head off', () => {
  const { actor, severed } = makeActorWithSeverSpy();
  const i = actor.posed().prims.findIndex(p => p.limb === 'head' && p.bone === 'neck');
  expect(actor.sawThrough!(i, actor.posed().prims[i]!.a, [0, 1, 0], [0, 1, 0])).toBe('head');
  expect(actor.body.clusters.find(c => c.limb === 'head')!.alive).toBe(false);
  expect(severed[0]!.piece.limb).toBe('head');
});
it('sawThrough refuses the torso', () => {
  const { actor, severed } = makeActorWithSeverSpy();
  const i = actor.posed().prims.findIndex(p => p.limb === 'torso');
  expect(actor.sawThrough!(i, [0, 1, 0], [0, 1, 0], [0, 0, 0])).toBeNull();
  expect(severed.length).toBe(0);
});
it('a wound on the kept half of the cut prim stays where it was', () => {
  // stamp a pellet wound near the elbow end of the forearm through the file's usual hit helper, read its world
  // position from the actor's wound list, sawThrough at t = 0.6, read it again: moved less than 1 mm.
});
```

Write the fourth test out fully with the file's own wound helpers; it must fail before Step 3 only if the forearm's
distal end is `a` (if the fixture's distal end is `b`, also run it on a prim whose distal end is `a`, or say in the
report that none exists on the zombie).

- [ ] **Step 2: Run** — FAIL (`sawThrough` undefined).

- [ ] **Step 3: Implement** in `game-actor.ts`:

1. `DetachedPiece` gains `vel?: Vec3` ("the launch a weapon asked for; absent: the spawner's own").
2. `function detach(limb: LimbId, r: SeverResult, vel?: Vec3)`; in its `opts.onSever?.({...})` call add
   `...(vel ? { vel } : {})`.
3. Beside `regrowWound`:

```ts
  function sawThrough(primIdx: number, point: Vec3, n: Vec3, vel: Vec3): 'limb' | 'head' | null {
    if (melt || soldierDamage || softTarget) return null;
    const live = posed.prims[primIdx], rest = current.prims[primIdx];
    if (!live || !rest || rest.dead || rest.limb === 'torso') return null;
    const cluster = current.clusters.find(c => c.limb === rest.limb);
    if (!cluster?.alive) return null;
    if (rest.limb === 'head') { detach('head', severLimb(current, 'head'), vel); refreshWounds(); return 'head'; }
    const t = cutAlong(live.a, live.b, point, n);
    const before = current;
    const r = planeSever(current, { limb: rest.limb, primIdx, t });
    if (r.chunk.prims.length === 0) return null;
    // The wounds on the prim the cut shortened: kept ones stay put, the far half's go with the flesh.
    if (r.body.prims[primIdx]?.stub) woundRing.set(woundsAfterPlane(woundRing.all(), before, r.body, primIdx, t));
    detach(rest.limb, r, vel);
    refreshWounds();
    return 'limb';
  }
```

`woundRing.all()` and `woundRing.set([...])` are the calls `dropSeveredLips` uses in the same file; the wounds keep
their event ids because the objects are passed through. Wounds already baked into the wound volume
(`woundRing.baked()`) are not re-anchored: say so in the report if a baked wound sits on a cut prim in the gate. Use the closure's real names for the melt, soldier and
soft-target flags. Import `planeSever`, `woundsAfterPlane` from `../plane-sever` and `cutAlong` from `./saw-cut`.
Add `sawThrough` to the returned object beside `regrowWound, sawHold` and to the `ZombieActor` interface.

4. In `game-main.ts`, `ctx.boot.onSeverDispatch`: pass `piece.vel` where it passes `undefined` to `spawnChunkPiece`.
   Check `SeverDispatch`'s piece type in `game-state-boot.ts` carries `vel?` (it is `DetachedPiece`; if it is a
   separate shape, add the field).

- [ ] **Step 4: Run** the actor test file, then
  `npx vitest run src/lab/sdf-zombie/webgpu/game-actor-bounded-wounds.test.ts src/lab/sdf-zombie/webgpu/game-context-coverage.test.ts`
  — PASS. `npm run typecheck` — clean.

- [ ] **Step 5: Commit.** `feat(actor): sawThrough takes a limb off where the saw crossed it, or the head at the neck`

---

### Task 6: the saw goes through

**Files:** modify `webgpu/game-chainsaw.ts`, `webgpu/game-seams-fire.ts`; test `webgpu/game-chainsaw.test.ts`.

**Behaviour.**

- On each beat (`SAW_CUT.beatSec`), while a cut is open: measure the flesh under the bar on the struck cluster alone
  and keep it as `thick`. The field is the posed body with only the struck prim's cluster alive:
  `const f = (p: Vec3) => sdBody(p, { ...posed, clusters: [cluster] })` where `cluster` is the posed cluster that owns
  `cutWound.primIdx`. The skin point is `c.point`, the direction `c.bar`.
- `near = nearThrough(bite.depth, thick)`. The judder impulse in `beat` is scaled by
  `1 + (SAW_THROUGH.judderGain - 1) * near`, and the gout clock runs `1 + (SAW_THROUGH.sprayGain - 1) * near` times
  faster (add `dt * that` to `sinceGout` where it adds `dt`).
- When `throughDue(bite.depth, thick, biteSec)`: call
  `a.sawThrough?.(cutWound.primIdx, c.point, cutNormal, vel)` with
  `vel = [c.chain[0] * SAW_THROUGH.push, c.chain[1] * SAW_THROUGH.push + SAW_THROUGH.lift, c.chain[2] * SAW_THROUGH.push]`.
  - On `'limb'` or `'head'`: `throughs++`, `lastThrough = result`, telemetry `'saw-through'` with the actor and the
    result, set a one-tick `wentThrough = true`, `endBite()`, and `biteActor = -1` so the next contact starts a new
    bite. On `'head'` also `a.blast({ wounds: [], meterCredit: 1, impulse: { at: c.point, vel: c.chain }, reaction: 'blast', forceCollapse: true })`
    (check the blast effect's field name against the axe's kill in `game-axe.ts`).
  - On `null`: set `thick = SAW_THROUGH.maxThick` for this cut so it is not asked again every beat.
- `tick` passes `through: wentThrough` to `stepSaw` and clears it.
- `debug()` gains `thick`, `near`, `throughs`, `lastThrough`.
- `ChainsawHarness` gains `through(actorId: number): 'limb' | 'head' | null`: force the open cut through now (the
  gate's control), sharing the code above without the `throughDue` condition. Seam in `game-seams-fire.ts`:
  `sawThrough: (id: number) => ctx.weapon.chainsaw?.through(id) ?? null`.

- [ ] **Step 1: Failing tests** in `game-chainsaw.test.ts`, with the file's existing fake actor and harness helpers.
  Extend the fake actor with `sawThrough: vi.fn(() => 'limb')` and a `posed()` whose struck cluster the fake field
  can read; if the fake has no field, inject the thickness through a new optional dep
  `thickness?(a, primIdx, point, bar): number` on `ChainsawDeps` (default: the cluster field above) and stub it.

```ts
it('goes through once the cut is deep enough and the bite has lasted', () => {
  const h = harnessBitingAFakeLimb({ thickness: 0.08 });
  h.runFor(SAW_THROUGH.minSec - 0.1);
  expect(h.actor.sawThrough).not.toHaveBeenCalled();
  h.runFor(0.3);
  expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);
  const [, , , vel] = h.actor.sawThrough.mock.calls[0]!;
  expect(vel[1]).toBeGreaterThan(0);
  expect(h.saw.debug().throughs).toBe(1);
  expect(h.saw.debug().cut).toBeNull();                       // the bite ended
  expect(h.saw.debug().phase).toBe('through');
});
it('does not go through a torso', () => {
  const h = harnessBitingAFakeLimb({ thickness: SAW_THROUGH.maxThick });
  h.runFor(2);
  expect(h.actor.sawThrough).not.toHaveBeenCalled();
});
it('asks once, not every beat, when the body refuses', () => {
  const h = harnessBitingAFakeLimb({ thickness: 0.08, sawThrough: () => null });
  h.runFor(2);
  expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);
});
it('the judder and the spray build over the last stretch', () => {
  const h = harnessBitingAFakeLimb({ thickness: 0.14, sawThrough: () => null });
  const early = h.impulsesDuring(0.2), late = h.impulsesDuring(0.4);    // mean |rigImpulse| over each window
  expect(late).toBeGreaterThan(early * 1.3);
});
it('a head through forces the collapse', () => {
  const h = harnessBitingAFakeLimb({ thickness: 0.1, sawThrough: () => 'head' });
  h.runFor(1);
  expect(h.actor.blast).toHaveBeenCalledWith(expect.objectContaining({ forceCollapse: true }));
});
```

Build `harnessBitingAFakeLimb` from the file's existing set-up for a held bite; `runFor` steps `tick` at 1/60.

- [ ] **Step 2: Run** `npx vitest run src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts` — the new tests FAIL.
- [ ] **Step 3: Implement** as described. Keep the measuring and the decision in small local functions
  (`measure(a, c)`, `goThrough(a, c)`); `beat` calls them after its existing guard
  `if (!bleedKey || cutId < 0) return;`.
- [ ] **Step 4: Run** the file and `npx vitest run src/lab/sdf-zombie/webgpu/saw-pose.test.ts` — PASS.
  `npm run typecheck` — clean. `npm run test:changed` — green.
- [ ] **Step 5: Commit.** `feat(chainsaw): a deep enough cut goes through: the limb or the head comes off and the saw kicks`

---

### Task 7: the gate

**Files:** modify `scripts/chainsaw-gate.mjs`. Read its header and scenarios F and K first; they show how to take a
spare zombie (`freshSpare()`), hold a bite on a target (`holdOn`), restore state, and photograph.

Seams to read: `__sdfGame.saw()` (`throughs`, `lastThrough`, `thick`, `near`, `phase`), `flail.limbAlive(id, limb)`,
`zombie(id).body` (the struck prim's `stub`, the dead prims), `chunkCounts()`, `debris().chunks`, `actorWounds(id)`
(the stump: `crown`, its position), `actorList()` (phase), `sawThrough(id)`.

Each scenario runs with bleed off for its photos (as F does) and restores it.

- [ ] **Step 1: Scenario T, a forearm.** A spare zombie. Aim at the middle of the left forearm
  (`zombie(id).posed()` gives the prim's `a` and `b`; `look` at their midpoint from `BITE_D`), press, and step until
  `saw().throughs` rises or 3 s pass. Checks:
  - it went through, and `lastThrough === 'limb'`;
  - it took at least `SAW_THROUGH.minSec` of bite (count steps);
  - the arm cluster is still alive, the forearm prim has `stub`, the fist prim is dead;
  - `chunkCounts().live` rose by exactly 1;
  - one new wound on the arm with `crown`, within 3 cm of where the bar was;
  - `saw().phase === 'through'` on the step it happened, and `saw().cut === null`;
  - the piece's first-step velocity has a positive dot with the chain direction at the contact (read the chunk's
    position on two steps);
  - no console errors.
  Photos (player view): `T-forearm-before`, `T-forearm-through` (the step after), `T-forearm-stump` (0.5 s later,
  released, looking at the stump), and one `interiorShot`-style close view of the stump, `T-stump-close`.

- [ ] **Step 2: Scenario U, a shin, unfrozen.** The stub must follow the knee, so this body walks: use H's way of
  unfreezing one zombie. Cut the left shin with the forced seam (`sawPress` on it until a cut is open, then
  `sawThrough(id)`), then let it move 1 s. Checks: `lastThrough === 'limb'`; the shin prim has `stub`; on five
  sampled steps the stub's free end (`zombie(id).posed().prims[i]`) lies within 2 cm of the line from the knee to
  the ankle rig points (`zombie(id).posed().bones` or the rig seam the gate already uses for H; if no seam gives the
  joints, use the thigh prim's distal end and the stub's own `a`). Photo: `U-shin-stump-walking`.

- [ ] **Step 3: Scenario N, the neck.** A spare zombie; aim at the neck prim's midpoint; hold until through or 3 s.
  Checks: `lastThrough === 'head'`; `flail.limbAlive(id, 'head')` is 0; one more live chunk; the body's phase in
  `actorList()` reaches its collapsed state within 2 s. Photos: `N-neck-through`, `N-neck-after`.

- [ ] **Step 4: Controls.** (a) In scenario C (the chest bite, 2 s or more), add a check that `saw().throughs` did not
  change and `saw().thick` reads `SAW_THROUGH.maxThick`. (b) Under `SAW_PLAIN=1` the three scenarios behave the same
  (the sever is not a wall feature).

- [ ] **Step 5: Measure.** `timeDraws(60)` median before T's press and on the step after the sever (stump and piece in
  view), alternated with a run that stops before the through. Cold boot is not expected to move (no shader or
  material change); run `scripts/boot-time.mjs` once against the base commit to confirm and report both numbers.

- [ ] **Step 6: Run the gate both ways and LOOK.** All earlier checks plus the new ones pass, walls on and
  `SAW_PLAIN=1`, zero console errors. Read every new photo. What right looks like:
  - the forearm ends in a short stump where the bar was, not at the elbow or the wrist;
  - the stump's end is a wet red crater with a short ragged collar standing round it, and bone showing in it;
  - no hole in the torso, no missing upper arm, no floating bone past the stump;
  - the piece is a forearm and fist, leaving along the chain;
  - the walking body's shin stump swings with its knee;
  - the head is off whole, and the neck stays on the body.
  Tune `PLANE_SEVER` (`pullBack`, `stumpRadius`, `stumpDepth`) and `SAW_THROUGH` (`minSec`, `push`, `lift`) if the
  look is wrong, at most three rounds, and update the pinned numbers in the tests. Save the photos you want the owner
  to see under the session scratchpad the dispatcher names.

- [ ] **Step 7: Commit.** `test(chainsaw): the gate cuts a forearm, a shin and a neck through`, plus a separate
  commit for any tuning.

**If the collar does not show** (the crown needs a capped crater and `crowned(mode)` in `webgpu/march/crown-flag.ts`
to select the wound): confirm with `actorWounds` that the stump uploads a cap and the crown bit, then check the
upload path in `webgpu/character-view.ts` (`rows.map(w => !!w.crown && !w.decal)`). Fix it on the data side. Do not
change shader text; if it cannot be done without, report it and leave the stump a plain capped crater.

---

### Task 8: as built

**Files:** `docs/superpowers/specs/2026-12-06-chainsaw-design.md` (a new section 13, "As built (milestone 3)", in
section 12's manner, and dated corrections in section 5 for each row of this plan's "What reading the code changed"
table), `docs/dev-notes/2026-12-06-chainsaw/NOTES.md`, `docs/tasks/combat-and-gore.md`, `TASKS.md`.

- [ ] Write what exists, with the real names and the numbers as tuned; what the gate measured; what the photos showed
  and what still looks wrong; what was not verified (in motion, bodies other than the zombie, a cut on an upper arm
  or a thigh if the gate did not make one, a second cut on a stub).
- [ ] Answer the spec's open questions 1 and 3 from what was found (a saw stump carries a cap, so it writes its row;
  the mesh skeleton needed no clip plane).
- [ ] Commit: `docs(chainsaw): milestone 3 as built`.

---

## Risks

- **The stump's end is a capsule's round end with a crater in it.** It may read as a rounded nub rather than a cut.
  `pullBack` and the crater's depth are the levers; a flat face needs caps (milestone 4).
- **The crown on a stump is untried.** A crown's wall is sized in crater depths and fades to its entry side; on the
  end of a limb it may be lopsided or too small. Fallback: a plain capped crater.
- **The yaw-only placement of a piece** (`posedDetachedChunk`'s legacy path, every non-soldier) ignores a raised arm's
  pitch. A zombie's arms are raised. The piece may start slightly off the stump. This is how gun-severed forearms
  behave today; if the photo shows a jump, report it and do not fix it here.
- **A second saw cut on a stub**, or a gun sever at a joint of a limb that has a stub: `chainOrder`, `cutChains` and
  `severDistal` read the current chain and should treat a stub as any live prim. Untested beyond a unit test's reach;
  the as-built notes say so.
- **`missingLimbs` counts a limb missing as soon as one of its prims is dead**, so a forearm cut reads as a missing
  arm to motion, exactly as an elbow cut does today.
- **Determinism.** A sever spawns a piece, which draws from `rngStreams.misc`. The saw is not a recorded verb, so a
  demo does not contain saw cuts; nothing new is at risk beyond 2c's note.
- **The thickness march** costs up to 75 single-cluster field reads per beat (10 Hz). If the gate's timing shows it,
  measure once per cut instead.
