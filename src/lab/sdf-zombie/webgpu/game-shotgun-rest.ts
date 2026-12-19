// src/lab/sdf-zombie/webgpu/game-shotgun-rest.ts
//
// Shared shotgun and hand rest poses set at load and read by the view model each tick.

import * as THREE from 'three/webgpu';

/** The gun's resting pose. Every per-frame offset -- reload, recoil -- is a
 *  DELTA from here, so nothing has to remember where "home" was. */
export const GUN_REST = {
  // TOWARD THE CENTRE. At x = 0.125 the gun sat well right of screen centre,
  // which pushed the support hand out to the left edge as a disconnected blob
  // instead of wrapping the fore-end. Centring the weapon is also the
  // classic-FPS placement the Realms-of-the-Haunting reference uses.
  pos: new THREE.Vector3(0.038, -0.115, -0.300),
  rollDeg: -4.5,
  pitchDeg: 2.5,
} as const;
/** Hand rest positions in VIEW space, read from the GLB's Grip_Hand and
 *  Fore_Hand locators at load. Hand-placed constants drifted out of contact
 *  with the weapon the moment the gun pose moved -- which is exactly what
 *  left the support hand floating unattached. These cannot drift. */
export const GRIP_HAND_REST = new THREE.Vector3();
export const FORE_HAND_REST = new THREE.Vector3();
