import { rout } from './combat';
import { removeArmy } from './armies';
import { createArmyGeneralXp } from './generals';
import { onCapitalLost, isCapital } from './settlements';
import { dt, emit, garrisonArmies, getArmy, getSettlement, government, ticks, trait } from './query';
import { effectiveForce } from './quality';
import type { Cost } from './data';
import type { Army, Settlement, Siege, SiegeMode, World } from './types';

export function leaveSiege(world: World, a: Army) {
  for (const s of world.state.sieges) {
    const i = s.armyIds.indexOf(a.id);
    if (i >= 0) s.armyIds.splice(i, 1);
  }
  if (a.status === 'sieging') a.status = 'idle';
}

export function joinSiege(world: World, a: Army, s: Settlement, mode: SiegeMode): boolean {
  if (s.pendingOutcome || s.owner === null || s.owner === a.nation) return false;
  let siege = world.state.sieges.find((x) => x.settlementId === s.id);
  if (siege && siege.nation !== a.nation) {
    if (siege.armyIds.length > 0) return false;
    world.state.sieges.splice(world.state.sieges.indexOf(siege), 1);
    siege = undefined;
  }
  if (!siege) {
    siege = {
      id: world.state.nextId++, settlementId: s.id, nation: a.nation, armyIds: [], progress: 0, mode,
      startTick: world.state.tick, nextRound: world.state.tick + ticks(world, world.data.balance.siege.roundSeconds), rate: 0,
    };
    world.state.sieges.push(siege);
    emit(world, 'siegeStarted', [s.owner, a.nation], `Assedio iniziato a ${s.name}`, { x: s.x, y: s.y, refId: s.id });
  }
  if (!siege.armyIds.includes(a.id)) siege.armyIds.push(a.id);
  a.status = 'sieging';
  a.path = null; a.pathGoal = null;
  return true;
}

export function besiegers(world: World, siege: Siege): Army[] {
  return siege.armyIds.map((id) => getArmy(world, id)).filter((a): a is Army => !!a && a.status === 'sieging');
}

export function siegeForce(world: World, siege: Siege): number {
  let f = 0;
  for (const a of besiegers(world, siege)) { const t = trait(world, a); f += effectiveForce(world, a, false) * (t ? t.siegeMult : 1); }
  return f;
}

/** Total defence D = base defence × (1 + garrison effective force / divisor), reduced by starvation. */
export function settlementDefense(world: World, s: Settlement): { D: number; garrisonForce: number } {
  let g = 0;
  for (const a of garrisonArmies(world, s.id)) g += effectiveForce(world, a, false);
  const base = world.data.settlementTypes[s.type].defenseBase * s.starveDefense;
  return { D: base * (1 + g / world.data.balance.siege.garrisonForceDivisor), garrisonForce: g };
}

/** Progress per second given besieging force (negative = bar falls). */
export function siegeRate(world: World, s: Settlement, force: number, mode: SiegeMode): number {
  const c = world.data.balance.siege;
  const { D } = settlementDefense(world, s);
  if (force <= 0 || force < c.minForcePerDefense * D) return -c.decayPerSecond;
  return c.k * (force / Math.max(D, 1e-6)) * (mode === 'assault' ? c.assaultMultiplier : 1);
}

/** Fraction of besiegers lost per siege round. */
export function siegeLossPerRound(world: World, s: Settlement, siege: Siege, force: number): number {
  const c = world.data.balance.siege;
  const { garrisonForce } = settlementDefense(world, s);
  const base = siege.mode === 'assault' ? c.assaultLossPerRound : c.blockadeLossPerRound;
  // the more the defenders are worth compared with the besiegers, the more the besiegers bleed
  const ratio = garrisonForce / Math.max(force, 1);
  const mult = Math.min(c.defenderLossMultMax, c.defenderLossMin + c.defenderLossFactor * ratio);
  return base * mult * Math.sqrt(world.data.settlementTypes[s.type].defenseBase / c.lossDefenseRef);
}

