// src/lab/sdf-zombie/blood-mix-hit.ts
//
// The game's blood mix switch: which recipe a hit plays, what its particle gout becomes, and which of the baked burst's landings leave a mark and when, renderer-free.
//
// blood-mix.ts says what a recipe is; the lab plays one on a test hit. This module is what the GAME needs on
// top: a switch that is off by default (`?bloodmix=1`, `__sdfGame.setBloodMix`), the hit kind -> recipe map,
// the recipe's spray as a blood-sim gout, and the thinning and timing of the floor marks so one burst cannot
// churn the sim's splat cap or the surface-stain cap. webgpu/game-blood-mix.ts does the wiring.
import {
  BLOOD_MIX_RECIPES, parseBloodMix, type BloodMix, type BloodMixName, type BloodMixSpray,
} from './blood-mix';
import type { BloodSheetLanding } from './blood-sheet-cards';
import { BLOOD_SHEET_TUNING } from './blood-sheet-cards';
import type { DensityPack } from './blood-sim';
import type { Vec3 } from './types';

/** The hit kinds the game's bleed path knows (bleed-registry.ts BleedKind): a shotgun pellet, a solid hit
 *  (a slug, a blade), and the stump a sever leaves (a dismemberment, an explosion's torn limbs, a popped head). */
export type BloodHitKind = 'pellet' | 'slug' | 'stump';

/** The switch: off, on with a recipe per situation (`override` null), or on with ONE recipe for every hit. */
export interface BloodMixSwitch {
  enabled: boolean;
  override: BloodMix | null;
}

export function makeBloodMixSwitch(): BloodMixSwitch {
  return { enabled: false, override: null };
}

/** The recipe a hit kind plays when the switch names none. */
export const BLOOD_MIX_FOR_HIT: Readonly<Record<BloodHitKind, BloodMixName>> = {
  pellet: 'pellet',
  slug: 'slug',
  stump: 'stump',
};

export function bloodMixNameForHit(kind: BloodHitKind): BloodMixName {
  return BLOOD_MIX_FOR_HIT[kind] ?? 'slug';
}

/** The recipe this hit plays, or null with the switch off (the game then does exactly what it always did). */
export function bloodMixForHit(sw: BloodMixSwitch, kind: BloodHitKind): BloodMix | null {
  if (!sw.enabled) return null;
  return sw.override ?? BLOOD_MIX_RECIPES[bloodMixNameForHit(kind)];
}

/**
 * The switch from whatever a caller has: true, 1, '1', 'true' or 'on' = on, a recipe per situation (an empty
 * object too); false, 0, null, undefined, '0', 'false', 'off' or '' = off; a recipe's name, a (partial) recipe
 * object or either as JSON = on with that one recipe for every hit. Case and surrounding spaces do not matter
 * for the words. Throws (parseBloodMix) on a string that is none of these.
 */
export function resolveBloodMixSwitch(value: unknown): BloodMixSwitch {
  if (value === null || value === undefined || value === false || value === 0) return makeBloodMixSwitch();
  if (value === true || value === 1) return { enabled: true, override: null };
  if (typeof value === 'string') {
    const w = value.trim().toLowerCase();
    if (w === '' || w === '0' || w === 'false' || w === 'off') return makeBloodMixSwitch();
    if (w === '1' || w === 'true' || w === 'on') return { enabled: true, override: null };
  } else if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length === 0) {
    return { enabled: true, override: null };
  }
  return { enabled: true, override: parseBloodMix(value) };
}

/**
 * The recipe's particle spray as one blood-sim impact gout (blood-sim.ts spawnImpactGout), or null for no
 * gout. `packFor` is the character's own density pack for a gout kind (gore-tuning.ts goutPack); the recipe's
 * amount multiplies its droplet count. An amount of exactly 1 hands the character's pack through untouched.
 */
export function bloodMixGout(
  mix: BloodMix, packFor: (kind: BloodHitKind) => DensityPack | undefined,
): { kind: Exclude<BloodMixSpray, 'off'>; pack: DensityPack | undefined } | null {
  const kind = mix.spray.kind;
  if (kind === 'off' || !(mix.spray.amount > 0)) return null;
  const pack = packFor(kind);
  if (mix.spray.amount === 1) return { kind, pack };
  return { kind, pack: { ...pack, countMul: (pack?.countMul ?? 1) * mix.spray.amount } };
}

/** Marks one hit may leave, and the most that may be waiting to land at once over every hit in flight. */
export const BLOOD_MARK_BUDGET = { light: 3, solid: 8, heavy: 16, inFlight: 48 };

/** How many marks a recipe's baked burst may leave: none without marks or sheets, 16 for the doubled burst,
 *  8 for one full-size burst, 3 for a small one. (The shipped pellet recipe has marks off: 0.) */
export function bloodMarkBudget(mix: BloodMix): number {
  if (!mix.marks || mix.sheets.kind === 'off') return 0;
  if (mix.sheets.kind === 'heavy') return BLOOD_MARK_BUDGET.heavy;
  return mix.sheets.size < 0.75 ? BLOOD_MARK_BUDGET.light : BLOOD_MARK_BUDGET.solid;
}

/** A hit's budget once the marks other hits still owe are counted, so a volley or a body blown apart cannot
 *  queue more than BLOOD_MARK_BUDGET.inFlight. */
