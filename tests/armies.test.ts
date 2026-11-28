import { describe, expect, it } from 'vitest';
import { blankWorld, town, refresh, army, runSeconds, runUntil } from './helpers';
import { issue } from '../src/sim/world';
import { mergeInto, splitArmy, territorySpeedMult } from '../src/sim/armies';

describe('merge and split', () => {
  it('split then merge conserves soldiers and supplies', () => {
    const w = blankWorld();
    town(w, 100, 100, 'city', 0, 500); refresh(w);
    const a = army(w, 0, 300, 300, 1000, 70);
    a.victories = 3;
    const supplies = a.supplies;
    const b = splitArmy(w, a, 350)!;
    expect(a.soldiers + b.soldiers).toBe(1000);
    expect(b.morale).toBe(70);
    expect(b.general).toBeNull();
    expect(a.supplies + b.supplies).toBeCloseTo(supplies, 6);
    expect(b.supplies / b.soldiers).toBeCloseTo(a.supplies / a.soldiers, 6);
    expect(b.victories).toBe(3);
    b.morale = 40;
    mergeInto(w, a, b);
    expect(a.soldiers).toBe(1000);
    expect(a.morale).toBeCloseTo((650 * 70 + 350 * 40) / 1000, 6);
    expect(a.supplies).toBeCloseTo(supplies, 6);
    expect(w.state.armies.length).toBe(1);
  });
  it('merge order via commands: armies meet and fuse, best general stays', () => {
    const w = blankWorld();
    const a = army(w, 0, 200, 200, 600), b = army(w, 0, 260, 200, 400);
    a.general = { id: 900, name: 'X', trait: 'swift', level: 1, xp: 0 };
    b.general = { id: 901, name: 'Y', trait: 'strategist', level: 3, xp: 6 };
    issue(w, { type: 'merge', nation: 0, armyId: a.id, targetId: b.id });
    runSeconds(w, 10);
    expect(w.state.armies.length).toBe(1);
    expect(w.state.armies[0].soldiers).toBe(1000);
    expect(w.state.armies[0].general!.name).toBe('Y');
  });
  it('split command conserves soldiers', () => {
    const w = blankWorld();
    const a = army(w, 0, 200, 200, 777);
    issue(w, { type: 'split', nation: 0, armyId: a.id, soldiers: 300 });
    runSeconds(w, 0.2);
    expect(w.state.armies.reduce((s, x) => s + x.soldiers, 0)).toBe(777);
    expect(w.state.armies.length).toBe(2);
  });
});

describe('movement and orders', () => {
  it('moves at the configured speed and follows queued waypoints', () => {
    const w = blankWorld({ width: 1200, height: 480 });
    const v = w.data.balance.army.speed;
    const a = army(w, 0, 100, 100, 100);
    issue(w, { type: 'move', nation: 0, armyId: a.id, x: 100 + 20 * v, y: 100 });
    issue(w, { type: 'move', nation: 0, armyId: a.id, x: 100 + 20 * v, y: 100 + 10 * v, queue: true });
    runSeconds(w, 5);
    expect(a.x).toBeCloseTo(100 + 5 * v, 0);
    runSeconds(w, 15.2);
    expect(a.x).toBeCloseTo(100 + 20 * v, 0);
    runSeconds(w, 10.2);
    expect(a.y).toBeCloseTo(100 + 10 * v, 0);
    expect(a.status).toBe('idle');
  });
  it('supplies drain outside own territory and refill inside it', () => {
    const w = blankWorld({ width: 1600, height: 480 });
    town(w, 100, 240, 'city', 0, 800); refresh(w);
    const a = army(w, 0, 1400, 240, 100);
    const full = a.supplies;
    runSeconds(w, 60);
    expect(a.supplies).toBeCloseTo(full - 100 * 60, -1);
    a.x = 120; a.y = 240;
    runSeconds(w, 20);
    expect(a.supplies).toBeCloseTo(full, 0);
  });
  it('starving armies lose morale and desert', () => {
    const w = blankWorld({ width: 1600, height: 480 });
    const a = army(w, 0, 1400, 240, 1000, 80);
    a.supplies = 0;
    runSeconds(w, 30);
    expect(a.morale).toBeLessThan(80);
    expect(a.soldiers).toBeLessThan(1000);
  });
  it('evading army withdraws from a stronger enemy; aggressive one intercepts', () => {
    const w = blankWorld({ width: 1600, height: 480 });
    town(w, 100, 240, 'village', 0, 100); town(w, 1500, 240, 'village', 1, 100); refresh(w);
    const weak = army(w, 0, 800, 240, 100); weak.posture = 'evade';
    const strong = army(w, 1, 900, 240, 1000); strong.posture = 'defensive';
    runSeconds(w, 2);
    expect(weak.orders[0]?.kind).toBe('retreat');
    const hunter = army(w, 1, 900, 300, 500); hunter.posture = 'aggressive';
    const prey = army(w, 0, 950, 300, 50); prey.posture = 'defensive';
    runSeconds(w, 3);
    expect(w.state.battles.some((b) => b.a === hunter.id || b.b === hunter.id) || hunter.orders[0]?.kind === 'attack').toBe(true);
  });
});

describe('paths avoid settlements', () => {
  it('a march between two points goes around a town in the way', () => {
    const w = blankWorld({ width: 1200, height: 800 });
    const t = town(w, 600, 400, 'village', 1, 100); refresh(w);
    const a = army(w, 0, 200, 400, 100);
    issue(w, { type: 'move', nation: 0, armyId: a.id, x: 1000, y: 400 });
    runSeconds(w, 0.2);
    const r = w.data.balance.army.avoidSettlementCells * w.map.cellSize;
    let closest = Infinity;
    for (let i = 0; i < 600 && a.orders.length; i++) { runSeconds(w, 0.1); closest = Math.min(closest, Math.hypot(a.x - t.x, a.y - t.y)); }
    expect(closest).toBeGreaterThan(r * 0.8);
    expect(Math.abs(a.x - 1000)).toBeLessThan(1);
  });
  it('a siege order still reaches the target town', () => {
    const w = blankWorld({ width: 1200, height: 800 });
    const t = town(w, 600, 400, 'village', 1, 100); refresh(w);
    const a = army(w, 0, 200, 400, 1000);
    issue(w, { type: 'siege', nation: 0, armyId: a.id, settlementId: t.id, mode: 'blockade' });
    expect(runUntil(w, () => a.status === 'sieging', 60)).toBeLessThan(60);
  });
});

describe('territory', () => {
  it('armies are faster at home and slower in a rival land; morale rises at home and drains abroad', () => {
    const w = blankWorld({ width: 2400, height: 800 });
    town(w, 400, 400, 'city', 0, 1000); town(w, 2000, 400, 'city', 1, 1000); refresh(w);
    const home = army(w, 0, 420, 380, 100, 60), away = army(w, 0, 1980, 380, 100, 60);
    const v = w.data.balance.army;
    expect(territorySpeedMult(w, home)).toBe(v.ownTerritorySpeedMult);
    expect(territorySpeedMult(w, away)).toBe(v.foreignTerritorySpeedMult);
    runSeconds(w, 60);
    expect(home.morale).toBeGreaterThan(60);
    expect(away.morale).toBeLessThan(60);
    expect(away.morale).toBeGreaterThanOrEqual(v.foreignTerritoryMoraleFloor);
  });
});
