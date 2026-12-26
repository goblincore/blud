// src/lab/sdf-zombie/webgpu/skeleton-spike/renderer/contract.ts
//
// Define the forward segment renderer API, including pose hooks, damage, lighting and diagnostics.

import type * as THREE from 'three/webgpu';
import type { BoneInstancerUniforms, PicksLike } from '../../bone-instancer';
import type { BoneFieldSource } from '../contract';
import type { Vec3 } from '../../../types';
import type { SkullFollow, SplitWarp } from '../../../head-split';
import type { OrganLook, OrganLookName } from '../mesh-organ';
import type { ReachSphere } from '../organ-reach';
import type { SkullStrikes } from '../skull-split-hit';

export interface SegmentMeshRenderer {
  object: THREE.Group;
  /** Owners whose seated eyes carry the portrait's red glow. */
  redEyes: WeakSet<object>;
  uniforms: BoneInstancerUniforms;
  /** Re-pose every actor's segments for this frame. `entries[i]` is actor
   *  i's CURRENT contract sources (rebuild the entry on sever re-derive).
   *  `shown` (visual-actor-cull task 2) is the set of owners to draw: an
   *  owner outside it has its meshes set invisible and receives NO pose
   *  writes (meshes stay allocated, so re-showing is one update away).
   *  Omitted = draw every entry, the pre-cull behaviour.
   *  `extra` (melee head damage, Task 10): an optional WORLD-space affine
   *  (column-major 4x4) applied after a segment's rigid pose, per owner and
   *  segment key — the head deform's squash and dents on the 'head' skull
   *  segment, so the skull deforms with the flesh (its seated eyes ride the
   *  same matrix). Null = the rigid pose.
   *  `split` (the head split): `warp` answers the split the march DRAWS for this owner's segment (the view's
   *  splitDrawn for the 'head' segment), or null. The segment and its eyes are then drawn once per piece of the
   *  skull's split (head-split.ts skullSplitOf), each copy turned by its piece's bone angle and clipped to it. Null,
   *  or `split` omitted = the closed draw, exactly. `seed` answers the owner's fracture seed (its actor id: each head
   *  breaks along its own pattern, the same one whatever else split before it); omitted = 0. The hook is kept until
   *  the next update: fractureSkull and explodeSkull ask it for the split their owner's skull is drawn with.
   *  `reach` (organs as mesh): the owner's wound exposure spheres (cut-wound.ts boneExposureOf), or null for none. An
   *  organ source is drawn only when one reaches its posed bound (organNeeded). Omitted = no reach test. */
  update(
    entries: ReadonlyArray<readonly BoneFieldSource[]>, owners?: readonly object[], shown?: ReadonlySet<unknown>,
    exposed?: ReadonlySet<unknown>, extra?: (owner: object, segment: string) => ArrayLike<number> | null,
    split?: { warp(owner: object, segment: string): SplitWarp | null; seed?(owner: object): number },
    reach?: (owner: object) => ReadonlyArray<ReachSphere> | null,
  ): void;
  /** The organ material's look, live (mesh-organ.ts): `tint` = (organColor, organAmp), the march's own two values,
   *  copied from a body view by the game; `cfg`, `gloss`, `occ`, `detail` and `relief` as OrganLook. */
  readonly organLook: {
    tint: { value: THREE.Vector4 }; cfg: { value: THREE.Vector4 }; gloss: { value: THREE.Vector4 }; occ: { value: THREE.Vector4 };
    detail: { value: THREE.Vector4 }; relief: { value: THREE.Vector4 };
  };
  /** Set the organ look: one of ORGAN_LOOKS by name, or its numbers. Returns the values in force. */
  setOrganLook(look?: OrganLookName | Partial<OrganLook>): OrganLook;
  /** The split skull's look, live: `follow` set by hand replaces HEAD_SPLIT.skull.follow (null = that table; a
   *  number is one share for every stage, 1 rides the flesh, 0 the whole skull; or another table); `jag` = (zigAmp,
   *  zigLen, chipAmp, chipLen) and `jagShape` = (wobble, wobbleAlong, wobbleUp, upFreq), the fracture edge
   *  (mesh-split.ts meshSplitJag); `inside` the bone's inner wall (the sculpted skull's and the eyes': an anatomical
   *  plate has none); `rim` = (the broken edge's colour, its width in metres). */
  readonly splitLook: {
    follow: SkullFollow | null; jag: { value: THREE.Vector4 }; jagShape: { value: THREE.Vector4 };
    inside: { value: THREE.Color }; rim: { value: THREE.Vector4 };
  };
  /** Diagnostics: which batches are drawn (both true by default). A capture tells bone or eye pixels from everything
   *  else by a shown / hidden pair of the same frame. Takes effect at the next update. */
  readonly show: { bones: boolean; eyes: boolean; organs: boolean };
  /** Copy each drawn instance's OWNER picks into its batch's iLights (shared light list, Task
   *  11): `lightsOf(owner)` is the owner actor's `bodyLights` value, read NOW, so call it after
   *  this frame's picks are written (the game's light loop runs after update). Undefined/null =
   *  no owner picks (the instance keeps the old key). `fillOf(owner)` (Task 11b) is the owner
   *  room's fill factor, written to iFill (the list branch scales the bone ambient by it); omitted,
   *  or an owner with no picks: 1. Allocation-free. */
  syncLights(lightsOf: (owner: unknown) => PicksLike | null | undefined, fillOf?: (owner: unknown) => number): void;
  /** Diagnostic: the iFill values of this owner's drawn instances, eyes included. */
  ownerFill(owner: unknown): number[];
  /** Diagnostic: the iLights rows (4 packed picks each) of this owner's drawn instances, eyes
   *  included, as last written by syncLights. */
  ownerLights(owner: unknown): number[][];
  /** A pellet or slug that met `owner`'s flesh at `point`: the skull is cast (fractureSkull), then an eye near the
   *  hit is ejected. Returns the eyes ejected.
   *  `step` (a travelling projectile): `from` is where its step began and `by` the projectile, which remembers the
   *  skulls it has damaged. On a head whose split is drawn, on the anatomical skull, the skull is then cast from
   *  `from`, as far as the flesh and a bullet's reach on, so bone standing in front of the flesh counts; and not at
   *  all when `by` has damaged this skull already (skull-split-hit.ts skullShotCast). Every other head, and `step`
   *  omitted: from `point`, a bullet's reach on, as ever. */
  impact(
    owner: object, sources: readonly BoneFieldSource[], point: readonly [number, number, number], direction: readonly [number, number, number],
    kind: 'pellet' | 'slug', step?: { from: Vec3; by?: SkullStrikes },
  ): number;
  /** A projectile's step `from`..`to` that met NO flesh of `owner` (`to`: where the step ends, or where the
   *  projectile stopped in something else). On a head whose split is drawn, on the anatomical skull, bone stands in
   *  the gap with no flesh in front of it: when the step passes the skull it is cast along its length, and the first
   *  plate it meets is damaged (a plate that breaks leaves as fractureSkull's does). `by`, the projectile, then
   *  remembers this skull, and a projectile that has damaged it already is not cast. Nothing else of a hit happens,
   *  and any other head is left alone. Returns the plates released. */
  skullPass(owner: object, sources: readonly BoneFieldSource[], from: Vec3, to: Vec3, direction: Vec3, kind: 'pellet' | 'slug', by?: SkullStrikes): number;
  /** Diagnostics: the bone the world ray `point` + t `direction` meets first on `owner`'s anatomical skull as it is
   *  drawn, within `reach` (m; a bullet's reach when omitted): the plate's id, the piece whose copy shows it there and
   *  the distance along the ray. The test fractureSkull makes, with nothing damaged. Null: no bone, or no such skull. */
  skullRay(owner: object, sources: readonly BoneFieldSource[], point: Vec3, direction: Vec3, reach?: number): { plate: string; piece: 0 | 1 | 2; distance: number } | null;
  stepDebris(dt: number): void;
  eyeState(owner: object): { missing: number[]; debris: number };
  skullState(owner: object): { missing: number; pieces: string[] };
  /** A pellet or slug at the anatomical skull: the world ray `point` + t `direction` damages the first plate it
   *  meets (skull-fracture.ts damageSkull), and a plate that breaks is released as a fragment. On a head the last
   *  update's `split` hook answers for, the ray is tested against the plates where their copies are DRAWN
   *  (skull-split-hit.ts), and the fragment leaves from the turn of the piece that was hit: its position, its
   *  orientation and its launch. A closed head: the closed head's frame, as ever. Returns the plates released. */
  fractureSkull(owner: object, sources: readonly BoneFieldSource[], point: Vec3, direction: Vec3, kind: 'pellet' | 'slug'): number;
  /** THE SKULL COMES APART (a head pop). The anatomical skull releases every plate it still has. A SCULPTED head
   *  mesh has no plates: it is cut into the named fragments of sculpt-fragments.ts, each thrown as a mesh gib the way
   *  a plate is (the same launch rule and support points; its geometry its own, freed when the gib is evicted), with
   *  the sculpt's paint outside and the bone's dark inner wall on its back faces. Either skull: the owner's head
   *  segment and its seated eyes stop being drawn at once, in the batches as they stand, so no frame shows both.
   *  The cut is made at a mesh's first pop and kept (fragmentStats). On a split head each piece leaves from the turn
   *  of the split piece that owns its pivot. Returns the pieces released. */
  explodeSkull(owner: object, sources: readonly BoneFieldSource[], direction: Vec3): number;
  /** LET WHOLE SEGMENTS GO (the melt): each of `sources` (bone, not organ) leaves `owner` as a loose mesh of its own,
   *  the same geometry on the same material at the pose it is drawn in, on the gib physics (the renderer's spawn
   *  callback) with velocity `vel`. Eyes are not carried. The caller stops passing those sources to update().
   *  Returns the meshes released (0 with no spawn callback). */
  dropSegments(owner: object, sources: readonly BoneFieldSource[], vel: Vec3): number;
  /** The sculpted skull's fragment cuts so far: how many head meshes have been cut, and the last cut's time (ms). */
  fragmentStats(): { meshes: number; lastMs: number };
  /** This frame's craters (world centre + radius) for the exposure gradient. */
  setWounds(wounds: ReadonlyArray<{ pos: readonly [number, number, number]; radius: number }>): void;
  /** Diagnostics: the exposure rows setWounds last uploaded (what the shader reads), as [x, y, z, radius]. */
  exposureRows(): number[][];
  /** Coverage accounting for diagnostics: meshed segment/vertex/triangle
   *  counts from the LAST update, plus cache extraction-health flags. */
  readonly stats: {
    actors: number; segments: number; rigid: number; limb: number;
    hidden: number; verts: number; tris: number;
    overflow: number; clamped: number; droppedQuads: number;
    /** Organ instances drawn by the last update (0 with no organ source, or none reached). */
    organs: number;
  };
  /** This update's instanced draws (tests, diagnostics): owner, eye or segment, world matrix, and for a copy of a
   *  split head the piece it is clipped to (0 the rest, 1 the + half, 2 the - half; null = not split). */
  readonly drawn: ReadonlyArray<{ owner: unknown; eye: boolean; organ: boolean; matrix: THREE.Matrix4; geometry: THREE.BufferGeometry; piece: 0 | 1 | 2 | null }>;
  /** How many instanced draws this update issued (one per segment geometry in use, plus eyes). */
  readonly draws: number;
  /** PRE-WARM (PREWARM_PER_UPDATE): the next update makes, and draws once degenerate, up to `n` (default all) batches
   *  for referenced geometries that have none yet, instead of PREWARM_PER_UPDATE. The boot frame can also request the split skull and eye variants. */
  prewarmNext(n?: number, splits?: boolean): void;
  /** Referenced geometries still waiting for their pre-warm batch (0 = every one is built). */
  readonly prewarmPending: number;
  /** Remove every actor slot while keeping material/uniforms reusable. */
  clear(): void;
  dispose(): void;
}

export type SpawnSkull = (object: THREE.Object3D, pos: Vec3, vel: Vec3, angular: Vec3, radius: number,
  support: readonly { c: Vec3; r: number }[]) => void;
