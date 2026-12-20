// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts
//
// The chainsaw harness against a stub ctx (no renderer, so no env, no GLB and no hands: the primitive stand-in) and an
// injected trace. Built like game-axe.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createChainsawHarness, type ChainsawDeps } from './game-chainsaw';
import { makeWeaponSlotState, requestSlot, type WeaponSlotState } from './game-weapon-slots';
import { SAW_POSE } from './chainsaw/pose';
import { sliceZombie } from './chainsaw/slice';
import { SAW, levelChain } from './chainsaw/contact';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { CUT, type CutCalibre, type CutSeg } from '../cut-wound';
import { SAW_CALIBRE, SAW_CUT, SAW_THROUGH } from './chainsaw/cut';
import type { Wound } from '../damage';
import type { ActorBlastEffect } from './game-actor';

vi.mock('./chainsaw/slice', () => ({ sliceZombie: vi.fn(() => () => null) }));

// stampCut and unwarpCutSeg need a real body's field: stubbed, so the wound records what the harness asked for.
vi.mock('../cut-wound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../cut-wound')>()),
  unwarpCutSeg: (_body: unknown, seg: CutSeg) => ({ seg, field: () => 1, hit: seg.a, piece: 0 }),
  stampCut: (_prims: unknown, seg: CutSeg, calibre: CutCalibre): Wound => ({
    primIdx: 0, local: [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2, (seg.a[2] + seg.b[2]) / 2],
    radius: Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]) / 2,
    type: 'pellet', ageSec: 0, shape: 'cut', carveDepth: calibre.depth, kerf: calibre.kerf, severRadius: 0,
    cutDir: [seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]],
  }),
}));

const made: { dispose(): void }[] = [];
afterEach(() => { for (const r of made.splice(0)) r.dispose(); });

function fixture(live: 'chainsaw' | 'shotgun' = 'chainsaw', flesh?: ChainsawDeps['flesh'], thickness?: ChainsawDeps['thickness']) {
  let nextId = 1;
  /** `takes: false`: the body takes no wound (a melting one: blast leaves the wound without an event id). */
  const mk = (id: number) => {
    const ring: Wound[] = [];
    const actor = {
      id, takes: true,
      at: { pos: [0, 0, -0.5] as Vec3, yaw: 0 },
      pose() { return this.at; },
      posed: () => ({ prims: [], clusters: [] }),
      wounds: () => ring,
      blast: vi.fn((e: ActorBlastEffect) => { if (actor.takes) for (const w of e.wounds) { w.eventId = nextId++; ring.push(w); } }),
      regrowWound: vi.fn((eid: number, w: Wound) => {
        const i = ring.findIndex(x => x.eventId === eid);
        if (i < 0) return false;
        w.eventId = eid; ring[i] = w; return true;
      }),
      sawHold: vi.fn(),
      rigImpulse: vi.fn(),
    };
    return { actor, ring };
  };
  const { actor, ring } = mk(7), other = mk(8);
  const ctx = {
    weapon: { aimRig: new THREE.Group(), viewModelAnchor: new THREE.Group(), slotState: makeWeaponSlotState(live) as WeaponSlotState },
    player: { player: { yaw: 0, pitch: 0 } },
    world: { actors: [actor, other.actor], loop: null as unknown, sequence: null as { started: boolean; active: boolean } | null },
    boot: { canvas: {}, handle: { camera: { fov: 70, aspect: 4/3 } }, deferredApi: null },
    telemetry: { telemetry: { event: vi.fn() } },
  };
  /** A body 0.5 m down the aim; `body.on = false` removes it. */
  const body = { on: true, d: 0.5, id: 7 };
  const view = { eye: [0, 1.6, 0] as Vec3, aim: [0, 0, -1] as Vec3 };
  const traceMelee = vi.fn((o: Vec3, d: Vec3, reach: number) =>
    body.on && body.d <= reach ? { actorId: body.id, hit: [o[0] + d[0] * body.d, o[1] + d[1] * body.d, o[2] + d[2] * body.d] as Vec3 } : { actorId: -1, hit: null });
  const bleed = vi.fn();
  const deps: ChainsawDeps = { eye: () => view.eye, aimDir: () => view.aim, traceMelee, bleed, ...(flesh ? { flesh } : {}), ...(thickness ? { thickness } : {}) };
  const saw = createChainsawHarness(ctx as unknown as GameContext, deps);
  made.push(saw);
  const ticks = (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) saw.tick(dt); };
  return { ctx, saw, body, view, traceMelee, ticks, actor, ring, bleed, other };
}

