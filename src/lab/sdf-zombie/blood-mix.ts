// src/lab/sdf-zombie/blood-mix.ts
//
// Blood mix recipes: which blood layers play on one hit and how strong, with a named starting recipe per situation, renderer-free.
//
// A hit can show several looks at once: the baked burst (blood-sheet-cards.ts), the particle spray
// (blood-sim.ts spawnImpactGout), a mist cloud (impact-mist.ts), the splash layer's small droplets, and the
// marks the baked burst leaves on the floor. A BloodMix says which of them, and how much of each. The lab
// (webgpu/blood-compare-main.ts) plays one recipe on its test hit so combinations can be judged by eye; the
// game plays them behind a switch that is off by default (blood-mix-hit.ts, webgpu/game-blood-mix.ts).

export type BloodMixSheets = 'off' | 'single' | 'heavy';
export type BloodMixSpray = 'off' | 'pellet' | 'slug' | 'stump';

export interface BloodMix {
  /** The baked burst: none, one card, or the doubled pair (a second, lagging, turned card). `size` multiplies
   *  the card's edge length. */
  sheets: { kind: BloodMixSheets; size: number };
  /** The particle spray: none, or one impact gout of that calibre. `amount` multiplies its droplet count. */
  spray: { kind: BloodMixSpray; amount: number };
  /** The mist cloud's strength: 0 = none, 1 = a full puff, above 1 = larger and denser. */
  mist: number;
  /** The splash layer's small droplets. */
  droplets: boolean;
  /** The marks the baked burst's pieces leave where they land. Nothing to do with the spray's own splats. */
  marks: boolean;
}

export const BLOOD_MIX_LIMITS = {
  sheetSize: [0.25, 3] as readonly [number, number],
  sprayAmount: [0, 2] as readonly [number, number],
  mist: [0, 2] as readonly [number, number],
};

export const BLOOD_MIX_NAMES = ['pellet', 'slug', 'stump', 'sheets-only'] as const;
export type BloodMixName = typeof BLOOD_MIX_NAMES[number];

/**
 * One starting recipe per situation, tuned by eye in the lab (docs/dev-notes/2026-12-07-blood-sheets/NOTES.md,
 * "Update: mixing layers").
 *   pellet       a light hit: a small burst inside a puff of mist, a few fast drops
 *   slug         a solid hit: a puff, one baked burst, a short fast spray (the pellet gout: the slug gout hangs
 *                on the wound as a dark clump over the burst's root and piles its splats under it)
 *   stump        a dismemberment or an explosion: a big cloud, the doubled burst, the heavy spray, floor marks
 *   sheets-only  the baked burst alone, as the lab showed it before mixing: the baseline
 */
export const BLOOD_MIX_RECIPES: Readonly<Record<BloodMixName, BloodMix>> = {
  pellet: { sheets: { kind: 'single', size: 0.45 }, spray: { kind: 'pellet', amount: 0.6 }, mist: 0.5, droplets: true, marks: false },
  slug: { sheets: { kind: 'single', size: 1 }, spray: { kind: 'pellet', amount: 1 }, mist: 0.9, droplets: true, marks: true },
  stump: { sheets: { kind: 'heavy', size: 1.8 }, spray: { kind: 'stump', amount: 0.6 }, mist: 1.8, droplets: true, marks: true },
  'sheets-only': { sheets: { kind: 'single', size: 1 }, spray: { kind: 'off', amount: 1 }, mist: 0, droplets: true, marks: true },
};

