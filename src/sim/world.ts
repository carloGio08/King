import type { GameData } from './data';
import { loadData } from './data';
import { createEmptyMap, generateMap, mountainDistance } from './mapgen';
import { rebuildAvoidMap, recomputeInfluence, settlementSignature, updateInfluenceAnimations } from './influence';
import { createArmy, tickArmies } from './armies';
import { detectEngagements, tickBattles } from './combat';
import { tickSieges } from './siege';
import { tickEconomy, recruitCap } from './economy';
import { createSettlement, tickSettlements } from './settlements';
import { tickVictory } from './victory';
import { runAi } from './ai';
import { Rng, hashSeed } from './rng';
import { emit, getSettlement, ticks } from './query';
import { AI_NAMES, MAJOR_COLORS, PLAYER_NAME, TRIBE_COLORS, TRIBE_NAMES } from './names';
import { applyCommand, type CommandResult } from '../commands/apply';
import type { Command } from '../commands/types';
import type { Difficulty, GameState, Nation, NationKind, Personality, StaticMap, Vec, World } from './types';

export const STATE_VERSION = 6; // bump when map generation or state shape changes (old saves are discarded)

export interface WorldOptions {
  seed: number;
  data?: GameData;
  aiEnabled?: boolean;
  difficulty?: Difficulty;
  aiNations?: number;
  playerGovernment?: string;
  /** Use a blank map of this size instead of generating one (tests). */
  blankMap?: { width: number; height: number };
  /** Skip scenario placement (tests build their own). */
  emptyScenario?: boolean;
}

function freshState(seed: number, opts: WorldOptions): GameState {
  return {
    version: STATE_VERSION, seed, tick: 0, rng: hashSeed(seed, 99), nextId: 1,
    nations: [], settlements: [], armies: [], battles: [], sieges: [], commandQueue: [],
    influenceVersion: 0, influenceDirty: true, outcome: null, popControl: null, battleMarks: [],
    options: { aiEnabled: opts.aiEnabled ?? true, difficulty: opts.difficulty ?? 'normal', playerNation: 0 },
  };
}

function emptyCache(map: StaticMap) {
  const n = map.gw * map.gh;
  return { owner: new Int16Array(n).fill(-1), ownerValue: new Float32Array(n), fields: new Map(), contoursVersion: -1 };
}

export function addNation(world: World, kind: NationKind, name: string, color: string, governmentId: string, personality: Personality | null): Nation {
  const sc = world.data.balance.scenario;
  const res = kind === 'tribe' ? sc.tribeStartResources : sc.startResources;
  const n: Nation = {
    id: world.state.nations.length, name, color, kind, personality, governmentId, govTransition: null,
    res: { gold: res.gold, food: res.food, materials: res.materials }, recruitPool: 0,
    capitalId: null, originalCapitalId: null, capitalLostAt: null, levyPenaltyUntil: 0, levies: [],
    alive: true, aiNextDecision: 0, rates: { gold: 0, food: 0, materials: 0, pool: 0 }, generalCounter: 0,
  };
  world.state.nations.push(n);
  return n;
}

export function createWorld(opts: WorldOptions): World {
  const data = opts.data ?? loadData();
  const map = opts.blankMap ? createEmptyMap(opts.blankMap.width, opts.blankMap.height, data.balance.map.cellSize) : generateMap(opts.seed, data);
  const world: World = { data, map, state: freshState(opts.seed, opts), cache: emptyCache(map), events: [], commandLog: [] };
  if (!opts.emptyScenario) setupScenario(world, opts);
  recomputeInfluence(world);
  return world;
}

/** Rebuilds a world from a saved state (map regenerated from the seed, caches recomputed). */
export function restoreWorld(state: GameState, data?: GameData, blankMap?: { width: number; height: number }, commandLog: World['commandLog'] = [], ownerRle?: string): World {
  const d = data ?? loadData();
  const map = blankMap ? createEmptyMap(blankMap.width, blankMap.height, d.balance.map.cellSize) : generateMap(state.seed, d);
  const world: World = { data: d, map, state, cache: emptyCache(map), events: [], commandLog };
  if (ownerRle) world.cache.owner = decodeOwner(ownerRle, map.gw * map.gh);
  const version = state.influenceVersion, dirty = state.influenceDirty;
  recomputeInfluence(world);
  state.influenceVersion = version;
  state.influenceDirty = dirty;
  return world;
}

