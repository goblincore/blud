// src/lab/sdf-zombie/rig-bind/bind.ts
//
// Assemble joint constraints, collision guards and primitive bindings once per rest body.

import type { BuildResult } from '../build-body';
import type { BoundRig } from './contract';
import { makeJoints } from './joints';
import { bindBends } from './bends';
import { endpointBinder } from './endpoints';
import { bindHead } from './head-bind';
import { primitiveBinder } from './primitives';
import { bindBonePrims } from './axial';
import { buildHeadKeepOut, buildTorsoGuards } from './guards';
import { bindTips } from './tips';

/**
 * Builds a rig from the body's resolved bone joints and binds every primitive
 * endpoint to its eligible joint or rigid frame.
 *
 * One endpoint follows exactly one point — an SDF primitive is owned by a
 * single bone, so there are no skinning weights to solve and no blend seams.
 */
export function bindRig(body: BuildResult): BoundRig {
  const { positions, indexOf, rig } = makeJoints(body);
  bindBends(body, rig, indexOf);

  const bindEnd = endpointBinder(body, positions, indexOf);
  const { head, ridesHead } = bindHead(body, positions, indexOf, bindEnd);
  // THE HEAD KEEP-OUT (rig.ts RigHeadKeepOut): a capsule along the skull axis,
  // sized from the head's own big spheres, that the arm segments may not enter.
  if (head) rig.headKeepOut = buildHeadKeepOut(body, positions, head, indexOf);

  const bindPrim = primitiveBinder(body, positions, indexOf, bindEnd);
  const binding = body.prims.map(bindPrim);
  rig.torsoGuards = buildTorsoGuards(body, positions, binding, indexOf);
  const { boneBinding, boneFrames } = bindBonePrims(body, positions, indexOf, bindPrim, ridesHead);
  const tips = bindTips(body, positions, indexOf);
  return { rig, binding, boneBinding, boneFrames, head, tips };
}
