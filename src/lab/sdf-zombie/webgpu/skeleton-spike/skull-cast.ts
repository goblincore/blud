// src/lab/sdf-zombie/webgpu/skeleton-spike/skull-cast.ts
//
// The cast's skulls: which humanoids draw the anatomical skull in place of their sculpted head bone, and how it is fitted to each.
//
// The registered humanoids can each draw the anatomical skull (HUMANOIDS). By default eight of them do (BALL_HEADS):
// the ones whose head bone was authored as a ball over a jaw ball, or a column of beads, 48 to 112 mm wide, for the
// SDF bone tubes and not as a skull. With the face shot away their sculpted "skull" is those balls. The other six
// have a skull-sized head bone and draw it, sculpted (sculpt-variant.ts): the zombie, soldier, juggernaut and chaingunner carved,
// and the two clowns under the second paint.
//
// "PROPERLY FILLED" is judged per character, by numbers and by looking (docs/dev-notes/2026-10-07-sculpt-skull-2/
// NOTES.md has the photographs and what still looks wrong). Each entry is the fit that was chosen and what it
// measures on the shipped asset and that character's flesh; skull-cast.test.ts makes the fit again and holds the
// numbers.
//
// A FEW CHARACTERS HAVE A SKULL ASSET OF THEIR OWN (OWN_SKULLS: the imp's demon skull), drawn through the same kit.
//
// Pure: names and numbers. The fit itself is skull-fit.ts; the kit that runs it is anatomical-skull.ts.
import type { SkullFitSpec } from './skull-fit';

/** The humanoids the anatomical skull can be fitted to. */
export const HUMANOIDS = [
  'zombie', 'soldier', 'cultist', 'cultist-cowled', 'bride', 'female', 'schoolgirl', 'schoolgirl-alt', 'schoolgirl-described',
  'clown', 'clown-alt', 'juggernaut', 'chaingunner', 'bonewalker',
] as const;

/** `value` and everything it holds, frozen: the table below is handed out by reference (a kit's plan answers with an
 *  entry's own spec), and nothing that reads it may change what the next reader gets. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) deepFreeze(inner);
    Object.freeze(value);
  }
  return value;
}

/** What a chosen fit measures on its character, at rest. Lengths in millimetres. */
export interface SkullFill {
  /** The skull's box as a share of the head it was fitted to, across and front to back (the head's skin as the
   *  fit measures it, through its deepest point: skull-fit.ts measureFlesh). */
  wide: number;
  deep: number;
  /** The least flesh over any vertex of the skull (the whole body's flesh). */
  cover: number;
  /** How far the orbits' centres stand above (+) or below (-) the painted eyes. */
  eyesOff: number;
  /** The furthest the fit's second stage moved a vertex to keep it under the flesh. */
  moved: number;
}

export interface BallHead {
  /** The fit. */
  spec: Readonly<SkullFitSpec>;
  /** The painted eyes' height on the face, in the face sheet's units (HeadFlesh.sheet), and where it was read. */
  paintedHs: number;
  eyes: string;
  /** What the fit measures (skull-cast.test.ts makes it again and holds these). */
  fill: Readonly<SkullFill>;
  /** Why a share under 0.8 is as far as this head goes, where one is. */
  short?: string;
  /** Why the orbits are held above the painted eyes, where they are. */
  raised?: string;
}

