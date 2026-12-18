// src/lab/sdf-zombie/webgpu/march/wound-work.wgsl.test.ts
//
// Exercise the proposed exclusions independently of GPU captures.
import { afterEach, expect, it, vi } from 'vitest';
import { APPLY_WOUNDS } from './fields/wounds.wgsl';
import { LEAN_TEST_BLOCK } from './lean-walk.wgsl';

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
async function shader(search: string) {
  vi.resetModules();
  vi.stubGlobal('location', { search });
  return {
    fold: (await import('./fields/wounds.wgsl')).APPLY_WOUNDS,
    lean: (await import('./lean-walk.wgsl')).LEAN_TEST_BLOCK,
  };
}

it('strips instrumentation from timing variants and leaves unsupported paths alone', async () => {
  const base = {fold:APPLY_WOUNDS, lean:LEAN_TEST_BLOCK};
  expect(await shader('?woundwork=1')).toEqual(base);
  expect((await shader('?samplingprobe=1&woundwork=1')).fold).toContain('gWork[0]');
  const idle = await shader('?woundidle=1');
  expect(idle.fold).toContain('idleAmp');
  expect(idle.fold).not.toContain('gWork[');
  expect(idle.lean).toBe(base.lean);
  const clear = await shader('?woundlean=1');
  expect(clear.lean).toContain('parallelP');
  expect(clear.fold).toBe(base.fold);
  for (const q of ['woundgrid=0','limbs','leanwalk=probe','samplingprobe=1']) {
    expect(await shader('?'+q+'&woundlean=1')).toEqual(await shader('?'+q));
  }
  expect(await shader('?crown=all&woundidle=1')).toEqual(await shader('?crown=all'));
});

// Compare complete ordered round-row state. A cap can only lower the carve. A zero rim
// gate cancels any finite lip offset. The owner, amplitude and near updates still run.
it('preserves round folds at the reach, fillet, rim and near boundaries', () => {
  const radius=0.055, blend=0.015, amp=0.009, reach=radius*3.56+4*blend;
  let skips=0;
  function fold(dIn:number,r0:number,cap:number,offset:number,fast:boolean) {
    let d=dIn, near=false, owners=0, raised=0, threat=0;
    const amps=[0,0,0];
    for (const [owner,r] of [[1,r0],[2,0.025],[1,r0],[0,0.095]] as const) {
      if (r>reach+Math.max(0,-d)) continue;
      if (owner) owners |= 1<<owner;
      amps[owner]! += amp;
      near ||= r<2*radius;
      if (fast && d-(radius-r)>4*blend+1e-5 && dIn>amp*0.7+1e-5) { skips++; continue; }
      const carve=Math.min(radius-r,cap);
      const h=Math.max(4*blend-Math.abs(d-carve),0)/(4*blend);
      const next=Math.max(d,carve)+h*h*blend;
      if (next>d) { raised |= 1<<owner; threat |= 4>>owner; }
      const t=Math.max(0,Math.min(1,(dIn+amp*0.3)/amp));
      const x=(r-radius*offset)/0.02;
      d=next-Math.exp(-x*x)*amp*(1-t*t*(3-2*t));
    }
    return {d,near,owners,raised,threat,amps};
  }
  for (const r of [reach,2*radius,0.02]) for (const delta of [-1e-6,0,1e-6,2e-5]) {
    for (const d of [-0.2,0,amp*0.7+delta,radius-r+4*blend+delta,0.14]) {
      for (const cap of [-0.06,0.001,1e5]) for (const offset of [0.2,1,2]) {
        expect(fold(d,r+delta,cap,offset,true)).toEqual(fold(d,r+delta,cap,offset,false));
      }
    }
  }
  expect(skips).toBeGreaterThan(0);
});

// Reference slab intersection for the common grid test in the probe and lean setup.
function clear(origin: number[], direction: number[], boxes: (number[]|null)[]) {
  return boxes.every(min => {
    if (!min) return false;
    let start=-Infinity, end=Infinity;
    for (const [i,dir] of direction.entries()) {
      if (Math.abs(dir)<1e-6) continue;
      const a=(min[i]!-origin[i]!-0.001)/dir;
      const b=(min[i]!+1-origin[i]!+0.001)/dir;
      start=Math.max(start,Math.min(a,b));
      end=Math.min(end,Math.max(a,b));
    }
    return start>end;
  });
}
it('requires every live grid to miss the whole line, including grazes and retractions', () => {
  const eye=[0,0,0], ray=[1,1,0], miss=[3,0,0], inside=[-0.5,-0.5,0];
  expect(clear(eye,ray,[miss])).toBe(true);
  expect(clear(eye,ray,[miss,[4,4,0]])).toBe(false);
  expect(clear(eye,ray,[miss,null])).toBe(false);
  expect(clear(eye,ray,[inside])).toBe(false);
  expect(clear(eye,ray,[[1.0005,0,0]])).toBe(false);
  expect(clear(eye,ray,[[-2,-2,0]])).toBe(false);
  expect(clear(eye,[-1,-1,0],[miss])).toBe(true);
  expect(clear(eye,[1,1e-8,0],[[1,2,0]])).toBe(false);
});