describe('chainsaw harness: input', () => {
  it('takes the left button only while it is the live slot', () => {
    expect(fixture('shotgun').saw.onMouseDown(0)).toBe(false);
    const f = fixture();
    expect(f.saw.onMouseDown(0)).toBe(true);
    expect(f.saw.debug().held).toBe(true);
    f.saw.onMouseUp(0);
    expect(f.saw.debug().held).toBe(false);
  });

  it('swallows other buttons on its slot without revving', () => {
    const f = fixture();
    expect(f.saw.onMouseDown(2)).toBe(true);
    expect(f.saw.debug().held).toBe(false);
  });

  it('a window blur lets go', () => {
    const f = fixture();
    f.saw.onMouseDown(0);
    window.dispatchEvent(new Event('blur'));
    expect(f.saw.debug().held).toBe(false);
  });

  it('switching away lets go and the saw winds down', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    expect(f.saw.debug().rev).toBe(1);
    f.ctx.weapon.slotState = requestSlot(f.ctx.weapon.slotState, 'shotgun');
    f.ticks(Math.ceil(SAW_POSE.revDownSec * 60) + 2);
    expect(f.saw.debug().held).toBe(false);
    expect(f.saw.debug().rev).toBe(0);
  });

  it('a scripted sequence blocks it', () => {
    const f = fixture();
    f.ctx.world.sequence = { started: true, active: true };
    expect(f.saw.press()).toBe(false);
  });

  it('everEquipped latches on the tick slot 9 is asked for, and stays after switching away', () => {
    const f = fixture('shotgun');
    f.ticks(10);
    expect(f.saw.everEquipped()).toBe(false);
    f.ctx.weapon.slotState = requestSlot(f.ctx.weapon.slotState, 'chainsaw');
    expect(f.ctx.weapon.slotState.live).toBe('shotgun');   // still lowering the shotgun
    f.ticks(1);
    expect(f.saw.everEquipped()).toBe(true);
    f.ctx.weapon.slotState = requestSlot(f.ctx.weapon.slotState, 'shotgun');
    f.ticks(120);
    expect(f.saw.everEquipped()).toBe(true);
  });
});

describe('chainsaw harness: rev and bite', () => {
  it('binds just once on a bone, slows the cut, runs free and resets on a new bite', () => {
    const f = fixture('chainsaw', undefined, () => 0);
    const center = [0, 1.6, -0.58];
    const bone = { a: center, b: center, radius: 0.08, scale: [1, 1, 1], cluster: 0, op: 'bone' };
    Object.assign(f.actor, { posed: () => ({
      prims: [{ cluster: 0 }], clusters: [{ id: 0, alive: true }], bonePrims: [bone],
    }) });
    for (let pass = 0; pass < 2; pass++) {
      f.saw.press();
      for (let i = 0; i < 20 && !f.saw.debug().cut; i++) f.ticks(1);
      f.ticks(2);
      const caught = f.saw.debug();
      expect(caught.bone.brake).toBe(1);
      f.ticks(1);
      expect(f.saw.debug().cut!.depth - caught.cut!.depth).toBeLessThan(SAW_CUT.depthRate / 120);
      f.ticks(6);
      expect(f.saw.debug().bone.run).toBe(1);
      f.ticks(36);
      expect(f.saw.debug().bone).toEqual({ brake: 0, run: 0 });
      expect(f.saw.debug().cut!.eventId).toBe(caught.cut!.eventId);
      f.saw.release();
      f.ticks(30);
      expect(f.saw.debug().drift).toEqual({ x: 0, y: 0 });
    }
  });

  it('idles without tracing', () => {
    const f = fixture();
    f.ticks(30);
    expect(f.saw.debug().phase).toBe('idle');
    expect(f.traceMelee).not.toHaveBeenCalled();
  });

  it('held with a body in reach: revs, then bites it, and counts one bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(Math.ceil(SAW_POSE.revUpSec * 60) + 12);
    const d = f.saw.debug();
    expect(d.phase).toBe('bite');
    expect(d.contact?.actorId).toBe(7);
    expect(d.contact?.point[2]).toBeCloseTo(-0.5, 6);
    expect(d.bites).toBe(1);
    expect(f.ctx.telemetry.telemetry.event).toHaveBeenCalledWith('saw-bite', { actor: 7 });
  });

  it('held with nothing in reach: revs, no contact', () => {
    const f = fixture();
    f.body.d = SAW.reach + 0.2;
    f.saw.press();
    f.ticks(40);
    expect(f.saw.debug().phase).toBe('rev');
    expect(f.saw.debug().contact).toBeNull();
    expect(f.saw.debug().bites).toBe(0);
  });

  it('losing the body and finding it again is a second bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    f.body.on = false;
    f.ticks(Math.ceil(SAW.biteGrace * 60) + 2);
    expect(f.saw.debug().contact).toBeNull();
    f.body.on = true;
    f.ticks(5);
    expect(f.saw.debug().bites).toBe(2);
  });

  it('a contact that flickers hit and miss is one bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    for (let i = 0; i < 40; i++) { f.body.on = i % 2 === 0; f.ticks(1); }
    expect(f.saw.debug().bites).toBe(1);
    expect(f.ctx.telemetry.telemetry.event.mock.calls.filter(c => c[0] === 'saw-bite')).toHaveLength(1);
  });

  it('a blur while held queues the recorded release instead of letting go behind the recording', () => {
    const f = fixture();
    const q: string[] = [];
    (f.ctx.weapon as unknown as { pendingMouse: string[] }).pendingMouse = q;
    f.saw.press();
    window.dispatchEvent(new Event('blur'));
    expect(q).toEqual(['x0']);
    expect(f.saw.debug().held).toBe(true);   // the tick applies the queued release (mouse-button.ts)
    window.dispatchEvent(new Event('blur'));
    f.saw.release();
    window.dispatchEvent(new Event('blur'));
    expect(q).toEqual(['x0', 'x0']);          // held twice, queued twice; not held, nothing queued
  });

  it('press reports false when it does not take, even if already held', () => {
    const f = fixture();
    expect(f.saw.press()).toBe(true);
    f.ctx.world.sequence = { started: true, active: true };
    expect(f.saw.press()).toBe(false);
  });

  it('traces along the aim it is given, not the camera', () => {
    const f = fixture();
    f.view.aim = [0.6, 0, -0.8];
    f.saw.press();
    f.ticks(30);
    expect(f.traceMelee.mock.calls.at(-1)![1]).toEqual([0.6, 0, -0.8]);
    expect(f.saw.debug().contact?.bar).toEqual([0.6, 0, -0.8]);
  });

  it('release ends the bite', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(30);
    f.saw.release();
    f.ticks(30);
    expect(f.saw.debug().contact).toBeNull();
    expect(f.saw.debug().phase).toBe('idle');
  });
});

