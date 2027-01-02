// src/lab/sdf-zombie/webgpu/game-surface-hits.ts
//
// WHERE ROUNDS LAND: the level's drawn surfaces, kept where they stand now, and the search for the one a round met. The
// damage marks and the wall debris both listen here, so each round is looked up once.
//
// The level's collision says THAT a round stopped; where it landed is read from the level's MESHES along its path, so a
// hit is always on something drawn (a collision box can be larger than the prop it stands for).
//
// Door leaves and lifts are moved by their shaders, not their matrices, so they are followed here by the same travel. A
// closet block and a gate go for good when they open. Barrels are left out: a round that meets a drum damages it.
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import { add, normalize, scale, sub } from '../vec';
import { indexTriangles } from '../blood-surface';
import { sweepSurfaces, worldBounds, type MarkHit, type MarkSurface } from '../mark-surfaces';
import { wallOf, type Wall } from '../wall-class';
import { levelReceivers, type LevelReceiver } from './level-receivers';
import type { GameContext } from './game-context';
import type { Projectile } from './game-weapon';

/** How far past the collision hit the drawn surface is looked for (m). */
const BEHIND_M = 0.3;
/** A room level's rounds are not stopped by its ceiling; above this height (m) their path is swept for one. */
const CEILING_FROM_M = 1.9;

export type RoundKind = 'pellet' | 'slug' | 'round';
export interface SurfaceHit extends MarkHit { /** The round's flight (not unit). */ dir: Vec3; kind: RoundKind; /** What the surface is made of. */ wall: Wall; /** What finding it cost (ms). */ ms: number }
export interface SurfaceListener {
  /** Nothing is searched for while no listener wants hits. */
  wants(): boolean;
  hit(h: SurfaceHit): void;
  /** Surface `id` now stands `amount` along its slide, or is gone for good. */
  moved?(id: number, slide: Vec3, amount: number): void;
  dropped?(id: number): void;
}

export interface SurfaceHits {
  readonly surfaces: readonly MarkSurface[];
  listen(l: SurfaceListener): void;
  /** Index the level, once; the first listener to be switched on calls it. */
  build(): void;
  /** One step of round `p`, from -> to; `stopped` when the level's collision ended it there. */
  round(p: Projectile, from: Vec3, to: Vec3, stopped: boolean, kind: RoundKind): void;
  /** What a straight shot meets, told to the listeners. */
  shot(from: Vec3, to: Vec3, kind: RoundKind): SurfaceHit | null;
  /** What a straight shot would meet is made of, and its names, without telling anyone. */
  wallAt(from: Vec3, to: Vec3): { kind: Wall['kind']; material: string; pos: Vec3; normal: Vec3 } | null;
  /** A surface stands between the two points. */
  blocked(from: Vec3, to: Vec3): boolean;
  /** Once a step: follow the doors, lifts, closets and gates. */
  step(): void;
  readonly buildMs: number;
}

/** How a surface that can move or vanish stands now. */
interface Follow { surface: number; now(): { amount: number; gone: boolean }; /** What is on it goes when it moves. */ sheds: boolean }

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

export function createSurfaceHits(ctx: GameContext): SurfaceHits {
  const surfaces: MarkSurface[] = [], walls: { wall: Wall; material: string }[] = [], follows: Follow[] = [], listeners: SurfaceListener[] = [];
  /** Rounds already reported while still flying (a ceiling): one hit a round. */
  const done = new WeakSet<Projectile>();
  let built = false, buildMs = 0;

  function follow(mesh: THREE.Mesh, ids: number[]): void {
    const w = ctx.world, field = w.doors?.field;
    const d = field && mesh.geometry.getAttribute('leafSlide') ? field.defs.findIndex(def => def.id === mesh.userData.door) : -1;
    const lift = w.lifts?.meshes.indexOf(mesh) ?? -1, closet = (w.closets && mesh.userData.closet as number | undefined) ?? -1;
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

  const hits: SurfaceHits = {
    surfaces,
    get buildMs() { return buildMs; },
    listen(l) { listeners.push(l); },
    build() {
      if (built) return; built = true;
      const t0 = performance.now();
      ctx.world.levelGroup.updateMatrixWorld(true);
      for (const r of levelReceivers(ctx.world.levelGroup, ctx.world.surfacePieces)) {
        if (r.mesh.userData.barrel !== undefined || r.mesh.userData.dynamic) continue;
        const made = surfacesOf(r), first = surfaces.length;
        surfaces.push(...made);
        const material = (Array.isArray(r.mesh.material) ? r.mesh.material[0]! : r.mesh.material).name, kind = r.mesh.userData.sectorKind as string | undefined;
        // A sliding door is a steel leaf whatever its mesh is called.
        const wall = wallOf(kind ?? (r.mesh.userData.door !== undefined && !material ? 'door' : undefined), material);
        for (let i = 0; i < made.length; i++) walls.push({ wall, material: kind ?? material });
        follow(r.mesh, made.map((_, i) => first + i));
      }
      buildMs = performance.now() - t0;
    },
    round(p, from, to, stopped, kind) {
      if (done.has(p)) return;
      if (!stopped) {
        // Room levels only end a round at a box or (the player's) at the floor: look for the floor and the ceiling.
        if (ctx.world.level.def?.sectors) return;
        if (!(to[1] <= 0.02 && from[1] > 0) && !(to[1] > from[1] && to[1] > CEILING_FROM_M)) return;
        if (hits.shot(from, to, kind)) done.add(p);
        return;
      }
      done.add(p);
      hits.shot(from, add(to, scale(normalize(p.vel), BEHIND_M)), kind);
    },
    shot(from, to, kind) {
      const on = listeners.filter(l => l.wants());
      if (!on.length) return null;
      const t0 = performance.now(), met = sweepSurfaces(surfaces, from, to);
      if (!met) return null;
      const hit: SurfaceHit = { ...met, dir: sub(to, from), kind, wall: walls[met.surface]!.wall, ms: performance.now() - t0 };
      for (const l of on) l.hit(hit);
      return hit;
    },
    wallAt(from, to) {
      const met = sweepSurfaces(surfaces, from, to);
      return met && { kind: walls[met.surface]!.wall.kind, material: walls[met.surface]!.material, pos: met.pos, normal: met.normal };
    },
    blocked: (from, to) => sweepSurfaces(surfaces, from, to) !== null,
    step() {
      for (const f of follows) {
        const s = surfaces[f.surface]!, { amount, gone } = f.now();
        if ((gone && !s.gone) || (f.sheds && amount !== s.amount)) for (const l of listeners) l.dropped?.(f.surface);
        else if (amount !== s.amount) for (const l of listeners) l.moved?.(f.surface, s.slide, amount);
        s.amount = amount; s.gone = gone;
      }
    },
  };
  return hits;
}
