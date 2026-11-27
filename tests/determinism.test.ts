import { describe, expect, it } from 'vitest';
import { createWorld, fromSave, hashState, issue, serialize, step } from '../src/sim/world';
import type { Command } from '../src/commands/types';

function play(seed: number, seconds: number, saveAt?: number) {
  let w = createWorld({ seed });
  const a = w.state.armies.find((x) => x.nation === 0)!;
  const cap = w.state.settlements.find((s) => s.id === w.state.nations[0].capitalId)!;
  const script: [number, Command][] = [
    [10, { type: 'move', nation: 0, armyId: a.id, x: cap.x + 200, y: cap.y }],
    [50, { type: 'found', nation: 0, armyId: a.id, queue: true }],
    [400, { type: 'recruit', nation: 0, soldiers: 50 }],
    [900, { type: 'posture', nation: 0, armyId: a.id, posture: 'aggressive' }],
  ];
  for (let t = 0; t < seconds * 10; t++) {
    for (const [at, cmd] of script) if (at === t) issue(w, cmd);
    if (saveAt !== undefined && t === saveAt * 10) {
      w = fromSave(JSON.parse(serialize(w)));
    }
    step(w);
  }
  return w;
}

describe('determinism', () => {
  it('same seed + same commands → same state (with AI)', () => {
    const a = play(2024, 300), b = play(2024, 300);
    expect(hashState(a.state)).toBe(hashState(b.state));
    expect(a.commandLog.length).toBe(4);
  });
  it('save/restore mid-game yields the same result', () => {
    const a = play(77, 200), b = play(77, 200, 90);
    expect(hashState(b.state)).toBe(hashState(a.state));
  });
  it('replaying the command log reproduces the game', () => {
    const a = play(31, 150);
    const r = createWorld({ seed: 31 });
    const byTick = new Map<number, Command[]>();
    for (const e of a.commandLog) (byTick.get(e.tick) ?? byTick.set(e.tick, []).get(e.tick)!).push(e.cmd);
    for (let t = 0; t < 1500; t++) {
      // commands logged at tick t were queued during tick t-1
      for (const c of byTick.get(t) ?? []) r.state.commandQueue.push(c);
      step(r);
    }
    expect(hashState(r.state)).toBe(hashState(a.state));
  });
});
