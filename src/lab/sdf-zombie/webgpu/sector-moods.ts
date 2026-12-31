// src/lab/sdf-zombie/webgpu/sector-moods.ts
//
// ROOM MOODS (owner playtest 2026-11-01: "everything feels the same"). The converter gives each zone a mood from its Doom
// wall textures (scripts/levels/doom_tables.py MOODS): a sector `tint` on its ambient level (colour and how dark), and the
// colour of the zone's fill light. `?moods=0` strips both, the old even warm white, for the A/B; any
// other number is their strength (1 as the file has them, 2 twice as far from neutral).
//
// Pure: no three.js, no DOM.

import type { LevelDef } from './level-def';

/** The fill lights' colour without moods (doom_map.py). */
export const NEUTRAL_FILL = [1, 0.92, 0.82] as const;

/** Moves the moods of a parsed level to `k` times their distance from neutral, in place. */
export function scaleMoods(def: LevelDef, k: number): void {
  const push = (v: number, from: number) => Math.max(0.05, from + (v - from) * k);
  for (const s of def.sectors?.sectors ?? []) if (s.tint) s.tint = [push(s.tint[0], 1), push(s.tint[1], 1), push(s.tint[2], 1)];
  for (const r of def.rooms) for (const l of r.accents) {
    if (l.fixture === 'none' && !l.mood) l.color = [push(l.color[0], NEUTRAL_FILL[0]), push(l.color[1], NEUTRAL_FILL[1]), push(l.color[2], NEUTRAL_FILL[2])];
  }
}

/** Removes the moods from a parsed level, in place: no sector tints; fill lights (no fixture, no mood of their own) neutral. */
export function stripMoods(def: LevelDef): void {
  for (const s of def.sectors?.sectors ?? []) delete s.tint;
  for (const r of def.rooms) for (const l of r.accents) {
    if (l.fixture === 'none' && !l.mood) l.color = [...NEUTRAL_FILL];
  }
}
