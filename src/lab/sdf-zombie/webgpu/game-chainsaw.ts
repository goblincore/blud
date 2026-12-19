// src/lab/sdf-zombie/webgpu/game-chainsaw.ts
//
// WEAPON SLOT 9: THE CHAINSAW (spec docs/superpowers/specs/2026-12-06-chainsaw-design.md section 3; milestone 1, the
// saw in hand). The renderer half: the saw model (public/assets/lab/chainsaw.glb, scripts/model_chainsaw.py; a
// primitive stand-in until it loads, and for good without a renderer) on the aim rig, held in both goblin hands,
// posed from saw-pose.ts. Hold fire to rev and push the bar out along the aim; saw-contact.ts says what the bar
// touches.
// MILESTONE 2a, THE GROWING CUT (saw-cut.ts): a bite stamps ONE cut wound at the saw's calibre (cut-wound.ts stampCut)
// and rewrites it in place at SAW_CUT.regrowSec (ZombieActor.regrowWound) as the bar drags and sinks: a held saw costs
// one wound, not one a tick. The bite's samples are kept in the BODY's frame. The cut wears the existing cut look; the
// sawn look is milestone 2b. Each open cut bleeds as ONE wound object (`bleedKey`): the bleed registry and the blood
// streams know a wound by its object, and the ring's object is a new one at every rewrite.
// MILESTONE 3, GOING THROUGH (saw-cut.ts throughDue): on each beat the flesh under the bar is measured on the struck
// prim's own cluster; once the cut is most of the way through it and the bite has lasted, the body is asked to come
// apart there (ZombieActor.sawThrough: a limb where the bar is, the head at the neck), the bite ends and the saw kicks.
// Its press and release are recorded input (mouse-button.ts applyMouseButton), so a release the DOM never reports (a
// blur, a lost pointer lock) is queued as an 'x0' event too, never applied behind the recording's back.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  clamp, dot, float, floor, materialColor, materialEmissive, materialMetalness, materialRoughness, max, mix, mod,
  mx_noise_float, normalView, normalize, positionGeometry, positionView, pow, smoothstep, uniform, uv, vec3,
} from 'three/tsl';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { slotLowerAmount, slotReady } from './game-weapon-slots';
import { loopBlocksInput } from './game-loop';
import { FREE_CHAIN, NO_PULL, biteDrive, boneResponse, stepSawDrift, type BoneResponse } from './saw-drift';
import { sawHitsBone } from '../saw-bone';
import type { BuildResult } from '../build-body';
import type { AimPoint } from './free-aim';
import { aimFrustum, SHOULDER_L_VIEW, SHOULDER_R_VIEW } from './game-weapon-rig';
import { GOBLIN_ARM_GLB, loadGoblinArms } from './game-arms';
import { createViewmodelLights } from './viewmodel-lights';
import { SAW_POSE, chainSpeed, makeSaw, sawPhase, sawPose, stepSaw, type SawPhase, type SawState } from './saw-pose';
import { bladeRollForWorldPlane, makeSawAngle, sawAngleNormal, stepSawRoll, stepSawAngle } from './saw-angle';
import { SAW, levelChain, levelNormal, sawContact, type SawContact, type SawTrace } from './saw-contact';
import { rotateYaw } from '../gait';
import { stampCut, unwarpCutSeg, type CutSeg } from '../cut-wound';
import type { Wound } from '../damage';
import { torsoSliceProgress, touchesTorso } from '../saw-slice';
import { add, dot as dot3, lerp, scale, sub } from '../vec';
import { spraySawSlice } from './game-saw-spray';
import { sliceZombie, type SawSliceDebug } from './game-saw-slice';
import { SAW_WALLS } from './march/saw-walls';
import type { ZombieActor } from './game-actor';
import {
  SAW_CALIBRE, SAW_CUT, SAW_FLESH, SAW_THROUGH, aboveNeck, biteSeg, fleshDue, growBite, nearThrough, openBite, throughBuild, throughDue, throughThickness,
  torsoDrag, type TorsoStroke, type SawBite, type SawSample,
} from './saw-cut';
import { chainBloodScroll, makeSawBlood, setBloodLevel, soakBlood, stepBlood } from './saw-blood';
import { bindSawGrip } from './saw-grip';
import { makeSawChainMotion } from './saw-chain-motion';
import { FLAIL_BLOOD_LOOK } from './game-flail';

const CHAINSAW_GLB = '/assets/lab/chainsaw.glb';

export const SAW_LOOK = {
  handScale: 1.13,
  /** The torch FILL's share of the torch on the saw and its hands (viewmodel-lights.ts; the axe's value). */
  flashFill: 0.018,
  /** Metres per link on the articulated chain (scripts/model_chainsaw.py). */
  chainPitch: (0.69 + Math.PI * 0.079) / 20,
  /** The stand-in's and the fallback's node positions, saw-local (three space: -z forward), as the model script lays them out. */
  gripTop: new THREE.Vector3(-0.018, 0.174, -0.148),
  barTip: new THREE.Vector3(0, -0.005, -0.67),
} as const;

/** BLOOD ON THE SAW (saw-blood.ts): the flail's recipe (game-flail.ts FLAIL_BLOOD_LOOK, same colour and glint) with
 *  the saw's masks. The bar wears it from the tip back; the chain link by link, riding the chain. */
export const SAW_BLOOD_LOOK = {
  /** Saw-local z (three space, -z forward) where the bar's blood starts and of its tip, in the GLB's `Guide`
   *  mesh. Measured from chainsaw.glb: the bar plate runs z -0.25 to -0.67, and the engine's body reaches -0.27 over
   *  it, so the blood starts just past the engine's front face (at -0.25 that face took the bar's mask whole). */
  barRootZ: -0.275, barTipZ: -0.67,
  /** The stand-in's bar box, in its own geometry's z. */
  boxRootZ: 0.21, boxTipZ: -0.21,
  /** The mask at the bar's root, what the tip adds, and the streaks' share. */
  barBase: 0.3, barTip: 0.45, barStreak: 0.6,
  /** The chain: every link's floor and what its own roll adds. */
  chainBase: 0.45, chainLink: 0.6,
  /** Spatter back on the engine's front (a mask ceiling: it shows only near a full soak), and the saw-local z it
   *  has faded out by going back (the handles and the rear of the body stay clean). */
  spatter: 0.5, spatterBackZ: -0.17,
  /** The film's roughness, and the share of the indirect light (the room's env map above all) a covered texel keeps.
   *  The saw's own, not the flail's 0.08 and 1: the bar is a flat plate seen at a grazing angle, and a film that
   *  smooth mirrored the env map's lamps over all of it (a white bar, no red). `envKeep` is an occlusion, so it dims
   *  the ambient light on the red as well as the reflection over it: at 0.1 the bar came out the engine paint's own
   *  dark maroon. The bar's face is edge-on to the torch, so nearly all its light IS the env map's: the grey over the
   *  red goes with `envKeep`, the red with `envKeep` x `albedo`, and the pair is tuned together (0.2 and 0.9 put
   *  about RGB 92,70,70 on screen, a maroon near the paint's; 0.12 and 3.0 about 107,55,55, 2026-12-07). Dimming the
   *  env map alone (an `envNode` in place of the `aoNode`) measured the same as the occlusion: not kept. */
  roughness: 0.3, envKeep: 0.12,
  /** The albedo scale on FLAIL_BLOOD_LOOK.color (the flail's is 0.5: under the saw's lights that read brown). Over 1
   *  on purpose: that colour is a dark linear 0.2 red, and 3.0 makes it 0.59, 0.012, 0.015, still an albedo. */
  albedo: 3.0,
} as const;