describe('chainsaw harness: the rig', () => {
  it('is on the aim rig, shown on its slot and hidden when holstered', () => {
    const f = fixture();
    f.saw.updateRig();
    const rig = f.ctx.weapon.aimRig.getObjectByName('chainsaw-rig')!;
    expect(rig.visible).toBe(true);
    const g = fixture('shotgun');
    g.saw.updateRig();
    expect(g.ctx.weapon.aimRig.getObjectByName('chainsaw-rig')!.visible).toBe(false);
  });

  it('moves forward when revved, and the chain runs', () => {
    const f = fixture();
    f.saw.updateRig();
    const saw = f.ctx.weapon.aimRig.getObjectByName('chainsaw-saw')!;
    const z0 = saw.position.z, u0 = f.saw.debug().chainU;
    f.saw.press();
    f.ticks(30);
    f.saw.updateRig();
    expect(saw.position.z).toBeLessThan(z0 - 0.1);
    expect(f.saw.debug().chainU).toBeGreaterThan(u0 + 10);
  });
});

/** Ticks until the saw is at full rev and in the flesh. */
const REV = Math.ceil(SAW_POSE.revUpSec * 60) + 2;
const stamps = (f: ReturnType<typeof fixture>) => f.actor.blast.mock.calls.filter(c => c[0].wounds.length > 0);

describe('chainsaw harness: the growing cut', () => {
  it('a held bite stamps ONE cut at the saw calibre and regrows it deeper, never stamping again', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    expect(stamps(f)).toHaveLength(1);
    const first = f.ring[0]!;
    expect(first.kerf).toBe(SAW_CALIBRE.kerf);
    expect(first.live).toBe(true);
    const d0 = f.ring[0]!.carveDepth!;
    const r0 = f.actor.regrowWound.mock.calls.length;
    f.ticks(30);
    expect(stamps(f)).toHaveLength(1);
    expect(f.ring).toHaveLength(1);
    expect(f.actor.regrowWound.mock.calls.length - r0).toBeGreaterThanOrEqual(10);   // 30 Hz over these 0.5 s, less the tick slack
    expect(f.actor.regrowWound.mock.calls.length - r0).toBeLessThanOrEqual(16);
    expect(f.ring[0]!.carveDepth!).toBeGreaterThan(d0 + 0.08);
    expect(f.saw.debug().cut).toMatchObject({ actorId: 7, eventId: first.eventId, cuts: 1 });
  });

  it('the cut is in the body frame: a body that turns under a still bar keeps a start-length cut', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.actor.at = { pos: [0, 0, -0.5], yaw: 0.6 };
    f.ticks(10);
    // The contact point is on the body's axis here, so the turn drags nothing.
    expect(f.ring[0]!.radius * 2).toBeCloseTo(SAW_CUT.startLen, 3);
  });

  it('dragging the aim lengthens the cut', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.view.aim = [0.2, 0, -0.98];
    f.ticks(6);
    expect(f.ring[0]!.radius * 2).toBeGreaterThan(SAW_CUT.startLen + 0.05);
    expect(stamps(f)).toHaveLength(1);
  });

  it('past CUT.maxLen the cut closes (no longer live) and a second is stamped', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.view.eye = [CUT.maxLen, 1.6, 0];          // the whole view slides sideways: a long drag
    f.ticks(4);
    expect(stamps(f)).toHaveLength(2);
    expect(f.ring[0]!.live).toBe(false);
    expect(f.ring[1]!.live).toBe(true);
    expect(f.saw.debug().cut?.cuts).toBe(2);
  });

  it('letting go settles the cut: it is no longer live, and the saw holds none', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 6);
    f.saw.release();
    f.ticks(Math.ceil(SAW.biteGrace * 60) + 3);
    expect(f.ring[0]!.live).toBe(false);
    expect(f.saw.debug().cut).toBeNull();
  });

  it('a cut the ring lost is stamped anew, within the bite cap', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.ring.length = 0;                          // evicted behind the saw's back
    f.ticks(120);
    expect(stamps(f).length).toBeGreaterThanOrEqual(2);
    f.ring.length = 0; f.ticks(10); f.ring.length = 0; f.ticks(10); f.ring.length = 0; f.ticks(10);
    expect(stamps(f).length).toBeLessThanOrEqual(SAW_CUT.cutsPerBite);
  });

  it('a contact that flickers between two bodies stays on the first: no stamp a tick', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    for (let i = 0; i < 60; i++) { f.body.id = i % 2 === 0 ? 7 : 8; f.ticks(1); }
    const all = [...stamps(f), ...f.other.actor.blast.mock.calls.filter(c => c[0].wounds.length > 0)];
    expect(all.length).toBeLessThanOrEqual(2);
    expect(f.other.actor.blast).not.toHaveBeenCalled();         // no stamp and no beat on the body that flickered in
    expect(f.saw.debug().bites).toBe(1);
    expect(f.ring[0]!.live).toBe(true);
  });

  it('another body takes the bite over once the first has been out of contact past the grace', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.body.id = 8;
    f.ticks(Math.floor(SAW.biteGrace * 60) - 1);
    expect(f.other.ring).toHaveLength(0);
    expect(f.saw.debug().cut?.actorId).toBe(7);
    f.ticks(4);
    expect(f.other.ring).toHaveLength(1);
    expect(f.ring[0]!.live).toBe(false);
    expect(f.saw.debug().cut?.actorId).toBe(8);
    expect(f.saw.debug().bites).toBe(2);
  });

  it('a bar that strays off the cut ends the bite, and the next tick opens a new one where it is', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.view.eye = [0.05, 1.6, 0];                // a short drag: the direction is latched, level
    f.ticks(2);
    const d0 = f.ring[0]!.carveDepth!;
    f.view.eye = [0.05, 1.6 + SAW_CUT.startLen + 0.1, 0];   // and now well above the slot
    f.ticks(1);
    expect(stamps(f)).toHaveLength(1);
    expect(f.ring[0]!.live).toBe(false);
    expect(f.ring[0]!.carveDepth!).toBe(d0);    // the strayed tick did not deepen it
    expect(f.saw.debug().cut).toBeNull();
    f.ticks(1);
    expect(stamps(f)).toHaveLength(2);
    expect(f.ring[1]!.live).toBe(true);
    expect(f.saw.debug().cut).toMatchObject({ cuts: 1 });
    expect(f.ring[1]!.local[1]).toBeCloseTo(1.6 + SAW_CUT.startLen + 0.1, 6);
  });

  it('a body that leaves the world mid-bite still has its cut settled: the wound is not left live', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 6);
    const open = f.ring[0]!;
    expect(open.live).toBe(true);
    const regrows = f.actor.regrowWound.mock.calls.length;
    f.ctx.world.actors.length = 0;              // gone from the world, the trace still reports it
    f.ticks(3);
    expect(f.saw.debug().cut).toBeNull();
    expect(open.live).toBe(false);
    expect(f.actor.regrowWound.mock.calls.length).toBe(regrows);   // no ring to rewrite
  });

  it('a contact on an actor that is not in the world wounds nothing', () => {
    const f = fixture();
    f.ctx.world.actors.length = 0;
    f.saw.press();
    f.ticks(REV + 10);
    expect(f.saw.debug().contact?.actorId).toBe(7);
    expect(f.saw.debug().cut).toBeNull();
  });
});

