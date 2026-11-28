import { nearestPassable } from './grid';
import { nextRandom } from './rng';
import { cells, distance, emit, getArmy, hostile, ticks, trait } from './query';
import { effectiveForce, nearOwnSettlement } from './quality';
import { createArmyGeneralXp } from './generals';
import { enterGarrison, mergeInto, nearestRefuge, removeArmy } from './armies';
import { leaveSiege } from './siege';
import type { Army, Battle, Vec, World } from './types';

export function battleOf(world: World, a: Army): Battle | undefined {
  return a.battleId === null ? undefined : world.state.battles.find((b) => b.id === a.battleId);
}

function attacks(a: Army, b: Army): boolean {
  const o = a.orders[0];
  if (o && o.kind === 'attack' && o.targetId === b.id) return true;
  return a.posture === 'aggressive' && a.status !== 'founding';
}

/** Is the army defending (it did not start the fight) next to one of its settlements, or sallying out? */
export function defends(world: World, battle: Battle, a: Army): boolean {
  if (a.sortie) return true;
  return battle.attacker !== a.id && nearOwnSettlement(world, a);
}

export function startBattle(world: World, attacker: Army, defender: Army): Battle {
  for (const a of [attacker, defender]) {
    leaveSiege(world, a);
    const o = a.orders[0];
    if (o && o.kind === 'attack') a.orders.shift();
    if (a.status === 'founding') a.foundProgress = 0;
    a.status = 'battle';
    a.path = null; a.pathGoal = null;
  }
  const b: Battle = {
    id: world.state.nextId++,
    a: attacker.id, b: defender.id, attacker: attacker.id,
    x: (attacker.x + defender.x) / 2, y: (attacker.y + defender.y) / 2,
    startTick: world.state.tick,
    nextRound: world.state.tick + ticks(world, world.data.balance.combat.roundSeconds),
    rounds: 0, lossesA: 0, lossesB: 0,
    startSoldiersA: attacker.soldiers, startSoldiersB: defender.soldiers,
    lastShareA: 0.5,
  };
  attacker.battleId = b.id; defender.battleId = b.id;
  world.state.battles.push(b);
  emit(world, 'attacked', [defender.nation, attacker.nation], 'Battaglia! Gli eserciti si sono scontrati', { x: b.x, y: b.y, refId: defender.id });
  return b;
}

/** Starts battles between hostile field armies in contact when at least one of them attacks. */
export function detectEngagements(world: World) {
  const contact = cells(world, world.data.balance.army.contactCells);
  const list = world.state.armies.filter((a) => a.status !== 'battle' && a.status !== 'routing' && a.status !== 'garrison');
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if ((a.status as string) === 'battle') continue;
    for (let j = 0; j < list.length; j++) {
      if (i === j) continue;
      const b = list[j];
      if ((b.status as string) === 'battle' || (a.status as string) === 'battle') continue;
      if (!hostile(a.nation, b.nation)) continue;
      if (distance(a, b) > contact) continue;
      // hostile armies that meet always fight; the attacker is whoever was going for the other,
      // else the aggressive one, else the one on the move (it walked into the other)
      if (attacks(a, b)) startBattle(world, a, b);
      else if (attacks(b, a)) startBattle(world, b, a);
      else if (a.status === 'moving' && b.status !== 'moving') startBattle(world, a, b);
      else if (b.status === 'moving' && a.status !== 'moving') startBattle(world, b, a);
      else if (a.id < b.id) startBattle(world, a, b); else startBattle(world, b, a);
    }
  }
}

function angleBetween(u: Vec, v: Vec): number {
  const d = (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y)) || 1;
  return (Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / d))) * 180) / Math.PI;
}

