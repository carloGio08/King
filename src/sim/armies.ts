import { findPath } from './pathfinding';
import { lineOfSight, nearestPassable } from './grid';
import { ownerAt } from './influence';
import { canFoundAt, foundCamp } from './settlements';
import {
  autonomySeconds, canAfford, cells, distance, dt, emit, garrisonSoldiers, getArmy, getSettlement, government,
  hostile, isBesieged, newId, ownedSettlements, pay, seconds, supplyMax, ticks, trait,
} from './query';
import { effectiveForce } from './quality';
import { beginReinforcement, onReinforcementArrived } from './combat';
import { joinSiege, leaveSiege } from './siege';
import type { Army, Order, Settlement, Vec, World } from './types';

export function createArmy(world: World, nation: number, x: number, y: number, soldiers: number, morale?: number): Army {
  const a: Army = {
    id: newId(world), nation, x, y,
    soldiers: Math.min(soldiers, world.data.balance.army.maxSoldiers),
    morale: morale ?? world.data.balance.army.startMorale,
    supplies: 0,
    victories: 0, defeats: 0, sieges: 0,
    general: null,
    posture: 'defensive',
    orders: [], path: null, pathIndex: 0, pathGoal: null, repathAt: 0,
    status: 'idle', foundProgress: 0, battleId: null, garrisonOf: null,
    routUntil: 0, routFrom: null, routTargetId: null,
    heading: { x: 1, y: 0 }, sortie: false, starving: false,
    createdAt: world.state.tick,
  };
  a.supplies = supplyMax(world, a);
  world.state.armies.push(a);
  return a;
}

export function armySpeed(world: World, a: Army): number {
  const b = world.data.balance;
  const t = trait(world, a);
  let s = b.army.speed * government(world, a.nation).armySpeed * (t ? t.speedMult : 1);
  if (a.status === 'routing') s *= b.combat.routSpeedMult;
  s *= territorySpeedMult(world, a);
  const cx = Math.floor(a.x / world.map.cellSize), cy = Math.floor(a.y / world.map.cellSize);
  const bi = world.map.biome[cy * world.map.gw + cx];
  const biomeId = (['plain', 'forest', 'hill', 'steppe'] as const)[bi] ?? 'plain';
  s *= 1 + (world.data.biomes.biomes[biomeId]?.speedMult ?? 0);
  return s;
}

/** Faster on your own roads, slower through a rival's lands (neutral land: unchanged). */
export function territorySpeedMult(world: World, a: { nation: number; x: number; y: number }): number {
  const o = ownerAt(world, a.x, a.y);
  if (o === a.nation) return world.data.balance.army.ownTerritorySpeedMult;
  if (o >= 0) return world.data.balance.army.foreignTerritorySpeedMult;
  return 1;
}

export function removeArmy(world: World, a: Army) {
  leaveSiege(world, a);
  const i = world.state.armies.indexOf(a);
  if (i >= 0) world.state.armies.splice(i, 1);
}

export function leaveGarrison(a: Army) {
  if (a.status === 'garrison') { a.status = 'idle'; a.garrisonOf = null; }
}

/** Replaces (or appends to) the order queue. */
export function giveOrders(world: World, a: Army, orders: Order[], queue: boolean) {
  if (!queue || a.orders.length === 0) {
    if (a.status === 'sieging') leaveSiege(world, a);
    if (a.status === 'founding') a.foundProgress = 0;
    a.orders = orders;
    a.path = null; a.pathGoal = null;
    if (a.status !== 'battle' && a.status !== 'garrison') a.status = orders.length ? 'moving' : 'idle';
  } else {
    a.orders.push(...orders);
  }
}

