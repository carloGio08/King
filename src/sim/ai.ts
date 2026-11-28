import { issue } from './world';
import { nextRandom } from './rng';
import { canFoundAt } from './settlements';
import { capitalOf } from './settlements';
import { cells, distance, garrisonArmies, getSettlement, hostile, isBesieged, ownedSettlements, supplyRatio, ticks } from './query';
import { effectiveForce } from './quality';
import { settlementDefense, siegeLossPerRound } from './siege';
import { ownerAt } from './influence';
import { armySpeed, nearestRefuge } from './armies';
import { canRecruitAt, recruitCost, validateCommand } from '../commands/apply';
import { recruitCap } from './economy';
import type { Command } from '../commands/types';
import type { Army, Nation, Settlement, Siege, World } from './types';

/** Lanchester-flavoured win estimate from a force ratio. */
export function winProbability(ratio: number): number {
  if (!isFinite(ratio)) return 1;
  const r2 = ratio * ratio;
  return r2 / (1 + r2);
}

function rand(world: World): number { return nextRandom(world.state); }

function send(world: World, cmd: Command): boolean {
  if (!validateCommand(world, cmd).ok) return false;
  issue(world, cmd);
  return true;
}

const H = (w: World) => w.data.ai.heuristics;

function myArmies(world: World, n: Nation): Army[] {
  return world.state.armies.filter((a) => a.nation === n.id);
}
function available(world: World, a: Army): boolean {
  return a.status !== 'battle' && a.status !== 'routing' && world.state.tick >= a.routUntil;
}
function busy(a: Army): boolean {
  const o = a.orders[0];
  return !!o && (o.kind === 'siege' || o.kind === 'found' || o.kind === 'attack' || o.kind === 'reinforce' || o.kind === 'merge' || o.kind === 'refuge' || o.kind === 'retreat' || o.kind === 'move');
}

/** Enemy field strength (relative to `nation`) around a point. */
function enemyForceNear(world: World, nation: number, p: { x: number; y: number }, radius: number): number {
  let f = 0;
  for (const e of world.state.armies) if (hostile(nation, e.nation) && e.status !== 'routing' && e.status !== 'garrison' && distance(e, p) <= radius) f += effectiveForce(world, e);
  return f;
}

function chooseOutcomes(world: World, n: Nation) {
  const pers = n.personality ? world.data.ai.personalities[n.personality] : null;
  for (const s of world.state.settlements) {
    const p = s.pendingOutcome;
    if (!p || p.nation !== n.id || p.aiDecideAt === null || world.state.tick < p.aiDecideAt) continue;
    const destroy = pers ? rand(world) < pers.destroyChance : false;
    send(world, { type: 'chooseOutcome', nation: n.id, settlementId: s.id, outcome: destroy ? 'destroy' : 'assimilate' });
  }
}

function upgrades(world: World, n: Nation) {
  const pers = n.personality ? world.data.ai.personalities[n.personality] : null;
  const own = ownedSettlements(world, n.id).filter((s) => !s.upgrade && !s.pendingOutcome);
  own.sort((a, b) => (a.type === 'camp' ? 0 : 1) - (b.type === 'camp' ? 0 : 1) || a.id - b.id);
  for (const s of own) {
    if (s.type === 'camp') { if (send(world, { type: 'upgrade', nation: n.id, settlementId: s.id, to: 'village' })) return; }
    if (s.type === 'village' && n.kind !== 'tribe') {
      const frontier = world.state.settlements.some((o) => o.owner !== null && hostile(o.owner, n.id) && distance(o, s) < cells(world, world.data.ai.defendRadiusCells));
      const castle = pers && frontier && ((s.id * 7919) % 100) / 100 < pers.castleChance;
      if (send(world, { type: 'upgrade', nation: n.id, settlementId: s.id, to: castle ? 'castle' : 'city' })) return;
    }
  }
}

