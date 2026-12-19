// src/lab/sdf-zombie/webgpu/earlyz/earlyz-wiring.test.ts
//
// SOURCE PINS for the early-Z boot ORDER in game-main.ts (spec 2026-10-01). main() has no unit
// seam, and the order is what makes the flag safe: the deferred guard must run after bootEarlyz
// (or bootEarlyz would overwrite it) and before anything builds a front mesh or the seed quad,
// and the seed waits for the final crowd decision. Task 11's smoke verifies the behaviour in the
// browser; this keeps a refactor from silently reordering it.
import { describe, it, expect } from 'vitest';
import source from '../game-main?raw';
import crowd from '../game-crowd-setup?raw';
import forward from '../game-render-forward?raw';
import warmup from '../game-render-warmup?raw';

/** Index of the single occurrence of `needle`; throws if it is missing or ambiguous, so a moved
 *  or duplicated anchor fails loudly instead of pinning the wrong line. */
function only(needle: string, text = source): number {
  const a = text.indexOf(needle);
  if (a < 0) throw new Error(`anchor not found: ${needle}`);
  if (text.indexOf(needle, a + needle.length) >= 0) throw new Error(`anchor is not unique: ${needle}`);
  return a;
}

describe('early-Z boot order in game-main.ts (source pins)', () => {
  const boot = only('if (EARLYZ_FLAG) await bootEarlyz(ctx);');
  // The string literal, not the comment above it that quotes the same words.
  const guard = only("'stage 1 is legacy-route only (deferred renderer)'");
  const accumGuard = only("'stage 1 excludes temporal accumulation boots (far pass)'");
  const setup = only('setupCrowd(ctx);');
  const crowdOff = only("'crowd path off (stage 1 is crowd-only)'", crowd);
  const seed = only('setEarlyzSeed(', crowd);
  // The first crowd type is made by spawnEnemy (game-spawn.ts since 2026-10-07), which main()
  // first reaches through the boot's spawnAll.
  const firstType = only('spawnAll(ctx, ctx.boot.errors);');

  it('boots early-Z, then the deferred/accum guard, then the crowd-off check, then the seed, then the first crowd type', () => {
    expect(boot).toBeLessThan(guard);
    expect(boot).toBeLessThan(accumGuard);
    expect(Math.max(guard, accumGuard)).toBeLessThan(setup);
    expect(crowdOff).toBeLessThan(seed);
    expect(setup).toBeLessThan(firstType);
    expect(crowd).not.toContain('crowdTypeFor(');
    expect(source).not.toContain('crowdTypeFor(');
  });

  it('turns early-Z off under the deferred renderer and for ?accum=1 boots in one guarded block', () => {
    const start = source.lastIndexOf('\n  if (', guard);
    const block = source.slice(start, accumGuard + 200);
    expect(block).toContain('if (ctx.crowd.earlyz.on && (ctx.boot.deferredMode || isAccumBoot())) {');
    expect(block).toContain('ctx.crowd.earlyz.on = false;');
    // one block: both reasons sit between the same `if (` and the warn
    expect(block.indexOf('ctx.boot.deferredMode\n      ? ')).toBeGreaterThan(0);
    expect(block).toContain('console.warn(`[earlyz] off for this boot: ${ctx.crowd.earlyz.reason}`);');
  });

  it('reports early-Z off when the crowd path is off after the fallback logic resolves', () => {
    const start = crowd.lastIndexOf('\n  if (', crowdOff);
    const block = crowd.slice(start, crowdOff + 200);
    expect(block).toContain('if (ctx.crowd.earlyz.on && !ctx.crowd.on) {');
    expect(block).toContain('ctx.crowd.earlyz.on = false;');
    // after the refine/cone fallback assigned crowd.on = false
    expect(crowd.lastIndexOf('ctx.crowd.fallbackReason = ctx.render.refineWanted', crowdOff)).toBeGreaterThan(0);
    expect(start).toBeGreaterThan(crowd.indexOf('ctx.crowd.on = false;\n    console.warn(\'[crowd] refine/cone'));
  });

  it('lists each crowd type\'s front mesh with its back mesh in setBodies', () => {
    // sdf-layer hides the `bodies` list for the 'split' chunks-only render and gives each listed
    // body its own pass under the depth gate. A front mesh missing from the list stayed visible
    // in both, and the front batch marched again in sdf:march-chunks (2026-10-02 cost run).
    const call = only('ctx.render.sdfLayer.setBodies(', forward);
    const crowdList = forward.slice(call, forward.indexOf('.concat(', call));
    expect(crowdList).toContain('crowdMarch');
    expect(crowdList).toContain('t.frontMesh ? [t.mesh, t.frontMesh] : [t.mesh]');
  });

  it('does not compile the front mesh of a quad-dispatch type (it never draws)', () => {
    const fn = warmup.indexOf('const compileCrowdInBackground');
    const skip = warmup.indexOf("if (m === t.frontMesh && t.dispatch === 'quad') continue;", fn);
    expect(skip).toBeGreaterThan(fn);
    // before the mesh is made visible for its compile
    expect(skip).toBeLessThan(warmup.indexOf('m.visible = true;', fn));
  });

  it('draws the seed only for a crowd-march boot with early-Z on', () => {
    const line = crowd.slice(crowd.lastIndexOf('\n', seed) + 1, crowd.indexOf('\n', seed));
    expect(line).toContain('ctx.crowd.earlyz.on');
    expect(line).toContain('ctx.crowd.on');
    expect(line.indexOf('if (')).toBeGreaterThanOrEqual(0);
    expect(line.indexOf('ctx.crowd.on')).toBeLessThan(line.indexOf('setEarlyzSeed('));
    expect(line.indexOf('ctx.crowd.earlyz.on')).toBeLessThan(line.indexOf('setEarlyzSeed('));
  });
});

describe('front-pipeline degradation', () => {
  it('checks once after the front compile and once before crowd sync each frame', () => {
    const needle = 'degradeFailedEarlyzFronts(';
    const perFrame = only(needle, forward);
    const afterCompile = only(needle, warmup);
    const compileFn = only('const compileCrowdInBackground', warmup);
    const front = warmup.indexOf('m === t.frontMesh', compileFn);
    expect(front).toBeGreaterThan(compileFn);
    expect(afterCompile).toBeGreaterThan(front);
    expect(perFrame).toBeLessThan(only('t.sync(camera, grid, vis)', forward));
    expect(forward.slice(forward.lastIndexOf('\n', perFrame) + 1, perFrame)).toContain('if (ctx.crowd.earlyz.on)');
  });
});
