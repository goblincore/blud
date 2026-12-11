// Blood paint view (spec docs/superpowers/specs/2026-12-09-blood-paint-design.md part 3): the only Three code
// of blood paint. Owns the RG8 DataArrayTexture (the store's texels; dirty layers uploaded with addLayerUpdate,
// a new texture when the store grows), one overlay mesh per room drawn with that room's lights, and the uniforms.
// The look is WGSL (blood-paint.wgsl.ts); the logic is blood-paint.ts / blood-paint-mask.ts / blood-spatter.ts.
import * as THREE from 'three/webgpu';
import { attribute, normalLocal, output, texture, transformNormalToView, uniform, uniformArray, uv, vec2, vec4, wgslFn } from 'three/tsl';
import { PAINT, clearPaint, createPaintStore, emptyOverlay, paintStamp, takeChanges, warmPaint, tileOverlay, type OverlaySoup, type PaintStore, type Tile } from '../blood-paint';
import type { Stamp } from '../blood-spatter';
import { indexTriangles, type TriangleIndex } from '../blood-surface';
import { BP_NORMAL_WGSL, BP_ROUGHNESS, BP_SHADE_WGSL } from './blood-paint.wgsl';
import { SBFINISH_WGSL } from './surface-blood.wgsl';

const shadeFn = wgslFn(BP_SHADE_WGSL);
const normalFn = wgslFn(BP_NORMAL_WGSL);
const finishFn = wgslFn(SBFINISH_WGSL);

interface PaintReceiver { mesh: THREE.Mesh; world: TriangleIndex; room: number; min: THREE.Vector3; max: THREE.Vector3 }
interface RoomOverlay { mesh: THREE.Mesh; tiles: Map<number, OverlaySoup>; stale: boolean }

export interface BloodPaintStats {
  enabled: boolean; tiles: number; capacity: number; maxTiles: number; stamps: number; dropped: number;
  texelWrites: number; grows: number; dirtyLastFrame: number; uploadBytesLastFrame: number; textureBytes: number;
  overlayVertices: number; stampMs: number;
}
export interface BloodPaintView {
  enabled: boolean;
  /** A static level mesh paint may lie on; `world` is its triangle soup in world space. */
  addReceiver(mesh: THREE.Mesh, world: Float32Array, room: number): void;
  /** Bake a stamp now (false: not a floor stamp, or no texel written). */
  stamp(s: Stamp, clock: number): boolean;
  /** The tile base the shader reads for a layer (the uniform array, set at sync). */
  tileBase(layer: number): number;
  /** Whether the brush (warmPaint) has been warmed by this view. */
  warmed(): boolean;
  /** Once per frame: upload dirty layers, swap the texture after growth, rebuild overlays of new tiles. */
  sync(): void;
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

/** An overlay geometry with every attribute the paint material reads, empty or not. Three keys a material's program
 *  on the geometry's attribute names, so an overlay that starts empty must still carry them all: one with none (a
 *  bare BufferGeometry) compiled a second, broken program at warm-up ("Vertex attribute ... not found") and the
 *  first real tiles forced a rebuild anyway. */
export function overlayGeometry(pos: number[] = [], nor: number[] = [], uvs: number[] = [], tan: number[] = [], lay: number[] = []): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('paintTangent', new THREE.Float32BufferAttribute(tan, 3));
  g.setAttribute('paintLayer', new THREE.Float32BufferAttribute(lay, 1));
  return g;
}

