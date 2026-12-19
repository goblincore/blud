// src/lab/sdf-zombie/webgpu/game-state-boot.ts
//
// BOOT slice of the GameContext decomposition. The handles and flags the boot
// block hands to everything after it: the lab renderer and its canvas, the
// pass-timing wrapper, the loop-intent controller, the URL seams read once at
// startup (?res / ?seed / ?loader / ?renderer / ?shadowmap / ?vhs / ?graphics /
// ?sscs / ?spotshadow / ?fields / ?room / ?spawn / ?warm / ?tiles-playtest), the zombie
// blob document, the sever-dispatch indirection, the tile-playtest controller,
// the HUD root and the frame-hash dependency set.
//
// Pure by construction: the only non-local imports are erased `import type`s,
// so this module carries no runtime Three.js/WebGPU dependency. Fields are
// plain and mutable — no getters, setters, `readonly` or `Object.freeze` —
// because the codemod moves the original assignments onto these fields and an
// accessor would change evaluation timing around the pixel gate.
//
// Computed initializers (URL reads, `await createLabRenderer`,
// `installPassTiming`, `parseBlob`, ...) get a type-correct placeholder in the
// factory; the codemod supplies the real value at the binding's original line.

import type { BlobDoc } from '../blob-ast';
import type { Wound } from '../damage';
import type { Primitive, Vec3 } from '../types';
import type { DemoHashDeps } from './demo-hash';
import type { ZombieActor } from './game-actor';
import type { GameBootMode, GameDeferredRenderer } from './game-deferred-renderer';
import type { RoomDef } from './game-level';
import type { PassTiming } from './gpu-pass-timing';
import type { LabRendererHandle } from './lab-renderer';
import type { LoopController, WarmOutcome } from './warm-gate';

/** `boot.spawnMeshGib`'s optional shape and tag. */
export interface MeshGibOpts {
  /** Narrow-phase floor support, object-local (gib-chunks SupportSphere). Default: one sphere of `radius`. */
  support?: readonly { c: Vec3; r: number }[];
  /** The object-local axis the topple lays flat. Default +y. */
  longAxis?: Vec3;
  /** Floor bounce (gib-chunks Chunk.restitution). Default: a gob's. */
  restitution?: number;
  /** For the seams (`__sdfGame.head.brains()` lists the 'brain' ones). */
  tag?: string;
  /** SECTOR levels (plan 3b): the body centre the gib came from — the spawn is clamped inside the level from it and
   *  its floor seeds the gib's floorY. Absent: no clamp, the floor under the gib. Ignored on room levels. */
  from?: Vec3 | null;
  /** Called with the object once it has left the scene (the cap's eviction, a cast rebuild): the torn meat pool
   *  (game-meat-gib.ts) takes its mesh back. */
  onRemove?: (object: import('three/webgpu').Object3D) => void;
}

/** The handle `boot.attachPiece` returns. */
export interface AttachedPiece {
  /** `scale` (optional per prim): that prim's scale from now on (ChunkGpuView.morph). */
  update(at: Vec3, localEnds: ReadonlyArray<{ a: Vec3; b: Vec3; scale?: Vec3 }>): void;
  dispose(): void;
}
import type { WarmBackgroundTracker } from './warm-background';

/** `game-main.ts`'s local `RES_RUNGS` keys (`?res=`); not exported there. */
type ResRung = '960' | '800' | '640' | '320';

/** `game-main.ts`'s local `GraphicsLevel` (`?graphics=high`); not exported. */
type GraphicsLevel = 'default' | 'high';

/** One startup phase mark: a name and a `performance.now()` instant. */
interface BootMark {
  n: string;
  t: number;
}

/** The sever-dispatch indirection the grapeshot wiring assigns once the chunk
 *  spawner exists. */
type SeverDispatch = (
  actor: ZombieActor,
  piece: { limb: string; origin: Vec3; prims: Primitive[]; tornAt: Vec3[]; bones: Primitive[]; /** DetachedPiece.vel. */ vel?: Vec3 },
  stumpWound: Wound | null,
) => void;

/** Type of the object `createGameTilePlaytest()` returns (no exported name). */
type GameTilePlaytest = ReturnType<typeof import('./game-tile-playtest').createGameTilePlaytest>;

