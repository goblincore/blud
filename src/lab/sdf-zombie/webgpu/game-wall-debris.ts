// src/lab/sdf-zombie/webgpu/game-wall-debris.ts
//
// WALL DEBRIS IN PLAY: the chunks, sparks and dust rounds knock out of walls, floors and ceilings, at any time scale.
// On by default; `?walldebris=0` or `__sdfGame.setWallDebris(false)` turns it off. The rules are
// ../wall-debris.ts, where rounds land game-surface-hits.ts, the drawing wall-debris-view.ts.
import * as THREE from 'three/webgpu';
import { applyWallDebrisTuning, CHUNK_CAP, createWallDebris, DUST_CAP, SPARK_CAP, WALL_DEBRIS, warmWallDebris, type DebrisLevel, type WallDebrisTuning } from '../wall-debris';
import type { GameContext } from './game-context';
import { debrisGround } from './game-hit-trace';
import type { SurfaceHits } from './game-surface-hits';
import type { HitLight } from './hit-light';
import { simTimeMs } from './sim-clock';
import { createWallDebrisView, type WallDebrisView } from './wall-debris-view';

export interface WallDebrisStats { enabled: boolean; chunks: number; dust: number; sparks: number; replaced: number; hits: number; caps: { chunks: number; dust: number; sparks: number }; /** CPU for the last step with hits, all of them together (ms). */ lastHitsMs: number; drawn: boolean; tuning: WallDebrisTuning }
export interface GameWallDebris {
  readonly enabled: boolean;
  view: WallDebrisView;
  /** After the rounds moved. */
  step(): void;
  /** Draws the dust and sparks over the finished world (game-render-frame.ts). */
  render(): void;
  set(to: boolean | Record<string, unknown>): WallDebrisStats & { rejected: string[] };
  clear(): void;
  stats(): WallDebrisStats;
}

/** Null under the deferred renderer. */
export function createGameWallDebris(ctx: GameContext, hits: SurfaceHits, light: HitLight): GameWallDebris | null {
  if (ctx.boot.deferredMode) return null;
  const debris = createWallDebris(), view = createWallDebrisView(debris, light), { handle } = ctx.boot;
  let enabled = false, lastHitsMs = 0, spent = 0, clock = 0;
  const now = () => simTimeMs() / 1000;
  const level: DebrisLevel = {
    floorAt: (x, z) => debrisGround(ctx)?.floorAt(x, z) ?? 0,
    blocked: hits.blocked,
  };
  hits.listen({
    wants: () => enabled,
    hit(h) {
      const t0 = performance.now();
      debris.hit(h, now(), level);
      light.watch(h.pos, now() + WALL_DEBRIS.dustLifeSec); spent += h.ms + performance.now() - t0;
    },
  });
  const sync = () => { view.sync(debris, now(), handle.scene.fog as THREE.Fog | null); };
  const stats = (): WallDebrisStats => ({ enabled, ...debris.stats(now()), caps: { chunks: CHUNK_CAP, dust: DUST_CAP, sparks: SPARK_CAP }, lastHitsMs, drawn: view.latePass.ready, tuning: { ...WALL_DEBRIS } });
  const it: GameWallDebris = {
    get enabled() { return enabled; },
    view, stats,
    step() {
      if (!enabled) return;
      // A replay rewinds the clock: what was launched after this moment has not happened yet.
      if (now() < clock) debris.clear();
      clock = now();
      if (spent) { lastHitsMs = spent; spent = 0; }
      debris.step(); sync();
    },
    render() { if (enabled) view.latePass.render(handle.renderer, handle.camera); },
    set(to) {
      const rejected = typeof to === 'boolean' ? [] : applyWallDebrisTuning(to).rejected;
      if (typeof to === 'boolean') {
        enabled = to; view.chunks.visible = to;
        if (to) { hits.build(); warmWallDebris(level, ctx.player.player.pos); view.latePass.prepare(handle.renderer, handle.camera, ctx.render.postAa.captureTarget); } else debris.clear();
      }
      if (enabled) sync();
      return { ...stats(), rejected };
    },
    clear() { debris.clear(); if (enabled) sync(); },
  };
  handle.scene.add(view.chunks);
  it.set(new URLSearchParams(location.search).get('walldebris') !== '0');
  import.meta.hot?.dispose(() => view.dispose());
  return it;
}
