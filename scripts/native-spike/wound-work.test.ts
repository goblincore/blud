import { expect, it } from 'vitest';
import { frameCost, leanPaths, blockCosts, comparePairs, decodeWalk, groupCensus, rowCensus, singlePassCensus } from './wound-work.mjs';

it('distinguishes misses, culled rays and near hits and rejects mismatched modes', () => {
  expect(decodeWalk(0, 0, 0, 0)).toBeNull();
  expect(decodeWalk(3007, 4, 0, 1007)).toEqual({ steps: 7, near: true, hit: true, generalZero: false });
  expect(decodeWalk(6, 0, 0, 6)).toEqual({ steps: 6, near: false, hit: false, generalZero: true });
  expect(() => decodeWalk(3007, 1, 1, 1006)).toThrow();
  expect(() => decodeWalk(2007, 0, 0, 7)).toThrow();
});

it('counts only active lanes, including cropped and partial groups', () => {
  const meta = { width: 10, height: 2, rect: [1, 0, 10, 2] };
  const a = new Float32Array(80), b = a.slice();
  for (const i of [0, 1, 8, 9]) { a[4*i+2] = 3; b[4*i+2] = 3; }
  a[4*8+1] = 4;
  expect(groupCensus(meta,a,b)).toMatchObject({ walks: 3, rows: 4, groups: 2, zeroGroups: 1,
    generalZero: 2, groupedZero: 1, zeroSteps: 6, zeroMisses: 2 });
  expect(() => groupCensus(meta,a,b.slice(4))).toThrow();
});

it('requires a complete partition even when several effects overlap', () => {
  const meta = {width: 1, height: 1, rect: [0,0,1,1]};
  const pass = (x: number, y: number, z: number) => new Float32Array([x,y,z,0.91]);
  const modes = {13:pass(3,3,3002), 69:pass(3,4,3002), 68:pass(1,0,0), 61:pass(4,2,0), 62:pass(0,2,0), 63:pass(1,1,1),
    64:pass(1,2,1), 65:pass(0,0,1), 66:pass(0,0,0), 67:pass(0,0,0)};
  expect(rowCensus(meta,modes).all).toMatchObject({rows:2,setupRows:1,postRows:4,carve:1,rim:1,near:1,unchanged:1});
  expect(() => rowCensus(meta,{...modes,67:pass(0,1,0)})).toThrow(/bound/);
  expect(() => rowCensus(meta,{...modes,68:pass(1,1,1)})).toThrow(/state/);
  expect(() => rowCensus(meta,{...modes,62:pass(0,1,0)})).toThrow();
});

it('charges overlapping GPU passes once and keeps paired deltas together', () => {
  const block = blockCosts([{ cpu:4, wall:15, samples:[
    { label:'compute:sdf-march', start:1, end:12 }, { label:'other', start:0, end:3 },
  ] }]);
  expect(block).toEqual({ cpu:4, wall:15, gpu:12, march:9, p95:15 });
  expect(comparePairs([[{march:20},{march:19}], [{march:15},{march:17}], [{march:8},{march:7}]])
    .march).toMatchObject({ pairedMs:-1, faster:2, pairs:3 });
});

it('keeps a single-frame total when other passes walk different samples', () => {
  const meta = {width:2,height:1,rect:[0,0,2,1]};
  const walk = Float32Array.of(1,3,3002,0.9, 2,4,8,1);
  const lean = Float32Array.of(0,0,1003,0.9, 0,0,8,1);
  const mode61 = Float32Array.of(4,2,0,0.9, 5,5,0,1);
  const mode68 = Float32Array.of(1,0,0,0.9, 0,0,0,1);
  expect(singlePassCensus(meta,walk,lean,mode61,mode68)).toEqual({
    walks:2,steps:10,hits:1,near:1,woundRows:7,stepDisagreements:1,rowDisagreements:1,
  });
  expect(() => groupCensus(meta,walk,lean)).toThrow(/unaligned/);
});

it('groups the timestamp intervals for the network and sharpening', () => {
  const block = blockCosts([{ cpu:4, wall:15, samples:[
    { label:'sdf:upscale:sharpen', start:9, end:12 },
    { label:'compute:sdf-march', start:0, end:6 },
    { label:'sdf:upscale:L1a', start:5, end:10 },
    { label:'other', start:11, end:14 },
  ] }]);
  expect(block).toMatchObject({ gpu:14, march:6, upscale:6 });
});

it('counts mode 23 paths only for visible, active diagnostic samples', () => {
  const data = new Float32Array([
    0,2,1001,0.1, 1,1,3,0.2, 2,1,1002,0.2, 2,1,5,0.8,
    2,1,1002,1, 0,0,0,0, 1,0.2,1,0.3, 0,1,0,0.5,
  ]);
  const rgba32f = Buffer.from(data.buffer).toString('base64');
  expect(leanPaths({w:4,h:2,rgba32f})).toEqual({general:1,clean:1,wounded:2});
  expect(()=>leanPaths({w:4,h:3,rgba32f})).toThrow();
});

it('includes both compute passes and intervening time in the split march', () => {
  const cost = (samples: {label: string; start: number; end: number}[]) => frameCost({ samples, cpu: 2, wall: 12 });
  const geometry = {label: 'compute:sdf-geometry', start: 2, end: 8};
  const shading = {label: 'compute:sdf-shade', start: 9, end: 12};
  const fused = {label: 'compute:sdf-march', start: 2, end: 12};
  expect(cost([shading,geometry])).toEqual({geometry: 6, shading: 4, march: 10, gpu: 10, cpu: 2, wall: 12});
  const mesh = {...geometry, label: 'compute:sdf-mesh-geometry', end: 5};
  expect(cost([mesh, {...geometry, start: 5}, shading])).toEqual({
    geometry: 6, shading: 4, march: 10, gpu: 10, cpu: 2, wall: 12,
    meshGeometry: 3, meshPasses: 1, fallbackPasses: 1,
  });
  const surface = {...shading, label: 'compute:sdf-mesh-shade'};
  expect(cost([surface, {...mesh, end: 8}])).toMatchObject({
    geometry: 6, meshShading: 4, shading: 4, march: 10, meshPasses: 1, meshShadePasses: 1,
  });
  expect(() => cost([geometry, surface])).toThrow(/unpaired/);
  expect(() => cost([mesh])).toThrow(/incomplete/);
  expect(cost([fused])).toEqual({march: 10, gpu: 10, cpu: 2, wall: 12});
  expect(() => cost([geometry])).toThrow(/incomplete/);
  expect(() => cost([shading])).toThrow(/incomplete/);
  expect(() => cost([fused,geometry,shading])).toThrow(/mixed/);
});
