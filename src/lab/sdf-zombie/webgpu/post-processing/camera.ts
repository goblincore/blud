// src/lab/sdf-zombie/webgpu/post-processing/camera.ts
//
// Draw the old-camera filter between anti-aliasing and the tape, and keep the frames it remembers.

import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uv, vec4, uniform } from 'three/tsl';
import type { Fullscreen } from './fullscreen';
import type { PostTargets } from './targets';
import type { Lens } from '../fisheye';
import {
  CAMERA, cameraActive, cameraTerm, createFieldRing, keep, leanOf, parseCameraLook, rowsPerLine, shiftOf,
  turnBetween,
  type CameraArtefact, type CameraLook, type CameraPose, type CameraTerms,
} from '../../camera-look';
import {
  POST_CAMERA_COLUMN_WGSL, POST_CAMERA_DEVELOP_WGSL, POST_CAMERA_FRESH_WGSL, POST_CAMERA_IRIS_WGSL, POST_CAMERA_LIGHT_WGSL,
  POST_CAMERA_PLATE_WGSL,
} from '../post-camera.wgsl';

type Node4 = { xyzw: never };

export function createCamera(screen: Fullscreen, { sceneTarget }: PostTargets) {
  const { quadScene, draw } = screen;
  let look: CameraLook | null = null;
  let terms: CameraTerms = parseCameraLook('lag:0')!.terms;
  let calm = (t: CameraTerms) => t;
  let view: THREE.PerspectiveCamera | null = null;
  let frozenAt: number | null = null;
  let stage: ReturnType<typeof build> | null = null;

  // Nothing is allocated or compiled until an artefact is first switched on.
  function build() {
    const target = (filter: THREE.MinificationTextureFilter & THREE.MagnificationTextureFilter = THREE.NearestFilter) =>
      new THREE.RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType, minFilter: filter, magFilter: filter });
    const frames = [target(), target(), target(), target()];
    const plates = [target(), target()];
    const irises = [target(), target()];
    const light = target(THREE.LinearFilter), column = target(), out = target();

    const pass = (name: string, node: unknown) => {
      const material = new MeshBasicNodeMaterial();
      material.name = name;
      material.colorNode = vec4((node as Node4).xyzw);
      material.depthWrite = false;
      material.depthTest = false;
      material.fog = false;
      // The light keeps its overload in alpha: write all four channels as they are.
      material.blending = THREE.NoBlending;
      const scene = quadScene(material);
      return (to: THREE.RenderTarget) => draw(name, scene, to);
    };

    const u = {
      iris: uniform(new THREE.Vector3()),
      fresh: uniform(new THREE.Vector4(1, 0, 0, CAMERA.heldM)),
      lens: uniform(new THREE.Vector3()),
      depthLens: uniform(new THREE.Vector3()),
      curve: uniform(new THREE.Vector2(0, 1)),
      overload: uniform(new THREE.Vector3(CAMERA.knee, CAMERA.kneeTop, CAMERA.well)),
      plate: uniform(new THREE.Vector4(0, 0, 0, CAMERA.well)),
      drain: uniform(new THREE.Vector3()),
      knee: uniform(new THREE.Vector2(CAMERA.knee, CAMERA.kneeTop)),
      turn: uniform(new THREE.Vector2()),
      tail: uniform(new THREE.Vector4(0, 0, CAMERA.knee, CAMERA.kneeTop)),
      field: uniform(new THREE.Vector4(0, 0, 1, 0)),
      leak: uniform(new THREE.Vector4(0, CAMERA.smearGain, 0, 0)),
      irisCurve: uniform(new THREE.Vector2(1 - CAMERA.darkest, CAMERA.halfShare)),
    };
    // Each node starts on a texture of its own: two nodes over one texture would share a binding for good.
    const freshSrc = texture(out.texture), lightFresh = texture(frames[3]!.texture);
    const plateFresh = texture(frames[0]!.texture), plateHeld = texture(plates[0]!.texture);
    const irisColumn = texture(column.texture), irisHeld = texture(irises[0]!.texture);
    const devFresh = texture(frames[0]!.texture), devComb = texture(frames[1]!.texture), devGhost = texture(frames[2]!.texture);
    const devPlate = texture(plates[1]!.texture), devIris = texture(irises[1]!.texture);
    const devLight = texture(light.texture);

    return {
      frames, plates, irises, light, column, out, u,
      tex: { lightFresh, freshSrc, plateFresh, plateHeld, irisHeld, devFresh, devComb, devGhost, devPlate, devIris },
      ring: createFieldRing(),
      time: null as number | null,
      pose: null as CameraPose | null,
      yawRate: 0, pitchRate: 0,
      drawLight: pass('post:camera-light', wgslFn(POST_CAMERA_LIGHT_WGSL)({ freshTex: lightFresh, texCoord: uv(), knee: u.overload })),
      drawColumn: pass('post:camera-column', wgslFn(POST_CAMERA_COLUMN_WGSL)({ lightTex: texture(light.texture), texCoord: uv() })),
      drawIris: pass('post:camera-iris', wgslFn(POST_CAMERA_IRIS_WGSL)({ columnTex: irisColumn, heldTex: irisHeld, cfg: u.iris })),
      drawFresh: pass('post:camera-fresh', wgslFn(POST_CAMERA_FRESH_WGSL)({
        srcTex: freshSrc, depthTex: texture(sceneTarget.depthTexture!), texCoord: uv(),
        cfg: u.fresh, lens: u.lens, depthLens: u.depthLens, curve: u.curve,
      })),
      drawPlate: pass('post:camera-plate', wgslFn(POST_CAMERA_PLATE_WGSL)({
        freshTex: plateFresh, plateTex: plateHeld, texCoord: uv(), cfg: u.plate, drain: u.drain, knee: u.knee, turn: u.turn,
      })),
      drawDevelop: pass('post:camera', wgslFn(POST_CAMERA_DEVELOP_WGSL)({
        freshTex: devFresh, plateTex: devPlate, combTex: devComb, ghostTex: devGhost,
        lightTex: devLight, lightSamp: devLight, columnTex: texture(column.texture), irisTex: devIris,
        texCoord: uv(), tail: u.tail, field: u.field, leak: u.leak, iris: u.irisCurve,
      })),
    };
  }

  function resetHistory() {
    if (!stage) return;
    stage.ring.reset();
    stage.time = null;
    stage.pose = null;
    stage.yawRate = stage.pitchRate = 0;
  }

  function resize(s: NonNullable<typeof stage>, width: number, height: number) {
    if (s.out.width === width && s.out.height === height) return;
    for (const t of [...s.frames, ...s.plates, s.out]) t.setSize(width, height);
    s.light.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
    s.column.setSize(s.light.width, 1);
    resetHistory();
  }

  /** The smoothed turn since the last frame; true when the view jumped. */
  function follow(s: NonNullable<typeof stage>, dt: number): boolean {
    if (!view) return false;
    const pose: CameraPose = {
      quat: view.quaternion.toArray() as [number, number, number, number],
      pos: view.position.toArray() as [number, number, number],
    };
    const turn = s.pose && turnBetween(s.pose, pose);
    // A frame with no time in it keeps the last pose too, so the turn is not lost.
    if (dt > 0 || !s.pose) s.pose = pose;
    if (!turn || dt <= 0) return false;
    const old = keep(dt, CAMERA.turnSmoothSec);
    s.yawRate = turn.yaw / dt + (s.yawRate - turn.yaw / dt) * old;
    s.pitchRate = turn.pitch / dt + (s.pitchRate - turn.pitch / dt) * old;
    return turn.cut;
  }

  return {
    get on() { return cameraActive(terms); },
    resetHistory,
    /** Applies `lens` unless `warped` says the source has it already: what comes back is the screen, lens and all. */
    render(src: THREE.RenderTarget, srcIsDisplay: boolean, lens: Lens, warped: boolean) {
      const s = stage ??= build();
      resize(s, src.width, src.height);
      const t = calm(terms);
      const now = frozenAt ?? performance.now() / 1000;
      let dt = s.time === null ? 0 : now - s.time;
      if (dt < 0 || dt > CAMERA.maxDt || follow(s, dt)) { resetHistory(); dt = 0; follow(s, 0); }
      const fresh = s.time === null;
      s.time = now;
      const { u, tex } = s;

      const slot = s.ring.next(now);
      const frame = s.frames[slot.write]!;
      const lean = view && t.skew > 0
        ? leanOf(s.yawRate, s.pitchRate, view.fov, src.width / src.height, t.skew) : { x: 0, y: 0 };
      tex.freshSrc.value = src.texture;
      u.fresh.value.set(srcIsDisplay ? 1 : 0, lean.x, lean.y, view ? CAMERA.heldM : 0);
      u.depthLens.value.set(lens.k, lens.rmax, lens.aspect);
      u.lens.value.copy(u.depthLens.value);
      if (warped) u.lens.value.x = 0;
      if (view) u.curve.value.set(view.projectionMatrix.elements[10]!, view.projectionMatrix.elements[14]!);
      s.drawFresh(frame);

      if (t.smear > 0 || t.bloom > 0 || t.exposure > 0) {
        tex.lightFresh.value = frame.texture;
        s.drawLight(s.light);
        if (t.smear > 0 || t.exposure > 0) s.drawColumn(s.column);
        if (t.exposure > 0) {
          tex.irisHeld.value = s.irises[0]!.texture;
          u.iris.value.set(keep(dt, CAMERA.shutSec), keep(dt, CAMERA.openSec), fresh ? 0 : 1);
          s.drawIris(s.irises[1]!);
          tex.devIris.value = s.irises[1]!.texture;
          s.irises.reverse();
        }
      }

      if (t.lag > 0 || t.comet > 0) {
        tex.plateFresh.value = frame.texture;
        tex.plateHeld.value = s.plates[0]!.texture;
        u.plate.value.set(fresh ? 0 : 1, keep(dt, CAMERA.lagSec), t.comet > 0 ? 1 : 0, CAMERA.well);
        u.drain.value.fromArray(CAMERA.drainTint).multiplyScalar(CAMERA.well / CAMERA.cometSec * dt);
        const moved = view ? shiftOf(s.yawRate * dt, s.pitchRate * dt, view.fov, src.width / src.height, lens.k * lens.rmax ** 2) : { x: 0, y: 0 };
        u.turn.value.set(moved.x, moved.y);
        s.drawPlate(s.plates[1]!);
        tex.devPlate.value = s.plates[1]!.texture;
        s.plates.reverse();
      }

      tex.devFresh.value = frame.texture;
      // Never the same texture twice on the first draw: three would bind the three nodes as one, for good.
      const spare = (n: number) => s.frames[(slot.write + n) % 4]!;
      tex.devComb.value = (s.frames[slot.comb] ?? spare(1)).texture;
      tex.devGhost.value = (s.frames[slot.ghost] ?? spare(2)).texture;
      u.tail.value.x = t.lag;
      u.tail.value.y = t.comet;
      u.field.value.set(slot.comb < 0 ? 0 : t.comb, slot.oddLines ? 1 : 0, rowsPerLine(src.height), slot.ghost < 0 ? 0 : t.ghost * CAMERA.ghostShare);
      u.leak.value.set(t.smear * CAMERA.smearMax, CAMERA.smearGain, t.bloom * CAMERA.bloomGain, t.exposure);
      s.drawDevelop(s.out);
      return s.out;
    },
    /** A look, loose artefacts as `?camera=` spells them, or null for off. */
    setCameraLook(value: string | null) {
      const parsed = parseCameraLook(value);
      look = parsed?.look ?? null;
      terms = parsed?.terms ?? parseCameraLook('lag:0')!.terms;
      resetHistory();
    },
    setCameraTerm(name: CameraArtefact, value: number) {
      if (!(name in terms)) return;
      const was = cameraActive(terms);
      terms = { ...terms, [name]: cameraTerm(value) };
      if (!was) resetHistory();
    },
    setCameraView(camera: THREE.PerspectiveCamera) { view = camera; },
    setCameraCalm(fn: (t: CameraTerms) => CameraTerms) { calm = fn; },
    setTimeFrozen(on: boolean, atSeconds?: number) {
      frozenAt = on ? atSeconds ?? performance.now() / 1000 : null;
    },
    get cameraLook() { return look; },
    get cameraTerms() { return { ...terms }; },
    dispose() {
      if (!stage) return;
      for (const t of [...stage.frames, ...stage.plates, ...stage.irises, stage.light, stage.column, stage.out]) t.dispose();
      stage = null;
    },
  };
}
