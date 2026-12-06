// src/lab/sdf-zombie/webgpu/crown-rule.ts
//
// WHETHER A SPLASH ROUND THROWS A CROWN (crown spike, march/crown-flag.ts; owner 2026-12-03: "sometimes the round causes
// the splash/crown but other times it doesn't ... or maybe it's based on some logic"). Pure: the actor's hitSlug asks it
// per round (the logic rule by default since 2026-12-06); a crater the rule declines is the splash round's plain 9 cm crater, no crown.
//
//   ?crownrule=always             every splash round crowns;
//   ?crownrule=chance             with probability ?crownchance (0..1, default 0.5), decided by a hash of the round's
//                                 shot id: the same run replays the same way and no game random stream is drawn;
//   ?crownrule=logic (default)    the flesh is thrown out only when there is the energy and the flesh to throw:
//                                   - the round strikes SQUARE (the cosine between its path and the skin's normal at
//                                     least LOGIC.minCos): a glancing round gouges, it does not splash;
//                                   - from within LOGIC.maxRangeM of the muzzle (a round that has slowed does not);
//                                   - into FRESH flesh: no earlier crater within LOGIC.craterK of its radius of the
//                                     hit (a second round into a hole has nothing left to throw).
//                                 A round with no recorded muzzle point is judged on the other two.

export type CrownRule = 'always' | 'chance' | 'logic';

export const CROWN_LOGIC = { minCos: 0.6, maxRangeM: 8, craterK: 0.8 } as const;

export interface CrownRuleConfig { rule: CrownRule; chance: number }

export function crownRuleConfig(search: string): CrownRuleConfig {
  const q = new URLSearchParams(search);
  const r = q.get('crownrule');
  const rule: CrownRule = r === 'chance' || r === 'always' ? r : 'logic';
  const c = Number(q.get('crownchance') ?? 0.5);
  return { rule, chance: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0.5 };
}

export const CROWN_RULE: CrownRuleConfig = (() => {
  try {
    return crownRuleConfig((globalThis as { location?: { search?: string } }).location?.search ?? '');
  } catch {
    return { rule: 'logic', chance: 0.5 };
  }
})();

/** A shot id to 0..1, evenly (an integer hash: neighbouring ids land far apart). */
export function shotHash01(id: number): number {
  let h = (id | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export interface SplashHit {
  /** The round's shot id (ShotProvenance), for the chance rule. */
  shotId?: number;
  /** The round's direction of travel (unit) and the skin's outward normal at the hit (unit). */
  dir: readonly [number, number, number];
  normal: readonly [number, number, number];
  /** How far the round flew, m (muzzle to hit), when known. */
  rangeM?: number;
  /** Distance from the hit to the nearest earlier crater's centre over that crater's radius (Infinity when none). */
  craterReach: number;
}

/** Whether this splash round throws a crown. */
export function splashCrowns(h: SplashHit, cfg: CrownRuleConfig = CROWN_RULE): boolean {
  if (cfg.rule === 'always') return true;
  if (cfg.rule === 'chance') return h.shotId === undefined ? cfg.chance >= 0.5 : shotHash01(h.shotId) < cfg.chance;
  const cos = -(h.dir[0] * h.normal[0] + h.dir[1] * h.normal[1] + h.dir[2] * h.normal[2]);
  if (cos < CROWN_LOGIC.minCos) return false;
  if (h.rangeM !== undefined && h.rangeM > CROWN_LOGIC.maxRangeM) return false;
  return h.craterReach >= CROWN_LOGIC.craterK;
}
