// src/lab/sdf-zombie/webgpu/spawn/appearance.ts
//
// Apply character materials, face projection, room lighting and march defaults and refresh live flesh overrides.

import { dreamSkins, photoSkin } from '../dream-skin.wgsl';
import type { GameContext } from '../game-context';
import { characterEntry } from '../../character-registry';
import { LIGHT_PRESETS, type FleshMaterial } from '../../material';
import { compileCharacterSheet, type CharacterView } from '../character-view';
import { applyStormBodyKey } from '../game-dynamic-light';
import type { RoomDef } from '../game-level';
import {
  GAME_AA, GAME_AA_FADE_M, GAME_AA_NEAR, GAME_LAST_STEP_DEFAULT, GAME_RELAX, GAME_HULL_EXIT_BOUND, GAME_WOUND_EARLY_OUT, GAME_OMEGA, GAME_WOUND_STEP,
} from '../game-march-accept';
import { applyMoonKey } from '../game-outdoor';
import { matchedSkin } from '../face-skin';
import { fleshLookNamed, withFleshLook, type FleshLook } from '../flesh-look';
import { applyWoundRamp, faceFor } from '../game-wound-vfx';
import { headShape } from '../game-zombie-face';
import type { LevelRoom } from '../level-def';
import { bodyNormalMap, loadBodyNormal } from '../body-normal-load';
import type { spawnPlacement } from './placement';

// Last-step secant accept (Claybook slide 25; MARCH_BODY's perfCfg.w).
// SHIPS AT 4 (2026-09-09): accepts the hit once the secant root through
// the last two samples is within 4 hit-epsilons. A/B on room 1 (8 walking
// bodies): 11.92 -> 10.17 ms; wound/gib-heavy rooms inside repeat spread;
// 1.1 m close-up pair visually identical. ?laststep=K overrides (0 = off,
// the pre-lever march bit for bit); __sdfGame.setLastStep() flips it live.
export const GAME_LAST_STEP = (() => {
  const raw = new URLSearchParams(location.search).get('laststep');
  if (raw === null) return GAME_LAST_STEP_DEFAULT;
  const v = Number(raw) || 0;
  return v > 0 ? Math.min(16, v) : 0;
})();
// The footprint-AA strength and the distance-based accept (aaCfg.y/z/w) are game-march-accept.ts's GAME_AA,
// GAME_AA_NEAR and GAME_AA_FADE_M.

/** Perf round 2, task 7: bodies RECEIVE the level's shadows. The twin
 *  light (dungeon-lighting.ts) renders a level-only depth map (layer 0 —
 *  no body hulls, so no self-shadowing) from the flashlight's pose; the
 *  march multiplies the KEY diffuse+specular by a 4-tap PCF lookup into
 *  it. One texture load per hit pixel, zero extra field evaluations.
 *  `__sdfGame.setLevelShadow(on)` flips it live; 0 is bit-for-bit the
 *  pre-task-7 march. NOT a level-shadow ABLATION for the bench: the twin's
 *  1024² map still renders — for the shadow-cost split use ?spotshadow=0,
 *  which kills both maps at boot. */
export const GAME_LEVEL_SHADOW = 1.0;

