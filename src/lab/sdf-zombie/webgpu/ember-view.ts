// src/lab/sdf-zombie/webgpu/ember-view.ts
//
// Draws the imps' fireballs, the fire in their hands and what both leave behind: ../ember-ball.ts's sprites as one
// world-space quad mesh, shaded by ember.wgsl.ts. Also finds the hand (the open palm of the throwing arm) and hands the
// lights to rocket-light.ts.
//
// One mesh refilled each tick, one pipeline, built at boot with the rest of characterEffects.scene so the first throw
// compiles nothing. That scene draws after the SDF composite against the finished depth, so bodies and walls hide it and
// it never goes under the flesh.
import * as THREE from 'three/webgpu';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { attribute, float, linearDepth, select, uniform, vec4, wgslFn } from 'three/tsl';
import { EMBER_KIND, chargeOf, climberEmbers, emberLights, emberSprites, makeEmbers, stepEmbers, type EmberBall, type EmberCharge, type EmberClimber, type EmberSprite, type EmberState } from '../ember-ball';
import { IMP_TUNING } from '../fireball';
import { characterEntry } from '../character-registry';
import { boneFrames } from '../rig-frames';
import { qRotate } from '../vec';
import type { Vec3 } from '../types';
import { EMBER_HEAT_WGSL, EMBER_NOISE_WGSL, EMBER_SHADE_WGSL } from './ember.wgsl';
import { softParticleFade } from './soft-fade';
import type { GameContext } from './game-context';

/** Quads in the mesh: every loose piece, twelve splats, and a dozen balls and hands at once. */
const CAPACITY = 480;
/** How far a splat is drawn nearer the eye than the surface it is on (m): past a wall's relief. */
const SPLAT_PROUD = 0.06;

interface Live { state: EmberState; charges: Map<number, EmberCharge>; view: EmberView | null }
const LIVE = new WeakMap<GameContext, Live>();
export function embersOf(ctx: GameContext): Live {
  let l = LIVE.get(ctx);
  if (!l) LIVE.set(ctx, l = { state: makeEmbers(), charges: new Map(), view: null });
  return l;
}

const ballsOf = (ctx: GameContext): EmberBall[] => ctx.weapon.fireballs.filter(b => b.look !== 'rocket');

/** Where a climber's hand-fire burns from his wrist (m): out of the surface, and ahead of him, clear of his own forearm. */
const POISE_AT = { out: 0.05, ahead: 0.14 };

/** The climbers' claws this frame (climberEmbers). */
function climbersNow(ctx: GameContext): EmberClimber[] {
  const out: EmberClimber[] = [];
  for (const a of ctx.world.actors) {
    const tilt = a.boundRig().rig.tilt, palm = characterEntry(a.characterName()).profile.palm, doing = a.debug().state;
    if (!palm || !tilt || (doing !== 'climb' && doing !== 'lurk' && doing !== 'poise')) continue;
    const frames = boneFrames(a.body, a.boundRig(), a.pose().yaw), claws: Vec3[] = [];
    for (const bone of [palm.bone, palm.bone.replace(/r$/, 'l')]) { const f = frames.get(bone); if (f) claws.push([...f.pos]); }
    out.push({ claws, out: qRotate(tilt, [0, 1, 0]), doing });
  }
  return out;
}

/** The fire building in each thrower's palm this frame. */
function chargesNow(ctx: GameContext): Map<number, EmberCharge> {
  const out = new Map<number, EmberCharge>();
  for (const a of ctx.world.actors) {
    const profile = characterEntry(a.characterName()).profile, palm = profile.palm;
    if (!palm) continue;
    const mind = a.debug();
    // Gathering himself over the player's head: fire in both hands, ahead of them so it shows past his arms.
    const tilt = a.boundRig().rig.tilt;
    if (mind.state === 'poise' && tilt) {
      const yaw = a.pose().yaw, frames = boneFrames(a.body, a.boundRig(), yaw);
      const out3 = qRotate(tilt, [Math.sin(yaw) * POISE_AT.ahead, POISE_AT.out, Math.cos(yaw) * POISE_AT.ahead]);
      for (const [i, bone] of [palm.bone, palm.bone.replace(/r$/, 'l')].entries()) {
        const hand = frames.get(bone);
        if (hand) out.set(a.id + i / 2, { at: [hand.pos[0] + out3[0], hand.pos[1] + out3[1], hand.pos[2] + out3[2]], k: 0.25 + 0.75 * mind.swingT, size: palm.size });
      }
      continue;
    }
    if (mind.state !== 'throw') continue;
    const k = chargeOf(mind.swingT, palm.from, profile.stalkTuning?.throw.fireAt ?? IMP_TUNING.fireAt);
    if (k <= 0) continue;
    const hand = boneFrames(a.body, a.boundRig(), a.pose().yaw).get(palm.bone);
    if (!hand) continue;
    const o = qRotate(hand.quat, palm.at);
    out.set(a.id, { at: [hand.pos[0] + o[0], hand.pos[1] + o[1], hand.pos[2] + o[2]], k, size: palm.size });
  }
  return out;
}

