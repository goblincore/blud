// src/lab/sdf-zombie/webgpu/game-sector-mesh.ts
//
// SECTOR LEVEL MESHES (spec 2026-10-24-doom-sector-levels-design.md §6.4): floors, ceilings and
// walls from sector-geometry.ts, merged into one mesh per zone and role, room-tagged like level art
// so the per-room light lists light them, and wearing the stone set's materials with WORLD-space
// UVs (one texture tile per SurfaceLook.tileM metres) so the pattern runs on across every wall and floor.
// Sky ceilings are not drawn. Wall quads already run with their sector on the left, so the left
// normal (-dz, 0, dx) faces into the sector the wall is seen from.
//
// SECTOR LIGHT AND GLOW (spec 2026-10-24 §7–§8): every vertex carries its `sectorIndex`, and every
// mesh owns a MeshStandardNodeMaterial whose emissive is albedo × levels[sectorIndex] (the level
// array is game-sector-light.ts's). A glowing sector's floor (nukage, lava, acid) leaves the stone
// batches for an unlit WGSL surface (sector-glow.wgsl.ts) on meshes added to the scene, outside the
// level group, so the per-room light lists and the deferred router never touch it.
//
// GLOW BOUNCE (hand-off item 2b): every stone vertex also carries a baked `glowBounce` RGB
// (sector-bounce.ts: the pools' colour by distance, facing and line-of-sight), added to the
// emissive as albedo × glowBounce × bounceGain × glowGain. The mesh is built from a copy of the map
// whose lines near pools are split (refineNearGlow), and walls are cut in height on a world grid
// (wallRows), so the bounce has vertices to vary across.
//
// MATERIALS (2026-10-25): each surface wears its converter family (sector-materials.ts → the
// procedural panel-textures.ts kinds; a wall quad its own line side's family when the file has one),
// batched by (zone, role, kind), UVs at the kind's own tile size. Unknown families and `?sectormat=0`
// keep the old stone set, so the batches are then exactly the old (zone, role) ones. A light panel
// adds its glow map to the emissive.
//
// EMITTERS (hand-off item 2g, part A): screen banks, the viewscreen, fluorescents and exit signs add an
// ANIMATED glow (emitter-glow.wgsl.ts on the sim clock, masked by the kind's glow map) × the kind's gain
// seam × max(level / full, k): it follows its sector's light partly and stays lit in the dark. Their
// walls fit whole cells (sector-materials.ts wallFit), fluorescent ceilings whole troffers over their
// polygon's box (flatFit). `?emitters=0` draws the old kinds.
//
// EMITTER BOUNCE (item 2g, part B1): every vertex also carries the emitters' baked bounce
// (sector-emitters.ts) in two attributes split by gain class, `emitScreen` (RGB) and `emitFS`
// (fluorescent, sign scalars of FLUORO_RGB and SIGN_RGB), added to the emissive as albedo ×
// emitBounceGain × (emitScreen × screenGain + FLUORO_RGB × fluoro × fluoroGain + SIGN_RGB × sign × signGain).
// Lines and walls near emitters are refined like those near pools.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { attribute, exp, float, fract, fwidth, materialColor, max, min, mix, normalLocal, normalWorldGeometry, positionLocal, positionWorld, sin, smoothstep, texture, uniform, uniformArray, uv, vec2, vec3, vec4, wgslFn, normalMap } from 'three/tsl';
import { isPainted, PAINT_TILE_M, PAINT_WALL_RELIEF, paintedConfig, paintedMapsUrl, paintedUrl, paintedWallV, type PaintedConfig, type PaintedKind } from './painted-surfaces';
import { blankPanel, fillPanel, generatePanel, mottleTexture, panelTextures, wrapPanel, type PanelKind, type PanelMaps, type PanelTextureSet } from '../level-materials/panel-textures';
import { runPool, type PoolWorker } from './panel-pool';
import { hellMatOn, isFire, emittersOn, flatFit, isStone, lineSeedTiles, polyBox, sectorMaterialsOn, surfaceKind, SURFACE_LOOKS, wallFit, wallU, type SurfaceKind, type SurfaceLook } from './sector-materials';
import { createEmitterBounce, emitterReach, emitterSurfaces, type EmitBake, type EmitterBounce } from './sector-emitters';
import { DEFAULT_PUSH_BAKE, pushBakeGains } from './emit-push';
import { FLUORO_RGB, SIGN_RGB } from '../level-materials/emitter-layout';
import { EM_HASH, EM_RAND, EMITTER_FN, type EmitterKind } from './emitter-glow.wgsl';
import type { GameContext } from './game-context';
import { createSectorFx, CEIL_WHISPER, EMIT_PUSH, type SectorFxRuntime, sectorTintsNode } from './game-sector-light';
import { gainParam } from './sector-light';
import { reducedFlashes } from './lamp-moods';
import { SKY_MATERIAL, type GlowKind, type SectorMap, type XZ } from './sector-def';
import { BOUNCE_CUTOFF_M, createGlowBounce, glowSources, nearAny, refineFaces, refineNear, wallRows, wallStrip, type GlowBounce, type Reach, type RGB } from './sector-bounce';
import { sectorPolygons, wallQuads } from './sector-geometry';
import { FLESH_BREATH, FLESH_VEINS, breatheOn, FLESH_ROW_M, fleshPin } from './sector-flesh.wgsl';
import { GLOW_KIND_INDEX, LAVA_BOUNCE, lavaOn, SECTOR_GLOW, SECTOR_GLOW_HASH, SECTOR_GLOW_NOISE, SECTOR_LAVA, SECTOR_LAVA_CELLS, SECTOR_SLUDGE_FLOW, SECTOR_SLUDGE_LIFE, SLUDGE_PULSE, sludgeOn } from './sector-glow.wgsl';
import { addBurrow } from './game-burrow';
import { bakeWear, isGrowthSurface, RUST_RUNS, SHORE_M } from './sector-wear';
import { SECTOR_WEAR } from './sector-wear.wgsl';

/** Flats get interior vertices (refineFaces) this close to an emitter's box, at most this far apart:
 *  where the bake changes fastest (E1M1: 4855 triangles plain, ~ +40 % with these). */
const FLAT_REFINE_REACH_M = 4;
const FLAT_REFINE_M = 2.5;
/** Glow floors sit this far above the sector floor, so they never z-fight a neighbour's riser edge. */
const GLOW_LIFT_M = 0.002;
type Role = 'floor' | 'ceil' | 'wall';

