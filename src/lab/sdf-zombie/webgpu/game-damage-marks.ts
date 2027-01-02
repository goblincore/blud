// src/lab/sdf-zombie/webgpu/game-damage-marks.ts
//
// DAMAGE MARKS IN PLAY: bullet holes, slug craters and blast soot on walls, floors, ceilings and doors. On by default;
// `?damagemarks=0` or `__sdfGame.setDamageMarks(false)` turns them off. The rules are damage-marks.ts, the surfaces
// mark-surfaces.ts, the drawing damage-marks-view.ts.
//
// The level's collision says THAT a round stopped; where its mark goes is read from the level's MESHES along the round's
// path, so a mark always lies on something drawn (a collision box can be larger than the prop it stands for).
//
// Door leaves and lifts are moved by their shaders, not their matrices, so they are followed here by the same travel. A
// closet block and a gate go for good when they open, and take their marks with them. Barrels take none: a round
// that meets a drum damages it instead.
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import { add, normalize, scale, sub } from '../vec';
import { indexTriangles } from '../blood-surface';
import { blastMarks, projectMark, shotMark, sightLimits, type Mark, type MarkKind } from '../damage-marks';
import { sweepSurfaces, worldBounds, type MarkSurface } from '../mark-surfaces';
import { createDamageMarksView, MARK_CAPS, type DamageMarksView } from './damage-marks-view';
import { levelReceivers, type LevelReceiver } from './level-receivers';
import type { GameContext } from './game-context';
import type { Projectile } from './game-weapon';

/** How far past the collision hit the drawn surface is looked for (m). */
const BEHIND_M = 0.3;
/** A room level's rounds are not stopped by its ceiling; above this height (m) their path is swept for one. */
const CEILING_FROM_M = 1.9;

/** How a surface that can move or vanish stands now. */
interface Follow { surface: number; now(): { amount: number; gone: boolean }; /** Its marks go when it moves. */ sheds: boolean }

export interface DamageMarks {
  readonly enabled: boolean;
  view: DamageMarksView;
  setEnabled(on: boolean): void;
  /** One step of round `p`, from -> to; `stopped` when the level's collision ended it there. */
  round(p: Projectile, from: Vec3, to: Vec3, stopped: boolean, kind: Exclude<MarkKind, 'scorch'>): void;
  /** Mark what a straight shot meets. False when it meets nothing. */
  shot(from: Vec3, to: Vec3, kind: Exclude<MarkKind, 'scorch'>): boolean;
  /** A blast at `at`: its soot is laid over the next few frames, one surface each, behind the fireball. */
  blast(at: Vec3): void;
  /** Once a frame: follow the doors, lay waiting soot, upload. */
  step(): void;
  clear(): void;
  stats(): { enabled: boolean; holes: number; soot: number; caps: typeof MARK_CAPS; dropped: number; vertices: number; surfaces: number; waiting: number; buildMs: number; lastShotMs: number; lastSootMs: number };
  dispose(): void;
}

/** A surface per receiver, or per leaf when its vertices slide different ways (a split door). */
function surfacesOf(r: LevelReceiver): MarkSurface[] {
  r.mesh.updateWorldMatrix(true, false);
  const toWorld = [...r.mesh.matrixWorld.elements], toLocal = [...r.mesh.matrixWorld.clone().invert().elements];
  const make = (index: MarkSurface['index'], slide: Vec3, own: boolean): MarkSurface =>
    ({ index, toWorld, toLocal, ...worldBounds(index, toWorld), own, slide, amount: 0, gone: false });
  const slides = r.mesh.geometry.getAttribute('leafSlide'), ix = r.mesh.geometry.index;
  if (!slides) return [make(r.index, [0, 0, 0], false)];
  const leaves = new Map<string, { slide: Vec3; soup: number[] }>();
  for (let v = 0; v < r.positions.length / 3; v += 3) {
    const i = ix ? ix.getX(v) : v, slide: Vec3 = [slides.getX(i), slides.getY(i), slides.getZ(i)], key = slide.join();
    let leaf = leaves.get(key); if (!leaf) leaves.set(key, leaf = { slide, soup: [] });
    for (let k = 0; k < 9; k++) leaf.soup.push(r.positions[v * 3 + k]!);
  }
  return [...leaves.values()].map(l => make(indexTriangles(Float32Array.from(l.soup)), l.slide, true));
}

