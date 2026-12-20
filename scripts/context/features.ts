// scripts/context/features.ts
//
// Ordered reading paths across directories. Keep each step tied to a gameplay
// responsibility. The graph supplies the current symbols, imports and suites.
export interface Feature {
  keywords: string;
  steps: Record<string, string>;
  note: string;
  checks?: string[];
  // Match support modules in file and diff reports without making the
  // introductory reading path exhaustive.
  prefixes?: string[];
}

const saw = 'node scripts/chainsaw-gate.mjs 5247 9247';
const cut = 'node scripts/cut-wound-gate.mjs 5241 9241';
const march = 'node scripts/march-hash.mjs';
const replay = 'node scripts/sdf-demo-replay-check.mjs 5461 9461 record ring 5';

export const features: Record<string, Feature> = {
  chainsaw: {
    prefixes: ['saw-', 'webgpu/chainsaw/', 'webgpu/skeleton-spike/saw-'],
    keywords: 'saw bite teeth blade grip rev cut through torso split chainsaw bleeding',
    steps: {
      Controller: 'webgpu/game-chainsaw.ts',
      Input: 'webgpu/mouse-button.ts',
      Contact: 'webgpu/chainsaw/contact.ts',
      Combat: 'webgpu/chainsaw/combat.ts',
      Bite: 'webgpu/chainsaw/bite.ts',
      Geometry: 'webgpu/chainsaw/cut.ts',
      Wound: 'cut-wound.ts',
      Bleeding: 'webgpu/game-bleed.ts',
      Sever: 'webgpu/actors/sever.ts',
      Torso: 'webgpu/chainsaw/slice.ts',
      Rig: 'webgpu/chainsaw/rig.ts',
      Shading: 'webgpu/march/saw-walls.ts',
    },
    note: 'Keep the bleed key stable across rewrites of each open cut. A long drag can start another slot. Queue lost releases for replay.',
    checks: [saw],
  },
  goo: {
    prefixes: ['webgpu/goo/'],
    keywords: 'blood goo density droplet blend fuse stream blur threshold smooth reconstruction metaball',
    steps: {
      Entry: 'webgpu/goo-layer.ts',
      Setup: 'webgpu/game-render-goo.ts',
      Controls: 'webgpu/goo/layer.ts',
      Contract: 'webgpu/goo/contract.ts',
      Tuning: 'webgpu/goo/tuning.ts',
      Upload: 'webgpu/goo/upload.ts',
      Density: 'webgpu/goo/density.ts',
      Passes: 'webgpu/goo/passes.ts',
      Field: 'webgpu/goo/field.ts',
      Smooth: 'webgpu/goo/smooth.wgsl.ts',
      Materials: 'webgpu/goo/surface.ts',
      Shutter: 'webgpu/shutter-game-layer.ts',
    },
    note: 'Game setup overrides the factory tuning and selects smooth reconstruction. Use ?goorecon=original for comparison. The parity check needs a reference server on the second Vite port.',
    checks: [
      'node scripts/blood-density-capture.mjs .lab-tmp/goo-density',
      'node scripts/blood-density-capture.mjs .lab-tmp/goo-streams --per-stream',
      'node scripts/goo-capture.mjs 5247 9247 parity 5248 9247',
    ],
  },
  blood: {
    prefixes: ['blood-', 'webgpu/blood-', 'webgpu/game-blood-', 'webgpu/impact-splash'],
    keywords: 'blood landing on walls floor paint decal stains splats spray bleeding droplet goo splash',
    steps: {
      Bursts: 'webgpu/game-blood-mix.ts',
      Recipe: 'blood-mix-hit.ts',
      Splash: 'webgpu/impact-splash.ts',
      Landings: 'blood-sheet-cards.ts',
      Tick: 'webgpu/game-blood-step.ts',
      Simulation: 'blood-sim.ts',
      Stains: 'webgpu/surface-blood-view.ts',
      Tiles: 'blood-paint.ts',
      Paint: 'webgpu/blood-paint-view.ts',
      GooSetup: 'webgpu/game-render-goo.ts',
      Goo: 'webgpu/goo-layer.ts',
    },
    note: 'The blood mix is on by default. Check the surface stain switch and pending landing clocks when a visible burst leaves no marks. Use the goo guide for droplet blending.',
    checks: ['bash scripts/blood-paint-capture.sh'],
  },
  wounds: {
    prefixes: ['webgpu/game-wound-', 'webgpu/march/fields/wound'],
    keywords: 'wound hit damage pellet crater flesh stamp armor cut bullet',
    steps: {
      Hits: 'webgpu/actors/hits.ts',
      Stamps: 'webgpu/actors/wounds.ts',
      Records: 'damage.ts',
      Cuts: 'cut-wound.ts',
      Streams: 'webgpu/game-wound-streams.ts',
      Upload: 'webgpu/zombie-gpu/wound-packing.ts',
      Field: 'webgpu/march/fields/wounds.wgsl.ts',
    },
    note: 'Follow pellet batches through endHits. Check the CPU record and GPU packing together when changing wound shape.',
    checks: [cut, march],
  },
  dismemberment: {
    keywords: 'enemy losing a limb arm leg sever dismember gib decapitate detach chunks bisection',
    steps: {
      Dispatch: 'webgpu/actors/sever.ts',
      Limbs: 'sever.ts',
      Saw: 'plane-sever.ts',
      Torso: 'saw-slice.ts',
      Rebind: 'webgpu/actors/body.ts',
      Pose: 'detached-pose.ts',
      Chunks: 'webgpu/game-chunk-bake.ts',
    },
    note: 'Capture the posed body for detached pieces. After a cut read the live rig again. Replay controls when baked chunks become available.',
    checks: [saw, replay],
  },
  ragdoll: {
    prefixes: ['collapse/'],
    keywords: 'ragdoll corpse collapse falling death damage meter toughness foot feet planting ankles sliding hip spine pelvis neck braces floor grip self collision',
    steps: {
      Entry: 'collapse.ts',
      Signal: 'motion/reaction.ts',
      Trigger: 'collapse/state.ts',
      Binding: 'motion/joints.ts',
      Solver: 'webgpu/actors/rig.ts',
      Braces: 'collapse/braces.ts',
      Spine: 'collapse/spine.ts',
      Collision: 'collapse/collisions.ts',
      Hips: 'collapse/hips.ts',
      Ankles: 'collapse/ankles.ts',
      Planting: 'collapse/feet.ts',
      Grip: 'collapse/floor.ts',
    },
    note: 'Build limits once in the rest pose. Preserve solver order and fixed simulation steps. Settled bodies still react to hits.',
    checks: [replay],
  },
  'enemy-spawning': {
    prefixes: ['webgpu/spawn/'],
    keywords: 'spawn spawns zombie enemy enemies placement position cast rebuild monster character room floor override crowd',
    steps: {
      Entry: 'webgpu/game-spawn.ts',
      Level: 'webgpu/active-level.ts',
      Cast: 'webgpu/spawn/cast.ts',
      Enemy: 'webgpu/spawn/enemy.ts',
      Placement: 'webgpu/spawn/placement.ts',
      View: 'webgpu/spawn/view.ts',
      Crowd: 'webgpu/spawn/crowd.ts',
      Appearance: 'webgpu/spawn/appearance.ts',
      Mind: 'webgpu/spawn/mind.ts',
      Damage: 'webgpu/spawn/damage.ts',
      Actor: 'webgpu/game-actor.ts',
    },
    note: 'Reserve a crowd slot before building the view. Bind skeleton sources before the first tick. Rebuilds keep advancing actor IDs and seeds.',
    checks: ['bash scripts/sdf-late-spawn-gate.sh', replay],
  },
  'enemy-ai': {
    keywords: 'enemy ai zombie brain aggro chase alert attack navigation pathfinding sight',
    steps: {
      Decision: 'webgpu/actors/decision.ts',
      Mind: 'webgpu/enemy-mind.ts',
      Brain: 'brain.ts',
      Orders: 'webgpu/encounter-director.ts',
      Sight: 'webgpu/actor-sight.ts',
      Routes: 'webgpu/actors/navigation.ts',
      Movement: 'webgpu/actors/movement.ts',
    },
    note: 'Keep attack variation on its own seeded random stream. Steering happens before motion targets are solved.',
    checks: [replay],
  },
  'player-movement': {
    keywords: 'player walk wasd jump collision speed strafe gravity dodge',
    steps: {
      Movement: 'webgpu/game-player-movement.ts',
      Input: 'webgpu/game-player-input.ts',
      Physics: 'webgpu/game-player.ts',
      Time: 'bullet-time.ts',
      State: 'webgpu/game-state-player.ts',
    },
    note: 'Saw pull goes through collision as movement input. Carry freshly fired shots by the actual displacement this tick.',
    checks: [replay],
  },
  'weapon-switching': {
    keywords: 'weapon switching switch slot equip holster swap lower raise gun',
    steps: {
      Slots: 'webgpu/game-weapon-slots.ts',
      Input: 'webgpu/game-player-input.ts',
      Tick: 'webgpu/game-weapon-step.ts',
      Rig: 'webgpu/game-weapon-rig.ts',
      State: 'webgpu/game-state-weapon.ts',
    },
    note: 'Only the settled live slot may fire. Retargeting preserves travel and selecting the current weapon cancels a switch.',
  },
  lighting: {
    prefixes: ['webgpu/game-probe-'],
    keywords: 'light lighting probe shadows flashlight room ambient dynamic',
    steps: {
      Frame: 'webgpu/game-render-forward-lights.ts',
      Setup: 'webgpu/game-lighting-setup.ts',
      List: 'webgpu/game-light-list.ts',
      Dynamic: 'webgpu/game-dynamic-light.ts',
      Rooms: 'webgpu/game-probe-room-setup.ts',
      Gather: 'webgpu/game-probe-gather-setup.ts',
      State: 'webgpu/game-state-lighting.ts',
    },
    note: 'The forward path reuses scratch data every frame. Check the room assignment at tunnel boundaries.',
    checks: [march],
  },
  'level-loading': {
    prefixes: ['webgpu/game-level-'],
    keywords: 'load map level loading world spawn room geometry collider door sector night train',
    steps: {
      Load: 'webgpu/game-level-load.ts',
      Parse: 'webgpu/sector-json.ts',
      World: 'webgpu/active-level.ts',
      Art: 'webgpu/game-level-art.ts',
      Setup: 'webgpu/game-level-setup.ts',
      Rooms: 'webgpu/game-level-rooms.ts',
      Enemies: 'webgpu/spawn/cast.ts',
      Warmup: 'webgpu/game-level-prewarm.ts',
    },
    note: 'Movers keep a reference to the collider array. Refresh it in place when gates or barrels change. Follow enemy-spawning for individual actors.',
  },
  rendering: {
    prefixes: ['webgpu/game-render-', 'webgpu/sdf-layer', 'webgpu/zombie-gpu', 'webgpu/earlyz/', 'webgpu/march/'],
    keywords: 'rendering renderer graphics forward webgpu render frame pass shader post processing',
    steps: {
      Frame: 'webgpu/game-render-frame.ts',
      Lighting: 'webgpu/game-render-forward-lights.ts',
      Forward: 'webgpu/game-render-forward.ts',
      Layer: 'webgpu/sdf-layer/render.ts',
      March: 'webgpu/sdf-layer/march.ts',
      Resolve: 'webgpu/sdf-layer/resolve.ts',
      Composite: 'webgpu/sdf-layer/composite.ts',
      Output: 'webgpu/post-aa.ts',
    },
    note: 'Forward (legacy in switches) is the active renderer. Deferred is an inactive opt-in experiment. March alpha carries clip depth.',
    checks: [march, 'bash scripts/earlyz-run.sh smoke'],
  },
  replay: {
    prefixes: ['webgpu/game-demo-', 'webgpu/demo-'],
    keywords: 'demo recording replay deterministic seed hash desync divergence input',
    steps: {
      Replay: 'webgpu/game-demo-replay.ts',
      Recording: 'webgpu/game-demo-record.ts',
      Frames: 'webgpu/demo-recorder.ts',
      Events: 'webgpu/demo-async-gate.ts',
      Clock: 'webgpu/sim-clock.ts',
      Snapshot: 'webgpu/game-sim-state.ts',
      Hash: 'webgpu/sim-state-hash.ts',
    },
    note: 'Replay owns the simulation clock and gates asynchronous events. Compare per-frame simulation hashes to locate the first divergence.',
    checks: [replay],
  },
};
