// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/materials.ts
//
// Build the split head materials, select the paint for each geometry and dispose the shared graphs.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import {
  attribute, wgslFn, mul, add,
  mix, float, texture, uniform,
  vec4, positionGeometry, positionWorld, normalWorld,
  frontFacing, Fn, If,
} from 'three/tsl';
import type { SegmentMeshCache } from '../mesh';
import { MESH_SPEC_SCALE, MESH_FRES_SCALE, MESH_GLOSS_WET } from '../mesh-appearance';
import { HEAD_SPLIT, type SkullFollow } from '../../../head-split';
import {
  MESH_SPLIT_CLIP_WGSL, MESH_SPLIT_CUT_BONE_WGSL, MESH_SPLIT_FRACTURE_WGSL, MESH_SPLIT_INSIDE_WGSL,
  MESH_SPLIT_JAG_WGSL,
} from '../mesh-split';
import { useSegmentInstance } from '../segment-instance';
import { createSurfaces, SEGMENT_MATERIALS } from './surfaces';

export function createMaterials(cache: SegmentMeshCache, lightList?: unknown) {
  const {
    u, woundTex, fns, surfaceFn, wetFn, paint2, featureAttr, lit, litSculpt, plates, eyeSurface, eyeEmission,
    material, material2, skullMaterials, skullMaterialOf, eyeMaterial, organMaterial, organLook, controls,
  } = createSurfaces(cache, lightList);
  // THE SPLIT COPIES' MATERIALS. The clip takes the fragment back to the un-turned point q and
  // answers whether this copy's piece owns it; craters and bone exposure are stored on the closed head, so the
  // surface reads q where the closed material reads positionWorld. Lighting stays at the turned place. Two-sided: a
  // clipped shell shows its inside, and a back face is the bone's inner wall (three flips normalWorld there).
  const splitLook = {
    follow: null as SkullFollow | null,
    jag: uniform(new THREE.Vector4(HEAD_SPLIT.skull.jag.zigAmp, HEAD_SPLIT.skull.jag.zigLen, HEAD_SPLIT.skull.jag.chipAmp, HEAD_SPLIT.skull.jag.chipLen)),
    jagShape: uniform(new THREE.Vector4(HEAD_SPLIT.skull.jag.wobble, HEAD_SPLIT.skull.jag.wobbleAlong, HEAD_SPLIT.skull.jag.wobbleUp, HEAD_SPLIT.skull.jag.upFreq)),
    inside: uniform(new THREE.Color(...HEAD_SPLIT.skull.inside)),
    rim: uniform(new THREE.Vector4(...HEAD_SPLIT.skull.rim.color, HEAD_SPLIT.skull.rim.width)),
  };
  const jagFn = wgslFn(MESH_SPLIT_JAG_WGSL, fns.slice(0, 2));
  const clipFn = wgslFn(MESH_SPLIT_CLIP_WGSL, [...fns.slice(0, 2), jagFn]);
  const insideFn = wgslFn(MESH_SPLIT_INSIDE_WGSL);
  const record = {
    sn: attribute('iSplitN', 'vec4'), sh: attribute('iSplitH', 'vec4'), sa: attribute('iSplitA', 'vec4'),
    sk: attribute('iSplitK', 'vec4'), jag: splitLook.jag, shape: splitLook.jagShape,
  };
  const clip = clipFn({ pWorld: positionWorld, ...record }) as unknown as { xyz: Node<'vec3'>; w: Node<'float'> };
  const front = float(frontFacing);
  const splitSided = (m: MeshBasicNodeMaterial) => {
    m.maskNode = clip.w.greaterThanEqual(0.0);
    m.side = THREE.DoubleSide;
    m.depthTest = true;
    m.depthWrite = true;
  };
  const splitSurf = surfaceFn({
    pWorld: clip.xyz, pLocal: positionGeometry,
    feature: featureAttr,
    boneColor: u.boneColor, deepColor: u.deepColor, look: u.look,
    woundTex: texture(woundTex), woundCount: u.woundCount,
  }) as unknown as { xyz: unknown; w: unknown };
  const innerWall = (surface: unknown) => insideFn({ surface: surface as never, front, inside: splitLook.inside, keep: clip.w, rim: splitLook.rim });
  // The inner wall is wet all over, with no grazing sheen (it is a hollow); the outside keeps its patchy gloss.
  const splitGloss = mix(float(MESH_GLOSS_WET), wetFn({ pLocal: positionGeometry, feature: featureAttr, expo: splitSurf.w }) as never, front);
  // A clipped fragment is discarded by the mask, but a discard does not end the shader: the colour is behind a real
  // branch on the same test, so what the copy does not own skips the surface and the lighting. (Legal in a branch:
  // the surface reads its craters with textureLoad, and nothing in the chain takes a derivative.)
  // A colour that does take a derivative, or samples a texture, may not do it there: WGSL allows both only in uniform
  // control flow, and the branch is on a varying. It takes them in `ahead`, which runs before the branch and hands
  // its values to `colour`. Each must be declared there with .toVar(): a node that is not is written into the shader
  // where it is first read, which is inside the branch.
  const kept = <T = undefined>(colour: (ahead: T) => unknown, ahead?: () => T) => Fn(() => {
    const before = ahead?.() as T;
    const out = vec4(0.0, 0.0, 0.0, 1.0).toVar();
    If(clip.w.greaterThanEqual(0.0), () => { out.assign(colour(before) as never); });
    return out;
  })() as never;
  const splitMaterial = new MeshBasicNodeMaterial();
  splitMaterial.name = SEGMENT_MATERIALS.boneSplit;
  splitMaterial.colorNode = kept(() => lit(
    innerWall(splitSurf),
    vec4(u.look.x, u.look.y, mul(mul(u.look.z, splitGloss), MESH_SPEC_SCALE), mul(mul(mul(u.look.w, splitGloss), MESH_FRES_SCALE), front)),
  ));
  splitMaterial.userData.sculptPaint = 1;
  let splitMaterial2: MeshBasicNodeMaterial | null = null;
  if (paint2) {
    // The second paint's split copies: the same wall inside; outside, the painted surface read at the un-turned
    // point, under the tilted normal. The tilt's derivatives are taken ahead of the branch.
    splitMaterial2 = new MeshBasicNodeMaterial();
    splitMaterial2.name = SEGMENT_MATERIALS.boneSplit;
    splitMaterial2.userData.sculptPaint = 2;
    splitMaterial2.colorNode = kept(
      tilt => {
        const painted = paint2.surface(clip.xyz, tilt.w);
        const gloss2 = mix(float(MESH_GLOSS_WET), paint2.wet(painted.w) as never, front);
        return litSculpt(
          innerWall(painted),
          vec4(u.look.x, u.look.y, mul(mul(u.look.z, gloss2), MESH_SPEC_SCALE), mul(mul(mul(u.look.w, gloss2), MESH_FRES_SCALE), front)),
          mix(normalWorld, tilt.xyz, front),
        );
      },
      () => paint2.tilt().toVar() as unknown as ReturnType<typeof paint2.tilt>,
    );
    splitSided(splitMaterial2);
  }
  splitSided(splitMaterial);
  /** The bone materials a segment geometry is drawn on, closed and split: its character's paint's (prepareGeometry
   *  writes the paint on the geometry; a split twin and a fragment carry their base's). */
  const boneMaterialOf = (geometry: THREE.BufferGeometry) => (geometry.userData.sculptPaint === 2 && material2 ? material2 : material);
  const boneSplitMaterialOf = (geometry: THREE.BufferGeometry) => (geometry.userData.sculptPaint === 2 && splitMaterial2 ? splitMaterial2 : splitMaterial);
  // A split eye: the eye's own surface outside, the same wall inside, and no glow from the back.
  const eyeSplitMaterial = new MeshBasicNodeMaterial();
  eyeSplitMaterial.name = SEGMENT_MATERIALS.eyeSplit;
  eyeSplitMaterial.colorNode = kept(() => {
    const shaded = lit(innerWall(eyeSurface), u.look) as unknown as { xyz: Node<'vec3'> };
    return vec4(add(shaded.xyz, mul(eyeEmission.xyz, front)), 1.0);
  });
  splitSided(eyeSplitMaterial);
  // A split anatomical plate. It is two-sided closed as well, its inside real geometry, so nothing of it is a wall:
  // both faces keep the plate's surface (its craters read at q, as the sculpt's are) and the closed plate's look, and
  // go to cut bone within the rim's width of the fracture. That is the fracture's own distance, not the clip's: the
  // clip's is to the copy's nearest edge, and on a plate's outside the hinge plane and the hold ball, where a half
  // meets the rest of the same bone, would be painted broken too. The normal is the closed material's own, from the
  // turned copy's position and normal (the instance matrix carries the turn): on a back face three hands it the
  // vertex normal turned to face the eye, and the atlas's tilt turns with it, so the inside of a plate is lit as a
  // surface facing the eye, split or closed.
  const skullSplitMaterials = new Map<string, MeshBasicNodeMaterial>();
  const cutBoneFn = plates.size > 0 ? wgslFn(MESH_SPLIT_CUT_BONE_WGSL) : null;
  const fractureFn = plates.size > 0 ? wgslFn(MESH_SPLIT_FRACTURE_WGSL, [...fns.slice(0, 2), jagFn]) : null;
  for (const [name, parts] of plates) {
    const skullSplitMaterial = new MeshBasicNodeMaterial();
    skullSplitMaterial.name = SEGMENT_MATERIALS.plateSplit;
    skullSplitMaterial.colorNode = kept(
      ({ normal, hollow }) => lit(cutBoneFn!({
        surface: parts.surface(clip.xyz, hollow) as never, keep: fractureFn!({ q: clip.xyz, ...record }) as never, rim: splitLook.rim,
      }), parts.look, normal),
      // The atlas is sampled (its normal and its hollows) and the normal takes dpdx / dpdy: all ahead of the branch.
      () => ({ normal: parts.normal(parts.texel().toVar()).toVar(), hollow: parts.hollow().toVar() }),
    );
    splitSided(skullSplitMaterial);
    skullSplitMaterials.set(name, skullSplitMaterial);
  }
  // Every segment material is drawn instanced by the named instance-matrix attributes (segment-instance.ts): one node
  // build, one module per stage and one pipeline per material, not one per batch.
  for (const m of [material, material2, ...skullMaterials.values(), eyeMaterial, organMaterial, splitMaterial, splitMaterial2, ...skullSplitMaterials.values(), eyeSplitMaterial]) {
    if (m) useSegmentInstance(m);
  }

  return {
    uniforms: u, splitLook, organLook, controls,
    skullMaterialOf, boneMaterialOf, boneSplitMaterialOf, eyeMaterial,
    forBatch(geometry: THREE.BufferGeometry, eye: boolean, split: boolean, organ: boolean) {
      const anatomical = !eye && !!geometry.userData.anatomicalSkull;
      const closed = eye ? eyeMaterial : anatomical ? skullMaterialOf(geometry)! : boneMaterialOf(geometry);
      const open = eye ? eyeSplitMaterial : anatomical ? skullSplitMaterials.get(geometry.userData.skullAsset as string)! : boneSplitMaterialOf(geometry);
      return organ ? organMaterial : split ? open : closed;
    },
    dispose() {
      material.dispose();
      material2?.dispose();
      for (const m of skullMaterials.values()) m.dispose();
      eyeMaterial.dispose();
      organMaterial.dispose();
      splitMaterial.dispose();
      splitMaterial2?.dispose();
      for (const m of skullSplitMaterials.values()) m.dispose();
      eyeSplitMaterial.dispose();
      paint2?.tissue.dispose();
      woundTex.dispose();
    },
  };
}

export type Materials = ReturnType<typeof createMaterials>;