/** Moves the army toward a goal along a smoothed A* path. Returns true on arrival. */
export function moveToward(world: World, a: Army, goal: Vec, arrive: number, repathTolerance?: number): boolean {
  if (distance(a, goal) <= arrive) { a.path = null; a.pathGoal = null; return true; }
  const b = world.data.balance.army;
  let tol = repathTolerance ?? world.map.cellSize;
  // chasing a moving target: re-plan only when it moved a meaningful share of the way, and not too often
  if (repathTolerance !== undefined) tol = Math.max(tol, distance(a, goal) * b.repathDistanceShare);
  const stale = !a.path || !a.pathGoal || distance(a.pathGoal, goal) > tol;
  if (stale && (!a.path || repathTolerance === undefined || world.state.tick >= a.repathAt)) {
    if (repathTolerance !== undefined) a.repathAt = world.state.tick + ticks(world, b.interceptRepathSeconds);
    const d = distance(a, goal);
    // open ground and close by: walk straight, no search needed
    if (d <= cells(world, b.directPathCells) && lineOfSight(world.map, a.x, a.y, goal.x, goal.y)) a.path = [{ x: a.x, y: a.y }, { x: goal.x, y: goal.y }];
    else a.path = findPath(world.map, a, goal, world.cache.avoid ? { avoid: world.cache.avoid, penalty: b.avoidPenaltyPerCell, exemptCells: b.avoidSettlementCells + 1 } : undefined);
    a.pathIndex = 1;
    a.pathGoal = { x: goal.x, y: goal.y };
    if (!a.path) { a.pathGoal = null; return true; }
  }
  if (!a.path) return true;
  let remaining = armySpeed(world, a) * dt(world);
  const path = a.path;
  while (remaining > 0 && a.pathIndex < path.length) {
    const p = path[a.pathIndex];
    const d = distance(a, p);
    if (d > 1e-9) a.heading = { x: (p.x - a.x) / d, y: (p.y - a.y) / d };
    if (d <= remaining) { a.x = p.x; a.y = p.y; remaining -= d; a.pathIndex++; }
    else { a.x += ((p.x - a.x) / d) * remaining; a.y += ((p.y - a.y) / d) * remaining; remaining = 0; }
    if (distance(a, goal) <= arrive) { a.path = null; a.pathGoal = null; return true; }
  }
  if (a.pathIndex >= path.length) { a.path = null; a.pathGoal = null; return distance(a, goal) <= Math.max(arrive, tol); }
  return false;
}

/** Nearest own refuge (any own non-ruin settlement) optionally at least `minDist` from `point`. */
export function nearestRefuge(world: World, nation: number, from: Vec, point?: Vec, minDist = 0, excludeBesieged = true): Settlement | null {
  let best: Settlement | null = null, bd = Infinity;
  for (const s of ownedSettlements(world, nation)) {
    if (s.type === 'ruin' || s.pendingOutcome) continue;
    if (excludeBesieged && isBesieged(world, s.id)) continue;
    if (point && distance(s, point) < minDist) continue;
    const d = distance(s, from);
    if (d < bd || (d === bd && best && s.id < best.id)) { bd = d; best = s; }
  }
  return best;
}

export function garrisonCapacityLeft(world: World, s: Settlement): number {
  return world.data.settlementTypes[s.type].garrisonCapacity - garrisonSoldiers(world, s.id);
}

export function enterGarrison(world: World, a: Army, s: Settlement): boolean {
  if (s.owner !== a.nation || s.type === 'ruin' || s.pendingOutcome) return false;
  if (isBesieged(world, s.id)) return false; // nobody gets in through a siege: break it by attacking the besiegers
  if (garrisonCapacityLeft(world, s) < a.soldiers) return false;
  leaveSiege(world, a);
  a.status = 'garrison'; a.garrisonOf = s.id; a.x = s.x; a.y = s.y; a.path = null; a.pathGoal = null; a.sortie = false;
  return true;
}

function betterGeneral(a: Army['general'], b: Army['general']): boolean {
  if (!b) return false;
  if (!a) return true;
  return b.level > a.level || (b.level === a.level && b.xp > a.xp);
}

/** Merges `from` into `into`. Soldiers and supplies add up, morale/experience are soldier-weighted, best general stays. */
export function mergeInto(world: World, into: Army, from: Army): number {
  const max = world.data.balance.army.maxSoldiers;
  const moved = Math.min(from.soldiers, max - into.soldiers);
  if (moved <= 0) return 0;
  const share = moved / from.soldiers;
  const total = into.soldiers + moved;
  const w = (x: number, y: number) => (x * into.soldiers + y * moved) / total;
  into.morale = w(into.morale, from.morale);
  into.victories = w(into.victories, from.victories);
  into.defeats = w(into.defeats, from.defeats);
  into.sieges = w(into.sieges, from.sieges);
  into.supplies += from.supplies * share;
  from.supplies -= from.supplies * share;
  into.soldiers = total;
  from.soldiers -= moved;
  if (betterGeneral(into.general, from.general)) into.general = from.general;
  if (from.soldiers <= 1e-6) { from.general = null; removeArmy(world, from); }
  return moved;
}