const bounceScratch: RGB = [0, 0, 0];
const emitScratch: EmitBake = [0, 0, 0, 0, 0];
const NO_BAKE: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0];
/** Baked bounces by position and normal: the mesh is unindexed, so a vertex recurs in every triangle round it.
 *  Eight floats: the pools' RGB, then the emitters' screen RGB, fluorescent, sign. */
type BounceCache = Map<string, readonly number[]>;
/** Bake cost, logged once per level build ([sector-bounce]). */
const bakeStats = { ms: 0, vertices: 0 };

class Batch {
  pos: number[] = []; uv: number[] = []; muv: number[] = []; nrm: number[] = []; sec: number[] = []; bnc: number[] = [];
  esc: number[] = []; efs: number[] = [];
  constructor(private readonly bounce: GlowBounce | null, private readonly cache: BounceCache = new Map(),
    private readonly emit: EmitterBounce | null = null) {}
  /** One triangle of sector `sector`; flipped if its normal disagrees with `want`. Each vertex's glow
   *  bounce is baked with its ray starting inside its own sector: off a wall along the wall's normal,
   *  off a floor or ceiling toward the triangle's centre. */
  tri(p: number[][], uv: number[][], want: [number, number, number], sector: number, wall = false, muv: number[][] = uv, pin?: readonly number[]) {
    const [a, b, c] = p as [number[], number[], number[]];
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!;
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!;
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const order = n[0]! * want[0] + n[1]! * want[1] + n[2]! * want[2] >= 0 ? [0, 1, 2] : [0, 2, 1];
    const cx = (a[0]! + b[0]! + c[0]!) / 3, cz = (a[2]! + b[2]! + c[2]!) / 3;
    for (const i of order) {
      const q = p[i]!;
      this.pos.push(...q); this.uv.push(...uv[i]!); this.muv.push(...muv[i]!); this.nrm.push(...want); this.sec.push(sector);
      let g = NO_BAKE;
      if (this.bounce || this.emit) {
        const key = `${q[0]},${q[1]},${q[2]},${want[0]},${want[1]},${want[2]}`;
        const hit = this.cache.get(key);
        if (hit) g = hit;
        else {
          const t0 = performance.now();
          const p3: [number, number, number] = [q[0]!, q[1]!, q[2]!];
          const into: XZ = wall ? [want[0], want[2]] : [cx - q[0]!, cz - q[2]!];
          const r = this.bounce ? this.bounce.at(p3, want, into, bounceScratch) : [0, 0, 0];
          const e = this.emit ? this.emit.at(p3, want, into, emitScratch) : emitScratch.fill(0);
          this.cache.set(key, (g = [r[0]!, r[1]!, r[2]!, e[0], e[1], e[2], e[3], e[4]]));
          bakeStats.ms += performance.now() - t0; bakeStats.vertices++;
        }
      }
      this.bnc.push(g[0]!, g[1]!, g[2]!); this.esc.push(g[3]!, g[4]!, g[5]!); this.efs.push(pin ? pin[i]! : g[6]!, g[7]!);
    }
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    // The grime mottle's coordinates: the world-projected uv even where `uv` is laid per line (doors).
    g.setAttribute('mottleUv', new THREE.Float32BufferAttribute(this.muv, 2));
    g.setAttribute('sectorIndex', new THREE.Float32BufferAttribute(this.sec, 1));
    g.setAttribute('glowBounce', new THREE.Float32BufferAttribute(this.bnc, 3));
    g.setAttribute('emitScreen', new THREE.Float32BufferAttribute(this.esc, 3));
    g.setAttribute('emitFS', new THREE.Float32BufferAttribute(this.efs, 2));
    g.computeBoundingSphere();
    return g;
  }
}

/** A clone of a stone material whose textures repeat once per UV unit (the UVs are world/tileM). */
function worldTiled(base: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  const m = base.clone();
  for (const k of ['map', 'normalMap', 'roughnessMap'] as const) {
    const t = m[k];
    if (!t) continue;
    const c = t.clone();
    c.wrapS = c.wrapT = THREE.RepeatWrapping;
    c.repeat.set(1, 1);
    c.needsUpdate = true;
    m[k] = c;
  }
  return m;
}

/** The panel kinds' textures, built once per page. Their pixels (~2 s of CPU for all eight) are
 *  generated in workers (panel-textures.worker.ts) so the level boots without waiting: each set is
 *  made blank at once and filled when its worker answers. Without Worker (tests, old browsers) it is
 *  built in place. `[sector-mat]` logs the cost once per level build. Each kind is 2.25 MB before
 *  mips (albedo + normal RGBA, roughness one channel). */
const panelCache = new Map<PanelKind, PanelTextureSet>();
const PANEL_SEEDS: Record<PanelKind, number> = {
  redRock: 167, fleshWall: 173, marble: 179, marbleFace: 181, woodPlank: 191, flagstone: 193,
  techPanel: 101, metalSheet: 103, door: 107, rustBrick: 109, lightPanel: 113, concreteSlab: 127, metalPlate: 131, floorTile: 137,
  screenBank: 139, viewscreen: 149, fluorescent: 151, exitSign: 157, slideDoor: 163,
};
interface PanelJob { kind: PanelKind; set: PanelTextureSet }
let pendingJobs: PanelJob[] = [];
let syncMs = 0;
function panelSet(kind: PanelKind): PanelTextureSet {
  let t = panelCache.get(kind);
  if (t) return t;
  if (typeof Worker === 'undefined') {
    const t0 = performance.now();
    t = panelTextures(kind, PANEL_SEEDS[kind]);
    syncMs += performance.now() - t0;
  } else {
    t = wrapPanel(blankPanel(kind), kind);
    pendingJobs.push({ kind, set: t });
  }
  panelCache.set(kind, t);
  return t;
}
/** Send this build's pending kinds to a small worker pool (panel-pool.ts: a failing or missing
 *  worker falls back to building in place); log once every kind has arrived. */
