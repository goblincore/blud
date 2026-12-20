// src/lab/sdf-zombie/webgpu/sdf-layer/march-targets.ts
//
// Allocate march attachments and construct optional detail and refine passes.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { FrameState } from './frame-state';
import { ADAPTIVE_CHECKER } from '../adaptive-checker.wgsl';
import { uniform, output, mrt, vec4, mul, mat3, cameraViewMatrix, texture, uv, wgslFn } from 'three/tsl';
import {
  marchNormalRead, marchAnchorRead, marchBurnRead, marchMotionRead, detailFieldFn, createRefineUniforms,
} from '../zombie-gpu';

export function createMarchTargets(renderer: THREE.WebGPURenderer, frame: FrameState) {
  const { marchBurnOn, marchMotionOn, marchNormals, refineOn, uFlipY } = frame;
  // FloatType because the alpha channel carries DEPTH. At 8 bits per channel
  // the composite would resolve depth to 256 steps and the flesh would z-fight
  // the floor across the whole frame.
  const target = new THREE.RenderTarget(1, 1, {
    depthBuffer: true,          // bodies still have to occlude each OTHER
    type: THREE.FloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    // Flame tongues (flame-tongues task 2): the burn mask is the LAST
    // attachment — index 3 beside the normals pair, index 1 when it runs
    // alone. It can NOT keep a fixed index 3 with normals off: three's
    // MRTNode builds its output members BY ATTACHMENT INDEX and an unnamed
    // hole at 1/2 crashes the pipeline build (measured, 'getNodeType' of
    // undefined). Consumers read the mask through marchBurnTexture, never a
    // raw index. Bonus of the alone shape: 2 rgba32f attachments = 32
    // bytes/sample, inside even the default WebGPU attachment budget.
    // Named in order (see MARCH_ATTACHMENTS below); the motion attachment rides last for the same
    // no-holes reason as the burn mask.
    count: 1 + (marchNormals ? 2 : 0) + (marchBurnOn ? 1 : 0) + (marchMotionOn ? 1 : 0),
  });
  // RUNTIME NORMALS (2026-09-12): with two attachments every material drawn into `target` must
  // emit both, so the MRT is set on the RENDERER around the march renders (three's MRTNode maps
  // outputs to attachments BY NAME and drops unmatched names — a material-level mrtNode would
  // break that material in every single-attachment target). `output` is each material's own
  // final colour; the normal is the lit march's private global rotated into view space (unit in,
  // unit out — no normalize, which would NaN on a fragment that never wrote it).
  let marchMrt: unknown = null;
  // Attachments in index order: output, [marchNormal, marchAnchor], [marchBurn], [marchMotion].
  // Three's MRTNode maps outputs BY NAME but builds members BY INDEX and cannot leave holes, so
  // each optional attachment takes the next free index and consumers look textures up by name.
  const marchAttachments: string[] = ['output',
    ...(marchNormals ? ['marchNormal', 'marchAnchor'] : []),
    ...(marchBurnOn ? ['marchBurn'] : []),
    ...(marchMotionOn ? ['marchMotion'] : [])];
  marchAttachments.forEach((name, i) => { target.textures[i]!.name = name; });
  const marchMotionTexture = marchMotionOn ? target.textures[marchAttachments.indexOf('marchMotion')]! : null;
  // DISTANCE SPLIT: the far pass's target, on the checker grid (2x the march), with the SAME attachment
  // layout and names as `target` so the march pipelines and the renderer-level MRT serve both.
  const farTarget = new THREE.RenderTarget(1, 1, {
    depthBuffer: true, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    count: marchAttachments.length,
  });
  marchAttachments.forEach((name, i) => { farTarget.textures[i]!.name = name; });
  const refreshTarget = ADAPTIVE_CHECKER === 2 && marchAttachments.length === 1 ? new THREE.RenderTarget(1, 1, {
    depthBuffer: true, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
  }) : null;
  const uCkSplit = uniform(new THREE.Vector4(0, 0, 0, 0));
  /** Distance split in metres (0 = off): near pass (checker) < D <= far pass (real half-scale rays). */
  const splitM = 0;
  if (marchAttachments.length > 1) {
    const n = marchNormals ? marchNormalRead({ dep: output as never }) as unknown as { xyz: unknown; w: unknown } : null;
    marchMrt = mrt({
      output,
      ...(n ? {
        marchNormal: vec4(mul(mat3(cameraViewMatrix as never), n.xyz as never) as never, n.w as never),
        // Run 4: rest-space noise anchor + detail gate, for the output-res detail pass below.
        marchAnchor: marchAnchorRead({ dep: output as never }),
      } : {}),
      ...(marchBurnOn ? { marchBurn: marchBurnRead({ dep: output as never }) } : {}),
      ...(marchMotionOn ? { marchMotion: marchMotionRead({ dep: output as never }) } : {}),
    });
  }
  // RUN 4 DETAIL PASS (plan 2026-09-12-neural-upscale-run4-relief): the skin-detail noise evaluated
  // at OUTPUT resolution from marchAnchor (DETAIL_FIELD). rgba32f so the capture readback is exact.
  // Runs only when the attachment exists, right after the march, before the upscale stage.
  const detailTarget = new THREE.RenderTarget(1, 1, {
    type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
  });
  const uDetailJumpMax = uniform(0.08);
  let detailScene: THREE.Scene | null = null;
  if (marchNormals) {
    const mat = new MeshBasicNodeMaterial();
    const out = detailFieldFn({ anchorTex: texture(target.textures[2]!), marchTex: texture(target.textures[0]!), texCoord: uv(), flipY: uFlipY, jumpMax: uDetailJumpMax } as never) as unknown as { xyz: unknown; w: unknown };
    mat.colorNode = vec4(out.xyz as never, 1.0);
    mat.outputNode = vec4(out.xyz as never, out.w as never);
    mat.depthTest = false; mat.depthWrite = false; mat.blending = THREE.NoBlending;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); m.frustumCulled = false;
    detailScene = new THREE.Scene(); detailScene.add(m);
  }
  // RUN 5 REFINE (spec 2026-09-13-neural-upscale-run5-sdf-refine-design §4): two OUTPUT-res
  // attachments written by the refine twins (REFINE_LAYER) under a hardware depth test, nearest body
  // wins. [0] 'output' = re-lit linear rgb, w = clip depth (ACCEPTED iff w < 1.0 — the march's own
  // sentinel, so the clear alpha is the gate); [1] 'refineN' = WORLD-space unit normal, w = 1 where
  // written (never a gate: the clear alpha is 1 too). FloatType so readback is exact.
  // Allocated ONLY when the option is on: creating the uniform nodes at all perturbs the
  // shipped frame (march-hash), and this path must stay byte-identical without `refine`.
  const refineUniforms = refineOn ? createRefineUniforms() : null;
  let refineTarget: THREE.RenderTarget | null = null;
  let refineViewTarget: THREE.RenderTarget | null = null;
  let refineMrt: unknown = null;
  const refineView = false;
  if (refineOn) {
    refineTarget = new THREE.RenderTarget(1, 1, {
      depthBuffer: true, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, count: 2,
    });
    refineTarget.textures[0]!.name = 'output';
    refineTarget.textures[1]!.name = 'refineN';
    refineMrt = mrt({ output, refineN: marchNormalRead({ dep: output as never }) });
    // The Gate-1 picture: accepted refine pixels over the current output-res source.
    refineViewTarget = new THREE.RenderTarget(1, 1, {
      type: THREE.FloatType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
  }
  const REFINE_VIEW_WGSL = /* wgsl */ `fn refineView(refineC: texture_2d<f32>, src: texture_2d<f32>, texCoord: vec2<f32>, flipY: f32) -> vec4<f32> {
  let dims = vec2<i32>(textureDimensions(refineC, 0));
  var st = texCoord;
  if (flipY > 0.5) { st.y = 1.0 - st.y; }
  let p = clamp(vec2<i32>(floor(st * vec2<f32>(dims))), vec2<i32>(0, 0), dims - vec2<i32>(1, 1));
  let rc = textureLoad(refineC, p, 0);
  if (rc.w < 1.0) { return rc; }
  // The source may be at march res or output res; derive the ratio from the two texture
  // sizes rather than assuming a fixed 2x, which is wrong at any other sdfScale.
  let sdims = vec2<i32>(textureDimensions(src, 0));
  let sp = clamp(vec2<i32>(vec2<f32>(p) * vec2<f32>(sdims) / vec2<f32>(dims)), vec2<i32>(0, 0), sdims - vec2<i32>(1, 1));
  return textureLoad(src, sp, 0);
}`;
  let refineViewSrcNode: ReturnType<typeof texture> | null = null;
  let refineViewScene: THREE.Scene | null = null;
  if (refineOn) {
    refineViewSrcNode = texture(target.texture);
    const mat = new MeshBasicNodeMaterial();
    const out = wgslFn(REFINE_VIEW_WGSL)({ refineC: texture(refineTarget!.textures[0]!), src: refineViewSrcNode, texCoord: uv(), flipY: uFlipY } as never) as unknown as { xyz: unknown; w: unknown };
    mat.colorNode = vec4(out.xyz as never, 1.0);
    mat.outputNode = vec4(out.xyz as never, out.w as never);
    mat.depthTest = false; mat.depthWrite = false; mat.blending = THREE.NoBlending;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); m.frustumCulled = false;
    refineViewScene = new THREE.Scene(); refineViewScene.add(m);
  }

  const withMarchMrt = <T>(fn: () => T): T => {
    if (!marchMrt) return fn();
    renderer.setMRT(marchMrt as never);
    try { return fn(); } finally { renderer.setMRT(null); }
  };

  return {
    uDetailJumpMax, marchAttachments, refineViewSrcNode, refineView, refineUniforms, withMarchMrt,
    splitM, refineViewScene, refineMrt, marchMrt, refineViewTarget, refineTarget, detailTarget,
    detailScene, uCkSplit, farTarget, refreshTarget, marchMotionTexture, target,
  };
}

export type MarchTargets = ReturnType<typeof createMarchTargets>;
