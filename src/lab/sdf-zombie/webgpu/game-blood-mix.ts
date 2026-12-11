// src/lab/sdf-zombie/webgpu/game-blood-mix.ts
//
// The blood mix in the game (on by default since 2026-12-08; `?bloodmix=0` or `__sdfGame.setBloodMix(false)` turns it off): a hit's baked burst, mist and small droplets through the impact splash layer, and the burst's landings as surface stains or floor splats.
//
// Nothing here runs or is created while the switch is off (`?bloodmix=0`): no splash layer, no sheet view, no
// atlas fetch, no mist view. The recipes and every decision are in ../blood-mix.ts and ../blood-mix-hit.ts
// (pure, tested); this file only hands them to the layer, the blood sim and the surface-stain view.
import type { GameContext } from './game-context';
import { bloodMixSplashLayers, bloodMixNameOf, type BloodMix } from '../blood-mix';
import {
  bloodMarkBudget, bloodMarkBudgetLeft, bloodMarkDrop, bloodMarksOwed, bloodMixForHit, makeBloodMarkClock,
  resolveBloodMixSwitch, stepBloodMarkClock, type BloodHitKind, type BloodMarkClock,
} from '../blood-mix-hit';
import type { BloodSheetLanding } from '../blood-sheet-cards';
import { landingFloor } from '../debris-ground';
import type { Vec3 } from '../types';
import { debrisGround } from './game-hit-trace';
import { ensureImpactSplashLayer } from './game-wound-vfx';
import type { ImpactSplashEvent } from './impact-splash';
import { impactSplashPresets } from './impact-splash-profiles';

/** A hit whose baked pieces have not all landed yet. */
export interface BloodMixPending {
  ev: ImpactSplashEvent;
  clock: BloodMarkClock;
}

/** The blood view draws this many splats (blood-sim.ts MAX_SPLATS). */
const SPLAT_CAP = 256;
/** The layer keeps this many events; a hit pushed out of it stops drawing, but its pending marks (kept here, from the
 *  layer's landing cache) still land until their clock ends or this list's own cap drops them. */
const PENDING_CAP = 8;

export interface BloodMixReport {
  enabled: boolean;
  /** 'per-hit' (pellet, slug or stump by the hit), a recipe's name, or 'custom'. */
  recipe: string;
  /** The splash layer exists (it is made the first time the switch is on). */
  available: boolean;
  sheetsReady: boolean;
  sheetsFailed: boolean;
  events: number;
  /** Hits with marks still to land. */
  pending: number;
  /** Bursts played since the page loaded, by recipe name. */
  bursts: Record<string, number>;
  /** Marks laid since the page loaded, by where they went. */
  laid: { stains: number; splats: number; missed: number };
  /** True when landings go to the surface-stain view (`?surfaceblood=1`), false when they go to floor splats. */
  decals: boolean;
}

export function bloodMixReport(ctx: GameContext): BloodMixReport {
  const sw = ctx.panels.bloodMix, layer = ctx.panels.impactSplashLayer;
  return {
    enabled: sw.enabled,
    recipe: !sw.enabled ? 'off' : sw.override ? bloodMixNameOf(sw.override) : 'per-hit',
    available: layer !== null,
    sheetsReady: layer?.sheetsReady ?? false,
    sheetsFailed: layer?.sheetsFailed ?? false,
    events: layer?.eventCount ?? 0,
    pending: ctx.panels.bloodMixPending.length,
    bursts: { ...ctx.panels.bloodMixTally },
    laid: { ...ctx.panels.bloodMixLaid },
    decals: ctx.vfx.surfaceBlood?.enabled ?? false,
  };
}

/**
 * Flip the switch. On: the splash layer is made if it is not there yet and put in sheets mode, which starts
 * the one-time fetch of the baked atlases (so the first hit is not blank). Off: the layer goes back to its
 * procedural cards and is shown only if `?impactsplash` wants it. Hits already in flight stop drawing their
 * bursts (procedural mode draws no sheets) and, once the layer has no landings to give (it answers with none outside
 * sheets mode), their pending marks stop too; the clocks run out and drop.
 * `value` as resolveBloodMixSwitch reads it; throws on a recipe it cannot read (the switch is then unchanged).
 */
export function setBloodMix(ctx: GameContext, value: unknown): BloodMixReport {
  ctx.panels.bloodMix = resolveBloodMixSwitch(value);
  const on = ctx.panels.bloodMix.enabled;
  if (on) ensureImpactSplashLayer(ctx);
  const layer = ctx.panels.impactSplashLayer;
  if (layer) {
    layer.setSpriteMode(on ? 'sheets' : 'procedural');
    layer.setVisible(on || ctx.panels.impactSplashEnabled);
  }
  return bloodMixReport(ctx);
}

/** The floor under a hit: the sector floor there on a sector level (`fallback` off the map), y = 0 on a room level. */
/** The baked burst's camera slide in metres (../blood-sheet-cards.ts camSlide; 0 = off). Returns the value the
 *  splash layer kept, or null when there is no layer yet. `?sheetslide=` and `__sdfGame.setSheetSlide`. */
export function setBloodMixSheetSlide(ctx: GameContext, metres: number): number | null {
  const layer = ctx.panels.impactSplashLayer;
  if (!layer) return null;
  layer.setSheetCamSlide(metres);
  return layer.sheetCamSlide;
}