/** Fraction of the garrison lost per siege round: grows with how badly the defenders are outnumbered. */
export function garrisonLossPerRound(world: World, s: Settlement, siege: Siege, force: number): number {
  const c = world.data.balance.siege;
  const { garrisonForce } = settlementDefense(world, s);
  if (garrisonForce <= 0) return 0;
  const ratio = force / garrisonForce;
  return c.garrisonLossPerRound * Math.min(c.garrisonLossMax, c.garrisonLossFactor * ratio) * (siege.mode === 'assault' ? c.assaultGarrisonMult : 1);
}

export function lootFor(world: World, s: Settlement, destroy: boolean): Cost {
  const c = world.data.balance.siege;
  const t = world.data.settlementTypes[s.type];
  const store = t.foodStoreSeconds > 0 ? s.foodStore / t.foodStoreSeconds : 0;
  const f = (c.lootStoreMin + (1 - c.lootStoreMin) * store) * (destroy ? c.destroyLootMult : 1);
  return { gold: t.loot.gold * f, food: t.loot.food * f, materials: t.loot.materials * f };
}

export function assimilationSeconds(world: World, conqueror: number, s: Settlement): number {
  const c = world.data.balance.siege;
  return c.assimilationBaseSeconds * government(world, conqueror).assimilationDuration * (s.type === 'city' ? c.assimilationCityMult : 1);
}

function endSiege(world: World, siege: Siege) {
  const i = world.state.sieges.indexOf(siege);
  if (i >= 0) world.state.sieges.splice(i, 1);
  for (const id of siege.armyIds) {
    const a = getArmy(world, id);
    if (!a) continue;
    if (a.status === 'sieging') a.status = 'idle';
    if (a.orders[0]?.kind === 'siege') a.orders.shift();
    if (a.status === 'idle' && a.orders.length) a.status = 'moving';
  }
}

function captureSettlement(world: World, siege: Siege, s: Settlement) {
  const c = world.data.balance.siege;
  const armies = besiegers(world, siege);
  // when the walls fall, nobody inside survives
  const fallen = garrisonArmies(world, s.id);
  const dead = Math.round(fallen.reduce((x, g) => x + g.soldiers, 0));
  for (const g of fallen) removeArmy(world, g);
  if (dead > 0) emit(world, 'armyDestroyed', [s.owner, siege.nation], `La guarnigione di ${s.name} è stata annientata (${dead} soldati)`, { x: s.x, y: s.y, refId: s.id });
  for (const a of armies) { a.sieges += 1; createArmyGeneralXp(world, a, world.data.generals.xpPerSiege); }
  const prev = s.owner;
  endSiege(world, siege);
  if (s.type === 'camp') {
    // camps are always destroyed, without loot
    const wasCapital = isCapital(world, s);
    world.state.settlements.splice(world.state.settlements.indexOf(s), 1);
    world.cache.fields.delete(s.id);
    if (wasCapital && prev !== null) onCapitalLost(world, prev);
    emit(world, 'settlementDestroyed', [prev, siege.nation], `Accampamento ${s.name} distrutto`, { x: s.x, y: s.y });
    return;
  }
  const n = world.state.nations[siege.nation];
  s.pendingOutcome = {
    nation: siege.nation, armyIds: armies.map((a) => a.id),
    deadline: world.state.tick + ticks(world, c.outcomeChoiceSeconds),
    aiDecideAt: n.kind === 'player' ? null : world.state.tick + ticks(world, world.data.ai.outcomeDelaySeconds),
  };
  emit(world, 'outcomePending', [siege.nation], `${s.name} è caduta: assimilare o distruggere?`, { x: s.x, y: s.y, refId: s.id });
  emit(world, 'settlementLost', [prev], `${s.name} è caduta!`, { x: s.x, y: s.y, refId: s.id });
}

