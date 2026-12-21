// src/lab/sdf-zombie/webgpu/flail/controller.ts
//
// Drive flail input, swing timing, impact feedback and weapon presentation from the game loop.

import * as THREE from 'three/webgpu';
import type { GameContext } from '../game-context';
import { flailTearOn, setFlailTear } from '../../torn-lips';
import { fleshBitsOn, setFleshBitsOn } from '../../flesh-bits';
import { slotLowerAmount, slotReady } from '../game-weapon-slots';
import { loopBlocksInput, ownsSlot } from '../game-loop';
import {
  cancelFlailSwing, comboSide, makeFlailSwing, stepFlailSwing, type FlailSide, type FlailSwing,
} from '../flail-swing';
import {
  clearTime, clearView, contact, impactKick, impactOutputs, makeImpactState, stepImpact, timeScale,
} from '../flail-impact';
import { bloodHit, makeFlailBlood, setBloodLevel, stepBlood } from '../flail-blood';
import { triggerAdrenalineRush } from '../game-bullet-time';
import type { FlailDeps, FlailWeapon } from './contract';
import { createFlailModel } from './model';
import { createFlailStrike } from './strike';
import { createChainPose } from './chain-pose';
import { createFlailProjection } from './projection';
import { createFlailBlur } from './blur';

export function createFlail(ctx: GameContext, deps: FlailDeps): FlailWeapon {
  const model = createFlailModel(ctx);
  const { rig, bloodU, syncFill } = model;
  const blood = makeFlailBlood();
  const combat = createFlailStrike(ctx, deps);
  const projection = createFlailProjection(ctx, model);
  let swing: FlailSwing = makeFlailSwing();
  let click = false, held = false;
  let hitStopOn = true, impactFxOn = true;
  /** THE IMPACT FEEL (flail-impact.ts): the time channel and the view springs, stepped on UNSCALED dt. */
  const impact = makeImpactState();
  let lastScale = 1, contacts = 0;
  /** The UNSCALED step timeScale() was given this tick: the blur's velocities are the drawn motion over the
   *  time the viewer saw pass, so the hit-stop's near-frozen frames read as near-still (no smear). */
  let rawDt = 0;
  function publishImpact(): void {
    const o = impactOutputs(impact), w = ctx.weapon.impact;
    w.pitch = o.cameraPitch;
    w.shake[0] = o.shake[0]; w.shake[1] = o.shake[1]; w.shake[2] = o.shake[2];
    w.fovDeg = o.fovDeg;
  }

  const pose = createChainPose(model, impact);
  const blur = createFlailBlur(ctx, model, pose);
  let clock = 0;
  function onContact(side: FlailSide, anyHead: boolean): void {
    // THE IMPACT (flail-impact.ts): the hit-stop and slow tail (setHitStop), the camera kick, judder, FOV
    // punch, rig kick and chain relax (setImpactFx). Replaces the old 0.02 rad recoilPitch kick.
    contact(impact, impactKick(side, anyHead), { time: hitStopOn, view: impactFxOn });
    contacts++;
    triggerAdrenalineRush(ctx, 'flail');   // ADRENALINE (adrenaline.ts): a connecting strike starts the rush too
    // BLOOD (flail-blood.ts): one contact, one dose — ×1.5 on H, ×1.3 when any hit was a head hit.
    bloodHit(blood, side, anyHead);
    bloodU.value = blood.level;
    ctx.weapon.shotAlert = true;
  }

  /** The side of a strike that fired THIS tick (draw pins the ball on its impact), else null. */
  let strikeNow: FlailSide | null = null;
  window.addEventListener('blur', () => { held = false; });
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== ctx.boot.canvas) held = false;
  });

  return {
    onMouseDown(button) {
      if (ctx.weapon.slotState.live !== 'flail') return false;
      if (button === 0) { click = true; held = true; }
      return true;
    },
    onMouseUp(button) { if (button === 0) held = false; },
    tick(dt) {
      if (!rig.visible) { swing = cancelFlailSwing(swing); click = false; pose.reset(); return; }
      clock += dt;
      const ready = ctx.weapon.slotState.live === 'flail' && slotReady(ctx.weapon.slotState) && !loopBlocksInput(ctx);
      strikeNow = null;
      if (!ready) {
        if (swing.phase === 'swing') pose.reset();   // cancelled mid-swing: the bolt is about to snap
        swing = cancelFlailSwing(swing);
      } else {
        const r = stepFlailSwing(swing, { click, held }, dt);
        swing = r.state;
        for (const side of r.strikes) { combat.strike(side, impactFxOn, onContact); strikeNow = side; }
      }
      click = false;
      pose.draw(dt, swing, clock, strikeNow, combat.lastStrike);
    },
    updateRig() {
      const lower = slotLowerAmount(ctx.weapon.slotState, 'flail');
      // The holster travel, plus the impact's rig kick (flail-impact.ts: back, up, pitched up, rolled —
      // all 0 at rest and with setImpactFx(false)).
      const k = impactOutputs(impact).rig;
      rig.position.set(k.pos[0], -0.42 * lower + k.pos[1], 0.06 * lower + k.pos[2]);
      rig.rotation.set(THREE.MathUtils.degToRad(38) * lower + k.rot[0], k.rot[1], k.rot[2]);
      // Hidden for a scripted sequence (game-sequence.ts); a hidden rig also cancels any swing in tick().
      rig.visible = lower < 0.999 && ownsSlot(ctx, 'flail') && !ctx.world.sequence?.started;
    },
    timeScale(dt) {
      rawDt = dt;
      lastScale = timeScale(impact, dt);
      stepImpact(impact, dt);
      publishImpact();
      // The blood dries on the UNSCALED step (simulated time as the player lives it).
      stepBlood(blood, dt);
      bloodU.value = blood.level;
      return lastScale;
    },
    phase: () => swing.phase,
    click() { click = true; },
    hold(on) { held = on; },
    setHitStop(on) { hitStopOn = on; if (!on) { clearTime(impact); lastScale = 1; } },
    setImpactFx(on) { impactFxOn = on; if (!on) { clearView(impact); publishImpact(); } },
    setTear(on) { setFlailTear(on); return flailTearOn(); },
    setFleshBits(on) { setFleshBitsOn(on); return fleshBitsOn(); },
    impactDebug() {
      const o = impactOutputs(impact);
      return {
        timeScale: lastScale, stopLeft: impact.stopLeft, slowOn: impact.slowOn, slowT: impact.slowT,
        pitch: o.cameraPitch, shake: o.shake, fovDeg: o.fovDeg, cameraFov: ctx.boot.handle.camera.fov,
        rig: o.rig, recoilPitch: ctx.weapon.recoilPitch, hitStopOn, fxOn: impactFxOn, contacts,
      };
    },
    toScreen: projection.toScreen,
    refreshLights: blur.refreshLights,
    syncFill,
    blurSubjects: () => blur.blurSubjects(rawDt, swing.phase),
    setBlur: blur.setBlur,
    setBlood(level) { setBloodLevel(blood, level); bloodU.value = blood.level; },
    debug: () => ({
      phase: swing.phase, side: swing.side, swingId: swing.swingId,
      strikes: combat.strikes, lastStrike: combat.lastStrike, nextSide: comboSide(swing),
      ...pose.debug(), ndc: projection.ndcNow(), blur: blur.debug(), blood: blood.level,
    }),
  };
}
