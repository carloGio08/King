import { describe, expect, it } from 'vitest';
import { blankWorld, town, refresh, army, runSeconds, runUntil } from './helpers';
void runUntil;
import { issue } from '../src/sim/world';
import { settlementProduction } from '../src/sim/economy';
import type { SettlementType } from '../src/sim/data';

/** Quality exactly 1: morale 50, full food, no experience, no general. */
function siegeTime(type: SettlementType, garrison: number, mode: 'blockade' | 'assault' = 'blockade', soldiers = 1000): number {
  const w = blankWorld({ width: 1600, height: 800, data: (d) => { d.balance.army.supplyMaxSeconds = 1e6; d.balance.army.refugeMoraleRecoveryPerSecond = 0; d.balance.siege.starveFoodPerSecond = 0; d.balance.siege.blockadeLossPerRound = 0; d.balance.siege.assaultLossPerRound = 0; d.balance.siege.garrisonLossPerRound = 0; d.balance.army.foreignTerritoryMoralePerSecond = 0; } });
  town(w, 100, 400, 'city', 0, 500);
  const target = town(w, 1000, 400, type, 1, 100);
  refresh(w);
  if (garrison) { const g = army(w, 1, 1000, 400, garrison, 50); g.status = 'garrison'; g.garrisonOf = target.id; }
  const A = army(w, 0, 960, 400, soldiers, 50);
  issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: target.id, mode });
  runSeconds(w, 0.2);
  expect(A.status).toBe('sieging');
  return runUntil(w, () => !!target.pendingOutcome || target.owner !== 1, 3000);
}

/** By request: fast sieges of empty towns (village ~13 s, city ~33 s, castle ~80 s); garrisons make them much harder. */
describe('siege reference durations (1000 soldiers, quality 1, losses off)', () => {
  const ref: [SettlementType, number][] = [['village', 13.3], ['city', 33.3], ['castle', 80]];
  for (const [type, secs] of ref) {
    it(`${type}: empty ≈ ${secs} s, with 500 garrison ≈ triple`, () => {
      const empty = siegeTime(type, 0);
      expect(empty).toBeGreaterThan(secs * 0.9); expect(empty).toBeLessThan(secs * 1.1);
      // a castle held by 500 has D = 36: the 50 × D threshold needs ≥ 1800 effective force,
      // so it is checked with a besieger above the threshold (the ratio is force-independent)
      const n = type === 'castle' ? 1900 : 1000;
      const held = siegeTime(type, 500, 'blockade', n) / siegeTime(type, 0, 'blockade', n);
      expect(held).toBeGreaterThan(2.7); expect(held).toBeLessThan(3.3);
    });
  }
  it('assault doubles the bar speed but costs soldiers', () => {
    const t = siegeTime('village', 0, 'assault');
    expect(t).toBeGreaterThan(6); expect(t).toBeLessThan(7.5);
  });
  it('a too-weak besieger cannot progress (force < 50 × D) and the bar falls', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const target = town(w, 1000, 400, 'castle', 1, 100); refresh(w);
    const g = army(w, 1, 1000, 400, 1500, 80); g.status = 'garrison'; g.garrisonOf = target.id;
    const A = army(w, 0, 960, 400, 300, 50);
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: target.id, mode: 'blockade' });
    runSeconds(w, 30);
    expect(w.state.sieges[0].progress).toBe(0);
    expect(w.state.sieges[0].rate).toBeLessThan(0);
  });
  it('starvation: food store empties, garrison morale and defence fall', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const target = town(w, 1000, 400, 'castle', 1, 100); refresh(w);
    const g = army(w, 1, 1000, 400, 3000, 90); g.status = 'garrison'; g.garrisonOf = target.id;
    const A = army(w, 0, 960, 400, 400, 50);
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: target.id, mode: 'blockade' });
    runUntil(w, () => target.foodStore <= 0, 1000);
    const m = g.morale;
    runSeconds(w, 60);
    expect(target.foodStore).toBe(0);
    expect(target.starveDefense).toBeLessThan(1);
    expect(g.morale).toBeLessThan(m - 5);
  });
});

function captureVillage() {
  const w = blankWorld({ width: 1600, height: 800 });
  town(w, 100, 400, 'city', 0, 500);
  const home = town(w, 1500, 400, 'city', 1, 600);
  const target = town(w, 1000, 400, 'village', 1, 180);
  refresh(w);
  w.state.nations[1].capitalId = home.id;
  const g = army(w, 1, 1000, 400, 100, 60); g.status = 'garrison'; g.garrisonOf = target.id;
  const A = army(w, 0, 960, 400, 2000, 90);
  issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: target.id, mode: 'blockade' });
  runUntil(w, () => !!target.pendingOutcome, 600);
  return { w, target, A, g };
}

