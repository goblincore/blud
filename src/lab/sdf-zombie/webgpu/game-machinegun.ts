// src/lab/sdf-zombie/webgpu/game-machinegun.ts
//
// Opt-in machine gun for sustained fire against the same damage path as individual pellets.

import * as T from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GameContext } from './game-context';
import type { GoblinArms } from './game-arms';
import type { Vec3 } from '../types';
import { loopBlocksInput, updateStatus } from './game-loop';
import { updateHud } from './game-hud';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { bindPumpWrist } from './game-wrist';
import { createViewmodelLights } from './viewmodel-lights';
import { viewmodelFovScale, VIEWMODEL_REFERENCE_FOV_DEG } from './game-viewmodel';
import { convergedDir } from './game-weapon-rig';
import { triggerMuzzleFlash } from './game-muzzle-flash';
import { rngStreams, seedFromUnit } from './rng';
import { MACHINEGUN_ROUND, spawnRound } from './game-weapon';
import {
  changeMachineRate,
  freshMachineGun,
  loadMachineGun,
  machineTrigger,
  shootMachineGun,
  stepMachineGun,
} from './machinegun-cycle';
import { machineModel } from './machinegun-model';
import { machineReload, type MachineReload } from './machinegun-reload';

// The belt hand has a separate hammer pose. Both skin and claws follow
// the same authored keys without changing any other weapon's grip.
function bindBeltHand(fore: T.Group, base: T.Vector3) {
  const fingers: T.Mesh[] = [];
  fore.traverse((child) => {
    if (child instanceof T.Mesh) fingers.push(child);
  });
  const rest = fore.quaternion.clone();
  const flat = new T.Quaternion(-0.5, 0.5, 0.5, 0.5);
  const turn = new T.Quaternion(),
    contact = new T.Vector3(),
    away = new T.Vector3();
  const X = new T.Vector3(1, 0, 0),
    Z = new T.Vector3(0, 0, 1),
    Y = new T.Vector3(0, 1, 0);
  return (m: MachineReload, mag: T.Group, lead: T.Vector3, cover: T.Group) => {
    const { reach, clear, lift, strike, peel, spread } = m;
    // Release the lead link. Roll the wrist thumb-up and drop
    // the outside of the fist on the lid. Stay planted through the dip.
    contact.copy(lead).add(away.set(-0.067, 0.054, 0.007));
    // Draw back toward the shoulder so the elbow stays low in frame.
    // Arc over the raised lip on the way in, then follow the hinge exactly.
    contact.lerp(away.set(-0.154, 0.231, -0.096), lift);
    away.set(-0.05, 0.083, 0.092).applyQuaternion(cover.quaternion).add(cover.position);
    contact.lerp(away, strike);
    contact.y += 0.15 * strike * (1 - strike) + 0.08 * peel;
    contact.z += 0.047 * peel + 0.014 * m.lid * strike;
    fore.position.copy(base).add(mag.position).lerp(contact, reach);
    fore.position.x -= 0.165 * clear;
    fore.position.z += 0.082 * clear;
    turn.setFromAxisAngle(Z, 0.26 * lift + 0.145 * (lift - strike) + 0.04 * peel);
    fore.quaternion.setFromAxisAngle(Y, 0.69 * lift).multiply(turn);
    turn.setFromAxisAngle(X, -1.7 * lift);
    fore.quaternion.multiply(turn).multiply(flat);
    fore.quaternion.slerp(rest, 1 - reach);
    for (const mesh of fingers) {
      const keys = mesh.morphTargetDictionary!;
      const weights = mesh.morphTargetInfluences!;
      weights[keys.open!] = spread;
      weights[keys.curl!] = m.curl;
      weights[keys.hammer!] = m.hammer;
    }
  };
}

export type MachineGun = Awaited<ReturnType<typeof createMachineGun>>;

