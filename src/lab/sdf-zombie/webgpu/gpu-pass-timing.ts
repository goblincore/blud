// src/lab/sdf-zombie/webgpu/gpu-pass-timing.ts
//
// PER-PASS GPU TIMESTAMPS — where the frame's milliseconds actually go.
//
// Every perf lever to date has been judged by a whole-frame fence, and every
// attribution study (close-up task 1b's Question A, task 3's prepass) sliced
// ONE fragment shader into walk / shading / wound. Nobody has measured that
// shader against the rest of the frame: the hull rasterisation, the
// composite, post-AA, the goo chain, the level, the tile-bin compute. The
// depth prepass halved the march's steps and the frame did not move — which
// says the budget is somewhere no counter was looking.
//
// HOW IT WORKS (three r188). While a GPU timer is active, three's WebGPU
// backend writes a timestamp pair around every render/compute pass, and each
// pair remembers the timers that were active when it was allocated. three's
// own GPUTimer spans many passes and answers with one number. This module
// (1) keeps a CURRENT PASS LABEL that the frame's pass sites set as they go
// (sdf-layer, post-aa, goo-layer, tile-bin-compute, character-effects),
// (2) wraps backend.initTimestampQuery, which three calls once per pass, and
// opens and closes a timer around just that call, so every pass gets a timer
// of its own, and (3) hands the finished timers out as labelled samples.
//
// The wrap costs a timer object per pass, on a path that already allocates a
// query pair; the label calls are assignments. Without the timestamp-query
// feature (WebGL fallback) install() is a no-op and collect() returns
// nothing: the bench mode reports that, not zeros.
//
// WHAT THE TIMESTAMPS MEAN ON THIS MACHINE (Apple GPU, Chrome/Dawn, read
// from a raw dump 2026-09-07): every pass in a frame reports the SAME start
// — the command buffer's schedule time — and only the END times are real
// completion times. So `ms` (end - start) is pipeline residency, not cost:
// a fullscreen blit reads 4-8 ms behind a march it merely queued behind.
// attributePassSamples therefore charges by completion order, and a pass
// that completes alongside a heavier independent pass (the goo density
// quads finish with the march, since nothing reads them until the surface
// pass) is correctly charged ~0. A pass that drew nothing returns a stale
// end BEFORE its start; collect() drops those.

import type * as THREE from 'three/webgpu';

/** Label carried by passes that no site has claimed yet. A frame that shows
 *  time here has a pass this module does not know about — go label it. */
export const UNLABELLED_PASS = 'unlabelled';

/** Samples held while nobody collects (live play). The oldest go first. */
const MAX_HELD_PASSES = 4096;

let currentLabel = UNLABELLED_PASS;
let frameNo = 0;

/** CPU-side observer of label changes (the gameplay recorder's per-pass
 *  submission laps). Null — one compare per label — unless a recording runs. */
let labelObserver: ((label: string) => void) | null = null;
export function setPassLabelObserver(fn: ((label: string) => void) | null): void {
  labelObserver = fn;
}

/** Name the passes that follow until the next call. */
export function setPassLabel(label: string): void {
  currentLabel = label;
  if (labelObserver !== null) labelObserver(label);
}

/** Run fn with the label set, restoring the previous label afterwards. */
export function withPassLabel<T>(label: string, fn: () => T): T {
  const prev = currentLabel;
  setPassLabel(label);
  try { return fn(); } finally { setPassLabel(prev); }
}

/** Advance the module's own frame counter. The bench calls this once per
 *  stepped frame, so samples group by the frame they were recorded in even
 *  though three's info.frame is frozen while the animation loop is off. */
export function beginPassFrame(): number {
  frameNo++;
  currentLabel = UNLABELLED_PASS;
  return frameNo;
}

export function currentPassFrame(): number {
  return frameNo;
}

export interface PassSample {
  /** This module's frame counter at record time. */
  frame: number;
  label: string;
  kind: 'render' | 'compute';
  /** Pass wall time on the GPU timeline, end minus start. On a tile-based
   *  GPU passes OVERLAP (the next pass's vertex stage starts before this
   *  one's fragments finish), so these sum to MORE than the frame. */
  ms: number;
  /** Raw pass boundaries in ms, relative to the first timestamp this
   *  session read. */
  start?: number;
  end?: number;
}

/** Sum wall durations into frame -> label -> ms. Render and compute passes
 *  with the same label add together. */