function flushPanelJobs(): void {
  if (syncMs > 0) { console.info(`[sector-mat] built panel kinds on the main thread in ${syncMs.toFixed(0)} ms`); syncMs = 0; }
  const jobs = pendingJobs;
  pendingJobs = [];
  if (jobs.length === 0) return;
  let cpu = 0;
  runPool(jobs, {
    size: Math.min(4, (navigator.hardwareConcurrency || 2) - 1),
    spawn: () => new Worker(new URL('../level-materials/panel-textures.worker.ts', import.meta.url), { type: 'module' }) as unknown as PoolWorker,
    message: job => ({ kind: job.kind, seed: PANEL_SEEDS[job.kind] }),
    onResult: (job, data) => {
      const m = data as Omit<PanelMaps, 'height'> & { ms: number };
      fillPanel(job.set, m);
      cpu += m.ms;
    },
    inPlace: job => fillPanel(job.set, generatePanel(job.kind, PANEL_SEEDS[job.kind])),
    label: job => job.kind,
    warn: msg => console.warn(msg),
    done: st => console.info(`[sector-mat] ${jobs.length} panel kinds filled in ${st.ms.toFixed(0)} ms: ${st.offThread} off-thread (${cpu.toFixed(0)} ms worker CPU, ${st.workers} workers), ${st.inPlace} in place${st.failures ? `, ${st.failures} worker failures` : ''}`),
  });
}
/** A panel kind's shared texture set — the walls' own, built once per page (filled off-thread when it is new).
 *  Props that wear the level's materials (the barrels' metalSheet normal and roughness) share it, so it costs no
 *  texture memory of its own. */
export function sectorPanelSet(kind: PanelKind): PanelTextureSet {
  const t = panelSet(kind);
  flushPanelJobs();
  return t;
}
/** The light panels' glow strength (`?panelglow=` overrides). */
export const panelGlow = uniform(1);
/** Grime weights for the panel kinds (stone is untouched, so ?sectormat=0 stays the old look). */
const GRIME = {
  /** The large-scale mottle's UV scale: one mottle repeat per 4 / 0.231 ≈ 17 m, unrelated to the 4 m tile. */
  mottleScale: 0.231,
  /** Albedo × mix(lo, hi, mottle); roughness × mix(roughLo, roughHi, mottle). */
  lo: 0.62, hi: 1.12, roughLo: 0.8, roughHi: 1.15,
  /** Walls darken toward their sector's floor: 1 - base × exp(-(y - floor) / falloff). */
  base: 0.5, falloffM: 0.9,
  /** Panel glow follows the sector light, never quite out: × max(level, glowFloor). */
  glowFloor: 0.04,
};
let mottle: THREE.DataTexture | null = null;

interface SurfaceSource { kind: string; base: THREE.MeshStandardMaterial; look: SurfaceLook; glowMap: THREE.Texture | null; roughness: THREE.Texture | null; emit: EmitterKind | null;
  /** Fire and flesh walls: the shader's own glow on top of the surface, and flesh's breathing. */
  hell?: SurfaceKind; breathe?: boolean }

/** A wall of fire is seen whole and close, unlike a floor: well under the lava's own brightness. */
const FIRE_WALL_GAIN = 0.32;

/** The glow, lava, fire and flesh fns, one node per WGSL fn (WGSL has no nested fn: helpers ride along as includes). */
type GlowFns = Record<'glow' | 'lava' | 'sludgeFlow' | 'sludgeLife' | 'wear' | 'breath' | 'veins', WgslFnNode>;
let glowFnsCache: GlowFns | null = null;
function glowFns(): GlowFns {
  if (!glowFnsCache) {
    const inc = (fn: WgslFnNode) => fn as unknown as NonNullable<Parameters<typeof wgslFn>[1]>[number];
    const hash = wgslFn(SECTOR_GLOW_HASH);
    const noise = wgslFn(SECTOR_GLOW_NOISE, [inc(hash)]);
    const cells = wgslFn(SECTOR_LAVA_CELLS, [inc(hash)]);
    glowFnsCache = {
      glow: wgslFn(SECTOR_GLOW, [inc(noise)]),
      lava: wgslFn(SECTOR_LAVA, [inc(noise), inc(cells)]),
      sludgeFlow: wgslFn(SECTOR_SLUDGE_FLOW, [inc(noise)]),
      sludgeLife: wgslFn(SECTOR_SLUDGE_LIFE, [inc(hash), inc(noise)]),
      wear: wgslFn(SECTOR_WEAR, [inc(hash), inc(noise), inc(cells)]),
      breath: wgslFn(FLESH_BREATH, [inc(noise)]),
      veins: wgslFn(FLESH_VEINS, [inc(noise), inc(cells)]),
    };
  }
  return glowFnsCache;
}

/** The emitter glow fns, one node per WGSL fn shared by every material (the builder emits a shared
 *  include once per shader). */
type WgslFnNode = ReturnType<typeof wgslFn>;
let emitterFns: Record<EmitterKind, WgslFnNode> | null = null;
function emitterFn(kind: EmitterKind): WgslFnNode {
  if (!emitterFns) {
    const inc = (fn: WgslFnNode) => fn as unknown as NonNullable<Parameters<typeof wgslFn>[1]>[number];
    const hash = wgslFn(EM_HASH);
    const rand = wgslFn(EM_RAND, [inc(hash)]);
    const deps = new Map<string, WgslFnNode>();
    const dep = (src: string) => { let d = deps.get(src); if (!d) deps.set(src, (d = wgslFn(src, [inc(rand)]))); return d; };
    emitterFns = Object.fromEntries((Object.keys(EMITTER_FN) as EmitterKind[]).map(k => {
      const e = EMITTER_FN[k];
      return [k, wgslFn(e.src, [inc(rand), ...e.deps.map(d => inc(dep(d)))])];
    })) as Record<EmitterKind, WgslFnNode>;
  }
  return emitterFns[kind];
}

type Vec3Node = ReturnType<typeof vec3>;
export type FloatNode = ReturnType<typeof float>;
type Role01 = 'floor' | 'wall' | 'ceil';
/** The wear map (sector-wear.ts) where this surface faces: a wall looks a little into its own room. */
const nearAt = (wear: NonNullable<SectorFxRuntime['wear']>) =>
  texture(wear.map, positionWorld.xz.add(normalWorldGeometry.xz.mul(0.1)).sub(vec2(wear.x0, wear.z0)).mul(vec2(wear.sx, wear.sz)));
