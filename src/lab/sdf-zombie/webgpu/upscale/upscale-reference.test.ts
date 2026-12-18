import { describe, expect, it } from 'vitest';
import {
  createUpscaleModel, hashModel, modelMacs, parseUpscaleConfig, subPixelChannel,
  type ConvLayer, type UpscaleModel,
} from './upscale-model';
import {
  assembleHeadInput, assembleInput, conv3x3, convAt, f16round, linearDepth, makeImage, reconstructPixel, upscaleReference,
  type FloatImage,
} from './upscale-reference';

const px = (img: FloatImage, x: number, y: number, ch: number) => img.data[(y * img.w + x) * img.c + ch]!;

/** Deterministic test noise (not the model's PRNG, on purpose). */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** A march-target image: rgb in [0,1], alpha = clip depth in [0,0.99] or the 1.0 "no flesh" sentinel. */
function randomMarch(w: number, h: number, seed: number, missRate = 0.3): FloatImage {
  const r = lcg(seed);
  const img = makeImage(w, h, 4);
  for (let p = 0; p < w * h; p++) {
    const miss = r() < missRate;
    img.data[p * 4] = miss ? 0 : r();
    img.data[p * 4 + 1] = miss ? 0 : r();
    img.data[p * 4 + 2] = miss ? 0 : r();
    img.data[p * 4 + 3] = miss ? 1 : r() * 0.99;
  }
  return img;
}

describe('upscale model', () => {
  it('builds the ladder shapes with ReLU on every layer but the last', () => {
    const m = createUpscaleModel('s16', 'rgb', 1);
    expect(m.layers.map((l) => [l.inC, l.outC])).toEqual([[4, 16], [16, 16], [16, 16]]);
    expect(m.layers.map((l) => l.relu)).toEqual([true, true, false]);
    expect(createUpscaleModel('s32', 'rgbd', 1).layers.map((l) => [l.inC, l.outC])).toEqual([[5, 32], [32, 32], [32, 16]]);
    expect(m.layers[0]!.weights.length).toBe(16 * 4 * 9);
  });

  it('is deterministic per seed, differs across seeds, and the zero model is all zeros', () => {
    expect(createUpscaleModel('s8', 'rgb', 7).weightHash).toBe(createUpscaleModel('s8', 'rgb', 7).weightHash);
    expect(createUpscaleModel('s8', 'rgb', 7).weightHash).not.toBe(createUpscaleModel('s8', 'rgb', 8).weightHash);
    const z = createUpscaleModel('zero', 'rgb', 1);
    expect(z.layers.every((l) => l.weights.every((v) => v === 0) && l.bias.every((v) => v === 0))).toBe(true);
    expect(z.weightHash).toBe(hashModel(z));
    expect(z.weightHash).toMatch(/^[0-9a-f]{8}$/);
  });

  it('carries depth normalization for rgbd', () => {
    const m = createUpscaleModel('s8', 'rgbd', 1);
    expect(Array.from(m.inScale)).toEqual([1, 1, 1, 1, Math.fround(0.1)]);
    expect(Array.from(m.inOffset)).toEqual([0, 0, 0, 0, 0]);
  });

  it('counts multiply-adds per frame', () => {
    expect(modelMacs(createUpscaleModel('s8', 'rgb', 1), 400, 300)).toBe(241_920_000);
    expect(modelMacs(createUpscaleModel('s16', 'rgb', 1), 400, 300)).toBe(622_080_000);
    expect(modelMacs(createUpscaleModel('s32', 'rgb', 1), 400, 300)).toBe(1_797_120_000);
  });

  it('parses configs with defaults and rejects unknown values', () => {
    expect(parseUpscaleConfig({ model: 's16' })).toEqual({ model: 's16', layout: 'sp', inputs: 'rgb', seed: 1 });
    expect(parseUpscaleConfig({ model: 's8', layout: 'dc', inputs: 'rgbd', seed: 4 })).toEqual({ model: 's8', layout: 'dc', inputs: 'rgbd', seed: 4 });
    expect(() => parseUpscaleConfig({ model: 's128' })).toThrow(/unknown model/);
    expect(() => parseUpscaleConfig({ model: 's8', layout: 'xx' })).toThrow(/unknown layout/);
    expect(() => parseUpscaleConfig({ model: 's8', inputs: 'aux' })).toThrow(/unknown input set/);
    expect(() => parseUpscaleConfig({ model: 's8', seed: 1.5 })).toThrow(/seed/);
  });

  it('uses PyTorch pixel-shuffle channel order', () => {
    expect(subPixelChannel(0, 0, 0)).toBe(0);
    expect(subPixelChannel(0, 1, 0)).toBe(2);
    expect(subPixelChannel(1, 0, 1)).toBe(5);
    expect(subPixelChannel(3, 1, 1)).toBe(15);
  });
});

