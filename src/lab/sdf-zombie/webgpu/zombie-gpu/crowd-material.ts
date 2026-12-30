// src/lab/sdf-zombie/webgpu/zombie-gpu/crowd-material.ts
//
// Wire instanced crowd rays, depth passes, material handles and per-view records.

import {
  wgslFn, vec3, uniform, positionGeometry, vec4, mix, float, screenUV, cameraProjectionMatrixInverse,
  cameraWorldMatrix, normalize, cameraPosition, texture, attribute, sub, positionWorld, texture3D,
} from 'three/tsl';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { MarchStage } from '../march-compute';
import {
  type OccluderSource, type ShellSource, type PrevSource, type DepthPreSource, type LastFrameSource,
  createDepthPreUniforms,
} from './depth-sources';
import type { CrowdRecords } from '../crowd-records';
import type { MarchUniforms } from './uniforms';
import type { SplitWarp } from '../../head-split';
import type { SlicePlane } from '../../saw-slice';
import type { ComputeTileBinding } from '../tile-bin-compute';
import { type MarchRayOverride, createMarchMaterial } from './march-material';
import { EARLYZ_BOX_EXIT_WGSL } from '../earlyz/box-exit.wgsl';
import { fallbackCrowdVolumeTexture, fallbackSegmentVolumeTextures } from './fallbacks';
import { marchBody, depthPreMarch, depthPreMarginAt, depthPreDepthNode, marchComputeEntry } from './march-entries';
import { applyConservativeDepth } from '../earlyz/conservative-depth-material';
import type { MaterialWithSegmentVolume, MaterialWithLevelShadowTex } from './material-contract';
import { MARCH_COMPUTE } from '../march/compute-flag';

/** EARLY-Z (spec 2026-10-01 D4): the analytic proxy exit the front material hands the march as worldPos.
 *  LAZY on purpose: every wgslFn consumes a global three node id, and those ids spell the
 *  `NodeBuffer_<id>` names of every program built later. Creating this at import would renumber
 *  the shipped (flag-off) crowd shaders; first use is the front material, which only exists under
 *  ?earlyz=1. */
let earlyzBoxExitFn: ReturnType<typeof wgslFn> | null = null;

/** What a crowd type needs back from its one material pair. */
export interface CrowdMaterialHandles {
  material: MeshBasicNodeMaterial;
  depthPreMaterial: MeshBasicNodeMaterial;
  /** Rebinds the shared sampled-skeleton atlas/meta on BOTH materials — same
   *  drift hazard the per-body twins have (see createMarchMaterial's tail). */
  setSkeletonVolume(atlas: THREE.Texture, meta: THREE.Texture): void;
  /** The quad dispatch's NDC rasterisation rect — the SAME uniform node the
   *  lit material and its depth-pre twin read. Undefined on the box material. */
  quadRect?: { value: THREE.Vector4 };
  /** THE COMPUTE MARCH (?marchcompute, quad dispatch with tile lists only): wires the SAME march call this
   *  material makes onto a compute stage's nodes, and hands the march node back through stage.capture. */
  buildCompute?: (stage: MarchStage, ray: { worldPos: unknown; rayDir: unknown }) => void;
  /** The quad's clip-space vertex node, for the material that copies the compute march's result. */
  quadClip?: unknown;
}

/** TSL's `attribute` factory is untyped at runtime; this names the node
 *  shape the crowd material's `iCentre`/`iHalf` attributes are used as. */
type Vec3Node = ReturnType<typeof vec3>;

/**
 * The sampled start/early-out sources a crowd material must bind to stay
 * bit-identical to the per-body material it replaces. The per-body view binds
 * every one of these (GpuViewOpts); a crowd material that omits them marches
 * from a different start, so even a lone body stops matching. `levelShadow` is
 * deliberately absent: the crowd material builds its own node and publishes it
 * through CrowdMaterialHandles for the game's per-frame rebind.
 */
