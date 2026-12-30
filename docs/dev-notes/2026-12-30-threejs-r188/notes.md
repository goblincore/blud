# three.js r187 → r188

State: upgraded, replayed on the GPU against r187. Safe to merge on this evidence; no speed change found.

`three` 0.187.0 → 0.188.0, `@types/three` 0.186.0 → 0.188.0. One copy of three is installed. `postprocessing`
(old WebGL lab only) was already outside its declared three range on r187 (`< 0.185`).

## What broke, and the fix

- **The GPU fence became a no-op, silently.** `renderer.resolveTimestampsAsync()` is now a stub that returns at once.
  `handle.resolveGpu()` rested on it, so every fenced bench would have timed submission only. It now waits on
  `queue.onSubmittedWorkDone()` (`gpu-fence.ts`). Numbers taken before and after this change use different fences.
- **Per-pass GPU timing had nothing left to hook.** `trackTimestamp`, the two query pools and their uids are gone.
  `gpu-pass-timing.ts` now opens one r188 timer round each `backend.initTimestampQuery` call, so each pass still gets
  its own start and end. `collect()`, labels and attribution are unchanged for callers. The loop's own query drain is
  gone; three reads back once a frame itself.
- `storage()` lost its count argument (28 calls). It was already ignored for the buffers we pass.
- Early-Z patch and pipeline watch re-pinned to r188 after re-reading the source: `getFragDepth` is unchanged, a failed
  pipeline still sets `error`, and draws still go through the wrapped `getForRender`. Off by default (`?earlyz=1`).
- The flail warm no longer writes `uuid` (read-only in the types now). InstancedMesh builds have not been keyed by uuid
  since r187.
- Three type-only fixes.

## What could look or behave differently (from the source)

- **Lighting will probably change on ordinary meshes** (level, kits, weapons; not the marched flesh). Ambient and
  hemisphere lights now add specular to standard materials, ambient occlusion is weaker on bright and metal surfaces
  (the bloody chainsaw uses `aoNode`), and rough environment lighting changed. The game has both an ambient and a
  hemisphere light.
- `compileAsync` was rewritten. It now builds each object's nodes without yielding part-way, so a single heavy
  material could block the loader for longer. Overlapping calls look safe now; `serial-compile.ts` is kept anyway.
- A compute pipeline that failed to compile is now skipped instead of throwing: a missing body, not an exception.
- Render-context keys no longer include the sample count, and skinned and batched meshes share node builds. Fewer
  shader builds are possible.

## Checked

- `tsc --noEmit`: clean. `vite build`: completes.
- 124 test files in four shards (changed files, march text, compute march, zombie-gpu, pipelines, layers, kit, post).

## The replay: same fight on both versions

A recorded 2,916-frame fight in the ring rooms with SD skins (`enemySkins=sd`), up to 132 visible wounds. Both sides ran the
game at c862e354f, the commit that recorded it, with three as the only difference; the r187 side also got the new fence.
The replay URL adds the live rendering switches (`rendercompare=1&selective=hybrid&woundedlean=1&splitmarch=scan`),
because a replay page otherwise turns them off. Order: 187, 188, 188, 187, 187, 188.

- **Same simulation.** All six runs match the recording on every frame.
- **No page or GPU errors** in the console in any run.
- **GPU time: no measurable change.** Median of the quietest repeat of each frame: 17.4 ms on r187, 17.1 on r188 (95th
  percentile 23.9 and 23.4). Repeats of one version differ by up to 3 ms, so a change under about 1.5 ms would not show.
- **CPU time: not resolved.** Tick and draw together, same method: 25.9 and 27.8 ms, with a paired difference of 0.1 ms.
  Repeats of one version differ by up to 13 ms (a hot, shared machine), so only a very large change is ruled out.
- **Pipelines created during the fight:** 123, 123, 124 on r187, 122 each on r188.
- `gpu-pass-timing.ts` gives the same passes and the same count a frame on both versions.

## Pictures

31 frames of the fight, taken at the same ticks. Mean difference a channel, out of 255: r187 against r187 2.4, r188 against
r188 2.3, r187 against r188 2.6 (the VHS noise and frame timing move the picture by themselves). r188 is brighter by about
0.2 of 49 in every run, which fits the ambient specular change. On the machine gun the dark slots are a little lighter;
walls, flesh and blood look the same side by side.

Arena and Night Train also boot on this branch (merged with main) with SD skins. An enemy was shot in each (20 and 16 wounds
landed); no page error, no uncaptured GPU error, no lost device. The wounded enemy was out of frame in the stills, so wounds
were judged on the fight.

## Cold boot

Each boot nudged one constant in about half the shaders (those with a suitable one, the marches included), so they compile
from scratch. Seconds from navigation:

| Run, in order | Playable | Background crowd program ready |
|---|---|---|
| r187 | 74 | 174 |
| r188 | 56 | 229 |
| r188 | not saved | over 290, the script's limit |
| r188 | 187 | 364 |
| r187 | 161 | 399 |
| r188 | 115 | 316 |

Times more than doubled on both versions as the machine got hot and busy (load 6 to 13), so this shows no winner. The run
that passed the limit was slow, not stuck: with a longer limit every boot finished, and an r187 profiling run passed the same
limit. The longest single main-thread stall was 15 to 41 s on r188 and 21 to 41 s on r187, so the feared longer stalls
did not show. With shaders already compiled the warm takes about 3 s on both.

## Not checked

The deferred renderer, early-Z (`?earlyz=1`), the bloody chainsaw close up, and the GPU gates.
