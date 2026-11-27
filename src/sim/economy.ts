import type { Resource } from './data';
import { RESOURCES } from './data';
import { dt, emit, government, isBesieged, ownedSettlements, ticks } from './query';
import type { Nation, Settlement, World } from './types';

/** Fraction of nominal output a settlement currently yields from assimilation (0.3 → 1 linear). */
export function assimilationFactor(world: World, s: Settlement): number {
  if (!s.assimilation) return 1;
  const t = world.state.tick, { start, end } = s.assimilation;
  if (t >= end) return 1;
  const p0 = world.data.balance.siege.assimilationStartProduction;
  return p0 + (1 - p0) * ((t - start) / Math.max(1, end - start));
}

/** Production per minute of one resource for one settlement, with all modifiers. */
export function settlementProduction(world: World, s: Settlement, r: Resource): number {
  if (s.owner === null || s.type === 'ruin' || s.pendingOutcome) return 0;
  const d = world.data;
  const type = d.settlementTypes[s.type];
  if (type.productionFactor === 0) return 0;
  const biome = d.biomes.biomes[s.biome];
  const base = d.biomes.levels[biome[r]];
  const gov = government(world, s.owner);
  const nation = world.state.nations[s.owner];
  const popMin = d.balance.economy.popProductionMin;
  const popFactor = type.popMax > 0 ? popMin + (1 - popMin) * Math.min(1, s.population / type.popMax) : 1;
  let v = base * type.productionFactor * gov.production[r] * popFactor;
  if (r === 'gold' && s.nearRiver) v *= 1 + d.balance.economy.riverGoldBonus;
  v *= assimilationFactor(world, s);
  if (isBesieged(world, s.id)) v *= d.balance.economy.siegeProductionFactor;
  if (nation.govTransition) v *= d.balance.economy.governmentTransitionProduction;
  return v;
}

export function settlementCount(world: World, nation: number): number {
  return ownedSettlements(world, nation).filter((s) => s.type !== 'ruin').length;
}

export function upkeepMultiplier(world: World, nation: number): number {
  const e = world.data.balance.economy;
  const extra = Math.max(0, settlementCount(world, nation) - e.upkeepFreeSettlements);
  return government(world, nation).upkeep * (1 + e.upkeepPerExtraSettlement * extra);
}

export function totalSoldiers(world: World, nation: number): number {
  let n = 0; for (const a of world.state.armies) if (a.nation === nation) n += a.soldiers; return n;
}

/** Recruitable-population fraction for a settlement (government share, halved while assimilating). */
export function recruitShare(world: World, s: Settlement): number {
  if (s.owner === null) return 0;
  const n = world.state.nations[s.owner];
  let f = government(world, s.owner).recruitFraction;
  if (s.assimilation && world.state.tick < s.assimilation.end) f *= world.data.balance.siege.assimilationRecruitFactor;
  if (world.state.tick < n.levyPenaltyUntil) f *= world.data.balance.settlement.levyPenaltyFactor;
  return f;
}

export function recruitCap(world: World, nation: number): number {
  let cap = 0;
  for (const s of ownedSettlements(world, nation)) cap += s.population * recruitShare(world, s);
  return cap * world.data.balance.economy.poolCapMultiplier;
}

export function growthPerMinute(world: World, s: Settlement): number {
  const d = world.data;
  const type = d.settlementTypes[s.type];
  if (type.popMax <= 0 || s.owner === null) return 0;
  const r = d.biomes.growthPerMinute[d.biomes.biomes[s.biome].growth];
  const nation = world.state.nations[s.owner];
  const starve = nation.res.food <= 0 ? d.balance.economy.starvedGrowthFactor : 1;
  const p = Math.max(s.population, d.balance.economy.seedPopulation);
  return r * p * (1 - s.population / type.popMax) * starve;
}

export function nationProduction(world: World, nation: number): Record<Resource, number> {
  const out = { gold: 0, food: 0, materials: 0 };
  for (const s of ownedSettlements(world, nation)) for (const r of RESOURCES) out[r] += settlementProduction(world, s, r);
  return out;
}

export function upkeepPerMinute(world: World, nation: number): { gold: number; food: number } {
  const e = world.data.balance.economy;
  const soldiers = totalSoldiers(world, nation);
  const m = upkeepMultiplier(world, nation);
  return { gold: soldiers * e.upkeepGoldPerSoldierMinute * m, food: soldiers * e.upkeepFoodPerSoldierMinute * m };
}

/** One tick of the economy for every nation. */
export function tickEconomy(world: World) {
  const { state, data } = world;
  const step = dt(world), perMin = step / 60;
  for (const n of state.nations) {
    if (!n.alive) continue;
    const prod = nationProduction(world, n.id);
    const up = upkeepPerMinute(world, n.id);
    n.res.gold = Math.max(0, n.res.gold + (prod.gold - up.gold) * perMin);
    n.res.food = Math.max(0, n.res.food + (prod.food - up.food) * perMin);
    n.res.materials = Math.max(0, n.res.materials + prod.materials * perMin);
    // population growth (logistic)
    let growth = 0;
    for (const s of ownedSettlements(world, n.id)) {
      const g = growthPerMinute(world, s);
      const max = data.settlementTypes[s.type].popMax;
      s.population = Math.min(max, Math.max(0, s.population + g * perMin));
      growth += g * recruitShare(world, s);
    }
    // recruitable pool refills toward its cap
    const cap = recruitCap(world, n.id);
    const refill = cap * data.balance.economy.poolRefillPerMinute;
    const before = n.recruitPool;
    if (n.recruitPool < cap) n.recruitPool = Math.min(cap, n.recruitPool + refill * perMin);
    else n.recruitPool = cap;
    n.rates = {
      gold: prod.gold - up.gold,
      food: prod.food - up.food,
      materials: prod.materials,
      pool: before < cap ? refill : growth,
    };
    // government transition
    if (n.govTransition && state.tick >= n.govTransition.endsAt) {
      n.governmentId = n.govTransition.to;
      n.govTransition = null;
      emit(world, 'governmentChanged', [n.id], `Nuovo governo: ${data.governments[n.governmentId].name}`);
    }
  }
}

/** Removes `soldiers` people from the nation's settlements, proportionally to population. */
export function drainPopulation(world: World, nation: number, soldiers: number) {
  const list = ownedSettlements(world, nation).filter((s) => s.population > 0);
  const total = list.reduce((a, s) => a + s.population, 0);
  if (total <= 0) return;
  const take = Math.min(soldiers, total);
  for (const s of list) s.population = Math.max(0, s.population - take * (s.population / total));
}

export function levyDurationTicks(world: World, n: Nation, soldiers: number): number {
  const a = world.data.balance.army;
  return ticks(world, a.levySecondsPer100 * (soldiers / a.levySoldiersUnit) * government(world, n.id).levyTime);
}