/** A surface's colour worn by where it stands (sector-wear.wgsl.ts), and the sludge glow left in it; null where nothing wears. */
function worn(fx: SectorFxRuntime, kind: string, role: Role01, albedo: Vec3Node, tile: number, floors: ReturnType<typeof uniformArray<'float'>> | null): { albedo: Vec3Node; glow: Vec3Node } | null {
  if (!fx.wear?.grime || isGrowthSurface(kind)) return null;
  const h = floors ? positionWorld.y.sub(floors.element(attribute('sectorIndex', 'float').add(0.5).toInt())) : float(0);
  const w = glowFns().wear({ albedo, p: attribute('mottleUv', 'vec2').mul(tile), h, role: float(role === 'floor' ? 0 : role === 'wall' ? 1 : 2),
    rust: float(RUST_RUNS[kind] ?? 0), near: nearAt(fx.wear) }) as unknown as ReturnType<typeof vec4>;
  return { albedo: w.xyz as unknown as Vec3Node, glow: vec3(0.5, 0.95, 0.08).mul(w.w) as unknown as Vec3Node };
}
/** The pools' baked bounce, swelling slowly with the sludge. */
function poolBounce(fx: SectorFxRuntime): Vec3Node {
  const b = attribute('glowBounce', 'vec3').mul(fx.bounceGain.mul(fx.glowGain));
  return (fx.sludge ? b.mul(sin(fx.glowTime.mul(0.9).add(positionWorld.x.add(positionWorld.z).mul(0.22))).mul(SLUDGE_PULSE).add(1)) : b) as unknown as Vec3Node;
}

/** One mesh's own node material (a NodeMaterial is reused as is by the light-list loop, so meshes
 *  never share one): the surface's textures and the palette colour, plus the sector term — the
 *  albedo times the sector's current level — for ceilings plan 1's whisper, and a light panel's glow. */
function sectorMaterial(src: SurfaceSource, color: readonly [number, number, number], fx: SectorFxRuntime, ceil: boolean,
  wallFloors: ReturnType<typeof uniformArray<'float'>> | null, grime = 1): MeshStandardNodeMaterial {
  const role = src.base;
  const nm = new MeshStandardNodeMaterial();
  nm.map = role.map; nm.normalMap = role.normalMap; nm.roughnessMap = role.roughnessMap;
  nm.roughness = role.roughness; nm.metalness = role.metalness; nm.normalScale.copy(role.normalScale);
  nm.color = new THREE.Color(...color).multiplyScalar(src.look.gain);
  // The deferred router copies `emissive` and drops emissiveNode: ceilings keep plan 1's whisper
  // there. Forward is unchanged (NodeMaterial uses emissiveNode INSTEAD of `emissive` when set).
  if (ceil) nm.emissive = new THREE.Color(...color).multiplyScalar(CEIL_WHISPER);
  // The sector's self-lit level (sector-light.ts via game-sector-light.ts), times the albedo.
  // +0.5 before the cast: the interpolated index may arrive as 2.9999998, which truncates to 2.
  const lvl = fx.levels.element(attribute('sectorIndex', 'float').add(0.5).toInt());
  // The room's mood (sector tint): only levels with moods carry the array.
  const ambient = fx.tints ? vec3(lvl).mul(fx.tints.element(attribute('sectorIndex', 'float').add(0.5).toInt()).xyz) : vec3(lvl);
  const base = ceil ? vec3(...color).mul(fx.ceilWhisper) : vec3(0);
  // The pools' baked bounce (sector-bounce.ts), scaled with the pools' own brightness (glowGain).
  const bounce = poolBounce(fx);
  // The emitters' baked bounce (sector-emitters.ts) under their own gain seams and emitBounceGain.
  // A breathing wall's emitFS.x is its pin, not a bake (the 8-buffer limit leaves no room for its own attribute).
  const fs = src.breathe ? vec2(0, 0) : attribute('emitFS', 'vec2');
  const emitBounce = attribute('emitScreen', 'vec3').mul(fx.emitGains.screenGain)
    .add(vec3(...FLUORO_RGB).mul(fs.x.mul(fx.emitGains.fluoroGain)))
    .add(vec3(...SIGN_RGB).mul(fs.y.mul(fx.emitGains.signGain)))
    .mul(fx.emitBounceGain);
  let albedo = materialColor.rgb as unknown as Vec3Node;
  let left: Vec3Node | null = null;
  if (src.roughness) {
    // GRIME (panel kinds only): a large mottle breaks the 4 m repeat in albedo and roughness, and walls
    // darken toward their sector's floor (the per-sector floor height, read like the level).
    mottle ??= mottleTexture(977);
    const m = texture(mottle, attribute('mottleUv', 'vec2').mul(GRIME.mottleScale)).r;
    // `grime` < 1 narrows the mottle toward 1 (a cleaner surface: the door leaves' tone cue).
    const lo = 1 - (1 - GRIME.lo) * grime, hi = 1 + (GRIME.hi - 1) * grime;
    let k = m.mul(hi - lo).add(lo);
    if (wallFloors) {
      const floorY = wallFloors.element(attribute('sectorIndex', 'float').add(0.5).toInt());
      k = k.mul(float(1).sub(exp(positionWorld.y.sub(floorY).max(0).div(-GRIME.falloffM)).mul(GRIME.base)));
    }
    albedo = albedo.mul(k) as unknown as Vec3Node;
    const w = src.emit || src.hell ? null : worn(fx, src.kind, ceil ? 'ceil' : wallFloors ? 'wall' : 'floor', albedo, src.look.tileM, wallFloors);
    if (w) { albedo = w.albedo; left = w.glow; }
    nm.colorNode = vec4(albedo, 1);
    nm.roughnessNode = texture(src.roughness).r.mul(src.look.roughness).mul(m.mul(GRIME.roughHi - GRIME.roughLo).add(GRIME.roughLo)).clamp(0.04, 1);
  }
  let lit = albedo.mul(ambient.add(bounce).add(emitBounce)).add(base);
  if (left) lit = lit.add(left);
  if (src.hell) {
    const fns = glowFns();
    // World-projected metres on the wall: u along it, v up it.
    const tile = attribute('mottleUv', 'vec2').mul(src.look.tileM);
    if (src.hell === 'fleshWall') {
      const veins = fns.veins({ p: tile, t: fx.glowTime }) as unknown as ReturnType<typeof vec3>;
      nm.emissiveNode = lit.add(veins);
      if (src.breathe) {
        const swell = fns.breath({ wpos: positionWorld, t: fx.glowTime }) as unknown as ReturnType<typeof float>;
        nm.positionNode = positionLocal.add(normalLocal.mul(swell.mul(attribute('emitFS', 'vec2').x)));
      }
    } else {
      // A wall of fire: the lava seams, rising.
      const flame = (fns.lava({ wpos: vec3(tile.x.mul(2.4), 0, tile.y.mul(1.3).sub(fx.glowTime.mul(0.5))), t: fx.glowTime }) as unknown as ReturnType<typeof vec3>).mul(FIRE_WALL_GAIN);
      nm.emissiveNode = lit.add(src.hell === 'fireBlue' ? flame.bgr : flame);
    }
    return nm;
  }
  if (src.emit && src.glowMap && src.look.emit) {
    // An emitter: the animated glow (sim clock, per-sector seed, calm under ?flashes=reduced), its gain
    // seam, and max(level / full, k) so it stays lit in a dark sector and dims with a flickering one.
    const sec = attribute('sectorIndex', 'float');
    const fw = fwidth(uv().mul(512));
    const glow = emitterFn(src.emit)({
      uv: uv(), mask: texture(src.glowMap), t: fx.glowTime, sec, calm: float(fx.reducedFlashes ? 1 : 0), fw: max(fw.x, fw.y),
    }) as unknown as ReturnType<typeof vec3>;
    const factor = max(min(lvl.div(max(fx.fullLevel, 1e-4)), 1), src.look.emit.floor);
    nm.emissiveNode = lit.add(glow.mul(fx.emitGains[src.look.emit.gain]).mul(factor));
    return nm;
  }
  // A light panel's glow follows its sector's light (dark, flicker and strobe sectors dim their panels).
  nm.emissiveNode = src.glowMap
    ? lit.add(texture(src.glowMap).rgb.mul(panelGlow.mul(src.look.glow)).mul(max(lvl, GRIME.glowFloor)))
    : lit;
  return nm;
}