/**
 * Placeholder for a binding whose real value is a live handle built at that
 * binding's original line. The field is non-null in game-main.ts, so the
 * placeholder must satisfy the declared type even though no code reads it
 * before the original assignment runs.
 */
function unbuilt<T>(): T {
  return null as unknown as T;
}

// ASSIGNED-ONCE HANDLES. The fields below are `const` in game-main.ts: created
// once at their declaration and never reassigned. The original code therefore
// typed them non-nullable, and code all over main() relies on that. Typing them
// `T | null` here would push ~190 spurious `possibly null` errors into
// game-main.ts for a value that is never actually null once boot has run.
// So they are typed `T`, and the factory seeds them with a definite-assignment
// placeholder that the in-place assignment at the original line overwrites.
export interface BootState {
  /** Startup phase marks; read as `__sdfGame.bootMarks()`. */
  marks: BootMark[];
  /** The `#app` mount point; the renderer refuses to boot without it. */
  mount: HTMLElement | null;
  /** Selected resolution rung (`?res=`, default 800x600). */
  resKey: ResRung;
  /** The lab renderer handle — canvas, scene, camera and loop control. */
  handle: LabRendererHandle;
  /** Per-pass GPU timestamp wrapper; collect via `__sdfGame.passTimings()`. */
  passTiming: PassTiming;
  /** The renderer's real `setLoopRunning`, captured before the wrap. */
  rawSetLoopRunning: (on: boolean) => void;
  /** Separates loop INTENT from the warm's temporary suspension. */
  loopControl: LoopController;
  /** `?seed=` search params — the one seed every rng stream derives from. */
  seedSearch: URLSearchParams;
  /** The `#loader` overlay element, or null when the page has none. */
  loaderEl: HTMLElement | null;
  /** `?loader=0` removes the loading overlay (bench/screenshot determinism). */
  loaderDisabled: boolean;
  /** Resolved render mode (`?renderer=`) plus its fatal/warning text. */
  mode: GameBootMode;
  /** True when the resolved mode is `deferred`. */
  deferredMode: boolean;
  /** `?shadowmap=` size override; 0 uses the shipped SHADOW_MAP_SIZE. */
  shadowMapParam: number;
  /** Raw `?vhs` value; null keeps the shipped 'blud' default. */
  vhsParam: string | null;
  /** Shared boot search params for the probe-gather seams. */
  search: URLSearchParams;
  /** `?graphics=high` opts into the run-5b refine head. */
  graphics: GraphicsLevel;
  /** True when 'high' also keeps the upscaled present (not `?upscale=0`). */
  graphicsHighUpscale: boolean;
  /** True when the march must carry normal attachments for refine/upscale. */
  marchNormalsWanted: boolean;
  /** Raw `?sscs` value; `'on'` opts into contact shadows. */
  sscsParam: string | null;
  /** Contact shadows are opt-in and legacy-only. */
  sscsEnabled: boolean;
  /** Raw `?spotshadow` value; `'0'` ablates shadow-map generation. */
  spotShadowParam: string | null;
  /** The deferred coordinator, or null on the legacy path. */
  deferredApi: GameDeferredRenderer | null;
  /** No frame draws until boot has built everything the draw callback reads. */
  drawReady: boolean;
  /** `?fields=` override for the interleave divisor, or null for the default. */
  fieldsBoot: number | null;
  /** The parsed zombie blob document every compiled body derives from. */
  doc: BlobDoc;
  /** Sever-dispatch indirection; assigned once the chunk spawner exists. */
  onSeverDispatch: SeverDispatch | null;
  /** Gore-piece dispatch (head-pop debris, head-pop.ts); assigned with the
   *  sever dispatch, once the chunk spawner exists. */
  onGoreDispatch: ((actor: ZombieActor, pieces: import('../head-pop').GorePiece[]) => void) | null;
  /** A kinematic SDF piece riding an actor (head damage's dangling eye): no
   *  physics, never baked or evicted, one draw. `prims` are world-space at
   *  `pos`; each frame the caller moves it (`at`) and bends it (`localEnds`,
   *  world minus `at`, the same count and order as `prims`). Assigned once the
   *  chunk spawner exists. `opts.clean` turns the chunk gore mask off
   *  (lodCfg.w = 0, which every chunk reset sets to 1 = torn meat), so the
   *  piece shades as its own prim colours: the dangling eye's white, glowing
   *  iris and pink stalk. */
  attachPiece?: (a: ZombieActor, prims: Primitive[], pos: Vec3, opts?: { clean?: boolean }) => AttachedPiece;
  /** A MESH gib (head damage's modelled brain): `object` (a three mesh or group, not yet in the scene) rides
   *  a gib-chunks Chunk launched at `pos` with `vel` and `angVel`, `radius` its broad-phase bound; stepped in
   *  the chunk loop, capped (the oldest is removed), cleared on a cast rebuild (game-mesh-gibs.ts). Assigned
   *  with the chunk spawner. */
  spawnMeshGib?: (object: import('three/webgpu').Object3D, pos: Vec3, vel: Vec3, angVel: Vec3, radius: number, opts?: MeshGibOpts) => void;
  /** Torn meat chunks thrown off gun craters (game-meat-gib.ts); absent until game-main builds it. */
  meatGib?: import('./game-meat-gib').MeatGibLeaf;
  /** The popping kit eye (game-kit-eye.ts): characters whose profile declares `eye`. */
  kitEye?: import('./game-kit-eye').KitEyeLeaf;
  /** Draws each cast kit mesh once before it is first seen (game-kit-prewarm.ts). */
  kitPrewarm?: import('./game-kit-prewarm').KitPrewarm;
  /** Draws each level mesh once, nearest first, before it is first seen (game-level-prewarm.ts). */
  levelPrewarm?: import('./game-level-prewarm').LevelPrewarm;
  /** DEV-only `?tiles-playtest` gate for the compute tile controller. */
  tilesPlaytest: boolean;
  /** The tile-culling playtest controller; inert when not allowed. */
  gameTiles: GameTilePlaytest;
  /** The F6 tile-culling button, or null outside the playtest. */
  tilesButton: HTMLButtonElement | null;
  /** Accumulated `console.error` text for the diagnostics overlay. */
  errors: string[];
  /** Monotonic id allocator (debug/probe labels). */
  nextId: number;
  /** Raw `?room` value, or null for the shipped PLAYER_START. */
  roomParam: string | null;
  /** The room `?room` selected, or null. */
  room: RoomDef | null;
  /** `?spawn=<character>` (playtest): the registry character every zombie
   *  spawn slot uses instead, or null (unset or not a known character). */
  spawnOverride: string | null;
  /** The renderer's canvas, cached for the pointer-lock listeners. */
  canvas: HTMLCanvasElement;
  /** `?warm=0` skips the pipeline warm-up (bench determinism). */
  warmRequested: boolean;
  /** The warm-up outcome promise, or an already-resolved 'ok'. */
  warmPromise: Promise<WarmOutcome>;
  /** DEFER-COMPILE (2026-09-19): TRUE on the legacy route, where the crowd and
   *  gib/chunk march programs compile AFTER `ready`; FALSE in deferred, whose
   *  G-buffer router keeps the old behind-the-loader warm. */
  backgroundMode: boolean;
  /** The background-compile state machine the crowd draw path and the gib
   *  draws read (`crowdPath()` / `gibDraw()`). Assigned in main() so it stays
   *  the only main()-scope state (game-context-coverage). */
  warmBackground: WarmBackgroundTracker;
  /** `backgroundStart` / `backgroundDone` per program, ms relative to
   *  `warmT0`. These OBJECTS are shared into `__warmDone.phases` so a driver
   *  that read `__warmDone` at `ready` sees the values appear as jobs settle. */
  warmBackgroundTimes: { start: Record<string, number>; done: Record<string, number> };
  /** warmPipelines' t0; the background-set timings are relative to it. */
  warmT0: number;
  /** Monotonic wound/trail emitter-stream id allocator. */
  nextEmitterStream: number;
  /** The `#hud` root element, or null when the page has none. */
  hudEl: HTMLElement | null;
  /** HUD toggles; `lockHint` shows the click-to-lock hint. */
  hud: { lockHint: boolean };
  /** Smoothed frame-time EMA, in milliseconds. */
  frameEma: number;
  /** `performance.now()` at the end of the boot block. */
  time: number;
  /** THE one frame-hash dependency set (never inline literals again). */
  frameHashDeps: DemoHashDeps;
}

