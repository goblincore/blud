// src/lab/sdf-zombie/webgpu/level-relighting.ts
//
// Map the SD level lighting presets to the saved-skin compositor and the current game URL.

import { litControls, litCurve, type LitCurve } from './dream-lit';

export const relightingModes = {
  sprite: { label: 'Sprite', neural: false, hybrid: false, hint: 'Keep the lighting baked into the capture.' },
  lit: { label: 'Lit', neural: false, hybrid: false, hint: 'Light the skin directly with the room and flashlight.' },
  neural: { label: 'Neural', neural: true, hybrid: false, hint: 'Adjust the captured shadows and highlights as the light moves.' },
  hybrid: { label: 'Hybrid Lit', neural: false, hybrid: true, hint: 'Keep the captured detail in the beam center and light the edges.' },
  'hybrid-neural': { label: 'Hybrid Neural', neural: true, hybrid: true, hint: 'Keep detail in the beam center and use neural lighting at the edges.' },
} as const;
export type RelightingMode = keyof typeof relightingModes;
export interface LevelRelighting {
  mode: RelightingMode;
  contrast: boolean;
  curve: LitCurve;
}
export const defaultMode = 'hybrid-neural';
const param = (key: string) => 'sd' + key[0]!.toUpperCase() + key.slice(1);

export function levelRelighting(q = new URLSearchParams()): LevelRelighting {
  const mode = q.get('sdLight');
  const values: Partial<LitCurve> = {};
  for (const [key] of litControls) {
    const raw = q.get(param(key));
    if (raw?.trim()) values[key] = Number(raw);
  }
  return {
    mode: mode && Object.hasOwn(relightingModes, mode) ? mode as RelightingMode : defaultMode,
    contrast: q.get('sdTone') !== 'soft',
    curve: litCurve(values),
  };
}

export function relightingUrl(href: string, { mode, contrast, curve }: LevelRelighting) {
  const url = new URL(href);
  const set = (key: string, value?: string) => value === undefined
    ? url.searchParams.delete(key) : url.searchParams.set(key, value);
  set('sdLight', mode === defaultMode ? undefined : mode);
  set('sdTone', contrast ? undefined : 'soft');
  for (const [key, , , , initial] of litControls) {
    set(param(key), curve[key] === initial ? undefined : String(curve[key]));
  }
  return url.href;
}

// Sprite selects the existing unlit pipeline. Other modes share one shader and change uniforms live.
export function levelLighting({ mode, contrast, curve }: LevelRelighting) {
  const { neural, hybrid } = relightingModes[mode];
  return mode === 'sprite' ? undefined : { neural, hybrid, contrast, curve };
}
