// src/lab/sdf-zombie/webgpu/game-muzzle-flash.ts
//
// Shared per-bore fire, sparks and flash lighting for the pump and break-action shotguns.
// Built once, never added or removed at runtime, driven by ctx.weapon.flashAge.
//
// WHY THE JETS ARE PLACED EVERY FRAME. The old flash sat at a fixed point on the
// rig. With the heavy recoil the muzzles swing ~15 cm up through the kick and
// the flame has to stay at the bore ends, so each jet reads its muzzle node's
// live world position (and the breech behind it, for the bore direction) after
// the view-model pose and matrices have been composed for the frame.
//
// State lives in a WeakMap keyed by the flash group, not on the weapon slice:
// it is pure presentation and nothing outside this file reads it.
import * as THREE from 'three/webgpu';
import type { GameContext } from './game-context';
import { flamePixels, smokePixels } from './flash-sprite';
import { PISTOL_IGNITION } from './pistol-cycle';
import { flashLightLevel } from './game-viewmodel';
import { reducedFlashes } from './lamp-moods';
import {
  MUZZLE_FLASH, bloomAlpha, bloomScale, coreAlpha, coreScale, jetFlameSides, sparkAlpha, sparkOffset,
  tongueAlpha, tongueLength, tongueWidth,
} from './muzzle-flash';
import { rngStreams } from './rng';

const FLAME_VARIANTS = 3;
/** The room's light at the shot. At 90 with three's usual falloff (1.7) a wall a metre off lit up and the one across the
 *  room gained a tenth (measured 2027-01-01), so it falls off by 1 / distance: it is the far walls that tell you a gun went
 *  off. The automatic fires nine a second and the pistol is small: theirs is dimmer. */
export const FLASH_LIGHT = { peak: 190, decay: 1, range: 26, small: 0.55, reduced: 0.3 } as const;
const CALM = typeof location !== 'undefined' && reducedFlashes(new URLSearchParams(location.search)) ? FLASH_LIGHT.reduced : 1;

interface Jet {
  on: boolean;
  variant: number;
  width: number;
  stretch: number;
  rate: number;
  core: THREE.Mesh;
  bloom: THREE.Mesh;
  tongueRoot: THREE.Group;
  tongues: THREE.Mesh[];
  sparks: THREE.Mesh[];
  coreMat: THREE.MeshBasicMaterial;
  bloomMat: THREE.MeshBasicMaterial;
  tongueMat: THREE.MeshBasicMaterial;
  sparkMat: THREE.MeshBasicMaterial;
  /** Per spark: sideways spread added to the bore direction, and its speed. */
  spread: THREE.Vector3[];
  speed: number[];
}
interface FlashRig { ignition?: { tip: THREE.Vector3; axis: THREE.Vector3 }; jets: [Jet, Jet]; flame: THREE.DataTexture[]; shot: number }

const rigs = new WeakMap<THREE.Group, FlashRig>();

/** `color` may exceed 1.0 per channel (HDR): additive layers stack, and a flash
 *  that tops out at white 1.0 over a bright target is invisible -- the first cut
 *  read as "subtle". */
const additive = (map: THREE.Texture, color: THREE.ColorRepresentation): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({
  map, color, transparent: true, opacity: 0, blending: THREE.AdditiveBlending,
  depthWrite: false, depthTest: false, side: THREE.DoubleSide,
});

function tex(pixels: Uint8Array, size: number): THREE.DataTexture {
  const t = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  t.needsUpdate = true;
  return t;
}

/** A unit plane lying along the bore: base at the origin, tip at -Z (forward),
 *  width along X, uv.v running base -> tip. */
function tongueGeometry(): THREE.PlaneGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  g.translate(0, 0, -0.5);
  return g;
}

function overlay(m: THREE.Mesh): THREE.Mesh {
  m.renderOrder = 999;
  m.frustumCulled = false;
  return m;
}

/** Build the flash group (both jets) and return it. The caller stores it as
 *  ctx.weapon.flashGroup and adds it to the aim rig. `burstTextures` are the
 *  seeded fronts of the burning powder cloud. */
