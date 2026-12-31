import { describe, expect, it } from 'vitest';
import { createCrowdGate, CROWD, liveMeshOptions, showsMesh, TURNING, unwatched, WATCHED } from './live-mesh-switch';

describe('the address', () => {
  it('meshes the living by default, and not with either switch off', () => {
    expect(liveMeshOptions('')).toEqual({ cell: 0.022, crowd: undefined, forced: false });
    expect(liveMeshOptions('?livemesh=0')).toBeNull();
    expect(liveMeshOptions('?corpsemesh=0&livemesh=1')).toBeNull();
  });
  it('reads the test settings', () => {
    expect(liveMeshOptions('?livemesh=1&livecell=30&livecrowd=0')).toEqual({ cell: 0.03, crowd: 0, forced: true });
  });
});

describe('the crowd gate', () => {
  it('opens at the limit and not before', () => {
    const g = createCrowdGate();
    expect(g.update(CROWD.on - 1, 1)).toBe(false);
    expect(g.update(CROWD.on, 1)).toBe(true);
  });
  it('stays open between the two limits, and through a short look away', () => {
    const g = createCrowdGate(8);
    g.update(8, 0.1);
    expect(g.update(5, 60)).toBe(true);
    expect(g.update(4, CROWD.hold - 0.5)).toBe(true);
    g.update(5, 0.1);
    expect(g.update(0, CROWD.hold - 0.5)).toBe(true);
    expect(g.update(0, 1)).toBe(false);
  });
  it('by default takes two, and ends when one is left', () => {
    const g = createCrowdGate();
    expect(g.update(1, 60)).toBe(false);
    expect(g.update(2, 1)).toBe(true);
    expect(g.update(2, 60)).toBe(true);
    expect(g.update(1, CROWD.hold)).toBe(false);
  });
  it('is always open at 0, and works at 1', () => {
    expect(createCrowdGate(0).update(0, 9)).toBe(true);
    const g = createCrowdGate(1);
    expect(g.update(0, 1)).toBe(false);
    expect(g.update(1, 1)).toBe(true);
    expect(g.update(0, CROWD.hold)).toBe(false);
  });
});

describe('whether a change would be seen', () => {
  const b = (deg: number, d: number, o = {}) => ({ drawn: true, x: Math.sin(deg * Math.PI / 180) * d, z: -Math.cos(deg * Math.PI / 180) * d, aimX: 0, aimZ: -1, turn: 0, ...o });
  it('is seen at the crosshair at any distance, on either side of it', () => {
    for (const d of [0.2, 1, 4, 20]) expect(unwatched(b(0, d))).toBe(false);
    expect(unwatched(b(10, 3))).toBe(false);
    expect(unwatched(b(-10, 3))).toBe(false);
  });
  it('is not seen at the edge of the view, and far bodies need less', () => {
    expect(unwatched(b(35, 3))).toBe(true);
    expect(unwatched(b(-35, 3))).toBe(true);
    expect(unwatched(b(10, WATCHED.farAt + 5))).toBe(true);
  });
  it('is not seen out of view or in a fast turn', () => {
    expect(unwatched(b(0, 3, { drawn: false }))).toBe(true);
    expect(unwatched(b(0, 3, { turn: TURNING + 0.1 }))).toBe(true);
  });
  it('counts the width of a near body', () => {
    expect(unwatched(b(25, 1.2))).toBe(false);
  });
});

describe('which of the two is drawn', () => {
  const s = { shown: false, needsMarch: false, crowded: true, unwatched: true };
  it('changes only while unwatched, both ways', () => {
    expect(showsMesh(s)).toBe(true);
    expect(showsMesh({ ...s, unwatched: false })).toBe(false);
    expect(showsMesh({ ...s, shown: true, unwatched: false, crowded: false })).toBe(true);
    expect(showsMesh({ ...s, shown: true, crowded: false })).toBe(false);
  });
  it('marches at once when the true shape is needed', () => {
    expect(showsMesh({ ...s, shown: true, needsMarch: true, unwatched: false })).toBe(false);
  });
});
