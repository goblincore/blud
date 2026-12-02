// src/lab/sdf-zombie/webgpu/game-seams-face.ts
//
// Swap a character's face sheet picture while the game runs (2026-11-30): the dream research's generated faces
// (docs/dev-notes/2026-11-30-dream-look-test/dream_face.py paints a new face over a character's sheet with an image
// model). Every body of a character shares ONE texture object (game-wound-vfx.ts faceFor's cache; the zombie's is
// ctx.vfx.faceTex), so putting a new picture IN that texture changes them all at once, bodies already spawned and
// the crowd draw included, with no uniform touched. Nothing in the game calls this.
//
// matchSkin (2026-12-01): the sheet covers the front of the head only, so a green face sat in the character's
// own beige head. Asked for, the swap also shifts the character's skin colour by the change in the face's rim
// colour (face-skin.ts), on the bodies alive now and on those spawned later (ctx.vfx.skinShift, game-spawn.ts).
//
// Generated skins (2026-12-01, docs/dev-notes/2026-12-01-generated-skins/): the same for the cast whose sheet is a
// MULTIPLIER (the butcher's kind, `decal 0`) and the zombie's luminance sheet. A generated multiply sheet is stored
// at half so it can lighten as well as darken, and is worn with `mean: 0.5` (ctx.vfx.faceMean). Its matchSkin
// moves the skin by the sheet's rim MULTIPLIER and wears the sheet divided by the same ratio, so the face stays as
// painted and the head round it goes with it. And setBodyNormalImage: a generated BODY normal atlas in place of the
// baked one, the same way (one texture per character, shared by every body).
import * as THREE from 'three/webgpu';
import { characterEntry } from '../character-registry';
import { compileCharacterSheet } from './character-view';
import type { GameContext } from './game-context';
import { dividedSheet, rimColour, rimMultiplier, type FaceWindow, type Rgb } from './face-skin';
import { loadBodyNormal } from './body-normal-load';
import { reapplyFlesh } from './game-spawn';
import { faceFor } from './game-wound-vfx';
import { ZOMBIE_FLAT } from './game-zombie-face';

type Picture = CanvasImageSource & { width: number; height: number };

/** How a character wears its sheet: pasted on (`decal 1`), multiplying the flesh's colour, or its luminance only
 *  (`blendLuma 1`, and the zombie's shared sheet). */
type SheetMode = 'decal' | 'multiply' | 'luma';

function pixels(img: Picture): { data: Uint8ClampedArray; w: number; h: number } {
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(img, 0, 0);
  return { data: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height };
}

function canvasOf(data: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d')!.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  return c;
}

function loadPicture(url: string): Promise<Picture> {
  return new Promise((resolve, reject) => new THREE.ImageLoader().load(url, resolve, undefined, () => reject(new Error(`${url} did not load`))));
}

