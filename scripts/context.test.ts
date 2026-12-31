// scripts/context.test.ts
//
// Keep the navigation command aligned with module ownership and local checks.
import { describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './module-index';
import { run } from './context';
import { formatContext } from './context/format';
import { changedFiles } from './context/changed.mjs';
import { inspectSource } from './context/graph.mjs';
import { features } from './context/features';
import { contextFor, contextForChanges, listTopics, snapshot } from './context/lookup';
import { testsForFiles } from './test-selection.mjs';

const graph = snapshot();
const lookup = (query: string) => contextFor(query, graph);
const gpu = `${ROOT}/webgpu`;

describe('source context', () => {
  it('resolves every listed topic to existing modules and the same suites as test:changed', () => {
    const topics = listTopics();
    expect(new Set(topics).size).toBe(topics.length);
    for (const name of topics) {
      const { modules, tests } = lookup(name);
      expect(modules.length, name).toBeGreaterThan(0);
      expect(tests.length, name).toBeGreaterThan(0);
      expect(tests).toEqual(testsForFiles(new Set(modules.map(m => `${ROOT}/${m.path}`)), graph.tests));
    }
  });

  it('leads from damage to the hit handler, related state, rules and tests', () => {
    const info = lookup('actor-damage');
    expect(info.entry).toBe('webgpu/game-actor.ts');
    expect(info.modules[0]?.path).toBe('webgpu/actors/hits.ts');
    expect(info.modules[0]?.functions[0]).toMatch(/^createActorHits:\d+$/);
    expect(info.modules[0]?.dependencies).toContain('webgpu/actors/wounds.ts');
    expect(info.tests).toContain(`${gpu}/game-actor.test.ts`);
    expect(info.tests).toContain(`${gpu}/game-actor-saw-through.test.ts`);
    expect(formatContext(info)).toContain('endHits');
  });

  it('handles repo paths, active-tree paths and individual modules outside guided directories', () => {
    const file = lookup(`${gpu}/sdf-layer/render.ts`);
    expect(file.modules).toEqual(lookup('webgpu/sdf-layer/render.ts').modules);
    expect(file.modules).toHaveLength(1);
    expect(file.tests).toContain(`${gpu}/earlyz/seed-pass.test.ts`);
    expect(lookup('webgpu/game-tick.ts').tests).toContain(`${gpu}/game-tick.test.ts`);
    expect(lookup('motion/step').modules[0]?.dependencies).toContain('motion/locomotion.ts');
  });

  it('rejects unknown paths without guessing an owner', () => {
    expect(() => lookup('unknown-topic')).toThrow(/--list/);
    expect(() => lookup('../package.json')).toThrow(/Unknown/);
  });
});

describe('feature and source discovery', () => {
  const json = (...args: string[]) => JSON.parse(run([...args, '--json'], graph));

  it('links ordered roles and manual checks to files that exist', () => {
    for (const [name, feature] of Object.entries(features)) {
      const info = lookup(name);
      expect(info.modules.map(m => m.role)).toEqual(Object.keys(feature.steps));
      for (const prefix of feature.prefixes ?? []) {
        expect([...graph.modules.keys()].some(p => p.startsWith(prefix)), prefix).toBe(true);
      }
      for (const check of info.checks) expect(existsSync(check.split(' ')[1]!), check).toBe(true);
    }
    const output = run(['chainsaw'], graph);
    expect(output).toContain('bleed key');
    expect(output).toContain('chainsaw-combat, chainsaw-rig, chainsaw-slice');
    expect(output).toContain('game-chainsaw.test.ts');
    expect(output).toContain('chainsaw-gate.mjs');
  });

  it('opens the best match for a task and offers ranked alternatives through --search', () => {
    expect(json('change how a chainsaw bite bleeds').query).toBe('chainsaw');
    expect(json('enemy losing a limb').query).toBe('dismemberment');
    expect(json('actor damage').query).toBe('actor-damage');
    expect(json('undead soldier elf ears').query).toBe('character-skins');
    expect(lookup('webgpu/dream-soldier-head.ts').features).toContain('character-skins');
    expect(lookup('webgpu/chainsaw/drift.ts').features).toContain('chainsaw');
    const results = json('--search', 'blood landing on walls');
    expect(results[0].target).toBe('blood');
    expect(results.length).toBeGreaterThan(1);
    expect(json('--search', 'zzzzzzzz')).toEqual([]);
  });

  it.each([
    'where is the CPU signed distance to a body calculated',
    'change the primitive limit for characters',
    'check bones sticking out of the skin',
    'why do organs poke through intact flesh',
  ])('finds the reference body field and its validation checks for "%s"', query => {
    const info = json(query);
    expect(info.query).toBe('body-field');
    expect(info.entry).toBe('validate.ts');
    expect(info.guide).toBe('body-field/README.md');
    expect(info.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'body-field/limits.ts', 'body-field/primitive.ts', 'body-field/distance.ts',
      'body-field/containment.ts', 'body-field/validation.ts', 'body-field.ts', 'webgpu/march/map-body.wgsl.ts',
    ]));
    expect(info.tests).toContain(ROOT + '/body-field.test.ts');
  });

  it.each([
    'add a new shape to the blob format',
    'where is the Blobforge compiler',
    'where does a .blob become a character body',
    'parse a new modifier on a blob part',
    'compile a character face and palette',
  ])('traces .blob authoring from source to built body for "%s"', query => {
    const info = json(query);
    expect(info.query).toBe('blob-authoring');
    expect(info.entry).toBe('blob-parse.ts');
    expect(info.guide).toBe('blob-parse/README.md');
    expect(info.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'blob-ast.ts', 'blob-parse/parts.ts', 'blob-compile.ts', 'blob-compile/shape-checks.ts',
      'blob-compile/primitive.ts', 'blob-compile/body.ts', 'blob-emit.ts', 'build-body.ts',
    ]));
    expect(info.tests).toContain(ROOT + '/blob-emit.test.ts');
    expect(info.tests).toContain(ROOT + '/blob-compile.test.ts');
  });

  it('finds the per-cluster shader ceiling from an authoring question', () => {
    const info = json('change the maximum number of primitives per limb');
    expect(info.query).toBe('field-limits');
    expect(info.modules[0].path).toBe('body-field/limits.ts');
    expect(info.tests).toContain(ROOT + '/pack.test.ts');
  });

  it('keeps the accelerated shot field addressable separately from the reference guide', () => {
    const fast = lookup('body-field.ts');
    expect(fast.modules.map(m => m.path)).toEqual(['body-field.ts']);
    expect(fast.features).toContain('body-field');
    expect(lookup('body-field/primitive.ts').entry).toBe('validate.ts');
  });

  it('routes internal field, parser and compiler edits to focused checks', () => {
    const bones = lookup('body-field/containment.ts');
    expect(bones.tests).toContain(ROOT + '/flesh-above.test.ts');
    expect(bones.tests).not.toContain(ROOT + '/rest-space.test.ts');
    const parts = lookup('blob-parse/parts.ts');
    expect(parts.features).toContain('blob-authoring');
    expect(parts.tests).toContain(ROOT + '/blob-box-e2e.test.ts');
    expect(parts.tests).not.toContain(ROOT + '/blob-face-sheet.test.ts');
    const face = lookup('blob-compile/face.ts');
    expect(face.features).toContain('blob-authoring');
    expect(face.guide).toBe('blob-compile/README.md');
    expect(face.tests).toContain(ROOT + '/blob-face-sheet.test.ts');
    expect(face.tests).not.toContain(ROOT + '/shell-warp.test.ts');
  });

  it.each([
    'flail swing hits an enemy',
    'adjust the spike flail reach',
    'why does the flail chain blur',
  ])('finds the flail from swing to contact and presentation for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('flail');
    expect(result.guide).toBe('webgpu/flail/README.md');
    expect(result.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'webgpu/flail-swing.ts', 'webgpu/flail-strike.ts', 'webgpu/flail/strike.ts',
      'webgpu/head-damage/melee.ts', 'webgpu/flail/chain-pose.ts', 'webgpu/flail/blur.ts',
    ]));
    expect(result.checks).toContainEqual(expect.stringContaining('flail-gate.mjs'));
  });

  it.each([
    'melee head damage',
    'change when the eyes pop out',
    'why does a slug burst the head',
    'flail hits to the face expose the skull',
  ])('distinguishes the head damage controller from the pure model for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('head-damage');
    expect(result.guide).toBe('webgpu/head-damage/README.md');
    expect(result.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'head-damage.ts', 'webgpu/head-damage/melee.ts', 'webgpu/head-damage/eyes.ts',
      'webgpu/game-head-shot.ts', 'webgpu/head-damage/burst.ts',
    ]));
    expect(result.checks).toContainEqual(expect.stringContaining('head-damage-gate.mjs'));
    expect(result.checks).toContainEqual(expect.stringContaining('head-burst-gate.mjs'));
  });

  it('selects focused suites for weapon presentation, head hits and projectile damage', () => {
    expect(lookup('head-damage.ts').entry).toBe('head-damage.ts');
    const blur = lookup('flail/blur.ts');
    expect(blur.features).toContain('flail');
    expect(blur.tests).toContain(gpu + '/flail-blur.test.ts');
    expect(blur.tests).not.toContain(ROOT + '/head-split-cpu.test.ts');
    expect(lookup('flail/strike.ts').tests).toContain(ROOT + '/head-split-cpu.test.ts');
    const eyes = lookup('webgpu/head-damage/eyes.ts');
    expect(eyes.features).toContain('head-damage');
    expect(eyes.tests).toContain(ROOT + '/head-eye.test.ts');
    expect(eyes.tests).not.toContain(ROOT + '/head-flap.test.ts');
    expect(lookup('head-burst').tests).toContain(gpu + '/game-head-shot.test.ts');
  });

  it.each([
    'how do bones follow rig joints',
    'change how the jaw attaches to the skull',
    'where are elbow and knee bend limits',
  ])('traces rig binding through the live actor for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('rigging');
    expect(result.guide).toBe('rig-bind/README.md');
    expect(result.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'rig-bind/bind.ts', 'rig-bind/bends.ts', 'webgpu/actors/sever.ts', 'webgpu/actors/rig.ts',
      'rig-bind/apply.ts', 'rig-bind/head-pose.ts', 'rig-bind/bounds.ts',
    ]));
    expect(result.tests).toContain(ROOT + '/rig-bind-bones.test.ts');
  });

  it.each([
    'change zombie walking gait',
    'why do feet slide when walking',
    'make a wounded zombie limp',
    'adjust the stride speed of a running enemy',
  ])('traces gait selection through foot planting for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('locomotion');
    expect(result.guide).toBe('gait/README.md');
    expect(result.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'motion-profile.ts', 'motion/stride.ts', 'gait/step.ts', 'gait/phase.ts',
      'gait/legs.ts', 'motion/plants.ts', 'webgpu/actors/rig.ts',
    ]));
    expect(result.tests).toContain(ROOT + '/gait-pins.test.ts');
  });

  it('routes internal rig and gait edits to the matching topic suites', () => {
    const jaw = lookup('rig-bind/head-pose.ts');
    expect(jaw.features).toContain('rigging');
    expect(jaw.tests).toContain(ROOT + '/jaw.test.ts');
    expect(jaw.tests).not.toContain(ROOT + '/elbow-bend.test.ts');
    const legs = lookup('gait/legs.ts');
    expect(legs.features).toContain('locomotion');
    expect(legs.tests).toContain(ROOT + '/motion-floor.test.ts');
    expect(legs.tests).not.toContain(ROOT + '/carry.test.ts');
    expect(lookup('gait-profiles').tests).toContain(ROOT + '/goblin-gait.test.ts');
    expect(lookup('rig-joints').tests).toContain(ROOT + '/elbow-bend.test.ts');
  });

  it.each([
    'change how zombie bones and organs are rendered',
    'skeleton mesh renderer',
    'how do organs render',
  ])('opens the forward skeleton guide for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('skeleton');
    expect(result.entry).toBe('webgpu/skeleton-spike/mesh-renderer.ts');
    expect(result.guide).toBe('webgpu/skeleton-spike/renderer/README.md');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/game-render-frame.ts' }));
    expect(result.tests).toContain(gpu + '/skeleton-spike/mesh-renderer.test.ts');
    expect(result.checks).toContainEqual(expect.stringContaining('skeleton-compare.mjs'));
  });

  it.each([
    ['redo skeletons for different characters', 'skeleton-cast', 'skeleton-spike/skeleton-kit'],
    ['inconsistent skeletons across characters', 'skeleton-cast', 'skeleton-spike/skull-cast'],
    ['floating skeleton after gibbing', 'skeleton-retirement', 'game-gib-spawn'],
    ['characters leave a floating skeleton', 'skeleton-retirement', 'bone-instancer'],
  ])('routes "%s" to %s', (query, guide, module) => {
    const result = json(query);
    expect(result.query).toBe(guide);
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/' + module + '.ts' }));
  });

  it('routes floating bones after dynamite to the detached piece and its floor contact', () => {
    const result = json('floating skeleton after gibbing zombie variants with dynamite');
    expect(result.query).toBe('skeleton-retirement');
    for (const path of ['extent.ts', 'gib-chunks.ts', 'webgpu/game-gib-pieces.ts']) {
      expect(result.modules).toContainEqual(expect.objectContaining({ path }));
    }
  });

  it('selects skeleton integration tests plus the affected rendering topic', () => {
    const dir = 'webgpu/skeleton-spike/renderer/';
    const batches = lookup(dir + 'batches.ts');
    expect(batches.tests).toContain(gpu + '/skeleton-spike/mesh-renderer.test.ts');
    expect(batches.tests).toContain(gpu + '/skeleton-spike/segment-instance.test.ts');
    expect(batches.tests).not.toContain(gpu + '/skeleton-spike/sculpt-explode.test.ts');
    expect(lookup(dir + 'fragments.ts').tests).toContain(gpu + '/skeleton-spike/sculpt-explode.test.ts');
    expect(lookup('skeleton-materials').tests).toContain(gpu + '/skeleton-spike/sculpt-default-pin.test.ts');
    expect(lookup('skeleton-visibility').tests).toContain(gpu + '/skeleton-spike/organ-reach.test.ts');
    expect(lookup('skeleton-modules').modules.every(m => m.path.startsWith(dir))).toBe(true);
  });

  it.each([
    'make dynamite blast tear a body into pieces',
    'change how many gibs an explosion releases',
    'why do chunks snap back after a rupture',
    'change the gibbing animation',
  ])('follows the blast from scheduling through release for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('gibbing');
    expect(result.guide).toBe('gib-parts/README.md');
    expect(result.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'webgpu/game-gib-spawn.ts', 'gib-parts/budget.ts', 'gib-tear/frame.ts',
      'gib-parts/release.ts', 'webgpu/game-gib-actor.ts', 'webgpu/game-gib-step.ts',
    ]));
    expect(result.tests).toContain(ROOT + '/gib-rupture.test.ts');
    expect(result.checks).toContainEqual(expect.stringContaining('sdf-gib-rupture.mjs'));
  });

  it('keeps piece planning, rupture and release tests focused on the edited stage', () => {
    const budget = lookup('gib-parts/budget.ts');
    expect(budget.features).toContain('gibbing');
    expect(budget.tests).toContain(gpu + '/game-gib-spawn.test.ts');
    expect(budget.tests).not.toContain(gpu + '/gib-asset-deform-regression.test.ts');
    const spin = lookup('gib-tear/spin.ts');
    expect(spin.guide).toBe('gib-tear/README.md');
    expect(spin.tests).toContain(ROOT + '/gib-rupture.test.ts');
    expect(spin.tests).toContain(gpu + '/gib-asset-deform-regression.test.ts');
    expect(spin.tests).not.toContain(gpu + '/game-gib-spawn.test.ts');
    expect(lookup('gib-release').tests).toContain(ROOT + '/gib-switch.test.ts');
  });

  it('points from visual effects to both game entrypoints', () => {
    const result = json('visual effects');
    expect(result.query).toBe('effects');
    expect(result.modules.map((m: { path: string }) => m.path)).toEqual(expect.arrayContaining([
      'webgpu/explosion-vfx.ts', 'webgpu/impact-splash.ts',
    ]));
  });

  it.each([
    'change how an explosion looks',
    'change how explosion smoke fades',
    'adjust the explosion shockwave ring',
  ])('opens the game explosion guide and seam check for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('explosion');
    expect(result.entry).toBe('webgpu/explosion-vfx.ts');
    expect(result.guide).toBe('webgpu/explosion/README.md');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/explosion/envelopes.ts' }));
    expect(result.tests).toContain(gpu + '/explosion-vfx.test.ts');
    expect(result.checks).toContainEqual(expect.stringContaining('explosion-seam-check.mjs'));
  });

  it.each([
    'change blood impact splash',
    'change blood splash',
    'adjust baked blood sheets',
    'blood spray',
  ])('opens the hit burst guide and sheet capture for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('impact-splash');
    expect(result.entry).toBe('webgpu/impact-splash.ts');
    expect(result.guide).toBe('webgpu/splash/README.md');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/splash/sheets.ts' }));
    expect(result.tests).toContain(gpu + '/impact-splash.test.ts');
    expect(result.checks).toContainEqual(expect.stringContaining('blood-sheet-capture.mjs'));
  });

  it('routes internal effects edits to integration and topic-specific tests', () => {
    const warp = lookup('explosion/warp');
    expect(warp.tests).toContain(gpu + '/explosion-vfx.test.ts');
    expect(warp.tests).toContain(gpu + '/soft-fade.test.ts');
    expect(warp.tests).not.toContain(gpu + '/game-state-dynamite.test.ts');
    expect(lookup('explosion/pool').tests).toContain(ROOT + '/explosion-aoe.test.ts');
    const sheets = lookup('splash/sheets');
    expect(sheets.tests).toContain(gpu + '/impact-splash.test.ts');
    expect(sheets.tests).toContain(ROOT + '/blood-sheet-cards.test.ts');
    expect(sheets.tests).not.toContain(gpu + '/impact-mist.wgsl.test.ts');
    expect(lookup('splash/upload').tests).toContain(gpu + '/impact-mist.wgsl.test.ts');
  });

  it('routes pump and wrist work to the weapon and shared arm guides', () => {
    const pump = json('reliquary shotgun reload');
    expect(pump.query).toBe('pump-shotgun');
    expect(pump.entry).toBe('webgpu/game-pump.ts');
    expect(pump.tests).toContain(gpu + '/pump-cycle.test.ts');
    expect(pump.tests).toContain(gpu + '/game-weapon-rig.test.ts');
    const arms = json('goblin wrist joints');
    expect(arms.query).toBe('goblin-arms');
    expect(arms.entry).toBe('webgpu/game-arms.ts');
    expect(arms.tests).toContain(gpu + '/game-arms-math.test.ts');
    expect(arms.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/chainsaw/grip.ts' }));
    expect(lookup('pump-hand').features).toEqual(expect.arrayContaining(['pump-shotgun', 'goblin-arms']));
  });

  it('traces the Dynamic FOV menu through motion and weapon framing', () => {
    const result = json('dynamic fisheye weapon FOV');
    expect(result.query).toBe('fov');
    expect(result.entry).toBe('webgpu/game-fov.ts');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/game-render-controls.ts' }));
    expect(result.tests).toContain(gpu + '/game-fov.test.ts');
  });

  it.each([
    'change post processing anti aliasing',
    'adjust VHS smear',
    'change shutter capture order',
    'change FXAA before VHS',
  ])('opens the post-processing guide and shutter check for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('post-processing');
    expect(result.entry).toBe('webgpu/post-aa.ts');
    expect(result.guide).toBe('webgpu/post-processing/README.md');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/post-processing/pipeline.ts' }));
    expect(result.tests).toContain(gpu + '/shutter-game-layer.test.ts');
    expect(result.checks).toContainEqual(expect.stringContaining('sdf-shutter-game-check.mjs'));
  });

  it('routes post-processing edits to their source guards and effect tests', () => {
    expect(lookup('webgpu/post-aa.ts').tests).toContain(gpu + '/shutter-game-layer.test.ts');
    expect(lookup('post-modules').modules.every(m => m.path.startsWith('webgpu/post-processing/'))).toBe(true);
    const pipeline = lookup('post-processing/pipeline').modules[0]!;
    expect(pipeline.directTests).toContain(gpu + '/shutter-game-layer.test.ts');
    const tape = lookup('post-processing/vhs');
    expect(tape.modules[0]!.directTests).toContain(gpu + '/post-aa.test.ts');
    expect(tape.tests).toContain(gpu + '/post-vhs.wgsl.test.ts');
    expect(tape.tests).not.toContain(gpu + '/fire-volume-pack.test.ts');
    expect(lookup('post-fire').tests).toContain(gpu + '/fire-volume.wgsl.test.ts');
    expect(lookup('post-output').tests).toContain(ROOT + '/blast-refraction.test.ts');
  });

  it.each([
    'change how blood goo blends droplets',
    'smooth goo reconstruction',
    'blood density threshold',
  ])('opens the goo rendering path and capture checks for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('goo');
    expect(result.entry).toBe('webgpu/goo-layer.ts');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/goo/density.ts' }));
    expect(result.tests).toContain(gpu + '/shutter-game-layer.test.ts');
    expect(result.checks).toContainEqual(expect.stringContaining('goo-capture.mjs'));
  });

  it('routes goo edits to the local guide, focused tests and source guards', () => {
    expect(lookup('webgpu/goo-layer.ts').tests).toContain(gpu + '/shutter-game-layer.test.ts');
    expect(lookup('goo').guide).toBe('webgpu/goo/README.md');
    expect(lookup('goo-modules').modules.every(m => m.path.startsWith('webgpu/goo/'))).toBe(true);
    expect(lookup('goo/upload').modules[0]!.directTests).toContain(gpu + '/shutter-game-layer.test.ts');
    expect(lookup('goo/density').modules[0]!.directTests).toContain(gpu + '/goo-layer.test.ts');
    expect(lookup('goo/field').tests).toContain(gpu + '/goo-presets.test.ts');
    expect(lookup('goo/field').tests).not.toContain(gpu + '/goo-strands.test.ts');
  });

  it.each([
    'spawn a new enemy',
    'spawn an enemy',
    'change how a zombie spawns',
    'change enemy spawn location',
  ])('opens the spawn path and its tests for "%s"', query => {
    const result = json(query);
    expect(result.query).toBe('enemy-spawning');
    expect(result.entry).toBe('webgpu/game-spawn.ts');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'webgpu/spawn/enemy.ts' }));
    expect(result.tests).toContain(gpu + '/game-spawn.test.ts');
  });

  it('distinguishes spawning gibs and chasing the player from spawning an enemy', () => {
    expect(json('spawn gibs').entry).toBe('webgpu/game-gib-spawn.ts');
    expect(json('zombie chase player').query).toBe('enemy-ai');
    expect(json('enemies stuck in doorway').query).toBe('enemy-ai');
    expect(json('soldier firing').query).toBe('soldier');
    expect(json('soldier recoil').query).toBe('soldier');
    expect(json('imp leap').query).toBe('stalker');
    expect(json('stalker').entry).toBe('stalk-brain.ts');
    expect(json('dead body mesh').query).toBe('body-meshes');
  });

  it('routes spawn changes to integration tests, focused suites and raw source guards', () => {
    const placement = lookup('spawn/placement').tests;
    expect(placement).toContain(gpu + '/game-spawn.test.ts');
    expect(placement).toContain(gpu + '/floater-move.test.ts');
    expect(placement).not.toContain(gpu + '/game-head-shot.test.ts');
    expect(lookup('spawn/damage').modules[0]!.directTests).toContain(gpu + '/game-head-shot.test.ts');
    expect(lookup('spawn/appearance').modules[0]!.directTests).toContain(
      gpu + '/march/body/blocks/post/shading-normal.wgsl.test.ts');
  });

  it.each([
    ['ragdoll foot planting', 'feet', 'collapse-ground'],
    ['stop a corpse sliding on the floor', 'floor', 'collapse-ground'],
    ['change the collapse damage meter', 'state', 'collapse'],
    ['ragdoll self collision', 'collisions', 'collapse-body'],
  ])('finds the ragdoll solver and relevant test for "%s"', (query, owner, suite) => {
    const result = json(query);
    expect(result.query).toBe('ragdoll');
    expect(result.entry).toBe('collapse.ts');
    expect(result.modules).toContainEqual(expect.objectContaining({ path: 'collapse/' + owner + '.ts' }));
    expect(result.tests).toContain(ROOT + '/' + suite + '.test.ts');
  });

  it('routes shared leg geometry to joint and foot tests without widening a foot-only edit', () => {
    const hips = lookup('collapse/hips').tests;
    expect(hips).toContain(ROOT + '/collapse-body.test.ts');
    expect(hips).toContain(ROOT + '/collapse-ankle.test.ts');
    expect(lookup('collapse/feet').tests).not.toContain(ROOT + '/collapse-body.test.ts');
  });

  it('finds exact exported names and their source lines', () => {
    expect(json('--symbol', 'createZombieActor')).toContainEqual(expect.objectContaining({
      path: 'webgpu/game-actor.ts', line: expect.any(Number),
    }));
    expect(json('--symbol', 'SAW_LOOK').map((s: { path: string }) => s.path)).toEqual(
      expect.arrayContaining(['webgpu/game-chainsaw.ts', 'webgpu/chainsaw/model.ts']));
    expect(json('--symbol', 'createZombie')).toEqual([]);
  });

  it('discovers reverse imports and all direct chainsaw tests in both commands', () => {
    const file = 'webgpu/game-chainsaw.ts';
    expect(json(file, '--callers')).toContain('webgpu/game-weapon-setup.ts');
    expect(json(file, '--deps')).toContain('webgpu/chainsaw/combat.ts');
    expect(json('chainsaw', '--deps')).not.toContain('webgpu/chainsaw/combat.ts');
    expect(json('chainsaw/slice', '--callers')).toContain('webgpu/game-state-bake.ts');
    const suites = json(file, '--tests');
    expect(suites).toEqual(testsForFiles(new Set([ROOT + '/' + file])));
    for (const name of ['chainsaw-grip', 'saw-chain-motion', 'game-chainsaw']) {
      expect(suites).toContain(gpu + '/' + name + '.test.ts');
    }
  });

  it('separates the cross-directory chainsaw guide from local ownership and routes shared modules', () => {
    expect(lookup('chainsaw').tests).toContain(ROOT + '/cut-wound.test.ts');
    expect(lookup('chainsaw').guide).toBe('webgpu/chainsaw/README.md');
    expect(lookup('chainsaw').modules.some(m => m.path === 'webgpu/actors/sever.ts')).toBe(true);
    expect(lookup('chainsaw-modules').modules.every(m => m.path.startsWith('webgpu/chainsaw/'))).toBe(true);
    const bite = lookup('chainsaw/bite').tests;
    expect(bite).toContain(gpu + '/game-chainsaw.test.ts');
    expect(bite).toContain(gpu + '/game-saw-slice.test.ts');
    expect(bite).not.toContain(gpu + '/chainsaw-grip.test.ts');
    expect(lookup('chainsaw/model').tests).toContain(gpu + '/chainsaw-grip.test.ts');
  });

  it('handles re-exports, type imports, index files, JS extensions and literal lazy imports', () => {
    const result = inspectSource('a/view.ts', [
      "import type { T } from './types';",
      "export { x as value } from '../lib';",
      "export const lazy = () => import('./lazy.js');",
      "import './types'; // import './fake'",
      "import 'three';",
    ].join('\n'), new Set(['a/types.ts', 'lib/index.ts', 'a/lazy.ts', 'a/fake.ts']));
    expect(result.dependencies).toEqual(['a/types.ts', 'lib/index.ts', 'a/lazy.ts']);
    expect(result.symbols.map(s => s.name)).toEqual(['value', 'lazy']);
  });

  it('rejects invalid switches and ambiguous combinations', () => {
    for (const args of [['--callers'], ['--base', 'main'], ['--changed', '--base'],
      ['--changed', '--list'], ['--wrong'], ['--symbol', 'x', '--deps']]) {
      expect(() => run(args, graph)).toThrow();
    }
  });
});