describe('chainsaw harness: the sawn mark', () => {
  it('marks the bite\'s wound sawn, and the seam\'s too', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    expect(f.ring[0]!.sawn).toBe(true);
    f.saw.release();
    f.ticks(30);
    expect(f.ring[0]).toMatchObject({ sawn: true, live: false });
    f.saw.cut(7, [-0.1, 1.2, -0.4], [0.1, 1.2, -0.4], [0, 0, -1]);
    expect(f.ring.at(-1)!.sawn).toBe(true);
  });

  it('orders the cut\'s ends along the chain, so the wall\'s throw end is the chain\'s', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    const dir = f.ring[0]!.cutDir!, chain = f.saw.debug().contact!.chain;
    expect(dir[0] * chain[0] + dir[1] * chain[1] + dir[2] * chain[2]).toBeGreaterThan(0);
  });
});

describe('chainsaw harness: the order of the cut\'s ends', () => {
  const dirs = (f: ReturnType<typeof fixture>, from: number) => f.actor.regrowWound.mock.calls.slice(from).map(c => (c[1] as Wound).cutDir!);

  it('a drag straight up keeps one order from the write that latches it (no one-write flip of the throw end)', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    const from = f.actor.regrowWound.mock.calls.length;
    f.view.aim = [0, 0.2, -0.98];                // the bar swings up: the drag is across the level slot, not along it
    f.ticks(12);
    const up = dirs(f, from).filter(d => Math.abs(d[1]) > Math.abs(d[0]));   // the writes after the latch run up and down
    expect(up.length).toBeGreaterThanOrEqual(4);
    expect(new Set(up.map(d => Math.sign(d[1]))).size).toBe(1);
    // And it is the chain's: the contact's chain, once it has the cut's own plane, runs to the +along end.
    const chain = f.saw.debug().contact!.chain, last = up.at(-1)!;
    expect(last[0] * chain[0] + last[1] * chain[1] + last[2] * chain[2]).toBeGreaterThan(0);
  });

  it('the order holds for the rest of the bite and is decided afresh by the next', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    const from = f.actor.regrowWound.mock.calls.length;
    f.view.aim = [0, 0.2, -0.98];
    f.ticks(8);
    f.view.aim = [0.02, 0.24, -0.97];            // the bar wanders while the cut grows
    f.ticks(8);
    const up = dirs(f, from).filter(d => Math.abs(d[1]) > Math.abs(d[0]));
    expect(new Set(up.map(d => Math.sign(d[1]))).size).toBe(1);
    f.saw.release();
    f.ticks(Math.ceil(SAW.biteGrace * 60) + 3);
    f.view.aim = [0, 0, -1];
    f.saw.press();
    f.ticks(REV + 2);
    const dir = f.ring.at(-1)!.cutDir!, chain = f.saw.debug().contact!.chain;
    expect(dir[0] * chain[0] + dir[1] * chain[1] + dir[2] * chain[2]).toBeGreaterThan(0);
  });
});

