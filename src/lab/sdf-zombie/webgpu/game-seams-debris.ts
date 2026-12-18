// src/lab/sdf-zombie/webgpu/game-seams-debris.ts
//
// Debris seams (plan docs/superpowers/plans/2026-10-25-sector-levels-3b-debris-and-barrels.md Task 9): where every
// loose piece a fight leaves behind rests — gib chunks, mesh gibs, sprite pieces, blood splats, gut ropes, dropped
// guns, casings and kit pieces, bundles in flight, pickups — plus the three drivers the debris gate uses (collapse an
// actor, a blood burst at a point, a bundle with no prop). Plain data only, so the gate compares each y with
// `__sdfGame.ground(x, z).floor`.
import type { GameContext } from './game-context';
import type { BakeState } from './game-state-bake';
import { chunkSettled, chunkSupportOffset } from '../gib-chunks';
import { qRotate } from '../vec';
import { spritePieceStates } from './gib-sprite-pieces';
import { burst } from '../blood-sim';
import { makeFlight } from '../dynamite-flight';
import { spawnRocket } from '../rockets';
import { rngStreams } from './rng';
import { seatBurstSpawn } from './game-hit-trace';

type LiveBundle = BakeState['liveBundles'][number];

/** One torn meat chunk as the meatChunks seam reports it. */
function meatChunkRow(g: GameContext['gibs']['meshGibs'][number]) {
  const u = g.object.userData as { meatSize?: number; meatVariant?: number; thrownFrom?: number[]; thrownFrame?: number };
  return {
    id: g.id ?? -1, size: u.meatSize ?? -1, variant: u.meatVariant ?? -1, pos: [...g.state.pos],
    from: u.thrownFrom ?? null, frame: u.thrownFrame ?? -1, settled: chunkSettled(g.state),
    inScene: g.object.parent !== null, visible: g.object.visible, mask: g.object.layers.mask,
  };
}

export function createDebrisSeams(ctx: GameContext) {
  return {
    /** Every loose piece and where it rests (plan 3b gate): compare each y with __sdfGame.ground(x, z).floor. */
    debris: () => ({
      chunks: ctx.bake.liveChunks.map(c => ({
        id: c.id, tag: c.tag ?? null, pos: [...c.state.pos], settled: chunkSettled(c.state),
        support: chunkSupportOffset(c.state), floorY: c.state.floorY ?? 0,
        // Where its torn ends are now (world), and its velocity: the chainsaw gate's piece checks.
        vel: [...c.state.vel], torn: (c.tornLocal ?? []).map(l => { const r = qRotate(c.state.quat, l); return [c.state.pos[0] + r[0], c.state.pos[1] + r[1], c.state.pos[2] + r[2]]; }),
      })),
      meshGibs: ctx.gibs.meshGibs.map(g => ({
        id: g.id ?? -1, tag: g.tag, pos: [...g.state.pos], settled: chunkSettled(g.state),
        support: chunkSupportOffset(g.state), floorY: g.state.floorY ?? 0,
      })),
      sprites: spritePieceStates(ctx.vfx.spritePieces).map(p => ({
        id: p.id, limb: p.limb, kind: p.kind, rest: p.rest, settled: p.settled, pos: [...p.pos], floorY: p.floorY,
        support: p.support, render: p.render, drawnLowY: p.drawnLowY,
      })),
      splats: ctx.vfx.bloodSim.splats.map(s => [...s.pos]),
      droplets: ctx.vfx.bloodSim.droplets.filter(d => d.kind !== 'gut').length,
      guts: [...ctx.vfx.gutRopes.entries()].map(([id, e]) => ({
        actor: id, settled: e.chain.settled, nodes: e.chain.nodes.map(n => [...n.pos]),
      })),
      equipment: ctx.world.actors.map(a => ({
        actor: a.id, ...(a.character?.debris() ?? { casings: [], prop: null, kit: [] }),
      })),
      kitRemains: ctx.gibs.kitRemains.report(),
      bundles: ctx.bake.liveBundles.map(b => ({
        pos: [...b.state.pos], vel: [...b.state.vel], floorY: b.state.floorY ?? 0,
      })),
      pickups: ctx.world.loop
        ? [...ctx.world.loop.meshes.entries()].map(([id, m]) => ({ id, pos: [m.position.x, m.position.y, m.position.z] }))
        : [],
    }),
    /** TORN MEAT (game-meat-gib.ts) as drawn: each live chunk's size bucket, variant, where it is and where it was
     *  thrown from (and on which sim frame), and whether it can draw (in the scene, `.visible`, layer mask). The meat
     *  pool pass's chunk check (2026-10-29). */
    meatChunks: () => ({
      simFrame: ctx.demo.simFrame,
      pool: ctx.boot.meatGib?.poolStats() ?? null,
      /** meat-chunks.glb is in: a throw draws a mesh (until then the saw throws nothing). */
      ready: ctx.boot.meatGib?.ready() ?? false,
      chunks: ctx.gibs.meshGibs.filter(g => g.tag === 'meat').map(meatChunkRow),
      /** The chainsaw's chunks (the 'saw-meat' pool, game-bleed throwSawFlesh), the same rows. `chunks` stays the
       *  crater pool alone: the meat gates count it. */
      saw: ctx.gibs.meshGibs.filter(g => g.tag === 'saw-meat').map(meatChunkRow),
    }),
    /** Collapse an actor where it stands (a corpse: its gun drops, its kit falls with it). `reaction: 'none'`: no
     *  blast shot signal, so a living soldier drops without a stagger first. False, touching nothing, for an actor
     *  that is gone (gibbed actors leave the list), tearing apart, or already down. */
    collapseActor: (id: number) => {
      const a = ctx.world.actors.find(q => q.id === id);
      if (!a || a.tearing() || a.motionFrame()?.collapsed) return false;
      a.blast({ wounds: [], meterCredit: 0, impulse: null, forceCollapse: true, reaction: 'none' });
      return true;
    },
    /** A blood burst at a point (the gib burst's droplets, rngStreams.bleed). Seated as the real bursts are
     *  (seatBurstSpawn with no body: on a sector level the drops carry the floor under the point). */
    bloodBurstAt: (x: number, y: number, z: number) => {
      const seat = seatBurstSpawn(ctx, null, [x, y, z]);
      burst(ctx.vfx.bloodSim, seat.pos, rngStreams.bleed, undefined, seat.floorY);
      return ctx.vfx.bloodSim.droplets.length;
    },
    /** A warbull rocket from (x, y, z) along (dx, dy, dz) with no owner (owner -1: every actor and the player are
     *  targets), stepped and detonated by the real rocket path (game-tick: detonateAt + the player's shielded share). */
    spawnTestRocket: (x: number, y: number, z: number, dx: number, dy: number, dz: number) => {
      ctx.weapon.rockets.push(spawnRocket([x, y, z], [dx, dy, dz], -1));
      return ctx.weapon.rockets.length;
    },
    /** A dynamite bundle in flight with no prop (fuse in seconds; impact detonation off). */
    throwTestBundle: (x: number, y: number, z: number, vx: number, vy: number, vz: number, fuseSec = 6) => {
      const b: LiveBundle = { state: makeFlight([x, y, z], [vx, vy, vz], { impactMode: false, fuseSec }), prop: null };
      ctx.bake.liveBundles.push(b);
      return ctx.bake.liveBundles.length;
    },
  };
}