export interface CrowdMaterialSources {
  occluder?: OccluderSource;
  shell?: ShellSource;
  prev?: PrevSource;
  depthPre?: DepthPreSource;
  lastFrame?: LastFrameSource;
  probeDyn?: { node: unknown };
  /** The shared light list's storage node (plan 1 task 9). Undefined = fallback. */
  lightList?: { node: unknown };
}

/** The wound count a body's record carries. With boxes in the baked wound volume and NO wound on the list it is
 *  0.75: the list's loops still run zero times (they take i32 of it), and the lean walk's test (lean-walk.wgsl.ts,
 *  "wound count < 0.5") fails, so the body is marched by mapBody, which reads the boxes. At 0 the lean field drew
 *  such a body with its craters' colour and none of their shape. */
export function recordWoundCount(u: { woundCfg: { value: { x: number } }; woundVolumeOn?: { value: number } }): number {
  return u.woundCfg.value.x > 0 ? u.woundCfg.value.x : (u.woundVolumeOn?.value ? 0.75 : 0);
}

/**
 * Crowd stage a (task 7c): copy every per-instance uniform into a record slot.
 * ONE writer for every view that marches a record (the per-body view, the FPV
 * hands, the hull refine through its inner view, and the shared chunk
 * material), so the record layout cannot drift between them.
 *
 * `band` overrides the data-texture row band the record points at. The default
 * (undefined -> slot * DATA_ROWS) is the banded-atlas case. Chunks bind their
 * OWN single-band DataTexture per draw and share only the record buffer, so
 * they pass band 0 — their slot indexes the record, not a band.
 */
export function writeViewRecord(
  records: CrowdRecords, slot: number, u: MarchUniforms, centre: THREE.Vector3, band?: number,
  split?: SplitWarp | SlicePlane | null,
): void {
  records.write(slot, {
    counts: u.counts.value.toArray(), counts2: u.counts2.value.toArray(),
    woundBound: u.woundBound.value.toArray(), bodyAnchor: u.bodyAnchor.value.toArray(),
    windDrift: u.windDrift.value.toArray(), meltCfg: u.meltCfg.value.toArray(),
    bodyFlash: u.bodyFlash.value.toArray(),
    noiseShift: [u.faceCfg3.value.z, u.lodCfg.value.z, u.faceCfg3.value.w], bodyYaw: u.lodCfg.value.z,
    headCentre: u.headCentre.value.toArray(), woundCount: recordWoundCount(u),
    headQuat: u.headQuat.value.toArray(), volumePose0: u.volumePose0.value.toArray(),
    volumePose1: u.volumePose1.value.toArray(),
    bodyCentre: centre.toArray(), variantSeed: 0, bodyHalf: u.bodyHalf.value.toArray(),
    damageRevision: 0,
    // The per-instance half of the rupture material ramp: `lodCfg.w` is a
    // per-VIEW uniform, and the crowd shares one material, so the only way a
    // doomed body can wear the gore the chunks wear is through its own record.
    gore: u.lodCfg.value.w,
    eyeMask: u.faceEyeMask.value.toArray(),
    // The per-instance half of the burn ramp, for the same reason as `gore`:
    // burnCfg is per VIEW and the crowd shares one material.
    burn: u.burnCfg.value.x, burnSec: u.burnCfg.value.y, charAmount: u.burnCfg.value.z,
    // The body's light picks ride its record (REC_LIGHTS): every SDF view is a
    // crowd slot, so this is the one path to the march for single actors too.
    lights: u.bodyLights.value.toArray(),
    split,
    // The body normal map's placement (setBodyNormal writes it to bodyNormCfg.yzw): per body, because the crowd
    // shares one copy of the uniforms (REC_NMAP_ORIGIN).
    nmapOrigin: [u.bodyNormCfg.value.y, u.bodyNormCfg.value.z, u.bodyNormCfg.value.w],
    woundProud: u.woundCfg.value.x > 0 ? u.woundProud.value : 0,
    // The face sheet's head size (setHeadShape writes it every frame): per body for the same reason (REC_HEAD_AXES).
    headAxes: u.headAxes.value.toArray(),
  }, band);
}

