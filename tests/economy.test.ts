import { describe, expect, it } from 'vitest';
import { blankWorld, town, refresh, army, runSeconds } from './helpers';
import { settlementProduction, recruitCap, upkeepPerMinute } from '../src/sim/economy';
import { issue } from '../src/sim/world';

describe('economy', () => {
  it('production per biome level × type factor × government', () => {
    const w = blankWorld();
    const v = town(w, 200, 200, 'village', 0, 200);
    v.biome = 'plain'; v.nearRiver = false;
    expect(settlementProduction(w, v, 'gold')).toBeCloseTo(8);
    expect(settlementProduction(w, v, 'food')).toBeCloseTo(12);
    expect(settlementProduction(w, v, 'materials')).toBeCloseTo(4);
    v.nearRiver = true;
    expect(settlementProduction(w, v, 'gold')).toBeCloseTo(10);
    const c = town(w, 500, 200, 'city', 0, 1000); c.biome = 'forest'; c.nearRiver = false;
    expect(settlementProduction(w, c, 'materials')).toBeCloseTo(36);
    w.state.nations[0].governmentId = 'merchant';
    expect(settlementProduction(w, c, 'gold')).toBeCloseTo(4 * 3 * 1.4);
    const camp = town(w, 700, 400, 'camp', 0, 0);
    expect(settlementProduction(w, camp, 'gold')).toBe(0);
  });
  it('population grows logistically toward the type maximum', () => {
    const w = blankWorld();
    const v = town(w, 200, 200, 'village', 0, 50);
    runSeconds(w, 60);
    const p1 = v.population;
    expect(p1).toBeGreaterThan(50);
    runSeconds(w, 60 * 60);
    expect(v.population).toBeLessThanOrEqual(200);
    expect(v.population).toBeGreaterThan(195);
  });
  it('governments are pure data: a new one works without code changes', () => {
    const w = blankWorld({ data: (d) => { d.governments.guild = { ...d.governments.monarchy, name: 'Gilda', recruitFraction: 0.5 }; } });
    const c = town(w, 200, 200, 'city', 0, 1000);
    w.state.nations[0].capitalId = c.id;
    const before = recruitCap(w, 0);
    issue(w, { type: 'government', nation: 0, governmentId: 'guild' });
    runSeconds(w, 1);
    expect(w.state.nations[0].govTransition).not.toBeNull();
    const p = settlementProduction(w, c, 'food');
    expect(p).toBeCloseTo(12 * 3 * 0.7); // −30% during transition
    runSeconds(w, 180);
    expect(w.state.nations[0].governmentId).toBe('guild');
    expect(recruitCap(w, 0) / before).toBeCloseTo(0.5 / 0.15, 1);
  });
  it('levies are raised in the capital or any city/castle (15 s per 100 soldiers), not in villages or besieged towns', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const c = town(w, 200, 400, 'city', 0, 1000);
    const other = town(w, 700, 400, 'city', 0, 800);
    const vill = town(w, 450, 650, 'village', 0, 200);
    town(w, 1400, 400, 'city', 1, 500); refresh(w);
    const n = w.state.nations[0];
    n.capitalId = c.id; n.recruitPool = 400; n.res.gold = 2000; n.res.food = 2000;
    issue(w, { type: 'recruit', nation: 0, soldiers: 100 });
    issue(w, { type: 'recruit', nation: 0, soldiers: 100, settlementId: other.id });
    runSeconds(w, 1);
    expect(n.levies.length).toBe(2);
    runSeconds(w, 14.5);
    expect(w.state.armies.length).toBe(2);
    expect(w.state.armies.some((a) => Math.hypot(a.x - other.x, a.y - other.y) < 40)).toBe(true);
    expect(w.state.armies[0].morale).toBeCloseTo(80, 0); // (+ slow morale gain at home)
    let ev = w.events.length;
    issue(w, { type: 'recruit', nation: 0, soldiers: 10, settlementId: vill.id });
    runSeconds(w, 0.2);
    expect(w.events.slice(ev).some((x) => x.type === 'commandRejected')).toBe(true);
    // (the new armies would fight the besieger on contact: send them away first)
    w.state.armies = w.state.armies.filter((a) => a.nation !== 0);
    const e = army(w, 1, 260, 400, 2000);
    issue(w, { type: 'siege', nation: 1, armyId: e.id, settlementId: c.id, mode: 'blockade' });
    runSeconds(w, 6);
    expect(e.status).toBe('sieging');
    ev = w.events.length;
    issue(w, { type: 'recruit', nation: 0, soldiers: 10 });
    runSeconds(w, 0.2);
    expect(w.events.slice(ev).some((x) => x.type === 'commandRejected')).toBe(true);
  });
  it('upkeep per soldier grows with the number of settlements', () => {
    const w = blankWorld();
    army(w, 0, 100, 100, 1000);
    town(w, 200, 200, 'village', 0, 100);
    const u1 = upkeepPerMinute(w, 0).gold;
    for (let i = 0; i < w.data.balance.economy.upkeepFreeSettlements + 2; i++) town(w, 60 + (i % 7) * 110, 300 + Math.floor(i / 7) * 120, 'village', 0, 100);
    expect(upkeepPerMinute(w, 0).gold).toBeGreaterThan(u1);
  });
  it('founding a camp: army stands 20 s outside foreign borders, pays 30 gold 50 materials', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    town(w, 1200, 400, 'city', 1, 500); refresh(w);
    const a = army(w, 0, 200, 400, 100);
    const n = w.state.nations[0]; const g = n.res.gold, m = n.res.materials;
    issue(w, { type: 'found', nation: 0, armyId: a.id });
    runSeconds(w, 19);
    expect(w.state.settlements.filter((s) => s.owner === 0).length).toBe(0);
    runSeconds(w, 1.5);
    expect(w.state.settlements.filter((s) => s.owner === 0 && s.type === 'camp').length).toBe(1);
    expect(n.res.gold).toBeCloseTo(g - 30, -1); expect(n.res.gold).toBeLessThanOrEqual(g - 30); expect(n.res.materials).toBeCloseTo(m - 50, 6);
    const b = army(w, 0, 1150, 400, 100);
    issue(w, { type: 'found', nation: 0, armyId: b.id });
    runSeconds(w, 25);
    expect(w.state.settlements.filter((s) => s.owner === 0).length).toBe(1);
  });
  it('city vs castle choice is final; tribal government forbids castles', () => {
    const w = blankWorld();
    const v = town(w, 200, 200, 'village', 0, 100);
    w.state.nations[0].res = { gold: 5000, food: 5000, materials: 5000 };
    issue(w, { type: 'upgrade', nation: 0, settlementId: v.id, to: 'castle' });
    runSeconds(w, 301);
    expect(v.type).toBe('castle');
    issue(w, { type: 'upgrade', nation: 0, settlementId: v.id, to: 'city' });
    runSeconds(w, 241);
    expect(v.type).toBe('castle');
    const v2 = town(w, 600, 200, 'village', 0, 100);
    w.state.nations[0].governmentId = 'tribal';
    issue(w, { type: 'upgrade', nation: 0, settlementId: v2.id, to: 'castle' });
    runSeconds(w, 301);
    expect(v2.type).toBe('village');
  });
});