/** Allied armies within the action radius march toward the battle. */
export function beginReinforcement(world: World, a: Army) {
  if (!world.state.battles.length) return;
  const t = world.state.tick;
  if ((t + a.id) % ticks(world, world.data.balance.combat.reinforceCheckSeconds) !== 0) return;
  if (t < a.routUntil) return;
  const o = a.orders[0];
  if (o && (o.kind === 'reinforce' || o.kind === 'retreat' || o.kind === 'siege')) return;
  const radius = cells(world, world.data.balance.army.actionRadiusCells);
  for (const b of world.state.battles) {
    const A = getArmy(world, b.a), B = getArmy(world, b.b);
    if (!A || !B) continue;
    const mine = A.nation === a.nation ? A : B.nation === a.nation ? B : null;
    if (!mine || distance(a, b) > radius) continue;
    if (a.status === 'founding') a.foundProgress = 0;
    a.orders.unshift({ kind: 'reinforce', battleId: b.id });
    a.path = null; a.pathGoal = null; a.status = 'moving';
    return;
  }
}

export function onReinforcementArrived(world: World, r: Army, mine: Army, battle: Battle) {
  const enemy = getArmy(world, battle.a === mine.id ? battle.b : battle.a);
  r.orders.shift();
  if (enemy) {
    const front = { x: mine.x - enemy.x, y: mine.y - enemy.y };
    const approach = { x: r.x - enemy.x, y: r.y - enemy.y };
    if (angleBetween(front, approach) > world.data.balance.combat.flankAngleDeg) {
      enemy.morale = Math.max(0, enemy.morale - world.data.balance.combat.flankMoraleHit);
      emit(world, 'attacked', [enemy.nation], 'Attacco sul fianco!', { x: enemy.x, y: enemy.y });
    }
  }
  const before = mine.soldiers;
  mergeInto(world, mine, r);
  if (battle.a === mine.id) battle.startSoldiersA += mine.soldiers - before; else battle.startSoldiersB += mine.soldiers - before;
  if (world.state.armies.includes(r)) { r.path = null; r.status = r.orders.length ? 'moving' : 'idle'; }
}

/** One combat round between the two sides of a battle. */
export function battleRound(world: World, battle: Battle) {
  const c = world.data.balance.combat;
  const A = getArmy(world, battle.a)!, B = getArmy(world, battle.b)!;
  const fA = effectiveForce(world, A, defends(world, battle, A));
  const fB = effectiveForce(world, B, defends(world, battle, B));
  const sum = fA + fB || 1;
  const shareA = fA / sum, shareB = fB / sum;
  const lossA = c.lossRate * A.soldiers * shareB;
  const lossB = c.lossRate * B.soldiers * shareA;
  const pctA = A.soldiers > 0 ? (lossA / A.soldiers) * 100 : 0;
  const pctB = B.soldiers > 0 ? (lossB / B.soldiers) * 100 : 0;
  A.soldiers -= lossA; B.soldiers -= lossB;
  battle.lossesA += lossA; battle.lossesB += lossB;
  const dm = (pct: number, myShare: number) =>
    -(c.moraleLossPerLossPct * pct + c.moraleLossPerDisadvantage * Math.max(0, 0.5 - myShare) + c.moraleLossPerRound)
    + c.moraleGainWinning * Math.max(0, myShare - 0.5);
  A.morale = Math.max(0, Math.min(world.data.balance.army.maxMorale, A.morale + dm(pctA, shareA)));
  B.morale = Math.max(0, Math.min(world.data.balance.army.maxMorale, B.morale + dm(pctB, shareB)));
  battle.rounds++;
  battle.lastShareA = shareA;
}

function endBattle(world: World, battle: Battle) {
  const i = world.state.battles.indexOf(battle);
  if (i >= 0) world.state.battles.splice(i, 1);
  const losses = battle.lossesA + battle.lossesB;
  const cfg = world.data.balance.battleMarks;
  if (losses >= cfg.minLosses) {
    const nations = [getArmy(world, battle.a)?.nation, getArmy(world, battle.b)?.nation].filter((n): n is number => n !== undefined);
    world.state.battleMarks.push({ id: battle.id, x: battle.x, y: battle.y, tick: world.state.tick, losses: Math.round(losses), nations });
    if (world.state.battleMarks.length > cfg.max) world.state.battleMarks.splice(0, world.state.battleMarks.length - cfg.max);
  }
  for (const id of [battle.a, battle.b]) {
    const a = getArmy(world, id);
    if (a && a.battleId === battle.id) { a.battleId = null; if (a.status === 'battle') a.status = a.orders.length ? 'moving' : 'idle'; a.sortie = false; }
  }
}

