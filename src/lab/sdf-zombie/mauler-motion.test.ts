// src/lab/sdf-zombie/mauler-motion.test.ts
//
// Measure Iron Mauler foot and claw contact on its authored rig.

import { describe, expect, it } from 'vitest';
import { RAKE_TUNING } from './attack';
import { buildFromBlob } from './body-normal-bake/regions';
import { characterEntry } from './character-registry';
import { makeCollapseState, stepCollapse } from './collapse';
import type { Wound } from './damage';
import { rotateYaw } from './gait';
import { makeMotionJoints, makeMotionState, stepMotion, type MotionConfig, type MotionSignals } from './motion';
import { motionProfileFor } from './motion-profile';
import { bindRig } from './rig-bind';
import { len, sub } from './vec';
import { makeRng } from './wander';
import { makeMaulerMind, makeMaulerRehearsal } from './webgpu/enemy-mind';
import { createZombieActor, type ActorOptions } from './webgpu/game-actor';
import { buildSectorGround } from './webgpu/sector-ground';
import { parseSectorLevel } from './webgpu/sector-json';
import { createSectorNavigation } from './webgpu/sector-navigation';
import sectorsJson from '../../../public/assets/levels/fixtures/sectors.level.json?raw';

const iron = characterEntry('mauler-iron');
const body = buildFromBlob(iron.src);
const joints = makeMotionJoints(body, bindRig(body).rig.restPose)!;
const idx = joints.index;
const bounds = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 };
const intact = { armL: false, armR: false, legL: false, legR: false };
const calm: MotionSignals = {
  dt: 1 / 60, shot: null, fire: false, wounded: intact, severed: [], missing: intact,
  headAlive: true, forcedCollapse: false, freshWounds: [],
};
const idle: MotionConfig = { enabled: true, wander: false, profile: iron.profile };