export interface EmberView { object: THREE.Mesh; sync(sprites: readonly EmberSprite[], t: number, camera: THREE.Camera): void }

export function createEmberView(): EmberView {
  const geometry = new THREE.BufferGeometry();
  const buffer = (n: number) => { const a = new THREE.BufferAttribute(new Float32Array(CAPACITY * 4 * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const position = buffer(3), corner = buffer(2), look = buffer(4);
  const index = new Uint16Array(CAPACITY * 6);
  for (let i = 0; i < CAPACITY; i++) index.set([0, 1, 2, 0, 2, 3].map(k => i * 4 + k), i * 6);
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  geometry.setAttribute('position', position); geometry.setAttribute('emberP', corner); geometry.setAttribute('emberLook', look);
  // One quad of no size, shown until it has been drawn once: the boot warm-up's real frame (game-render-warmup.ts) then
  // builds the pipeline. Left to the first throw, the build met another compile in progress and the fire never appeared.
  geometry.setDrawRange(0, 6);
  let drawn = false;

  const time = uniform(0);
  const noise = wgslFn(EMBER_NOISE_WGSL), heat = wgslFn(EMBER_HEAT_WGSL);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const lookNode = attribute('emberLook', 'vec4') as any;
  const shaded = wgslFn(EMBER_SHADE_WGSL, [noise, heat] as never)({ p: attribute('emberP', 'vec2'), look: lookNode, t: time } as never) as any;
  const soft = softParticleFade(linearDepth() as never, uniform(0.12) as never) as any;
  // Flame, smoke and glow fade into what they touch; the slag and the splat have an edge of their own.
  const hard = lookNode.x.lessThan(0.5).or(lookNode.x.greaterThan(EMBER_KIND.splat - 0.5).and(lookNode.x.lessThan(EMBER_KIND.splat + 0.5)));
  const material = new MeshBasicNodeMaterial();
  material.colorNode = vec4(shaded.mul((select as any)(hard, float(1), soft))) as never;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  material.transparent = true; material.depthWrite = false; material.depthTest = true;
  material.side = THREE.DoubleSide; material.forceSinglePass = true; material.fog = false; material.toneMapped = false;
  // ember.wgsl.ts returns premultiplied colour.
  material.blending = THREE.CustomBlending; material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor; material.blendDst = THREE.OneMinusSrcAlphaFactor;
  material.blendSrcAlpha = THREE.ZeroFactor; material.blendDstAlpha = THREE.OneFactor;

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'embers'; mesh.frustumCulled = false; mesh.onAfterRender = () => { drawn = true; };
  const R = new THREE.Vector3(), U = new THREE.Vector3(), B = new THREE.Vector3(), E = new THREE.Vector3();
  const A = new THREE.Vector3(), S = new THREE.Vector3(), L = new THREE.Vector3(), C = new THREE.Vector3(), V = new THREE.Vector3();

  return {
    object: mesh,
    sync(sprites, t, camera) {
      time.value = t;
      mesh.visible = sprites.length > 0 || !drawn;
      if (!sprites.length) { if (drawn) return; (position.array as Float32Array).fill(0, 0, 12); position.needsUpdate = true; geometry.setDrawRange(0, 6); return; }
      camera.updateMatrixWorld();
      camera.matrixWorld.extractBasis(R, U, B); E.setFromMatrixPosition(camera.matrixWorld);
      // Far to near in half-metre shelves, and within a shelf as listed (char, loose pieces, then each ball back to front).
      const order = sprites.map((s, i) => ({ s, i, far: s.kind === EMBER_KIND.splat ? 1e6 : Math.round(2 * ((E.x - s.pos[0]) * B.x + (E.y - s.pos[1]) * B.y + (E.z - s.pos[2]) * B.z)) }))
        .sort((a, b) => b.far - a.far || a.i - b.i).slice(-CAPACITY);
      const P = position.array as Float32Array, K = look.array as Float32Array, Q = corner.array as Float32Array;
      let n = 0;
      for (const { s } of order) {
        C.set(s.pos[0], s.pos[1], s.pos[2]); A.set(s.axis[0], s.axis[1], s.axis[2]);
        let w = s.w, h = s.h;
        if (s.kind === EMBER_KIND.splat) {
          L.copy(Math.abs(A.y) < 0.9 ? V.set(0, 1, 0) : V.set(1, 0, 0)).cross(A).normalize(); S.crossVectors(A, L);
          const c = Math.cos(s.roll), d = Math.sin(s.roll);
          V.copy(S).multiplyScalar(c).addScaledVector(L, d); L.multiplyScalar(c).addScaledVector(S, -d); S.copy(V);
        } else if (s.kind === EMBER_KIND.spark || s.kind === EMBER_KIND.tail) {
          // Along its axis as seen from here. End on it is a round thing with its tail standing up: that is how the player
          // meets a ball coming at them, and a card along the flight would be edge on.
          V.subVectors(E, C).normalize();
          const head = s.kind === EMBER_KIND.tail;
          if (head) C.addScaledVector(A, h);
          L.copy(A).addScaledVector(V, -A.dot(V));
          const seen = L.length();
          if (head) L.addScaledVector(U, -Math.max(0, 0.35 - seen));
          if (L.lengthSq() < 1e-8) L.copy(U);
          L.normalize(); S.crossVectors(L, V).normalize();
          h = head ? Math.max(h * seen, w * 1.15) : Math.max(h * seen, w);
          if (head) C.addScaledVector(L, -h);
        } else {
          const c = Math.cos(s.roll), d = Math.sin(s.roll);
          S.copy(R).multiplyScalar(c).addScaledVector(U, d); L.copy(U).multiplyScalar(c).addScaledVector(R, -d);
        }
        for (let k = 0; k < 4; k++) {
          const x = k === 0 || k === 3 ? -1 : 1, y = k < 2 ? -1 : 1, v = n * 4 + k;
          P[v * 3] = C.x + S.x * x * w + L.x * y * h; P[v * 3 + 1] = C.y + S.y * x * w + L.y * y * h; P[v * 3 + 2] = C.z + S.z * x * w + L.z * y * h;
          // Walls are drawn with relief standing proud of the plane the ball struck. Each corner comes toward the eye along its
          // own sight line: the splat wins over the bricks and does not move on screen.
          if (s.kind === EMBER_KIND.splat) {
            V.set(P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!);
            V.lerp(E, Math.min(0.3, SPLAT_PROUD / Math.max(1e-3, V.distanceTo(E))));
            P[v * 3] = V.x; P[v * 3 + 1] = V.y; P[v * 3 + 2] = V.z;
          }
          Q[v * 2] = x; Q[v * 2 + 1] = y;
          K[v * 4] = s.kind; K[v * 4 + 1] = s.heat; K[v * 4 + 2] = s.alpha; K[v * 4 + 3] = s.seed;
        }
        n++;
      }
      geometry.setDrawRange(0, n * 6);
      for (const a of [position, corner, look]) a.needsUpdate = true;
    },
  };
}

/** Built at boot, with the other effects, so warm-up compiles it. */
export function setupEmbers(ctx: GameContext): void {
  const live = embersOf(ctx);
  live.view = createEmberView();
  ctx.vfx.characterEffects.scene.add(live.view.object);
}

/** Once a tick, after the balls have moved and the bodies are posed. */
export function syncEmbers(ctx: GameContext, dt: number): void {
  const live = embersOf(ctx), balls = ballsOf(ctx);
  live.charges = chargesNow(ctx);
  climberEmbers(live.state, dt, climbersNow(ctx));
  stepEmbers(live.state, dt, balls, live.charges);
  live.view?.sync(emberSprites(live.state, balls, live.charges.values()), live.state.t, ctx.boot.handle.camera);
}

/** The lights of the balls in flight and the fire in the hands, for rocket-light.ts. */
export function emberLightsOf(ctx: GameContext): { pos: Vec3; level: number }[] {
  const live = LIVE.get(ctx);
  return live ? emberLights(live.state.t, ballsOf(ctx), live.charges.values()) : [];
}
