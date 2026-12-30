// src/lab/sdf-zombie/webgpu/game-fov.ts
//
// Select FOV presets, ease Dynamic world and weapon angles, and preserve tuning in game URLs.
import { FISHEYE_DEFAULTS } from './fisheye';
import { VIEWMODEL_REFERENCE_FOV_DEG } from './game-viewmodel';

export interface ControlTuning {
  strafePct?: number;
  turnPct?: number;
}

export interface LensTuning extends ControlTuning {
  weaponFov?: number;
  focusPct?: number;
  motion?: MotionTuning;
}

export interface LensFov extends LensTuning {
  renderFovDeg: number;
  centerFovDeg: number;
  dynamic?: boolean;
  focus?: boolean;
}

// Detailed center draws the whole world a second time, so it is off here. focusPct is what the menu toggle starts from.
const BALANCED = { id: 'balanced', label: 'Balanced (default)', ...FISHEYE_DEFAULTS, focusPct: 59 } as const;
const TIGHT = { id: 'tight', label: 'Claustrophobic', renderFovDeg: 47, centerFovDeg: 38 };
const WIDE = { id: 'wide', label: 'Wide fisheye', renderFovDeg: 110, centerFovDeg: 47, focus: true } as const;
const EXTREME = { renderFovDeg: 40, centerFovDeg: 26 };
export const WEAPON_MIN = 30;
export const WEAPON_MAX = 110;
export const MOTION = {
  movingCenter: { min: EXTREME.centerFovDeg, max: EXTREME.renderFovDeg, initial: 34 },
  easeInMs: { min: 10, max: 1000, initial: 417 },
  easeOutMs: { min: 10, max: 1500, initial: 539 },
  weaponMovingFov: { min: WEAPON_MIN, max: WEAPON_MAX, initial: VIEWMODEL_REFERENCE_FOV_DEG },
};
type MotionTuning = Partial<Record<keyof typeof MOTION, number>>;
export const FOV_PRESETS = [
  { id: 'flat', label: 'Unwarped', renderFovDeg: 50, centerFovDeg: 50 },
  { id: 'standard', label: 'Standard', renderFovDeg: 58, centerFovDeg: 46 },
  BALANCED,
  { id: 'close', label: 'Close', renderFovDeg: 57, centerFovDeg: 35 },
  TIGHT,
  { id: 'extreme', label: 'Extreme fisheye', ...EXTREME },
  WIDE,
  { id: 'dynamic', label: 'Dynamic', ...EXTREME, dynamic: true },
] as const;

export const RENDER_MIN = 30;
export const RENDER_MAX = 110;
export const CENTER_MIN = 20;
export const FOCUS_MIN = 10;
export const SPEED_MIN = 10;
export const SPEED_MAX = 100;

export function matchingPreset(lens: LensFov) {
  return FOV_PRESETS.find(p => p.renderFovDeg === lens.renderFovDeg && p.centerFovDeg === lens.centerFovDeg
    && ('focus' in p) === !!lens.focus && (p.id === 'dynamic') === !!lens.dynamic);
}

export interface DynamicFov {
  yaw?: number;
  pitch?: number;
  center: number;
  blend: number;
  tuning?: MotionTuning;
  preview?: boolean;
  peak: number;
  hold: number;
}

export function restingFov(tuning?: MotionTuning): DynamicFov {
  return { center: EXTREME.centerFovDeg, blend: 0, peak: 0, hold: 0, tuning };
}

export function weaponFovAt(rest: number, motion?: DynamicFov): number {
  if (!motion) return rest;
  return rest + motion.blend * ((motion.tuning?.weaponMovingFov ?? rest) - rest);
}

