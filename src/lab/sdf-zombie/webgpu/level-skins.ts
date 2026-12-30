// src/lab/sdf-zombie/webgpu/level-skins.ts
//
// Assign archived soldier and zombie looks to normal level spawns and group visible projections for playback.

import { MAX_ACTORS, type DreamActor } from './dream-motion';

// The GPU archive is ordered by kind. The kit and portrait must use the very same slot.
export const levelSoldiers = ['soldier-grim', 'soldier-four', 'soldier-decayed'];
export const levelZombies = ['hollow-teeth', 'pair-2', 'pair-1', 'pair-mask'];

// SD is the default. `enemySkins=original` keeps the older look.
export function prefersSdSkins(params: URLSearchParams): boolean {
  return params.get('enemySkins') !== 'original';
}

export function usesLevelSkins(params: URLSearchParams): boolean {
  return prefersSdSkins(params) && params.get('renderer') !== 'deferred'
    && params.get('dream') !== '1' && !params.has('gunnerFace');
}

type Actor = { characterName(): string };
export const levelSkinLayers = new WeakMap<Actor, number>();

export function nextSkinLayer(name: string, cast: readonly Actor[]): number | undefined {
  if (name !== 'soldier' && name !== 'zombie') return;
  let count = 0;
  for (const actor of cast) if (actor.characterName() === name) count++;
  return name === 'soldier' ? count % levelSoldiers.length : levelSoldiers.length + count % levelZombies.length;
}

// The shader stores a soldier's expression per portrait, but jaw and wound data per instance.
// Keep repeated soldier portraits in separate draws so one impact never animates two faces.
export function skinBatches(actors: DreamActor[]): DreamActor[][] {
  const batches: DreamActor[][] = [];
  for (const actor of actors) {
    const batch = batches.find(group => group.length < MAX_ACTORS &&
      (!actor.soldier || !group.some(other => other.id === actor.id)));
    if (batch) batch.push(actor);
    else batches.push([actor]);
  }
  return batches;
}
