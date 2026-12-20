// src/lab/sdf-zombie/webgpu/game-chainsaw.ts
//
// Coordinate slot 9 input, aim drift, combat and the first-person chainsaw rig.

import type { Vec3 } from '../types';
import type { GameContext } from './game-context';
import { loopBlocksInput } from './game-loop';
import { aimFrustum } from './game-weapon-rig';
import { slotReady } from './game-weapon-slots';
import { SAW_WALLS } from './march/saw-walls';
import { makeSawAngle, sawAngleNormal, stepSawAngle } from './chainsaw/angle';
import { createSawCombat } from './chainsaw/combat';
import { sawContact } from './chainsaw/contact';
import type { ChainsawDeps, ChainsawHarness } from './chainsaw/contract';
import { NO_PULL, stepSawDrift } from './chainsaw/drift';
import { chainSpeed, makeSaw, sawPhase, stepSaw } from './chainsaw/pose';
import { createSawRig } from './chainsaw/rig';
import { sliceZombie } from './chainsaw/slice';
import { spraySawSlice } from './chainsaw/spray';

export type { ChainsawDebug, ChainsawDeps, ChainsawHarness } from './chainsaw/contract';
export { SAW_LOOK } from './chainsaw/model';
export { SAW_BLOOD_LOOK } from './chainsaw/materials';

export function createChainsawHarness(ctx: GameContext, deps: ChainsawDeps): ChainsawHarness {
  const rig = createSawRig(ctx);
  let state = makeSaw();
  // A/B seam for contact and animation diagnostics; default gameplay uses aim-driven angle.
  const params = new URLSearchParams(window.location.search);
  const autoBladeAngle = params.get('sawangle') !== '0';
  const pullEnabled = params.get('sawpull') !== '0';
  const combat = createSawCombat(ctx, deps, {
    pullEnabled, sliceEnabled: SAW_WALLS && params.get('sawslice') !== '0',
    sliceZombie, spraySawSlice,
  });
  let drift = NO_PULL;
  let bladeAngle = makeSawAngle();
  let bladeNormal: Vec3 = [0, 1, 0];
  let poseDt = 0;
  let held = false, chainU = 0;
  /** The session's latch: slot 9 has been asked for at least once. */
  let everEquipped = false;
  const armed = () => ctx.weapon.slotState.live === 'chainsaw' && slotReady(ctx.weapon.slotState) && !loopBlocksInput(ctx)
    && !ctx.world.sequence?.started;
  const release = () => { held = false; };
  /** A release the canvas listeners never see. Queued as the recorded release event, so a replay lets go where the
   *  live run did; a replay itself is not the player's to interrupt. (No queue: a stub ctx; let go at once.) */
  const lostRelease = () => {
    if (!held || ctx.demo?.replayActive) return;
    const q = ctx.weapon.pendingMouse as string[] | undefined;
    if (q) q.push('x0'); else release();
  };
  const onBlur = () => lostRelease();
  const onLock = () => { if (document.pointerLockElement !== ctx.boot.canvas) lostRelease(); };
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onLock);

  return {
    get drift() { return drift; },
    onMouseDown(button) {
      if (ctx.weapon.slotState.live !== 'chainsaw') return false;
      if (button === 0 && armed()) held = true;
      return true;
    },
    onMouseUp(button) { if (button === 0) held = false; },
    tick(dt) {
      if (ctx.weapon.slotState.target === 'chainsaw' || ctx.weapon.slotState.live === 'chainsaw') everEquipped = true;
      if (!armed()) release();
      // Apply the last contact before tracing this step. Camera steering reads only the player's input.
      const { contact, actorId, bone } = combat;
      if (pullEnabled && (drift !== NO_PULL || (held && actorId !== undefined && contact))) {
        const player = ctx.player?.player;
        drift = stepSawDrift(drift, held && player && contact && actorId === contact.actorId ? {
          chain: contact.chain, age: combat.age, near: combat.near, bone, distance: contact.dist, smallTarget: combat.smallTarget,
          yaw: player.yaw, pitch: player.pitch, frustum: aimFrustum(ctx),
        } : null, dt);
      }
      const aim = deps.aimDir();
      const steer = drift === NO_PULL ? aim : deps.aimDir(true);
      combat.trackPress(held, steer);
      bladeAngle = held && autoBladeAngle ? stepSawAngle(bladeAngle, steer, dt) : { angle: 0, previousAim: steer };
      bladeNormal = combat.normal ?? sawAngleNormal(aim, bladeAngle.angle);
      const next = held ? sawContact(deps.eye(), aim, state.rev, deps.traceMelee, bladeNormal) : null;
      const through = combat.step(next, state.through > 0, dt, steer);
      poseDt += dt;
      state = stepSaw(state, { held, biting: combat.contact !== null, through }, dt);
      chainU += chainSpeed(state, combat.bone) * dt / rig.pitch;
    },
    updateRig() {
      rig.update(state, combat.bone, combat.normal ?? bladeNormal, held, poseDt, chainU, combat.blood);
      poseDt = 0;
    },
    syncFill: rig.syncFill,
    refreshLights: rig.refreshLights,
    press() { if (!armed()) return false; held = true; return true; },
    release,
    pull: () => combat.pull(state.bite),
    cut: combat.stamp,
    through: combat.through,
    setBlood: combat.setBlood,
    setFlesh: combat.setFlesh,
    everEquipped: () => everEquipped,
    debug: () => ({
      drift, bone: combat.bone, phase: sawPhase(state), rev: state.rev, bite: state.bite, held, chainU,
      rig: rig.debug(), ...combat.debug(),
    }),
    dispose() {
      combat.endBite();
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerlockchange', onLock);
      rig.dispose();
    },
  };
}