describe('chainsaw harness: the body on the bar', () => {
  const beats = (f: ReturnType<typeof fixture>) => f.actor.blast.mock.calls.map(c => c[0]).filter(e => e.wounds.length === 0);

  it('keeps the first flinch stable for an angled bite while blood and judder follow the chain', () => {
    const f = fixture();
    f.body.on = false;
    f.saw.press();
    for (let i = 0; i < 35; i++) {
      const y = i * 0.01, l = Math.hypot(y, 1);
      f.view.aim = [0, y / l, -1 / l];
      f.ticks(1);
    }
    f.body.on = true;
    f.ticks(9);
    const c = f.saw.debug().contact!;
    const b = beats(f)[0]!;
    expect(Math.abs(c.chain[1])).toBeGreaterThan(0.7);
    const neutral = levelChain(c.bar);
    for (let i = 0; i < 3; i++) expect(b.impulse!.vel[i]).toBeCloseTo(neutral[i]!, 6);
    const kick = f.actor.rigImpulse.mock.calls[0]![1] as Vec3;
    expect(kick.reduce((sum, v, i) => sum + v * c.chain[i]!, 0)).toBeCloseTo(SAW_CUT.judderM, 6);
    expect(f.bleed.mock.calls[0]![3]).toEqual(c.chain);
  });

  it('beats at beatSec: a flinch with meter credit, a rig shake that alternates, and the hold renewed', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    f.ticks(Math.round(0.35 * 60));
    const b = beats(f);
    expect(b.length).toBeGreaterThanOrEqual(3);
    expect(b.length).toBeLessThanOrEqual(4);
    expect(b[0]).toMatchObject({ reaction: 'flinch' });
    expect(b[0]!.meterCredit).toBeCloseTo(SAW_CUT.meterPerSec * SAW_CUT.beatSec, 6);
    expect(b[0]!.impulse!.at).toEqual(f.saw.debug().contact!.point);
    expect(f.actor.sawHold.mock.calls.length).toBe(b.length);
    const shakes = f.actor.rigImpulse.mock.calls.map(c => c[1] as Vec3);
    expect(shakes.length).toBe(b.length);
    expect(Math.hypot(...shakes[0]!)).toBeCloseTo(SAW_CUT.judderM, 6);
    expect(shakes[0]![0] * shakes[1]![0] + shakes[0]![1] * shakes[1]![1] + shakes[0]![2] * shakes[1]![2]).toBeLessThan(0);
  });

  it('one beat a bite is heavy: a blast reaction, once', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2 + Math.round(1.5 * 60));
    const heavy = beats(f).filter(e => e.reaction === 'blast');
    expect(heavy).toHaveLength(1);
    expect(heavy[0]).toMatchObject({ gain: SAW_CUT.heavyGain });
  });

  it('bleeds on the stamp and again every goutSec, always as the SAME wound object (one emitter a cut)', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    expect(f.bleed).toHaveBeenCalledTimes(1);
    const key = f.bleed.mock.calls[0]![1];
    f.ticks(2 * 60);
    expect(f.bleed.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(f.bleed.mock.calls.length).toBeLessThanOrEqual(6);
    for (const c of f.bleed.mock.calls) expect(c[1]).toBe(key);
    expect(f.ring[0]).not.toBe(key);                            // the ring's wound has been rewritten since
  });

  it('a tick that spans several beats sends ONE blast with the credit of all of them', () => {
    const f = fixture();
    f.saw.press();
    f.ticks(REV + 2);
    const n = beats(f).length, shakes = f.actor.rigImpulse.mock.calls.length;
    f.saw.tick(0.35);
    const b = beats(f).slice(n);
    expect(b).toHaveLength(1);
    expect(b[0]!.meterCredit).toBeGreaterThanOrEqual(3 * SAW_CUT.meterPerSec * SAW_CUT.beatSec - 1e-9);
    expect(b[0]!.meterCredit).toBeLessThanOrEqual(4 * SAW_CUT.meterPerSec * SAW_CUT.beatSec + 1e-9);
    expect(f.actor.rigImpulse.mock.calls.length).toBe(shakes + 1);
  });

  it('a body that takes no wound (melting) is not counted, bled or reported', () => {
    const f = fixture();
    f.actor.takes = false;
    f.saw.press();
    f.ticks(REV + 60);
    expect(f.ring).toHaveLength(0);
    expect(f.bleed).not.toHaveBeenCalled();
    expect(f.saw.debug().cutsTotal).toBe(0);
    expect(f.saw.debug().cut).toMatchObject({ eventId: -1, cuts: 0 });
    expect(f.ctx.telemetry.telemetry.event.mock.calls.filter(c => c[0] === 'saw-cut')).toHaveLength(0);
  });

  it('no beats without a bite, and none once it is let go', () => {
    const f = fixture();
    f.body.on = false;
    f.saw.press();
    f.ticks(60);
    expect(f.actor.blast).not.toHaveBeenCalled();
    f.body.on = true;
    f.ticks(20);
    f.saw.release();
    f.ticks(30);
    const n = f.actor.blast.mock.calls.length;
    f.ticks(60);
    expect(f.actor.blast.mock.calls.length).toBe(n);
  });

  it('stops pulling at the same horizontal distance on a downward bite', () => {
    const f = fixture();
    f.view.aim = [0, -0.6, -0.8];
    f.body.d = 1.01;
    f.saw.press();
    f.ticks(REV + 20);
    expect(f.saw.pull()).toBeCloseTo(SAW_CUT.pull, 2);
    f.body.d = 0.83;
    f.ticks(2);
    expect(f.saw.debug().contact?.actorId).toBe(7);
    expect(f.saw.pull()).toBe(0);
  });

  it('pulls the player in while biting from further than pullStop, and not otherwise', () => {
    const f = fixture();
    expect(f.saw.pull()).toBe(0);
    f.body.d = SAW_CUT.pullStop + 0.05;   // inside the reach, past the stop
    f.saw.press();
    f.ticks(REV + 20);
    expect(f.saw.pull()).toBeCloseTo(SAW_CUT.pull, 2);
    f.body.d = SAW_CUT.pullStop - 0.05;
    f.ticks(2);
    expect(f.saw.pull()).toBe(0);
    f.saw.release();
    f.ticks(2);
    expect(f.saw.pull()).toBe(0);
  });
});