describe('siege outcome', () => {
  it('the garrison dies with its town, then assimilation transfers the settlement at 30% output', () => {
    const { w, target, A, g } = captureVillage();
    expect(target.pendingOutcome).not.toBeNull();
    expect(w.state.armies.includes(g)).toBe(false);
    expect(A.sieges).toBe(1);
    const gold0 = w.state.nations[0].res.gold;
    issue(w, { type: 'chooseOutcome', nation: 0, settlementId: target.id, outcome: 'assimilate' });
    runSeconds(w, 0.2);
    expect(target.owner).toBe(0);
    expect(target.type).toBe('village');
    expect(target.assimilation).not.toBeNull();
    const dur = (target.assimilation!.end - target.assimilation!.start) / 10;
    expect(dur).toBeCloseTo(300, 0);
    const full = settlementProduction(w, { ...target, assimilation: null }, 'food');
    expect(settlementProduction(w, target, 'food') / full).toBeCloseTo(0.3, 1);
    expect(w.state.nations[0].res.gold).toBeGreaterThan(gold0);
    runSeconds(w, 150);
    expect(settlementProduction(w, target, 'food') / full).toBeCloseTo(0.65, 1);
    const cell = Math.floor(target.y / 8) * w.map.gw + Math.floor(target.x / 8);
    expect(w.cache.owner[cell]).toBe(0);
  });
  it('destroying gives ~2.5× loot and leaves a burning ruin without owner or influence; refoundable after 3 min', () => {
    const a = captureVillage(), b = captureVillage();
    const g0a = a.w.state.nations[0].res.gold, g0b = b.w.state.nations[0].res.gold;
    issue(a.w, { type: 'chooseOutcome', nation: 0, settlementId: a.target.id, outcome: 'assimilate' });
    issue(b.w, { type: 'chooseOutcome', nation: 0, settlementId: b.target.id, outcome: 'destroy' });
    runSeconds(a.w, 0.1); runSeconds(b.w, 0.1);
    const la = a.w.state.nations[0].res.gold - g0a, lb = b.w.state.nations[0].res.gold - g0b;
    expect(lb / la).toBeGreaterThan(2.3); expect(lb / la).toBeLessThan(2.7);
    const t = b.target;
    expect(t.type).toBe('ruin'); expect(t.owner).toBeNull(); expect(t.burningUntil).not.toBeNull();
    const cell = Math.floor(t.y / 8) * b.w.map.gw + Math.floor(t.x / 8);
    expect(b.w.cache.owner[cell]).not.toBe(0);
    expect(settlementProduction(b.w, t, 'gold')).toBe(0);
    issue(b.w, { type: 'found', nation: 0, armyId: b.A.id, x: t.x, y: t.y });
    runSeconds(b.w, 25);
    expect(t.type).toBe('ruin');
    runSeconds(b.w, 180);
    issue(b.w, { type: 'found', nation: 0, armyId: b.A.id, x: t.x, y: t.y });
    runSeconds(b.w, 25);
    expect(t.type).toBe('camp'); expect(t.owner).toBe(0);
  });
  it('without a choice within 30 s the settlement is assimilated', () => {
    const { w, target } = captureVillage();
    runSeconds(w, 31);
    expect(target.owner).toBe(0);
    expect(target.pendingOutcome).toBeNull();
  });
  it('camps are always destroyed, without loot', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const camp = town(w, 1000, 400, 'camp', 1, 0); refresh(w);
    const A = army(w, 0, 960, 400, 500, 80);
    const gold = w.state.nations[0].res.gold;
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: camp.id, mode: 'blockade' });
    runUntil(w, () => !w.state.settlements.includes(camp), 300);
    expect(w.state.settlements.includes(camp)).toBe(false);
    expect(w.state.nations[0].res.gold).toBeLessThanOrEqual(gold);
    expect(A.sieges).toBe(1);
  });
  it('capital loss: after 60 s the largest city becomes capital and levy is halved for 3 min', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    town(w, 100, 400, 'city', 0, 500);
    const cap = town(w, 1000, 400, 'city', 1, 600);
    const big = town(w, 1500, 200, 'city', 1, 900);
    town(w, 1500, 650, 'city', 1, 300);
    refresh(w);
    w.state.nations[1].capitalId = cap.id;
    const A = army(w, 0, 960, 400, 3000, 90);
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: cap.id, mode: 'assault' });
    runUntil(w, () => !!cap.pendingOutcome, 900);
    issue(w, { type: 'chooseOutcome', nation: 0, settlementId: cap.id, outcome: 'destroy' });
    runSeconds(w, 1);
    expect(w.state.nations[1].capitalId).toBeNull();
    runSeconds(w, 60);
    expect(w.state.nations[1].capitalId).toBe(big.id);
    expect(w.state.nations[1].levyPenaltyUntil).toBeGreaterThan(w.state.tick + 170 * 10);
  });
});

