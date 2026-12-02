// src/lab/sdf-zombie/webgpu/game-seams-capture-views.ts
//
// Extra views of a replayed run, for capture scripts (2026-12-01; scripts/sdf-demo-views.mjs, capture-views.ts).
// Off unless a script asks:
//
//   the CAPTURE CAMERA  ctx.render.captureView (capture-views.ts FreeView): a turn from the player's look and a
//                  shift from its eye, applied to the camera AFTER the tick has aimed it (applyCaptureView, beside the
//                  train's roll and the death camera: "the view only, never the player") and taken off again at the
//                  start of the next tick (restoreCaptureView), so it is in force for the draw alone.
//   captureViewStep  plays the open replay (demoReplayOpen) forward until capture-views.ts's picker keeps a view,
//                  with that pass's camera set for every frame on the way, and stops there with the GPU idle so the
//                  canvas IS that view (presentedShot).
//
// WHAT THE SIMULATION READS STAYS THE PLAYER'S. Everything a tick reads that the draw used to compute from the
// camera is computed from the player's own camera instead while a capture camera is set (measured with the replay's
// state hash on the 3,826-frame E1M1 recording):
//   - the camera itself: a shot leaves from the weapon model, a child of the camera, read at the start of the next
//     tick: restoreCaptureView puts the camera back first (a turned replay left its recording at the first shot);
//   - the march cull's verdict and its dwell (ctx.render.visibleActors, ctx.world.lastSeenMs), which feed the next
//     tick's visual set (alsoKeep), the update LOD's step rate (lodStepDts inView) and the kit-pose skip: the draw's
//     cull runs twice, from ctx.render.simCamera (the player's camera, saved here) and from the capture camera, and
//     only the first is what the tick reads (game-render-controls.ts updateVisibleActors);
//   - the portal flood that cull pre-tests against (game-zone-cull.ts playerSectors).
// What is DRAWN follows the capture camera: its march cull (ctx.render.drawnActors), the per-body visual upkeep
// (ctx.render.drawnVisual: the player's visual set unioned with the capture camera's padded cone, game-tick.ts),
// the hulls, the crowd's visible set, the level meshes the zone cull leaves on, and the camera-facing blood quads.
//
// THE PLAYER'S OWN THINGS. At the player's eye (a head turn) the first-person weapon model stays with the view, as
// it was. Away from the eye it would float in front of the capture camera, so its geometry is taken off the draw
// (hideViewModelForCaptureDraw; layers, not `.visible`: a hidden parent would drop the muzzle light from the light
// set and re-key the shaders).
// Either way the torch (game-main.ts flashlight.update) and the muzzle light are where the PLAYER is aiming: the
// light is moved, for the draw only, to where it hangs under the player's own camera. The player has no body.
import * as THREE from 'three/webgpu';
import {
  atEye, createViewPicker, freeViewPose, keepInOpen, shiftedViewAt, viewTurnAt,
  type FreeView, type Vec3, type ViewPickerOpts, type ViewTurn,
} from './capture-views';
import { clearSight } from './encounter-director';
import { billboardGib } from './gib-sprites';
import type { GameContext } from './game-context';

const UP = new THREE.Vector3(0, 1, 0), DIR = new THREE.Vector3();
/** The furthest up or down the turned view may look (rad): short of straight up, where the look flips. */
const PITCH_LIMIT = 1.3;
/** How far short of the first wall, floor or ceiling a shifted camera stops (capture-views.ts keepInOpen). */
export const WALL_MARGIN_M = 0.3;

/** What a capture draw changed, to put back at the start of the next tick. */
interface Held {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  lightPos: THREE.Vector3 | null;
  /** The capture camera is away from the player's eye: the weapon model's geometry leaves the draw. */
  away: boolean;
  hidden: Map<THREE.Object3D, number>;
}
const HELD = new WeakMap<GameContext, Held>();
const SIM_CAMERA = new WeakMap<GameContext, THREE.PerspectiveCamera>();
const _p = new THREE.Vector3(), _inv = new THREE.Matrix4();

/** Where the capture camera stands this frame and which way it looks, from the player's eye, yaw and pitch: the
 *  view's pose (capture-views.ts freeViewPose) with its position kept in the open (keepInOpen, from the eye, by
 *  the same sight test the march cull uses: the room boxes and, on a sector level, its walls, floors and
 *  ceilings). At the eye (a head turn) the position is the eye itself. */
export function captureViewPose(ctx: GameContext, view: FreeView, eye: Vec3, yaw: number, pitch: number) {
  const pose = freeViewPose(eye, yaw, pitch, view);
  if (atEye(view)) return { pos: [eye[0], eye[1], eye[2]] as [number, number, number], yaw: pose.yaw, pitch: pose.pitch };
  const occ = ctx.world.sightOccluder;
  const blocked = (a: Vec3, b: Vec3) =>
    !clearSight(a as [number, number, number], b as [number, number, number], ctx.world.colliders)
    || (occ ? occ(a as [number, number, number], b as [number, number, number], 0) : false);
  return { pos: keepInOpen(eye, pose.pos, blocked, WALL_MARGIN_M), yaw: pose.yaw, pitch: pose.pitch };
}

