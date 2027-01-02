// src/lab/sdf-zombie/webgpu/game-breath.ts
//
// Level art that BREATHES: a mesh tagged `sway: "breath"` swells along its own normals by its
// `_BREATH` vertex weight (0 = bone, strap or floor: still; 1 = the softest part). The rhythm is
// pure (breath-motion.ts). It wakes with the lamps in its room that wait for an event, so the same
// event that lights it also makes it hold its breath. Null when the level's art has no such piece.

import * as THREE from 'three/webgpu';
import { attribute, normalLocal, positionLocal, uniform } from 'three/tsl';
import { breathAt } from './breath-motion';
import type { GameContext } from './game-context';
import type { FloatNode } from './game-sector-mesh';

/** How far the softest skin travels on a full breath, m. */
const REACH_M = 0.07;
/** glTF attribute names arrive in lower case. */
const WEIGHT = '_breath';

export interface BreathRuntime {
  step(dt: number): void;
  /** A level event: what sleeps in a room whose lamps waited for it wakes up. */
  levelEvent(event: string): void;
  snapshot(): { pieces: number; full: number; woken: boolean };
}

/** Before the per-room light lists: it gives each piece its own node material, and they light that. */
export function createBreath(ctx: GameContext): BreathRuntime | null {
  const pieces = ((ctx.world.art?.objects ?? []) as THREE.Mesh[]).filter(m => m.userData.sway === 'breath' && m.geometry.hasAttribute(WEIGHT) && !Array.isArray(m.material));
  if (!pieces.length) return null;
  const library = ctx.boot.handle.renderer.library as unknown as { fromMaterial(m: THREE.Material): THREE.NodeMaterial | null };
  const full = uniform(0), made = new Map<THREE.Material, THREE.NodeMaterial>();
  for (const m of pieces) {
    const from = m.material as THREE.Material, mat = made.get(from) ?? library.fromMaterial(from);
    if (!mat) continue;
    made.set(from, mat);
    mat.positionNode = positionLocal.add(normalLocal.mul((attribute(WEIGHT, 'float') as unknown as FloatNode).mul(full).mul(REACH_M)));
    m.material = mat;
    m.geometry.computeBoundingSphere();
    m.geometry.boundingSphere!.radius += REACH_M;
    m.userData.dynamic = true;                                  // no blood or bullet marks: they would hang in the air as it sinks
  }
  const rooms = new Set(pieces.map(m => m.userData.room as number | undefined));
  let t = 0, wokenAt: number | null = null;
  return {
    step(dt) { t += dt; full.value = breathAt(t, wokenAt); },
    levelEvent(event) {
      if (wokenAt === null && ctx.world.light?.lamps.some(l => l.on === event && rooms.has(l.room))) wokenAt = t;
    },
    snapshot: () => ({ pieces: pieces.length, full: +full.value.toFixed(3), woken: wokenAt !== null }),
  };
}