export async function createMachineGun(ctx: GameContext, arms: GoblinArms, env: T.Texture) {
  const [{ gun, poseBolt, barrel, muzzle, mag, cases, cover, poseFeed }, { scene: fore }] = await Promise.all([
    machineModel(env),
    new GLTFLoader().loadAsync('/assets/lab/machinegun-hand.glb'),
  ]);
  const left = arms.left.clone(),
    right = arms.right.clone();
  const rig = new T.Group();
  rig.name = 'machinegun';
  rig.add(gun, left, right);
  for (const shell of cases) rig.add(shell.casing);
  const framing = viewmodelFovScale(VIEWMODEL_REFERENCE_FOV_DEG, 50);
  rig.scale.set(framing, framing, 1);
  rig.visible = false;
  const rear = new T.Group();
  gun.add(fore, rear);
  left.getObjectByName('hand_L')!.visible = left.getObjectByName('handhold_L')!.visible = false;
  const grip = left.getObjectByName('handgrip_L')!;
  const claw = grip.children.find((o) => o instanceof T.Mesh && o.material.name === 'Claw') as T.Mesh;
  fore.traverse((o) => {
    if (o instanceof T.Mesh) o.material = o.material.name === 'Claw' ? claw.material : arms.skin;
  });
  fore.scale.set(1.34, 1.23, 1.3);
  rear.add(right.getObjectByName('hand_R')!);
  rear.quaternion.set(0.5, 0.5, 0.5, 0.5);
  rear.position
    .set(0, -0.09, 0.019)
    .sub(right.getObjectByName('Grip_R')!.position.clone().applyQuaternion(rear.quaternion));
  // Plant the support hand on the magazine and carry it clear during a swap.
  fore.quaternion.set(0.5, -0.5, -0.5, 0.5);
  fore.rotateOnWorldAxis(new T.Vector3(0, 1, 0), -0.55);
  const base = new T.Vector3(0, -0.12, -0.211).sub(
    left.getObjectByName('GripBar_L')!.position.clone().multiply(fore.scale).applyQuaternion(fore.quaternion),
  );
  const poseBeltHand = bindBeltHand(fore, base);
  const heel = left.getObjectByName('Wrist_L')!.position.clone().multiply(fore.scale);
  const bend = new T.Vector3(-0.62, -1, 0);
  const poseLeft = bindPumpWrist(left, 'L', new T.Vector3(-0.165, -0.35, 0.01), bend);
  const poseRight = bindPumpWrist(right, 'R', new T.Vector3(0.26, -0.3, 0.06), new T.Vector3(1, -0.4, 0));
  ctx.weapon.aimRig!.add(rig);
  ctx.boot.deferredApi?.router.register(rig, 'mesh', 'level-only');
  const lights = createViewmodelLights(ctx, { name: 'mg-fill', fillScale: 0.017 });
  lights.ownLights(rig);

  const world = new T.Vector3();
  let s = freshMachineGun(Number(new URLSearchParams(location.search).get('rpm')));
  const equipped = () =>
    ctx.weapon.slotState.live === 'machinegun' &&
    slotReady(ctx.weapon.slotState) &&
    !loopBlocksInput(ctx) &&
    !ctx.world.sequence?.started;

  function muzzlePosition(): Vec3 {
    muzzle.getWorldPosition(world);
    return [world.x, world.y, world.z];
  }

  function shoot() {
    const origin = muzzlePosition();
    const p = spawnRound(origin, convergedDir(ctx, origin), seedFromUnit(rngStreams.misc()), MACHINEGUN_ROUND);
    if (p.shot?.weapon === 'shotgun') p.shot.origin = origin;
    ctx.weapon.pellets.push(p);
    ctx.telemetry.telemetry.event('shot', { kind: 'pellet', barrels: 1 });
    ctx.weapon.shotAlert = true;
    ctx.weapon.recoilPitch += 0.0025;
    ctx.weapon.flashAge = 0;
    triggerMuzzleFlash(ctx, 1);
    const shell = cases[s.shots % cases.length]!;
    shell.age = 0;
    shell.spin = Math.sin(s.shots * 2.4);
    // Launch in rig space so a later kick or reload cannot drag the brass.
    gun.updateMatrix();
    shell.origin.set(0.048, 0.034, -0.145).applyMatrix4(gun.matrix);
    updateStatus(ctx);
    updateHud(ctx);
  }

  function pose(dt: number) {
    const t = s.age;
    const kick = (1 - Math.exp(-115 * t)) * Math.exp(-19 * t);
    const swing = Math.sin(s.shots * 2.4);
    const m = machineReload(s.reload);
    const { tilt, swap, impact, rebound } = m;
    const ease = T.MathUtils.smoothstep;
    rig.position.y = -0.54 * slotLowerAmount(ctx.weapon.slotState, 'machinegun');
    gun.position.set(
      0.124 - 0.004 * tilt + 0.018 * impact,
      -0.105 + 0.009 * kick + 0.018 * tilt - 0.05 * impact + 0.008 * rebound,
      -0.32 + 0.047 * kick - 0.013 * tilt + 0.015 * impact,
    );
    gun.rotation.set(
      0.077 + 0.064 * kick - 0.099 * tilt - 0.146 * impact + 0.019 * rebound,
      0.254 + 0.145 * tilt + 0.024 * swing * kick,
      -0.06 + 0.405 * tilt - 0.14 * impact + 0.035 * rebound + 0.04 * swing * kick,
      'YXZ',
    );
    barrel.position.z = 0.023 * (1 - ease(t, 0.012, 0.072));
    const cycle = t * Math.max(1, s.rpm / 625);
    poseBolt(0.067 * (ease(cycle, 0, 0.037) - ease(cycle, 0.043, 0.096) + m.rack), dt);
    // Dip the box and loose belt below the frame as the gun rolls to the side.
    mag.position.set(-0.085 * swap, -0.34 * swap, 0.065 * swap);
    const lead = poseFeed(s.loaded, t, m);
    poseBeltHand(m, mag, lead, cover);
    gun.updateMatrix();
    bend.x = -0.62 + 0.26 * m.lift * m.reach;
    poseLeft(fore, gun, heel, 0.9 * m.lift * m.reach * (1 - m.peel));
    poseRight(rear, gun);
    for (const shell of cases) {
      const a = shell.age - 0.012;
      shell.age = Math.min(1, shell.age + dt);
      shell.casing.visible = a >= 0 && a < 0.4;
      if (!shell.casing.visible) continue;
      const v = shell.spin;
      shell.casing.position.set((0.83 + 0.11 * v) * a, (1.64 + 0.25 * v) * a - 4.9 * a * a, 0.11 * a).add(shell.origin);
      shell.casing.rotation.set((24 + 7 * v) * a, -32 * a, v + 13 * a);
    }
  }

  return {
    refreshLights: lights.relist,
    syncFill: lights.syncFill,
    state: () => s as Readonly<typeof s>,
    setRate(value: number) {
      s = changeMachineRate(s, value);
      updateHud(ctx);
    },
    muzzleNode: muzzle,
    muzzle: muzzlePosition,
    trigger(action: 'press' | 'release' | 'cancel') {
      s = machineTrigger(s, equipped() ? action : 'cancel');
    },
    reload() {
      if (!equipped()) return;
      s = loadMachineGun(s);
      updateStatus(ctx);
      updateHud(ctx);
    },
    fire() {
      if (!equipped()) return false;
      const next = shootMachineGun(s);
      if (next === s) return false;
      s = next;
      shoot();
      return true;
    },
    tick(fireDt: number, reloadDt: number) {
      const live = ctx.weapon.slotState.live === 'machinegun';
      if (!live && !rig.visible && !s.cooldown) return;
      const before = s;
      s = stepMachineGun(s, fireDt, reloadDt, equipped());
      if (s.shots !== before.shots) shoot();
      else if (rig.visible !== live || !!s.reload !== !!before.reload) {
        updateStatus(ctx);
        updateHud(ctx);
      }
      rig.visible = live;
      if (live) pose(fireDt);
      else for (const shell of cases) shell.age = 1;
    },
  };
}
