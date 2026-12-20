// src/lab/sdf-zombie/webgpu/game-spawn.ts
//
// Public entry points for spawning enemies, rebuilding the cast and updating live character materials.

export { spawnEnemy } from './spawn/enemy';
export { spawnAll, rebuildCast } from './spawn/cast';
export { GAME_LAST_STEP, GAME_LEVEL_SHADOW, reapplyFlesh, setFleshLook } from './spawn/appearance';
export { SMG_TARGET_CHEST_Y } from './spawn/mind';
export { GAME_RELAX, GAME_HULL_EXIT_BOUND, GAME_WOUND_EARLY_OUT, GAME_OMEGA, GAME_WOUND_STEP } from './game-march-accept';
