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
import * as THREE from 'three/webgpu';
import { characterEntry } from '../character-registry';
import { compileCharacterSheet } from './character-view';
import type { GameContext } from './game-context';
import { rimColour, type FaceWindow, type Rgb } from './face-skin';
import { reapplyFlesh } from './game-spawn';
import { faceFor } from './game-wound-vfx';

type Picture = CanvasImageSource & { width: number; height: number };

export function createFaceSeams(ctx: GameContext) {
  /** Each swapped character's own picture, kept to put back. */
  const stock = new Map<string, Picture>();
  const textureOf = (name: string): THREE.Texture => (name === 'zombie' ? ctx.vfx.faceTex : faceFor(ctx, name).tex);
  /** The part of its sheet a character's head shows (its projection: uv = head xy * scale + centre, v up). */
  const windowOf = (name: string): FaceWindow => {
    const sheet = name === 'zombie' ? null : compileCharacterSheet(characterEntry(name)).sheet;
    const [sx, sy, cx, cy] = sheet ? [sheet.projScaleX, sheet.projScaleY, sheet.projCentreX, sheet.projCentreY] : [0.45, 0.58, 0.5, 0.56];
    return { cx, cy: 1 - cy, rx: sx, ry: sy };
  };
  const rimOf = (name: string, img: Picture): Rgb | null => {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(img, 0, 0);
    return rimColour(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, windowOf(name));
  };
  /** Set or clear `name`'s skin shift and put every live body's flesh on again. */
  const shiftSkin = (name: string, shift: { from: Rgb; to: Rgb } | null) => {
    if (!shift && !ctx.vfx.skinShift.has(name)) return;
    if (shift) ctx.vfx.skinShift.set(name, shift); else ctx.vfx.skinShift.delete(name);
    reapplyFlesh(ctx);
  };
  return {
    /**
     * Give every `name` body the picture at `url` for a face, or with null put its own back. The picture must be
     * the size of the one it replaces (the sheet's crop and projection are the character's and do not change), and
     * only the picture changes: the sheet's mode, relief, glow and mean stay the character's. With
     * `matchSkin` the character's skin colour (and its mottle) is also moved by the change in the face's rim
     * colour, so the rest of the head and the bare body go with the new face; without it, and on null, the skin
     * is the character's own. Resolves once the picture is in, with its size and the rim colours used
     * (`skin`, null when not matched).
     */
    setFaceImage(name: string, url: string | null, opts: { matchSkin?: boolean } = {}): Promise<{ w: number; h: number; skin: { from: Rgb; to: Rgb } | null }> {
      const tex = textureOf(name);
      const put = (img: Picture, skin: { from: Rgb; to: Rgb } | null) => {
        tex.image = img;
        tex.needsUpdate = true;
        shiftSkin(name, skin);
        return { w: img.width, h: img.height, skin };
      };
      if (url === null) {
        const own = stock.get(name);
        const now = tex.image as Picture | null;
        return Promise.resolve(own ? put(own, null) : { w: now?.width ?? 0, h: now?.height ?? 0, skin: null });
      }
      return new Promise((resolve, reject) => {
        new THREE.ImageLoader().load(url, (img) => {
          const now = tex.image as Picture | null;
          if (!now) { reject(new Error(`${name}'s own face has not loaded yet`)); return; }
          if (img.width !== now.width || img.height !== now.height) {
            reject(new Error(`${url} is ${img.width} x ${img.height}; ${name}'s sheet is ${now.width} x ${now.height}`));
            return;
          }
          if (!stock.has(name)) stock.set(name, now);
          const from = opts.matchSkin ? rimOf(name, stock.get(name)!) : null, to = opts.matchSkin ? rimOf(name, img) : null;
          resolve(put(img, from && to ? { from, to } : null));
        }, undefined, () => reject(new Error(`${url} did not load`)));
      });
    },
  };
}