describe('chainsaw harness: the sawCut seam', () => {
  it('stamps one settled saw-calibre cut along a segment and bleeds it', () => {
    const f = fixture();
    expect(f.saw.cut(7, [-0.1, 1.2, -0.4], [0.1, 1.2, -0.4], [0, 0, -1], 0.09)).toBe(1);
    expect(f.ring).toHaveLength(1);
    expect(f.ring[0]).toMatchObject({ kerf: SAW_CALIBRE.kerf, carveDepth: 0.09 });
    expect(f.ring[0]!.live).toBeUndefined();
    expect(f.bleed).toHaveBeenCalledTimes(1);
    expect(f.saw.cut(99, [0, 0, 0], [1, 0, 0], [0, 0, -1])).toBe(0);
  });
});

describe('chainsaw harness: blood on the saw', () => {
  it('is clean until the chain is in a cut, soaks while it grinds, and keeps the blood after', () => {
    const f = fixture();
    expect(f.saw.debug().blood).toBe(0);
    f.ticks(30);                                              // idling, nothing held: still clean
    expect(f.saw.debug().blood).toBe(0);
    f.saw.press();
    f.ticks(120);                                             // two seconds on the body
    const wet = f.saw.debug().blood;
    expect(wet).toBeGreaterThan(0.4);
    f.saw.release();
    f.ticks(60);
    expect(f.saw.debug().blood).toBeGreaterThan(wet * 0.98);  // it dries over minutes
    expect(f.saw.debug().blood).toBeLessThan(wet);
  });
  it('a body that takes no wound puts no blood on the bar', () => {
    const f = fixture();
    f.actor.takes = false;
    f.saw.press();
    f.ticks(120);
    expect(f.saw.debug().blood).toBe(0);
  });
  it('the seam sets the level, clamped', () => {
    const f = fixture();
    f.saw.setBlood(2); expect(f.saw.debug().blood).toBe(1);
    f.saw.setBlood(-1); expect(f.saw.debug().blood).toBe(0);
  });
});

