// src/lab/sdf-zombie/webgpu/character-view.test.ts
import { describe, it, expect, vi } from 'vitest';
import { buildCharacterBody, compileCharacterSheet, createWoundRing } from './character-view';
import { characterEntry, characterNames } from '../character-registry';
import { isSoldierFamily } from '../motion-profile';
import { severLimb } from '../sever';
import type { Wound } from '../damage';

// The GPU half needs a device and is covered by the capture gate instead.
// These cover the pure half: building and sheet compilation, which is where
// the bugs have actually been.

describe('buildCharacterBody', () => {
  it('keeps wound event identities through aging and advances past imported ids', () => {
    const ring=createWoundRing();
    const imported:Wound={primIdx:0,local:[0,0,0],radius:.055,type:'pellet',ageSec:0,eventId:41};
    ring.set([imported]);
    ring.set(ring.all().map(w=>({...w,ageSec:1})));
    const fresh=ring.stamp({primIdx:0,local:[.1,0,0],radius:.055,type:'pellet',ageSec:0},buildCharacterBody(characterEntry('soldier'),[0,0,0],[]),0);
    expect(ring.all()[0]!.eventId).toBe(41);
    expect(fresh.eventId).toBe(42);
  });
  it('keeps wound ownership aligned when bounded visual rows reorder and collapse history', () => {
    const body = buildCharacterBody(characterEntry('soldier'), [0,0,0], []);
    const arm = body.prims.findIndex(p => p.bone === 'upperarm.l');
    const torso = body.prims.findIndex(p => p.limb === 'torso' && p.op === 'add');
    const wound = (primIdx: number): Wound => ({ primIdx, local:[0,0,0], radius:.13, type:'blast', ageSec:0 });
    const ring = createWoundRing();
    ring.set([wound(torso), wound(torso), wound(arm)]);
    const visual = [wound(arm), { ...wound(torso), presetCut: true as const }];
    const setWounds = vi.fn();
    ring.refresh({ setWounds } as any, body, 0, visual);
    expect(setWounds.mock.calls[0]![7]).toEqual(visual.map(w => {
      const cluster = body.prims[w.primIdx]!.cluster;
      const c = body.clusters[cluster]!;
      return { cluster, start:c.start, count:c.count };
    }));
    expect(setWounds.mock.calls[0]![2]).toEqual([1, -1]);
  });

  it('gives soldier head shots a torn edge without doubling crowns or changing stored damage', () => {
    const body = buildCharacterBody(characterEntry('soldier'), [0,0,0], []);
    const primIdx = body.prims.findIndex(p => p.limb === 'head' && p.op === 'add');
    const hit: Wound = { primIdx, local:[0,0,0], radius:.16, type:'blast', ageSec:0 };
    const rows: Wound[] = [hit, { ...hit, crown: true }, { ...hit, rimScale: 0 }, { ...hit, type: 'burn' },
      { ...hit, primIdx: body.prims.findIndex(p => p.limb === 'torso') }, { ...hit, decal: true }];
    for (const name of ['soldier', 'zombie']) {
      const ring = createWoundRing(name);
      const setWounds = vi.fn();
      ring.refresh({ setWounds } as any, body, 0, rows);
      const args = setWounds.mock.calls[0]!;
      expect(args[10]).toEqual([name === 'soldier', false, false, false, false, false]);
      expect(args[4][2]).toBe(0);
      expect(args[13][1]).toBe(true);
      expect(hit.tear).toBeUndefined();
      expect(hit.ragged).toBeUndefined();
      ring.dispose();
    }
  });

  it('uploads the shoulder wound with arm ownership rather than a whole-body carve', () => {
    const body = buildCharacterBody(characterEntry('soldier'), [0,0,0], []);
    const primIdx = body.prims.findIndex(p => p.bone === 'upperarm.l');
    const ring = createWoundRing();
    ring.set([{ primIdx, local:[0,0,0], radius:.13, type:'blast', ageSec:0 }]);
    const setWounds = vi.fn();
    ring.refresh({ setWounds } as any, body, 0);
    const owners = setWounds.mock.calls[0]![7];
    const cluster = body.prims[primIdx]!.cluster;
    expect(body.clusters[cluster]!.limb).toBe('armL');
    expect(owners).toEqual([{ cluster, start:body.clusters[cluster]!.start, count:body.clusters[cluster]!.count }]);
  });

  it('retains anatomical wound ownership after its arm cluster is severed', () => {
    const body = buildCharacterBody(characterEntry('soldier'), [0,0,0], []);
    const primIdx = body.prims.findIndex(p => p.bone === 'upperarm.l');
    const ring = createWoundRing();
    ring.set([{ primIdx, local:[0,0,0], radius:.13, type:'blast', ageSec:0 }]);
    const severed = severLimb(body, 'armL').body;
    const cluster = body.prims[primIdx]!.cluster;
    expect(severed.clusters[cluster]!.alive).toBe(false);
    const setWounds = vi.fn();
    ring.refresh({ setWounds } as any, severed, 0);
    expect(setWounds.mock.calls[0]![7]).toEqual([
      { cluster, start:body.clusters[cluster]!.start, count:body.clusters[cluster]!.count },
    ]);
  });

  it('a cut row without a carve normal uploads a zero cap (the shader skips it), never null (a stale CAP row)', () => {
    const body = buildCharacterBody(characterEntry('soldier'), [0,0,0], []);
    const torso = body.prims.findIndex(p => p.limb === 'torso' && p.op === 'add');
    const crater: Wound = { primIdx: torso, local:[0,0,0], radius:.055, type:'pellet', ageSec:0 };
    const cut: Wound = { ...crater, shape: 'cut', cutDir: [0, 1, 0], kerf: 0.01, sag: 0, carveDepth: 0.03 };
    const ring = createWoundRing();
    ring.set([crater, cut]);
    const setWounds = vi.fn();
    ring.refresh({ setWounds } as any, body, 0);
    expect(setWounds.mock.calls[0]![6]).toEqual([null, { n: [0, 0, 0], depth: 0 }]);
    expect(setWounds.mock.calls[0]![12]![1]).not.toBeNull();   // still flagged a cut (bit 32)
  });

  it('builds every registered character without errors', () => {
    for (const name of characterNames()) {
      const errs: string[] = [];
      const body = buildCharacterBody(characterEntry(name), [0, 0, 0], errs);
      expect(errs, `${name}: ${errs.join(' | ')}`).toEqual([]);
      expect(body.prims.length).toBeGreaterThan(0);
    }
  });

  it('places the body at the requested start', () => {
    const errs: string[] = [];
    const a = buildCharacterBody(characterEntry('zombie'), [0, 0, 0], errs);
    const b = buildCharacterBody(characterEntry('zombie'), [5, 0, 3], errs);
    expect(b.prims[0]!.a[0] - a.prims[0]!.a[0]).toBeCloseTo(5, 6);
    expect(b.prims[0]!.a[2] - a.prims[0]!.a[2]).toBeCloseTo(3, 6);
  });
});