/** Splits `soldiers` off into a new army: inherits morale and a proportional share of supplies and experience, no general. */
export function splitArmy(world: World, a: Army, soldiers: number): Army | null {
  const n = Math.floor(soldiers);
  if (n < 1 || n >= a.soldiers) return null;
  const share = n / a.soldiers;
  const off = cells(world, world.data.balance.army.splitOffsetCells);
  const p = nearestPassable(world.map, a.x + off, a.y + off);
  const b = createArmy(world, a.nation, p.x, p.y, n, a.morale);
  b.supplies = a.supplies * share;
  a.supplies -= b.supplies;
  a.soldiers -= n;
  b.victories = a.victories; b.defeats = a.defeats; b.sieges = a.sieges;
  b.posture = a.posture;
  if (a.status === 'garrison' && a.garrisonOf !== null) { b.status = 'garrison'; b.garrisonOf = a.garrisonOf; b.x = a.x; b.y = a.y; }
  return b;
}

function popOrder(a: Army) {
  a.orders.shift();
  a.path = null; a.pathGoal = null;
  a.foundProgress = 0;
  if (a.status !== 'battle' && a.status !== 'garrison' && a.status !== 'routing') a.status = a.orders.length ? 'moving' : 'idle';
}

function processOrders(world: World, a: Army) {
  const b = world.data.balance;
  if (a.status === 'battle') return;
  if (a.status === 'routing' && world.state.tick >= a.routUntil) a.status = 'moving';
  const o = a.orders[0];
  if (!o) { if (a.status !== 'garrison' && a.status !== 'routing') a.status = 'idle'; return; }
  if (a.status === 'garrison') {
    if (o.kind === 'refuge' && o.settlementId === a.garrisonOf) { popOrder(a); return; }
    if (o.kind === 'retreat' && o.settlementId === a.garrisonOf) { popOrder(a); return; }
    const home = getSettlement(world, a.garrisonOf);
    leaveGarrison(a);
    a.status = 'moving';
    if (o.kind === 'attack' && home) a.sortie = true;
  }
  const arrive = cells(world, b.army.arriveCells);
  switch (o.kind) {
    case 'move': {
      a.status = 'moving';
      if (moveToward(world, a, o, 0)) popOrder(a);
      return;
    }
    case 'pursue': {
      const t = getArmy(world, o.targetId);
      if (!t || world.state.tick >= o.until) { popOrder(a); return; }
      a.status = 'moving';
      moveToward(world, a, t, cells(world, b.army.pursueArriveCells));
      return;
    }
    case 'attack': {
      const t = getArmy(world, o.targetId);
      if (!t || !hostile(a.nation, t.nation) || t.status === 'routing' || t.status === 'garrison') { a.sortie = false; popOrder(a); return; }
      a.status = 'moving';
      moveToward(world, a, t, 0, cells(world, b.army.interceptRepathCells));
      return;
    }
    case 'merge': {
      const t = getArmy(world, o.targetId);
      if (!t || t.nation !== a.nation || t.id === a.id) { popOrder(a); return; }
      if (t.status === 'battle' && t.battleId !== null) { a.orders[0] = { kind: 'reinforce', battleId: t.battleId }; return; }
      if (t.status === 'garrison' && t.garrisonOf !== null) { a.orders[0] = { kind: 'refuge', settlementId: t.garrisonOf }; return; }
      a.status = 'moving';
      if (moveToward(world, a, t, cells(world, b.army.mergeCells))) {
        a.orders.shift();
        const rest = a.orders;
        mergeInto(world, t, a);
        if (world.state.armies.includes(a)) { a.orders = rest; popOrderSoft(a); }
      }
      return;
    }
    case 'reinforce': {
      const battle = world.state.battles.find((x) => x.id === o.battleId);
      const mine = battle ? getArmy(world, getArmy(world, battle.a)?.nation === a.nation ? battle.a : battle.b) : undefined;
      if (!battle || !mine || mine.nation !== a.nation) { popOrder(a); return; }
      a.status = 'moving';
      if (moveToward(world, a, mine, cells(world, b.army.contactCells))) onReinforcementArrived(world, a, mine, battle);
      return;
    }
    case 'found': {
      if (a.status !== 'founding') {
        if (!moveToward(world, a, o, 0)) { a.status = 'moving'; return; }
        const chk = canFoundAt(world, a.nation, a.x, a.y);
        const n = world.state.nations[a.nation];
        const cost = { ...b.settlement.foundCost };
        if (!chk.ok) { emit(world, 'commandRejected', [a.nation], `Impossibile fondare: ${chk.reason}`, { x: a.x, y: a.y }); popOrder(a); return; }
        if (a.foundProgress <= 0) {
          if (!canAfford(n, cost)) { emit(world, 'commandRejected', [a.nation], 'Risorse insufficienti per l\'accampamento', { x: a.x, y: a.y }); popOrder(a); return; }
          pay(n, cost);
          a.foundProgress = 1e-6;
        }
        a.status = 'founding';
      }
      a.foundProgress += dt(world);
      if (a.foundProgress >= b.settlement.foundSeconds) {
        const s = foundCamp(world, a.nation, a.x, a.y);
        if (!s) emit(world, 'commandRejected', [a.nation], 'Impossibile fondare qui', { x: a.x, y: a.y });
        a.status = 'idle';
        popOrder(a);
      }
      return;
    }
    case 'refuge':
    case 'retreat': {
      const s = o.kind === 'refuge' ? getSettlement(world, o.settlementId) : getSettlement(world, o.settlementId);
      if (o.kind === 'retreat' && !s) {
        if (moveToward(world, a, o, arrive)) popOrder(a);
        return;
      }
      if (!s || s.owner !== a.nation || s.type === 'ruin') { popOrder(a); return; }
      if (a.status !== 'routing') a.status = 'moving';
      if (moveToward(world, a, s, arrive)) {
        const routing = a.status === 'routing';
        const ok = enterGarrison(world, a, s);
        if (!ok) emit(world, 'commandRejected', [a.nation], isBesieged(world, s.id) ? `${s.name} è assediata: attacca gli assedianti per liberarla` : `${s.name}: guarnigione piena`, { x: s.x, y: s.y });
        a.orders.shift(); a.path = null; a.pathGoal = null;
        if (!ok) a.status = routing && world.state.tick < a.routUntil ? 'routing' : (a.orders.length ? 'moving' : 'idle');
        if (ok && a.orders.length && world.state.tick >= a.routUntil) { /* next order will make it leave */ }
      }
      return;
    }
    case 'siege': {
      const s = getSettlement(world, o.settlementId);
      if (!s || s.owner === null || !hostile(a.nation, s.owner) || s.type === 'ruin' || s.pendingOutcome) {
        leaveSiege(world, a); popOrder(a); return;
      }
      if (a.status === 'sieging') return;
      a.status = 'moving';
      if (moveToward(world, a, s, cells(world, world.data.balance.siege.siegeDistanceCells))) {
        if (!joinSiege(world, a, s, o.mode)) a.status = 'idle';
      }
      return;
    }
  }
}

