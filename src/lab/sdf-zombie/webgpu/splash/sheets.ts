// src/lab/sdf-zombie/webgpu/splash/sheets.ts
//
// Load baked burst variants on demand, dispatch sheet events and cache landing schedules.

import type * as THREE from 'three/webgpu';
import {
  BLOOD_SHEET_TUNING, buildBloodSheetLandings, sheetBurstIndex,
  type BloodSheetEventIn, type BloodSheetLanding, type BloodSheetShed,
} from '../../blood-sheet-cards';
import { createBloodSheetView, loadBloodSheetShed, loadBloodSheets, type BloodSheetView } from '../blood-sheet-view';
import type { ImpactSplashSpriteMode, SplashOptions } from './contract';
import type { ImpactSplashEvent } from './event';
import type { ImpactSplashLightRig } from './shading';

export function createSplashSheets(
  group: THREE.Group, rig: ImpactSplashLightRig, depthFade: unknown,
  options: SplashOptions, events: readonly ImpactSplashEvent[],
) {
  let spriteMode: ImpactSplashSpriteMode = 'procedural';
  // One view per baked burst (options.bursts; default the one 'impact'). Each event plays ONE of them, picked
  // by its seed among those that have not failed to load (sheetBurstIndex), so variants break up repeats.
  // `shed` is that burst's piece paths, loaded with its atlases on the first switch to 'sheets'. Null while
  // loading and if it failed: the burst still draws, it just leaves no landings.
  interface SheetBurst { name: string; view: BloodSheetView; shed: BloodSheetShed | null; events: BloodSheetEventIn[] }
  const burstNames = options.bursts && options.bursts.length > 0 ? [...options.bursts] : ['impact'];
  let bursts: SheetBurst[] | null = null;
  let sheetCamSlide = BLOOD_SHEET_TUNING.camSlide;
  const burstOf = (seed: number): SheetBurst | null => {
    if (!bursts) return null;
    const live = bursts.filter(b => !b.view.failed);
    return live.length > 0 ? live[sheetBurstIndex(seed, live.length)]! : null;
  };
  const landingCache = new WeakMap<ImpactSplashEvent, readonly BloodSheetLanding[]>();
  const NO_LANDINGS: readonly BloodSheetLanding[] = [];
  const sheetEventOf = (ev: ImpactSplashEvent): BloodSheetEventIn => ({
    origin: ev.origin, direction: ev.direction, seed: ev.seed, time: ev.time, lifetime: ev.lifetime,
    scale: (ev.profile?.scale ?? 1) * (ev.layers?.sheetScale ?? 1), opacity: ev.profile?.opacity ?? 1,
    heavy: ev.layers ? ev.layers.sheets === 'heavy' : ev.profile?.style === 'explosion',
    ...(ev.floorY !== undefined ? { floorY: ev.floorY } : {}),
  });
  function sheetLandingsOf(ev: ImpactSplashEvent): readonly BloodSheetLanding[] {
    const b = burstOf(ev.seed);
    const meta = b?.view.sideMeta, shed = b?.shed;
    if (spriteMode !== 'sheets' || !shed || !meta || ev.floorY === undefined) return NO_LANDINGS;
    if (ev.layers && (!ev.layers.marks || ev.layers.sheets === 'off')) return NO_LANDINGS;
    let all = landingCache.get(ev);
    // an event's landings depend on nothing that changes over its life (its time is not read)
    if (!all) { all = buildBloodSheetLandings(sheetEventOf(ev), shed, meta); landingCache.set(ev, all); }
    return all;
  }
  function sheetLandings(): readonly BloodSheetLanding[] {
    const out: BloodSheetLanding[] = [];
    for (const ev of events) for (const l of sheetLandingsOf(ev)) if (l.time <= ev.time) out.push(l);
    return out;
  }

  function sync(camera: THREE.Camera): void {
    if (bursts) {
      for (const b of bursts) { b.view.object.visible = spriteMode === 'sheets'; b.events.length = 0; }
      if (spriteMode === 'sheets') {
        // `events` is oldest first (emit appends, the cap shifts the front, step splices in place), which
        // is the order buildBloodSheetCards assumes when it keeps the newest over its cap.
        for (const ev of events) if (ev.layers?.sheets !== 'off') burstOf(ev.seed)?.events.push(sheetEventOf(ev));
        for (const b of bursts) b.view.sync(b.events, camera, { camSlide: sheetCamSlide });
      }
    }
  }

  return {
    sync,
    get spriteMode() { return spriteMode; },
    get sheetCamSlide() { return sheetCamSlide; },
    setSheetCamSlide(metres: number) {
      sheetCamSlide = Number.isFinite(metres) ? Math.max(0, Math.min(1, metres)) : BLOOD_SHEET_TUNING.camSlide;
    },
    setSpriteMode(mode: ImpactSplashSpriteMode) {
      spriteMode = mode === 'sheets' ? 'sheets' : 'procedural';
      if (spriteMode === 'sheets' && !bursts) {
        bursts = burstNames.map((name, i): SheetBurst => {
          const view = createBloodSheetView(rig, depthFade, () => (options.sheetLoad ?? loadBloodSheets)(name));
          // the first keeps the name the tests and the lab look for
          view.object.name = i === 0 ? 'blood-sheets' : `blood-sheets-${name}`;
          group.add(view.object);
          const b: SheetBurst = { name, view, shed: null, events: [] };
          let loading: Promise<BloodSheetShed>;
          try { loading = Promise.resolve((options.shedLoad ?? loadBloodSheetShed)(name)); } catch (err) { loading = Promise.reject(err); }
          loading.then((s) => { b.shed = s; }).catch((err: unknown) => {
            console.warn(`blood sheets: no shed file for ${name}; it will leave no landings`, err);
          });
          return b;
        });
      }
    },
    sheetLandings,
    sheetLandingsOf,
    get sheetsReady() { return bursts?.some(b => b.view.ready) ?? false; },
    get sheetsFailed() { return bursts?.every(b => b.view.failed) ?? false; },
    dispose() {
      for (const b of bursts ?? []) b.view.dispose();
    },
  };
}
