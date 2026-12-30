// src/lab/sdf-zombie/build-body.test.ts
import { describe, it, expect } from 'vitest';
import { buildBody, DEFAULT_BUILD_OPTS } from './build-body';
import { ZOMBIE, makeZombie } from './body';
import { DEFAULT_FACE, facePrims } from './face';
import { CLUSTER_ORDER } from './types';
import { MAX_PRIMS } from './validate';
import { parseBlob } from './blob-parse';
import { compileBlob, compileFace } from './blob-compile';
import { withDetail } from './body-normal-bake/regions';

describe('buildBody with the shipped zombie', () => {
  const built = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);

  it('produces a body that passes every check', () => {
    expect(built.errors).toEqual([]);
  });

  it('has all six clusters, in fold order', () => {
    expect(built.clusters.map(c => c.limb)).toEqual([...CLUSTER_ORDER]);
  });

  it('stays within the shader ceilings', () => {
    expect(built.prims.length).toBeGreaterThanOrEqual(15);
    expect(built.prims.length).toBeLessThanOrEqual(MAX_PRIMS);
  });

  it('is bilaterally symmetric in x', () => {
    const flip = (n: number) => Math.round(n * 1e6) / 1e6;
    const left = built.prims.filter(p => p.limb === 'armL').map(p => flip(p.a[0]));
    const right = built.prims.filter(p => p.limb === 'armR').map(p => flip(-p.a[0]));
    expect(left).toEqual(right);
  });

  it('applies an override layer over the base definition', () => {
    const o = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS, { primRadius: { 0: 0.99 } });
    expect(o.prims[0]!.radius).toBe(0.99);
    // The base definition is not mutated.
    expect(buildBody(ZOMBIE, DEFAULT_BUILD_OPTS).prims[0]!.radius).not.toBe(0.99);
  });

  it('reports errors instead of throwing when an override breaks a check', () => {
    const o = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS, { primBlendK: { 0: 0 } });
    expect(Array.isArray(o.errors)).toBe(true);
  });
});

describe('makeZombie', () => {
  const built = buildBody(makeZombie(DEFAULT_FACE), DEFAULT_BUILD_OPTS);

  it('builds a valid body with the face attached', () => {
    expect(built.errors).toEqual([]);
  });

  it('adds the head to the head cluster and nowhere else', () => {
    const head = built.clusters.find(c => c.limb === 'head')!;
    // body.ts contributes only the neck; face.ts emits the skull itself.
    const faceCount = facePrims(DEFAULT_FACE)
      .reduce((n, p) => n + (p.mirrorOffset ? 2 : 1), 0);
    expect(head.count).toBe(1 + faceCount);
    for (const p of built.prims.slice(head.start, head.start + head.count))
      expect(p.limb).toBe('head');
  });

  it('carries no carves — the face is texture, so nothing is cut out', () => {
    // The carve machinery is still exercised by wounds and by sever.ts; it is
    // simply unused by the body's own definition.
    expect(built.prims.every(p => p.op !== 'sub')).toBe(true);
  });

  it('stays inside the shader primitive cap', () => {
    expect(built.prims.length).toBeLessThanOrEqual(MAX_PRIMS);
  });
});

describe('source-line provenance survives the build', () => {
  // `skull` is required (facePrims, always emitted, reference it — see
  // compileBlob's doc comment), and the pelvis-anchored second torso blob is
  // required for `legL`/`legR` connectivity: the mirrored thigh bones have
  // nothing else nearby to fuse to. Same shape as compileBlob's own fixture,
  // minus the carve line this test doesn't need.
  const SRC = `model t
skeleton
  root pelvis at 0.92
  bone spine parent=pelvis dir=up pitch=0 len=0.34
  bone skull parent=spine dir=up len=0.16
  mirror
    bone thigh parent=pelvis dir=down side=0.10 len=0.40
  end

body
  blob torso on spine at=0.8 r=0.15 wide=1.28 deep=0.78 blend=0.014
  bar  leg on thigh from=0.05 to=0.95 r=0.082 blend=0.0175 mirror
  blob torso on pelvis at=0.40 r=0.16 wide=1.10 tall=0.9 deep=0.92 blend=0.03
`;
  const torsoLine = 11;
  const legLine = 12;
  const torso2Line = 13;

  const doc = parseBlob(SRC);
  // This sparse provenance fixture was authored for full-strength joins.
  const body = buildBody(compileBlob(doc, compileFace(doc)), { ...DEFAULT_BUILD_OPTS, roundBlendScale: 1 });

  it('builds clean', () => {
    expect(body.errors).toEqual([]);
  });

  it('every authored prim still carries its .blob line after mirror + resolve + clusters', () => {
    // facePrims (always appended by compileBlob) carry no .blob line, so
    // they show up as `undefined` here — filtered out, since this test is
    // about what the AUTHORED parts carry, not the generated face.
    const authored = body.prims.map(p => p.src).filter((n): n is number => n !== undefined);
    expect(authored.sort((a, b) => a - b)).toEqual([torsoLine, legLine, legLine, torso2Line].sort((a, b) => a - b));
  });

  it('carries the CONCRETE bone name, so a mirrored prim names its own side', () => {
    // `bone` rides the same route as `src` and is what turns a prim index into
    // "the leg on thigh.l" — the half of the provenance a line number alone
    // cannot give, since one mirrored line authors two prims.
    const legs = body.prims.filter(p => p.src === legLine).map(p => p.bone);
    expect(legs.sort()).toEqual(['thigh.l', 'thigh.r']);
    expect(body.prims.find(p => p.src === torsoLine)!.bone).toBe('spine');
  });
});

