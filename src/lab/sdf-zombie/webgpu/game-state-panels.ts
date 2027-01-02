// src/lab/sdf-zombie/webgpu/game-state-panels.ts
//
// PANELS slice of the GameContext decomposition. The nine bindings that used
// to live in `main()`'s closure as `let` declarations: the five dev tuning
// panels (goo, wound, dynamite, vhs, shutter) plus the visibility flag that
// hides them all at once, and the impact-splash layer with its own enable
// flag and the shutter game layer.
//
// Types are imported, never redeclared, so the panel classes and the state
// object can never drift. `import type` keeps this module free of runtime
// imports — it is a plain data shape with a factory.

import type { GooPanel } from './goo-panel';
import type { WoundPanel } from './wound-panel';
import type { DynamitePanel } from './dynamite-panel';
import type { CameraPanel } from './camera-panel';
import type { VhsPanel } from './vhs-panel';
import type { LightLayersPanel } from './light-layers-panel';
import type { ImpactSplashLayer } from './impact-splash';
import type { ShutterGameLayer } from './shutter-game-layer';
import type { ShutterPanel } from './shutter-panel';
import type { BulletTimePanel } from './bullet-time-panel';
import type { BloodMixSwitch } from '../blood-mix-hit';
import type { BloodMixPending } from './game-blood-mix';

export interface PanelsState {
  /** The goo tuning panel (goo-panel.ts). Created during init. */
  gooPanel: GooPanel | null;
  /** The wound panel (wound-panel.ts). */
  woundPanel: WoundPanel | null;
  /** The DYNAMITE / GIB panel (dynamite-panel.ts). */
  dynamitePanel: DynamitePanel | null;
  /** The VHS tuning panel (vhs-panel.ts). */
  vhsPanel: VhsPanel | null;
  /** The OLD CAMERA panel (camera-panel.ts). Created during init. */
  cameraPanel: CameraPanel | null;
  /** LIGHT LAYERS (light-layers-panel.ts): the body-lighting switches since the melee branch. */
  lightLayersPanel: LightLayersPanel | null;
  /** The floating tuning layout is hidden until H is pressed. */
  hidden: boolean;
  /** Supplementary procedural impact crown; off unless `?impactsplash=1`. */
  impactSplashEnabled: boolean;
  /** Lazily created on first use by `ensureImpactSplashLayer`. */
  impactSplashLayer: ImpactSplashLayer | null;
  /** The blood mix switch (game-blood-mix.ts); ON at boot since 2026-12-08 unless `?bloodmix=0`; `__sdfGame.setBloodMix`. */
  bloodMix: BloodMixSwitch;
  /** Blood mix hits whose baked pieces have not all landed yet. Empty with the switch off. */
  bloodMixPending: BloodMixPending[];
  /** Blood mix landings laid since boot, by where they went (a readout, nothing reads it back). */
  bloodMixLaid: { stains: number; splats: number; missed: number };
  /** Blood mix bursts played since boot, by recipe name ('custom' for an edited one). A readout. */
  bloodMixTally: Record<string, number>;
  /** The count of blood mix hits so far: salts each burst's seed so one wound hit twice gives two bursts. */
  bloodMixHits: number;
  /** Selective shutter blur layer over the blood goo. */
  shutterGame: ShutterGameLayer | null;
  /** The shutter blur tuning panel (shutter-panel.ts). */
  shutterPanel: ShutterPanel | null;
  /** The BULLET TIME tuning panel (bullet-time-panel.ts). Created during init; not a closure binding. */
  bulletTimePanel: BulletTimePanel | null;
}

/** Fresh panels state. All nine initializers in `main()` are literals, so the
 *  declared literals ARE the defaults — no placeholder stands in for a
 *  computed value. Never share arrays or objects between calls. */
export function makePanelsState(): PanelsState {
  return {
    gooPanel: null,
    woundPanel: null,
    dynamitePanel: null,
    vhsPanel: null,
    cameraPanel: null,
    lightLayersPanel: null,
    hidden: true,
    impactSplashEnabled: false,
    impactSplashLayer: null,
    bloodMix: { enabled: false, override: null },
    bloodMixPending: [],
    bloodMixLaid: { stains: 0, splats: 0, missed: 0 },
    bloodMixTally: {},
    bloodMixHits: 0,
    shutterGame: null,
    shutterPanel: null,
    bulletTimePanel: null,
  };
}

/** Old closure binding name -> `panels.<field>` path, for the codemod that
 *  rewrites `main()` to read and write through the GameContext. */
export const PANELS_BINDINGS = {
  gooPanel: 'panels.gooPanel',
  woundPanel: 'panels.woundPanel',
  dynamitePanel: 'panels.dynamitePanel',
  vhsPanel: 'panels.vhsPanel',
  lightLayersPanel: 'panels.lightLayersPanel',
  panelsHidden: 'panels.hidden',
  impactSplashEnabled: 'panels.impactSplashEnabled',
  impactSplashLayer: 'panels.impactSplashLayer',
  shutterGame: 'panels.shutterGame',
  shutterPanel: 'panels.shutterPanel',
} as const;
