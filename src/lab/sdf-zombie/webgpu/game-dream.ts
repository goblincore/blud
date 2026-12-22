// src/lab/sdf-zombie/webgpu/game-dream.ts
//
// Run opt-in local diffusion between the forward world and a live weapon draw.

import type { Object3D, Light, RenderTarget } from 'three/webgpu';
import type { GameContext } from './game-context';
import { headQuatOf } from '../rig-bind';
import { snapshotActor, MAX_ACTORS } from './dream-motion';
import { DreamState } from './dream-state';
import { saveReference, type DreamReference } from './dream-reference';
import { dreamSkins, photoSkin } from './dream-skin.wgsl';
import { createDreamRoom } from './dream-room';
import { extractLooks } from './dream-looks';
import { getLook, saveLooks } from './dream-library';
import { createDreamGpu } from './dream-gpu';

export function createDreamDraw(ctx: GameContext) {
  const { scene, camera, renderer } = ctx.boot.handle;
  const params = new URLSearchParams(location.search);
  const replay = params.get('dreamLook');
  let frameSubject = params.get('room') === '1' && (params.get('dreamSolo') === '1' ||
    (!!replay && params.get('dreamPair') === '1'));
  const trackActors = params.get('dreamMotion') !== '0';
  // Start in the normal Q mode. Q remains independent of the visual A/B switch.
  if (!ctx.boot.deferredMode && params.get('dreamSlow') !== '0') ctx.player.bulletTime.on = true;
  const hud = document.createElement('output');
  hud.id = 'dream-status';
  hud.style.cssText = 'position:fixed;bottom:56px;right:12px;background:#100a0bce;color:#ffe9c4;font:12px monospace;z-index:99;padding:5px 9px;pointer-events:none';
  document.body.appendChild(hud);
  const manual = !replay && params.get('dreamRoom') !== '1' && params.get('dreamManual') === '1';
  const stats = Object.assign(new DreamState(manual), { photo: photoSkin, room: params.get('dreamRoom') === '1' });
  stats.select(params.get('dreamMode'));
  const sharp = params.get('dreamSharp') !== '0' && !ctx.boot.deferredMode;
  if (sharp) ctx.render.postAa.setSharpUpscale(true);
  Object.assign(window, { __dream: stats });
  let since = performance.now(), count = 0;
  let fullGpu: ReturnType<typeof createDreamGpu> | undefined;
  let roomGpu: ReturnType<typeof createDreamGpu> | undefined;
  let drawRoom: ReturnType<typeof createDreamRoom> | undefined;
  let reference: DreamReference | undefined;
  let overlay: ReturnType<typeof createDreamGpu> | undefined;
  let library = replay ? 'loading look' : '';
  const collecting = !manual && !replay && !stats.room && trackActors && params.get('dreamCollect') === '1';
  let collected = 0;
  if (collecting) library = '0 captured';
  if (replay) {
    void getLook(replay).then(look => {
      if (!look) { library = 'look unavailable'; return; }
      overlay = createDreamGpu(renderer, false, false, undefined, look);
      library = 'saved look';
    }).catch(() => { library = 'look unavailable'; });
  }
  const notice = document.createElement('output');
  notice.id = 'dream-save-status';
  notice.setAttribute('role', 'status');
  notice.hidden = true;
  notice.style.cssText = 'position:fixed;bottom:20%;left:50%;transform:translateX(-50%);z-index:1000;' +
    'width:max-content;max-width:85vw;padding:12px 18px;border:1px solid;border-radius:5px;' +
    'background:#100e0df5;box-shadow:0 3px 20px #0009;text-align:center;font:600 16px/1.4 monospace;pointer-events:none';
  if (manual) document.body.appendChild(notice);
  let hideNotice = 0;
  function notify(message: string, saved = false) {
    clearTimeout(hideNotice);
    notice.style.color = saved ? '#adf5bf' : '#ffda99';
    notice.value = message;
    notice.hidden = false;
    hideNotice = window.setTimeout(() => { notice.hidden = true; }, 3200);
  }
  let kept = false;
  const completed = (ref: DreamReference) => {
    reference = ref;
    if (manual) {
      kept = false;
      library = 'Unsaved';
      notice.hidden = true;
    }
    if (!collecting) return;
    const looks = extractLooks(ref);
    if (looks.length) void saveLooks(looks).then(n => {
      collected += n;
      library = n ? collected + ' captured' : 'library full';
    }).catch(() => { library = 'storage unavailable'; });
  };
  let saving = false;
  async function keep() {
    if (saving) return notify('Saving…');
    if (stats.busy || stats.canSend(performance.now())) return notify('Generating… Press O when the look appears.');
    if (!reference) return notify('Press I to generate a look first.');
    if (!stats.enabled) return notify('Press \\ to show the generated look before saving.');
    const label = 'Look #' + stats.received;
    if (kept) return notify('★ Already saved to Kept · ' + label, true);
    const source = reference;
    const looks = extractLooks(source);
    if (!looks.length) return notify('No zombie in view. Move closer and press I again.');
    for (const look of looks) look.kept = 1;
    saving = true;
    library = 'Saving…';
    notify(library);
    try {
      const saved = await saveLooks(looks);
      if (reference !== source) return;
      kept = saved > 0;
      library = kept ? '★ Saved to Kept' : 'Library full';
      if (kept) notify('★ Saved to Kept · ' + label, true);
      else notify('Library full. Free space in Kept and press O again.');
    } catch {
      if (reference === source) {
        library = 'Save failed';
        notify('Save failed. Check browser storage and press O again.');
      }
    } finally {
      saving = false;
    }
  }
  window.addEventListener('keydown', e => {
    if (e.repeat || e.ctrlKey || e.metaKey) return;
    if (manual && !e.shiftKey && !e.altKey && !(e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches('input,select,textarea')))) {
      if (e.code === 'KeyI' && !saving && !stats.busy) {
        notice.hidden = true;
        stats.requestOnce();
      }
      if (e.code === 'KeyO') void keep();
      if (e.code === 'KeyM') ctx.demo.wanderFrozen = !ctx.demo.wanderFrozen;
    }
    if (e.code === 'KeyY' && e.shiftKey) {
      if (reference) saveReference(reference);
      return;
    }
    if (e.code === 'KeyY' && e.altKey && dreamSkins) stats.photo = !stats.photo;
    if (e.code === 'KeyY' && !e.altKey && !e.shiftKey) stats.cycle();
    if (e.code === 'Backslash') stats.toggle();
  });
  const masks = new Map<Object3D, number>();
  const lights = new Map<Object3D, number>();
  return (world: (beforeDraw?: () => void) => void) => {
    // The player and rig are initialized after the renderer is installed.
    // Frame the whole body once, then leave the camera under player control.
    if (frameSubject && ctx.demo.frameCount > 0 && ctx.weapon.viewModelAnchor) {
      ctx.player.player.pitch = -0.28;
      ctx.player.reticleHidden = true;
      ctx.weapon.viewModelAnchor.visible = false;
      frameSubject = false;
    }
    if (dreamSkins) {
      for (const a of ctx.world.actors) {
        const cfg = a.view.uniforms.faceCfg.value;
        if (cfg.x === 4) cfg.y = Number(stats.photo);
      }
    }
    const now = performance.now();
    stats.frames++;
    count++;
    if (now - since >= 500) {
      stats.fps = Math.round(count * 1000 / (now - since));
      since = now;
      count = 0;
      const state = !stats.enabled ? 'off' : stats.retry > now ? 'worker unavailable' :
        stats.received ? stats.ms + ' ms · #' + stats.received : 'warming';
      if (manual) {
        const current = stats.busy ? 'Generating…' : stats.retry ? 'Failed · I retry' :
          !stats.enabled ? 'Base' : stats.received ? '#' + stats.received : 'Ready';
        hud.value = [current, stats.busy || !stats.enabled ? '' : library, 'I generate',
          reference && stats.enabled && !stats.busy && !kept ? 'O save' : '', ctx.demo.wanderFrozen ? 'M move' : 'M freeze',
          '\\ compare'].filter(Boolean).join('  ·  ');
      } else if (replay && !stats.room) {
        hud.value = (stats.enabled ? library : 'studio') + '  ·  ' + stats.fps + ' fps  ·  \\ compare';
      } else hud.value = (stats.room ? 'SD Room ' : 'SD ') + state + '  ·  game ' + stats.fps + ' fps  ·  Y ' + stats.label +
        (dreamSkins ? (stats.photo ? ' · ⌥Y screenshot' : ' · ⌥Y studio') : '') + (sharp ? ' + 2×' : '') + '  ·  Q ' + (ctx.player.bulletTime.on ? 'slow' : 'normal') + '  ·  \\ SD' + (library ? ' · ' + library : '');
    }
    const post = ctx.render.postAa;
    if (!stats.enabled || document.hidden || !ctx.weapon.viewModelAnchor || !post.fxaa) return world();
    const target = post.captureTarget;
    // Leave lights under the rig in the original light list, including muzzle flash.
    const rig = ctx.weapon.viewModelAnchor;
    rig.traverseVisible(o => {
      if ((o as Light).isLight) return;
      masks.set(o, o.layers.mask);
      o.layers.mask = 0;
    });
    // Warm-up draws use the loader camera before the first player tick.
    const send = (!replay || stats.room) && ctx.demo.frameCount > 0 && stats.canSend(now), amount = stats.amount(now);
    let room: RenderTarget | undefined;
    try {
      world(stats.room && (send || amount > 0) ? () => {
        drawRoom ??= createDreamRoom(ctx);
        room = drawRoom(target);
      } : undefined);
    } finally {
      for (const [o, mask] of masks) o.layers.mask = mask;
    }
    const oldTarget = renderer.getRenderTarget(), auto = renderer.autoClear;
    const background = scene.background, original = camera.layers.mask;
    try {
      const actors = overlay || (!stats.room && trackActors) ? ctx.render.drawnActors.slice(0, MAX_ACTORS).map(a => {
        const { yaw } = a.pose();
        const actor = snapshotActor(a.id, a.drawnBody().clusters, yaw, headQuatOf(a.boundRig(), yaw));
        actor.zombie = a.characterName() === 'zombie';
        return actor;
      }) : [];
      // The raw march contains intentional checkerboard holes. Match the resolved
      // surface used by the forward composite, or valid faces get split into tiles.
      const layerOutput = ctx.render.sdfLayer;
      const flesh = layerOutput.upscaleStage?.output.texture ?? layerOutput.marchTarget.texture;
      if (!replay || stats.room) {
        const gpu = stats.room ? (roomGpu ??= createDreamGpu(renderer, sharp, true, completed))
                               : (fullGpu ??= createDreamGpu(renderer, sharp, false, completed));
        const job = gpu(target, camera, amount, send, flesh, stats.room ? [] : actors,
                        stats.transition(now), stats.feedback(now), room, manual ? stats.received : 0);
        if (job) void stats.track(job, now, () => performance.now());
      }
      overlay?.(target, camera, 1, false, flesh, actors);
      // Render only the held objects and their usual lights over the same color and depth.
      // No clearing, re-lighting of the world, or changes to the live weapon animation.
      if (!masks.size) return;
      const layer = 30;
      scene.traverseVisible(o => {
        if ((o as Light).isLight && (o.layers.mask & original)) {
          lights.set(o, o.layers.mask);
          o.layers.enable(layer);
        }
      });
      for (const [o, mask] of masks) if (mask & original) o.layers.set(layer);
      camera.layers.set(layer);
      scene.background = null;
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      renderer.render(scene, camera);
    } finally {
      renderer.autoClear = auto;
      renderer.setRenderTarget(oldTarget);
      scene.background = background;
      camera.layers.mask = original;
      for (const [o, mask] of masks) o.layers.mask = mask;
      for (const [o, mask] of lights) o.layers.mask = mask;
      masks.clear();
      lights.clear();
    }
  };
}