/** Run-length encoding of the cell-ownership grid (needed for exact tie-breaking after a reload). */
export function encodeOwner(owner: Int16Array): string {
  const out: string[] = [];
  let i = 0;
  while (i < owner.length) {
    let j = i; while (j < owner.length && owner[j] === owner[i]) j++;
    out.push(`${owner[i]}:${j - i}`); i = j;
  }
  return out.join(',');
}
export function decodeOwner(rle: string, n: number): Int16Array {
  const o = new Int16Array(n).fill(-1);
  let i = 0;
  for (const part of rle.split(',')) { const [v, c] = part.split(':').map(Number); o.fill(v, i, i + c); i += c; }
  return o;
}

export interface SaveData { version: number; state: GameState; commandLog: World['commandLog']; owner: string; savedAt: number }

export function toSave(world: World, savedAt = 0): SaveData {
  return { version: STATE_VERSION, state: JSON.parse(JSON.stringify(world.state)), commandLog: world.commandLog.slice(), owner: encodeOwner(world.cache.owner), savedAt };
}
export function fromSave(save: SaveData, data?: GameData): World {
  return restoreWorld(save.state, data, undefined, save.commandLog, save.owner);
}

function setupScenario(world: World, opts: WorldOptions) {
  const { data, map } = world;
  const sc = data.balance.scenario;
  const rng = new Rng(hashSeed(opts.seed, 7));
  const aiCount = opts.aiNations ?? sc.aiNations;
  const personalities = rng.shuffle(Object.keys(data.ai.personalities) as Personality[]);
  const md = mountainDistance(map);
  const sites = map.sites.slice();
  const used: Vec[] = [];
  const zoneOf = (p: Vec) => map.zones[Math.floor(p.y / map.cellSize) * map.gw + Math.floor(p.x / map.cellSize)];
  const free = (p: Vec, minD: number) => used.every((u) => Math.hypot(u.x - p.x, u.y - p.y) >= minD);

  // --- capitals: distinct mountain-separated zones, far apart
  const majors = 1 + aiCount;
  const zoneSizes = new Map<number, number>();
  for (let i = 0; i < map.zones.length; i++) if (map.zones[i] >= 0) zoneSizes.set(map.zones[i], (zoneSizes.get(map.zones[i]) ?? 0) + 1);
  const capitals: Vec[] = [];
  const usedZones = new Set<number>();
  // one candidate per large zone: the site nearest the zone's centre, so the home region fits around it
  const sums = new Map<number, [number, number, number]>();
  for (let i = 0; i < map.zones.length; i++) {
    const z = map.zones[i]; if (z < 0) continue;
    const e = sums.get(z) ?? [0, 0, 0]; e[0] += i % map.gw; e[1] += Math.floor(i / map.gw); e[2]++; sums.set(z, e);
  }
  const candidates: Vec[] = [];
  for (const [z, [sx, sy, cnt]] of [...sums.entries()].sort((a, b) => a[0] - b[0])) {
    if (cnt <= sc.capitalMinZoneCells) continue;
    const c = { x: (sx / cnt + 0.5) * map.cellSize, y: (sy / cnt + 0.5) * map.cellSize };
    const best = sites.filter((st) => zoneOf(st) === z).sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))[0];
    if (best) candidates.push(best);
  }
  rng.shuffle(candidates);
  for (let k = 0; k < majors; k++) {
    let best: Vec | null = null, bestScore = -Infinity;
    for (const c of candidates) {
      if (capitals.includes(c)) continue;
      const z = zoneOf(c);
      const dmin = capitals.length ? Math.min(...capitals.map((p) => Math.hypot(p.x - c.x, p.y - c.y))) : Math.hypot(c.x - map.width / 2, c.y - map.height / 2);
      let score = dmin;
      if (usedZones.has(z)) score -= 100000;
      if (capitals.length && dmin < sc.capitalMinDistance) score -= 10000;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    if (!best) break;
    capitals.push(best); usedZones.add(zoneOf(best)); used.push(best);
  }

  const homeVillages = (cap: Vec, count: number) => {
    const out: Vec[] = [];
    const pool = rng.shuffle(sites.filter((s) => {
      const d = Math.hypot(s.x - cap.x, s.y - cap.y);
      return d >= sc.homeVillageDistMin && d <= sc.homeVillageDistMax && zoneOf(s) === zoneOf(cap);
    }));
    for (const s of pool) { if (out.length >= count) break; if (free(s, sc.homeSpacing)) { out.push(s); used.push(s); } }
    // fallback: sample the ring directly (same zone first, then anywhere reachable)
    for (let k = 0; k < 1600 && out.length < count; k++) {
      const sameZone = k < 1000;
      const ang = rng.range(0, Math.PI * 2), r = rng.range(sc.homeVillageDistMin, sc.homeVillageDistMax);
      const p = { x: cap.x + Math.cos(ang) * r, y: cap.y + Math.sin(ang) * r };
      const cx = Math.floor(p.x / map.cellSize), cy = Math.floor(p.y / map.cellSize);
      if (cx < 2 || cy < 2 || cx >= map.gw - 2 || cy >= map.gh - 2) continue;
      if (md[cy * map.gw + cx] < data.balance.map.siteMountainClearanceCells || (sameZone && zoneOf(p) !== zoneOf(cap))) continue;
      if (!free(p, sc.homeSpacing)) continue;
      out.push(p); used.push(p);
    }
    return out;
  };

  const startArmy = (nation: number, at: Vec, soldiers: number) => {
    if (soldiers <= 0) return;
    const a = createArmy(world, nation, at.x, at.y, soldiers, sc.startArmyMorale);
    return a;
  };

  capitals.forEach((cap, k) => {
    const isPlayer = k === 0;
    const pers = isPlayer ? null : personalities[(k - 1) % personalities.length];
    const gov = isPlayer ? (opts.playerGovernment ?? sc.playerGovernment) : (data.ai.personalityGovernment as Record<string, string>)[pers!];
    const n = addNation(world, isPlayer ? 'player' : 'ai', isPlayer ? PLAYER_NAME : AI_NAMES[(k - 1) % AI_NAMES.length], MAJOR_COLORS[k % MAJOR_COLORS.length], gov, pers);
    const c = createSettlement(world, cap.x, cap.y, 'city', n.id, sc.capitalPopulation);
    n.capitalId = c.id; n.originalCapitalId = c.id;
    const cities = isPlayer ? sc.playerCities : rng.int(sc.aiCitiesMin, sc.aiCitiesMax);
    const villages = isPlayer ? sc.playerVillages : rng.int(sc.aiVillagesMin, sc.aiVillagesMax);
    homeVillages(cap, cities + villages).forEach((v, i) => {
      const city = i % Math.max(1, Math.round((cities + villages) / Math.max(1, cities))) === 0 && i / Math.max(1, Math.round((cities + villages) / Math.max(1, cities))) < cities;
      createSettlement(world, v.x, v.y, city ? 'city' : 'village', n.id, city ? sc.cityPopulation : sc.villagePopulation);
    });
    startArmy(n.id, { x: cap.x + map.cellSize * sc.spawnOffsetCells, y: cap.y + map.cellSize * sc.spawnOffsetCells }, sc.startArmySoldiers);
  });

  // --- tribes
  const total = rng.int(sc.tribalSettlementsMin, sc.tribalSettlementsMax);
  let placed = 0, tribeIdx = 0;
  const tribeSites = rng.shuffle(sites.filter((s) => capitals.every((c) => Math.hypot(c.x - s.x, c.y - s.y) >= sc.tribeMinDistFromCapital)));
  for (const seedSite of tribeSites) {
    if (placed >= total) break;
    if (!free(seedSite, sc.tribeMinSpacing)) continue;
    const size = Math.min(total - placed, rng.int(sc.tribeSizeMin, sc.tribeSizeMax));
    const members: Vec[] = [seedSite]; used.push(seedSite);
    for (const s of tribeSites) {
      if (members.length >= size) break;
      if (Math.hypot(s.x - seedSite.x, s.y - seedSite.y) > sc.tribeMemberDistMax) continue;
      if (!free(s, sc.tribeMinSpacing)) continue;
      members.push(s); used.push(s);
    }
    const n = addNation(world, 'tribe', TRIBE_NAMES[tribeIdx % TRIBE_NAMES.length], TRIBE_COLORS[tribeIdx % TRIBE_COLORS.length], sc.tribeGovernment, null);
    tribeIdx++;
    members.forEach((m, i) => {
      const s = createSettlement(world, m.x, m.y, 'village', n.id, sc.tribeVillagePopulation);
      if (i === 0) { n.capitalId = s.id; n.originalCapitalId = s.id; }
      const g = createArmy(world, n.id, s.x, s.y, sc.tribeGarrisonSoldiers, sc.startArmyMorale);
      g.status = 'garrison'; g.garrisonOf = s.id;
    });
    placed += members.length;
  }
  for (const n of world.state.nations) n.recruitPool = recruitCap(world, n.id);
}

