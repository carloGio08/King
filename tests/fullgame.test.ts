import { describe, expect, it } from 'vitest';
import { createWorld, step } from '../src/sim/world';

describe('full game', () => {
  it('a complete game against 3 AI nations reaches victory or defeat without errors (AI also plays the player)', async () => {
    const w = createWorld({ seed: 2 });
    w.state.options.autoplay = true;
    const limit = 10 * 60 * 60 * 5;
    while (!w.state.outcome && w.state.tick < limit) {
      step(w);
      if (w.state.tick % 3000 === 0) await new Promise((r) => setTimeout(r, 0)); // keep the test worker responsive
      if (w.state.tick % 600 === 0) {
        for (const n of w.state.nations) for (const r of ['gold', 'food', 'materials'] as const) expect(n.res[r]).toBeGreaterThanOrEqual(0);
        for (const a of w.state.armies) { expect(a.soldiers).toBeGreaterThan(0); expect(a.soldiers).toBeLessThanOrEqual(5000); expect(a.morale).toBeGreaterThanOrEqual(0); expect(a.morale).toBeLessThanOrEqual(100); }
        for (const s of w.state.sieges) { expect(s.progress).toBeGreaterThanOrEqual(0); expect(s.progress).toBeLessThanOrEqual(100); }
      }
    }
    expect(w.state.outcome).not.toBeNull();
    expect(w.state.nations.filter((n) => n.kind === 'ai').length).toBe(3);
  }, 900000);
});
