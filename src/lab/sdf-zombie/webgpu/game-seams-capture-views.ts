// src/lab/sdf-zombie/webgpu/game-seams-capture-views.ts
//
// Extra views of a replayed run, for capture scripts (2026-12-01; scripts/sdf-demo-views.mjs, capture-views.ts).
// Two things, both off unless a script asks:
//
//   the VIEW TURN  ctx.render.viewTurn, a head turn applied to the camera AFTER the tick has aimed it (game-tick.ts,
//                  beside the train's roll and the death camera: "the view only, never the player") and taken
//                  off again at the start of the next tick, so it is in force for the draw alone. The player's
//                  yaw, its aim and everything the simulation reads are untouched, which is what lets a replay be
//                  watched from another direction and still match its recording frame for frame.
//   captureViewStep  plays the open replay (demoReplayOpen) forward until capture-views.ts's picker keeps a view,
//                  with that pass's turn set for every frame on the way, and stops there with the GPU idle so the
//                  canvas IS that view (presentedShot).
import * as THREE from 'three/webgpu';
import { createViewPicker, viewTurnAt, type ViewPickerOpts, type ViewTurn } from './capture-views';
import type { GameContext } from './game-context';

const UP = new THREE.Vector3(0, 1, 0), DIR = new THREE.Vector3();
/** The furthest up or down the turned view may look (rad): short of straight up, where the look flips. */
const PITCH_LIMIT = 1.3;

/** The camera's own aim, kept while it is turned for a draw. */
const OWN = new WeakMap<THREE.Camera, THREE.Quaternion>();

/** After the camera looks along the player's view: the capture's head turn, if one is set (never the player).
 *  The turn is for the DRAW that follows only: restoreViewTurn undoes it before the next tick. */
export function applyViewTurn(ctx: GameContext, camera: THREE.Camera): void {
  const t = ctx.render.viewTurn;
  if (!t) return;
  OWN.set(camera, camera.quaternion.clone());
  camera.rotateOnWorldAxis(UP, -t.yaw);     // yaw positive to the right; a positive turn about +y is to the left
  camera.rotateX(t.pitch);
}

/** At the start of a tick: put a turned camera back on the player's own aim. The simulation reads the camera
 *  before the tick re-aims it (a shot leaves from the weapon model, which hangs off the camera), so a turn left
 *  over from the last draw sent the next shot somewhere else: a turned replay left its recording at the first
 *  shot (measured 2026-12-01, frame 105 of the E1M1 run). A no-op unless a turn was applied. */
export function restoreViewTurn(camera: THREE.Camera): void {
  const own = OWN.get(camera);
  if (!own) return;
  camera.quaternion.copy(own);
  camera.updateMatrixWorld(true);
  OWN.delete(camera);
}

export interface CaptureViewOpts extends ViewPickerOpts {
  seed?: number;
  /** 0 = the player's own view; 1, 2, ... = a second cameraman's (viewTurnAt). */
  pass?: number;
  /** Give up and return (kept: false) after this many frames without a view worth keeping. */
  max?: number;
}

export function createCaptureViewSeams(ctx: GameContext) {
  let held: { session: object; key: string; picker: ReturnType<typeof createViewPicker> } | null = null;
  const camera = () => ctx.boot.handle.camera;
  return {
    /** Turn the camera away from the player's look (rad; yaw right, pitch up), or null for the player's own view.
     *  The view only: the player, its aim and the simulation do not see it. Returns what is set. */
    setViewTurn(turn: ViewTurn | null): ViewTurn | null {
      ctx.render.viewTurn = turn ? { yaw: turn.yaw, pitch: turn.pitch } : null;
      return ctx.render.viewTurn;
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
     * (pos, dir), `turn` the head turn in force, `mismatches` the frames on the way whose simulation state did
     * not match the recording's (0 on a sound replay, whatever the turn). The picker belongs to the open replay
     * and the (seed, pass) asked for: a new replay or another pass starts it afresh.
     */
    async captureViewStep(o: CaptureViewOpts = {}) {
      const session = ctx.demo.replaySession;
      if (!session) throw new Error('captureViewStep: no replay open (demoReplayOpen first)');
      const seed = o.seed ?? 1, pass = o.pass ?? 0, max = Math.max(1, Math.floor(o.max ?? 600));
      const key = `${seed}:${pass}:${o.metres}:${o.degrees}:${o.frames}`;
      if (!held || held.session !== session || held.key !== key) held = { session, key, picker: createViewPicker(o) };
      let last: { frame: number; stateHash: string; matches: boolean | null } | null = null;
      let mismatches = 0, kept = false, turn: ViewTurn = { yaw: 0, pitch: 0 };
      for (let i = 0; i < max && !session.done; i++) {
        turn = viewTurnAt(seed, pass, session.frame);
        // Keep the turned look short of straight up or down, whatever the player's own pitch is this frame.
        const own = ctx.player.currentInputFrame?.look?.[1] ?? ctx.player.player.pitch;
        turn.pitch = Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, own + turn.pitch)) - own;
        ctx.render.viewTurn = pass > 0 ? turn : null;
        const r = await session.stepOne();
        if (!r) break;
        last = r;
        if (r.matches === false) mismatches++;
        camera().getWorldDirection(DIR);
        const p = camera().position;
        if (held.picker.keep({ pos: [p.x, p.y, p.z], dir: [DIR.x, DIR.y, DIR.z] }, r.frame)) { kept = true; break; }
      }
      await ctx.boot.handle.resolveGpu();
      camera().getWorldDirection(DIR);
      const p = camera().position;
      return {
        kept, frame: last?.frame ?? session.frame - 1, stateHash: last?.stateHash ?? null, matches: last?.matches ?? null,
        mismatches, done: session.done, total: session.total, turn,
        pose: { pos: [p.x, p.y, p.z], dir: [DIR.x, DIR.y, DIR.z] },
      };
    },
  };
}
