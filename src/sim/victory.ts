import { emit, getSettlement, isLevelVillagePlus, ticks } from './query';
import type { World } from './types';

export function populationShares(world: World): Map<number, number> {
  const tot = new Map<number, number>();
  let all = 0;
  for (const s of world.state.settlements) {
    if (s.owner === null) continue;
    tot.set(s.owner, (tot.get(s.owner) ?? 0) + s.population);
    all += s.population;
  }
  const out = new Map<number, number>();
  for (const [k, v] of tot) out.set(k, all > 0 ? v / all : 0);
  return out;
}

function isEliminated(world: World, nation: number): boolean {
  const hasSettlement = world.state.settlements.some((s) => s.owner === nation && isLevelVillagePlus(s));
  const hasArmy = world.state.armies.some((a) => a.nation === nation);
  return !hasSettlement && !hasArmy;
}

/** Elimination, capital victory, population victory. Checked once per second. */
export function tickVictory(world: World) {
  const { state, data } = world;
  if (state.tick % ticks(world, 1) !== 0) return;
  for (const n of state.nations) {
    if (!n.alive) continue;
    if (isEliminated(world, n.id)) {
      n.alive = false;
      // its leftover camps stay as abandoned shelters; armies are gone by definition
      emit(world, 'nationEliminated', [n.id], `${n.name} è stata eliminata`);
    }
  }
  if (state.outcome) return;
  const player = state.options.playerNation;
  const majors = state.nations.filter((n) => n.kind !== 'tribe');
  if (!state.nations[player].alive) {
    state.outcome = { winner: null, reason: 'Sei rimasto senza insediamenti e senza eserciti', tick: state.tick };
    emit(world, 'defeat', [player], 'Sconfitta');
    return;
  }
  // capital victory: every other major nation eliminated, or its original capital assimilated / destroyed by the winner
  for (const n of majors) {
    if (!n.alive) continue;
    const others = majors.filter((o) => o.id !== n.id);
    const done = others.every((o) => {
      if (!o.alive) return true;
      const cap = getSettlement(world, o.originalCapitalId);
      if (!cap) return true;
      return cap.owner === n.id || (cap.type === 'ruin' && cap.capturedBy === n.id);
    });
    if (done && others.length > 0) {
      state.outcome = { winner: n.id, reason: 'Tutte le altre capitali sono cadute', tick: state.tick };
      emit(world, n.id === player ? 'victory' : 'defeat', [player], n.id === player ? 'Vittoria!' : `${n.name} ha vinto`);
      return;
    }
  }
  // population victory
  const shares = populationShares(world);
  let leader = -1, best = 0;
  for (const [k, v] of shares) if (v > best) { best = v; leader = k; }
  if (leader >= 0 && best >= data.balance.victory.populationShare && state.nations[leader].kind !== 'tribe') {
    if (!state.popControl || state.popControl.nation !== leader) state.popControl = { nation: leader, since: state.tick };
    if (state.tick - state.popControl.since >= ticks(world, data.balance.victory.populationHoldSeconds)) {
      state.outcome = { winner: leader, reason: `Controllo del ${Math.round(data.balance.victory.populationShare * 100)}% della popolazione`, tick: state.tick };
      emit(world, leader === player ? 'victory' : 'defeat', [player], leader === player ? 'Vittoria!' : `${state.nations[leader].name} ha vinto`);
    }
  } else state.popControl = null;
}
