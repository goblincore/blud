// src/lab/sdf-zombie/webgpu/game-fov.ts
//
// Select vertical field-of-view presets and preserve custom lenses in game URLs.
import { FISHEYE_DEFAULTS } from './fisheye';

export interface ControlTuning {
  strafePct?: number;
  turnPct?: number;
}

export interface LensFov extends ControlTuning {
  renderFovDeg: number;
  centerFovDeg: number;
}

const TIGHT = { id: 'tight', label: 'Claustrophobic', renderFovDeg: 47, centerFovDeg: 38 };
export const FOV_PRESETS = [
  { id: 'flat', label: 'Unwarped', renderFovDeg: 50, centerFovDeg: 50 },
  { id: 'standard', label: 'Standard', ...FISHEYE_DEFAULTS },
  TIGHT,
  { id: 'extreme', label: 'Extreme fisheye', renderFovDeg: 40, centerFovDeg: 26 },
] as const;

export const RENDER_MIN = 30;
export const RENDER_MAX = 110;
export const CENTER_MIN = 20;
export const SPEED_MIN = 10;
export const SPEED_MAX = 100;

export function matchingPreset(lens: LensFov) {
  return FOV_PRESETS.find(p => p.renderFovDeg === lens.renderFovDeg && p.centerFovDeg === lens.centerFovDeg);
}

function lensFromQuery(query: URLSearchParams, dev: boolean): LensFov {
  const value = query.get('fov');
  const preset = FOV_PRESETS.find(p => p.id === value);
  if (preset) return preset;
  const custom = /^(\d{2,3})-(\d{2,3})$/.exec(value ?? '');
  if (custom) {
    const renderFovDeg = Number(custom[1]), centerFovDeg = Number(custom[2]);
    if (renderFovDeg >= RENDER_MIN && renderFovDeg <= RENDER_MAX &&
        centerFovDeg >= CENTER_MIN && centerFovDeg <= renderFovDeg) return { renderFovDeg, centerFovDeg };
  }
  return dev && query.get('dream') === '1' ? TIGHT : FISHEYE_DEFAULTS;
}

const tuningKeys = ['strafePct', 'turnPct'] as const;

export function initialLensFov(query: URLSearchParams, dev: boolean): LensFov {
  const lens = { ...lensFromQuery(query, dev) };
  for (const key of tuningKeys) {
    const value = Number(query.get(key));
    if (Number.isInteger(value) && value >= SPEED_MIN && value <= SPEED_MAX) lens[key] = value;
  }
  return lens;
}

// Interpolate from full speed at 38° to half speed at 26°. An explicit
// percentage replaces the automatic value, so 100% always feels the same.
export function fovControlScale(center: number, overridePct?: number): number {
  if (overridePct !== undefined) return overridePct / 100;
  if (!(center > 0 && center < TIGHT.centerFovDeg)) return 1;
  return Math.max(SPEED_MIN, Math.round(100 - (TIGHT.centerFovDeg - center) * 50 / 12)) / 100;
}

export function fovUrl(href: string, lens: LensFov): string {
  const url = new URL(href);
  url.searchParams.set('fov', matchingPreset(lens)?.id ?? `${lens.renderFovDeg}-${lens.centerFovDeg}`);
  for (const key of tuningKeys) {
    if (lens[key] === undefined) url.searchParams.delete(key);
    else url.searchParams.set(key, String(lens[key]));
  }
  return url.href;
}

export interface FovControls {
  read(): LensFov;
  change(lens: LensFov): void;
  visible(): number;
}
