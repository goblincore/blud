import { describe, it, expect } from 'vitest';
import { WebGPUCoordinateSystem } from 'three/webgpu';
import Backend from 'three/src/renderers/common/Backend.js';
import TimestampQueryPool from 'three/src/renderers/common/TimestampQueryPool.js';
import webgpuBackendSrc from 'three/src/renderers/webgpu/WebGPUBackend.js?raw';
import webgpuPoolSrc from 'three/src/renderers/webgpu/utils/WebGPUTimestampQueryPool.js?raw';
import {
  aggregatePassSamples, attributePassSamples, beginPassFrame, installPassTiming,
  setPassLabel, withPassLabel, UNLABELLED_PASS, type PassSample,
} from './gpu-pass-timing';

describe('aggregatePassSamples', () => {
  it('sums render and compute samples per frame per label', () => {
    const s: PassSample[] = [
      { frame: 1, label: 'a', kind: 'render', ms: 1 },
      { frame: 1, label: 'a', kind: 'compute', ms: 2 },
      { frame: 1, label: 'b', kind: 'render', ms: 5 },
      { frame: 2, label: 'a', kind: 'render', ms: 7 },
    ];
    const m = aggregatePassSamples(s);
    expect([...m.get(1)!.entries()]).toEqual([['a', 3], ['b', 5]]);
    expect([...m.get(2)!.entries()]).toEqual([['a', 7]]);
  });
});

/** three r188's REAL timestamp pool logic over a fake readback: `times` holds each query's ns. */
class FakePool extends TimestampQueryPool {
  times: bigint[] = [];
  queue: { index: number; timers: unknown[] }[] = [];
  next = 0;
  pendingResolve: Promise<void> | null = null;
  readbacks = 0;
  /** Set to hold a readback open until released. */
  gate: Promise<void> | null = null;
  allocateQueries(): number | null {
    const timers = (this as unknown as { _retainTimers(): unknown[] | null })._retainTimers();
    if (timers === null) return null;
    const index = this.next; this.next += 2;
    this.queue.push({ index, timers });
    return index;
  }
  resolveQueries(): void {
    if (this.pendingResolve || this.queue.length === 0) return;
    const queries = this.queue; this.queue = [];
    this.readbacks++;
    this.pendingResolve = (async () => {
      await (this.gate ?? Promise.resolve());
      for (const { index, timers } of queries) {
        for (const timer of timers as { begin: bigint; finish: bigint }[]) {
          timer.begin = this.times[index]!; timer.finish = this.times[index + 1]!;
        }
        (this as unknown as { _releaseTimers(t: unknown[], lost: boolean): void })._releaseTimers(timers, false);
      }
    })().finally(() => { this.pendingResolve = null; });
  }
  async dispose(): Promise<void> { /* nothing held */ }
  getDuration(timer: { begin: bigint; finish: bigint }): number { return Number(timer.finish - timer.begin) / 1e6; }
}

/** three r188's real Backend timer methods over the fake pool. */
function fakeRenderer() {
  const pool = new FakePool();
  class FakeBackend extends Backend {
    get coordinateSystem() { return WebGPUCoordinateSystem; }
    get hasTimestamp() { return true; }
    createTimestampQueryPool() { return pool; }
    initTimestampQuery(_ctx: unknown, _d: unknown) { pool.allocateQueries(); }
  }
  const backend = new FakeBackend({}) as unknown as {
    initTimestampQuery(ctx: unknown, d: unknown): void;
  };
  const ms = (start: number, end: number) => { pool.times.push(BigInt(start * 1e6), BigInt(end * 1e6)); };
  const render = (start: number, end: number) => { ms(start, end); backend.initTimestampQuery({ isRenderContext: true }, {}); };
  const compute = (start: number, end: number) => { ms(start, end); backend.initTimestampQuery({ isComputeNode: true }, {}); };
  return { renderer: { backend }, pool, render, compute };
}

