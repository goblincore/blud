// src/lab/sdf-zombie/webgpu/splash/meshes.ts
//
// Allocate crown geometry, shared depth fade, translucent membranes and droplet and mist instancers.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, clamp, float, linearDepth, smoothstep, uniform, uv as surfaceUv, vec3, vec4 } from 'three/tsl';
import { softParticleFade } from '../soft-fade';
import { impactSplashMaxVerticesPerEvent } from './layout';
import { buildWetShade, type ImpactSplashLightRig } from './shading';
import { IMPACT_SPLASH_MAX_DROPLETS, IMPACT_SPLASH_MAX_EVENTS } from './tuning';

export function createSplashMeshes(rig: ImpactSplashLightRig) {
  // SOFT-PARTICLE DEPTH FADE (soft-fade.ts). One uniform for every translucent
  // element of the burst; the helper reads the SCENE depth itself from
  // `viewportLinearDepth`, so the wildfire teardown's `(d - d) / fade = 0`
  // transparent-black trap cannot be reached from here. 0 is inert.
  const uSoftFade = uniform(0);
  const depthFade = softParticleFade(
    linearDepth() as never, uSoftFade as never,
  ) as never;

  const maxVertsPerEvent = impactSplashMaxVerticesPerEvent();
  const maxVerts = maxVertsPerEvent * IMPACT_SPLASH_MAX_EVENTS;
  const maxIndices = maxVertsPerEvent * 6 * IMPACT_SPLASH_MAX_EVENTS;

  const geometry = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3);
  const nrmAttr = new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3);
  const tanAttr = new THREE.BufferAttribute(new Float32Array(maxVerts * 3), 3);
  const uvAttr = new THREE.BufferAttribute(new Float32Array(maxVerts * 2), 2);
  const maskAttr = new THREE.BufferAttribute(new Float32Array(maxVerts), 1);
  const seedAttr = new THREE.BufferAttribute(new Float32Array(maxVerts), 1);
  const disAttr = new THREE.BufferAttribute(new Float32Array(maxVerts), 1);
  const idxAttr = new THREE.BufferAttribute(new Uint32Array(maxIndices), 1);
  for (const a of [posAttr, nrmAttr, tanAttr, uvAttr, maskAttr, seedAttr, disAttr, idxAttr]) {
    a.setUsage(THREE.DynamicDrawUsage);
  }
  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('normal', nrmAttr);
  geometry.setAttribute('splashTangent', tanAttr);
  geometry.setAttribute('splashUv', uvAttr);
  geometry.setAttribute('splashMask', maskAttr);
  geometry.setAttribute('splashSeed', seedAttr);
  geometry.setAttribute('splashDissolve', disAttr);
  geometry.setIndex(idxAttr);
  geometry.setDrawRange(0, 0);
  // The burst is a world-space bounded region; skip per-frame frustum culling
  // so a large translated event can never be culled by a stale bounds sphere.
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

  const uvNode = attribute<'vec2'>('splashUv', 'vec2');
  const maskNode = attribute<'float'>('splashMask', 'float');
  const seedNode = attribute<'float'>('splashSeed', 'float');
  const tanNode = attribute<'vec3'>('splashTangent', 'vec3');
  const disNode = attribute<'float'>('splashDissolve', 'float');

  const sheetShade = buildWetShade(rig, {
    uv: uvNode, mask: maskNode, seed: seedNode, tangent: tanNode,
    dissolve: disNode, microAmount: 1, specScale: 1,
  });
  const sheetMaterial = new MeshBasicNodeMaterial();
  // Colour is vec4(rgb, 1): alpha is NOT smuggled through colorNode.a.
  sheetMaterial.colorNode = vec4(sheetShade.rgb, 1.0) as never;
  // ALPHA goes through the explicit opacityNode; NodeMaterial multiplies it
  // into diffuseColor.a and alpha-tests that value (three r185
  // NodeMaterial.setupDiffuseColor). Opaque cutout: crisp torn edges that
  // write depth, so transparent holes never depth-occlude what is behind.
  sheetMaterial.opacityNode = sheetShade.alpha as never;
  sheetMaterial.alphaTest = 0.5;
  sheetMaterial.side = THREE.DoubleSide;
  sheetMaterial.depthWrite = true;
  sheetMaterial.depthTest = true;
  sheetMaterial.transparent = false;
  sheetMaterial.fog = false;

  // Separate translucent membranes from depth-writing core/ligaments.
  const membraneGeometry = new THREE.BufferGeometry();
  for (const name of Object.keys(geometry.attributes)) {
    membraneGeometry.setAttribute(name, geometry.getAttribute(name));
  }
  const membraneIndex = new THREE.BufferAttribute(new Uint32Array(maxIndices), 1);
  membraneIndex.setUsage(THREE.DynamicDrawUsage);
  membraneGeometry.setIndex(membraneIndex);
  membraneGeometry.setDrawRange(0, 0);
  const membraneMaterial = new MeshBasicNodeMaterial();
  membraneMaterial.colorNode = vec4(sheetShade.rgb, 1) as never;
  // Thin edges transmit more light; thick patches and overlapping layers
  // build density. This is coverage, not simply a paler RGB value.
  const thickness = clamp(maskNode.mul(0.65).add(0.10), 0.15, 0.78);
  membraneMaterial.opacityNode = sheetShade.alpha.mul(thickness)
    .mul(float(1).sub(disNode.mul(0.5)))
    .mul(depthFade) as never;
  membraneMaterial.transparent = true;
  membraneMaterial.depthWrite = false;
  membraneMaterial.depthTest = true;
  membraneMaterial.side = THREE.DoubleSide;
  membraneMaterial.forceSinglePass = true;
  membraneMaterial.fog = false;
  const membranes = new THREE.Mesh(membraneGeometry, membraneMaterial);
  membranes.frustumCulled = false;
  membranes.renderOrder = 2;

  const sheet = new THREE.Mesh(geometry, sheetMaterial);
  sheet.frustumCulled = false;
  sheet.renderOrder = 1;

  // Droplets share the same wet shading family with constants; their normals
  // come from the sphere geometry. The tangent is a constant unit vector and
  // microAmount is 0, so the micro-normal term is exactly zero (no NaN from
  // normalising a zero vector) while the material-space gloss noise still
  // varies per fragment. specScale 0.55: the old droplets read as glossy
  // pills; these are near-round matte-red spray with occasional glints.
  const dropletShade = buildWetShade(rig, {
    uv: float(0.5),
    mask: float(0.75),
    seed: float(0.0),
    tangent: vec3(0, 1, 0),
    dissolve: float(0.0),
    microAmount: 0,
    specScale: 0.55,
  });
  const dropletMaterial = new MeshBasicNodeMaterial();
  dropletMaterial.colorNode = vec4(dropletShade.rgb, 1.0) as never;
  dropletMaterial.opacityNode = float(1.0) as never;
  dropletMaterial.alphaTest = 0.5;
  dropletMaterial.side = THREE.FrontSide;
  dropletMaterial.depthWrite = true;
  dropletMaterial.depthTest = true;
  dropletMaterial.transparent = false;
  dropletMaterial.fog = false;

  const dropletGeom = new THREE.IcosahedronGeometry(1, 1);
  const droplets = new THREE.InstancedMesh(
    dropletGeom, dropletMaterial, IMPACT_SPLASH_MAX_DROPLETS * IMPACT_SPLASH_MAX_EVENTS,
  );
  droplets.frustumCulled = false;
  droplets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  droplets.count = 0;

  // Fine atomized blood: soft coverage around a subset of flying drops.
  const mistMaterial = new MeshBasicNodeMaterial();
  const mistUv = surfaceUv().sub(0.5).mul(2);
  const feather = float(1).sub(smoothstep(0.1, 1.0, mistUv.length()));
  mistMaterial.colorNode = vec3(0.08, 0.001, 0.003) as never;
  mistMaterial.opacityNode = feather.mul(feather).mul(0.10).mul(depthFade) as never;
  mistMaterial.transparent = true;
  mistMaterial.depthWrite = false;
  mistMaterial.depthTest = true;
  mistMaterial.fog = false;
  const mistGeometry = new THREE.PlaneGeometry(1, 1);
  const mist = new THREE.InstancedMesh(mistGeometry, mistMaterial,
    IMPACT_SPLASH_MAX_DROPLETS * IMPACT_SPLASH_MAX_EVENTS);
  mist.frustumCulled = false;
  mist.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mist.count = 0;
  mist.renderOrder = 3;
  sheet.visible = false;
  membranes.visible = false;

  function dispose() {
    geometry.dispose();
    membraneGeometry.dispose();
    membraneMaterial.dispose();
    sheetMaterial.dispose();
    dropletGeom.dispose();
    dropletMaterial.dispose();
    mistGeometry.dispose();
    mistMaterial.dispose();
    mist.dispose();
    droplets.dispose?.();
  }

  return {
    sheet, membranes, droplets, mist, sheetMaterial, depthFade, uSoftFade,
    geometry, membraneGeometry, membraneIndex, maxVerts, maxIndices,
    posAttr, nrmAttr, tanAttr, uvAttr, maskAttr, seedAttr, disAttr, idxAttr, dispose,
  };
}

export type SplashMeshes = ReturnType<typeof createSplashMeshes>;
