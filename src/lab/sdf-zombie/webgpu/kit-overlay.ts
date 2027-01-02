// src/lab/sdf-zombie/webgpu/kit-overlay.ts
//
// The POLYGON half of a character: armour, clothing, and hard props, authored
// in WAM (a text→glTF mesh compiler) and laid over the raymarched flesh.
//
// WHY POLYGONS AT ALL, when the whole point of .blob is that everything is an
// SDF. Smooth-min rounds every edge it touches, which is exactly what makes
// flesh read and exactly what ruins a buckle, a plate lip, a tusk or a blade.
// A `hard` carve gets a crisp edge back but fights the aesthetic everywhere
// else. Meshes are the other half of that trade, and they bring a second win
// for free: all the flesh shares ONE material (per-part colour in the SDF path
// needs a data-texture row and a second weighted fold at every hit pixel to
// avoid Voronoi seams mid-limb), whereas a separate mesh simply has its own.
//
// DEPTH COMPOSITING NEEDED NO NEW PLUMBING, which is the thing that makes this
// viable. The march writes its depth into the colour target's ALPHA and the
// composite quad feeds that to `depthNode` with depth testing left on (see
// sdf-layer.ts's header), so the hardware already compares raymarched flesh
// against whatever the polygonal pass wrote. The kit goes on the DEFAULT
// layer, with the floor and the reference cube — not SDF_LAYER — and
// interleaves correctly with no work here.
//
// The one visible cost: the SDF layer renders at a fraction of full resolution
// and upscales pixelated, while polygons rasterise at full. So the seam where
// plate meets flesh is quantised to the SDF layer's resolution, not the mesh's.
//
// WHAT THIS DOES NOT DO YET — and it is the whole difference between an
// experiment and a feature. The kit is placed ONCE, at the body's root, and
// never moved again. In the lab's rest pose that lines up, because the .wam
// skeleton is a transcription of the .blob one and the glTF renders at bind
// pose; the moment the rig moves, the flesh walks out of its armour. The fix
// is not speculative — `HeadRigid` in rig-bind.ts already derives one rigid
// transform from two rig points and applies it to a set of prims, and a mesh
// is strictly easier than that because an Object3D takes a transform directly.
// It just is not built, so judge these renders with motion FROZEN (which is
// what scripts/blob-turntable.mjs does anyway).
//
// NOTE THE INVERTED RULE. Everywhere else in this directory, moving a body
// means translating the FIELD and never the mesh — translate.ts exists because
// setting object.position on a raymarched body moves only the proxy box and
// leaves the flesh behind. That warning does NOT apply here. This is a real
// mesh; moving the object is the correct and only way to move it.
import * as THREE from 'three/webgpu';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { attribute, vec3 } from 'three/tsl';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { setMaterialEnvironment } from './material-environment';
import { createKitBurst, prepareKitBurst, type KitBurstPieceReport } from './kit-burst-mesh';
import { createKitDamage, piecesOf, type KitArmorInput, type KitDamageEvent } from './kit-damage';
import { KIT_BURST } from '../kit-burst';
import { PLANE_GROUND, type DebrisGround, type DebrisSeat } from '../debris-ground';
import { precomputeKitBounds, updateKitBounds } from './kit-bounds';
import { addKitOccluders } from './kit-occluder';
import type { BuildResult } from '../build-body';
import type { Wound } from '../damage';
import type { Vec3 } from '../types';
import { kitBoneKey } from '../rig-frames';
import { makeSkinMaterial } from './game-arms';

/**
 * How each WAM material should actually look in the lab.
 *
 * WAM hardcodes `metallicFactor: 0, roughnessFactor: 0.9` on every material it
 * exports (gltf.py) — every surface comes out matte, which is why the first
 * kit read as dull grey plastic on a shiny creature. The look is decided here
 * rather than upstream anyway: the lighting lives in the lab, and a material
 * tuned against WAM's own software renderer would not survive the trip.
 *
 * The house rule this is serving: everything in Blud is shiny, fleshy, or
 * some combination. Plate that does not catch the key light reads as neither.
 *
 * `metalness` is deliberately BELOW 1 even on the iron. A physically metallic
 * surface has no diffuse response at all, so under this lab's single hard key
 * it would be black everywhere the highlight is not — the env map below is
 * what makes metal legible, and leaning entirely on it would make the plate
 * a mirror of a room that is not the game's room. Around 0.7 keeps a little
 * diffuse so the form still reads in shadow.
 */