/** THE EIGHT that draw the anatomical skull by default, each with its fit.
 *
 *  Every one is `snug` (both stages of the fit to the flesh, 6 mm of flesh kept over every vertex), fitted to the
 *  head's SKIN (`skin`: its flesh without the painted prims, so a bob, a bun or a cap of hair modelled as ordinary
 *  prims is not head to the skull), with THE ORBITS HELD ON AN EYE LINE OF THE FACE (`eyeHs`), not on the one the
 *  named fit reads off the bone envelope: these heads' bones say nothing of where the face is (the female's reaches
 *  up into her bun, and her skull sat 47 mm high and dented her forehead; the cultists' ember eyes are 28 mm over
 *  their bone's line).
 *
 *  `paintedHs` is the painted eyes' height in the face sheet's own units: for a sheet, (the eyes' row in the image,
 *  from the bottom, - projCentreY) / projScaleY of the character's `sheet` block; for the cultists, whose eyes are
 *  prims, the ember prims' height. On five of the eight the orbits are held exactly there. THE THREE SCHOOLGIRLS'
 *  ARE NOT: theirs are a cartoon's faces, small and low on a tall head (the eyes 25 to 60 mm over the chin's
 *  bottom, under 200 mm of cranium), and a human skull has its orbits at mid height. Held on those eyes the skull is
 *  47 to 76 mm wide, a quarter to a half of the head; so each is held at the lowest line where it still fills 0.8
 *  of the skin head's width, and its orbits stand over the painted eyes by what `eyesOff` says. They still look
 *  wrong: teeth behind the painted eyes.
 *
 *  `tight` (3 mm kept) was not taken: it fills 3 to 6 points more and leaves the sculpted skulls' own thinnest cover
 *  over broad parts of these crania. */
export const BALL_HEADS: Readonly<Record<string, Readonly<BallHead>>> = deepFreeze({
  cultist: {
    spec: { fit: 'snug', skin: true, eyeHs: 0.018 }, paintedHs: 0.018,
    eyes: 'the ember prims in the hood (cultist.blob: at=0.50 on the skull bone)',
    fill: { wide: 0.85, deep: 0.78, cover: 6.2, eyesOff: -0.7, moved: 17.0 },
    short: 'under 0.8 front to back since the head was shortened under the fitted hood (2026-10-27): the embers now sit just over the head\'s centre, and held on them the skull is as deep as its 6 mm of cover at the brow and the back lets it be',
  },
  'cultist-cowled': {
    spec: { fit: 'snug', skin: true, eyeHs: -0.139 }, paintedHs: -0.139,
    eyes: 'the ember prims in the cowl (cultist-cowled.blob)',
    fill: { wide: 0.85, deep: 0.796, cover: 6.1, eyesOff: -0.8, moved: 16.8 },
    short: 'a hair under 0.8 front to back: the head is 236 mm deep under the cowl, and held on the eye line the skull is as deep as its 6 mm of cover at the brow and the back lets it be',
  },
  bride: {
    spec: { fit: 'snug', skin: true, eyeHs: -0.225 }, paintedHs: -0.225,
    eyes: 'bride-face.png: the blank eyes ringed by lashes, at v 0.610',
    fill: { wide: 0.90, deep: 0.90, cover: 6.5, eyesOff: -1.1, moved: 14.4 },
  },
  female: {
    spec: { fit: 'snug', skin: true, eyeHs: 0.111 }, paintedHs: 0.111,
    eyes: 'female-face.png: the eyes\' whites, at v 0.4755',
    fill: { wide: 0.82, deep: 0.83, cover: 6.1, eyesOff: -1.0, moved: 13.2 },
  },
  schoolgirl: {
    spec: { fit: 'snug', skin: true, eyeHs: -0.3 }, paintedHs: -0.959,
    eyes: 'schoolgirl-face.png: the eyes\' whites, at v 0.3774',
    fill: { wide: 0.85, deep: 0.83, cover: 6.3, eyesOff: 66.3, moved: 6.1 },
    raised: 'a cartoon face: the eyes are 25 mm over the chin\'s bottom; on them the skull is 47 mm wide',
  },
  'schoolgirl-alt': {
    spec: { fit: 'snug', skin: true, eyeHs: -0.3 }, paintedHs: -0.826,
    eyes: 'schoolgirl-alt-face.png (the schoolgirl\'s image): the eyes\' whites, at v 0.3774',
    fill: { wide: 0.83, deep: 0.82, cover: 6.1, eyesOff: 48.9, moved: 5.8 },
    raised: 'the schoolgirl\'s face on a head of her proportions',
  },
  'schoolgirl-described': {
    spec: { fit: 'snug', skin: true, eyeHs: -0.2 }, paintedHs: -0.438,
    eyes: 'schoolgirl-described-face.png (the schoolgirl\'s image): the eyes\' whites, at v 0.3774',
    fill: { wide: 0.81, deep: 0.75, cover: 6.3, eyesOff: 21.3, moved: 9.4 },
    raised: 'the schoolgirl\'s face, less low: on the eyes the skull is 76 mm wide, 0.56 of the head',
    short: 'held as low as 0.8 of the width allows, the skull is 0.75 of the head front to back',
  },
  bonewalker: {
    spec: { fit: 'snug', skin: true, eyeHs: 0.218 }, paintedHs: 0.218,
    eyes: 'bonewalker-face.png: the pale eyes, at v 0.6427',
    fill: { wide: 0.75, deep: 0.68, cover: 6.0, eyesOff: -0.9, moved: 13.6 },
    short: 'a narrow head with a muzzle, 122 mm wide and 198 mm deep, its eyes high under the horns: the skull is as wide as the temples let it be there, and a skull\'s proportions keep it from reaching down the muzzle',
  },
});

