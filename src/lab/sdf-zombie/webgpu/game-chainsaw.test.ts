// @vitest-environment happy-dom
// src/lab/sdf-zombie/webgpu/game-chainsaw.test.ts
//
// The chainsaw harness against a stub ctx (no renderer, so no env, no GLB and no hands: the primitive stand-in) and an
// injected trace. Built like game-axe.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three/webgpu';
import { createChainsawHarness, type ChainsawDeps } from './game-chainsaw';
import { makeWeaponSlotState, requestSlot, type WeaponSlotState } from './game-weapon-slots';
import { SAW_POSE } from './saw-pose';
import { SAW } from './saw-contact';
import type { GameContext } from './game-context';
import type { Vec3 } from '../types';
import { CUT, type CutCalibre, type CutSeg } from '../cut-wound';
import { SAW_CALIBRE, SAW_CUT } from './saw-cut';
import type { Wound } from '../damage';
import type { ActorBlastEffect } from './game-actor';

// stampCut and unwarpCutSeg need a real body's field: stubbed, so the wound records what the harness asked for.
vi.mock('../cut-wound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../cut-wound')>()),
  unwarpCutSeg: (_body: unknown, seg: CutSeg) => ({ seg, field: () => 1, hit: seg.a, piece: 0 }),
  stampCut: (_prims: unknown, seg: CutSeg, calibre: CutCalibre): Wound => ({
    primIdx: 0, local: [(seg.a[0] + seg.b[0]) / 2, (seg.a[1] + seg.b[1]) / 2, (seg.a[2] + seg.b[2]) / 2],
    radius: Math.hypot(seg.b[0] - seg.a[0], seg.b[1] - seg.a[1], seg.b[2] - seg.a[2]) / 2,
    type: 'pellet', ageSec: 0, shape: 'cut', carveDepth: calibre.depth, kerf: calibre.kerf, severRadius: 0,
  }),
}));

const made: { dispose(): void }[] = [];
afterEach(() => { for (const r of made.splice(0)) r.dispose(); });

function fixture(live: 'chainsaw' | 'shotgun' = 'chainsaw') {
  let nextId = 1;
  const ring: Wound[] = [];
  const actor = {
    id: 7,
    at: { pos: [0, 0, -0.5] as Vec3, yaw: 0 },
    pose() { return this.at; },
    posed: () => ({ prims: [] }),
    blast: vi.fn((e: ActorBlastEffect) => { for (const w of e.wounds) { w.eventId = nextId++; ring.push(w); } }),
    regrowWound: vi.fn((id: number, w: Wound) => {
      const i = ring.findIndex(x => x.eventId === id);
      if (i < 0) return false;
      w.eventId = id; ring[i] = w; return true;
    }),
    sawHold: vi.fn(),
    rigImpulse: vi.fn(),
  };
  const ctx = {
    weapon: { aimRig: new THREE.Group(), viewModelAnchor: new THREE.Group(), slotState: makeWeaponSlotState(live) as WeaponSlotState },
    player: { player: { yaw: 0, pitch: 0 } },
    world: { actors: [actor], loop: null as unknown, sequence: null as { started: boolean; active: boolean } | null },
    boot: { canvas: {}, deferredApi: null },
    telemetry: { telemetry: { event: vi.fn() } },
  };
  /** A body 0.5 m down the aim; `body.on = false` removes it. */
  const body = { on: true, d: 0.5 };
  const view = { eye: [0, 1.6, 0] as Vec3, aim: [0, 0, -1] as Vec3 };
  const traceMelee = vi.fn((o: Vec3, d: Vec3, reach: number) =>
    body.on && body.d <= reach ? { actorId: 7, hit: [o[0] + d[0] * body.d, o[1] + d[1] * body.d, o[2] + d[2] * body.d] as Vec3 } : { actorId: -1, hit: null });
  const bleed = vi.fn();
  const deps: ChainsawDeps = { eye: () => view.eye, aimDir: () => view.aim, traceMelee, bleed };
  const saw = createChainsawHarness(ctx as unknown as GameContext, deps);
  made.push(saw);
  const ticks = (n: number, dt = 1 / 60) => { for (let i = 0; i < n; i++) saw.tick(dt); };
  return { ctx, saw, body, view, traceMelee, ticks, actor, ring, bleed };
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
});

describe('chainsaw harness: rev and bite', () => {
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

  it('a contact on an actor that is not in the world wounds nothing', () => {
    const f = fixture();
    f.ctx.world.actors.length = 0;
    f.saw.press();
    f.ticks(REV + 10);
    expect(f.saw.debug().contact?.actorId).toBe(7);
    expect(f.saw.debug().cut).toBeNull();
  });
});