export function bloodMarkBudgetLeft(budget: number, owed: number): number {
  return Math.max(0, Math.min(budget, BLOOD_MARK_BUDGET.inFlight - Math.max(0, owed)));
}

function hash01(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * At most `budget` of a burst's landings: the largest marks first (equal sizes in an order fixed by the
 * seed), returned earliest first. Same landings, budget and seed in, same marks out.
 */
export function thinBloodMarks(landings: readonly BloodSheetLanding[], budget: number, seed: number): BloodSheetLanding[] {
  const n = Math.max(0, Math.floor(Number.isFinite(budget) ? budget : 0));
  if (n === 0 || landings.length === 0) return [];
  const order = landings.map((l, i) => ({ l, tie: hash01(seed | 0, i) }));
  order.sort((a, b) => b.l.size - a.l.size || a.tie - b.tie);
  return order.slice(0, n).map(o => o.l).sort((a, b) => a.time - b.time);
}

/** The marks whose landing falls in (from, to] of the hit's own clock. A clock that did not move (a paused
 *  game) gives none; a slowed one (bullet time) gives them later, each exactly once. Pass a negative `from`
 *  for the first call so a mark at time 0 is not lost. */
export function bloodMarksDue(marks: readonly BloodSheetLanding[], from: number, to: number): BloodSheetLanding[] {
  if (!(to > from)) return [];
  return marks.filter(m => m.time > from && m.time <= to);
}

/**
 * One hit's marks between two ticks, from the burst's raw landings: thin to the budget, then take what is
 * due. The whole schedule as one pure function (the game caches the thinned list; see BloodMarkClock).
 */
export function bloodMixMarksDue(
  landings: readonly BloodSheetLanding[], budget: number, seed: number, from: number, to: number,
): BloodSheetLanding[] {
  return bloodMarksDue(thinBloodMarks(landings, budget, seed), from, to);
}

/** One hit's mark schedule as the game keeps it. `time` is the hit's own clock (game time, so it is slowed by
 *  bullet time and stopped by a pause); `laidTo` is the clock value up to which marks have been laid, -1
 *  before any (the landings may arrive late, while the baked files are still loading). */
export interface BloodMarkClock {
  seed: number;
  budget: number;
  lifetime: number;
  time: number;
  laidTo: number;
  marks: readonly BloodSheetLanding[] | null;
}

export function makeBloodMarkClock(seed: number, budget: number, lifetime: number): BloodMarkClock {
  return { seed, budget, lifetime, time: 0, laidTo: -1, marks: null };
}

/**
 * Advance one hit's clock by `dt` game seconds and return the marks that became due. `landings` is called
 * only while the clock has none yet, and may keep answering with an empty list (the files are loading): the
 * marks already past are then laid on the tick the landings arrive. `done` is true once the hit's lifetime is
 * over, which is when the caller drops the clock.
 */
export function stepBloodMarkClock(
  clock: BloodMarkClock, dt: number, landings: () => readonly BloodSheetLanding[],
): { due: BloodSheetLanding[]; done: boolean } {
  if (dt > 0) clock.time = Math.min(clock.lifetime, clock.time + dt);
  if (!clock.marks) {
    const all = landings();
    if (all.length > 0) clock.marks = thinBloodMarks(all, clock.budget, clock.seed);
  }
  let due: BloodSheetLanding[] = [];
  if (clock.marks && clock.time > clock.laidTo) {
    due = bloodMarksDue(clock.marks, clock.laidTo, clock.time);
    clock.laidTo = clock.time;
  }
  return { due, done: !(clock.time < clock.lifetime) };
}

/** The marks every clock in the list still owes: a clock without landings yet owes its whole budget. */
export function bloodMarksOwed(clocks: readonly BloodMarkClock[]): number {
  let n = 0;
  for (const c of clocks) n += c.marks ? c.marks.filter(m => m.time > c.laidTo).length : c.budget;
  return n;
}

/** A landed piece as the surface-stain system wants it (blood-surface.ts depositStain): the two rays to find
 *  the surface with, and the drop to deposit. */
export interface BloodMarkDrop {
  /** Wound to landing: a wall or a prop in the way takes the mark. */
  flight: { from: Vec3; to: Vec3 };
  /** Straight down through the landing, for a floor that is not at the hit's floor height (a step, a ledge). */
  fall: { from: Vec3; to: Vec3 };
  vel: Vec3;
  size: number;
}

/**
 * The drop a landing stands for. Velocity: the horizontal run from the wound over the flight time, and the
 * burst's own fall speed at that time (BLOOD_SHEET_TUNING.fallGravity), so a far-flung piece smears and one
 * under the wound lands round. Size: depositStain makes a stain of radius about 2.8 x a droplet's size, so
 * the mark's edge length maps back through that.
 */
export function bloodMarkDrop(origin: Vec3, mark: BloodSheetLanding): BloodMarkDrop {
  const T = BLOOD_SHEET_TUNING;
  const t = Math.max(0.05, mark.time);
  const [x, y, z] = mark.pos;
  return {
    flight: { from: [origin[0], origin[1], origin[2]], to: [x, y - 0.05, z] },
    fall: { from: [x, y + 0.4, z], to: [x, y - 1.5, z] },
    vel: [(x - origin[0]) / t, -T.fallGravity * Math.max(0, t - T.fallDelay), (z - origin[2]) / t],
    size: mark.size / 5.6,
  };
}
