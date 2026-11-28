import type { BiomeId, Cost, GameData, SettlementType } from './data';
import type { Command } from '../commands/types';

export type NationKind = 'player' | 'ai' | 'tribe';
export type Personality = 'expansionist' | 'aggressive' | 'mercantile' | 'defensive';
export type Posture = 'aggressive' | 'defensive' | 'evade';
export type SiegeMode = 'blockade' | 'assault';
export type Difficulty = 'easy' | 'normal' | 'hard';

export interface Vec { x: number; y: number }

export interface Nation {
  id: number;
  name: string;
  color: string;
  kind: NationKind;
  personality: Personality | null;
  governmentId: string;
  govTransition: { to: string; endsAt: number } | null;
  res: Cost;
  recruitPool: number;
  capitalId: number | null;
  originalCapitalId: number | null;
  capitalLostAt: number | null;
  levyPenaltyUntil: number;
  /** Levies in progress, each raised in a recruiting settlement (capital, cities, castles). */
  levies: { soldiers: number; endsAt: number; startedAt: number; settlementId: number }[];
  alive: boolean;
  aiNextDecision: number;
  /** Per-minute rates, updated by the economy for the UI. */
  rates: { gold: number; food: number; materials: number; pool: number };
  generalCounter: number;
}

export interface Settlement {
  id: number;
  name: string;
  x: number; y: number;
  cx: number; cy: number;
  biome: BiomeId;
  nearRiver: boolean;
  type: SettlementType;
  owner: number | null;
  population: number;
  foodStore: number;
  starveDefense: number;
  upgrade: { to: SettlementType; startedAt: number; endsAt: number } | null;
  assimilation: { start: number; end: number } | null;
  burningUntil: number | null;
  influenceAnim: { fromR: number; toR: number; start: number; end: number; nextStep: number } | null;
  pendingOutcome: { nation: number; armyIds: number[]; deadline: number; aiDecideAt: number | null } | null;
  foundedAt: number;
  capturedBy: number | null;
  /** Population step that scales the influence radius (see influence.populationSteps). */
  radiusStep: number;
}

export interface General {
  id: number;
  name: string;
  trait: string;
  level: number;
  xp: number;
}

export type Order =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'attack'; targetId: number }
  | { kind: 'found'; x: number; y: number }
  | { kind: 'refuge'; settlementId: number }
  | { kind: 'siege'; settlementId: number; mode: SiegeMode }
  | { kind: 'merge'; targetId: number }
  | { kind: 'reinforce'; battleId: number }
  | { kind: 'retreat'; settlementId: number | null; x: number; y: number }
  | { kind: 'pursue'; targetId: number; until: number };

export type ArmyStatus = 'idle' | 'moving' | 'founding' | 'battle' | 'routing' | 'garrison' | 'sieging';

export interface Army {
  id: number;
  nation: number;
  x: number; y: number;
  soldiers: number;
  morale: number;
  /** Food units: 1 unit feeds one soldier for one second. Autonomy (s) = supplies / soldiers. */
  supplies: number;
  victories: number;
  defeats: number;
  sieges: number;
  general: General | null;
  posture: Posture;
  orders: Order[];
  path: Vec[] | null;
  pathIndex: number;
  pathGoal: Vec | null;
  repathAt: number;
  status: ArmyStatus;
  foundProgress: number;
  battleId: number | null;
  garrisonOf: number | null;
  routUntil: number;
  routFrom: Vec | null;
  routTargetId: number | null;
  heading: Vec;
  sortie: boolean;
  starving: boolean;
  createdAt: number;
}

export interface Battle {
  id: number;
  a: number; // army ids
  b: number;
  attacker: number; // army id that initiated
  x: number; y: number;
  startTick: number;
  nextRound: number;
  rounds: number;
  /** Losses accumulated per side, for UI and acceptance tests. */
  lossesA: number; lossesB: number;
  startSoldiersA: number; startSoldiersB: number;
  lastShareA: number;
}

export interface Siege {
  id: number;
  settlementId: number;
  nation: number;
  armyIds: number[];
  progress: number;
  mode: SiegeMode;
  startTick: number;
  nextRound: number;
  rate: number; // progress per second (for UI)
}

export interface GameOptions {
  aiEnabled: boolean;
  difficulty: Difficulty;
  playerNation: number;
  /** Debug/testing: the AI also plays the player's nation. */
  autoplay?: boolean;
  /** Testing: synthetic worlds keep nations alive without towns. */
  noElimination?: boolean;
}

export interface GameState {
  version: number;
  seed: number;
  tick: number;
  rng: number;
  nextId: number;
  nations: Nation[];
  settlements: Settlement[];
  armies: Army[];
  battles: Battle[];
  sieges: Siege[];
  commandQueue: Command[];
  influenceVersion: number;
  influenceDirty: boolean;
  outcome: { winner: number | null; reason: string; tick: number } | null;
  popControl: { nation: number; since: number } | null;
  /** Scars left on the land by past battles (kept for the map; oldest dropped). */
  battleMarks: { id: number; x: number; y: number; tick: number; losses: number; nations: number[] }[];
  options: GameOptions;
}

export interface River { points: Vec[] }

export interface StaticMap {
  width: number; height: number; cellSize: number;
  gw: number; gh: number;
  /** 1 = passable, 0 = mountain */
  passable: Uint8Array;
  biome: Uint8Array; // index into BIOME_IDS
  nearRiver: Uint8Array;
  rivers: River[];
  /** Mountain chain polylines (world units) for rendering hints. */
  ridges: Vec[][];
  passes: Vec[];
  sites: Vec[];
  /** zone id per cell computed before passes were carved (-1 for mountains) */
  zones: Int16Array;
  /** 1 = lake (impassable water). Mountains are passable == 0 && water == 0. */
  water: Uint8Array;
  lakes: Vec[];
}

export interface InfluenceField { settlementId: number; radius: number; cells: Int32Array; values: Float32Array }

export interface WorldCache {
  owner: Int16Array; // nation id per cell or -1
  ownerValue: Float32Array;
  fields: Map<number, InfluenceField>;
  contoursVersion: number;
  avoid?: Uint8Array;
  avoidKey?: number;
}

export type SimEventType =
  | 'attacked' | 'siegeStarted' | 'battleWon' | 'battleLost' | 'rout' | 'upgraded' | 'noFood'
  | 'outcomePending' | 'settlementLost' | 'settlementTaken' | 'settlementDestroyed' | 'capitalLost'
  | 'capitalMoved' | 'campFounded' | 'armyRaised' | 'generalLost' | 'armyDestroyed' | 'governmentChanged'
  | 'victory' | 'defeat' | 'siegeLifted' | 'nationEliminated' | 'commandRejected';

export interface SimEvent { type: SimEventType; tick: number; nations: number[]; text: string; x?: number; y?: number; refId?: number }

export interface World {
  data: GameData;
  map: StaticMap;
  state: GameState;
  cache: WorldCache;
  events: SimEvent[];
  /** Player commands with the tick at which they were applied (for replay). */
  commandLog: { tick: number; cmd: Command }[];
}
