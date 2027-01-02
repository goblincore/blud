// src/lab/sdf-zombie/webgpu/game-closets.ts
//
// MONSTER CLOSETS IN PLAY (2026-11-08): the level's `closets` on ctx.world.closets. The rules and the block's mesh data
// are sector-closets.ts. Created after the static mesh, navigation and the portal graph (all built from the file's open
// heights): creating it shuts the live sectors. One block mesh per closet, in the level group (lit by its zone, like the
// lifts), filling the shut part; a uniform slides it and every vertex is clamped into the closet's travel, so it squeezes
// away as the closet opens and is hidden once open. `?closets=0` leaves every closet open from load (the old import).
// On a painted level the block is the wall it stands in (closetFaces): one mesh a side, in that side's surface and light.

import * as THREE from 'three/webgpu';
import { clamp, positionGeometry, positionLocal, uniform, uniformArray, varying, vec3 } from 'three/tsl';
import type { GameContext } from './game-context';
import { bakeAttributes, FRAME_RGB, frameMaterial, makeStatus } from './game-doors';
import { paintedMaterial, type FloatNode } from './game-sector-mesh';
import { PAINT_WALL_RELIEF } from './painted-surfaces';
import { sectorSpread } from './room-reach';
import type { SectorGround } from './sector-ground';
import type { Vec3 } from '../types';
import { closetBlockMesh, closetFaces, createClosets, type ClosetMeshData, type ClosetPhase, type ClosetRuntime } from './sector-closets';
import { sectorMaterialsOn } from './sector-materials';

/** Bodies farther from the player than this sleep through a closet's opening (m). */
const AMBUSH_M = 20;

export interface GameClosets {
  readonly rt: ClosetRuntime;
  step(dt: number): void;
  levelEvent(event: string): void;
  /** Whether line i borders a shut closet (the portal flood's closed line). */
  lineShut(i: number): boolean;
  snapshot(): { id: string; sector: number; opensOn: string; phase: ClosetPhase; at: number }[];
  readonly meshes: readonly THREE.Mesh[];
}

export function createGameClosets(ctx: GameContext): GameClosets | null {
  const map = ctx.world.level.def?.sectors;
  const fx = ctx.world.sectorFx;
  if (!map?.closets?.length || !fx) return null;
  const shut = new URLSearchParams(location.search).get('closets') !== '0';
  // The block is built from the open heights, so before createClosets writes the shut ones.
  const triangulate = (outer: readonly (readonly [number, number])[]) => THREE.ShapeUtils.triangulateShape(outer.map(([x, z]) => new THREE.Vector2(x, z)), []);
  const painted = sectorMaterialsOn(new URLSearchParams(location.search));
  const floors = painted ? uniformArray<'float'>(map.sectors.map(s => s.floor), 'float') : null;
  const geos = map.closets.map(def => {
    const openH = def.moves === 'ceil' ? map.sectors[def.sector]!.ceil : map.sectors[def.sector]!.floor;
    const faces = painted ? closetFaces(map, def, openH, triangulate) : null;
    return { openH, faces: faces ?? [{ sector: def.sector, paint: null, vPerM: 0, mesh: closetBlockMesh(map, def, openH, triangulate) }] };
  });
  const rt = createClosets(map, shut);
  const slides = rt.defs.map((d, i) => uniform(rt.at[i]! - d.shut));
  const block = (i: number, g: ClosetMeshData, sector: number): { geo: THREE.BufferGeometry; y: FloatNode } => {
    const def = rt.defs[i]!, { openH } = geos[i]!;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(g.position, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(g.normal, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(g.uv, 2));
    geo.setAttribute('mottleUv', new THREE.Float32BufferAttribute(g.mottleUv, 2));
    bakeAttributes(geo, g.count, sector, g);
    geo.computeBoundingSphere();
    return { geo, y: clamp(positionGeometry.y.add(slides[i]!), Math.min(def.shut, openH), Math.max(def.shut, openH)) as unknown as FloatNode };
  };
  const sides = rt.defs.map((def, i) => geos[i]!.faces.map((f, k) => {
    const { geo, y } = block(i, f.mesh, f.sector);
    // The picture rises with the block: where the clamp has held a vertex back, its v moves on instead.
    const mat = f.paint
      ? paintedMaterial(f.paint, fx, floors, PAINT_WALL_RELIEF, undefined, undefined, 'wall', varying(y.sub(slides[i]!).sub(positionGeometry.y).mul(f.vPerM)) as unknown as FloatNode)
      : frameMaterial(FRAME_RGB, fx, makeStatus());
    mat.positionNode = vec3(positionLocal.x, y, positionLocal.z);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = `closet-${def.id}${k ? `-${k}` : ''}`;
    mesh.userData.closet = i;                               // a block is several meshes: whose it is (game-surface-hits.ts)
    if (f.paint) mesh.userData.sectorKind = f.paint;
    mesh.userData.room = map.sectors[f.sector]!.zone + 1;  // the zone's synthesized room id (game-sector-mesh)
    mesh.visible = rt.phase[i] !== 'open';
    ctx.world.levelGroup.add(mesh);
    return mesh;
  }));
  const spread = sectorSpread(map, ctx.world.level.ground as SectorGround);
  /** Who was within earshot of the player as each closet began to open, with it still shut. */
  const before = new Map<number, (at: Vec3) => number>();
  /** An open closet is an ambush sprung: whoever waits in it or right behind it comes for the player. Shut, it kept
   *  the gunfire out (encounter-director.ts WAKE), so they would otherwise still be asleep. */
  const spring = (closet: number) => {
    const away = spread(rt.defs[closet]!.sector), feet = ctx.player.player.pos, outside = before.get(closet);
    for (const a of ctx.world.actors) {
      const at = a.pose().pos;
      // Whoever was on the player's side of it all along has seen and heard no more than he had.
      if (outside && outside(at) <= 1) continue;
      if (away(at) <= 1 && Math.hypot(at[0] - feet[0], at[2] - feet[2]) < AMBUSH_M) ctx.world.encounter.tell(a.id, feet);
    }
  };
  return {
    rt, meshes: sides.flat(),
    step(dt) {
      const events = rt.step(dt);
      for (const e of events) spring(e.closet);
      if (events.length === 0 && !rt.phase.includes('opening')) return;
      rt.defs.forEach((d, i) => {
        slides[i]!.value = rt.at[i]! - d.shut;
        for (const m of sides[i]!) m.visible = rt.phase[i] !== 'open';
      });
    },
    levelEvent(event) {
      const [x, , z] = ctx.player.player.pos, heard = spread((ctx.world.level.ground as SectorGround).sectorAt(x, z));
      for (const i of rt.fire(event)) {
        before.set(i, heard);
        ctx.telemetry.telemetry.event('closet', { id: rt.defs[i]!.id, phase: 'opening' });
      }
    },
    lineShut: i => rt.lineShut(i),
    snapshot: () => rt.defs.map((d, i) => ({ id: d.id, sector: d.sector, opensOn: d.opensOn, phase: rt.phase[i]!, at: +rt.at[i]!.toFixed(3) })),
  };
}
