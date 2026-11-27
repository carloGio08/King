import balance from '../data/balance.json';
import biomes from '../data/biomes.json';
import governments from '../data/governments.json';
import settlementTypes from '../data/settlementTypes.json';
import generals from '../data/generals.json';
import ai from '../data/ai.json';

export type Level = 'high' | 'medium' | 'low';
export type BiomeId = 'plain' | 'forest' | 'hill' | 'steppe';
export type SettlementType = 'camp' | 'village' | 'city' | 'castle' | 'ruin';
export type Resource = 'gold' | 'food' | 'materials';
export type Cost = Record<Resource, number>;

export interface BiomeDef { name: string; gold: Level; food: Level; materials: Level; growth: Level; speedMult: number }
export interface SettlementTypeDef {
  name: string; productionFactor: number; popMax: number; defenseBase: number; garrisonCapacity: number;
  emitsInfluence: boolean; foodStoreSeconds: number; loot: Cost;
}
export interface GovernmentDef {
  name: string; recruitFraction: number; production: Cost; baseMorale: number; upkeep: number;
  assimilationDuration: number; armySpeed: number; levyTime: number; allowCastle: boolean; description: string;
}
export interface TraitDef {
  name: string; description: string; moraleMult: number; foodConsumption: number; siegeMult: number;
  speedMult: number; moraleRecoveryMult: number; routLossMult: number;
}

export type Balance = typeof balance;
export type AiData = typeof ai;

export interface GameData {
  balance: Balance;
  biomes: { levels: Record<Level, number>; growthPerMinute: Record<Level, number>; biomes: Record<BiomeId, BiomeDef> };
  governments: Record<string, GovernmentDef>;
  settlementTypes: Record<SettlementType, SettlementTypeDef>;
  generals: { cost: Cost | { gold: number }; maxLevel: number; levelXp: number[]; xpPerVictory: number; xpPerSiege: number; bonusPerLevel: number; routLossChance: number; routCaptureShare: number; traits: Record<string, TraitDef>; names: string[] };
  ai: AiData;
}

/** Deep clone of the default data; tests and config overrides mutate the clone. */
export function loadData(overrides?: (d: GameData) => void): GameData {
  const d: GameData = JSON.parse(JSON.stringify({ balance, biomes, governments, settlementTypes, generals, ai }));
  overrides?.(d);
  return d;
}

export const BIOME_IDS: BiomeId[] = ['plain', 'forest', 'hill', 'steppe'];
export const RESOURCES: Resource[] = ['gold', 'food', 'materials'];