const paintCache = new Map<string, { colour: THREE.Texture; maps: THREE.Texture }>();
/** Metres to one sludge picture, and how hard its thin parts shine from below (times glowGain). */
const SLUDGE_TILE_M = 3.6;
const SLUDGE_UNDER = 6;
const SLUDGE_PICTURE = '/assets/lab/painted/sludge';
export const paintTextures = (kind: PaintedKind) => pictures(kind, paintedUrl(kind), paintedMapsUrl(kind));
function pictures(kind: string, colourUrl: string, mapsUrl: string) {
  let t = paintCache.get(kind);
  if (!t) {
    const load = (url: string, space: string) => {
      const x = new THREE.TextureLoader().load(url, undefined, undefined, () => console.warn(`[painted] no picture ${url}`));
      x.wrapS = x.wrapT = THREE.RepeatWrapping;
      x.colorSpace = space;
      x.anisotropy = 8;
      return x;
    };
    t = { colour: load(colourUrl, THREE.SRGBColorSpace), maps: load(mapsUrl, THREE.NoColorSpace) };
    paintCache.set(kind, t);
  }
  return t;
}
const PAINT_START = paintedConfig(new URLSearchParams(typeof location === 'undefined' ? '' : location.search));
const PAINT = { relief: uniform(PAINT_START.relief), wet: uniform(PAINT_START.wet), gain: uniform(PAINT_START.gain) };
/** Read or change the painted surfaces live (__sdfGame.painted). */
export function setPainted(p: Partial<PaintedConfig> = {}): PaintedConfig {
  for (const k of ['relief', 'wet', 'gain'] as const) if (Number.isFinite(p[k])) PAINT[k].value = Math.max(0, p[k]!);
  return { relief: PAINT.relief.value, wet: PAINT.wet.value, gain: PAINT.gain.value };
}

/** How much of the pools' bounce a painted wall takes: whole, it washed the hive room out. */
const PAINT_BOUNCE = 0.1;
/** A painted surface (painted-surfaces.ts) under the level's real lights: its evened colour, relief and wetness, with the
 *  sector's own level as a faint floor. `part` picks a piece of the picture (a door leaf), `aspect` is
 *  PAINT_WALL_RELIEF or PAINT_LEAF_RELIEF; `floors` darkens a wall's foot; `lift` moves the picture up (a lifting wall). */
export function paintedMaterial(kind: PaintedKind, fx: SectorFxRuntime, floors: ReturnType<typeof uniformArray<'float'>> | null = null,
  aspect: readonly [number, number] = [1, 1], part?: { u0: number; du: number }, tone: readonly [number, number, number] = [1, 1, 1], role: Role01 = 'wall',
  lift?: FloatNode): MeshStandardNodeMaterial {
  const nm = new MeshStandardNodeMaterial();
  nm.metalness = 0;
  const whole = part ? vec2(uv().x.mul(part.du).add(part.u0), uv().y) : uv();
  const at = lift ? vec2(whole.x, whole.y.add(lift)) : whole;
  const t = paintTextures(kind);
  nm.map = t.colour;                       // only the deferred router reads it: colorNode wins in forward
  const maps = texture(t.maps, at).rgb;
  const sector = attribute('sectorIndex', 'float').add(0.5).toInt();
  const lvl = fx.levels.element(sector);
  const ambient = fx.tints ? vec3(lvl).mul(fx.tints.element(sector).xyz) : vec3(lvl);
  // The large mottle breaks the 4.8 m repeat, in colour and in wetness; a wall darkens toward its foot.
  mottle ??= mottleTexture(977);
  const m = texture(mottle, attribute('mottleUv', 'vec2').mul(GRIME.mottleScale)).r;
  let dirt = m.mul(GRIME.hi - GRIME.lo).add(GRIME.lo);
  if (floors) dirt = dirt.mul(float(1).sub(exp(positionWorld.y.sub(floors.element(sector)).max(0).div(-GRIME.falloffM)).mul(GRIME.base)));
  const clean = texture(t.colour, at).rgb.mul(vec3(...tone)).mul(dirt).mul(PAINT.gain) as unknown as Vec3Node;
  const w = worn(fx, kind, role, clean, PAINT_TILE_M, floors);
  const colour = w ? w.albedo : clean;
  nm.colorNode = vec4(colour, 1);
  nm.roughnessNode = maps.b.mul(m.mul(GRIME.roughHi - GRIME.roughLo).add(GRIME.roughLo)).div(max(PAINT.wet, 0.05)).clamp(0.14, 1);
  // Two channels hold the normal; normalMap() wants all three back in 0..1.
  const xy = maps.rg.mul(2).sub(1);
  const z = float(1).sub(xy.dot(xy)).max(0).sqrt();
  nm.normalNode = normalMap(vec3(maps.rg, z.mul(0.5).add(0.5)), vec2(PAINT.relief.mul(aspect[0]), PAINT.relief.mul(aspect[1])));
  const lit = colour.mul(ambient.add(poolBounce(fx).mul(PAINT_BOUNCE)).add(attribute('emitScreen', 'vec3').mul(fx.emitGains.screenGain)
    .add(vec3(...FLUORO_RGB).mul(attribute('emitFS', 'vec2').x.mul(fx.emitGains.fluoroGain))).mul(fx.emitBounceGain)));
  nm.emissiveNode = w ? lit.add(w.glow) : lit;
  return nm;
}