export function bloodMixFloorY(ctx: GameContext, at: Vec3, fallback: number | undefined): number {
  const ground = debrisGround(ctx);
  if (!ground) return 0;
  return landingFloor(ground, at[0], at[2], fallback ?? at[1]);
}

/**
 * One hit through the splash layer with the recipe's layers: the baked burst (kind and size), the mist, the
 * small droplets. The recipes are tuned over the slug's splash profile, as in the lab, whatever the hit kind.
 */
export function emitBloodMixHit(ctx: GameContext, mix: BloodMix, origin: Vec3, direction: Vec3, seed: number, floorY: number): void {
  ensureImpactSplashLayer(ctx);
  const layer = ctx.panels.impactSplashLayer;
  if (!layer) return;
  if (layer.spriteMode !== 'sheets') layer.setSpriteMode('sheets');
  layer.setVisible(true);
  // The hit count salts the seed, so one wound hit twice gives two different bursts (no RNG stream is drawn).
  const salted = (seed ^ Math.imul(++ctx.panels.bloodMixHits, 0x9e3779b1)) >>> 0;
  const ev = layer.emit(origin, direction, salted, { profile: impactSplashPresets.spurt, floorY, layers: bloodMixSplashLayers(mix) });
  const name = bloodMixNameOf(mix);
  ctx.panels.bloodMixTally[name] = (ctx.panels.bloodMixTally[name] ?? 0) + 1;
  const pending = ctx.panels.bloodMixPending;
  const budget = bloodMarkBudgetLeft(bloodMarkBudget(mix), bloodMarksOwed(pending.map(p => p.clock)));
  if (budget <= 0) return;
  pending.push({ ev, clock: makeBloodMarkClock(salted, budget, ev.lifetime) });
  while (pending.length > PENDING_CAP) pending.shift();
}

/**
 * A burst for blood that does not come through a wound's bleed (a body blown to pieces: game-gib-actor.ts): the
 * recipe for `kind` once, from `origin` along `direction`. Nothing with the switch off or bleeding frozen. Only
 * the splash layer's parts play; the caller's own gout is the spray.
 */
export function emitBloodMixBurst(ctx: GameContext, kind: BloodHitKind, origin: Vec3, direction: Vec3, seed: number, floorHint?: number): void {
  const mix = bloodMixForHit(ctx.panels.bloodMix, kind);
  if (!mix || !ctx.vfx.bleedEnabled) return;
  emitBloodMixHit(ctx, mix, origin, direction, seed, bloodMixFloorY(ctx, origin, floorHint));
}

/** The sim's own tolerance (blood-sim.ts stamp): a splat sits only on a floor this close to the drop's. */
const FLOOR_TOLERANCE = 0.02;

/** DECALS OFF (or a decal sweep that missed): a floor splat in the sim's list, as the lab draws the marks. On a
 *  sector level it is laid only if the floor under the mark is within FLOOR_TOLERANCE of the burst's own floor
 *  (`floorY`), else it would land in the next room or on a ledge metres away; it sits at the burst's floor. */
function layFloorSplat(ctx: GameContext, mark: BloodSheetLanding, floorY: number | undefined): boolean {
  const ground = debrisGround(ctx);
  let y = mark.pos[1];
  if (ground) {
    const under = landingFloor(ground, mark.pos[0], mark.pos[2], NaN);
    if (!Number.isFinite(under)) return false;
    if (floorY !== undefined && Math.abs(under - floorY) > FLOOR_TOLERANCE) return false;
    y = floorY ?? under;
  }
  const splats = ctx.vfx.bloodSim.splats;
  splats.push({ pos: [mark.pos[0], y, mark.pos[2]], size: mark.size, yaw: mark.yaw });
  while (splats.length > SPLAT_CAP) splats.shift();
  return true;
}

function layMark(ctx: GameContext, ev: ImpactSplashEvent, mark: BloodSheetLanding): void {
  const laid = ctx.panels.bloodMixLaid;
  const surfaces = ctx.vfx.surfaceBlood;
  if (surfaces?.enabled) {
    // BLOOD DECALS ON: the piece becomes a stain on whatever it meets, like the sim's own drops.
    const drop = bloodMarkDrop(ev.origin, mark);
    const hit = surfaces.sweep(drop.flight.from, drop.flight.to) ?? surfaces.sweep(drop.fall.from, drop.fall.to);
    if (hit) {
      surfaces.deposit(hit, { vel: [drop.vel[0], drop.vel[1], drop.vel[2]], size: drop.size, burst: true });
      laid.stains++;
      return;
    }
    // both sweeps missed: fall through to a floor splat
  }
  if (layFloorSplat(ctx, mark, ev.floorY)) laid.splats++;
  else laid.missed++;
}

/** Advance every pending hit's clock by `dt` GAME seconds (0 while paused, scaled in bullet time) and lay the
 *  marks that came due. Called every tick; returns at once when nothing is pending. */
export function stepBloodMixMarks(ctx: GameContext, dt: number): void {
  const pending = ctx.panels.bloodMixPending;
  if (pending.length === 0) return;
  const layer = ctx.panels.impactSplashLayer;
  for (let i = pending.length - 1; i >= 0; i--) {
    const p = pending[i]!;
    const { due, done } = stepBloodMarkClock(p.clock, dt, () => layer?.sheetLandingsOf(p.ev) ?? []);
    for (const mark of due) layMark(ctx, p.ev, mark);
    if (done) pending.splice(i, 1);
  }
}
