// src/lab/sdf-zombie/webgpu/zombie-gpu/march-entries.ts
//
// Build shared WGSL entry nodes and lazily compile original, split and mesh compute variants.

import { wgslFn, select, float, cameraPosition } from 'three/tsl';
import {
  MARCH_BURN_OUT, HASH13, NOISE3, FBM, DETAIL_FIELD, HELPERS, MARCH_BODY, REFINE_BODY, CONE_MARCH,
  DEPTH_PREPASS_MARCH,
} from '../march.wgsl';
import { marchAnchorRead, marchNormalRead } from '../march-private-reads';
import { MAP_BODY, meshShadeBody, meshSurfaceReads } from '../march/map-body.wgsl';
import { APPLY_BONES, MESH_APPLY_BONES } from '../march/fields/bones.wgsl';
import { meshGradientHelpers, NORMAL_GRADIENT_GAME_HELPERS, NORMAL_GRADIENT_HELPERS } from '../normal-gradient.wgsl';
import { TEMPORAL_START_WGSL } from '../temporal-start';
import { SPLIT_MARCH, MARCH_DISCARD_READ, marchBodyForCompute } from '../march/compute-flag';
import { LIVE_WOUNDED_LEAN } from '../march/wound-work.wgsl';
import { graphicsSettings } from '../game-graphics';
import { splitMarchEntries, SPLIT_INFO_READ } from '../march/body/entry.wgsl';
import { CONE_DEPTH_RANGE } from './defaults';

/** Flame tongues (flame-tongues task 2): the burn-mask read (MARCH_BURN_OUT). Its private is
 *  declared in the FOLD_GROUP helper chunk every march chain carries; the include keeps the same
 *  lineage (and eval order after the march output) as the anchor read. */
export const marchBurnRead = wgslFn(MARCH_BURN_OUT, [marchAnchorRead] as never);
/** Run 4: the output-res detail field (DETAIL_FIELD) on the march's own hash/noise/fbm chain. */
export const detailFieldFn = (() => {
  const chain = [HASH13, NOISE3, FBM].reduce<ReturnType<typeof wgslFn>[]>((acc, src) => [...acc, wgslFn(src, acc.slice(-1))], []);
  return wgslFn(DETAIL_FIELD, chain.slice(-1));
})();

/**
 * Builds the entry function with its helpers as `includes`.
 *
 * Not string concatenation: three's declarationRegexp is ^-anchored, so a
 * source that does not START with `fn` fails to parse, and WGSL requires
 * declaration before use so helpers cannot follow the entry point either.
 * `includes` is the mechanism three provides for precisely this, and it emits
 * them in the order given — hence HELPERS being dependency-ordered.
 *
 * Each helper is itself a node, built by folding so that every one carries the
 * helpers declared before it.
 */
function buildEntryFn(entry: string, seed: ReturnType<typeof wgslFn> = marchNormalRead, meshShade = false) {
  // mapBody sits at a fixed place in HELPERS — after the things it calls,
  // before calcNormal which calls it — so any future per-body variant of it
  // would have to go in the SAME slot or WGSL's declaration-before-use rule
  // breaks. (The specialiser that used that slot was retired 2026-09-01,
  // perf r2 task 4: its emitted call signature had rotted against SD_PRIM's.)
  // TEMPORAL_START_WGSL last: MARCH_BODY calls temporalStartFetch (plan
  // 2026-09-10); it depends on nothing, and the chain carries it through.
  const helpers = meshShade ? HELPERS.map(src => {
    if (src === MAP_BODY) return meshShadeBody();
    if (src === APPLY_BONES) return MESH_APPLY_BONES;
    return src;
  }) : HELPERS;
  const gradients = meshShade
    ? meshGradientHelpers(meshSurfaceReads)
    : NORMAL_GRADIENT_GAME_HELPERS;
  const sources = [...helpers, ...NORMAL_GRADIENT_HELPERS, ...gradients, TEMPORAL_START_WGSL];
  // marchNormalRead seeds the chain (rather than being a source string) so the SAME node — and
  // its single `var<private> gMarchNormal` — is what the layer's MRT read includes. See MARCH_NORMAL_OUT.
  // EACH HELPER DEPENDS ON THE PREVIOUS ONE ONLY, not on every earlier one.
  // wgslFn includes a dependency's code transitively, and HELPERS is already a
  // strict declaration order, so a chain emits exactly the same WGSL as the
  // full cross-product did — with O(n) dependency edges instead of O(n^2).
  // At 26 helpers that is 25 edges rather than 325, and three's NodeBuilder
  // walks those edges repeatedly (NodeBuilder.get was 37.6% of a boot profile).
  const nodes = sources.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [seed],
  );
  return wgslFn(entry, nodes.slice(-1));
}

/** THE COMPUTE MARCH (march/compute-flag.ts): the march entry with its discards as a flag, and the flag's read.
 *  LAZY, as earlyzBoxExitFn in crowd-material.ts and for the same reason: built at import these would renumber the shipped
 *  programs' buffers. First use is a crowd type's compute twin, which only exists under ?marchcompute. */