describe('three r188 contract the pass timer relies on', () => {
  it('every render and compute pass goes through initTimestampQuery, which allocates one pair', () => {
    expect(webgpuBackendSrc.match(/this\.initTimestampQuery\( /g)).toHaveLength(2);
    expect(webgpuBackendSrc).toContain('this.initTimestampQuery( renderContext, descriptor );');
    expect(webgpuBackendSrc).toContain('this.initTimestampQuery( computeGroup, _computePassDescriptor );');
    expect(webgpuBackendSrc.match(/timestampQueryPool\.allocateQueries\(\)/g)).toHaveLength(1);
  });
  it('the WebGPU pool exposes its readback as `pendingResolve`, null when idle', () => {
    expect(webgpuPoolSrc).toContain('.finally( () => this.pendingResolve = null );');
    expect(webgpuPoolSrc).toContain('if ( this.pendingResolve !== null || this.isDisposed ) return;');
  });
});

describe('installPassTiming', () => {
  it('gives every pass its own times, under the label and frame current when it was issued', async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    expect(t.installed).toBe(true);
    const frame = beginPassFrame();
    setPassLabel('sdf:march');
    f.render(10, 14.5);
    withPassLabel('compute:tile-bin', () => f.compute(14, 14.25));
    f.render(15, 16);
    expect(await t.collect()).toEqual([
      { frame, label: 'sdf:march', kind: 'render', ms: 4.5, start: 0, end: 4.5 },
      { frame, label: 'compute:tile-bin', kind: 'compute', ms: 0.25, start: 4, end: 4.25 },
      { frame, label: 'sdf:march', kind: 'render', ms: 1, start: 5, end: 6 },
    ]);
    expect(await t.collect()).toEqual([]);
  });

  it('a new frame resets the label so unclaimed passes are visible as such', async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    setPassLabel('x');
    beginPassFrame();
    f.render(0, 1);
    expect((await t.collect())[0]!.label).toBe(UNLABELLED_PASS);
  });

  it('a frame issued while a readback is pending lands whole in the next batch', async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    let release!: () => void;
    f.pool.gate = new Promise<void>((r) => { release = r; });
    setPassLabel('first');
    f.compute(0, 1); f.render(1, 2);
    const pending = t.collect();
    setPassLabel('second');
    f.compute(2, 3); f.render(3, 4);
    release();
    expect((await pending).map((s) => s.label)).toEqual(['first', 'first']);
    expect((await t.collect()).map((s) => s.label)).toEqual(['second', 'second']);
  });

  it("reads passes issued after three's own per-frame readback started, which needs a second one", async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    f.render(0, 1);
    f.pool.resolveQueries(); // three's frame loop
    f.render(1, 3);
    expect((await t.collect()).map((s) => s.ms)).toEqual([1, 2]);
    expect(f.pool.readbacks).toBe(2);
  });

  it("keeps the batch when three's own readback ended a moment before, with the timers not yet reported", async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    f.render(0, 1); f.render(1, 3);
    f.pool.resolveQueries(); // three's frame loop
    // Its readback is over (nothing pending), but no continuation of the timers has run.
    f.pool.pendingResolve = null;
    expect((await t.collect()).map((s) => s.ms)).toEqual([1, 2]);
  });

  it('drops a sample whose end precedes its start (an empty pass) instead of poisoning the batch', async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    setPassLabel('goo:density');
    f.render(100, 50);
    setPassLabel('sdf:march');
    f.render(100, 103.2);
    const out = await t.collect();
    expect(out.map((s) => s.label)).toEqual(['sdf:march']);
    expect(out[0]!.ms).toBeCloseTo(3.2, 6);
  });

  it('holds a bounded number of passes while nobody collects', async () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    for (let i = 0; i < 10_000; i++) f.render(i, i + 1);
    const out = await t.collect();
    expect(out.length).toBeLessThanOrEqual(4096);
    expect(out.at(-1)!.end! - out[0]!.start!).toBe(out.length); // the newest, unbroken
  });

  it('counts passes per label', () => {
    const f = fakeRenderer();
    const t = installPassTiming(f.renderer as never);
    setPassLabel('a'); f.render(0, 1); f.render(1, 2);
    setPassLabel('b'); f.compute(2, 3);
    expect(t.countsSinceLast()).toEqual([{ label: 'a', passes: 2 }, { label: 'b', passes: 1 }]);
    expect(t.countsSinceLast()).toEqual([]);
  });

  it('degrades to not-installed without timestamp queries, never throws', async () => {
    const t = installPassTiming({ backend: { hasTimestamp: false, initTimestampQuery() {} } } as never);
    expect(t.installed).toBe(false);
    expect(await t.collect()).toEqual([]);
    expect(installPassTiming({} as never).installed).toBe(false);
  });
});