describe('upscale CPU twin', () => {
  it('conv3x3 uses PyTorch weight order and replicate borders', () => {
    const img = makeImage(3, 2, 1);
    img.data.set([0, 1, 2, 10, 11, 12]);
    const layer: ConvLayer = { inC: 1, outC: 2, dilation: 1, weights: new Float32Array(18), bias: new Float32Array(2), relu: false };
    layer.weights[((0 * 1 + 0) * 3 + 0) * 3 + 0] = 1; // out 0 reads (x-1, y-1)
    layer.weights[((1 * 1 + 0) * 3 + 2) * 3 + 1] = 1; // out 1 reads (x, y+1)
    const out = conv3x3(img, layer);
    expect(px(out, 0, 0, 0)).toBe(0);
    expect(px(out, 2, 1, 0)).toBe(1);
    expect(px(out, 1, 1, 0)).toBe(0);
    expect(px(out, 2, 0, 1)).toBe(12);
    expect(px(out, 0, 1, 1)).toBe(10);
  });

  it('conv3x3 applies ReLU when asked', () => {
    const img = makeImage(2, 2, 1);
    const layer: ConvLayer = { inC: 1, outC: 1, dilation: 1, weights: new Float32Array(9), bias: new Float32Array([-1]), relu: true };
    expect(Array.from(conv3x3(img, layer).data)).toEqual([0, 0, 0, 0]);
  });

  it('linearDepth maps WebGPU [0,1] clip depth back to view distance', () => {
    expect(linearDepth(0, 0.1, 100)).toBeCloseTo(0.1, 9);
    expect(linearDepth(1, 0.1, 100)).toBeCloseTo(100, 6);
    expect(linearDepth(0.5, 0.1, 100)).toBeGreaterThan(0.1);
  });

  it('f16round matches IEEE half precision', () => {
    expect(f16round(0.1)).toBe(0.0999755859375);
    expect(f16round(1)).toBe(1);
    expect(f16round(-2.5)).toBe(-2.5);
    expect(f16round(65504)).toBe(65504);
    expect(f16round(1e6)).toBe(Infinity);
    expect(f16round(2 ** -20)).toBe(2 ** -20);
    expect(f16round(0)).toBe(0);
    // TIES GO TO EVEN (what the GPU does). Math.round would give the odd neighbour here.
    expect(f16round(1 + 0.5 * 2 ** -10)).toBe(1);
    expect(f16round(1 + 2.5 * 2 ** -10)).toBe(1 + 2 * 2 ** -10);
    expect(f16round(-(1 + 0.5 * 2 ** -10))).toBe(-1);
    expect(f16round(3 + 0.5 * 2 ** -9)).toBe(3);
    expect(f16round(1.5 * 2 ** -24)).toBe(2 ** -23);
    expect(f16round(0.5 * 2 ** -24)).toBe(0);
    // and a non-tie still goes to the nearest value, not the even one
    expect(f16round(1 + 0.6 * 2 ** -10)).toBe(1 + 2 ** -10);
  });

  it('reconstructPixel follows the spec §4 candidate order and sentinel rules', () => {
    const march = makeImage(2, 2, 4);
    march.data.set([
      0, 0, 0, 1,     // (0,0) miss
      1, 0, 0, 0.3,   // (1,0)
      0, 1, 0, 0.4,   // (0,1)
      0, 0, 1, 0.5,   // (1,1)
    ]);
    const out = new Float32Array(4);
    reconstructPixel(march, 0, 0, 1, 1, [0, 0, 0, 1], out, 0);
    expect(Array.from(out)).toEqual([1, 0, 0, Math.fround(0.3)]);
    reconstructPixel(march, 0, 0, 1, 0, [0, 0, 0, 1], out, 0);
    expect(Array.from(out)).toEqual([0, 1, 0, Math.fround(0.4)]);
    reconstructPixel(march, 0, 0, 0, 0, [0, 0, 0, 1], out, 0);
    expect(Array.from(out)).toEqual([0, 0, 0, 1]);
    reconstructPixel(march, 1, 0, 0, 0, [0, 0, 0, -1], out, 0);
    expect(Array.from(out)).toEqual([0, 0, 0, 1]);
    reconstructPixel(march, 1, 0, 0, 0, [-2, 0.5, 0, 0], out, 0);
    expect(Array.from(out)).toEqual([0, 0.5, 0, Math.fround(0.3)]);
  });

  it('the zero model reproduces a nearest upscale exactly, in both layouts, with or without half-float storage', () => {
    const march = randomMarch(7, 5, 11);
    for (const layout of ['sp', 'dc'] as const) {
      for (const halfFloatStorage of [false, true]) {
        const out = upscaleReference(march, createUpscaleModel('zero', 'rgb', 1), layout, 0.1, 100, 14, 10, { halfFloatStorage });
        for (let Y = 0; Y < 10; Y++) for (let X = 0; X < 14; X++) {
          const x = X >> 1, y = Y >> 1;
          const hit = px(march, x, y, 3) < 1;
          const want = hit ? [px(march, x, y, 0), px(march, x, y, 1), px(march, x, y, 2), px(march, x, y, 3)] : [0, 0, 0, 1];
          expect([px(out, X, Y, 0), px(out, X, Y, 1), px(out, X, Y, 2), px(out, X, Y, 3)]).toEqual(want);
        }
      }
    }
  });

  it('places the last layer by PyTorch pixel-shuffle order in both layouts', () => {
    const model: UpscaleModel = createUpscaleModel('zero', 'rgb', 1);
    const last = model.layers[model.layers.length - 1]!;
    for (let k = 0; k < 16; k++) last.bias[k] = k / 100;
    const march = makeImage(2, 2, 4);
    for (let p = 0; p < 4; p++) march.data.set([0.5, 0.5, 0.5, 0.25], p * 4);
    for (const layout of ['sp', 'dc'] as const) {
      const out = upscaleReference(march, model, layout, 0.1, 100, 4, 4);
      const rgb = (X: number, Y: number) => [px(out, X, Y, 0), px(out, X, Y, 1), px(out, X, Y, 2)];
      // (X=1,Y=0): i=0, j=1 -> sub-pixel 1 -> channels 1, 5, 9
      rgb(1, 0).forEach((v, c) => expect(v).toBeCloseTo(0.5 + [0.01, 0.05, 0.09][c]!, 6));
      // (X=0,Y=1): i=1, j=0 -> sub-pixel 2 -> channels 2, 6, 10
      rgb(0, 1).forEach((v, c) => expect(v).toBeCloseTo(0.5 + [0.02, 0.06, 0.10][c]!, 6));
      // (X=3,Y=3): i=1, j=1 -> sub-pixel 3 -> channels 3, 7, 11
      rgb(3, 3).forEach((v, c) => expect(v).toBeCloseTo(0.5 + [0.03, 0.07, 0.11][c]!, 6));
      expect(px(out, 3, 3, 3)).toBe(0.25);
    }
  });

  it('assembles the view-space normal after hit (rgbn) or after depth (rgbdn), hit-masked', () => {
    const march = randomMarch(6, 5, 11);
    const normal = { w: 6, h: 5, c: 3, data: new Float32Array(90).map((_, k) => Math.sin(k)) };
    for (const inputs of ['rgbn', 'rgbdn'] as const) {
      const model = createUpscaleModel('s8', inputs, 1);
      const x = assembleInput(march, model, 0.1, 100, normal);
      const base = inputs === 'rgbdn' ? 5 : 4;
      expect(x.c).toBe(inputs === 'rgbdn' ? 8 : 7);
      for (let p = 0; p < 30; p++) {
        const hit = march.data[p * 4 + 3]! < 1 ? 1 : 0;
        for (let c = 0; c < 3; c++) expect(x.data[p * x.c + base + c]).toBeCloseTo(normal.data[p * 3 + c]! * hit, 7);
        if (inputs === 'rgbdn') expect(x.data[p * x.c + 4]).toBeCloseTo(hit * linearDepth(march.data[p * 4 + 3]!, 0.1, 100) * model.inScale[4]!, 6);
      }
    }
    expect(() => assembleInput(march, createUpscaleModel('s8', 'rgbn', 1), 0.1, 100)).toThrow(/needs a normal image/);
    expect(() => assembleInput(march, createUpscaleModel('s8', 'rgbn', 1), 0.1, 100, { ...normal, w: 5 })).toThrow(/does not match/);
    // rgb/rgbd ignore a normal image
    expect(assembleInput(march, createUpscaleModel('s8', 'rgb', 1), 0.1, 100, normal).c).toBe(4);
  });

  it('sub-pixel and deconvolution layouts agree for random models (the Colbert equivalence)', () => {
    const march = randomMarch(9, 7, 23);
    const normal = { w: 9, h: 7, c: 4, data: new Float32Array(9 * 7 * 4).map((_, k) => Math.cos(k * 0.37)) };
    for (const id of ['s8', 's16', 't16'] as const) {
      for (const inputs of ['rgb', 'rgbd', 'rgbn', 'rgbdn'] as const) {
        const model = createUpscaleModel(id, inputs, 3);
        const sp = upscaleReference(march, model, 'sp', 0.1, 100, 18, 14, { normal });
        const dc = upscaleReference(march, model, 'dc', 0.1, 100, 18, 14, { normal });
        let maxDiff = 0;
        for (let k = 0; k < sp.data.length; k++) maxDiff = Math.max(maxDiff, Math.abs(sp.data[k]! - dc.data[k]!));
        expect(maxDiff, `${id}/${inputs}`).toBeLessThanOrEqual(1e-5);
      }
    }
  });

  it('marginOut reports each coverage decision relative to its threshold', () => {
    const march = randomMarch(5, 4, 5);
    const margin = new Float32Array(10 * 8);
    const out = upscaleReference(march, createUpscaleModel('s8', 'rgb', 2), 'dc', 0.1, 100, 10, 8, { marginOut: margin });
    for (let p = 0; p < 80; p++) {
      if (margin[p]! <= 0) expect(out.data[p * 4 + 3]).toBe(1);
    }
  });
});

