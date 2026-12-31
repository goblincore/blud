// scripts/march-private-seed-guard.test.ts
//
// Every node chain that includes the march body must be SEEDED with the one
// marchNormalRead node (src/lab/sdf-zombie/webgpu/march-private-reads.ts):
// the march body writes module-scope privates (gMarchAnchor, from the shared
// wound-masks block) and that node is their only declaration. The deferred
// surface chain was seeded with `[]` and compiled every deferred surface
// shader against an undeclared gMarchAnchor ("unresolved value
// 'gMarchAnchor'") from cd8d8d8a until 2026-09-21.
//
// Source-level because wgslFn returns an opaque function: the dependency
// graph is not inspectable without reaching into three's internals. The
// runtime proof is the shutter task-3 rig's deferred mode compiling clean.
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import * as ts from 'typescript';

const W = 'src/lab/sdf-zombie/webgpu';
const read = (f: string) => readFileSync(`${W}/${f}`, 'utf8');

describe('march chains are seeded with the shared private-declaring node', () => {
  it('the march body really does write a private declared only in MARCH_NORMAL_OUT', () => {
    // If this stops being true the seeding rule is moot — and this guard
    // should be revisited rather than left asserting a dead invariant.
    expect(read('march/body/blocks/post/wound-masks.wgsl.ts')).toMatch(/gMarchAnchor\s*=/);
    expect(read('march/body/surface.wgsl.ts')).toMatch(/var<private> gMarchAnchor/);
  });

  it('the forward chain seeds with marchNormalRead', () => {
    const src = read('zombie-gpu/march-entries.ts');
    expect(src).toMatch(/function buildEntryFn\(entry: string, seed: ReturnType<typeof wgslFn> = marchNormalRead[,)]/);
    expect(src).toMatch(/wgslFn\(src, acc\.slice\(-1\)\)\],\s*\[seed\]/);
    expect(src).toMatch(/const discardRead = wgslFn\(MARCH_DISCARD_READ, \[marchNormalRead\]/);
    expect(src).toMatch(/const info = wgslFn\(SPLIT_INFO_READ, \[discardRead\]/);

    // Split geometry adds hit info on top of discardRead. Inspect the actual
    // arguments so nested calls and the mesh shading flag cannot hide a seed.
    const file = ts.createSourceFile('zombie-gpu/march-entries.ts', src, ts.ScriptTarget.Latest);
    const entries: string[] = [];
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && node.expression.getText(file) === 'buildEntryFn') {
        const [entry, seed] = node.arguments;
        entries.push(`${entry?.getText(file)} -> ${seed?.getText(file) ?? 'default'}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
    expect(entries.sort()).toEqual([
      'MARCH_BODY -> default',
      'REFINE_BODY -> default',
      'marchBodyForCompute(MARCH_BODY) -> discardRead', // live comparison
      'marchBodyForCompute(MARCH_BODY) -> discardRead', // fixed single pass
      'marchBodyForCompute(geometry) -> info',
      'marchBodyForCompute(meshEntries.geometry) -> info',
      'surface -> discardRead',
      'meshSurfaceReads(surface) -> discardRead',
      'meshSurfaceReads(marchBodyForCompute(source)) -> marchComputeEntry().discardRead',
      'meshSurfaceReads(source) -> marchNormalRead', // a dead body's mesh (corpse-mesh.wgsl.ts)
    ].sort());
  });

  it('the DEFERRED surface chain seeds with the same node, not []', () => {
    const src = read('deferred-sdf.ts');
    expect(src).toMatch(/import \{ marchNormalRead \} from '\.\/march-private-reads'/);
    expect(src).toMatch(/wgslFn\(src, acc\.slice\(-1\)\)\],\s*\[marchNormalRead\]/);
  });

  it('nobody builds a second copy of the declaring node', () => {
    // A second wgslFn(MARCH_NORMAL_OUT) would redeclare the privates in any
    // material that meets both chains.
    const modules = ['zombie-gpu', 'sdf-layer'].flatMap(dir =>
      readdirSync(`${W}/${dir}`).filter(f => f.endsWith('.ts')).map(f => `${dir}/${f}`));
    for (const f of ['zombie-gpu.ts', ...modules, 'deferred-sdf.ts', 'sdf-layer.ts']) {
      expect(read(f)).not.toMatch(/wgslFn\(MARCH_NORMAL_OUT/);
    }
    expect(read('march-private-reads.ts')).toMatch(/wgslFn\(MARCH_NORMAL_OUT\)/);
  });
});
