// scripts/subsystems.mjs
//
// Shared by module-index.ts and test-changed.mjs. The same test paths serve
// as links in each local guide and Vitest inputs for edits inside the folder.
export const ROOT = 'src/lab/sdf-zombie';
const test = name => `${ROOT}/${name}.test.ts`;

export const subsystems = [
  {
    path: 'motion',
    about: 'Character motion from hit reactions to the final rig targets.',
    start: [
      'Read [stepMotion](step.ts) for execution order. [game-actor.ts](../webgpu/game-actor.ts) and [actor.ts](../actor.ts) call it.',
      'Stages share the inputs in [contract.ts](contract.ts). They refine the current targets and kicks in place.',
      'The injected RNG drives wandering. [rig.ts](../rig.ts) integrates the returned targets.',
    ],
    tests: {
      'Frame and profile': [test('motion'), test('motion-profile'), test('pose-motion')],
      'Gait and facing': [test('gait-pins'), test('facing-chain')],
      'Floor contact': [test('motion-floor')],
      'Game integration': [test('webgpu/game-actor')],
    },
  },
  {
    path: 'webgpu/zombie-gpu',
    about: 'WebGPU body, crowd and chunk views and their march bindings.',
    start: [
      'For a posed body, start at [createZombieGpuView](body-view.ts). Follow [body-passes.ts](body-passes.ts) for depth and refine.',
      'For shared draws, start at [createCrowdMaterial](crowd-material.ts) or [createChunkGpuView](chunk-view.ts).',
      'Check [march-material.ts](march-material.ts) against the [WGSL](../march/) when changing named inputs.',
    ],
    tests: {
      'View and crowd records': [test('webgpu/zombie-gpu'), test('webgpu/crowd-records')],
      'Uploads': [test('strand-wiring'), test('entrails-gates')],
      'Material bindings': [
        test('webgpu/zombie-gpu-burn'),
        test('webgpu/march/body/blocks/post/body-grain.wgsl'),
        test('webgpu/march/body/blocks/post/shading-normal.wgsl'),
      ],
      'Shader initialization': ['scripts/march-private-seed-guard.test.ts', test('webgpu/earlyz/flag-off-node-ids')],
    },
  },
];

export function subsystemTests(changed) {
  const tests = new Set();
  for (const { path, tests: groups } of subsystems) {
    const entry = `${ROOT}/${path}`;
    if (changed.has(`${entry}.ts`) || [...changed].some(f => f.startsWith(`${entry}/`) && f.endsWith('.ts'))) {
      for (const suite of Object.values(groups).flat()) tests.add(suite);
    }
  }
  return tests;
}
