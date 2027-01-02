// src/lab/sdf-zombie/wall-class.ts
//
// What a level surface is made of, renderer-free, for what a round knocks out of it (wall-debris.ts). Sector levels are
// read from the kind their meshes carry (webgpu/sector-materials.ts), art levels from their materials' names. Anything
// not listed is stone: room levels, and a new material until it is added here (wall-class.test.ts lists those missing).

export type WallClass = 'stone' | 'metal' | 'wood' | 'soft';
type Rgb = readonly [number, number, number];
/** `chunk` and `dust` are linear albedos. */
export interface Wall { readonly kind: WallClass; readonly chunk: Rgb; readonly dust: Rgb }

const BASE: Record<WallClass, Wall> = {
  stone: { kind: 'stone', chunk: [0.155, 0.146, 0.134], dust: [0.2, 0.189, 0.175] },
  metal: { kind: 'metal', chunk: [0.13, 0.135, 0.145], dust: [0.1, 0.1, 0.105] },
  wood: { kind: 'wood', chunk: [0.2, 0.115, 0.055], dust: [0.17, 0.125, 0.085] },
  soft: { kind: 'soft', chunk: [0.13, 0.12, 0.11], dust: [0.16, 0.155, 0.145] },
};
/** The class, or the class with its own chunk colour; its dust then leans that way. */
const own = (kind: WallClass, chunk: Rgb): Wall => {
  const d = BASE[kind].dust;
  return { kind, chunk, dust: [(d[0] + chunk[0]) / 2, (d[1] + chunk[1]) / 2, (d[2] + chunk[2]) / 2] };
};
const { stone, metal, wood, soft } = BASE;
const PALE = own('stone', [0.3, 0.295, 0.28]), BONE = own('stone', [0.3, 0.27, 0.2]), DARK = own('stone', [0.06, 0.06, 0.066]);
const GLASS = own('metal', [0.22, 0.26, 0.27]), BRASS = own('metal', [0.24, 0.16, 0.06]), RUST = own('metal', [0.14, 0.07, 0.04]), ENAMEL = own('metal', [0.28, 0.28, 0.265]);
const DARK_WOOD = own('wood', [0.085, 0.048, 0.026]), FLESH = own('soft', [0.2, 0.05, 0.045]), EARTH = own('soft', [0.07, 0.048, 0.03]);
const PALE_CLOTH = own('soft', [0.28, 0.26, 0.22]), RED_CLOTH = own('soft', [0.16, 0.02, 0.03]), RUBBER = own('soft', [0.03, 0.03, 0.032]), LEAF = own('soft', [0.04, 0.09, 0.035]);

const PAINTED_STEEL = own('metal', [0.1, 0.13, 0.12]), MOSSY = own('stone', [0.13, 0.145, 0.1]), OLD_WOOD = own('wood', [0.13, 0.12, 0.075]), HIVE = own('soft', [0.17, 0.065, 0.05]);
const FROSTED = own('metal', [0.3, 0.33, 0.35]), PLASTIC = own('soft', [0.26, 0.28, 0.28]);