/**
 * The full-screen-quad ray reconstruction (stage a-2). PlaneGeometry(2, 2)
 * spans clip xy in [-1, 1]; z = w = 1 places the quad on the far plane so it
 * never clips, and the marcher writes the real hit depth through depthNode.
 * `screenUV` is three's screenCoordinate/screenSize — origin TOP-left, y down
 * — so NDC.y = 1 - 2 uv.y, the same flip the tile binner uses (see
 * tile-cull.ts). `worldPos` is the true far-plane point, which makes the march's
 * `tMax = length(worldPos - camPos)` the pixel's actual far distance.
 *
 * Stage a-2 (3): the quad no longer spans the whole screen. `quadRect` is the
 * union NDC rect of the type's visible instances (crowdScreenRect, CPU); the
 * clip vertex maps the unit plane into it. The fragment's ray still comes from
 * screenUV (the real pixel), so shrinking the quad only reduces the pixels the
 * material runs for — every pixel inside is identical. The lit material and its
 * depth-pre twin share this one uniform.
 */
function crowdRayNodes() {
  const quadRect = uniform(new THREE.Vector4(-1, -1, 1, 1));
  const uv2 = positionGeometry.xy.mul(0.5).add(0.5);
  const clip = vec4(
    mix(quadRect.x, quadRect.z, uv2.x),
    mix(quadRect.y, quadRect.w, uv2.y),
    float(1.0), float(1.0),
  );
  const ndc = vec4(
    screenUV.x.mul(2).sub(1),
    float(1).sub(screenUV.y).mul(2).sub(1),
    float(1.0), float(1.0),
  );
  const view = cameraProjectionMatrixInverse.mul(ndc);
  const viewFar = view.xyz.div(view.w);
  const farWorld = cameraWorldMatrix.mul(vec4(viewFar, float(1.0))).xyz;
  return { clip, worldPos: farWorld, rayDir: normalize(farWorld.sub(cameraPosition)), quadRect };
}

/**
 * Crowd stage a (Task 5): the ONE material pair a character type draws every
 * instance with. A thin wrapper around createMarchMaterial that
 *
 *   (i)  places the unit proxy box per instance — positionNode reads the
 *        per-instance `iCentre` / `iHalf` interleaved attributes;
 *   (ii) passes the same two attributes as the WGSL `instCentre` / `instHalf`
 *        box-entry overrides (instCfg.y = 1 selects them in MARCH_TRACE_SETUP);
 *   (iii) binds the type's shared record buffer and tile header/entry nodes;
 *   (iv) builds the quarter-res depth-prepass twin on the same record path.
 *
 * The fragment's `startT` still comes from its own box face, so a lone body is
 * bit-identical to the per-body material; the fold set is the tile list.
 */