describe('chainsaw harness: flesh off the cut', () => {
  it('throws on its clock while a cut is open, from the bar\'s contact along the chain, and stops with the bite', () => {
    const flesh = vi.fn();
    const h = fixture('chainsaw', flesh);
    h.saw.press();
    for (let i = 0; i < 120; i++) h.saw.tick(1 / 60);
    const n = flesh.mock.calls.length;
    expect(n).toBeGreaterThanOrEqual(7);       // 2 s at 0.22 s, the first early
    expect(n).toBeLessThanOrEqual(10);
    const [actor, wound, point, chain] = flesh.mock.calls[0]!;
    expect(actor.id).toBe(h.saw.debug().cut!.actorId);
    expect(wound.sawn).toBe(true);
    expect(point).toHaveLength(3);
    expect(Math.hypot(chain[0], chain[1], chain[2])).toBeCloseTo(1, 3);
    // Every throw of one cut is of the SAME wound object (the cut's identity for blood), as the gouts are.
    for (const c of flesh.mock.calls) expect(c[1]).toBe(wound);
    expect(h.saw.debug().fleshThrown).toBe(n);
    h.saw.release();
    for (let i = 0; i < 60; i++) h.saw.tick(1 / 60);
    expect(flesh.mock.calls.length).toBe(n);
  });
  it('throws nothing with no dep', () => {
    const h = fixture();
    h.saw.press();
    for (let i = 0; i < 60; i++) h.saw.tick(1 / 60);
    expect(h.saw.debug().fleshThrown).toBe(0);
  });
  it('setFlesh(false) stops the throws and nothing else; true puts them back', () => {
    const flesh = vi.fn();
    const h = fixture('chainsaw', flesh);
    h.saw.setFlesh(false);
    h.saw.press();
    for (let i = 0; i < 120; i++) h.saw.tick(1 / 60);
    expect(flesh).not.toHaveBeenCalled();
    expect(h.saw.debug().fleshThrown).toBe(0);
    expect(h.saw.debug().cut).not.toBeNull();
    expect(h.bleed).toHaveBeenCalled();
    h.saw.setFlesh(true);
    for (let i = 0; i < 60; i++) h.saw.tick(1 / 60);
    expect(flesh.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(flesh.mock.calls.length).toBeLessThanOrEqual(6);
  });
  it('a body that takes no wound throws none', () => {
    const flesh = vi.fn();
    const h = fixture('chainsaw', flesh);
    h.actor.takes = false;
    h.saw.press();
    for (let i = 0; i < 120; i++) h.saw.tick(1 / 60);
    expect(flesh).not.toHaveBeenCalled();
  });
});

describe('chainsaw harness: going through', () => {
  /** A held bite on a fake limb `thickness` m thick under the bar, from the tick its cut opens. The fake body's
   *  `sawThrough` answers `result` ('limb' unless given), and what it cut is no longer under the bar. */
  function harnessBitingAFakeLimb(o: { thickness: number; sawThrough?: () => 'limb' | 'head' | null }) {
    const thickness = vi.fn((..._a: Parameters<NonNullable<ChainsawDeps['thickness']>>) => o.thickness);
    const f = fixture('chainsaw', undefined, thickness);
    const sawThrough = vi.fn((_primIdx: number, _point: Vec3, _n: Vec3, _vel: Vec3, _cutEventId?: number) => {
      const r = o.sawThrough ? o.sawThrough() : 'limb';
      if (r) f.body.on = false;
      return r;
    });
    const actor = Object.assign(f.actor, { sawThrough });
    f.saw.press();
    for (let i = 0; i < 60 && !f.saw.debug().cut; i++) f.ticks(1);
    expect(f.saw.debug().cut).not.toBeNull();
    const runFor = (sec: number) => f.ticks(Math.round(sec * 60));
    /** The rig shakes' sizes, in order. */
    const shakes = () => f.actor.rigImpulse.mock.calls.map(c => Math.hypot(...(c[1] as Vec3)));
    return { ...f, actor, thickness, runFor, shakes };
  }

  it('goes through once the cut is deep enough and the bite has lasted', () => {
    const h = harnessBitingAFakeLimb({ thickness: 0.08 });
    h.runFor(SAW_THROUGH.minSec - 0.1);
    expect(h.actor.sawThrough).not.toHaveBeenCalled();
    expect(h.saw.debug().thick).toBe(0.08);
    // Deep enough already, and waiting on the bite's age: the build follows that, part way up.
    expect(h.saw.debug().near).toBeGreaterThan(0.2);
    expect(h.saw.debug().near).toBeLessThan(0.8);
    const cut = h.saw.debug().cut!;
    const at = h.saw.debug().contact!;
    h.runFor(0.3);
    expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);
    const [primIdx, point, n, vel, cutEventId] = h.actor.sawThrough.mock.calls[0]!;
    expect(primIdx).toBe(0);                                     // the open cut's owner (the stubbed stampCut's)
    expect(cut.eventId).toBeGreaterThanOrEqual(0);
    expect(cutEventId).toBe(cut.eventId);                        // the saw's own cut, for the body to take off the stub
    expect(point).toEqual(at.point);
    expect(n).toEqual(cut.normal);
    // Along the chain, and up.
    expect(vel[0] * at.chain[0] + vel[2] * at.chain[2]).toBeGreaterThan(0);
    expect(vel[1]).toBeCloseTo(at.chain[1] * SAW_THROUGH.push + SAW_THROUGH.lift, 6);
    expect(vel[1]).toBeGreaterThan(0);
    expect(h.saw.debug().throughs).toBe(1);
    expect(h.saw.debug().lastThrough).toBe('limb');
    expect(h.saw.debug().cut).toBeNull();                        // the bite ended
    expect(h.saw.debug().phase).toBe('through');
    expect(h.ring[0]!.live).toBe(false);                         // and its cut is not left live
    expect(h.ctx.telemetry.telemetry.event).toHaveBeenCalledWith('saw-through', { actor: 7, result: 'limb' });
    expect(h.actor.blast.mock.calls.every(c => !c[0].forceCollapse)).toBe(true);
    // The kickback is one tick's order: it runs out.
    h.runFor(SAW_POSE.throughSec + 0.1);
    expect(h.saw.debug().phase).not.toBe('through');
    expect(h.saw.debug().throughs).toBe(1);
  });

  it('no bite opens while the saw is kicked back; the next contact after that is a new bite, with its own age', () => {
    const h = harnessBitingAFakeLimb({ thickness: 0.08 });
    h.runFor(0.4);
    expect(h.saw.debug().throughs).toBe(1);
    const bites = h.saw.debug().bites, cuts = h.saw.debug().cutsTotal;
    h.body.on = true;                                            // the stub is still under the bar
    // Through at the 0.3 s beat: the kick has about a quarter second left.
    h.runFor(0.15);
    expect(h.saw.debug().phase).toBe('through');
    expect(h.saw.debug().bites).toBe(bites);
    expect(h.saw.debug().cut).toBeNull();
    expect(h.saw.debug().cutsTotal).toBe(cuts);
    h.runFor(SAW_POSE.throughSec);
    expect(h.saw.debug().phase).not.toBe('through');
    expect(h.saw.debug().bites).toBe(bites + 1);
    expect(h.saw.debug().cut).not.toBeNull();
    expect(h.saw.debug().biteSec).toBeLessThan(SAW_POSE.throughSec);
    expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);         // not at once: the new bite has to last too
    h.runFor(0.5);
    expect(h.actor.sawThrough).toHaveBeenCalledTimes(2);
  });

  it('measures on the beat, on the open cut\'s prim, from the contact along the bar', () => {
    const h = harnessBitingAFakeLimb({ thickness: SAW_THROUGH.maxThick });
    h.runFor(0.35);
    expect(h.thickness.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(h.thickness.mock.calls.length).toBeLessThanOrEqual(4);
    const [a, primIdx, point, bar] = h.thickness.mock.calls[0]!;
    expect(a).toBe(h.actor);
    expect(primIdx).toBe(0);
    expect(point).toEqual(h.saw.debug().contact!.point);
    expect(bar).toEqual(h.saw.debug().contact!.bar);
  });

  it('builds toward a torso split on the dragged wound when the moving actor recoils across it', () => {
    const f = fixture('chainsaw', undefined, () => 0.09);
    const sawThrough = vi.fn(() => 'head');
    Object.assign(f.ctx, { render: { segMeshCache: {} }, vfx: { bleedEnabled: false } });
    const segment = { limb: 'torso' };
    Object.assign(f.actor, { posed: () => ({ prims: [segment] }), characterName: () => 'zombie', sawThrough });
    f.saw.press();
    f.ticks(REV + 4);
    f.view.eye = [0.06, 1.6, 0]; // horizontal drag latches
    f.ticks(4);
    segment.limb = 'armL'; // next short segment of the same drag lands on a swinging elbow
    f.view.eye = [0.25, 1.6, 0];
    f.ticks(2);
    expect(f.saw.debug().cut?.cuts).toBe(2);
    f.actor.at.pos = [0, -0.08, -0.5]; // the kerf moves down while the aim stays at y=1.6
    segment.limb = 'head'; // nearest skin during the flinch
    f.ticks(14);
    expect(sawThrough).not.toHaveBeenCalled();
    expect(f.saw.debug().near).toBeGreaterThan(0);
    expect(sliceZombie).not.toHaveBeenCalled();
    f.ticks(26);
    expect(sliceZombie).toHaveBeenCalledTimes(1);
    const [, , center, normal] = vi.mocked(sliceZombie).mock.calls[0]!;
    expect(center[1]).toBeCloseTo(1.52);
    expect(center[1]).toBeCloseTo(f.ring[1]!.local[1]);
    expect(Math.abs(normal[1])).toBeCloseTo(1);
    expect(f.saw.debug().lastThrough).toBe('torso');
  });

  it('does not treat a max-thickness hit on a non-sliceable body as a limb', () => {
    const h = harnessBitingAFakeLimb({ thickness: SAW_THROUGH.maxThick });
    h.runFor(2);
    expect(h.actor.sawThrough).not.toHaveBeenCalled();
    expect(h.saw.debug().near).toBe(0);
    expect(h.saw.debug().throughs).toBe(0);
    expect(h.saw.debug().lastThrough).toBeNull();
  });

  it('with no thickness dep and no body to measure, nothing goes through', () => {
    const f = fixture();
    const sawThrough = vi.fn(() => 'limb' as const);
    Object.assign(f.actor, { sawThrough });
    f.saw.press();
    f.ticks(REV + 2 + 120);
    expect(sawThrough).not.toHaveBeenCalled();
    expect(f.saw.debug().thick).toBe(0);
  });

  it('asks once, not every beat, when the body refuses', () => {
    const h = harnessBitingAFakeLimb({ thickness: 0.08, sawThrough: () => null });
    h.runFor(2);
    expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);
    expect(h.saw.debug().throughs).toBe(0);
    expect(h.saw.debug().cut).not.toBeNull();                    // the bite goes on
    expect(h.saw.debug().thick).toBe(SAW_THROUGH.maxThick);
    expect(h.saw.debug().phase).toBe('bite');
  });

  it('the judder builds over the last stretch, and is the plain one again once the body has refused', () => {
    const h = harnessBitingAFakeLimb({ thickness: 0.08, sawThrough: () => null });
    h.runFor(1.2);
    const s = h.shakes();
    expect(s[0]!).toBeCloseTo(SAW_CUT.judderM, 6);               // a shallow cut
    expect(Math.max(...s)).toBeCloseTo(SAW_CUT.judderM * SAW_THROUGH.judderGain, 6);
    expect(s[s.length - 1]!).toBeCloseTo(SAW_CUT.judderM, 6);
  });

  it('the spray builds over the last stretch: the next gout comes sooner', () => {
    const gouts = (thickness: number) => {
      const h = harnessBitingAFakeLimb({ thickness, sawThrough: () => null });
      h.runFor(0.42);
      return h.bleed.mock.calls.length;
    };
    expect(gouts(SAW_THROUGH.maxThick)).toBe(1);                 // the stamp's alone: goutSec has not run
    expect(gouts(0.08)).toBe(2);
  });

  it('opens an attached skull without calling neck detachment, and respects a blocked split', () => {
    for (const blocked of [true, false]) {
      const f = fixture('chainsaw', undefined, () => 0.17);
      const neck = { limb: 'head', bone: 'neck', a: [0, 1.4, -0.52], b: [0, 1.48, -0.52] };
      const sawThrough = vi.fn();
      Object.assign(f.actor, {
        posed: () => ({ prims: [neck] }), characterName: () => 'zombie', headPopping: () => false, sawThrough,
      });
      const face = { primIdx: 0, headRegion: 'split+' };
      const open = vi.fn(() => blocked ? null : [face]);
      Object.assign(f.ctx.weapon, { headSplit: { open, isOpen: () => false } });
      f.saw.press();
      f.ticks(38);
      expect(open).toHaveBeenCalledTimes(1);
      expect(sawThrough).not.toHaveBeenCalled();
      expect(f.saw.debug().lastThrough).toBe(blocked ? null : 'split');
      expect(f.actor.blast.mock.calls.some(([b]) => b.forceCollapse)).toBe(!blocked);
      expect(f.ring.includes(face as Wound)).toBe(!blocked);
    }
  });

  it('a head through forces the collapse', () => {
    const h = harnessBitingAFakeLimb({ thickness: 0.1, sawThrough: () => 'head' });
    h.runFor(1);
    expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);
    expect(h.actor.blast).toHaveBeenCalledWith(expect.objectContaining({ forceCollapse: true, wounds: [], reaction: 'blast' }));
    expect(h.saw.debug().lastThrough).toBe('head');
  });

  it('the seam forces the open cut through now, whatever its depth; with no open cut on that body it does nothing', () => {
    const h = harnessBitingAFakeLimb({ thickness: SAW_THROUGH.maxThick });
    h.runFor(0.1);
    expect(h.saw.through(8)).toBeNull();                         // not the body on the bar
    expect(h.actor.sawThrough).not.toHaveBeenCalled();
    expect(h.saw.through(7)).toBe('limb');
    expect(h.actor.sawThrough).toHaveBeenCalledTimes(1);
    expect(h.saw.debug().throughs).toBe(1);
    expect(h.saw.debug().cut).toBeNull();
    expect(h.saw.through(7)).toBeNull();                         // the bite is over
    h.runFor(1 / 60);
    expect(h.saw.debug().phase).toBe('through');                 // the kick is the next tick's
  });
});