const LOOK: Record<string, {
  metalness: number; roughness: number; envIntensity: number;
  /**
   * Linear RGB self-illumination, and its strength. Used only by the sunglass
   * lens, to fake the goblin's glowing eyes reading THROUGH the shades — a
   * lens that hides them entirely is a blindfold.
   *
   * A FAKE, and worth knowing why rather than reaching for real transparency
   * again. `transparent: true` alone does nothing useful here, because the SDF
   * layer composites its flesh as a fullscreen quad that depth-tests against
   * the polygon depth buffer: with `depthWrite: false` the lens leaves no
   * depth, the composite passes, and the flesh is drawn straight over it — the
   * shades disappear entirely wherever the face is behind them. With
   * `depthWrite: true` the lens does survive, but then the composite is
   * rejected there and the "transparent" lens shows the BACKGROUND through it
   * rather than the face. Neither is transparency.
   *
   * Doing it properly means drawing transparent kit geometry in a third pass
   * AFTER the composite, which is a change to sdf-layer.ts's pass structure,
   * not a material flag.
   */
  emissive?: [number, number, number];
  emissiveIntensity?: number;
}> = {
  iron: { metalness: 0.72, roughness: 0.16, envIntensity: 1.15 },
  brass: { metalness: 0.78, roughness: 0.22, envIntensity: 1.25 },
  // Not metal, but not matte either — oiled leather catches a broad sheen.
  leather: { metalness: 0.05, roughness: 0.48, envIntensity: 0.55 },
  // Sunglass lens. The lowest roughness and the highest env intensity in the
  // kit, because a lens is almost entirely what it reflects — its near-black
  // base colour contributes nearly nothing. Metalness stays moderate: a real
  // lens is dielectric, and pushing it metallic kills the dark body of the
  // glass and leaves only a chrome smear.
  // Solid, not smoked. An emissive tint to fake the eyes glowing through was
  // tried and rejected on this character — it reads as a lit visor, which is a
  // different and much less goblin note. See the emissive field's docstring for
  // why real transparency is not a material flag here.
  glass: { metalness: 0.35, roughness: 0.04, envIntensity: 2.0 },

  // ---- clown ----
  // "Everything in this game is either shiny or fleshy or some combination."
  // These are all dielectric — cloth and painted rubber, not metal — so the
  // sheen comes from LOW ROUGHNESS and a strong env, not from metalness.
  // Pushing metalness on a coloured material eats its albedo and leaves a
  // tinted mirror, which is how the goblin's first brass read.
  nose:    { metalness: 0.10, roughness: 0.08, envIntensity: 2.2 },
  red:     { metalness: 0.08, roughness: 0.14, envIntensity: 1.7 },
  royal:   { metalness: 0.06, roughness: 0.26, envIntensity: 1.1 },
  blue:    { metalness: 0.06, roughness: 0.26, envIntensity: 1.1 },
  pink:    { metalness: 0.06, roughness: 0.28, envIntensity: 1.0 },
  purple:  { metalness: 0.06, roughness: 0.24, envIntensity: 1.1 },
  yellow:  { metalness: 0.06, roughness: 0.24, envIntensity: 1.1 },
  grey:    { metalness: 0.10, roughness: 0.28, envIntensity: 1.1 },
  gold:    { metalness: 0.70, roughness: 0.22, envIntensity: 1.3 },

  // ---- soldier ----
  // SHINY METAL GREY, the goblin's iron exactly (owner, 2026-09-05). This
  // shipped as a dull worn plate (0.45 / 0.60 / 0.25) and the owner asked for
  // the goblin's look instead, so it reuses `iron`'s numbers verbatim rather
  // than a fresh approximation -- the two characters' plate should read as the
  // same material under the same key, and independently-picked values drift.
  //
  // NOTE what this overrides: the dull version's weak env was chosen because
  // "in the key's shadow the diffuse term dies and any stronger env turns the
  // plate into pale-blue fresnel sheen". That risk was real for a TEAL albedo;
  // a neutral grey has no hue to go blue. Judge the back views anyway -- that
  // is where it showed.
  plate:   { metalness: 0.72, roughness: 0.16, envIntensity: 1.15 },
  webbing: { metalness: 0.05, roughness: 0.70, envIntensity: 0.25 },
  // The goblin's worn, rusted plate (owner, 2026-10-02): BETWEEN the shiny iron above (0.72 / 0.16 / 1.15) and the
  // dull soldier plate in the warning at the top of this table's history (0.45 / 0.60 / 0.25). Rusty steel is rougher
  // than polished, but the owner's rule is that nothing in Blud is dead matte, and a strong env on a rust-orange
  // albedo turns the shadow side pale blue. Starting values, tuned in the turntable: see goblin-armour notes.md.
  rustplate: { metalness: 0.55, roughness: 0.38, envIntensity: 0.70 },

  // ---- juggernaut (juggernaut-kit.wam) ----
  // The power-armour helmet's two round eye lenses: `glass`'s sheen plus a
  // DIM red self-glow (spec: "a dim glow behind them"). The goblin's glass
  // rejected an emissive because a lit visor was the wrong note for HIM; a
  // sealed helmet with lit eyes is exactly the note for a tank. The body under
  // it has no light to show through (see the emissive docstring), so the
  // lens carries it. Plate, iron and brass reuse the entries above.
  lens: { metalness: 0.35, roughness: 0.05, envIntensity: 1.6, emissive: [0.9, 0.06, 0.03], emissiveIntensity: 0.9 },

  // --- mouse kit (mouse-kit.wam): cotton and vinyl, not metal. These
  // entries exist mostly for the ENV MAP — without one, a rough dielectric's
  // shadow side falls to near-black under the lab's single key, and the
  // royal-blue shorts rendered as black from every unlit angle (the tee
  // survives on its saturated red; the blue has no such margin).
  tee:    { metalness: 0.0, roughness: 0.80, envIntensity: 0.50 },
  shorts: { metalness: 0.0, roughness: 0.80, envIntensity: 0.50 },
  // The oversized shoes are smooth vinyl — a broad sheen, like the leather.
  shoe:   { metalness: 0.0, roughness: 0.50, envIntensity: 0.65 },
  // Shades and brow slabs share one near-black material; the lens argument
  // from `glass` above applies, dialed down — enough sheen to read as
  // plastic, not enough to chrome over.
  black:  { metalness: 0.25, roughness: 0.12, envIntensity: 1.60 },

  // --- ogre kit (ogre-kit.wam): coarse cloth and boot hide. Both are DARK
  // albedos, and under LOOK_DEFAULT's roughness 0.35 / env 0.9 the room
  // reflection outweighed the albedo — the breeches and boots rendered as
  // brushed silver in the lab (2026-09-22). Cloth is nearly matte with a weak
  // env; boot hide keeps a dull sheen. The belt, kilt and bracers reuse the
  // goblin's `leather` look above.
  cloth: { metalness: 0.0, roughness: 0.92, envIntensity: 0.22 },
  boot:  { metalness: 0.0, roughness: 0.62, envIntensity: 0.35 },

  // --- bride kit (bride-kit.wam): her chains are steel links, so they take
  // `iron`'s numbers. Unlisted, they fell to LOOK_DEFAULT's near-dielectric
  // sheen and read as grey cord. (Her `boot` is cream suede and shares the
  // ogre's dull-sheen `boot` entry above; her `plate` is breakable armour and
  // gets loadKit's own duller look.)
  chain: { metalness: 0.72, roughness: 0.16, envIntensity: 1.15 },

  // SHARED BY BOTH KITS, so it is listed once. The clown's pom-poms and mitts
  // and the mouse's shoe highlight are both plain white cloth; this table is
  // keyed by material NAME across every kit, not per character, so a name
  // reused by two kits gets one look. Worth remembering before adding a
  // generic name like "red" or "white" to a third kit.
  white:  { metalness: 0.03, roughness: 0.38, envIntensity: 0.80 },

  // The warbull's machinery (warbull-kit.wam). CHROME is the one material
  // meant to read as polished metal against wet flesh, so it goes further
  // than iron/plate: more metallic, tighter, a brighter reflection. Still
  // under 1 for the reason above (the form must survive in shadow).
  chrome: { metalness: 0.88, roughness: 0.10, envIntensity: 1.70 },
  // Rubber-sheathed conduit: a soft sheen, not metal.
  cable:  { metalness: 0.05, roughness: 0.34, envIntensity: 0.60 },
  // The warbull's red cable wrap and calf cables: glossy sheathing, the
  // plate's loudest colour, so a tight hot highlight on each strand.
  wire:   { metalness: 0.15, roughness: 0.16, envIntensity: 1.20 },
  // Status LEDs and the reactor core glow in their own right. These are
  // the AUTHORED intensities; glow() scales them per frame from
  // status-lights.ts (heartbeat, strobe, drop-outs), and 1 is this look.
  led:  { metalness: 0.10, roughness: 0.20, envIntensity: 0.80, emissive: [1.0, 0.12, 0.05], emissiveIntensity: 1.4 },
  core: { metalness: 0.10, roughness: 0.15, envIntensity: 1.00, emissive: [1.0, 0.62, 0.18], emissiveIntensity: 1.6 },

  // The cinematic goblin's TEETH (goblin expressions Task 14; sculpted in Blender since Task 17, assets-source/goblin-teeth/,
  // merged into goblin-cinematic-kit.gltf by scripts/merge-kit-teeth.mjs). Their albedo is the primitive's COLOR_0 (warm dirty
  // ivory, stained toward the gum; three's GLTFLoader turns vertexColors on, the material's base colour is white). Dielectric,
  // a mild gloss (enamel is wet and smooth, but a tight hot highlight on eleven small teeth reads as a row of beads) and a
  // modest env so the shadow side inside the mouth does not fall to black. The env is also the brightness knob: 0.9 lifts the
  // grin's teeth from luma ~158 to ~191 (and toward a pale plastic sheen); 0.55 keeps the beige the owner preferred. No glow:
  // the SDF teeth needed one inside the cavity's AO, polygons are lit by the scene's key directly.
  tooth: { metalness: 0.0, roughness: 0.38, envIntensity: 0.55 },
  // The goblin's bony hands (scripts/merge-kit-hands.ts): polygon skin standing in for SDF flesh at the wrist, so it
  // should read as the same skin, not as a glove. NOT dressed from this table: loadKit swaps in the FPV arm's own skin
  // material (game-arms.ts makeSkinMaterial: the generated mottle albedo, wart normal and pit roughness maps), and only
  // this entry's env survives. The env is the saturation knob: at 0.45 the room's grey environment washed a flat green
  // to (127,134,96) beside the SDF wrist's (162,180,79) (turntable frame-00, 2026-10-24).
  goblinskin: { metalness: 0.0, roughness: 1.0, envIntensity: 0.12 },
  // Its claw tips: old horn, glossier than the skin (model_goblin_arm.py's Claw). Colour is the vertex colour.
  goblinclaw: { metalness: 0.0, roughness: 0.28, envIntensity: 0.45 },
  // The zombie's grabber hands (assets-source/zombie-kit/make_hands.py). `zombieskin` is FLESH: the game redraws it with
  // the flesh shader's lighting in the zombie's own flesh (kit-flesh.ts); this entry is only the lab's fallback look,
  // dielectric and wet like the henenlotter latex. `zombienail`: yellowed, cracked horn.
  zombieskin: { metalness: 0.0, roughness: 0.38, envIntensity: 0.35 },
  zombienail: { metalness: 0.0, roughness: 0.30, envIntensity: 0.45 },
  // The imps' clawed hands (assets-source/imp-kit/clawed_hand.py): FLESH, redrawn in the wearer's own hide (kit-flesh.ts),
  // its vertex colours a tint on that hide. This entry is the lab's fallback.
  clawskin: { metalness: 0.0, roughness: 0.55, envIntensity: 0.30 },

  // The twinhead's metal skull (assets-source/twinhead-kit/): the dark backs of its empty eye socket and nasal
  // cavity. A HOLE must not shine: any sheen on these spheres read as a pair of black eyeballs in the sockets (Blender
  // preview, 2026-10-21). Fully rough, almost no env, near-black albedo.
  void: { metalness: 0.0, roughness: 1.0, envIntensity: 0.05 },
  // The twinhead's demon skull: gunmetal whose DEPTH is its baked vertex colours (ambient occlusion times the
  // reference texture's own crevice darkness, assets-source/twinhead-kit/). Under `plate`'s look (env 1.15, rough
  // 0.16) the room reflection lit the sockets as brightly as the brow and the whole head read as one flat grey
  // (owner, 2026-10-21); a rougher, dimmer reflection lets the cavities stay dark.
  skullmetal: { metalness: 0.62, roughness: 0.34, envIntensity: 0.55 },
  // Its two eyes: HOT, not a tint. There is no bloom in this renderer, so a glow reads only when the emissive is
  // far above the lit surface round it; at led's 1.4 they read as "just pale red" (owner, 2026-10-21). The light they
  // throw onto the skull is GLOW_FROM_ATTRIBUTE below, baked, because a real light per enemy is not affordable here
  // (adding a light re-keys the LightsNode and rebuilds every pipeline; game-dynamic-light.ts's rule).
  eyeglow: { metalness: 0.0, roughness: 0.5, envIntensity: 0.2, emissive: [1.0, 0.10, 0.03], emissiveIntensity: 7.0 },

  // The teratoma's horns, crown spurs and talons (assets-source/teratoma-kit/): keratin, not metal. The near-black
  // to dull-brown ramp is the vertex colours (baked AO times a root-to-tip tint); a soft sheen so the horns' growth
  // rings catch the key, and a low env so their shadow side stays dark against the pink flesh.
  horn: { metalness: 0.0, roughness: 0.42, envIntensity: 0.45 },
  // Its one great eye: wet (tight highlight, a little env), its albedo the vertex colours (yellow iris, black slit,
  // bloodshot sclera). The burn is GLOW_FROM_ATTRIBUTE below, so it is per vertex: the iris glows, the slit is dead.
  cacoeye: { metalness: 0.0, roughness: 0.12, envIntensity: 0.6 },
  // The hover keel's vents: hot yellow-orange cores, eyeglow's recipe in the eye's colour.
  ventglow: { metalness: 0.0, roughness: 0.5, envIntensity: 0.2, emissive: [1.0, 0.45, 0.04], emissiveIntensity: 6.0 },
  // The kiln's belly fire, a hand's breadth across: ventglow's yellow clips to cream over an area that size.
  forgeglow: { metalness: 0.0, roughness: 0.6, envIntensity: 0.1, emissive: [1.0, 0.17, 0.012], emissiveIntensity: 3.6 },
  // Its feed hoses: corrugated dull-red rubber, wet enough to catch the key along each ring.
  hose: { metalness: 0.0, roughness: 0.30, envIntensity: 0.55 },
  // The imp's (assets-source/imp-kit/): its socket fists, ocular plate and chest spreader are skullmetal, and its hand
  // and foot talons keratin, under their own names so each can burn orange from the fire it holds
  // (GLOW_FROM_ATTRIBUTE below). Same looks as skullmetal and horn.
  impmetal: { metalness: 0.62, roughness: 0.34, envIntensity: 0.55 },
  impclaw: { metalness: 0.0, roughness: 0.42, envIntensity: 0.45 },
  // The homunculus's skull (assets-source/homunculus-kit/): scorched bone with the demon skull's metal still in it. Duller than
  // skullmetal, so the heat in its cracks and sockets (GLOW_FROM_ATTRIBUTE) is the brightest thing on it.
  cinderbone: { metalness: 0.2, roughness: 0.5, envIntensity: 0.35 },
  // The tallow's (assets-source/tallow-kit/): torn, clotted meat and blood where the metal goes into him (round the
  // cannon breeches, the boiler, the ports and the mask). Its albedo is the vertex colours (dark clot to fresh red);
  // wet, so a tight highlight and a little env, and no metal.
  gore: { metalness: 0.0, roughness: 0.20, envIntensity: 0.60 },
};

