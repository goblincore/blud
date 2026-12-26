// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/surfaces.ts
//
// Build the shared forward lighting graph and the closed bone, plate, eye and organ materials.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import {
  attribute, wgslFn, mul, add,
  float, texture, sampler, uniform, vec4,
  vec2, uv, positionGeometry, positionWorld,
  normalGeometry, normalWorld, cameraPosition,
} from 'three/tsl';
import { BONE_HASH_WGSL, BONE_NOISE_WGSL, BONE_SHADE_WGSL, boneInstancerUniforms } from '../../bone-instancer';
import { BODY_LIGHTS } from '../../march/body-lights.wgsl';
import { fallbackLightListNode } from '../../zombie-gpu';
import type { SegmentMeshCache } from '../mesh';
import {
  MESH_BONE_SURFACE_WGSL, MESH_BONE_WET_WGSL, MESH_SKULL_CAVITY_WGSL, MESH_SOCKET_VESSEL_WGSL,
  MESH_TOOTH_ROW_WGSL, MESH_SPEC_SCALE, MESH_FRES_SCALE,
} from '../mesh-appearance';
import { MESH_EYE_EMISSION_WGSL, MESH_EYE_SURFACE_WGSL, MESH_EYE_VESSEL_WGSL } from '../mesh-eyes';
import { ANATOMICAL_SKULL_NORMAL_WGSL, ANATOMICAL_SKULL_SURFACE_WGSL } from '../anatomical-skull.wgsl';
import { SCULPT_PAINT_SHAPE1, SCULPT_PAINT_SHAPE2, SOLDIER_BONE, sculptPaintSources } from '../sculpt-paint';
import {
  MESH_ORGAN_DETAIL_WGSL, MESH_ORGAN_HEIGHT_WGSL, MESH_ORGAN_SHADE_WGSL, MESH_ORGAN_SURFACE_WGSL,
  MESH_ORGAN_WET_WGSL, ORGAN_LOOKS, ORGAN_LOOK_DEFAULT,
} from '../mesh-organ';
import type { SegmentMeshRenderer } from './contract';

const MAX_WOUNDS_TEX = 64;
/** The materials' names, by what each draws: a bone segment (the sculpted skull among them), a plate of the anatomical
 *  skull and a seated eye, closed and as a split head's clipped copies. Diagnostics only: the skullDrawn seam reports
 *  the one an instance's batch is drawn on, and three leaves a material's name out of its pipeline key. */
export const SEGMENT_MATERIALS = {
  bone: 'skeleton-bone', plate: 'skeleton-plate', eye: 'skeleton-eye',
  boneSplit: 'skeleton-bone-split', plateSplit: 'skeleton-plate-split', eyeSplit: 'skeleton-eye-split',
} as const;