describe('compileCharacterSheet', () => {
  // The soldier FAMILY: the juggernaut wears the soldier's baked face and
  // sheet block verbatim (juggernaut.blob), red eyes included.
  it('opts only the soldier family into red-pixel emission while retaining Replace', () => {
    for (const name of characterNames()) {
      const { sheet, error } = compileCharacterSheet(characterEntry(name));
      expect(error).toBeNull();
      if (isSoldierFamily(characterEntry(name).profile)) {
        expect(sheet).toMatchObject({ decal: 1, eyeGlowRedOnly: 1 });
        expect(sheet!.eyeGlowAmp).toBeGreaterThan(0);
      } else if (sheet) {
        expect(sheet.eyeGlowRedOnly).toBe(0);
      }
    }
  });

  it('returns the blob own sheet when it declares one', () => {
    // The soldier has an owner-tuned bake; the zombie has no sheet block.
    expect(compileCharacterSheet(characterEntry('soldier')).sheet).not.toBeNull();
    expect(compileCharacterSheet(characterEntry('zombie')).sheet).toBeNull();
  });

  it('a bad sheet block is REPORTED, not thrown', () => {
    // compileSheet raises BlobError on an unknown key. One bad key cost an
    // hour on 2026-09-04 and silently swapped the soldier's face for the
    // zombie's. The catch must report loudly and fall back, not crash.
    // (The skeleton/root lines are the minimum parseable document: parseBlob
    // rejects a lone sheet block with `no "root" bone declared` before
    // compileSheet ever sees the key — plan defect, fixed here rather than
    // skipped.)
    const broken = {
      ...characterEntry('soldier'),
      src: 'skeleton\n  root pelvis at 0.9\nsheet\n  notAKey 1\n',
    };
    const r = compileCharacterSheet(broken);
    expect(r.sheet).toBeNull();
    expect(r.error).toMatch(/sheet/i);
  });

  it('every character with no sheet block falls back to the zombie flat', () => {
    const r = compileCharacterSheet(characterEntry('bloatmaw'));
    expect(r.sheet).toBeNull();
    expect(r.face.url).toBe('/assets/lab/zombie-face.png');
  });

  it('the zombie, which has no sheet block either, wears its own generated face (2026-12-01)', () => {
    const r = compileCharacterSheet(characterEntry('zombie'));
    expect(r.sheet).toBeNull();
    expect(r.face.url).toBe('/assets/lab/zombie-skullface-face.png');
    // Worn by luminance like the old 64 x 64 sheet, so the same level divides it out.
    expect(r.face.mean).toBe(0.406);
  });
});

describe('WoundRing.update', () => {
  const wound = (radius: number): Wound => ({ primIdx: 0, local: [0, 0, 0], radius, type: 'pellet', ageSec: 0 });

  it('rewrites the wound with that event id in its slot and keeps the id', () => {
    const ring = createWoundRing();
    const a = wound(0.01), b = wound(0.02), c = wound(0.03);
    ring.stampBundle([a, b, c]);
    const next = wound(0.09);
    expect(ring.update(b.eventId!, next)).toBe(true);
    expect(ring.all()).toHaveLength(3);
    expect(ring.all()[1]).toBe(next);
    expect(next.eventId).toBe(b.eventId);
    // The ids it hands out afterwards do not collide.
    const d = wound(0.04);
    ring.stampBundle([d]);
    expect(new Set(ring.all().map(x => x.eventId)).size).toBe(4);
  });

  it('the rewritten wound keeps the old wound\'s age (a live cut does not sit at age 0, nor restart when it settles)', () => {
    const ring = createWoundRing();
    const a = wound(0.01);
    ring.stampBundle([a]);
    a.ageSec = 1.25;
    const next = wound(0.09);
    expect(next.ageSec).not.toBe(1.25);
    expect(ring.update(a.eventId!, next)).toBe(true);
    expect(ring.all()[0]!.ageSec).toBe(1.25);
  });

  it('refuses an id that is no longer on the ring', () => {
    const ring = createWoundRing();
    ring.stampBundle([wound(0.01)]);
    expect(ring.update(999, wound(0.05))).toBe(false);
    expect(ring.all()).toHaveLength(1);
  });
});
