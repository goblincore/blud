// src/lab/sdf-zombie/webgpu/game-graphics.ts
//
// Defines the live character sampling presets and independent camera reprojection setting.
export const SAMPLING_PRESETS = {
  original: 'Original',
  performance: 'Performance · Selective',
  quality: 'Quality · Hybrid',
} as const;
export type SamplingPreset = keyof typeof SAMPLING_PRESETS;
export interface GraphicsSettings {
  sampling: SamplingPreset;
  reproject: boolean;
}
export interface GraphicsControls {
  read(): GraphicsSettings;
  change(next: GraphicsSettings): void;
  available(): boolean;
}

// Reserve the live pipelines for the game. Labs and explicit renderer experiments
// own their shader configuration, including the developer comparison controls.
export function supportsGraphicsMenu(path: string, search: string): boolean {
  const q = new URLSearchParams(search);
  return path.endsWith('/sdf-game.html') && q.get('rendercompare') !== '1'
    && q.get('marchcompute') !== '0' && q.get('crowd') !== '0' && q.get('crowddispatch') !== 'boxes'
    && q.get('graphics') !== 'high' && !q.has('upscale') && !q.has('accum')
    && q.get('reproject') !== '30' && q.get('demo') !== 'replay' && !q.has('demofile');
}

export const GAME_GRAPHICS = supportsGraphicsMenu(globalThis.location?.pathname ?? '', globalThis.location?.search ?? '');

export function graphicsSettings(search: string): GraphicsSettings {
  const q = new URLSearchParams(search);
  const sampling = q.get('sampling');
  return {
    sampling: sampling === 'performance' || sampling === 'quality' ? sampling : 'original',
    reproject: q.get('reproject') === '60',
  };
}

// Level changes already preserve the URL. Keep settings scoped to this game tab.
export function graphicsUrl(href: string, settings: GraphicsSettings): string {
  const url = new URL(href);
  if (settings.sampling === 'original') url.searchParams.delete('sampling');
  else url.searchParams.set('sampling', settings.sampling);
  if (settings.reproject) url.searchParams.set('reproject', '60');
  else url.searchParams.delete('reproject');
  return url.href;
}
