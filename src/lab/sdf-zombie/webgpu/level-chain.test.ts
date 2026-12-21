import { describe, expect, it } from 'vitest';
import { saveCarry, takeCarry } from './level-chain';

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
}

describe('level chain carry', () => {
  it('hands health to the level it was saved for, once', () => {
    const s = store();
    saveCarry(s, 'freedoom1-e1m2', { health: 63 });
    expect(takeCarry(s, 'freedoom1-e1m2')).toEqual({ health: 63 });
    expect(takeCarry(s, 'freedoom1-e1m2')).toBeNull();
  });
  it('drops a carry meant for another level', () => {
    const s = store();
    saveCarry(s, 'freedoom1-e1m2', { health: 63 });
    expect(takeCarry(s, 'freedoom1-e1m1')).toBeNull();
    expect(takeCarry(s, 'freedoom1-e1m2')).toBeNull();
  });
  it('ignores junk', () => {
    const s = store();
    s.setItem('blud.levelChain', '{nope');
    expect(takeCarry(s, 'x')).toBeNull();
  });
});
