// src/lab/sdf-zombie/webgpu/actors/visibility.ts
//
// Select the bodies that need visual updates, including frozen frames.

import type { GameContext } from '../game-context';
import type { Vec3 } from '../../types';
import { bodyInSight } from '../actor-sight';
import type { ZombieActor } from './contract';
import { eyeOf } from '../game-player';
import { captureViewPose } from '../game-seams-capture-views';
import { bodyMaySee, zoneCullTick } from '../game-zone-cull';
import { selectVisualActors } from '../visual-actor-set';

export function updateActorVisibility(ctx: GameContext): void {
  // Which actors need PER-ACTOR VISUAL upkeep this tick: the padded view
  // cone from the player's eye/yaw/pitch and the camera's fov/aspect,
  // unioned with LAST FRAME's visibleActors (the march cull's verdict —
  // one frame stale here by construction, which the cone margin exists to
  // cover) and with everything within alwaysWithinM. Computed ONCE per
  // tick, BEFORE the wanderFrozen branch, so the ?frozen=1 boot path
  // (march-hash, closeup captures) also has a fresh set: its hull block
  // AND the draw-side skeleton `shown` set run every tick regardless of
  // the freeze, and a frozen capture that moves the camera must see the
  // set follow it. A begin()/end() span named 'tick:visual-set' rather
  // than a region lap: a lap opened here would stay open until the next
  // 'region' lap inside the branch and smear the encounter + body-step
  // cost into the phase. Bodies are each actor's torso cluster centre; an
  // actor with NO torso cluster (mid-gib, exotic body) is ALWAYS kept —
  // never cull what we cannot measure (same rule as updateVisibleActors).
  // When the cull is off the set is every actor: the pre-cull behaviour,
  // exactly.
  const visualSetTiming = ctx.telemetry.telemetry.begin();
  // The zone cull's omni flood from this tick's eye (game-zone-cull.ts): the sight pre-test below and the LOD.
  zoneCullTick(ctx, eyeOf(ctx.player.player));
  if (ctx.render.visualCullEnabled) {
    const cam = ctx.boot.handle.camera;
    const alsoKeep = new Set<number>();
    for (const a of ctx.render.visibleActors) alsoKeep.add(a.id);
    const bodies: { id: number; center: Vec3 }[] = [];
    const unmeasurable: ZombieActor[] = [];
    const byId = new Map<number, ZombieActor>();
    const eye = eyeOf(ctx.player.player);
    for (const a of ctx.world.actors) {
      byId.set(a.id, a);
      const torso = a.posed().clusters.find(c => c.limb === 'torso');
      if (!torso) { unmeasurable.push(a); continue; }
      bodies.push({ id: a.id, center: torso.center });
    }
    const keptIds = selectVisualActors(
      { eye, yaw: ctx.player.player.yaw, pitch: ctx.player.player.pitch, fovYDeg: cam.fov, aspect: cam.aspect },
      bodies, alsoKeep, undefined,
      // Walls count: the same per-cluster sight test the march cull uses,
      // from this tick's eye. Only bodies the cone kept are ever asked.
      (id) => {
        const a = byId.get(id);
        if (!a) return true;
        // No sector the body's flesh reaches is in the flood: out of sight without casting a ray.
        const torso = a.posed().clusters.find(c => c.limb === 'torso');
        if (torso && !bodyMaySee(ctx, torso.center, 'tick')) return false;
        return bodyInSight(eye, a.posed().clusters, ctx.world.colliders, ctx.world.sightOccluder ?? undefined);
      },
    );
    const visual = new Set<ZombieActor>();
    for (const a of unmeasurable) visual.add(a);
    for (const a of ctx.world.actors) if (keptIds.has(a.id)) visual.add(a);
    ctx.render.visualActors = visual;
    // A CAPTURE CAMERA (game-seams-capture-views.ts): the set above stays the PLAYER's (the LOD and the kit-pose
    // skip read it); the per-body visual upkeep below takes it unioned with the capture camera's own padded cone,
    // from where that camera will stand this frame, kept by last frame's capture march set (drawnActors).
    const view = ctx.render.captureView;
    if (view) {
      const pose = captureViewPose(ctx, view, eye, ctx.player.player.yaw, ctx.player.player.pitch);
      const drawnKeep = new Set<number>();
      for (const a of ctx.render.drawnActors) drawnKeep.add(a.id);
      const drawnIds = selectVisualActors(
        { eye: pose.pos, yaw: pose.yaw, pitch: pose.pitch, fovYDeg: cam.fov, aspect: cam.aspect },
        bodies, drawnKeep, undefined,
        (id) => {
          const a = byId.get(id);
          return !a || bodyInSight(pose.pos, a.posed().clusters, ctx.world.colliders, ctx.world.sightOccluder ?? undefined);
        },
      );
      const drawn = new Set<ZombieActor>(visual);
      for (const a of ctx.world.actors) if (drawnIds.has(a.id)) drawn.add(a);
      ctx.render.drawnVisual = drawn;
    } else {
      ctx.render.drawnVisual = visual;
    }
  } else {
    ctx.render.visualActors = new Set(ctx.world.actors);
    ctx.render.drawnVisual = ctx.render.visualActors;
  }
  ctx.telemetry.telemetry.end('tick:visual-set', visualSetTiming);
}