export function awardVictory(world: World, w: Army) {
  w.victories += 1;
  w.morale = Math.min(world.data.balance.army.maxMorale, w.morale + world.data.balance.combat.victoryMorale);
  createArmyGeneralXp(world, w, world.data.generals.xpPerVictory);
}

/** Largest angular gap (deg) between enemy armies around `a`; small gap = surrounded. */
export function isSurrounded(world: World, a: Army): boolean {
  const r = cells(world, world.data.balance.combat.surroundRadiusCells);
  const angs = world.state.armies
    .filter((o) => hostile(a.nation, o.nation) && o.status !== 'routing' && o.status !== 'garrison' && distance(a, o) <= r && o.id !== a.id)
    .map((o) => Math.atan2(o.y - a.y, o.x - a.x) * 180 / Math.PI)
    .sort((x, y) => x - y);
  if (angs.length < 2) return false;
  let maxGap = 0;
  for (let i = 0; i < angs.length; i++) {
    const next = i + 1 < angs.length ? angs[i + 1] : angs[0] + 360;
    maxGap = Math.max(maxGap, next - angs[i]);
  }
  return maxGap <= world.data.balance.combat.surroundMaxGapDeg;
}

/** Sends a beaten army fleeing toward the nearest friendly refuge at least N cells from the fight. */
export function rout(world: World, a: Army, from: Vec, winner: Army | null) {
  const c = world.data.balance.combat;
  leaveSiege(world, a);
  a.garrisonOf = null;
  if (isSurrounded(world, a)) {
    emit(world, 'armyDestroyed', [a.nation, winner?.nation ?? null], 'Esercito circondato e annientato!', { x: a.x, y: a.y });
    removeArmy(world, a);
    return;
  }
  // general may be lost
  if (a.general && nextRandom(world.state) < world.data.generals.routLossChance) {
    const captured = nextRandom(world.state) < world.data.generals.routCaptureShare;
    emit(world, 'generalLost', [a.nation, winner?.nation ?? null], `Il generale ${a.general.name} è stato ${captured ? 'catturato' : 'ucciso'}`, { x: a.x, y: a.y });
    a.general = null;
  }
  // pursuit losses
  if (winner && winner.posture === 'aggressive') {
    const t = trait(world, a);
    const loss = (c.pursuitLossMin + (c.pursuitLossMax - c.pursuitLossMin) * nextRandom(world.state)) * (t ? t.routLossMult : 1);
    a.soldiers -= a.soldiers * loss;
    winner.orders.unshift({ kind: 'pursue', targetId: a.id, until: world.state.tick + ticks(world, c.pursuitSeconds) });
  }
  if (a.soldiers < 1) {
    emit(world, 'armyDestroyed', [a.nation], 'Esercito annientato', { x: a.x, y: a.y });
    removeArmy(world, a);
    return;
  }
  const minD = cells(world, c.routMinRefugeDistCells);
  // besieged settlements never take refugees
  const refuge = nearestRefuge(world, a.nation, a, from, minD) ?? nearestRefuge(world, a.nation, a);
  a.status = 'routing';
  a.battleId = null;
  a.routUntil = world.state.tick + ticks(world, c.routLockSeconds);
  a.routFrom = { x: from.x, y: from.y };
  a.path = null; a.pathGoal = null;
  if (refuge) {
    a.routTargetId = refuge.id;
    a.orders = [{ kind: 'retreat', settlementId: refuge.id, x: refuge.x, y: refuge.y }];
  } else {
    const away = winner ? { x: a.x - winner.x, y: a.y - winner.y } : a.heading;
    const d = Math.hypot(away.x, away.y) || 1;
    const p = nearestPassable(world.map, a.x + (away.x / d) * cells(world, c.routFallbackDistCells), a.y + (away.y / d) * cells(world, c.routFallbackDistCells));
    a.routTargetId = null;
    a.orders = [{ kind: 'retreat', settlementId: null, x: p.x, y: p.y }];
  }
  emit(world, 'rout', [a.nation, winner?.nation ?? null], 'Un esercito ha rotto la linea ed è in rotta!', { x: a.x, y: a.y, refId: a.id });
}