export function createDamageMarks(ctx: GameContext): DamageMarks {
  const view = createDamageMarksView();
  const surfaces: MarkSurface[] = [], follows: Follow[] = [], waiting: Mark[] = [];
  /** Rounds already marked while still flying (a ceiling): one mark a round. */
  const done = new WeakSet<Projectile>();
  let built = false, enabled = false, count = 0, buildMs = 0, lastShotMs = 0, lastSootMs = 0;
  ctx.boot.handle.scene.add(view.mesh);
  ctx.boot.deferredApi?.router.register(view.mesh, 'forward');

  function follow(mesh: THREE.Mesh, ids: number[]): void {
    const w = ctx.world, field = w.doors?.field;
    const d = field && mesh.geometry.getAttribute('leafSlide') ? field.defs.findIndex(def => def.id === mesh.userData.door) : -1;
    const lift = w.lifts?.meshes.indexOf(mesh) ?? -1, closet = w.closets?.meshes.indexOf(mesh) ?? -1;
    const gate = [...w.gateMeshes.values()].includes(mesh);
    if (d < 0 && lift < 0 && closet < 0 && !gate) return;
    for (const id of ids) {
      const s = surfaces[id]!;
      s.own = true;
      let amount = () => 0;
      if (d >= 0) amount = () => field!.open[d]!;
      else if (lift >= 0) {
        const def = w.level.def!.sectors!.lifts![lift]!;
        s.slide = [0, 1, 0]; amount = () => w.level.def!.sectors!.sectors[def.sector]!.floor - def.low;
      } else if (closet >= 0) { s.slide = [0, 1, 0]; const rt = w.closets!.rt, from = rt.at[closet]!; amount = () => rt.at[closet]! - from; }
      s.amount = amount();
      follows.push({ surface: id, now: () => ({ amount: amount(), gone: !mesh.visible }), sheds: closet >= 0 });
    }
  }
  function build(): void {
    if (built) return; built = true;
    const t0 = performance.now();
    ctx.world.levelGroup.updateMatrixWorld(true);
    for (const r of levelReceivers(ctx.world.levelGroup, ctx.world.surfacePieces)) {
      if (r.mesh.userData.barrel !== undefined || r.mesh.userData.dynamic) continue;
      const made = surfacesOf(r), first = surfaces.length;
      surfaces.push(...made);
      follow(r.mesh, made.map((_, i) => first + i));
    }
    buildMs = performance.now() - t0;
  }
  function track(): void {
    for (const f of follows) {
      const s = surfaces[f.surface]!, { amount, gone } = f.now();
      if ((gone && !s.gone) || (f.sheds && amount !== s.amount)) { view.holes.clearSurface(f.surface); view.soot.clearSurface(f.surface); }
      else if (amount !== s.amount) { view.holes.move(f.surface, s.slide, amount); view.soot.move(f.surface, s.slide, amount); }
      s.amount = amount; s.gone = gone;
    }
  }
  function lay(m: Mark): boolean {
    const s = surfaces[m.surface]!;
    if (s.gone) return false;
    return view.ring(m.kind).add(projectMark(surfaces, m, m.kind === 'scorch' ? sightLimits(surfaces, m) : null),
      m.surface, s.own ? s.slide : null, s.amount);
  }

  const marks: DamageMarks = {
    view,
    get enabled() { return enabled; },
    setEnabled(on) {
      enabled = on; if (on) build(); else waiting.length = 0;
      view.mesh.visible = on;
      ctx.world.barrels?.showScorches(!on);
    },
    round(p, from, to, stopped, kind) {
      if (!enabled || done.has(p)) return;
      if (!stopped) {
        // Room levels only end a round at a box or (the player's) at the floor: look for the floor and the ceiling.
        if (ctx.world.level.def?.sectors) return;
        if (!(to[1] <= 0.02 && from[1] > 0) && !(to[1] > from[1] && to[1] > CEILING_FROM_M)) return;
        if (marks.shot(from, to, kind)) done.add(p);
        return;
      }
      done.add(p);
      marks.shot(from, add(to, scale(normalize(p.vel), BEHIND_M)), kind);
    },
    shot(from, to, kind) {
      if (!enabled) return false;
      const t0 = performance.now(), hit = sweepSurfaces(surfaces, from, to);
      const laid = hit !== null && lay(shotMark(surfaces, hit, sub(to, from), kind, count++));
      lastShotMs = performance.now() - t0;
      return laid;
    },
    blast(at) {
      if (!enabled) return;
      waiting.push(...blastMarks(surfaces, at, count)); count += 8;
    },
    step() {
      if (!built) return;
      track();
      const next = enabled ? waiting.shift() : undefined;
      if (next) { const t0 = performance.now(); lay(next); lastSootMs = performance.now() - t0; }
      view.sync(ctx.boot.handle.scene.fog as THREE.Fog | null);
    },
    clear() { view.holes.clear(); view.soot.clear(); waiting.length = 0; },
    stats: () => ({ enabled, holes: view.holes.live(), soot: view.soot.live(), caps: MARK_CAPS, dropped: view.holes.dropped() + view.soot.dropped(),
      vertices: view.vertices(), surfaces: surfaces.length, waiting: waiting.length, buildMs, lastShotMs, lastSootMs }),
    dispose() { ctx.boot.deferredApi?.router.unregister(view.mesh); view.dispose(); },
  };
  marks.setEnabled(new URLSearchParams(location.search).get('damagemarks') !== '0');
  import.meta.hot?.dispose(() => marks.dispose());
  return marks;
}
