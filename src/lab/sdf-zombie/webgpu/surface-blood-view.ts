// src/lab/sdf-zombie/webgpu/surface-blood-view.ts
//
// Persistent surface blood (opt-in, `?surfaceblood=1`): sweeps the blood sim's droplets against the level's meshes, keeps the stains as per-receiver decal geometry, and draws them lit.
//
import * as THREE from 'three/webgpu';
import { uniform } from 'three/tsl';
import type { Vec3 } from '../types';
import type { BloodSim, Droplet } from '../blood-sim';
import { createStains, clearStains, depositStain, indexTriangles, projectStain, sweepTriangles,
  type SurfaceHit, type Stain, type StainLook, type TriangleIndex, type DecalSoup } from '../blood-surface';
import { PAINT_MIN_NY, spatterStamp, surfaceKind, type Stamp } from '../blood-spatter';
import { createBloodPaintView, type BloodPaintView, type BloodPaintStats } from './blood-paint-view';
import { bloodSurfaceGeometry, bloodSurfaceMaterial } from './blood-surface-material';
const MAX_VERTICES = 65536;

type Drop = Pick<Droplet, 'vel' | 'size'> & { burst?: boolean };
/** A floor landing waiting for the stamp budget, kept whole (with the panel look it landed under) so a refused stamp,
 *  or one drained after paint was turned off, can still become the stain it would have been. */
interface Landed { stamp: Stamp; hit: SurfaceHit; d: Drop; look: StainLook }
/** Past the budget, a queue longer than this keeps draining that frame up to STAMP_HARD_MS (or the budget, if that
 *  is larger): blood never lags seconds behind. */
export const STAMP_QUEUE_CAP = 48;
export const STAMP_HARD_MS = 4;
/** The paint's stats plus the stamp queue: landings waiting, and the ms the last sync() spent stamping. */
export type SurfacePaintStats = BloodPaintStats & { queued: number; stampMsLastFrame: number };

// Keep the values that can change on a merge separate from the mutable stain.
// Entry identity then represents exactly what was packed into the last draw.
interface ProjectedStain {
  stain: Stain; width: number; height: number; born: number; soup: DecalSoup;
}

interface Receiver {
  drawn: ProjectedStain[];
  id: number; mesh: THREE.Mesh; index: TriangleIndex; inverse: THREE.Matrix4;
  bounds: THREE.Box3; decal: THREE.Mesh; room: number;
  /** Static: paint may bake on it. Paint is a world-space copy that never follows a mesh, so a receiver that moves
   *  or hides (isDynamicReceiver) keeps old stains, which follow its matrix and visibility. */
  paintable: boolean;
}

/** A level mesh that moves or hides in play: a barrel (its drum, lid or stub), a door, the merged barrel batches, or
 *  anything tagged `userData.dynamic`. */
export function isDynamicReceiver(mesh: THREE.Object3D): boolean {
  const u = mesh.userData;
  return u.barrel !== undefined || u.door !== undefined || !!u.dynamic;
}
export interface SurfaceBloodView {
  enabled: boolean;
  look: StainLook;
  group: THREE.Group;
  /** Blood paint (null without the `paint` option). Floor landings are baked into it while it is enabled. */
  paint: BloodPaintView | null;
  /** Floor landings are queued and stamped in sync() until this many ms have gone (at least one a frame). */
  stampBudgetMs: number;
  setPaint(on: boolean): void;
  setEnabled(on: boolean): void;
  setLook(look: StainLook): void;
  clear(): void;
  advance(dt: number): void;
  sync(): void;
  sweep(from: Vec3, to: Vec3): SurfaceHit | null;
  deposit(hit: SurfaceHit, d: Drop): void;
  burst(from: Vec3, to: Vec3, count?: number): boolean;
  stats(): { enabled: boolean; stains: number; vertices: number; receivers: number; triangles: number; merged: number; evicted: number; clipped: number; clock: number; look: StainLook; paint: SurfacePaintStats | null };
  snapshot(): { id: number; receiver: string; pos: Vec3; normal: Vec3; look: string }[];
  precompile(camera: THREE.Camera): Promise<void>;
  readonly panel: HTMLDetailsElement;
  panelVisible(on: boolean): void;
  dispose(): void;
}