describe('branch context', () => {
  it('reports features, importers, rules, manual checks and guards for changes', () => {
    const info = contextForChanges(new Set([gpu + '/game-chainsaw.ts', 'TASKS.md']), 'HEAD', graph);
    expect(info.features).toContain('chainsaw');
    expect(info.callers).toContain('webgpu/game-weapon-setup.ts');
    expect(info.tests).toContain('scripts/context.test.ts');
    expect(info.tests).toContain(gpu + '/chainsaw-grip.test.ts');
    expect(info.notes.join(' ')).toContain('bleed key');
    expect(formatContext(info)).toContain('chainsaw-gate.mjs');
    expect(formatContext(info)).toContain('TASKS.md');
    expect(contextForChanges(new Set([gpu + '/chainsaw-grip.test.ts']), 'HEAD', graph).features).toContain('chainsaw');
    expect(formatContext(contextForChanges(new Set(), 'HEAD', graph))).toContain('No changed files');
  });

  it('includes committed, staged, unstaged, deleted and new paths from the merge base', () => {
    const cwd = mkdtempSync(join(tmpdir(), 'blud-context-'));
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.org',
      '-c', 'commit.gpgsign=false', ...args], { cwd });
    const write = (path: string, data = 'one') => writeFileSync(join(cwd, path), data);
    try {
      git('init', '-q');
      write('deleted'); write('tracked');
      git('add', '.'); git('commit', '-qm', 'base');
      git('branch', 'base');
      write('committed');
      git('add', '.'); git('commit', '-qm', 'feature');
      git('mv', 'deleted', 'staged');
      write('tracked', 'two'); write('new file');
      expect([...changedFiles('base', cwd)]).toEqual(['committed', 'deleted', 'new file', 'staged', 'tracked']);
      expect(() => changedFiles('--help', cwd)).toThrow();
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  });
});