export function createCrowdMaterial(
  dataTex: THREE.Texture,
  u: MarchUniforms,
  crowd: { inst: CrowdRecords['node']; instCfg: ReturnType<typeof uniform> },
  tiles?: ComputeTileBinding,
  sources?: CrowdMaterialSources,
  dispatch: 'boxes' | 'quad' = 'boxes',
  // Quad dispatch builds a SECOND material pair per type; handing it the box
  // pair's level-shadow node keeps the game's single per-frame rebind reaching
  // whichever dispatch is active (a private node would stay on the fallback).
  sharedLevelShadowTex?: ReturnType<typeof texture>,
  // EARLY-Z (spec 2026-10-01 D2-D4), POSITIONALLY LAST. `front: true` builds the
  // front-face, conservative-depth twin of the boxes material. Omitted: unchanged.
  // With dispatch 'quad' it is silently ignored (the quad has no front face to proxy).
  earlyz?: { front: boolean },
): CrowdMaterialHandles {
  const quad = dispatch === 'quad';
  const earlyzFront = earlyz?.front === true && !quad;
  // Box: a [-1, 1]^3 BoxGeometry scaled by the instance's half extents and
  // moved to its centre — the iCentre/iHalf attributes ARE the box-entry
  // override the shader reads. Quad: the plane carries no such attributes, so
  // bind zero vec3 uniforms; MARCH_TRACE_SETUP still evaluates the box branch
  // but selects the tile-sphere entry in quad mode, so the zeros never become
  // the march's entry.
  const instCentre = (quad
    ? uniform(new THREE.Vector3(0, 0, 0))
    : attribute('iCentre', 'vec3')) as unknown as Vec3Node;
  const instHalf = (quad
    ? uniform(new THREE.Vector3(0, 0, 0))
    : attribute('iHalf', 'vec3')) as unknown as Vec3Node;
  const positionNode = instCentre.add(positionGeometry.mul(instHalf));
  const quadNodes = quad ? crowdRayNodes() : undefined;
  // The march body is NOT edited: the override hands it the ANALYTIC box exit as
  // worldPos, so ray-window's tMaxBox = length(worldPos - camPos) is the exit the back
  // face used to give it (the hull-refine-view.ts pattern). startT 0 and the type's own
  // marchCfg are exactly what the boxes path passes when `rays` is undefined (no cone).
  // Do NOT add `rayDir` here: `rays?.rayDir !== undefined && tiles` (createMarchMaterial)
  // switches to the quad empty-tile gate path.
  const frontRays: MarchRayOverride | undefined = earlyzFront
    ? {
        worldPos: (earlyzBoxExitFn ??= wgslFn(EARLYZ_BOX_EXIT_WGSL))({
          camPos: cameraPosition,
          rd: normalize(sub(positionWorld, cameraPosition)),
          centre: instCentre,
          halfExt: instHalf,
        }),
        startT: float(0),
        marchCfg: u.marchCfg,
        side: THREE.FrontSide,
      }
    : undefined;
  const volumeTex = fallbackCrowdVolumeTexture();
  const segFallback = fallbackSegmentVolumeTextures();
  const depthSegAtlasNode = texture3D(segFallback.atlas);
  const depthSegMetaNode = texture(segFallback.meta);

  const material = createMarchMaterial(
    dataTex, volumeTex, u,
    marchBody,
    undefined, sources?.occluder,
    tiles ? { header: tiles.headerNode, entries: tiles.entryNode } : undefined,
    sources?.shell, sources?.prev, undefined,
    quadNodes
      ? {
          worldPos: quadNodes.worldPos,
          rayDir: quadNodes.rayDir,
          startT: float(0),
          marchCfg: u.marchCfg,
          side: THREE.DoubleSide,
        }
      : frontRays,
    sources?.depthPre, 'lit', undefined,
    sources?.probeDyn?.node, sources?.lastFrame,
    undefined,
    sharedLevelShadowTex,
    undefined, undefined,
    { inst: crowd.inst, instCfg: crowd.instCfg, instCentre, instHalf },
    sources?.lightList?.node,
  );
  if (quad) {
    // Full-screen quad: the raw clip-space vertex; the ray override above
    // carries worldPos/rayDir to the march and to the depth node.
    material.vertexNode = quadNodes!.clip as never;
  } else {
    material.positionNode = positionNode as never;
  }
  // D3: front material only. The clamp keeps the `greater` promise; the property is
  // what the r186 builder patch keys on (earlyz/conservative-depth-patch.ts).
  if (earlyzFront) applyConservativeDepth(material);

  const depthPreCfg = sources?.depthPre ? sources.depthPre.uniforms.cfg : createDepthPreUniforms().cfg;
  const depthPreT = depthPreMarch({
    worldPos: (quad ? quadNodes!.worldPos : positionWorld) as never,
    camPos: cameraPosition,
    data: texture(dataTex),
    volumeTex: texture3D(volumeTex),
    volumeMin: u.volumeMin,
    volumeInvExtent: u.volumeInvExtent,
    volumeWarp: u.volumeWarp,
    volumeClip: u.volumeClip,
    segVolumeAtlas: depthSegAtlasNode,
    segVolumeMeta: depthSegMetaNode,
    marchCfg: u.marchCfg,
    woundCfg: u.woundCfg,
    woundCfg2: u.woundCfg2,
    depthPreCfg,
    perfCfg: u.perfCfg,
    inst: crowd.inst as never,
    instCfg: crowd.instCfg,
    aaCfg: u.aaCfg,
  }) as unknown as { div: (d: unknown) => unknown };
  const depthPreMaterial = new MeshBasicNodeMaterial();
  if (quad) {
    depthPreMaterial.vertexNode = quadNodes!.clip as never;
    depthPreMaterial.side = THREE.DoubleSide;
  } else {
    // Dilated for the miss cull (depthPreMarginAt); margin 0 while the cull is off.
    const mCrowd = depthPreMarginAt(depthPreCfg, positionNode).mul((depthPreCfg as unknown as { z: unknown }).z);
    depthPreMaterial.positionNode = instCentre.add(positionGeometry.mul(instHalf.add(vec3(mCrowd as never).mul(2.0) as never))) as never;
    depthPreMaterial.side = THREE.BackSide;
  }
  // FOG STAYS OFF: this material writes a distance through the main scene, and
  // scene fog would smoothstep-mix it toward fogColor (see the per-body twin).
  depthPreMaterial.fog = false;
  depthPreMaterial.outputNode = vec4(depthPreT as never, 0, 0, 1);
  depthPreMaterial.depthNode = depthPreDepthNode(depthPreT) as never;
  depthPreMaterial.depthWrite = true;
  depthPreMaterial.depthTest = true;

  const mainSegVolume = material as unknown as MaterialWithSegmentVolume;
  return {
    material,
    depthPreMaterial,
    quadRect: quad
      ? (quadNodes!.quadRect as unknown as { value: THREE.Vector4 })
      : undefined,
    quadClip: quad ? quadNodes!.clip : undefined,
    // The compute twin binds what the drawn material binds, argument for argument, and SHARES its level-shadow and
    // segment-volume nodes: the owner rebinds those per frame through the drawn material only.
    buildCompute: quad && MARCH_COMPUTE && tiles
      ? (stage, ray) => {
          createMarchMaterial(
            dataTex, volumeTex, u,
            marchComputeEntry().march as unknown as typeof marchBody,
            undefined, sources?.occluder,
            { header: tiles.headerNode, entries: tiles.entryNode },
            sources?.shell, sources?.prev, undefined,
            { stage, worldPos: ray.worldPos, rayDir: ray.rayDir, startT: float(0), marchCfg: u.marchCfg, side: THREE.DoubleSide },
            sources?.depthPre, 'lit', undefined,
            sources?.probeDyn?.node, sources?.lastFrame,
            undefined,
            (material as unknown as MaterialWithLevelShadowTex).levelShadowTex as never,
            mainSegVolume.segVolumeAtlas as never, mainSegVolume.segVolumeMeta as never,
            { inst: crowd.inst, instCfg: crowd.instCfg, instCentre, instHalf },
            sources?.lightList?.node,
          );
        }
      : undefined,
    setSkeletonVolume(atlas, meta) {
      mainSegVolume.segVolumeAtlas.value = atlas;
      mainSegVolume.segVolumeMeta.value = meta;
      (depthSegAtlasNode as unknown as { value: THREE.Texture }).value = atlas;
      (depthSegMetaNode as unknown as { value: THREE.Texture }).value = meta;
    },
  };
}