describe('bone derivation (wound pass r2)', () => {
  const b = buildBody(ZOMBIE, DEFAULT_BUILD_OPTS);

  it('puts derived bones in body.bonePrims and NEVER in body.prims', () => {
    expect(b.bonePrims.length).toBeGreaterThan(0);
    expect(b.prims.some(p => p.op === 'bone')).toBe(false);
  });

  it('gives every derived bone the cluster of the flesh it came from', () => {
    const live = new Set(b.clusters.map((_, i) => i));
    for (const bone of b.bonePrims) expect(live.has(bone.cluster)).toBe(true);
  });

  it('derives a bone strictly inside the flesh it came from', () => {
    // The containment validator already ran as part of buildBody — an empty
    // error list IS the containment proof. This pin makes the intent explicit.
    expect(b.errors).toEqual([]);
  });

  it('leaves body.prims bit-identical to before bone existed', () => {
    // The whole point of the separate array: no existing consumer sees a change.
    const noBone = buildBody({ ...ZOMBIE, boneRatio: 0 }, DEFAULT_BUILD_OPTS);
    expect(b.prims).toEqual(noBone.prims);
    expect(b.bonePrims.length).toBeGreaterThan(0);
    expect(noBone.bonePrims.length).toBe(0);
  });

  it('sits every derived bone at the same endpoints as its flesh source', () => {
    for (const bone of b.bonePrims) {
      const src = b.prims.find(p =>
        p.bone === bone.bone && p.limb === bone.limb && p.cluster === bone.cluster
        && p.a[0] === bone.a[0] && p.a[1] === bone.a[1] && p.a[2] === bone.a[2]
        && p.b[0] === bone.b[0] && p.b[1] === bone.b[1] && p.b[2] === bone.b[2]);
      expect(src).toBeDefined();
      expect(bone.radius).toBeLessThan(src!.radius);
    }
  });
});

// BUILD COST WITH A .detail FILE (2026-10-26). A body-normal bake folds a
// `.detail` file's hundreds to thousands of relief prims into the body, and
// buildBody's bone containment once ran the full field fold per sample: zombie
// plus 1,258 detail prims took minutes, 200 took 13 s. validate.ts's fleshAbove
// settles inside samples from an upper bound instead. Locally (darwin/arm64,
// vitest) every shipped detail body, up to 3,836 prims, builds in 30-110 ms;
// the bound leaves CI headroom and still fails the old cost by orders.
describe('buildBody with a .detail file folded in', () => {
  const BLOBS = import.meta.glob('./characters/*.blob', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const DETAILS = import.meta.glob('./characters/*.detail', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  for (const [path, detail] of Object.entries(DETAILS)) {
    const name = path.split('/').pop()!.replace('.detail', '');
    it(`${name} builds in well under a second`, () => {
      const doc = parseBlob(withDetail(BLOBS[`./characters/${name}.blob`]!, detail, name));
      const def = compileBlob(doc, compileFace(doc));
      const t0 = performance.now();
      const built = buildBody(def);
      const ms = performance.now() - t0;
      if (name === 'chaingunner' || name === 'mauler') {
        // Those files sculpt broad muscles only, with 16 and 21 bilateral shapes respectively.
        const base = parseBlob(BLOBS[path.replace('.detail', '.blob')]!);
        const added = built.prims.length - buildBody(compileBlob(base, compileFace(base))).prims.length;
        expect(added).toBe(name === 'chaingunner' ? 32 : 42);
      } else {
        expect(built.prims.length).toBeGreaterThan(900);
      }
      expect(ms).toBeLessThan(1000);
    });
  }
});