function recruit(world: World, n: Nation, minRecruit: number, reserve: number) {
  if (n.levies.length) return;
  // wait for a meaningful batch instead of raising many tiny armies
  if (n.recruitPool < Math.max(minRecruit, recruitCap(world, n.id) * H(world).recruitBatchOfCap)) return;
  // capital first; if it is besieged, the biggest free city or castle
  let cap = capitalOf(world, n.id);
  if (!cap || isBesieged(world, cap.id)) cap = ownedSettlements(world, n.id).filter((s) => canRecruitAt(world, s) && !isBesieged(world, s.id) && !s.pendingOutcome).sort((a, b) => b.population - a.population || a.id - b.id)[0];
  if (!cap) return;
  const unit = recruitCost(world, 1);
  const byGold = Math.floor((n.res.gold * (1 - reserve)) / Math.max(unit.gold, 1e-9));
  const byFood = unit.food > 0 ? Math.floor(n.res.food / unit.food) : Infinity;
  const count = Math.floor(Math.min(n.recruitPool, byGold, byFood, world.data.balance.army.maxSoldiers));
  if (count >= minRecruit) send(world, { type: 'recruit', nation: n.id, soldiers: count, settlementId: cap.id });
}

function hireGenerals(world: World, n: Nation) {
  const cap = capitalOf(world, n.id);
  if (!cap) return;
  const traits = Object.keys(world.data.generals.traits);
  for (const a of myArmies(world, n)) {
    if (a.general || distance(a, cap) > cells(world, world.data.balance.army.contactCells)) continue;
    if (n.res.gold < (world.data.generals.cost.gold ?? 0) * H(world).generalGoldReserveMult) return;
    const trait = traits[Math.floor(rand(world) * traits.length)];
    if (send(world, { type: 'recruitGeneral', nation: n.id, armyId: a.id, trait })) return;
  }
}

function expansionSite(world: World, n: Nation): { x: number; y: number } | null {
  const ai = world.data.ai;
  const bases = ownedSettlements(world, n.id).filter((s) => s.type !== 'ruin' && s.type !== 'camp');
  if (!bases.length) return null;
  const cap = capitalOf(world, n.id) ?? bases[0];
  const minR = world.data.balance.settlement.minSpacingCells + 1;
  let best: { x: number; y: number } | null = null, bestScore = -Infinity;
  for (let k = 0; k < ai.expandCandidates; k++) {
    const base = bases[Math.floor(rand(world) * bases.length)];
    const ang = rand(world) * Math.PI * 2;
    const r = cells(world, minR + rand(world) * (ai.expandSearchCells - minR));
    const p = { x: base.x + Math.cos(ang) * r, y: base.y + Math.sin(ang) * r };
    if (p.x < 0 || p.y < 0 || p.x >= world.map.width || p.y >= world.map.height) continue;
    if (!canFoundAt(world, n.id, p.x, p.y).ok) continue;
    const ci = Math.floor(p.y / world.map.cellSize) * world.map.gw + Math.floor(p.x / world.map.cellSize);
    const unowned = world.cache.owner[ci] === -1 ? 1 : H(world).ownedSiteScore;
    const enemyNear = world.state.settlements.some((s) => s.owner !== null && hostile(s.owner, n.id) && distance(s, p) < cells(world, H(world).enemyNearSiteCells));
    const score = unowned * (enemyNear ? H(world).enemyNearSiteMult : 1) - distance(p, cap) / world.map.width;
    if (score > bestScore) { bestScore = score; best = p; }
  }
  return best;
}