function popOrderSoft(a: Army) {
  a.path = null; a.pathGoal = null;
  if (a.status !== 'battle' && a.status !== 'garrison') a.status = a.orders.length ? 'moving' : 'idle';
}

/** Supplies, starvation, desertion and morale recovery. */
function tickSupplies(world: World, a: Army) {
  const b = world.data.balance.army;
  const step = dt(world);
  const n = world.state.nations[a.nation];
  const t = trait(world, a);
  const garrison = a.status === 'garrison' ? getSettlement(world, a.garrisonOf) : undefined;
  const besieged = garrison ? isBesieged(world, garrison.id) : false;
  const own = a.status !== 'battle' && ownerAt(world, a.x, a.y) === a.nation;
  const max = supplyMax(world, a);
  if (a.supplies > max) a.supplies = max; // food of fallen or deserted soldiers is lost with them
  let fed = false;
  if ((garrison && !besieged) || (!garrison && own)) {
    fed = true;
    const want = Math.min(max - a.supplies, b.supplyRefillPerSecond * a.soldiers * step);
    if (want > 0) {
      const cost = want * b.supplyFoodCostPerSoldierSecond;
      const frac = cost > 0 ? Math.min(1, n.res.food / cost) : 1;
      a.supplies += want * frac;
      n.res.food -= cost * frac;
      if (frac < 1 && a.supplies <= 0) fed = false;
    }
  } else if (garrison && besieged) {
    fed = garrison.foodStore > 0;
  } else {
    a.supplies = Math.max(0, a.supplies - a.soldiers * b.supplyConsumptionPerSecond * (t ? t.foodConsumption : 1) * step);
  }
  if (!fed && a.supplies <= 0) {
    if (!a.starving) emit(world, 'noFood', [a.nation], 'Un esercito è senza cibo!', { x: a.x, y: a.y, refId: a.id });
    a.starving = true;
    a.morale = Math.max(0, a.morale - b.starvingMoraleLossPerSecond * step);
    a.soldiers -= a.soldiers * b.starvingDesertionPerSecond * step;
  } else a.starving = false;
  // morale recovery
  if (garrison && (!besieged || garrison.foodStore > 0)) {
    let r = b.refugeMoraleRecoveryPerSecond * (t ? t.moraleRecoveryMult : 1);
    if (garrison.type === 'city' && n.res.food > 0) r *= b.cityFedRecoveryMult;
    a.morale = Math.min(b.maxMorale, a.morale + r * step);
  } else if (a.status !== 'battle' && a.status !== 'routing') {
    // at home morale slowly rises; deep in a rival's land it slowly drains
    const o = ownerAt(world, a.x, a.y);
    if (o === a.nation && a.morale < b.ownTerritoryMoraleCap) a.morale = Math.min(b.ownTerritoryMoraleCap, a.morale + b.ownTerritoryMoralePerSecond * (t ? t.moraleRecoveryMult : 1) * step);
    else if (o >= 0 && o !== a.nation && a.morale > b.foreignTerritoryMoraleFloor) a.morale = Math.max(b.foreignTerritoryMoraleFloor, a.morale - b.foreignTerritoryMoralePerSecond * step);
    if (b.fieldMoraleRecoveryPerSecond > 0) a.morale = Math.min(b.maxMorale, a.morale + b.fieldMoraleRecoveryPerSecond * (t ? t.moraleRecoveryMult : 1) * step);
  }
}