type ComputeFn = ReturnType<typeof wgslFn>;
// Keep a single-pass compute entry for the in-game comparison. Labs and
// replay captures select their fixed program without any extra nodes.
export const LIVE_SCAN = SPLIT_MARCH && LIVE_WOUNDED_LEAN;
export let optimizedMarch = !LIVE_SCAN || graphicsSettings(location.search).optimizedMarch !== false;
export function setOptimizedMarch(on: boolean): void { optimizedMarch = on; }

export let splitComputeFns: { original?: ComputeFn; mesh: ComputeFn; meshShade: ComputeFn; shade: ComputeFn; info: ComputeFn } | undefined;
let marchComputeFns: { march: ReturnType<typeof wgslFn>; discardRead: ReturnType<typeof wgslFn> } | null = null;
export function marchComputeEntry() {
  if (!marchComputeFns) {
    const discardRead = wgslFn(MARCH_DISCARD_READ, [marchNormalRead] as never);
    if (SPLIT_MARCH) {
      const { geometry, shading } = splitMarchEntries();
      const info = wgslFn(SPLIT_INFO_READ, [discardRead] as never);
      const meshEntries = splitMarchEntries(true);
      const mesh = buildEntryFn(marchBodyForCompute(meshEntries.geometry), info);
      const surface = marchBodyForCompute(shading);
      const meshShade = buildEntryFn(meshSurfaceReads(surface), discardRead, true);
      const original = LIVE_SCAN ? buildEntryFn(marchBodyForCompute(MARCH_BODY), discardRead) : undefined;
      splitComputeFns = { original, mesh, meshShade, info, shade: buildEntryFn(surface, discardRead) };
      marchComputeFns = { march: buildEntryFn(marchBodyForCompute(geometry), info), discardRead };
    } else {
      marchComputeFns = { march: buildEntryFn(marchBodyForCompute(MARCH_BODY), discardRead), discardRead };
    }
  }
  return marchComputeFns;
}

/** An entry that starts ON the surface (corpse-mesh.wgsl.ts) and runs the shipped surface or light text, over the same
 *  mesh-eligible field the shipped shade kernel uses. A compute entry's discards become the march's own flag. The
 *  caller keeps it: a new node renumbers shipped buffers. */
export function buildSurfaceEntry(source: string, stage: 'compute' | 'fragment'): ComputeFn {
  return stage === 'compute'
    ? buildEntryFn(meshSurfaceReads(marchBodyForCompute(source)), marchComputeEntry().discardRead, true)
    : buildEntryFn(meshSurfaceReads(source), marchNormalRead, true);
}

/** The default march entry (plus its dependency-ordered helpers), shared by
 *  the body views and the hands view. */
export const marchBody = buildEntryFn(MARCH_BODY);

/** Run 5: the output-res refine entry (REFINE_BODY) on the same helper chain — same
 *  gMarchNormal private, so the layer's MRT read of the normal works for both. */
export const refineBody = buildEntryFn(REFINE_BODY);

/** The coarse cone-march entry, sharing the same dependency-ordered helpers. */
export const coneMarch = (() => {
  const nodes = HELPERS.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [],
  );
  return wgslFn(CONE_MARCH, nodes.slice(-1));
})();

/** The quarter-res depth-prepass entry (close-up task 3), same helper chain.
 *  Its own chain rather than coneMarch's final node — buildEntryFn's edge
 *  structure is load-bearing and boot-profiled, and this page is not the
 *  place to optimise node sharing away from a shipping path. */
export const depthPreMarch = (() => {
  const nodes = HELPERS.reduce<ReturnType<typeof wgslFn>[]>(
    (acc, src) => [...acc, wgslFn(src, acc.slice(-1))], [],
  );
  return wgslFn(DEPTH_PREPASS_MARCH, nodes.slice(-1));
})();

/** MISS CULL depth (2026-09-22): the prepass distance as hardware depth, except the
 *  MISS sentinel (-2), which goes to the far end so any touch or unknown covering the
 *  same block wins the nearest-depth test over it. Unknown (-1) clamps to 0 and wins. */
export const depthPreDepthNode = (t: unknown) => select(
  (t as { lessThan: (x: number) => unknown }).lessThan(-1.5) as never,
  float(0.9999) as never,
  (t as { div: (d: number) => unknown }).div(CONE_DEPTH_RANGE) as never,
);

/** MISS CULL coverage (2026-09-22): the prepass proxy grown by ~1.5 coarse blocks of
 *  screen footprint at each vertex's distance, so a body whose box only clips a 4x4
 *  block still covers that block's centre texel and votes (a touch or unknown beats a
 *  miss). cfg.y is the block cone's radius per metre (half-diagonal); x3 ~ 1.5 blocks.
 *  cfg.z = 0 (cull off) is the undilated box. */
export const depthPreMarginAt = (cfg: unknown, world: unknown) => {
  const c = cfg as { y: { mul: (x: unknown) => { mul: (x: unknown) => unknown } }; z: unknown };
  const dist = (world as { sub: (x: unknown) => { length: () => unknown } }).sub(cameraPosition).length();
  return c.y.mul(3.0).mul(dist) as { mul: (x: unknown) => unknown };
};