function chooseSiegeTarget(world: World, n: Nation, a: Army, minWin: number, weight: number, maxDistCells: number): { s: Settlement; mode: 'blockade' | 'assault' } | null {
  const c = world.data.balance.siege;
  const ai = world.data.ai;
  const F = effectiveForce(world, a);
  const radius = cells(world, world.data.balance.army.actionRadiusCells);
  let best: { s: Settlement; mode: 'blockade' | 'assault' } | null = null, bestScore = 0;
  for (const s of world.state.settlements) {
    if (s.owner === null || !hostile(n.id, s.owner) || s.type === 'ruin' || s.pendingOutcome) continue;
    const d = distance(a, s);
    if (d > cells(world, maxDistCells)) continue;
    const existing = world.state.sieges.find((x) => x.settlementId === s.id);
    if (existing && existing.nation !== n.id && existing.armyIds.length) continue;
    const { D } = settlementDefense(world, s);
    if (F < c.minForcePerDefense * D * H(world).siegeForceMargin) continue;
    const threat = enemyForceNear(world, n.id, s, radius) + garrisonArmies(world, s.id).reduce((x, g) => x + effectiveForce(world, g), 0) * H(world).garrisonThreatWeight;
    if (threat > 0 && winProbability(F / threat) < minWin) continue;
    const siegeSec = c.maxProgress / (c.k * (F / D));
    const siegeMin = siegeSec / 60;
    // projected attrition: skip sieges that would bleed the army white
    const lossPerSec = siegeLossPerRound(world, s, { mode: 'blockade' } as Siege, F) / c.roundSeconds;
    if (1 - Math.pow(1 - lossPerSec, siegeSec) > H(world).maxSiegeLossShare) continue;
    // marching through rival land is slow and costs morale; border towns are the natural targets
    const foreign = foreignShare(world, n.id, a, s);
    const travelMin = d / armySpeed(world, a) / 60 * (1 + foreign * H(world).foreignPathPenalty);
    const border = nearOwnLand(world, n.id, s) ? H(world).borderTargetBonus : 1;
    const isMajorCapital = s.owner !== null && world.state.nations[s.owner].kind !== 'tribe' && world.state.nations[s.owner].originalCapitalId === s.id;
    const value = ((H(world).typeValue as Record<string, number>)[s.type] ?? 1) * (isMajorCapital ? ai.capitalTargetMult : 1);
    const score = value * border * weight / (1 + travelMin * ai.marchTimePenaltyPerMinute * H(world).marchPenaltyScale + siegeMin * H(world).siegeMinutesPenalty);
    if (score > bestScore) {
      bestScore = score;
      const mode = F > c.minForcePerDefense * D * H(world).assaultForceMult && s.type !== 'castle' ? 'assault' : 'blockade';
      best = { s, mode };
    }
  }
  return best;
}

/** Share of the straight line from a to b that runs through other nations' land. */
function foreignShare(world: World, nation: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const steps = 24; let f = 0;
  for (let k = 1; k <= steps; k++) {
    const o = ownerAt(world, a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps);
    if (o >= 0 && o !== nation) f++;
  }
  return f / steps;
}

/** Is the settlement close to the nation's own territory (a border town)? */
function nearOwnLand(world: World, nation: number, s: { x: number; y: number }): boolean {
  const r = cells(world, world.data.balance.army.actionRadiusCells);
  for (let k = 0; k < 12; k++) {
    const ang = (k / 12) * Math.PI * 2;
    if (ownerAt(world, s.x + Math.cos(ang) * r, s.y + Math.sin(ang) * r) === nation) return true;
  }
  return false;
}