/**
 * BAKED GLOW: materials whose emission is a per-vertex `_glow` attribute (0..1, scripts/blender-kit.ts) times a
 * colour and gain: the light a glowing part throws on its neighbours, baked in Blender (falloff from the source,
 * facing and occlusion), so the twinhead's eye sockets fill with red and it spills onto the brow and cheekbones.
 * Such a material is rebuilt as a MeshStandardNodeMaterial so its emissive can read the attribute.
 */
const GLOW_FROM_ATTRIBUTE: Record<string, { color: [number, number, number]; gain: number }> = {
  // Redder and less flat than the first pass (owner: "pale red"; then the sockets read as an even orange): the
  // colour is nearly pure red so tone mapping does not push it to orange, and the bake's falloff is steep.
  skullmetal: { color: [1.0, 0.045, 0.015], gain: 2.0 },
  // The teratoma's eye burns yellow from its own `_glow` (1 round the slit, falling toward the iris's edge, a faint
  // 0.25 bleed onto the sclera, 0 in the pupil). Hot enough to read without bloom, the twinhead's lesson.
  // A deep yolk-orange, not the first pass's pale [1, 0.72, 0.06] x 3, which tone-mapped to cream.
  cacoeye: { color: [1.0, 0.50, 0.02], gain: 2.2 },
  // The imp's fire: the coal in each hand socket, the furnace in its chest and the embers in its eye sockets light the
  // metal and talons round them a fire orange, a touch redder than ventglow's core so the source stays the hottest.
  impmetal: { color: [1.0, 0.32, 0.03], gain: 2.4 },
  impclaw: { color: [1.0, 0.32, 0.03], gain: 2.0 },
  cinderbone: { color: [1.0, 0.27, 0.025], gain: 3.2 },
};