const SHEETS: readonly string[] = ['off', 'single', 'heavy'];
const SPRAYS: readonly string[] = ['off', 'pellet', 'slug', 'stump'];
const clampTo = (v: unknown, [lo, hi]: readonly [number, number], fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const isName = (v: unknown): v is BloodMixName => typeof v === 'string' && (BLOOD_MIX_NAMES as readonly string[]).includes(v);
const copy = (m: BloodMix): BloodMix => ({ sheets: { ...m.sheets }, spray: { ...m.spray }, mist: m.mist, droplets: m.droplets, marks: m.marks });

/** A fresh copy of a named recipe. */
export function bloodMixRecipe(name: BloodMixName): BloodMix {
  return copy(BLOOD_MIX_RECIPES[name]);
}

/** What a recipe may be written as: any subset of the fields, `sheets` and `spray` as just their kind, and
 *  `base` naming the recipe the missing fields come from (default 'sheets-only'). */
export interface BloodMixInput {
  base?: BloodMixName;
  sheets?: BloodMixSheets | { kind?: BloodMixSheets; size?: number };
  spray?: BloodMixSpray | { kind?: BloodMixSpray; amount?: number };
  mist?: number;
  droplets?: boolean;
  marks?: boolean;
}

/**
 * A whole, in-range recipe from a partial one. Never throws: a field that is missing, of the wrong type or not
 * finite keeps the base's value, and numbers are clamped to BLOOD_MIX_LIMITS.
 */
export function resolveBloodMix(input: BloodMixInput | null | undefined, base: BloodMix = BLOOD_MIX_RECIPES['sheets-only']): BloodMix {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const b = isName(i.base) ? BLOOD_MIX_RECIPES[i.base] : base;
  const L = BLOOD_MIX_LIMITS;
  const part = (v: unknown): Record<string, unknown> => (typeof v === 'string' ? { kind: v } : v && typeof v === 'object' ? v as Record<string, unknown> : {});
  const sh = part(i.sheets), sp = part(i.spray);
  return {
    sheets: {
      kind: typeof sh.kind === 'string' && SHEETS.includes(sh.kind) ? sh.kind as BloodMixSheets : b.sheets.kind,
      size: clampTo(sh.size, L.sheetSize, b.sheets.size),
    },
    spray: {
      kind: typeof sp.kind === 'string' && SPRAYS.includes(sp.kind) ? sp.kind as BloodMixSpray : b.spray.kind,
      amount: clampTo(sp.amount, L.sprayAmount, b.spray.amount),
    },
    mist: clampTo(i.mist, L.mist, b.mist),
    droplets: typeof i.droplets === 'boolean' ? i.droplets : b.droplets,
    marks: typeof i.marks === 'boolean' ? i.marks : b.marks,
  };
}

/**
 * A recipe from whatever a caller has: a recipe's name, a (partial) recipe object, or either of them as JSON
 * text. Throws on a string that is neither a name nor JSON, and on anything that is not a string or an object.
 */
export function parseBloodMix(input: unknown): BloodMix {
  if (isName(input)) return bloodMixRecipe(input);
  if (typeof input === 'string') {
    let parsed: unknown;
    try { parsed = JSON.parse(input); } catch { throw new Error(`blood mix: '${input.slice(0, 40)}' is not a recipe name (${BLOOD_MIX_NAMES.join(', ')}) or JSON`); }
    if (typeof parsed === 'string' && !isName(parsed)) throw new Error(`blood mix: no recipe named '${parsed.slice(0, 40)}'`);
    return parseBloodMix(parsed);
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('blood mix: a recipe is a name or an object');
  return resolveBloodMix(input as BloodMixInput);
}

/** The named recipe a mix is equal to, or 'custom'. */
export function bloodMixNameOf(mix: BloodMix): BloodMixName | 'custom' {
  for (const name of BLOOD_MIX_NAMES) {
    const r = BLOOD_MIX_RECIPES[name];
    if (r.sheets.kind === mix.sheets.kind && r.sheets.size === mix.sheets.size && r.spray.kind === mix.spray.kind
      && r.spray.amount === mix.spray.amount && r.mist === mix.mist && r.droplets === mix.droplets && r.marks === mix.marks) return name;
  }
  return 'custom';
}

/** True when the recipe fires the particle spray at all. */
export function bloodMixHasSpray(mix: BloodMix): boolean {
  return mix.spray.kind !== 'off' && mix.spray.amount > 0;
}

/** The part of a recipe the impact splash layer plays (webgpu/impact-splash.ts reads this off an event). */
export interface BloodMixSplashLayers {
  sheets: BloodMixSheets;
  /** Multiplies the baked card's edge length (and so its landings' spread and marks). */
  sheetScale: number;
  droplets: boolean;
  /** Mist strength, 0 = none. */
  mist: number;
  marks: boolean;
}

export function bloodMixSplashLayers(mix: BloodMix): BloodMixSplashLayers {
  return { sheets: mix.sheets.kind, sheetScale: mix.sheets.size, droplets: mix.droplets, mist: mix.mist, marks: mix.marks && mix.sheets.kind !== 'off' };
}