/** Every call returns a fresh object, nested arrays and objects included. */
export function makeBootState(): BootState {
  return {
    marks: [],
    mount: null,
    resKey: '800',
    handle: unbuilt<LabRendererHandle>(),
    passTiming: unbuilt<PassTiming>(),
    rawSetLoopRunning: () => {},
    loopControl: unbuilt<LoopController>(),
    seedSearch: new URLSearchParams(),
    loaderEl: null,
    loaderDisabled: false,
    mode: { mode: 'legacy', fatal: null, warning: null },
    deferredMode: false,
    shadowMapParam: 0,
    vhsParam: null,
    search: new URLSearchParams(),
    graphics: 'default',
    graphicsHighUpscale: false,
    marchNormalsWanted: false,
    sscsParam: null,
    sscsEnabled: false,
    spotShadowParam: null,
    deferredApi: null,
    drawReady: false,
    fieldsBoot: null,
    doc: unbuilt<BlobDoc>(),
    onSeverDispatch: null,
    onGoreDispatch: null,
    tilesPlaytest: false,
    gameTiles: unbuilt<GameTilePlaytest>(),
    tilesButton: null,
    errors: [],
    nextId: 1,
    roomParam: null,
    room: null,
    spawnOverride: null,
    canvas: unbuilt<HTMLCanvasElement>(),
    warmRequested: false,
    warmPromise: Promise.resolve<WarmOutcome>('ok'),
    backgroundMode: false,
    warmBackground: unbuilt<WarmBackgroundTracker>(),
    warmBackgroundTimes: { start: {}, done: {} },
    warmT0: 0,
    nextEmitterStream: 1,
    hudEl: null,
    hud: { lockHint: true },
    frameEma: 0,
    time: 0,
    frameHashDeps: unbuilt<DemoHashDeps>(),
  };
}

