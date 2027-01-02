// src/lab/sdf-zombie/webgpu/game-damage-marks.ts
//
// DAMAGE MARKS IN PLAY: bullet holes, slug craters and blast soot on walls, floors, ceilings and doors. On by default;
// `?damagemarks=0` or `__sdfGame.setDamageMarks(false)` turns them off. The rules are damage-marks.ts, the surfaces and
// where rounds land game-surface-hits.ts, the drawing damage-marks-view.ts.
//
// Marks follow the doors and lifts they are on, and go with a closet block or a gate that opens.
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import { bites, blastMarks, projectMark, shotMark, sightLimits, type Mark } from '../damage-marks';
import { createDamageMarksView, MARK_CAPS, type DamageMarksView } from './damage-marks-view';
import type { GameContext } from './game-context';
import type { RoundKind, SurfaceHits } from './game-surface-hits';
import type { HitLight } from './hit-light';

export interface DamageMarks {
  readonly enabled: boolean;
  view: DamageMarksView;
  setEnabled(on: boolean): void;
  /** Holes with depth, lit from where the lights are (on by default; `?markrelief=0`: the flat ones). */
  setRelief(on: boolean): void;
  /** Mark what a straight shot meets (the debris hears of it too). False when it leaves no mark. */
  shot(from: Vec3, to: Vec3, kind: RoundKind): boolean;
  /** A blast at `at`: its soot is laid over the next few frames, one surface each, behind the fireball. */
  blast(at: Vec3): void;
  /** Once a frame, after the surfaces: lay waiting soot, upload. */
  step(): void;
  clear(): void;
  stats(): { enabled: boolean; /** The deep holes are drawn (asked for, and their tiles are baked). */ relief: boolean; holes: number; soot: number; caps: typeof MARK_CAPS; dropped: number; vertices: number; surfaces: number; waiting: number; buildMs: number; lastShotMs: number; lastSootMs: number };
  dispose(): void;
}

export function createDamageMarks(ctx: GameContext, hits: SurfaceHits, light: HitLight | null = null): DamageMarks {
  const view = createDamageMarksView(light), { surfaces } = hits, waiting: Mark[] = [];
  let enabled = false, count = 0, lastShotMs = 0, lastSootMs = 0, laid = false;
  ctx.boot.handle.scene.add(view.mesh);
  ctx.boot.deferredApi?.router.register(view.mesh, 'forward');

  function lay(m: Mark): boolean {
    const s = surfaces[m.surface]!;
    if (s.gone) return false;
    return view.ring(m.kind).add(projectMark(surfaces, m, m.kind === 'scorch' ? sightLimits(surfaces, m) : null),
      m.surface, s.own ? s.slide : null, s.amount);
  }
  /** Rounds landed in this step. */
  let together = 0;
  hits.listen({
    wants: () => enabled,
    hit(h) {
      const t0 = performance.now();
      laid = lay(shotMark(surfaces, h, h.dir, h.kind, count++, h.wall.kind, bites(++together, h.wall.kind)));
      lastShotMs = h.ms + performance.now() - t0;
    },
    moved(id, slide, amount) { view.holes.move(id, slide, amount); view.soot.move(id, slide, amount); },
    dropped(id) { view.holes.clearSurface(id); view.soot.clearSurface(id); },
  });

  const marks: DamageMarks = {
    view,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = on; if (on) hits.build(); else waiting.length = 0;
      view.mesh.visible = on;
      ctx.world.barrels?.showScorches(!on);
    },
    setRelief(on) { view.setRelief(on); view.sync(ctx.boot.handle.scene.fog as THREE.Fog | null); },
    shot(from, to, kind) { laid = false; hits.shot(from, to, kind); return laid; },
    blast(at) {
      if (!enabled) return;
      waiting.push(...blastMarks(surfaces, at, count)); count += 8;
    },
    step() {
      together = 0;
      const next = enabled ? waiting.shift() : undefined;
      if (next) { const t0 = performance.now(); lay(next); lastSootMs = performance.now() - t0; }
      view.sync(ctx.boot.handle.scene.fog as THREE.Fog | null);
    },
    clear() { view.holes.clear(); view.soot.clear(); waiting.length = 0; },
    stats: () => ({ enabled, relief: view.reliefDrawn(), holes: view.holes.live(), soot: view.soot.live(), caps: MARK_CAPS, dropped: view.holes.dropped() + view.soot.dropped(),
      vertices: view.vertices(), surfaces: surfaces.length, waiting: waiting.length, buildMs: hits.buildMs, lastShotMs, lastSootMs }),
    dispose() { ctx.boot.deferredApi?.router.unregister(view.mesh); view.dispose(); },
  };
  const search = new URLSearchParams(location.search);
  marks.setEnabled(search.get('damagemarks') !== '0');
  marks.setRelief(search.get('markrelief') !== '0');
  import.meta.hot?.dispose(() => marks.dispose());
  return marks;
}
