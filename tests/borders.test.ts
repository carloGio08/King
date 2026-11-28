import { describe, expect, it } from 'vitest';
import { blankWorld, town, refresh, army, runSeconds } from './helpers';
import { issue } from '../src/sim/world';

const ownedCount = (w: ReturnType<typeof blankWorld>, n: number) => w.cache.owner.reduce((a, v) => a + (v === n ? 1 : 0), 0);

describe('borders', () => {
  it('a camp does not change the border, a village does (with ~10 s animated growth)', () => {
    const w = blankWorld({ width: 800, height: 480 });
    town(w, 200, 240, 'village', 0, 100); refresh(w);
    const before = ownedCount(w, 0);
    const a = army(w, 0, 400, 240, 100);
    issue(w, { type: 'found', nation: 0, armyId: a.id });
    runSeconds(w, 21);
    const camp = w.state.settlements.find((s) => s.type === 'camp');
    expect(camp).toBeDefined();
    expect(ownedCount(w, 0)).toBe(before);
    const v0 = w.state.influenceVersion;
    issue(w, { type: 'upgrade', nation: 0, settlementId: camp!.id, to: 'village' });
    runSeconds(w, 89);
    expect(camp!.type).toBe('camp');
    expect(ownedCount(w, 0)).toBe(before);
    expect(w.state.influenceVersion).toBe(v0); // no recompute without events
    runSeconds(w, 2);
    expect(camp!.type).toBe('village');
    const mid = ownedCount(w, 0);
    runSeconds(w, 4);
    const later = ownedCount(w, 0);
    runSeconds(w, 6);
    const final = ownedCount(w, 0);
    expect(mid).toBeLessThan(later);
    expect(later).toBeLessThan(final);
    expect(final).toBeGreaterThan(before + 200);
    const settled = w.state.influenceVersion;
    runSeconds(w, 10);
    expect(w.state.influenceVersion).toBe(settled);
  });

  it('an enemy city stops the border expansion', () => {
    const w = blankWorld({ width: 800, height: 480 });
    const mine = town(w, 300, 240, 'village', 0, 100);
    const enemy = town(w, 420, 240, 'city', 1, 500);
    refresh(w);
    const cell = (s: { x: number; y: number }) => Math.floor(s.y / 8) * w.map.gw + Math.floor(s.x / 8);
    expect(w.cache.owner[cell(mine)]).toBe(0);
    expect(w.cache.owner[cell(enemy)]).toBe(1);
    // beyond the enemy city on the far side, no cell is ours
    for (let x = 420; x < 800; x += 8) expect(w.cache.owner[cell({ x, y: 240 })]).not.toBe(0);
    // alone, our village would reach the enemy city's position
    const solo = blankWorld({ width: 800, height: 480 });
    town(solo, 300, 240, 'village', 0, 100); refresh(solo);
    expect(solo.cache.owner[Math.floor(240 / 8) * solo.map.gw + Math.floor(372 / 8)]).toBe(0);
    expect(w.cache.owner[Math.floor(240 / 8) * w.map.gw + Math.floor(372 / 8)]).toBe(1);
  });

  it('ties are kept by the previous owner and the threshold applies', () => {
    const w = blankWorld({ width: 800, height: 480, data: (d) => { d.balance.influence.threshold = 0.5; } });
    town(w, 400, 240, 'village', 0, 100); refresh(w);
    const n = ownedCount(w, 0);
    // only cells with distance < radius / 2 qualify: about π (R/2)² cells
    const r = w.data.balance.influence.radius.village / 2;
    expect(n).toBeGreaterThan(Math.PI * r * r * 0.7);
    expect(n).toBeLessThan(Math.PI * r * r * 1.3);
  });
});

describe('kingdom grows as one region', () => {
  it('free land between two of your towns is filled; an enemy town in between stops the fill', () => {
    const w = blankWorld({ width: 1600, height: 800 });
    const R = w.data.balance.influence.radius.village * 8;
    const gap = R * 2 + w.data.balance.influence.closingCells * 8; // circles do not touch
    const a = town(w, 400, 400, 'village', 0, 100), b = town(w, 400 + gap, 400, 'village', 0, 100);
    refresh(w);
    const mid = Math.floor(400 / 8) * w.map.gw + Math.floor((a.x + b.x) / 2 / 8);
    expect(w.cache.owner[mid]).toBe(0);
    // same layout with closing disabled: the middle stays free
    const v = blankWorld({ width: 1600, height: 800, data: (d) => { d.balance.influence.closingCells = 0; } });
    town(v, 400, 400, 'village', 0, 100); town(v, 400 + gap, 400, 'village', 0, 100); refresh(v);
    expect(v.cache.owner[mid]).toBe(-1);
    // an enemy town in the gap keeps its land
    const e = blankWorld({ width: 1600, height: 800 });
    town(e, 400, 400, 'village', 0, 100); town(e, 400 + gap, 400, 'village', 0, 100); town(e, 400 + gap / 2, 400, 'village', 1, 100); refresh(e);
    expect(e.cache.owner[mid]).toBe(1);
  });
});