export function aggregatePassSamples(samples: readonly PassSample[]): Map<number, Map<string, number>> {
  const out = new Map<number, Map<string, number>>();
  for (const s of samples) {
    let byLabel = out.get(s.frame);
    if (!byLabel) { byLabel = new Map(); out.set(s.frame, byLabel); }
    byLabel.set(s.label, (byLabel.get(s.label) ?? 0) + s.ms);
  }
  return out;
}

/** Label for GPU time inside a frame's span where NO pass was running:
 *  the GPU waiting on the CPU. Time here is a CPU-bound frame, not a pass
 *  cost — the first sweep charged it to whichever pass happened to come
 *  next (a fullscreen quad pass read 20 ms) before this label existed. */
export const GPU_IDLE_LABEL = 'gpu:idle';

/**
 * EXCLUSIVE attribution by completion order — the number to read.
 *
 * Passes overlap on the GPU, so wall durations double-count. Sorting a
 * frame's passes by END and charging each one the time the GPU timeline
 * advanced since the previous pass ended partitions the frame's GPU span
 * exactly: the charges sum to last end minus first start, whatever
 * overlapped with what. A pass whose fragments queued behind heavier work
 * is charged only for the tail it actually added. Time between the
 * previous pass's end and this pass's START — the GPU sitting idle — goes
 * to GPU_IDLE_LABEL, never to the pass. Samples without raw boundaries fall
 * back to wall ms.
 *
 * Returns frame -> label -> exclusive ms, plus frame -> GPU span (the
 * timeline advance charged to that frame's passes; sums over a batch to
 * last end minus first start).
 */
export function attributePassSamples(samples: readonly PassSample[], startCursor?: number): {
  exclusive: Map<number, Map<string, number>>;
  span: Map<number, number>;
  /** Where the timeline stood after the last pass. Hand it back as
   *  `startCursor` for the next batch and the gap BETWEEN batches is still
   *  charged (as idle) instead of vanishing at every collect(). */
  cursor: number | undefined;
} {
  const exclusive = new Map<number, Map<string, number>>();
  const span = new Map<number, number>();
  const charge = (frame: number, label: string, ms: number) => {
    let byLabel = exclusive.get(frame);
    if (!byLabel) { byLabel = new Map(); exclusive.set(frame, byLabel); }
    byLabel.set(label, (byLabel.get(label) ?? 0) + ms);
    span.set(frame, (span.get(frame) ?? 0) + ms);
  };
  const raw = samples.filter((s): s is PassSample & { start: number; end: number } => s.start !== undefined && s.end !== undefined);
  if (raw.length === samples.length && raw.length > 0) {
    // ONE timeline across every frame in the batch, not one per frame.
    // Frames pipeline: frame N's first pass starts before frame N-1's tail
    // has drained, and a per-frame cursor charged that whole tail to it
    // (spans read 9-13 ms over the fenced frame, all on the first pass).
    // Carrying the cursor across frames charges each pass only for the
    // time the timeline advanced while it was the one completing. The
    // batch's first pass is charged from its own start.
    const sorted = [...raw].sort((a, b) => a.end - b.end);
    let cursor = startCursor ?? Math.min(...sorted.map((s) => s.start));
    for (const s of sorted) {
      const idle = Math.max(0, s.start - cursor);
      if (idle > 0) charge(s.frame, GPU_IDLE_LABEL, idle);
      charge(s.frame, s.label, Math.max(0, s.end - Math.max(cursor, s.start)));
      cursor = Math.max(cursor, s.end);
    }
    return { exclusive, span, cursor };
  }
  for (const s of samples) charge(s.frame, s.label, s.ms);
  return { exclusive, span, cursor: startCursor };
}

/** The slice of three's backend this module uses. beginTimer, endTimer and
 *  resolveTimestamps are what GPUTimer itself calls; initTimestampQuery and
 *  the pool are internal, so install() checks for the methods and degrades to
 *  "not installed" rather than throwing at boot. */
interface TimingBackend {
  readonly hasTimestamp?: boolean;
  timestampQueryPool?: { pendingResolve: Promise<unknown> | null } | null;
  initTimestampQuery?: (context: { isRenderContext?: boolean }, descriptor: unknown) => void;
  beginTimer?: () => object | null;
  endTimer?: (timer: object | null) => Promise<{ start: number | null; end: number | null; delta: number } | null>;
  /** Submits one readback of the queries written so far; a no-op while one is in flight. */
  resolveTimestamps?: () => void;
}

/** A pass issued and not yet collected. `done` flips when its query is read back. */
interface HeldPass {
  frame: number; label: string; kind: 'render' | 'compute';
  done: boolean; start: number | null; end: number | null;
}

