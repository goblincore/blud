// scripts/module-index.test.ts
//
// Keeps docs/architecture/module-index.md honest: every module of the active
// tree has a header summary, and the committed index matches the tree.
import { describe, expect, it } from 'vitest';
import { dirname, resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { ROOT, subsystems, subsystemTests } from './subsystems.mjs';
import { localGuides, AREAS, INDEX_PATH, areaOf, collect, entrypoints, render, summarize } from './module-index';

describe('summarize', () => {
  it('takes the first sentence after the path label', () => {
    expect(summarize('// src/lab/sdf-zombie/x.ts\n//\n// Owns the thing and its tuning table. And more.\nimport a from "a";\n'))
      .toBe('Owns the thing and its tuning table.');
  });

  it('keeps a paragraph whose first sentence is a stub', () => {
    expect(summarize('// See e.g. the panel chrome module for the shell.\n')).toBe('See e.g. the panel chrome module for the shell.');
  });

  it('reads a label that shares its paragraph with the text', () => {
    expect(summarize('// src/lab/sdf-zombie/x.ts\n// Shader source as strings.\n')).toBe('Shader source as strings.');
  });

  it('reads a block comment', () => {
    expect(summarize('/**\n * Owns the thing.\n *\n * Detail.\n */\nexport {};\n')).toBe('Owns the thing.');
  });

  it('skips the extraction boilerplate', () => {
    const boiler = "// src/x.ts\n//\n// Extracted from game-main.ts's main() closure. Each function takes ctx.\n//\n// Plan: docs/superpowers/plans/p.md\n";
    expect(summarize(boiler)).toBeNull();
    expect(summarize(boiler.replace('//\n// Extracted', '//\n// Chunk piece views.\n//\n// Extracted'))).toBe('Chunk piece views.');
  });

  it('is null with no header', () => {
    expect(summarize("import a from 'a';\n// later comment\n")).toBeNull();
  });

  it('clips a long sentence at a word', () => {
    const s = summarize(`// ${'word '.repeat(60)}end.\n`)!;
    expect(s.length).toBeLessThanOrEqual(151);
    expect(s.endsWith('…')).toBe(true);
  });
});

describe('areas', () => {
  it('first match wins, and the last rule catches everything', () => {
    expect(areaOf('webgpu/game-state-world.ts')).toBe('Game: context and state');
    expect(areaOf('webgpu/game-seams-fx.ts')).toBe('Game: debug seams');
    expect(areaOf('webgpu/game-main.ts')).toBe('Entrypoints and labs');
    expect(areaOf('webgpu/game-tick.ts')).toBe('Game: loop and player');
    expect(areaOf('webgpu/game-render-forward.ts')).toBe('Game: rendering and lighting');
    expect(areaOf('webgpu/game-deferred-setup.ts')).toBe('Deferred renderer (inactive experiment)');
    expect(areaOf('webgpu/deferred-layer.ts')).toBe('Deferred renderer (inactive experiment)');
    expect(areaOf('webgpu/game-weapon-rig.ts')).toBe('Game: weapons');
    expect(areaOf('level-materials/panel-textures.worker.ts')).toBe('level-materials/');
    expect(areaOf('webgl/renderer.ts')).toBe('webgl/');
    expect(areaOf('webgpu/march/index.ts')).toBe('webgpu/march/');
    expect(areaOf('nothing-like-this.ts')).toBe(AREAS[AREAS.length - 1].name);
  });
});

describe('the module index', () => {
  const entries = collect();

  it('every module says what it owns in its header comment', () => {
    // Fix: start the file with `// <path>` / `//` / `// One sentence.`, then
    // run `npx tsx scripts/module-index.ts`.
    expect(entries.filter((e) => e.summary === null).map((e) => e.path)).toEqual([]);
  });

  it('keeps directory guides and their test links current', () => {
    for (const { file, text } of localGuides(entries)) {
      expect(readFileSync(file, 'utf8'), file).toBe(text);
      for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
        expect(existsSync(resolve(dirname(file), href!)), `${file} links to ${href}`).toBe(true);
      }
    }
  });

  it('routes internal edits to shared suites and entrypoint edits to every topic', () => {
    for (const { path, entry: api = path, tests, topics = {} } of subsystems) {
      const entry = `${api}.ts`;
      const modules = entries.filter(e => e.path.startsWith(`${path}/`));
      expect(modules.length).toBeGreaterThan(0);
      expect(entries.some(e => e.path === entry)).toBe(true);
      const shared = Object.values(tests).flat();
      const suites = new Set([...shared, ...Object.values(topics).flatMap(t => t.tests)]);
      expect(subsystemTests(new Set([`${ROOT}/${entry}`]))).toEqual(suites);
      for (const file of [entry, ...modules.map(e => e.path)]) {
        expect(areaOf(file)).toBe(`${path}/`);
        const selected = subsystemTests(new Set([`${ROOT}/${file}`]));
        for (const suite of shared) expect(selected.has(suite), file).toBe(true);
      }
    }
  });

  it('routes hits to combat tests and shared actor state to the whole actor suite', () => {
    const select = (name: string) => subsystemTests(new Set([`${ROOT}/webgpu/actors/${name}.ts`]));
    const hits = select('hits');
    expect(hits.has(`${ROOT}/webgpu/game-actor-saw-through.test.ts`)).toBe(true);
    expect(hits.has(`${ROOT}/webgpu/game-actor-floor.test.ts`)).toBe(false);
    expect(select('step').has(`${ROOT}/webgpu/demo-replay-determinism.test.ts`)).toBe(true);
    expect(select('body')).toEqual(subsystemTests(new Set([`${ROOT}/webgpu/game-actor.ts`])));
  });

  it('is up to date (run: npx tsx scripts/module-index.ts)', () => {
    expect(readFileSync(INDEX_PATH, 'utf8')).toBe(render(entries, entrypoints()));
  });
});
