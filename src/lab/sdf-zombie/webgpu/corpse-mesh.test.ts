import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractionFault, groupBounds, poseKey } from './corpse-mesh-plan';
import { CALM_SECONDS, type CorpseState, createCorpseQueue, MAX_CORPSE_MESHES } from './corpse-mesh-queue';
import { BAKE_LAYERS, BAKE_WORDS, corpseBakeText, corpseDrawText } from './corpse-mesh.wgsl';
import { MARCH_BODY_SURFACE_PREP } from './march/body/surface.wgsl';
import { MARCH_HIT_SURFACE } from './march/body/trace.wgsl';

const bare = (s: string) => s.replace(/\/\/.*$/gm, '');
const declared = (s: string) => new Set([...bare(s).matchAll(/\b(?:let|var) (\w+)/g)].map(m => m[1]!));

describe('corpse mesh shaders', () => {
  it('the draw declares every surface value the light text reads', () => {
    const text = bare(corpseDrawText()), have = declared(text);
    const missing = [...declared(MARCH_HIT_SURFACE + MARCH_BODY_SURFACE_PREP)]
      .filter(n => !have.has(n) && new RegExp(`(?<![.\\w])${n}\\b(?!:)`).test(text));
    expect(missing).toEqual([]);
  });
  it('the draw evaluates no field and cannot discard', () => {
    expect(bare(corpseDrawText())).not.toMatch(/\bmap(Body|Lean)\(|\bdiscard\b/);
  });
  it('the bake looks from outside the vertex and stores every word', () => {
    const text = bare(corpseBakeText());
    expect(text).toContain('let camPos = worldPos + outward');
    expect(text).not.toMatch(/camPos: vec3<f32>,[^}]*\) -> vec4/);
    expect(text.match(/\(\*stored\)\[at/g)).toHaveLength(BAKE_WORDS);
    for (let i = 0; i < BAKE_LAYERS; i++) expect(bare(corpseDrawText())).toContain(`bake${i}.`);
  });
  it('the bake names the body in every group it lists, so a later slot does not read the first slot\'s wounds', () => {
    expect(bare(corpseBakeText())).toContain('gTileRef[listed] = (slot << 8u) | u32(g)');
  });
  it('both texts balance their braces', () => {
    for (const t of [corpseBakeText(), corpseDrawText()]) expect(bare(t).split('{').length).toBe(bare(t).split('}').length);
  });
});

describe('corpse mesh shaders in the game, where Graphics > flesh can change', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });
  it('stores and reads what every flesh shader and network needs', async () => {
    vi.resetModules();
    vi.stubGlobal('location', { pathname: '/sdf-game.html', search: '' });
    const live = await import('./corpse-mesh.wgsl');
    expect(live.BAKE_WORDS).toBe(6);
    const bake = bare(live.corpseBakeText()), draw = bare(live.corpseDrawText());
    expect(bake.match(/\(\*stored\)\[at/g)).toHaveLength(6);
    for (let i = 0; i < live.BAKE_LAYERS; i++) expect(draw).toContain(`bake${i}.`);
    // The light text fills inputs 11 on; the surface has to bring the rest.
    for (let i = 0; i < 11; i++) expect(draw).toMatch(new RegExp(`nfX\\[${i}\\] = `));
    for (const v of ['fshCoat', 'fshOcc', 'fshBld', 'fshSkin', 'netGate', 'netBase', 'fshNormal', 'nfPaint']) {
      expect(bake).toContain(v);
      expect(draw).toMatch(new RegExp(`let ${v} = .*bake`));
    }
    for (const t of [bake, draw]) expect(t.split('{').length).toBe(t.split('}').length);
  });
});

describe('corpse mesh plan', () => {
  it('boxes the group spheres with room to spare', () => {
    const b = groupBounds([{ center: [0, 1, 0], radius: 0.2 }, { center: [1, 1, 0], radius: 0.1 }], 0.02);
    expect(b.centre[0]).toBeCloseTo(0.45); expect(b.half[0]).toBeCloseTo(0.67); expect(b.half[1]).toBeCloseTo(0.22);
  });
  it('refuses an overflowed, empty or torn extraction', () => {
    expect(extractionFault([0, 10, 30, 0])).toBeNull();
    for (const m of [[1, 10, 30, 0], [0, 0, 0, 0], [0, 10, 30, 9]]) expect(extractionFault(m)).toBeTruthy();
  });
});

describe('corpse mesh queue', () => {
  const body = (id: number, o: Partial<CorpseState> = {}): CorpseState => ({ id, key: 'a', eligible: true, ready: true, distance: id, ...o });
  const rest = (q: ReturnType<typeof createCorpseQueue>, b: CorpseState[]) => { q.update(b, 0); return q.update(b, CALM_SECONDS); };

  it('takes the nearest calm body, one at a time', () => {
    const q = createCorpseQueue(), b = [body(3), body(2)];
    expect(q.update(b, 1).next).toBeNull(); // first sight starts the clock
    expect(q.update(b, CALM_SECONDS).next).toBe(2);
    q.start(2);
    expect(q.update(b, 1).next).toBeNull();
    q.finish(true);
    expect(q.update(b, 1).next).toBe(3);
  });
  it('drops a mesh or a running conversion the moment its body changes, then queues it again', () => {
    const q = createCorpseQueue();
    for (const done of [true, false]) {
      q.clear(); rest(q, [body(1)]); q.start(1); if (done) q.finish(true);
      expect(q.update([body(1, { key: 'hit' })], 0.01)).toEqual({ drop: [1], next: null });
      expect(q.update([body(1, { key: 'hit' })], CALM_SECONDS).next).toBe(1);
    }
  });
  it('drops a body that caught fire or was removed', () => {
    const q = createCorpseQueue();
    for (const later of [[body(1, { eligible: false })], []]) {
      q.clear(); rest(q, [body(1)]); q.start(1); q.finish(true);
      expect(q.update(later, 0.01).drop).toEqual([1]);
    }
  });
  it('waits for a body to be uploaded, and leaves a failed one marching until it changes', () => {
    const q = createCorpseQueue();
    expect(rest(q, [body(1, { ready: false })]).next).toBeNull();
    expect(q.update([body(1)], 0.01).next).toBe(1);
    q.start(1); q.finish(false);
    expect(q.update([body(1)], 100).next).toBeNull();
    q.update([body(1, { key: 'b' })], 0.01);
    expect(q.update([body(1, { key: 'b' })], CALM_SECONDS).next).toBe(1);
  });
  it('keeps no more than the cap', () => {
    const q = createCorpseQueue(), b = Array.from({ length: MAX_CORPSE_MESHES + 1 }, (_, i) => body(i));
    q.update(b, 0);
    for (let i = 0; i < MAX_CORPSE_MESHES; i++) { q.start(q.update(b, CALM_SECONDS).next!); q.finish(true); }
    expect(q.update(b, CALM_SECONDS).next).toBeNull();
  });
  it('tells poses apart', () => {
    const p = [[0, 1, 2], [3, 4, 5]];
    expect(poseKey(p)).toBe(poseKey(p.map(v => [...v])));
    expect(poseKey([[0, 1, 2], [3, 4.0001, 5]])).not.toBe(poseKey(p));
  });
});
