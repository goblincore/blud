// src/lab/sdf-zombie/webgpu/chainsaw/spray.ts
//
// A torso tear throws short, opposing jets and small scraps from the moving cut line.
import { spawnImpactGout } from '../../blood-sim';
import { fleshBits, fleshRand } from '../../flesh-bits';
import { isSteepSlice } from '../../saw-slice';
import { tissueAxes, tissueRows } from '../../saw-tissue';
import type { Primitive, Vec3 } from '../../types';
import { sdPrimitive } from '../../validate';
import { add, dot, normalize, scale, sub } from '../../vec';
import type { ZombieActor } from '../game-actor';
import type { GameContext } from '../game-context';
import { actorSpawnCentre, seatBloodSpawn } from '../game-hit-trace';
import { rngStreams } from '../rng';
import { SAW_FLESH } from './cut';

// Four narrow fans at most. Leave the centre open so the tissue stretching across it stays visible.
const FAN = { countMul: 0.72, sizeMul: 0.64, speedMul: 0.62, coneScale: 0.38 };

function stations(prims: readonly Primitive[], point: Vec3, n: Vec3, front: Vec3, along: Vec3): Vec3[] {
  const sites: Vec3[] = [];
  for (const { center, prim } of tissueRows(prims, point, n, along)) {
    // Emit just under the front skin, skipping sites where the blade grazes an edge.
    const depth = -sdPrimitive(center, prim);
    if (depth > 0.018) sites.push(add(center, scale(front, depth * 0.85)));
  }
  sites.sort((a, b) => dot(b, along) - dot(a, along));
  const spacing = isSteepSlice(n) ? 0.065 : 0.04;
  const spaced: Vec3[] = [];
  for (const site of sites) {
    const last = spaced[spaced.length - 1];
    if (!last || dot(sub(last, site), along) > spacing) spaced.push(site);
    if (spaced.length === 4) break;
  }
  return spaced;
}

/** Once at separation. The actor still has its final pose but is out of the roster,
 * so emit a single pulse without registering any continuous wound emitters. */
export function spraySawSlice(
  ctx: GameContext, actor: ZombieActor, point: Vec3, normal: Vec3, bar: Vec3, fleshOn: boolean,
): number {
  const n = normalize(normal);
  if (dot(n, n) < 0.99) return 0;
  const meat = fleshOn && ctx.boot.meatGib?.ready() ? ctx.boot.meatGib : null;
  if (!ctx.vfx.bleedEnabled && !meat) return 0;
  const front = normalize(sub(scale(n, dot(n, bar)), bar));
  const { along } = tissueAxes(n, bar);
  const sites = stations(actor.posed().prims, point, n, front, along);
  const rand = fleshRand(actor.id ^ 0x51ce);
  const from = meat ? actorSpawnCentre(ctx, actor) : null;
  let thrown = 0;
  for (const [i, at] of sites.entries()) {
    const side = scale(n, i % 2 ? -1 : 1);
    if (ctx.vfx.bleedEnabled) {
      const seat = seatBloodSpawn(ctx, actor, at);
      const out = add(add(side, scale(front, 0.5)), scale(along, 0.32 - i * 0.16));
      spawnImpactGout(ctx.vfx.bloodSim, 'pellet', seat.pos, scale(out, -1), rngStreams.bleed,
        ctx.boot.nextEmitterStream++, FAN, seat.floorY);
    }
    if (meat && i < SAW_FLESH.maxPerTick) {
      const piece = fleshBits(at, side, front, 1, rand, SAW_FLESH.scale)[0]!;
      if (meat.throw(piece.origin, piece.vel, piece.angVel, piece.prims[0]!.radius, from, 'saw-meat')) thrown++;
    }
  }
  return thrown;
}
