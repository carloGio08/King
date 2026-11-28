import type { Command } from './types';
import type { World } from '../sim/types';
import { giveOrders, nearestRefuge, splitArmy, mergeInto } from '../sim/armies';
import { battleOf, withdraw } from '../sim/combat';
import { drainPopulation, levyDurationTicks } from '../sim/economy';
import { createGeneral } from '../sim/generals';
import { canAfford, cells, distance, emit, getArmy, getSettlement, hostile, isBesieged, pay } from '../sim/query';
import { capitalOf, startUpgrade, upgradeCheck } from '../sim/settlements';
import { resolveOutcome } from '../sim/siege';

export type CommandResult = { ok: true } | { ok: false; reason: string };

const fail = (reason: string): CommandResult => ({ ok: false, reason });
const OK: CommandResult = { ok: true };

/** Validates a command against the current state. Pure (does not mutate). */
export function validateCommand(world: World, cmd: Command): CommandResult {
  const { state, data } = world;
  const nation = state.nations[cmd.nation];
  if (!nation || !nation.alive) return fail('Nazione non valida');
  if ('armyId' in cmd) {
    const a = getArmy(world, cmd.armyId);
    if (!a || a.nation !== cmd.nation) return fail('Esercito non valido');
    if (cmd.type !== 'posture' && state.tick < a.routUntil) return fail('L\'esercito è in rotta e non accetta ordini');
    if (a.status === 'battle' && !['retreat', 'posture'].includes(cmd.type)) return fail('L\'esercito è in battaglia');
  }
  switch (cmd.type) {
    case 'move': case 'found': return OK;
    case 'attack': {
      const t = getArmy(world, cmd.targetId);
      if (!t || !hostile(cmd.nation, t.nation)) return fail('Bersaglio non valido');
      if (t.status === 'routing') return fail('Il nemico è in rotta');
      if (t.status === 'garrison') return fail('Il nemico è in guarnigione: assedia l\'insediamento');
      return OK;
    }
    case 'merge': {
      const a = getArmy(world, cmd.armyId)!, t = getArmy(world, cmd.targetId);
      if (!t || t.nation !== cmd.nation || t.id === a.id) return fail('Esercito non valido');
      if (a.soldiers + t.soldiers > data.balance.army.maxSoldiers) return fail(`Massimo ${data.balance.army.maxSoldiers} soldati`);
      if (t.status === 'garrison' && t.garrisonOf !== null && isBesieged(world, t.garrisonOf)) return fail('Quella guarnigione è assediata: non si entra');
      return OK;
    }
    case 'split': {
      const a = getArmy(world, cmd.armyId)!;
      if (cmd.soldiers < 1 || cmd.soldiers >= a.soldiers) return fail('Numero di soldati non valido');
      return OK;
    }
    case 'upgrade': {
      const s = getSettlement(world, cmd.settlementId);
      if (!s) return fail('Insediamento non valido');
      const r = upgradeCheck(world, cmd.nation, s, cmd.to);
      return r ? fail(r) : OK;
    }
    case 'refuge': {
      if (cmd.settlementId === undefined) return OK;
      const s = getSettlement(world, cmd.settlementId);
      if (!s || s.owner !== cmd.nation || s.type === 'ruin') return fail('Rifugio non valido');
      if (isBesieged(world, s.id)) return fail(`${s.name} è assediata: non si entra, attacca gli assedianti`);
      return OK;
    }
    case 'siege': {
      const s = getSettlement(world, cmd.settlementId);
      if (!s || s.owner === null || !hostile(cmd.nation, s.owner) || s.type === 'ruin') return fail('Bersaglio non valido');
      return OK;
    }
    case 'siegeMode': return OK;
    case 'retreat': return OK;
    case 'posture': return ['aggressive', 'defensive', 'evade'].includes(cmd.posture) ? OK : fail('Postura non valida');
    case 'recruit': {
      const at = recruitSite(world, cmd.nation, cmd.settlementId);
      if (!at) return fail(cmd.settlementId === undefined ? 'Nessuna capitale' : 'Qui non si può reclutare: serve la capitale, una città o un castello');
      if (isBesieged(world, at.id)) return fail(`${at.name} è assediata: non si può reclutare`);
      const n = Math.floor(cmd.soldiers);
      if (n < 1) return fail('Numero non valido');
      if (n > data.balance.army.maxSoldiers) return fail(`Massimo ${data.balance.army.maxSoldiers} soldati`);
      if (n > Math.floor(nation.recruitPool)) return fail('Popolazione reclutabile insufficiente');
      const cost = recruitCost(world, n);
      if (!canAfford(nation, cost)) return fail('Risorse insufficienti');
      return OK;
    }
    case 'recruitGeneral': {
      const a = getArmy(world, cmd.armyId)!;
      if (a.general) return fail('Ha già un generale');
      if (!data.generals.traits[cmd.trait]) return fail('Tratto non valido');
      const cap = capitalOf(world, cmd.nation);
      if (!cap || distance(cap, a) > cells(world, data.balance.army.contactCells)) return fail('L\'esercito deve essere nella capitale');
      if (!canAfford(nation, data.generals.cost)) return fail('Oro insufficiente');
      return OK;
    }
    case 'chooseOutcome': {
      const s = getSettlement(world, cmd.settlementId);
      if (!s || !s.pendingOutcome || s.pendingOutcome.nation !== cmd.nation) return fail('Nessuna scelta in sospeso');
      return OK;
    }
    case 'government': {
      if (!data.governments[cmd.governmentId]) return fail('Governo non valido');
      if (nation.governmentId === cmd.governmentId) return fail('Governo già in vigore');
      if (nation.govTransition) return fail('Transizione già in corso');
      if (!canAfford(nation, data.balance.economy.governmentChangeCost)) return fail('Oro insufficiente');
      return OK;
    }
  }
  return fail('Comando sconosciuto');
}

