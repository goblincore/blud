// src/lab/sdf-zombie/webgpu/zombie-gpu/fallbacks.ts
//
// Share fallback storage, textures and uniforms for optional march inputs.

import * as THREE from 'three/webgpu';
import { storage, uniform } from 'three/tsl';
import { LIST_VEC4S } from '../light-list';
import { createFallbackHandVolumeTexture } from '../hand-volume';
import { WOUND_VOL } from '../march/wound-volume-flag';
import { woundVolumeAtlas } from '../wound-volume-store';
import { BONE_SEG_MAX } from '../../validate';

/**
 * Shared fallback bindings for views that do not opt into tiles. Zero-filled:
 * even if a stray enable ever flipped, the header count reads 0 and the fold
 * folds nothing — never garbage. Storage buffers, not textures: the march
 * reads them through ptr<storage> params now, so the fallback must be one
 * too (WebGPU will not bind a texture to a storage signature).
 */
let fallbackTileNodes: { header: unknown; entries: unknown } | null = null;
let fallbackProbeDynNode: unknown;
/** One zero probe (4 vec4) so views without a gather bind a well-formed
 *  storage buffer; probeDynCfg = 0 means it is never read. */
export function fallbackProbeDyn() {
  if (!fallbackProbeDynNode) {
    const a = new THREE.StorageBufferAttribute(4, 4);
    fallbackProbeDynNode = storage(a, 'vec4', 4).toReadOnly();
  }
  return fallbackProbeDynNode;
}
let fallbackLightListNodeRef: unknown;
/** The shared light list's zero fallback (LIST_VEC4S zeros): the header's light count reads 0,
 *  so a view without the game's list still binds a well-formed storage buffer, never null.
 *  createMarchMaterial binds it wherever no real list is passed (an unbound declared storage
 *  input kills the pipeline); lightListCfg.x = 0 there, so it is never read. */
export function fallbackLightListNode() {
  if (!fallbackLightListNodeRef) {
    const a = new THREE.StorageBufferAttribute(LIST_VEC4S, 4);
    fallbackLightListNodeRef = storage(a, 'vec4', LIST_VEC4S).toReadOnly();
  }
  return fallbackLightListNodeRef;
}
let fallbackInstCfgNode: ReturnType<typeof uniform> | null = null;
/** One-instance config for materials built without a crowd (tests, hands view). */
export function fallbackInstCfg() { return (fallbackInstCfgNode ??= uniform(new THREE.Vector4(1, 0, 0, 0))); }
let fallbackInstCentreNode: ReturnType<typeof uniform> | null = null;
let fallbackInstHalfNode: ReturnType<typeof uniform> | null = null;
/** Zero proxy-box overrides for materials built without a crowd — instCfg.y 0
 *  makes MARCH_TRACE_SETUP select the record's centre/half instead. */
export function fallbackInstCentre() { return (fallbackInstCentreNode ??= uniform(new THREE.Vector3())); }
export function fallbackInstHalf() { return (fallbackInstHalfNode ??= uniform(new THREE.Vector3())); }

export function fallbackTileBindings() {
  if (!fallbackTileNodes) {
    const h = new THREE.StorageBufferAttribute(1, 2);
    const e = new THREE.StorageBufferAttribute(3, 4);
    fallbackTileNodes = {
      header: storage(h, 'uvec2', 1).toReadOnly(),
      entries: storage(e, 'vec4', 3).toReadOnly(),
    };
  }
  return fallbackTileNodes;
}

/**
 * The no-map identity for the level-shadow binding (perf round 2 task 7).
 *
 * `light.shadow.map` is null until three has rendered the light once, and
 * the lab/hand/gib materials never get a light at all — but MARCH_BODY's
 * signature binds the depth-texture slot unconditionally, so EVERY material
 * needs some `texture_depth_2d`. cfg.x = 0 (the uniform default) makes
 * levelShadow() return 1.0 before its first textureLoad, so this texture is
 * never actually read. depth16unorm (UnsignedShortType) rather than the
 * DepthTexture default: a depth32float BINDING needs the 'depth32float'
 * GPU feature; 16-bit needs nothing.
 */
let fallbackLevelShadow: THREE.DepthTexture | null = null;
export function fallbackLevelShadowTexture() {
  if (!fallbackLevelShadow) {
    const t = new THREE.DepthTexture(1, 1);
    t.type = THREE.UnsignedShortType;
    fallbackLevelShadow = t;
  }
  return fallbackLevelShadow;
}

