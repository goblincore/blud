// src/lab/sdf-zombie/webgpu/pump-atlas.ts
//
// Shared strip order and texture coordinates for the pump viewmodel and its offline finish bake.

export const finishes = [
  'blue',
  'black',
  'brass',
  'worn',
  'walnut',
  'leather',
  'paint',
  'shell',
  'sinew',
  'gilt',
] as const;
export type Finish = (typeof finishes)[number];
export const WIDTH = 512,
  ROW = 128,
  PAD = 8;

export function stripV(finish: Finish, t: number): number {
  return (finishes.indexOf(finish) * ROW + PAD + 0.5 + t * (ROW - 2 * PAD - 1)) / (ROW * finishes.length);
}