export interface ChainsawDeps {
  eye(): Vec3;
  /** The aim ray's direction (world, unit): through the free-aim reticle (game-weapon-rig aimDir). */
  aimDir(ignoreSawPull?: boolean): Vec3;
  /** A straight ray capped at `reach` (game-hit-trace traceMeleeHitFrom). */
  traceMelee: SawTrace;
  /** Blood for a saw cut at the bar's contact: `incoming` is the way the chain runs there (game-bleed registerCutBleed). */
  bleed(a: ZombieActor, wound: Wound, point: Vec3, incoming: Vec3): void;
  /** One throw of flesh off the open cut `wound` at the bar's contact; `chain` is the way the chain runs there
   *  (game-bleed throwSawFlesh). Absent: none. */
  flesh?(a: ZombieActor, wound: Wound, point: Vec3, chain: Vec3): void;
  /** The flesh (m) under the bar on the open cut's prim `primIdx`, from the skin point `point` along `bar` (world):
   *  saw-cut.ts fleshThickness's reading (0: none there; SAW_THROUGH.maxThick: not a limb). Absent: marched on the
   *  posed body with only that prim's cluster in it (a test fake has no field to march). */
  thickness?(a: ZombieActor, primIdx: number, point: Vec3, bar: Vec3): number;
}

export interface ChainsawDebug {
  drift: AimPoint;
  bone: BoneResponse;
  phase: SawPhase; rev: number; bite: number; held: boolean;
  /** This tick's contact, null when the bar is in nothing. */
  contact: SawContact | null;
  /** Bites started (a new bite: contact after none, or on another actor). */
  bites: number;
  /** The chain texture's U offset (repeats run since boot). */
  chainU: number;
  /** The bite's open cut: whose, the ring wound's event id (-1: none on the ring), its depth and length (m), the
   *  blade plane's normal (world) and the cuts this bite has stamped. Null with no bite on a body in the world. */
  cut: { actorId: number; eventId: number; depth: number; len: number; normal: Vec3; cuts: number } | null;
  /** Cut wounds the saw has stamped since boot. */
  cutsTotal: number;
  /** Seconds the bite in progress has been on its body (0 with none). */
  biteSec: number;
  /** Blood on the bar and chain, 0 clean to 1 soaked (saw-blood.ts). */
  blood: number;
  /** Flesh throws asked of the dep since boot. */
  fleshThrown: number;
  /** The open cut's flesh under the bar as last measured (m; 0: no cut, or none measured; SAW_THROUGH.maxThick: not a
   *  limb, or the body refused), and how near through it is (saw-cut.ts nearThrough, 0..1). */
  thick: number; near: number;
  /** Cuts that went through since boot, and what the last one took off (null: none yet). */
  throughs: number; lastThrough: 'limb' | 'head' | 'split' | 'torso' | null;
  slice: SawSliceDebug | null;
  /** Where the drawn saw is (world, gate readback only), whether the GLB is in, and how many hands are on it. */
  rig: { grip: Vec3; tip: Vec3; visible: boolean; glb: boolean; hands: number };
}

export interface ChainsawHarness {
  readonly drift: AimPoint;
  onMouseDown(button: number): boolean;
  onMouseUp(button: number): void;
  tick(dt: number): void;
  updateRig(): void;
  syncFill(): void;
  refreshLights(): void;
  /** Seams (gates): hold and let go without pointer lock. `press` returns whether it took. */
  press(): boolean;
  release(): void;
  /** The forward move intent the bite adds to the player's (0..1 of walk speed; game-tick): SAW_CUT.pull times how
   *  far the bar is in the flesh, while a body further than SAW_CUT.pullStop is being cut. */
  pull(): number;
  /** Seam (gates, tuning): one settled saw cut on `actorId` along a→b (world), seen along `view`, `depth` m deep
   *  (default 0.08). Returns the wounds stamped (0: no such actor). */
  cut(actorId: number, a: Vec3, b: Vec3, view: Vec3, depth?: number): number;
  /** Seam (gates): force the bite's open cut on `actorId` through now, whatever its depth and age, at the bar's
   *  last contact. What came off, or null (no open cut on that body under the bar, or the body refused). */
  through(actorId: number): 'limb' | 'head' | 'split' | null;
  /** Gate and tuning seam: set the blood level (clamped to 0..1). */
  setBlood(level: number): void;
  /** Measurement seam: false stops the flesh throws (the clock still runs); true, the default, as played. */
  setFlesh(on: boolean): void;
  /** True for good once slot 9 has been asked for (the switch's first tick): the saw's meat pool is warmed from then
   *  on, not before (game-meat-gib.ts MeatGibDeps.sawEquipped). */
  everEquipped(): boolean;
  debug(): ChainsawDebug;
  dispose(): void;
}