/** The pools' slime: a painting under the level's real lights, dragged and blistered by sludgeFlow and sludgeLife, and lit
 *  faintly from below where the painting is bright and thin. `nukage` is the same slime, greener. */
function sludgeMaterial(kind: GlowKind, fx: SectorFxRuntime): MeshStandardNodeMaterial {
  const nm = new MeshStandardNodeMaterial();
  nm.metalness = 0;
  const fns = glowFns(), xz = positionWorld.xz;
  const t = pictures('sludge', `${SLUDGE_PICTURE}.webp`, `${SLUDGE_PICTURE}.n.webp`);
  nm.map = t.colour;
  const f = fns.sludgeFlow({ xz, t: fx.glowTime }) as unknown as ReturnType<typeof vec4>;
  const life = fns.sludgeLife({ xz, t: fx.glowTime, shore: fx.wear ? nearAt(fx.wear).r.sub(0.5).mul(2 * SHORE_M) : float(SHORE_M) }) as unknown as ReturnType<typeof vec4>;
  const phase = fract(fx.glowTime.mul(0.045)), other = fract(phase.add(0.5));
  const heave = f.zw.sub(vec2(phase));
  const at = (ph: typeof phase, off: number) => xz.add(heave).sub(f.xy.mul(ph.sub(0.5))).add(off).div(SLUDGE_TILE_M);
  const a = at(phase, 0), b = at(other, 1.9), w = phase.mul(2).sub(1).abs();
  const paint = mix(texture(t.colour, a).rgb, texture(t.colour, b).rgb, w).mul(kind === 'nukage' ? vec3(0.5, 1.05, 0.9) : vec3(1, 1, 1));
  const maps = mix(texture(t.maps, a).rgb, texture(t.maps, b).rgb, w);
  const lum = paint.dot(vec3(0.3, 0.6, 0.1));
  const colour = mix(mix(paint, paint.mul(1.25).add(vec3(0.02, 0.024, 0.002)), life.z), vec3(0.30, 0.31, 0.13), life.w.mul(0.6));
  nm.colorNode = vec4(colour, 1);
  nm.roughnessNode = mix(maps.b, float(0.12), life.z).add(life.w.mul(0.3)).clamp(0.1, 1);
  const xy = maps.rg.mul(2).sub(1).add(vec2(life.x, life.y.negate()).mul(0.45)).clamp(-0.9, 0.9);
  const z = float(1).sub(xy.dot(xy)).max(0.05).sqrt();
  nm.normalNode = normalMap(vec3(xy.mul(0.5).add(0.5), z.mul(0.5).add(0.5)), vec2(1, 1));
  const under = sin(fx.glowTime.mul(0.9).add(xz.x.add(xz.y).mul(0.22))).mul(SLUDGE_PULSE).add(1);
  nm.emissiveNode = colour.mul(smoothstep(0.03, 0.30, lum).mul(SLUDGE_UNDER).add(0.25)).mul(under).mul(fx.glowGain);
  return nm;
}

/** A panel kind's own sector node material (the walls' recipe: textures, grime, the sector term `albedo ×
 *  level[sectorIndex]`, the bakes) for a mesh outside the batches — the door leaves (game-doors.ts). The mesh must
 *  carry the batch attributes: sectorIndex, mottleUv, glowBounce, emitScreen, emitFS. Its textures are the page's
 *  shared set for the kind; the material is the mesh's own (the light-list loop reuses a node material as is). */
export function panelSurfaceMaterial(kind: PanelKind, color: readonly [number, number, number], fx: SectorFxRuntime,
  over: Partial<Pick<SurfaceLook, 'metalness' | 'gain'>> & { grime?: number } = {}): MeshStandardNodeMaterial {
  const look = { ...SURFACE_LOOKS[kind], ...over };
  const t = panelSet(kind);
  flushPanelJobs();
  const base = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap,
    roughness: look.roughness, metalness: look.metalness, normalScale: new THREE.Vector2(look.normalScale, look.normalScale) });
  return sectorMaterial({ kind, base, look, glowMap: t.emissiveMap, roughness: t.roughness, emit: null }, color, fx, false, null, over.grime ?? 1);
}

/** Add the sector level's meshes: stone to the level group, glow floors to the scene. Creates the
 *  sector light runtime on ctx.world.sectorFx. Returns how many level-group meshes were added. */
