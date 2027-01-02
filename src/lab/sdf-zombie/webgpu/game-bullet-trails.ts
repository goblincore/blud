// src/lab/sdf-zombie/webgpu/game-bullet-trails.ts
//
// BULLET TRAILS IN PLAY: bullet time's air trails behind the player's and enemies' rounds. On by default;
// `?bullettrails=0` or `__sdfGame.setBulletTrails(false)` turns them off. The rules are ../bullet-trails.ts, the drawing
// bullet-trails-view.ts. While they are on, rounds leave game-bullet-time.ts's flat screen ring.
import { worldScaleAt } from '../bullet-time';
import { applyBulletTrailTuning, BULLET_TRAILS, createBulletTrails, type BulletTrailTuning } from '../bullet-trails';
import { createBulletTrailsView, type BulletTrailsView } from './bullet-trails-view';
import type { GameContext } from './game-context';
import { eyeOf } from './game-player';
import { simTimeMs } from './sim-clock';

export interface GameBulletTrails {
  readonly enabled: boolean;
  view: BulletTrailsView;
  /** Before the rounds move; `dt` is the world's step (the sim clock has already taken it). */
  begin(dt: number): void;
  /** After they moved. */
  end(): void;
  /** Draws them over the finished world (game-render-frame.ts). */
  render(): void;
  /** On, off, or a retune (bullet-trails.ts applyBulletTrailTuning). */
  set(to: boolean | Record<string, unknown>): BulletTrailStats & { rejected: string[] };
  stats(): BulletTrailStats;
}
export interface BulletTrailStats { enabled: boolean; live: number; flying: number; own: number; dropped: number; drawn: boolean; tuning: BulletTrailTuning }

/** Null under the deferred renderer, which has no such draw. */
export function createGameBulletTrails(ctx: GameContext): GameBulletTrails | null {
  if (ctx.boot.deferredMode) return null;
  const trails = createBulletTrails(), view = createBulletTrailsView();
  let enabled = new URLSearchParams(location.search).get('bullettrails') !== '0';
  const prepare = () => view.pass.prepare(ctx.boot.handle.renderer, ctx.boot.handle.camera, ctx.render.postAa.captureTarget);
  if (enabled) prepare();
  const now = () => simTimeMs() / 1000;
  const live = () => enabled && ctx.player.bulletTime.intensity > 0;
  /** Bullet time's eased depth, 0..1, as the world's own slowing follows it. */
  const depth = () => 1 - worldScaleAt(ctx.player.bulletTime.intensity, 0);
  const stats = (): BulletTrailStats => ({ enabled, ...trails.stats(), drawn: view.mesh.visible && view.pass.ready, tuning: { ...BULLET_TRAILS } });
  const it: GameBulletTrails = {
    get enabled() { return enabled; },
    view, stats,
    render() { view.pass.render(ctx.boot.handle.renderer, ctx.boot.handle.camera); },
    begin(dt) { if (live()) trails.begin(ctx.weapon.pellets, ctx.weapon.soldierPellets, now() - dt); },
    end() {
      if (!live()) { if (view.mesh.visible || trails.stats().live) { trails.clear(); view.hide(); } return; }
      trails.end(ctx.weapon.pellets, ctx.weapon.soldierPellets, now(), eyeOf(ctx.player.player));
      view.sync(trails, now(), depth());
    },
    set(to) {
      const rejected = typeof to === 'boolean' ? [] : applyBulletTrailTuning(to).rejected;
      if (typeof to === 'boolean') { enabled = to; if (to) prepare(); else { trails.clear(); view.hide(); } }
      else if (view.mesh.visible) view.sync(trails, now(), depth());   // a retune shows at once, paused or not
      return { ...stats(), rejected };
    },
  };
  import.meta.hot?.dispose(() => view.dispose());
  return it;
}