describe('attributePassSamples', () => {
  it('charges overlapping passes by completion order so charges sum to the span', () => {
    // A: 0-4. B: vertex starts at 1 (overlap), fragments end at 6.
    // C: 6-7. Wall sums to 4+5+1 = 10 over a 7 ms span.
    const s: PassSample[] = [
      { frame: 1, label: 'a', kind: 'render', ms: 4, start: 0, end: 4 },
      { frame: 1, label: 'b', kind: 'render', ms: 5, start: 1, end: 6 },
      { frame: 1, label: 'c', kind: 'render', ms: 1, start: 6, end: 7 },
    ];
    const { exclusive, span } = attributePassSamples(s);
    expect([...exclusive.get(1)!.entries()]).toEqual([['a', 4], ['b', 2], ['c', 1]]);
    expect(span.get(1)).toBe(7);
  });

  it('charges a gap before a pass starts to gpu:idle, not to the pass', () => {
    // A ends at 4; B does not START until 9 (CPU-bound bubble); B runs 9-10.
    const s: PassSample[] = [
      { frame: 1, label: 'a', kind: 'render', ms: 4, start: 0, end: 4 },
      { frame: 1, label: 'b', kind: 'render', ms: 1, start: 9, end: 10 },
    ];
    const { exclusive, span } = attributePassSamples(s);
    expect(exclusive.get(1)!.get('a')).toBe(4);
    expect(exclusive.get(1)!.get('b')).toBe(1);
    expect(exclusive.get(1)!.get('gpu:idle')).toBe(5);
    expect(span.get(1)).toBe(10);
  });

  it('carries the cursor across frames so a pipelined first pass is not charged the previous tail', () => {
    // Frame 1: a 0-10. Frame 2's first pass b starts at 4 (overlapping) and
    // ends at 12; c 12-13. b must be charged 2, not 8.
    const s: PassSample[] = [
      { frame: 1, label: 'a', kind: 'render', ms: 10, start: 0, end: 10 },
      { frame: 2, label: 'b', kind: 'render', ms: 8, start: 4, end: 12 },
      { frame: 2, label: 'c', kind: 'render', ms: 1, start: 12, end: 13 },
    ];
    const { exclusive, span } = attributePassSamples(s);
    expect(exclusive.get(1)!.get('a')).toBe(10);
    expect(exclusive.get(2)!.get('b')).toBe(2);
    expect(exclusive.get(2)!.get('c')).toBe(1);
    expect(span.get(1)! + span.get(2)!).toBe(13);
  });

  it('falls back to wall durations when any sample lacks raw boundaries', () => {
    const s: PassSample[] = [
      { frame: 2, label: 'a', kind: 'render', ms: 3 },
      { frame: 2, label: 'a', kind: 'compute', ms: 1, start: 0, end: 1 },
    ];
    const { exclusive, span } = attributePassSamples(s);
    expect(exclusive.get(2)!.get('a')).toBe(4);
    expect(span.get(2)).toBe(4);
  });
});
