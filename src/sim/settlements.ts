import type { SettlementType } from './data';
import { BIOME_IDS } from './data';
import { cellOf, passableAt } from './grid';
import { ownerAt, startInfluenceGrowth, targetRadius, effectiveRadius, populationStep } from './influence';
import { cells, distance, emit, getSettlement, newId, ownedSettlements, ticks } from './query';
import { settlementName } from './names';
import type { Settlement, World } from './types';

export function createSettlement(world: World, x: number, y: number, type: SettlementType, owner: number | null, population = 0, name?: string): Settlement {
  const map = world.map;
  const cx = cellOf(map, x), cy = cellOf(map, y);
  const i = cy * map.gw + cx;
  const s: Settlement = {
    id: newId(world),
    name: name ?? settlementName(world),
    x, y, cx, cy,
    biome: BIOME_IDS[map.biome[i]] ?? 'plain',
    nearRiver: map.nearRiver[i] === 1,
    type, owner,
    population: Math.min(population, world.data.settlementTypes[type].popMax),
    foodStore: world.data.settlementTypes[type].foodStoreSeconds,
    starveDefense: 1,
    upgrade: null, assimilation: null, burningUntil: null, influenceAnim: null, pendingOutcome: null,
    foundedAt: world.state.tick,
    capturedBy: null,
    radiusStep: 0,
  };
  s.radiusStep = populationStep(world, s);
  world.state.settlements.push(s);
  if (world.data.settlementTypes[type].emitsInfluence && owner !== null) world.state.influenceDirty = true;
  return s;
}

export type FoundCheck = { ok: true; ruin: Settlement | null } | { ok: false; reason: string };

/** Founding rules: passable, free zone (unowned or own territory), spacing from other settlements; ruins can be refounded once burnt out. */
export function canFoundAt(world: World, nation: number, x: number, y: number): FoundCheck {
  if (!passableAt(world.map, x, y)) return { ok: false, reason: 'Terreno invalicabile' };
  const own = ownerAt(world, x, y);
  if (own !== -1 && own !== nation) return { ok: false, reason: 'Dentro un confine altrui' };
  const spacing = cells(world, world.data.balance.settlement.minSpacingCells);
  let ruin: Settlement | null = null;
  for (const s of world.state.settlements) {
    const d = distance(s, { x, y });
    if (d >= spacing) continue;
    if (s.type === 'ruin') {
      if (s.burningUntil !== null) return { ok: false, reason: 'La rovina brucia ancora' };
      if (!ruin || d < distance(ruin, { x, y })) ruin = s;
      continue;
    }
    return { ok: false, reason: 'Troppo vicino a un altro insediamento' };
  }
  return { ok: true, ruin };
}

export function foundCamp(world: World, nation: number, x: number, y: number): Settlement | null {
  const chk = canFoundAt(world, nation, x, y);
  if (!chk.ok) return null;
  let s: Settlement;
  if (chk.ruin) {
    s = chk.ruin;
    s.type = 'camp'; s.owner = nation; s.population = 0; s.burningUntil = null;
    s.foodStore = world.data.settlementTypes.camp.foodStoreSeconds; s.starveDefense = 1; s.foundedAt = world.state.tick;
  } else {
    s = createSettlement(world, x, y, 'camp', nation, 0);
  }
  emit(world, 'campFounded', [nation], `Accampamento fondato: ${s.name}`, { x: s.x, y: s.y, refId: s.id });
  return s;
}

export function upgradeCheck(world: World, nation: number, s: Settlement, to: SettlementType): string | null {
  const up = (world.data.balance.settlement.upgrades as Record<string, { from: string; seconds: number; cost: { gold: number; food: number; materials: number } }>)[to];
  if (!up) return 'Potenziamento non valido';
  if (s.owner !== nation) return 'Non è tuo';
  if (s.upgrade) return 'Potenziamento già in corso';
  if (s.pendingOutcome) return 'Insediamento conquistato';
  if (s.type !== up.from) return 'Potenziamento non disponibile';
  const gov = world.data.governments[world.state.nations[nation].governmentId];
  if (to === 'castle' && !gov.allowCastle) return 'Il governo non permette castelli';
  const n = world.state.nations[nation];
  if (n.res.gold < up.cost.gold || n.res.materials < up.cost.materials || n.res.food < up.cost.food) return 'Risorse insufficienti';
  return null;
}

