import { describe, expect, it } from 'vitest';
import { createWorld } from '../src/sim/world';
import { labelRegions, passableCell, lineOfSight } from '../src/sim/grid';
import { findPath } from '../src/sim/pathfinding';
import { walkDistances } from '../src/sim/influence';
import { blankWorld, wall, town, refresh } from './helpers';

describe('map generation', () => {
  for (const seed of [1, 42, 777]) {
    it(`seed ${seed}: every part of the map is reachable (flood fill), several passes, capitals separated`, () => {
      const w = createWorld({ seed, aiEnabled: false });
      const { sizes } = labelRegions(w.map);
      expect(sizes.length).toBe(1);
      expect(w.map.passes.length).toBeGreaterThanOrEqual(4);
      const capitals = w.state.nations.filter((n) => n.kind !== 'tribe').map((n) => w.state.settlements.find((s) => s.id === n.capitalId)!);
      expect(capitals.length).toBe(1 + w.data.balance.scenario.aiNations);
      const zones = new Set(capitals.map((c) => w.map.zones[c.cy * w.map.gw + c.cx]));
      expect(zones.size).toBe(capitals.length); // different mountain-enclosed zones before passes
      for (let i = 0; i < capitals.length; i++) for (let j = i + 1; j < capitals.length; j++) {
        expect(Math.hypot(capitals[i].x - capitals[j].x, capitals[i].y - capitals[j].y)).toBeGreaterThan(400);
        expect(findPath(w.map, capitals[i], capitals[j])).not.toBeNull();
      }
      const tribal = w.state.settlements.filter((s) => s.owner !== null && w.state.nations[s.owner].kind === 'tribe');
      expect(tribal.length).toBeGreaterThanOrEqual(w.data.balance.scenario.tribalSettlementsMin);
      expect(tribal.length).toBeLessThanOrEqual(w.data.balance.scenario.tribalSettlementsMax);
      const sc = w.data.balance.scenario;
      const player = w.state.settlements.filter((s) => s.owner === 0);
      expect(player.length).toBe(1 + sc.playerCities + sc.playerVillages);
      expect(player.length).toBeGreaterThanOrEqual(10);
      expect(player.filter((s) => s.type === 'city').length).toBe(1 + sc.playerCities);
      // home settlements are well separated
      for (let i = 0; i < player.length; i++) for (let j = i + 1; j < player.length; j++)
        expect(Math.hypot(player[i].x - player[j].x, player[i].y - player[j].y)).toBeGreaterThanOrEqual(w.data.balance.settlement.minSpacingCells * w.map.cellSize);
    });
  }
  it('is reproducible from the seed', () => {
    const a = createWorld({ seed: 5, aiEnabled: false }), b = createWorld({ seed: 5, aiEnabled: false });
    expect(Array.from(a.map.passable).join("")).toBe(Array.from(b.map.passable).join(""));
    expect(JSON.stringify(a.state)).toBe(JSON.stringify(b.state));
  });
});

describe('mountains', () => {
  it('paths never cross mountain cells', () => {
    const w = createWorld({ seed: 9, aiEnabled: false });
    const caps = w.state.nations.filter((n) => n.kind !== 'tribe').map((n) => w.state.settlements.find((s) => s.id === n.capitalId)!);
    for (let i = 1; i < caps.length; i++) {
      const p = findPath(w.map, caps[0], caps[i])!;
      expect(p).not.toBeNull();
      for (let k = 0; k < p.length - 1; k++) {
        expect(lineOfSight(w.map, p[k].x, p[k].y, p[k + 1].x, p[k + 1].y)).toBe(true);
        // sample densely along each smoothed segment
        for (let t = 0; t <= 1; t += 0.02) {
          const x = p[k].x + (p[k + 1].x - p[k].x) * t, y = p[k].y + (p[k + 1].y - p[k].y) * t;
          expect(passableCell(w.map, Math.floor(x / 8), Math.floor(y / 8))).toBe(true);
        }
      }
    }
  });
  it('a path around a wall goes through the pass', () => {
    const w = blankWorld({ width: 400, height: 400 });
    wall(w, 200, 0, 200, 300); // wall with a gap at the bottom (y > 300)
    const p = findPath(w.map, { x: 100, y: 100 }, { x: 300, y: 100 })!;
    expect(Math.max(...p.map((q) => q.y))).toBeGreaterThan(300);
  });
  it('influence does not leak through mountains', () => {
    const w = blankWorld({ width: 400, height: 400 });
    wall(w, 200, 0, 200, 400);
    const { cells } = walkDistances(w, 23, 25, 18);
    for (const c of cells) expect(c % w.map.gw).toBeLessThan(25);
    const v = town(w, 184, 200, 'city', 0, 500); refresh(w);
    for (let cy = 0; cy < w.map.gh; cy++) for (let cx = 27; cx < w.map.gw; cx++) expect(w.cache.owner[cy * w.map.gw + cx]).toBe(-1);
    expect(v.owner).toBe(0);
  });
});
