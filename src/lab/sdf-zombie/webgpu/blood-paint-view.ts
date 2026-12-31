// Blood paint view (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 3): the only Three code
// of blood paint. Owns the RG8 DataArrayTexture (the store's texels; dirty layers uploaded with addLayerUpdate,
// a new texture when the store grows), one overlay mesh per room drawn with that room's lights, and the uniforms.
// The look is WGSL (blood-paint.wgsl.ts); the logic is blood-paint.ts / blood-paint-mask.ts / blood-spatter.ts.
import * as THREE from 'three/webgpu';
import { attribute, float, texture, uniform, uniformArray, uv, vec2 } from 'three/tsl';
import { PAINT, clearPaint, createPaintStore, createPaintWarmup, emptyOverlay, paintStamp, takeChanges, tileOverlay, type OverlaySoup, type PaintStore, type Tile } from '../blood-paint';
import type { Stamp } from '../blood-spatter';
import { indexTriangles, type TriangleIndex } from '../blood-surface';
import { bloodSurfaceGeometry, bloodSurfaceMaterial, type PaintSampler } from './blood-surface-material';

interface PaintReceiver { mesh: THREE.Mesh; world: TriangleIndex; room: number; min: THREE.Vector3; max: THREE.Vector3 }
interface RoomOverlay { mesh: THREE.Mesh; tiles: Map<number, OverlaySoup>; stale: boolean }

export interface BloodPaintStats {
  enabled: boolean; tiles: number; capacity: number; maxTiles: number; stamps: number; dropped: number;
  texelWrites: number; grows: number; dirtyLastFrame: number; uploadBytesLastFrame: number; textureBytes: number;
  overlayVertices: number; stampMs: number;
  /** The brush warm-up is done (createPaintWarmup), and its longest step so far (ms). */
  warmed: boolean; warmStepMs: number;
}
export interface BloodPaintView {
  enabled: boolean;
  /** A static level mesh paint may lie on; `world` is its triangle soup in world space. */
  addReceiver(mesh: THREE.Mesh, world: Float32Array, room: number): void;
  /** Bake a stamp now (false: not a floor stamp, or no texel written). */
  stamp(s: Stamp, clock: number): boolean;
  /** The paint's nodes for a blood material (bloodSurfaceMaterial): fresh per call. */
  sampler(): PaintSampler;
  /** The tile base the shader reads for a layer (the uniform array, set at sync). */
  tileBase(layer: number): number;
  /** Whether the brush is warm: sync() warms it a step a frame while enabled (createPaintWarmup). */
  warmed(): boolean;
  /** Once per frame (`warm` false: no brush warm-up step this frame, e.g. surface blood is off): upload dirty layers, swap the texture after growth, rebuild overlays of new tiles. */
  sync(warm?: boolean): void;
  clear(): void;
  setEnabled(on: boolean): void;
  texture(): THREE.DataArrayTexture;
  stats(): BloodPaintStats;
  precompile(camera: THREE.Camera): Promise<void>;
  dispose(): void;
}

function makeTexture(s: PaintStore): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(s.texels, s.res, s.res, s.capacity);
  t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false; t.needsUpdate = true; // first upload: every layer
  return t;
}

const vertexCount = (m: THREE.Mesh): number => m.geometry.getAttribute('position')?.count ?? 0;

/** An overlay geometry with every attribute the blood material reads, empty or not (bloodSurfaceGeometry: three keys a
 *  program on the attribute names, so an overlay that starts empty, and a stain decal sharing its room's material,
 *  must carry them all). The tile tangent goes in stainTangent; stainData is 0 (paint). */
export function overlayGeometry(pos: number[] = [], nor: number[] = [], uvs: number[] = [], tan: number[] = [], lay: number[] = []): THREE.BufferGeometry {
  return bloodSurfaceGeometry({ positions: pos, normals: nor, uvs, tangents: tan, layers: lay });
}