/** The glow node of a GLOW_FROM_ATTRIBUTE material: ONE per name, shared by every body that wears it. three keys a
 *  material's shader build by its nodes' ids, so a node made per body made every imp build its three kit materials
 *  again the first time it was seen (~50 ms a body, for a shader already compiled). */
const glowNodes = new Map<string, NonNullable<THREE.MeshStandardNodeMaterial['emissiveNode']>>();
export function kitGlowNode(name: string): NonNullable<THREE.MeshStandardNodeMaterial['emissiveNode']> {
  let node = glowNodes.get(name);
  if (!node) {
    const { color, gain } = GLOW_FROM_ATTRIBUTE[name]!;
    glowNodes.set(name, node = vec3(...color).mul(attribute('_glow', 'float')).mul(gain));
  }
  return node;
}

/** Materials glow() drives, by WAM material name. The juggernaut's `lens`
 *  is deliberately not one of them: it stays the steady look it shipped with. */
const PULSED = ['led', 'core'] as const;

/**
 * Anything not named above still gets an environment and a modest sheen.
 *
 * It used to get NOTHING — the apply below was gated on `if (look)`, so an
 * unlisted material kept three's default `roughness: 1, metalness: 0` and no
 * envMap, which is fully matte. Every material in the clown kit was unlisted,
 * which is the whole reason that character read as flat poster paint. A kit
 * should not have to enumerate itself to look like it belongs in the scene.
 */