describe('Iron Mauler', () => {
  function chase() {
    const mind = makeMaulerMind();
    let hits = 0;
    const actor = createZombieActor({
      id: 1, room: 1, seed: 42, start: [0, 0, 0], bounds, body, furniture: [],
      view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'],
      profile: iron.profile, mind, onMeleeContact: () => { hits++; },
    });
    return { mind, actor, hits: () => hits };
  }

  it.each([30, 60, 120])('carries a running start through the strike at %i Hz', hz => {
    const { mind, actor, hits } = chase();
    const player = { x: 0, z: 3.35, room: 1 };   // inside MAULER_CHARGE.minDist: he claws, not charges
    let start = 0, release = 0, impact = 0, minSpeed = Infinity;
    for (let i = 0; i < 2 * hz; i++) {
      actor.setBrainInput(player, true);
      actor.setRingInput(true, 0);
      const before = actor.pose().pos[2];
      actor.step(1 / hz);
      const z = actor.pose().pos[2];
      const debug = mind.debug();
      if (debug.state !== 'attack' || impact) continue;
      if (!start) start = before;
      if (!release && debug.swingT >= RAKE_TUNING.windupEnd) release = before;
      if (debug.swingT < RAKE_TUNING.strikeEnd) minSpeed = Math.min(minSpeed, (z - before) * hz);
      if (hits()) {
        impact = z;
        const hand = actor.rigJoints().points[idx[`hand${debug.side}`]]!;
        expect(Math.abs(hand[2] - player.z)).toBeLessThan(.20);
        expect(Math.abs(hand[0])).toBeLessThan(.32);
      }
    }
    expect(hits()).toBe(1);
    expect(player.z - start).toBeGreaterThan(2.3);
    expect(minSpeed).toBeGreaterThan(1);
    expect(impact - release).toBeGreaterThan(.25);
    expect(impact - start).toBeGreaterThan(1);
    expect(player.z - impact).toBeLessThanOrEqual(RAKE_TUNING.reach);
    expect(player.z - actor.pose().pos[2]).toBeGreaterThan(1.02);
  });

  it.each(['sidestep', 'retreat'])('commits to the last stride and misses a %s', dodge => {
    const { mind, actor, hits } = chase();
    const player = { x: 0, z: 3.35, room: 1 };   // inside MAULER_CHARGE.minDist: he claws, not charges
    let committedAt = 0;
    for (let i = 0; i < 4 * 60; i++) {
      if (!committedAt && mind.debug().swingT >= RAKE_TUNING.windupEnd) {
        committedAt = actor.pose().pos[2];
        if (dodge === 'sidestep') player.x += .9;
        else player.z += .9;
      }
      actor.setBrainInput(player, true);
      actor.setRingInput(true, 0);
      actor.step(1 / 60);
      // The Mauler can face the player again during cooldown.
      if (committedAt && mind.debug().swingT >= RAKE_TUNING.holdEnd) break;
    }
    expect(committedAt).toBeGreaterThan(0);
    const { pos, yaw } = actor.pose();
    expect(pos[2] - committedAt).toBeGreaterThan(.25);
    expect(pos[2] - committedAt).toBeLessThan(.75);
    expect(pos[0]).toBeCloseTo(0);
    expect(yaw).toBeCloseTo(0);
    expect(hits()).toBe(0);
  });

  it.each([4, 7.5])('takes real steps at %d m/s: no waiting on a foot, no sliding, no stretched leg', speed => {
    const rng = makeRng(7);
    let state = makeMotionState(7, [0, 0, 0]);
    state.wander.target = [0, 0, 60];
    const field = { minX: -99, maxX: 99, minZ: -99, maxZ: 99 };
    const sig = { ...calm, accel: 40, cruiseScale: speed / iron.profile.cruise };
    let points = joints.base.map(pos => ({ pos, prev: pos, pinned: false }));
    let slowest = Infinity, slip = 0, stretch = 0;
    for (let i = 0; i < 180; i++) {
      const before = state;
      const next = stepMotion(state, joints, { ...idle, wander: true, faceHeading: 0 }, sig, points, field, rng);
      state = next.state;
      const pose = next.frame.restPose;
      if (i >= 90) slowest = Math.min(slowest, (state.wander.pos[2] - before.wander.pos[2]) * 60);
      for (const side of ['L', 'R'] as const) {
        const hip = pose[idx[`hip${side}`]]!, knee = pose[idx[`knee${side}`]]!, foot = pose[idx[`foot${side}`]]!;
        const [thigh, shin] = joints.leg[side];
        stretch = Math.max(stretch, Math.abs(len(sub(knee, hip)) - thigh), Math.abs(len(sub(foot, knee)) - shin));
        const plant = state[`plant${side}`], old = before[`plant${side}`];
        if (i > 0 && plant.phase === 'stance' && old.phase === 'stance') slip = Math.max(slip, len(sub(foot, old.plantPoint)));
      }
      points = pose.map((pos, j) => ({ pos, prev: points[j]!.pos, pinned: false }));
    }
    expect(slowest).toBeGreaterThan(speed * .97);
    expect(slip).toBeLessThan(1e-5);
    expect(stretch).toBeLessThan(1e-5);
  });

  it.each([30, 60])('braces alternating hands opposite the support foot at pursuit speed (%i Hz)', hz => {
    expect(motionProfileFor('mauler-iron')).toBe(iron.profile);
    const rng = makeRng(7);
    let state = makeMotionState(7, [0, 0, 0]);
    state.wander.target = [0, 0, 8];
    const cfg = { ...idle, wander: true, faceHeading: 0 };
    let points = joints.base.map(pos => ({ pos, prev: pos, pinned: false }));
    let atSpeed = 0;
    const planted = { L: 0, R: 0 };
    for (let i = 0; i < 2 * hz; i++) {
      const next = stepMotion(state, joints, cfg, { ...calm, dt: 1 / hz }, points, bounds, rng);
      state = next.state;
      if (i === hz - 1) atSpeed = state.wander.pos[2];
      const pose = next.frame.restPose;
      for (const side of ['L', 'R'] as const) {
        const wrist = idx[`hand${side}`];
        const elbow = pose[idx[`elbow${side}`]]!;
        const hand = pose[wrist]!;
        const [upper, fore] = joints.arm[side];
        expect(len(sub(elbow, pose[idx[`shoulder${side}`]]!))).toBeCloseTo(upper, 5);
        expect(len(sub(hand, elbow))).toBeCloseTo(fore, 5);
        if (i < hz || hand[1] > .318 || points[wrist]!.pos[1] > .318) continue;
        expect(next.frame.posePins).toContain(wrist);
        expect(state[side === 'L' ? 'plantR' : 'plantL'].phase).toBe('stance');
        expect(len(sub(hand, points[wrist]!.pos))).toBeLessThan(.005);
        planted[side]++;
      }
      points = pose.map((pos, j) => ({ pos, prev: points[j]!.pos, pinned: false }));
    }
    expect(Math.min(planted.L, planted.R)).toBeGreaterThanOrEqual(2);
    expect(state.wander.pos[2] - atSpeed).toBeCloseTo(1.92, 1);
  });

  it.each(['travel', 'turn'])('plants a support foot through real %s without stretching either leg', mode => {
    const travel = mode === 'travel';
    const rng = makeRng(7);
    let state = makeMotionState(7, [0, 0, 0]);
    state.wander.target = [0, 0, 8];
    const cfg = { ...idle, wander: travel, faceHeading: travel ? 0 : Math.PI / 2 };
    let stretch = 0, slip = 0, reach = 0;
    const lifted = new Set<string>();
    let points = joints.base.map(pos => ({ pos, prev: pos, pinned: false }));
    for (let i = 0; i < 150; i++) {
      const before = state;
      const next = stepMotion(state, joints, cfg, calm, points, bounds, rng);
      state = next.state;
      const pose = next.frame.restPose;
      expect(state.plantL.phase === 'stance' || state.plantR.phase === 'stance').toBe(true);
      for (const side of ['L', 'R'] as const) {
        const hip = pose[idx[`hip${side}`]]!, knee = pose[idx[`knee${side}`]]!, foot = pose[idx[`foot${side}`]]!;
        const [thigh, shin] = joints.leg[side];
        stretch = Math.max(stretch, Math.abs(len(sub(knee, hip)) - thigh), Math.abs(len(sub(foot, knee)) - shin));
        reach = Math.max(reach, len(sub(foot, hip)) / (thigh + shin));
        const plant = state[`plant${side}`], old = before[`plant${side}`];
        if (plant.phase === 'swing') {
          if (foot[1] - joints.groundY > .05) lifted.add(side);
        } else {
          expect(next.frame.posePins).toContain(idx[`foot${side}`]);
          slip = Math.max(slip, Math.abs(foot[1] - joints.groundY));
          if (i > 0 && old.phase === 'stance') slip = Math.max(slip, len(sub(foot, old.plantPoint)));
        }
      }
      points = pose.map((pos, j) => ({ pos, prev: points[j]!.pos, pinned: false }));
    }
    expect(lifted.size).toBe(2);
    expect(stretch).toBeLessThan(1e-5);
    expect(reach).toBeLessThan(.97); // Keep flex in the knee even at the end of the stride.
    expect(slip).toBeLessThan(1e-5);
    expect(state.bodyYaw).toBeCloseTo(cfg.faceHeading, 4);
    if (travel) expect(state.wander.pos[2]).toBeGreaterThan(2);
    else expect(state.wander.pos).toEqual([0, 0, 0]);
  });

  it.each(['R', 'L'] as const)('puts the %s hand on the mark at the contact phase, at any heading', side => {
    for (const yaw of [0, .7, -Math.PI / 2, Math.PI]) {
      const state = makeMotionState(7, [2, 0, -3]);
      state.bodyYaw = state.wander.heading = yaw;
      const attack = { variant: 'rake' as const, side, phase: RAKE_TUNING.strikeEnd };
      const { frame } = stepMotion(state, joints, { ...idle, attack }, calm, [], bounds, makeRng(7));
      const hand = idx[`hand${side}`];
      const [x, , z] = rotateYaw(sub(frame.restPose[hand]!, state.wander.pos), -yaw);
      expect(frame.posePins).toContain(hand);
      expect(Math.abs(x)).toBeLessThan(.13);
      expect(Math.abs(z - 1.34)).toBeLessThan(.11);
    }
  });

  it('releases the footwork and rake on collapse', () => {
    const cfg: MotionConfig = { ...idle, attack: { variant: 'rake', side: 'R', phase: RAKE_TUNING.strikeEnd } };
    const state = stepMotion(makeMotionState(7, [0, 0, 0]), joints, cfg, calm, [], bounds, makeRng(7)).state;
    const fall = { ...calm, forcedCollapse: true };
    const next = stepMotion(state, joints, cfg, fall, [], bounds, makeRng(7));
    expect(next.frame.collapsed).toBe(true);
    expect(next.state.footwork).toBeUndefined();
    expect(next.frame.posePins).toBeUndefined();
    expect(next.frame.restPose).toEqual(stepMotion(state, joints, idle, fall, [], bounds, makeRng(7)).frame.restPose);
  });

  it('rehearses both claws in place without hurting the viewer', () => {
    const mind = makeMaulerRehearsal();
    const sides = new Set<string>();
    for (let i = 0; i < 180; i++) {
      const out = mind.step({
        dt: calm.dt, self: { x: 0, z: 0, room: 1, yaw: 0 }, player: { x: 1, z: 0, room: 1 },
        alerted: false, hasToken: false, drift: 0, roll: .4, rollDrift: .5,
      });
      expect(out).toMatchObject({ halt: true, faceHeading: 0, target: null, contact: false });
      expect(out.advance ?? null).toBeNull();
      if (out.attack?.variant === 'rake' && out.attack.phase >= RAKE_TUNING.strikeEnd) sides.add(out.attack.side);
    }
    expect(sides.size).toBe(2);
  });

  describe('charge', () => {
    function run(opts: { z: number; token?: boolean; wall?: number; seconds?: number; move?: (state: string, p: { x: number; z: number }) => void; hit?: string; blast?: string;
      once?: { state: string; kind: string }; every?: number }) {
      const mind = makeMaulerMind();
      const contacts: string[] = [], states: string[] = [], z: number[] = [];
      let once = opts.once;
      const player = { x: 0, z: opts.z, room: 1 };
      const furniture = opts.wall === undefined ? []
        : [{ min: [-9, 0, opts.wall] as [number, number, number], max: [9, 3, opts.wall + 1] as [number, number, number] }];
      const actor = createZombieActor({
        id: 1, room: 1, seed: 42, start: [0, 0, 0], bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 }, body, furniture,
        view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'],
        profile: iron.profile, mind, onMeleeContact: ({ variant }) => contacts.push(variant),
      });
      for (let i = 0; i < (opts.seconds ?? 5) * 60; i++) {
        opts.move?.(mind.debug().state, player);
        if (opts.hit && mind.debug().state === opts.hit) mind.stagger();
        const blow = () => actor.blast({ wounds: [], meterCredit: 0, impulse: { at: [0, 1, 0], vel: [0, 0, -4] } });
        if (opts.blast && mind.debug().state === opts.blast) blow();
        if (opts.every && i % Math.round(opts.every * 60) === 0) blow();
        if (once && mind.debug().state === once.state) { if (once.kind === 'slug') mind.stagger(); else blow(); once = undefined; }
        actor.setBrainInput(player, true);
        actor.setRingInput(opts.token ?? true, 0);
        actor.step(1 / 60);
        states.push(mind.debug().state);
        z.push(actor.pose().pos[2]);
      }
      return { contacts, states, z };
    }
    const has = (states: string[], state: string) => states.includes(state);
    /** Hold the player off so that only a charge can close the gap. */
    const keepAway = (from: { z: number }) => (state: string, p: { z: number }) => { if (state === 'pursue') p.z = Math.max(p.z, from.z); };

    it('coils, runs faster than the player walks, and rams once', () => {
      let first: { contacts: string[]; states: string[]; z: number[] } | undefined;
      for (const z of [7, 8, 8.5]) {
        const r = run({ z, move: keepAway({ z }) });
        if (has(r.states, 'charge')) { first = r; break; }
      }
      expect(first).toBeDefined();
      const { states, z, contacts } = first!;
      const a = states.indexOf('windup'), b = states.indexOf('charge'), end = states.findIndex((s, i) => i > b && s !== 'charge');
      expect(b - a).toBeGreaterThan(.5 * 60);
      expect(Math.max(...z.slice(b, end).map((v, i) => (v - z[b + i - 1]!) * 60))).toBeGreaterThan(6.5);
      expect(states[end]).toBe('chargeRecover');
      expect(contacts[0]).toBe('shove');
      expect(contacts.filter(c => c === 'shove').length).toBeLessThanOrEqual(states.filter((s, i) => s === 'charge' && states[i - 1] !== 'charge').length);
    });

    it('never charges without a token', () => {
      const r = run({ z: 8, token: false, move: (_, p) => { p.z = 8; } });
      expect(has(r.states, 'windup')).toBe(false);
    });

    it('misses a sidestep, and a wall behind you leaves him dazed', () => {
      const r = run({ z: 8, wall: 9.4, move: (state, p) => { if (state === 'charge') p.x = 3; } });
      expect(has(r.states, 'charge')).toBe(true);
      expect(has(r.states, 'stunned')).toBe(true);
      expect(r.states.slice(0, r.states.indexOf('stunned')).length).toBeGreaterThan(0);
      expect(r.contacts).not.toContain('shove');
    });

    it.each(['windup', 'charge'])('a heavy hit stops him in the %s', phase => {
      const r = run({ z: 8, hit: phase, seconds: 4 });
      const i = r.states.indexOf(phase === 'windup' ? 'windup' : 'charge');
      expect(i).toBeGreaterThan(0);
      expect(r.states[i + 1]).toBe('stagger');
      expect(r.contacts).not.toContain('shove');
    });

    it.each(['windup', 'charge'])('dynamite or an axe blow stops him in the %s', phase => {
      const r = run({ z: 8, blast: phase, seconds: 4 });
      expect(r.states).toContain(phase);
      expect(r.states).toContain('stagger');
      expect(r.contacts).not.toContain('shove');
    });

    describe('mind alone', () => {
      type In = Parameters<ReturnType<typeof makeMaulerMind>['step']>[0];
      const whole = { armL: false, armR: false, legL: false, legR: false };
      /** Steps him to the end of the run; `at` changes his input for the state he is in. */
      function ram(at: (state: string) => Partial<In>, playerY?: number) {
        const mind = makeMaulerMind(), self = { x: 0, z: 0, yaw: 0, room: 1 };
        const states: string[] = [];
        let contacts = 0;
        for (let i = 0; i < 240; i++) {
          const state = mind.debug().state;
          const out = mind.step({
            dt: 1 / 60, self: { ...self }, selfY: 0, travelSpeed: state === 'charge' ? 7.5 : 0,
            player: { x: 0, z: 7, room: 1, ...(playerY === undefined ? {} : { y: playerY }) },
            alerted: true, lineOfSight: true, hasToken: true, drift: 0, roll: 0, rollDrift: 0, missing: whole, canReach: () => true, ...at(state),
          });
          if (out.runSpeed) self.z += out.runSpeed / 60;
          if (out.contact) contacts++;
          const now = mind.debug().state;
          if (states.at(-1) !== now) states.push(now);
          if (now === 'chargeRecover') break;
        }
        return { states, contacts, z: self.z };
      }
      it('lands once on a player who stands still', () => expect(ram(() => ({})).contacts).toBe(1));
      it('runs at where he last saw you when you hide during the coil, and hits nobody', () => {
        const r = ram(s => s === 'windup' || s === 'charge' ? { lineOfSight: false, hasToken: false } : {});
        expect(r.states).toContain('charge');
        expect(r.states.at(-1)).toBe('chargeRecover');
        expect(r.contacts).toBe(0);
      });
      it('gives up the coil when his place in the ring goes', () =>
        expect(ram(s => s === 'windup' ? { hasToken: false } : {}).states).not.toContain('charge'));
      it.each(['windup', 'charge'])('stops when he loses a leg in the %s', phase => {
        const r = ram(s => s === phase ? { missing: { ...whole, legL: true } } : {});
        expect(r.states).toContain(phase);
        expect(r.states).not.toContain('chargeRecover');
        expect(r.contacts).toBe(0);
      });
      it('does not reach a player a storey below', () => expect(ram(() => ({}), -3).contacts).toBe(0));
    });

    it('comes at a player backed against a wall, where his own body would not fit', () => {
      const level = parseSectorLevel(JSON.parse(sectorsJson)), map = level.sectors!;
      const ground = buildSectorGround(map), navigation = createSectorNavigation(map, ground, level.rooms, []);
      expect(navigation.canStand([-3.68, 0, -1.5])).toBe(false);
      const mind = makeMaulerMind(), contacts: string[] = [];
      const actor = createZombieActor({
        id: 1, room: 1, seed: 42, start: [2.5, 0, -1.5], bounds: { minX: -4, maxX: 8, minZ: -8, maxZ: 0 }, body, furniture: [], ground, navigation,
        view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'],
        profile: iron.profile, mind, onMeleeContact: ({ variant }) => contacts.push(variant),
      });
      for (let i = 0; i < 300 && mind.debug().state !== 'chargeRecover'; i++) {
        actor.setEncounterOrder({ mode: 'combat', visible: true, player: { x: -3.68, z: -1.5, y: 0, room: 1 }, fireAllowed: false, moveTarget: null, halt: false });
        actor.setRingInput(true, 0);
        actor.step(1 / 60);
      }
      expect(contacts).toEqual(['shove']);
    });

    it.each(['slug', 'blast'])('a %s does not wake him from the wall early', kind => {
      const dazed = (hit: boolean) => {
        const r = run({ z: 6, wall: 8, seconds: 6, move: (state, p) => { if (state === 'charge') p.x = 4; },
          ...(hit ? { once: { state: 'stunned', kind } } : {}) });
        const i = r.states.indexOf('stunned');
        expect(i).toBeGreaterThan(0);
        return r.states.slice(i).findIndex(s => s !== 'stunned' && s !== 'stagger');
      };
      expect(dazed(true)).toBeGreaterThanOrEqual(dazed(false));
    });

    it('still claws a player who keeps swinging an axe at him', () => {
      const r = run({ z: 1.3, seconds: 6, every: .65 });
      expect(r.contacts.filter(c => c === 'rake').length).toBeGreaterThanOrEqual(2);
    });

    it.each([false, true])('a missed run stops at a ledge, but follows you off one (you below: %s)', below => {
      const level = parseSectorLevel(JSON.parse(sectorsJson)), map = level.sectors!;
      const ground = buildSectorGround(map), navigation = createSectorNavigation(map, ground, level.rooms, []);
      const mind = makeMaulerMind();
      const actor = createZombieActor({
        id: 1, room: 1, seed: 42, start: [-3.2, 0, -1.5], bounds: { minX: -4, maxX: 8, minZ: -8, maxZ: 0 }, body, furniture: [], ground, navigation,
        view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'],
        profile: iron.profile, mind,
      });
      const player = { x: 3.4, z: -1.5, y: 0, room: 1 };
      let charged = false, x = -9;
      for (let i = 0; i < 480 && mind.debug().state !== 'chargeRecover'; i++) {
        if (mind.debug().state === 'charge') {
          charged = true;
          if (below) Object.assign(player, { x: 5.5, y: -1 }); else player.z = -6.5;
        }
        actor.setEncounterOrder({ mode: 'combat', visible: true, player: { ...player }, fireAllowed: false, moveTarget: null, halt: false });
        actor.setRingInput(true, 0);
        actor.step(1 / 60);
        x = Math.max(x, actor.pose().pos[0]);
      }
      expect(charged).toBe(true);
      expect(mind.debug().state).toBe('chargeRecover');
      for (let i = 0; i < 20; i++) { actor.step(1 / 60); x = Math.max(x, actor.pose().pos[0]); }
      if (below) expect(x).toBeGreaterThan(4); else expect(x).toBeLessThan(4);
    });

    describe('hunting under an order to pursue', () => {
      const pursuer = (goal: [number, number, number]) => {
        const actor = createZombieActor({
          id: 1, room: 1, seed: 42, start: [0, 0, 0], bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 }, body, furniture: [],
          view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'],
          profile: iron.profile, mind: makeMaulerMind(),
        });
        actor.setEncounterOrder({ mode: 'pursue', visible: false, player: null, fireAllowed: false, moveTarget: goal, halt: false, goal });
        return actor;
      };
      it('reaches a spot beside or behind him instead of circling it', () => {
        const missed: string[] = [];
        for (const d of [0.8, 1.5, 2.25, 3, 5]) for (let k = 0; k < 8; k++) {
          const goal: [number, number, number] = [Math.sin(k * Math.PI / 4) * d, 0, Math.cos(k * Math.PI / 4) * d];
          const actor = pursuer(goal);
          let at = Infinity;
          for (let i = 0; i < 360 && at > .5; i++) { actor.step(1 / 60); at = Math.hypot(actor.pose().pos[0] - goal[0], actor.pose().pos[2] - goal[2]); }
          if (at > .5) missed.push(`${d} m, ${k * 45} deg`);
        }
        expect(missed).toEqual([]);
      });
      it.each([60, 144])('slows to a walk without locking his feet at %i Hz', hz => {
        const stuck: number[] = [];
        for (let hunt = .5; hunt < 3; hunt += .15) {
          const actor = pursuer([0, 0, 35]);
          for (let i = 0; i < hunt * hz; i++) actor.step(1 / hz);
          actor.setEncounterOrder({ mode: 'return', visible: false, player: null, fireAllowed: false, moveTarget: [0, 0, 35], halt: false, goal: [0, 0, 35] });
          for (let i = 0; i < hz; i++) actor.step(1 / hz);
          const z = actor.pose().pos[2];
          for (let i = 0; i < hz; i++) actor.step(1 / hz);
          if (actor.pose().pos[2] - z < iron.profile.cruise * .9) stuck.push(+hunt.toFixed(2));
        }
        expect(stuck).toEqual([]);
      });
      it('goes back to his old pace with a leg gone', () => {
        const actor = pursuer([0, 0, 30]);
        actor.step(1 / 60);
        actor.debugSever('legL', 'full');
        for (let i = 0; i < 60; i++) actor.step(1 / 60);
        const z = actor.pose().pos[2];
        for (let i = 0; i < 30; i++) actor.step(1 / 60);
        expect((actor.pose().pos[2] - z) * 2).toBeLessThan(iron.profile.cruise * 1.05);
      });
    });

    it('hunts at a run, and under encounter orders keeps to his own line in a charge', () => {
      const mind = makeMaulerMind();
      const actor = createZombieActor({
        id: 1, room: 1, seed: 42, start: [0, 0, 0], bounds: { minX: -40, maxX: 40, minZ: -40, maxZ: 40 }, body, furniture: [],
        view: { setRootShift() {}, update() {}, setHeadRotation() {}, setTime() {} } as unknown as ActorOptions['view'],
        profile: iron.profile, mind,
      });
      const order = (mode: 'pursue' | 'combat', visible: boolean, moveTarget: [number, number, number] | null, player: { x: number; z: number; room: number } | null) =>
        ({ mode, visible, player, fireAllowed: false, moveTarget, halt: false, goal: moveTarget });
      const speed = (n: number) => { const z = actor.pose().pos[2]; for (let i = 0; i < n; i++) actor.step(1 / 60); return (actor.pose().pos[2] - z) * 60 / n; };
      // Out of sight, on his way to where you were.
      actor.setEncounterOrder(order('pursue', false, [0, 0, 30], null));
      speed(60);
      expect(speed(30)).toBeGreaterThan(iron.profile.hunt!.speed * .95);
      // Walking home he is in no hurry.
      actor.setEncounterOrder({ ...order('pursue', false, [0, 0, 30], null), mode: 'return' });
      speed(60);
      expect(speed(30)).toBeCloseTo(iron.profile.cruise, 1);
      // In sight he charges; an order to go elsewhere does not bend the run.
      let charged = 0;
      for (let i = 0; i < 6 * 60 && charged < 20; i++) {
        const [x, , z] = actor.pose().pos;
        const charging = mind.debug().state === 'charge';
        actor.setEncounterOrder(order('combat', true, charging ? [30, 0, z] : null, { x: 0, z: z + 7, room: 1 }));
        actor.setRingInput(true, 0);
        actor.step(1 / 60);
// The order is off to +x; he only ever closes on the player, at x = 0.
        if (charging) { charged++; expect(Math.abs(actor.pose().pos[0])).toBeLessThanOrEqual(Math.abs(x) + 1e-6); }
      }
      expect(charged).toBe(20);
    });
  });

  it('takes three point-blank doubles, not one', () => {
    const doubles = (profile: typeof iron.profile) => {
      let state = makeCollapseState(), n = 0;
      while (state.phase === 'standing' && n < 20) {
        n++;
        state = stepCollapse(state, {
          wounds: Array.from({ length: 20 }, () => ({ type: 'pellet', primIdx: 0 })) as unknown as Wound[],
          severed: [], missing: intact, forced: false, ropes: [], ...(profile.toughness ? { toughness: profile.toughness } : {}),
        }, 1 / 60).state;
      }
      return n;
    };
    expect(doubles(motionProfileFor('zombie'))).toBe(1);
    expect(doubles(iron.profile)).toBe(3);
  });
});
