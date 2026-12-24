// src/lab/sdf-zombie/webgpu/game-reprojection.ts
//
// Alternates full scene renders with camera-only presents in the live FPS loop.
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { canReproject, displayRate, renderComparison } from './reprojection';
import { GAME_GRAPHICS, graphicsSettings, graphicsUrl, type GraphicsControls, type GraphicsSettings } from './game-graphics';
import { applySdfScale } from './game-render-controls';
import { FLESH_NET_LOOK, LIVE_FLESH } from './march/flesh-net-flag';
import { LIVE_WOUNDED_LEAN } from './march/wound-work.wgsl';
import { LIVE_SCAN, setFleshShader, setOptimizedMarch, setWoundedLean } from './zombie-gpu';
import { prepareDetail } from './selective-march';
import { upscaleMarchScale } from './upscale/upscale-scale-guard';
import { installRenderCompare } from './game-render-compare';

interface Sample {
  at: number;
  kind: 'real' | 'warp' | 'repeat';
  angle: number;
  done?: number;
}

function playerControls(ctx: GameContext, reset: (rate: 0 | 60) => void): GraphicsControls {
  const layer = ctx.render.sdfLayer;
  const initial = graphicsSettings(location.search);
  if (!LIVE_SCAN) delete initial.optimizedMarch;
  let current: GraphicsSettings = { ...initial, sampling: 'original', reproject: false };
  const available = () => !ctx.demo.replayActive && ctx.crowd.on && !ctx.crowd.earlyz.on
    && !ctx.boot.deferredMode && ctx.render.upscaleAb.mode === 'model'
    && ctx.render.upscaleAb.modelName === 'ship:t16-rgb-v32' && !!layer.upscaleStage;
  function apply(next: GraphicsSettings) {
    if (next.sampling !== current.sampling) {
      const modes = { original: 'original', performance: 'selective', quality: 'hybrid' } as const;
      layer.setCharacterSampling(modes[next.sampling], (camera, w, h) =>
        prepareDetail(camera, w, h, ctx.render.drawnActors));
      applySdfScale(ctx, upscaleMarchScale(false));
    }
    if (next.flesh !== current.flesh) setFleshShader(next.flesh);
    if (next.woundedLean !== current.woundedLean) setWoundedLean(next.woundedLean);
    const marchChanged = next.optimizedMarch !== current.optimizedMarch;
    if (marchChanged && next.optimizedMarch !== undefined) setOptimizedMarch(next.optimizedMarch);
    if (marchChanged || next.flesh !== current.flesh || next.woundedLean !== current.woundedLean) layer.resetTemporalAccum();
    current = next;
    // A mode change must present a new real frame before any camera-only blit.
    reset(next.reproject ? 60 : 0);
  }
  if (available()) {
    if (initial.sampling !== 'original' || initial.reproject) apply(initial);
  }
  return {
    relighting: ctx.render.levelRelighting,
    liveWoundedLean: LIVE_WOUNDED_LEAN,
    liveFlesh: LIVE_FLESH,
    networkLabel: LIVE_FLESH ? null : FLESH_NET_LOOK === 'lite' ? 'FleshNet Lite' : FLESH_NET_LOOK === 'flesh' ? 'FleshNet'
      : FLESH_NET_LOOK ? `FleshNet · ${FLESH_NET_LOOK}` : null,
    crowdState: () => ctx.boot.warmBackground.snapshot().crowd,
    read: () => ({ ...current }), available,
    change(next) {
      if (!available()) return;
      apply(next);
      history.replaceState(history.state, '', graphicsUrl(location.href, current, LIVE_FLESH));
    },
  };
}

export function installReprojection(ctx: GameContext): GraphicsControls | undefined {
  let rate = displayRate(location.search);
  const compare = renderComparison(location.search);
  const params = new URLSearchParams(location.search);
  const measure = params.get('presentstats') === '1';
  if (!rate && !measure && !compare && !GAME_GRAPHICS) return;
  const { handle } = ctx.boot;
  const cam = handle.camera;
  const post = ctx.render.postAa;
  const rotation = new THREE.Quaternion();
  const eye = new THREE.Vector3();
  const projection = new THREE.Matrix4();
  const toOld = new THREE.Matrix4();
  const map = new THREE.Matrix4();
  let last = -Infinity;
  let ready = false;
  const log: Sample[] = [];
  const queue = (handle.renderer.backend as unknown as {
    device?: { queue: { onSubmittedWorkDone(): Promise<void> } }
  }).device?.queue;
  if (measure) Object.assign(window, { __presentLog: log });
  function sample(at: number, kind: Sample['kind'], angle: number): void {
    if (!measure) return;
    const entry: Sample = { at, kind, angle };
    log.push(entry);
    if (log.length > 1800) log.splice(0, 600);
    void queue?.onSubmittedWorkDone().then(() => { entry.done = performance.now(); }, () => {});
  }
  function saveCamera(): void {
    rotation.copy(cam.quaternion);
    eye.copy(cam.position);
    projection.copy(cam.projectionMatrix);
    toOld.makeRotationFromQuaternion(rotation).transpose().premultiply(projection);
  }
  const reset = (next: 0 | 30 | 60) => {
    rate = next;
    ready = false;
    handle.setFrameCap(rate || 30);
  };
  const controls = GAME_GRAPHICS ? playerControls(ctx, reset) : undefined;
  if (compare) installRenderCompare(ctx, reset);
  else if (rate && !controls?.read().reproject) handle.setFrameCap(rate);
  handle.setLivePresenter((draw, now) => {
    if (!rate && !measure) { draw(); return; }
    const angle = rotation.angleTo(cam.quaternion);
    const valid = rate && ready && canReproject(rate, now - last,
      angle, eye.distanceTo(cam.position), !projection.equals(cam.projectionMatrix));
    last = now;
    if (valid) {
      // P_old * inverse(R_old) * R_new * inverse(P_new). Translation would reveal hidden surfaces.
      map.makeRotationFromQuaternion(cam.quaternion).multiply(cam.projectionMatrixInverse).premultiply(toOld);
      if (post.presentRotation(map)) {
        ready = false;
        sample(now, angle > 1e-5 ? 'warp' : 'repeat', angle);
        return;
      }
    }
    draw();
    saveCamera();
    ready = true;
    sample(now, 'real', angle);
  });
  return controls;
}