describe('elimination', () => {
  it('a nation that loses all its towns disappears with its armies', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    w.state.options.noElimination = false;
    town(w, 100, 400, 'city', 0, 500);
    const last = town(w, 1000, 400, 'village', 1, 100); refresh(w);
    const far = army(w, 1, 1400, 700, 300);
    const A = army(w, 0, 960, 400, 2000, 90);
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: last.id, mode: 'assault' });
    runUntil(w, () => !!last.pendingOutcome, 120);
    issue(w, { type: 'chooseOutcome', nation: 0, settlementId: last.id, outcome: 'assimilate' });
    runSeconds(w, 2);
    expect(w.state.nations[1].alive).toBe(false);
    expect(w.state.armies.includes(far)).toBe(false);
    expect(w.state.armies.some((a) => a.nation === 1)).toBe(false);
  });
});

describe('harder sieges', () => {
  it('besiegers lose soldiers every round, more against a bigger garrison and in assault', () => {
    const loss = (garrison: number, mode: 'blockade' | 'assault') => {
      const w = blankWorld({ width: 1600, height: 800 });
      const t = town(w, 1000, 400, 'city', 1, 500); refresh(w);
      if (garrison) { const g = army(w, 1, 1000, 400, garrison, 60); g.status = 'garrison'; g.garrisonOf = t.id; }
      const A = army(w, 0, 960, 400, 3000, 80);
      issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: t.id, mode });
      runUntil(w, () => A.status === 'sieging', 20);
      const s0 = A.soldiers; runSeconds(w, 10);
      return (s0 - A.soldiers) / s0;
    };
    const none = loss(0, 'blockade'), held = loss(1200, 'blockade'), storm = loss(1200, 'assault');
    expect(none).toBeGreaterThan(0);
    expect(held).toBeGreaterThan(none * 1.5);
    expect(storm).toBeGreaterThan(held * 2);
  });
  it('nobody can enter a besieged town; relief must attack the besiegers', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const t = town(w, 1000, 400, 'city', 1, 500); refresh(w);
    const A = army(w, 0, 960, 400, 3000, 80);
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: t.id, mode: 'blockade' });
    runUntil(w, () => A.status === 'sieging', 20);
    const relief = army(w, 1, 1300, 400, 200);
    const ev = w.events.length;
    issue(w, { type: 'refuge', nation: 1, armyId: relief.id, settlementId: t.id });
    runSeconds(w, 0.2);
    expect(w.events.slice(ev).some((e) => e.type === 'commandRejected')).toBe(true);
    expect(relief.status).not.toBe('garrison');
    issue(w, { type: 'attack', nation: 1, armyId: relief.id, targetId: A.id });
    runUntil(w, () => w.state.battles.length > 0, 30);
    expect(w.state.battles.length).toBe(1);
  });
});

describe('siege losses follow the balance of forces', () => {
  const run = (besiegers: number, garrison: number) => {
    const w = blankWorld({ width: 1600, height: 800 });
    const t = town(w, 1000, 400, 'castle', 1, 300); refresh(w);
    const g = army(w, 1, 1000, 400, garrison, 70); g.status = 'garrison'; g.garrisonOf = t.id;
    const A = army(w, 0, 960, 400, besiegers, 80);
    issue(w, { type: 'siege', nation: 0, armyId: A.id, settlementId: t.id, mode: 'blockade' });
    runUntil(w, () => A.status === 'sieging', 20);
    const a0 = A.soldiers, g0 = g.soldiers;
    runSeconds(w, 10);
    return { att: (a0 - A.soldiers) / a0, def: (g0 - g.soldiers) / g0 };
  };
  it('a weak besieger bleeds much more than an overwhelming one; an outnumbered garrison bleeds more', () => {
    const even = run(1500, 1500), crushing = run(4500, 300);
    expect(even.att).toBeGreaterThan(crushing.att * 3);
    expect(crushing.def).toBeGreaterThan(even.def * 2);
  });
});
