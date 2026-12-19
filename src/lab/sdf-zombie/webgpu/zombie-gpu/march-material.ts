// src/lab/sdf-zombie/webgpu/zombie-gpu/march-material.ts
//
// Bind raymarch inputs by WGSL parameter name and route the resulting surface to the requested outputs.

import type { MarchStage, MarchComputeNodes } from '../march-compute';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  texture, texture3D, uniform, cameraPosition, cameraViewMatrix, cameraProjectionMatrix, cameraNear,
  cameraFar, screenUV, normalize, sub, positionWorld, mul, vec4, float, Fn, If, Discard, add, select,
} from 'three/tsl';
import type { MarchUniforms } from './uniforms';
import { marchBody, splitComputeFns, optimizedMarch, marchComputeEntry } from './march-entries';
import {
  type ConeSource, type OccluderSource, type ShellSource, type PrevSource, type DepthPreSource,
  type LastFrameSource, coneFetch, occFetchNode, shellFetchNode, prevFetchNode, quadTileEmptyNode,
} from './depth-sources';
import { type ShadowReceiver, encodeSurfaceClass, SURFACE_CLASS_FLESH } from '../deferred-surface';
import { type CrowdRecords, fallbackCrowdRecords } from '../crowd-records';
import {
  fallbackSegmentVolumeTextures, fallbackLevelShadowTexture, fallbackTileBindings, fallbackDepthPreTexture,
  fallbackDepthPreUniform, fallbackProbeDyn, fallbackLastFrame, fallbackInstCfg, fallbackInstCentre,
  fallbackInstHalf, fallbackLightListNode,
} from './fallbacks';
import { sdfSurfaceMarch, sdfSurfaceMrtNodes } from '../deferred-sdf';
import { fleshMode, woundedLeanMode } from './frame-controls';
import type {
  Swizzled, MaterialWithLevelShadowTex, MaterialWithSegmentVolume, MaterialWithSurfaceClass,
} from './material-contract';

/** Hull-refine (phase 0): per-fragment ray overrides so the SHIPPED march
 *  does a short band walk from a rasterised hull instead of a proxy-box
 *  march. `worldPos` feeds tMaxBox = length(worldPos - camPos) — pass the
 *  hull point pushed 2*band along the ray to bound the walk; `startT` is
 *  the hull point's own distance; `marchCfg` a separate steps uniform so
 *  the inner view's 96 stays untouched; `side` FrontSide for a hull. */
export interface MarchRayOverride {
  /** THE COMPUTE MARCH: the nodes that stand in for the fragment stage's own (the pixel's screenUV, the camera),
   *  and where the march node is handed back. Absent on every material that is drawn. */
  stage?: MarchStage;
  worldPos: unknown;
  startT: unknown;
  marchCfg: unknown;
  side: THREE.Side;
  /** Optional explicit world ray direction. Per-body/box materials leave this
   *  off and derive it from the fragment's positionWorld; a quad-dispatch
   *  crowd has no meaningful positionWorld (clip-space vertex override) and
   *  passes the reconstructed direction so the depth node and cosRay agree
   *  with the ray the marcher integrates. */
  rayDir?: unknown;
}

/** Builds the march material (depth-writing proxy-box shader). Exported for
 *  the hands view — one material builder, one look.
 *
 *  `volumeTex` (X1.26) may be the raw THREE.Texture (wrapped here in a
 *  texture3D node) or a pre-built texture3D node — the hands view passes its
 *  own node so it can rebind .value between the fallback and a loaded volume
 *  without recompiling a pipeline.
 *
 *  Bodies and gib chunks share the WGSL so Three can reuse a pipeline
 *  across different bind groups. */