function hostileFieldArmiesNear(world: World, a: Army, radius: number): Army[] {
  return world.state.armies.filter((o) => hostile(a.nation, o.nation) && o.status !== 'routing' && o.status !== 'garrison' && distance(a, o) <= radius);
}

/** Posture reactions: aggressive armies intercept, evading armies withdraw from stronger enemies. */
function postureBehaviour(world: World, a: Army) {
  if (a.status === 'battle' || a.status === 'routing' || a.status === 'garrison' || a.status === 'sieging' || a.status === 'founding') return;
  if (world.state.tick < a.routUntil) return;
  const o = a.orders[0];
  if (o && o.kind !== 'move') return;
  const radius = cells(world, world.data.balance.army.actionRadiusCells);
  const enemies = hostileFieldArmiesNear(world, a, radius);
  if (!enemies.length) return;
  enemies.sort((p, q) => distance(a, p) - distance(a, q) || p.id - q.id);
  if (a.posture === 'aggressive') {
    a.orders.unshift({ kind: 'attack', targetId: enemies[0].id });
    a.path = null; a.pathGoal = null; a.status = 'moving';
  } else if (a.posture === 'evade') {
    const mine = effectiveForce(world, a);
    const threat = enemies.find((e) => effectiveForce(world, e) > mine);
    if (!threat) return;
    const refuge = nearestRefuge(world, a.nation, a);
    if (refuge && distance(refuge, threat) > distance(refuge, a) * world.data.ai.heuristics.evadeRefugeRatio) {
      giveOrders(world, a, [{ kind: 'retreat', settlementId: refuge.id, x: refuge.x, y: refuge.y }], false);
    } else {
      const dx = a.x - threat.x, dy = a.y - threat.y, d = Math.hypot(dx, dy) || 1;
      const away = nearestPassable(world.map, a.x + (dx / d) * radius, a.y + (dy / d) * radius);
      giveOrders(world, a, [{ kind: 'retreat', settlementId: null, x: away.x, y: away.y }], false);
    }
  }
}

export function tickArmies(world: World) {
  const t = world.state.tick;
  const every = ticks(world, 1);
  for (const a of [...world.state.armies]) {
    if (!world.state.armies.includes(a)) continue;
    if ((t + a.id) % every === 0) postureBehaviour(world, a);
    if (a.status === 'idle' || a.status === 'moving' || a.status === 'founding') beginReinforcement(world, a);
    processOrders(world, a);
    if (!world.state.armies.includes(a)) continue;
    tickSupplies(world, a);
    if (a.soldiers < 1) {
      emit(world, 'armyDestroyed', [a.nation], 'Un esercito si è dissolto', { x: a.x, y: a.y });
      removeArmy(world, a);
    }
  }
}

export { autonomySeconds, seconds };
