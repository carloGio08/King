import type { GovernmentDef, TraitDef } from './data';
import type { Army, Nation, Settlement, SimEvent, SimEventType, World } from './types';

export function ticks(world: World, seconds: number): number {
  return Math.round(seconds * world.data.balance.time.tickHz);
}
export function dt(world: World): number { return 1 / world.data.balance.time.tickHz; }
export function seconds(world: World, t: number): number { return t / world.data.balance.time.tickHz; }
export function cells(world: World, c: number): number { return c * world.map.cellSize; }

export function newId(world: World): number { return world.state.nextId++; }

export function getArmy(world: World, id: number | null | undefined): Army | undefined {
  if (id === null || id === undefined) return undefined;
  return world.state.armies.find((a) => a.id === id);
}
export function getSettlement(world: World, id: number | null | undefined): Settlement | undefined {
  if (id === null || id === undefined) return undefined;
  return world.state.settlements.find((s) => s.id === id);
}
export function getNation(world: World, id: number | null | undefined): Nation | undefined {
  if (id === null || id === undefined) return undefined;
  return world.state.nations[id];
}
export function government(world: World, nation: number): GovernmentDef {
  const n = world.state.nations[nation];
  return world.data.governments[n.governmentId] ?? Object.values(world.data.governments)[0];
}
export function trait(world: World, army: Army): TraitDef | null {
  return army.general ? world.data.generals.traits[army.general.trait] ?? null : null;
}
export function hostile(a: number | null, b: number | null): boolean {
  return a !== null && b !== null && a !== b; // first version: everyone at war with everyone
}
export function isFieldArmy(a: Army): boolean {
  return a.status !== 'garrison' && a.status !== 'routing';
}
export function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
export function garrisonArmies(world: World, settlementId: number): Army[] {
  return world.state.armies.filter((a) => a.status === 'garrison' && a.garrisonOf === settlementId);
}
export function garrisonSoldiers(world: World, settlementId: number): number {
  let n = 0; for (const a of garrisonArmies(world, settlementId)) n += a.soldiers; return n;
}
export function siegeOf(world: World, settlementId: number) {
  return world.state.sieges.find((s) => s.settlementId === settlementId);
}
export function isBesieged(world: World, settlementId: number): boolean {
  const s = siegeOf(world, settlementId);
  if (!s) return false;
  return s.armyIds.length > 0 || s.progress > 0;
}
export function ownedSettlements(world: World, nation: number): Settlement[] {
  return world.state.settlements.filter((s) => s.owner === nation);
}
export function isLevelVillagePlus(s: Settlement): boolean {
  return s.type === 'village' || s.type === 'city' || s.type === 'castle';
}
export function supplyMax(world: World, a: Army): number {
  return a.soldiers * world.data.balance.army.supplyMaxSeconds;
}
export function supplyRatio(world: World, a: Army): number {
  const m = supplyMax(world, a);
  return m > 0 ? Math.max(0, Math.min(1, a.supplies / m)) : 0;
}
/** Seconds of autonomy left at the current consumption rate. */
export function autonomySeconds(world: World, a: Army): number {
  const t = trait(world, a);
  const rate = world.data.balance.army.supplyConsumptionPerSecond * (t ? t.foodConsumption : 1);
  return a.soldiers > 0 ? a.supplies / (a.soldiers * rate) : 0;
}

export function emit(world: World, type: SimEventType, nations: (number | null)[], text: string, extra: Partial<SimEvent> = {}) {
  world.events.push({ type, tick: world.state.tick, nations: nations.filter((n): n is number => n !== null), text, ...extra });
  if (world.events.length > 500) world.events.splice(0, world.events.length - 500);
}

export function canAfford(n: Nation, cost: { gold?: number; food?: number; materials?: number }): boolean {
  return n.res.gold >= (cost.gold ?? 0) - 1e-9 && n.res.food >= (cost.food ?? 0) - 1e-9 && n.res.materials >= (cost.materials ?? 0) - 1e-9;
}
export function pay(n: Nation, cost: { gold?: number; food?: number; materials?: number }) {
  n.res.gold -= cost.gold ?? 0; n.res.food -= cost.food ?? 0; n.res.materials -= cost.materials ?? 0;
}