function nationDecide(world: World, n: Nation) {
  const ai = world.data.ai;
  const pers = world.data.ai.personalities[n.personality ?? 'expansionist'];
  const diff = (ai.difficulty as Record<string, { aggression: number }>)[world.state.options.difficulty] ?? ai.difficulty.normal;
  const minWin = Math.max(pers.minWinProb / Math.max(diff.aggression, 1e-6), H(world).minWinProbFloor);
  chooseOutcomes(world, n);
  upgrades(world, n);
  recruit(world, n, ai.minRecruit, pers.recruitReserve);
  hireGenerals(world, n);

  const armies = myArmies(world, n).filter((a) => available(world, a));
  const radius = cells(world, world.data.balance.army.actionRadiusCells);
  const lowMorale = ai.lowMoraleRetreat;

  // 1. retreat weak or hungry armies
  for (const a of armies) {
    if (a.status === 'garrison' || a.status === 'sieging') continue;
    const o = a.orders[0];
    if (o && (o.kind === 'refuge' || o.kind === 'retreat')) continue;
    if (a.morale < lowMorale || supplyRatio(world, a) < ai.lowSuppliesRetreat) {
      const r = nearestRefuge(world, n.id, a);
      if (r) send(world, { type: 'refuge', nation: n.id, armyId: a.id, settlementId: r.id });
    }
  }
  const ready = armies.filter((a) => a.morale >= lowMorale + H(world).readyMoraleMargin && supplyRatio(world, a) >= ai.lowSuppliesRetreat + H(world).readySuppliesMargin);

  // 2a. relieve besieged towns: nobody can get in, so attack the besiegers
  for (const sg of world.state.sieges) {
    const town = getSettlement(world, sg.settlementId);
    if (!town || town.owner !== n.id) continue;
    const enemies = sg.armyIds.map((id) => world.state.armies.find((x) => x.id === id)).filter((x): x is Army => !!x);
    if (!enemies.length) continue;
    const ef = enemies.reduce((x, e) => x + effectiveForce(world, e), 0);
    const helper = ready.filter((r) => !busyAttacking(r) && r.status !== 'sieging' && r.status !== 'garrison')
      .sort((p, q) => distance(p, town) - distance(q, town) || p.id - q.id)
      .find((r) => winProbability(effectiveForce(world, r) / Math.max(ef, 1e-6)) >= H(world).reliefWinProb);
    if (helper && send(world, { type: 'attack', nation: n.id, armyId: helper.id, targetId: enemies[0].id })) {
      send(world, { type: 'posture', nation: n.id, armyId: helper.id, posture: 'aggressive' });
      ready.splice(ready.indexOf(helper), 1);
    }
  }

  // 2. defend own settlements from nearby enemy armies
  const threats = world.state.armies.filter((e) => hostile(n.id, e.nation) && e.status !== 'routing' && e.status !== 'garrison'
    && ownedSettlements(world, n.id).some((s) => distance(s, e) < cells(world, ai.defendRadiusCells)));
  for (const e of threats) {
    const ef = effectiveForce(world, e);
    const defender = ready.filter((a) => !busyAttacking(a) && a.status !== 'sieging').sort((p, q) => effectiveForce(world, q) - effectiveForce(world, p))[0];
    if (!defender) break;
    if (winProbability(effectiveForce(world, defender) / Math.max(ef, 1e-6)) >= minWin) {
      if (send(world, { type: 'attack', nation: n.id, armyId: defender.id, targetId: e.id })) {
        send(world, { type: 'posture', nation: n.id, armyId: defender.id, posture: 'aggressive' });
        ready.splice(ready.indexOf(defender), 1);
      }
    }
  }

  // 3. expansion with small founding parties
  const camps = ownedSettlements(world, n.id).filter((s) => s.type === 'camp').length
    + myArmies(world, n).filter((a) => a.orders.some((o) => o.kind === 'found')).length;
  const foundCost = world.data.balance.settlement.foundCost;
  if (camps < pers.maxCamps && n.res.gold >= foundCost.gold && n.res.materials >= foundCost.materials && rand(world) < pers.expandWeight) {
    const founder = ready.filter((a) => !busy(a) && a.status !== 'sieging' && a.soldiers <= ai.foundArmySize * H(world).founderMaxMult && a.soldiers >= ai.foundArmySize * H(world).founderMinMult)[0];
    if (founder) {
      const site = expansionSite(world, n);
      if (site && send(world, { type: 'found', nation: n.id, armyId: founder.id, x: site.x, y: site.y })) {
        send(world, { type: 'posture', nation: n.id, armyId: founder.id, posture: 'evade' });
        ready.splice(ready.indexOf(founder), 1);
      }
    } else {
      const big = ready.filter((a) => !busy(a) && a.soldiers >= ai.foundArmySize * H(world).splitSourceMult).sort((p, q) => q.soldiers - p.soldiers)[0];
      if (big) send(world, { type: 'split', nation: n.id, armyId: big.id, soldiers: ai.foundArmySize });
    }
  }

  // 4. group idle armies before attacking
  const idle = ready.filter((a) => !busy(a) && a.status !== 'sieging');
  if (idle.length >= 2) {
    idle.sort((p, q) => q.soldiers - p.soldiers || p.id - q.id);
    const main = idle[0];
    for (const o of idle.slice(1)) {
      if (main.soldiers + o.soldiers > world.data.balance.army.maxSoldiers) continue;
      if (send(world, { type: 'merge', nation: n.id, armyId: o.id, targetId: main.id })) ready.splice(ready.indexOf(o), 1);
    }
  }

  // 5. offensive: siege the best reachable target
  const attackWeight = pers.attackWeight * diff.aggression;
  for (const a of ready) {
    if (busy(a) || a.status === 'sieging') continue;
    if (a.soldiers < pers.targetArmySize * H(world).smallArmyMult && rand(world) > attackWeight * H(world).smallArmyAttackChance) continue;
    if (rand(world) > attackWeight) continue;
    const target = chooseSiegeTarget(world, n, a, minWin, attackWeight, ai.attackSearchCells);
    if (target) {
      if (send(world, { type: 'siege', nation: n.id, armyId: a.id, settlementId: target.s.id, mode: target.mode })) {
        send(world, { type: 'posture', nation: n.id, armyId: a.id, posture: 'aggressive' });
      }
    } else if (a.status !== 'garrison' && !enemyForceNear(world, n.id, a, radius)) {
      const home = nearestRefuge(world, n.id, a);
      if (home && distance(home, a) > cells(world, world.data.balance.settlement.minSpacingCells)) send(world, { type: 'refuge', nation: n.id, armyId: a.id, settlementId: home.id });
    }
  }
}

