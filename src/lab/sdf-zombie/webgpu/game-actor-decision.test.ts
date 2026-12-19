// src/lab/sdf-zombie/webgpu/game-actor-decision.test.ts
//
// Check alert consumption and encounter orders without creating a rig or a GPU view.

import { expect, it, vi } from 'vitest';
import { makeMotionState } from '../motion';
import { makeZombieMind, type EnemyMind, type MindInput } from './enemy-mind';
import { createActorDecision } from './game-actor-decision';

const player = { x: 2, z: 0, room: 1 };

function fixture(kind: EnemyMind['kind']) {
  const base = makeZombieMind();
  // Force a request to fire so that only the actor's encounter rules can veto it.
  const step = vi.fn((input: MindInput) => ({ ...base.step(input), fire: true }));
  const mind = { ...base, kind, step, meleeCapable: false };
  const decision = createActorDecision(
    { mind, seed: 27, room: 1, bounds: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 }, furniture: [] },
    () => true, () => false, () => ({ armL: false, armR: false, legL: false, legR: false }),
  );
  const state = makeMotionState(27, [0, 0, 0]);
  return { decision, step, decide: () => decision.decide(state, 0, 1 / 60, false, null) };
}

it('keeps a shot alert across input updates and consumes it on the first substep', () => {
  const { decision, step, decide } = fixture('zombie');
  decision.setBrainInput(player, true);
  decision.setBrainInput(player, false);
  decide();
  decide();
  expect(step.mock.calls.map(([input]) => input.alerted)).toEqual([true, false]);
});

it('restricts firing lanes to soldiers but requires sight for both kinds', () => {
  for (const kind of ['zombie', 'soldier'] as const) {
    const { decision, decide } = fixture(kind);
    const order = { mode: 'combat' as const, player, visible: true, fireAllowed: false, moveTarget: null, halt: false };
    decision.setEncounterOrder(order);
    expect(decide().fire).toBe(kind === 'zombie');
    decision.setEncounterOrder({ ...order, fireAllowed: true });
    expect(decide().fire).toBe(true);
    decision.setEncounterOrder({ ...order, fireAllowed: true, visible: false });
    expect(decide().fire).toBe(false);
  }
});

it('keeps the fallback player for reactions without leaking it into an unseen order', () => {
  const { decision, step, decide } = fixture('soldier');
  decision.setBrainInput(player, true);
  decision.setEncounterOrder({ mode: 'search', player: null, visible: false, fireAllowed: false, moveTarget: null, halt: false });
  decide();
  expect(step.mock.calls[0]![0]).toMatchObject({ player: null, alerted: false, lineOfSight: false });
  expect(decision.player).toBeNull();
  expect(decision.reactionPlayer).toBe(player);
});