/** By sector surface kind. */
export const SECTOR_WALLS: Readonly<Record<string, Wall>> = {
  stoneWall: stone, stoneFloor: stone, stoneCeil: stone, concreteSlab: stone, floorTile: stone, flagstone: stone,
  rustBrick: own('stone', [0.17, 0.085, 0.055]), redRock: own('stone', [0.2, 0.06, 0.035]), marble: PALE, marbleFace: PALE,
  fireWall: own('stone', [0.12, 0.05, 0.03]), fireBlue: DARK,
  techPanel: metal, metalSheet: metal, door: metal, slideDoor: metal, metalPlate: metal, lightPanel: metal,
  screenBank: GLASS, viewscreen: GLASS, fluorescent: GLASS, exitSign: metal,
  woodPlank: wood, fleshWall: FLESH,
  // painted rooms (webgpu/painted-surfaces.ts), by what each picture shows
  'paint-base-panel': PAINTED_STEEL, 'paint-base-rib': PAINTED_STEEL, 'paint-base-console': PAINTED_STEEL, 'paint-base-door': PAINTED_STEEL,
  'paint-base-floor': PAINTED_STEEL, 'paint-base-ceiling': PAINTED_STEEL,
  'paint-keep-rubble': MOSSY, 'paint-keep-block': MOSSY, 'paint-keep-floor': MOSSY, 'paint-keep-door': OLD_WOOD, 'paint-keep-ceiling': OLD_WOOD,
  'paint-hive-sinew': HIVE, 'paint-hive-rib': HIVE, 'paint-hive-floor': HIVE, 'paint-hive-ceiling': HIVE,
  'paint-ward-tile': PALE, 'paint-ward-plaster': PALE, 'paint-ward-floor': PALE, 'paint-ward-ceiling': PALE,
  'paint-ward-door': ENAMEL, 'paint-ward-cabinet': OLD_WOOD, 'paint-ward-curtain': PALE_CLOTH,
  'paint-womb-wall': FLESH, 'paint-womb-cord': FLESH, 'paint-womb-floor': FLESH, 'paint-womb-ceiling': FLESH,
  'paint-gut-lining': FLESH, 'paint-gut-membrane': FLESH, 'paint-gut-silt': EARTH,
  'paint-hold-enamel': ENAMEL, 'paint-hold-door': ENAMEL, 'paint-hold-ceiling': ENAMEL, 'paint-hold-plate': metal, 'paint-hold-crate': metal,
  'paint-hold-smear': FROSTED, 'paint-hold-pipes': FROSTED, 'paint-hold-melt': RUST, 'paint-hold-sheet': PLASTIC, 'paint-hold-floor': RUBBER,
};
/** By art material name. */
export const ART_WALLS: Readonly<Record<string, Wall>> = {
  // night-train
  'train.pipe': metal, 'train.steel': metal, 'train.steel-scratched': metal, 'train.plate': metal, 'train.grate': metal,
  'train.rust': RUST, 'train.brass-old': BRASS, 'train.firebox': metal, 'train.beige': ENAMEL,
  'train.lamp': GLASS, 'train.mirror': GLASS, 'window:night': GLASS, 'train.led': GLASS,
  'train.crt-amber': GLASS, 'train.crt-cyan': GLASS, 'train.crt-green': GLASS, 'train.crt-dim': GLASS,
  'train.wood-worn': wood, 'train.party': wood, 'train.canvas': PALE_CLOTH, 'train.leather': own('soft', [0.08, 0.04, 0.025]),
  'train.wool': soft, 'train.rubber': RUBBER, 'train.egg': PALE_CLOTH, 'train.soot': DARK, 'train.coal': DARK,
  // the-wake
  'dress.stone': stone, 'dress.moss-stone': own('stone', [0.13, 0.15, 0.11]), 'dress.stone-dark': DARK, 'dress.manor-stone': stone,
  'dress.slate': DARK, 'dress.marble': PALE, 'dress.bone': BONE, 'dress.pit': DARK,
  'dress.iron': metal, 'dress.bronze': BRASS, 'dress.brass': BRASS,
  'dress.flame': GLASS, 'dress.dark-window': GLASS, 'dress.party-window': GLASS, 'dress.glow-green': GLASS, 'dress.glow-red': GLASS,
  'dress.wood': wood, 'dress.wood-dark': DARK_WOOD,
  'dress.hedge': LEAF, 'dress.dirt': EARTH, 'dress.lily': PALE_CLOTH, 'dress.rose': RED_CLOTH, 'dress.velvet': RED_CLOTH, 'dress.satin': PALE_CLOTH,
  // outdoor grounds, paths and edges, by surface tag (webgpu/outdoor-presets.ts)
  'ground:stone': stone, 'path:stone': stone, 'ground:flagstone': stone, 'path:flagstone': stone, 'ground:gravel': stone, 'path:gravel': stone,
  'ground:dirt': EARTH, 'path:dirt': EARTH, 'ground:grass': EARTH, 'path:grass': EARTH, 'edge:wall': stone, 'edge:fence': metal, 'edge:hedge': LEAF,
  // the flat
  flagstone: stone, mortar: stone, stone_dark: DARK, stone_e: stone, stone_eh: stone, stone_n: stone, stone_s: stone, stone_w: stone,
  stone_wh: stone, vault: stone, bath_floor: PALE, bath_tile: PALE, bone: BONE, wax: BONE,
  bronze: BRASS, chrome: ENAMEL, gunmetal: metal, iron: metal, enamel: ENAMEL, fridge: own('metal', [0.2, 0.28, 0.26]),
  bath_bulb: GLASS, bulb0: GLASS, bulb1: GLASS, bulb2: GLASS, bulb3: GLASS, cd: GLASS, darkglass: GLASS, flame: GLASS,
  mirror_glass: GLASS, screen: GLASS, view: GLASS,
  door_oak: wood, oak: DARK_WOOD, kotatsu_board: wood, lacquer: DARK_WOOD,
  books: PALE_CLOTH, duvet: PALE_CLOTH, futon: PALE_CLOTH, pillow: PALE_CLOTH, quilt: soft, tatami: own('soft', [0.2, 0.17, 0.09]), heri: RUBBER,
  lantern_paper: RED_CLOTH, bezel: RUBBER, gasket: RUBBER, flesh: FLESH, lips: FLESH, tongue: FLESH, giger_shell: BONE, mucus: PALE_CLOTH,
};

/** `sectorKind` wins: a sector mesh's material has no name of its own. */
export function wallOf(sectorKind: string | undefined, material: string): Wall {
  const pick = (t: Readonly<Record<string, Wall>>, k: string | undefined) => (k !== undefined && Object.hasOwn(t, k) ? t[k] : undefined);
  return pick(SECTOR_WALLS, sectorKind) ?? pick(ART_WALLS, material) ?? stone;
}