/** Old `game-main.ts` binding name → path on the `boot` slice. */
export const BOOT_BINDINGS = {
  bootMarks: 'boot.marks',
  mount: 'boot.mount',
  resKey: 'boot.resKey',
  handle: 'boot.handle',
  passTiming: 'boot.passTiming',
  rawSetLoopRunning: 'boot.rawSetLoopRunning',
  loopControl: 'boot.loopControl',
  seedSearch: 'boot.seedSearch',
  loaderEl: 'boot.loaderEl',
  loaderDisabled: 'boot.loaderDisabled',
  bootMode: 'boot.mode',
  deferredMode: 'boot.deferredMode',
  shadowMapParam: 'boot.shadowMapParam',
  vhsParam: 'boot.vhsParam',
  bootSearch: 'boot.search',
  graphics: 'boot.graphics',
  graphicsHighUpscale: 'boot.graphicsHighUpscale',
  marchNormalsWanted: 'boot.marchNormalsWanted',
  sscsParam: 'boot.sscsParam',
  sscsEnabled: 'boot.sscsEnabled',
  spotShadowParam: 'boot.spotShadowParam',
  deferredApi: 'boot.deferredApi',
  drawReady: 'boot.drawReady',
  fieldsBoot: 'boot.fieldsBoot',
  doc: 'boot.doc',
  onSeverDispatch: 'boot.onSeverDispatch',
  onGoreDispatch: 'boot.onGoreDispatch',
  tilesPlaytest: 'boot.tilesPlaytest',
  gameTiles: 'boot.gameTiles',
  tilesButton: 'boot.tilesButton',
  errors: 'boot.errors',
  nextId: 'boot.nextId',
  bootRoomParam: 'boot.roomParam',
  bootRoom: 'boot.room',
  spawnOverride: 'boot.spawnOverride',
  canvas: 'boot.canvas',
  warmRequested: 'boot.warmRequested',
  warmPromise: 'boot.warmPromise',
  nextEmitterStream: 'boot.nextEmitterStream',
  hudEl: 'boot.hudEl',
  hud: 'boot.hud',
  frameEma: 'boot.frameEma',
  bootTime: 'boot.time',
  frameHashDeps: 'boot.frameHashDeps',
} as const;