/** At the end of a tick, after the camera looks along the player's view: the capture camera, if one is set (never
 *  the player). Saves the player's camera (ctx.render.simCamera) for the draw's sim-side cull and the torch. For
 *  the DRAW that follows only: restoreCaptureView undoes all of it before the next tick. */
export function applyCaptureView(ctx: GameContext): void {
  const v = ctx.render.captureView;
  if (!v) return;
  const camera = ctx.boot.handle.camera as THREE.PerspectiveCamera;
  camera.updateMatrixWorld(true);
  let sim = SIM_CAMERA.get(ctx);
  if (!sim) SIM_CAMERA.set(ctx, sim = new THREE.PerspectiveCamera());
  sim.copy(camera, false);
  sim.updateMatrixWorld(true);
  ctx.render.simCamera = sim;
  const away = !atEye(v);
  const held: Held = { pos: camera.position.clone(), quat: camera.quaternion.clone(), lightPos: null, away, hidden: new Map() };
  HELD.set(ctx, held);

  camera.rotateOnWorldAxis(UP, -v.yaw);     // yaw positive to the right; a positive turn about +y is to the left
  camera.rotateX(v.pitch);
  if (away) {
    const pose = captureViewPose(ctx, v, [camera.position.x, camera.position.y, camera.position.z], ctx.player.player.yaw, ctx.player.player.pitch);
    camera.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
  }
  camera.updateMatrixWorld(true);
  // Camera-facing quads the tick already turned to the PLAYER's camera (it poses them before this runs): the blood
  // droplets and the sprite bench, turned again to the capture camera. Both only read the simulation.
  if (ctx.vfx.bleedEnabled) ctx.vfx.bloodView.sync(ctx.vfx.bloodSim, camera);
  for (const s of ctx.vfx.spriteBenchSprites) billboardGib(s, camera);
  // The muzzle light where it hangs under the PLAYER's camera, not the capture camera.
  const light = ctx.weapon.flashLight;
  if (light?.parent) {
    held.lightPos = light.position.clone();
    light.getWorldPosition(_p);
    _p.applyMatrix4(_inv.copy(camera.matrixWorld).invert()).applyMatrix4(sim.matrixWorld);
    light.position.copy(light.parent.worldToLocal(_p));
    light.updateMatrixWorld();
  }
}

/** At the start of a capture DRAW (game-main.ts, first thing in the frame's render): away from the player's eye, the
 *  first-person weapon model's geometry leaves the draw. Here and not in applyCaptureView because the tick's tail
 *  still moves view-model meshes between layers after it (the gib and flail shutter's select puts its subjects back
 *  on their base layer every tick), which brought the holstered flail back into a shifted view. Layers, not
 *  `.visible`: its lights stay in the light set. Each mesh's mask is kept once per draw, so a second draw of the
 *  same tick cannot lose it; restoreCaptureView puts them back. A field read when no capture camera is set. */
export function hideViewModelForCaptureDraw(ctx: GameContext): void {
  if (!ctx.render.simCamera) return;
  const held = HELD.get(ctx);
  if (!held || !held.away) return;
  ctx.weapon.viewModelAnchor.traverse((o) => {
    if ((o as THREE.Light).isLight || held.hidden.has(o)) return;
    held.hidden.set(o, o.layers.mask);
    o.layers.mask = 0;
  });
}

/** At the start of a tick: put the camera back on the player's own view, and the view model and its light with it.
 *  The simulation reads the camera before the tick re-aims it (a shot leaves from the weapon model, which hangs off
 *  the camera), so a view left over from the last draw sent the next shot somewhere else: a turned replay left its
 *  recording at the first shot (measured 2026-12-01, frame 105 of the E1M1 run). A no-op unless a view was applied. */
export function restoreCaptureView(ctx: GameContext): void {
  const held = HELD.get(ctx);
  if (!held) return;
  HELD.delete(ctx);
  const camera = ctx.boot.handle.camera;
  camera.position.copy(held.pos);
  camera.quaternion.copy(held.quat);
  for (const [o, mask] of held.hidden) o.layers.mask = mask;
  if (held.lightPos && ctx.weapon.flashLight) ctx.weapon.flashLight.position.copy(held.lightPos);
  camera.updateMatrixWorld(true);
  ctx.render.simCamera = null;
}

export interface CaptureViewOpts extends ViewPickerOpts {
  seed?: number;
  /** 0 = the player's own view; 1, 2, ... = a second cameraman's (viewTurnAt, or shiftedViewAt with `shift`). */
  pass?: number;
  /** The cameraman steps away from the player's eye (capture-views.ts shiftedViewAt) instead of only turning. */
  shift?: boolean;
  /** Give up and return (kept: false) after this many frames without a view worth keeping. */
  max?: number;
  /** Keep no view until this many frames have been drawn from this pass's camera (default 15): the temporal
   *  accumulation still holds frames drawn from somewhere else (the boot's warm frames, from the player's eye, which
   *  draw the holstered weapons too), and the first kept views of a shifted pass showed a ghost of the weapon model
   *  (solid at frame 0, faint at 8, gone by 11 on the E1M1 run). */
  settle?: number;
}

