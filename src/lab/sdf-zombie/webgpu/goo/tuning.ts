// src/lab/sdf-zombie/webgpu/goo/tuning.ts
//
// Set goo particle limits, density scale, blur and surface lighting defaults.

/**
 * The goo feel knobs. Everything the panel does not expose is still a named
 * number here, because "blobby merged vs discrete beads" is a two-knob
 * family (threshold, blob size) and the rest only matter when re-tuning the
 * family itself.
 */
export const GOO_TUNING = {
  /** InstancedMesh cap for the density pass (droplets + scraps + splats). */
  maxParticles: 1000,
  /**
   * Droplets with sim size UNDER this stay billboard mist (blood-view-gpu);
   * at/over it they feed the density field. 0.05 sits inside the burst band
   * (0.03-0.06), so a gib's burst keeps some fine beads while every trail
   * droplet (BLOOD_TRAIL.size 0.22 ± jitter) goes goo — trails are what
   * strands are made of.
   */
  mistMaxSize: 0.05,
  /** Density target size as a fraction of the SDF layer's size. */
  densityScale: 0.5,
  /**
   * Quad edge, in particle-size units. The falloff reaches zero at the quad
   * EDGE (not corner), so a particle's effective blob radius is
   * size * quadScale / 2. 2.2 puts a trail droplet's radius near 0.24 world
   * units — about half the 20 Hz trail spacing of a fast chunk, which is
   * the minimum for neighbours to fuse into a strand.
   */
  quadScale: 3.2,
  /**
   * World-size multiplier applied to every particle before it splats into the
   * density field. The sim sizes are the game's BILLBOARD sprite sizes
   * (BLOOD_TRAIL.size 0.22 was tuned for game-camera sprites); used raw as
   * physical blob radii they built quarter-metre goo towers (playtest
   * 2026-08-16). Same reasoning as the billboard view's DROPLET_VIEW_SCALE.
   * 0.4 read as thick hose-water ropes once the blur landed; 0.15 broke the
   * air trails into disconnected beads. 0.22 is the owner's mix point: thin
   * CONNECTED liquid strands in the air, with the billboard sprites layered
   * on top carrying the density (owner playtest 2026-08-16).
   */
  sizeScale: 0.22,
  /**
   * Floor-pool radius multiplier on a sim splat's decal size. Splats are the
   * PERSISTENT blood record (they never age out — blood-sim keeps a 256 ring
   * buffer), so feeding them into the density field is what makes pools stay
   * after their droplets die (owner note 2026-08-16: pools vanished with the
   * droplets). Each splat is a billboarded blob at its floor point (flat
   * quads stripe near edge-on in the low-res buffer), elongated 1.4-2.6x
   * along its stamp yaw so pools merge into smears, not perfect circles.
   */
  splatGooScale: 0.25,
  /** Density above which a pixel is goo. A lone blob peaks near 1.0. */
  threshold: 0.4,
  /** Soft-edge band start, as a multiple of the threshold. */
  edge: 1.6,
  /** Density-gradient to normal strength (see GOO_SURFACE_WGSL). */
  bump: 2.5,
  /**
   * Gaussian blur sigma, in density-target pixels, applied separably (H
   * then V) between the density pass and the surface pass. See filters.wgsl.ts.
   * A zero sigma bypasses both passes.
   */
  blurPx: 2.5,
  /**
   * Beer-Lambert thickness strength (blood-viscosity spec §d). Multiplies
   * (density - threshold) before the absorption exponential, so it scales
   * how fast a mass darkens as it thickens. 0 flattens the body to a single
   * colour (no thickness falloff) — this is NOT the pre-viscosity look,
   * since the base colour literal changed in this same commit too (0.35,
   * 0.02, 0.05 → 0.62, 0.11, 0.10).
   * 0.55 is the 2D prototype's owner-selected value.
   */
  absorb: 0.55,
  /**
   * Cap on the velocity stretch applied to each density quad: a particle's
   * quad is elongated along its screen-space motion by 1 + min(speed * 0.18,
   * stretchMax). The lab wants this — it turns a slow trail into a strand.
   *
   * It is ACTIVELY WRONG for a gout. Impact droplets leave at up to 8 m/s, so
   * every one of them pins at the cap and points radially outward from the
   * hit, which renders as a starburst of needles rather than a fused mass
   * (owner, 2026-08-31: "reads distinctly as elongated ovals"). The 2D
   * prototype that set the target look had no velocity stretch at all.
   * 0 = round blobs, which is the reference-look setting.
   */
  stretchMax: 0.8,
  /** Specular strength — the wet glint that sells "shiny". */
  spec: 1.4,
  /** Specular exponent. LOW = broad wet sheen, HIGH = a pinpoint star. */
  gloss: 80,
  /** Fresnel rim strength, warm-tinted so edges do not read pink. */
  rim: 0.3,
  /**
   * Unlit deep-red floor added to every goo pixel, so neither heavy
   * absorption nor a grazing light angle can drive blood to black. 0 restores
   * the physically-pure (and, per the owner, wrong-looking) behaviour.
   */
  shadowRed: 0.12,
  /**
   * Reconstruct world-oriented surface normals from the field's own view
   * depth, instead of tilting a camera-facing base by the density gradient.
   * The gradient normal cannot respond to where a surface points in the
   * world, which is what made the goo read as pasted on even once it
   * occluded correctly (owner, 2026-08-31).
   */
  surfaceNormals: true,
} as const;