// Use the player's look, before camera shake and recoil. The brief peak
// hold bridges intermittent mouse packets and direction reversals.
export function stepDynamicFov(prev: DynamicFov, yaw: number, pitch: number, strafe: number, dt: number): DynamicFov {
  if (dt <= 0) return { ...prev, yaw, pitch };
  const dy = yaw - (prev.yaw ?? yaw);
  const rate = Math.hypot(Math.atan2(Math.sin(dy), Math.cos(dy)), pitch - (prev.pitch ?? pitch)) / dt;
  const motion = prev.preview ? 1 : Math.max(rate / 0.9, strafe);
  const t = Math.min(1, Math.max(0, (motion - 0.12) / 0.88));
  const demand = t * t * (3 - 2 * t);
  const hold = demand >= prev.peak && demand > 0 ? 0.09 : Math.max(0, prev.hold - dt);
  const peak = hold > 0 ? Math.max(demand, prev.peak) : demand;
  // Ease a shared weight so the weapon can move even with zero world widening.
  const { movingCenter = MOTION.movingCenter.initial, easeInMs = MOTION.easeInMs.initial,
    easeOutMs = MOTION.easeOutMs.initial } = prev.tuning ?? {};
  const tauMs = peak > prev.blend ? easeInMs : easeOutMs;
  const eased = peak + (prev.blend - peak) * Math.exp(-dt * 1000 / tauMs);
  const blend = Math.abs(eased - peak) < 0.001 ? peak : eased;
  const center = EXTREME.centerFovDeg + blend * (movingCenter - EXTREME.centerFovDeg);
  return { ...prev, yaw, pitch, peak, hold, center, blend };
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
  return dev && query.get('dream') === '1' ? TIGHT : BALANCED;
}

const tuningKeys = ['strafePct', 'turnPct', 'weaponFov'] as const;
const motionKeys = Object.keys(MOTION) as (keyof typeof MOTION)[];

export function initialLensFov(query: URLSearchParams, dev: boolean): LensFov {
  const lens = { ...lensFromQuery(query, dev) };
  if (!lens.dynamic && query.get('fovDetail') === '1') lens.focus = true;
  if (query.get('fovDetail') === '0') {
    delete lens.focus;
    delete lens.focusPct;
  }
  const pct = Number(query.get('focusPct'));
  if (lens.focus && Number.isInteger(pct) && pct >= FOCUS_MIN && pct <= 100) {
    if (pct === 100) delete lens.focusPct; // Full detail is implicit, including on custom angles.
    else lens.focusPct = pct;
  }
  for (const key of tuningKeys) {
    const value = Number(query.get(key));
    const [min, max] = key === 'weaponFov' ? [WEAPON_MIN, WEAPON_MAX] : [SPEED_MIN, SPEED_MAX];
    if (Number.isInteger(value) && value >= min && value <= max) lens[key] = value;
  }
  if (lens.dynamic) for (const key of motionKeys) {
    const value = Number(query.get(key));
    const { min, max } = MOTION[key];
    if (Number.isInteger(value) && value >= min && value <= max) (lens.motion ??= {})[key] = value;
  }
  return lens;
}

// Interpolate from full speed at 38° to half speed at 26°. An explicit
// percentage replaces the automatic value, so 100% always feels the same.
export function fovControlScale(center: number, overridePct?: number): number {
  if (overridePct !== undefined) return overridePct / 100;
  if (!(center > 0 && center < TIGHT.centerFovDeg)) return 1;
  const span = TIGHT.centerFovDeg - EXTREME.centerFovDeg;
  return Math.max(SPEED_MIN, Math.round(100 - (TIGHT.centerFovDeg - center) * 50 / span)) / 100;
}

export function fovUrl(href: string, lens: LensFov): string {
  const url = new URL(href);
  const preset = matchingPreset(lens);
  if (lens.focus && !lens.dynamic && !preset) url.searchParams.set('fovDetail', '1');
  else url.searchParams.delete('fovDetail');
  if (lens.focus && !lens.dynamic && lens.focusPct !== undefined && lens.focusPct < 100) {
    url.searchParams.set('focusPct', String(lens.focusPct));
  } else url.searchParams.delete('focusPct');
  url.searchParams.set('fov', preset?.id ?? `${lens.renderFovDeg}-${lens.centerFovDeg}`);
  for (const key of tuningKeys) {
    if (lens[key] === undefined) url.searchParams.delete(key);
    else url.searchParams.set(key, String(lens[key]));
  }
  for (const key of motionKeys) {
    const value = lens.dynamic && lens.motion?.[key];
    if (!value) url.searchParams.delete(key);
    else url.searchParams.set(key, String(value));
  }
  return url.href;
}

export interface FovControls {
  read(): LensFov;
  change(lens: LensFov): void;
  visible(): number;
  focusUnavailable?(): string | undefined;
  preview?(active: boolean): void;
}