export function createCaptureViewSeams(ctx: GameContext) {
  let held: { session: object; key: string; picker: ReturnType<typeof createViewPicker>; drawn: number } | null = null;
  const camera = () => ctx.boot.handle.camera;
  const setView = (v: FreeView | null) => {
    ctx.render.captureView = v ? { yaw: v.yaw, pitch: v.pitch, shift: [v.shift[0], v.shift[1], v.shift[2]] } : null;
    // No capture camera: the draw's sets are the sim's again (the next tick and draw reassign them anyway).
    if (!v) { ctx.render.drawnActors = ctx.render.visibleActors; ctx.render.drawnVisual = ctx.render.visualActors; }
    return ctx.render.captureView;
  };
  return {
    /** Turn the camera away from the player's look (rad; yaw right, pitch up), or null for the player's own view.
     *  The view only: the player, its aim and the simulation do not see it. Returns what is set. */
    setViewTurn(turn: ViewTurn | null): ViewTurn | null {
      const v = setView(turn ? { yaw: turn.yaw, pitch: turn.pitch, shift: [0, 0, 0] } : null);
      return v ? { yaw: v.yaw, pitch: v.pitch } : null;
    },
    /** A free capture camera: a turn from the player's look and a shift from its eye (m: right, up, back, in the
     *  frame of the player's yaw), kept out of walls (WALL_MARGIN_M short of the first one). Null for the player's
     *  own view. The view only, like setViewTurn. */
    setCaptureView(view: FreeView | null): FreeView | null {
      return setView(view);
    },
    /** The presented canvas as base64 (no data: prefix), as PNG or, with `quality` (0..1), as JPEG: a kept view
     *  at a tenth of a PNG's size. Call it right after captureViewStep, like presentedShot. */
    viewShot(quality?: number): string {
      const canvas = ctx.boot.handle.renderer.domElement as HTMLCanvasElement;
      const url = quality === undefined ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', quality);
      return url.slice(url.indexOf(',') + 1);
    },
    /**
     * Play the open replay forward to the next view worth keeping on this pass and stop there, drawn, with the GPU
     * idle. `kept` is false when the replay ended or `max` frames passed first. `pose` is the camera's as drawn
     * (pos, dir), `view` the capture camera in force, `mismatches` the frames on the way whose simulation state
     * did not match the recording's (0 on a sound replay, whatever the view). The picker belongs to the open
     * replay and the (seed, pass, shift) asked for: a new replay or another pass starts it afresh.
     */
    async captureViewStep(o: CaptureViewOpts = {}) {
      const session = ctx.demo.replaySession;
      if (!session) throw new Error('captureViewStep: no replay open (demoReplayOpen first)');
      const seed = o.seed ?? 1, pass = o.pass ?? 0, shift = !!o.shift, max = Math.max(1, Math.floor(o.max ?? 600));
      const key = `${seed}:${pass}:${shift}:${o.metres}:${o.degrees}:${o.frames}`;
      if (!held || held.session !== session || held.key !== key) held = { session, key, picker: createViewPicker(o), drawn: 0 };
      const settle = Math.max(0, Math.floor(o.settle ?? 15));
      let last: { frame: number; stateHash: string; matches: boolean | null } | null = null;
      let mismatches = 0, kept = false;
      let view: FreeView = { yaw: 0, pitch: 0, shift: [0, 0, 0] };
      for (let i = 0; i < max && !session.done; i++) {
        view = shift ? shiftedViewAt(seed, pass, session.frame) : { ...viewTurnAt(seed, pass, session.frame), shift: [0, 0, 0] };
        // Keep the turned look short of straight up or down, whatever the player's own pitch is this frame.
        const own = ctx.player.currentInputFrame?.look?.[1] ?? ctx.player.player.pitch;
        view.pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, own + view.pitch)) - own;
        setView(pass > 0 ? view : null);
        const r = await session.stepOne();
        if (!r) break;
        last = r;
        if (r.matches === false) mismatches++;
        if (++held.drawn <= settle) continue;
        camera().getWorldDirection(DIR);
        const p = camera().position;
        if (held.picker.keep({ pos: [p.x, p.y, p.z], dir: [DIR.x, DIR.y, DIR.z] }, r.frame)) { kept = true; break; }
      }
      await ctx.boot.handle.resolveGpu();
      camera().getWorldDirection(DIR);
      const p = camera().position;
      return {
        kept, frame: last?.frame ?? session.frame - 1, stateHash: last?.stateHash ?? null, matches: last?.matches ?? null,
        mismatches, done: session.done, total: session.total, view, turn: { yaw: view.yaw, pitch: view.pitch },
        pose: { pos: [p.x, p.y, p.z], dir: [DIR.x, DIR.y, DIR.z] },
      };
    },
  };
}
