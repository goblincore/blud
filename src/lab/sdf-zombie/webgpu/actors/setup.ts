// src/lab/sdf-zombie/webgpu/actors/setup.ts
//
// Prepare character textures, shared face data and wound settings before the first spawn.

import * as THREE from 'three/webgpu';
import { dreamSkins, grinSkin, teethSkin, teethPair } from '../dream-skin.wgsl';
import { parseBlob } from '../../blob-parse';
import { characterEntry } from '../../character-registry';
import { compileFace, compilePalette } from '../../blob-compile';
import { FLESH_PRESETS } from '../../material';
import { fleshLookFromQuery } from '../flesh-look';
import zombieBlobSrc from '../../characters/zombie.blob?raw';
import { GUT_TUNING } from '../../entrails';
import { GUT_DROPLET_SIZE, SPILL_CHANCE } from '../../entrails-spawn';
import { defaultsFrom, WOUND_KEYS, type WoundTuningValues } from '../wound-panel';
import type { GameContext } from '../game-context';

// The crowd shares one sampler. Only the side-by-side lab needs two sheets.
function comparisonTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 1536;
  canvas.height = 1254 + 2176;
  const texture = new THREE.CanvasTexture(canvas);
  const loader = new THREE.ImageLoader();
  const sheet = (name: string) => loader.loadAsync('/assets/character-skin-lab/' + name + '.png');
  void Promise.all([sheet('hollow-teeth'), sheet('dream-zombies')]).then(([clean, studio]) => {
    const context = canvas.getContext('2d')!;
    context.drawImage(clean, 0, 0);
    context.drawImage(studio, 0, 1254);
    texture.needsUpdate = true;
  }).catch(error => console.error('Could not load Hollow comparison', error));
  return texture;
}

export function setupActorDefaults(ctx: GameContext, probeWeight: number): void {
  // Zombies. One compiled .blob, ten bodies; seeds/headings vary, the
  // character does not (12 prims each — the cheap one, on purpose).
  // -----------------------------------------------------------------------
  ctx.boot.doc = parseBlob(zombieBlobSrc);
  ctx.vfx.face = compileFace(ctx.boot.doc);
  ctx.vfx.flesh = compilePalette(ctx.boot.doc) ?? { ...FLESH_PRESETS['henenlotter-latex'] };
  ctx.vfx.fleshLook = fleshLookFromQuery(location.search);
  // The zombie's own face, from its registry entry (its generated skull face since 2026-12-01; game-zombie-face.ts's
  // ZOMBIE_FLAT is the old shared sheet every no-sheet character still wears through the registry).
  const skin = teethSkin ? 'hollow-teeth' : grinSkin ? 'pale' : 'dream-zombies';
  ctx.vfx.faceTex = teethPair ? comparisonTexture() : new THREE.TextureLoader().load(dreamSkins
    ? '/assets/character-skin-lab/' + skin + '.png' : characterEntry('zombie').face.url);
  ctx.vfx.faceTex.magFilter = THREE.NearestFilter;
  ctx.vfx.faceTex.minFilter = THREE.NearestFilter;
  ctx.vfx.faceTex.generateMipmaps = false;
  ctx.vfx.faceTex.flipY = true;
  const [fx, fy, fw, fh, fsw, fsh] = characterEntry('zombie').face.rect;
  ctx.vfx.faceAtlas = new THREE.Vector4(fw / fsw, fh / fsh, fx / fsw, fy / fsh);

  /** Face textures BY CHARACTER, loaded once and shared by every body of that
   *  kind. The zombie's stays the module-level pair above (every zombie wears
   *  one sheet); anything else gets its own from the registry.
   *
   *  THIS IS THE TRAP THE SPEC NAMED. game-main hardcoded ZOMBIE_FLAT for
   *  every body, so spawning the soldier through that path would have dressed
   *  him in the zombie's face — and one bad key in his sheet block already
   *  cost an hour on 2026-09-04 producing exactly that symptom. */
  ctx.vfx.faceCache = new Map<string, { tex: THREE.Texture; atlas: THREE.Vector4; mean: number }>();

  ctx.probes.weight = probeWeight;
  /** Sever dispatch indirection — actors are built before the weapon block;
   *  the grapeshot wiring below assigns this once the chunk spawner exists. */
  ctx.boot.onSeverDispatch = null;

  // Owner-approved hybrid normals; unsupported surfaces retain calcNormal.
  ctx.telemetry.normalGradientMode = 1;
  ctx.telemetry.normalGradientDebug = 0;
  ctx.boot.errors = [];
  ctx.boot.nextId = 1;
  /** Requested state of the wound union-reach cull (ships ON) — tracked
   *  because the uniform alone cannot say it (see the woundCull getter). */
  ctx.vfx.woundCullRequested = true;

  // The wound panel's tuning state (wound-panel.ts). Lives HERE — before the
  // boot loop — because one of its eight keys, boneRatio, shapes buildBody's
  // bone derivation, so applying it is a REBUILD through the same spawn path
  // as boot. defaultsFrom equals the FleshMaterial defaults and surfCfg3's
  // uniform defaults, so an untouched panel is exactly the pre-panel page —
  // EXCEPT the two entrails knobs whose live defaults live in
  // entrails-spawn (task 5 tuned GUT_DROPLET_SIZE to 0.3 after the panel
  // table froze 0.12), so they are re-seeded from the constants just below.
  ctx.vfx.woundTuning = defaultsFrom(WOUND_KEYS) as WoundTuningValues;
  // Boot parity: the panel's record must state what the page ACTUALLY does
  // before anyone drags a slider — gut ropes spawn at GUT_DROPLET_SIZE and
  // slug spill rolls at SPILL_CHANCE.slug. Seeding (rather than reading the
  // constants at the use sites) keeps one writer: dragging the slider later
  // overrides the seeded value and every later spawn honours it.
  ctx.vfx.woundTuning.gutSize = GUT_DROPLET_SIZE;
  ctx.vfx.woundTuning.spillChance = SPILL_CHANCE.slug;
  // Same boot parity for the spring knobs (organs r3): the table's defaults
  // say what the panel SHOWS; these say what the page DOES until a slider
  // moves. One writer: the slider override below.
  ctx.vfx.woundTuning.coilTightness = GUT_TUNING.coilTightness;
  ctx.vfx.woundTuning.springiness = GUT_TUNING.springiness;
  /** The owner's explicit bone ratio; null = defer to the doc (absent →
   *  DEFAULT_BONE_RATIO inside buildBody, and a later authored `bones ratio`
   *  would win untouched). Once the owner MOVES the slider their value wins
   *  every later build — an explicit setting clobbering an authored ratio is
   *  the requested semantics, so there is no extra flag machinery. */
  ctx.render.boneRatioOverride = null;
}
