// src/lab/sdf-zombie/webgpu/splash/layer.ts
//
// Manage bounded wound events and coordinate procedural sprites, baked sheets, mist and droplet uploads.

import * as THREE from 'three/webgpu';
import type { ImpactMistEventIn } from '../../impact-mist';
import type { Vec3 } from '../../types';
import { createImpactMistView, type ImpactMistView } from '../impact-mist-view';
import { createImpactSplashSprites } from '../impact-splash-sprites';
import type { ImpactSplashLayer, SplashOptions } from './contract';
import {
  createImpactSplashEvent, stepImpactSplashEvent, type ImpactSplashEvent, type ImpactSplashEventOptions,
} from './event';
import { createSplashMeshes } from './meshes';
import { defaultRig } from './shading';
import { createSplashSheets } from './sheets';
import { IMPACT_SPLASH_MAX_EVENTS } from './tuning';
import { createSplashUpload } from './upload';

export function createImpactSplashLayer(options: SplashOptions = {}): ImpactSplashLayer {
  const rig = options.rig ?? defaultRig();
  const events: ImpactSplashEvent[] = [];
  const meshes = createSplashMeshes(rig);
  const { sheet, membranes, droplets, mist, sheetMaterial, uSoftFade, depthFade } = meshes;
  const upload = createSplashUpload(meshes);
  const sprites = createImpactSplashSprites(rig, depthFade);
  sprites.object.name = 'splash-sprites';
  const group = new THREE.Group();
  group.add(sprites.object);
  group.add(sheet, membranes, droplets, mist);
  const sheets = createSplashSheets(group, rig, depthFade, options, events);
  const NO_EVENTS: readonly ImpactSplashEvent[] = [];
  let mistCloud: ImpactMistView | null = null;
  const mistEvents: ImpactMistEventIn[] = [];
  let lastVertexCount = 0;

  function emit(origin: Vec3, direction: Vec3, seed: number, opts?: ImpactSplashEventOptions): ImpactSplashEvent {
    const ev = createImpactSplashEvent(origin, direction, seed, opts);
    events.push(ev);
    while (events.length > IMPACT_SPLASH_MAX_EVENTS) events.shift();
    return ev;
  }

  function step(dt: number): void {
    for (let i = events.length - 1; i >= 0; i--) {
      if (!stepImpactSplashEvent(events[i]!, dt)) events.splice(i, 1);
    }
  }

  function clear(): void { events.length = 0; }

  function sync(camera: THREE.Camera): void {
    const procedural = sheets.spriteMode === 'procedural';
    sprites.object.visible = procedural;
    sprites.sync(procedural ? events : NO_EVENTS, camera);
    sheets.sync(camera);
    // The mist cloud (impact-mist.ts): only events that ask for one have it, and the view is made by the first.
    mistEvents.length = 0;
    for (const ev of events) {
      const strength = ev.layers?.mist ?? 0;
      if (strength > 0) mistEvents.push({ origin: ev.origin, direction: ev.direction, seed: ev.seed, time: ev.time, strength });
    }
    if (mistEvents.length > 0 && !mistCloud) {
      mistCloud = createImpactMistView(rig);
      mistCloud.object.name = 'impact-mist';
      group.add(mistCloud.object);
    }
    mistCloud?.sync(mistEvents, camera);
    lastVertexCount = upload(events, camera, sheets.spriteMode);
  }

  return {
    object: group,
    get eventCount() { return events.length; },
    get vertexCount() { return lastVertexCount; },
    get dropletCount() { return droplets.count; },
    get mistPuffCount() { return mistCloud?.puffCount ?? 0; },
    get sheetMaterial() { return sheetMaterial; },
    emit,
    step,
    clear,
    sync,
    setSoftFade(metres: number) {
      // Clamped like the other live tuning: a negative distance is inert, not a
      // divide-by-zero, and a huge one would erase the burst.
      uSoftFade.value = Number.isFinite(metres) ? Math.max(0, Math.min(4, metres)) : 0;
    },
    get spriteMode() { return sheets.spriteMode; },
    get sheetCamSlide() { return sheets.sheetCamSlide; },
    setSheetCamSlide: sheets.setSheetCamSlide,
    setSpriteMode: sheets.setSpriteMode,
    sheetLandings: sheets.sheetLandings,
    sheetLandingsOf: sheets.sheetLandingsOf,
    get sheetsReady() { return sheets.sheetsReady; },
    get sheetsFailed() { return sheets.sheetsFailed; },
    setVisible(v: boolean) { group.visible = v; },
    dispose() {
      sheets.dispose();
      mistCloud?.dispose();
      sprites.dispose();
      meshes.dispose();
    },
  };
}
