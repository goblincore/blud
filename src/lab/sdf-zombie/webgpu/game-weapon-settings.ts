// src/lab/sdf-zombie/webgpu/game-weapon-settings.ts
//
// Per-weapon aim, reticle, dead zone and player round defaults for the Esc menu and gameplay.

import type { AimStyle } from './aim-style';
import type { RoundMode, WeaponSlot } from './game-weapon-slots';

export type ProjectileSpeed = 'native' | 'hitscan' | number; // metres per second
export interface WeaponControls {
  aim: AimStyle;
  crosshair: boolean;
  deadzonePct: number; // scales both free-aim axes before the strafe envelope
  speed: ProjectileSpeed;
}
type Defaults = WeaponControls & { label: string; round: RoundMode | null };

const free = { aim: 'free', crosshair: true, deadzonePct: 100, round: null, speed: 'native' } as const;
const gun = { ...free, aim: 'mouselook', round: 'standard' } as const;

export const WEAPON_DEFAULTS = {
  pistol: { ...free, label: 'Pistol', crosshair: false, deadzonePct: 75, round: 'splash', speed: 'hitscan' },
  flail: { ...free, label: 'Flail' },
  shotgun: { ...gun, label: 'Double shotgun' },
  pump: { ...gun, label: 'Pump shotgun' },
  machinegun: { ...gun, label: 'Machine gun' },
  dynamite: { ...free, label: 'Dynamite' },
  launcher: { ...free, label: 'Launcher' },
  flare: { ...free, label: 'Flare' },
  rod: { ...free, label: 'Rod' },
  axe: { ...free, label: 'Axe' },
  melter: { ...free, label: 'Melter' },
  chainsaw: { ...free, label: 'Chainsaw' },
} as const satisfies Record<WeaponSlot, Defaults>;

export function defaultControls(slot: WeaponSlot): WeaponControls {
  const { aim, crosshair, deadzonePct, speed } = WEAPON_DEFAULTS[slot];
  return { aim, crosshair, deadzonePct, speed };
}

export function makeWeaponControls(): Record<WeaponSlot, WeaponControls> {
  const slots = Object.keys(WEAPON_DEFAULTS) as WeaponSlot[];
  return Object.fromEntries(slots.map(slot => [slot, defaultControls(slot)])) as Record<WeaponSlot, WeaponControls>;
}

// Live ammunition stays in currentRound/selectRound, including the double's demo flags.
export function defaultRound(slot: WeaponSlot, crowns: boolean, slugOverride: boolean): RoundMode | null {
  const mode = WEAPON_DEFAULTS[slot].round;
  if (slugOverride && (slot === 'shotgun' || slot === 'pistol')) return 'slug';
  return mode === 'splash' && !crowns ? 'slug' : mode;
}
