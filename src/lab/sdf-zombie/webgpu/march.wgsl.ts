// src/lab/sdf-zombie/webgpu/march.wgsl.ts
//
// The WGSL raymarch shader barrel: re-exports the layout, field, body and helper pieces under march/ that make up the SDF march.

export * from './march/layout';
export * from './march/math.wgsl';
export * from './march/primitives.wgsl';
export * from './march/melt';
export * from './march/shade-helpers.wgsl';
export * from './march/fields/carves.wgsl';
export * from './march/fields/wounds.wgsl';
export * from './march/fields/tissue.wgsl';
export * from './march/fields/volume.wgsl';
export * from './march/fields/groups.wgsl';
export { FOLD_BONE_RANGE, APPLY_BONES } from './march/fields/bones.wgsl';
export { MAP_BODY, CALC_NORMAL } from './march/map-body.wgsl';
export * from './march/cone-march.wgsl';
export * from './march/body/params.wgsl';
export * from './march/body/io.wgsl';
// Keep the split compute handoff internal to the compute pipeline.
export { MARCH_BODY_TRACE, MARCH_TRACE_SETUP, MARCH_TRACE_LOOP, MARCH_TRACE_POST } from './march/body/trace.wgsl';
export * from './march/body/face.wgsl';
export * from './march/body/surface.wgsl';
export { MARCH_BODY_LIGHT } from './march/body/light.wgsl';
export { MARCH_BODY, REFINE_BODY, REFINE_LOOP, REFINE_PARAMS } from './march/body/entry.wgsl';
export * from './march/helpers';

// src/lab/sdf-zombie/webgpu/march.wgsl.ts
//
// WGSL port of march.glsl.ts. Kept as a near line-for-line translation on
// purpose — the WebGPU spec argues for raw WGSL over a TSL node graph
// specifically so this stays diffable against the GLSL original AND against
// validate.ts's CPU mirror. Nothing here checks that mirror automatically, and
// it backs click-to-shoot raycasting, so a human has to be able to read the
// two side by side.
//
// ============================ HOW wgslFn PARSES =============================
// Two hard constraints, both discovered the painful way, both presenting as
// the single unhelpful error "FunctionNode: Function is not a WGSL code."
//
//   1. Each source string must BEGIN with `fn`. three's declarationRegexp is
//      ^-anchored (see WGSLNodeFunction.js), so a leading comment — even a
//      blank first line — makes the parse fail outright. Every comment in this
//      file therefore sits OUTSIDE the template strings, or inside a body.
//
//   2. Helpers cannot simply be concatenated ahead of the entry point, because
//      of (1), nor after it, because WGSL requires declaration before use.
//      They are passed through wgslFn's second argument, `includes`, which is
//      the mechanism three provides for exactly this. See buildMarchFn().
// ============================================================================
//
// PRIMITIVE DATA ARRIVES AS A FLOAT TEXTURE, not uniform arrays. That is the
// substantive win of the migration: uniforms capped the body near 48
// primitives against a 224-vec4 floor, whereas a texture has no such ceiling
// (this device reports a 4 GB storage limit). Layout, one column per prim —
// the body's primStride wide (validate.ts: 128 for every body up to 128
// prims, at most MAX_PRIMS = 256):
//
//   row 0  primA        xyz = endpoint A, w = radius
//   row 1  primB        xyz = endpoint B, w = blendK
//   row 2  primScale    xyz = ellipsoid scale, w = 1 when this is a carve
//   row 3  clusterBnds  xyz = centre, w = radius
//   row 4  clusterRange x = start, y = count, z = alive, w = oriented-cluster
//   row 5  wound        xyz = world position, w = radius
//   row 6  woundMeta    x = type (0 pellet, 1 blast, 2 burn), y = age
//   row 7  primQuat     xyzw = per-prim orientation (identity = 0,0,0,1)
//   row 8  restA        xyz = REST endpoint A, w = radius (0 = unwritten)
//   row 9  restB        xyz = REST endpoint B, w = blendK
//   row 10 primShape    x = radius at endpoint B (NEGATIVE = untapered),
//                       y = fold profile (0 round, 1 chamfer,
//                       2 round+BENT, 3 chamfer+BENT, +4 SHELL, +8 BOX),
//                       zw = groove depth and width
//   row 11 primBend     xyz = quadratic Bezier control point (world space),
//                       w = a BOX's corner-rounding fraction (see pack.ts;
//                       the two never coexist — bend= on a box is rejected)
//   row 12 primColor    xyz = linear albedo, w = 1 + gloss (w=0: flesh)
//   row 13 groupBnds    xyz = group sphere centre, w = radius
//   row 14 groupRange   x = start, y = count, z = distort, w = flag bitfield
//   row 15 clusterGps   x = first group, y = group count
//   row 16 primShell    x = half-thickness, y = rim, z = clip offset,
//                       w = hasClip (shell-fold prims only)
//   row 17 primClip     xyz = clip plane normal (shell-fold prims only),
//                       w = per-prim glow 0..1 (hard-surface task 3)
//   row 20 primWarp     x = wrinkle amplitude (m), yzw = per-axis wrinkle
//                       frequency (rad/m) (shell-fold prims only)
//   row 21 primStrand   x = strand count, y = wave, z = cycles, w = fat
//                       (hairlock 2026-09-05; zeros = no bundle — the exact
//                       no-op every pre-strand character packs)
//
// DIVERGENCE NOTE (2026-08-17, motion-polish task 3): row 7 / per-prim
// orientation exists ONLY here. The GLSL twin (march.glsl.ts) is FROZEN per
// owner decision and keeps world-axis ellipsoid squash — its lab renders a
// posed head with the old detached-visor artefact. Do not port this back.
// Rows 8-9 (task 6, rest-space noise) diverge the same way, same reason.
//
// Wounds ride the SAME texture rather than a uniform array, which the GLSL
// path had to use. MAX_WOUNDS (32) is comfortably under BASE_PRIM_STRIDE (128), so
// they fit in two more rows and the whole per-body payload stays one upload.
//
// TRANSLATION TRAPS, all of which bite silently:
//   - `a ? b : c` becomes `select(c, b, a)` — the ARGUMENT ORDER FLIPS.
//   - GLSL's two-argument `atan(y, x)` is `atan2(y, x)` in WGSL; one-argument
//     `atan` keeps its name, so a mis-port compiles and returns nonsense.
//   - No implicit int/float conversion; loop bounds need explicit casts.
//   - WGSL has no `discard` expression, only the statement.
//   - WGSL RESERVES a long list of ordinary-looking identifiers that GLSL is
//     happy with: `meta`, `type`, `filter`, `set`, `shared`, `sample`, `mut`,
//     `ref`, `match`, `pass`, `line`, `precise`... `let meta = ...` cost a
//     blank page here. RESERVED_WORDS in march.wgsl.test.ts now fails the
//     build for any of them, so this is a test failure rather than a
//     pipeline-creation error nobody reads.
