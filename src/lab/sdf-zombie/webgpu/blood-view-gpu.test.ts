// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createBloodView } from './blood-view-gpu';
import { createBloodSim } from '../blood-sim';

it('uploads only live spray and splat matrices and clears the opposite slot on reuse', () => {
  // Narrow the spy to this test's 2D overload even when WebGPU canvas types are loaded.
  type Canvas2D = { getContext(id: '2d'): CanvasRenderingContext2D | null };
  const canvas = vi.spyOn(HTMLCanvasElement.prototype as Canvas2D, 'getContext').mockReturnValue({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
  } as unknown as CanvasRenderingContext2D);
  const view = createBloodView({ mist: true });
  try {
    const sim = createBloodSim(), camera = new THREE.PerspectiveCamera();
    const [drops, splats, mist] = view.objects as THREE.InstancedMesh[];
    const sync = () => view.sync(sim, camera);
    sync();
    expect([drops!.count, splats!.count, mist!.count]).toEqual([0, 0, 0]);
    sim.droplets.push({ pos: [2, 3, 4], vel: [1, 1, 0], age: 0, size: 0.05, life: 1, kind: 'drop' });
    sim.splats.push({ pos: [4, 0, 2], size: 0.1, yaw: 0 });
    sync();
    expect(drops!.instanceMatrix.array[12]).toBe(2);
    expect(mist!.instanceMatrix.array[12]).toBe(0);
    expect(splats!.count).toBe(1);
    sim.droplets.length = sim.splats.length = 0;
    sync();
    expect([drops!.count, splats!.count, mist!.count]).toEqual([0, 0, 0]);
    sim.droplets.push({ pos: [6, 3, 2], vel: [1, 1, 0], age: 0, size: 0.05, life: 1, kind: 'mist' });
    sync();
    expect(drops!.instanceMatrix.array[12]).toBe(0);
    expect(mist!.instanceMatrix.array[12]).toBe(6);
    expect(mist!.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
  } finally { view.dispose(); canvas.mockRestore(); }
});
