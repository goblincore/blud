// src/lab/sdf-zombie/webgpu/blood-sheet-view.ts
//
// Draws baked blood sheets: loads the flipbook atlases and renders blood-sheet-cards.ts's card list as lit instanced quads.
//
// The logic is in ../blood-sheet-cards.ts (which cards, where, which frames) and the look is in
// blood-sheet.wgsl.ts (bloodSheetShade). This file only binds them: per-card instance attributes, two atlas
// textures, the splash layer's light rig. Until the atlases have loaded it draws nothing.
//
// Everything the shader is given is WORLD space: the card axes, the rig's light direction (the sprite cards
// in impact-splash-sprites.ts rotate the same uniform into view space themselves) and the view direction.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, cameraPosition, mix, positionWorld, texture, uv, vec2, vec3, vec4, wgslFn } from 'three/tsl';
import {
  BLOOD_SHEET_MAX_CARDS, buildBloodSheetCards, parseBloodSheetMeta, parseBloodSheetShed, sheetCellUv,
  type BloodSheetEventIn, type BloodSheetMeta, type BloodSheetShed,
} from '../blood-sheet-cards';
import { BLOOD_SHEET_NO_FLOOR } from '../blood-sheet-shade';
import { BLOOD_SHEET_FLOOR_FADE_WGSL, BLOOD_SHEET_SHADE_WGSL } from './blood-sheet.wgsl';
import type { ImpactSplashLightRig } from './impact-splash';

export interface LoadedBloodSheets {
  side: { tex: THREE.Texture; meta: BloodSheetMeta };
  front: { tex: THREE.Texture; meta: BloodSheetMeta };
}
export type BloodSheetLoader = (burst?: string) => Promise<LoadedBloodSheets>;

/** The bursts the game picks between per hit (scripts/blood-sheet-bake.py RECIPES): the authored one and three
 *  seeded variants of it. Each is two atlases and a shed file in public/assets/lab/blood-sheets. */
export const BLOOD_SHEET_BURSTS: readonly string[] = ['impact', 'impact-b', 'impact-c', 'impact-d'];

