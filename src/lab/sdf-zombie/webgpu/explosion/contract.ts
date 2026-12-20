// src/lab/sdf-zombie/webgpu/explosion/contract.ts
//
// Describe the explosion renderer, its controls and the per-layer extent report.

import type * as THREE from 'three/webgpu';
import type { BurstVisual } from '../../explosion-aoe';
import type { ExplosionVfxTuning } from './tuning';

export interface ExplosionVfx {
  /** Add to the effects scene drawn after the SDF composite (game-dynamite-setup.ts). */
  readonly object: THREE.Object3D;
  /**
   * Spawn one burst at visual.at. Safe to call several times per second.
   *
   * `seed` is OPTIONAL and purely additive to the required signature: the
   * ordinary call is `spawn(visual)`, which draws its seed from the tuning
   * base plus a spawn counter. A capture driver that wants a reproducible
   * burst passes a pinned seed, which makes that burst independent of how many
   * bursts came before it.
   */
  spawn(visual: BurstVisual, seed?: number): void;
  /** Advance simulation/animation. `camera` is used for billboard facing. */
  update(dtSec: number, camera: THREE.Camera): void;
  /** The current peak light intensity this frame, for the caller to feed the
   *  dynamic light list. 0 when no burst is alive. */
  readonly lightIntensity: number;
  /** Live tuning seam (a test page / panel drives this). */
  setTuning(t: Partial<ExplosionVfxTuning>): void;
  readonly tuning: ExplosionVfxTuning;
  /** Number of slots younger than the configured burst lifetime. */
  readonly activeBursts: number;
  /**
   * THE BURST'S OWN SHAPE, IN METRES — what the effect actually emitted this
   * frame, per layer: how many quads, the world-space box they cover, and how
   * their mass is distributed vertically (the mean height and the quartile
   * split).
   *
   * WHY AT THE SOURCE. The only other way to ask "is it a mushroom" is to
   * photograph the burst and read the changed pixels, and that instrument is
   * confounded twice over: the ground RING is a large low-lying annulus that
   * dominates the changed area (so a whole-burst mass centroid is mostly the
   * ring's height), and the changed region's BOUNDING BOX is re-cut by a single
   * stray pixel (so any band split by height reorders between boots). This is
   * deterministic, per layer, in world units, and it needs no GPU readback.
   */
  readonly layerExtents: Record<'fire' | 'smoke' | 'ember' | 'ring' | 'lick', LayerExtent>;
  /** The half-height this frame's bursts were laid out against, in metres —
   *  the number every extent above should be read RELATIVE to. */
  readonly burstHalfHeightM: number;
  dispose(): void;
}

/** One layer's emitted shape this frame, in world metres. */
export interface LayerExtent {
  /** Quads written (0 when the layer drew nothing). */
  count: number;
  /** Approximate world bounds, including billboard half-extents where supplied.
   *  The height statistics below use the centers. */
  min: [number, number, number];
  max: [number, number, number];
  /** Mean centre height, and the mean height of the bottom and top quartiles —
   *  the shape question ("is the mass up top") as three numbers. */
  meanY: number;
  lowQuartileY: number;
  highQuartileY: number;
}