export function createBloodPaintView(opts: {
  parent: THREE.Group; renderer: THREE.WebGPURenderer; clock: ReturnType<typeof uniform>;
  lightsFor(mesh: THREE.Mesh): THREE.MeshStandardNodeMaterial['lightsNode'];
  initialLayers?: number;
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
  let dirtyLastFrame = 0, uploadBytesLastFrame = 0, stampMs = 0, overlayVertices = 0;
  let warmedUp = false;
  /** warmPaint once: in precompile while enabled, or when the view is enabled later. */
  const warmBrush = () => { if (!warmedUp) { warmPaint(); warmedUp = true; } };
  /** Set by clear(): the next upload is the whole texture, so no layer updates may narrow it. */
  let fullUploadPending = false;

  /** A new texture over the store's current texels (after growth; the store's buffer is replaced when it grows). */
  function swapTexture(): void {
    const old = tex; tex = makeTexture(store); paintTex.value = tex; old.dispose();
  }

  function material(receiver: THREE.Mesh): THREE.MeshStandardNodeMaterial {
    const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, metalness: 0,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    m.name = 'blood-paint';
    const layer = attribute('paintLayer', 'float').add(0.5).toInt();
    const st = uv(), d = 1 / store.res;
    const at = (x: number, y: number) => paintTex.sample(st.add(vec2(x * d, y * d))).depth(layer);
    const paint = at(0, 0), base = bases.element(layer);
    m.colorNode = vec4(shadeFn({ paint, base, clock: opts.clock }) as never);
    m.roughness = BP_ROUGHNESS; // the old wet stain's, for good: paint never dries
    const dx = at(1, 0).r.sub(at(-1, 0).r), dy = at(0, 1).r.sub(at(0, -1).r);
    m.normalNode = transformNormalToView(normalFn({ n: normalLocal, tangent: attribute('paintTangent', 'vec3'), dx, dy }) as never);
    m.outputNode = finishFn({ lit: output });
    m.lightsNode = opts.lightsFor(receiver);
    m.emissive.setRGB(0.018, 0.0007, 0.0012); // the stains' dark-red readability floor
    return m;
  }
  function room(r: PaintReceiver): RoomOverlay {
    let o = rooms.get(r.room);
    if (!o) {
      // vertices are world space (tileOverlay works on world-space receiver soups) and matrixAutoUpdate is off:
      // the parent group must keep an identity world matrix
      const mesh = new THREE.Mesh(overlayGeometry(), material(r.mesh));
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
    sync() {
      const c = takeChanges(store);
      dirtyLastFrame = c.dirty.length;
      for (const layer of c.dirty) bases.array[layer] = store.base[layer]!;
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
      if (on) warmBrush(); // turned on after a precompile that skipped it
      for (const o of rooms.values()) o.mesh.visible = on && vertexCount(o.mesh) > 0;
    },
    texture: () => tex,
    tileBase: layer => bases.array[layer] as number,
    warmed: () => warmedUp,
    stats: () => ({
      enabled: view.enabled, tiles: store.tiles.size, capacity: store.capacity, maxTiles: store.maxTiles,
      stamps: store.stamps, dropped: store.dropped, texelWrites: store.texelWrites, grows: store.grows,
      dirtyLastFrame, uploadBytesLastFrame, textureBytes: store.texels.byteLength, overlayVertices,
      stampMs: Math.round(stampMs * 100) / 100,
    }),
    async precompile(camera) {
      // every brush sprite and a compiled paintStamp now, not inside the first frames' stamp budget (disabled: when
      // it is enabled)
      if (view.enabled) warmBrush();
      const warm = new THREE.Scene();
      const g = overlayGeometry([-0.1, 0, 0, 0.1, 0, 0, 0, 0, 0.1], [0, 1, 0, 0, 1, 0, 0, 1, 0], [0, 0, 1, 0, 0, 1],
        [1, 0, 0, 1, 0, 0, 1, 0, 0], [0, 0, 0]);
      for (const o of rooms.values()) { const m = new THREE.Mesh(g, o.mesh.material); m.receiveShadow = o.mesh.receiveShadow; warm.add(m); }
      try { await opts.renderer.compileAsync(warm, camera); } finally { g.dispose(); }
    },
    dispose() {
      for (const o of rooms.values()) { o.mesh.removeFromParent(); o.mesh.geometry.dispose(); (o.mesh.material as THREE.Material).dispose(); }
      rooms.clear(); receivers.length = 0; tex.dispose();
    },
  };
  return view;
}