/**
 * Linear multiplier on the bony hands' skin map (LOOK.goblinskin). The map is the FPV arm's albedo, toned for the gun's
 * close, bright view (goblin-skin.ts fpvTone: exposure 0.72, red x0.80, blue x1.08, so darker and greener). Beside the
 * marched goblin's wrist it read dark blue-green, (59,72,40) against the wrist's (162,180,79) (turntable frame-00,
 * 2026-10-24), so third person undoes that tone and lifts it to the SDF flesh's level, more in red than blue to get
 * the palette's yellow-green back. Tuned by measuring the same frame, not derived.
 */
export const GOBLIN_KIT_SKIN_TINT: readonly [number, number, number] = [5.6, 5.0, 2.7];

const LOOK_DEFAULT = { metalness: 0.05, roughness: 0.35, envIntensity: 0.9 };

/** A kit whose body is gone (KitOverlay.burst). Its pieces, and any shed earlier, until its holder disposes the kit. */
export interface KitWreck {
  /** True while anything still moves. */
  step(dt: number, ground: DebrisGround | null): boolean;
  report(): KitBurstPieceReport[];
  /** Index entries still drawn: what the wreck costs to keep (kit-remains.ts's cap). */
  readonly indexCount: number;
}

export interface KitOverlay {
  /** False until the first pose: the kit stands in its bind pose at the world origin until then, and is not drawn. */
  readonly posed: boolean;
  /** Add to the scene on the DEFAULT layer. Parent of the loaded glTF scene. */
  object: THREE.Object3D;
  /** Detached pieces remain in world space when the attached kit is hidden. */
  debris: THREE.Group;
  /** Bone nodes from the .wam skeleton, by name — the seam a future rig bind
   *  will drive. Exposed now so the shape of that work is visible, and so a
   *  render can be sanity-checked against the .blob skeleton by name. */
  bones: Map<string, THREE.Bone>;
  /**
   * Pose the skinned kit from the rig's bone frames (rig-frames.ts). A
   * frame is WORLD position + rotation for a blob bone; the matching bone
   * node's matrixWorld is written directly. Bone nodes with no frame (the
   * .wam's extra `hips` under `pelvis`, and anything a kit adds) take their
   * parent's world matrix composed with their own bind-local matrix.
   *
   * At rest every frame is (bind head, identity) and the result is exactly
   * the static placement this overlay had before it could move.
   */
  pose(frames: ReadonlyMap<string, { pos: Vec3; quat: readonly number[] }>, damage?: {
    body: BuildResult; wounds: readonly Wound[]; bodyYaw: number; dt: number; armor?: KitArmorInput | null;
    /** SECTOR levels (plan 3b): what shed pieces land on, and where they start (kit-damage.ts update). */
    ground?: DebrisGround | null; seat?: DebrisSeat | null;
  }): KitDamageEvent[];
  resetDamage(): void;
  /** The body has gibbed: the kit comes apart where it was last posed (kit-burst.ts) and is stepped by whoever holds the
   *  result from now on. pose() must not be called again. Null for a kit never posed (it would fly from the origin). */
  burst(launch: (key: string, centre: Vec3) => Vec3, rolls: (key: string) => readonly [number, number, number],
    seat?: DebrisSeat | null): KitWreck | null;
  /** The shed pieces (kit-damage.ts dropped; empty for an unbreakable kit) — the debris seam. */
  dropped(): { x: number; z: number; minY: number; resting: boolean }[];
  /** Scale the PULSED materials' emissive intensity from their authored
   *  look (status-lights.ts output; 1 = authored). coreRgb recolours the
   *  core (amber, red when enraged). No-op on a kit without them. */
  glow(levels: { led: number; core: number; coreRgb?: readonly [number, number, number] }): void;
  dispose(): void;
}

/**
 * A kit BORROWED for one part (emergence in the Flat, plan Task 4b: goblin-cinematic-home wears only the TEETH of the 1.30 m
 * goblin-cinematic-kit.gltf, on his 1.70 m body). Absent fields: the whole kit at its own size, as before.
 */
export interface KitLoadOpts {
  /** Keep only the meshes whose material is named here (one glTF primitive = one three mesh = one material); the rest are dropped
   *  at load, before anything is looked up or bound. */
  only?: readonly string[];
  /** The body is this many times the size the kit was built for: every bone frame is composed with this uniform scale, which scales
   *  each vertex's offset from its bone's head (skinning: frame * inverseBind * v = pos + scale * q * (v - bindHead)). The bone
   *  positions come from the rig, so they are the body's already. 1 = the kit's own size. */
  scale?: number;
}