export function applySpawnAppearance(ctx: GameContext, name: string, room: RoomDef, character: CharacterView,
  { start, enc }: ReturnType<typeof spawnPlacement>) {
  const placed = character.body;
  const view = character.gpu;
  // Bone tubes: with the mesh ON the field stops packing bone rows (task 5).
  view.setPackBones(!ctx.render.boneMesh);
  // A character's OWN palette (its .blob block) wherever it declares one —
  // was soldier-only, so the cultist's matte tan robe played in the game as
  // the zombie's wet black latex. The zombie keeps the panel-tunable flesh.
  const fleshBase = name !== 'zombie' ? character.palette ?? ctx.vfx.flesh : ctx.vfx.flesh;
  ctx.vfx.fleshBase.set(view, fleshBase);
  // A flesh look (flesh-look.ts, off by default) rides over the body's own material.
  view.applyMaterial(fleshNow(ctx, fleshBase, name), LIGHT_PRESETS['practical-hard-key']);
  // Outdoor v1 §7: a body in an open room takes the moon as its key light.
  if ((room as Partial<LevelRoom>).sky) applyMoonKey(ctx, view.uniforms);
  // Storm levels (Night Train): the body's base key is cold, not the practical's orange — the
  // crowd draw shares these uniforms, so this is what every crowd body is lit with.
  applyStormBodyKey(ctx, view.uniforms);
  // The panel's ramp rides ON TOP of the material: applyMaterial just
  // wrote the preset defaults, so a tuned panel must re-stamp its values
  // or a rebuild would silently reset the ramp (the silent-reset class
  // of bug this panel exists to kill).
  applyWoundRamp(ctx, view);
  // Relaxation, explicit rather than inherited from the uniform default —
  // see GAME_RELAX for why it is 1.0 and what happened when it was 1.4.
  view.uniforms.woundCfg2.value.y = GAME_RELAX;
  view.uniforms.perfCfg.value.x = GAME_HULL_EXIT_BOUND;
  view.uniforms.perfCfg.value.y = GAME_WOUND_EARLY_OUT;
  view.uniforms.marchCfg.value.y = GAME_OMEGA;
  view.uniforms.perfCfg.value.z = GAME_WOUND_STEP;
  view.uniforms.perfCfg.value.w = GAME_LAST_STEP;
  view.uniforms.normalGradientCfg.value.set(ctx.telemetry.normalGradientMode, ctx.telemetry.normalGradientDebug, 0, 0);
  view.uniforms.aaCfg.value.y = GAME_AA;
  (view.uniforms.aaCfg.value as unknown as { z: number; w: number }).z = GAME_AA_NEAR;
  (view.uniforms.aaCfg.value as unknown as { z: number; w: number }).w = GAME_AA_FADE_M;
  view.uniforms.aaCfg.value.x = ctx.render.sdfLayer.pixelConeK;
  view.uniforms.levelShadowCfg.value.x = GAME_LEVEL_SHADOW;
  const face = name === 'zombie'
    ? { tex: ctx.vfx.faceTex, atlas: ctx.vfx.faceAtlas, mean: characterEntry('zombie').face.mean }
    : faceFor(ctx, name);
  view.setFaceTexture(face.tex, face.atlas, ctx.vfx.faceMean.get(name) ?? face.mean);
  // The character's baked BODY NORMAL MAP, if it has one (body-normal-load.ts). Async: the body shades without
  // it for the frames the PNG takes to arrive, then the crowd type picks it up from this view by reference.
  const bodyNormalSpec = characterEntry(name).bodyNormal;
  if (bodyNormalSpec) {
    // `start`: the body is translated there (character-view.ts), and the map's regions are baked round the origin.
    void loadBodyNormal(bodyNormalSpec).then(l => view.setBodyNormal(l.tex, bodyNormalMap(bodyNormalSpec, l.meta, placed, [start[0]!, start[1]!, start[2]!]) ?? undefined))
      .catch(err => console.error(`[sdf-game] ${name}: body normal map failed to load`, err));
  }
  view.uniforms.faceCfg.value.x = dreamSkins && name === 'zombie' ? 4 : 1;
  view.uniforms.faceCfg.value.y = dreamSkins && name === 'zombie' ? Number(photoSkin) : 1.0;
  // The character's OWN projection when its .blob declares a sheet block;
  // the zombie's hand-tuned default otherwise. Passing the zombie's numbers
  // to a body with its own bake is what strips a character's face.
  const sheet = name === 'zombie' ? null : compileCharacterSheet(characterEntry(name)).sheet;
  if (sheet) {
    view.uniforms.faceProj.value.set(
      sheet.projScaleX, sheet.projScaleY, sheet.projCentreX, sheet.projCentreY,
    );
    // Keep the soldier's authored face consistent with the lab. Projection
    // alone still left the zombie's full-strength tint, relief and glow on
    // his head, washing out the jaw and turning the entire face orange.
    // Every non-zombie character with a sheet block (was soldier-only):
    // the cultist's `sheet enabled 0` must switch the zombie's generated
    // face OFF, or his prim face wears the zombie's painted one.
    {
      view.uniforms.faceCfg.value.set(
        sheet.enabled ? (sheet.decal > 0.5 ? 2 : sheet.blendLuma > 0.5 ? 3 : 1) : 0,
        sheet.texStrength, sheet.faceForward, sheet.texRelief,
      );
      view.uniforms.faceCfg2.value.x = sheet.projSpherical;
      view.uniforms.faceCfg2.value.z = sheet.eyeGlowCut;
      view.uniforms.faceCfg2.value.w = sheet.eyeGlowAmp;
      view.uniforms.faceGlowRedOnly.value = sheet.eyeGlowRedOnly;
    }
  } else {
    view.uniforms.faceProj.value.set(0.45, 0.58, 0.5, 0.56);
  }
  const skull = headShape(placed);
  if (skull) view.setHeadShape(skull.centre, skull.axes);
  // The room's enclosure: bounds + albedos, with the page's probeWeight.
  view.uniforms.boxMin.value.set(...enc.box.min);
  view.uniforms.boxMax.value.set(...enc.box.max);
  view.uniforms.wallNegX.value.setRGB(...enc.walls.negX);
  view.uniforms.wallPosX.value.setRGB(...enc.walls.posX);
  view.uniforms.wallNegY.value.setRGB(...enc.walls.negY);
  view.uniforms.wallPosY.value.setRGB(...enc.walls.posY);
  view.uniforms.wallNegZ.value.setRGB(...enc.walls.negZ);
  view.uniforms.wallPosZ.value.setRGB(...enc.walls.posZ);
  view.uniforms.bounceCfg.value.set(ctx.probes.weight, 4, 1, 1);
  ctx.world.roomProbes.bind(view.uniforms, room.id);
}