export interface PassTiming {
  /** False when the renderer has no timestamp queries (WebGL fallback, or
   *  the internals moved). collect() then always returns []. */
  installed: boolean;
  /** Read back and drain every pass issued since the last collect. */
  collect(): Promise<PassSample[]>;
  /** Pass COUNT per label since the last call, AGGREGATED over frames
   *  (draw census): a label whose pass count multiplies during fire is
   *  re-rendering the scene — shadow faces, per-light re-renders — even
   *  when its exclusive ms looks small. BENCH-ONLY per-frame grouping:
   *  frameNo advances via beginPassFrame, which only the bench calls; in
   *  live play this returns session totals per label. */
  countsSinceLast(): { label: string; passes: number }[];
}

export function installPassTiming(renderer: THREE.WebGPURenderer): PassTiming {
  const backend = (renderer as unknown as { backend?: TimingBackend }).backend;
  const orig = backend?.initTimestampQuery;
  if (!backend || typeof orig !== 'function' || backend.hasTimestamp !== true
    || !backend.beginTimer || !backend.endTimer || !backend.resolveTimestamps) {
    return { installed: false, async collect() { return []; }, countsSinceLast() { return []; } };
  }
  // Per-frame per-label PASS COUNTS (draw census). Grows one entry per
  // (frame, label) pair between calls; the census drains it each sample.
  const passCounts = new Map<string, number>();
  let held: HeldPass[] = [];
  let timeBase: number | null = null;

  backend.initTimestampQuery = (context, descriptor) => {
    const key = `${frameNo}|${currentLabel}`;
    passCounts.set(key, (passCounts.get(key) ?? 0) + 1);
    const pass: HeldPass = {
      frame: frameNo, label: currentLabel, kind: context.isRenderContext === true ? 'render' : 'compute',
      done: false, start: null, end: null,
    };
    // Open for exactly one query allocation: this pass's.
    const timer = backend.beginTimer!();
    try { orig.call(backend, context, descriptor); } finally {
      void backend.endTimer!(timer).then((r) => {
        if (r) { pass.start = r.start; pass.end = r.end; }
      }, () => { /* lost: the sample stays without times and is dropped */ }).then(() => { pass.done = true; });
    }
    if (held.length >= MAX_HELD_PASSES) held = held.slice(MAX_HELD_PASSES / 2);
    held.push(pass);
  };

  return {
    installed: true,
    countsSinceLast() {
      const byLabel = new Map<string, number>();
      for (const [key, passes] of passCounts) {
        const bar = key.indexOf('|');
        const label = key.slice(bar + 1);
        byLabel.set(label, (byLabel.get(label) ?? 0) + passes);
      }
      passCounts.clear();
      return [...byLabel].map(([label, passes]) => ({ label, passes }));
    },
    async collect() {
      // THE BATCH IS CUT IN ONE SYNCHRONOUS STEP, before any await: a frame
      // that renders while the readback is pending lands whole in the next
      // batch, never split between the two (the gameplay recorder cannot put
      // a split frame back together).
      const batch = held;
      held = [];
      // One readback is in flight at a time, and it may have started before
      // this batch's last passes, so keep asking until every pass is read.
      let yielded = false;
      while (batch.some((p) => !p.done)) {
        backend.resolveTimestamps!();
        const pending = backend.timestampQueryPool?.pendingResolve;
        if (!pending) {
          // Nothing left to read (or a disposed pool) — or three's own per-frame readback ended a moment ago and
          // the timers' continuations have not run yet. Let them run once before giving the batch up.
          if (yielded) break;
          yielded = true;
          await new Promise<void>((r) => { setTimeout(r, 0); });
          continue;
        }
        yielded = false;
        await pending;
        // endTimer's own continuations run a few microtasks behind the pool's.
        await new Promise<void>((r) => { setTimeout(r, 0); });
      }
      const out: PassSample[] = [];
      for (const p of batch) {
        // A pass that drew NOTHING (the goo density pass on a frame with no
        // blood) leaves its end-of-pass counter unsampled: the buffer holds a
        // stale value, typically hundreds of ms BEFORE the start. Such a
        // sample is not a measurement: drop it, or it sorts to the front of
        // the completion order and poisons the frame.
        if (p.start === null || p.end === null || p.end < p.start) continue;
        timeBase ??= p.start;
        out.push({
          frame: p.frame, label: p.label, kind: p.kind, ms: p.end - p.start,
          start: p.start - timeBase, end: p.end - timeBase,
        });
      }
      return out;
    },
  };
}
