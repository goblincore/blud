// src/lab/sdf-zombie/webgpu/game-shotgun-pose.ts
//
// Advance the muzzle effects and pose the shotgun, shells and hands through reload and recoil.

import type { GameContext } from './game-context';
import * as THREE from 'three/webgpu';
import type { Vec3 } from '../types';
import { updateHud } from './game-hud';
import { refillMagazine } from './game-loop';
import { stepFlashLight, stepMuzzleFlash } from './game-muzzle-flash';
import { setShellHold } from './game-arms';
import { CHAMBER_DEPTH_M, LOAD_STAGE_GAP_M, RECOIL, RELOAD, SHELL_LEN_M, ejectedShell, extractStage, extractorOffset, fireRecoil, insertStage, HOLD_POSE_END_SEC, coverRoll, loadCarry, loadHold, recoilAge, reloadPhaseAt, reloadPose, stagedShellCenter, supportHandPose, topLeverAngle, type HandDelta, type HandHold } from './game-viewmodel';
import { aimArms, boreFrameInRig, breechInRig } from './game-weapon-rig';
import { GOBLIN_SKIN } from './goblin-skin';
import { carryWithRecoil } from './recoil-carry';
import { FORE_HAND_REST, GRIP_HAND_REST, GUN_REST } from './game-shotgun-rest';

/** The rig's toward-the-viewer direction: the fore hand's turn rolls its thumb this way. */
const TOWARD_VIEWER = new THREE.Vector3(0, 0, 1);
const Y_UP = new THREE.Vector3(0, 1, 0);
const _tmpV = new THREE.Vector3();