/** A dark shoe and rivet beneath the bright ground edge. Each tooth keeps its own UVs as it turns. */
function makeChainTexture(): THREE.DataTexture {
  const W = 64, H = 64, data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = (x + 0.5) / W, h = 1 - (y + 0.5) / H;
    const pin = Math.hypot(u - 0.5, h - 0.14);
    const edge = u > 0.45 + 0.36 * h || h > 0.78;
    const steel = h > 0.31 ? (edge ? 218 : 145) : pin < 0.075 ? 177 : pin < 0.112 ? 40 : 86;
    const v = steel + Math.round(8 * Math.sin(y * 4 + x * 0.27) + 6 * Math.sin(x * 17 + y * 7));
    data.set([v - 6, v, v + 8, 255], (y * W + x) * 4);
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function createChainsawHarness(ctx: GameContext, deps: ChainsawDeps): ChainsawHarness {
  const rig = new THREE.Group(); rig.name = 'chainsaw-rig';
  ctx.weapon.aimRig!.add(rig);
  const saw = new THREE.Group(); saw.name = 'chainsaw-saw';
  rig.add(saw);

  // The stub ctx (tests) has no renderer: no env, so no GLB and no hands; the primitive stays.
  let env: THREE.Texture | null = null;
  const renderer = ctx.boot.handle?.renderer;
  if (renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.04).texture;
    pmrem.dispose();
    room.dispose();
  }

  // THE STAND-IN: an engine box and a bar box, in the model's layout. Replaced when the GLB loads.
  const paint = new THREE.MeshStandardMaterial({ color: 0x29090a, roughness: 0.55, metalness: 0.1 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x333336, roughness: 0.38, metalness: 0.9, envMap: env, envMapIntensity: 0.8 });
  const engine = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.15, 0.20), paint);
  engine.position.set(0, 0.02, -0.17);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.075, 0.42), steel);
  bar.position.set(0, -0.005, -0.46);
  saw.add(bar, engine);

  const gripRear = new THREE.Object3D(); gripRear.name = 'saw-grip-rear';
  const gripTop = new THREE.Object3D(); gripTop.name = 'saw-grip-top'; gripTop.position.copy(SAW_LOOK.gripTop);
  const barTip = new THREE.Object3D(); barTip.name = 'saw-bar-tip'; barTip.position.copy(SAW_LOOK.barTip);
  gripTop.rotation.y = -0.66;
  saw.add(gripRear, gripTop, barTip);

  if (ctx.boot.deferredApi) ctx.boot.deferredApi.router.register(rig, 'mesh', 'level-only');
  const vlights = renderer ? createViewmodelLights(ctx, { name: 'saw-flash-fill', fillScale: SAW_LOOK.flashFill }) : null;
  vlights?.relist();
  vlights?.ownLights(rig);

  // ---- BLOOD ON THE SAW (saw-blood.ts holds the level) ---------------------------------------------------------
  // A copy of the flail's recipe (game-flail.ts "BLOOD ON THE FLAIL": bloodMask, bloodify): one uniform, a mask per
  // part from the geometry's own coordinates, coverage that GROWS with the level. The masks are the saw's: the bar
  // from the tip back, streaked along its length; the chain one roll a LINK, the link being the chain texture's cell
  // under the point, so the blood rides round the bar with the links. Material nodes are set once per material.
  const bloodU = uniform(0);
  /** 1 while the torch (and so the fill) is on, FLAIL_BLOOD_LOOK.glintDark while it is off (syncFill). */
  const sheenU = uniform(1);
  /** The chain's scroll in texture repeats, wrapped to the loop, and the loop's length in repeats (set on load). */
  const chainScrollU = uniform(0);
  let chainLoop = 1;
  const chainLoopU = uniform(1);
  const bloodRgb = new THREE.Color(FLAIL_BLOOD_LOOK.color);   // linear, from the sRGB hex
  type SawBloodPart = 'saw' | 'chain' | 'box';
  const bloodMask = (part: SawBloodPart) => {
    const p = positionGeometry;
    if (part === 'chain') {
      // One roll per link, riding the chain: the texture's own cell under this point, wrapped to the loop.
      const cell = mod(floor(uv().x.add(chainScrollU)), chainLoopU);
      const roll = mx_noise_float(vec3(cell.mul(1.618), 0.5, 0.25)).mul(0.5).add(0.5);
      return float(SAW_BLOOD_LOOK.chainBase).add(roll.mul(SAW_BLOOD_LOOK.chainLink));
    }
    const z0 = part === 'saw' ? SAW_BLOOD_LOOK.barRootZ : SAW_BLOOD_LOOK.boxRootZ;
    const z1 = part === 'saw' ? SAW_BLOOD_LOOK.barTipZ : SAW_BLOOD_LOOK.boxTipZ;
    const along = clamp(p.z.sub(z0).div(z1 - z0), 0, 1);          // 0 at the root, 1 at the tip
    const onBar = smoothstep(0, 0.05, along);                     // nothing behind the bar's root
    const streak = mx_noise_float(vec3(p.x.mul(40), p.y.mul(120), p.z.mul(9))).mul(0.5).add(0.5);
    const bar = onBar.mul(float(SAW_BLOOD_LOOK.barBase).add(along.mul(SAW_BLOOD_LOOK.barTip)).add(streak.mul(SAW_BLOOD_LOOK.barStreak)));
    if (part === 'box') return bar;
    const dots = smoothstep(0.55, 0.8, mx_noise_float(p.mul(55)).mul(0.5).add(0.5));
    // Edges low to high (WGSL leaves smoothstep with low > high undefined): 1 at the bar's root, 0 by spatterBackZ.
    const front = float(1).sub(smoothstep(SAW_BLOOD_LOOK.barRootZ, SAW_BLOOD_LOOK.spatterBackZ, p.z));
    return bar.add(float(1).sub(onBar).mul(dots).mul(front).mul(SAW_BLOOD_LOOK.spatter));
  };
  const bloodParts = new Map<SawBloodPart, Map<THREE.Material, THREE.Material>>();
  /** Give every mesh under `root` this part's blood-aware clone of its (already lit) material. A mesh that has one
   *  is skipped (`userData.sawBlood`): the chain hangs under the saw's node and is given its own first. */
  function bloodify(root: THREE.Object3D, part: SawBloodPart): void {
    if (!vlights || ctx.boot.deferredMode) return;
    let cache = bloodParts.get(part);
    if (!cache) bloodParts.set(part, cache = new Map());
    const conv = (m: THREE.Material): THREE.Material => {
      let nm = cache!.get(m);
      if (nm) return nm;
      if (!(m as THREE.NodeMaterial).isNodeMaterial) return m;
      const node = (m as THREE.NodeMaterial).clone() as THREE.MeshStandardNodeMaterial;
      node.lightsNode = vlights.list;
      const mask = bloodMask(part);
      const t = mix(float(FLAIL_BLOOD_LOOK.threshold0), float(FLAIL_BLOOD_LOOK.threshold1), bloodU.sqrt());
      const w = smoothstep(t, t.add(FLAIL_BLOOD_LOOK.edge), mask).mul(smoothstep(0, 0.02, bloodU));
      const tone = mx_noise_float(positionGeometry.mul(60)).mul(0.5).add(0.5);
      const red = vec3(bloodRgb.r, bloodRgb.g, bloodRgb.b).mul(SAW_BLOOD_LOOK.albedo);
      const wet = mix(red.mul(FLAIL_BLOOD_LOOK.darkMul), red, tone);
      node.colorNode = mix(materialColor.rgb, wet, w);
      node.roughnessNode = mix(materialRoughness, float(SAW_BLOOD_LOOK.roughness), w);
      node.aoNode = mix(float(1), float(SAW_BLOOD_LOOK.envKeep), w);
      node.metalnessNode = mix(materialMetalness, float(FLAIL_BLOOD_LOOK.metalness), w);
      const gd = FLAIL_BLOOD_LOOK.glintDir;
      const half = normalize(normalize(positionView.negate()).add(normalize(vec3(gd[0], gd[1], gd[2]))));
      const glint = pow(max(dot(normalView, half), 0), FLAIL_BLOOD_LOOK.glintPow).mul(FLAIL_BLOOD_LOOK.glintGain).mul(w).mul(sheenU);
      node.emissiveNode = materialEmissive.add(vec3(1, 0.85, 0.8).mul(glint));
      node.needsUpdate = true;
      cache!.set(m, node);
      cache!.set(node, node);
      vlights.track(node);
      return node;
    };
    // The goblin hands hang under the saw's group: never bloodied (skip their subtrees, whichever loaded first).
    const walk = (o: THREE.Object3D): void => {
      if (o === right || o === left) return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && !mesh.userData.sawBlood) {
        // Marked only when a material was converted: one conv handed back as it came (not a node material) has no
        // blood, and the mark would say it had.
        const was = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const now = was.map(conv);
        if (now.some((m, i) => m !== was[i])) {
          mesh.material = Array.isArray(mesh.material) ? now : now[0]!;
          mesh.userData.sawBlood = true;
        }
      }
      for (const c of o.children) walk(c);
    };
    walk(root);
  }
  // BOTH HANDS (loaded below): declared here because bloodify's walk steps round them.
  let right: THREE.Object3D | null = null, left: THREE.Object3D | null = null;
  bloodify(bar, 'box');                      // the stand-in's bar; its engine box stays clean

  const chainTex = makeChainTexture();
  let moveTeeth: ReturnType<typeof makeSawChainMotion> = null;
  let glb = false;
  if (env) {
    void (async () => {
      try {
        const gltf = await new GLTFLoader().loadAsync(CHAINSAW_GLB);
        const root = gltf.scene;
        root.updateMatrixWorld(true);
        const need = (n: string): THREE.Object3D => {
          const o = root.getObjectByName(n);
          if (!o) throw new Error(`chainsaw.glb is missing the ${n} node`);
          return o;
        };
        const sawNode = need('Saw'), chainNode = need('Chain');
        moveTeeth = makeSawChainMotion(chainNode);
        const local = (n: string) => sawNode.worldToLocal(need(n).getWorldPosition(new THREE.Vector3()));
        gripRear.position.copy(local('GripRear'));
        gripTop.position.copy(local('GripTop'));
        gripTop.quaternion.copy(need('GripTop').quaternion);
        barTip.position.copy(local('BarTip'));
        root.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
            const std = mat as THREE.MeshStandardMaterial;
            if (std.isMeshStandardMaterial && std.metalness > 0.5) { std.envMap = env; std.envMapIntensity = std.name === 'SawMetal' ? 0.70 : 1.15; std.needsUpdate = true; }
          }
        });
        chainNode.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const std = mesh.material as THREE.MeshStandardMaterial;
          // The articulated GLB carries its own peened drive plates and ground faces.
          // Keep scrolling the generated map on older cached ribbons.
          if (!moveTeeth || !std.map) std.map = chainTex;
          std.color.set(0xffffff);
          std.needsUpdate = true;
        });
        sawNode.removeFromParent(); sawNode.position.set(0, 0, 0); sawNode.quaternion.identity();
        saw.add(sawNode);
        engine.visible = bar.visible = false;
        vlights?.ownLights(saw);
        // The chain's loop in texture repeats: its UVs run 0..N round the loop (model_chainsaw.py), N whole.
        chainNode.traverse((o) => {
          const uvs = (o as THREE.Mesh).geometry?.getAttribute('uv');
          if (uvs) for (let i = 0; i < uvs.count; i++) chainLoop = Math.max(chainLoop, Math.round(uvs.getX(i)));
        });
        chainLoopU.value = chainLoop;
        bloodify(chainNode, 'chain');
        bloodify(sawNode, 'saw');            // walks past the chain: it has its own already
        glb = true;
      } catch (e) {
        console.warn('[sdf-game] chainsaw.glb absent or unreadable: using the stand-in', e);
      }
    })();
  }

  // Right fist on the rear grip, left on the swept top bail.
  let frontGrip: ReturnType<typeof bindSawGrip> | undefined, rearGrip: typeof frontGrip;
  if (env) {
    void loadGoblinArms(GOBLIN_ARM_GLB, { env, envMapIntensity: 1.1 }).then((arms) => {
      right = arms.right; right.name = 'saw-hand-rear';
      left = arms.left; left.name = 'saw-hand-top';
      // The default left hand is a flat cradle for the shotgun fore-end. Use the
      // closed fist and its own curl centre for the saw's narrow top handle.
      const barHand = left.getObjectByName('handgrip_L');
      const barGrip = left.getObjectByName('GripBar_L');
      if (barHand && barGrip) {
        arms.foreFist.visible = false;
        barHand.visible = true;
        left.userData['gripNode'] = barGrip;
      } else {
        console.warn('[sdf-game] chainsaw: narrow-bar hand pose missing');
      }
      for (const h of [right, left]) { h.scale.setScalar(SAW_LOOK.handScale); vlights?.ownLights(h); saw.add(h); }
      frontGrip = bindSawGrip(left, 'L');
      rearGrip = bindSawGrip(right, 'R');
    }).catch((e) => console.warn('[sdf-game] chainsaw hands: goblin-arm.glb failed', e));
  }
  const shoulder = new THREE.Vector3();
  function shoulderInSaw(at: THREE.Vector3): THREE.Vector3 {
    return saw.worldToLocal(ctx.weapon.viewModelAnchor.localToWorld(shoulder.copy(at)));
  }

  let state: SawState = makeSaw();
  // A/B seam for contact and animation diagnostics; default gameplay uses aim-driven angle.
  const autoBladeAngle = typeof window === 'undefined' || new URLSearchParams(window.location.search).get('sawangle') !== '0';
  const pullEnabled = new URLSearchParams(window.location.search).get('sawpull') !== '0';
  let drift = NO_PULL;
  let boneAt: number | null = null;
  let bone = FREE_CHAIN;
  let bladeAngle = makeSawAngle();
  let bladeNormal: Vec3 = [0, 1, 0];
  const bladeAxis = new THREE.Vector3(), bladeFace = new THREE.Vector3();
  const bladeLocalAxis = new THREE.Vector3(0, 0, -1);
  let roll = { angle: SAW_POSE.rest.rot[2], goal: SAW_POSE.rest.rot[2] };
  let poseDt = 0;
  /** Blood on the bar and chain (saw-blood.ts): soaks while a cut is on the ring (beat), dries every tick. */
  const blood = makeSawBlood();
  let held = false, bites = 0, chainU = 0;
  let contact: SawContact | null = null;
  let bite: SawBite | null = null;
  /** The open cut's wound as last written, and its event id on the ring (-1: not stamped, or lost). */
  let cutWound: Wound | null = null, cutId = -1;
  // A moving target's chin or elbow can become the nearest skin on one rewrite.
  // Keep a torso bite through all the short wound segments of that same drag.
  // Letting go or straying ends the bite. The final plane must still cross the torso.
  let stroke: TorsoStroke | null = null;
  let pressAim: Vec3 | null = null;
  // A wound is drawn at the slot midpoint. Its nearest skin can move to another
  // limb while the teeth still have purchase on the original arm or leg.
  let targetPrim = -1;
  /** The open cut's identity for blood: the wound object it was stamped as, handed to deps.bleed for every gout of
   *  that cut. bleed-registry.ts keeps one emitter a wound OBJECT (and game-bleed's stream ids are keyed by it), so
   *  the wound as rewritten, a new object each time, would add an emitter a gout and evict the body's other wounds'. */
  let bleedKey: Wound | null = null;
  let biteCuts = 0, cutsTotal = 0, sinceRegrow = 0;
  let cutNormal: Vec3 = [0, 1, 0];
  /** The bite's end order (writeCut): true when the segment's ends are swapped so +along is the chain's way; null
   *  until the bite's first write. `swapLatched`: whether it was decided for the latched drag or the level slot. */
  let swapEnds: boolean | null = null, swapLatched = false;
  /** The body on the bar: the bite's age, the time since its last beat and gout, the next shake's sign, the heavy beat spent. */
  let biteSec = 0, sinceBeat = 0, sinceGout = 0, beatSign = 1, heavyDone = false;
  /** The flesh clock (saw-cut.ts fleshDue): seconds since the open cut's last throw, and the throws asked since boot. */
  let sinceFlesh = 0, fleshThrown = 0;
  /** Going through (saw-cut.ts SAW_THROUGH). `thick`: the open cut's flesh under the bar, measured on the beat.
   *  `near`: nearThrough of it. `refusedCut`: the event id of an open cut the body would not come apart at (-1:
   *  none), so it is asked once and not every beat. `wentThrough`: the kickback is owed to the next stepSaw. */
  let thick = 0, near = 0, refusedCut = -1, throughs = 0, wentThrough = false;
  let lastThrough: ChainsawDebug['lastThrough'] = null;
  const sliceEnabled = SAW_WALLS && new URLSearchParams(window.location.search).get('sawslice') !== '0';
  let readSlice: (() => SawSliceDebug) | null = null;
  /** The bite in progress: its actor, and the seconds since the bar last touched THAT actor (SAW.biteGrace). */
  let biteActor = -1, sinceContact = Infinity;
  /** The saw may act: the live slot, settled, the loop not blocking input, no scripted sequence (the axe's gate). */
  /** setFlesh: the flesh throws are on (a measurement seam turns them off). */
  let fleshOn = true;
  /** The session's latch: slot 9 has been asked for at least once. */
  let everEquipped = false;
  const armed = () => ctx.weapon.slotState.live === 'chainsaw' && slotReady(ctx.weapon.slotState) && !loopBlocksInput(ctx)
    && !ctx.world.sequence?.started;
  const release = () => { held = false; };
  /** A release the canvas listeners never see. Queued as the recorded release event, so a replay lets go where the
   *  live run did; a replay itself is not the player's to interrupt. (No queue: a stub ctx; let go at once.) */
  const lostRelease = () => {
    if (!held || ctx.demo?.replayActive) return;
    const q = ctx.weapon.pendingMouse as string[] | undefined;
    if (q) q.push('x0'); else release();
  };
  const onBlur = () => lostRelease();
  const onLock = () => { if (document.pointerLockElement !== ctx.boot.canvas) lostRelease(); };
  window.addEventListener('blur', onBlur);
  document.addEventListener('pointerlockchange', onLock);

  const actorOf = (id: number): ZombieActor | undefined => ctx.world.actors.find(x => x.id === id);

  /** The open cut is done growing: its wound is no longer live (the ring may evict it like any cut). The flag comes
   *  off the wound object itself whether or not the body is still in the world (a body that left mid-bite would keep
   *  a live wound, and its wall would flutter for good); the ring's copy is rewritten only when there is a ring. */
  function settleCut(a: ZombieActor | undefined): void {
    const open = cutWound;
    if (open) open.live = false;
    if (a && open && cutId >= 0) a.regrowWound?.(cutId, { ...open, live: false });
    cutWound = null; cutId = -1; bleedKey = null; targetPrim = -1;
    thick = 0; near = 0; refusedCut = -1;
  }
  function endBite(): void {
    if (bite) settleCut(actorOf(bite.actorId));
    bite = null; stroke = null; biteCuts = 0; sinceRegrow = 0; swapEnds = null; swapLatched = false;
    boneAt = null; bone = FREE_CHAIN;
    biteSec = 0; sinceBeat = 0; sinceGout = 0; beatSign = 1; heavyDone = false;
  }
  /** Stamp the open cut from the bite, or rewrite it in place. World space at the body's CURRENT pose. */
  function writeCut(a: ZombieActor, c: SawContact, posed: BuildResult, steer: Vec3, bodyAim: Vec3): void {
    const { pos, yaw } = a.pose();
    const s = biteSeg(bite!);
    const toWorld = (p: Vec3): Vec3 => { const r = rotateYaw(p, yaw); return [pos[0] + r[0], pos[1] + r[1], pos[2] + r[2]]; };
    const seg: CutSeg = { a: toWorld(s.a), b: toWorld(s.b), view: rotateYaw(s.view, yaw) };
    cutNormal = rotateYaw(s.normal, yaw);
    // The walls' taller end is the +along end (march/saw-walls.ts throwBias): make that the end the chain runs to.
    // Decided ONCE for the bite's level slot and once more when its drag latches, then kept. The chain is taken from
    // THIS segment's plane (across the bar in it: what the next tick's contact will report), not from c.chain: the
    // contact was traced with the plane of the previous write, so on the write that latches a drag across the level
    // slot c.chain is square to the new segment and the dot's sign is noise (one write with the ends swapped: the
    // throw end and the cut's jag mirrored for a thirtieth of a second). Kept afterwards because the plane's normal
    // can change side as the bar wanders (saw-cut.ts planeNormal on a near-vertical plane), and a wall must not.
    const latched = bite!.along !== null;
    if (swapEnds === null || latched !== swapLatched) {
      const along: Vec3 = [seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]];
      const v = seg.view, n = cutNormal;
      const chain: Vec3 = [v[1] * n[2] - v[2] * n[1], v[2] * n[0] - v[0] * n[2], v[0] * n[1] - v[1] * n[0]];
      swapEnds = along[0] * chain[0] + along[1] * chain[1] + along[2] * chain[2] < 0;
      swapLatched = latched;
    }
    const ordered: CutSeg = swapEnds ? { a: seg.b, b: seg.a, view: seg.view } : seg;
    const u = unwarpCutSeg(posed, ordered);
    const w = stampCut(posed.prims, u.seg, { ...SAW_CALIBRE, depth: s.depth }, yaw, u.field);
    w.live = true;
    w.sawn = true;
    if (cutId >= 0 && a.regrowWound?.(cutId, w)) { cutWound = w; return; }
    // Not on the ring (a fresh cut, or the ring lost it): stamp, inside the bite's cap.
    cutWound = null; cutId = -1; bleedKey = null; targetPrim = -1;
    thick = 0; near = 0; refusedCut = -1;
    if (biteCuts >= SAW_CUT.cutsPerBite) return;
    a.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'none' });
    if (w.eventId === undefined) return;   // the body took nothing (it is melting): no cut to count, bleed or report
    cutWound = w; cutId = w.eventId; bleedKey = w;
    const limb = posed.prims[w.primIdx]?.limb;
    if (!stroke && limb === 'torso' && sliceEnabled && a.characterName() === 'zombie' && ctx.render.segMeshCache) {
      stroke = { aim: steer, point: bodyAim, range: c.dist, travel: 0 };
      // Pitch changes on approach are usually sighting down at the chest.
      // Keep a pre-rolled diagonal if there was lateral input on the way in.
      if (!pressAim || Math.abs(dot3(pressAim, levelChain(steer))) < 0.025) {
        bite!.initialNormal = undefined;
        cutNormal = levelNormal(c.bar);
      }
    }
    if (!stroke && limb && limb !== 'torso') targetPrim = w.primIdx;
    biteCuts++; cutsTotal++; sinceGout = 0;
    sinceFlesh = SAW_FLESH.everySec - SAW_FLESH.firstSec;
    deps.bleed(a, w, c.point, c.chain);
    ctx.telemetry.telemetry.event('saw-cut', { actor: a.id, cuts: biteCuts });
  }
  /** False when the bar strayed off the open cut: the bite is over, and the next tick's contact opens a new one. */
  function grind(a: ZombieActor, c: SawContact, dt: number, steer: Vec3): boolean {
    const { pos, yaw } = a.pose();
    const bodyAim = rotateYaw(add(sub(c.point, pos), scale(sub(steer, c.bar), c.dist)), -yaw);
    const sample: SawSample = {
      point: rotateYaw([c.point[0] - pos[0], c.point[1] - pos[1], c.point[2] - pos[2]], -yaw),
      bar: rotateYaw(c.bar, -yaw),
      normal: rotateYaw(c.normal, -yaw),
      steer: bodyAim,
    };
    let fresh = false;
    if (!bite || bite.actorId !== a.id) { endBite(); bite = openBite(a.id, sample); fresh = true; }
    else {
      const rate = targetPrim >= 0 ? SAW_THROUGH.depthRate : SAW_CUT.depthRate;
      const motion = stroke && torsoDrag(stroke, steer, sample);
      if (motion && stroke) stroke.travel = motion.travel;
      const g = growBite(bite, sample, dt, rate * biteDrive(bone), motion?.drag);
      if (g.strayed) { endBite(); return false; }
      if (g.closed) { settleCut(a); fresh = true; }
      bite = g.bite;
    }
    sinceRegrow += dt;
    if (fresh || sinceRegrow >= SAW_CUT.regrowSec) {
      sinceRegrow = 0;
      const posed = a.posed();
      writeCut(a, c, posed, steer, bodyAim);
      // Latch once per continuous bite. Rewriting the slot or grazing the
      // same rib for several ticks must not keep stalling the motor.
      if (pullEnabled && boneAt === null && cutWound &&
          sawHitsBone(posed, targetPrim >= 0 ? targetPrim : cutWound.primIdx, c.point, c.bar, c.chain, bite.depth)) {
        boneAt = biteSec;
      }
    }
    return true;
  }
  /** The flesh under the bar on the open cut's prim (saw-cut.ts throughThickness, on the posed body). */
  function measure(a: ZombieActor, c: SawContact): number {
    const primIdx = targetPrim >= 0 ? targetPrim : cutWound!.primIdx;
    if (deps.thickness) return deps.thickness(a, primIdx, c.point, c.bar);
    return throughThickness(a.posed(), primIdx, c.point, c.bar);
  }
  /** The open cut goes through: the body comes apart there, the bite ends and the saw kicks (the next stepSaw).
   *  Null, and the cut is not asked again, when the body refuses. */
  function goThrough(a: ZombieActor, c: SawContact): 'limb' | 'head' | 'split' | null {
    const vel: Vec3 = [c.chain[0] * SAW_THROUGH.push, c.chain[1] * SAW_THROUGH.push + SAW_THROUGH.lift, c.chain[2] * SAW_THROUGH.push];
    const idx = targetPrim >= 0 ? targetPrim : cutWound!.primIdx;
    const prims = a.posed().prims;
    const skull = prims[idx]?.limb === 'head' && aboveNeck(prims, c.point, cutNormal);
    const split = skull && a.characterName() === 'zombie' && !a.headPopping() ? ctx.weapon.headSplit : null;
    const widening = skull && split?.isOpen(a);
    const faces = skull && split
      ? (widening ? split.widen(a, 1, 0.14) : split.open(a, cutNormal, c.point, 1)) : null;
    // A head that cannot open (damaged, tearing, unsupported) keeps its sawn
    // wound. A hit on its forehead must never detach the whole head.
    const result = skull ? (faces ? 'split' : null) : a.sawThrough?.(idx, c.point, cutNormal, vel, cutId) ?? null;
    if (!result) { refusedCut = cutId; thick = SAW_THROUGH.maxThick; near = 0; return null; }
    throughs++; lastThrough = result; wentThrough = true;
    ctx.telemetry.telemetry.event('saw-through', { actor: a.id, result });
    // The cut is settled as the RING now holds it: a limb's sever took it off the ring (the stump is its wound now);
    // a head's left it on the neck. The wound as last written here knows neither.
    const open = cutWound!;
    open.live = false;
    const kept = a.wounds().find(w => w.eventId === cutId);
    if (kept) cutWound = kept; else cutId = -1;
    endBite();
    biteActor = -1;                                // the next contact is a new bite
    if (result === 'head' || result === 'split') {
      // Only the first opening supplies fresh wounds. Widening reuses the two ring entries.
      a.blast({ wounds: faces && !widening ? [...faces] : [], meterCredit: 1,
        impulse: { at: c.point, vel: c.chain }, reaction: 'blast', forceCollapse: true });
      for (const w of faces ?? []) deps.bleed(a, w, c.point, c.chain);
    }
    return result;
  }
  /** The body on the bar (SAW_CUT.beatSec): flinch, shake, hold, meter; the open cut's bleed (SAW_CUT.goutSec); and,
   *  on the beat, whether the cut goes through (saw-cut.ts throughDue). */
  function beat(a: ZombieActor, c: SawContact, dt: number): void {
    biteSec += dt; sinceBeat += dt;
    const onBeat = sinceBeat >= SAW_CUT.beatSec;
    const open = cutWound !== null && cutId >= 0;
    // The flesh is measured on the beat; how near through the cut is follows its depth every tick.
    if (onBeat && open && cutId !== refusedCut) thick = measure(a, c);
    // Torso sections take longer than a limb. Build the shake and spray over their own last stretch.
    const progress = stroke && open && bite
      ? torsoSliceProgress(bite.depth, biteSec, Math.abs(dot3(c.normal, levelNormal(c.bar))), stroke.travel) : 0;
    // Release on the crossing tick, before recoil can separate the teeth.
    // If the plane misses the posed torso, retry only at the normal beat rate.
    const reached = progress >= 1 && near < 1;
    near = stroke ? throughBuild(progress) : open && bite ? nearThrough(bite.depth, thick, biteSec) : 0;
    if (onBeat) {
      // A tick that spans several beats is ONE blast with the credit of them all (not a beat a tick until caught up).
      const n = Math.floor(sinceBeat / SAW_CUT.beatSec);
      sinceBeat -= n * SAW_CUT.beatSec;
      const heavy = !heavyDone && biteSec >= SAW_CUT.heavySec;
      if (heavy) heavyDone = true;
      // The initial short bite's flinch keeps the neutral level response: tracking a moving target can tilt the
      // blade before contact and otherwise make its first flinch escape the bar. Once a drag is established,
      // reactions follow the cut; physical judder, blood and torn flesh always use the actual chain direction.
      const reactionDirection = bite && !bite.along ? levelChain(c.bar) : c.chain;
      a.blast({
        wounds: [], meterCredit: n * SAW_CUT.meterPerSec * SAW_CUT.beatSec,
        impulse: { at: c.point, vel: reactionDirection },
        reaction: heavy ? 'blast' : 'flinch',
        ...(heavy ? { gain: SAW_CUT.heavyGain } : {}),
      });
      // The judder builds over the last stretch before through.
      const k = SAW_CUT.judderM * (1 + (SAW_THROUGH.judderGain - 1) * near) * beatSign;
      a.rigImpulse(c.point, [c.chain[0] * k, c.chain[1] * k, c.chain[2] * k]);
      beatSign = -beatSign;
      a.sawHold?.();
    }
    // The gout's clock runs only while a cut is on the ring.
    if (!bleedKey || cutId < 0) return;
    soakBlood(blood, dt);
    // And so does the spray: the gout's clock runs faster.
    sinceGout += dt * (1 + (SAW_THROUGH.sprayGain - 1) * near);
    if (sinceGout >= SAW_CUT.goutSec) {
      sinceGout %= SAW_CUT.goutSec;
      deps.bleed(a, bleedKey, c.point, c.chain);
    }
    // Flesh off the cut, on its own clock (armed in writeCut when the cut is stamped).
    if (deps.flesh) {
      const due = fleshDue(sinceFlesh, dt);
      sinceFlesh = due.since;
      for (let i = 0; fleshOn && i < due.n; i++) { deps.flesh(a, bleedKey, c.point, c.chain); fleshThrown++; }
    }
    // Last: a through ends the bite.
    if ((onBeat || reached) && cutWound && bite) {
      if (stroke) {
        if (progress < 1) return;
        // The body can recoil across the bar while the kerf stays on its original line.
        // Transform that line with the actor so the release passes through the actual wound.
        const { pos, yaw } = a.pose();
        const seg = biteSeg(bite);
        let center = add(pos, rotateYaw(lerp(seg.a, seg.b, 0.5), yaw));
        const normal = rotateYaw(seg.normal, yaw);
        let result = sliceZombie(ctx, a, center, normal, c.bar, c.chain);
        // The open slot follows body yaw but a flinching chest bends on its own.
        // If the old line misses, the same plane through the current contact
        // must still cross a substantial amount of flesh on both sides.
        if (!result && touchesTorso(a.posed().prims, c.point)) {
          center = c.point;
          result = sliceZombie(ctx, a, center, normal, c.bar, c.chain);
        }
        if (!result) return;
        fleshThrown += spraySawSlice(ctx, a, center, normal, c.bar, fleshOn && !!deps.flesh);
        readSlice = result;
        throughs++; lastThrough = 'torso'; wentThrough = true;
        ctx.telemetry.telemetry.event('saw-through', { actor: a.id, result: 'torso' });
        endBite();
        biteActor = -1;
        contact = null;
      } else if (throughDue(bite.depth, thick, biteSec)) goThrough(a, c);
    }
  }

  return {
    get drift() { return drift; },
    onMouseDown(button) {
      if (ctx.weapon.slotState.live !== 'chainsaw') return false;
      if (button === 0 && armed()) held = true;
      return true;
    },
    onMouseUp(button) { if (button === 0) held = false; },
    tick(dt) {
      if (ctx.weapon.slotState.target === 'chainsaw' || ctx.weapon.slotState.live === 'chainsaw') everEquipped = true;
      if (!armed()) release();
      // Apply the last contact before tracing this step. Camera steering reads only the player's input.
      if (pullEnabled && (drift !== NO_PULL || (held && bite && contact))) {
        const player = ctx.player?.player;
        drift = stepSawDrift(drift, held && player && bite && contact && bite.actorId === contact.actorId ? {
          chain: contact.chain, age: biteSec, near, bone, distance: contact.dist, smallTarget: targetPrim >= 0,
          yaw: player.yaw, pitch: player.pitch, frustum: aimFrustum(ctx),
        } : null, dt);
      }
      const aim = deps.aimDir();
      const steer = drift === NO_PULL ? aim : deps.aimDir(true);
      pressAim = held ? pressAim ?? steer : null;
      bladeAngle = held && autoBladeAngle ? stepSawAngle(bladeAngle, steer, dt) : { angle: 0, previousAim: steer };
      bladeNormal = bite ? cutNormal : sawAngleNormal(aim, bladeAngle.angle);
      const next = held ? sawContact(deps.eye(), aim, state.rev, deps.traceMelee, bladeNormal) : null;
      // The contact the bite grinds: its own body's, or ANOTHER body's only once its own has been out of contact for
      // longer than SAW.biteGrace. Until then the other body's contact is not ground (no stamp, no beat): a bar on
      // the seam between two bodies would otherwise end and open a bite, and stamp a cut, every tick.
      const mine = next !== null && (biteActor < 0 || next.actorId === biteActor);
      // Nothing is ground while the saw is kicked back from a cut that went through (saw-pose.ts throughSec): the bar
      // is still on the stub, and a bite opened there at once would be through it again half a second later.
      const kicked = state.through > 0;
      const ground = !kicked && next !== null && (mine || sinceContact + dt > SAW.biteGrace) ? next : null;
      sinceContact = ground ? 0 : sinceContact + dt;
      if (ground && ground.actorId !== biteActor) {
        biteActor = ground.actorId;
        bites++;
        ctx.telemetry.telemetry.event('saw-bite', { actor: ground.actorId });
      } else if (!next && sinceContact > SAW.biteGrace) {
        biteActor = -1;
      }
      contact = next;
      const a = ground ? actorOf(ground.actorId) : undefined;
      if (a && ground) { if (grind(a, ground, dt, steer)) beat(a, ground, dt); }
      else if (bite && (ground || sinceContact > SAW.biteGrace)) endBite();   // another body's contact with no actor, or the grace ran out
      poseDt += dt;
      state = stepSaw(state, { held, biting: contact !== null, through: wentThrough }, dt);
      wentThrough = false;
      stepBlood(blood, dt);
      bone = boneResponse(ground && boneAt !== null ? biteSec - boneAt : null);
      chainU += chainSpeed(state, bone) * dt / (moveTeeth?.pitch ?? SAW_LOOK.chainPitch);
    },
    updateRig() {
      const lower = slotLowerAmount(ctx.weapon.slotState, 'chainsaw');
      rig.position.set(0, -0.42 * lower, 0.06 * lower);
      rig.rotation.set(THREE.MathUtils.degToRad(38) * lower, 0, 0);
      rig.visible = lower < 0.999 && !ctx.world.sequence?.started;
      const p = sawPose(state, bone);
      // Raise the rear hand as the front one rolls below the motor. Pivot close to the
      // nose so the tooth contact stays put. Use the last lean to avoid an aim feedback loop.
      const lift = 0.115 * THREE.MathUtils.smoothstep(roll.angle, 1.02, 2.34);
      saw.position.set(p.grip[0], p.grip[1] + lift, p.grip[2]);
      saw.rotation.set(p.rot[0] - lift * 1.53, p.rot[1], p.rot[2], 'XYZ');
      // The authored bar converges toward the aim but isn't quite parallel to it. The helper projects onto that
      // bar and pulls the normal through the parent's non-uniform FOV scale before choosing the blade's roll.
      saw.updateWorldMatrix(true, false);
      bladeAxis.copy(bladeLocalAxis).applyQuaternion(saw.quaternion);
      bladeFace.set(1, 0, 0).applyQuaternion(saw.quaternion);
      const angle = bladeRollForWorldPlane(bladeFace.toArray() as Vec3, bladeAxis.toArray() as Vec3,
        bite ? cutNormal : bladeNormal, saw.parent!.matrixWorld.elements);
      // The projection uses the negative bar axis. Convert back to XYZ Euler
      // roll once, on the shared parent of the guide, engine and both hands.
      const target = angle === null ? null : p.rot[2] - angle;
      roll = stepSawRoll(roll, target, SAW_POSE.rest.rot[2], state.rev, held, poseDt);
      poseDt = 0;
      saw.rotation.z = roll.angle;
      // The links carry the texture and blood with them. Only a cached ribbon asset
      // without a track needs to scroll those two maps over stationary geometry.
      if (moveTeeth) {
        if (rig.visible) moveTeeth.move(chainU);
        chainTex.offset.x = chainScrollU.value = 0;
      } else {
        chainTex.offset.x = -(chainU % 1);
        chainScrollU.value = chainBloodScroll(chainU, chainLoop);
      }
      bloodU.value = blood.level;
      if (!rig.visible) return;   // a hidden saw skips the arm IK
      rearGrip?.(gripRear.position, shoulderInSaw(SHOULDER_R_VIEW), gripRear.quaternion);
      frontGrip?.(gripTop.position, shoulderInSaw(SHOULDER_L_VIEW), gripTop.quaternion);
    },
    syncFill() { const on = vlights?.syncFill(); sheenU.value = on ? 1 : FLAIL_BLOOD_LOOK.glintDark; },
    refreshLights() { vlights?.relist(); },
    press() { if (!armed()) return false; held = true; return true; },
    release,
    pull() {
      if (!bite || !contact || contact.actorId !== bite.actorId) return 0;
      // The pull moves feet on the floor. Counting the vertical drop would keep pushing
      // an already staggered zombie away when looking down into the belly.
      const gap = contact.dist * Math.hypot(contact.bar[0], contact.bar[2]);
      return gap > SAW_CUT.pullStop ? SAW_CUT.pull * state.bite : 0;
    },
    cut(actorId, a, b, view, depth = 0.08) {
      const actor = actorOf(actorId);
      if (!actor) return 0;
      const posed = actor.posed();
      const u = unwarpCutSeg(posed, { a, b, view });
      const w = stampCut(posed.prims, u.seg, { ...SAW_CALIBRE, depth }, actor.pose().yaw, u.field);
      w.sawn = true;
      actor.blast({ wounds: [w], meterCredit: 0, impulse: null, reaction: 'flinch' });
      cutsTotal++;
      deps.bleed(actor, w, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], view);
      return 1;
    },
    through(actorId) {
      const a = actorOf(actorId);
      if (!a || !bite || bite.actorId !== actorId || !cutWound || cutId < 0 || !contact || contact.actorId !== actorId) return null;
      return goThrough(a, contact);
    },
    setBlood(level) { setBloodLevel(blood, level); },
    setFlesh(on) { fleshOn = on; },
    everEquipped: () => everEquipped,
    debug: () => {
      rig.updateMatrixWorld(true);
      const w = (o: THREE.Object3D): Vec3 => o.getWorldPosition(new THREE.Vector3()).toArray() as Vec3;
      return {
        drift, bone, phase: sawPhase(state), rev: state.rev, bite: state.bite, held, contact, bites, chainU,
        rig: { grip: w(gripRear), tip: w(barTip), visible: rig.visible, glb, hands: (right ? 1 : 0) + (left ? 1 : 0) },
        cut: bite ? (() => { const s = biteSeg(bite!); return {
          actorId: bite!.actorId, eventId: cutId, depth: s.depth,
          len: Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]), normal: cutNormal, cuts: biteCuts,
        }; })() : null,
        cutsTotal, biteSec, blood: blood.level, fleshThrown,
        thick, near, throughs, lastThrough, slice: readSlice?.() ?? null,
      };
    },
    dispose() {
      endBite();
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('pointerlockchange', onLock);
      chainTex.dispose();
      moveTeeth = null;
    },
  };
}