describe('dilated conv', () => {
  it('a dilation-2 layer reads taps two texels away (edge-clamped), same weights', () => {
    const img = makeImage(5, 1, 1);
    img.data.set([0, 1, 2, 3, 4]);
    const w = new Float32Array(9); w[3] = 1; // left tap (ky=1, kx=0)
    const l1 = { inC: 1, outC: 1, dilation: 1, weights: w, bias: new Float32Array([0]), relu: false };
    const l2 = { ...l1, dilation: 2 };
    expect(convAt(img, l1, 0, 3, 0)).toBe(2);
    expect(convAt(img, l2, 0, 3, 0)).toBe(1);
    expect(convAt(img, l2, 0, 1, 0)).toBe(0); // x - 2 clamps to 0
  });
});

describe('run-4 head in the twin', () => {
  it('a zero head is a no-op; a nonzero head adds rgb only where covered and never below zero', () => {
    const march = randomMarch(6, 5, 21);
    const detail = { w: 12, h: 10, c: 4, data: new Float32Array(12 * 10 * 4).map((_, k) => (k % 4 === 3 ? 1 : Math.sin(k * 0.7))) };
    const m = createUpscaleModel('s8', 'rgb', 4, true);
    const base = upscaleReference(march, createUpscaleModel('s8', 'rgb', 4, false), 'sp', 0.1, 100, 12, 10);
    const same = upscaleReference(march, m, 'sp', 0.1, 100, 12, 10, { detail });
    expect(Array.from(same.data)).toEqual(Array.from(base.data));
    expect(() => upscaleReference(march, m, 'sp', 0.1, 100, 12, 10)).toThrow(/needs opts.detail/);
    m.head![1]!.bias.set([0.3, -5, 0.1]);
    const out = upscaleReference(march, m, 'sp', 0.1, 100, 12, 10, { detail });
    let changed = 0;
    for (let p = 0; p < 120; p++) {
      const covered = base.data[p * 4 + 3]! < 1;
      for (let c = 0; c < 3; c++) {
        const a = base.data[p * 4 + c]!, b = out.data[p * 4 + c]!;
        if (!covered) expect(b).toBe(a);
        else { expect(b).toBeGreaterThanOrEqual(0); if (a !== b) changed++; }
      }
      expect(out.data[p * 4 + 3]).toBe(base.data[p * 4 + 3]);
    }
    expect(changed).toBeGreaterThan(0);
  });
});

