// src/lab/sdf-zombie/webgpu/game-hand-cannon-view.ts
// Slot 9, the hand cannon: applies game-hand-cannon.ts timing to hand-cannon.glb's nodes.
export interface HandCannonView {
  onMouseDown(button: number): boolean;
  consumeEdge(): void;
  tick(dt: number): void;
  updateRig(): void;
  fire(): boolean;
  reload(): boolean;
  debug(): Record<string, unknown>;
}