export function stepShotgunPose(ctx: GameContext, dt: number, fireDt: number, reloadDt: number): void {

  ctx.weapon.flashAge += fireDt;
  ctx.weapon.fireAge += fireDt;
  // The flame jets are posed below, after the view-model matrices are current.
  stepFlashLight(ctx);

  // SMOKE. Each live puff drifts, expands and fades; dead ones stay hidden.
  for (const p of ctx.vfx.smokePuffs) {
    if (p.age === Infinity) continue;
    p.age += dt;
    const life = 0.9;
    if (p.age >= life) { p.age = Infinity; p.mesh.visible = false; continue; }
    const u = p.age / life;
    p.mesh.position.addScaledVector(p.vel, dt);
    p.vel.multiplyScalar(1 - 1.6 * dt);      // drag
    p.vel.y += 0.28 * dt;                    // it rises as it cools
    p.mesh.scale.setScalar(0.6 + 2.4 * u);
    p.mesh.rotation.z = p.roll + u * 0.8;
    (p.mesh.material as THREE.MeshBasicMaterial).opacity = 0.42 * (1 - u) * (1 - u * 0.3);
    p.mesh.visible = true;
  }

  // THE VIEW-MODEL POSE: rest + reload delta + recoil delta, composed once so
  // a reload during recoil reads as both rather than one clobbering the other.
  const reloading = ctx.weapon.reloadAge <= RELOAD.totalSec;
  if (reloading) ctx.weapon.reloadAge += reloadDt * ctx.weapon.reloadSpeed;
  const rp = reloading ? reloadPose(ctx.weapon.reloadAge) : { roll: 0, pitch: 0, dy: 0, dz: 0, hinge: 0 };
  // One frame late: the flash frame holds the gun where it fired (recoilAge).
  const rc = fireRecoil(recoilAge(ctx.weapon.fireAge, fireDt), ctx.weapon.fireBarrels);
  if (ctx.weapon.gunGroup) {
    ctx.weapon.gunGroup.rotation.z = THREE.MathUtils.degToRad(GUN_REST.rollDeg + rp.roll + rc.roll);
    ctx.weapon.gunGroup.rotation.x = THREE.MathUtils.degToRad(GUN_REST.pitchDeg + rp.pitch + rc.pitch);
    ctx.weapon.gunGroup.position.set(
      GUN_REST.pos.x,
      GUN_REST.pos.y + rp.dy + rc.dy,
      GUN_REST.pos.z + rp.dz + rc.dz,
    );
  }
  if (ctx.weapon.hingePivot) ctx.weapon.hingePivot.rotation.x = rp.hinge * RELOAD.openRad;
  // The breech locators are read below in RIG space, and they hang off the
  // hinge pivot that was just rotated. Without this the eject would trail the
  // barrels by exactly one frame.
  if (ctx.weapon.gunGroup) ctx.weapon.viewModelAnchor.updateMatrixWorld(true);
  stepMuzzleFlash(ctx);   // the jets follow the barrels through the kick
  if (ctx.weapon.topLeverNode) ctx.weapon.topLeverNode.rotation.y = topLeverAngle(reloading ? ctx.weapon.reloadAge : 0);

  /** Where the fore hand is this frame BEFORE the recoil carries it: the rest
   *  place, or the reload's path while one is running. */
  let foreHandBase: THREE.Vector3 = FORE_HAND_REST;
  /** The fore hand shows its shell-hold pose while the reload carries the fresh cases (set below). Decided every
   *  frame, so a reload cut short (a weapon switch resets reloadAge) can never leave the hold pose up. */
  let shellHold = false;
  ctx.weapon.foreRoll = null;   // only the reload rolls the fore arm (set below)
  if (reloading) {
    // THE BORE BASIS, this frame, in rig space. The cases leave along it,
    // the fresh ones are staged on it, and the hand's two breech keys are
    // derived from it -- all from the same live locators, so nothing here
    // can disagree with where the open barrels actually are.
    const out = new THREE.Vector3(), side = new THREE.Vector3();
    const breech = new THREE.Vector3();
    const haveBore = boreFrameInRig(ctx, out, side);
    const outV: Vec3 = [out.x, out.y, out.z];
    const frame = { out: outV, side: [side.x, side.y, side.z] as Vec3 };
    // Shell meshes run hull +Y / head -Y; the hull points down the bore.
    const qBore = new THREE.Quaternion().setFromUnitVectors(
      Y_UP, _tmpV.copy(out).negate(),
    );

    // THE SUPPORT HAND leaves the fore-end, drops out of frame low-left, and
    // comes back up carrying the fresh cases -- so the reload actually SHOWS
    // a hand doing the loading instead of shells appearing by themselves.
    // Its two keys at the breech are read off the live mouths (loadHold):
    // the authored table put the hand at the bottom of the frame at the seat
    // beat while the cases seated by themselves, which is "magically appear".
    let hold: HandHold | undefined;
    if (haveBore) {
      const mL = new THREE.Vector3(), mR = new THREE.Vector3();
      breechInRig(ctx, 0, mL); breechInRig(ctx, 1, mR);
      const mid: Vec3 = [(mL.x + mR.x) / 2, (mL.y + mR.y) / 2, (mL.z + mR.z) / 2];
      const h = loadHold(mid, outV, frame.side, GOBLIN_SKIN.handRadius);
      const asDelta = (p: Vec3): HandDelta => ({
        dx: p[0] - FORE_HAND_REST.x, dy: p[1] - FORE_HAND_REST.y, dz: p[2] - FORE_HAND_REST.z,
      });
      hold = { stage: asDelta(h.stage), seat: asDelta(h.seat) };
    }
    const sh = supportHandPose(ctx.weapon.reloadAge, hold);
    shellHold = ctx.weapon.reloadAge >= RELOAD.loadStartSec && ctx.weapon.reloadAge < HOLD_POSE_END_SEC;
    // THE COVER-AND-SHOVE (coverRoll): palm down onto the open tubes, back of the hand along `out` (the way the
    // cases came out). The stage key already puts the case heads against that palm: they sit 16 mm ahead of the
    // hand's centre, the palm's face 17 mm.
    if (haveBore) ctx.weapon.foreRoll = { dorsal: out.clone(), w: coverRoll(ctx.weapon.reloadAge), thumbVia: TOWARD_VIEWER };
    const handNow = new THREE.Vector3(
      FORE_HAND_REST.x + sh.dx,
      FORE_HAND_REST.y + sh.dy,
      FORE_HAND_REST.z + sh.dz,
    );
    foreHandBase = handNow;
    if (ctx.weapon.foreHandGroup) {
      ctx.weapon.foreHandGroup.position.copy(handNow); aimArms(ctx);
    }

    // ——— STAGE 1: EXTRACTION, and the INSERT that mirrors it ————————
    // The seated cases are children of Barrels, so they are already carrying
    // the 45 deg tilt. Sliding them along their own LOCAL -Z walks them
    // straight back out of the bores; sliding them the other way seats the
    // fresh ones. Larger z is toward the muzzle. Same nodes for both: a
    // fresh case IS the seated case, arriving.
    const ex = extractStage(ctx.weapon.reloadAge);
    const ins = insertStage(ctx.weapon.reloadAge);
    for (let i = 0; i < ctx.weapon.shellNodes.length; i++) {
      const s = ctx.weapon.shellNodes[i];
      const restZ = ctx.weapon.shellRestZ[i];
      if (!s || restZ === undefined) continue;
      if (ex !== null) {
        s.visible = true;
        s.position.z = restZ - ex * CHAMBER_DEPTH_M;
      } else if (ins !== null) {
        // From staged (tip a gap behind the mouth) to seated.
        s.visible = true;
        s.position.z = restZ - (1 - ins) * (CHAMBER_DEPTH_M + LOAD_STAGE_GAP_M);
      } else {
        // Seated before the extract beat, gone after the hand-off, back
        // once the insert has seated them.
        s.visible = ctx.weapon.reloadAge < RELOAD.extractAtSec || ctx.weapon.reloadAge >= RELOAD.loadSeatSec;
        s.position.z = restZ;
      }
    }
    if (ctx.weapon.extractorNode) {
      ctx.weapon.extractorNode.position.z = ctx.weapon.extractorRestZ - extractorOffset(ctx.weapon.reloadAge);
    }

    // ——— STAGE 2: THE TUMBLE ———————————————————————————————————————
    // Handed off where stage one LEFT the case: its centre half a case
    // length out of the mouth along the bore, on a gun that may be at any
    // point in its swing, and bore-aligned -- not snapped to the rig's -Z
    // with its rear half still inside the tube, which is what clipped.
    for (let i = 0; i < ctx.weapon.ejectedShells.length; i++) {
      const m = ctx.weapon.ejectedShells[i];
      if (!m) continue;
      const k: 0 | 1 = i === 0 ? 0 : 1;
      const e = ejectedShell(ctx.weapon.reloadAge, k, frame, ctx.weapon.reloadSeed);
      if (!e || !haveBore || !breechInRig(ctx, k, breech)) { m.visible = false; continue; }
      m.visible = true;
      const origin = breech.clone().addScaledVector(out, SHELL_LEN_M / 2);
      m.position.set(origin.x + e.x, origin.y + e.y, origin.z + e.z);
      // End over end about the side axis, from the bore-aligned start.
      m.quaternion.setFromAxisAngle(side, e.spin).multiply(qBore);
      const originWorld = (ctx.weapon.aimRig ?? ctx.weapon.viewModelAnchor).localToWorld(origin);
      ctx.weapon.lastEjectOrigin = [originWorld.x, originWorld.y, originWorld.z];
    }

    // FRESH CASES: the rig-space CARRY. They ride rigidly in the hand from
    // wherever it is to their staged spot on the bore axis, and the hand's
    // stage key IS the place that puts them there -- so at the end of the
    // carry each case sits exactly where the barrel-local insert picks it
    // up, and the two stages meet without a jump. Held tips-up at first,
    // rolling onto the bore axis as they arrive.
    const carry = loadCarry(ctx.weapon.reloadAge);
    for (let i = 0; i < ctx.weapon.loadShells.length; i++) {
      const m = ctx.weapon.loadShells[i];
      if (!m) continue;
      const k: 0 | 1 = i === 0 ? 0 : 1;
      if (carry === null || !haveBore || !hold || !breechInRig(ctx, k, breech)) {
        m.visible = false; continue;
      }
      m.visible = true;
      const staged = stagedShellCenter([breech.x, breech.y, breech.z], outV);
      m.position.set(
        handNow.x + staged[0] - (FORE_HAND_REST.x + hold.stage.dx),
        handNow.y + staged[1] - (FORE_HAND_REST.y + hold.stage.dy),
        handNow.z + staged[2] - (FORE_HAND_REST.z + hold.stage.dz),
      );
      const qHeld = new THREE.Quaternion().setFromAxisAngle(side, -0.7).multiply(qBore);
      m.quaternion.copy(qHeld).slerp(qBore, carry);
    }

    if (reloadPhaseAt(ctx.weapon.reloadAge) === 'done') {
      refillMagazine(ctx);   // from the reserve on finite-ammo levels
      ctx.weapon.reloadAge = Infinity;
      if (ctx.weapon.hingePivot) ctx.weapon.hingePivot.rotation.x = 0;
      if (ctx.weapon.topLeverNode) ctx.weapon.topLeverNode.rotation.y = 0;
      if (ctx.weapon.extractorNode) ctx.weapon.extractorNode.position.z = ctx.weapon.extractorRestZ;
      for (let i = 0; i < ctx.weapon.shellNodes.length; i++) {
        const s = ctx.weapon.shellNodes[i];
        const restZ = ctx.weapon.shellRestZ[i];
        if (!s || restZ === undefined) continue;
        s.visible = true;              // loaded gun: two heads at the breech
        s.position.z = restZ;
      }
      if (ctx.weapon.gunGroup) {
        ctx.weapon.gunGroup.rotation.z = THREE.MathUtils.degToRad(GUN_REST.rollDeg);
        ctx.weapon.gunGroup.rotation.x = THREE.MathUtils.degToRad(GUN_REST.pitchDeg);
        ctx.weapon.gunGroup.position.copy(GUN_REST.pos);
      }
      if (ctx.weapon.foreHandGroup) { ctx.weapon.foreHandGroup.position.copy(FORE_HAND_REST); aimArms(ctx); }
      for (const m of ctx.weapon.ejectedShells) m.visible = false;
      for (const m of ctx.weapon.loadShells) m.visible = false;
      updateHud(ctx);
    }
  }
  if (ctx.weapon.arms) setShellHold(ctx.weapon.arms, shellHold && Number.isFinite(ctx.weapon.reloadAge));
  // THE HANDS RIDE THE KICK. They are placed at rest (or by the reload) and the
  // recoil moves only the gun, so the hands used to hang where the fore-end had
  // been. Carry both by the recoil part of the gun's motion; the window runs a
  // little past the recoil so the last frame lands them exactly at rest.
  if (ctx.weapon.fireAge < RECOIL.durationSec + 0.1 && ctx.weapon.gripHandGroup && ctx.weapon.foreHandGroup) {
    const gunRest = { pos: GUN_REST.pos, pitchDeg: GUN_REST.pitchDeg, rollDeg: GUN_REST.rollDeg };
    carryWithRecoil(GRIP_HAND_REST, gunRest, rc, ctx.weapon.gripHandGroup.position);
    carryWithRecoil(foreHandBase, gunRest, rc, ctx.weapon.foreHandGroup.position);
    aimArms(ctx);
  }
}
