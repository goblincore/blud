import { expect, it } from 'vitest';
import { PerspectiveCamera } from 'three/webgpu';
import { referencePose } from './dream-reference';

it('records the game yaw convention, lens and eye at capture time', () => {
  const camera = new PerspectiveCamera(58, 4 / 3);
  camera.position.set(1, 1.62, -3);
  // As in game-camera-step, positive game yaw looks toward positive X.
  camera.lookAt(2, 1.62, -4);
  camera.updateMatrixWorld();
  const pose = referencePose(camera);
  expect(pose).toContain('Eye (1.000, 1.620, -3.000)');
  expect(pose).toContain('yaw 0.7854');
  expect(pose).toContain('vertical FOV 58.0°');
});