export function startUpgrade(world: World, s: Settlement, to: SettlementType) {
  const up = (world.data.balance.settlement.upgrades as any)[to];
  const n = world.state.nations[s.owner!];
  n.res.gold -= up.cost.gold; n.res.materials -= up.cost.materials; n.res.food -= up.cost.food;
  s.upgrade = { to, startedAt: world.state.tick, endsAt: world.state.tick + ticks(world, up.seconds) };
}

export function completeUpgrade(world: World, s: Settlement) {
  const to = s.upgrade!.to;
  const oldR = effectiveRadius(world, s);
  const oldStoreMax = world.data.settlementTypes[s.type].foodStoreSeconds;
  s.type = to;
  s.upgrade = null;
  const newStoreMax = world.data.settlementTypes[to].foodStoreSeconds;
  s.foodStore = oldStoreMax > 0 ? s.foodStore * (newStoreMax / oldStoreMax) : newStoreMax;
  s.population = Math.min(s.population, world.data.settlementTypes[to].popMax);
  s.radiusStep = populationStep(world, s);
  if (targetRadius(world, s) !== oldR) startInfluenceGrowth(world, s, oldR);
  world.state.influenceDirty = true;
  emit(world, 'upgraded', [s.owner], `${s.name} è ora ${world.data.settlementTypes[to].name.toLowerCase()}`, { x: s.x, y: s.y, refId: s.id });
}

/** Called when a nation loses its capital (conquest or destruction). */
export function onCapitalLost(world: World, nation: number) {
  const n = world.state.nations[nation];
  n.capitalId = null;
  n.capitalLostAt = world.state.tick;
  n.levies = [];
  emit(world, 'capitalLost', [nation], `${n.name} ha perso la capitale!`);
}

export function pickNewCapital(world: World, nation: number): Settlement | null {
  const own = ownedSettlements(world, nation).filter((s) => !s.pendingOutcome);
  const by = (t: SettlementType) => own.filter((s) => s.type === t).sort((a, b) => b.population - a.population || a.id - b.id);
  return by('city')[0] ?? [...by('village'), ...by('castle')].sort((a, b) => b.population - a.population || a.id - b.id)[0] ?? null;
}

/** Timers: upgrades, burning ruins, capital reassignment, food stores. */
export function tickSettlements(world: World) {
  const { state, data } = world;
  const t = state.tick;
  for (const s of state.settlements) {
    if (s.upgrade && t >= s.upgrade.endsAt) completeUpgrade(world, s);
    if (s.burningUntil !== null && t >= s.burningUntil) s.burningUntil = null;
    if (s.assimilation && t >= s.assimilation.end) s.assimilation = null;
  }
  for (const n of state.nations) {
    if (!n.alive || n.capitalId !== null || n.capitalLostAt === null) continue;
    if (t - n.capitalLostAt >= ticks(world, data.balance.settlement.capitalReassignSeconds)) {
      const c = pickNewCapital(world, n.id);
      if (c) {
        n.capitalId = c.id;
        n.capitalLostAt = null;
        n.levyPenaltyUntil = t + ticks(world, data.balance.settlement.levyPenaltySeconds);
        emit(world, 'capitalMoved', [n.id], `${c.name} è la nuova capitale di ${n.name}`, { x: c.x, y: c.y, refId: c.id });
      }
    }
  }
}

export function isCapital(world: World, s: Settlement): boolean {
  return s.owner !== null && world.state.nations[s.owner].capitalId === s.id;
}

export function capitalOf(world: World, nation: number): Settlement | undefined {
  return getSettlement(world, world.state.nations[nation].capitalId);
}
