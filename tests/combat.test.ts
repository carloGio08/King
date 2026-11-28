import { describe, expect, it } from 'vitest';
import { blankWorld, town, refresh, army, runSeconds, runUntil } from './helpers';
import { startBattle, rout } from '../src/sim/combat';
import { issue } from '../src/sim/world';
import { effectiveForce } from '../src/sim/quality';
import { territorySpeedMult } from '../src/sim/armies';

/** Battles last 10–40 s (faster than the original 30–90 s target, by request). */
describe('battle acceptance: 2:1', () => {
  for (const [sa, sb, gen] of [[2000, 1000, false], [600, 300, false], [1000, 1000, true]] as const) {
    it(`${sa} vs ${sb}${gen ? ' (force doubled by quality)' : ''}: wins in 10–40 s, <20% losses, loser routs`, () => {
      const w = blankWorld({ width: 1600, height: 800 });
      town(w, 100, 400, 'city', 0, 500); town(w, 1500, 400, 'city', 1, 500); refresh(w);
      const A = army(w, 0, 790, 400, sa, 80), B = army(w, 1, 810, 400, sb, 80);
      if (gen) { A.morale = 100; A.general = { id: 999, name: 'G', trait: 'strategist', level: 5, xp: 20 }; A.victories = 10; }
      const ratio = effectiveForce(w, A) / effectiveForce(w, B);
      expect(ratio).toBeGreaterThanOrEqual(1.95);
      issue(w, { type: 'attack', nation: 0, armyId: A.id, targetId: B.id });
      runSeconds(w, 0.3);
      const battle = w.state.battles[0];
      expect(battle).toBeDefined();
      const t = runUntil(w, () => !w.state.battles.includes(battle), 300);
      expect(t).toBeGreaterThanOrEqual(10);
      expect(t).toBeLessThanOrEqual(40);
      expect(battle.lossesA / battle.startSoldiersA).toBeLessThan(0.2);
      expect(w.state.armies.includes(B)).toBe(true);
      expect(B.status).toBe('routing');
      expect(B.soldiers).toBeGreaterThan(0);
      expect(A.victories).toBeGreaterThanOrEqual(1);
      expect(B.defeats).toBe(1);
    });
  }
  it('equal armies fight 10–40 s', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const A = army(w, 0, 790, 400, 1000), B = army(w, 1, 810, 400, 1000);
    const b = startBattle(w, A, B);
    const t = runUntil(w, () => !w.state.battles.includes(b), 300);
    expect(t).toBeGreaterThanOrEqual(10); expect(t).toBeLessThanOrEqual(40);
  });
  it('hostile armies that meet always fight, whatever their posture or destination', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const A = army(w, 0, 600, 400, 100), B = army(w, 1, 1000, 400, 100);
    A.posture = 'defensive'; B.posture = 'defensive';
    issue(w, { type: 'move', nation: 0, armyId: A.id, x: 1200, y: 400 });
    issue(w, { type: 'move', nation: 1, armyId: B.id, x: 400, y: 400 });
    runUntil(w, () => w.state.battles.length > 0, 30);
    expect(w.state.battles.length).toBe(1);
  });
  it('an idle army walked into is attacked by the one on the move', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const A = army(w, 0, 790, 400, 100), B = army(w, 1, 900, 400, 100);
    issue(w, { type: 'move', nation: 1, armyId: B.id, x: 700, y: 400 });
    runUntil(w, () => w.state.battles.length > 0, 20);
    expect(w.state.battles[0].attacker).toBe(B.id);
    void A;
  });
  it('flank attack by a reinforcement costs the enemy 10 morale and the allies merge', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const A = army(w, 0, 790, 400, 1000), B = army(w, 1, 810, 400, 1000);
    startBattle(w, A, B);
    const R = army(w, 0, 900, 400, 500); // behind the enemy: > 90° from the front
    const mB = B.morale;
    runSeconds(w, 12);
    expect(w.state.armies.includes(R)).toBe(false);
    expect(A.soldiers).toBeGreaterThan(1000);
    expect(B.morale).toBeLessThan(mB - 10);
  });
});

describe('rout and retreat', () => {
  it('routs toward the nearest refuge at least N cells from the fight, locked, +50% speed', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const near = town(w, 700, 400, 'village', 0, 100);  // 12.5 cells: too close
    const good = town(w, 250, 400, 'village', 0, 100);  // 67 cells (≥ routMinRefugeDistCells)
    expect(w.data.balance.combat.routMinRefugeDistCells).toBeLessThan(67);
    const far = town(w, 100, 700, 'village', 0, 100);
    town(w, 1500, 400, 'city', 1, 500);
    refresh(w);
    const B = army(w, 0, 790, 400, 300, 15), A = army(w, 1, 810, 400, 1000);
    A.posture = 'aggressive';
    const battle = startBattle(w, A, B);
    runUntil(w, () => !w.state.battles.includes(battle), 30);
    expect(B.status).toBe('routing');
    expect(B.routTargetId).toBe(good.id);
    const r = issueAndCheck(w, B.id);
    expect(r).toBe(false);
    const x0 = B.x, y0 = B.y; runSeconds(w, 2); const v = Math.hypot(B.x - x0, B.y - y0) / 2;
    expect(v).toBeCloseTo(w.data.balance.army.speed * w.data.balance.combat.routSpeedMult * territorySpeedMult(w, B), 0);
    runUntil(w, () => B.status === 'garrison', 120);
    expect(B.garrisonOf).toBe(good.id);
    const m = B.morale; runSeconds(w, 20);
    expect(B.morale).toBeGreaterThan(m);
    void near; void far;
  });
  it('aggressive winner pursues and inflicts 3–8% extra losses', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    town(w, 100, 400, 'village', 0, 100); refresh(w);
    const B = army(w, 0, 790, 400, 1000, 30), A = army(w, 1, 810, 400, 1000);
    A.posture = 'aggressive';
    const before = B.soldiers;
    rout(w, B, { x: 800, y: 400 }, A);
    const loss = (before - B.soldiers) / before;
    expect(loss).toBeGreaterThanOrEqual(0.03); expect(loss).toBeLessThanOrEqual(0.08);
    expect(A.orders[0].kind).toBe('pursue');
  });
  it('a surrounded army is destroyed', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const B = army(w, 0, 800, 400, 300, 10);
    for (const [dx, dy] of [[30, 0], [0, 30], [-30, 0], [0, -30]]) army(w, 1, 800 + dx, 400 + dy, 300);
    rout(w, B, B, null);
    expect(w.state.armies.includes(B)).toBe(false);
  });
});

function issueAndCheck(w: ReturnType<typeof blankWorld>, armyId: number): boolean {
  issue(w, { type: 'move', nation: 0, armyId, x: 1000, y: 100 });
  const before = w.events.length;
  runSeconds(w, 0.1);
  return !w.events.slice(before).some((e) => e.type === 'commandRejected');
}