/** Where a levy is raised: the given settlement if it can recruit (capital, city or castle), else the capital. */
export function recruitSite(world: World, nation: number, settlementId?: number) {
  if (settlementId === undefined) return capitalOf(world, nation);
  const s = getSettlement(world, settlementId);
  if (!s || s.owner !== nation || s.pendingOutcome) return undefined;
  return canRecruitAt(world, s) ? s : undefined;
}
export function canRecruitAt(world: World, s: { id: number; type: string; owner: number | null }): boolean {
  if (s.owner === null) return false;
  return world.state.nations[s.owner].capitalId === s.id || (world.data.balance.army.recruitTypes as string[]).includes(s.type);
}

export function recruitCost(world: World, soldiers: number) {
  const a = world.data.balance.army;
  return {
    gold: soldiers * a.levyGoldPerSoldier,
    food: soldiers * a.supplyMaxSeconds * a.supplyFoodCostPerSoldierSecond * a.levyInitialSupplies,
    materials: 0,
  };
}

/** Applies a command. The simulation state changes only through here (plus the deterministic tick). */
export function applyCommand(world: World, cmd: Command): CommandResult {
  const v = validateCommand(world, cmd);
  if (!v.ok) {
    emit(world, 'commandRejected', [cmd.nation], v.reason);
    return v;
  }
  const { state, data } = world;
  const nation = state.nations[cmd.nation];
  const army = 'armyId' in cmd ? getArmy(world, cmd.armyId)! : undefined;
  switch (cmd.type) {
    case 'move': giveOrders(world, army!, [{ kind: 'move', x: cmd.x, y: cmd.y }], !!cmd.queue); break;
    case 'attack': giveOrders(world, army!, [{ kind: 'attack', targetId: cmd.targetId }], !!cmd.queue); break;
    case 'merge': {
      const t = getArmy(world, cmd.targetId)!;
      if (!cmd.queue && distance(army!, t) <= cells(world, data.balance.army.mergeCells) && t.status !== 'battle' && army!.status !== 'battle') mergeInto(world, t, army!);
      else giveOrders(world, army!, [{ kind: 'merge', targetId: cmd.targetId }], !!cmd.queue);
      break;
    }
    case 'split': splitArmy(world, army!, cmd.soldiers); break;
    case 'found': giveOrders(world, army!, [{ kind: 'found', x: cmd.x ?? army!.x, y: cmd.y ?? army!.y }], !!cmd.queue); break;
    case 'upgrade': startUpgrade(world, getSettlement(world, cmd.settlementId)!, cmd.to); break;
    case 'refuge': {
      const s = cmd.settlementId !== undefined ? getSettlement(world, cmd.settlementId) : nearestRefuge(world, cmd.nation, army!);
      if (!s) return fail('Nessun rifugio');
      giveOrders(world, army!, [{ kind: 'refuge', settlementId: s.id }], !!cmd.queue);
      break;
    }
    case 'siege': giveOrders(world, army!, [{ kind: 'siege', settlementId: cmd.settlementId, mode: cmd.mode }], !!cmd.queue); break;
    case 'siegeMode': {
      for (const o of army!.orders) if (o.kind === 'siege') o.mode = cmd.mode;
      for (const s of state.sieges) if (s.armyIds.includes(army!.id)) s.mode = cmd.mode;
      break;
    }
    case 'retreat': {
      if (army!.status === 'battle' && battleOf(world, army!)) { withdraw(world, army!); break; }
      const s = nearestRefuge(world, cmd.nation, army!);
      if (s) giveOrders(world, army!, [{ kind: 'retreat', settlementId: s.id, x: s.x, y: s.y }], false);
      break;
    }
    case 'posture': army!.posture = cmd.posture; break;
    case 'recruit': {
      const n = Math.floor(cmd.soldiers);
      pay(nation, recruitCost(world, n));
      nation.recruitPool -= n;
      drainPopulation(world, cmd.nation, n);
      const at = recruitSite(world, cmd.nation, cmd.settlementId)!;
      const queue = nation.levies.filter((l) => l.settlementId === at.id);
      const last = queue.length ? queue[queue.length - 1].endsAt : state.tick;
      const start = Math.max(last, state.tick);
      nation.levies.push({ soldiers: n, startedAt: start, endsAt: start + levyDurationTicks(world, nation, n), settlementId: at.id });
      break;
    }
    case 'recruitGeneral': {
      pay(nation, data.generals.cost);
      army!.general = createGeneral(world, cmd.nation, cmd.trait);
      break;
    }
    case 'chooseOutcome': resolveOutcome(world, getSettlement(world, cmd.settlementId)!, cmd.outcome); break;
    case 'government': {
      pay(nation, data.balance.economy.governmentChangeCost);
      nation.govTransition = { to: cmd.governmentId, endsAt: state.tick + Math.round(data.balance.economy.governmentTransitionSeconds * data.balance.time.tickHz) };
      break;
    }
  }
  return OK;
}