export function createSurfaces(cache: SegmentMeshCache, lightList?: unknown) {
  const u = boneInstancerUniforms();
  const woundData = new Float32Array(MAX_WOUNDS_TEX * 4);
  const woundTex = new THREE.DataTexture(woundData, MAX_WOUNDS_TEX, 1, THREE.RGBAFormat, THREE.FloatType);
  woundTex.minFilter = THREE.NearestFilter; woundTex.magFilter = THREE.NearestFilter;
  woundTex.generateMipmaps = false;
  woundTex.needsUpdate = true;

  // Dependency-ordered includes, the bone-instancer idiom. Each function is
  // built with every EARLIER function as an include (transitive include
  // resolution), so the order below is load-bearing: hash -> noise -> tooth
  // row -> skull cavity -> socket vessels -> surface material -> wet gloss ->
  // unchanged forward light compose.
  const fns: ReturnType<typeof wgslFn>[] = [];
  for (const src of [
    BONE_HASH_WGSL, BONE_NOISE_WGSL, MESH_TOOTH_ROW_WGSL, MESH_SKULL_CAVITY_WGSL,
    MESH_SOCKET_VESSEL_WGSL, MESH_BONE_SURFACE_WGSL, MESH_BONE_WET_WGSL, BODY_LIGHTS, BONE_SHADE_WGSL,
  ]) fns.push(wgslFn(src, fns.slice()));
  const [surfaceFn, wetFn, shade] = [fns[5]!, fns[6]!, fns[8]!];
  // THE SECOND PAINT (sculpt-paint.ts), when the cache's recipe asks for it: its own chain on the same hash and
  // noise, in the layout of the sculpt the cache extracts. `tilt` is the shading normal the painted height tilts
  // (xyz) and the pixel's footprint on the surface (w); it takes screen derivatives, so a material that shades inside
  // a branch declares it ahead of the branch. Null: the first paint alone, built below exactly as it always was.
  // With it there are two bone materials, and a character's bones are drawn on its own paint's (sculptPaintOf: the
  // second paint is fitted to some characters' heads and not to others').
  const paint2 = cache.sculpt.paint === 2 ? (() => {
    const chain: ReturnType<typeof wgslFn>[] = fns.slice(0, 2);
    // The three the material calls, found by the name each source declares (the rest are their includes).
    const named = new Map<string, ReturnType<typeof wgslFn>>();
    for (const src of sculptPaintSources(cache.sculpt.shape === 2 ? SCULPT_PAINT_SHAPE2 : SCULPT_PAINT_SHAPE1)) {
      const fn = wgslFn(src, chain.slice());
      chain.push(fn);
      named.set(/\bfn (\w+)/.exec(src)![1]!, fn);
    }
    const [tiltFn, surface2Fn, wet2Fn] = [named.get('sculptPaintNormal')!, named.get('sculptPaintSurface')!, named.get('sculptPaintWet')!];
    // Raw channels, linearized in sculptPaintSurface. Shared by the closed and clipped skulls.
    const tissue = typeof document === 'undefined' ? new THREE.Texture()
      : new THREE.TextureLoader().load('/assets/lab/soldier-tissue.png');
    tissue.wrapS = tissue.wrapT = THREE.MirroredRepeatWrapping;
    const tissueMap = texture(tissue);
    return {
      tissue,
      tilt: () => tiltFn({
        p: positionWorld, pLocal: positionGeometry, n: normalWorld, feature: attribute('meshFeature', 'vec4'),
        tissueTex: tissueMap, tissueSampler: sampler(tissueMap),
      }) as unknown as Node<'vec4'> & { xyz: Node<'vec3'>; w: Node<'float'> },
      surface: (pWorld: unknown, foot: unknown) => surface2Fn({
        pWorld: pWorld as never, pLocal: positionGeometry, localNormal: normalGeometry, feature: attribute('meshFeature', 'vec4'),
        boneColor: u.boneColor, deepColor: u.deepColor, foot: foot as never,
        woundTex: texture(woundTex), woundCount: u.woundCount,
        tissueTex: tissueMap, tissueSampler: sampler(tissueMap),
      }) as unknown as { xyz: unknown; w: unknown },
      wet: (expo: unknown) => wet2Fn({ pLocal: positionGeometry, feature: attribute('meshFeature', 'vec4'), expo: expo as never }),
    };
  })() : null;
  // The owner's 4 list lights, per instance (iLights, an InstancedBufferAttribute on every batch
  // geometry, sized with the batch). The eye material reads it too (it reuses `lit`).
  const picksAttr = attribute('iLights', 'vec4');
  // The owner room's fill factor (Task 11b), per instance beside iLights, grown in step with it.
  const fillAttr = attribute('iFill', 'float');
  const listNode = (lightList ?? fallbackLightListNode()) as never;
  const featureAttr = attribute('meshFeature', 'vec4');
  const surf = surfaceFn({
    pWorld: positionWorld, pLocal: positionGeometry,
    feature: featureAttr,
    boneColor: u.boneColor, deepColor: u.deepColor, look: u.look,
    woundTex: texture(woundTex), woundCount: u.woundCount,
  }) as unknown as { xyz: unknown; w: unknown };
  // Per-fragment gloss from an INDEPENDENT wetness field: dry tissue stays
  // matte, wet patches keep a tight highlight, skull cavities get none. This
  // replaces the old blanket `max(look.z, 0.85)` gloss floor.
  const gloss = wetFn({ pLocal: positionGeometry, feature: featureAttr, expo: surf.w }) as never;
  const meshLook = vec4(
    u.look.x, u.look.y,
    mul(mul(u.look.z, gloss), MESH_SPEC_SCALE),
    mul(mul(u.look.w, gloss), MESH_FRES_SCALE),
  );
  const lightArgs = (surface: unknown, look: unknown, normal: unknown = normalWorld) => ({
    p: positionWorld, n: normal as never, camPos: cameraPosition,
    deepColor: u.deepColor, ambient: u.ambient, look: look as never,
    lightDir: u.lightDir, keyColor: u.keyColor, lightCfg: u.lightCfg,
    spotPos: u.spotPos, spotAxis: u.spotAxis, spotCfg: u.spotCfg, spotCfg2: u.spotCfg2, spotColor: u.spotColor,
    surfaceIn: surface as never,
    picks: picksAttr, lights: listNode, listOn: u.lightListCfg.x, fill: fillAttr,
  });
  const lit = (surface: unknown, look: unknown, normal: unknown = normalWorld) => vec4(shade(lightArgs(surface, look, normal)) as never, 1.0);
  // Preserve the light on bone, but damp the additive rim on dark tissue
  // and inside sockets so a bright muzzle flash cannot fill the hollows.
  const tissueLight = wgslFn(/* wgsl */ `fn tissueLight(light: vec4f, surface: vec4f, feature: vec4f) -> vec4f {
    if (abs(feature.w - ${SOLDIER_BONE}) < 0.01) { return vec4f(light.rgb * vec3f(0.70, 0.75, 0.75), light.a); }
    if (feature.w < 1.5) { return light; }
    let raw = smoothstep(0.28, 0.80, 1.0 - max(surface.g, surface.b) / max(surface.r, 0.001));
    let occlusion = mix(0.20, 1.0, smoothstep(0.012, 0.10, surface.r));
    let tint = mix(vec3f(0.84), vec3f(0.70, 0.39, 0.38), raw);
    return vec4f(light.rgb * tint * occlusion, light.a);
  }`);
  const litSculpt = (surface: unknown, look: unknown, normal: unknown) => tissueLight({
    light: lit(surface, look, normal), surface: surface as never, feature: featureAttr,
  }) as unknown as Node<'vec4'>;
  const material = new MeshBasicNodeMaterial();
  material.name = SEGMENT_MATERIALS.bone;
  material.colorNode = lit(surf, meshLook);
  material.userData.sculptPaint = 1;
  // The second paint's bone material: the same name (it draws a bone segment), its own colour.
  let material2: MeshBasicNodeMaterial | null = null;
  if (paint2) {
    const tilt = paint2.tilt();
    const painted = paint2.surface(positionWorld, tilt.w);
    const wet = paint2.wet(painted.w) as never;
    material2 = new MeshBasicNodeMaterial();
    material2.name = SEGMENT_MATERIALS.bone;
    material2.colorNode = litSculpt(painted, vec4(u.look.x, u.look.y, mul(mul(u.look.z, wet), MESH_SPEC_SCALE), mul(mul(u.look.w, wet), MESH_FRES_SCALE)), tilt.xyz);
    material2.userData.sculptPaint = 2;
    material2.depthWrite = true;
    material2.depthTest = true;
    material2.side = THREE.FrontSide;
  }
  // The anatomical plates' shading, in parts, for the closed material here and the split one in materials.ts: the surface with
  // its craters read at `pWorld`, the atlas sample, the normal that sample tilts (from the fragment's own world
  // position and normal), and the look. One for each skull asset the page draws (the human skull's, the imp's own),
  // by the asset's name, which each fitted geometry carries (userData.skullAsset): each samples its own kit's atlas.
  type PlateShade = { surface(pWorld: unknown, hollow: unknown): unknown; texel(): Node<'vec3'>; hollow(): Node<'float'>; normal(texel: unknown): Node<'vec3'>; look: unknown };
  const plates = new Map<string, PlateShade>();
  const skullMaterials = new Map<string, MeshBasicNodeMaterial>();
  if (cache.skullKits.length > 0) {
    const sf = wgslFn(ANATOMICAL_SKULL_SURFACE_WGSL, fns.slice(0,2));
    const nf = wgslFn(ANATOMICAL_SKULL_NORMAL_WGSL);
    for (const kit of cache.skullKits) {
      if (plates.has(kit.asset.name)) continue;
      const plate: PlateShade = {
        surface: (pWorld, hollow) => sf({pWorld:pWorld as never,pLocal:positionGeometry,boneColor:u.boneColor,deepColor:u.deepColor,
          woundTex:texture(woundTex),woundCount:u.woundCount,hollow:hollow as never,grime:float(kit.asset.grime ?? 0)}),
        texel: () => texture(kit.normalMap).xyz as unknown as Node<'vec3'>,
        // The atlas's alpha: the baked hollows (1 where it has none), which a dirty skull darkens.
        hollow: () => texture(kit.normalMap).w as unknown as Node<'float'>,
        normal: texel => nf({p:positionWorld,n:normalWorld,uv:uv(),texel:texel as never,
          normalScale:vec2(kit.normalScale.x,kit.normalScale.y)}) as unknown as Node<'vec3'>,
        look: vec4(u.look.x,u.look.y,mul(u.look.z,0.12),mul(u.look.w,0.10)),
      };
      plates.set(kit.asset.name, plate);
      const skullMaterial = new MeshBasicNodeMaterial();
      skullMaterial.name = SEGMENT_MATERIALS.plate;
      skullMaterial.colorNode = lit(plate.surface(positionWorld,plate.hollow()),plate.look,plate.normal(plate.texel()));
      skullMaterial.depthTest = true; skullMaterial.depthWrite = true;
      skullMaterial.side = THREE.DoubleSide;
      skullMaterials.set(kit.asset.name, skullMaterial);
    }
  }
  /** The closed plate material of a fitted skull's geometry (its asset's); undefined for any other geometry. */
  const skullMaterialOf = (geometry: THREE.BufferGeometry) => skullMaterials.get(geometry.userData.skullAsset as string);
  // Eye shader chain: hash -> noise -> sclera vessels -> surface -> emission.
  // Reuse identical TSL nodes: shade already includes these dependencies.
  // Recreating them emits duplicate WGSL declarations in the eye pipeline.
  const eyeFns: ReturnType<typeof wgslFn>[] = fns.slice(0, 2);
  for (const src of [
    MESH_EYE_VESSEL_WGSL, MESH_EYE_SURFACE_WGSL, MESH_EYE_EMISSION_WGSL,
  ]) eyeFns.push(wgslFn(src, eyeFns.slice()));
  const [eyeSurfaceFn, eyeEmissionFn] = [eyeFns[3]!, eyeFns[4]!];
  const eyeMaterial = new MeshBasicNodeMaterial();
  eyeMaterial.name = SEGMENT_MATERIALS.eye;
  const eyeArgs = { p: positionGeometry, redEye: attribute('iEyeGlow', 'float') };
  const eyeSurface = eyeSurfaceFn(eyeArgs);
  const eyeEmission = eyeEmissionFn(eyeArgs) as unknown as { xyz: Node<'vec3'> };
  // Eyes keep the previous uniform look path exactly (u.look === the old
  // wetLook under defaults); the eye material never reads meshFeature. The
  // per-owner red glow is added AFTER the light compose: a
  // per-eye emissive term, not a scene light, and it never reaches the bone
  // material or the shared light uniforms.
  const eyeShaded = lit(eyeSurface, u.look) as unknown as { xyz: Node<'vec3'> };
  eyeMaterial.colorNode = vec4(add(eyeShaded.xyz, eyeEmission.xyz), 1.0);
  eyeMaterial.depthTest = true;
  eyeMaterial.depthWrite = true;
  // THE ORGAN MATERIAL (organs as mesh; mesh-organ.ts). Its surface and gloss are their own WGSL on the SAME hash and
  // noise nodes (a second copy would declare them twice in one pipeline, as the eye chain notes); the light compose is
  // the bone's with the cavity's occlusion on every light but the beam (meshOrganShade, built on the same body-lights
  // and boneShade nodes). No meshFeature, no split: an organ is one closed wet surface in its segment's frame.
  // Its one attribute of its own is `organTube` (mesh-organ-tubes.ts): where the vertex is on its tube, and its
  // crease shade. The detail normal (haustra, wrinkles) is a height over that, per pixel (meshOrganDetail).
  const organLook = {
    tint: uniform(new THREE.Vector4(0.72, 0.32, 0.30, 1)),
    cfg: uniform(new THREE.Vector4(...ORGAN_LOOKS[ORGAN_LOOK_DEFAULT].cfg)),
    gloss: uniform(new THREE.Vector4(...ORGAN_LOOKS[ORGAN_LOOK_DEFAULT].gloss)),
    occ: uniform(new THREE.Vector4(...ORGAN_LOOKS[ORGAN_LOOK_DEFAULT].occ)),
    detail: uniform(new THREE.Vector4(...ORGAN_LOOKS[ORGAN_LOOK_DEFAULT].detail)),
    relief: uniform(new THREE.Vector4(...ORGAN_LOOKS[ORGAN_LOOK_DEFAULT].relief)),
  };
  const organShade = wgslFn(MESH_ORGAN_SHADE_WGSL, fns.slice());
  const organSurfaceFn = wgslFn(MESH_ORGAN_SURFACE_WGSL, fns.slice(0, 2));
  const organWetFn = wgslFn(MESH_ORGAN_WET_WGSL, fns.slice(0, 2));
  const organHeightFn = wgslFn(MESH_ORGAN_HEIGHT_WGSL, fns.slice(0, 2));
  const organDetailFn = wgslFn(MESH_ORGAN_DETAIL_WGSL, [...fns.slice(0, 2), organHeightFn]);
  const organDetail = organDetailFn({
    n: normalWorld, pWorld: positionWorld, tube: attribute('organTube', 'vec4'), detail: organLook.detail,
    relief: organLook.relief,
  }) as unknown as { xyz: Node<'vec3'>; w: Node<'float'> };
  const organSurf = organSurfaceFn({
    pWorld: positionWorld, pLocal: positionGeometry, tint: organLook.tint, deepColor: u.deepColor, cfg: organLook.cfg,
    woundTex: texture(woundTex), woundCount: u.woundCount,
  });
  const organGloss = organWetFn({ pLocal: positionGeometry, lo: organLook.gloss.z }) as never;
  const organMaterial = new MeshBasicNodeMaterial();
  organMaterial.colorNode = vec4(organShade({
    ...lightArgs(organSurf, vec4(
      u.look.x, u.look.y,
      mul(mul(u.look.z, organGloss), organLook.gloss.x),
      mul(mul(u.look.w, organGloss), organLook.gloss.y),
    )),
    n: organDetail.xyz, occ: organLook.occ, gloss: organLook.gloss, cav: organDetail.w,
  }) as never, 1.0);
  organMaterial.depthTest = true;
  organMaterial.depthWrite = true;
  organMaterial.side = THREE.FrontSide;
  material.depthWrite = true;
  material.depthTest = true;
  material.side = THREE.FrontSide;
  return {
    u, woundTex, fns, surfaceFn, wetFn, paint2, featureAttr, lit, litSculpt, plates, eyeSurface, eyeEmission,
    material, material2, skullMaterials, skullMaterialOf, eyeMaterial, organMaterial, organLook,
    controls: {
      setWounds(wounds) {
        const n = Math.min(wounds.length, MAX_WOUNDS_TEX);
        for (let i = 0; i < n; i++) {
          const w = wounds[i]!;
          woundData.set([w.pos[0], w.pos[1], w.pos[2], w.radius], i * 4);
        }
        u.woundCount.value = n;
        woundTex.needsUpdate = true;
      },
      exposureRows() {
        const out: number[][] = [];
        for (let i = 0; i < u.woundCount.value; i++) out.push(Array.from(woundData.subarray(i * 4, i * 4 + 4)));
        return out;
      },
      setOrganLook(look) {
        const set = typeof look === 'string' ? ORGAN_LOOKS[look] : look;
        const cfg = set?.cfg, gloss = set?.gloss, occ = set?.occ, detail = set?.detail, relief = set?.relief;
        if (cfg) organLook.cfg.value.set(cfg[0], cfg[1], cfg[2], cfg[3]);
        if (gloss) organLook.gloss.value.set(gloss[0], gloss[1], gloss[2], gloss[3]);
        if (occ) organLook.occ.value.set(occ[0], occ[1], occ[2], occ[3]);
        if (detail) organLook.detail.value.set(detail[0], detail[1], detail[2], detail[3]);
        if (relief) organLook.relief.value.set(relief[0], relief[1], relief[2], relief[3]);
        const c = organLook.cfg.value, g = organLook.gloss.value, o = organLook.occ.value, d = organLook.detail.value, r = organLook.relief.value;
        return {
          cfg: [c.x, c.y, c.z, c.w], gloss: [g.x, g.y, g.z, g.w], occ: [o.x, o.y, o.z, o.w],
          detail: [d.x, d.y, d.z, d.w], relief: [r.x, r.y, r.z, r.w],
        };
      },
    } satisfies Pick<SegmentMeshRenderer, 'setWounds' | 'exposureRows' | 'setOrganLook'>,
  };
}
