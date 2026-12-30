// src/lab/sdf-zombie/webgpu/dream-husk.ts
//
// Fit the saved Husk projection to its own skull on the unchanged Iron skeleton.

import skull from '../characters/mauler-husk.head?raw';
import type { BuildResult } from '../build-body';
import { segmentQuat } from '../rig-frames';
import type { Vec3 } from '../types';
import { add, len, qRotate, sub } from '../vec';
import type { DreamActor } from './dream-motion';
import { HUSK_VIEW_SIZE } from './dream-husk.wgsl';

// Both archive IDs and the original local Kept IDs refer to these takes.
export function ironNeck(params: URLSearchParams) {
  const look = params.get('dreamLook');
  return params.get('dreamNeck') !== '0' &&
    (look === 'mauler-iron-rivet' || look === 'mauler-iron-1798380522112-0' ||
     look === 'mauler-iron-snarl' || look === 'mauler-iron-1798387266530-0');
}

// The skin above the brow turns with the spine around the hips, even
// at fixed body yaw. On Husk the high eye is attached to this same bone.
export function poseMaulerSpine(actor: DreamActor, body: BuildResult,
                             joints: { names: readonly string[]; points: Vec3[] }, yaw: number) {
  const trunk = actor.regions.find(p => p.limb === 'torso');
  const rest = body.clusters.find(c => c.limb === 'torso');
  const spine = body.bones.get('spine');
  const hips = joints.points[joints.names.indexOf('hips')];
  const chest = joints.points[joints.names.indexOf('chest')];
  if (!trunk || !rest || !spine || !hips || !chest || len(sub(chest, hips)) < .001) return;
  trunk.orientation = segmentQuat(sub(spine.tail, spine.head), sub(chest, hips), yaw);
  trunk.center = add(hips, qRotate(trunk.orientation, sub(rest.center, spine.head)));
}

// These are auxiliary views of a single archived look. No model, new
// projected depth, or additional crowd actor is needed to replay them.
export async function loadHuskViews() {
  const images = await Promise.allSettled(['back', 'side'].map(async angle => {
    const url = '/assets/character-skin-lab/mauler-husk-' + angle + '.png';
    const response = await fetch(url);
    if (!response.ok) throw new Error('Cannot load ' + url);
    return createImageBitmap(await response.blob(), {
      resizeWidth: HUSK_VIEW_SIZE, resizeHeight: HUSK_VIEW_SIZE, resizeQuality: 'high',
    });
  }));
  const views = images.flatMap(image => image.status === 'fulfilled' ? [image.value] : []);
  if (views.length === 2) return views;
  views.forEach(v => v.close());
  console.warn('Husk is using the frontal skin wrap because an auxiliary view is missing.');
  return [];
}

export function isHusk(params?: URLSearchParams) {
  const look = params?.get('dreamLook');
  // The local Kept copy and its named archive entry share the capture.
  return params?.get('dreamHusk') !== '0' &&
    (look === 'mauler-iron-husk' || look === 'mauler-iron-1798375662387-0');
}

export function huskAppearance(iron: string, params?: URLSearchParams) {
  if (!isHusk(params)) return;
  const start = iron.indexOf('  blob head on skull ');
  const end = iron.indexOf('\nface\n', start);
  if (start < 0 || end < 0) throw new Error('Missing Iron skull block');
  return {
    bodySource: iron.slice(0, start) + skull + iron.slice(end),
    equipment: { kit: '/assets/lab/mauler-husk-kit.gltf', prop: '' },
  };
}