export function createFaceSeams(ctx: GameContext) {
  /** Each swapped character's own picture, kept to put back. */
  const stock = new Map<string, Picture>();
  const stockBody = new Map<string, Picture>();
  const stockSrc = new Map<string, string>();
  const textureOf = (name: string): THREE.Texture => (name === 'zombie' ? ctx.vfx.faceTex : faceFor(ctx, name).tex);
  const atlasOf = (name: string): THREE.Vector4 => (name === 'zombie' ? ctx.vfx.faceAtlas : faceFor(ctx, name).atlas);
  const sheetOf = (name: string) => (name === 'zombie' ? null : compileCharacterSheet(characterEntry(name)).sheet);
  const modeOf = (name: string): SheetMode => {
    const s = sheetOf(name);
    return !s ? 'luma' : s.decal ? 'decal' : s.blendLuma ? 'luma' : 'multiply';
  };
  /** The level the character's own sheet is divided by. */
  const ownMean = (name: string) => (name === 'zombie' ? ZOMBIE_FLAT.mean : faceFor(ctx, name).mean);
  /** The part of its sheet a character's head shows (its projection: uv = head xy * scale + centre, v up). */
  const windowOf = (name: string): FaceWindow => {
    const sheet = sheetOf(name);
    const [sx, sy, cx, cy] = sheet ? [sheet.projScaleX, sheet.projScaleY, sheet.projCentreX, sheet.projCentreY] : [0.45, 0.58, 0.5, 0.56];
    return { cx, cy: 1 - cy, rx: sx, ry: sy };
  };
  /** Set or clear `name`'s skin shift and put every live body's flesh on again. */
  const shiftSkin = (name: string, shift: { from: Rgb; to: Rgb } | null) => {
    if (!shift && !ctx.vfx.skinShift.has(name)) return;
    if (shift) ctx.vfx.skinShift.set(name, shift); else ctx.vfx.skinShift.delete(name);
    reapplyFlesh(ctx);
  };
  /** Set or clear `name`'s face level, on its live bodies and on those spawned later. */
  const setMean = (name: string, mean: number | null) => {
    if (mean === null) ctx.vfx.faceMean.delete(name); else ctx.vfx.faceMean.set(name, mean);
    const m = mean ?? ownMean(name);
    for (const a of ctx.world.actors) if (a.characterName() === name) a.view.uniforms.faceCfg2.value.y = m;
  };
  return {
    /**
     * Give every `name` body the picture at `url` for a face, or with null put its own back. The picture must be
     * the size of the one it replaces unless the sheet's crop is the whole picture, as every baked sheet's and the
     * zombie's is (then any size: the crop and projection are in uv and do not change), and
     * only the picture changes: the sheet's mode, relief and glow stay the character's. `mean` is the level the
     * new picture is divided by in place of the character's own (a generated multiply sheet: 0.5). With
     * `matchSkin` the character's skin colour (and its mottle) is also moved by the change in the face's rim
     * colour, so the rest of the head and the bare body go with the new face: for a pasted-on sheet the rim's
     * colour, for a multiply sheet its rim multiplier (and the sheet is then worn divided by that change); a
     * luminance sheet carries no colour, so it never moves the skin. Without it, and on null, the skin and level
     * are the character's own. Resolves once the picture is in, with its size and the rim colours used.
     */
    async setFaceImage(name: string, url: string | null, opts: { matchSkin?: boolean; mean?: number } = {}): Promise<{ w: number; h: number; skin: { from: Rgb; to: Rgb } | null }> {
      const tex = textureOf(name);
      const put = (img: Picture, skin: { from: Rgb; to: Rgb } | null, mean: number | null) => {
        // three keeps a GPU texture at its first size: another size needs it made again (disposed, rebuilt on use).
        const was = tex.image as Picture | null;
        if (was && (was.width !== img.width || was.height !== img.height)) tex.dispose();
        tex.image = img;
        tex.needsUpdate = true;
        setMean(name, mean);
        shiftSkin(name, skin);
        return { w: img.width, h: img.height, skin };
      };
      if (url === null) {
        const own = stock.get(name);
        const now = tex.image as Picture | null;
        return own ? put(own, null, null) : { w: now?.width ?? 0, h: now?.height ?? 0, skin: null };
      }
      const img = await loadPicture(url);
      const now = tex.image as Picture | null;
      if (!now) throw new Error(`${name}'s own face has not loaded yet`);
      // A sheet whose crop is the WHOLE picture (atlas 1, 1, 0, 0: every baked sheet and the zombie's) is read in
      // uv, so a picture of any size fits it (the zombie's 64 x 64 sheet painted again at 512, finer). A cropped
      // sheet must match its size.
      const a = atlasOf(name), whole = a.x === 1 && a.y === 1 && a.z === 0 && a.w === 0;
      const own0 = stock.get(name) ?? now;
      if (!whole && (img.width !== own0.width || img.height !== own0.height)) throw new Error(`${url} is ${img.width} x ${img.height}; ${name}'s sheet is ${own0.width} x ${own0.height}`);
      if (!stock.has(name)) stock.set(name, now);
      const mean = opts.mean ?? null, mode = modeOf(name);
      if (!opts.matchSkin || mode === 'luma') return put(img, null, mean);
      const own = pixels(stock.get(name)!), next = pixels(img), win = windowOf(name);
      if (mode === 'decal') {
        const from = rimColour(own.data, own.w, own.h, win), to = rimColour(next.data, next.w, next.h, win);
        return put(img, from && to ? { from, to } : null, mean);
      }
      const from = rimMultiplier(own.data, own.w, own.h, win, ownMean(name)), to = rimMultiplier(next.data, next.w, next.h, win, mean ?? ownMean(name));
      if (!from || !to) return put(img, null, mean);
      const ratio: Rgb = [to[0] / Math.max(from[0], 1e-3), to[1] / Math.max(from[1], 1e-3), to[2] / Math.max(from[2], 1e-3)];
      return put(canvasOf(dividedSheet(next.data, ratio), next.w, next.h), { from, to }, mean);
    },

    /**
     * Give every `name` body the BODY normal atlas at `url` in place of its baked one (character-registry.ts
     * `bodyNormal`), or with null put the baked one back. The picture must be the baked atlas's size and keep its
     * header row (the region table), or twice as tall with the body colour band below (header version 3; drawn only
     * in a game started with ?bodycolour). Resolves with the atlas's size.
     */
    /**
     * Put `src` in place of `name`'s .blob source (or with null its own back), for bodies spawned FROM NOW ON: the
     * generated-skins SHAPE step (skin_shape.py writes a .blob with the painting's swellings added as prims).
     * Bodies already alive keep their shape; in the test arena `__sdfGame.arena(0)` respawns the enemy. The body
     * cache keys on the whole source (character-view.ts bodyBuildKey), so a swapped source builds its own body.
     * Returns the number of characters of source text now in force.
     */
    setCharacterSource(name: string, src: string | null): number {
      const entry = characterEntry(name);
      if (src === null) { const own = stockSrc.get(name); if (own !== undefined) entry.src = own; return entry.src.length; }
      if (!stockSrc.has(name)) stockSrc.set(name, entry.src);
      entry.src = src;
      return src.length;
    },

    async setBodyNormalImage(name: string, url: string | null): Promise<{ w: number; h: number }> {
      const spec = characterEntry(name).bodyNormal;
      if (!spec) throw new Error(`${name} has no body normal map`);
      const { tex } = await loadBodyNormal(spec);
      const now = tex.image as Picture;
      // three keeps a GPU texture at the size it was first made: a picture of another height (the colour band on or
      // off) needs the texture made again, so it is disposed first and rebuilt on its next use.
      const swap = (img: Picture) => {
        if (img.height !== (tex.image as Picture).height) tex.dispose();
        tex.image = img;
        tex.needsUpdate = true;
      };
      if (url === null) {
        const own = stockBody.get(name);
        if (own) swap(own);
        return { w: now.width, h: now.height };
      }
      const img = await loadPicture(url);
      const own = stockBody.get(name) ?? now;
      // The baked atlas's size, or twice its height: a version-3 atlas with the body COLOUR band below the normals
      // (read only with ?bodycolour: march/body-colour-flag.ts).
      if (img.width !== own.width || (img.height !== own.height && img.height !== own.height * 2)) {
        throw new Error(`${url} is ${img.width} x ${img.height}; ${name}'s atlas is ${own.width} x ${own.height} (or ${own.height * 2} tall with a colour band)`);
      }
      if (!stockBody.has(name)) stockBody.set(name, now);
      swap(img);
      return { w: img.width, h: img.height };
    },
  };
}
