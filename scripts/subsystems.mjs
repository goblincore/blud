// scripts/subsystems.mjs
//
// Shared by module-index.ts, context.ts and test-changed.mjs. The same test paths serve
// as links in each local guide and Vitest inputs for edits inside the folder.
import { basename } from 'node:path';

export const ROOT = 'src/lab/sdf-zombie';
const test = name => `${ROOT}/${name}.test.ts`;

const skeletonTests = (...names) => names.map(name => test('webgpu/skeleton-spike/' + name));
const actorTests = (...names) => names.map(name => test('webgpu/game-actor-' + name));

/**
 * @typedef {{modules: string[], note: string, tests: string[]}} Topic
 * @typedef {{path: string, query?: string, entry?: string, about: string,
 *   start: string[], tests: Record<string, string[]>, topics?: Record<string, Topic>}} Subsystem
 */

// Features like chainsaw and goo span multiple directories. Give their
// local guides distinct queries so both reading paths remain addressable.
/** @param {Subsystem} group */
export const subsystemName = group => group.query ?? basename(group.path);

/** @type {Subsystem[]} */
export const subsystems = [
  {
    path: 'body-field',
    entry: 'validate',
    query: 'body-field-modules',
    about: 'CPU signed distances, shader budgets, body validation and rest-space noise.',
    start: [
      'Run `npm run context -- body-field` for the path from [body construction](../build-body.ts) to [validation](validation.ts) and the [reference field](distance.ts).',
      'The separate [body-field.ts](../body-field.ts) accelerates shot queries. Compare it against `sdBody` when changing the fold. A split head evaluates the closed field through [splitField](../head-split.ts).',
      'Keep the [march primitives](../webgpu/march/primitives.wgsl.ts), [body march](../webgpu/march/map-body.wgsl.ts) and [bake field](../body-normal-bake/bake.wgsl.ts) in sync. Run `npm run test:gpu` to compare the bake field with the CPU reference.',
    ],
    tests: { 'Field contract': [test('validate')] },
    topics: {
      'field-shapes': {
        modules: ['primitive', 'curves', 'shell', 'blend', 'distance'],
        note: 'Preserve shape dispatch and operation order. Fold all live additive primitives before subtracting carves and cutting grooves.',
        tests: ['body-field', 'webgpu/march/primitives.wgsl', 'bend', 'taper', 'shell', 'shell-warp', 'strand-wiring', 'blob-box-e2e', 'head-split-cpu'].map(test),
      },
      'field-containment': {
        modules: ['containment', 'flesh-index', 'validation', 'distance', 'primitive'],
        note: 'Check bones and organs against flesh at each sampled ring. The index only shortens threshold queries with a proven bound. Split bodies use the full field.',
        tests: ['flesh-above', 'bone-derive', 'build-body', 'blob-checks'].map(test),
      },
      'field-limits': {
        modules: ['limits', 'validation'],
        note: 'Count flesh and bone rows together for texture width. The shader loop sets a separate maximum number of primitives per limb cluster.',
        tests: ['pack', 'pack-golden', 'build-body', 'webgpu/crowd-records'].map(test),
      },
      'field-noise': {
        modules: ['noise', 'primitive'],
        note: 'Anchor surface noise to the dominant primitive in its rest frame. Keep the raycast distance independent of shading noise.',
        tests: ['rest-space', 'body-grain', 'webgpu/curl-volume'].map(test),
      },
    },
  },
  {
    path: 'blob-parse',
    about: 'Read character source into a BlobDoc with original lines, comments and diagnostics.',
    start: [
      'Run `npm run context -- blob-authoring` to trace a character from source through the [compiler](../blob-compile/README.md) to [buildBody](../build-body.ts).',
      '[Document dispatch](document.ts) builds the [document model](../blob-ast.ts). Keep source lines and trivia for [emitBlob](../blob-emit.ts) and report errors at the offending token.',
      'For a new shape, update the document model, [part grammar](parts.ts), emitter, [shape checks](../blob-compile/shape-checks.ts) and [primitive translation](../blob-compile/primitive.ts) together.',
    ],
    tests: { 'Parse, emit and compile': ['blob-parse', 'blob-emit', 'blob-compile'].map(test) },
    topics: {
      'blob-syntax': {
        modules: ['tokens', 'arguments', 'document', 'state'],
        note: 'Attach leading trivia to the next significant line and keep trailing trivia on the document. Columns in BlobError are one-based.',
        tests: ['characters/zombie-blob', 'body-scale'].map(test),
      },
      'blob-skeleton': {
        modules: ['skeleton', 'bones', 'parts', 'modifiers'],
        note: 'The skeleton declares named joints and mirror blocks. The bones block holds internal geometry, with its own optional radius ratio.',
        tests: ['mirror', 'bone-derive', 'build-body', 'jaw'].map(test),
      },
      'blob-parts': {
        modules: ['parts', 'modifiers', 'paint', 'morphs', 'bones', 'arguments'],
        note: 'Flesh and internal parts share the same grammar. Only blob and bar lines can be bones. Keep absent optional values distinct from explicit zeroes.',
        tests: ['blob-box-e2e', 'shell', 'shell-warp', 'shroud', 'bend', 'taper', 'strand-wiring', 'morph'].map(test),
      },
      'blob-appearance': {
        modules: ['appearance', 'morphs', 'paint'],
        note: 'Read colours as bare hex on parts and linear triples in palettes. The compiler validates named face, sheet and palette keys.',
        tests: ['blob-face-sheet', 'face', 'morph'].map(test),
      },
    },
  },
  {
    path: 'blob-compile',
    about: 'Turn parsed character documents into body definitions, generated faces, sheets and palettes.',
    start: [
      'Run `npm run context -- blob-authoring` for the full path. The [parser](../blob-parse/README.md) supplies a [BlobDoc](../blob-ast.ts). [compileBlob](body.ts) assembles the definition before [buildBody](../build-body.ts) places its geometry.',
      'Inspect the result with `npm run blob:inspect -- bloatmaw`. See [body validation](../body-field/README.md) for geometry limits and containment failures.',
    ],
    tests: { 'Compilation and assembly': ['blob-compile', 'build-body', 'characters/zombie-blob'].map(test) },
    topics: {
      'blob-shapes': {
        modules: ['shape-checks', 'primitive', 'body'],
        note: 'Reject unsupported combinations before translation. Use the same primitive conversion for flesh, bones and organs, then keep the internal rows separate.',
        tests: ['blob-box-e2e', 'bend', 'taper', 'shell', 'shell-warp', 'shroud', 'strand-wiring', 'bone-derive', 'pack-golden'].map(test),
      },
      'blob-assembly': {
        modules: ['directions', 'body'],
        note: 'Convert pitch and tilt in the authored bone frame. Apply model scale once after generating the face.',
        tests: ['body-scale', 'mirror', 'jaw'].map(test),
      },
      'blob-materials': {
        modules: ['face', 'palette'],
        note: 'Resolve face morphs before removing tags. Call compileFace to validate the original keys when supplying an explicit face override.',
        tests: ['face', 'blob-face-sheet', 'morph', 'blob-emit'].map(test),
      },
    },
  },
  {
    path: 'rig-bind',
    about: 'Bind rest geometry to Verlet points, then pose flesh, bones and kit frames.',
    start: [
      'Run `npm run context -- rigging` for the game path. [Actor creation](../webgpu/actors/body.ts) calls [bindRig](bind.ts). [Severing](../webgpu/actors/sever.ts) can replace that binding.',
      'Keep [joint order](joints.ts) aligned with [gait joint names](../gait/joints.ts). [Motion](../motion/joints.ts) pairs names and rig points by index.',
      'The [actor solver](../webgpu/actors/rig.ts) advances the points. [applyRig](apply.ts) reads the current binding and yaw each frame. [refitClusters](bounds.ts) keeps posed geometry inside the culling bounds.',
    ],
    tests: { 'Binding and posing': ['rig-bind', 'rig-bind-bones'].map(test) },
    topics: {
      'rig-joints': {
        modules: ['bind', 'contract', 'joints', 'bends', 'guards', 'tips', 'impulses'],
        note: 'Shared endpoints collapse to one point in bone order. Only live limb chains get bend stops. Recheck leaf tips and guards after a sever.',
        tests: ['rig', 'gait-pins', 'elbow-bend', 'head-keepout', 'cloth-hits', 'sever', 'webgpu/game-actor'].map(test),
      },
      'rig-skinning': {
        modules: ['endpoints', 'primitives', 'axial', 'apply', 'rotations', 'bounds'],
        note: 'A limb can follow two joints. Ribs move with an axial segment. Cache rotations only for the current pose and refit bounds after all transforms.',
        tests: ['rig-bind-trunk-roll', 'rig-rotation-cache', 'rig-yaw', 'extent', 'head-split-bounds', 'rest-space'].map(test),
      },
      'rig-head': {
        modules: ['head-bind', 'head-pose', 'kit', 'morphed-rest', 'apply', 'axial'],
        note: 'Skull membership excludes a second axial transform. Keep the hinged jaw in sync with the kit and use the morphed rest pose for skin noise.',
        tests: ['rig-frames', 'jaw', 'morph', 'squash', 'rig-yaw', 'rest-space'].map(test),
      },
    },
  },
  {
    path: 'gait',
    about: 'Compute deterministic walking targets and contacts for each character.',
    start: [
      'Run `npm run context -- locomotion` for the game path. [Motion profiles](../motion-profile.ts) choose the available gaits. [Movement](../motion/locomotion.ts) blends them and [stride](../motion/stride.ts) supplies elapsed time, injuries and limb lengths.',
      'Start with [stepGait](step.ts) for pose assembly. [Phase](phase.ts) drives the pelvis and both limb pairs. [Standing targets](../motion/standing.ts) and [plants](../motion/plants.ts) turn the pose into world-space targets.',
      'For a new bone name, keep [joint mapping](joints.ts) in the same order as [rig binding](../rig-bind/joints.ts). Check [motion joint indexing](../motion/joints.ts) if the character cannot walk.',
    ],
    tests: { 'Pose and motion': ['gait', 'motion'].map(test) },
    topics: {
      'gait-profiles': {
        modules: ['profile', 'march', 'heavy', 'prowl', 'quadrupeds'],
        note: 'Start with SHAMBLE for the default walk. For a sampled walk, tune cadence and check the clip before changing procedural lift or stride length.',
        tests: ['motion-profile', 'goblin-gait', 'gait-pins'].map(test),
      },
      'gait-stride': {
        modules: ['contract', 'phase', 'root', 'legs', 'step'],
        note: 'Both sampled legs use the left clock. Exactly one missing leg switches to a procedural hop. Keep the default shamble clock stable when blending other profiles.',
        tests: ['gait-pins', 'goblin-gait', 'motion-floor', 'pose-motion'].map(test),
      },
      'gait-arms': {
        modules: ['arms', 'step', 'quadrupeds'],
        note: 'Reach supplies rotations, carry delegates to motion, and foreleg emits front paw contacts. Check the same phase offset for paw stance and torso roll.',
        tests: ['carry', 'gait-pins', 'motion-profile'].map(test),
      },
      'gait-joints': {
        modules: ['joints'],
        note: 'Map each shared position once. The first unused name in GAIT_JOINTS wins when endpoints coincide.',
        tests: ['rig-bind', 'gait-pins', 'facing-chain', 'pose-motion'].map(test),
      },
    },
  },
  {
    path: 'gib-parts',
    about: 'Partition a posed body, select pieces for the blast budget and release them from the final rupture frame.',
    start: [
      'Run `npm run context -- gibbing` for the game path. [scheduleGib](../webgpu/game-gib-spawn.ts) reserves the pieces that [spawnScheduledGibs](../webgpu/game-gib-actor.ts) will release.',
      'Start with [gibTierPlan](budget.ts) for gameplay. [gibPlan](plan.ts) builds the full partition. [gibBlastPlan](blast.ts) filters and ranks it before the budget is applied.',
      'For the lifecycle check, start with 12 slots and a 0.25 s rupture so the probe can sample a pending release. The chunk census counts marched pieces. The default renderer also uses mesh assets.',
      'The [rupture](../gib-tear/README.md) uses the same [plan](contract.ts). Keep piece indices and source rows stable from preview through release.',
    ],
    tests: { 'Piece and rupture contracts': ['gib-parts', 'gib-rupture', 'gib-tear'].map(test) },
    topics: {
      'gib-anatomy': {
        modules: ['plan', 'anatomy', 'cuts', 'pieces', 'skeleton'],
        note: 'Split along the posed body axis. Compute cut links before adding caps. Track flesh and bone source indices separately. Caps have no source row.',
        tests: ['extent', 'webgpu/gib-asset', 'webgpu/gib-asset-runtime', 'webgpu/gib-library', 'webgpu/gib-asset-deform-regression'].map(test),
      },
      'gib-budget': {
        modules: ['budget', 'blast', 'plan'],
        note: 'The blast keeps a stable priority order. A tight pool takes a prefix and drops links to missing pieces. Whole clusters are an explicit comparison mode.',
        tests: ['extent', 'webgpu/game-gib-spawn', 'webgpu/game-state-gibs', 'webgpu/gib-asset-integration'].map(test),
      },
      'gib-release': {
        modules: ['release', 'pieces'],
        note: 'Retarget sourced geometry, carry the moving pivot, then displace the pieces. The chunk applies the rotation once. Check the asset mesh and marched fallback.',
        tests: ['gib-switch', 'gib-launch', 'gib-chunks', 'webgpu/gib-asset-integration', 'webgpu/gib-asset-deform-regression'].map(test),
      },
    },
  },
  {
    path: 'gib-tear',
    about: 'Animate the actor breaking apart between the blast and the first frame of detached chunks.',
    start: [
      'Run `npm run context -- gibbing` for the whole sequence. [The actor](../webgpu/game-actor.ts) keeps its posed body clean and draws the [rupture frame](frame.ts) from a reserved [piece plan](../gib-parts/README.md).',
      'At onset the frame returns the unmodified pose. At release [spawnScheduledGibs](../webgpu/game-gib-actor.ts) passes the deformed rows and transforms to [the pieces](../gib-parts/release.ts).',
      'Check [game settings](../webgpu/game-gib-settings.ts) before tuning duration. The [switch](../gib-switch.ts) shortens the default window. An explicit `?gibtear=0` releases immediately.',
    ],
    tests: { 'Frame and release continuity': ['gib-tear', 'gib-rupture', 'gib-switch'].map(test) },
    topics: {
      'gib-timing': {
        modules: ['progress', 'tuning'],
        note: 'Progress reaches one at release. Keep the gore ramp aligned with the last drawn body and the first detached frame.',
        tests: ['webgpu/game-state-gibs', 'webgpu/game-gib-spawn', 'webgpu/game-actor'].map(test),
      },
      'gib-deformation': {
        modules: ['frame', 'slough', 'offsets', 'spin', 'tuning'],
        note: 'Stretch the flesh before rotating and translating each region. Use the same drift and pivot for the actor and the chunk. Keep subtractive cut caps out of the intact body field.',
        tests: ['webgpu/gib-asset-integration', 'webgpu/gib-asset-deform-regression', 'webgpu/game-actor'].map(test),
      },
    },
  },
  {
    path: 'webgpu/skeleton-spike/renderer',
    query: 'skeleton-modules',
    entry: 'webgpu/skeleton-spike/mesh-renderer',
    about: 'The default forward renderer for actor bones, skulls, eyes and exposed organs.',
    start: [
      'Start at [createSegmentMeshRenderer](setup.ts) and [frame.ts](frame.ts). The [API](contract.ts) takes live sources from the [bone contract](../contract.ts).',
      'Run `npm run context -- skeleton` for the game path. Use `skeleton-cast` for character differences and `skeleton-retirement` for floating bones after gibbing.',
      'The [game](../../game-render-frame.ts) holds mesh poses with the marched skin. [Light sync](../../game-render-forward-lights.ts) follows instance updates.',
    ],
    tests: { 'Renderer and diagnostics': [test('webgpu/game-seams-skeleton'), ...skeletonTests('mesh-renderer')] },
    topics: {
      'skeleton-visibility': {
        modules: ['frame', 'visibility', 'geometry'],
        note: 'Keep actor slots in roster order. Check isLive, the visual set and bone exposure separately. Eyes can keep an intact head visible. Organs require a wound within reach.',
        tests: skeletonTests('contract', 'mesh', 'mesh-cache-hit', 'organ-reach', 'skeleton-kit', 'shipped-mix'),
      },
      'skeleton-batches': {
        modules: ['batches', 'instances', 'draw'],
        note: 'Warm referenced geometry before its first wound. Split copies share vertices with closed geometry and own separate instance rows. Light picks follow owners when rows move.',
        tests: [...skeletonTests('segment-instance', 'segment-diagnostics', 'mesh-split'), test('webgpu/bone-instancer')],
      },
      'skeleton-materials': {
        modules: ['surfaces', 'materials', 'geometry'],
        note: 'Preserve WGSL include order and share the hash and noise nodes. Split surfaces read wounds at the closed pose and lighting at the turned position.',
        tests: skeletonTests('mesh-appearance', 'mesh-organ', 'mesh-organ-tubes', 'sculpt-paint', 'sculpt-default-pin', 'sculpt-renderer', 'mesh-split'),
      },
      'skeleton-damage': {
        modules: ['damage', 'debris', 'fragments', 'eyes', 'pose', 'draw'],
        note: 'Use the same head transform and hinge turns for drawing, shot tests and launching fragments. Damage follows the owner across slot changes.',
        tests: [...skeletonTests('mesh-eyes', 'anatomical-eyes', 'anatomical-skull', 'anatomical-skull-fit', 'skull-split-hit',
          'sculpt-fragments', 'sculpt-explode', 'mesh-split'), test('webgpu/game-mesh-gibs')],
      },
    },
  },
  {
    path: 'webgpu/explosion',
    query: 'explosion-modules',
    entry: 'webgpu/explosion-vfx',
    about: 'Procedural fire, smoke, embers and shockwaves for dynamite bursts.',
    start: [
      'Start at [createExplosionVfx](effect.ts) for the frame loop and [contract.ts](contract.ts) for the public API.',
      'The [game](../game-dynamite-setup.ts) controls the preset. [scaleBurstVisual](../game-wound-vfx.ts) applies `?fxsize` once before spawn.',
      'Six slots share four draws. Keep the [effects scene](../character-effects.ts) transform at identity because vertices are in world space. Pin the seed and time steps to reproduce a burst.',
      'Run `npm run context -- explosion` for detonation, tuning and visual checks.',
    ],
    tests: { 'Burst integration': [test('webgpu/explosion-vfx')] },
    topics: {
      'explosion-spawn': {
        modules: ['burst', 'pool', 'tuning'],
        note: 'Reuse the first expired slot, then the oldest if all are live. Sample fire, smoke and embers in order. Flame licks use a separate random stream.',
        tests: ['explosion-aoe', 'blast-fx', 'webgpu/game-state-dynamite', 'webgpu/dynamite-panel'].map(test),
      },
      'explosion-motion': {
        modules: ['envelopes', 'billboards', 'embers', 'extents', 'tuning'],
        note: 'Fire and smoke use separate height curves. Read the bounds of the emitted quads in extents when checking the plume silhouette.',
        tests: ['blast-fx', 'webgpu/dynamite-panel'].map(test),
      },
      'explosion-render': {
        modules: ['geometry', 'materials', 'warp', 'billboards'],
        note: 'Geometry owns the mesh buffers. Limit curl strength relative to noise scale and check both open and clipped views for seams.',
        tests: ['webgpu/curl-volume-node', 'webgpu/curl-volume', 'webgpu/soft-fade'].map(test),
      },
    },
  },
  {
    path: 'webgpu/splash',
    query: 'splash-modules',
    entry: 'webgpu/impact-splash',
    about: 'Impact blood bursts, procedural crowns, spray, mist and baked sheets.',
    start: [
      'Start at [createImpactSplashLayer](layer.ts) for event lifetimes, sprite modes and camera sync. See [contract.ts](contract.ts) for layer options.',
      'The layer starts in procedural mode. The [game blood mix](../game-blood-mix.ts) enables baked sheets and consumes their landing schedules.',
      'Run `npm run context -- impact-splash` for hit wiring and visual checks.',
    ],
    tests: { 'Splash integration': [test('webgpu/impact-splash')] },
    topics: {
      'splash-shape': {
        modules: ['event', 'frame', 'layout', 'shape', 'sampling', 'droplets', 'tuning'],
        note: 'Each event snapshots its profile. When the procedural crown is hidden, build only the spray droplets and skip the strand and membrane geometry.',
        tests: ['webgpu/impact-splash-profiles', 'webgpu/blood-compare-main'].map(test),
      },
      'splash-sheets': {
        modules: ['sheets', 'event'],
        note: 'The seed selects a burst among variants that have not failed to load. Without shed metadata a burst can still draw but leaves no marks.',
        tests: ['blood-sheet-cards', 'blood-sheet-atlas', 'blood-sheet-shade', 'blood-mix', 'blood-mix-hit',
          'webgpu/game-blood-mix', 'webgpu/blood-compare-main'].map(test),
      },
      'splash-render': {
        modules: ['meshes', 'shading', 'upload', 'droplets'],
        note: 'Sort translucent membranes against the current camera during sync. The game attaches the group to the SDF late scene so bursts depth-test against the composited bodies.',
        tests: ['impact-mist', 'webgpu/impact-mist.wgsl', 'webgpu/soft-fade', 'webgpu/blood-compare-main'].map(test),
      },
    },
  },
  {
    path: 'webgpu/post-processing',
    query: 'post-modules',
    entry: 'webgpu/post-aa',
    about: 'Scene capture, post-processing effects, temporal history and final output to the canvas.',
    start: [
      'Start at [createPostAa](pipeline.ts) for frame order and [contract.ts](contract.ts) for the controls. The all-off path calls the scene directly.',
      'The [game](../game-render-post.ts) selects the blud VHS preset. The factory starts with VHS off. Use `?vhs=off` for comparisons.',
      'Run `npm run context -- post-processing` for game wiring and visual checks.',
    ],
    tests: { 'Pipeline integration': [test('webgpu/post-aa')] },
    topics: {
      'post-capture': {
        modules: ['targets', 'viewport', 'contact-shadows', 'glow'],
        note: 'Keep the capture target stable across resizes. Shutter runs before glow and FXAA. Contact shadows read the original capture color and depth.',
        tests: ['webgpu/shutter-game-layer', 'webgpu/post-glow', 'webgpu/post-sscs.wgsl', 'webgpu/lab-renderer'].map(test),
      },
      'post-temporal': {
        modules: ['antialias', 'antialias.wgsl', 'camera', 'vhs', 'tuning', 'targets'],
        note: 'The old camera (off by default) takes the picture before VHS records it; its looks and curves are in camera-look.ts. VHS reads the previous input and replaces smear while enabled. Changing FXAA invalidates tape history because the input color space changes.',
        tests: ['webgpu/post-vhs', 'webgpu/post-vhs.wgsl', 'webgpu/vhs-panel', 'camera-look', 'webgpu/post-camera.wgsl', 'webgpu/camera-panel',
          'webgpu/shutter-game-layer'].map(test),
      },
      'post-fire': {
        modules: ['tongues', 'fire-volume', 'targets', 'antialias.wgsl'],
        note: 'Flame tongues and volumetric fire composite before shutter capture. Fire resolves at the march resolution and feeds heat to the blit.',
        tests: ['webgpu/post-tongues', 'webgpu/fire-volume-pack', 'webgpu/fire-volume-tuning', 'webgpu/fire-volume.wgsl'].map(test),
      },
      'post-output': {
        modules: ['output', 'blit.wgsl', 'distortion', 'viewport'],
        note: 'The blit decodes display color before the canvas encodes it again. Rotation reprojection can reuse a completed frame once at the same size.',
        tests: ['blast-refraction', 'webgpu/dynamite-panel', 'webgpu/fisheye', 'webgpu/post-contrast',
          'webgpu/post-flash-grade.wgsl', 'webgpu/reprojection', 'webgpu/lab-renderer'].map(test),
      },
    },
  },
  {
    path: 'webgpu/goo',
    query: 'goo-modules',
    entry: 'webgpu/goo-layer',
    about: 'Screen-space blood droplets, density fields and surface reconstruction.',
    start: [
      'Start at [createGooLayer](layer.ts) for the public controls and [resources.ts](resources.ts) for GPU ownership and disposal.',
      'Droplet quads add density into a shared field. Optional blur widens each peak before the surface shader applies the threshold that joins droplets.',
      'The factory starts with original reconstruction. [Game setup](../game-render-goo.ts) selects smooth by default.',
      'Run `npm run context -- goo` for the full path through the game and the visual checks.',
    ],
    tests: { 'Layer integration': [test('webgpu/goo-layer')] },
    topics: {
      'goo-upload': {
        modules: ['selection', 'upload', 'density', 'tuning'],
        note: 'Red stores density, green stores density times view depth and blue stores gut-weighted density. The node material reserves alpha for opacity.',
        tests: ['webgpu/goo-upload', 'webgpu/shutter-game-layer', 'webgpu/goo-strands'].map(test),
      },
      'goo-surface': {
        modules: ['field', 'surface.wgsl', 'smooth.wgsl', 'surface', 'low-resolution', 'uniforms', 'tuning'],
        note: 'Keep the CPU field sampler in sync with smooth reconstruction. Scale silhouette coverage by the density texels per output pixel.',
        tests: ['webgpu/blood-compare-main', 'webgpu/goo-presets', 'webgpu/game-state-goo'].map(test),
      },
      'goo-passes': {
        modules: ['passes', 'resources', 'targets', 'filters', 'filters.wgsl', 'uniforms', 'low-resolution', 'density', 'surface'],
        note: 'Clear resized targets before sampling. Shutter samples use the canonical density field. Only the normal scene path applies per-stream fusion.',
        tests: ['webgpu/shutter-game-layer', 'webgpu/blood-compare-main', 'webgpu/gpu-pass-timing'].map(test),
      },
    },
  },
  {
    path: 'collapse',
    about: 'Deterministic collapse triggers, ragdoll joint limits, self-collision and floor contact.',
    start: [
      'Start at [stepCollapse](state.ts) for the damage meter. [Motion](../motion/reaction.ts) supplies the signal.',
      '[Joint binding](../motion/joints.ts) builds limits from the rest pose. The [actor rig](../webgpu/actors/rig.ts) orders the solver passes.',
      'Run `npm run context -- ragdoll` for the full path through motion and actor code.',
    ],
    tests: { 'Collapse and motion': [test('collapse'), test('motion')] },
    topics: {
      'collapse-triggers': {
        modules: ['state', 'tuning'],
        note: 'A single lost leg allows a hop. A full meter, forced fall or loss of both legs triggers collapse.',
        tests: ['characters/gutcrawler-blob', 'explosion-aoe', 'slump-death', 'webgpu/wound-panel'].map(test),
      },
      'collapse-joints': {
        modules: ['ropes', 'braces', 'hips', 'spine', 'rotation', 'collisions', 'tuning'],
        note: 'Ropes only limit stretch. Braces limit compression too. Keep the rest pose clear of self-collision.',
        tests: ['collapse-braces', 'collapse-body', 'corpse-integrity', 'rig-bind', 'corpse-contact',
          'webgpu/game-actor-contact', 'webgpu/game-actor-corpse-steps', 'webgpu/wound-panel'].map(test),
      },
      'collapse-feet': {
        modules: ['hips', 'ankles', 'rotation', 'feet', 'floor'],
        note: 'Ankle springs run before floor contact. A foot plant pins the next step. Floor grip limits sliding.',
        tests: ['collapse-ankle', 'collapse-ground', 'slump-death', 'webgpu/game-actor-floor'].map(test),
      },
    },
  },
  {
    path: 'webgpu/spawn',
    entry: 'webgpu/game-spawn',
    about: 'Build the enemy cast, place actors and bind their views, minds and damage callbacks.',
    start: [
      'Start with [spawnEnemy](enemy.ts) for one actor or [spawnAll and rebuildCast](cast.ts) for the level.',
      'Use `npm run context -- enemy-spawning` to trace the path from a level spawn through the actor factory.',
    ],
    tests: { 'Spawn and rebuild': [test('webgpu/game-spawn')] },
    topics: {
      'spawn-placement': {
        modules: ['cast', 'placement'],
        note: 'Only zombie slots take the spawn override. Keep the authored height off the sector map.',
        tests: ['active-level', 'stress-spawns', 'sector-ground', 'floater-move', 'game-actor-sector-sight'].map(s => test('webgpu/' + s)),
      },
      'spawn-view': {
        modules: ['view', 'appearance', 'crowd'],
        note: 'Reserve the atlas slot after building the body, before creating the GPU view. Attach before scene registration.',
        tests: ['character-view', 'crowd-atlas', 'crowd-type', 'crowd-spawn', 'earlyz/earlyz-wiring',
          'march/body/blocks/post/shading-normal.wgsl'].map(s => test('webgpu/' + s)),
      },
      'spawn-behavior': {
        modules: ['mind', 'damage'],
        note: 'The registry name determines head damage rules. The motion profile selects the mind and its attacks.',
        tests: [test('webgpu/enemy-mind'), test('webgpu/game-head-shot'),
          ...actorTests('soldier', 'cultist', 'warbull', 'tallow', 'gibbet', 'bride', 'juggernaut', 'cerebrax', 'melt')],
      },
    },
  },
  {
    path: 'webgpu/flail',
    query: 'flail-modules',
    entry: 'webgpu/game-flail',
    about: 'Slot one swing timing, strike dispatch and the visible spike flail.',
    start: [
      'Run `npm run context -- flail` for the full path. [Game tick](../game-tick.ts) advances impact time once before [weapon step](../game-weapon-step.ts) supplies the scaled swing time to [the controller](controller.ts).',
      '[Swing timing](../flail-swing.ts) triggers a strike. [Hit selection](../flail-strike.ts) uses the aim ray and arc. The [drawn chain](chain-pose.ts) follows the impact key.',
      '[Weapon setup](../game-weapon-setup.ts) connects head hits to [head damage](../head-damage/README.md). If a split head declines a hit, stamp the ordinary crater at the unwarped point and keep the original world point for impulse and debris.',
    ],
    tests: { 'Swing timing': [test('webgpu/flail-swing')] },
    topics: {
      'flail-combat': {
        modules: ['controller', 'strike', 'tuning'],
        note: 'Dispatch each hit once. A swing that connects with several actors still applies one impact and one dose of blood.',
        tests: ['webgpu/flail-strike', 'webgpu/flail-impact', 'webgpu/game-flail-tear', 'webgpu/game-head-damage', 'head-split-cpu', 'flesh-bits', 'torn-lips'].map(test),
      },
      'flail-rig': {
        modules: ['controller', 'model', 'chain-pose', 'projection', 'tuning'],
        note: 'Use the primitive weapon until the mesh loads. Pin the ball on the strike frame and clear simulation history on a cancelled swing.',
        tests: ['webgpu/flail-chain', 'webgpu/flail-impact'].map(test),
      },
      'flail-rendering': {
        modules: ['model', 'blood-material', 'blur', 'warmup', 'chain-pose', 'tuning'],
        note: 'Exclude the hand from blood masks. Warm shutter pipelines on clones and measure ball speed on unscaled time with camera motion removed.',
        tests: ['webgpu/flail-blood', 'webgpu/flail-blur', 'webgpu/flail-chain'].map(test),
      },
    },
  },
  {
    path: 'webgpu/head-damage',
    query: 'head-damage-modules',
    entry: 'webgpu/game-head-damage',
    about: 'Apply head damage events, projectile bursts and attached pieces to live actors.',
    start: [
      'Run `npm run context -- head-damage` for the game path. [Weapon setup](../game-weapon-setup.ts) wires [flail strikes](../flail/strike.ts) and [projectile decisions](../game-head-shot.ts) into [the controller](controller.ts).',
      'Change thresholds and event order in the [region model](../../head-damage.ts). [Melee](melee.ts) consumes the events. Both melee and [burst](burst.ts) decline an open split head before creating damage state.',
      '[Actor state](actors.ts) stores the frame before deformation. [Weapon step](../game-weapon-step.ts) ticks the controller. Dispose pieces on head loss and restore eye glow before reusing an actor view.',
    ],
    tests: { 'Actor integration': [test('webgpu/game-head-damage')] },
    topics: {
      'head-melee': {
        modules: ['melee', 'craters', 'geometry', 'tuning', 'actors'],
        note: 'Keep one crater per region. Trace from the first hit anchor and limit depth against the posed skull before exposure.',
        tests: ['head-damage', 'head-crown', 'head-deform', 'webgpu/game-flail-tear', 'webgpu/flail-strike', 'head-split-cpu', 'flesh-bits'].map(test),
      },
      'head-eyes': {
        modules: ['eyes', 'attachments', 'melee', 'controller', 'debug', 'tuning'],
        note: 'Each eye uses one pooled piece. Track its socket through the posed prim, dispose the old piece on each transition and release it on retirement.',
        tests: ['head-damage', 'head-eye', 'head-pop', 'head-deform'].map(test),
      },
      'head-burst': {
        modules: ['burst', 'flaps', 'attachments', 'craters', 'geometry', 'actors', 'tuning', 'controller'],
        note: 'Deduplicate pellets by shot ID. Preserve the distinction between a glancing hit, a surviving split and a lethal burst.',
        tests: ['webgpu/game-head-shot', 'head-burst', 'head-damage-burst', 'head-deform-burst', 'head-flap', 'head-crown'].map(test),
      },
    },
  },
  {
    path: 'webgpu/chainsaw',
    query: 'chainsaw-modules',
    entry: 'webgpu/game-chainsaw',
    about: 'Slot 9 input, the saw in hand, continuous cuts, severing and torso slices.',
    start: [
      'Start at [createChainsawHarness](../game-chainsaw.ts) for tick order and [contract.ts](contract.ts) for public methods.',
      'Run `npm run context -- chainsaw` to trace the weapon across input, actor damage and rendering.',
      'Import [cut.ts](cut.ts) and [drift.ts](drift.ts) directly for shared rules without loading the weapon rig.',
    ],
    tests: { 'Weapon integration': [test('webgpu/game-chainsaw')] },
    topics: {
      'chainsaw-combat': {
        modules: ['angle', 'contact', 'drift', 'cut', 'bite', 'combat', 'blood', 'pose'],
        note: 'Apply the previous contact to aim before tracing. Grow the cut before resolving the beat and any kickback.',
        tests: [
          test('webgpu/saw-angle'), test('webgpu/saw-contact'), test('webgpu/saw-drift'), test('webgpu/saw-cut'),
          test('webgpu/saw-blood'), test('webgpu/saw-pose'), test('saw-bone'), test('webgpu/game-actor-saw-through'),
          test('webgpu/game-bleed'), test('webgpu/march/saw-walls'), test('webgpu/game-player-movement'),
        ],
      },
      'chainsaw-rig': {
        modules: ['rig', 'model', 'materials', 'chain-motion', 'grip', 'pose', 'angle', 'blood'],
        note: 'The hands and model load independently. Articulated links move with the chain while cached ribbons scroll their texture.',
        tests: [test('webgpu/chainsaw-grip'), test('webgpu/saw-chain-motion'), test('webgpu/saw-pose'), test('webgpu/saw-blood')],
      },
      'chainsaw-slice': {
        modules: ['slice', 'spill', 'spray', 'tissue', 'bite', 'combat', 'cut'],
        note: 'A torso stroke can span several wound slots. Try the original plane in the current body pose before falling back to the contact point.',
        tests: [
          test('webgpu/game-saw-slice'), test('webgpu/game-saw-spill'), test('webgpu/game-saw-spray'), test('webgpu/game-saw-tissue'),
          test('saw-slice'), test('saw-spill'), test('saw-tissue'),
        ],
      },
    },
  },
  {
    path: 'webgpu/actors',
    entry: 'webgpu/game-actor',
    about: 'Actor setup, simulation, movement, damage and death.',
    start: [
      'Start with [createZombieActor](../game-actor.ts) for wiring and [contract.ts](contract.ts) for public methods.',
      '[game-tick.ts](../game-tick.ts) calls [visibility.ts](visibility.ts) and [step.ts](step.ts) for the crowd.',
      'After a cut, read the current rig and rest body from the live state in [body.ts](body.ts).',
    ],
    tests: { 'Actor integration': [test('webgpu/game-actor')] },
    topics: {
      'actor-damage': {
        modules: ['hits', 'wounds', 'reactions', 'sever', 'death'],
        note: 'Follow hit or hitSlug through endHits. A blast applies collapse credit once and refreshes the pose before sever checks.',
        tests: actorTests('first-wound', 'bounded-wounds', 'bullet-time-hit', 'torso-slug', 'saw-through',
          'soldier', 'juggernaut', 'bride', 'cultist', 'warbull', 'contact'),
      },
      'actor-movement': {
        modules: ['decision', 'movement', 'navigation', 'rig', 'flesh'],
        note: 'Steer before stepMotion and correct the pose against the world afterwards.',
        tests: actorTests('decision', 'collision', 'floor', 'sector-sight', 'elbow', 'warbull', 'cerebrax', 'gibbet', 'tallow', 'soldier'),
      },
      'actor-death': {
        modules: ['death', 'corpse', 'burn', 'melt'],
        note: 'Corpse physics uses fixed substeps. Melting has an independent clock.',
        tests: actorTests('corpse-steps', 'contact', 'melt', 'soldier', 'cultist', 'tallow'),
      },
      'actor-tick': {
        modules: ['setup', 'visibility', 'step'],
        note: 'Visibility runs even on frozen frames. Replay gates asynchronous corpse baking.',
        tests: [test('webgpu/game-tick'), test('webgpu/demo-replay-determinism'), ...actorTests('decision', 'corpse-steps')],
      },
    },
  },
  {
    path: 'motion',
    about: 'Character motion from hit reactions to the final rig targets.',
    start: [
      'Read [stepMotion](step.ts) for execution order. [game-actor.ts](../webgpu/game-actor.ts) and [actor.ts](../actor.ts) call it.',
      'Stages share the inputs in [contract.ts](contract.ts). They refine the current targets and kicks in place.',
      'The injected RNG drives wandering. [rig.ts](../rig.ts) integrates the returned targets.',
    ],
    tests: {
      'Frame and profile': [test('motion'), test('motion-profile'), test('pose-motion')],
      'Gait and facing': [test('gait-pins'), test('facing-chain')],
      'Floor contact': [test('motion-floor')],
      'Game integration': [test('webgpu/game-actor')],
    },
  },
  {
    path: 'webgpu/sdf-layer',
    about: 'Forward SDF render targets, depth passes, temporal history and composition.',
    start: [
      'Start at [render.ts](render.ts) for pass order and [resources.ts](resources.ts) for resource creation.',
      '[layer.ts](layer.ts) connects settings to live state. [contract.ts](contract.ts) defines the public API.',
      'March alpha carries clip depth. Keep the mesh and flesh field histories aligned when changing resolution or cadence.',
    ],
    tests: {
      'Layer and warmup': [test('webgpu/sdf-layer'), 'scripts/march-private-seed-guard.test.ts'],
      'Temporal history': [test('webgpu/field-render'), test('webgpu/temporal-start'), test('webgpu/temporal-accum'), test('webgpu/adaptive-checker')],
      'Depth seed': [test('webgpu/earlyz/seed-pass'), test('webgpu/earlyz/seed-gate'), test('webgpu/earlyz/seed-depth.wgsl')],
      'Output': [test('webgpu/upscale/upscale-stage'), test('webgpu/post-aa')],
    },
  },
  {
    path: 'webgpu/zombie-gpu',
    about: 'WebGPU body, crowd and chunk views and their march bindings.',
    start: [
      'For a posed body, start at [createZombieGpuView](body-view.ts). Follow [body-passes.ts](body-passes.ts) for depth and refine.',
      'For shared draws, start at [createCrowdMaterial](crowd-material.ts) or [createChunkGpuView](chunk-view.ts).',
      'Check [march-material.ts](march-material.ts) against the [WGSL](../march/) when changing named inputs.',
    ],
    tests: {
      'View and crowd records': [test('webgpu/zombie-gpu'), test('webgpu/crowd-records')],
      'Uploads': [test('strand-wiring'), test('entrails-gates')],
      'Material bindings': [
        test('webgpu/zombie-gpu-burn'),
        test('webgpu/march/body/blocks/post/body-grain.wgsl'),
        test('webgpu/march/body/blocks/post/shading-normal.wgsl'),
      ],
      'Shader initialization': ['scripts/march-private-seed-guard.test.ts', test('webgpu/earlyz/flag-off-node-ids')],
    },
  },
];

// The entrypoint and shared files (e.g. actor body and contract) affect every topic.
// New or removed modules default to broad coverage until explicitly assigned.
export function subsystemTests(changed) {
  const tests = new Set();
  for (const { path, entry = path, tests: groups, topics = {} } of subsystems) {
    const prefix = `${ROOT}/${path}/`;
    for (const file of changed) {
      const isEntry = file === `${ROOT}/${entry}.ts`;
      if (!isEntry && !(file.startsWith(prefix) && file.endsWith('.ts'))) continue;
      for (const suite of Object.values(groups).flat()) tests.add(suite);
      const name = file.slice(prefix.length, -3);
      const all = Object.values(topics);
      const matched = isEntry ? [] : all.filter(topic => topic.modules.includes(name));
      for (const topic of matched.length ? matched : all) {
        for (const suite of topic.tests) tests.add(suite);
      }
    }
  }
  return tests;
}
