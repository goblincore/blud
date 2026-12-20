// src/lab/sdf-zombie/webgpu/sdf-layer/depth-seed.ts
//
// Create the optional early-Z seed lazily, check its gate and retire the mesh with the layer.

import type { FrameState } from './frame-state';
import type { LayerHistory } from './history';
import type { MarchTargets } from './march-targets';
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { texture, wgslFn, uniform, vec4, positionGeometry, screenUV } from 'three/tsl';
import { createSeedGate, type SeedGateInput } from '../earlyz/seed-gate';
import { EARLYZ_SEED_WGSL } from '../earlyz/seed-depth.wgsl';
import { SEED_RENDER_ORDER } from '../earlyz/type-order';
import { SDF_LAYER } from './layers';

export function createDepthSeed(frame: FrameState, history: LayerHistory, march: MarchTargets) {
  const { target } = march;
  // ---- early-Z level-depth seed (spec 2026-10-01 D6) -----------------------
  // Built lazily the first time setEarlyzSeed has a scene AND the post-aa capture
  // target exists (post-aa redirected). Draws first in the march target (renderOrder),
  // depth-only, LessEqual against the clear, so repeating it in a later render of the
  // same target never overwrites a nearer body depth.
  let seedScene: THREE.Scene | null = null;
  let seed: {
    mesh: THREE.Mesh;
    tex: ReturnType<typeof texture>;
    marchSize: { value: THREE.Vector2 };
  } | null = null;
  let seedOnLast = false;
  let seedReasonLast: string | null = 'not requested';
  // WHEN the seed may draw is a pure decision (earlyz/seed-gate.ts, table-tested). The gate
  // memoises its size-dependent part: the seed's 4x4 block cap is exact only when
  // seedScaleSupported holds for (level depth size, march size), and a steady frame must not
  // rerun that loop or build a string. The input object is reused, filled in place per frame.
  const seedGate = createSeedGate();
  const seedGateIn: SeedGateInput = {
    requested: false, levelDepth: false, fieldStyle: 'off', levelSize: [0, 0], marchSize: [0, 0],
    marchAttachments: 1, accumOn: false, captureJitter: false, perBodyGate: false,
  };
  // Created inside ensureSeed, so a flag-off boot makes no node at all.
  let seedFn: ReturnType<typeof wgslFn> | null = null;
  const ensureSeed = (): void => {
    if (seed || !seedScene) return;
    const depthTex = frame.outputTarget?.depthTexture;
    if (!depthTex) return;
    seedFn ??= wgslFn(EARLYZ_SEED_WGSL);
    const tex = texture(depthTex);
    const marchSize = uniform(new THREE.Vector2(1, 1));
    const mat = new MeshBasicNodeMaterial();
    mat.colorWrite = false;
    mat.depthTest = true;
    mat.depthWrite = true;
    mat.side = THREE.DoubleSide;
    mat.vertexNode = vec4(positionGeometry.x, positionGeometry.y, 0.5, 1.0) as never;
    mat.depthNode = seedFn({ levelDepth: tex, uv: screenUV, marchSize }) as never;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    mesh.name = 'earlyz-seed';
    mesh.frustumCulled = false;
    mesh.renderOrder = SEED_RENDER_ORDER;
    mesh.layers.set(SDF_LAYER);
    mesh.visible = false;
    seedScene.add(mesh);
    seed = { mesh, tex, marchSize: marchSize as unknown as { value: THREE.Vector2 } };
  };
  /** null = the seed may draw this frame; otherwise why it may not. */
  const seedBlockReason = (perBodyGate: boolean): string | null => {
    const g = seedGateIn;
    g.requested = seedScene !== null;
    g.levelDepth = frame.outputTarget?.depthTexture != null;
    g.fieldStyle = frame.fieldStyle;
    g.levelSize[0] = frame.outputTarget?.width ?? 0;
    g.levelSize[1] = frame.outputTarget?.height ?? 0;
    g.marchSize[0] = target.width;
    g.marchSize[1] = target.height;
    g.marchAttachments = target.textures.length;
    g.accumOn = history.accumOn;
    g.captureJitter = history.marchJitter !== null;
    g.perBodyGate = perBodyGate;
    return seedGate.reason(g);
  };

  function begin(scene: THREE.Scene, perBodyGate: boolean) {
    ensureSeed();
    seedReasonLast = seedBlockReason(perBodyGate);
    if (seedReasonLast === null && seed !== null && seed.mesh.parent !== scene) {
      seedReasonLast = 'seed lives in another scene';
    }
    seedOnLast = seed !== null && seedReasonLast === null;
    if (seed) {
      seed.mesh.visible = seedOnLast;
      if (seedOnLast) {
        seed.tex.value = frame.outputTarget!.depthTexture!;
        seed.marchSize.value.set(target.width, target.height);
      }
    }
    return seed;
  }

  return {
    begin,
    prepare() { ensureSeed(); return seed; },
    setScene(scene: THREE.Scene | null) { seedScene = scene; ensureSeed(); },
    info() { return { built: seed !== null, on: seedOnLast, reason: seedReasonLast }; },
    dispose() {
      if (seed) {
        seed.mesh.removeFromParent();
        seed.mesh.geometry.dispose();
        (seed.mesh.material as THREE.Material).dispose();
        seed = null;
      }
      seedScene = null;
      // earlyzSeedInfo() after dispose reads like a layer that never had a seed.
      seedOnLast = false;
      seedReasonLast = 'not requested';
    },
  };
}