export function createBloodPaintView(opts: {
  parent: THREE.Group; renderer: THREE.WebGPURenderer; clock: ReturnType<typeof uniform>;
  lightsFor(mesh: THREE.Mesh): THREE.MeshStandardNodeMaterial['lightsNode'];
  initialLayers?: number;
  /** The room's blood material, shared with the old stains (surface-blood-view) so paint adds no program; the view
   *  then neither compiles nor disposes it. Without it the view makes its own per room (tests, standalone). */
  materialFor?(receiver: THREE.Mesh, room: number): THREE.MeshStandardNodeMaterial;
  /** Tile budget (default PAINT.maxTiles); clamped to the device's maxTextureArrayLayers when there is a device. */
  maxTiles?: number;
}): BloodPaintView {
  // a texture array deeper than the device allows fails validation (WebGPU's default is 256 layers; lab-renderer
  // asks for up to 1,024). A backend with no device yet: the WebGPU default. No backend (test stubs): no clamp.
  const backend = (opts.renderer as unknown as { backend?: { device?: { limits?: { maxTextureArrayLayers?: number } } } }).backend;
  const layerCap = backend ? backend.device?.limits?.maxTextureArrayLayers ?? 256 : Infinity;
  const maxTiles = Math.min(opts.maxTiles ?? PAINT.maxTiles, layerCap);
  const store = createPaintStore({ initialLayers: opts.initialLayers, maxTiles });
  let tex = makeTexture(store);
  // every sample below is a clone whose referenceNode is this node (TextureNode.sample / .depth, r187), so
  // setting paintTex.value after growth rebinds all of them (NodeSampledTexture.update compares by identity)
  const paintTex = texture(tex);
  const bases = uniformArray(Array.from({ length: store.maxTiles }, () => 0), 'float');
  const receivers: PaintReceiver[] = [];
  const rooms = new Map<number, RoomOverlay>();
  let dirtyLastFrame = 0, uploadBytesLastFrame = 0, stampMs = 0, overlayVertices = 0, warmStepMs = 0;
  // the brush warm-up, a step of at most ~1.5 ms a frame from the first sync while enabled and allowed (sync's `warm`):
  // off the boot, and done (~60 frames, a second at 60 fps) before
  // blood usually lands; a stamp before then builds its own sprite
  const warmup = createPaintWarmup();
  /** Set by clear(): the next upload is the whole texture, so no layer updates may narrow it. */
  let fullUploadPending = false;

  /** A new texture over the store's current texels (after growth; the store's buffer is replaced when it grows). */
  function swapTexture(): void {
    const old = tex; tex = makeTexture(store); paintTex.value = tex; old.dispose();
  }

  function sampler(): PaintSampler {
    const layer = attribute('paintLayer', 'float').add(0.5).toInt();
    const st = uv(), d = 1 / store.res;
    // level 0 (the texture has no mips): an explicit-level sample is allowed in the material's paint-only branch
    return { at: (x, y) => paintTex.sample(st.add(vec2(x * d, y * d))).depth(layer).level(float(0)) as never,
      base: bases.element(layer) as never, clock: opts.clock as never };
  }
  /** Materials this view made (no materialFor): it compiles and disposes them. */
  const own = new Set<THREE.Material>();
  function material(r: PaintReceiver): THREE.MeshStandardNodeMaterial {
    if (opts.materialFor) return opts.materialFor(r.mesh, r.room);
    const m = bloodSurfaceMaterial(opts.lightsFor(r.mesh), sampler());
    own.add(m); return m;
  }
  function room(r: PaintReceiver): RoomOverlay {
    let o = rooms.get(r.room);
    if (!o) {
      // vertices are world space (tileOverlay works on world-space receiver soups) and matrixAutoUpdate is off:
      // the parent group must keep an identity world matrix
      const mesh = new THREE.Mesh(overlayGeometry(), material(r));
      mesh.name = `blood-paint:room-${r.room}`; mesh.frustumCulled = false; mesh.renderOrder = 2;
      mesh.matrixAutoUpdate = false; mesh.receiveShadow = r.mesh.receiveShadow; mesh.visible = false;
      opts.parent.add(mesh);
      o = { mesh, tiles: new Map(), stale: false }; rooms.set(r.room, o);
    }
    return o;
  }
  /** Add one receiver's clipped triangles under a tile to its room overlay (rebuilt on the next sync). */
  function overlayTile(r: PaintReceiver, t: Tile): void {
    const T = store.tileSize, o = t.frame.origin;
    if (o[0] > r.max.x || o[0] + T < r.min.x || o[2] > r.max.z || o[2] + T < r.min.z
      || o[1] > r.max.y + 0.03 || o[1] < r.min.y - 0.03) return;
    const soup = emptyOverlay();
    tileOverlay(r.world, t.frame, T, soup);
    if (!soup.positions.length) return;
    const ro = room(r), prev = ro.tiles.get(t.layer);
    // loops, not push(...array): a big soup would overflow the call stack
    if (prev) for (const k of ['positions', 'normals', 'uvs', 'tangents'] as const) for (const v of soup[k]) prev[k].push(v);
    else ro.tiles.set(t.layer, soup);
    ro.stale = true;
  }
  function rebuild(o: RoomOverlay): void {
    const pos: number[] = [], nor: number[] = [], uvs: number[] = [], tan: number[] = [], lay: number[] = [];
    for (const [layer, s] of o.tiles) {
      for (const v of s.positions) pos.push(v);
      for (const v of s.normals) nor.push(v);
      for (const v of s.uvs) uvs.push(v);
      for (const v of s.tangents) tan.push(v);
      for (let k = 0; k < s.positions.length / 3; k++) lay.push(layer);
    }
    o.mesh.geometry.dispose(); o.mesh.geometry = overlayGeometry(pos, nor, uvs, tan, lay);
    // a rebuild while disabled must not show the overlay
    o.mesh.visible = view.enabled && pos.length > 0; o.stale = false;
  }

  const view: BloodPaintView = {
    enabled: true,
    addReceiver(mesh, world, roomId) {
      const index = indexTriangles(world);
      const r: PaintReceiver = { mesh, world: index, room: roomId,
        min: new THREE.Vector3().fromArray(index.root.min), max: new THREE.Vector3().fromArray(index.root.max) };
      receivers.push(r);
      room(r); // its overlay and material now, hidden and empty, so precompile warms every room
      // tiles painted before this receiver came; those still in store.added get theirs from the next sync
      const pending = new Set(store.added);
      for (const t of store.byLayer) if (!pending.has(t)) overlayTile(r, t);
    },
    stamp(s, clock) {
      const t0 = performance.now();
      const done = paintStamp(store, s, clock);
      stampMs += performance.now() - t0;
      return done;
    },
    sync(warm = true) {
      if (warm && view.enabled && !warmup.done()) {
        const t0 = performance.now(); warmup.step(); warmStepMs = Math.max(warmStepMs, performance.now() - t0);
      }
      const c = takeChanges(store);
      dirtyLastFrame = c.dirty.length;
      for (const layer of c.dirty) bases.array![layer] = store.base[layer]!;
      // after growth the store's texels are a new buffer: the texture must follow even if a clear() reset `grew`.
      // A new texture uploads every layer on first use; adding layer updates to it would upload only those.
      if (c.grew || tex.image.data !== store.texels) {
        swapTexture();
        uploadBytesLastFrame = store.texels.byteLength;
      } else if (fullUploadPending) {
        // clear() asked for it; this frame's layers are in it. Flag it again: a render since clear() may already
        // have taken clear()'s upload, and this frame's layers must still go (no layer updates: all of it)
        tex.needsUpdate = true;
        uploadBytesLastFrame = store.texels.byteLength;
      } else if (c.dirty.length) {
        for (const layer of c.dirty) tex.addLayerUpdate(layer);
        tex.needsUpdate = true;
        uploadBytesLastFrame = c.dirty.length * store.res * store.res * 2;
      } else uploadBytesLastFrame = 0;
      fullUploadPending = false;
      for (const t of c.added) for (const r of receivers) overlayTile(r, t);
      overlayVertices = 0;
      for (const o of rooms.values()) { if (o.stale) rebuild(o); overlayVertices += vertexCount(o.mesh); }
    },
    clear() {
      clearPaint(store);
      for (const o of rooms.values()) { o.tiles.clear(); o.stale = true; }
      // the whole (now zero) texture: drop layer updates not yet uploaded, or only those layers would go
      if (tex.image.data !== store.texels) swapTexture();
      else { tex.clearLayerUpdates(); tex.needsUpdate = true; }
      fullUploadPending = true;
      stampMs = 0;
    },
    setEnabled(on) {
      view.enabled = on;
      for (const o of rooms.values()) o.mesh.visible = on && vertexCount(o.mesh) > 0;
    },
    texture: () => tex,
    tileBase: layer => bases.array![layer] as number,
    sampler,
    warmed: () => warmup.done(),
    stats: () => ({
      enabled: view.enabled, tiles: store.tiles.size, capacity: store.capacity, maxTiles: store.maxTiles,
      stamps: store.stamps, dropped: store.dropped, texelWrites: store.texelWrites, grows: store.grows,
      dirtyLastFrame, uploadBytesLastFrame, textureBytes: store.texels.byteLength, overlayVertices, warmed: warmup.done(),
      warmStepMs: Math.round(warmStepMs * 100) / 100,
      stampMs: Math.round(stampMs * 100) / 100,
    }),
    async precompile(camera) {
      // shared materials are compiled by their owner; the brush warms in sync()
      if (!own.size) return;
      const warm = new THREE.Scene();
      const g = overlayGeometry([-0.1, 0, 0, 0.1, 0, 0, 0, 0, 0.1], [0, 1, 0, 0, 1, 0, 0, 1, 0], [0, 0, 1, 0, 0, 1],
        [1, 0, 0, 1, 0, 0, 1, 0, 0], [0, 0, 0]);
      for (const o of rooms.values()) { const m = new THREE.Mesh(g, o.mesh.material); m.receiveShadow = o.mesh.receiveShadow; warm.add(m); }
      try { await opts.renderer.compileAsync(warm, camera); } finally { g.dispose(); }
    },
    dispose() {
      for (const o of rooms.values()) { o.mesh.removeFromParent(); o.mesh.geometry.dispose(); }
      for (const m of own) m.dispose();
      own.clear();
      rooms.clear(); receivers.length = 0; tex.dispose();
    },
  };
  return view;
}