function soup(mesh: THREE.Mesh): Float32Array {
  const g = mesh.geometry, p = g.getAttribute('position'), ix = g.index;
  if (!p) return new Float32Array();
  const instanced = mesh as THREE.InstancedMesh;
  const instances = instanced.isInstancedMesh ? instanced.count : 1;
  const count = ix?.count ?? p.count;
  const out = new Float32Array(count * instances * 3), v = new THREE.Vector3(), matrix = new THREE.Matrix4();
  for (let instance = 0; instance < instances; instance++) {
    if (instanced.isInstancedMesh) instanced.getMatrixAt(instance, matrix); else matrix.identity();
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(p, ix ? ix.getX(i) : i).applyMatrix4(matrix);
      v.toArray(out, (instance * count + i) * 3);
    }
  }
  return out;
}
function geometry(data: DecalSoup, tangents: number[], params: number[]): THREE.BufferGeometry {
  return bloodSurfaceGeometry({ positions: data.positions, normals: data.normals, uvs: data.uvs, tangents, data: params });
}

/** The only Three boundary: extract local triangles, transform queries, upload
 * pure projected geometry and bind WGSL to the room's existing light list. */
export function createSurfaceBloodView(opts: {
  scene: THREE.Scene; level: THREE.Group; sim: BloodSim; renderer: THREE.WebGPURenderer;
  lightsFor(mesh: THREE.Mesh): THREE.MeshStandardNodeMaterial['lightsNode'];
  roomFor(mesh: THREE.Mesh): number;
  /** Level surfaces to use as they are, first and in this order; the merged meshes that draw them are skipped. */
  pieces?: readonly THREE.Mesh[];
  /** Bake floor landings into blood paint (phase A); `initialLayers` sizes its texture at the start. */
  paint?: boolean | { initialLayers?: number };
  /** Per-frame stamping budget, ms (default 1). */
  stampBudgetMs?: number;
  /** The budget's clock (default performance.now); tests pass their own. */
  now?: () => number;
}): SurfaceBloodView {
  const state = createStains(), receivers: Receiver[] = [], group = new THREE.Group();
  group.name = 'persistent-surface-blood'; group.visible = false; opts.scene.add(group);
  const clock = uniform(0);
  // the paint overlays are world space under `group`, which stays at the identity (never moved or parented)
  const paint: BloodPaintView | null = opts.paint
    ? createBloodPaintView({ parent: group, renderer: opts.renderer, clock, lightsFor: opts.lightsFor,
      initialLayers: typeof opts.paint === 'object' ? opts.paint.initialLayers : undefined,
      // the room's stain material draws its paint too: one blood program per room (boot cost)
      materialFor: (mesh, room) => material(mesh, room) })
    : null;
  let landings = 0;
  // floor landings waiting for the stamp budget, oldest first from `head`
  const queue: (Landed | undefined)[] = [];
  let head = 0, stampMsLastFrame = 0;
  const now = opts.now ?? (() => performance.now());
  const materials = new Map<number, THREE.MeshStandardNodeMaterial>();
  /** Per room, the receiveShadow values of its receivers (precompile warms each). */
  const shadowModes = new Map<number, Set<boolean>>();
  let built = false, revision = -1, vertices = 0, clipped = 0;
  /** The camera of a precompile that found the view disabled: a later setEnabled(true) compiles with it. */
  let skippedCamera: THREE.Camera | null = null;
  const cached = new Map<number, ProjectedStain>();
  const worldBox = new THREE.Box3(), fromV = new THREE.Vector3(), toV = new THREE.Vector3(), normalV = new THREE.Vector3();
  function material(receiver: THREE.Mesh, room: number): THREE.MeshStandardNodeMaterial {
    const old = materials.get(room); if (old) return old;
    const m = bloodSurfaceMaterial(opts.lightsFor(receiver), paint?.sampler() ?? null);
    materials.set(room, m); return m;
  }
  function build() {
    if (built) return; built = true;
    opts.level.updateMatrixWorld(true);
    const pieces = new Set<THREE.Object3D>(opts.pieces);
    const add = (o: THREE.Object3D) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || mesh.userData.skipLevelLights || mesh.userData.sway || !mesh.visible) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (mats.some(m => m.transparent || m.opacity < 0.99)) return;
      const positions = soup(mesh); if (!positions.length) return;
      const index = indexTriangles(positions), room = opts.roomFor(mesh);
      const decal = new THREE.Mesh(geometry({ positions: [], normals: [], uvs: [] }, [], []), material(mesh, room));
      decal.name = `surface-blood:${mesh.name || receivers.length}`;
      decal.matrixAutoUpdate = false; decal.frustumCulled = false; decal.renderOrder = 2;
      decal.receiveShadow = mesh.receiveShadow;
      let modes = shadowModes.get(room); if (!modes) shadowModes.set(room, modes = new Set());
      modes.add(mesh.receiveShadow);
      decal.visible = false; group.add(decal);
      const paintable = !isDynamicReceiver(mesh);
      receivers.push({ drawn: [], id: receivers.length, mesh, index, inverse: new THREE.Matrix4(), bounds: new THREE.Box3(), decal, room, paintable });
      if (paint && paintable) {
        // snapshotted in world space at build: paint does not follow a receiver that moves later (phase A)
        mesh.updateWorldMatrix(true, false);
        const world = new Float32Array(positions.length), v = new THREE.Vector3();
        for (let k = 0; k < positions.length; k += 3) v.fromArray(positions, k).applyMatrix4(mesh.matrixWorld).toArray(world, k);
        paint.addReceiver(mesh, world, room);
      }
    };
    pieces.forEach(add);
    opts.level.traverse((o) => { if (!pieces.has(o) && !o.userData.mergedSurfaces) add(o); });
    transforms();
  }
  function transforms() {
    for (const r of receivers) {
      r.mesh.updateWorldMatrix(true, false);
      // An identity transform still needs its initial bounds. Visibility can
      // change independently of the matrix (doors and breakable barrels).
      if (r.bounds.isEmpty() || !r.decal.matrix.equals(r.mesh.matrixWorld)) {
        r.inverse.copy(r.mesh.matrixWorld).invert();
        r.bounds.min.fromArray(r.index.root.min); r.bounds.max.fromArray(r.index.root.max);
        r.bounds.applyMatrix4(r.mesh.matrixWorld);
        r.decal.matrix.copy(r.mesh.matrixWorld);
        r.decal.matrixWorldNeedsUpdate = true;
      }
      r.decal.visible = r.drawn.length > 0 && r.mesh.visible;
    }
  }
  /** Today's geometry stain for a landing (walls, other, paint off, or a stamp the paint refused). */
  function stain(hit: SurfaceHit, d: Drop, look: StainLook = view.look): void {
    const r = receivers[hit.receiver]; if (!r) return;
    const at = fromV.fromArray(hit.pos).applyMatrix4(r.inverse).toArray() as unknown as Vec3;
    const normal = normalV.fromArray(hit.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(r.inverse)).normalize().toArray() as unknown as Vec3;
    // Linear velocity transformed without normalising away impact speed.
    const velocity = toV.fromArray(d.vel).applyMatrix3(new THREE.Matrix3().setFromMatrix4(r.inverse)).toArray() as unknown as Vec3;
    depositStain(state, { ...hit, pos: at, normal }, velocity, d.size, look);
  }
  /** Stamp queued floor landings, oldest first, until the budget is spent (always at least one); a queue still over
   *  STAMP_QUEUE_CAP then keeps draining, all of it if it can, until STAMP_HARD_MS. A stamp the paint refuses (tile
   *  budget full, or no texel written) becomes a stain, as it did when stamping was immediate; with paint turned off,
   *  every queued landing does. */
  function drain(): void {
    stampMsLastFrame = 0;
    if (!paint || head >= queue.length) return;
    if (!paint.enabled) {
      while (head < queue.length) { const q = queue[head]!; queue[head++] = undefined; stain(q.hit, q.d, q.look); }
      queue.length = 0; head = 0; return;
    }
    const t0 = now(), hard = Math.max(STAMP_HARD_MS, view.stampBudgetMs);
    let catchUp = false; // set when the budget is spent with more than STAMP_QUEUE_CAP still waiting
    while (head < queue.length) {
      const q = queue[head]!; queue[head++] = undefined;
      // stamped at this frame's clock, so its 0.25 s fade-in starts when it is drawn
      if (!paint.stamp(q.stamp, state.clock)) stain(q.hit, q.d, q.look);
      const spent = now() - t0;
      if (spent >= hard) break;
      if (spent >= view.stampBudgetMs && !catchUp) {
        if (queue.length - head <= STAMP_QUEUE_CAP) break;
        catchUp = true;
      }
    }
    stampMsLastFrame = now() - t0;
    if (head >= queue.length) { queue.length = 0; head = 0; }
    else if (head >= 256 && head * 2 >= queue.length) { queue.splice(0, head); head = 0; }
  }
  const panel = document.createElement('details');
  panel.style.cssText = 'position:fixed;left:12px;bottom:85px;z-index:30;background:#171416e8;color:#ddd;padding:8px 10px;font:12px monospace;border:1px solid #653039;max-width:245px';
  panel.innerHTML = '<summary>Surface blood · candidate</summary><label style="display:block;margin:8px 0"><input type="checkbox"> Persistent stains</label><label>Look <select><option value="auto">Impact-driven</option><option value="wet">Wet splatter</option><option value="dry">Dry stain</option><option value="smear">Smear</option></select></label><div style="margin-top:8px"><button>Clear stains</button></div>';
  panel.style.display = 'none';
  document.body.append(panel);
  const checkbox = panel.querySelector('input')!, select = panel.querySelector('select')!;
  const view: SurfaceBloodView = {
    enabled: false, look: 'auto', group, paint, stampBudgetMs: opts.stampBudgetMs ?? 1,
    setPaint(on) { paint?.setEnabled(on); }, // the group's own visibility still hides it when decals are off
    setEnabled(on) {
      view.enabled = on; checkbox.checked = on;
      if (on) build(); group.visible = on;
      // boot precompiled while disabled: compile the materials and warm the brush now, off the frame (a stamp before
      // it finishes may still build its sprite)
      if (on && skippedCamera) { const c = skippedCamera; skippedCamera = null; void view.precompile(c); }
    },
    setLook(look) { view.look = look; select.value = look; },
    clear() {
      clearStains(state); clock.value = state.clock; cached.clear(); paint?.clear(); landings = 0;
      queue.length = 0; head = 0; view.sync();
    },
    advance(dt) {
      if (view.enabled) { state.clock += Math.max(0, dt); clock.value = state.clock; transforms(); }
    },
    sweep(from, to) {
      if (!view.enabled) return null;
      worldBox.setFromPoints([fromV.fromArray(from), toV.fromArray(to)]).expandByScalar(1e-5);
      let best: SurfaceHit | null = null;
      for (const r of receivers) {
        if (!r.mesh.visible || !worldBox.intersectsBox(r.bounds)) continue;
        const a = fromV.fromArray(from).applyMatrix4(r.inverse).toArray() as unknown as Vec3;
        const b = toV.fromArray(to).applyMatrix4(r.inverse).toArray() as unknown as Vec3;
        const hit = sweepTriangles(r.index, a, b, r.id);
        if (!hit || (best && hit.t >= best.t)) continue;
        best = { ...hit, pos: fromV.fromArray(hit.pos).applyMatrix4(r.mesh.matrixWorld).toArray() as unknown as Vec3,
          normal: normalV.fromArray(hit.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(r.mesh.matrixWorld)).normalize().toArray() as unknown as Vec3 };
      }
      return best;
    },
    deposit(hit, d) {
      if (paint?.enabled) {
        // Blood paint: floor landings are queued for the stamp budget (sync), every one of them; ceilings are
        // dropped; walls and 'other' keep today's stains, so the kind is decided before the spatter rules run.
        const kind = surfaceKind(hit.normal);
        if (kind === 'ceiling') return;
        // only near-flat floor on a static receiver bakes (PAINT_MIN_NY, isDynamicReceiver); the rest of the floor
        // keeps the old stains
        if (kind === 'floor' && hit.normal[1] >= PAINT_MIN_NY && receivers[hit.receiver]?.paintable) {
          const look = view.look === 'wet' || view.look === 'smear' ? view.look : undefined;
          const stamp = spatterStamp({ pos: hit.pos, normal: hit.normal, vel: d.vel, size: d.size, burst: !!d.burst }, landings++, undefined, look);
          queue.push({ stamp, hit, d, look: view.look });
          return;
        }
      }
      stain(hit, d);
    },
    burst(from, to, count = 24) {
      if (!view.enabled || ![...from, ...to].every(Number.isFinite)) return false;
      transforms(); const hit = view.sweep(from, to); if (!hit) return false;
      const n = new THREE.Vector3().fromArray(hit.normal), u = new THREE.Vector3().crossVectors(n, Math.abs(n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
      const v = new THREE.Vector3().crossVectors(n, u);
      for (let i = 0; i < Math.max(1, Math.min(80, count)); i++) {
        const angle = i * 2.399963, spread = Math.sqrt(i / count) * 0.35;
        const p = new THREE.Vector3().fromArray(hit.pos).addScaledVector(n, 0.18).addScaledVector(u, Math.cos(angle) * spread).addScaledVector(v, Math.sin(angle) * spread);
        const vel = n.clone().multiplyScalar(-3.5).addScaledVector(u, view.look === 'smear' ? 6 : 0);
        opts.sim.droplets.push({ pos: p.toArray() as [number, number, number], vel: vel.toArray() as [number, number, number], age: 0, life: 2, size: 0.05, kind: 'drop' });
      }
      // Same cap as emission, including a developer preview.
      while (opts.sim.droplets.length > 600) opts.sim.droplets.shift();
      return true;
    },
    sync() {
      drain(); // stamps first (a refused one adds a stain), then the paint uploads, every frame
      paint?.sync(view.enabled); // no brush warm-up while surface blood is off
      if (!built || revision === state.revision) return;
      revision = state.revision; vertices = 0; clipped = 0;
      // Group once, preserving receiver order and the global vertex budget.
      // A change to one receiver can still clip or reveal a later one.
      const byReceiver = new Map<number, ProjectedStain[]>();
      const ids = new Set<number>();
      for (const d of state.stains) {
        ids.add(d.id);
        const prev = cached.get(d.id);
        const soup = prev && prev.width === d.width && prev.height === d.height
          ? prev.soup : projectStain(receivers[d.receiver]!.index, d);
        const entry = prev && prev.soup === soup && prev.born === d.born
          ? prev : { stain: d, width: d.width, height: d.height, born: d.born, soup };
        cached.set(d.id, entry);
        const batch = byReceiver.get(d.receiver);
        if (batch) batch.push(entry);
        else byReceiver.set(d.receiver, [entry]);
      }
      for (const id of cached.keys()) if (!ids.has(id)) cached.delete(id);
      for (const r of receivers) {
        const batch = byReceiver.get(r.id);
        if (!batch && !r.drawn.length) continue;
        const next: ProjectedStain[] = [];
        for (const entry of batch ?? []) {
          const count = entry.soup.positions.length / 3;
          if (count === 0 || vertices + count > MAX_VERTICES) { clipped++; continue; }
          next.push(entry);
          vertices += count;
        }
        if (next.length === r.drawn.length && next.every((e, i) => e === r.drawn[i])) continue;
        r.drawn = next;
        const data: DecalSoup = { positions: [], normals: [], uvs: [] }, tangents: number[] = [], params: number[] = [];
        for (const { soup, stain: d } of next) {
          for (const key of ['positions', 'normals', 'uvs'] as const) for (const value of soup[key]) data[key].push(value);
          for (let i = 0; i < soup.positions.length / 3; i++) {
            tangents.push(...d.tangent);
            params.push(d.seed, d.born, d.look === 'dry' ? 1 : d.look === 'smear' ? 2 : 0, 1);
          }
        }
        const old = r.decal.geometry; r.decal.geometry = geometry(data, tangents, params); old.dispose();
        r.decal.visible = r.drawn.length > 0 && r.mesh.visible;
      }
    },
    stats: () => ({ enabled: view.enabled, stains: state.stains.length, vertices, receivers: receivers.length,
      triangles: receivers.reduce((n, r) => n + r.index.triangles, 0), merged: state.merged, evicted: state.evicted, clipped, clock: state.clock, look: view.look,
      paint: paint ? { ...paint.stats(), queued: queue.length - head, stampMsLastFrame: Math.round(stampMsLastFrame * 100) / 100 } : null }),
    snapshot: () => state.stains.map(d => {
      const r = receivers[d.receiver]!;
      return { id: d.id, receiver: r.mesh.name, pos: new THREE.Vector3().fromArray(d.pos).applyMatrix4(r.mesh.matrixWorld).toArray() as unknown as Vec3,
        normal: new THREE.Vector3().fromArray(d.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(r.mesh.matrixWorld)).normalize().toArray() as unknown as Vec3, look: d.look };
    }),
    async precompile(camera) {
      if (!view.enabled) { skippedCamera = camera; return; }
      const warmScene = new THREE.Scene();
      const data = { positions: [-0.1, 0, 0, 0.1, 0, 0, 0, 0.1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1], uvs: [-1, -1, 1, -1, 0, 1] };
      const g = geometry(data, [1, 0, 0, 1, 0, 0, 1, 0, 0], [0.5, 0, 0, 1, 0.5, 0, 0, 1, 0.5, 0, 0, 1]);
      // one warm mesh per room material and shadow mode its receivers use (blood meshes copy the receiver's
      // receiveShadow, and the program differs with it)
      for (const [room, m] of materials) for (const shadow of shadowModes.get(room) ?? [true]) {
        const mesh = new THREE.Mesh(g, m); mesh.receiveShadow = shadow; warmScene.add(mesh);
      }
      try { await opts.renderer.compileAsync(warmScene, camera); } finally { g.dispose(); }
      await paint?.precompile(camera);
    },
    panel,
    panelVisible(on) { panel.style.display = on ? '' : 'none'; },
    dispose() {
      paint?.dispose(); panel.remove(); group.removeFromParent(); for (const r of receivers) r.decal.geometry.dispose();
      for (const m of materials.values()) m.dispose(); receivers.length = 0; materials.clear(); cached.clear();
    },
  };
  checkbox.onchange = () => view.setEnabled(checkbox.checked);
  select.onchange = () => view.setLook(select.value as StainLook);
  panel.querySelector('button')!.onclick = () => view.clear();
  return view;
}
