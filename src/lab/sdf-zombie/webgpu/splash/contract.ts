// src/lab/sdf-zombie/webgpu/splash/contract.ts
//
// Describe the splash layer controls, sheet loaders and landing queries.

import type * as THREE from 'three/webgpu';
import type { MeshBasicNodeMaterial } from 'three/webgpu';
import type { BloodSheetLanding } from '../../blood-sheet-cards';
import type { Vec3 } from '../../types';
import type { BloodSheetLoader, BloodSheetShedLoader } from '../blood-sheet-view';
import type { ImpactSplashEvent, ImpactSplashEventOptions } from './event';
import type { ImpactSplashLightRig } from './shading';

export interface SplashOptions {
  rig?: ImpactSplashLightRig; sheetLoad?: BloodSheetLoader; shedLoad?: BloodSheetShedLoader;
  /** The baked bursts an event may play (public/assets/lab/blood-sheets/<name>-*): default just 'impact'. The
   *  game passes BLOOD_SHEET_BURSTS. Loaders are called with each name. */
  bursts?: readonly string[];
}

export type ImpactSplashSpriteMode = 'procedural' | 'sheets';

export interface ImpactSplashLayer {
  /** Add to the scene. A Group holding the burst geometry and the droplets. */
  readonly object: THREE.Object3D;
  /** Live event count. */
  readonly eventCount: number;
  readonly vertexCount: number;
  readonly dropletCount: number;
  /** Mist-cloud puffs drawn by the last sync (impact-mist.ts): 0 unless an event's `layers.mist` is above 0. */
  readonly mistPuffCount: number;
  /** The burst material, exposed so a test/QA can pin the alpha plumbing
   *  (opacityNode + alphaTest) without a GPU. */
  readonly sheetMaterial: MeshBasicNodeMaterial;
  /** Production event API: emit one impact. `direction` is the OUTWARD wound
   *  normal. Returns the event so a caller can hold and inspect it. */
  emit(origin: Vec3, direction: Vec3, seed: number, options?: ImpactSplashEventOptions): ImpactSplashEvent;
  /** Advance every live event; dead events are removed. */
  step(dt: number): void;
  /** Drop every live event (e.g. before re-emitting on a seed change). */
  clear(): void;
  /** Rebuild the geometry from the current event list. Call once per frame,
   *  after the camera is final. */
  sync(camera: THREE.Camera): void;
  /** Soft-particle fade distance in metres (soft-fade.ts): every TRANSLUCENT
   *  blood element of the burst — the sprite cards, the membranes and the
   *  mist — fades as it approaches the scene surface behind it, so a card
   *  meeting the floor/body ends in a gradient instead of a straight cut.
   *  0 (the default) is fully inert, i.e. today's look. */
  setSoftFade(metres: number): void;
  /** Which big shapes an event draws: the procedural sprite cards (the default), or baked blood sheets
   *  (blood-sheet-view.ts). The sheet view, its material and its atlases are created on the first switch to
   *  'sheets', never before. The small droplets and the mist are drawn in both modes; in 'sheets' mode
   *  they fall with the sheet (sheetFallDrop) and stop at the event's floor. */
  readonly spriteMode: ImpactSplashSpriteMode;
  setSpriteMode(mode: ImpactSplashSpriteMode): void;
  /** The baked sheets' camera slide in metres (BLOOD_SHEET_TUNING.camSlide; 0 = off): each card is drawn the
   *  same on screen but nearer, so a sideways burst is not cut by the near half of the body. Clamped 0..1. */
  readonly sheetCamSlide: number;
  setSheetCamSlide(metres: number): void;
  /** The baked sheets' atlases are loaded, so 'sheets' mode draws cards. False before the first switch to
   *  'sheets' (no view yet), while loading, and after a failed load. */
  readonly sheetsReady: boolean;
  /** The atlas load failed (logged once by the view; not retried), so 'sheets' mode draws no big shapes.
   *  False before the first switch to 'sheets' and while loading. */
  readonly sheetsFailed: boolean;
  /** Where the baked sheets of the live events have met their floor SO FAR: one mark (a blood-sim Splat plus
   *  the time it landed, seconds after its hit) per piece of every live event that was emitted with a
   *  `floorY` and whose own clock has reached that piece's landing. Stateless: it is recomputed from each
   *  event's current `time`, so it is right whether events are stepped or their time is set by hand, and
   *  scrubbing back takes marks away. Empty outside 'sheets' mode, and until the atlases and the shed file
   *  (impact-shed.json) have loaded; a missing shed file only means no landings. An event's marks leave
   *  this list when the event dies, so a host that keeps marks copies them out (see sheetLandingsOf). */
  sheetLandings(): readonly BloodSheetLanding[];
  /** EVERY landing one event will make, earliest first, whatever its clock says: for a host that schedules
   *  its own stains at emit time. Empty under the same conditions as sheetLandings. */
  sheetLandingsOf(ev: ImpactSplashEvent): readonly BloodSheetLanding[];
  setVisible(v: boolean): void;
  dispose(): void;
}
