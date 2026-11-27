import { government, ownedSettlements, supplyRatio, trait, cells, distance } from './query';
import type { Army, World } from './types';

export function moraleFactor(world: World, a: Army): number {
  const q = world.data.balance.quality;
  const m = Math.max(0, Math.min(world.data.balance.army.maxMorale, a.morale)) / world.data.balance.army.maxMorale;
  const t = trait(world, a);
  return (q.moraleMin + (q.moraleMax - q.moraleMin) * m) * government(world, a.nation).baseMorale * (t ? t.moraleMult : 1);
}
export function foodFactor(world: World, a: Army): number {
  const q = world.data.balance.quality;
  const r = supplyRatio(world, a);
  if (r >= q.foodFull) return 1;
  return q.foodMin + (1 - q.foodMin) * (r / q.foodFull);
}
export function experienceFactor(world: World, a: Army): number {
  const q = world.data.balance.quality;
  const e = 1 + q.expPerVictory * a.victories + q.expPerSiege * a.sieges - q.expPerDefeat * a.defeats;
  return Math.max(q.expMin, Math.min(q.expMax, e));
}
export function generalFactor(world: World, a: Army): number {
  return a.general ? 1 + world.data.generals.bonusPerLevel * a.general.level : 1;
}
/** True if the army stands inside, or within the defence radius of, one of its nation's settlements. */
export function nearOwnSettlement(world: World, a: Army): boolean {
  if (a.status === 'garrison') return true;
  const r = cells(world, world.data.balance.settlement.defenseRadiusCells);
  return ownedSettlements(world, a.nation).some((s) => s.type !== 'ruin' && distance(s, a) <= r);
}
export interface QualityBreakdown { morale: number; food: number; experience: number; general: number; defense: number; total: number }
export function quality(world: World, a: Army, defending: boolean): QualityBreakdown {
  const morale = moraleFactor(world, a), food = foodFactor(world, a), experience = experienceFactor(world, a), general = generalFactor(world, a);
  const defense = defending ? world.data.balance.quality.defenseBonus : 1;
  return { morale, food, experience, general, defense, total: morale * food * experience * general * defense };
}
export function effectiveForce(world: World, a: Army, defending = false): number {
  return a.soldiers * quality(world, a, defending).total;
}
