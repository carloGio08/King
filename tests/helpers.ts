import { createWorld, addNation, step } from '../src/sim/world';
import { createSettlement } from '../src/sim/settlements';
import { createArmy } from '../src/sim/armies';
import { loadData, type GameData } from '../src/sim/data';
import { paintSegment } from '../src/sim/mapgen';
import { recomputeInfluence } from '../src/sim/influence';
import type { World } from '../src/sim/types';

export function blankWorld(opts: { width?: number; height?: number; nations?: number; data?: (d: GameData) => void; seed?: number } = {}): World {
  const data = loadData(opts.data);
  const w = createWorld({ seed: opts.seed ?? 1, data, blankMap: { width: opts.width ?? 800, height: opts.height ?? 480 }, emptyScenario: true, aiEnabled: false });
  w.state.options.noElimination = true;
  const colors = ['#00f', '#f00', '#0f0', '#ff0'];
  for (let i = 0; i < (opts.nations ?? 2); i++) addNation(w, i === 0 ? 'player' : 'ai', `N${i}`, colors[i], 'monarchy', null);
  return w;
}

export function wall(w: World, x0: number, y0: number, x1: number, y1: number, halfCells = 1.5) {
  paintSegment(w.map, { x: x0, y: y0 }, { x: x1, y: y1 }, halfCells, 0);
}

export const town = createSettlement;
export const army = createArmy;
export function refresh(w: World) { recomputeInfluence(w); }
export function runSeconds(w: World, s: number) { const n = Math.round(s * w.data.balance.time.tickHz); for (let i = 0; i < n; i++) step(w); }
export function runUntil(w: World, pred: () => boolean, maxSeconds: number): number {
  const hz = w.data.balance.time.tickHz;
  for (let i = 0; i < maxSeconds * hz; i++) { if (pred()) return i / hz; step(w); }
  return pred() ? maxSeconds : Infinity;
}