/** Queues a command; it is applied at the start of the next tick. */
export function issue(world: World, cmd: Command) {
  world.state.commandQueue.push(cmd);
}

/** Immediate application (UI previews use validateCommand instead). */
export function applyNow(world: World, cmd: Command): CommandResult {
  return applyCommand(world, cmd);
}

function tickLevies(world: World) {
  const t = world.state.tick;
  for (const n of world.state.nations) {
    for (const lv of [...n.levies]) {
      const cap = getSettlement(world, lv.settlementId);
      if (!cap || cap.owner !== n.id) { n.levies.splice(n.levies.indexOf(lv), 1); continue; } // settlement lost: levy lost
      if (t < lv.endsAt) continue;
      n.levies.splice(n.levies.indexOf(lv), 1);
      const off = world.map.cellSize * world.data.balance.army.levySpawnOffsetCells;
      const a = createArmy(world, n.id, cap.x + off, cap.y + off, lv.soldiers);
      if (n.kind !== 'player') a.posture = 'aggressive';
      emit(world, 'armyRaised', [n.id], `Nuovo esercito di ${lv.soldiers} soldati a ${cap.name}`, { x: a.x, y: a.y, refId: a.id });
    }
  }
}

/** Advances the simulation by one fixed tick (1 / tickHz seconds). */
export function step(world: World) {
  const st = world.state;
  const queue = st.commandQueue;
  st.commandQueue = [];
  for (const cmd of queue) {
    if (st.nations[cmd.nation]?.kind === 'player') world.commandLog.push({ tick: st.tick, cmd });
    applyCommand(world, cmd);
  }
  if (st.options.aiEnabled) runAi(world);
  tickSettlements(world);
  const sig = settlementSignature(world);
  if (sig !== world.cache.avoidKey) { world.cache.avoidKey = sig; rebuildAvoidMap(world); }
  tickLevies(world);
  tickEconomy(world);
  tickArmies(world);
  detectEngagements(world);
  tickBattles(world);
  tickSieges(world);
  updateInfluenceAnimations(world);
  if (st.influenceDirty) recomputeInfluence(world);
  tickVictory(world);
  st.tick++;
}

export function runFor(world: World, secondsToRun: number) {
  const n = ticks(world, secondsToRun);
  for (let i = 0; i < n; i++) step(world);
}

/** Stable FNV-1a hash of the serialised state (determinism tests). */
export function hashState(state: GameState): string {
  const s = JSON.stringify(state);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

export function serialize(world: World): string {
  return JSON.stringify(toSave(world));
}