/**
 * ONE PARSE PER KIT, SHARED GEOMETRY (owner, 2026-10-26: "each zombie shares the same mesh"). A kit used to be loaded
 * and parsed per ACTOR, so twenty zombies held twenty copies of the same hand geometry and built twenty room
 * environments. Now the parsed glTF is cached per URL and each actor gets a skeleton CLONE of it (SkeletonUtils: its
 * own bones and skinned meshes, the SAME geometry and textures) with its OWN material clones -- per-actor material
 * state is real (glow() pulses each actor's LEDs; the breakable path swaps geometry per actor, kit-damage.ts) and a
 * cloned material shares the original's shader. Everything in a cached source is SHARED: no per-actor dispose frees it.
 */
const KIT_SOURCES = new Map<string, Promise<GLTF>>();
const SHARED = new WeakSet<object>();
function loadKitSource(url: string): Promise<GLTF> {
  let p = KIT_SOURCES.get(url);
  if (!p) {
    p = new GLTFLoader().loadAsync(url).then((g) => {
      g.scene.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        SHARED.add(mesh.geometry);
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const map = (m as THREE.MeshStandardMaterial).map;
          if (map) SHARED.add(map);
        }
      });
      return g;
    });
    p.catch(() => KIT_SOURCES.delete(url));   // a failed load may be retried
    KIT_SOURCES.set(url, p);
  }
  return p;
}
/** True for geometry or a texture that belongs to a cached kit source (shared by every actor wearing that kit). */
export const isSharedKitResource = (o: object): boolean => SHARED.has(o);

/** Drops (and disposes) every mesh under `root` whose material is not named in `only`. Pure scene-graph work: no renderer.
 *  Geometry and textures shared with a cached kit source are only dropped, never disposed (isSharedKitResource). */
export function keepKitMaterials(root: THREE.Object3D, only: readonly string[]): void {
  const keep = new Set(only);
  const drop: THREE.Mesh[] = [];
  const keptMaps = new Set<THREE.Texture>();
  root.traverse(o => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (mats.some(m => keep.has(m.name))) {
      for (const m of mats) { const map = (m as THREE.MeshStandardMaterial).map; if (map) keptMaps.add(map); }
    } else drop.push(mesh);
  });
  for (const mesh of drop) {
    mesh.removeFromParent();
    if (!SHARED.has(mesh.geometry)) mesh.geometry.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const map = (m as THREE.MeshStandardMaterial).map;
      if (map && !keptMaps.has(map) && !SHARED.has(map)) map.dispose();
      m.dispose();
    }
  }
}

/** A kit's bones, readied to be posed by absolute world matrices (bindKitBones; poseKitBones). */
export interface KitBones {
  /** Parent before child (traverse order). */
  ordered: THREE.Bone[];
  /** Each bone's BIND-local matrix (translation only in a WAM export), for the bones the rig has no frame for. */
  bindLocal: Map<THREE.Bone, THREE.Matrix4>;
  /** By three's sanitised node name (kitBoneKey). */
  byKey: Map<string, THREE.Bone>;
}

/**
 * Bones are driven by absolute world matrices, so three's own hierarchy update must not overwrite them. Captures each bone's
 * BIND-local matrix first (translation only in a WAM export) for the no-frame fallback.
 */
export function bindKitBones(root: THREE.Object3D): KitBones {
  const bindLocal = new Map<THREE.Bone, THREE.Matrix4>();
  const ordered: THREE.Bone[] = [];
  root.traverse(o => {
    if (!(o as THREE.Bone).isBone) return;
    const b = o as THREE.Bone;
    b.updateMatrix();
    bindLocal.set(b, b.matrix.clone());
    b.matrixAutoUpdate = false;
    b.matrixWorldAutoUpdate = false;
    ordered.push(b); // traverse is parent-before-child
  });
  // GLTFLoader sanitises node names (`clavicle.l` -> `claviclel`), so frames
  // keyed by blob bone name are matched through kitBoneKey, never by b.name.
  const byKey = new Map<string, THREE.Bone>();
  for (const b of ordered) byKey.set(b.name, b);
  return { ordered, bindLocal, byKey };
}

const _pos = new THREE.Vector3(), _q = new THREE.Quaternion(), _one = new THREE.Vector3(1, 1, 1), _scl = new THREE.Vector3();
const _frameFor = new Map<THREE.Bone, { pos: Vec3; quat: readonly number[] }>();

/**
 * Writes every bone's matrixWorld from the rig's frames (KitOverlay.pose's doc): a bone with a frame is (frame.pos, frame.quat,
 * `scale`); a bone without takes its parent's world matrix composed with its own bind-local matrix (so its bind offset is scaled
 * with the parent's). `scale` 1 is the unscaled kit, composed exactly as before KitLoadOpts existed.
 */
export function poseKitBones(bones: KitBones, frames: ReadonlyMap<string, { pos: Vec3; quat: readonly number[] }>, scale = 1): void {
  _frameFor.clear();
  for (const [name, f] of frames) {
    const b = bones.byKey.get(kitBoneKey(name));
    if (b) _frameFor.set(b, f);
  }
  const s = scale === 1 ? _one : _scl.set(scale, scale, scale);
  for (const b of bones.ordered) {
    const f = _frameFor.get(b);
    if (f) {
      _pos.set(f.pos[0], f.pos[1], f.pos[2]);
      _q.set(f.quat[0]!, f.quat[1]!, f.quat[2]!, f.quat[3]!);
      b.matrixWorld.compose(_pos, _q, s);
    } else {
      const parentWorld = (b.parent as THREE.Object3D | null)?.matrixWorld;
      if (parentWorld) b.matrixWorld.multiplyMatrices(parentWorld, bones.bindLocal.get(b)!);
    }
  }
  _frameFor.clear();
}