export function createMarchMaterial(
  dataTex: THREE.Texture | ReturnType<typeof texture>,
  volumeTex: THREE.Texture | ReturnType<typeof texture3D>,
  u: MarchUniforms,
  march = marchBody,
  cone?: ConeSource, occluder?: OccluderSource,
  tiles?: { header: unknown; entries: unknown },
  shell?: ShellSource,
  prev?: PrevSource,
  levelShadow?: { light: THREE.SpotLight },
  rays?: MarchRayOverride,
  depthPre?: DepthPreSource,
  // Hybrid deferred M1 (task 2), POSITIONALLY LAST. 'lit' (the default) is
  // the existing path, byte-identical. 'surface' swaps the entry for
  // sdfSurfaceMarch — SAME signature, so the one binding block below serves
  // both — and replaces the lit outputNode with the four named G-buffer MRT
  // attachments (deferred-sdf.ts). The march argument is ignored in surface
  // mode: the whole point is that no caller-supplied variant of the marcher
  // may diverge from the production trace/material sections.
  output: 'lit' | 'surface' = 'lit',
  // Hybrid deferred M2 (task 2), POSITIONALLY LAST after `output`. Which
  // flashlight shadow map the surface samples — packed into emissionClass.a
  // via encodeSurfaceClass. Ignored in lit mode. Default 'full' keeps the M1
  // encoding (class 2, no bit) exact.
  shadowReceiver?: ShadowReceiver,
  // GPU probe gather dynamic layer (P3/P4): the read-only storage node of
  // the dynamic probe buffer, or the 4-vec4 fallback.
  probeDyn?: unknown,
  // Temporal reprojection start (plan 2026-09-10), POSITIONALLY LAST: last
  // fresh frame's layer + inverse VP + cfg, or the never-fetched fallback.
  lastFrame?: LastFrameSource,
  // Run 5: extra named inputs for an entry whose signature extends MARCH_BODY's
  // (refineBody). Spread LAST into the call object; bound by name like every other
  // input. (The POSITIONALLY LAST notes above are about THIS FUNCTION'S OWN TS
  // parameters — its callers pass them positionally — not the wgslFn call object.)
  extra?: Record<string, unknown>,
  // Run 5, POSITIONALLY LAST: share an EXISTING level-shadow TextureNode instead of
  // building a local one. Per-material nodes drift — the game's per-frame rebind
  // (game-main's `view.levelShadowTex.value = map`) knows only the one node the view
  // publishes, so a twin with its own node stays on the 1x1 fallback, LEVEL_SHADOW
  // returns 0 and the key diffuse+spec vanish. Omitted, the local node is built as
  // before and the main material is unchanged.
  levelShadowTexNodeIn?: ReturnType<typeof texture>,
  // Run 5, POSITIONALLY LAST after levelShadowTexNodeIn: share EXISTING segment-volume
  // nodes. Same drift hazard as the level shadow — the view's setSkeletonVolume rebinds
  // .value on the nodes it knows about, and a twin holding its own pair would keep
  // marching the all-zero fallback atlas. On a volume-backed body that makes mapBody
  // disagree between the two entries and the refine's SDF reject discards every pixel.
  segVolumeAtlasNodeIn?: ReturnType<typeof texture3D>,
  segVolumeMetaNodeIn?: ReturnType<typeof texture>,
  // Crowd stage a, POSITIONALLY LAST: the per-instance record storage node
  // and its config (x = instance count, y = 1 for a crowd material). Omitted,
  // a one-slot fallback record keeps every existing material marching the
  // pre-crowd one-instance field. instCentre/instHalf are the crowd proxy-box
  // overrides; per-body materials bind zero vec3s and instCfg.y 0 ignores them.
  crowd?: {
    inst: CrowdRecords['node']; instCfg: ReturnType<typeof uniform>;
    instCentre?: unknown; instHalf?: unknown;
  },
  // Shared light list (plan 1 task 9), POSITIONALLY LAST: the read-only storage
  // node of the game's one list buffer (ctx.world.light.list.node). Omitted,
  // the zero fallback is bound; u.lightListCfg.x gates every read.
  lightList?: unknown,
) {
  const dataNode = dataTex instanceof THREE.Texture
    ? texture(dataTex)
    : dataTex as ReturnType<typeof texture>;
  const volumeNode = volumeTex instanceof THREE.Texture
    ? texture3D(volumeTex)
    : volumeTex as ReturnType<typeof texture3D>;
  const segFallback = fallbackSegmentVolumeTextures();
  const segVolumeAtlasNode = segVolumeAtlasNodeIn ?? texture3D(segFallback.atlas);
  const segVolumeMetaNode = segVolumeMetaNodeIn ?? texture(segFallback.meta);
  // Hoisted above the march call: the accumulated-depth gate's cosRay reads
  // the same ray the march integrates.
  // The ray's world direction. Per-body/box materials derive it from the
  // fragment's interpolated positionWorld; a quad-dispatch crowd reconstructs
  // it from screenUV and passes it through `rays` (see crowdRayNodes).
  // THE STAGE'S NODES. A drawn material reads the fragment stage's own; the compute twin (rays.stage) brings its
  // pixel and camera as uniforms. Undefined, every name below is the node it always was.
  const st = rays?.stage;
  const stCamPos = (st?.camPos ?? cameraPosition) as typeof cameraPosition;
  const stView = (st?.view ?? cameraViewMatrix) as typeof cameraViewMatrix;
  const stProj = (st?.proj ?? cameraProjectionMatrix) as typeof cameraProjectionMatrix;
  const stNear = (st?.near ?? cameraNear) as typeof cameraNear;
  const stFar = (st?.far ?? cameraFar) as typeof cameraFar;
  const stUV = (st?.screenUV ?? screenUV) as typeof screenUV;
  const rayDir = (rays?.rayDir ?? normalize(sub(positionWorld, stCamPos))) as never;
  /** The ray's cosine against the view axis — one definition, shared by the prev-depth
   *  fetch and (via `extra`) any entry that needs it. */
  const cosRay = mul(stView, vec4(rayDir, 0.0)).z.negate();
  // Level-only shadow map (perf round 2 task 7). The node rides the march's
  // last three slots; its .value starts on the 1×1 fallback whenever the
  // twin light has not rendered yet (shadow.map is null before three's
  // first shadow pass) and is rebound to the real depthTexture per frame by
  // the game page — same rebind-without-recompile mechanism as
  // setFaceTexture below.
  const levelShadowTexNode = levelShadowTexNodeIn ?? texture(
    levelShadow
      ? (levelShadow.light.shadow.map?.depthTexture ?? fallbackLevelShadowTexture())
      : fallbackLevelShadowTexture(),
  );
  const callMarch = (split?: { splitRay: unknown; splitInfo: unknown }, geometry = march, shade = splitComputeFns?.shade) =>
    (split ? shade! : output === 'surface' ? sdfSurfaceMarch : geometry)({
    worldPos: (rays?.worldPos ?? positionWorld) as never,
    camPos: stCamPos,
    data: dataNode,
    volumeTex: volumeNode,
    faceTex: u.faceTex,
    volumeMin: u.volumeMin,
    volumeInvExtent: u.volumeInvExtent,
    volumeWarp: u.volumeWarp,
    volumeClip: u.volumeClip,
    segVolumeAtlas: segVolumeAtlasNode,
    segVolumeMeta: segVolumeMetaNode,
    marchCfg: (rays?.marchCfg ?? u.marchCfg) as never,
    woundCfg: u.woundCfg,
    woundCfg2: u.woundCfg2,
    baseColor: u.baseColor,
    deepColor: u.deepColor,
    charColor: u.charColor,
    lightDir: u.lightDir,
    keyColor: u.keyColor,
    lightCfg: u.lightCfg,
    spotPos: u.spotPos,
    spotAxis: u.spotAxis,
    spotCfg: u.spotCfg,
    // KEYS BIND BY NAME HERE, not by position. three 0.187 resolves every
    // WGSL input through parameters[inputNode.name]
    // (nodes/code/FunctionCallNode.js, generate — proven GPU-free in
    // wgslfn-binding.test.ts), so a key's ORDER in this object cannot
    // misbind it; only the ARRAY form — fn(a, b) — binds positionally, and
    // this call is the object form. The real hazard is a MISSING or MISNAMED
    // key: it binds float(0) with only a console error, GPU-only. (The
    // 2026-09-01 beam fix reordered the two keys right below on an order
    // theory; three 0.185.1 already bound objects by name, so the reorder
    // was not what fixed it.)
    spotCfg2: u.spotCfg2,
    spotColor: u.spotColor,
    surfCfg: u.surfCfg,
    surfCfg2: u.surfCfg2,
    surfCfg3: u.surfCfg3,
    meatCfg: u.meatCfg,
    mottleColor: u.mottleColor,
    fatColor: u.fatColor,
    boneColor: u.boneColor,
    organColor: u.organColor,
    organAmp: u.organAmp,
    visceraColor: u.visceraColor,
    visceraDepth: u.visceraDepth,
    faceCfg: u.faceCfg,
    faceCfg2: u.faceCfg2,
    faceGlowRedOnly: u.faceGlowRedOnly,
    faceCfg3: u.faceCfg3,
    faceProj: u.faceProj,
    faceAtlas: u.faceAtlas,
    headAxes: u.headAxes,
    faceGlowColor: u.faceGlowColor,
    lodCfg: u.lodCfg,
    woundShadowCfg: u.woundShadowCfg,
    bounceCfg: u.bounceCfg,
    boxMin: u.boxMin,
    boxMax: u.boxMax,
    wallNegX: u.wallNegX,
    wallPosX: u.wallPosX,
    wallNegY: u.wallNegY,
    wallPosY: u.wallPosY,
    wallNegZ: u.wallNegZ,
    wallPosZ: u.wallPosZ,
    aaCfg: u.aaCfg,
    debugCfg: u.debugCfg,
    ...(fleshMode ? { fleshMode } : {}),
    ...(woundedLeanMode ? { woundedLeanMode } : {}),
    tileHdr: (tiles?.header ?? fallbackTileBindings().header) as never,
    tileEnt: (tiles?.entries ?? fallbackTileBindings().entries) as never,
    tileCfg: u.tileCfg,
    screenUV: stUV,
    startT: rays
      ? (rays.startT as never)
      : cone
        ? coneFetch({
            coneTex: texture(cone.texture),
            screenUV: stUV,
            enabled: cone.uniforms.enabled,
          })
        : float(0),
    occT: occluder
      ? occFetchNode({
          occTex: texture(occluder.texture),
          screenUV: stUV,
          enabled: occluder.uniforms.enabled,
        })
      : float(1e9),
    // 0 and 1e9 are the no-shell identities — see shellFetch. A material built
    // without a shell source therefore marches exactly as before.
    shellIn: shell
      ? shellFetchNode({
          shellTex: texture(shell.entry),
          screenUV: stUV,
          enabled: shell.uniforms.enabled,
          disabledValue: float(0),
        })
      : float(0),
    shellOut: shell
      ? shellFetchNode({
          shellTex: texture(shell.exit),
          screenUV: stUV,
          enabled: shell.uniforms.enabled,
          disabledValue: float(1e9),
        })
      : float(1e9),
    // Perf round 2 seams. Bound BY NAME (see the KEYS BIND BY NAME note
    // above) — the hazard is a missing key, which binds float(0) with only a
    // console error.
    perfCfg: u.perfCfg,
    // Accumulated-depth gate (perf round 2 task 5), bound BY NAME. 1e9 is
    // the no-gate identity: a material built without a prev source marches
    // exactly as before.
    prevT: prev
      ? prevFetchNode({
          prevTex: texture(prev.texture),
          screenUV: stUV,
          enabled: prev.uniforms.enabled,
          near: stNear,
          far: stFar,
          cosRay,
        })
      : float(1e9),
    // Level-only shadow (perf round 2 task 7), bound BY NAME in the same
    // commit as the WGSL inputs (see the KEYS BIND BY NAME note above).
    levelShadowTex: levelShadowTexNode,
    levelShadowMatrix: u.levelShadowMatrix,
    levelShadowCfg: u.levelShadowCfg,
    // Quarter-res depth prepass (close-up task 3), bound BY NAME in the
    // same commit as the WGSL input (the meltCfg rule). Without a source the
    // fallback 1×1 texture and the all-zero cfg
    // keep the fetch at its "no start" identity — the disabled march is
    // bit-identical, and cfg.y (the block footprint) is only read after the
    // enabled test in DEPTH_PRE_FETCH's consumer.
    depthPreTex: texture(depthPre ? depthPre.texture : fallbackDepthPreTexture()),
    depthPreCfg: (depthPre ? depthPre.uniforms.cfg : fallbackDepthPreUniform()) as never,
    normalGradientCfg: u.normalGradientCfg,
    // Static probe grid (lighting P3 step 1), bound BY NAME in the same
    // commit as the WGSL inputs (the meltCfg rule). probeCfg.x = 0 keeps
    // every view that does not build a grid bit-identical.
    probeTex: u.probeTex,
    probeMin: u.probeMin,
    probeInvExtent: u.probeInvExtent,
    probeDims: u.probeDims,
    probeCfg: u.probeCfg,
    // Flashlight bounce spot (P4 step 1), bound BY NAME in the same commit
    // as the WGSL inputs.
    bounceSpotPos: u.bounceSpotPos,
    bounceSpotNormal: u.bounceSpotNormal,
    bounceSpotRadiance: u.bounceSpotRadiance,
    bounceSpotCfg: u.bounceSpotCfg,
    // GPU probe gather dynamic layer, bound BY NAME in the same commit as
    // the WGSL inputs.
    probeDyn: (probeDyn ?? fallbackProbeDyn()) as never,
    probeDynCfg: u.probeDynCfg,
    // Temporal reprojection start, bound BY NAME in the same commit as the
    // WGSL inputs.
    lastTex: texture(lastFrame ? lastFrame.texture : fallbackLastFrame().tex),
    lastInvVp: lastFrame ? lastFrame.uniforms.invVp : fallbackLastFrame().invVp,
    temporalCfg: lastFrame ? lastFrame.uniforms.cfg : fallbackLastFrame().cfg,
    // Crowd stage a — the tail order is ..., temporalCfg, inst, instCfg,
    // instCentre, instHalf. An unbound declared storage input reads as a null
    // pointer and the pipeline dies, so the fallback record is always bound.
    inst: (crowd?.inst ?? fallbackCrowdRecords().node) as never,
    instCfg: crowd?.instCfg ?? fallbackInstCfg(),
    instCentre: (crowd?.instCentre ?? fallbackInstCentre()) as never,
    instHalf: (crowd?.instHalf ?? fallbackInstHalf()) as never,
    // BURNING BODY (flame lab), bound BY NAME in the same commit as the
    // WGSL inputs (the meltCfg rule). All-zero burnCfg keeps every view that
    // does not ignite bit-identical.
    burnCfg: u.burnCfg,
    burnNoiseScale: u.burnNoiseScale,
    burnRiseSpeed: u.burnRiseSpeed,
    burnCharPatch: u.burnCharPatch,
    burnFireGain: u.burnFireGain,
    burnFireCoverage: u.burnFireCoverage,
    burnSkeleton: u.burnSkeleton,
    burnSkeletonDepth: u.burnSkeletonDepth,
    // SHARED LIGHT LIST (plan 1 task 9), bound BY NAME in the same commit
    // as the WGSL inputs. The
    // storage node is ALWAYS bound (the zero fallback when this view has no
    // list); lightListCfg.x = 0 keeps the old key path.
    lightListCfg: u.lightListCfg,
    lightList: (lightList ?? fallbackLightListNode()) as never,
    // BODY NORMAL MAP, bound BY NAME in the same commit as the WGSL inputs.
    // bodyNormCfg.x = 0 (every body without a map) skips the block.
    bodyNormTex: u.bodyNormTex,
    bodyNormCfg: u.bodyNormCfg,
    bodyNormAxis: u.bodyNormAxis,
    ...(extra ?? {}),
    // Geometry already consumed the occluder, shell and previous-depth taps.
    ...(split ? { ...split, occT: float(1e9), shellIn: float(0), shellOut: float(1e9), prevT: float(1e9) } : {}),
  }) as unknown as Swizzled;

  // QUAD EMPTY-TILE GATE (crowd firefight cost, task 2). The quad crowd
  // material rasterises the union rect and discards on an empty tile, but
  // INSIDE MARCH_TRACE_SETUP that discard runs after the material's
  // occ/shell/prev/temporal/depth-pre fetches have evaluated (they are call
  // arguments) and after the record load. Wrapping the whole march in a TSL
  // Fn whose FIRST statement reads this pixel's tile header and discards
  // moves the gate ahead of every one of them; the existing `gTileN < 0.5`
  // discard inside the trace stays and still covers tiles-off callers. Only
  // the quad crowd material (the sole caller with an explicit `rays.rayDir`)
  // takes this path — per-body and box materials generate byte-identical
  // source.
  let marched: Swizzled;
  if (rays?.rayDir !== undefined && tiles) {
    const gateInstCfg = (crowd?.instCfg ?? fallbackInstCfg()) as unknown as {
      y: { greaterThan: (v: number) => { and: (b: unknown) => { and: (c: unknown) => unknown } } };
    };
    const tileEmpty = quadTileEmptyNode({
      tileHdr: tiles.header as never,
      tileCfg: u.tileCfg as never,
      screenUV: stUV,
    });
    // THE COMPUTE MARCH has no discard: the kernel takes the same gate as a condition and skips the march.
    if (st) {
      marched = callMarch();
      const split = splitComputeFns;
      st.capture({
        marched,
        split: split && {
          original: split.original && {
            marched: callMarch(undefined, split.original as unknown as typeof marchBody),
            enabled: () => !optimizedMarch,
          },
          mesh: {
            marched: callMarch(undefined, split.mesh as unknown as typeof marchBody),
            shade: (splitRay, splitInfo) =>
              callMarch({ splitRay, splitInfo }, march, split.meshShade),
            enabled: () => (!woundedLeanMode || Number(woundedLeanMode.value) > 0.5) &&
              u.normalGradientCfg.value.z === 0 && u.normalGradientCfg.value.y === 0 && u.debugCfg.value.x !== 12,
          },
          info: (dep) => split.info({ dep: dep as never }),
          shade: (splitRay, splitInfo) => callMarch({ splitRay, splitInfo }),
        },
        emptyTile: (gateInstCfg.y.greaterThan(1.5).and(u.tileCfg.x.greaterThan(0.5)).and(tileEmpty as never)),
        discarded: (dep: unknown) => marchComputeEntry().discardRead({ dep: dep as never }),
      } as MarchComputeNodes);
    } else marched = Fn(() => {
      If(
        (gateInstCfg.y.greaterThan(1.5).and(u.tileCfg.x.greaterThan(0.5)).and(tileEmpty as never)) as never,
        () => { Discard(); },
      );
      return callMarch();
    })() as unknown as Swizzled;
  } else {
    marched = callMarch();
  }

  const material = new MeshBasicNodeMaterial();
  material.side = rays?.side ?? THREE.BackSide;

  /** The level-shadow TextureNode this material binds, exposed for the
   *  owner's per-frame rebind (see the comment at its creation). */
  (material as unknown as MaterialWithLevelShadowTex).levelShadowTex =
    levelShadowTexNode as unknown as { value: THREE.Texture };
  (material as unknown as MaterialWithSegmentVolume).segVolumeAtlas =
    segVolumeAtlasNode as unknown as { value: THREE.Texture };
  (material as unknown as MaterialWithSegmentVolume).segVolumeMeta =
    segVolumeMetaNode as unknown as { value: THREE.Texture };

  // Depth from the marched hit, so the body composites with real geometry.
  // WebGPU clip z is already [0,1] — no `* 0.5 + 0.5` remap, unlike the GLSL.
  //
  // SURFACE MODE (hybrid deferred M1 task 2): the trace result is cached with
  // toVar so the whole fragment — three MRT readbacks, the surfaceDepth
  // attachment and this depthNode — evaluates the march ONCE. The readbacks
  // additionally take the cached result as an input (the `dep` parameter in
  // deferred-sdf.ts), which is what orders their global reads AFTER the trace
  // write in the generated WGSL; toVar alone does not prove that ordering.
  const tracedHit = output === 'surface'
    ? (marched as unknown as { toVar: (name: string) => Swizzled }).toVar('sdfTrace')
    : marched;
  const hitPos = add(stCamPos, mul(rayDir, tracedHit.w as never));
  const clip = mul(stProj, mul(stView, vec4(hitPos, 1.0)));
  const depth = clip.z.div(clip.w);

  if (output === 'surface') {
    // The four named attachments (deferred-surface.ts) via the material-level
    // mrtNode — the same mechanism as the task-1 mesh producer. depthNode
    // keeps the REAL traced hit depth in the hardware depth buffer, so the
    // proxy box depth-tests exactly as the lit path does. No colorNode/
    // outputNode: with a material mrtNode the output struct IS the MRT (the
    // task-1 note on MRTNode.js), and the deferred SDF target has no legacy
    // depth-alpha channel to feed.
    //
    // M2 task 2: the class channel is an UNLIT UNIFORM seeded from the
    // shadowReceiver option (default keeps the M1 encoding exactly), exposed
    // on the material so a caller can flip a body's receiver without
    // rebuilding the pipeline. The tail still writes the plain flesh class
    // into the private global; the emission readback substitutes this value.
    const surfaceClass = uniform(encodeSurfaceClass(SURFACE_CLASS_FLESH, shadowReceiver ?? 'full'));
    material.mrtNode = sdfSurfaceMrtNodes(tracedHit, depth, surfaceClass) as never;
    material.depthNode = depth;
    material.depthWrite = true;
    (material as unknown as MaterialWithSurfaceClass).surfaceClass = surfaceClass;
    (material as unknown as { surfaceKind: number }).surfaceKind = surfaceClass.value;
    return material;
  }

  material.colorNode = vec4(marched.xyz as never, 1.0);
  // NEAR-MISS EDGE: a miss that writes (w < 0, MARCH_TRACE_POST) takes a hardware depth in
  // [1 - 1e-5, 1 - 2e-6), nearer miss (smaller x) lower, so under LessEqual every hit beats every miss
  // and overlapping boxes keep the closest approach. Its alpha stays the 1.0 "nothing here" sentinel.
  // For every hit (w = t >= 0) both selects return `depth` unchanged.
  const missEdge = (marched.w as unknown as { lessThan: (v: number) => unknown }).lessThan(0);
  material.depthNode = select(missEdge as never, float(1 - 1e-5).add(mul((marched as unknown as { x: unknown }).x as never, 5e-7) as never), depth) as never;
  material.depthWrite = true;

  // Depth goes out in ALPHA as well as to depthNode, via `outputNode`.
  //
  // It has to be outputNode and not colorNode: three builds `DiffuseColor =
  // vec4(colorNode.xyz, 1.0)` and then forces `DiffuseColor.w = 1.0` again for
  // an opaque material, so an alpha written through colorNode never reaches
  // the target. That cost a pass where the composite discarded every pixel and
  // no body appeared at all. outputNode replaces the final RGBA outright.
  //
  // The alpha copy is what lets the half-resolution SDF layer composite: its
  // pass renders into a float target, and the composite reads depth straight
  // back out of the colour it already samples. Attaching a DepthTexture and
  // sampling it as `texture_depth_2d` was the first attempt and read as "near"
  // everywhere, so the quad passed the depth test across the whole screen and
  // painted out the floor. Depth in a float alpha channel has no such
  // ambiguity, and FloatType keeps it exact rather than quantised to 8 bits.
  //
  // Harmless when the material draws straight to the canvas: it is opaque, so
  // the framebuffer alpha is never read.
  material.outputNode = vec4(marched.xyz as never, select(missEdge as never, float(1), depth) as never);
  return material;
}