describe('run-5 refine channels in the twin', () => {
  it('a zero head is a no-op with refine; refine channels enter only where accepted (refineC.w < 1)', () => {
    const w = 12, h = 10;
    const march = randomMarch(6, 5, 21);
    const m = createUpscaleModel('s8', 'rgbn', 1, true, 'detail+refine');
    const detail = { w, h, c: 4, data: new Float32Array(w * h * 4).map((_, k) => (k % 4 === 3 ? 1 : Math.sin(k * 0.7))) };
    const refineN = { w, h, c: 4, data: new Float32Array(w * h * 4).map((_, k) => (k % 4 === 3 ? 1 : Math.cos(k * 0.3))) };
    const refineC = { w, h, c: 4, data: new Float32Array(w * h * 4).map((_, k) => (k % 4 === 3 ? (k % 8 === 3 ? 0.5 : 1) : 0.3)) };
    const normal = { w: march.w, h: march.h, c: 4, data: new Float32Array(march.w * march.h * 4).map((_, k) => Math.cos(k * 0.37)) };
    const plain = upscaleReference(march, createUpscaleModel('s8', 'rgbn', 1), 'sp', 0.1, 100, w, h, { normal });
    const same = upscaleReference(march, m, 'sp', 0.1, 100, w, h, { normal, detail, refineN, refineC });
    expect(Array.from(same.data)).toEqual(Array.from(plain.data));
    expect(() => upscaleReference(march, m, 'sp', 0.1, 100, w, h, { normal, detail })).toThrow(/needs opts.refineN and opts.refineC/);
    const x = assembleHeadInput(same, detail, march, { n: refineN, c: refineC });
    expect(x.c).toBe(17);
    for (let p = 0; p < w * h; p++) {
      const ga = refineC.data[p * 4 + 3]! < 1 ? 1 : 0;
      expect(x.data[p * 17 + 16]).toBe(ga);
      expect(x.data[p * 17 + 10]).toBeCloseTo(refineN.data[p * 4]! * ga);
      expect(x.data[p * 17 + 13]).toBeCloseTo(refineC.data[p * 4]! * ga);
    }
  });
});

it('encodes four checker phases separately from hit coverage, including true misses', () => {
  const march = makeImage(5, 4, 4);
  march.data.fill(1);
  const model = createUpscaleModel('t16', 'rgbp', 1);
  expect(() => assembleInput(march, model, 0.1, 100)).toThrow(/phase/);
  for (const x of [0, 1]) for (const y of [0, 1]) {
    const a = assembleInput(march, model, 0.1, 100, undefined, [x, y]);
    for (let i = 0; i < 20; i++) {
      expect(a.data[5*i+3]).toBe(0);
      expect(a.data[5*i+4]).toBe(Number((i%5)%2 === x && Math.floor(i/5)%2 === y));
    }
  }
});