export function addSectorMeshes(ctx: GameContext, map: SectorMap): number {
  const search = new URLSearchParams(location.search);
  const fx = createSectorFx(map.sectors.length, search, reducedFlashes(search));
  ctx.world.sectorFx = fx;
  if (map.sectors.some(s => s.tint)) fx.tints = sectorTintsNode(map.sectors.map(s => s.tint ?? [1, 1, 1]));
  const worn = bakeWear(map);
  fx.sludge = sludgeOn(search);
  if (worn) {
    const t = new THREE.DataTexture(worn.data, worn.w, worn.h, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    fx.wear = { map: t, x0: worn.x0, z0: worn.z0, sx: 1 / (worn.w * worn.cell), sz: 1 / (worn.h * worn.cell),
      grime: ctx.world.level.def?.wear === true && search.get('wear') !== '0' };
  }
  const hellOn = hellMatOn(search), breathing = breatheOn(search);
  // The bounce rays test the real lines; the mesh uses the refined copy (same sectors, more vertices).
  const sources = glowSources(map);
  const bounce = sources.length > 0 ? createGlowBounce(map, sources, lavaOn(search) ? LAVA_BOUNCE : 1) : null;
  const matsOn = sectorMaterialsOn(search);
  const emitOn = emittersOn(search);
  // The emitters as light sources (none with ?emitters=0 or ?sectormat=0: the old kinds do not glow).
  const tEmit = performance.now();
  const emitSurfs = emitterSurfaces(map, emitOn && matsOn);
  // ?emitpush= spill / exit (emit-push.ts): the screen banks', signs' and sign-side fluorescents' bake.
  const emitBounce = emitSurfs.length > 0 ? createEmitterBounce(emitSurfs, pushBakeGains(emitSurfs, EMIT_PUSH, {
    spill: gainParam(search.get('spillbake'), DEFAULT_PUSH_BAKE.spill),
    sign: gainParam(search.get('exitbake'), DEFAULT_PUSH_BAKE.sign),
    fluoroDim: gainParam(search.get('exitdim'), DEFAULT_PUSH_BAKE.fluoroDim) })) : null;
  const emitSurfMs = performance.now() - tEmit;
  const emitReach = emitterReach(emitSurfs);
  const flatReach = emitReach.map(r => ({ ...r, reach: FLAT_REFINE_REACH_M }));
  const reach: Reach[] = [...sources.map(s => ({ min: s.min, max: s.max, reach: BOUNCE_CUTOFF_M })), ...emitReach];
  const meshMap = refineNear(map, reach);
  const cache: BounceCache = new Map();
  bakeStats.ms = 0; bakeStats.vertices = 0;
  const batches = new Map<string, Batch>();
  const batch = (zone: number, role: Role, kind: SurfaceKind) => {
    const key = `${zone}:${role}:${kind}`;
    let b = batches.get(key);
    if (!b) batches.set(key, (b = new Batch(bounce, cache, emitBounce)));
    return b;
  };
  // Lava and the old flow are one unlit mesh a kind; the painted slime is lit, so it is one a zone.
  const painted = (kind: GlowKind) => fx.sludge && kind !== 'lava';
  const glowBatches = new Map<string, Batch>();
  const glowBatch = (kind: GlowKind, zone: number) => {
    const key = painted(kind) ? `${kind}:${zone}` : kind;
    let b = glowBatches.get(key);
    if (!b) glowBatches.set(key, (b = new Batch(null)));
    return b;
  };

  // A burrow's slices are only what bodies meet: its round skin is drawn instead (game-burrow.ts).
  const unseen = new Set<number>();
  if (map.burrow) for (let i = 0; i < map.burrow.cuts.length - 1; i++) unseen.add(map.burrow.first + i);
  for (const poly of sectorPolygons(meshMap)) {
    if (unseen.has(poly.sector)) continue;
    const s = map.sectors[poly.sector]!;
    const contour = poly.outer.map(([x, z]) => new THREE.Vector2(x, z));
    const holes = poly.holes.map(h => h.map(([x, z]) => new THREE.Vector2(x, z)));
    // Near an emitter the flat's triangles get interior vertices (refineFaces), so the floor in front of
    // a screen wall can catch its bake (a vertex at the wall's foot lies in its plane and catches none).
    const flat = refineFaces([...poly.outer, ...poly.holes.flat()], THREE.ShapeUtils.triangulateShape(contour, holes),
      FLAT_REFINE_M, (x, z) => nearAny(flatReach, x, z));
    const pts = flat.pts, faces = flat.faces;
    const faces3: [Role, number, [number, number, number]][] = [['floor', s.floor, [0, 1, 0]], ['ceil', s.ceil, [0, -1, 0]]];
    for (const [role, y0, want] of faces3) {
      if (role === 'ceil' && s.materials.ceil === SKY_MATERIAL) continue;
      const glow = role === 'floor' && s.glow !== null;
      const kind = surfaceKind(role === 'floor' ? s.materials.floor : s.materials.ceil, role, matsOn, emitOn, hellOn);
      const look = SURFACE_LOOKS[kind];
      const tile = look.tileM;
      const b = glow ? glowBatch(s.glow!, s.zone) : batch(s.zone, role, kind);
      const y = glow ? y0 + GLOW_LIFT_M : y0;
      // A fitted flat (a fluorescent ceiling): whole troffers over the polygon's box; the grime keeps world uv.
      const box = look.fit && role === 'ceil' ? polyBox(poly.outer) : null;
      const fuv = (i: number): number[] => box ? flatFit(look.fit!, pts[i]![0], pts[i]![1], box) : [pts[i]![0] / tile, pts[i]![1] / tile];
      for (const f of faces) {
        const p = f.map(i => [pts[i]![0], y, pts[i]![1]]);
        b.tri(p, f.map(fuv), want, poly.sector, false, f.map(i => [pts[i]![0] / tile, pts[i]![1] / tile]));
      }
    }
  }

  // Walls cut in height on the world grid only on levels with pools (the bounce is all it is for).
  for (const q of wallQuads(meshMap)) {
    if (unseen.has(q.sector)) continue;
    const zone = map.sectors[q.sector]!.zone;
    const dx = q.b[0] - q.a[0], dz = q.b[1] - q.a[1], len = Math.hypot(dx, dz);
    const want: [number, number, number] = [-dz / len, 0, dx / len];
    const kind = surfaceKind(q.mat, 'wall', matsOn, emitOn, hellOn);
    const look = SURFACE_LOOKS[kind];
    const tile = look.tileM;
    const [u0, u1] = wallU(kind, q.a, q.along, dx, dz, len, tile);
    // A fitted (emitter) wall: whole cells along the line and up the quad, seeded per line.
    const fit = look.fit;
    const seedTiles = fit ? lineSeedTiles(q.a[0] - (dx / len) * q.along[0], q.a[1] - (dz / len) * q.along[0]) : 0;
    const [m0, m1] = wallU('techPanel', q.a, q.along, dx, dz, len, tile);   // the world-projected u, for the mottle
    const b = batch(zone, 'wall', kind);
    // Each vertical edge is cut by its own end (nearGlow), so walls meeting at a corner cut it alike.
    const cuts = (p: XZ) => (nearAny(reach, p[0], p[1]) ? wallRows(q.y0, q.y1) : [q.y0, q.y1]);
    const cols = [cuts(q.a), cuts(q.b)] as const;
    const ends = [q.a, q.b] as const, us = [u0, u1] as const, ms = [m0, m1] as const;
    const wuv = (side: number, y: number): number[] => isPainted(kind) ? [us[side]!, paintedWallV(y, ...(q.whole ?? [q.y0, q.y1]))] : fit
      ? wallFit(fit, q.along[side]!, q.along[2], y, q.y0, q.y1, seedTiles)
      : [us[side]!, y / tile];
    if (kind === 'fleshWall' && breathing) {
      // A breathing wall needs vertices to move: a grid, pinned at its edges so corners and floors stay shut.
      const nu = Math.max(1, Math.ceil(len / FLESH_ROW_M)), nv = Math.max(1, Math.ceil((q.y1 - q.y0) / FLESH_ROW_M));
      const at = (iu: number, iv: number) => {
        const f = iu / nu, y = q.y0 + (q.y1 - q.y0) * (iv / nv);
        return { pos: [q.a[0] + dx * f, y, q.a[1] + dz * f], uv: [u0 + (u1 - u0) * f, y / tile], muv: [m0 + (m1 - m0) * f, y / tile],
          pin: fleshPin(f * len, len, y - q.y0, q.y1 - q.y0) };
      };
      for (let iu = 0; iu < nu; iu++) for (let iv = 0; iv < nv; iv++) {
        const c = [at(iu, iv), at(iu + 1, iv), at(iu + 1, iv + 1), at(iu, iv + 1)];
        for (const tr of [[c[0]!, c[1]!, c[2]!], [c[0]!, c[2]!, c[3]!]]) {
          b.tri(tr.map(v => v.pos), tr.map(v => v.uv), want, q.sector, true, tr.map(v => v.muv), tr.map(v => v.pin));
        }
      }
      continue;
    }
    for (const t of wallStrip(cols[0], cols[1])) {
      b.tri(t.map(([side, r]) => [ends[side]![0], cols[side]![r]!, ends[side]![1]]),
        t.map(([side, r]) => wuv(side, cols[side]![r]!)), want, q.sector, true,
        t.map(([side, r]) => [ms[side]!, cols[side]![r]! / tile]));
    }
  }

  // The world-tiled stone clones and the panel materials are made ONCE per kind; their textures are
  // shared by every mesh's own node material.
  const P = ctx.world.level.def!.palette;
  const surfaces = new Map<SurfaceKind, SurfaceSource>();
  const sourceOf = (kind: Exclude<SurfaceKind, PaintedKind>): SurfaceSource => {
    let src = surfaces.get(kind);
    if (src) return src;
    const look = SURFACE_LOOKS[kind];
    if (isStone(kind)) {
      const set = ctx.world.stoneSet;
      const m = kind === 'stoneFloor' ? set.floor : kind === 'stoneCeil' ? set.perimeterAccent : set.wall;
      src = { kind, base: worldTiled(m as THREE.MeshStandardMaterial), look, glowMap: null, roughness: null, emit: null };
    } else {
      const t = panelSet(isFire(kind) ? 'redRock' : kind);
      // No roughnessMap: panel roughness is one channel, read as .r by the roughnessNode. The deferred
      // path (?renderer=deferred, deferred-mesh.ts) copies roughnessMap only, so it draws panels at the
      // flat look.roughness, and drops the grime nodes (colorNode, emissiveNode) like every node term.
      const base = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap,
        roughness: look.roughness, metalness: look.metalness, normalScale: new THREE.Vector2(look.normalScale, look.normalScale) });
      src = { kind, base, look, glowMap: t.emissiveMap, roughness: t.roughness, emit: look.emit && kind in EMITTER_FN ? kind as EmitterKind : null,
        ...(isFire(kind) || kind === 'fleshWall' ? { hell: kind, breathe: kind === 'fleshWall' && breathing } : {}) };
    }
    surfaces.set(kind, src);
    return src;
  };
  const glowParam = search.get('panelglow');
  if (glowParam !== null && Number.isFinite(Number(glowParam)) && Number(glowParam) >= 0) panelGlow.value = Number(glowParam);
  const colors: Record<Role, readonly [number, number, number]> = { floor: P.floor, ceil: P.ceil, wall: P.wall };
  const wallFloors = uniformArray<'float'>(map.sectors.map(s => s.floor), 'float');

  for (const [key, b] of batches) {
    const [zone, role, kind] = key.split(':') as [string, Role, SurfaceKind];
    const mesh = new THREE.Mesh(b.geometry(), isPainted(kind) ? (role === 'wall' ? paintedMaterial(kind, fx, wallFloors, PAINT_WALL_RELIEF) : paintedMaterial(kind, fx, null, [1, 1], undefined, [1, 1, 1], role)) : sectorMaterial(sourceOf(kind), colors[role], fx, role === 'ceil', role === 'wall' ? wallFloors : null));
    mesh.name = isStone(kind) ? `sector-${role}-zone-${zone}` : `sector-${role}-${kind}-zone-${zone}`;
    mesh.userData.sectorKind = kind;
    mesh.userData.room = Number(zone) + 1;                       // the zone's synthesized room id
    ctx.world.levelGroup.add(mesh);
  }

  const skin = addBurrow(ctx, map, fx);

  flushPanelJobs();
  let tris = 0;
  for (const b of batches.values()) tris += b.pos.length / 9;
  console.info(`[sector-bounce] ${emitSurfs.length} emitter surfaces (${emitSurfs.reduce((n, e) => n + e.patches.length, 0)} patches, ${emitSurfMs.toFixed(0)} ms), `
    + `${bakeStats.vertices} vertices baked in ${bakeStats.ms.toFixed(0)} ms, ${tris} triangles, ${meshMap.lines.length} lines (map ${map.lines.length})`);

  if (glowBatches.size > 0) {
    const { glow: glowFn, lava: lavaFn } = glowFns();
    const newLava = lavaOn(search);
    const group = new THREE.Group();
    group.name = 'sector-glow';
    for (const [key, b] of glowBatches) {
      const [kind, zone] = key.split(':') as [GlowKind, string | undefined];
      if (zone !== undefined) {
        const mesh = new THREE.Mesh(b.geometry(), sludgeMaterial(kind, fx));
        mesh.name = `sector-sludge-${kind}-zone-${zone}`;
        mesh.userData.room = Number(zone) + 1;
        mesh.userData.shadow = false;
        ctx.world.levelGroup.add(mesh);
        continue;
      }
      const mat = new MeshBasicNodeMaterial();
      // Lava is its own surface in HDR, not scaled by glowGain (0.35 was picked for nukage's flat colour).
      mat.colorNode = kind === 'lava' && newLava
        ? vec4(lavaFn({ wpos: positionWorld, t: fx.glowTime }) as unknown as ReturnType<typeof vec3>, 1)
        : vec4((glowFn({ wpos: positionWorld, t: fx.glowTime, kind: float(GLOW_KIND_INDEX[kind]) }) as unknown as ReturnType<typeof vec3>).mul(fx.glowGain), 1);
      mat.fog = false;
      const mesh = new THREE.Mesh(b.geometry(), mat);
      mesh.name = `sector-glow-${kind}`;
      mesh.userData.shadow = false;
      mesh.userData.skipLevelLights = true;
      group.add(mesh);
    }
    ctx.boot.handle.scene.add(group);
  }
  return batches.size + skin;
}
