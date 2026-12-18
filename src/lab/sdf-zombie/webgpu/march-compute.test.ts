// src/lab/sdf-zombie/webgpu/march-compute.test.ts
//
// The mesh and general kernels must remain usable while split shaders compile.
import { expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { vec4 } from 'three/tsl';
import { createCrowdMarchCompute } from './march-compute';

function fixture(name = 'soldier@7') {
  let mesh = true;
  const stage = createCrowdMarchCompute(s => s.capture({
    marched: vec4(0), emptyTile: null, discarded: () => 0,
    split: {
      mesh: { enabled: () => true, marched: vec4(0), shade: () => vec4(0) },
      info: () => vec4(0), shade: () => vec4(0),
    },
  }), { value: new THREE.Vector4(-1, -1, 1, 1) }, vec4(0), name, () => mesh);
  const compile = vi.fn(async (_nodes: unknown[]) => {});
  const compute = vi.fn((_node: unknown) => {});
  const renderer = { compileComputeAsync: compile, compute } as unknown as THREE.WebGPURenderer;
  const run = (eligible: boolean) => {
    mesh = eligible;
    compute.mockClear();
    stage.run(renderer, new THREE.PerspectiveCamera(), 16, 16);
    return compute.mock.calls.map(([node]) => node);
  };
  return { stage, compile, renderer, run };
}

it('uses the warmed pair for open heads and leaves the normal mesh pair alone', async () => {
  const { stage, compile, renderer, run } = fixture();
  const mesh = run(true);
  await stage.warmGeneral!(renderer);
  const pair = compile.mock.calls[0]![0];
  expect(pair).toHaveLength(2);
  expect(run(false)).toEqual(pair);
  expect(run(true)).toEqual(mesh);
  stage.dispose();
});

it('never dispatches a pending pair or replaces a general pair already used during warmup', async () => {
  const { stage, compile, renderer, run } = fixture();
  const pending = stage.warmGeneral!(renderer);
  const pair = compile.mock.calls[0]![0];
  const live = run(false);
  expect(live).toHaveLength(2);
  expect(live[0]).not.toBe(pair[0]);
  expect(live[1]).not.toBe(pair[1]);
  await pending;
  expect(run(false)).toEqual(live);
  stage.dispose();
});

it('does not precompile unrelated character types', () => {
  const { stage } = fixture('teratoma@0');
  expect(stage.warmGeneral).toBeUndefined();
  stage.dispose();
});

it('reports a driver failure even if Three resolves, keeping the on-demand pair', async () => {
  const { stage, compile, renderer, run } = fixture();
  Object.assign(renderer, {
    _pipelines: { get: () => ({ pipeline: {} }) },
    backend: { get: () => ({ error: true }) },
  });
  await expect(stage.warmGeneral!(renderer)).rejects.toThrow('soldier@7');
  const rejected = compile.mock.calls[0]![0];
  const live = run(false);
  expect(live[0]).not.toBe(rejected[0]);
  expect(live[1]).not.toBe(rejected[1]);
  stage.dispose();
});

it('releases both pending kernels if the room is disposed before compilation completes', async () => {
  const { stage, compile, renderer } = fixture();
  const pending = stage.warmGeneral!(renderer);
  const disposed = compile.mock.calls[0]![0].map(n => vi.spyOn(n as { dispose(): void }, 'dispose'));
  stage.dispose();
  await pending;
  for (const dispose of disposed) expect(dispose).toHaveBeenCalledOnce();
});