/**
 * ONE specular environment per renderer for EVERY kit (teratoma first-sight hitch, 2026-10-28). Each kit used to make its
 * own PMREM of the same RoomEnvironment, and setMaterialEnvironment puts the texture's identity in the builder key, so
 * every kit INSTANCE built its own node materials: two teratomas in view = every kit material built twice (~40 ms of CPU
 * each). One shared texture, identical content, lets every instance of a kit share one build. It is never disposed (a
 * kit's dispose leaves it): a retired kit can no longer pull the map out from under a survivor, which is the hazard
 * material-environment.ts guards against.
 */
const kitEnvironments = new WeakMap<THREE.WebGPURenderer, THREE.Texture>();
/** The renderer's one kit environment; held props (held-prop.ts) wear it too, for the same reason. */
export function kitEnvironment(renderer: THREE.WebGPURenderer): THREE.Texture {
  let env = kitEnvironments.get(renderer);
  if (!env) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    env = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    kitEnvironments.set(renderer, env);
  }
  return env;
}

/**
 * Loads a WAM-compiled glTF and returns it ready to place.
 *
 * The .gltf is self-contained — WAM base64s both the buffer and the texture
 * atlas into the JSON — so there is one request and no sidecar files to keep
 * in step with it.
 *
 * Deliberately NOT hash-pinned, unlike dynamite-prop.ts. That prop's
 * dimensions are a contract (six hand poses were authored against the exact
 * geometry, and seating a differently-sized proxy in an authored grip is
 * forbidden by its spec). A kit has no such contract: nothing is gripping it,
 * and it is regenerated from the .wam whenever the art changes.
 */