function busyAttacking(a: Army): boolean {
  const o = a.orders[0];
  return !!o && (o.kind === 'attack' || o.kind === 'reinforce' || o.kind === 'found');
}

function tribeDecide(world: World, n: Nation) {
  const t = world.data.ai.tribe;
  chooseOutcomes(world, n);
  upgrades(world, n);
  recruit(world, n, t.recruitMin, 0);
  const armies = myArmies(world, n).filter((a) => available(world, a));
  for (const a of armies) {
    if (a.status === 'garrison' || a.status === 'sieging' || busy(a)) continue;
    const r = nearestRefuge(world, n.id, a, undefined, 0, false);
    if (r) send(world, { type: 'refuge', nation: n.id, armyId: a.id, settlementId: r.id });
  }
  // rarely found a new village
  const own = ownedSettlements(world, n.id);
  if (rand(world) < t.foundChancePerDecision && !own.some((s) => s.type === 'camp')) {
    const a = armies.filter((x) => x.status === 'garrison' && x.soldiers >= t.minArmy * H(world).founderMaxMult)[0];
    const site = a ? expansionSite(world, n) : null;
    if (a && site) {
      send(world, { type: 'split', nation: n.id, armyId: a.id, soldiers: Math.floor(t.minArmy * H(world).founderMinMult) });
    }
    if (site) {
      const small = armies.find((x) => x.soldiers < t.minArmy && x.status !== 'sieging');
      if (small) send(world, { type: 'found', nation: n.id, armyId: small.id, x: site.x, y: site.y });
    }
  }
  // sometimes attack a weak neighbour
  if (rand(world) < t.attackChancePerDecision) {
    const a = armies.filter((x) => x.soldiers >= t.minArmy && !busy(x) && x.status !== 'sieging').sort((p, q) => q.soldiers - p.soldiers)[0];
    if (a) {
      const target = chooseSiegeTarget(world, n, a, t.minWinProb, 1, t.attackMaxDistanceCells);
      if (target) send(world, { type: 'siege', nation: n.id, armyId: a.id, settlementId: target.s.id, mode: 'blockade' });
    }
  }
}

export function runAi(world: World) {
  const st = world.state;
  for (const n of st.nations) {
    if (!n.alive || (n.kind === 'player' && !st.options.autoplay)) continue;
    if (st.tick < n.aiNextDecision) continue;
    let lo: number, hi: number;
    if (n.kind === 'tribe') { lo = world.data.ai.tribe.decisionMinSeconds; hi = world.data.ai.tribe.decisionMaxSeconds; }
    else {
      const d = (world.data.ai.difficulty as Record<string, { decisionMinSeconds: number; decisionMaxSeconds: number }>)[st.options.difficulty] ?? world.data.ai.difficulty.normal;
      lo = d.decisionMinSeconds; hi = d.decisionMaxSeconds;
    }
    n.aiNextDecision = st.tick + ticks(world, lo + (hi - lo) * rand(world));
    if (n.kind === 'tribe') tribeDecide(world, n); else nationDecide(world, n);
  }
}

export { getSettlement };
