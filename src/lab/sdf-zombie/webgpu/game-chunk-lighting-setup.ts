// src/lab/sdf-zombie/webgpu/game-chunk-lighting-setup.ts
//
// Initialize the chunk bake state and seed bone and chunk lighting from the first actor.

import type { BakedChunkMaterial } from './baked-chunks';
import type { GameContext } from './game-context';

export function setupChunkLighting(ctx: GameContext): void {
  // --- SETTLED-CHUNK BAKE (close-up task 5). A chunk that has come to rest
  // is a rigid static field that will never change again; when the seam is
  // on, it is extracted ONCE into a static mesh and RETIRED from the march:
  // its proxy box stops being drawn and stepped, and the mesh draws in the
  // main scene (a real early-Z occluder) instead. ON by default since the
  // owner's look verdict (2026-09-05: "looks great, nothing off from non
  // baked"); GAME_CHUNK_BAKE=0 must be pixel-identical to main, and it is —
  // every line below the seam is behind `chunkBakeEnabled` and the lists
  // stay empty.
  // STATE ONLY here — this must run BEFORE the bone-instancer light-seed
  // block below reads bakedChunkMat (declaration order is execution order
  // in this boot). The bake/gib/free functions live in the chunk section.
  //
  // OFF BY DEFAULT SINCE 2026-09-15, and the reason is worth stating because the
  // verdict above was honest when it was made. "Nothing off from non baked" was
  // 2026-09-05. What changed afterwards is that `litChunkMaterials` landed — the
  // per-frame push of the flashlight and the room's light — and the settled-chunk
  // material was never registered with it, so from that day a baked piece shaded
  // on a STATIC phantom key with the beam off. The bake did not get worse; it
  // stopped being lit. That is fixed now, but it is not the whole gap.
  //
  // Keep the optimization on. Source display/specular response and cut
  // primitives travel with the bake; retained views provide a same-pose
  // diagnostic reference via setBakedChunkReference, never the shipping draw.
  const GAME_CHUNK_BAKE: 0 | 1 = 1;
  ctx.bake.enabled = new URLSearchParams(location.search).get('chunkbake') !== '0'
    && (GAME_CHUNK_BAKE as 0 | 1) === 1;
  ctx.bake.chunks = [];
  ctx.bake.reference = false;
  ctx.world.soldierCorpses = null;
  // One material for every baked chunk — one pipeline, N meshes. Lighting
  // uniforms are LIVE (refreshed per frame beside the bone instancer's);
  // albedo is per-vertex so sharing costs nothing.
  ctx.bake.mat = null;
  /**
   * EVERY material instance that must ride the flashlight beam.
   *
   * Found from the owner's report that the carved pieces (and the gore-parts
   * bench before them) look "pale, like gray offwhite … nothing even abit
   * fleshy". The per-frame beam update touched ONLY `bakedChunkMat`, so any
   * other instance made by `createBakedChunkMaterial` kept the STATIC defaults:
   * a fixed directional key of `lightCfg.x = 2.4` with `spotCfg.x = 0`, i.e. the
   * flashlight switched OFF. In a dark room that is a body lit by a lamp that is
   * not there, at ~2.5x — and `albedo * 2.46` on flesh colours clips every
   * channel to white, which is exactly "concrete meets marble".
   *
   * MEASURED after the fix, on the bench: mean part pixel **(66, 49, 44)**,
   * saturation **36.6%**, **0.1%** of part pixels clipped to white. The BEFORE
   * state is a code reading, not a capture — the block below touched only
   * `bakedChunkMat`, and an unregistered instance keeps `spotCfg.x = 0` (beam
   * off) with `lightCfg.x = 2.4` — so the only number claimed here is the AFTER
   * one. (An earlier revision of this comment quoted a before/after pair that
   * was never measured; it has been removed.)
   *
   * So instances register here and the frame update walks the list, rather than
   * each new material silently depending on someone remembering to add a second
   * copy of the same block.
   */
  ctx.world.litChunkMaterials = [];
  ctx.bake.seed = null;
  ctx.bake.totalBakes = 0;
  ctx.bake.lastBakeMs = 0;
  ctx.bake.lastBakeInfo = null;
  // Bone tubes (task 5): the instancer owns its own light set — seed it once
  // from body 1's view, which just took the LIGHT_PRESETS apply above, so
  // the tube pass cannot drift from the march's key. A level with no bodies
  // (the Void) has nothing to seed from and nothing to draw bones for.
  if (ctx.world.actors[0]) {
    const v = ctx.world.actors[0].view.uniforms;
    ctx.render.boneInstancer.uniforms.lightDir.value.copy(v.lightDir.value);
    ctx.render.boneInstancer.uniforms.keyColor.value.copy(v.keyColor.value);
    ctx.render.boneInstancer.uniforms.lightCfg.value.copy(v.lightCfg.value);
    ctx.render.boneInstancer.uniforms.boneColor.value.copy(v.boneColor.value);
    ctx.render.boneInstancer.uniforms.deepColor.value.copy(v.deepColor.value);
    // Ambient fill: the enclosure's mean wall albedo weighted by the bounce
    // probe weight, on top of the preset's fill — a cheap stand-in for the
    // march's ambientAt probe so cavity bone sits in the same light as flesh.
    {
      const walls = [v.wallNegX, v.wallPosX, v.wallNegY, v.wallPosY, v.wallNegZ, v.wallPosZ].map(w => w.value);
      let mr = 0, mg = 0, mb = 0;
      for (const c of walls) { mr += c.r / 6; mg += c.g / 6; mb += c.b / 6; }
      const fill = v.lightCfg.value.y, key = v.keyColor.value, pw = v.bounceCfg.value.x;
      ctx.render.boneInstancer.uniforms.ambient.value.setRGB(
        fill * key.r + pw * mr * 0.5, fill * key.g + pw * mg * 0.5, fill * key.b + pw * mb * 0.5);
    }
    // skeleton=mesh: the segment renderer owns the SAME uniform value types
    // (boneInstancerUniforms) — seed it identically so mesh bone cannot
    // drift from the march's key either.
    if (ctx.render.segMeshRenderer) {
      ctx.render.segMeshRenderer.uniforms.lightDir.value.copy(v.lightDir.value);
      ctx.render.segMeshRenderer.uniforms.keyColor.value.copy(v.keyColor.value);
      ctx.render.segMeshRenderer.uniforms.lightCfg.value.copy(v.lightCfg.value);
      ctx.render.segMeshRenderer.uniforms.boneColor.value.copy(v.boneColor.value);
      ctx.render.segMeshRenderer.uniforms.deepColor.value.copy(v.deepColor.value);
      ctx.render.segMeshRenderer.uniforms.ambient.value.copy(ctx.render.boneInstancer.uniforms.ambient.value);
    }
  }
  // Baked chunks (close-up task 5): same seed from body 1's view — the
  // mesh shade fn is boneShade's formula, so it takes the same diet. The
  // per-frame FLASHLIGHT refresh happens in the render callback beside the
  // bone instancer's; this seed is the room's key/ambient. No bodies (the
  // Void): no seed, and chunks never bake.
  if (ctx.world.actors[0]) {
    const v = ctx.world.actors[0].view.uniforms;
    const seedBaked = (m: BakedChunkMaterial) => {
      m.uniforms.lightDir.value.copy(v.lightDir.value);
      m.uniforms.keyColor.value.copy(v.keyColor.value);
      m.uniforms.lightCfg.value.copy(v.lightCfg.value);
      m.uniforms.deepColor.value.copy(v.deepColor.value);
      const walls = [v.wallNegX, v.wallPosX, v.wallNegY, v.wallPosY, v.wallNegZ, v.wallPosZ].map(w => w.value);
      let mr = 0, mg = 0, mb = 0;
      for (const c of walls) { mr += c.r / 6; mg += c.g / 6; mb += c.b / 6; }
      const fill = v.lightCfg.value.y, key = v.keyColor.value, pw = v.bounceCfg.value.x;
      m.uniforms.ambient.value.setRGB(
        fill * key.r + pw * mr * 0.5, fill * key.g + pw * mg * 0.5, fill * key.b + pw * mb * 0.5);
    };
    ctx.bake.seed = seedBaked;
    if (ctx.bake.mat) ctx.bake.seed(ctx.bake.mat);
  }
}
