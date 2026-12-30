# three.js r187 → r188

State: upgraded and passing on the CPU. **Nothing has run on the GPU yet**: no boot, no pictures, no timings.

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

## What to look at on the GPU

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

## Timings

Not taken.
