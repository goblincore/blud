// src/lab/sdf-zombie/webgpu/dream-back-studio.ts
//
// Stage the two rear cameras and publish their paint together in the creature studio.

import { Matrix4, Vector3, Quaternion } from 'three/webgpu';
import { createCrowdGpu } from './dream-crowd-gpu';
import { requestPainting } from './dream-gpu';
import { extractLooks, type DreamLook } from './dream-looks';
import { backSeed, matchBack } from './dream-back';
import type { GameContext } from './game-context';

type Layer = ReturnType<typeof createCrowdGpu>;
type Frame = Parameters<Layer>;
const angles = [0, 60, 130, 180, 230, 300];
const width = 640, height = 480;

export function createBackStudio(ctx: GameContext, notify: (text: string, ok?: boolean) => void,
                                 act: (action: 'paint' | 'turn') => void) {
  const { renderer } = ctx.boot.handle;
  let index = 0;
  let layers: Layer[] = [];
  let views: DreamLook[] = [];
  let pending: { front: Layer; first?: Layer; wait: number; drawing: boolean } | undefined;
  let dirty = false;
  const hint = document.createElement('div');
  hint.style.cssText = 'position:fixed;right:12px;top:60px;z-index:100;display:flex;gap:6px';
  document.body.appendChild(hint);
  function button(label: string, action: 'turn' | 'paint') {
    const el = document.createElement('button');
    el.style.cssText = 'background:#211914ea;border:1px solid #796142;border-radius:4px;padding:7px 10px;color:#ffe1af;font:600 13px system-ui;cursor:pointer';
    el.textContent = label;
    el.onclick = () => {
      el.blur();
      act(action);
    };
    hint.appendChild(el);
    return el;
  }
  const turn = button('Turn · ⇧J', 'turn');
  const paint = button('Paint back · ⇧B', 'paint');
  function sync() {
    turn.disabled = paint.disabled = !!pending;
    paint.textContent = pending ? 'Front locked · Back ' + (pending.first ? 2 : 1) + '/2…'
      : (layers.length ? 'Reroll back' : 'Paint back') + ' · ⇧B';
    turn.textContent = 'Turn · ' + angles[index] + '° · ⇧J';
  }
  function rotate(i: number) {
    const subject = ctx.world.actors[0];
    if (!subject) return;
    index = i;
    const { pos: [x,,z], yaw } = subject.pose();
    const radians = angles[index]! * Math.PI / 180 + yaw;
    const radius = subject.characterName() === 'windlass' || subject.characterName() === 'windlass-yoke'
      ? 3.67 : subject.characterName().startsWith('windlass') ? 3.47 : 3;
    const player = ctx.player.player;
    player.pos = [x + radius*Math.sin(radians), 0, z + radius*Math.cos(radians)];
    player.yaw = -radians;
    player.pitch = subject.characterName().startsWith('windlass') ? -.14 : -.28;
    sync();
  }
  function replace(backs: DreamLook[] = [], changed = false) {
    const next = backs.map(view => createCrowdGpu(renderer, [view]));
    for (const layer of layers) layer.dispose();
    views = backs;
    layers = next;
    dirty = changed;
    sync();
  }
  function begin(front: DreamLook) {
    if (pending) return;
    pending = { front: createCrowdGpu(renderer, [front]), wait: 4, drawing: false };
    rotate(2);
  }
  function finish(ok: boolean) {
    pending?.front.dispose();
    pending?.first?.dispose();
    pending = undefined;
    rotate(ok ? 3 : 0);
    notify(ok ? 'Front locked · O saves a new copy · ⇧J to turn' : 'Back failed · Previous look preserved · ⇧B to retry', ok);
  }
  let candidate: DreamLook | undefined;
  async function capture(job: NonNullable<typeof pending>, [target, camera, march, actors]: Frame) {
    const actor = actors[0];
    if (!actor) throw Error('No subject in the rear camera');
    const vp = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).toArray();
    const seed = (layer: Layer) => layer.seed(target, camera, march, actor, width, height);
    const [input, prior] = await Promise.all([seed(job.front), job.first && seed(job.first)]);
    const { lock, covered } = backSeed(input, prior);
    if (covered < 4000) throw Error('Incomplete rear capture');
    const { pixels } = await requestPainting(input, width, 0, 'back');
    matchBack(input, lock, pixels);
    const view = extractLooks({ input, result: pixels, width, height, actors: [actor], vp, pose: '', roomOnly: false })[0];
    if (!view) throw Error('No rear samples');
    if (!job.first) {
      candidate = view;
      job.first = createCrowdGpu(renderer, [view]);
      job.wait = 4;
      job.drawing = false;
      rotate(4);
    } else {
      replace([candidate!, view], true);
      candidate = undefined;
      finish(true);
    }
  }
  function draw(...frame: Frame) {
    const [, camera,, actors] = frame;
    if (pending && !pending.drawing && pending.wait > 1) rotate(index);
    if (pending && !pending.drawing && --pending.wait <= 0) {
      pending.drawing = true;
      void capture(pending, frame).catch(error => {
        console.error('[paint back]', error);
        candidate = undefined;
        finish(false);
      });
    }
    if (!layers.length) return;
    const torso = actors[0]?.regions.find(r => r.limb === 'torso');
    if (!torso) return;
    const dir = camera.position.clone().sub(new Vector3(...torso.center))
      .applyQuaternion(new Quaternion(...torso.orientation).invert());
    const yaw = Math.atan2(dir.x, dir.z);
    // Keep a fixed order so the spine never pops when yaw crosses 180°. Leave
    // the head-on view completely untouched, including silhouette pixels.
    const strength = layers.map((_, i) => {
      const dot = Math.cos(yaw - angles[i ? 4 : 2]! * Math.PI / 180);
      const t = Math.min(1, Math.max(0, (dot + .35) / .92));
      return t*t*(3-2*t);
    });
    const blend = Math.min(1, Math.max(0, .5 - 2 * Math.sin(yaw)));
    if (strength[0]) layers[0]!(frame[0], camera, frame[2], actors, frame[4], strength[0]);
    if (strength[1]) layers[1]!(frame[0], camera, frame[2], actors, frame[4],
      strength[1] * (1 - (1 - blend) * strength[0]!));
  }
  return { replace, draw, begin, turn: () => rotate((index+1) % angles.length),
    reset: () => rotate(0), saved: () => { dirty = false; },
    get turned() { return index !== 0; }, get busy() { return !!pending; }, get views() { return views; }, get dirty() { return dirty; } };
}