/** The flesh look in force (flesh-look.ts), or null. */
export function lookNow(ctx: GameContext): FleshLook | null {
  return fleshLookNamed(ctx.vfx.fleshLook);
}

/** A body's flesh as it is drawn: its own material, then its character's skin shift (ctx.vfx.skinShift, empty
 *  unless a face swap asked for a matching skin: the skin and its mottle move by the change in the face's rim
 *  colour), then the flesh look. */
function fleshNow(ctx: GameContext, base: FleshMaterial, character: string): FleshMaterial {
  const shift = ctx.vfx.skinShift.get(character);
  const skinned = shift ? {
    ...base,
    baseColor: matchedSkin(base.baseColor, shift.from, shift.to),
    mottleColor: matchedSkin(base.mottleColor, shift.from, shift.to),
  } : base;
  return withFleshLook(skinned, lookNow(ctx));
}

/** Put every live body's flesh on again (after the look or a skin override changed). The light a body carries
 *  (its key, the storm's, the moon's) is read back off its uniforms and handed to applyMaterial again, so only
 *  the flesh changes. */
export function reapplyFlesh(ctx: GameContext): void {
  for (const a of ctx.world.actors) {
    const base = ctx.vfx.fleshBase.get(a.view);
    if (!base) continue;
    const u = a.view.uniforms;
    const d = u.lightDir.value, k = u.keyColor.value, l = u.lightCfg.value, b = u.bounceCfg.value;
    a.view.applyMaterial(fleshNow(ctx, base, a.characterName()), {
      keyDir: [d.x, d.y, d.z], keyColor: [k.r, k.g, k.b], keyIntensity: l.x, fillIntensity: l.y,
      probeWeight: b.x, ambientGain: b.y, chromaGain: b.w,
    });
    applyWoundRamp(ctx, a.view);
  }
}

/** Switch the flesh look on every live body and every body spawned from now on (`null` = each body's own material).
 *  Returns the look in force. */
export function setFleshLook(ctx: GameContext, name: string | null): string | null {
  ctx.vfx.fleshLook = fleshLookNamed(name) ? name : null;
  reapplyFlesh(ctx);
  return ctx.vfx.fleshLook;
}
