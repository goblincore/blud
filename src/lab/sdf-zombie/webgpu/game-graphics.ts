// src/lab/sdf-zombie/webgpu/game-graphics.ts
//
// Defines live character sampling, flesh shading and camera reprojection settings.
import type { LevelRelighting } from './level-relighting';
import type { WarmJobState } from './warm-background';

export const SAMPLING_PRESETS = {
  original: 'Original',
  performance: 'Performance · Selective',
  quality: 'Quality · Hybrid',
} as const;
export type SamplingPreset = keyof typeof SAMPLING_PRESETS;
export function woundedLeanDefault(sampling: SamplingPreset): boolean {
  return sampling === 'quality';
}

export const FLESH_PRESETS = {
  original: 'Original',
  flesh: 'Flesh Shader',
  corpse: 'Corpse Shader',
  lite: 'FleshNet Lite',
  net: 'FleshNet',
} as const;
export type FleshPreset = keyof typeof FLESH_PRESETS;
export interface GraphicsSettings {
  flesh: FleshPreset;
  sampling: SamplingPreset;
  woundedLean: boolean;
  /** Omitted when the active renderer cannot offer the live comparison. */
  optimizedMarch?: boolean;
  reproject: boolean;
}
export interface GraphicsControls {
  readonly relighting?: LevelRelighting;
  readonly liveWoundedLean: boolean;
  readonly liveFlesh: boolean;
  readonly networkLabel: string | null;
  crowdState(): WarmJobState;
  read(): GraphicsSettings;
  change(next: GraphicsSettings): void;
  available(): boolean;
}

// Standalone previews hosting the full game can opt in. Renderer experiments
// own their shader configuration, including the developer comparison controls.
export function supportsGraphicsMenu(path: string, search: string, gamePreview = false): boolean {
  const q = new URLSearchParams(search);
  return (path.endsWith('/sdf-game.html') || gamePreview) && q.get('rendercompare') !== '1'
    && q.get('marchcompute') !== '0' && q.get('crowd') !== '0' && q.get('crowddispatch') !== 'boxes'
    && q.get('graphics') !== 'high' && !q.has('upscale') && !q.has('accum')
    && q.get('reproject') !== '30' && q.get('demo') !== 'replay' && !q.has('demofile');
}

export const GAME_GRAPHICS = supportsGraphicsMenu(
  globalThis.location?.pathname ?? '', globalThis.location?.search ?? '',
  globalThis.document?.documentElement?.hasAttribute('data-sdf-game') ?? false,
);

export function graphicsSettings(search: string): GraphicsSettings {
  const q = new URLSearchParams(search);
  const preset = q.get('sampling');
  const sampling = preset === 'performance' || preset === 'original' ? preset : 'quality';
  const lean = q.get('woundedlean');
  const shader = q.get('fleshshader');
  const net = q.get('fleshnet');
  return {
    flesh: net === 'lite' ? 'lite' : net !== null && net !== '0' ? 'net'
      : shader === 'corpse' ? 'corpse' : shader === null || shader === '0' ? 'original' : 'flesh',
    sampling,
    woundedLean: lean === '1' || (lean !== '0' && woundedLeanDefault(sampling)),
    optimizedMarch: q.get('singlepass') !== '1',
    reproject: q.get('reproject') === '60',
  };
}

// Level changes already preserve the URL. Keep settings scoped to this game tab.
export function graphicsUrl(href: string, settings: GraphicsSettings, liveFlesh = true): string {
  const url = new URL(href);
  if (settings.sampling === 'quality') url.searchParams.delete('sampling');
  else url.searchParams.set('sampling', settings.sampling);
  // Leave developer comparison URLs intact when the material is fixed at boot.
  if (liveFlesh) {
    url.searchParams.delete('fleshshader');
    url.searchParams.delete('fleshnet');
    if (settings.flesh === 'lite' || settings.flesh === 'net') {
      url.searchParams.set('fleshnet', settings.flesh === 'lite' ? 'lite' : '1');
    } else if (settings.flesh !== 'original') {
      url.searchParams.set('fleshshader', settings.flesh === 'corpse' ? 'corpse' : '1');
    }
  }
  // Hybrid needs an explicit 0 to keep a manual opt-out across level loads.
  if (settings.woundedLean === woundedLeanDefault(settings.sampling)) url.searchParams.delete('woundedlean');
  else url.searchParams.set('woundedlean', settings.woundedLean ? '1' : '0');
  if (settings.optimizedMarch !== undefined) {
    if (settings.optimizedMarch) url.searchParams.delete('singlepass');
    else url.searchParams.set('singlepass', '1');
  }
  if (settings.reproject) url.searchParams.set('reproject', '60');
  else url.searchParams.delete('reproject');
  return url.href;
}