export async function loadKit(
  url: string, renderer: THREE.WebGPURenderer, root: Vec3 = [0, 0, 0],
  breakable: false | 'sheds' | 'armour' = false, opts: KitLoadOpts = {},
): Promise<KitOverlay> {
  const source = await loadKitSource(url);
  // This actor's kit: its own skeleton and skinned meshes over the SHARED geometry, and its own materials.
  const gltf = { scene: cloneSkinned(source.scene) as THREE.Group };
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(m => m.clone()) : mesh.material.clone();
  });
  if (opts.only) keepKitMaterials(gltf.scene, opts.only);
  const kitScale = opts.scale ?? 1;

  // A specular-only environment for the KIT ALONE, not `scene.environment`.
  //
  // The lab lights with one directional key and a dim ambient and has no
  // environment at all, which is fine for the flesh — that is a hand-written
  // shader with its own specular term — and fatal for PBR metal, which gets
  // its brightness almost entirely from what it reflects. Without this the
  // armour is black except for a single highlight dot.
  //
  // Assigned per-material rather than to the scene so the floor and the
  // reference cube, which are MeshStandardMaterial too, keep the look every
  // previous capture was judged against.
  // (A kit loaded with `only` has already lost its other meshes here: keepKitMaterials above.)
  const env = kitEnvironment(renderer);
  const object = new THREE.Group();
  object.add(gltf.scene);
  // Not drawn until the first pose: the bones are posed in world space, so until then the kit is a bind pose at the
  // world origin, which is where a Doom level starts the player. On the inner node: `object.visible` is the sight cull's.
  gltf.scene.visible = false;
  object.position.set(root[0], root[1], root[2]);

  const bones = new Map<string, THREE.Bone>();
  const skinned: THREE.SkinnedMesh[] = [];
  /** PULSED materials and their authored emissive intensity, for glow(). */
  const pulsed: { name: string; mat: THREE.MeshStandardMaterial; base: number }[] = [];
  gltf.scene.traverse(o => {
    if ((o as THREE.Bone).isBone) bones.set(o.name, o as THREE.Bone);
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh);
    // Both sides matter: a pauldron is a shell seen from outside AND from
    // under the arm, and a kilt authored with open caps has no back face at
    // all, so a single-sided material makes it vanish from half the turntable.
    const glowSpec = (o as THREE.Mesh).isMesh && !Array.isArray((o as THREE.Mesh).material)
      ? GLOW_FROM_ATTRIBUTE[((o as THREE.Mesh).material as THREE.Material).name] : undefined;
    if (glowSpec && (o as THREE.Mesh).geometry.getAttribute('_glow')) {
      const old = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const nm = new THREE.MeshStandardNodeMaterial();
      nm.name = old.name;
      nm.color.copy(old.color);
      nm.vertexColors = old.vertexColors;
      // A baked normal atlas (scripts/blender-kit.ts): GLTFLoader put it on the old material.
      if (old.normalMap) { nm.normalMap = old.normalMap; nm.normalScale.copy(old.normalScale); }
      nm.emissiveNode = kitGlowNode(old.name);
      (o as THREE.Mesh).material = nm;
      old.dispose();
    }
    // The bony hands' skin wears the FPV arm's material, so first and third person are one skin (see LOOK.goblinskin).
    const asMesh = o as THREE.Mesh;
    if (asMesh.isMesh && !Array.isArray(asMesh.material) && asMesh.material?.name === 'goblinskin') {
      const old = asMesh.material;
      const skin = makeSkinMaterial(env, 1);
      skin.name = 'goblinskin';
      skin.side = THREE.DoubleSide;
      skin.envMapIntensity = LOOK.goblinskin!.envIntensity;
      skin.color.setRGB(...GOBLIN_KIT_SKIN_TINT);
      asMesh.material = skin;
      old.dispose();
      return;
    }
    const m = (o as THREE.Mesh).material;
    for (const mat of Array.isArray(m) ? m : m ? [m] : []) {
      mat.side = THREE.DoubleSide;
      const std = mat as THREE.MeshStandardMaterial;
      const look = std.userData.salvagePlate
        ? { metalness: .43, roughness: .52, envIntensity: .56 }
        : breakable === 'armour' && mat.name === 'plate'
        ? { metalness: 0.70, roughness: 0.24, envIntensity: 0.90 }
        : LOOK[mat.name] ?? LOOK_DEFAULT;
      if (std.isMeshStandardMaterial || (std as unknown as { isMeshStandardNodeMaterial?: boolean }).isMeshStandardNodeMaterial) {
        // An authored metal/roughness atlas already includes the finish of
        // each surface, from bare steel to paint chips and leather.
        if (!std.userData.authoredPBR) {
          std.metalness = look.metalness;
          std.roughness = look.roughness;
        }
        setMaterialEnvironment(std, env);
        std.envMapIntensity = look.envIntensity;
        const em = (look as { emissive?: [number, number, number] }).emissive;
        if (em) {
          std.emissive.setRGB(...em);
          std.emissiveIntensity =
            (look as { emissiveIntensity?: number }).emissiveIntensity ?? 1;
        }
        if ((PULSED as readonly string[]).includes(mat.name)) pulsed.push({ name: mat.name, mat: std, base: std.emissiveIntensity });
        std.needsUpdate = true;
      }
    }
  });

  const kitBones = bindKitBones(gltf.scene);
  object.updateMatrixWorld(true);
  // Bind-pose pad per skinned mesh, then an initial sphere so three never
  // finds boundingSphere null and falls back to its per-vertex skinning.
  // A scaled kit's bone matrices scale every offset from a bone's origin by
  // kitScale, so its pad does too (kit-bounds.ts's bound assumes unit scale).
  const skinBounds = skinned.map(precomputeKitBounds);
  if (kitScale !== 1) for (const b of skinBounds) b.pad *= kitScale;
  skinned.forEach((mesh, i) => updateKitBounds(mesh, skinBounds[i]!));

  const damageView = breakable ? createKitDamage(object, breakable === 'armour') : null;
  const debris = damageView?.debris ?? new THREE.Group();
  // Distance twins of the opaque cloth for the march's occT bound (kit-occluder.ts). After createKitDamage, which
  // clones the geometry the twins must share. Drawn only by pass 1c, and only while it is on.
  const occluders = addKitOccluders(object);
  // A kit too big to split into islands on the gib frame has its split by bone worked out here instead (kit-burst.ts),
  // breakable or not: a sculpted kit's islands (the damage view's) burst in 15-33 ms on the gib frame, by bone in ~0.
  const kitIndexCount = skinned.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count), 0);
  const byBone = kitIndexCount > KIT_BURST.islandIndexLimit ? prepareKitBurst(skinned) : null;
  let posed = false;
  const pose: KitOverlay['pose'] = (frames, damage) => {
    posed = true;
    gltf.scene.visible = true;
    poseKitBones(kitBones, frames, kitScale);
    // Three caches the skinned bounds on first render. Our world-space bone
    // motion leaves the mesh transform stationary, so that cached sphere
    // stayed behind as the soldier walked away. Camera turns then culled his
    // entire kit. Refresh after posing to keep ordinary frustum culling valid
    // — from the posed bone origins (kit-bounds.ts), NOT computeBoundingSphere,
    // which CPU-skins every vertex (~75 ms/frame for the bride under load).
    skinned.forEach((mesh, i) => updateKitBounds(mesh, skinBounds[i]!));
    occluders.sync();
    return damage ? damageView?.update(damage.body, damage.wounds, damage.bodyYaw, damage.dt, damage.armor,
      damage.ground, damage.seat) ?? [] : [];
  };

  return {
    object,
    debris,
    bones,
    get posed() { return posed; },
    pose,
    resetDamage() { damageView?.reset(); object.visible = true; },
    dropped: () => damageView?.dropped() ?? [],
    burst(launch, rolls, seat) {
      if (!posed) return null;
      // The twins bound the march over a body that is no longer there.
      occluders.dispose();
      object.visible = true; // the sight cull's, while there was a body to cull
      const drawn = skinned.filter(m => m.visible);
      const indexCount = drawn.reduce((n, m) => n + (m.geometry.index?.count ?? m.geometry.getAttribute('position').count), 0);
      // By bone, the shed pieces stay gone: the split draws (and tears) only the index the damage view left.
      const islands = byBone ? null : damageView?.livePieces()
        ?? (indexCount <= KIT_BURST.islandIndexLimit ? drawn.flatMap(piecesOf) : null);
      const pieces = createKitBurst({ meshes: skinned, islands, byBone, launch, rolls, seat });
      return {
        step(dt, ground) {
          damageView?.stepDrops(dt, ground);
          return pieces.step(dt, ground ?? PLANE_GROUND) || (damageView?.dropped().some(d => !d.resting) ?? false);
        },
        report: () => pieces.report(),
        indexCount,
      };
    },
    glow(levels) {
      for (const p of pulsed) {
        p.mat.emissiveIntensity = p.base * (p.name === 'led' ? levels.led : levels.core);
        if (p.name === 'core' && levels.coreRgb) p.mat.emissive.setRGB(...levels.coreRgb);
      }
    },
    dispose() {
      damageView?.dispose();
      occluders.dispose(); // before the traverse below: the twins share one material across kits
      debris.removeFromParent();
      // NOT the environment (the renderer's one kit environment, kitEnvironment, shared by every kit), nor geometry
      // still shared with the cached source (every actor wearing this kit holds it).
      object.traverse(o => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry && !SHARED.has(mesh.geometry)) mesh.geometry.dispose();
        const m = mesh.material;
        for (const mat of Array.isArray(m) ? m : m ? [m] : []) mat.dispose();
      });
    },
  };
}
