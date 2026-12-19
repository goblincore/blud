// scripts/context.test.ts
//
// Keep the navigation command aligned with module ownership and local checks.
import { describe, expect, it } from 'vitest';
import { collect, ROOT } from './module-index';
import { contextFor, formatContext, listTopics } from './context';
import { testsForFiles } from './test-selection.mjs';

const entries = collect();
const lookup = (query: string) => contextFor(query, entries);
const gpu = `${ROOT}/webgpu`;

describe('source context', () => {
  it('resolves every listed topic to existing modules and the same suites as test:changed', () => {
    const topics = listTopics();
    expect(new Set(topics).size).toBe(topics.length);
    for (const name of topics) {
      const { modules, tests } = lookup(name);
      expect(modules.length, name).toBeGreaterThan(0);
      expect(tests.length, name).toBeGreaterThan(0);
      expect(tests).toEqual(testsForFiles(new Set(modules.map(m => `${ROOT}/${m.path}`))));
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

  it('handles repo paths, active-tree paths and individual modules outside the four guides', () => {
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