export function resolveOutcome(world: World, s: Settlement, outcome: 'assimilate' | 'destroy') {
  const p = s.pendingOutcome;
  if (!p) return;
  const c = world.data.balance.siege;
  const conq = world.state.nations[p.nation];
  const prev = s.owner;
  const wasCapital = isCapital(world, s);
  const loot = lootFor(world, s, outcome === 'destroy');
  conq.res.gold += loot.gold; conq.res.food += loot.food; conq.res.materials += loot.materials;
  s.upgrade = null;
  s.pendingOutcome = null;
  s.influenceAnim = null;
  s.starveDefense = 1;
  s.capturedBy = p.nation;
  if (outcome === 'assimilate') {
    s.owner = p.nation;
    const t = world.state.tick;
    s.assimilation = { start: t, end: t + ticks(world, assimilationSeconds(world, p.nation, s)) };
    emit(world, 'settlementTaken', [p.nation, prev], `${s.name} assimilata da ${conq.name}`, { x: s.x, y: s.y, refId: s.id });
  } else {
    s.type = 'ruin';
    s.owner = null;
    s.population = 0;
    s.assimilation = null;
    s.foodStore = 0;
    s.burningUntil = world.state.tick + ticks(world, c.ruinBurnSeconds);
    emit(world, 'settlementDestroyed', [p.nation, prev], `${s.name} è stata distrutta`, { x: s.x, y: s.y, refId: s.id });
  }
  world.state.influenceDirty = true;
  if (wasCapital && prev !== null) onCapitalLost(world, prev);
}

export function tickSieges(world: World) {
  const c = world.data.balance.siege;
  const step = dt(world);
  const t = world.state.tick;
  const besiegedIds = new Set<number>();
  for (const siege of [...world.state.sieges]) {
    const s = getSettlement(world, siege.settlementId);
    if (!s || s.owner === null || s.owner === siege.nation || s.type === 'ruin' || s.pendingOutcome) { endSiege(world, siege); continue; }
    siege.armyIds = siege.armyIds.filter((id) => { const a = getArmy(world, id); return !!a && (a.status === 'sieging' || a.status === 'battle'); });
    const active = besiegers(world, siege);
    const force = siegeForce(world, siege);
    const rate = siegeRate(world, s, force, siege.mode);
    siege.rate = rate;
    siege.progress = Math.max(0, Math.min(c.maxProgress, siege.progress + rate * step));
    if (siege.armyIds.length === 0 && siege.progress <= 0) {
      emit(world, 'siegeLifted', [s.owner, siege.nation], `Assedio di ${s.name} tolto`, { x: s.x, y: s.y, refId: s.id });
      endSiege(world, siege);
      continue;
    }
    if (active.length) besiegedIds.add(s.id);
    // starvation inside the walls
    if (active.length) {
      s.foodStore = Math.max(0, s.foodStore - c.starveFoodPerSecond * step);
      if (s.foodStore <= 0) {
        s.starveDefense = Math.max(c.starveDefenseMin, s.starveDefense - c.starveDefenseDecayPerSecond * step);
        for (const g of garrisonArmies(world, s.id)) g.morale = Math.max(0, g.morale - c.starveMoraleLossPerSecond * step);
      }
    }
    // every round the defenders bleed the besiegers: more defenders, more losses; assaults cost far more
    if (t >= siege.nextRound) {
      siege.nextRound = t + ticks(world, c.roundSeconds);
      const frac = siegeLossPerRound(world, s, siege, force);
      const gfrac = garrisonLossPerRound(world, s, siege, force);
      for (const a of active) a.soldiers -= a.soldiers * frac;
      for (const g of garrisonArmies(world, s.id)) { g.soldiers -= g.soldiers * gfrac; if (g.soldiers < 1) removeArmy(world, g); }
    }
    // a starving garrison breaks out
    for (const g of garrisonArmies(world, s.id)) {
      if (g.morale <= world.data.balance.combat.routMorale) { g.status = 'idle'; g.garrisonOf = null; rout(world, g, s, null); }
    }
    if (siege.progress >= c.maxProgress) captureSettlement(world, siege, s);
  }
  // food stores refill when not besieged
  for (const s of world.state.settlements) {
    if (besiegedIds.has(s.id)) continue;
    const max = world.data.settlementTypes[s.type].foodStoreSeconds;
    if (s.owner !== null && s.foodStore < max) s.foodStore = Math.min(max, s.foodStore + world.data.balance.settlement.foodStoreRefillPerSecond * step);
    if (s.starveDefense < 1) s.starveDefense = Math.min(1, s.starveDefense + c.starveDefenseDecayPerSecond * step);
  }
  // outcome deadlines (default: assimilate)
  for (const s of world.state.settlements) {
    if (s.pendingOutcome && t >= s.pendingOutcome.deadline) resolveOutcome(world, s, 'assimilate');
  }
}