/** The default loader: one burst's two atlases and sidecars from public/assets/lab/blood-sheets. */
export function loadBloodSheets(burst = 'impact', base = '/assets/lab/blood-sheets'): Promise<LoadedBloodSheets> {
  const one = async (view: 'side' | 'front') => {
    const res = await fetch(`${base}/${burst}-${view}.json`);
    if (!res.ok) throw new Error(`blood sheet sidecar ${burst}-${view}: HTTP ${res.status}`);
    const meta = parseBloodSheetMeta(await res.json());
    if (meta.view !== view) throw new Error(`blood sheet sidecar ${burst}-${view}: is the ${meta.view} view`);
    const png = await fetch(`${base}/${burst}-${view}.png`);
    if (!png.ok) throw new Error(`blood sheet atlas ${burst}-${view}: HTTP ${png.status}`);
    // DATA, not colour, and RGB must survive where coverage is low or zero (RG is the normal, 128 = 0, even
    // where A is 0). So the decode is asked for straight alpha and no colour conversion explicitly: a
    // premultiplied decode zeroes RG at A = 0 and quantises it at low A, which a bilinear sample at the
    // sheet's rim turns into a false one-sided fringe. An <img> upload leaves that to the browser (Chrome
    // 158 keeps the bytes, measured; nothing promises it).
    const bitmap = await createImageBitmap(await png.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const tex = new THREE.Texture(bitmap);
    // No sRGB decode (body-normal-load.ts does the same). flipY stays at its default (true), which
    // sheetCellUv assumes: the WebGPU backend flips an ImageBitmap on upload exactly as it flips an <img>
    // (the bitmap itself is decoded unflipped; three's "flipY is ignored for bitmaps" note is the WebGL one).
    tex.colorSpace = THREE.NoColorSpace;
    tex.premultiplyAlpha = false;
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false; tex.needsUpdate = true;
    tex.addEventListener('dispose', () => bitmap.close());
    return { tex, meta };
  };
  // Settle both before deciding, so an atlas that loaded is disposed when its sibling failed.
  return Promise.allSettled([one('side'), one('front')]).then(([side, front]) => {
    if (side.status === 'fulfilled' && front.status === 'fulfilled') return { side: side.value, front: front.value };
    for (const r of [side, front]) if (r.status === 'fulfilled') r.value.tex.dispose();
    throw (side.status === 'rejected' ? side : front as PromiseRejectedResult).reason;
  });
}

export type BloodSheetShedLoader = (burst?: string) => Promise<BloodSheetShed>;

/** The default shed loader: the paths of one burst's pieces, written by the bake beside its atlases. */
export async function loadBloodSheetShed(burst = 'impact', base = '/assets/lab/blood-sheets'): Promise<BloodSheetShed> {
  const res = await fetch(`${base}/${burst}-shed.json`);
  if (!res.ok) throw new Error(`blood sheet shed ${burst}: HTTP ${res.status}`);
  return parseBloodSheetShed(await res.json());
}

export interface BloodSheetView {
  readonly object: THREE.Object3D;
  /** True once the atlases are in; false while loading or if loading failed. */
  readonly ready: boolean;
  /** True once the load has failed (logged once). It is not retried: the view then draws nothing for good. */
  readonly failed: boolean;
  /** The side atlas's sidecar once loaded (the landings are sized by it), else null. */
  readonly sideMeta: BloodSheetMeta | null;
  /** Cards drawn by the last sync. */
  readonly cardCount: number;
  /** `camSlide`: buildBloodSheetCards' camera slide in metres (absent: its tuned default, 0: off). */
  sync(events: readonly BloodSheetEventIn[], camera: THREE.Camera, opts?: { camSlide?: number }): void;
  dispose(): void;
}

/**
 * `softFade` is the splash layer's shared soft-particle node (soft-fade.ts's softParticleFade of the
 * fragment's own linearDepth()), or nothing for no fade. It is built by the layer, never here, so the
 * scene-depth side stays in the one place that header describes.
 */
export function createBloodSheetView(
  rig: ImpactSplashLightRig, softFade?: unknown, load: BloodSheetLoader = () => loadBloodSheets(),
): BloodSheetView {
  // Zero coverage, flat normal: what the material samples until the atlases arrive (and mesh.count is 0 then).
  const blank = () => {
    const t = new THREE.DataTexture(new Uint8Array([128, 128, 0, 0]), 1, 1);
    t.colorSpace = THREE.NoColorSpace;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  };
  const blankSide = blank(), blankFront = blank();
  let loaded: LoadedBloodSheets | null = null;

  const N = BLOOD_SHEET_MAX_CARDS;
  const geometry = new THREE.PlaneGeometry(1, 1);
  const inst = (name: string, size: number) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(N * size), size);
    a.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  const aCell0 = inst('sheetCell0', 4);     // u0, v0, u1, v1 of frame0
  const aCell1 = inst('sheetCell1', 4);     // ... of frame1
  const aMix = inst('sheetMix', 4);         // blend, view, opacity, mirrorSign
  // xyz: the card's UNMIRRORED world right (the WGSL contract). w: the event's floor height, or
  // BLOOD_SHEET_NO_FLOOR. It rides here because a ninth vertex buffer is over WebGPU's limit of eight.
  const aRight = inst('sheetRight', 4);
  const aUp = inst('sheetUp', 3);

  /* eslint-disable @typescript-eslint/no-explicit-any */
  const cell0 = attribute('sheetCell0', 'vec4') as any;
  const cell1 = attribute('sheetCell1', 'vec4') as any;
  const mx = attribute('sheetMix', 'vec4') as any;
  const quadUv = uv() as any;
  // A mirrored card (mirrorSign -1) reads the cell right to left: u about the cell's middle, times the sign.
  const u = quadUv.x.sub(0.5).mul(mx.w).add(0.5);
  const inCell = (c: any) => vec2(mix(c.x, c.z, u), mix(c.y, c.w, quadUv.y));
  // Two samples of each atlas (the two frames being blended); all four nodes get the real texture on load.
  const sideTex0 = texture(blankSide, inCell(cell0)) as any;
  const sideTex1 = texture(blankSide, inCell(cell1)) as any;
  const frontTex0 = texture(blankFront, inCell(cell0)) as any;
  const frontTex1 = texture(blankFront, inCell(cell1)) as any;
  const texel = mix(mix(sideTex0, sideTex1, mx.x), mix(frontTex0, frontTex1, mx.x), mx.y);
  const shade = wgslFn(BLOOD_SHEET_SHADE_WGSL);
  const rigNodes = rig as unknown as { lightDir: any; keyColor: any; lightCfg: any };
  const shaded = shade({
    texel, mirrorSign: mx.w,
    right: (attribute('sheetRight', 'vec4') as any).xyz, up: attribute('sheetUp', 'vec3'),
    // unnormalized on purpose: bloodSheetShade normalizes its own vectors
    lightDir: vec3(rigNodes.lightDir), viewDir: (cameraPosition as any).sub(positionWorld),
    keyColor: vec3(rigNodes.keyColor), keyStrength: rigNodes.lightCfg.x,
  }) as any;
  // The liquid of a sheet falling onto a floor fades out over the last few centimetres above it.
  const floorFade = wgslFn(BLOOD_SHEET_FLOOR_FADE_WGSL)({ worldY: (positionWorld as any).y, floorY: (attribute('sheetRight', 'vec4') as any).w }) as any;
  const coverage = shaded.w.mul(mx.z).mul(floorFade);
  const alpha = softFade ? coverage.mul(softFade as any) : coverage;
  /* eslint-enable @typescript-eslint/no-explicit-any */

  const material = new MeshBasicNodeMaterial();
  material.colorNode = vec4(shaded.xyz, alpha) as never;      // alpha in colorNode.w (WebGPU rule)
  material.transparent = true; material.depthWrite = false; material.depthTest = true;
  material.side = THREE.DoubleSide; material.forceSinglePass = true; material.fog = false;

  const mesh = new THREE.InstancedMesh(geometry, material, N);
  mesh.frustumCulled = false; mesh.count = 0; mesh.renderOrder = 2;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  let disposed = false;
  let failed = false;
  // A loader that throws before returning its promise is a failed load like any other.
  let loading: Promise<LoadedBloodSheets>;
  try { loading = Promise.resolve(load()); } catch (err) { loading = Promise.reject(err); }
  loading.then((l) => {
    if (disposed) { l.side.tex.dispose(); l.front.tex.dispose(); return; }
    loaded = l;
    sideTex0.value = l.side.tex; sideTex1.value = l.side.tex;
    frontTex0.value = l.front.tex; frontTex1.value = l.front.tex;
    material.needsUpdate = true;
  }).catch((err: unknown) => {
    failed = true;
    console.error('blood sheets: atlases failed to load; drawing none', err);
  });

  const m = new THREE.Matrix4();
  const vr = new THREE.Vector3(), vu = new THREE.Vector3(), vf = new THREE.Vector3();
  const camRight = new THREE.Vector3(), camUp = new THREE.Vector3(), camFwd = new THREE.Vector3();
  const camPos = new THREE.Vector3();
  let count = 0;

  return {
    object: mesh,
    get ready() { return loaded !== null; },
    get failed() { return failed; },
    get sideMeta() { return loaded?.side.meta ?? null; },
    get cardCount() { return count; },
    sync(events, camera, opts = {}) {
      if (!loaded) { mesh.count = 0; count = 0; return; }
      // World pose, as the sprite cards read it (matrixWorld is current by the time the layer syncs).
      camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      const cards = buildBloodSheetCards(events,
        { position: [camPos.x, camPos.y, camPos.z], right: [camRight.x, camRight.y, camRight.z], up: [camUp.x, camUp.y, camUp.z] },
        { side: loaded.side.meta, front: loaded.front.meta }, opts);
      count = Math.min(N, cards.length);
      for (let i = 0; i < count; i++) {
        const c = cards[i]!;
        const meta = c.view === 0 ? loaded.side.meta : loaded.front.meta;
        // The quad's x and y edges are the card's axes at its size; a mirrored card keeps the same matrix.
        vr.set(c.right[0], c.right[1], c.right[2]); vu.set(c.up[0], c.up[1], c.up[2]);
        vf.crossVectors(vr, vu);
        m.makeBasis(vr.multiplyScalar(c.size), vu.multiplyScalar(c.size * (c.stretch ?? 1)), vf);
        m.setPosition(c.center[0], c.center[1], c.center[2]);
        mesh.setMatrixAt(i, m);
        const a = sheetCellUv(c.frame0, meta), b = sheetCellUv(c.frame1, meta);
        aCell0.setXYZW(i, a.u0, a.v0, a.u1, a.v1);
        aCell1.setXYZW(i, b.u0, b.v0, b.u1, b.v1);
        aMix.setXYZW(i, c.blend, c.view, c.opacity, c.mirror ? -1 : 1);
        aRight.setXYZW(i, c.right[0], c.right[1], c.right[2], c.floorY ?? BLOOD_SHEET_NO_FLOOR);
        aUp.setXYZ(i, c.up[0], c.up[1], c.up[2]);
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      aCell0.needsUpdate = true; aCell1.needsUpdate = true; aMix.needsUpdate = true;
      aRight.needsUpdate = true; aUp.needsUpdate = true;
    },
    dispose() {
      disposed = true;
      geometry.dispose(); material.dispose(); mesh.dispose();
      blankSide.dispose(); blankFront.dispose();
      loaded?.side.tex.dispose(); loaded?.front.tex.dispose();
    },
  };
}