let fallbackCrowdVolume: THREE.Data3DTexture | null = null;
/** The shared 1-cubed volume a crowd material binds (its volume branch is off,
 *  volumePose0.w stays 0). One per page, never disposed — the crowd types
 *  outlive any single one of them. */
export function fallbackCrowdVolumeTexture() { return (fallbackCrowdVolume ??= createFallbackHandVolumeTexture()); }

let fallbackSegmentVolume: { atlas: THREE.Data3DTexture; meta: THREE.DataTexture } | null = null;
export function fallbackSegmentVolumeTextures() {
  if (!fallbackSegmentVolume) {
    // THE BAKED WOUND VOLUME (march/wound-volume-flag.ts) takes this binding: with the switch on the "fallback" is
    // the wound atlas, and the zero meta below keeps the segment-volume reader off it.
    const atlas = WOUND_VOL ? woundVolumeAtlas().texture : new THREE.Data3DTexture(new Float32Array(8), 2, 2, 2);
    if (!WOUND_VOL) {
      atlas.format = THREE.RedFormat;
      atlas.type = THREE.FloatType;
      atlas.minFilter = atlas.magFilter = THREE.NearestFilter;
      atlas.needsUpdate = true;
    }
    const meta = new THREE.DataTexture(new Float32Array(BONE_SEG_MAX * 4 * 4), BONE_SEG_MAX, 4);
    meta.format = THREE.RGBAFormat;
    meta.type = THREE.FloatType;
    meta.minFilter = meta.magFilter = THREE.NearestFilter;
    meta.needsUpdate = true;
    fallbackSegmentVolume = { atlas, meta };
  }
  return fallbackSegmentVolume;
}
let fallbackLast: { tex: THREE.DataTexture; invVp: ReturnType<typeof uniform>; cfg: ReturnType<typeof uniform> } | null = null;
/** One shared fallback for views without a source: alpha 1 (nothing here),
 *  identity inverse VP, cfg 0 (never fetched). One texture node per material
 *  is built from it, so the shared-texture collapse trap does not apply. */
export function fallbackLastFrame() {
  if (!fallbackLast) {
    const tex = new THREE.DataTexture(new Float32Array([0, 0, 0, 1]), 1, 1, THREE.RGBAFormat, THREE.FloatType);
    tex.needsUpdate = true;
    fallbackLast = { tex, invVp: uniform(new THREE.Matrix4()), cfg: uniform(new THREE.Vector4(0, 0, 0, 0)) };
  }
  return fallbackLast;
}

/**
 * The 1×1 depth-prepass texture views bind when their caller passes no
 * DepthPreSource — same contract as fallbackLevelShadowTexture. The binding
 * must exist (MARCH_BODY declares the input), the fetch never reads it:
 * cfg.x 0 returns before the load. Zero-valued so even a stray read is the
 * "no start" identity rather than garbage.
 */
let fallbackDepthPre: THREE.DataTexture | null = null;
let fallbackDepthPreCfg: { value: THREE.Vector4 } | null = null;
let fallbackProbe: THREE.DataTexture | null = null;
/** One zero probe (3 RGBA texels) so views that never build a grid still
 *  bind a well-formed texture; probeCfg.x = 0 means it is never read. */
export function fallbackProbeTexture() {
  if (!fallbackProbe) {
    const t = new THREE.DataTexture(new Float32Array(12), 3, 1, THREE.RGBAFormat, THREE.FloatType);
    t.needsUpdate = true;
    fallbackProbe = t;
  }
  return fallbackProbe;
}
export function fallbackDepthPreTexture() {
  if (!fallbackDepthPre) {
    const t = new THREE.DataTexture(new Float32Array([0]), 1, 1, THREE.RedFormat, THREE.FloatType);
    t.needsUpdate = true;
    fallbackDepthPre = t;
  }
  return fallbackDepthPre;
}
/** The no-source cfg identity — a shared all-zero vec4 UNIFORM, not a
 *  composed constant node (see createDepthPreUniforms for the JoinNode
 *  trap that forces this shape). */
export function fallbackDepthPreUniform() {
  if (!fallbackDepthPreCfg) fallbackDepthPreCfg = uniform(new THREE.Vector4(0, 0, 0, 0));
  return fallbackDepthPreCfg;
}