/** How `character`'s default skull is fitted; null for a character that draws its sculpted bone. */
export function ballHeadFit(character: string): Readonly<SkullFitSpec> | null {
  return Object.hasOwn(BALL_HEADS, character) ? BALL_HEADS[character]!.spec : null;
}

/** A SKULL ASSET: fourteen plates in one glTF, under the contract of anatomical-skull.ts loadAnatomicalSkull (the
 *  pieces of SKULL_PIECES, each a mesh named by its id, +Y up, the face toward +Z, metres, one material with a baked
 *  normal map). `manifest`: the asset's JSON, whose `openings` (orbitLeft, orbitRight, nasal: points in the asset's
 *  assembled frame, as anatomical-skull.ts SKULL_OPENINGS) a fit to the flesh holds the skull by; null for the
 *  anatomical skull, whose openings are SKULL_OPENINGS. */
export interface SkullAsset {
  readonly name: string; readonly url: string; readonly manifest: string | null;
  /** How dirty the exposed bone is drawn (0 or absent: clean; 1: a grubby wash, blood in the hollows its atlas's alpha
   *  marks, torn flesh clinging: anatomical-skull.wgsl.ts). */
  readonly grime?: number;
}
/** The human skull, the asset every humanoid can draw. */
export const ANATOMICAL_SKULL_ASSET: SkullAsset = Object.freeze({ name: 'anatomical', url: '/assets/lab/anatomical-skull.glb', manifest: null });

/** A character's OWN skull: an asset modelled for it alone, drawn on its head in place of the sculpted bone. */
export interface OwnSkull {
  asset: SkullAsset;
  /** How it is fitted to the head (`envelope`: the head bone's envelope, which the skull's shape was authored for). */
  spec: Readonly<SkullFitSpec>;
}

/** THE CHARACTERS WITH A SKULL OF THEIR OWN. The imp's head bone (imp.blob `bones`) is authored in its demon skull's
 *  shape, so the skull is fitted to that bone's envelope, and reads none of the flesh. Its eyes are none either way
 *  (sculpt-variant.ts PLAIN_SKULL_CHARACTERS). A character listed here is never one of HUMANOIDS: the human asset is
 *  never fitted to it. */
export const OWN_SKULLS: Readonly<Record<string, Readonly<OwnSkull>>> = deepFreeze({
  imp: { asset: { name: 'imp', url: '/assets/lab/imp-skull.glb', manifest: '/assets/lab/imp-skull.json', grime: 1 }, spec: { fit: 'envelope' } },
});

/** `character`'s own skull; null for a character with none (it draws the anatomical skull or its sculpted bone). */
export function ownSkullOf(character: string): Readonly<OwnSkull> | null {
  return Object.hasOwn(OWN_SKULLS, character) ? OWN_SKULLS[character]! : null;
}

/** Whether `asset` may be fitted to `character`: the anatomical skull to a humanoid, an own skull to its owner. */
export function skullAssetFits(asset: SkullAsset, character: string): boolean {
  return asset.name === ANATOMICAL_SKULL_ASSET.name ? (HUMANOIDS as readonly string[]).includes(character) : ownSkullOf(character)?.asset.name === asset.name;
}