export function buildMuzzleFlash(burstTextures: THREE.Texture[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'muzzle-flash';
  group.visible = false;
  group.renderOrder = 999;
  const flame = Array.from({ length: FLAME_VARIANTS }, (_, i) => tex(flamePixels(64, 7 + i * 29), 64));
  const soft = tex(smokePixels(64), 64);
  const quad = new THREE.PlaneGeometry(1, 1);
  const tongueGeo = tongueGeometry();
  const sparkGeo = new THREE.PlaneGeometry(0.008, 0.044);

  const makeJet = (): Jet => {
    const coreMat = additive(burstTextures[0]!, 0xffffff);
    coreMat.blending = THREE.NormalBlending;
    const bloomMat = additive(soft, new THREE.Color().setRGB(1.5, 1.16, 0.62));
    const tongueMat = additive(flame[0]!, new THREE.Color().setRGB(1.8, 1.8, 1.8));
    const sparkMat = additive(flame[1]!, new THREE.Color().setRGB(2.2, 1.6, 0.7));
    const core = overlay(new THREE.Mesh(quad, coreMat));
    const bloom = overlay(new THREE.Mesh(quad, bloomMat));
    const tongueRoot = new THREE.Group();
    const tongues = [0, Math.PI / 2].map((roll) => {
      const m = overlay(new THREE.Mesh(tongueGeo, tongueMat));
      m.rotation.z = roll;
      tongueRoot.add(m);
      return m;
    });
    const sparks = Array.from({ length: MUZZLE_FLASH.sparkCount }, () => overlay(new THREE.Mesh(sparkGeo, sparkMat)));
    for (const m of [core, bloom, tongueRoot, ...sparks]) { m.visible = false; group.add(m); }
    return {
      on: false, variant: -1, width: 1, stretch: 1, rate: 1, core, bloom, tongueRoot, tongues, sparks, coreMat, bloomMat, tongueMat, sparkMat,
      spread: sparks.map(() => new THREE.Vector3()), speed: sparks.map(() => 0),
    };
  };
  rigs.set(group, { jets: [makeJet(), makeJet()], flame, shot: 0 });
  return group;
}

/** The pull of the trigger: choose the barrels that flame and re-roll each
 *  one's look so repeat fire never strobes one silhouette. `burstTextures` are
 *  ctx.weapon.flashTextures. Only touches data -- nothing is added to the scene. */
export function triggerMuzzleFlash(ctx: GameContext, barrels: 1 | 2): void {
  const g = ctx.weapon.flashGroup;
  const rig = g ? rigs.get(g) : undefined;
  if (!g || !rig) return;
  const pump = ctx.weapon.slotState.live === 'pump';
  const compact = ctx.weapon.slotState.live === 'machinegun' || ctx.weapon.slotState.live === 'pistol';
  rig.ignition = undefined;
  const sides = pump || compact ? [true, false] : jetFlameSides(barrels, rig.shot++);
  rig.jets.forEach((jet, k) => {
    jet.on = sides[k]!;
    if (!jet.on) return;
    // The pistol and automatic sights sit in front of the muzzle in screen
    // space. Let them occlude the powder front. Keep the sparks as streaks.
    for (const mat of [jet.coreMat, jet.bloomMat, jet.tongueMat]) {
      if (mat.depthTest !== compact) {
        mat.depthTest = compact;
        mat.needsUpdate = true;
      }
    }
    const textures = ctx.weapon.flashTextures;
    // Pick from all but the previous front, even on a repeated random draw.
    const skip = textures.length > 1 ? jet.variant : -1;
    const pick = Math.floor(rngStreams.fx() * (textures.length - Number(skip >= 0)));
    jet.variant = skip >= 0 && pick >= skip ? pick + 1 : pick;
    jet.coreMat.map = textures[jet.variant] ?? null;
    jet.width = .84 + rngStreams.fx() * .32;
    jet.stretch = .66 + rngStreams.fx() * .56;
    jet.rate = 1.05 + rngStreams.fx() * .45;
    jet.core.rotation.z = rngStreams.fx() * Math.PI * 2;
    jet.bloom.rotation.z = rngStreams.fx() * Math.PI * 2;
    const flameTex = rig.flame[Math.floor(rngStreams.fx() * rig.flame.length)]!;
    if (jet.tongueMat.map !== flameTex) { jet.tongueMat.map = flameTex; jet.tongueMat.needsUpdate = true; }
    jet.tongueRoot.rotation.z = (rngStreams.fx() - 0.5) * 0.8;   // the plume leans a little differently each shot
    for (let i = 0; i < jet.sparks.length; i++) {
      jet.spread[i]!.set(rngStreams.fx() - 0.5, rngStreams.fx() - 0.5, 0).multiplyScalar(0.9);
      jet.speed[i] = MUZZLE_FLASH.sparkSpeedMin + rngStreams.fx() * (MUZZLE_FLASH.sparkSpeedMax - MUZZLE_FLASH.sparkSpeedMin);
    }
  });
}

/** Which barrels flamed on the last trigger pull: [left, right]. The smoke is
 *  released from the same bores. */
export function firedSides(ctx: GameContext): [boolean, boolean] {
  const rig = ctx.weapon.flashGroup ? rigs.get(ctx.weapon.flashGroup) : undefined;
  return rig ? [rig.jets[0].on, rig.jets[1].on] : [true, true];
}

const _light = new THREE.Vector3();
const _p = new THREE.Vector3();
const _b = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const NEG_Z = new THREE.Vector3(0, 0, -1);

/** The light's brightness: call every frame with the flash clock. */
export function stepFlashLight(ctx: GameContext): void {
  const l = ctx.weapon.flashLight;
  if (!l) return;
  const slot = ctx.weapon.slotState.live;
  l.intensity = FLASH_LIGHT.peak * CALM * (slot === 'machinegun' || slot === 'pistol' ? FLASH_LIGHT.small : 1) * flashLightLevel(ctx.weapon.flashAge);
}

/** Pose and fade the jets for this frame. Call AFTER the view-model pose is
 *  composed and its matrices updated, or the flame trails the barrels by a frame. */
export function stepMuzzleFlash(ctx: GameContext): void {
  const g = ctx.weapon.flashGroup;
  const rig = g ? rigs.get(g) : undefined;
  if (!g || !rig) return;
  const t = ctx.weapon.flashAge;
  const live = t >= 0 && t <= Math.max(MUZZLE_FLASH.windowSec, MUZZLE_FLASH.sparkLifeSec);
  g.visible = live;
  if (!live) return;
  const aimRig = ctx.weapon.aimRig!;
  const { live: slot } = ctx.weapon.slotState;
  const compact = slot === 'machinegun' || slot === 'pistol';
  const single = compact || slot === 'pump' ? ctx.weapon[slot] : null;
  _light.setScalar(0);
  let active = 0;
  const size = slot === 'pistol' ? 0.68 : compact ? 0.65 : single ? 1.16 : rig.jets[0].on && rig.jets[1].on ? .88 : 1;
  rig.jets.forEach((jet, k) => {
    const muzzle = single ? single.muzzleNode : ctx.weapon.muzzleNodes[k];
    if (!jet.on || !muzzle) { for (const m of [jet.core, jet.bloom, jet.tongueRoot, ...jet.sparks]) m.visible = false; return; }
    muzzle.getWorldPosition(_p);
    aimRig.worldToLocal(_p);
    // The bore direction: breech -> muzzle, in the same space. A gun without
    // breech locators fires straight down the view.
    const breech = single ? single.muzzleNode.parent : ctx.weapon.breechNodes[k];
    if (breech) { breech.getWorldPosition(_b); aimRig.worldToLocal(_b); _fwd.copy(_p).sub(_b).normalize(); }
    else _fwd.copy(NEG_Z);

    // Keep the light itself on the always-visible aim rig.
    _light.add(_p).addScaledVector(_fwd, .12);
    active++;
    // Pistol powder is brightest on the ignition frame, spent before
    // peak lift. Sparks keep their full lifetime and original trajectory.
    const age = slot === 'pistol'
      ? MUZZLE_FLASH.tongueRiseSec + (rig.ignition ? 4.5 * Math.max(0, t - PISTOL_IGNITION) : 0)
      : t * jet.rate * (compact ? 1.45 : 1);
    const cA = coreAlpha(age), bA = bloomAlpha(age), tA = tongueAlpha(age);
    jet.core.visible = cA > 0.004;
    // Keep the jet rooted at the bore and push its bright front beyond
    // the sight along the same axis. The shotguns retain their short flare.
    const len = tongueLength(age);
    const front = compact ? Math.min(0.2, len * 0.45) : 0.035;
    jet.core.position.copy(_p).addScaledVector(_fwd, front);
    const span = coreScale(age) * size * jet.width * 1.25;
    jet.core.scale.set(span, span * jet.stretch, 1);
    jet.coreMat.color.setRGB(1.35, .85 + cA * .38, .62 + cA * .48);
    jet.coreMat.opacity = cA * cA;

    jet.bloom.visible = bA > 0.004;
    jet.bloom.position.copy(_p).addScaledVector(_fwd, compact ? front * 0.75 : 0.07);
    jet.bloom.scale.setScalar(bloomScale(age) * size * 1.45 * jet.width);
    jet.bloomMat.opacity = bA;

    jet.tongueRoot.visible = tA > 0.004 && len > 0.002;
    jet.tongueRoot.position.copy(_p);
    jet.tongueRoot.quaternion.copy(_q.setFromUnitVectors(NEG_Z, _fwd));
    for (const m of jet.tongues) m.scale.set(tongueWidth(age) * jet.width, 1, len);
    jet.tongueMat.opacity = tA * .53;

    if (slot === 'pistol') {
      rig.ignition ??= { tip: _p.clone(), axis: _fwd.clone() };
      _p.copy(rig.ignition.tip);
      _fwd.copy(rig.ignition.axis);
    }
    const sA = sparkAlpha(t);
    jet.sparkMat.opacity = sA;
    for (let i = 0; i < jet.sparks.length; i++) {
      const s = jet.sparks[i]!;
      s.visible = sA > 0.004;
      if (!s.visible) continue;
      _dir.copy(_fwd).add(jet.spread[i]!).normalize();
      const d: [number, number, number] = [_dir.x, _dir.y, _dir.z];
      const off = sparkOffset(t, d, jet.speed[i]!);
      s.position.set(_p.x + off[0], _p.y + off[1], _p.z + off[2]);
      // Streak along the motion as the camera sees it (rig +X/+Y are screen
      // right/up): hot head (the sprite's base, -Y) leads.
      const ahead = sparkOffset(t + 0.01, d, jet.speed[i]!);
      s.rotation.z = Math.atan2(ahead[1] - off[1], ahead[0] - off[0]) + Math.PI / 2;
    }
  });
  if (active) ctx.weapon.flashLight?.position.copy(_light).divideScalar(active);
}