/** Voluntary withdrawal from a battle: counts as a defeat, the enemy may pursue. */
export function withdraw(world: World, a: Army) {
  const battle = battleOf(world, a);
  if (!battle) return;
  const enemy = getArmy(world, battle.a === a.id ? battle.b : battle.a);
  endBattle(world, battle);
  a.defeats += 1;
  if (enemy) { awardVictory(world, enemy); emit(world, 'battleWon', [enemy.nation], 'Battaglia vinta: il nemico si ritira', { x: battle.x, y: battle.y }); }
  emit(world, 'battleLost', [a.nation], 'Ritirata dalla battaglia', { x: battle.x, y: battle.y });
  rout(world, a, battle, enemy ?? null);
  if (world.state.armies.includes(a)) { a.status = 'moving'; a.routUntil = 0; }
}

export function tickBattles(world: World) {
  const c = world.data.balance.combat;
  const t = world.state.tick;
  for (const battle of [...world.state.battles]) {
    const A = getArmy(world, battle.a), B = getArmy(world, battle.b);
    if (!A || !B) {
      endBattle(world, battle);
      const w = A ?? B;
      if (w) { awardVictory(world, w); emit(world, 'battleWon', [w.nation], 'Battaglia vinta!', { x: battle.x, y: battle.y }); }
      continue;
    }
    if (t < battle.nextRound) continue;
    battle.nextRound = t + ticks(world, c.roundSeconds);
    battleRound(world, battle);
    const deadA = A.soldiers < 1, deadB = B.soldiers < 1;
    const routA = A.morale <= c.routMorale, routB = B.morale <= c.routMorale;
    if (!deadA && !deadB && !routA && !routB) continue;
    endBattle(world, battle);
    let loser: Army | null = null, winner: Army | null = null;
    if (deadA || deadB) {
      if (deadA && !deadB) { loser = A; winner = B; } else if (deadB && !deadA) { loser = B; winner = A; }
      for (const d of [deadA ? A : null, deadB ? B : null]) if (d) { emit(world, 'armyDestroyed', [d.nation], 'Esercito annientato', { x: d.x, y: d.y }); removeArmy(world, d); }
      if (winner) { awardVictory(world, winner); emit(world, 'battleWon', [winner.nation], 'Battaglia vinta!', { x: battle.x, y: battle.y }); }
      if (loser) emit(world, 'battleLost', [loser.nation], 'Battaglia persa', { x: battle.x, y: battle.y });
      continue;
    }
    if (routA && routB) {
      if (A.morale < B.morale) { loser = A; winner = B; } else if (B.morale < A.morale) { loser = B; winner = A; }
    } else if (routA) { loser = A; winner = B; } else { loser = B; winner = A; }
    if (winner && loser) {
      loser.defeats += 1;
      awardVictory(world, winner);
      emit(world, 'battleWon', [winner.nation], 'Battaglia vinta!', { x: battle.x, y: battle.y });
      emit(world, 'battleLost', [loser.nation], 'Battaglia persa', { x: battle.x, y: battle.y });
      rout(world, loser, battle, winner);
    } else {
      A.defeats += 1; B.defeats += 1;
      emit(world, 'battleLost', [A.nation, B.nation], 'Entrambi gli eserciti in rotta', { x: battle.x, y: battle.y });
      rout(world, A, battle, null);
      rout(world, B, battle, null);
    }
  }
}

export { enterGarrison };
